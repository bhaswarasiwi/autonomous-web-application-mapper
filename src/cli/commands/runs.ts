import type { Command } from 'commander';
import { openDb } from '../../store/db.js';
import { listRuns } from '../../store/repos/index.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

export function registerRuns(program: Command): void {
  program
    .command('runs')
    .description('List all runs')
    .option('--config <path>', 'config file path', 'appmap.config.yaml')
    .option('--db <path>', 'SQLite database path (overrides config)')
    .action((opts: { config: string; db?: string }) => {
      const dbPath = opts.db ?? join('.appmap', 'appmap.db');
      if (!existsSync(dbPath)) {
        process.stdout.write('No runs yet. Run: appmap run\n');
        return;
      }
      const db = openDb(dbPath);
      const runs = listRuns(db);
      if (runs.length === 0) {
        process.stdout.write('No runs yet.\n');
        return;
      }
      process.stdout.write(
        `${'ID'.padEnd(6)} ${'Status'.padEnd(12)} ${'Started'.padEnd(25)} ${'Env'.padEnd(15)} URL\n`,
      );
      process.stdout.write('─'.repeat(80) + '\n');
      for (const r of runs) {
        process.stdout.write(
          `${String(r.id).padEnd(6)} ${r.status.padEnd(12)} ${r.started_at.padEnd(25)} ${r.env_name.padEnd(15)} ${r.base_url}\n`,
        );
      }
    });
}
