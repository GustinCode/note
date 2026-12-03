import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../src/errors/AppError.js';
import { BUILT_IN_MODULES } from '../src/models/constants.js';
import { createTestContext } from './helpers/testSetup.js';

describe('Add-on Module: Markdown Transcriber (.md -> Note + Task List + Note->Task conversion)', () => {
  let ctx;
  let ws1;
  let noteList1;

  beforeAll(async () => {
    ctx = await createTestContext();
    ws1 = (await request(ctx.app).get('/api/workspaces').expect(200)).body.data[0];
    noteList1 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'Notas do Projeto' })
        .expect(201)
    ).body.data;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('registers markdown-transcriber in modules collection on bootstrap and persists enable/disable state across restarts', async () => {
    const listRes = await request(ctx.app).get('/api/modules').expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0]).toMatchObject({
      slug: BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER,
      status: 'enabled',
      stats: {
        imports_count: 0,
        notes_created: 0,
        tasks_created: 0,
        task_lists_created: 0
      }
    });

    // Disable module
    const disabledRes = await request(ctx.app)
      .patch(`/api/modules/${BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER}`)
      .send({ status: 'disabled' })
      .expect(200);
    expect(disabledRes.body.data.status).toBe('disabled');

    // Preview and import are blocked when module is disabled
    const blockedPreview = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/preview')
      .send({ file_name: 'teste.md', content: '- isso é uma nota' })
      .expect(409);
    expect(blockedPreview.body.error.code).toBe(ERROR_CODES.MODULE_DISABLED);

    const blockedImport = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .send({
        workspace_id: ws1._id,
        file_name: 'teste.md',
        content: '- isso é uma nota'
      })
      .expect(409);
    expect(blockedImport.body.error.code).toBe(ERROR_CODES.MODULE_DISABLED);

    // Simulated server restart preserves disabled status
    const rebuilt = await ctx.rebuildServer();
    const afterRestart = await request(rebuilt.app)
      .get(`/api/modules/${BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER}`)
      .expect(200);
    expect(afterRestart.body.data.status).toBe('disabled');
    rebuilt.container.services.recoveryService.stopBackgroundWorker();

    // Re-enable module
    const enabledRes = await request(ctx.app)
      .patch(`/api/modules/${BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER}`)
      .send({ status: 'enabled' })
      .expect(200);
    expect(enabledRes.body.data.status).toBe('enabled');
  });

  it('previews recognized notes, activities, indented details, completed items, and ignores code blocks or markdown links', async () => {
    const markdown = [
      '# Reunião de Arquitetura',
      '',
      '- isso é uma nota',
      '- revisar documentação [x](https://example.com)',
      '```md',
      '- linha dentro de bloco de código',
      '[ ] não deve virar tarefa',
      '```',
      '[ ] reconhecer como atividade',
      '  Detalhe técnico da primeira atividade',
      '- [ ] segunda atividade formato GFM',
      '[x] atividade já finalizada'
    ].join('\n');

    const res = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/preview')
      .send({
        file_name: 'pasta/Planejamento Sprint 04.md',
        content: markdown
      })
      .expect(200);

    expect(res.body.data).toMatchObject({
      source_file_name: 'Planejamento Sprint 04.md',
      base_name: 'Planejamento Sprint 04',
      will_create_note: true,
      will_create_task_list: true,
      task_list_name: 'Planejamento Sprint 04',
      activities_count: 3,
      pending_activities_count: 2,
      completed_activities_count: 1
    });

    expect(res.body.data.note_preview.recognized_notes).toEqual([
      'isso é uma nota',
      'revisar documentação [x](https://example.com)'
    ]);
    expect(res.body.data.note_preview.content).toContain('# Reunião de Arquitetura');
    expect(res.body.data.note_preview.content).toContain('[ ] não deve virar tarefa');
    expect(res.body.data.note_preview.content).not.toContain('reconhecer como atividade');

    expect(res.body.data.activities).toEqual([
      {
        title: 'reconhecer como atividade',
        content: 'Detalhe técnico da primeira atividade',
        completed: false
      },
      {
        title: 'segunda atividade formato GFM',
        content: '',
        completed: false
      },
      {
        title: 'atividade já finalizada',
        content: '',
        completed: true
      }
    ]);
  });

  it('imports .md file by creating the main note, creating a task list with the .md name, creating each activity as a note first and converting it to a task, with full idempotency and filesystem consistency', async () => {
    const createSpy = vi.spyOn(ctx.container.services.noteService, 'createRecord');
    const convertSpy = vi.spyOn(ctx.container.services.noteService, 'convertRecord');

    const mdContent = [
      '# Notas da Entrega',
      '- isso é uma nota',
      '- outra observação relevante',
      '[x] etapa concluída primeiro',
      '[ ] reconhecer como atividade',
      '  Validar armazenamento atômico'
    ].join('\n');

    const importRes = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .set('Idempotency-Key', 'idem-md-import-1')
      .send({
        workspace_id: ws1._id,
        note_list_id: noteList1._id,
        file_name: 'entrega-v1.md',
        content: mdContent
      })
      .expect(201);

    expect(importRes.body.replayed).toBe(false);
    const data = importRes.body.data;
    expect(data.base_name).toBe('entrega-v1');
    expect(data.summary).toEqual({
      recognized_notes_count: 2,
      note_created: true,
      task_list_created: true,
      tasks_created_count: 2,
      completed_tasks_count: 1
    });

    // Main note checks
    expect(data.main_note).toMatchObject({
      workspace_id: ws1._id,
      list_id: noteList1._id,
      type: 'note',
      title: 'entrega-v1',
      status: 'active',
      content: '# Notas da Entrega\n- isso é uma nota\n- outra observação relevante'
    });

    // Task list created with .md file name and kept active because 1 task is still pending
    expect(data.task_list).toMatchObject({
      workspace_id: ws1._id,
      kind: 'task',
      name: 'entrega-v1',
      status: 'active'
    });

    // Verify every activity was FIRST created as type: 'note' and THEN converted to type: 'task'
    expect(createSpy).toHaveBeenCalledTimes(3); // 1 main note + 2 activity notes
    expect(createSpy.mock.calls[1][0]).toMatchObject({
      workspace_id: ws1._id,
      list_id: null,
      type: 'note',
      title: 'etapa concluída primeiro'
    });
    expect(createSpy.mock.calls[2][0]).toMatchObject({
      workspace_id: ws1._id,
      list_id: null,
      type: 'note',
      title: 'reconhecer como atividade',
      content: 'Validar armazenamento atômico'
    });

    expect(convertSpy).toHaveBeenCalledTimes(2);
    expect(convertSpy.mock.calls[0][1]).toEqual({
      target_type: 'task',
      target_list_id: data.task_list._id
    });
    expect(convertSpy.mock.calls[1][1]).toEqual({
      target_type: 'task',
      target_list_id: data.task_list._id
    });

    expect(data.tasks[0]).toMatchObject({
      list_id: data.task_list._id,
      type: 'task',
      title: 'etapa concluída primeiro',
      status: 'completed'
    });
    expect(data.tasks[1]).toMatchObject({
      list_id: data.task_list._id,
      type: 'task',
      title: 'reconhecer como atividade',
      status: 'active',
      content: 'Validar armazenamento atômico'
    });

    createSpy.mockRestore();
    convertSpy.mockRestore();

    // Idempotent replay with same Idempotency-Key does not duplicate records or task lists
    const replayRes = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .set('Idempotency-Key', 'idem-md-import-1')
      .send({
        workspace_id: ws1._id,
        note_list_id: noteList1._id,
        file_name: 'entrega-v1.md',
        content: mdContent
      })
      .expect(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.data.main_note._id).toBe(data.main_note._id);
    expect(replayRes.body.data.task_list._id).toBe(data.task_list._id);

    // Module telemetry reflects single execution
    const modRes = await request(ctx.app)
      .get(`/api/modules/${BUILT_IN_MODULES.MARKDOWN_TRANSCRIBER}`)
      .expect(200);
    expect(modRes.body.data.stats).toEqual({
      imports_count: 1,
      notes_created: 1,
      tasks_created: 2,
      task_lists_created: 1
    });

    // Diagnostics confirms zero orphan files and full DB/filesystem consistency
    const diagRes = await request(ctx.app).get('/api/diagnostics').expect(200);
    expect(diagRes.body.data.healthy).toBe(true);
  });

  it('handles notes-only and activities-only .md files cleanly and validates errors', async () => {
    // Notes-only .md file -> creates main note, no task list
    const notesOnly = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .send({
        workspace_id: ws1._id,
        file_name: 'apenas-notas.md',
        content: '- ideia principal\n- segunda ideia'
      })
      .expect(201);
    expect(notesOnly.body.data.main_note.title).toBe('apenas-notas');
    expect(notesOnly.body.data.task_list).toBeNull();
    expect(notesOnly.body.data.tasks).toHaveLength(0);

    // Activities-only .md file -> creates task list + tasks, no empty clutter note
    const tasksOnly = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .send({
        workspace_id: ws1._id,
        file_name: 'checklist-rapido.md',
        content: '[ ] revisar PR\n[ ] publicar release'
      })
      .expect(201);
    expect(tasksOnly.body.data.main_note).toBeNull();
    expect(tasksOnly.body.data.task_list.name).toBe('checklist-rapido');
    expect(tasksOnly.body.data.tasks).toHaveLength(2);

    // Empty .md content -> 400 VALIDATION_ERROR
    const emptyMd = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .send({
        workspace_id: ws1._id,
        file_name: 'vazio.md',
        content: '   \n  '
      })
      .expect(400);
    expect(emptyMd.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Forbidden storage field -> 400 FORBIDDEN_FIELD
    const forbiddenRes = await request(ctx.app)
      .post('/api/modules/markdown-transcriber/import')
      .send({
        workspace_id: ws1._id,
        file_name: 'ataque.md',
        content: '- item',
        storage_key: '../etc/passwd'
      })
      .expect(400);
    expect(forbiddenRes.body.error.code).toBe(ERROR_CODES.FORBIDDEN_FIELD);
  });
});
