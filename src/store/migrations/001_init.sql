PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  env_name     TEXT NOT NULL,
  base_url     TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('running','completed','stopped','failed')),
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  app_version  TEXT,
  tool_version TEXT NOT NULL,
  config_json  TEXT NOT NULL,
  stop_reason  TEXT
);

CREATE TABLE IF NOT EXISTS roles (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS pages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER NOT NULL REFERENCES runs(id),
  origin         TEXT NOT NULL,
  route_template TEXT NOT NULL,
  module         TEXT,
  first_seen_url TEXT NOT NULL,
  title          TEXT,
  UNIQUE (run_id, origin, route_template)
);

CREATE TABLE IF NOT EXISTS states (
  id                          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id                      INTEGER NOT NULL REFERENCES runs(id),
  page_id                     INTEGER NOT NULL REFERENCES pages(id),
  parent_state_id             INTEGER REFERENCES states(id),
  kind                        TEXT NOT NULL CHECK (kind IN ('page','modal','drawer','popover')),
  fingerprint                 TEXT NOT NULL,
  content_hash                TEXT NOT NULL,
  depth                       INTEGER NOT NULL,
  title                       TEXT,
  url_raw                     TEXT NOT NULL,
  root_locator                TEXT,
  url_restorable              INTEGER NOT NULL DEFAULT 0,
  restore_json                TEXT NOT NULL,
  aria_path                   TEXT,
  html_path                   TEXT,
  screenshot_path             TEXT,
  discovered_via_transition_id INTEGER,
  first_role_id               INTEGER NOT NULL REFERENCES roles(id),
  state_key                   TEXT,
  display_title               TEXT,
  identity_weak               INTEGER NOT NULL DEFAULT 0,
  obs_count                   INTEGER NOT NULL DEFAULT 1,
  mismatch_count              INTEGER NOT NULL DEFAULT 0,
  created_at                  TEXT NOT NULL,
  UNIQUE (run_id, fingerprint)
);

CREATE TABLE IF NOT EXISTS state_access (
  state_id     INTEGER NOT NULL REFERENCES states(id),
  role_id      INTEGER NOT NULL REFERENCES roles(id),
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (state_id, role_id)
);

CREATE TABLE IF NOT EXISTS elements (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  state_id             INTEGER NOT NULL REFERENCES states(id),
  element_key          TEXT NOT NULL,
  tag                  TEXT NOT NULL,
  role                 TEXT,
  accessible_name      TEXT,
  text                 TEXT,
  input_type           TEXT,
  href_raw             TEXT,
  href_normalized      TEXT,
  hint_text            TEXT,
  hint_source          TEXT,
  is_destructive       INTEGER NOT NULL DEFAULT 0,
  destructive_reason   TEXT,
  is_mutating_submit   INTEGER NOT NULL DEFAULT 0,
  group_key            TEXT,
  group_size           INTEGER,
  attributes_json      TEXT,
  logical_name         TEXT,
  UNIQUE (state_id, element_key)
);

CREATE TABLE IF NOT EXISTS element_access (
  element_id INTEGER NOT NULL REFERENCES elements(id),
  role_id    INTEGER NOT NULL REFERENCES roles(id),
  visible    INTEGER NOT NULL,
  enabled    INTEGER NOT NULL,
  PRIMARY KEY (element_id, role_id)
);

CREATE TABLE IF NOT EXISTS locators (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  element_id      INTEGER NOT NULL REFERENCES elements(id),
  strategy        TEXT NOT NULL CHECK (strategy IN ('testid','role','label','placeholder','text','css','xpath')),
  expression      TEXT NOT NULL,
  rank            INTEGER NOT NULL,
  unique_in_state INTEGER NOT NULL,
  stability_score REAL NOT NULL,
  UNIQUE (element_id, strategy, expression)
);

CREATE TABLE IF NOT EXISTS transitions (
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

CREATE TABLE IF NOT EXISTS state_aliases (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER NOT NULL REFERENCES runs(id),
  old_state_key  TEXT NOT NULL,
  new_state_key  TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_state_aliases_run ON state_aliases (run_id, old_state_key);

CREATE TABLE IF NOT EXISTS redirects (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER NOT NULL REFERENCES runs(id),
  transition_id  INTEGER REFERENCES transitions(id),
  state_id       INTEGER REFERENCES states(id),
  probe_id       INTEGER REFERENCES access_probes(id),
  hop_index      INTEGER NOT NULL,
  url_raw        TEXT NOT NULL,
  url_normalized TEXT NOT NULL,
  status_code    INTEGER,
  kind           TEXT NOT NULL CHECK (kind IN ('http','js','meta')),
  in_scope       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        INTEGER NOT NULL REFERENCES runs(id),
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  transition_id INTEGER REFERENCES transitions(id),
  state_id      INTEGER REFERENCES states(id),
  method        TEXT NOT NULL,
  url_template  TEXT NOT NULL,
  origin        TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  status        INTEGER,
  content_type  TEXT,
  has_auth_header INTEGER NOT NULL DEFAULT 0,
  is_third_party  INTEGER NOT NULL DEFAULT 0,
  failed          INTEGER NOT NULL DEFAULT 0,
  failure_text    TEXT,
  duration_ms     INTEGER,
  observed_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS endpoints (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id          INTEGER NOT NULL REFERENCES runs(id),
  method          TEXT NOT NULL,
  origin          TEXT NOT NULL,
  path_template   TEXT NOT NULL,
  hit_count       INTEGER NOT NULL DEFAULT 0,
  status_codes_json TEXT NOT NULL DEFAULT '{}',
  first_seen_at   TEXT NOT NULL,
  UNIQUE (run_id, method, origin, path_template)
);

CREATE TABLE IF NOT EXISTS endpoint_usage (
  endpoint_id   INTEGER NOT NULL REFERENCES endpoints(id),
  transition_id INTEGER REFERENCES transitions(id),
  state_id      INTEGER REFERENCES states(id),
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  UNIQUE (endpoint_id, transition_id, state_id, role_id)
);

CREATE TABLE IF NOT EXISTS ui_observations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER NOT NULL REFERENCES runs(id),
  transition_id  INTEGER REFERENCES transitions(id),
  state_id       INTEGER REFERENCES states(id),
  element_id     INTEGER REFERENCES elements(id),
  kind           TEXT NOT NULL CHECK (kind IN ('toast','tooltip','hint','banner','native_dialog','inline_message')),
  severity       TEXT CHECK (severity IN ('info','success','warning','error','unknown')),
  text_normalized TEXT NOT NULL,
  text_raw       TEXT,
  role_attr      TEXT,
  visible_ms     INTEGER,
  observed_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_refs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        INTEGER NOT NULL REFERENCES runs(id),
  from_state_id INTEGER REFERENCES states(id),
  element_id    INTEGER REFERENCES elements(id),
  transition_id INTEGER REFERENCES transitions(id),
  url_raw       TEXT NOT NULL,
  origin        TEXT NOT NULL,
  reason        TEXT NOT NULL CHECK (reason IN ('out_of_scope_link','out_of_scope_redirect','other_env_host')),
  observed_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS access_probes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       INTEGER NOT NULL REFERENCES runs(id),
  page_id      INTEGER NOT NULL REFERENCES pages(id),
  role_id      INTEGER NOT NULL REFERENCES roles(id),
  url_used     TEXT NOT NULL,
  final_url    TEXT,
  http_status  INTEGER,
  outcome      TEXT NOT NULL CHECK (outcome IN ('reachable','redirected_login','redirected_other','denied_401','denied_403','not_found','error','external_stop')),
  observed_at  TEXT NOT NULL,
  UNIQUE (run_id, page_id, role_id)
);

CREATE TABLE IF NOT EXISTS issues (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id              INTEGER NOT NULL REFERENCES runs(id),
  role_id             INTEGER REFERENCES roles(id),
  state_id            INTEGER REFERENCES states(id),
  transition_id       INTEGER REFERENCES transitions(id),
  type                TEXT NOT NULL CHECK (type IN (
    'console_error','page_error','http_4xx','http_5xx','request_failed','timeout','blank_page',
    'broken_link','cloudflare_challenge','session_expired','scope_stop','external_host_link',
    'action_failed','overlay_not_closable','replay_failed','fingerprint_unstable'
  )),
  severity            TEXT NOT NULL CHECK (severity IN ('low','medium','high')),
  message             TEXT NOT NULL,
  evidence_json       TEXT,
  screenshot_path     TEXT,
  needs_manual_recheck INTEGER NOT NULL DEFAULT 1,
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS frontier (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER NOT NULL REFERENCES runs(id),
  role_id    INTEGER NOT NULL REFERENCES roles(id),
  state_id   INTEGER NOT NULL REFERENCES states(id),
  element_id INTEGER NOT NULL REFERENCES elements(id),
  depth      INTEGER NOT NULL,
  plan       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('pending','in_progress','done','skipped','failed')),
  attempts   INTEGER NOT NULL DEFAULT 0,
  note       TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (run_id, state_id, element_id)
);

CREATE INDEX IF NOT EXISTS idx_frontier_next    ON frontier   (run_id, role_id, status, depth, id);
CREATE INDEX IF NOT EXISTS idx_states_page      ON states     (page_id);
CREATE INDEX IF NOT EXISTS idx_elements_state   ON elements   (state_id);
CREATE INDEX IF NOT EXISTS idx_transitions_from ON transitions (from_state_id);
CREATE INDEX IF NOT EXISTS idx_requests_transition ON requests (transition_id);
CREATE INDEX IF NOT EXISTS idx_issues_run       ON issues     (run_id, needs_manual_recheck);

INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
