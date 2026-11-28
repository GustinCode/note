import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../src/errors/AppError.js';
import { createTestContext } from './helpers/testSetup.js';

describe('18.2 Notes and Tasks', () => {
  let ctx;
  let ws1;
  let ws2;
  let noteList1;
  let taskList1;
  let noteList2;
  let taskList2;

  beforeAll(async () => {
    ctx = await createTestContext({
      configOverrides: { editingLockTtlMs: 250 }
    });
    ws1 = (await request(ctx.app).get('/api/workspaces').expect(200)).body.data[0];
    ws2 = (await request(ctx.app).post('/api/workspaces').send({ name: 'WS 2' }).expect(201)).body
      .data;

    noteList1 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'Notas WS1' })
        .expect(201)
    ).body.data;
    taskList1 = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'Tarefas WS1' })
        .expect(201)
    ).body.data;
    noteList2 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'Notas WS2' })
        .expect(201)
    ).body.data;
    taskList2 = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws2._id, name: 'Tarefas WS2' })
        .expect(201)
    ).body.data;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('creates, reads, and updates notes while keeping Markdown body separated from list metadata', async () => {
    const created = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: noteList1._id,
          type: 'note',
          title: 'Nota Inicial',
          content: '# Título\nCorpo da nota'
        })
        .expect(201)
    ).body.data;

    expect(created.type).toBe('note');
    expect(created.status).toBe('active');
    expect(created.created_by).toBe('user_1');
    expect(created.content_file.storage_key).toBe(`notes/${created._id}.md`);
    expect(created.content).toBe('# Título\nCorpo da nota');

    // Listing returns metadata only (no content body)
    const listRes = (
      await request(ctx.app).get(`/api/notes?workspace_id=${ws1._id}&list_id=${noteList1._id}`).expect(200)
    ).body.data;
    const itemMeta = listRes.find((i) => i._id === created._id);
    expect(itemMeta).toBeTruthy();
    expect(itemMeta.content).toBeUndefined();

    // Update title and Markdown content
    const updated = (
      await request(ctx.app)
        .patch(`/api/notes/${created._id}`)
        .send({ title: 'Nota Editada', content: '# Novo Corpo' })
        .expect(200)
    ).body.data;
    expect(updated.title).toBe('Nota Editada');
    expect(updated.content).toBe('# Novo Corpo');
    expect(updated.content_file.size).toBe(Buffer.byteLength('# Novo Corpo', 'utf8'));

    // Reject completed status on a note (create and update)
    const badCreate = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        list_id: noteList1._id,
        type: 'note',
        title: 'Invalid Note',
        status: 'completed'
      })
      .expect(400);
    expect(badCreate.body.error.code).toBe(ERROR_CODES.INVALID_STATE_FOR_TYPE);

    const badUpdate = await request(ctx.app)
      .patch(`/api/notes/${created._id}`)
      .send({ status: 'completed' })
      .expect(400);
    expect(badUpdate.body.error.code).toBe(ERROR_CODES.INVALID_STATE_FOR_TYPE);
  });

  it('completes and reactivates tasks with proper completed_at management', async () => {
    const task = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: taskList1._id,
          type: 'task',
          title: 'Escrever testes',
          content: '- [ ] Cobrir casos de falha'
        })
        .expect(201)
    ).body.data;

    expect(task.status).toBe('active');
    expect(task.completed_at).toBeNull();

    const completed = (
      await request(ctx.app).patch(`/api/notes/${task._id}`).send({ status: 'completed' }).expect(200)
    ).body.data;
    expect(completed.status).toBe('completed');
    expect(completed.completed_at).toBeTruthy();

    const reactivated = (
      await request(ctx.app).patch(`/api/notes/${task._id}`).send({ status: 'active' }).expect(200)
    ).body.data;
    expect(reactivated.status).toBe('active');
    expect(reactivated.completed_at).toBeNull();
  });

  it('converts note <-> task preserving _id, storage_key, created_at, created_by, and content without duplicating files', async () => {
    const filesBefore = (await ctx.container.storageService.listNoteFiles()).markdownFiles.length;

    const note = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: noteList1._id,
          type: 'note',
          title: 'Converter esta nota',
          content: 'Texto original preservado'
        })
        .expect(201)
    ).body.data;

    const filesAfterCreate = (await ctx.container.storageService.listNoteFiles()).markdownFiles
      .length;
    expect(filesAfterCreate).toBe(filesBefore + 1);

    // Convert note -> task
    const asTask = (
      await request(ctx.app)
        .post(`/api/notes/${note._id}/convert`)
        .send({ target_type: 'task', target_list_id: taskList1._id })
        .expect(200)
    ).body.data;

    expect(asTask._id).toBe(note._id);
    expect(asTask.type).toBe('task');
    expect(asTask.list_id).toBe(taskList1._id);
    expect(asTask.content_file.storage_key).toBe(note.content_file.storage_key);
    expect(asTask.created_at).toBe(note.created_at);
    expect(asTask.created_by).toBe(note.created_by);
    expect(asTask.content).toBe('Texto original preservado');

    // No duplicate file on disk!
    const filesAfterConvert = (await ctx.container.storageService.listNoteFiles()).markdownFiles
      .length;
    expect(filesAfterConvert).toBe(filesAfterCreate);

    // Converting into a list belonging to another workspace must be rejected
    const crossWsConvert = await request(ctx.app)
      .post(`/api/notes/${asTask._id}/convert`)
      .send({ target_type: 'note', target_list_id: noteList2._id })
      .expect(400);
    expect(crossWsConvert.body.error.code).toBe(ERROR_CODES.WORKSPACE_MISMATCH);

    // Complete task then convert back task -> note (clears completed_at and resets status to active)
    await request(ctx.app).patch(`/api/notes/${asTask._id}`).send({ status: 'completed' }).expect(200);
    const backToNote = (
      await request(ctx.app)
        .post(`/api/notes/${asTask._id}/convert`)
        .send({ target_type: 'note', target_list_id: noteList1._id })
        .expect(200)
    ).body.data;
    expect(backToNote._id).toBe(note._id);
    expect(backToNote.type).toBe('note');
    expect(backToNote.status).toBe('active');
    expect(backToNote.completed_at).toBeNull();
    expect(backToNote.content_file.storage_key).toBe(note.content_file.storage_key);
  });

  it('moves records across workspaces preserving _id, created_at, created_by, and Markdown file', async () => {
    const task = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: taskList1._id,
          type: 'task',
          title: 'Mover tarefa',
          content: 'Conteúdo que viaja entre workspaces'
        })
        .expect(201)
    ).body.data;

    // Cannot move a task into a note list
    const badMove = await request(ctx.app)
      .post(`/api/notes/${task._id}/move`)
      .send({ target_workspace_id: ws2._id, target_list_id: noteList2._id })
      .expect(400);
    expect(badMove.body.error.code).toBe(ERROR_CODES.LIST_TYPE_MISMATCH);

    // Valid move to taskList2 in ws2
    const moved = (
      await request(ctx.app)
        .post(`/api/notes/${task._id}/move`)
        .send({ target_workspace_id: ws2._id, target_list_id: taskList2._id })
        .expect(200)
    ).body.data;

    expect(moved._id).toBe(task._id);
    expect(moved.workspace_id).toBe(ws2._id);
    expect(moved.list_id).toBe(taskList2._id);
    expect(moved.created_at).toBe(task.created_at);
    expect(moved.created_by).toBe('user_1');
    expect(moved.content_file.storage_key).toBe(task.content_file.storage_key);
    expect(moved.content).toBe('Conteúdo que viaja entre workspaces');
  });

  it('enforces editing locks across sessions, expires stale locks, and requires confirmation on delete', async () => {
    const note = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: noteList1._id,
          type: 'note',
          title: 'Locked Note',
          content: 'v1'
        })
        .expect(201)
    ).body.data;

    // Session A acquires lock
    await request(ctx.app)
      .post(`/api/notes/${note._id}/lock`)
      .set('X-Session-Id', 'session-A')
      .expect(200);

    // Session B cannot acquire lock or edit or delete while lock is active
    const lockConflict = await request(ctx.app)
      .post(`/api/notes/${note._id}/lock`)
      .set('X-Session-Id', 'session-B')
      .expect(409);
    expect(lockConflict.body.error.code).toBe(ERROR_CODES.EDITING_LOCK_CONFLICT);

    const editConflict = await request(ctx.app)
      .patch(`/api/notes/${note._id}`)
      .set('X-Session-Id', 'session-B')
      .send({ content: 'overwrite attempt' })
      .expect(409);
    expect(editConflict.body.error.code).toBe(ERROR_CODES.EDITING_LOCK_CONFLICT);

    // Session A can edit and renew lock
    await request(ctx.app)
      .patch(`/api/notes/${note._id}`)
      .set('X-Session-Id', 'session-A')
      .send({ content: 'v2 by A' })
      .expect(200);

    // Wait for lock TTL (250ms) to expire
    await new Promise((resolve) => setTimeout(resolve, 300));

    // Session B can now acquire lock and edit
    await request(ctx.app)
      .post(`/api/notes/${note._id}/lock`)
      .set('X-Session-Id', 'session-B')
      .expect(200);
    await request(ctx.app)
      .patch(`/api/notes/${note._id}`)
      .set('X-Session-Id', 'session-B')
      .send({ content: 'v3 by B' })
      .expect(200);
    await request(ctx.app)
      .delete(`/api/notes/${note._id}/lock`)
      .set('X-Session-Id', 'session-B')
      .expect(200);

    // Archive and restore
    const archived = (await request(ctx.app).post(`/api/notes/${note._id}/archive`).expect(200))
      .body.data;
    expect(archived.status).toBe('archived');
    expect(archived.archived_at).toBeTruthy();

    const restored = (await request(ctx.app).post(`/api/notes/${note._id}/restore`).expect(200))
      .body.data;
    expect(restored.status).toBe('active');
    expect(restored.archived_at).toBeNull();

    // Permanent delete requires explicit confirmation
    const noConfirm = await request(ctx.app).delete(`/api/notes/${note._id}`).send({}).expect(400);
    expect(noConfirm.body.error.code).toBe(ERROR_CODES.CONFIRMATION_REQUIRED);

    // Confirmed delete succeeds and removes both file and MongoDB document
    await request(ctx.app).delete(`/api/notes/${note._id}`).send({ confirm: true }).expect(200);
    await request(ctx.app).get(`/api/notes/${note._id}`).expect(404);
    expect(
      await ctx.container.storageService.verifyFileDeleted(note.content_file.storage_key)
    ).toBe(true);
  });

  it('allows creating, filtering, categorizing, moving, converting, and detaching notes without a mandatory list while keeping lists required for tasks', async () => {
    // 1. Note created directly in workspace without list_id
    const freeNote = (
      await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          type: 'note',
          title: 'Nota Solta no Workspace',
          content: '# Sem lista'
        })
        .expect(201)
    ).body.data;

    expect(freeNote.list_id).toBeNull();
    expect(freeNote.type).toBe('note');
    expect(freeNote.content).toBe('# Sem lista');

    // 2. Task without list_id MUST be rejected
    const badTask = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        type: 'task',
        title: 'Tarefa sem lista',
        content: ''
      })
      .expect(400);
    expect(badTask.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // 3. Filtering uncategorized notes via list_id=none vs all notes in workspace
    const uncategorized = (
      await request(ctx.app)
        .get(`/api/notes?workspace_id=${ws1._id}&type=note&list_id=none`)
        .expect(200)
    ).body.data;
    expect(uncategorized.some((n) => n._id === freeNote._id)).toBe(true);
    expect(uncategorized.every((n) => n.list_id === null)).toBe(true);

    const allWsNotes = (
      await request(ctx.app).get(`/api/notes?workspace_id=${ws1._id}&type=note`).expect(200)
    ).body.data;
    expect(allWsNotes.some((n) => n._id === freeNote._id)).toBe(true);

    // 4. Categorize the free note into noteList1, then uncategorize it back to null
    const categorized = (
      await request(ctx.app)
        .post(`/api/notes/${freeNote._id}/move`)
        .send({ target_workspace_id: ws1._id, target_list_id: noteList1._id })
        .expect(200)
    ).body.data;
    expect(categorized.list_id).toBe(noteList1._id);

    const uncategorizedAgain = (
      await request(ctx.app)
        .post(`/api/notes/${freeNote._id}/move`)
        .send({ target_workspace_id: ws1._id, target_list_id: null })
        .expect(200)
    ).body.data;
    expect(uncategorizedAgain.list_id).toBeNull();

    // 5. Move note across workspaces with target_list_id: null
    const movedFree = (
      await request(ctx.app)
        .post(`/api/notes/${freeNote._id}/move`)
        .send({ target_workspace_id: ws2._id, target_list_id: null })
        .expect(200)
    ).body.data;
    expect(movedFree.workspace_id).toBe(ws2._id);
    expect(movedFree.list_id).toBeNull();

    // 6. Converting note -> task without target_list_id MUST be rejected
    await request(ctx.app)
      .post(`/api/notes/${freeNote._id}/convert`)
      .send({ target_type: 'task', target_list_id: null })
      .expect(400);

    // Convert note -> task with taskList2, then convert task -> note with target_list_id: null
    const convertedTask = (
      await request(ctx.app)
        .post(`/api/notes/${freeNote._id}/convert`)
        .send({ target_type: 'task', target_list_id: taskList2._id })
        .expect(200)
    ).body.data;
    expect(convertedTask.type).toBe('task');
    expect(convertedTask.list_id).toBe(taskList2._id);

    const convertedBackFree = (
      await request(ctx.app)
        .post(`/api/notes/${freeNote._id}/convert`)
        .send({ target_type: 'note', target_list_id: null })
        .expect(200)
    ).body.data;
    expect(convertedBackFree.type).toBe('note');
    expect(convertedBackFree.list_id).toBeNull();

    // 7. Deleting a note list with detach_items keeps notes in workspace with list_id: null
    const tempNoteList = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'Categoria Temporária' })
        .expect(201)
    ).body.data;

    await request(ctx.app)
      .post(`/api/notes/${freeNote._id}/move`)
      .send({ target_workspace_id: ws2._id, target_list_id: tempNoteList._id })
      .expect(200);

    const detachDelete = (
      await request(ctx.app)
        .delete(`/api/lists/note/${tempNoteList._id}`)
        .send({ confirm: true, detach_items: true })
        .expect(200)
    ).body.data;
    expect(detachDelete.preserved_items_count).toBe(1);
    expect(detachDelete.deleted_items_count).toBe(0);

    const afterDetach = (await request(ctx.app).get(`/api/notes/${freeNote._id}`).expect(200)).body
      .data;
    expect(afterDetach.list_id).toBeNull();
    expect(afterDetach.workspace_id).toBe(ws2._id);

    // Reject detach_items on task list
    const tempTaskList = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws2._id, name: 'Task List Temp' })
        .expect(201)
    ).body.data;

    await request(ctx.app)
      .delete(`/api/lists/task/${tempTaskList._id}`)
      .send({ confirm: true, detach_items: true })
      .expect(400);

    await request(ctx.app)
      .delete(`/api/lists/task/${tempTaskList._id}`)
      .send({ confirm: true })
      .expect(200);
  });
});
