/**
 * Thin synchronous SQLite adapter over the native node:sqlite module (Node ≥ 22).
 * This file is the single import point so that the rest of the code never imports
 * 'node:sqlite' directly — Vitest/Vite can alias this file to itself without
 * trying to bundle a built-in specifier.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { DatabaseSync } = (await import('node:sqlite')) as any;

export type DbStatement = {
  get(...params: (string | number | null | bigint | Buffer)[]): Record<string, unknown> | undefined;
  all(...params: (string | number | null | bigint | Buffer)[]): Record<string, unknown>[];
  run(
    ...params: (string | number | null | bigint | Buffer | Record<string, unknown>)[]
  ): { lastInsertRowid: number | bigint; changes: number };
};

export type DbHandle = {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  close(): void;
};

export function openDatabase(path: string): DbHandle {
  return new DatabaseSync(path) as DbHandle;
}
