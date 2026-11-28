import { Router } from 'express';
import { createDiagnosticsRoutes } from './diagnosticsRoutes.js';
import { createListRoutes } from './listRoutes.js';
import { createNoteRoutes } from './noteRoutes.js';
import { createWorkspaceRoutes } from './workspaceRoutes.js';

export function createApiRouter(controllers) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      data: {
        status: 'ok',
        timestamp: new Date().toISOString()
      }
    });
  });

  router.use('/workspaces', createWorkspaceRoutes(controllers.workspaceController));
  router.use('/lists', createListRoutes(controllers.listController));
  router.use('/notes', createNoteRoutes(controllers.noteController));
  router.use('/diagnostics', createDiagnosticsRoutes(controllers.diagnosticsController));

  return router;
}
