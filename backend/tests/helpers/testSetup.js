import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildContainer, createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { ensureIndexes } from '../../src/models/indexes.js';

export async function createTestContext({ configOverrides = {}, containerOverrides = {} } = {}) {
  const memoryServer = await MongoMemoryServer.create();
  const uri = memoryServer.getUri();
  const dbName = `note_mvp_test_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  await ensureIndexes(db);

  const contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'note-mvp-content-'));

  const config = loadConfig({
    nodeEnv: 'test',
    mongodbUri: uri,
    mongodbDbName: dbName,
    mongodbUseMemory: false,
    contentRoot,
    corsOrigin: '*',
    recoveryBaseDelayMs: 10,
    recoveryMaxAttempts: 3,
    recoveryStaleOpMs: 50,
    editingLockTtlMs: 2000,
    ...configOverrides
  });

  const container = buildContainer({
    db,
    config,
    overrides: containerOverrides
  });
  await container.bootstrapService.initialize();
  const app = createApp({ container, config });

  return {
    memoryServer,
    client,
    db,
    config,
    contentRoot,
    container,
    app,
    async rebuildServer({ newConfigOverrides = {}, newContainerOverrides = {} } = {}) {
      const nextConfig = { ...config, ...newConfigOverrides };
      const nextContainer = buildContainer({
        db,
        config: nextConfig,
        overrides: newContainerOverrides
      });
      await nextContainer.bootstrapService.initialize();
      const nextApp = createApp({ container: nextContainer, config: nextConfig });
      return { container: nextContainer, app: nextApp, config: nextConfig };
    },
    async cleanup() {
      container.services.recoveryService.stopBackgroundWorker();
      await client.close();
      await memoryServer.stop();
      await fs.rm(contentRoot, { recursive: true, force: true });
    }
  };
}
