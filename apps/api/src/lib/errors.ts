export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, code = 'BAD_REQUEST', details?: unknown) =>
  new HttpError(400, code, message, details);

export const unauthorized = (message = 'Authentication required', code = 'UNAUTHENTICATED') =>
  new HttpError(401, code, message);

export const forbidden = (message = 'You do not have permission to do this', code = 'FORBIDDEN') =>
  new HttpError(403, code, message);

export const notFound = (message = 'Resource not found') =>
  new HttpError(404, 'NOT_FOUND', message);

export const conflict = (message: string, code = 'CONFLICT') => new HttpError(409, code, message);

export const gone = (message: string, code = 'GONE') => new HttpError(410, code, message);

export const tooManyRequests = (message: string, code = 'RATE_LIMITED') =>
  new HttpError(429, code, message);
