import { Command } from 'commander';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../../config/load.js';
import { openDb } from '../../store/db.js';
import { validateSyntheticScenarios } from '../../report/aiPromptSchema.js';
import { importSyntheticScenarios } from '../../report/scenario-importer.js';

export function registerImportScenarios(program: Command): void {
  program
    .command('import-scenarios <file>')
    .description('Import LLM-synthesized test scenarios into AppMap Review Gate')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .option('--run <id>', 'Specific run ID to attach scenarios to (defaults to latest)')
    .option('--db <path>', 'Direct path to SQLite database')
    .action(async (file: string, options: { config: string; run?: string; db?: string }) => {
      const filePath = resolve(file);
      if (!existsSync(filePath)) {
        process.stderr.write(`Error: File not found at ${filePath}\n`);
        process.exitCode = 1;
        return;
      }

      // 1. Read & parse JSON
      let rawJson: unknown;
      try {
        const text = readFileSync(filePath, 'utf-8');
        rawJson = JSON.parse(text);
      } catch (err) {
        process.stderr.write(`Error: Failed to parse JSON in ${filePath}: ${String(err)}\n`);
        process.exitCode = 1;
        return;
      }

      // 2. Validate against aiPromptSchema
      const validation = validateSyntheticScenarios(rawJson);
      if (!validation.success || !validation.data) {
        process.stderr.write(`\n❌ Scenario validation failed (${validation.errors?.length || 0} issues):\n`);
        for (const err of validation.errors || []) {
          process.stderr.write(`  - ${err}\n`);
        }
        process.stderr.write('\nPlease fix the schema errors above before importing.\n\n');
        process.exitCode = 1;
        return;
      }

      // 3. Connect to database
      const cfg = loadConfig(options.config);
      const dbPath = options.db ? resolve(options.db) : resolve(cfg.output.dir, 'appmap.db');
      if (!existsSync(dbPath)) {
        process.stderr.write(`Error: Database not found at ${dbPath}. Run a crawl first with: appmap run\n`);
        process.exitCode = 1;
        return;
      }

      const db = openDb(dbPath);

      let runId: number;
      if (options.run) {
        runId = parseInt(options.run, 10);
      } else {
        const row = db.prepare('SELECT id FROM runs ORDER BY id DESC LIMIT 1').get() as
          | { id: number }
          | undefined;
        if (!row) {
          process.stderr.write('No runs found in database.\n');
          db.close();
          process.exitCode = 1;
          return;
        }
        runId = row.id;
      }

      try {
        const result = importSyntheticScenarios(db, runId, validation.data);
        db.close();

        process.stdout.write(`\n✅ Successfully ingested synthetic scenarios into Run #${result.runId}:\n`);
        process.stdout.write(`   New Draft Scenarios: ${result.importedCount}\n`);
        process.stdout.write(`   Updated Scenarios:   ${result.updatedCount}\n`);
        process.stdout.write(`   Status:              draft (@synthetic(llm))\n`);
        process.stdout.write(`\nNext Steps:\n`);
        process.stdout.write(`  - Review in Visual Studio HTML Studio: appmap serve\n`);
        process.stdout.write(`  - Export with drafts included:         appmap export --format pom --include-draft\n`);
        process.stdout.write(`  - Or approve scenarios in UI to export directly into CI/CD suite\n\n`);
      } catch (err) {
        db.close();
        process.stderr.write(`Error importing scenarios: ${String(err)}\n`);
        process.exitCode = 1;
      }
    });
}
