import fs from 'node:fs/promises';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError, ERROR_CODES } from '../src/errors/AppError.js';
import { createNoteRepository } from '../src/repositories/noteRepository.js';
import { createLocalStorageService } from '../src/services/storageService.js';
import { createTestContext } from './helpers/testSetup.js';

describe('18.3 Persistence Consistency and Recovery', () => {
  let ctx = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  async function setupWorkspaceAndList(app) {
    const ws = (await request(app).get('/api/workspaces').expect(200)).body.data[0];
    const list = (
      await request(app)
        .post('/api/lists/note')
        .send({ workspace_id: ws._id, name: 'Recovery Notes' })
        .expect(201)
    ).body.data;
    return { ws, list };
  }

  it('does NOT produce an active MongoDB record if Markdown file creation fails', async () => {
    ctx = await createTestContext();
    let failWrites = true;
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    const flakyStorage = {
      ...realStorage,
      async writeMarkdownAtomic(key, content) {
        if (failWrites) {
          throw new AppError({
            code: ERROR_CODES.FILE_WRITE_FAILED,
            statusCode: 500,
            message: 'Simulated disk write failure'
          });
        }
        return realStorage.writeMarkdownAtomic(key, content);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: flakyStorage }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const failRes = await request(app)
      .post('/api/notes')
      .send({
        workspace_id: ws._id,
        list_id: list._id,
        type: 'note',
        title: 'Must Not Persist',
        content: 'important body'
      })
      .expect(503);

    expect(failRes.body.error.code).toBe(ERROR_CODES.FILE_WRITE_FAILED);

    // Zero notes in MongoDB and zero files on disk
    const notesInDb = await container.repositories.noteRepository.findAll({});
    expect(notesInDb).toHaveLength(0);
    const { markdownFiles } = await realStorage.listNoteFiles();
    expect(markdownFiles).toHaveLength(0);
  });

  it('compensates by deleting file if MongoDB insert fails after file creation', async () => {
    ctx = await createTestContext();
    const realNoteRepo = createNoteRepository(ctx.db);
    const flakyNoteRepo = {
      ...realNoteRepo,
      async insert() {
        throw new Error('Simulated MongoDB write failure');
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const res = await request(app)
      .post('/api/notes')
      .send({
        workspace_id: ws._id,
        list_id: list._id,
        type: 'note',
        title: 'DB Fail Note',
        content: 'should be rolled back'
      })
      .expect(503);
    expect(res.body.error.code).toBe(ERROR_CODES.DB_OPERATION_FAILED);

    // File must have been compensated/deleted so no orphan remains
    const { markdownFiles } = await ctx.container.storageService.listNoteFiles();
    expect(markdownFiles).toHaveLength(0);
  });

  it('keeps MongoDB document intact if file deletion fails, and recovers once storage heals', async () => {
    ctx = await createTestContext();
    let failDeletes = false;
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    const flakyStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeletes) {
          throw new AppError({
            code: ERROR_CODES.FILE_DELETE_FAILED,
            statusCode: 500,
            message: 'Simulated EBUSY on unlink'
          });
        }
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: flakyStorage }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Sticky File Note',
          content: 'keep until unlinked'
        })
        .expect(201)
    ).body.data;

    // Trigger file delete failure
    failDeletes = true;
    const delFail = await request(app)
      .delete(`/api/notes/${note._id}`)
      .send({ confirm: true })
      .expect(503);
    expect(delFail.body.error.code).toBe(ERROR_CODES.FILE_DELETE_FAILED);
    expect(delFail.body.error.pending).toBe(true);

    // MongoDB document MUST still exist and still be readable!
    const stillThere = (await request(app).get(`/api/notes/${note._id}`).expect(200)).body.data;
    expect(stillThere._id).toBe(note._id);

    // Now storage heals and recovery runs -> deletes file first, then deletes DB doc
    failDeletes = false;
    await new Promise((r) => setTimeout(r, 30));
    const recoveryRes = await container.services.recoveryService.processPendingOperations();
    expect(recoveryRes.processed).toBe(1);
    expect(recoveryRes.results[0].status).toBe('completed');

    await request(app).get(`/api/notes/${note._id}`).expect(404);
    expect(await realStorage.verifyFileDeleted(note.content_file.storage_key)).toBe(true);
  });

  it('marks record pending_deletion if MongoDB delete fails after file removal and finishes recovery after simulated backend restart', async () => {
    ctx = await createTestContext();
    const realNoteRepo = createNoteRepository(ctx.db);
    let failDbDelete = true;
    const flakyNoteRepo = {
      ...realNoteRepo,
      async deleteById(id) {
        if (failDbDelete) {
          throw new Error('Simulated MongoDB transient outage during delete');
        }
        return realNoteRepo.deleteById(id);
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Crash After File Delete',
          content: 'will be deleted before DB fails'
        })
        .expect(201)
    ).body.data;

    const delRes = await request(app)
      .delete(`/api/notes/${note._id}`)
      .send({ confirm: true })
      .expect(503);
    expect(delRes.body.error.code).toBe(ERROR_CODES.DELETE_PENDING_RECOVERY);
    expect(delRes.body.error.pending).toBe(true);

    // File is gone, DB doc is marked pending_deletion and cannot be edited!
    expect(
      await ctx.container.storageService.verifyFileDeleted(note.content_file.storage_key)
    ).toBe(true);

    const editBlocked = await request(app)
      .patch(`/api/notes/${note._id}`)
      .send({ title: 'Should be blocked' })
      .expect(409);
    expect(editBlocked.body.error.code).toBe(ERROR_CODES.RECORD_PENDING_DELETION);

    // Simulate backend restart (fresh container wired to the SAME MongoDB + contentRoot, with DB healthy again)
    failDbDelete = false;
    await new Promise((r) => setTimeout(r, 30));
    const restarted = await ctx.rebuildServer();
    const recovery = await restarted.container.services.recoveryService.processPendingOperations();
    expect(recovery.processed).toBe(1);
    expect(recovery.results[0].status).toBe('completed');

    // Record is now completely deleted from MongoDB too
    await request(restarted.app).get(`/api/notes/${note._id}`).expect(404);
    const diag = (await request(restarted.app).get('/api/diagnostics').expect(200)).body.data;
    expect(diag.healthy).toBe(true);
  });

  it('prevents duplicates when repeating create requests with the same Idempotency-Key', async () => {
    ctx = await createTestContext();
    const { ws, list } = await setupWorkspaceAndList(ctx.app);

    const idemKey = 'idem-create-note-001';
    const first = await request(ctx.app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws._id,
        list_id: list._id,
        type: 'note',
        title: 'Idempotent Note',
        content: 'Created once'
      })
      .expect(201);

    const second = await request(ctx.app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws._id,
        list_id: list._id,
        type: 'note',
        title: 'Idempotent Note',
        content: 'Created once'
      })
      .expect(200);

    expect(second.body.replayed).toBe(true);
    expect(second.body.data._id).toBe(first.body.data._id);

    const allNotes = await ctx.container.repositories.noteRepository.findAll({});
    expect(allNotes).toHaveLength(1);
    const { markdownFiles } = await ctx.container.storageService.listNoteFiles();
    expect(markdownFiles).toHaveLength(1);
  });

  it('rolls back file content if MongoDB update fails after file write, keeping DB and filesystem consistent', async () => {
    ctx = await createTestContext();
    const realNoteRepo = createNoteRepository(ctx.db);
    let failUpdate = false;
    const flakyNoteRepo = {
      ...realNoteRepo,
      async updateById(id, update) {
        if (failUpdate) {
          throw new Error('Simulated DB update failure');
        }
        return realNoteRepo.updateById(id, update);
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Original Title',
          content: 'Original Content'
        })
        .expect(201)
    ).body.data;

    failUpdate = true;
    const failRes = await request(app)
      .patch(`/api/notes/${note._id}`)
      .send({ title: 'New Title', content: 'New Content' })
      .expect(503);
    expect(failRes.body.error.code).toBe(ERROR_CODES.DB_OPERATION_FAILED);

    // Content on disk MUST have been rolled back to 'Original Content'
    const diskContent = await ctx.container.storageService.readMarkdown(
      note.content_file.storage_key
    );
    expect(diskContent).toBe('Original Content');
  });

  it('detects orphan files, missing files, and abandoned temp files via diagnostics without auto-deleting them', async () => {
    ctx = await createTestContext();
    const { ws, list } = await setupWorkspaceAndList(ctx.app);

    const note = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Broken Ref Note',
          content: 'soon missing'
        })
        .expect(201)
    ).body.data;

    // Simulate external anomalies:
    // 1. Delete note's .md file externally (missing file)
    await fs.unlink(ctx.container.storageService.resolveSafePath(note.content_file.storage_key));
    // 2. Create an orphan .md file with no DB doc
    const orphanKey = `notes/${new ObjectId().toHexString()}.md`;
    await ctx.container.storageService.writeMarkdownAtomic(orphanKey, 'orphan content');
    // 3. Create an abandoned temp file
    const tempPath = path.join(ctx.container.storageService.notesDir, '.tmp-crash-123.tmp');
    await fs.writeFile(tempPath, 'partial write');

    const diag = (await request(ctx.app).get('/api/diagnostics').expect(200)).body.data;
    expect(diag.healthy).toBe(false);
    expect(diag.counts.orphan_files).toBe(1);
    expect(diag.orphan_files).toContain(orphanKey);
    expect(diag.counts.missing_files).toBe(1);
    expect(diag.missing_files[0].record_id).toBe(note._id);
    expect(diag.counts.abandoned_temp_files).toBe(1);
    expect(diag.abandoned_temp_files).toContain('notes/.tmp-crash-123.tmp');

    // Non-destructive guarantee: orphan and temp files STILL exist after diagnostics!
    expect((await ctx.container.storageService.verifyFileExists(orphanKey)).exists).toBe(true);
    await expect(fs.access(tempPath)).resolves.toBeUndefined();
  });

  it('stops retrying after max_attempts (transitions to failed) and succeeds on manual retry once fault clears', async () => {
    ctx = await createTestContext({
      configOverrides: { recoveryMaxAttempts: 2, recoveryBaseDelayMs: 1 }
    });
    let failDeletes = false;
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    const flakyStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeletes) {
          throw new AppError({
            code: ERROR_CODES.FILE_DELETE_FAILED,
            statusCode: 500,
            message: 'Persistent disk lock'
          });
        }
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: flakyStorage }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Exhaust Retries Note',
          content: 'body'
        })
        .expect(201)
    ).body.data;

    failDeletes = true;
    const failRes = await request(app)
      .delete(`/api/notes/${note._id}`)
      .send({ confirm: true })
      .expect(503);
    const opId = failRes.body.error.operation_id;

    // 2nd attempt hits max_attempts = 2 -> transitions to 'failed'
    await new Promise((r) => setTimeout(r, 10));
    const sweep1 = await container.services.recoveryService.processPendingOperations();
    expect(sweep1.results[0].status).toBe('failed');

    // Subsequent sweep does NOT retry failed ops automatically (no infinite loop)
    const sweep2 = await container.services.recoveryService.processPendingOperations();
    expect(sweep2.processed).toBe(0);

    // Clear fault and trigger manual retry via API
    failDeletes = false;
    const manualRetry = await request(app)
      .post(`/api/diagnostics/operations/${opId}/retry`)
      .expect(200);
    expect(manualRetry.body.data.results[0].status).toBe('completed');

    await request(app).get(`/api/notes/${note._id}`).expect(404);
  });

  it('blocks workspace and list deletion while a pending operation exists for a record inside them', async () => {
    ctx = await createTestContext();
    let failDeletes = false;
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    const flakyStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeletes) {
          throw new AppError({
            code: ERROR_CODES.FILE_DELETE_FAILED,
            statusCode: 500,
            message: 'Disk locked'
          });
        }
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: flakyStorage }
    });

    // Create a second workspace so deleting ws2 wouldn't fail due to last-active guard
    const ws2 = (
      await request(app).post('/api/workspaces').send({ name: 'Pending Op WS' }).expect(201)
    ).body.data;
    const list = (
      await request(app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'List With Pending Op' })
        .expect(201)
    ).body.data;
    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: list._id,
          type: 'note',
          title: 'Pending Op Note',
          content: 'test'
        })
        .expect(201)
    ).body.data;

    failDeletes = true;
    await request(app).delete(`/api/notes/${note._id}`).send({ confirm: true }).expect(503);

    // Workspace delete MUST be blocked due to pending critical operation
    const wsDel = await request(app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({ confirm: true })
      .expect(409);
    expect(wsDel.body.error.code).toBe(ERROR_CODES.PENDING_OPERATION_CONFLICT);

    // List delete MUST also be blocked due to pending critical operation
    const listDel = await request(app)
      .delete(`/api/lists/note/${list._id}`)
      .send({ confirm: true })
      .expect(409);
    expect(listDel.body.error.code).toBe(ERROR_CODES.PENDING_OPERATION_CONFLICT);
  });

  it('prevents two concurrent recovery workers from claiming and processing the same pending operation simultaneously', async () => {
    ctx = await createTestContext();
    let failDeletes = true;
    let deleteCallCount = 0;
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    const slowStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeletes) {
          throw new AppError({
            code: ERROR_CODES.FILE_DELETE_FAILED,
            statusCode: 500,
            message: 'Temporary failure'
          });
        }
        deleteCallCount += 1;
        await new Promise((r) => setTimeout(r, 40));
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: slowStorage }
    });
    const secondInstance = await ctx.rebuildServer({
      newContainerOverrides: { storageService: slowStorage }
    });
    const { ws, list } = await setupWorkspaceAndList(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: list._id,
          type: 'note',
          title: 'Concurrent Claim Test',
          content: 'body'
        })
        .expect(201)
    ).body.data;

    await request(app).delete(`/api/notes/${note._id}`).send({ confirm: true }).expect(503);
    failDeletes = false;
    await new Promise((r) => setTimeout(r, 30));

    // Trigger two separate recovery workers simultaneously against the same MongoDB collection
    const [r1, r2] = await Promise.all([
      container.services.recoveryService.processPendingOperations(),
      secondInstance.container.services.recoveryService.processPendingOperations()
    ]);

    expect(r1.processed + r2.processed).toBe(1);
    expect(deleteCallCount).toBe(1);
  });
});
