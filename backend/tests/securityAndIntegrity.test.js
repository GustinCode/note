import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../src/errors/AppError.js';
import { createLogger } from '../src/services/logger.js';
import { createTestContext } from './helpers/testSetup.js';

describe('18.4 Security and Data Integrity', () => {
  let ctx;
  let ws1;
  let ws2;
  let noteListWs1;
  let taskListWs1;
  let noteListWs2;

  beforeAll(async () => {
    ctx = await createTestContext();
    ws1 = (await request(ctx.app).get('/api/workspaces').expect(200)).body.data[0];
    ws2 = (await request(ctx.app).post('/api/workspaces').send({ name: 'Other WS' }).expect(201))
      .body.data;
    noteListWs1 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws1._id, name: 'NL 1' })
        .expect(201)
    ).body.data;
    taskListWs1 = (
      await request(ctx.app)
        .post('/api/lists/task')
        .send({ workspace_id: ws1._id, name: 'TL 1' })
        .expect(201)
    ).body.data;
    noteListWs2 = (
      await request(ctx.app)
        .post('/api/lists/note')
        .send({ workspace_id: ws2._id, name: 'NL 2' })
        .expect(201)
    ).body.data;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('rejects client attempts to inject storage_key, content_file, filename, or arbitrary paths', async () => {
    const payloads = [
      { storage_key: '../../etc/passwd' },
      { content_file: { storage_key: 'notes/custom.md' } },
      { filename: '../hack.md' },
      { file_path: '/tmp/evil.md' },
      { path: '../secret.md' }
    ];

    for (const extra of payloads) {
      const res = await request(ctx.app)
        .post('/api/notes')
        .send({
          workspace_id: ws1._id,
          list_id: noteListWs1._id,
          type: 'note',
          title: 'Injection Test',
          content: 'test',
          ...extra
        })
        .expect(400);
      expect(res.body.error.code).toBe(ERROR_CODES.FORBIDDEN_FIELD);
    }
  });

  it('rejects cross-workspace list references and list-type mismatches', async () => {
    // Note in ws1 pointing to noteListWs2 (belongs to ws2)
    const crossWs = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        list_id: noteListWs2._id,
        type: 'note',
        title: 'Cross WS',
        content: ''
      })
      .expect(400);
    expect(crossWs.body.error.code).toBe(ERROR_CODES.WORKSPACE_MISMATCH);

    // Note pointing to taskListWs1
    const wrongTypeNote = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        list_id: taskListWs1._id,
        type: 'note',
        title: 'Wrong list type',
        content: ''
      })
      .expect(400);
    expect(wrongTypeNote.body.error.code).toBe(ERROR_CODES.LIST_TYPE_MISMATCH);

    // Task pointing to noteListWs1
    const wrongTypeTask = await request(ctx.app)
      .post('/api/notes')
      .send({
        workspace_id: ws1._id,
        list_id: noteListWs1._id,
        type: 'task',
        title: 'Wrong list type',
        content: ''
      })
      .expect(400);
    expect(wrongTypeTask.body.error.code).toBe(ERROR_CODES.LIST_TYPE_MISMATCH);
  });

  it('rejects invalid ObjectIds and malformed JSON cleanly without leaking internals', async () => {
    const badId = await request(ctx.app).get('/api/notes/not-an-object-id').expect(400);
    expect(badId.body.error.code).toBe(ERROR_CODES.INVALID_ID);

    const badJson = await request(ctx.app)
      .post('/api/workspaces')
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expect(badJson.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('redacts private Markdown content and secrets in structured logger metadata', () => {
    const logger = createLogger({ silent: true });
    const sanitized = logger.sanitizeMeta({
      record_id: '123',
      content: 'Super private diary entry',
      markdown: '# Secret',
      token: 'abc-secret-token',
      nested: { password: '123', safe: 'ok' }
    });
    expect(sanitized.record_id).toBe('123');
    expect(sanitized.content).toBe('[REDACTED]');
    expect(sanitized.markdown).toBe('[REDACTED]');
    expect(sanitized.token).toBe('[REDACTED]');
    expect(sanitized.nested.password).toBe('[REDACTED]');
    expect(sanitized.nested.safe).toBe('ok');
  });

  it('validates X-Session-Id / Idempotency-Key header bounds, non-object DELETE payloads, and creator user existence', async () => {
    const oversized = 'x'.repeat(300);
    const badSession = await request(ctx.app)
      .get('/api/workspaces')
      .set('X-Session-Id', oversized)
      .expect(400);
    expect(badSession.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const badIdem = await request(ctx.app)
      .post('/api/notes')
      .set('Idempotency-Key', oversized)
      .send({
        workspace_id: ws1._id,
        list_id: noteListWs1._id,
        type: 'note',
        title: 'Oversized Header',
        content: ''
      })
      .expect(400);
    expect(badIdem.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Array body on DELETE with ?confirm=true must not bypass schema validation
    const arrayDeleteBody = await request(ctx.app)
      .delete(`/api/notes/${noteListWs1._id}?confirm=true`)
      .send(['unexpected-array'])
      .expect(400);
    expect(arrayDeleteBody.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Non-existent user_id rejected across workspace, list, and record creation (Rule 13.1)
    await expect(
      ctx.container.services.workspaceService.createWorkspace(
        { name: 'Ghost WS' },
        { userId: 'ghost_user' }
      )
    ).rejects.toMatchObject({ code: ERROR_CODES.USER_NOT_FOUND, statusCode: 400 });

    await expect(
      ctx.container.services.listService.createList(
        'note',
        { workspace_id: ws1._id, name: 'Ghost List' },
        { userId: 'ghost_user' }
      )
    ).rejects.toMatchObject({ code: ERROR_CODES.USER_NOT_FOUND, statusCode: 400 });

    await expect(
      ctx.container.services.noteService.createRecord(
        { workspace_id: ws1._id, type: 'note', title: 'Ghost Note', content: '' },
        { userId: 'ghost_user' }
      )
    ).rejects.toMatchObject({ code: ERROR_CODES.USER_NOT_FOUND, statusCode: 400 });
  });
});
