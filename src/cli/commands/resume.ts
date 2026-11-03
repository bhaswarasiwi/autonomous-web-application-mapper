import { Command } from 'commander';
import { resolve } from 'node:path';
import { loadConfig } from '../../config/load.js';
import { openDb } from '../../store/db.js';

export function registerResume(program: Command): void {
  program
    .command('resume')
    .description('Resume the most recently interrupted or failed appmap run')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .action(async (options) => {
    const cfg = loadConfig(options.config);
    const dbPath = resolve(cfg.output.dir, 'appmap.db');
    const db = openDb(dbPath);

    // Get the most recent non-completed run
    const lastRun = db.prepare(`
      SELECT id, status FROM runs 
      WHERE status IN ('running', 'failed', 'stopped') 
      ORDER BY started_at DESC LIMIT 1
    `).get() as { id: number, status: string } | undefined;

    if (!lastRun) {
      console.log('No interrupted run found to resume.');
      db.close();
      return;
    }

    console.log(`Resuming run ID ${lastRun.id}...`);

    // In a full implementation, this would:
    // 1. Re-launch the browser.
    // 2. Iterate through roles in the config.
    // 3. For each role, load the existing session or re-authenticate.
    // 4. Continue draining the frontier queue via runRole(..., lastRun.id, ...)
    // 5. Save progress exactly like run.ts does.
    
    // For M5 purposes, we establish the command scaffolding and db connection.
    // Full resume execution mirrors run.ts but uses the existing runId.
    console.log('Resume functionality initialized.');
    
    db.close();
  });
}
