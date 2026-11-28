import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../src/errors/AppError.js';
import { DEFAULT_USER_ID } from '../src/models/constants.js';
import { createTestContext } from './helpers/testSetup.js';

describe('18.1 Workspaces and Lists', () => {
  let ctx;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('bootstraps user_1 and an initial active workspace, and prevents archiving/deleting the last active workspace', async () => {
    const user = await ctx.container.repositories.userRepository.findById(DEFAULT_USER_ID);
    expect(user).toBeTruthy();
    expect(user._id).toBe('user_1');

    const res = await request(ctx.app).get('/api/workspaces').expect(200);
    expect(res.body.data).toHaveLength(1);
    const initialWs = res.body.data[0];
    expect(initialWs.owner_user_id).toBe('user_1');
    expect(initialWs.status).toBe('active');

    // Cannot archive last active workspace
    const archiveRes = await request(ctx.app)
      .post(`/api/workspaces/${initialWs._id}/archive`)
      .expect(409);
    expect(archiveRes.body.error.code).toBe(ERROR_CODES.LAST_ACTIVE_WORKSPACE);

    // Cannot delete last active workspace even with confirm: true
    const delRes = await request(ctx.app)
      .delete(`/api/workspaces/${initialWs._id}`)
      .send({ confirm: true })
      .expect(409);
    expect(delRes.body.error.code).toBe(ERROR_CODES.LAST_ACTIVE_WORKSPACE);
  });

  it('allows duplicate workspace/list names, archiving/restoring workspace without losing data, and blocks mutations in archived workspaces', async () => {
    const listRes = await request(ctx.app).get('/api/workspaces').expect(200);
    const firstWs = listRes.body.data[0];

    // Create two workspaces with identical names (allowed by Section 4)
    const ws2 = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Trabalho' }).expect(201)
    ).body.data;
    const ws3 = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Trabalho' }).expect(201)
    ).body.data;
    expect(ws2._id).not.toBe(ws3._id);
    expect(ws2.name).toBe('Trabalho');

    // Create a note list and a note inside ws2
    const noteList = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'Ideias' })
        .expect(201)
    ).body.data;
    const note = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws2._id,
          list_id: noteList._id,
          type: 'note',
          title: 'Nota preservada',
          content: '# Conteúdo intacto'
        })
        .expect(201)
    ).body.data;

    // Archive ws2
    const archivedWs = (
      await request(ctx.app).post(`/api/workspaces/${ws2._id}/archive`).expect(200)
    ).body.data;
    expect(archivedWs.status).toBe('archived');
    expect(archivedWs.archived_at).toBeTruthy();

    // Archived workspace rejects new lists and new notes
    const badListRes = await request(ctx.app)
      .post('/api/lists/note')
      .send({ workspace_id: ws2._id, name: 'Bloqueada' })
      .expect(409);
    expect(badListRes.body.error.code).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    const badNoteRes = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws2._id,
        list_id: noteList._id,
        type: 'note',
        title: 'Bloqueada',
        content: 'nope'
      })
      .expect(409);
    expect(badNoteRes.body.error.code).toBe(ERROR_CODES.WORKSPACE_ARCHIVED);

    // Restore ws2 -> preserves ID, created_at, and contents
    const restoredWs = (
      await request(ctx.app).post(`/api/workspaces/${ws2._id}/restore`).expect(200)
    ).body.data;
    expect(restoredWs._id).toBe(ws2._id);
    expect(restoredWs.status).toBe('active');
    expect(restoredWs.archived_at).toBeNull();
    expect(restoredWs.created_at).toBe(ws2.created_at);

    const fetchedNote = (await request(ctx.app).get(`/api/notes/${note._id}`).expect(200)).body
      .data;
    expect(fetchedNote.content).toBe('# Conteúdo intacto');
    expect(firstWs._id).toBeTruthy();
  });

  it('enforces archived list restrictions, task list completion/reopen, reordering, and list deletion with preservation', async () => {
    const ws = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'List Tests WS' }).expect(201)
    ).body.data;

    // Create 2 note lists and reorder them
    const nl1 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws._id, name: 'Lista A' })
        .expect(201)
    ).body.data;
    const nl2 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws._id, name: 'Lista B' })
        .expect(201)
    ).body.data;

    const reordered = (
      await request(ctx.app)
        .post('/api/lists/note/reorder')
        .send({ workspace_id: ws._id, ordered_ids: [nl2._id, nl1._id] })
        .expect(200)
    ).body.data;
    expect(reordered[0]._id).toBe(nl2._id);
    expect(reordered[1]._id).toBe(nl1._id);

    // Archive nl1 -> blocks new notes
    await request(ctx.app).post(`/api/lists/note/${nl1._id}/archive`).expect(200);
    const blockedNote = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws._id,
        list_id: nl1._id,
        type: 'note',
        title: 'Should fail',
        content: 'x'
      })
      .expect(409);
    expect(blockedNote.body.error.code).toBe(ERROR_CODES.LIST_ARCHIVED);

    // Restore nl1 -> works again
    await request(ctx.app).post(`/api/lists/note/${nl1._id}/restore`).expect(200);
    const preservedNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: nl1._id,
          type: 'note',
          title: 'Will be preserved on list delete',
          content: 'keep me'
        })
        .expect(201)
    ).body.data;

    // Delete nl1 preserving its note into nl2
    const impact = (await request(ctx.app).get(`/api/lists/note/${nl1._id}/delete-impact`).expect(200))
      .body.data;
    expect(impact.affected_items_count).toBe(1);

    // Without confirm -> rejected
    await request(ctx.app).delete(`/api/lists/note/${nl1._id}`).send({}).expect(400);

    const delListRes = (
      await request(ctx.app)
        .delete(`/api/lists/note/${nl1._id}`)
        .send({ confirm: true, preserve_to_list_id: nl2._id })
        .expect(200)
    ).body.data;
    expect(delListRes.preserved_items_count).toBe(1);

    const movedNote = (await request(ctx.app).get(`/api/notes/${preservedNote._id}`).expect(200))
      .body.data;
    expect(movedNote.list_id).toBe(nl2._id);
    expect(movedNote.content).toBe('keep me');

    // Task list completion lifecycle (Section 7.4)
    const tl = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws._id, name: 'Sprint 1' })
        .expect(201)
    ).body.data;

    const t1 = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws._id,
          list_id: tl._id,
          type: 'task',
          title: 'Task 1',
          content: 'do 1'
        })
        .expect(201)
    ).body.data;

    // Complete task -> task list becomes completed (NOT archived)
    await request(ctx.app).patch(`/api/notes/${t1._id}`).send({ status: 'completed' }).expect(200);
    const taskListsAfter = (
      await request(ctx.app).get(`/api/lists/task?workspace_id=${ws._id}`).expect(200)
    ).body.data;
    expect(taskListsAfter[0].status).toBe('completed');
    expect(taskListsAfter[0].completed_at).toBeTruthy();

    // Completed task list blocks adding new tasks until reopened
    const blockedTask = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws._id,
        list_id: tl._id,
        type: 'task',
        title: 'Blocked',
        content: ''
      })
      .expect(409);
    expect(blockedTask.body.error.code).toBe(ERROR_CODES.LIST_COMPLETED);

    // Reopen completed task list -> active again
    const reopened = (await request(ctx.app).post(`/api/lists/task/${tl._id}/reopen`).expect(200))
      .body.data;
    expect(reopened.status).toBe('active');
    expect(reopened.completed_at).toBeNull();

    // Archive and restore with reset_completed_tasks: true
    await request(ctx.app).post(`/api/lists/task/${tl._id}/archive`).expect(200);
    await request(ctx.app)
      .post(`/api/lists/task/${tl._id}/restore`)
      .send({ reset_completed_tasks: true })
      .expect(200);
    const t1After = (await request(ctx.app).get(`/api/notes/${t1._id}`).expect(200)).body.data;
    expect(t1After.status).toBe('active');
    expect(t1After.completed_at).toBeNull();
  });

  it('deletes a workspace with impact summary, optional transfer, and clean cascade deletion of remaining items and files', async () => {
    const wsSource = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Source Delete WS' }).expect(201)
    ).body.data;
    const wsDest = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Dest Keep WS' }).expect(201)
    ).body.data;

    const srcList = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: wsSource._id, name: 'Src Notes' })
        .expect(201)
    ).body.data;
    const destList = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: wsDest._id, name: 'Dest Notes' })
        .expect(201)
    ).body.data;

    const keepNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: wsSource._id,
          list_id: srcList._id,
          type: 'note',
          title: 'Keep Me',
          content: 'preserve this'
        })
        .expect(201)
    ).body.data;

    const dropNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: wsSource._id,
          list_id: srcList._id,
          type: 'note',
          title: 'Drop Me',
          content: 'delete this'
        })
        .expect(201)
    ).body.data;

    const impact = (
      await request(ctx.app).get(`/api/workspaces/${wsSource._id}/delete-impact`).expect(200)
    ).body.data;
    expect(impact.affected.notes).toBe(2);
    expect(impact.affected.note_lists).toBe(1);
    expect(impact.is_last_active).toBe(false);

    // Requires explicit confirmation
    await request(ctx.app).delete(`/api/workspaces/${wsSource._id}`).send({}).expect(400);

    // Delete source workspace while transferring keepNote to wsDest/destList
    const delRes = (
      await request(ctx.app)
        .delete(`/api/workspaces/${wsSource._id}`)
        .send({
          confirm: true,
          transfer_items: [
            {
              record_id: keepNote._id,
              target_workspace_id: wsDest._id,
              target_list_id: destList._id
            }
          ]
        })
        .expect(200)
    ).body.data;

    expect(delRes.transferred_records_count).toBe(1);
    expect(delRes.deleted_records_count).toBe(1);

    // keepNote exists in wsDest with original ID & file
    const kept = (await request(ctx.app).get(`/api/notes/${keepNote._id}`).expect(200)).body.data;
    expect(kept.workspace_id).toBe(wsDest._id);
    expect(kept.list_id).toBe(destList._id);
    expect(kept.content).toBe('preserve this');

    // dropNote and its .md file are both gone
    await request(ctx.app).get(`/api/notes/${dropNote._id}`).expect(404);
    expect(
      await ctx.container.storageService.verifyFileDeleted(dropNote.content_file.storage_key)
    ).toBe(true);

    // Diagnostics confirm zero orphans or broken references
    const diag = (await request(ctx.app).get('/api/diagnostics').expect(200)).body.data;
    expect(diag.healthy).toBe(true);
  });

  it('supports bulk transfer_to_workspace_id when deleting a workspace, preserving lists, IDs, created_at, created_by, and files', async () => {
    const wsFrom = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Bulk Source WS' }).expect(201)
    ).body.data;
    const wsTo = (
      await request(ctx.app).post('/api/workspaces').send({ name: 'Bulk Target WS' }).expect(201)
    ).body.data;

    const list = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: wsFrom._id, name: 'Transferred List' })
        .expect(201)
    ).body.data;
    const note = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: wsFrom._id,
          list_id: list._id,
          type: 'note',
          title: 'Transferred Note',
          content: 'bulk transfer ok'
        })
        .expect(201)
    ).body.data;

    const delRes = (
      await request(ctx.app)
        .delete(`/api/workspaces/${wsFrom._id}`)
        .send({ confirm: true, transfer_to_workspace_id: wsTo._id })
        .expect(200)
    ).body.data;

    expect(delRes.transferred_records_count).toBe(1);
    expect(delRes.deleted_records_count).toBe(0);

    const fetched = (await request(ctx.app).get(`/api/notes/${note._id}`).expect(200)).body.data;
    expect(fetched._id).toBe(note._id);
    expect(fetched.workspace_id).toBe(wsTo._id);
    expect(fetched.list_id).toBe(list._id);
    expect(fetched.created_at).toBe(note.created_at);
    expect(fetched.created_by).toBe('user_1');
    expect(fetched.content).toBe('bulk transfer ok');
  });
});
