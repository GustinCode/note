import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(BACKEND_ROOT, '.env') });

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(overrides = {}) {
  const rawContentRoot = overrides.contentRoot ?? process.env.CONTENT_ROOT ?? './content';
  const resolvedContentRoot = path.isAbsolute(rawContentRoot)
    ? path.resolve(rawContentRoot)
    : path.resolve(BACKEND_ROOT, rawContentRoot);

  const rawFrontendDist = overrides.frontendDistDir ?? process.env.FRONTEND_DIST_DIR ?? '';
  const resolvedFrontendDist = rawFrontendDist
    ? path.isAbsolute(rawFrontendDist)
      ? path.resolve(rawFrontendDist)
      : path.resolve(BACKEND_ROOT, rawFrontendDist)
    : null;

  return {
    host: overrides.host ?? process.env.HOST ?? '127.0.0.1',
    port: parsePositiveInt(overrides.port ?? process.env.PORT, 3001),
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    mongodbUri: overrides.mongodbUri ?? process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/note_mvp',
    mongodbDbName: overrides.mongodbDbName ?? process.env.MONGODB_DB_NAME ?? 'note_mvp',
    mongodbUseMemory:
      overrides.mongodbUseMemory ??
      String(process.env.MONGODB_USE_MEMORY ?? 'false').toLowerCase() === 'true',
    contentRoot: resolvedContentRoot,
    frontendDistDir: resolvedFrontendDist,
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    recoveryIntervalMs: parsePositiveInt(
      overrides.recoveryIntervalMs ?? process.env.RECOVERY_INTERVAL_MS,
      15000
    ),
    recoveryMaxAttempts: parsePositiveInt(
      overrides.recoveryMaxAttempts ?? process.env.RECOVERY_MAX_ATTEMPTS,
      5
    ),
    recoveryBaseDelayMs: parsePositiveInt(
      overrides.recoveryBaseDelayMs ?? process.env.RECOVERY_BASE_DELAY_MS,
      1000
    ),
    recoveryStaleOpMs: parsePositiveInt(
      overrides.recoveryStaleOpMs ?? process.env.RECOVERY_STALE_OP_MS,
      60000
    ),
    editingLockTtlMs: parsePositiveInt(
      overrides.editingLockTtlMs ?? process.env.EDITING_LOCK_TTL_MS,
      60000
    )
  };
}
