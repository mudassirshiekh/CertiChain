import type { ApiErrorBody } from '@certichain/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { isProduction } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { HttpError, notFound } from '../lib/errors';
import { logger } from '../lib/logger';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(notFound('Route not found'));
};

const body = (code: string, message: string, details?: unknown): ApiErrorBody => ({
  error: { code, message, ...(details !== undefined && { details }) },
});

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json(body(err.code, err.message, err.details));
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    res.status(400).json(body('VALIDATION_ERROR', 'Some fields are invalid', details));
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json(body('CONFLICT', 'A record with these details already exists'));
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json(body('NOT_FOUND', 'Resource not found'));
      return;
    }
  }

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json(body('FILE_TOO_LARGE', 'The file is too large (maximum 2 MB)'));
    } else {
      res.status(400).json(body('INVALID_UPLOAD', 'Upload a single CSV file in the "file" field'));
    }
    return;
  }

  // body-parser errors
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json(body('INVALID_JSON', 'Malformed JSON body'));
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json(body('PAYLOAD_TOO_LARGE', 'Request body too large'));
    return;
  }

  (req.log ?? logger).error({ err }, 'Unhandled error');
  res
    .status(500)
    .json(
      body('INTERNAL_ERROR', isProduction ? 'Something went wrong' : String(err?.message ?? err)),
    );
};
