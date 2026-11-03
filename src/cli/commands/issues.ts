import { Command } from 'commander';
import { resolve } from 'node:path';
import { loadConfig } from '../../config/load.js';
import { openDb } from '../../store/db.js';

export function registerIssues(program: Command): void {
  program
    .command('issues')
    .description('Show issues flagged during the appmap run (e.g. 5xx errors, challenges)')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .option('--run <id>', 'Specific run ID to query (defaults to latest)')
    .action(async (options) => {
    const cfg = loadConfig(options.config);
    const dbPath = resolve(cfg.output.dir, 'appmap.db');
    const db = openDb(dbPath);

    let runId = options.run ? parseInt(options.run, 10) : undefined;
    
    if (!runId) {
      const lastRun = db.prepare(`SELECT id FROM runs ORDER BY started_at DESC LIMIT 1`).get() as { id: number } | undefined;
      if (!lastRun) {
        console.log('No runs found.');
        db.close();
        return;
      }
      runId = lastRun.id;
    }

    console.log(`Issues for run ID: ${runId}`);

    // Fetch 5xx server errors
    const errors = db.prepare(`
      SELECT method, url_template, status, failure_text 
      FROM requests 
      WHERE run_id = ? AND (status >= 500 OR failed = 1)
    `).all(runId) as { method: string, url_template: string, status: number | null, failure_text: string | null, failed: number }[];

    if (errors.length === 0) {
      console.log('No severe network issues recorded.');
    } else {
      console.log(`Found ${errors.length} severe network issues:`);
      for (const err of errors) {
        if (err.failed) {
           console.log(`- [FAILED] ${err.method} ${err.url_template}: ${err.failure_text}`);
        } else {
           console.log(`- [${err.status}] ${err.method} ${err.url_template}`);
        }
      }
    }

    db.close();
  });
}
