import { batchSliceCost } from '../utils/money';

/**
 * Pure FIFO allocation. No I/O - this is the single source of truth for how cigarettes are
 * matched to purchase batches and costed. Everything else (create/edit/delete of purchases
 * and logs) just re-runs it for the affected brand.
 *
 * Rules:
 *  - logs are processed chronologically; each draws from the oldest batch first
 *    (except a log tied to its own purchase, which draws from that batch first);
 *  - a log can only draw from batches whose purchaseDate <= the log's timestamp;
 *  - cost of a slice uses cumulative rounding so a fully consumed batch sums to exactly its total;
 *  - a log that cannot be fully covered either records an untracked remainder (if allowed) or a shortfall.
 */
export interface FifoBatch {
  id: string;
  purchaseDate: Date;
  totalCigarettes: number;
  totalAmount: number; // paise
}
export interface FifoLog {
  id: string;
  at: Date;
  quantity: number;
  allowUntracked: boolean;
  /** Batch to draw from before the oldest-first rule (a log made together with its own purchase). */
  preferBatchId?: string | null;
}
export interface Allocation {
  purchaseId: string | null;
  quantity: number;
  unitCost: number;
  totalCost: number;
}
export interface LogResult {
  allocations: Allocation[];
  untracked: number;
  totalCost: number;
}
export interface Shortfall {
  logId: string;
  at: Date;
  requested: number;
  missing: number;
}
export interface FifoOutput {
  results: Map<string, LogResult>;
  remaining: Map<string, number>;
  shortfalls: Shortfall[];
}

export function allocateFifo(batchesIn: FifoBatch[], logsIn: FifoLog[]): FifoOutput {
  const batches = batchesIn
    .map((b, i) => ({ ...b, i, consumed: 0 }))
    .sort((a, b) => a.purchaseDate.getTime() - b.purchaseDate.getTime() || a.i - b.i);
  const logs = logsIn
    .map((l, i) => ({ ...l, i }))
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.i - b.i);

  const results = new Map<string, LogResult>();
  const shortfalls: Shortfall[] = [];

  for (const log of logs) {
    let need = log.quantity;
    const allocations: Allocation[] = [];
    // the preferred batch goes first; everything else keeps its oldest-first order
    const ordered = log.preferBatchId
      ? [...batches.filter((b) => b.id === log.preferBatchId), ...batches.filter((b) => b.id !== log.preferBatchId)]
      : batches;
    for (const b of ordered) {
      if (need === 0) break;
      if (b.purchaseDate.getTime() > log.at.getTime()) continue;
      const avail = b.totalCigarettes - b.consumed;
      if (avail <= 0) continue;
      const take = Math.min(avail, need);
      const totalCost = batchSliceCost(b.totalAmount, b.totalCigarettes, b.consumed, b.consumed + take);
      allocations.push({ purchaseId: b.id, quantity: take, unitCost: totalCost / take, totalCost });
      b.consumed += take;
      need -= take;
    }
    let untracked = 0;
    if (need > 0) {
      if (log.allowUntracked) {
        untracked = need;
        allocations.push({ purchaseId: null, quantity: need, unitCost: 0, totalCost: 0 });
      } else {
        shortfalls.push({ logId: log.id, at: log.at, requested: log.quantity, missing: need });
      }
    }
    results.set(log.id, {
      allocations,
      untracked,
      totalCost: allocations.reduce((s, a) => s + a.totalCost, 0),
    });
  }

  const remaining = new Map<string, number>();
  for (const b of batches) remaining.set(b.id, b.totalCigarettes - b.consumed);
  return { results, remaining, shortfalls };
}
