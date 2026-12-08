import { NextFunction, Request, Response } from 'express';
import { ZodTypeAny } from 'zod';

type Source = 'body' | 'query' | 'params';

/** Validate (and replace) a request part with a Zod schema. Parsed query values are stored on req.validated. */
export const validate =
  (schema: ZodTypeAny, source: Source = 'body') =>
  (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(result.error);
    if (source === 'body') req.body = result.data;
    else (req as any).validated = { ...((req as any).validated ?? {}), [source]: result.data };
    next();
  };

export const validated = <T>(req: Request, source: 'query' | 'params'): T => (req as any).validated?.[source] as T;
