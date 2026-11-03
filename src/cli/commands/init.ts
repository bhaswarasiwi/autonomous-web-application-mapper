import type { Command } from 'commander';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEFAULT_CONFIG = `# AppMap configuration
# See docs/SPEC.md for all options.

target:
  env_name: staging
  base_url: https://staging.example.com
  allowed_origins:
    - https://staging.example.com
  hash_routing: false
  ignore_url_patterns:
    - "/logout"
    - "\\\\.(pdf|zip|csv|xlsx|docx)(\\\\?|$)"

roles:
  - name: guest
    auth: none
  - name: admin
    auth: form
    login_url: https://staging.example.com/login
    credentials_env:
      email: APPMAP_ADMIN_EMAIL
      password: APPMAP_ADMIN_PASSWORD
    login_selectors:
      email: null
      password: null
      submit: null
    success:
      url_not_matches: "/login"

limits:
  max_depth: 8
  max_states: 2000
  max_run_minutes: 120

browser:
  headless: true
  viewport:
    width: 1366
    height: 900
`;

const ENV_EXAMPLE = `# Copy this to .env and fill in your credentials
# NEVER commit .env to version control

APPMAP_ADMIN_EMAIL=admin@example.com
APPMAP_ADMIN_PASSWORD=changeme
`;

const GITIGNORE_ENTRIES = ['\n# AppMap', '.appmap/', '.env'];

export function registerInit(program: Command): void {
  program
    .command('init')
    .description('Scaffold appmap.config.yaml, .env.example, update .gitignore')
    .option('--config <path>', 'config file path', 'appmap.config.yaml')
    .action((opts: { config: string }) => {
      const configPath = resolve(opts.config);

      // Write config file
      if (existsSync(configPath)) {
        process.stdout.write(`Config already exists at ${configPath} — skipping.\n`);
      } else {
        writeFileSync(configPath, DEFAULT_CONFIG, 'utf-8');
        process.stdout.write(`Created ${configPath}\n`);
      }

      // Write .env.example
      if (!existsSync('.env.example')) {
        writeFileSync('.env.example', ENV_EXAMPLE, 'utf-8');
        process.stdout.write('Created .env.example\n');
      }

      // Update .gitignore
      const gitignorePath = resolve('.gitignore');
      const current = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf-8') : '';
      for (const entry of GITIGNORE_ENTRIES) {
        const line = entry.trim();
        if (!current.includes(line)) {
          appendFileSync(gitignorePath, entry + '\n');
        }
      }
      process.stdout.write('Updated .gitignore\n');
      process.stdout.write('\nDone! Next steps:\n');
      process.stdout.write('  1. Edit appmap.config.yaml\n');
      process.stdout.write('  2. Copy .env.example to .env and fill in credentials\n');
      process.stdout.write('  3. Run: appmap doctor\n');
    });
}
