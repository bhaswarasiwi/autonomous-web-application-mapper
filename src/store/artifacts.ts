import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class ArtifactStore {
  private baseDir: string;

  constructor(outputDir: string) {
    this.baseDir = join(outputDir, 'artifacts');
  }

  /** Store content and return relative path (content-addressed, deduped) */
  store(content: string | Buffer, ext: string): string {
    const hash = createHash('sha256')
      .update(typeof content === 'string' ? content : content)
      .digest('hex');
    const prefix = hash.slice(0, 2);
    const dir = join(this.baseDir, prefix);
    mkdirSync(dir, { recursive: true });
    const filename = `${hash}.${ext}`;
    const fullPath = join(dir, filename);
    const relativePath = `artifacts/${prefix}/${filename}`;
    // Write only if not already there (content-addressed dedup)
    try {
      writeFileSync(fullPath, content, { flag: 'wx' });
    } catch (e: unknown) {
      const err = e as NodeJS.ErrnoException;
      if (err.code !== 'EEXIST') throw e;
    }
    return relativePath;
  }
}
