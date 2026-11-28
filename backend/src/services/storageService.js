import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError, ERROR_CODES } from '../errors/AppError.js';

const STORAGE_KEY_PATTERN = /^notes\/[0-9a-f]{24}\.md$/;

export function computeChecksum(buffer) {
  return `sha256:${crypto.createHash('sha256').update(buffer).digest('hex')}`;
}

export function buildStorageKeyForId(objectIdHex) {
  const normalized = String(objectIdHex || '').toLowerCase();
  if (!/^[0-9a-f]{24}$/.test(normalized)) {
    throw new AppError({
      code: ERROR_CODES.INVALID_ID,
      statusCode: 400,
      message: 'Cannot generate storage key for invalid ObjectId'
    });
  }
  return {
    storage_key: `notes/${normalized}.md`,
    filename: `${normalized}.md`,
    format: 'md'
  };
}

export function createLocalStorageService({ contentRoot, logger }) {
  const resolvedRoot = path.resolve(contentRoot);
  const notesDir = path.resolve(resolvedRoot, 'notes');
  const attachmentsDir = path.resolve(resolvedRoot, 'attachments');

  function resolveSafePath(storageKey) {
    if (
      typeof storageKey !== 'string' ||
      storageKey.includes('\0') ||
      storageKey.includes('\\') ||
      storageKey.includes('..') ||
      path.isAbsolute(storageKey) ||
      !STORAGE_KEY_PATTERN.test(storageKey)
    ) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STORAGE_PATH,
        statusCode: 400,
        message: 'Invalid or disallowed storage key',
        details: { storage_key: String(storageKey) }
      });
    }

    const fullPath = path.resolve(resolvedRoot, storageKey);
    const relativeToNotes = path.relative(notesDir, fullPath);
    if (
      relativeToNotes.startsWith('..') ||
      path.isAbsolute(relativeToNotes) ||
      relativeToNotes.includes(path.sep) ||
      !fullPath.startsWith(notesDir + path.sep)
    ) {
      throw new AppError({
        code: ERROR_CODES.INVALID_STORAGE_PATH,
        statusCode: 400,
        message: 'Resolved path escapes authorized content root'
      });
    }

    return fullPath;
  }

  async function ensureDirectories() {
    await fs.mkdir(notesDir, { recursive: true });
    await fs.mkdir(attachmentsDir, { recursive: true });
  }

  async function syncDirectoryBestEffort(dirPath) {
    let dirHandle = null;
    try {
      dirHandle = await fs.open(dirPath, 'r');
      await dirHandle.sync();
    } catch {
      // Some filesystems do not support fsync on directories; safe to ignore
    } finally {
      if (dirHandle) {
        await dirHandle.close().catch(() => {});
      }
    }
  }

  async function verifyFileExists(storageKey, { expectedSize, expectedChecksum } = {}) {
    const fullPath = resolveSafePath(storageKey);
    try {
      const stats = await fs.lstat(fullPath);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        return {
          exists: false,
          valid: false,
          reason: stats.isSymbolicLink() ? 'symlink_disallowed' : 'not_a_file'
        };
      }
      if (expectedSize !== undefined && stats.size !== expectedSize) {
        return { exists: true, valid: false, reason: 'size_mismatch', actualSize: stats.size };
      }
      if (expectedChecksum !== undefined) {
        const buf = await fs.readFile(fullPath);
        const actualChecksum = computeChecksum(buf);
        if (actualChecksum !== expectedChecksum) {
          return { exists: true, valid: false, reason: 'checksum_mismatch' };
        }
      }
      return { exists: true, valid: true, size: stats.size };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { exists: false, valid: false, reason: 'not_found' };
      }
      throw err;
    }
  }

  async function verifyFileDeleted(storageKey) {
    const fullPath = resolveSafePath(storageKey);
    try {
      await fs.lstat(fullPath);
      return false;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return true;
      }
      throw err;
    }
  }

  async function writeMarkdownAtomic(storageKey, content) {
    await ensureDirectories();
    const finalPath = resolveSafePath(storageKey);
    const filename = path.basename(finalPath);
    const buffer = Buffer.from(String(content ?? ''), 'utf8');
    const size = buffer.byteLength;
    const checksum = computeChecksum(buffer);
    const tempFilename = `.tmp-${filename}-${crypto.randomUUID()}.tmp`;
    const tempPath = path.join(notesDir, tempFilename);

    let handle = null;
    try {
      handle = await fs.open(tempPath, 'wx', 0o600);
      await handle.writeFile(buffer);
      await handle.sync();
      await handle.close();
      handle = null;

      await fs.rename(tempPath, finalPath);
      await syncDirectoryBestEffort(notesDir);

      const verification = await verifyFileExists(storageKey, {
        expectedSize: size,
        expectedChecksum: checksum
      });
      if (!verification.exists || !verification.valid) {
        throw new AppError({
          code: ERROR_CODES.FILE_WRITE_FAILED,
          statusCode: 500,
          message: 'File write verification failed after rename',
          details: { reason: verification.reason }
        });
      }

      return {
        storage_key: storageKey,
        filename,
        format: 'md',
        size,
        checksum
      };
    } catch (err) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          // ignore close error during cleanup
        }
      }
      try {
        await fs.unlink(tempPath);
      } catch {
        // if temp file cannot be cleaned, diagnostics will detect it
      }
      logger?.error('Failed to write markdown file atomically', {
        storage_key: storageKey,
        error: err?.message
      });
      if (err instanceof AppError) throw err;
      throw new AppError({
        code: ERROR_CODES.FILE_WRITE_FAILED,
        statusCode: 500,
        message: 'Failed to write Markdown content file',
        details: { storage_key: storageKey, ...(err?.code ? { cause: err.code } : {}) }
      });
    }
  }

  async function readMarkdown(storageKey) {
    const fullPath = resolveSafePath(storageKey);
    try {
      const stats = await fs.lstat(fullPath);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        throw new AppError({
          code: ERROR_CODES.INVALID_STORAGE_PATH,
          statusCode: 400,
          message: 'Disallowed non-regular file or symbolic link in content storage',
          details: { storage_key: storageKey }
        });
      }
      return await fs.readFile(fullPath, 'utf8');
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err && err.code === 'ENOENT') {
        throw new AppError({
          code: ERROR_CODES.FILE_READ_FAILED,
          statusCode: 404,
          message: 'Markdown content file not found on storage',
          details: { storage_key: storageKey }
        });
      }
      logger?.error('Failed to read markdown file', {
        storage_key: storageKey,
        error: err?.message
      });
      throw new AppError({
        code: ERROR_CODES.FILE_READ_FAILED,
        statusCode: 500,
        message: 'Failed to read Markdown content file',
        details: { storage_key: storageKey, ...(err?.code ? { cause: err.code } : {}) }
      });
    }
  }

  async function deleteFileAndVerify(storageKey) {
    const fullPath = resolveSafePath(storageKey);
    let existed = true;
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        existed = false;
      } else {
        logger?.error('Failed to delete markdown file', {
          storage_key: storageKey,
          error: err?.message
        });
        throw new AppError({
          code: ERROR_CODES.FILE_DELETE_FAILED,
          statusCode: 500,
          message: 'Failed to delete Markdown content file',
          details: { storage_key: storageKey, ...(err?.code ? { cause: err.code } : {}) }
        });
      }
    }

    const actuallyDeleted = await verifyFileDeleted(storageKey);
    if (!actuallyDeleted) {
      throw new AppError({
        code: ERROR_CODES.FILE_DELETE_FAILED,
        statusCode: 500,
        message: 'File still exists after deletion attempt',
        details: { storage_key: storageKey }
      });
    }

    return { existed, verifiedDeleted: true };
  }

  async function listNoteFiles() {
    await ensureDirectories();
    const entries = await fs.readdir(notesDir, { withFileTypes: true });
    const markdownFiles = [];
    const tempFiles = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name === '.gitkeep') continue;
      if (entry.name.startsWith('.tmp-') || entry.name.endsWith('.tmp')) {
        tempFiles.push(`notes/${entry.name}`);
      } else if (entry.name.endsWith('.md')) {
        markdownFiles.push(`notes/${entry.name}`);
      }
    }

    return { markdownFiles, tempFiles };
  }

  return {
    contentRoot: resolvedRoot,
    notesDir,
    attachmentsDir,
    resolveSafePath,
    ensureDirectories,
    writeMarkdownAtomic,
    readMarkdown,
    verifyFileExists,
    verifyFileDeleted,
    deleteFileAndVerify,
    listNoteFiles
  };
}
