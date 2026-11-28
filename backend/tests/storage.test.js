import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../src/errors/AppError.js';
import {
  buildStorageKeyForId,
  createLocalStorageService
} from '../src/services/storageService.js';

describe('Storage Service (Markdown filesystem)', () => {
  let contentRoot;
  let storage;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'note-storage-test-'));
    storage = createLocalStorageService({ contentRoot });
    await storage.ensureDirectories();
  });

  afterEach(async () => {
    await fs.rm(contentRoot, { recursive: true, force: true });
  });

  it('creates notes and attachments directories and writes/reads atomically with checksum', async () => {
    const id = new ObjectId().toHexString();
    const { storage_key, filename } = buildStorageKeyForId(id);

    const markdown = '# Hello MVP\n\n- Item 1\n- Item 2\n';
    const ref = await storage.writeMarkdownAtomic(storage_key, markdown);

    expect(ref.storage_key).toBe(`notes/${id}.md`);
    expect(ref.filename).toBe(filename);
    expect(ref.format).toBe('md');
    expect(ref.size).toBe(Buffer.byteLength(markdown, 'utf8'));
    expect(ref.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);

    const readBack = await storage.readMarkdown(storage_key);
    expect(readBack).toBe(markdown);

    const verified = await storage.verifyFileExists(storage_key, {
      expectedSize: ref.size,
      expectedChecksum: ref.checksum
    });
    expect(verified).toEqual({ exists: true, valid: true, size: ref.size });

    const { markdownFiles, tempFiles } = await storage.listNoteFiles();
    expect(markdownFiles).toEqual([storage_key]);
    expect(tempFiles).toEqual([]);
  });

  it('deletes file and verifies it truly no longer exists', async () => {
    const id = new ObjectId().toHexString();
    const { storage_key } = buildStorageKeyForId(id);
    await storage.writeMarkdownAtomic(storage_key, 'to be deleted');

    const result = await storage.deleteFileAndVerify(storage_key);
    expect(result).toEqual({ existed: true, verifiedDeleted: true });

    expect(await storage.verifyFileDeleted(storage_key)).toBe(true);
    await expect(storage.readMarkdown(storage_key)).rejects.toMatchObject({
      code: ERROR_CODES.FILE_READ_FAILED
    });

    // Idempotent second delete succeeds cleanly
    const second = await storage.deleteFileAndVerify(storage_key);
    expect(second).toEqual({ existed: false, verifiedDeleted: true });
  });

  it('blocks path traversal, absolute paths, arbitrary names, and null bytes', async () => {
    const invalidKeys = [
      '../secret.md',
      'notes/../../etc/passwd',
      'notes/../attachments/file.md',
      '/etc/passwd',
      'notes/note1.md',
      'notes/My Title.md',
      'notes/65a1f2c8b93e4d7a12345678.md\0.txt',
      'notes\\65a1f2c8b93e4d7a12345678.md',
      'attachments/65a1f2c8b93e4d7a12345678.md',
      ''
    ];

    for (const key of invalidKeys) {
      expect(() => storage.resolveSafePath(key)).toThrowError();
      await expect(storage.writeMarkdownAtomic(key, 'bad')).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_STORAGE_PATH
      });
      await expect(storage.readMarkdown(key)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_STORAGE_PATH
      });
      await expect(storage.deleteFileAndVerify(key)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_STORAGE_PATH
      });
    }
  });

  it('lists abandoned temp files separately from regular markdown files', async () => {
    const id = new ObjectId().toHexString();
    const { storage_key } = buildStorageKeyForId(id);
    await storage.writeMarkdownAtomic(storage_key, 'normal');
    await fs.writeFile(path.join(storage.notesDir, '.tmp-abandoned.tmp'), 'stale');

    const { markdownFiles, tempFiles } = await storage.listNoteFiles();
    expect(markdownFiles).toEqual([storage_key]);
    expect(tempFiles).toEqual(['notes/.tmp-abandoned.tmp']);
  });

  it('refuses to follow symbolic links placed inside content/notes/', async () => {
    const outsideTarget = path.join(contentRoot, 'outside-secret.txt');
    await fs.writeFile(outsideTarget, 'TOP_SECRET', 'utf8');

    const symId = new ObjectId().toHexString();
    const { storage_key } = buildStorageKeyForId(symId);
    const symlinkPath = path.join(storage.notesDir, `${symId}.md`);
    await fs.symlink(outsideTarget, symlinkPath);

    const verified = await storage.verifyFileExists(storage_key);
    expect(verified.valid).toBe(false);
    expect(verified.reason).toBe('symlink_disallowed');

    await expect(storage.readMarkdown(storage_key)).rejects.toMatchObject({
      code: ERROR_CODES.INVALID_STORAGE_PATH,
      statusCode: 400
    });
  });
});
