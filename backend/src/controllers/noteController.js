export function createNoteController(noteService) {
  return {
    async list(req, res) {
      const { workspace_id, list_id, type, status } = req.query;
      const records = await noteService.listRecords({
        workspaceId: workspace_id,
        listId: list_id,
        type,
        status
      });
      res.json({ data: records });
    },

    async getById(req, res) {
      const record = await noteService.getRecordById(req.params.id);
      res.json({ data: record });
    },

    async create(req, res) {
      const { record, replayed } = await noteService.createRecord(req.body, {
        userId: req.context.userId,
        idempotencyKey: req.context.idempotencyKey
      });
      res.status(replayed ? 200 : 201).json({ data: record, replayed });
    },

    async update(req, res) {
      const record = await noteService.updateRecord(req.params.id, req.body, {
        sessionId: req.context.sessionId
      });
      res.json({ data: record });
    },

    async archive(req, res) {
      const record = await noteService.archiveRecord(req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: record });
    },

    async restore(req, res) {
      const record = await noteService.restoreRecord(req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: record });
    },

    async convert(req, res) {
      const record = await noteService.convertRecord(req.params.id, req.body, {
        sessionId: req.context.sessionId
      });
      res.json({ data: record });
    },

    async move(req, res) {
      const record = await noteService.moveRecord(req.params.id, req.body, {
        sessionId: req.context.sessionId
      });
      res.json({ data: record });
    },

    async remove(req, res) {
      const confirmFromQuery = req.query.confirm === 'true';
      const rawBody = req.body;
      const isNonObjectBody =
        rawBody !== undefined &&
        rawBody !== null &&
        (typeof rawBody !== 'object' || Array.isArray(rawBody));
      const payload = isNonObjectBody
        ? rawBody
        : {
            ...(rawBody || {}),
            ...(confirmFromQuery && rawBody?.confirm === undefined ? { confirm: true } : {})
          };
      const result = await noteService.deleteRecord(req.params.id, payload, {
        sessionId: req.context.sessionId
      });
      res.json({ data: result });
    },

    async acquireLock(req, res) {
      const result = await noteService.acquireLock(req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: result });
    },

    async releaseLock(req, res) {
      const result = await noteService.releaseLock(req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: result });
    }
  };
}
