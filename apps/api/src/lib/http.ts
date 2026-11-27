import type { Request } from 'express';
import type { z } from 'zod';

/** Parse untrusted input; a ZodError is turned into a 400 by the error handler. */
export const parse = <S extends z.ZodType>(schema: S, data: unknown): z.output<S> =>
  schema.parse(data);

export function requestContext(req: Request) {
  return {
    ipAddress: req.ip?.slice(0, 64) ?? null,
    userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
  };
}

export const paginate = (page: number, pageSize: number) => ({
  skip: (page - 1) * pageSize,
  take: pageSize,
});
