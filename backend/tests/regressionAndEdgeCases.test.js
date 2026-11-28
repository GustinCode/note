import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError, ERROR_CODES } from '../src/errors/AppError.js';
import { createNoteRepository } from '../src/repositories/noteRepository.js';
import { createLocalStorageService } from '../src/services/storageService.js';
import { createTestContext } from './helpers/testSetup.js';

describe('Regression and Edge-Case Verification', () => {
  let ctx = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  async function setupWsAndLists(app) {
    const ws1 = (await request(app).get('/api/workspaces').expect(200)).body.data[0];
    const ws2 = (await request(app).post('/api/workspaces').send({ name: 'WS 2' }).expect(201))
      .body.data;
    const nl1 = (
      await request(app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'NL1' })
        .expect(201)
    ).body.data;
    const nl2 = (
      await request(app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'NL2' })
        .expect(201)
    ).body.data;
    return { ws1, ws2, nl1, nl2 };
  }

  it('allows retrying POST /api/notes with the same Idempotency-Key after a transient file write failure', async () => {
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
            message: 'Transient disk outage'
          });
        }
        return realStorage.writeMarkdownAtomic(key, content);
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { storageService: flakyStorage }
    });
    const { ws1, nl1 } = await setupWsAndLists(app);

    const idemKey = 'idem-transient-retry-001';

    // First attempt fails with 503
    const first = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Retryable Note',
        content: 'Recovered body'
      })
      .expect(503);
    expect(first.body.error.code).toBe(ERROR_CODES.FILE_WRITE_FAILED);

    // Fault clears -> retry with the EXACT SAME Idempotency-Key must succeed (201), NOT 409 lockout!
    failWrites = false;
    const second = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Retryable Note',
        content: 'Recovered body'
      })
      .expect(201);
    expect(second.body.data.title).toBe('Retryable Note');
    expect(second.body.data.content).toBe('Recovered body');

    // Third call with same Idempotency-Key replays cleanly without duplicates
    const third = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Retryable Note',
        content: 'Recovered body'
      })
      .expect(200);
    expect(third.body.replayed).toBe(true);
    expect(third.body.data._id).toBe(second.body.data._id);
  });

  it('rejects workspace delete transfer_items for records from another workspace or targeting the deleted workspace itself', async () => {
    ctx = await createTestContext();
    const { ws1, ws2, nl1, nl2 } = await setupWsAndLists(ctx.app);

    const noteInWs1 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: nl1._id,
          type: 'note',
          title: 'Belongs to WS1',
          content: 'ws1'
        })
        .expect(201)
    ).body.data;

    const noteInWs2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'Belongs to WS2',
          content: 'ws2'
        })
        .expect(201)
    ).body.data;

    // Attempt to steal noteInWs1 while deleting ws2
    const stealRes = await request(ctx.app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({
        confirm: true,
        transfer_items: [
          {
            record_id: noteInWs1._id,
            target_workspace_id: ws1._id,
            target_list_id: nl1._id
          }
        ]
      })
      .expect(400);
    expect(stealRes.body.error.code).toBe(ERROR_CODES.WORKSPACE_MISMATCH);

    // Attempt to "transfer" noteInWs2 into ws2 itself (which is being deleted!)
    const selfRes = await request(ctx.app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({
        confirm: true,
        transfer_items: [
          {
            record_id: noteInWs2._id,
            target_workspace_id: ws2._id,
            target_list_id: nl2._id
          }
        ]
      })
      .expect(400);
    expect(selfRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Both workspaces and both notes remain intact
    await request(ctx.app).get(`/api/workspaces/${ws2._id}`).expect(200);
    const intact = (await request(ctx.app).get(`/api/notes/${noteInWs2._id}`).expect(200)).body
      .data;
    expect(intact.workspace_id).toBe(ws2._id);
  });

  it('rolls back list ownership if workspace bulk transfer_to_workspace_id fails mid-way during DB update', async () => {
    ctx = await createTestContext();
    const realNoteRepo = createNoteRepository(ctx.db);
    let failBulkWsUpdate = false;
    const flakyNoteRepo = {
      ...realNoteRepo,
      async updateWorkspaceForRecords(recordIds, targetWsId, now) {
        if (failBulkWsUpdate) {
          throw new Error('Simulated DB outage during bulk workspace transfer');
        }
        return realNoteRepo.updateWorkspaceForRecords(recordIds, targetWsId, now);
      }
    };

    const { app } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws1, ws2, nl2 } = await setupWsAndLists(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'Stay Consistent',
          content: 'no broken cross-ws ref'
        })
        .expect(201)
    ).body.data;

    failBulkWsUpdate = true;
    const failRes = await request(app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({ confirm: true, transfer_to_workspace_id: ws1._id })
      .expect(503);
    expect(failRes.body.error.code).toBe(ERROR_CODES.DB_OPERATION_FAILED);

    // List nl2 MUST have been rolled back to ws2 so note.workspace_id === nl2.workspace_id!
    const ws2Lists = (
      await request(app).get(`/api/lists/note?workspace_id=${ws2._id}`).expect(200)
    ).body.data;
    expect(ws2Lists.some((l) => l._id === nl2._id)).toBe(true);

    const noteAfter = (await request(app).get(`/api/notes/${note._id}`).expect(200)).body.data;
    expect(noteAfter.workspace_id).toBe(ws2._id);
    expect(noteAfter.list_id).toBe(nl2._id);
  });

  it('blocks workspace and list deletion BEFORE mutating any record if ANY item is locked by another session', async () => {
    ctx = await createTestContext();
    const { ws2, nl2 } = await setupWsAndLists(ctx.app);

    const unlockedNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'Unlocked Sibling',
          content: 'must not be deleted partially'
        })
        .expect(201)
    ).body.data;

    const lockedNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'Locked Sibling',
          content: 'held by tab-other'
        })
        .expect(201)
    ).body.data;

    // Lock second note in another session
    await request(ctx.app)
      .post(`/api/notes/${lockedNote._id}/lock`)
      .set('X-Session-Id', 'session-holder')
      .expect(200);

    // List delete from another session fails upfront -> unlockedNote MUST STILL EXIST!
    const listDel = await request(ctx.app)
      .delete(`/api/lists/note/${nl2._id}`)
      .set('X-Session-Id', 'session-attacker')
      .send({ confirm: true })
      .expect(409);
    expect(listDel.body.error.code).toBe(ERROR_CODES.EDITING_LOCK_CONFLICT);
    await request(ctx.app).get(`/api/notes/${unlockedNote._id}`).expect(200);

    // Workspace delete from another session fails upfront -> unlockedNote MUST STILL EXIST!
    const wsDel = await request(ctx.app)
      .delete(`/api/workspaces/${ws2._id}`)
      .set('X-Session-Id', 'session-attacker')
      .send({ confirm: true })
      .expect(409);
    expect(wsDel.body.error.code).toBe(ERROR_CODES.EDITING_LOCK_CONFLICT);
    await request(ctx.app).get(`/api/notes/${unlockedNote._id}`).expect(200);
  });

  it('blocks deleting the SOURCE workspace when a MOVE operation out of it is pending recovery', async () => {
    ctx = await createTestContext({ configOverrides: { recoveryBaseDelayMs: 5 } });
    const realNoteRepo = createNoteRepository(ctx.db);
    let failMoveUpdate = false;
    const flakyNoteRepo = {
      ...realNoteRepo,
      async updateById(id, update) {
        if (failMoveUpdate) {
          throw new Error('Transient DB error during move');
        }
        return realNoteRepo.updateById(id, update);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws1, ws2, nl1, nl2 } = await setupWsAndLists(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'In-flight Move',
          content: 'moving from ws2 to ws1'
        })
        .expect(201)
    ).body.data;

    failMoveUpdate = true;
    const moveRes = await request(app)
      .post(`/api/notes/${note._id}/move`)
      .send({ target_workspace_id: ws1._id, target_list_id: nl1._id })
      .expect(503);
    expect(moveRes.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);
    expect(moveRes.body.error.pending).toBe(true);

    // Deleting SOURCE workspace ws2 MUST be blocked!
    const impact = (await request(app).get(`/api/workspaces/${ws2._id}/delete-impact`).expect(200))
      .body.data;
    expect(impact.has_pending_operations).toBe(true);

    const delSrc = await request(app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({ confirm: true })
      .expect(409);
    expect(delSrc.body.error.code).toBe(ERROR_CODES.PENDING_OPERATION_CONFLICT);

    // Once DB heals, recovery completes the move to ws1 cleanly
    failMoveUpdate = false;
    await new Promise((r) => setTimeout(r, 20));
    const rec = await container.services.recoveryService.processPendingOperations();
    expect(rec.processed).toBe(1);
    expect(rec.results[0].status).toBe('completed');

    const movedNote = (await request(app).get(`/api/notes/${note._id}`).expect(200)).body.data;
    expect(movedNote.workspace_id).toBe(ws1._id);
    expect(movedNote.list_id).toBe(nl1._id);
  });

  it('recovers UPDATE ops when both DB update and file rollback fail, and never clobbers newer edits', async () => {
    ctx = await createTestContext({ configOverrides: { recoveryBaseDelayMs: 5 } });
    const realNoteRepo = createNoteRepository(ctx.db);
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    let failDbUpdate = false;
    let failSecondWrite = false;
    let writeCount = 0;

    const flakyNoteRepo = {
      ...realNoteRepo,
      async updateById(id, update) {
        if (failDbUpdate) throw new Error('Simulated DB outage on update');
        return realNoteRepo.updateById(id, update);
      }
    };
    const flakyStorage = {
      ...realStorage,
      async writeMarkdownAtomic(key, content) {
        writeCount += 1;
        if (failSecondWrite && writeCount === 2) {
          throw new Error('Simulated rollback write failure');
        }
        return realStorage.writeMarkdownAtomic(key, content);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo, storageService: flakyStorage }
    });
    const { ws1, nl1 } = await setupWsAndLists(app);

    const note = (
      await request(app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: nl1._id,
          type: 'note',
          title: 'V0',
          content: 'body-v0'
        })
        .expect(201)
    ).body.data;

    // Trigger DB failure + rollback failure during update to V1 -> queues PENDING UPDATE op
    writeCount = 0;
    failDbUpdate = true;
    failSecondWrite = true;
    const pendingRes = await request(app)
      .patch(`/api/notes/${note._id}`)
      .send({ title: 'V1', content: 'body-v1' })
      .expect(503);
    expect(pendingRes.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);
    const pendingOpId = pendingRes.body.error.operation_id;

    // Now heal faults and perform a NEWER edit V2 BEFORE recovery runs
    failDbUpdate = false;
    failSecondWrite = false;
    await new Promise((r) => setTimeout(r, 15));
    await request(app)
      .patch(`/api/notes/${note._id}`)
      .send({ title: 'V2 Newest', content: 'body-v2-newest' })
      .expect(200);

    // Run recovery for the older V1 op -> MUST NOT clobber V2!
    const recovery = await container.services.recoveryService.processPendingOperations();
    expect(recovery.processed).toBe(1);
    expect(recovery.results[0].status).toBe('completed');

    const latest = (await request(app).get(`/api/notes/${note._id}`).expect(200)).body.data;
    expect(latest.title).toBe('V2 Newest');
    expect(latest.content).toBe('body-v2-newest');
    expect(latest.content_file.size).toBe(Buffer.byteLength('body-v2-newest', 'utf8'));

    // Retrying an already completed operation must return 409 INVALID_STATE_TRANSITION
    const badRetry = await request(app)
      .post(`/api/diagnostics/operations/${pendingOpId}/retry`)
      .expect(409);
    expect(badRetry.body.error.code).toBe(ERROR_CODES.INVALID_STATE_TRANSITION);
  });

  it('blocks NoSQL query operator injection, nested forbidden storage fields, and OS path leakage', async () => {
    ctx = await createTestContext();
    const { ws1, nl1 } = await setupWsAndLists(ctx.app);

    // Invalid/disallowed status query params and duplicate-key array injection
    await request(ctx.app).get('/api/notes?status=pending_deletion').expect(400);
    await request(ctx.app).get('/api/notes?status=active&status=archived').expect(400);
    await request(ctx.app).get('/api/workspaces?status=invalid').expect(400);
    await request(ctx.app)
      .get(`/api/lists/note?workspace_id=${ws1._id}&status=completed`)
      .expect(400);
    await request(ctx.app).get('/api/diagnostics/operations?status=unknown').expect(400);

    // Direct service-level NoSQL operator object injection is also rejected
    await expect(
      ctx.container.services.noteService.listRecords({ status: { $ne: 'archived' } })
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, statusCode: 400 });
    await expect(
      ctx.container.services.workspaceService.listWorkspaces({ status: { $ne: 'active' } })
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, statusCode: 400 });

    // Nested forbidden storage field
    const nestedRes = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Nested Hack',
        content: 'x',
        meta: { storage_key: '../../etc/passwd' }
      })
      .expect(400);
    expect(nestedRes.body.error.code).toBe(ERROR_CODES.FORBIDDEN_FIELD);

    // Verify storageService never exposes raw OS paths in AppError details
    const errStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    let caught = null;
    try {
      await errStorage.readMarkdown('notes/ffffffffffffffffffffffff.md');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(JSON.stringify(caught.details)).not.toContain(ctx.contentRoot);
  });

  it('returns an emptied completed task list back to active so it is not stuck completed', async () => {
    ctx = await createTestContext();
    const { ws1 } = await setupWsAndLists(ctx.app);
    const tl = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Single Task List' })
        .expect(201)
    ).body.data;

    const task = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: tl._id,
          type: 'task',
          title: 'Only Task',
          content: ''
        })
        .expect(201)
    ).body.data;

    // Complete task -> list becomes completed
    await request(ctx.app).patch(`/api/notes/${task._id}`).send({ status: 'completed' }).expect(200);
    let lists = (await request(ctx.app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200))
      .body.data;
    expect(lists[0].status).toBe('completed');

    // Delete the only task -> list is now empty and should return to active
    await request(ctx.app).delete(`/api/notes/${task._id}`).send({ confirm: true }).expect(200);
    lists = (await request(ctx.app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)).body
      .data;
    expect(lists[0].status).toBe('active');
    expect(lists[0].completed_at).toBeNull();
  });

  it('batch-transfers multiple completed tasks via deleteList(preserve_to_list_id) into an empty active task list without failing mid-operation', async () => {
    ctx = await createTestContext();
    const { ws1 } = await setupWsAndLists(ctx.app);

    const srcList = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Source Completed List' })
        .expect(201)
    ).body.data;
    const targetList = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Empty Active Target' })
        .expect(201)
    ).body.data;

    const t1 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: srcList._id,
          type: 'task',
          title: 'Completed Task 1',
          content: '# Task 1'
        })
        .expect(201)
    ).body.data;
    const t2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: srcList._id,
          type: 'task',
          title: 'Completed Task 2',
          content: '# Task 2'
        })
        .expect(201)
    ).body.data;

    await request(ctx.app).patch(`/api/notes/${t1._id}`).send({ status: 'completed' }).expect(200);
    await request(ctx.app).patch(`/api/notes/${t2._id}`).send({ status: 'completed' }).expect(200);

    // Deleting srcList while preserving BOTH completed tasks into the empty active targetList must succeed
    const delRes = await request(ctx.app)
      .delete(`/api/lists/task/${srcList._id}`)
      .send({ confirm: true, preserve_to_list_id: targetList._id })
      .expect(200);
    expect(delRes.body.data.deleted).toBe(true);
    expect(delRes.body.data.preserved_items_count).toBe(2);
    expect(delRes.body.data.deleted_items_count).toBe(0);

    // Both tasks moved cleanly with original IDs and content
    const movedT1 = (await request(ctx.app).get(`/api/notes/${t1._id}`).expect(200)).body.data;
    const movedT2 = (await request(ctx.app).get(`/api/notes/${t2._id}`).expect(200)).body.data;
    expect(movedT1.list_id).toBe(targetList._id);
    expect(movedT1.status).toBe('completed');
    expect(movedT1.content).toBe('# Task 1');
    expect(movedT2.list_id).toBe(targetList._id);
    expect(movedT2.status).toBe('completed');
    expect(movedT2.content).toBe('# Task 2');

    // Target task list should now be synced to completed, and source list deleted
    const listsAfter = (
      await request(ctx.app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)
    ).body.data;
    expect(listsAfter).toHaveLength(1);
    expect(listsAfter[0]._id).toBe(targetList._id);
    expect(listsAfter[0].status).toBe('completed');
    expect(listsAfter[0].completed_at).not.toBeNull();

    // Also verify mixed batch (completed first, active second) leaves empty target list ACTIVE
    const srcMixed = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Source Mixed' })
        .expect(201)
    ).body.data;
    const targetMixed = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Target Mixed' })
        .expect(201)
    ).body.data;

    const m1 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: srcMixed._id,
          type: 'task',
          title: 'Mixed Completed First',
          content: 'done'
        })
        .expect(201)
    ).body.data;
    await request(ctx.app).patch(`/api/notes/${m1._id}`).send({ status: 'completed' }).expect(200);
    await request(ctx.app)
      .post(`/api/lists/task/${srcMixed._id}/reopen`)
      .expect(200);
    const m2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: srcMixed._id,
          type: 'task',
          title: 'Mixed Active Second',
          content: 'todo'
        })
        .expect(201)
    ).body.data;

    const delMixed = await request(ctx.app)
      .delete(`/api/lists/task/${srcMixed._id}`)
      .send({ confirm: true, preserve_to_list_id: targetMixed._id })
      .expect(200);
    expect(delMixed.body.data.preserved_items_count).toBe(2);

    const mixedTargetAfter = (
      await request(ctx.app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)
    ).body.data.find((l) => l._id === targetMixed._id);
    expect(mixedTargetAfter.status).toBe('active');
    const movedM2 = (await request(ctx.app).get(`/api/notes/${m2._id}`).expect(200)).body.data;
    expect(movedM2.list_id).toBe(targetMixed._id);
  });

  it('batch-transfers multiple completed tasks via deleteWorkspace(transfer_items) into an empty active target task list', async () => {
    ctx = await createTestContext();
    const { ws1, ws2 } = await setupWsAndLists(ctx.app);

    const targetTaskList = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'WS1 Empty Task Target' })
        .expect(201)
    ).body.data;
    const srcTaskList = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws2._id, name: 'WS2 Source Task List' })
        .expect(201)
    ).body.data;

    const t1 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: srcTaskList._id,
          type: 'task',
          title: 'WS2 Completed 1',
          content: 'body 1'
        })
        .expect(201)
    ).body.data;
    const t2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: srcTaskList._id,
          type: 'task',
          title: 'WS2 Completed 2',
          content: 'body 2'
        })
        .expect(201)
    ).body.data;

    await request(ctx.app).patch(`/api/notes/${t1._id}`).send({ status: 'completed' }).expect(200);
    await request(ctx.app).patch(`/api/notes/${t2._id}`).send({ status: 'completed' }).expect(200);

    const delWs = await request(ctx.app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({
        confirm: true,
        transfer_items: [
          {
            record_id: t1._id,
            target_workspace_id: ws1._id,
            target_list_id: targetTaskList._id
          },
          {
            record_id: t2._id,
            target_workspace_id: ws1._id,
            target_list_id: targetTaskList._id
          }
        ]
      })
      .expect(200);

    expect(delWs.body.data.deleted).toBe(true);
    expect(delWs.body.data.transferred_records_count).toBe(2);
    expect(delWs.body.data.deleted_records_count).toBe(0);

    // WS2 is deleted
    await request(ctx.app).get(`/api/workspaces/${ws2._id}`).expect(404);

    // Both tasks now reside in ws1/targetTaskList with intact content and status
    const movedT1 = (await request(ctx.app).get(`/api/notes/${t1._id}`).expect(200)).body.data;
    const movedT2 = (await request(ctx.app).get(`/api/notes/${t2._id}`).expect(200)).body.data;
    expect(movedT1.workspace_id).toBe(ws1._id);
    expect(movedT1.list_id).toBe(targetTaskList._id);
    expect(movedT1.status).toBe('completed');
    expect(movedT1.content).toBe('body 1');
    expect(movedT2.workspace_id).toBe(ws1._id);
    expect(movedT2.list_id).toBe(targetTaskList._id);
    expect(movedT2.status).toBe('completed');
    expect(movedT2.content).toBe('body 2');

    // Target task list in ws1 is synced to completed after batch transfer finishes
    const ws1TaskLists = (
      await request(ctx.app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)
    ).body.data;
    const targetAfter = ws1TaskLists.find((l) => l._id === targetTaskList._id);
    expect(targetAfter.status).toBe('completed');
    expect(targetAfter.completed_at).not.toBeNull();
  });

  it('resets attempts to 1 when reclaiming a failed Idempotency-Key operation so recovery retries with backoff instead of immediately failing', async () => {
    ctx = await createTestContext({
      configOverrides: { recoveryMaxAttempts: 3, recoveryBaseDelayMs: 5 }
    });
    const realNoteRepo = createNoteRepository(ctx.db);
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });

    let failDbInsert = false;
    let failDeleteFile = false;

    const flakyNoteRepo = {
      ...realNoteRepo,
      async insert(doc) {
        if (failDbInsert) {
          throw new Error('Simulated DB insert failure');
        }
        return realNoteRepo.insert(doc);
      }
    };
    const flakyStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeleteFile) {
          throw new Error('Simulated locked file during cleanup');
        }
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo, storageService: flakyStorage }
    });
    const { ws1, nl1 } = await setupWsAndLists(app);
    const idemKey = 'idem-reclaim-attempts-reset-001';

    // Step 1: DB insert fails + compensation delete fails -> queues PENDING cleanup op (attempts=1)
    failDbInsert = true;
    failDeleteFile = true;
    const first = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Exhausted Then Reclaimed',
        content: 'attempt-1'
      })
      .expect(503);
    expect(first.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);
    const opId = first.body.error.operation_id;

    // Step 2: Exhaust max_attempts (3) via two failed recovery sweeps -> op becomes FAILED with attempts=3
    await new Promise((r) => setTimeout(r, 15));
    const sweep1 = await container.services.recoveryService.processPendingOperations();
    expect(sweep1.results[0].status).toBe('pending');

    await new Promise((r) => setTimeout(r, 25));
    const sweep2 = await container.services.recoveryService.processPendingOperations();
    expect(sweep2.results[0].status).toBe('failed');

    let opDoc = await container.repositories.fileOperationRepository.findByOperationKey(
      `create:${idemKey}`
    );
    expect(opDoc._id.toHexString()).toBe(opId);
    expect(opDoc.status).toBe('failed');
    expect(opDoc.attempts).toBe(3);

    // Step 3: Reclaim the failed Idempotency-Key; trigger DB insert + compensation failure again -> PENDING
    const reclaimedRes = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Exhausted Then Reclaimed',
        content: 'attempt-2'
      })
      .expect(503);
    expect(reclaimedRes.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);
    expect(reclaimedRes.body.error.operation_id).toBe(opId);

    opDoc = await container.repositories.fileOperationRepository.findByOperationKey(
      `create:${idemKey}`
    );
    expect(opDoc.status).toBe('pending');
    expect(opDoc.attempts).toBe(1);

    // Step 4: One more transient recovery failure must keep status PENDING (attempts=2 < 3) with backoff!
    await new Promise((r) => setTimeout(r, 15));
    const beforeRetry = Date.now();
    const sweep3 = await container.services.recoveryService.processPendingOperations();
    expect(sweep3.processed).toBe(1);
    expect(sweep3.results[0].status).toBe('pending');

    opDoc = await container.repositories.fileOperationRepository.findByOperationKey(
      `create:${idemKey}`
    );
    expect(opDoc.status).toBe('pending');
    expect(opDoc.attempts).toBe(2);
    expect(new Date(opDoc.next_retry_at).getTime()).toBeGreaterThan(beforeRetry);

    // Step 5: Fault clears -> next recovery sweep completes cleanly
    failDeleteFile = false;
    await new Promise((r) => setTimeout(r, 25));
    const sweep4 = await container.services.recoveryService.processPendingOperations();
    expect(sweep4.processed).toBe(1);
    expect(sweep4.results[0].status).toBe('completed');

    // Reclaiming a failed op with an uncleaned file must NOT abandon the first attempt's .md file as an orphan
    const diag = (await request(app).get('/api/diagnostics').expect(200)).body.data;
    expect(diag.healthy).toBe(true);
    expect(diag.counts.orphan_files).toBe(0);
  });

  it('keeps target task list active when a mid-batch move fails with OPERATION_PENDING_RECOVERY so recovery succeeds instead of failing with LIST_COMPLETED', async () => {
    ctx = await createTestContext({ configOverrides: { recoveryBaseDelayMs: 5 } });
    const realNoteRepo = createNoteRepository(ctx.db);
    let moveUpdateCount = 0;
    let failOnMoveNumber = 0;

    const flakyNoteRepo = {
      ...realNoteRepo,
      async updateById(id, update) {
        if (update.list_id && failOnMoveNumber > 0) {
          moveUpdateCount += 1;
          if (moveUpdateCount === failOnMoveNumber) {
            throw new Error('Transient DB error on second batch move');
          }
        }
        return realNoteRepo.updateById(id, update);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo }
    });
    const { ws1, ws2 } = await setupWsAndLists(app);

    // Scenario A: deleteList(preserve_to_list_id) with 2 completed tasks into empty active target
    const srcList = (
      await request(app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Mid-Batch Src List' })
        .expect(201)
    ).body.data;
    const targetList = (
      await request(app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Mid-Batch Target List' })
        .expect(201)
    ).body.data;

    const t1 = (
      await request(app)
        .post('/api/notes')
        .send({ workspace_id: ws1._id, list_id: srcList._id, type: 'task', title: 'T1', content: '1' })
        .expect(201)
    ).body.data;
    const t2 = (
      await request(app)
        .post('/api/notes')
        .send({ workspace_id: ws1._id, list_id: srcList._id, type: 'task', title: 'T2', content: '2' })
        .expect(201)
    ).body.data;
    await request(app).patch(`/api/notes/${t1._id}`).send({ status: 'completed' }).expect(200);
    await request(app).patch(`/api/notes/${t2._id}`).send({ status: 'completed' }).expect(200);

    moveUpdateCount = 0;
    failOnMoveNumber = 2;
    const listFail = await request(app)
      .delete(`/api/lists/task/${srcList._id}`)
      .send({ confirm: true, preserve_to_list_id: targetList._id })
      .expect(503);
    expect(listFail.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);

    // Fault heals -> recovery MUST complete t2's pending MOVE (NOT fail with 409 LIST_COMPLETED)
    failOnMoveNumber = 0;
    await new Promise((r) => setTimeout(r, 20));
    const recList = await container.services.recoveryService.processPendingOperations();
    expect(recList.processed).toBe(1);
    expect(recList.results[0].status).toBe('completed');

    const movedT2 = (await request(app).get(`/api/notes/${t2._id}`).expect(200)).body.data;
    expect(movedT2.list_id).toBe(targetList._id);
    const targetAfterList = (
      await request(app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)
    ).body.data.find((l) => l._id === targetList._id);
    expect(targetAfterList.status).toBe('completed');

    // Scenario B: deleteWorkspace(transfer_items) with 2 completed tasks into empty active target
    const wsSrcList = (
      await request(app)
        .post('/api/lists/task')
        .send({ workspace_id: ws2._id, name: 'WS2 Mid-Batch Src' })
        .expect(201)
    ).body.data;
    const wsTargetList = (
      await request(app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'WS1 Mid-Batch Target' })
        .expect(201)
    ).body.data;

    const w1 = (
      await request(app)
        .post('/api/notes')
        .send({ workspace_id: ws2._id, list_id: wsSrcList._id, type: 'task', title: 'W1', content: '1' })
        .expect(201)
    ).body.data;
    const w2 = (
      await request(app)
        .post('/api/notes')
        .send({ workspace_id: ws2._id, list_id: wsSrcList._id, type: 'task', title: 'W2', content: '2' })
        .expect(201)
    ).body.data;
    await request(app).patch(`/api/notes/${w1._id}`).send({ status: 'completed' }).expect(200);
    await request(app).patch(`/api/notes/${w2._id}`).send({ status: 'completed' }).expect(200);

    moveUpdateCount = 0;
    failOnMoveNumber = 2;
    const wsFail = await request(app)
      .delete(`/api/workspaces/${ws2._id}`)
      .send({
        confirm: true,
        transfer_items: [
          { record_id: w1._id, target_workspace_id: ws1._id, target_list_id: wsTargetList._id },
          { record_id: w2._id, target_workspace_id: ws1._id, target_list_id: wsTargetList._id }
        ]
      })
      .expect(503);
    expect(wsFail.body.error.code).toBe(ERROR_CODES.OPERATION_PENDING_RECOVERY);

    failOnMoveNumber = 0;
    await new Promise((r) => setTimeout(r, 20));
    const recWs = await container.services.recoveryService.processPendingOperations();
    expect(recWs.processed).toBe(1);
    expect(recWs.results[0].status).toBe('completed');

    const movedW2 = (await request(app).get(`/api/notes/${w2._id}`).expect(200)).body.data;
    expect(movedW2.workspace_id).toBe(ws1._id);
    expect(movedW2.list_id).toBe(wsTargetList._id);
    const targetAfterWs = (
      await request(app).get(`/api/lists/task?workspace_id=${ws1._id}`).expect(200)
    ).body.data.find((l) => l._id === wsTargetList._id);
    expect(targetAfterWs.status).toBe('completed');
  });

  it('validates reorderLists workspace existence, rejects duplicate IDs, and prevents position collisions on partial subsets', async () => {
    ctx = await createTestContext();
    const { ws1 } = await setupWsAndLists(ctx.app);

    // Missing workspace -> 404 WORKSPACE_NOT_FOUND
    const missingWsRes = await request(ctx.app)
      .post('/api/lists/note/reorder')
      .send({
        workspace_id: 'ffffffffffffffffffffffff',
        ordered_ids: ['eeeeeeeeeeeeeeeeeeeeeeee']
      })
      .expect(404);
    expect(missingWsRes.body.error.code).toBe(ERROR_CODES.WORKSPACE_NOT_FOUND);

    const listB = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'NL B' })
        .expect(201)
    ).body.data;
    const listC = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'NL C' })
        .expect(201)
    ).body.data;

    // Duplicate IDs in ordered_ids -> 400 VALIDATION_ERROR
    const dupRes = await request(ctx.app)
      .post('/api/lists/note/reorder')
      .send({ workspace_id: ws1._id, ordered_ids: [listB._id, listB._id] })
      .expect(400);
    expect(dupRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Archive listB, then submit partial subset [listC] -> all 3 lists get unique contiguous positions 0..2
    await request(ctx.app).post(`/api/lists/note/${listB._id}/archive`).expect(200);
    const reordered = (
      await request(ctx.app)
        .post('/api/lists/note/reorder')
        .send({ workspace_id: ws1._id, ordered_ids: [listC._id] })
        .expect(200)
    ).body.data;

    expect(reordered).toHaveLength(3);
    expect(reordered[0]._id).toBe(listC._id);
    expect(reordered.map((l) => l.position)).toEqual([0, 1, 2]);
  });

  it('enforces read-only semantics on archived workspaces/lists, blocks acquireLock on archived records, and syncs task list on restore', async () => {
    ctx = await createTestContext();
    const { ws1, ws2, nl1, nl2 } = await setupWsAndLists(ctx.app);

    const tl2 = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws2._id, name: 'TL2' })
        .expect(201)
    ).body.data;

    const noteWs2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: nl2._id,
          type: 'note',
          title: 'Note in WS2',
          content: 'initial'
        })
        .expect(201)
    ).body.data;

    const taskWs2 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: tl2._id,
          type: 'task',
          title: 'Task in WS2',
          content: 'todo'
        })
        .expect(201)
    ).body.data;

    // Archive noteWs2 -> acquireLock on archived record MUST fail with 409 INVALID_STATE_TRANSITION
    await request(ctx.app).post(`/api/notes/${noteWs2._id}/archive`).expect(200);
    const lockArchivedRec = await request(ctx.app)
      .post(`/api/notes/${noteWs2._id}/lock`)
      .set('X-Session-Id', 'sess-1')
      .expect(409);
    expect(lockArchivedRec.body.error.code).toBe(ERROR_CODES.INVALID_STATE_TRANSITION);

    // Archive nl2 -> restoring noteWs2 into archived nl2 MUST fail with 409 LIST_ARCHIVED
    await request(ctx.app).post(`/api/lists/note/${nl2._id}/archive`).expect(200);
    const restoreIntoArchivedList = await request(ctx.app)
      .post(`/api/notes/${noteWs2._id}/restore`)
      .set('X-Session-Id', 'sess-1')
      .expect(409);
    expect(restoreIntoArchivedList.body.error.code).toBe(ERROR_CODES.LIST_ARCHIVED);

    // Restore nl2, then restore noteWs2 -> succeeds and clears any residual lock
    await request(ctx.app).post(`/api/lists/note/${nl2._id}/restore`).expect(200);
    const restoredNote = (
      await request(ctx.app)
        .post(`/api/notes/${noteWs2._id}/restore`)
        .set('X-Session-Id', 'sess-1')
        .expect(200)
    ).body.data;
    expect(restoredNote.status).toBe('active');
    expect(restoredNote.editing_lock).toBeNull();

    // Archive ws2 -> workspace becomes strictly read-only for in-place mutations
    await request(ctx.app).post(`/api/workspaces/${ws2._id}/archive`).expect(200);

    expect(
      (
        await request(ctx.app)
          .post(`/api/notes/${noteWs2._id}/lock`)
          .set('X-Session-Id', 'sess-1')
          .expect(409)
      ).body.error.code
    ).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    expect(
      (
        await request(ctx.app)
          .patch(`/api/notes/${taskWs2._id}`)
          .send({ status: 'completed' })
          .expect(409)
      ).body.error.code
    ).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    expect(
      (await request(ctx.app).post(`/api/notes/${noteWs2._id}/archive`).expect(409)).body.error
        .code
    ).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    expect(
      (
        await request(ctx.app)
          .patch(`/api/lists/note/${nl2._id}`)
          .send({ name: 'Nope' })
          .expect(409)
      ).body.error.code
    ).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    // Moving a record OUT of an archived workspace into an active workspace IS still allowed
    const movedOut = (
      await request(ctx.app)
        .post(`/api/notes/${noteWs2._id}/move`)
        .send({ target_workspace_id: ws1._id, target_list_id: nl1._id })
        .expect(200)
    ).body.data;
    expect(movedOut.workspace_id).toBe(ws1._id);

    // Restore ws2, complete taskWs2 (tl2 becomes completed), archive tl2, delete taskWs2 while tl2 is archived,
    // then restore tl2 -> tl2 MUST sync back to 'active' (not remain stuck 'completed' with 0 tasks!)
    await request(ctx.app).post(`/api/workspaces/${ws2._id}/restore`).expect(200);
    await request(ctx.app)
      .patch(`/api/notes/${taskWs2._id}`)
      .send({ status: 'completed' })
      .expect(200);
    await request(ctx.app).post(`/api/lists/task/${tl2._id}/archive`).expect(200);
    await request(ctx.app)
      .delete(`/api/notes/${taskWs2._id}`)
      .send({ confirm: true })
      .expect(200);

    const restoredTl2 = (
      await request(ctx.app).post(`/api/lists/task/${tl2._id}/restore`).expect(200)
    ).body.data;
    expect(restoredTl2.status).toBe('active');
    expect(restoredTl2.completed_at).toBeNull();
  });

  it('prevents concurrent archive/delete requests from leaving zero active workspaces', async () => {
    ctx = await createTestContext();
    const { ws1, ws2 } = await setupWsAndLists(ctx.app);

    // Fire concurrent archive on BOTH active workspaces simultaneously
    const [r1, r2] = await Promise.all([
      request(ctx.app).post(`/api/workspaces/${ws1._id}/archive`),
      request(ctx.app).post(`/api/workspaces/${ws2._id}/archive`)
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflictRes = r1.status === 409 ? r1 : r2;
    expect(conflictRes.body.error.code).toBe(ERROR_CODES.LAST_ACTIVE_WORKSPACE);

    const activeAfter = (
      await request(ctx.app).get('/api/workspaces?status=active').expect(200)
    ).body.data;
    expect(activeAfter).toHaveLength(1);
  });

  it('allows reclaiming an Idempotency-Key after recovery cleans up a compensated failed create, blocks reuse after deletion, and detects broken DB references in diagnostics', async () => {
    ctx = await createTestContext({ configOverrides: { recoveryBaseDelayMs: 5 } });
    const realNoteRepo = createNoteRepository(ctx.db);
    const realStorage = createLocalStorageService({ contentRoot: ctx.contentRoot });
    let failDbInsert = true;
    let failDeleteFile = true;

    const flakyNoteRepo = {
      ...realNoteRepo,
      async insert(doc) {
        if (failDbInsert) throw new Error('Simulated DB insert failure');
        return realNoteRepo.insert(doc);
      }
    };
    const flakyStorage = {
      ...realStorage,
      async deleteFileAndVerify(key) {
        if (failDeleteFile) throw new Error('Simulated compensation unlink failure');
        return realStorage.deleteFileAndVerify(key);
      }
    };

    const { app, container } = await ctx.rebuildServer({
      newContainerOverrides: { noteRepository: flakyNoteRepo, storageService: flakyStorage }
    });
    const { ws1, nl1 } = await setupWsAndLists(app);
    const idemKey = 'idem-compensated-then-retried-001';

    // 1. Create fails DB insert AND fails file compensation -> 503 OPERATION_PENDING_RECOVERY
    await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Compensated First',
        content: 'v1'
      })
      .expect(503);

    // 2. Storage heals and recovery cleans up the orphan file -> op status becomes 'completed' (with record_created: false)
    failDeleteFile = false;
    await new Promise((r) => setTimeout(r, 15));
    const sweep = await container.services.recoveryService.processPendingOperations();
    expect(sweep.processed).toBe(1);
    expect(sweep.results[0].status).toBe('completed');

    // 3. DB heals and client retries POST /api/notes with the SAME Idempotency-Key -> MUST succeed (201), not 409!
    failDbInsert = false;
    const created = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Compensated First',
        content: 'v1'
      })
      .expect(201);
    expect(created.body.replayed).toBe(false);

    // 4. Permanently delete the created record -> repeating the old Idempotency-Key returns 409 INVALID_STATE_TRANSITION
    await request(app)
      .delete(`/api/notes/${created.body.data._id}`)
      .send({ confirm: true })
      .expect(200);

    const postDeleteReplay = await request(app)
      .post('/api/notes')
      .set('Idempotency-Key', idemKey)
      .send({
        workspace_id: ws1._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Compensated First',
        content: 'v1'
      })
      .expect(409);
    expect(postDeleteReplay.body.error.code).toBe(ERROR_CODES.INVALID_STATE_TRANSITION);

    // 5. Simulate direct DB corruption (list pointing to deleted/missing workspace) -> detected in diagnostics.broken_references
    const { ObjectId } = await import('mongodb');
    const orphanListId = new ObjectId();
    await ctx.db.collection('note_lists').insertOne({
      _id: orphanListId,
      workspace_id: new ObjectId(),
      name: 'Orphan List',
      status: 'active',
      position: 0,
      created_by: 'user_1',
      created_at: new Date(),
      updated_at: new Date()
    });

    const diag = (await request(app).get('/api/diagnostics').expect(200)).body.data;
    expect(diag.healthy).toBe(false);
    expect(diag.counts.broken_references).toBe(1);
    expect(diag.broken_references[0]).toMatchObject({
      entity: 'note_list',
      id: orphanListId.toHexString(),
      reason: 'missing_workspace'
    });
  });
});
