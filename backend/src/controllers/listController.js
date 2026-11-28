export function createListController(listService) {
  return {
    async listByWorkspace(req, res) {
      const { kind } = req.params;
      const { workspace_id, status } = req.query;
      const lists = await listService.listByWorkspace(kind, workspace_id, { status });
      res.json({ data: lists });
    },

    async create(req, res) {
      const list = await listService.createList(req.params.kind, req.body, {
        userId: req.context.userId
      });
      res.status(201).json({ data: list });
    },

    async update(req, res) {
      const list = await listService.updateList(req.params.kind, req.params.id, req.body);
      res.json({ data: list });
    },

    async reorder(req, res) {
      const lists = await listService.reorderLists(req.params.kind, req.body);
      res.json({ data: lists });
    },

    async archive(req, res) {
      const list = await listService.archiveList(req.params.kind, req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: list });
    },

    async restore(req, res) {
      const list = await listService.restoreList(req.params.kind, req.params.id, req.body, {
        sessionId: req.context.sessionId
      });
      res.json({ data: list });
    },

    async reopenTaskList(req, res) {
      const list = await listService.reopenTaskList(req.params.id);
      res.json({ data: list });
    },

    async getDeleteImpact(req, res) {
      const impact = await listService.getDeleteImpact(req.params.kind, req.params.id);
      res.json({ data: impact });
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
      const result = await listService.deleteList(req.params.kind, req.params.id, payload, {
        sessionId: req.context.sessionId
      });
      res.json({ data: result });
    }
  };
}
