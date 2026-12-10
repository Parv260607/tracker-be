import { z } from 'zod';
import { dateTime, objectId, optionalText, positiveInt, sortOrder, ymd } from './common';
import { paginationSchema } from '../utils/pagination';
import { OCCASIONS } from '../models/SmokingLog';

export const smokingBodySchema = z.object({
  brandId: objectId,
  quantity: positiveInt(200),
  smokingDateTime: dateTime.optional(),
  occasion: z.enum(OCCASIONS).nullish(),
  mood: optionalText(60),
  location: optionalText(120),
  notes: optionalText(500),
  allowUntracked: z.boolean().optional(),
  justBought: z.boolean().optional(),
  sourcePurchaseId: objectId.optional(),
});

export const smokingQuerySchema = paginationSchema.extend({
  from: ymd.optional(),
  to: ymd.optional(),
  brandId: objectId.optional(),
  occasion: z.enum(OCCASIONS).optional(),
  sortBy: z.enum(['smokingDateTime', 'quantity']).default('smokingDateTime'),
  order: sortOrder,
});
