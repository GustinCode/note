import { Router } from 'express';

export function createModuleRoutes(controller) {
  const router = Router();

  router.get('/', controller.list);
  router.post('/markdown-transcriber/preview', controller.previewMarkdown);
  router.post('/markdown-transcriber/import', controller.importMarkdown);
  router.get('/:slug', controller.getBySlug);
  router.patch('/:slug', controller.updateStatus);

  return router;
}
