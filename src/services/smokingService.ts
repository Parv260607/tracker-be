import { Types } from 'mongoose';
import { Brand } from '../models/Brand';
import { User } from '../models/User';
import { SmokingLog } from '../models/SmokingLog';
import { badRequest, forbidden, notFound } from '../utils/errors';
import { withLock } from '../utils/lock';
import { runInTransaction } from '../utils/transaction';
import { reallocateBrand } from './inventoryService';
import { insertAdjustment } from './purchaseService';
import { resolveViewTarget } from './familyService';
import { toPage } from '../utils/pagination';
import { endOfDayTz, startOfDayTz } from '../utils/time';

export interface SmokingInput {
  brandId: string;
  quantity: number;
  smokingDateTime?: Date;
  occasion?: string | null;
  mood?: string;
  location?: string;
  notes?: string;
  allowUntracked?: boolean;
  justBought?: boolean;
  sourcePurchaseId?: string;
  together?: boolean;
  partnerId?: string;
}

export async function createSmokingLog(userId: string, input: SmokingInput, userAllowsUntracked: boolean) {
  return withLock(userId, () =>
    runInTransaction(async (session) => {
      const brand = await Brand.findOne({ _id: input.brandId, userId }).session(session ?? null);
      if (!brand) throw notFound('Brand');
      const [log] = await SmokingLog.create(
        [{
          userId,
          brandId: brand._id,
          brandNameSnapshot: brand.brandName,
          quantity: input.quantity,
          smokingDateTime: input.smokingDateTime ?? new Date(),
          occasion: input.occasion ?? null,
          mood: input.mood ?? '',
          location: input.location ?? '',
          notes: input.notes ?? '',
          allowUntracked: Boolean(input.allowUntracked) || userAllowsUntracked,
          justBought: Boolean(input.justBought),
          sourcePurchaseId: input.sourcePurchaseId ?? null,
        }],
        { session },
      );
      await reallocateBrand(userId, brand._id, session);
      return SmokingLog.findById(log._id).session(session ?? null).lean();
    }),
  );
}

/**
 * "Together": the logger smokes one cigarette and hands one to a family member.
 *  - logger: ONE log (1 smoked) that draws 2 cigarettes from their own stock (FIFO), so they pay for both;
 *  - partner: gets 1 cigarette as a free (non-expense) stock adjustment and a log for smoking it.
 * One transaction: if the logger lacks stock, nothing is written to either account.
 */
export async function createTogetherLog(userId: string, input: SmokingInput, userAllowsUntracked: boolean) {
  const partnerId = input.partnerId;
  if (!partnerId || partnerId === userId) throw badRequest('Choose who you smoked with');
  const [a, b] = [userId, partnerId].sort();
  return withLock(a, () =>
    withLock(b, () =>
      runInTransaction(async (session) => {
        const partner = await resolveViewTarget(userId, partnerId);
        if (!partner) throw forbidden('That person is not in your family.');
        const me = await User.findById(userId).session(session ?? null).lean();
        const brand = await Brand.findOne({ _id: input.brandId, userId }).session(session ?? null);
        if (!brand) throw notFound('Brand');
        const at = input.smokingDateTime ?? new Date();
        const shared = {
          occasion: input.occasion ?? null, mood: input.mood ?? '', location: input.location ?? '', notes: input.notes ?? '', together: true,
        };

        // 1) the logger first: if their stock cannot cover two cigarettes this throws before anything is written for the partner
        const [log] = await SmokingLog.create(
          [{
            ...shared, userId, brandId: brand._id, brandNameSnapshot: brand.brandName, quantity: 1, sharedQuantity: 1, smokingDateTime: at,
            allowUntracked: Boolean(input.allowUntracked) || userAllowsUntracked, justBought: Boolean(input.justBought),
            sourcePurchaseId: input.sourcePurchaseId ?? null, togetherWithName: partner.name,
          }],
          { session },
        );
        await reallocateBrand(userId, brand._id, session);

        // 2) the partner: one free cigarette (same brand, found or created in their account) and the log that smokes it
        const gift = await insertAdjustment(
          partnerId,
          { brandName: brand.brandName, productName: brand.productName ?? '', quantity: 1, unitCost: 0, date: new Date(at.getTime() - 1000), notes: `Shared by ${me?.name ?? 'a family member'}` },
          session,
        );
        const [partnerLog] = await SmokingLog.create(
          [{
            ...shared, userId: partnerId, brandId: gift.brand._id, brandNameSnapshot: gift.brand.brandName, quantity: 1, smokingDateTime: at,
            sourcePurchaseId: gift.purchase._id, togetherWithName: me?.name ?? '',
          }],
          { session },
        );
        await reallocateBrand(partnerId, gift.brand._id, session);

        return { log: await SmokingLog.findById(log._id).session(session ?? null).lean(), partnerLogId: String(partnerLog._id), partnerName: partner.name };
      }),
    ),
  );
}

export async function getSmokingLog(userId: string, id: string) {
  const l = await SmokingLog.findOne({ _id: id, userId }).lean();
  if (!l) throw notFound('Smoking entry');
  return l;
}

export async function listSmokingLogs(
  userId: string,
  tz: string,
  q: { page: number; limit: number; from?: string; to?: string; brandId?: string; occasion?: string; sortBy: string; order: string },
) {
  const filter: Record<string, any> = { userId: new Types.ObjectId(userId) };
  if (q.brandId) filter.brandId = new Types.ObjectId(q.brandId);
  if (q.occasion) filter.occasion = q.occasion;
  if (q.from || q.to) {
    filter.smokingDateTime = {};
    if (q.from) filter.smokingDateTime.$gte = startOfDayTz(q.from, tz);
    if (q.to) filter.smokingDateTime.$lte = endOfDayTz(q.to, tz);
  }
  const dir = q.order === 'asc' ? 1 : -1;
  const [items, total] = await Promise.all([
    SmokingLog.find(filter).sort({ [q.sortBy]: dir, _id: dir }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    SmokingLog.countDocuments(filter),
  ]);
  return toPage(items, total, q.page, q.limit);
}
