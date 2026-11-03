import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BrowserContext } from 'playwright';

export function sessionPath(outputDir: string, envName: string, roleName: string): string {
  return join(outputDir, 'sessions', envName, `${roleName}.json`);
}

export function sessionExists(outputDir: string, envName: string, roleName: string): boolean {
  return existsSync(sessionPath(outputDir, envName, roleName));
}

export async function saveSession(
  context: BrowserContext,
  outputDir: string,
  envName: string,
  roleName: string,
): Promise<void> {
  const path = sessionPath(outputDir, envName, roleName);
  mkdirSync(dirname(path), { recursive: true });
  const state = await context.storageState();
  // Never log session contents — write directly to file
  writeFileSync(path, JSON.stringify(state), { encoding: 'utf-8', mode: 0o600 });
  try {
    chmodSync(path, 0o600); // chmod 600 — Windows ignores this silently
  } catch {
    /* Windows does not support Unix permissions */
  }
}

export function loadSessionState(
  outputDir: string,
  envName: string,
  roleName: string,
): object {
  const path = sessionPath(outputDir, envName, roleName);
  return JSON.parse(readFileSync(path, 'utf-8')) as object;
}
