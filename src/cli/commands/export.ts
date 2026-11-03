import { Command } from 'commander';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { loadConfig } from '../../config/load.js';
import { openDb } from '../../store/db.js';
import {
  exportJson,
  exportMermaid,
  exportTree,
  exportMatrix,
  exportContext,
  exportAiDebug,
  exportHtml,
  exportAiPrompt,
} from '../../report/exporters.js';
import { exportPlaywrightSuite, exportPlaywrightZip } from '../../report/playwright-exporter.js';

export function registerExport(program: Command): void {
  program
    .command('export')
    .description('Export crawl results in various formats')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .option('--run <id>', 'Specific run ID (defaults to latest)')
    .option(
      '--format <format>',
      'Output format: json | mermaid | tree | matrix | context | ai-debug | html | pom | playwright | zip | ai-prompt',
      'json',
    )
    .option('--out <file>', 'Output file or directory path (defaults to stdout or ./playwright-suite)')
    .option('--include-draft', 'Include unapproved/draft scenarios in BDD export (defaults to only approved)', false)
    .action(async (options: { config: string; run?: string; format: string; out?: string; includeDraft?: boolean }) => {
      const cfg = loadConfig(options.config);
      const dbPath = resolve(cfg.output.dir, 'appmap.db');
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

      const suiteOptions = { includeDraft: Boolean(options.includeDraft) };

      if (options.format === 'zip' || options.format === 'playwright-zip') {
        const outZip = options.out || './playwright-suite.zip';
        const result = exportPlaywrightZip(db, runId, outZip, cfg.target?.base_url, suiteOptions);
        db.close();
        process.stdout.write(`✅ Successfully exported standalone Playwright Suite ZIP to ${result.zipPath}\n`);
        process.stdout.write(`   Total Files inside archive: ${result.fileCount}\n`);
        return;
      }

      if (options.format === 'pom' || options.format === 'playwright') {
        const outDir = options.out || './playwright-suite';
        const result = exportPlaywrightSuite(db, runId, outDir, cfg.target?.base_url, suiteOptions);
        db.close();
        process.stdout.write(`✅ Successfully exported Playwright Test Suite to ${result.outDir}\n`);
        process.stdout.write(`   Pages (POM): ${result.nodeCount}\n`);
        process.stdout.write(`   Modules (Clusters): ${result.clusterCount}\n`);
        process.stdout.write(`   Domain APIs: ${result.apiCount}\n`);
        process.stdout.write(`   Total Files: ${result.files.length}\n`);
        return;
      }

      if (options.format === 'ai-prompt') {
        const outDir = options.out ? resolve(options.out) : resolve(cfg.output.dir, 'ai-prompt');
        const result = exportAiPrompt(db, runId, { outDir });
        db.close();
        process.stdout.write(`✅ Successfully exported AI Prompt chunks to ${result.outDir}\n`);
        process.stdout.write(`   Total Parts: ${result.chunkCount}\n`);
        process.stdout.write(`   Estimated Total Tokens: ${result.totalTokens}\n`);
        process.stdout.write(`   Manifest: ${result.manifestPath}\n`);
        return;
      }

      let output: string;
      switch (options.format) {
        case 'json':
          output = exportJson(db, runId);
          break;
        case 'mermaid':
          output = exportMermaid(db, runId);
          break;
        case 'tree':
          output = exportTree(db, runId);
          break;
        case 'matrix':
          output = exportMatrix(db, runId);
          break;
        case 'context':
          output = exportContext(db, runId);
          break;
        case 'ai-debug':
          output = exportAiDebug(db, runId);
          break;
        case 'html':
          output = exportHtml(db, runId);
          break;
        default:
          process.stderr.write(`Unknown format "${options.format}". Use: json|mermaid|tree|matrix|context|ai-debug|html|pom|playwright\n`);
          db.close();
          process.exitCode = 1;
          return;
      }

      db.close();

      if (options.out) {
        writeFileSync(resolve(options.out), output, 'utf-8');
      } else {
        process.stdout.write(output + '\n');
      }
    });
}
