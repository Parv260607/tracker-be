import { ClientSession, Types } from 'mongoose';
import { Purchase } from '../models/Purchase';
import { SmokingLog } from '../models/SmokingLog';
import { InventoryTransaction } from '../models/InventoryTransaction';
import { Brand } from '../models/Brand';
import { allocateFifo, Allocation } from './fifo';
import { conflict } from '../utils/errors';
import { proportion } from '../utils/money';
import { dayjs } from '../utils/time';

const sig = (allocs: { purchaseId?: unknown; quantity: number; totalCost: number }[], untracked: number, total: number) =>
  `${total}|${untracked}|` + allocs.map((a) => `${a.purchaseId ?? 'x'}:${a.quantity}:${a.totalCost}`).join(',');

/**
 * Re-run FIFO for one brand and persist the result (log allocations, purchase remaining quantity,
 * derived CONSUMPTION ledger rows). Throws INSUFFICIENT_STOCK (409) if any log that is not allowed
 * to be untracked can no longer be covered - callers run this inside a transaction so the whole
 * operation rolls back.
 */
export async function reallocateBrand(
  userId: Types.ObjectId | string,
  brandId: Types.ObjectId | string,
  session?: ClientSession,
): Promise<void> {
  const uid = new Types.ObjectId(String(userId));
  const bid = new Types.ObjectId(String(brandId));

  const [purchases, logs] = await Promise.all([
    Purchase.find({ userId: uid, brandId: bid }).session(session ?? null).lean(),
    SmokingLog.find({ userId: uid, brandId: bid }).session(session ?? null).lean(),
  ]);

  const out = allocateFifo(
    purchases.map((p) => ({
      id: String(p._id),
      purchaseDate: p.purchaseDate,
      totalCigarettes: p.totalCigarettes,
      totalAmount: p.totalAmount,
    })),
    logs.map((l) => {
      // Older "just bought" logs have no stored link (nor always the flag); Quick Log dated the purchase exactly 1s before the log.
      const legacy = !l.sourcePurchaseId
        ? purchases.find((p) => p.purchaseDate.getTime() === l.smokingDateTime.getTime() - 1000)?._id
        : undefined;
      const prefer = l.sourcePurchaseId ?? legacy;
      return {
        id: String(l._id), at: l.smokingDateTime, quantity: l.quantity + (l.sharedQuantity ?? 0), allowUntracked: l.allowUntracked,
        preferBatchId: prefer ? String(prefer) : null,
      };
    }),
  );

  if (out.shortfalls.length) {
    const first = out.shortfalls.sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    const brand = await Brand.findById(bid).session(session ?? null).lean();
    const name = brand?.brandName ?? 'this brand';
    const available = first.requested - first.missing;
    throw conflict(
      'INSUFFICIENT_STOCK',
      `Not enough ${name} stock on record at ${dayjs(first.at).format('DD MMM YYYY HH:mm')}: ` +
        `${first.missing} more cigarette(s) would be needed (${available} available for that entry).`,
      { brandId: String(bid), missing: first.missing, requested: first.requested, available, at: first.at, entries: out.shortfalls.length },
    );
  }

  const logOps: any[] = [];
  const changedLogIds: Types.ObjectId[] = [];
  const txDocs: any[] = [];
  for (const l of logs) {
    const r = out.results.get(String(l._id))!;
    const before = sig(l.batchAllocations ?? [], l.untrackedQuantity ?? 0, l.totalCost ?? 0);
    const after = sig(r.allocations, r.untracked, r.totalCost);
    if (before === after) continue;
    changedLogIds.push(l._id);
    logOps.push({
      updateOne: {
        filter: { _id: l._id },
        update: {
          $set: {
            batchAllocations: r.allocations.map((a: Allocation) => ({
              purchaseId: a.purchaseId ? new Types.ObjectId(a.purchaseId) : null,
              quantity: a.quantity,
              unitCost: a.unitCost,
              totalCost: a.totalCost,
            })),
            untrackedQuantity: r.untracked,
            totalCost: r.totalCost,
          },
        },
      },
    });
    for (const a of r.allocations) {
      txDocs.push({
        userId: uid,
        brandId: bid,
        transactionType: 'CONSUMPTION',
        purchaseId: a.purchaseId ? new Types.ObjectId(a.purchaseId) : null,
        smokingLogId: l._id,
        quantity: -a.quantity,
        transactionDate: l.smokingDateTime,
        notes: a.purchaseId ? '' : 'Untracked consumption',
      });
    }
  }

  const purchaseOps = purchases
    .filter((p) => p.remainingQuantity !== out.remaining.get(String(p._id)))
    .map((p) => ({
      updateOne: { filter: { _id: p._id }, update: { $set: { remainingQuantity: out.remaining.get(String(p._id))! } } },
    }));

  if (logOps.length) await SmokingLog.bulkWrite(logOps, { session });
  if (purchaseOps.length) await Purchase.bulkWrite(purchaseOps, { session });
  if (changedLogIds.length) {
    await InventoryTransaction.deleteMany({ userId: uid, transactionType: 'CONSUMPTION', smokingLogId: { $in: changedLogIds } }, { session });
    if (txDocs.length) await InventoryTransaction.insertMany(txDocs, { session });
  }
}

/** Remaining value of a batch (paise): total minus the FIFO cost of what's been consumed. */
export const remainingValue = (p: { totalAmount: number; totalCigarettes: number; remainingQuantity: number }) =>
  p.totalAmount - proportion(p.totalAmount, p.totalCigarettes - p.remainingQuantity, p.totalCigarettes);

export async function inventorySummary(userId: Types.ObjectId | string) {
  const uid = new Types.ObjectId(String(userId));
  const purchases = await Purchase.find({ userId: uid }).lean();
  const [agg] = await SmokingLog.aggregate([
    { $match: { userId: uid } },
    { $group: { _id: null, smoked: { $sum: '$quantity' }, shared: { $sum: '$sharedQuantity' }, untracked: { $sum: '$untrackedQuantity' } } },
  ]);
  const smoked = agg?.smoked ?? 0;
  const untracked = agg?.untracked ?? 0;
  const totalPurchased = purchases.reduce((s, p) => s + p.totalCigarettes, 0);
  const available = purchases.reduce((s, p) => s + p.remainingQuantity, 0);
  return {
    totalPurchased,
    totalSmoked: smoked,
    trackedConsumed: smoked + (agg?.shared ?? 0) - untracked,
    untrackedConsumed: untracked,
    available,
    totalPurchaseValue: purchases.filter((p) => p.kind === 'PURCHASE').reduce((s, p) => s + p.totalAmount, 0),
    remainingValue: purchases.reduce((s, p) => s + remainingValue(p), 0),
  };
}

export async function inventoryByBrand(userId: Types.ObjectId | string) {
  const uid = new Types.ObjectId(String(userId));
  const [purchases, logAgg, brands] = await Promise.all([
    Purchase.find({ userId: uid }).lean(),
    SmokingLog.aggregate([
      { $match: { userId: uid } },
      { $group: { _id: '$brandId', smoked: { $sum: '$quantity' }, untracked: { $sum: '$untrackedQuantity' }, cost: { $sum: '$totalCost' } } },
    ]),
    Brand.find({ userId: uid }).lean(),
  ]);
  const smokedBy = new Map(logAgg.map((a) => [String(a._id), a]));
  const rows = brands.map((b) => {
    const ps = purchases.filter((p) => String(p.brandId) === String(b._id));
    const s = smokedBy.get(String(b._id));
    return {
      brandId: String(b._id),
      brandName: b.brandName,
      productName: b.productName,
      isActive: b.isActive,
      totalPurchased: ps.reduce((a, p) => a + p.totalCigarettes, 0),
      totalSmoked: s?.smoked ?? 0,
      untrackedConsumed: s?.untracked ?? 0,
      available: ps.reduce((a, p) => a + p.remainingQuantity, 0),
      purchaseValue: ps.filter((p) => p.kind === 'PURCHASE').reduce((a, p) => a + p.totalAmount, 0),
      remainingValue: ps.reduce((a, p) => a + remainingValue(p), 0),
      consumptionCost: s?.cost ?? 0,
    };
  });
  return rows.filter((r) => r.totalPurchased > 0 || r.totalSmoked > 0 || r.isActive);
}

export async function inventoryBatches(userId: Types.ObjectId | string, opts: { onlyAvailable?: boolean; brandId?: string } = {}) {
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(String(userId)) };
  if (opts.onlyAvailable) filter.remainingQuantity = { $gt: 0 };
  if (opts.brandId) filter.brandId = new Types.ObjectId(opts.brandId);
  const batches = await Purchase.find(filter).sort({ purchaseDate: 1, createdAt: 1 }).lean();
  return batches.map((p) => ({
    purchaseId: String(p._id),
    brandId: String(p.brandId),
    brandName: p.brandNameSnapshot,
    productName: p.productNameSnapshot,
    kind: p.kind,
    purchaseDate: p.purchaseDate,
    totalCigarettes: p.totalCigarettes,
    consumed: p.totalCigarettes - p.remainingQuantity,
    remaining: p.remainingQuantity,
    costPerCigarette: p.costPerCigarette,
    totalAmount: p.totalAmount,
    remainingValue: remainingValue(p),
  }));
}
