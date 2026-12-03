export function createModuleController(moduleService) {
  return {
    async list(_req, res) {
      const modules = await moduleService.listModules();
      res.json({ data: modules });
    },

    async getBySlug(req, res) {
      const mod = await moduleService.getModuleBySlug(req.params.slug);
      res.json({ data: mod });
    },

    async updateStatus(req, res) {
      const mod = await moduleService.updateModuleStatus(req.params.slug, req.body);
      res.json({ data: mod });
    },

    async previewMarkdown(req, res) {
      const preview = await moduleService.previewMarkdownImport(req.body);
      res.json({ data: preview });
    },

    async importMarkdown(req, res) {
      const { result, replayed } = await moduleService.importMarkdownFile(req.body, {
        userId: req.context.userId,
        sessionId: req.context.sessionId,
        idempotencyKey: req.context.idempotencyKey
      });
      res.status(replayed ? 200 : 201).json({ data: result, replayed });
    }
  };
}
