const REDACTED_KEYS = new Set([
  'content',
  'markdown',
  'body',
  'previousContent',
  'previous_content',
  'password',
  'secret',
  'token',
  'authorization'
]);

function sanitizeMeta(value, depth = 0) {
  if (depth > 4) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeMeta(item, depth + 1));
  }
  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key) || REDACTED_KEYS.has(key.toLowerCase())) {
      clean[key] = '[REDACTED]';
    } else {
      clean[key] = sanitizeMeta(val, depth + 1);
    }
  }
  return clean;
}

export function createLogger({ silent = false } = {}) {
  function emit(level, message, meta = {}) {
    if (silent) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...sanitizeMeta(meta)
    };
    const serialized = JSON.stringify(entry);
    if (level === 'error') {
      console.error(serialized);
    } else if (level === 'warn') {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  }

  return {
    info: (msg, meta) => emit('info', msg, meta),
    warn: (msg, meta) => emit('warn', msg, meta),
    error: (msg, meta) => emit('error', msg, meta),
    sanitizeMeta
  };
}
