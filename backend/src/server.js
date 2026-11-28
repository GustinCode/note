import { buildContainer, createApp } from './app.js';
import { connectDatabase } from './config/db.js';
import { loadConfig } from './config/env.js';
import { createLogger } from './services/logger.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger({ silent: false });

  const dbConnection = await connectDatabase(config, logger);
  const container = buildContainer({ db: dbConnection.db, config, logger });

  await container.bootstrapService.initialize();

  // Resume any pending operations left over from a previous run/crash
  await container.services.recoveryService.processPendingOperations();
  container.services.recoveryService.startBackgroundWorker();

  const app = createApp({ container, config });

  const server = app.listen(config.port, config.host, () => {
    logger.info('Backend server listening', {
      host: config.host,
      port: config.port,
      content_root: config.contentRoot,
      serving_frontend: Boolean(config.frontendDistDir),
      mongodb_db: config.mongodbDbName,
      in_memory_db: config.mongodbUseMemory
    });
  });

  async function shutdown(signal) {
    logger.info('Shutting down gracefully', { signal });
    container.services.recoveryService.stopBackgroundWorker();
    server.close(async () => {
      try {
        await dbConnection.close();
      } finally {
        process.exit(0);
      }
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
