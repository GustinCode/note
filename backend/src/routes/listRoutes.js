import { Router } from 'express';

export function createListRoutes(controller) {
  const router = Router();
  router.post('/task/:id/reopen', controller.reopenTaskList);
  router.get('/:kind', controller.listByWorkspace);
  router.post('/:kind', controller.create);
  router.post('/:kind/reorder', controller.reorder);
  router.patch('/:kind/:id', controller.update);
  router.post('/:kind/:id/archive', controller.archive);
  router.post('/:kind/:id/restore', controller.restore);
  router.get('/:kind/:id/delete-impact', controller.getDeleteImpact);
  router.delete('/:kind/:id', controller.remove);
  return router;
}
