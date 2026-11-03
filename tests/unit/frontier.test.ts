import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FrontierQueue } from '../../src/explore/frontier.js';
import { openDb } from '../../src/store/db.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rmSync, mkdirSync } from 'node:fs';
import type { Db } from '../../src/store/db.js';

let db: Db;
let testDir: string;
let queue: FrontierQueue;

beforeEach(() => {
  testDir = join(tmpdir(), `frontier-test-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });
  db = openDb(join(testDir, 'test.db'));
  queue = new FrontierQueue(db);
  
  // Setup FK dependencies manually for test
  db.exec("INSERT INTO runs (id, env_name, base_url, status, started_at, tool_version, config_json) VALUES (1, 't', 't', 'running', 't', 't', '{}')");
  db.exec("INSERT INTO roles (id, name) VALUES (1, 'r')");
  db.exec("INSERT INTO pages (id, run_id, origin, route_template, first_seen_url) VALUES (1, 1, 'o', 't', 'u')");
  db.exec("INSERT INTO states (id, run_id, page_id, kind, fingerprint, content_hash, depth, url_raw, restore_json, first_role_id, created_at) VALUES (1, 1, 1, 'page', 'f', 'c', 0, 'u', '{}', 1, 't')");
  db.exec("INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit) VALUES (1, 1, 'e1', 'a', 0, 0)");
  db.exec("INSERT INTO elements (id, state_id, element_key, tag, is_destructive, is_mutating_submit) VALUES (2, 1, 'e2', 'a', 0, 0)");
});

afterEach(() => {
  db.close();
  rmSync(testDir, { recursive: true, force: true });
});

describe('FrontierQueue', () => {
  it('enqueues and dequeues in BFS order (depth ASC, id ASC)', () => {
    // Add depth 1
    queue.enqueue({ run_id: 1, role_id: 1, state_id: 1, element_id: 2, depth: 1, plan: 'click' });
    // Add depth 0
    queue.enqueue({ run_id: 1, role_id: 1, state_id: 1, element_id: 1, depth: 0, plan: 'click' });
    
    expect(queue.countPending(1, 1)).toBe(2);

    const first = queue.next(1, 1);
    expect(first?.depth).toBe(0); // depth 0 should come first
    expect(first?.element_id).toBe(1);

    const second = queue.next(1, 1);
    expect(second?.depth).toBe(1);
    expect(second?.element_id).toBe(2);

    const third = queue.next(1, 1);
    expect(third).toBeUndefined();
  });

  it('marks items correctly', () => {
    const { id } = queue.enqueue({ run_id: 1, role_id: 1, state_id: 1, element_id: 1, depth: 0, plan: 'click' });
    const item = queue.next(1, 1);
    expect(item?.status).toBe('in_progress');
    
    queue.mark(id, 'done', 'success');
    
    const row = db.prepare('SELECT status, note FROM frontier WHERE id = ?').get(id) as any;
    expect(row.status).toBe('done');
    expect(row.note).toBe('success');
  });

  it('prevents duplicate enqueueing', () => {
    const { isNew: new1 } = queue.enqueue({ run_id: 1, role_id: 1, state_id: 1, element_id: 1, depth: 0, plan: 'click' });
    const { isNew: new2 } = queue.enqueue({ run_id: 1, role_id: 1, state_id: 1, element_id: 1, depth: 0, plan: 'click' });
    
    expect(new1).toBe(true);
    expect(new2).toBe(false);
    expect(queue.countPending(1, 1)).toBe(1);
  });
});
