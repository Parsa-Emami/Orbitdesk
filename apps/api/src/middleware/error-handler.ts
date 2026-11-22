import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(
    new AppError({
      code: 'RESOURCE_NOT_FOUND',
      detail: 'The requested resource was not found.',
    }),
  );
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const requestId = req.requestId || `req_${randomUUID()}`;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('Content-Type', 'application/problem+json');

  if (err instanceof AppError) {
    res.status(err.status).json(err.toProblemDetails(requestId));
    return;
  }

  if (err instanceof ZodError) {
    const fieldErrors = err.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join('.') : 'body',
      message: issue.message,
    }));
    const validationError = new AppError({
      code: 'VALIDATION_ERROR',
      detail: 'Request validation failed.',
      errors: fieldErrors,
      cause: err,
    });
    res.status(validationError.status).json(validationError.toProblemDetails(requestId));
    return;
  }

  req.log?.error({ err, requestId }, 'unhandled request error');

  const internalError = new AppError({
    code: 'INTERNAL_SERVER_ERROR',
    detail: 'An unexpected internal error occurred.',
  });
  res.status(internalError.status).json(internalError.toProblemDetails(requestId));
};
