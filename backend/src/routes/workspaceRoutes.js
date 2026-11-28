import { Router } from 'express';

export function createWorkspaceRoutes(controller) {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', controller.create);
  router.get('/:id', controller.getById);
  router.patch('/:id', controller.update);
  router.post('/:id/archive', controller.archive);
  router.post('/:id/restore', controller.restore);
  router.get('/:id/delete-impact', controller.getDeleteImpact);
  router.delete('/:id', controller.remove);
  return router;
}
