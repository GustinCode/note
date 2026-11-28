import { Router } from 'express';

export function createDiagnosticsRoutes(controller) {
  const router = Router();
  router.get('/', controller.getDiagnostics);
  router.get('/operations', controller.listOperations);
  router.post('/recover', controller.runRecovery);
  router.post('/operations/:id/retry', controller.retryOperation);
  return router;
}
