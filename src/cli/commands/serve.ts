import type { Command } from 'commander';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, writeFileSync, existsSync, rmSync, symlinkSync, lstatSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { exec, spawn, type ChildProcess } from 'node:child_process';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { openDb } from '../../store/db.js';
import { loadConfig } from '../../config/load.js';
import { exportHtml, buildAiPromptZipBuffer } from '../../report/exporters.js';
import { listRuns, getLatestRun, updateTransitionReviewStatus } from '../../store/repos/index.js';
import { buildPlaywrightZipBuffer, exportPlaywrightSuite } from '../../report/playwright-exporter.js';
import { validateSyntheticScenarios } from '../../report/aiPromptSchema.js';
import { importSyntheticScenarios } from '../../report/scenario-importer.js';

interface CrawlStatus {
  running: boolean;
  logs: string[];
  runId: number | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

let activeCrawl: CrawlStatus = {
  running: false,
  logs: [],
  runId: null,
  error: null,
  startedAt: null,
  finishedAt: null,
};

let activeCrawlProcess: ChildProcess | null = null;

interface TestStatus {
  running: boolean;
  logs: string[];
  exitCode: number | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

let activeTestRun: TestStatus = {
  running: false,
  logs: [],
  exitCode: null,
  error: null,
  startedAt: null,
  finishedAt: null,
};

function parseJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

export function registerServe(program: Command): void {
  program
    .command('serve')
    .description('Serve interactive AppMap Visual Studio on a local web server with UI execution')
    .option('-c, --config <path>', 'Path to config file', 'appmap.config.yaml')
    .option('--port <number>', 'Port to listen on', '4050')
    .option('--file <path>', 'Path to HTML report', 'report.html')
    .option('--run <id>', 'Specific run ID (if generating report on the fly)')
    .option('--fresh', 'Force re-generate report from database before serving')
    .action(async (options) => {
      const port = parseInt(options.port, 10) || 4050;
      const filePath = resolve(options.file);
      const configPath = resolve(options.config);

      const generateReportForRun = (rId?: number): boolean => {
        try {
          if (!existsSync(configPath)) return false;
          const cfg = loadConfig(configPath);
          const dbPath = resolve(cfg.output.dir, 'appmap.db');
          if (!existsSync(dbPath)) return false;
          const db = openDb(dbPath);

          let targetRunId = rId;
          if (!targetRunId) {
            const latest = getLatestRun(db);
            if (!latest) {
              db.close();
              return false;
            }
            targetRunId = latest.id;
          }

          const htmlContent = exportHtml(db, targetRunId);
          writeFileSync(filePath, htmlContent, 'utf-8');
          db.close();
          return true;
        } catch (err) {
          process.stderr.write(`Error generating report: ${String(err)}\n`);
          return false;
        }
      };

      // Generate report if missing or --fresh or --run specified
      if (!existsSync(filePath) || options.fresh || options.run) {
        process.stdout.write(`Generating fresh report for ${options.file}...\n`);
        const runIdParam = options.run ? parseInt(options.run, 10) : undefined;
        generateReportForRun(runIdParam);
      }

      const server = createServer(async (req, res) => {
        // Handle CORS preflight
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          });
          res.end();
          return;
        }

        const reqUrl = new URL(req.url ?? '/', `http://localhost:${port}`);
        const pathname = reqUrl.pathname;

        // API: Get Crawl Status & Live Logs
        if (pathname === '/api/status' && req.method === 'GET') {
          sendJson(res, 200, activeCrawl);
          return;
        }

        // API: Force Stop Exploration (Run)
        if (pathname === '/api/stop' && req.method === 'POST') {
          if (!activeCrawl.running || !activeCrawlProcess) {
            sendJson(res, 400, { error: 'Tidak ada proses eksplorasi yang sedang berjalan.' });
            return;
          }

          const procToKill = activeCrawlProcess;
          activeCrawlProcess = null;
          activeCrawl.running = false;
          activeCrawl.finishedAt = new Date().toISOString();
          activeCrawl.logs.push(`[${new Date().toLocaleTimeString()}] 🛑 Eksplorasi dihentikan paksa oleh pengguna (Force Stopped).`);

          try {
            if (process.platform === 'win32' && procToKill.pid) {
              exec(`taskkill /pid ${procToKill.pid} /T /F`);
            } else {
              procToKill.kill('SIGTERM');
            }
          } catch (kErr) {
            activeCrawl.logs.push(`[ERR] Warning kill process: ${String(kErr)}`);
          }

          // Immediately generate report with whatever states were discovered so far
          try {
            const refreshedCfg = loadConfig(configPath);
            const dbPath = resolve(refreshedCfg.output.dir, 'appmap.db');
            const db = openDb(dbPath);
            const latest = getLatestRun(db);
            if (latest) {
              db.prepare(`UPDATE runs SET status = 'stopped', stop_reason = 'force_stopped_by_user', finished_at = datetime('now') WHERE id = ? AND status = 'running'`).run(latest.id);
              activeCrawl.runId = latest.id;
              const htmlContent = exportHtml(db, latest.id);
              writeFileSync(filePath, htmlContent, 'utf-8');
              activeCrawl.logs.push(`[${new Date().toLocaleTimeString()}] 📊 Hasil sementara berhasil diekspor ke report.`);
            }
            db.close();
          } catch (e) {
            activeCrawl.logs.push(`[ERR] Gagal generate report setelah force stop: ${String(e)}`);
          }

          sendJson(res, 200, { ok: true, message: 'Eksplorasi berhasil dihentikan. Hasil parsial disimpan ke report.' });
          return;
        }

        // API: List Available Runs
        if (pathname === '/api/runs' && req.method === 'GET') {
          try {
            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 200, { runs: [] });
              return;
            }
            const db = openDb(dbPath);
            const runs = listRuns(db);
            db.close();
            sendJson(res, 200, { runs });
          } catch (err) {
            sendJson(res, 500, { error: String(err), runs: [] });
          }
          return;
        }

        // API: Reset Database (Clean)
        if (pathname === '/api/clean' && req.method === 'POST') {
          if (activeCrawl.running) {
            sendJson(res, 400, { error: 'Tidak dapat membersihkan database saat crawl sedang berjalan.' });
            return;
          }

          try {
            let outputDir = '.appmap';
            try {
              const cfg = loadConfig(configPath);
              outputDir = cfg.output.dir;
            } catch {
              // fallback
            }

            const dir = resolve(outputDir);
            for (const f of ['appmap.db', 'appmap.db-wal', 'appmap.db-shm']) {
              const p = join(dir, f);
              if (existsSync(p)) rmSync(p, { force: true });
            }
            const sess = join(dir, 'sessions');
            if (existsSync(sess)) rmSync(sess, { recursive: true, force: true });

            sendJson(res, 200, { ok: true, message: 'Database berhasil di-reset.' });
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Update Transition Review Status (Phase 3)
        if (pathname === '/api/transitions/review' && req.method === 'POST') {
          try {
            const body = await parseJsonBody(req);
            const transitionId = Number(body['transitionId']);
            const reviewStatus = String(body['reviewStatus']);
            if (!transitionId || !['draft', 'approved', 'has_changed', 'rejected', 'needs_review'].includes(reviewStatus)) {
              sendJson(res, 400, { error: 'Invalid transitionId or reviewStatus' });
              return;
            }

            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 404, { error: 'Database not found' });
              return;
            }

            const db = openDb(dbPath);
            updateTransitionReviewStatus(db, transitionId, reviewStatus as any);
            db.close();

            sendJson(res, 200, { ok: true, transitionId, reviewStatus });
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Get Playwright Test Run Status & Live Logs
        if (pathname === '/api/test/status' && req.method === 'GET') {
          sendJson(res, 200, activeTestRun);
          return;
        }

        // API: Export Playwright Suite as ZIP (Direct Download)
        if (pathname === '/api/export/zip' && req.method === 'GET') {
          try {
            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 404, { error: 'Database belum ada. Silakan lakukan crawl terlebih dahulu.' });
              return;
            }
            const db = openDb(dbPath);
            let targetRunId = reqUrl.searchParams.get('run') ? parseInt(reqUrl.searchParams.get('run')!, 10) : undefined;
            if (!targetRunId) {
              const latest = getLatestRun(db);
              if (latest) targetRunId = latest.id;
            }
            if (!targetRunId) {
              db.close();
              sendJson(res, 404, { error: 'Belum ada run yang tercatat.' });
              return;
            }

            const zipBuf = buildPlaywrightZipBuffer(db, targetRunId, cfg.target?.base_url);
            db.close();

            res.writeHead(200, {
              'Content-Type': 'application/zip',
              'Content-Disposition': `attachment; filename="playwright-suite-run${targetRunId}.zip"`,
              'Content-Length': zipBuf.length,
            });
            res.end(zipBuf);
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Export AI Prompt Chunks as ZIP (Direct Download)
        if (pathname === '/api/export/ai-prompt-zip' && req.method === 'GET') {
          try {
            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 404, { error: 'Database belum ada. Silakan lakukan crawl terlebih dahulu.' });
              return;
            }
            const db = openDb(dbPath);
            let targetRunId = reqUrl.searchParams.get('run') ? parseInt(reqUrl.searchParams.get('run')!, 10) : undefined;
            if (!targetRunId) {
              const latest = getLatestRun(db);
              if (latest) targetRunId = latest.id;
            }
            if (!targetRunId) {
              db.close();
              sendJson(res, 404, { error: 'Belum ada run yang tercatat.' });
              return;
            }

            const outDir = resolve(cfg.output.dir, 'ai-prompt');
            const zipBuf = buildAiPromptZipBuffer(db, targetRunId, { outDir });
            db.close();

            res.writeHead(200, {
              'Content-Type': 'application/zip',
              'Content-Disposition': `attachment; filename="ai-prompt-run${targetRunId}.zip"`,
              'Content-Length': zipBuf.length,
            });
            res.end(zipBuf);
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Upload and Import Synthetic Scenarios JSON
        if (pathname === '/api/scenarios/upload' && req.method === 'POST') {
          try {
            const body = await parseJsonBody(req);
            const scenarios = body['scenarios'] || body;

            const validation = validateSyntheticScenarios(scenarios);
            if (!validation.success || !validation.data) {
              sendJson(res, 400, {
                error: 'Validasi skenario gagal.',
                details: validation.errors,
              });
              return;
            }

            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 404, { error: 'Database belum ada. Lakukan crawl terlebih dahulu.' });
              return;
            }

            const db = openDb(dbPath);
            let targetRunId = Number(body['runId']) || 0;
            if (!targetRunId) {
              const latest = getLatestRun(db);
              if (latest) targetRunId = latest.id;
            }
            if (!targetRunId) {
              db.close();
              sendJson(res, 404, { error: 'Belum ada run yang tercatat.' });
              return;
            }

            const result = importSyntheticScenarios(db, targetRunId, validation.data);

            // Regenerate HTML report so new scenarios appear immediately
            const htmlContent = exportHtml(db, targetRunId);
            writeFileSync(filePath, htmlContent, 'utf-8');
            db.close();

            sendJson(res, 200, {
              ok: true,
              runId: result.runId,
              importedCount: result.importedCount,
              updatedCount: result.updatedCount,
              scenarioKeys: result.scenarioKeys,
              message: `Berhasil mengimpor ${result.importedCount} skenario baru dan memperbarui ${result.updatedCount} skenario.`,
            });
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Run Playwright Tests in Background
        if (pathname === '/api/test/run' && req.method === 'POST') {
          if (activeTestRun.running) {
            sendJson(res, 400, { error: 'Pengujian Playwright sedang berjalan. Mohon tunggu hingga selesai.' });
            return;
          }

          try {
            const body = await parseJsonBody(req);
            const isHeaded = Boolean(body['headed']);
            const scope = typeof body['scope'] === 'string' ? body['scope'] : 'all';

            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (!existsSync(dbPath)) {
              sendJson(res, 400, { error: 'Database belum ada. Lakukan crawl terlebih dahulu.' });
              return;
            }

            const db = openDb(dbPath);
            const latest = getLatestRun(db);
            if (!latest) {
              db.close();
              sendJson(res, 400, { error: 'Belum ada run di database.' });
              return;
            }

            // Sync latest suite files into ./playwright-suite
            exportPlaywrightSuite(db, latest.id, './playwright-suite', cfg.target?.base_url);
            db.close();

            activeTestRun = {
              running: true,
              logs: [`[${new Date().toLocaleTimeString()}] Memulai Playwright test (Scope: ${scope}, Headed: ${isHeaded})...`],
              exitCode: null,
              error: null,
              startedAt: new Date().toISOString(),
              finishedAt: null,
            };

            const suiteDir = resolve('./playwright-suite');
            const testArgs = ['playwright', 'test'];
            if (isHeaded) testArgs.push('--headed');
            if (scope === 'api') testArgs.push('tests/api');
            if (scope === 'e2e') testArgs.push('tests/e2e');

            // Ensure playwright-suite/node_modules resolves to root node_modules.
            // ESM `import` does NOT honour NODE_PATH, so we create a junction/symlink
            // instead, which is the portable Node-native solution.
            const rootNodeModules = resolve('node_modules');
            const suiteNodeModules = resolve(suiteDir, 'node_modules');
            if (!existsSync(suiteNodeModules)) {
              try {
                // 'junction' works on Windows without admin rights; 'dir' fallback for Unix
                const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
                symlinkSync(rootNodeModules, suiteNodeModules, symlinkType);
                activeTestRun.logs.push(`[${new Date().toLocaleTimeString()}] 🔗 Linked node_modules → playwright-suite/node_modules`);
              } catch (linkErr) {
                activeTestRun.logs.push(`[${new Date().toLocaleTimeString()}] ⚠️ Gagal membuat symlink node_modules: ${String(linkErr)}`);
              }
            } else {
              // Verify it actually points somewhere (could be a stale junction)
              try {
                lstatSync(suiteNodeModules);
              } catch {
                activeTestRun.logs.push(`[${new Date().toLocaleTimeString()}] ⚠️ playwright-suite/node_modules ada tapi tidak valid, lewati.`);
              }
            }

            const isWin = process.platform === 'win32';
            const cmdArgs = isWin ? ['/d', '/s', '/c', `npx ${testArgs.join(' ')}`] : testArgs.slice(1);

            const child = spawn(
              isWin ? (process.env.COMSPEC || 'cmd.exe') : 'npx',
              isWin ? cmdArgs : testArgs.slice(1),
              {
                cwd: suiteDir,
                env: {
                  ...process.env,
                  BASE_URL: cfg.target?.base_url,
                },
                shell: false,
              },
            );

            child.stdout?.on('data', (d) => {
              const lines = d.toString().split('\n').filter((l: string) => l.trim().length > 0);
              for (const line of lines) {
                activeTestRun.logs.push(line);
              }
              if (activeTestRun.logs.length > 500) activeTestRun.logs = activeTestRun.logs.slice(-500);
            });

            child.stderr?.on('data', (d) => {
              const lines = d.toString().split('\n').filter((l: string) => l.trim().length > 0);
              for (const line of lines) {
                activeTestRun.logs.push(`[ERR] ${line}`);
              }
            });

            child.on('close', (code) => {
              activeTestRun.running = false;
              activeTestRun.exitCode = code;
              activeTestRun.finishedAt = new Date().toISOString();
              if (code === 0) {
                activeTestRun.logs.push(`[${new Date().toLocaleTimeString()}] ✅ Seluruh test Playwright lolos (PASSED)!`);
              } else {
                activeTestRun.error = `Test Playwright selesai (exit code: ${code}).`;
                activeTestRun.logs.push(`[${new Date().toLocaleTimeString()}] ❌ ${activeTestRun.error}`);
              }
            });

            sendJson(res, 200, { ok: true, message: 'Playwright test dimulai di latar belakang.' });
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // API: Start Exploration (Run)
        if (pathname === '/api/run' && req.method === 'POST') {
          if (activeCrawl.running) {
            sendJson(res, 400, { error: 'Eksplorasi sedang berjalan. Mohon tunggu hingga selesai.' });
            return;
          }

          try {
            const body = await parseJsonBody(req);
            const baseUrl = typeof body['baseUrl'] === 'string' ? body['baseUrl'].trim() : '';
            if (!baseUrl) {
              sendJson(res, 400, { error: 'Target Base URL harus diisi.' });
              return;
            }

            // Update configuration file
            const rawConfig = readFileSync(configPath, 'utf-8');
            const cfg = parseYaml(rawConfig) as {
              target?: Record<string, unknown>;
              limits?: Record<string, unknown>;
              browser?: Record<string, unknown>;
              roles?: unknown[];
              timing?: Record<string, unknown>;
              safety?: Record<string, unknown>;
              output?: Record<string, unknown>;
            };
            
            cfg.target = cfg.target || {};
            cfg.target['base_url'] = baseUrl;
            const parsedOrigin = new URL(baseUrl).origin;
            cfg.target['allowed_origins'] = [parsedOrigin];

            if (body['maxStates']) {
              cfg.limits = cfg.limits || {};
              cfg.limits['max_states'] = parseInt(String(body['maxStates']), 10);
            }
            if (body['maxDepth']) {
              cfg.limits = cfg.limits || {};
              cfg.limits['max_depth'] = parseInt(String(body['maxDepth']), 10);
            }
            if (body['headless'] !== undefined) {
              cfg.browser = cfg.browser || {};
              cfg.browser['headless'] = Boolean(body['headless']);
            }

            if (body['sessionTitle']) {
              cfg.target['env_name'] = String(body['sessionTitle']).trim();
            }

            let resolvedLoginUrl = baseUrl;
            const loginUrlInput = typeof body['loginUrl'] === 'string' ? body['loginUrl'].trim() : '';
            if (loginUrlInput) {
              try {
                resolvedLoginUrl = new URL(loginUrlInput, baseUrl).toString();
              } catch {
                resolvedLoginUrl = baseUrl;
              }
            }

            const authType = body['authType'] || 'form';
            if (authType === 'none') {
              cfg.roles = [{ name: 'guest', auth: 'none', seed_urls: [] }];
            } else {
              cfg.roles = [
                { name: 'guest', auth: 'none', seed_urls: [] },
                {
                  name: 'admin',
                  auth: 'form',
                  login_url: resolvedLoginUrl,
                  credentials_env: { email: 'APPMAP_ADMIN_EMAIL', password: 'APPMAP_ADMIN_PASSWORD' },
                  login_selectors: { email: null, password: null, submit: null },
                  success: { url_not_matches: '/login' },
                  seed_urls: [],
                },
              ];
            }

            const adv = body['advanced'] as Record<string, unknown> | undefined;
            if (adv && typeof adv === 'object') {
              cfg.timing = cfg.timing || {};
              if (adv['actionTimeoutMs']) cfg.timing['action_timeout_ms'] = Number(adv['actionTimeoutMs']);
              if (adv['settleMs']) cfg.timing['settle_ms'] = Number(adv['settleMs']);
              if (adv['maxRunMinutes']) {
                cfg.limits = cfg.limits || {};
                cfg.limits['max_run_minutes'] = Number(adv['maxRunMinutes']);
              }
              if (adv['hoverBudget'] !== undefined) {
                cfg.limits = cfg.limits || {};
                cfg.limits['hover_budget_per_state'] = Number(adv['hoverBudget']);
              }
              if (adv['blockedDestructive'] !== undefined) {
                cfg.safety = cfg.safety || {};
                cfg.safety['blocked_destructive'] = Number(adv['blockedDestructive']) as 0 | 1;
              }
              if (Array.isArray(adv['ignorePatterns']) && adv['ignorePatterns'].length > 0) {
                cfg.target['ignore_url_patterns'] = adv['ignorePatterns'] as string[];
              }
              if (Array.isArray(adv['seedUrls']) && adv['seedUrls'].length > 0) {
                const extraSeeds = adv['seedUrls'] as string[];
                for (const r of (cfg.roles as Array<{ seed_urls?: string[] }>)) {
                  r.seed_urls = [...(r.seed_urls || []), ...extraSeeds];
                }
              }
            }

            if (body['signup'] && typeof body['signup'] === 'object') {
              const outDir = resolve((cfg.output?.['dir'] as string) || './.appmap');
              try {
                mkdirSync(outDir, { recursive: true });
                writeFileSync(join(outDir, 'signup_profile.json'), JSON.stringify(body['signup'], null, 2), 'utf-8');
              } catch {
                // ignore signup profile write error
              }
            }

            // Custom Request Headers
            if (body['headers']) {
              cfg.browser = cfg.browser || {};
              const extraHeaders: Record<string, string> = {};
              if (typeof body['headers'] === 'string') {
                const lines = body['headers'].split('\n');
                for (const line of lines) {
                  const idx = line.indexOf(':');
                  if (idx > 0) {
                    const k = line.slice(0, idx).trim();
                    const v = line.slice(idx + 1).trim();
                    if (k && v) extraHeaders[k] = v;
                  }
                }
              } else if (typeof body['headers'] === 'object' && body['headers'] !== null) {
                Object.assign(extraHeaders, body['headers']);
              }
              cfg.browser['extra_http_headers'] = extraHeaders;
            }

            writeFileSync(configPath, stringifyYaml(cfg), 'utf-8');

            // Synchronize login credentials & signup profile to .env
            const envPath = resolve('.env');
            let envText = existsSync(envPath) ? readFileSync(envPath, 'utf-8') : '';
            let envUpdated = false;

            const email = typeof body['email'] === 'string' ? body['email'].trim() : '';
            const password = typeof body['password'] === 'string' ? body['password'].trim() : '';
            if (email) {
              if (envText.includes('APPMAP_ADMIN_EMAIL=')) {
                envText = envText.replace(/APPMAP_ADMIN_EMAIL=.*/g, `APPMAP_ADMIN_EMAIL=${email}`);
              } else {
                envText += `\nAPPMAP_ADMIN_EMAIL=${email}`;
              }
              process.env['APPMAP_ADMIN_EMAIL'] = email;
              envUpdated = true;
            }
            if (password) {
              if (envText.includes('APPMAP_ADMIN_PASSWORD=')) {
                envText = envText.replace(/APPMAP_ADMIN_PASSWORD=.*/g, `APPMAP_ADMIN_PASSWORD=${password}`);
              } else {
                envText += `\nAPPMAP_ADMIN_PASSWORD=${password}`;
              }
              process.env['APPMAP_ADMIN_PASSWORD'] = password;
              envUpdated = true;
            }

            if (body['signup'] && typeof body['signup'] === 'object') {
              const su = body['signup'] as Record<string, string>;
              const signupKeys: Record<string, string> = {
                APPMAP_SIGNUP_TITLE: su['title'] || '',
                APPMAP_SIGNUP_NAME: su['name'] || '',
                APPMAP_SIGNUP_EMAIL: su['email'] || '',
                APPMAP_SIGNUP_PASSWORD: su['password'] || '',
                APPMAP_SIGNUP_COUNTRY: su['country'] || '',
                APPMAP_SIGNUP_PROVINCE: su['province'] || '',
                APPMAP_SIGNUP_CITY: su['city'] || '',
                APPMAP_SIGNUP_ADDRESS: su['address'] || '',
                APPMAP_SIGNUP_POSTCODE: su['postcode'] || '',
                APPMAP_SIGNUP_DOB: su['dob'] || '',
                APPMAP_SIGNUP_PHONE: su['phone'] || '',
                APPMAP_SIGNUP_CC_NUMBER: su['cc_number'] || '',
                APPMAP_SIGNUP_CC_EXP: su['cc_exp'] || '',
                APPMAP_SIGNUP_CC_CVC: su['cc_cvc'] || '',
                APPMAP_SIGNUP_CC_NAME: su['cc_name'] || '',
                APPMAP_SIGNUP_CC_ZIP: su['cc_zip'] || '',
              };

              for (const [k, v] of Object.entries(signupKeys)) {
                if (v) {
                  if (envText.includes(`${k}=`)) {
                    envText = envText.replace(new RegExp(`${k}=.*`, 'g'), `${k}=${v}`);
                  } else {
                    envText += `\n${k}=${v}`;
                  }
                  process.env[k] = v;
                  envUpdated = true;
                }
              }
            }

            if (envUpdated) {
              writeFileSync(envPath, envText.trim() + '\n', 'utf-8');
            }

            // Launch exploration in background child process using direct Node binary (No DEP0190 shell warning)
            activeCrawl = {
              running: true,
              logs: [`[${new Date().toLocaleTimeString()}] Memulai eksplorasi target: ${baseUrl}...`],
              runId: null,
              error: null,
              startedAt: new Date().toISOString(),
              finishedAt: null,
            };

            const tsxCli = resolve('node_modules', 'tsx', 'dist', 'cli.mjs');
            const entryCli = resolve('src', 'cli', 'index.ts');

            const child = existsSync(tsxCli)
              ? spawn(process.execPath, [tsxCli, entryCli, 'run', '--config', configPath], {
                  cwd: process.cwd(),
                  env: { ...process.env },
                  shell: false,
                })
              : spawn(
                  process.platform === 'win32' ? (process.env.COMSPEC || 'cmd.exe') : 'sh',
                  process.platform === 'win32'
                    ? ['/d', '/s', '/c', `node node_modules/tsx/dist/cli.mjs src/cli/index.ts run --config "${configPath}"`]
                    : ['-c', `node node_modules/tsx/dist/cli.mjs src/cli/index.ts run --config "${configPath}"`],
                  { cwd: process.cwd(), env: { ...process.env }, shell: false },
                );

            activeCrawlProcess = child;

            child.stdout.on('data', (d) => {
              const lines = d.toString().split('\n').filter((l: string) => l.trim().length > 0);
              for (const line of lines) {
                activeCrawl.logs.push(line);
              }
              if (activeCrawl.logs.length > 500) activeCrawl.logs = activeCrawl.logs.slice(-500);
            });

            child.stderr.on('data', (d) => {
              const lines = d.toString().split('\n').filter((l: string) => l.trim().length > 0);
              for (const line of lines) {
                activeCrawl.logs.push(`[ERR] ${line}`);
              }
            });

            child.on('close', (code) => {
              const wasKilled = activeCrawlProcess === null;
              activeCrawlProcess = null;
              activeCrawl.running = false;
              activeCrawl.finishedAt = new Date().toISOString();
              if (wasKilled) {
                // Already handled in /api/stop
                return;
              }
              if (code === 0) {
                activeCrawl.logs.push(`[${new Date().toLocaleTimeString()}] ✅ Eksplorasi selesai dengan sukses!`);
                try {
                  const refreshedCfg = loadConfig(configPath);
                  const dbPath = resolve(refreshedCfg.output.dir, 'appmap.db');
                  const db = openDb(dbPath);
                  const latest = getLatestRun(db);
                  if (latest) {
                    activeCrawl.runId = latest.id;
                    const htmlContent = exportHtml(db, latest.id);
                    writeFileSync(filePath, htmlContent, 'utf-8');
                  }
                  db.close();
                } catch (e) {
                  activeCrawl.logs.push(`[ERR] Gagal generate report: ${String(e)}`);
                }
              } else {
                const errLogs = activeCrawl.logs.filter((l) => l.includes('[ERR]') || l.includes('Error:') || l.includes('AuthError'));
                const specificMsg = errLogs.length > 0 ? errLogs[errLogs.length - 1]!.replace('[ERR] ', '').trim() : '';
                activeCrawl.error = specificMsg
                  ? `Eksplorasi gagal (code ${code}): ${specificMsg}`
                  : `Proses eksplorasi berhenti dengan error (exit code: ${code}).`;
                activeCrawl.logs.push(`[${new Date().toLocaleTimeString()}] ❌ ${activeCrawl.error}`);
              }
            });

            sendJson(res, 200, { ok: true, message: 'Eksplorasi dimulai di latar belakang.' });
          } catch (err) {
            sendJson(res, 500, { error: String(err) });
          }
          return;
        }

        // Serve HTML Report (Dynamic if ?run= is present)
        const runQuery = reqUrl.searchParams.get('run');
        if (runQuery) {
          const runIdNum = parseInt(runQuery, 10);
          try {
            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            const db = openDb(dbPath);
            const dynamicHtml = exportHtml(db, runIdNum);
            db.close();
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache',
            });
            res.end(dynamicHtml);
            return;
          } catch (err) {
            // fallback to default file
          }
        }

        try {
          // Dynamic serve: Always serve fresh HTML from SQLite latest run when available!
          try {
            const cfg = loadConfig(configPath);
            const dbPath = resolve(cfg.output.dir, 'appmap.db');
            if (existsSync(dbPath)) {
              const db = openDb(dbPath);
              const latest = getLatestRun(db);
              if (latest) {
                const dynamicHtml = exportHtml(db, latest.id);
                db.close();
                try {
                  writeFileSync(filePath, dynamicHtml, 'utf-8');
                } catch {
                  // ignore background cache write error
                }
                res.writeHead(200, {
                  'Content-Type': 'text/html; charset=utf-8',
                  'Cache-Control': 'no-cache, no-store, must-revalidate',
                  'Pragma': 'no-cache',
                  'Expires': '0',
                });
                res.end(dynamicHtml);
                return;
              }
              db.close();
            }
          } catch {
            // Fallback to static file below
          }

          if (!existsSync(filePath)) {
            generateReportForRun();
          }

          if (existsSync(filePath)) {
            const content = readFileSync(filePath, 'utf-8');
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              'Pragma': 'no-cache',
            });
            res.end(content);
          } else {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!DOCTYPE html><html><body style="font-family: sans-serif; background: #090d16; color: #fff; padding: 40px; text-align: center;">
              <h2>AppMap Visual Studio</h2>
              <p style="color: #9ca3af;">Belum ada hasil eksplorasi (report.html belum dibuat).</p>
              <p>Silakan mulai eksplorasi pertama Anda via CLI: <code>npm run dev -- run</code></p>
            </body></html>`);
          }
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end(`Server Error: ${String(err)}`);
        }
      });

      server.listen(port, () => {
        const url = `http://localhost:${port}/`;
        process.stdout.write(`\n🚀 AppMap Visual Studio is running at: ${url}\n`);
        process.stdout.write(`Press Ctrl+C to stop the server.\n\n`);

        // Automatically launch browser
        const cmd = process.platform === 'win32' ? `start ${url}` : `open ${url}`;
        exec(cmd, () => {/* ignore */});
      });
    });
}
