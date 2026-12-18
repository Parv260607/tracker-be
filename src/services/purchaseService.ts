import { ClientSession, Types } from 'mongoose';
import { Brand } from '../models/Brand';
import { Purchase } from '../models/Purchase';
import { InventoryTransaction } from '../models/InventoryTransaction';
import { mulPaise } from '../utils/money';
import { notFound, badRequest } from '../utils/errors';
import { withLock } from '../utils/lock';
import { runInTransaction } from '../utils/transaction';
import { reallocateBrand } from './inventoryService';
import { toPage } from '../utils/pagination';
import { endOfDayTz, startOfDayTz } from '../utils/time';

export interface PurchaseInput {
  purchaseType: 'INDIVIDUAL' | 'BOX' | 'MULTI_BOX';
  totalCigarettes?: number;
  pricePerCigarette?: number;
  boxesPurchased?: number;
  cigarettesPerBox?: number;
  pricePerBox?: number;
  brandId?: string;
  brandName?: string;
  productName?: string;
  purchaseDate?: Date;
  vendor?: string;
  notes?: string;
}

/** The one place purchase maths lives. The UI calls /purchases/preview rather than re-implementing this. */
export function computeTotals(input: PurchaseInput) {
  let boxes = 0;
  let perBox = 0;
  let total: number;
  let amount: number;
  let pricePerBox = 0;
  let pricePerCigarette = 0;

  if (input.purchaseType === 'INDIVIDUAL') {
    total = input.totalCigarettes ?? 0;
    pricePerCigarette = input.pricePerCigarette ?? 0;
    amount = mulPaise(pricePerCigarette, total);
  } else {
    boxes = input.purchaseType === 'BOX' ? 1 : input.boxesPurchased ?? 0;
    perBox = input.cigarettesPerBox ?? 0;
    pricePerBox = input.pricePerBox ?? 0;
    total = boxes * perBox;
    amount = mulPaise(pricePerBox, boxes);
  }
  if (!Number.isInteger(total) || total < 1) throw badRequest('Purchase must contain at least one cigarette');
  return {
    purchaseType: input.purchaseType,
    boxesPurchased: boxes,
    cigarettesPerBox: perBox,
    totalCigarettes: total,
    pricePerBox,
    pricePerCigarette: input.purchaseType === 'INDIVIDUAL' ? pricePerCigarette : 0,
    totalAmount: amount,
    costPerCigarette: amount / total,
  };
}

export async function resolveBrand(
  userId: string,
  ref: { brandId?: string; brandName?: string; productName?: string },
  defaults: { cigarettesPerBox?: number; boxPrice?: number },
  session?: ClientSession,
) {
  if (ref.brandId) {
    const b = await Brand.findOne({ _id: ref.brandId, userId }).session(session ?? null);
    if (!b) throw notFound('Brand');
    return b;
  }
  const brandName = ref.brandName!.trim();
  const productName = (ref.productName ?? '').trim();
  const existing = await Brand.findOne({ userId, brandName, productName }).session(session ?? null);
  if (existing) {
    if (!existing.isActive) {
      existing.isActive = true;
      await existing.save({ session });
    }
    return existing;
  }
  const [created] = await Brand.create(
    [{ userId, brandName, productName, cigarettesPerBox: defaults.cigarettesPerBox ?? 20, defaultBoxPrice: defaults.boxPrice ?? 0 }],
    { session },
  );
  return created;
}

function buildDoc(input: PurchaseInput, brand: { _id: Types.ObjectId; brandName: string; productName?: string | null }) {
  const t = computeTotals(input);
  return {
    ...t,
    brandId: brand._id,
    brandNameSnapshot: brand.brandName,
    productNameSnapshot: brand.productName ?? '',
    purchaseDate: input.purchaseDate ?? new Date(),
    vendor: input.vendor ?? '',
    notes: input.notes ?? '',
  };
}

export async function createPurchase(userId: string, input: PurchaseInput) {
  return withLock(userId, () =>
    runInTransaction(async (session) => {
      const brand = await resolveBrand(userId, input, { cigarettesPerBox: input.cigarettesPerBox, boxPrice: input.pricePerBox }, session);
      const doc = buildDoc(input, brand);
      const [purchase] = await Purchase.create([{ ...doc, userId, kind: 'PURCHASE', remainingQuantity: doc.totalCigarettes }], { session });
      await InventoryTransaction.create(
        [{ userId, brandId: brand._id, transactionType: 'PURCHASE', purchaseId: purchase._id, quantity: doc.totalCigarettes, transactionDate: doc.purchaseDate }],
        { session },
      );
      // A back-dated purchase can cover earlier "untracked" consumption, so always re-run FIFO.
      await reallocateBrand(userId, brand._id, session);
      return Purchase.findById(purchase._id).session(session ?? null).lean();
    }),
  );
}

type AdjustmentInput = { brandId?: string; brandName?: string; productName?: string; quantity: number; unitCost: number; date?: Date; notes?: string };

/** Adds an adjustment batch + ledger row. Caller holds the user's lock, runs inside a transaction and re-runs FIFO. */
export async function insertAdjustment(userId: string, input: AdjustmentInput, session?: ClientSession) {
  const brand = await resolveBrand(userId, input, {}, session);
  const total = mulPaise(input.unitCost, input.quantity);
  const date = input.date ?? new Date();
  const [p] = await Purchase.create(
    [{
      userId, kind: 'ADJUSTMENT', purchaseType: 'INDIVIDUAL', brandId: brand._id, brandNameSnapshot: brand.brandName,
      productNameSnapshot: brand.productName ?? '', boxesPurchased: 0, cigarettesPerBox: 0, totalCigarettes: input.quantity,
      pricePerCigarette: input.unitCost, totalAmount: total, costPerCigarette: input.unitCost, remainingQuantity: input.quantity,
      purchaseDate: date, notes: input.notes || 'Inventory adjustment',
    }],
    { session },
  );
  await InventoryTransaction.create(
    [{ userId, brandId: brand._id, transactionType: 'ADJUSTMENT', purchaseId: p._id, quantity: input.quantity, transactionDate: date, notes: input.notes ?? '' }],
    { session },
  );
  return { purchase: p, brand };
}

export async function createAdjustment(userId: string, input: AdjustmentInput) {
  return withLock(userId, () =>
    runInTransaction(async (session) => {
      const { purchase, brand } = await insertAdjustment(userId, input, session);
      await reallocateBrand(userId, brand._id, session);
      return Purchase.findById(purchase._id).session(session ?? null).lean();
    }),
  );
}

export async function getPurchase(userId: string, id: string) {
  const p = await Purchase.findOne({ _id: id, userId }).lean();
  if (!p) throw notFound('Purchase');
  return p;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listPurchases(
  userId: string,
  tz: string,
  q: { page: number; limit: number; q?: string; brandId?: string; purchaseType?: string; kind?: string; from?: string; to?: string; sortBy: string; order: string },
) {
  const filter: Record<string, any> = { userId: new Types.ObjectId(userId) };
  if (q.q) filter.$or = [{ brandNameSnapshot: new RegExp(escapeRegex(q.q), 'i') }, { productNameSnapshot: new RegExp(escapeRegex(q.q), 'i') }];
  if (q.brandId) filter.brandId = new Types.ObjectId(q.brandId);
  if (q.purchaseType) filter.purchaseType = q.purchaseType;
  if (q.kind) filter.kind = q.kind;
  if (q.from || q.to) {
    filter.purchaseDate = {};
    if (q.from) filter.purchaseDate.$gte = startOfDayTz(q.from, tz);
    if (q.to) filter.purchaseDate.$lte = endOfDayTz(q.to, tz);
  }
  const dir = q.order === 'asc' ? 1 : -1;
  const [items, total] = await Promise.all([
    Purchase.find(filter).sort({ [q.sortBy]: dir, _id: dir }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Purchase.countDocuments(filter),
  ]);
  return toPage(items, total, q.page, q.limit);
}
