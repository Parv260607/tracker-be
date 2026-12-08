import { z } from 'zod';
import { Types } from 'mongoose';
import { isValidTimezone } from '../utils/time';

export const objectId = z.string().refine((v) => Types.ObjectId.isValid(v) && String(new Types.ObjectId(v)) === v, 'Invalid id');
export const idParam = z.object({ id: objectId });

/** Integer paise >= 0 */
export const paise = z.number({ invalid_type_error: 'Must be a number' }).int('Must be whole paise').min(0, 'Cannot be negative').max(100_000_000_00);
export const positiveInt = (max = 100000) => z.number({ invalid_type_error: 'Must be a number' }).int('Must be a whole number').min(1, 'Must be at least 1').max(max);

/** ISO date-time string -> Date. Rejects invalid dates. */
export const dateTime = z
  .union([z.string(), z.date()])
  .transform((v, ctx) => {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: 'custom', message: 'Invalid date' });
      return z.NEVER;
    }
    return d;
  });

export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const timezoneSchema = z.string().refine(isValidTimezone, 'Unknown timezone');
export const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

export const sortOrder = z.enum(['asc', 'desc']).default('desc');
