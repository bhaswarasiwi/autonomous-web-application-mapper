import type { Command } from 'commander';
import { chromium } from 'playwright';
import { loadConfig } from '../../config/load.js';
import { PreflightError } from '../../util/index.js';

export function registerDoctor(program: Command): void {
  program
    .command('doctor')
    .description('Preflight checks: config, env vars, Playwright, connectivity')
    .option('--config <path>', 'config file path', 'appmap.config.yaml')
    .action(async (opts: { config: string }) => {
      const checks: Array<{ name: string; ok: boolean; msg: string }> = [];

      // 1. Config valid
      let cfg;
      try {
        cfg = loadConfig(opts.config);
        checks.push({ name: 'Config', ok: true, msg: `Loaded from ${opts.config}` });
      } catch (err) {
        checks.push({ name: 'Config', ok: false, msg: String(err) });
        printChecks(checks);
        throw new PreflightError('Config invalid — fix errors above');
      }

      // 2. Env vars present for form-auth roles
      let envOk = true;
      for (const role of cfg.roles) {
        if (role.auth === 'form') {
          const ev = role.credentials_env;
          const emailOk = !!process.env[ev.email];
          const passOk = !!process.env[ev.password];
          if (!emailOk || !passOk) {
            checks.push({
              name: `Env vars (${role.name})`,
              ok: false,
              msg: `Missing: ${!emailOk ? ev.email : ''} ${!passOk ? ev.password : ''}`.trim(),
            });
            envOk = false;
          } else {
            checks.push({
              name: `Env vars (${role.name})`,
              ok: true,
              msg: `${ev.email}, ${ev.password} present`,
            });
          }
        }
      }

      // 3. Playwright Chromium installed
      try {
        const browser = await chromium.launch({ headless: true });
        await browser.close();
        checks.push({ name: 'Playwright Chromium', ok: true, msg: 'Installed and launches OK' });
      } catch (err) {
        checks.push({ name: 'Playwright Chromium', ok: false, msg: String(err) });
        envOk = false;
      }

      // 4. base_url reachable + Cloudflare check
      let cloudflareSeen = false;
      try {
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        const response = await page.goto(cfg.target.base_url, { timeout: 15000 }).catch(() => null);
        const title = await page.title().catch(() => '');
        await browser.close();

        // Cloudflare challenge detection
        const cfHeader = response?.headers()['cf-mitigated'];
        if (
          cfHeader === 'challenge' ||
          /just a moment|attention required|checking your browser/i.test(title)
        ) {
          cloudflareSeen = true;
          checks.push({
            name: 'Connectivity',
            ok: false,
            msg: `Cloudflare challenge detected at ${cfg.target.base_url} — is WARP connected?`,
          });
        } else if (response && response.status() < 500) {
          checks.push({
            name: 'Connectivity',
            ok: true,
            msg: `${cfg.target.base_url} → HTTP ${response.status()}`,
          });
        } else {
          checks.push({
            name: 'Connectivity',
            ok: false,
            msg: `Unexpected status ${response?.status() ?? 'null'} at ${cfg.target.base_url}`,
          });
        }
      } catch (err) {
        checks.push({ name: 'Connectivity', ok: false, msg: String(err) });
      }

      printChecks(checks);

      const allOk = checks.every((c) => c.ok);
      if (!allOk) {
        if (cloudflareSeen) {
          throw new PreflightError(
            'Cloudflare challenge detected — connect WARP and retry, or check that the base_url is correct',
          );
        }
        if (!envOk) {
          throw new PreflightError('Preflight failed — see errors above');
        }
        throw new PreflightError('Preflight failed — see errors above');
      }

      process.stdout.write('\nAll checks passed ✓\n');
    });
}

function printChecks(checks: Array<{ name: string; ok: boolean; msg: string }>): void {
  process.stdout.write('\nAppMap Doctor\n');
  process.stdout.write('─'.repeat(50) + '\n');
  for (const c of checks) {
    const icon = c.ok ? '✓' : '✗';
    process.stdout.write(`  ${icon} ${c.name}: ${c.msg}\n`);
  }
}
