import { Types } from 'mongoose';
import { SmokingLog } from '../models/SmokingLog';
import { Purchase } from '../models/Purchase';
import { LogLite } from './analyticsCore';
import { dayKey } from '../utils/time';

export async function loadLogs(userId: string, from?: Date, to?: Date): Promise<LogLite[]> {
  const filter: Record<string, any> = { userId: new Types.ObjectId(userId) };
  if (from || to) {
    filter.smokingDateTime = {};
    if (from) filter.smokingDateTime.$gte = from;
    if (to) filter.smokingDateTime.$lte = to;
  }
  return SmokingLog.find(filter, { smokingDateTime: 1, quantity: 1, totalCost: 1 }).sort({ smokingDateTime: 1 }).lean();
}

export interface PurchaseLite {
  purchaseDate: Date;
  totalAmount: number;
  totalCigarettes: number;
  kind: string;
}
export async function loadPurchases(userId: string, from?: Date, to?: Date): Promise<PurchaseLite[]> {
  const filter: Record<string, any> = { userId: new Types.ObjectId(userId), kind: 'PURCHASE' };
  if (from || to) {
    filter.purchaseDate = {};
    if (from) filter.purchaseDate.$gte = from;
    if (to) filter.purchaseDate.$lte = to;
  }
  return Purchase.find(filter, { purchaseDate: 1, totalAmount: 1, totalCigarettes: 1, kind: 1 }).sort({ purchaseDate: 1 }).lean();
}

export async function firstActivityKey(userId: string, tz: string): Promise<string | null> {
  const uid = new Types.ObjectId(userId);
  const [l, p] = await Promise.all([
    SmokingLog.findOne({ userId: uid }, { smokingDateTime: 1 }).sort({ smokingDateTime: 1 }).lean(),
    Purchase.findOne({ userId: uid }, { purchaseDate: 1 }).sort({ purchaseDate: 1 }).lean(),
  ]);
  const ds = [l?.smokingDateTime, p?.purchaseDate].filter(Boolean) as Date[];
  if (!ds.length) return null;
  return dayKey(new Date(Math.min(...ds.map((d) => d.getTime()))), tz);
}
