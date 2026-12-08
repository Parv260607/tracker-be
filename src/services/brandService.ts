import { Types } from 'mongoose';
import { Brand } from '../models/Brand';
import { Purchase } from '../models/Purchase';
import { SmokingLog } from '../models/SmokingLog';
import { conflict, notFound } from '../utils/errors';

export const listBrands = (userId: string, includeInactive = true) =>
  Brand.find({ userId, ...(includeInactive ? {} : { isActive: true }) }).sort({ brandName: 1, productName: 1 }).lean();

export async function getBrand(userId: string, id: string) {
  const b = await Brand.findOne({ _id: id, userId }).lean();
  if (!b) throw notFound('Brand');
  return b;
}

export const createBrand = (userId: string, input: Record<string, unknown>) => Brand.create({ ...input, userId });

export async function updateBrand(userId: string, id: string, input: Record<string, unknown>) {
  const b = await Brand.findOneAndUpdate({ _id: id, userId }, { $set: input }, { new: true, runValidators: true });
  if (!b) throw notFound('Brand');
  // Names on historical records are snapshots on purpose; they are not rewritten.
  return b;
}

export async function deleteBrand(userId: string, id: string) {
  const uid = new Types.ObjectId(userId);
  const used = (await Purchase.exists({ userId: uid, brandId: id })) || (await SmokingLog.exists({ userId: uid, brandId: id }));
  if (used) {
    // Never orphan history: deactivate instead of deleting.
    await Brand.updateOne({ _id: id, userId }, { isActive: false });
    throw conflict('BRAND_IN_USE', 'This brand has purchases or smoking history, so it was archived instead of deleted.');
  }
  const r = await Brand.deleteOne({ _id: id, userId });
  if (!r.deletedCount) throw notFound('Brand');
}
