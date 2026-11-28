import { ERROR_CODES, isAppError } from '../errors/AppError.js';

export function createErrorMiddleware(logger) {
  return function errorMiddleware(err, req, res, _next) {
    if (isAppError(err)) {
      if (err.statusCode >= 500) {
        logger?.error('API operational error', {
          code: err.code,
          statusCode: err.statusCode,
          method: req.method,
          path: req.originalUrl,
          operationId: err.operationId
        });
      }
      return res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          pending: Boolean(err.pending),
          ...(err.operationId ? { operation_id: err.operationId } : {}),
          ...(err.details !== undefined ? { details: err.details } : {})
        }
      });
    }

    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Malformed JSON request body',
          pending: false
        }
      });
    }

    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Request payload exceeds maximum allowed size',
          pending: false
        }
      });
    }

    logger?.error('Unhandled server error', {
      method: req.method,
      path: req.originalUrl,
      name: err?.name,
      message: err?.message
    });

    return res.status(500).json({
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: 'An unexpected internal error occurred',
        pending: false
      }
    });
  };
}
