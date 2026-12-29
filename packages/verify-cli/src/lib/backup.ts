// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Ensures `~/.wireseal` and `~/.wireseal/backups` exist as real directories
 * (never symlinks) locked down to mode `0700`.
 */
export async function ensureSecureBackupDir(homeDir: string): Promise<string> {
  const wiresealDir = path.join(homeDir, '.wireseal');
  const backupsDir = path.join(wiresealDir, 'backups');
  for (const dir of [wiresealDir, backupsDir]) {
    try {
      await fs.mkdir(dir, { mode: 0o700 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const stat = await fs.lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing to use non-directory or symlinked backup path: ${dir}`);
    }
    await fs.chmod(dir, 0o700);
  }
  return backupsDir;
}

/**
 * Writes an atomic, symlink-safe `0600` backup of `originalContent` inside
 * `~/.wireseal/backups/` (outside the project repository).
 */
export async function createConfigBackup(
  homeDir: string,
  filePath: string,
  originalContent: string,
): Promise<string> {
  const backupsDir = await ensureSecureBackupDir(homeDir);
  const sanitizedBase = path.basename(filePath).replace(/[^A-Za-z0-9._-]/g, '_') || 'config';
  const pathHash = createHash('sha256').update(path.resolve(filePath)).digest('hex').slice(0, 8);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const stem = `${sanitizedBase}-${pathHash}-${stamp}`;
  const candidates = [`${stem}.bak`];
  for (let i = 1; i <= 99; i++) {
    candidates.push(`${stem}-${i}.bak`);
  }
  const openFlags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW ?? 0);
  for (const filename of candidates) {
    const candidate = path.join(backupsDir, filename);
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(candidate, openFlags, 0o600);
      await handle.chmod(0o600);
      await handle.writeFile(originalContent, 'utf8');
      await handle.close();
      handle = undefined;
      return candidate;
    } catch (err) {
      if (handle) await handle.close().catch(() => {});
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST' || code === 'ELOOP') continue;
      throw err;
    }
  }
  throw new Error(`Could not allocate unused backup filename for ${filePath}`);
}
