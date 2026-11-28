export function createDiagnosticsController(recoveryService) {
  return {
    async getDiagnostics(_req, res) {
      const report = await recoveryService.runDiagnostics();
      res.json({ data: report });
    },

    async listOperations(req, res) {
      const { status } = req.query;
      const operations = await recoveryService.listOperations({ status });
      res.json({ data: operations });
    },

    async runRecovery(_req, res) {
      const result = await recoveryService.processPendingOperations();
      res.json({ data: result });
    },

    async retryOperation(req, res) {
      const result = await recoveryService.retryOperation(req.params.id);
      res.json({ data: result });
    }
  };
}
