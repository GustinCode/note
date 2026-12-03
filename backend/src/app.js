import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createDiagnosticsController } from './controllers/diagnosticsController.js';
import { createListController } from './controllers/listController.js';
import { createModuleController } from './controllers/moduleController.js';
import { createNoteController } from './controllers/noteController.js';
import { createWorkspaceController } from './controllers/workspaceController.js';
import { AppError, ERROR_CODES } from './errors/AppError.js';
import { createErrorMiddleware } from './middleware/errorMiddleware.js';
import { sessionMiddleware } from './middleware/sessionMiddleware.js';
import { createFileOperationRepository } from './repositories/fileOperationRepository.js';
import { createListRepository } from './repositories/listRepository.js';
import { createModuleRepository } from './repositories/moduleRepository.js';
import { createNoteRepository } from './repositories/noteRepository.js';
import { createUserRepository } from './repositories/userRepository.js';
import { createWorkspaceRepository } from './repositories/workspaceRepository.js';
import { createApiRouter } from './routes/index.js';
import { createBootstrapService } from './services/bootstrapService.js';
import { createListService } from './services/listService.js';
import { createLogger } from './services/logger.js';
import { createModuleService } from './services/moduleService.js';
import { createNoteService } from './services/noteService.js';
import { createRecoveryService } from './services/recoveryService.js';
import { createLocalStorageService } from './services/storageService.js';
import { createWorkspaceService } from './services/workspaceService.js';

export function buildContainer({ db, config, logger, overrides = {} }) {
  const log = logger ?? createLogger({ silent: config.nodeEnv === 'test' });

  const repositories = {
    userRepository: overrides.userRepository ?? createUserRepository(db),
    workspaceRepository: overrides.workspaceRepository ?? createWorkspaceRepository(db),
    listRepository: overrides.listRepository ?? createListRepository(db),
    noteRepository: overrides.noteRepository ?? createNoteRepository(db),
    fileOperationRepository:
      overrides.fileOperationRepository ?? createFileOperationRepository(db),
    moduleRepository: overrides.moduleRepository ?? createModuleRepository(db)
  };

  const storageService =
    overrides.storageService ??
    createLocalStorageService({
      contentRoot: config.contentRoot,
      logger: log
    });

  const bootstrapService = createBootstrapService({
    userRepository: repositories.userRepository,
    workspaceRepository: repositories.workspaceRepository,
    moduleRepository: repositories.moduleRepository,
    storageService,
    logger: log
  });

  const noteService = createNoteService({
    userRepository: repositories.userRepository,
    workspaceRepository: repositories.workspaceRepository,
    listRepository: repositories.listRepository,
    noteRepository: repositories.noteRepository,
    fileOperationRepository: repositories.fileOperationRepository,
    storageService,
    config,
    logger: log
  });

  const listService = createListService({
    userRepository: repositories.userRepository,
    workspaceRepository: repositories.workspaceRepository,
    listRepository: repositories.listRepository,
    noteRepository: repositories.noteRepository,
    fileOperationRepository: repositories.fileOperationRepository,
    noteService
  });

  const workspaceService = createWorkspaceService({
    userRepository: repositories.userRepository,
    workspaceRepository: repositories.workspaceRepository,
    listRepository: repositories.listRepository,
    noteRepository: repositories.noteRepository,
    fileOperationRepository: repositories.fileOperationRepository,
    noteService
  });

  const recoveryService = createRecoveryService({
    workspaceRepository: repositories.workspaceRepository,
    listRepository: repositories.listRepository,
    noteRepository: repositories.noteRepository,
    fileOperationRepository: repositories.fileOperationRepository,
    storageService,
    noteService,
    config,
    logger: log
  });

  const moduleService = createModuleService({
    userRepository: repositories.userRepository,
    moduleRepository: repositories.moduleRepository,
    listRepository: repositories.listRepository,
    noteRepository: repositories.noteRepository,
    listService,
    noteService
  });

  const controllers = {
    workspaceController: createWorkspaceController(workspaceService),
    listController: createListController(listService),
    noteController: createNoteController(noteService),
    diagnosticsController: createDiagnosticsController(recoveryService),
    moduleController: createModuleController(moduleService)
  };

  return {
    logger: log,
    repositories,
    storageService,
    bootstrapService,
    services: {
      workspaceService,
      listService,
      noteService,
      recoveryService,
      moduleService
    },
    controllers
  };
}

export function createApp({ container, config }) {
  const app = express();

  const allowedOrigins =
    config.corsOrigin === '*'
      ? null
      : config.corsOrigin
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

  app.use((req, res, next) => {
    const corsMiddleware = cors({
      origin(origin, callback) {
        if (!origin || !allowedOrigins) {
          return callback(null, true);
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        // Always permit same-origin requests when hosting frontend + API on any machine IP/domain
        try {
          if (req.headers.host && new URL(origin).host === req.headers.host) {
            return callback(null, true);
          }
        } catch {
          // ignore malformed Origin header
        }
        return callback(null, false);
      },
      credentials: false
    });
    return corsMiddleware(req, res, next);
  });
  app.use(express.json({ limit: '5mb' }));
  app.use(sessionMiddleware);

  app.use('/api', createApiRouter(container.controllers));

  // Ensure unmatched /api routes always return structured JSON 404
  app.use('/api', (_req, _res, next) => {
    next(
      new AppError({
        code: ERROR_CODES.NOT_FOUND,
        statusCode: 404,
        message: 'Route not found'
      })
    );
  });

  // Optionally serve compiled frontend SPA when FRONTEND_DIST_DIR is configured (e.g. Docker container).
  // Strictly isolated from contentRoot (Scope Section 9.5).
  if (config.frontendDistDir && fs.existsSync(path.join(config.frontendDistDir, 'index.html'))) {
    const resolvedDist = path.resolve(config.frontendDistDir);
    const resolvedContent = path.resolve(config.contentRoot);
    const overlapsContent =
      resolvedDist === resolvedContent ||
      resolvedContent.startsWith(resolvedDist + path.sep) ||
      resolvedDist.startsWith(resolvedContent + path.sep);

    if (overlapsContent) {
      throw new Error('FRONTEND_DIST_DIR must never overlap with CONTENT_ROOT');
    }

    app.use(express.static(resolvedDist));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(resolvedDist, 'index.html'));
    });
  }

  app.use((_req, _res, next) => {
    next(
      new AppError({
        code: ERROR_CODES.NOT_FOUND,
        statusCode: 404,
        message: 'Route not found'
      })
    );
  });

  app.use(createErrorMiddleware(container.logger));

  return app;
}
