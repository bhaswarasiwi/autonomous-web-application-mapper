import { describe, it, expect } from 'vitest';
import { sha256, sha1, normalizeText, normalizeForKey, nowIso, truncate } from '../../src/util/index.js';

describe('sha256', () => {
  it('returns 64-char hex string', () => {
    expect(sha256('hello')).toHaveLength(64);
  });
  it('is deterministic', () => {
    expect(sha256('abc')).toBe(sha256('abc'));
  });
});

describe('sha1', () => {
  it('returns 40-char hex string', () => {
    expect(sha1('hello')).toHaveLength(40);
  });
});

describe('normalizeText', () => {
  it('lowercases and trims', () => {
    expect(normalizeText('  HELLO  ')).toBe('hello');
  });
  it('replaces digit runs with #', () => {
    expect(normalizeText('Order 12345')).toBe('order #');
  });
  it('collapses whitespace', () => {
    expect(normalizeText('a  b   c')).toBe('a b c');
  });
  it('truncates to maxLen', () => {
    expect(normalizeText('a'.repeat(100), 10)).toHaveLength(10);
  });
});

describe('normalizeForKey', () => {
  it('removes digits for stable keys', () => {
    expect(normalizeForKey('Item 42')).toBe('item #');
  });
});

describe('nowIso', () => {
  it('returns ISO 8601 UTC string', () => {
    const iso = nowIso();
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});

describe('truncate', () => {
  it('does not truncate short strings', () => {
    expect(truncate('hi', 10)).toBe('hi');
  });
  it('truncates long strings', () => {
    expect(truncate('hello world', 5)).toBe('hello…');
  });
});
