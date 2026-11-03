import { Command } from 'commander';
import { loadConfig } from '../../config/load.js';
import { openDb } from '../../store/db.js';
import { launchBrowser, closeBrowser } from '../../browser/launcher.js';
import { runRole } from '../../explore/orchestrator.js';
import { runAccessProbes } from '../../explore/access-probe.js';
import { resolve } from 'node:path';

export function registerRun(program: Command): void {
  program
    .command('run')
    .description('Start exploring the application')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .action(async (options) => {
    const cfg = loadConfig(options.config);
    const dbPath = resolve(cfg.output.dir, 'appmap.db');
    const db = openDb(dbPath);

    // Initialize run in DB
    const res = db.prepare(`
      INSERT INTO runs (env_name, base_url, status, started_at, tool_version, config_json)
      VALUES (?, ?, 'running', datetime('now'), '0.1.0', ?)
    `).run(cfg.target.env_name, cfg.target.base_url, JSON.stringify(cfg));
    
    const runId = res.lastInsertRowid as number;

    const launcher = await launchBrowser(cfg);

    try {
      for (const role of cfg.roles) {
        // Upsert role
        const roleRes = db.prepare(`
          INSERT OR IGNORE INTO roles (name) VALUES (?)
        `).run(role.name);
        
        let roleId = roleRes.lastInsertRowid as number;
        if (roleRes.changes === 0) {
          const row = db.prepare('SELECT id FROM roles WHERE name = ?').get(role.name) as { id: number };
          roleId = row.id;
        }

        // Run exploration
        await runRole(role, launcher.page, db, runId, roleId, cfg);

        // Run access probes
        await runAccessProbes(role, launcher.page, db, runId, roleId, cfg);
      }

      db.prepare(`UPDATE runs SET status = 'completed', finished_at = datetime('now') WHERE id = ?`).run(runId);
      console.log('Run completed successfully.');
    } catch (e) {
      db.prepare(`UPDATE runs SET status = 'failed', stop_reason = ?, finished_at = datetime('now') WHERE id = ?`)
        .run(String(e), runId);
      console.error('Run failed:', e);
      process.exitCode = 1;
    } finally {
      await closeBrowser(launcher);
      db.close();
    }
  });
}
