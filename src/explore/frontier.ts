import type { Db } from '../store/db.js';
import { nowIso } from '../util/index.js';

export interface FrontierItem {
  id: number;
  run_id: number;
  role_id: number;
  state_id: number;
  element_id: number;
  depth: number;
  plan: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
  attempts: number;
}

export class FrontierQueue {
  constructor(private db: Db) {}

  enqueue(
    item: Omit<FrontierItem, 'id' | 'status' | 'attempts'>,
  ): { id: number; isNew: boolean } {
    const existing = this.db
      .prepare('SELECT id FROM frontier WHERE run_id = ? AND state_id = ? AND element_id = ?')
      .get(item.run_id, item.state_id, item.element_id) as { id: number } | undefined;

    if (existing) return { id: existing.id, isNew: false };

    const res = this.db
      .prepare(
        `INSERT INTO frontier (run_id, role_id, state_id, element_id, depth, plan, status, updated_at)
         VALUES (@run_id, @role_id, @state_id, @element_id, @depth, @plan, 'pending', @updated_at)`,
      )
      .run({ ...item, updated_at: nowIso() });

    return { id: res.lastInsertRowid as number, isNew: true };
  }

  next(runId: number, roleId: number): FrontierItem | undefined {
    // BFS order: lowest depth first, then lowest id (oldest)
    const item = this.db
      .prepare(
        `SELECT * FROM frontier
         WHERE run_id = ? AND role_id = ? AND status = 'pending'
         ORDER BY depth ASC, id ASC
         LIMIT 1`,
      )
      .get(runId, roleId) as FrontierItem | undefined;

    if (item) {
      this.db
        .prepare(`UPDATE frontier SET status = 'in_progress', updated_at = ? WHERE id = ?`)
        .run(nowIso(), item.id);
      item.status = 'in_progress';
    }
    return item;
  }

  mark(id: number, status: FrontierItem['status'], note?: string): void {
    if (status === 'failed') {
      this.db
        .prepare(`UPDATE frontier SET status = ?, attempts = attempts + 1, note = ?, updated_at = ? WHERE id = ?`)
        .run(status, note ?? null, nowIso(), id);
    } else {
      this.db
        .prepare(`UPDATE frontier SET status = ?, note = ?, updated_at = ? WHERE id = ?`)
        .run(status, note ?? null, nowIso(), id);
    }
  }

  countPending(runId: number, roleId: number): number {
    const row = this.db
      .prepare(`SELECT count(*) as c FROM frontier WHERE run_id = ? AND role_id = ? AND status = 'pending'`)
      .get(runId, roleId) as { c: number };
    return row.c;
  }
}
