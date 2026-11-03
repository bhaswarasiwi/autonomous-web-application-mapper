import { deflateRawSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { GeneratedFile } from './pom-generator.js';

/**
 * Lightweight, zero-dependency pure TypeScript in-memory ZIP archiver.
 * Uses native Node zlib (deflateRawSync + crc32) to generate valid PKZip files.
 */
export function createZipBuffer(files: GeneratedFile[]): Buffer {
  const localHeaders: Buffer[] = [];
  const centralHeaders: Buffer[] = [];
  let currentOffset = 0;

  // DOS timestamp for Jan 1, 2026 00:00:00
  const dosTime = (0 << 11) | (0 << 5) | 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const file of files) {
    // Normalize path to forward slashes without leading slash
    const normPath = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const filenameBuf = Buffer.from(normPath, 'utf-8');
    const contentBuf = Buffer.from(file.content, 'utf-8');

    const fileCrc = crc32(contentBuf);
    const compressed = deflateRawSync(contentBuf);
    const isDeflated = compressed.length < contentBuf.length;

    const dataToStore = isDeflated ? compressed : contentBuf;
    const compressionMethod = isDeflated ? 8 : 0;
    const compressedSize = dataToStore.length;
    const uncompressedSize = contentBuf.length;

    // Local Header (30 bytes + filename length)
    const localHeader = Buffer.alloc(30 + filenameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // flags: UTF-8 filename
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(fileCrc, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(filenameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field len
    filenameBuf.copy(localHeader, 30);

    const localRecord = Buffer.concat([localHeader, dataToStore]);
    localHeaders.push(localRecord);

    // Central Directory Header (46 bytes + filename length)
    const centralHeader = Buffer.alloc(46 + filenameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(0x0314, 4); // version made by (Unix / 2.0)
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // flags: UTF-8
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(fileCrc, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(filenameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt16LE(0, 38); // external attrs (lower 16)
    centralHeader.writeUInt16LE(0o100644, 40); // external attrs (upper 16 unix permissions -rw-r--r--)
    centralHeader.writeUInt32LE(currentOffset, 42); // local header offset
    filenameBuf.copy(centralHeader, 46);

    centralHeaders.push(centralHeader);
    currentOffset += localRecord.length;
  }

  const centralDirBuffer = Buffer.concat(centralHeaders);
  const centralDirSize = centralDirBuffer.length;
  const centralDirOffset = currentOffset;

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(files.length, 8); // entries on disk
  eocd.writeUInt16LE(files.length, 10); // total entries
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localHeaders, centralDirBuffer, eocd]);
}

export function writeZipFile(outPath: string, files: GeneratedFile[]): void {
  const buf = createZipBuffer(files);
  writeFileSync(resolve(outPath), buf);
}
