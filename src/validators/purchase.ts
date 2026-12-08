import { z } from 'zod';
import { dateTime, objectId, optionalText, paise, positiveInt, sortOrder, ymd } from './common';
import { paginationSchema } from '../utils/pagination';

const brandRef = {
  brandId: objectId.optional(),
  brandName: z.string().trim().min(1).max(80).optional(),
  productName: z.string().trim().max(80).optional(),
};
const meta = {
  purchaseDate: dateTime.optional(), // omitted => the server stamps the moment it is recorded
  vendor: optionalText(120),
  notes: optionalText(500),
};

const individual = z.object({
  purchaseType: z.literal('INDIVIDUAL'),
  totalCigarettes: positiveInt(),
  pricePerCigarette: paise,
  ...brandRef,
  ...meta,
});
const box = z.object({
  purchaseType: z.literal('BOX'),
  cigarettesPerBox: positiveInt(1000),
  pricePerBox: paise,
  ...brandRef,
  ...meta,
});
const multi = z.object({
  purchaseType: z.literal('MULTI_BOX'),
  boxesPurchased: positiveInt(1000),
  cigarettesPerBox: positiveInt(1000),
  pricePerBox: paise,
  ...brandRef,
  ...meta,
});

const withBrand = <T extends z.ZodTypeAny>(s: T) =>
  s.refine((v: any) => v.brandId || v.brandName, { message: 'Provide brandId or brandName', path: ['brandName'] });

export const purchaseBodySchema = withBrand(z.discriminatedUnion('purchaseType', [individual, box, multi]));
export type PurchaseBody = z.infer<typeof individual | typeof box | typeof multi> & {
  brandId?: string;
  brandName?: string;
  productName?: string;
};

/** Preview needs no brand/date. */
export const purchasePreviewSchema = z.discriminatedUnion('purchaseType', [
  individual.pick({ purchaseType: true, totalCigarettes: true, pricePerCigarette: true }),
  box.pick({ purchaseType: true, cigarettesPerBox: true, pricePerBox: true }),
  multi.pick({ purchaseType: true, boxesPurchased: true, cigarettesPerBox: true, pricePerBox: true }),
]);

export const purchaseQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(80).optional(),
  brandId: objectId.optional(),
  purchaseType: z.enum(['INDIVIDUAL', 'BOX', 'MULTI_BOX']).optional(),
  kind: z.enum(['PURCHASE', 'ADJUSTMENT']).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  sortBy: z.enum(['purchaseDate', 'totalAmount']).default('purchaseDate'),
  order: sortOrder,
});

export const adjustmentSchema = z.object({
  ...brandRef,
  quantity: positiveInt(),
  unitCost: paise.default(0),
  date: dateTime.optional(),
  notes: optionalText(500),
}).refine((v) => v.brandId || v.brandName, { message: 'Provide brandId or brandName', path: ['brandName'] });
