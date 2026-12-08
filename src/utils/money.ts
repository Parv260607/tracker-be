/** All money is integer paise. Never use floating point for amounts. */

/** Multiply integer paise by an integer count - exact. */
export const mulPaise = (paise: number, count: number): number => {
  const r = paise * count;
  if (!Number.isSafeInteger(r)) throw new RangeError('Amount out of range');
  return r;
};

/** Proportional share rounded half up using integer BigInt math: round(total * part / whole). */
export function proportion(total: number, part: number, whole: number): number {
  if (whole <= 0) return 0;
  const num = BigInt(total) * BigInt(part);
  const den = BigInt(whole);
  return Number((num * 2n + den) / (den * 2n));
}

/** Cost of consuming units [from, to) of a batch; sums over a whole batch to exactly its total. */
export function batchSliceCost(batchTotal: number, batchQty: number, from: number, to: number): number {
  return proportion(batchTotal, to, batchQty) - proportion(batchTotal, from, batchQty);
}

/** Average with integer-safe rounding (half up) for paise values. */
export const divRound = (num: number, den: number): number => (den <= 0 ? 0 : Math.round(num / den));
