import { MongoClient } from 'mongodb';
import { ensureIndexes } from '../models/indexes.js';

export async function connectDatabase(config, logger) {
  let memoryServer = null;
  let uri = config.mongodbUri;

  if (config.mongodbUseMemory) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    uri = memoryServer.getUri();
    logger?.info('Started in-memory MongoDB server for local development/testing');
  }

  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000
  });
  await client.connect();
  const db = client.db(config.mongodbDbName);
  await ensureIndexes(db);

  return {
    client,
    db,
    memoryServer,
    async close() {
      await client.close();
      if (memoryServer) {
        await memoryServer.stop();
      }
    }
  };
}
