import { z } from 'zod';
import { dateTime, objectId, paise, timezoneSchema, ymd } from './common';
import { GOAL_TYPES } from '../models/Goal';

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, 'At least 8 characters').max(100),
  timezone: timezoneSchema.optional(),
  inviteCode: z.string().trim().max(20).optional().transform((v) => v || undefined),
});
export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export const brandSchema = z.object({
  brandName: z.string().trim().min(1).max(80),
  productName: z.string().trim().max(80).optional().default(''),
  cigarettesPerBox: z.number().int().min(1).max(1000).default(20),
  defaultBoxPrice: paise.default(0),
  isActive: z.boolean().default(true),
});
export const brandUpdateSchema = brandSchema.partial();

export const goalSchema = z
  .object({
    goalType: z.enum(GOAL_TYPES),
    targetValue: z.number().min(0),
    startDate: dateTime.optional(),
    endDate: dateTime.nullish(),
    isActive: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.goalType === 'REDUCTION_PERCENT' && (v.targetValue <= 0 || v.targetValue > 100))
      ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'Percentage must be between 1 and 100' });
    if (v.goalType !== 'REDUCTION_PERCENT' && !Number.isInteger(v.targetValue))
      ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'Must be a whole number' });
    if (v.goalType !== 'REDUCTION_PERCENT' && v.targetValue <= 0)
      ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'Must be greater than 0' });
  });
export const goalUpdateSchema = z.object({
  targetValue: z.number().min(0).optional(),
  endDate: dateTime.nullish(),
  isActive: z.boolean().optional(),
});

export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  timezone: timezoneSchema.optional(),
  defaultBrandId: objectId.nullish(),
  defaultCigarettesPerBox: z.number().int().min(1).max(1000).optional(),
  dailyTarget: z.number().int().min(0).max(500).nullish(),
  goalNotifications: z.boolean().optional(),
  stockWarnings: z.boolean().optional(),
  allowUntrackedConsumption: z.boolean().optional(),
  theme: z.enum(['dark', 'light']).optional(),
});

export const rangeQuery = z
  .object({ from: ymd.optional(), to: ymd.optional(), range: z.coerce.number().int().min(1).max(3650).optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: '"from" must not be after "to"', path: ['from'] });

export const monthsQuery = z.object({ months: z.coerce.number().int().min(1).max(60).default(12) });
export const weeksQuery = z.object({ weeks: z.coerce.number().int().min(1).max(104).default(12) });
export const calendarQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM') });
export const exportQuery = z.object({ format: z.enum(['csv', 'xlsx', 'json']).default('csv') });

export const familyCreateSchema = z.object({ name: z.string().trim().min(1).max(60) });
export const familyJoinSchema = z.object({ inviteCode: z.string().trim().min(6).max(20) });
