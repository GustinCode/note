import { AppError, ERROR_CODES } from '../errors/AppError.js';
import { DEFAULT_USER_ID } from '../models/constants.js';

const MAX_HEADER_TOKEN_LENGTH = 256;
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function normalizeHeaderToken(rawValue, headerName) {
  if (rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue !== 'string') {
    throw new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      statusCode: 400,
      message: `Invalid ${headerName} header`
    });
  }
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_HEADER_TOKEN_LENGTH || CONTROL_CHAR_REGEX.test(trimmed)) {
    throw new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      statusCode: 400,
      message: `${headerName} header exceeds maximum length or contains invalid characters`
    });
  }
  return trimmed;
}

export function sessionMiddleware(req, _res, next) {
  try {
    const rawSessionId = req.header('X-Session-Id') || req.header('x-session-id');
    const rawIdempotencyKey = req.header('Idempotency-Key') || req.header('idempotency-key');

    req.context = {
      // MVP shared logical identity (not an authenticated account)
      userId: DEFAULT_USER_ID,
      sessionId: normalizeHeaderToken(rawSessionId, 'X-Session-Id'),
      idempotencyKey: normalizeHeaderToken(rawIdempotencyKey, 'Idempotency-Key')
    };
    next();
  } catch (err) {
    next(err);
  }
}
