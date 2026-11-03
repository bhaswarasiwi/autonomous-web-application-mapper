import type { Command } from 'commander';
import { rmSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { loadConfig } from '../../config/load.js';

export function registerClean(program: Command): void {
  program
    .command('clean')
    .description('Reset database to start fresh from Run #1 and State #1')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .option('--all', 'Also delete cached sessions and screenshots/artifacts')
    .action((options) => {
      let outputDir = '.appmap';
      try {
        const cfg = loadConfig(options.config);
        outputDir = cfg.output.dir;
      } catch {
        // Fallback to default .appmap if config cannot be parsed
      }

      const dir = resolve(outputDir);
      const dbPath = join(dir, 'appmap.db');
      const walPath = join(dir, 'appmap.db-wal');
      const shmPath = join(dir, 'appmap.db-shm');

      let removedFiles = 0;
      for (const p of [dbPath, walPath, shmPath]) {
        if (existsSync(p)) {
          rmSync(p, { force: true });
          removedFiles++;
        }
      }

      if (options.all) {
        const sessionsDir = join(dir, 'sessions');
        if (existsSync(sessionsDir)) {
          rmSync(sessionsDir, { recursive: true, force: true });
        }
        const artifactsDir = join(dir, 'artifacts');
        if (existsSync(artifactsDir)) {
          rmSync(artifactsDir, { recursive: true, force: true });
        }
      }

      process.stdout.write(`\n✓ Database AppMap berhasil di-reset (${removedFiles} file dibersihkan dari ${dir}).\n`);
      process.stdout.write(`  Run berikutnya akan dimulai bersih dari Run #1 dan State #1 (S1) hingga akhir.\n\n`);
    });
}
