import { Types } from 'mongoose';
import { Brand } from '../models/Brand';
import { SmokingLog } from '../models/SmokingLog';
import { notFound } from '../utils/errors';
import { withLock } from '../utils/lock';
import { runInTransaction } from '../utils/transaction';
import { reallocateBrand } from './inventoryService';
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
