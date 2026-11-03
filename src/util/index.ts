import { createHash } from 'node:crypto';

// ─── Hashing ─────────────────────────────────────────────────────────────────

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function sha1(input: string): string {
  return createHash('sha1').update(input).digest('hex');
}

// ─── Text normalization ───────────────────────────────────────────────────────

/** Normalize text for fingerprinting: lowercase, trim, collapse spaces, digit runs → #, strip emoji, truncate */
export function normalizeText(text: string, maxLen = 80): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

/** Normalize text for element key: stable, no dynamic digits */
export function normalizeForKey(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .slice(0, 60);
}

/** Sanitize dynamic inventory counters (e.g. "(6) POLO", "6 POLO", "(6)\nPOLO", " (6)") from element names */
export function sanitizeCatalogCounter(text: string): string {
  return text
    .replace(/^\(\d+\)\s*/, '')
    .replace(/^\d+\s+(?=[A-Za-z])/, '')
    .replace(/\s*\(\d+\)$/, '')
    .trim();
}

// ─── Time ────────────────────────────────────────────────────────────────────

export function nowIso(): string {
  return new Date().toISOString();
}

export function elapsedMs(start: number): number {
  return Date.now() - start;
}

// ─── Typed errors ────────────────────────────────────────────────────────────

export class AppMapError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class ConfigError extends AppMapError {
  constructor(message: string) {
    super(message, 2);
  }
}

export class PreflightError extends AppMapError {
  constructor(message: string) {
    super(message, 3);
  }
}

export class AuthError extends AppMapError {
  constructor(message: string) {
    super(message, 4);
  }
}

export class ScopeError extends AppMapError {
  constructor(message: string) {
    super(message, 1);
  }
}

export class ReplayError extends AppMapError {
  constructor(message: string) {
    super(message, 1);
  }
}

export class ActionError extends AppMapError {
  constructor(message: string) {
    super(message, 1);
  }
}

// ─── Misc helpers ─────────────────────────────────────────────────────────────

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
