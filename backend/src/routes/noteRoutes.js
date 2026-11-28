import { Router } from 'express';

export function createNoteRoutes(controller) {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', controller.create);
  router.get('/:id', controller.getById);
  router.patch('/:id', controller.update);
  router.post('/:id/archive', controller.archive);
  router.post('/:id/restore', controller.restore);
  router.post('/:id/convert', controller.convert);
  router.post('/:id/move', controller.move);
  router.post('/:id/lock', controller.acquireLock);
  router.delete('/:id/lock', controller.releaseLock);
  router.delete('/:id', controller.remove);
  return router;
}
