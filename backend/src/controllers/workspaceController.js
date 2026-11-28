export function createWorkspaceController(workspaceService) {
  return {
    async list(req, res) {
      const { status } = req.query;
      const workspaces = await workspaceService.listWorkspaces({ status });
      res.json({ data: workspaces });
    },

    async getById(req, res) {
      const workspace = await workspaceService.getWorkspaceById(req.params.id);
      res.json({ data: workspace });
    },

    async create(req, res) {
      const workspace = await workspaceService.createWorkspace(req.body, {
        userId: req.context.userId
      });
      res.status(201).json({ data: workspace });
    },

    async update(req, res) {
      const workspace = await workspaceService.updateWorkspace(req.params.id, req.body);
      res.json({ data: workspace });
    },

    async archive(req, res) {
      const workspace = await workspaceService.archiveWorkspace(req.params.id, {
        sessionId: req.context.sessionId
      });
      res.json({ data: workspace });
    },

    async restore(req, res) {
      const workspace = await workspaceService.restoreWorkspace(req.params.id);
      res.json({ data: workspace });
    },

    async getDeleteImpact(req, res) {
      const impact = await workspaceService.getDeleteImpact(req.params.id);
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
      const result = await workspaceService.deleteWorkspace(req.params.id, payload, {
        sessionId: req.context.sessionId
      });
      res.json({ data: result });
    }
  };
}
