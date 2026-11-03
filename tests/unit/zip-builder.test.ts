import { describe, it, expect } from 'vitest';
import { createZipBuffer } from '../../src/report/zip-builder.js';
import type { GeneratedFile } from '../../src/report/pom-generator.js';

describe('createZipBuffer', () => {
  it('creates valid ZIP buffer with correct signatures and entries', () => {
    const files: GeneratedFile[] = [
      { path: 'README.md', content: '# Sample Readme\nThis is a test file.' },
      { path: 'pages/LoginPage.ts', content: 'export class LoginPage {}' },
      { path: 'tests/login.feature', content: 'Feature: Login\n  Scenario: Success' },
    ];

    const buf = createZipBuffer(files);
    expect(buf).toBeInstanceOf(Buffer);
    expect(buf.length).toBeGreaterThan(100);

    // Verify local header signature for first file: 0x04034b50 (PK\x03\x04)
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);

    // Verify end of central directory signature at the end: 0x06054b50 (PK\x05\x06)
    const eocdSig = buf.readUInt32LE(buf.length - 22);
    expect(eocdSig).toBe(0x06054b50);

    // Verify entry count in EOCD
    const totalEntries = buf.readUInt16LE(buf.length - 12);
    expect(totalEntries).toBe(3);
  });

  it('handles empty files gracefully', () => {
    const files: GeneratedFile[] = [
      { path: 'empty.txt', content: '' },
    ];
    const buf = createZipBuffer(files);
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    const totalEntries = buf.readUInt16LE(buf.length - 12);
    expect(totalEntries).toBe(1);
  });
});
