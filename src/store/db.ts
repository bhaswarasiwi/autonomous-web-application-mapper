import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Db = DatabaseSync;

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_FILE = join(__dirname, 'migrations', '001_init.sql');

export function openDb(dbPath: string): Db {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return db;
}

function runMigrations(db: Db): void {
  const sql = readFileSync(MIGRATION_FILE, 'utf-8');
  const statements = sql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('--'));
  for (const stmt of statements) {
    db.exec(stmt + ';');
  }

  // Gracefully ensure extra API & security columns exist on requests table
  try { db.exec('ALTER TABLE requests ADD COLUMN url_raw TEXT;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE requests ADD COLUMN request_headers_json TEXT;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE requests ADD COLUMN response_headers_json TEXT;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE requests ADD COLUMN security_audit_json TEXT;'); } catch { /* ignore */ }

  // Gracefully ensure deterministic identity & review columns exist
  try { db.exec('ALTER TABLE states ADD COLUMN state_key TEXT;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE states ADD COLUMN display_title TEXT;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE states ADD COLUMN identity_weak INTEGER NOT NULL DEFAULT 0;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE states ADD COLUMN obs_count INTEGER NOT NULL DEFAULT 1;'); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE states ADD COLUMN mismatch_count INTEGER NOT NULL DEFAULT 0;'); } catch { /* ignore */ }

  try { db.exec('ALTER TABLE elements ADD COLUMN logical_name TEXT;'); } catch { /* ignore */ }

  try { db.exec('ALTER TABLE transitions ADD COLUMN scenario_key TEXT;'); } catch { /* ignore */ }
  try { db.exec("ALTER TABLE transitions ADD COLUMN review_status TEXT NOT NULL DEFAULT 'draft';"); } catch { /* ignore */ }
  try { db.exec('ALTER TABLE transitions ADD COLUMN content_hash TEXT;'); } catch { /* ignore */ }

  try {
    db.exec(`CREATE TABLE IF NOT EXISTS state_aliases (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id         INTEGER NOT NULL REFERENCES runs(id),
      old_state_key  TEXT NOT NULL,
      new_state_key  TEXT NOT NULL,
      created_at     TEXT NOT NULL
    );`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_state_aliases_run ON state_aliases (run_id, old_state_key);');
  } catch { /* ignore */ }

  // Gracefully migrate transitions table CHECK constraint to include 'fill'
  try {
    const tableDef = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transitions'").get() as { sql: string } | undefined;
    if (tableDef && tableDef.sql && !tableDef.sql.includes("'fill'")) {
      db.exec('PRAGMA foreign_keys = OFF;');
      db.exec(`
        CREATE TABLE IF NOT EXISTS transitions_new (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id           INTEGER NOT NULL REFERENCES runs(id),
          role_id          INTEGER NOT NULL REFERENCES roles(id),
          from_state_id    INTEGER NOT NULL REFERENCES states(id),
          to_state_id      INTEGER REFERENCES states(id),
          element_id       INTEGER REFERENCES elements(id),
          action           TEXT NOT NULL CHECK (action IN ('click','goto','hover','none','fill')),
          outcome          TEXT NOT NULL CHECK (outcome IN ('navigated','overlay_opened','inline_change','toast_shown','noop','external','blocked','error')),
          outcome_detail   TEXT,
          opened_new_tab   INTEGER NOT NULL DEFAULT 0,
          replay_json      TEXT NOT NULL,
          url_before       TEXT,
          url_after        TEXT,
          http_status      INTEGER,
          duration_ms      INTEGER,
          scenario_key     TEXT,
          review_status    TEXT NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft','approved','rejected','has_changed','needs_review')),
          content_hash     TEXT,
          observed_at      TEXT NOT NULL
        );
        INSERT INTO transitions_new (
          id, run_id, role_id, from_state_id, to_state_id, element_id, action, outcome,
          outcome_detail, opened_new_tab, replay_json, url_before, url_after,
          http_status, duration_ms, scenario_key, review_status, content_hash, observed_at
        )
        SELECT
          id, run_id, role_id, from_state_id, to_state_id, element_id, action, outcome,
          outcome_detail, opened_new_tab, replay_json, url_before, url_after,
          http_status, duration_ms, scenario_key, review_status, content_hash, observed_at
        FROM transitions;
        DROP TABLE transitions;
        ALTER TABLE transitions_new RENAME TO transitions;
        CREATE INDEX IF NOT EXISTS idx_transitions_from ON transitions (from_state_id);
      `);
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } catch { /* ignore migration errors */ }
}

export function getSchemaVersion(db: Db): string {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as
    | { value: string }
    | undefined;
  return row?.value ?? '0';
}
