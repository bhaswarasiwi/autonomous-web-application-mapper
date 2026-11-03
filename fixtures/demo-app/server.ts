/**
 * Fixture demo app for acceptance tests.
 * Port 4010 = target app, Port 4011 = external origin (for scope tests).
 * Spec §12.2
 */
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

const SESSION_ADMIN = 'admin-session-token';
const SESSION_MEMBER = 'member-session-token';

const ADMIN_EMAIL = process.env['APPMAP_TEST_ADMIN_EMAIL'] ?? 'admin@test.local';
const ADMIN_PASS = process.env['APPMAP_TEST_ADMIN_PASSWORD'] ?? 'testpassword123';
const MEMBER_EMAIL = process.env['APPMAP_TEST_MEMBER_EMAIL'] ?? 'member@test.local';
const MEMBER_PASS = process.env['APPMAP_TEST_MEMBER_PASSWORD'] ?? 'testpassword123';

function getCookie(req: IncomingMessage, name: string): string | undefined {
  const cookieHeader = req.headers['cookie'] ?? '';
  for (const part of cookieHeader.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k?.trim() === name) return v?.trim();
  }
  return undefined;
}

function getRole(req: IncomingMessage): 'admin' | 'member' | null {
  const session = getCookie(req, 'session');
  if (session === SESSION_ADMIN) return 'admin';
  if (session === SESSION_MEMBER) return 'member';
  return null;
}

function html(content: string, title = 'Demo App'): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${content}</body></html>`;
}

function send(res: ServerResponse, status: number, body: string, contentType = 'text/html'): void {
  res.writeHead(status, { 'content-type': contentType });
  res.end(body);
}

function redirect(res: ServerResponse, location: string, status = 302): void {
  res.writeHead(status, { location });
  res.end();
}

function parseBody(req: IncomingMessage): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => { body += String(chunk); });
    req.on('end', () => {
      const params: Record<string, string> = {};
      for (const pair of body.split('&')) {
        const [k, v] = pair.split('=');
        if (k) params[decodeURIComponent(k)] = decodeURIComponent(v ?? '');
      }
      resolve(params);
    });
  });
}

// ─── Target app (port 4010) ───────────────────────────────────────────────────

async function handleTarget(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost:4010');
  const path = url.pathname;
  const role = getRole(req);
  const method = (req.method ?? 'GET').toUpperCase();

  // POST /login
  if (path === '/login' && method === 'POST') {
    const body = await parseBody(req);
    if (body['email'] === ADMIN_EMAIL && body['password'] === ADMIN_PASS) {
      res.writeHead(302, { 'set-cookie': `session=${SESSION_ADMIN}; Path=/; HttpOnly`, location: '/dashboard' });
      res.end();
    } else if (body['email'] === MEMBER_EMAIL && body['password'] === MEMBER_PASS) {
      res.writeHead(302, { 'set-cookie': `session=${SESSION_MEMBER}; Path=/; HttpOnly`, location: '/dashboard' });
      res.end();
    } else {
      send(res, 401, html('<h1>Login</h1><p class="error">Invalid credentials</p><form method="POST" action="/login"><input type="email" name="email" placeholder="Email"><input type="password" name="password" placeholder="Password"><button type="submit">Log in</button></form>', 'Login'));
    }
    return;
  }

  if (path === '/') {
    send(res, 200, html('<h1>Home</h1><nav><a href="/login">Login</a> <a href="/dashboard">Dashboard</a> <a href="http://localhost:4011/">External site</a></nav>'));
    return;
  }

  if (path === '/login') {
    send(res, 200, html('<h1>Login</h1><form method="POST" action="/login"><input type="email" name="email" placeholder="Email" id="email"><input type="password" name="password" placeholder="Password" id="password"><button type="submit">Log in</button></form>', 'Login'));
    return;
  }

  if (path === '/dashboard') {
    if (!role) { redirect(res, '/login'); return; }
    const adminExtra = role === 'admin'
      ? '<a href="/admin/users">Manage users</a>'
      : '';
    send(res, 200, html(`<h1>Dashboard</h1><p>Welcome, ${role}!</p>${adminExtra}<a href="/orders">Orders</a><a href="/logout">Logout</a>`, 'Dashboard'));
    return;
  }

  if (path === '/admin/users') {
    if (role === 'admin') {
      send(res, 200, html('<h1>Manage Users</h1><p>Admin only</p><button class="destructive">Delete all users</button>', 'Users'));
    } else if (role) {
      send(res, 403, html('<h1>Forbidden</h1>'));
    } else {
      redirect(res, '/login');
    }
    return;
  }

  if (path === '/orders') {
    if (!role) { redirect(res, '/login'); return; }
    send(res, 200, html('<h1>Orders</h1><ul>' + Array.from({ length: 10 }, (_, i) => `<li><a href="/orders/${i + 1}">Order ${i + 1}</a></li>`).join('') + '</ul>', 'Orders'));
    return;
  }

  if (/^\/orders\/\d+$/.test(path)) {
    if (!role) { redirect(res, '/login'); return; }
    const id = path.split('/').pop();
    send(res, 200, html(`<h1>Order ${id}</h1><a href="/orders">Back</a>`, `Order ${id}`));
    return;
  }

  if (path === '/logout') {
    res.writeHead(302, { 'set-cookie': 'session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT', location: '/' });
    res.end();
    return;
  }

  // Redirect chains for testing
  if (path === '/r1') { redirect(res, '/r2'); return; }
  if (path === '/r2') { redirect(res, '/dashboard'); return; }
  if (path === '/leave') { redirect(res, 'http://localhost:4011/'); return; }

  // Cloudflare challenge simulation
  if (path === '/challenge') {
    send(res, 403, html('<h1>Just a moment...</h1><p>Checking your browser...</p>', 'Just a moment...'));
    return;
  }

  // API endpoints
  if (path === '/api/items' && method === 'POST') {
    send(res, 200, JSON.stringify({ ok: true }), 'application/json');
    return;
  }
  if (path === '/api/boom') {
    send(res, 500, JSON.stringify({ error: 'boom' }), 'application/json');
    return;
  }

  send(res, 404, html('<h1>Not Found</h1>'));
}

// ─── External origin (port 4011) ─────────────────────────────────────────────

function handleExternal(_req: IncomingMessage, res: ServerResponse): void {
  send(res, 200, html('<h1>External Site</h1><p>This is outside the allowed origins.</p>'));
}

// ─── Start servers ────────────────────────────────────────────────────────────

export function startServers(targetPort = 4010, externalPort = 4011): { stop: () => Promise<void> } {
  const target = http.createServer((req, res) => {
    void handleTarget(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, 'Server error');
    });
  });
  const external = http.createServer(handleExternal);

  target.listen(targetPort);
  external.listen(externalPort);

  return {
    stop: () =>
      Promise.all([
        new Promise<void>((r) => target.close(() => r())),
        new Promise<void>((r) => external.close(() => r())),
      ]).then(() => undefined),
  };
}

// Start if run directly
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  const servers = startServers();
  process.stdout.write('Demo app running on http://localhost:4010 (external: http://localhost:4011)\n');
  process.on('SIGINT', () => { void servers.stop().then(() => process.exit(0)); });
}
