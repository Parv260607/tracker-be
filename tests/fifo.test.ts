import { describe, expect, it } from 'vitest';
import { allocateFifo } from '../src/services/fifo';
import { batchSliceCost, proportion } from '../src/utils/money';
import { computeTotals } from '../src/services/purchaseService';

const d = (s: string) => new Date(s);

describe('money helpers', () => {
  it('rounds proportions half up with integers', () => {
    expect(proportion(100, 1, 3)).toBe(33);
    expect(proportion(100, 2, 3)).toBe(67);
    expect(proportion(36000, 20, 40)).toBe(18000);
  });
  it('slice costs of a batch always sum to the exact total (no drift)', () => {
    const total = 10001; // paise, not divisible by 7
    const qty = 7;
    let sum = 0;
    for (let i = 0; i < qty; i++) sum += batchSliceCost(total, qty, i, i + 1);
    expect(sum).toBe(total);
  });
});

describe('purchase calculations', () => {
  it('2 boxes x 20 @ Rs180 => 40 cigarettes, Rs360, Rs9 each', () => {
    const t = computeTotals({ purchaseType: 'MULTI_BOX', boxesPurchased: 2, cigarettesPerBox: 20, pricePerBox: 18000 });
    expect(t.totalCigarettes).toBe(40);
    expect(t.totalAmount).toBe(36000);
    expect(t.costPerCigarette).toBe(900);
  });
  it('single box and individual purchases', () => {
    expect(computeTotals({ purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: 20000 })).toMatchObject({ boxesPurchased: 1, totalCigarettes: 20, totalAmount: 20000, costPerCigarette: 1000 });
    expect(computeTotals({ purchaseType: 'INDIVIDUAL', totalCigarettes: 3, pricePerCigarette: 1200 })).toMatchObject({ boxesPurchased: 0, totalAmount: 3600, costPerCigarette: 1200 });
  });
  it('fractional per-cigarette cost keeps exact total', () => {
    expect(computeTotals({ purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: 17501 }).totalAmount).toBe(17501);
  });
});

describe('FIFO allocation (pure)', () => {
  const batches = [
    { id: 'P1', purchaseDate: d('2025-01-01T08:00Z'), totalCigarettes: 20, totalAmount: 16000 }, // Rs8 each
    { id: 'P2', purchaseDate: d('2025-01-02T08:00Z'), totalCigarettes: 20, totalAmount: 20000 }, // Rs10 each
  ];

  it('spec example: 25 cigarettes = 20 from P1 + 5 from P2 = Rs210', () => {
    const out = allocateFifo(batches, [{ id: 'L', at: d('2025-01-03T08:00Z'), quantity: 25, allowUntracked: false }]);
    const r = out.results.get('L')!;
    expect(r.allocations.map((a) => [a.purchaseId, a.quantity, a.totalCost])).toEqual([['P1', 20, 16000], ['P2', 5, 5000]]);
    expect(r.totalCost).toBe(21000);
    expect(out.remaining.get('P1')).toBe(0);
    expect(out.remaining.get('P2')).toBe(15);
  });

  it('a log cannot draw from a batch bought after it', () => {
    const out = allocateFifo(batches, [{ id: 'L', at: d('2025-01-01T12:00Z'), quantity: 25, allowUntracked: false }]);
    expect(out.shortfalls).toEqual([expect.objectContaining({ logId: 'L', missing: 5 })]);
  });

  it('back-dated entries consume in chronological order regardless of insertion order', () => {
    const out = allocateFifo(batches, [
      { id: 'late', at: d('2025-01-05T00:00Z'), quantity: 15, allowUntracked: false },
      { id: 'early', at: d('2025-01-03T00:00Z'), quantity: 10, allowUntracked: false },
    ]);
    expect(out.results.get('early')!.allocations).toEqual([expect.objectContaining({ purchaseId: 'P1', quantity: 10 })]);
    expect(out.results.get('late')!.allocations.map((a) => [a.purchaseId, a.quantity])).toEqual([['P1', 10], ['P2', 5]]);
  });

  it('records untracked remainder only when allowed', () => {
    const out = allocateFifo(batches.slice(0, 1), [{ id: 'L', at: d('2025-02-01T00:00Z'), quantity: 25, allowUntracked: true }]);
    expect(out.results.get('L')).toMatchObject({ untracked: 5, totalCost: 16000 });
    expect(out.shortfalls).toHaveLength(0);
  });
});

describe('FIFO with a log tied to its own purchase', () => {
  const big = { id: 'BIG', purchaseDate: d('2025-01-01T00:00Z'), totalCigarettes: 20, totalAmount: 24000 };
  const one = { id: 'ONE', purchaseDate: d('2025-02-01T00:00:00Z'), totalCigarettes: 1, totalAmount: 1500 };

  it('draws from its own purchase first, leaving the older batch untouched', () => {
    const out = allocateFifo([big, one], [{ id: 'L', at: d('2025-02-01T00:00:01Z'), quantity: 1, allowUntracked: false, preferBatchId: 'ONE' }]);
    expect(out.results.get('L')!.allocations).toMatchObject([{ purchaseId: 'ONE', quantity: 1, totalCost: 1500 }]);
    expect(out.remaining.get('BIG')).toBe(20);
    expect(out.remaining.get('ONE')).toBe(0);
  });
  it('falls back to oldest-first when the preferred batch cannot cover it', () => {
    const out = allocateFifo([big, one], [{ id: 'L', at: d('2025-02-01T00:00:01Z'), quantity: 3, allowUntracked: false, preferBatchId: 'ONE' }]);
    expect(out.results.get('L')!.allocations.map((a) => [a.purchaseId, a.quantity])).toEqual([['ONE', 1], ['BIG', 2]]);
  });
  it('without a preference it is plain oldest-first', () => {
    const out = allocateFifo([big, one], [{ id: 'L', at: d('2025-02-01T00:00:01Z'), quantity: 1, allowUntracked: false }]);
    expect(out.remaining.get('BIG')).toBe(19);
    expect(out.remaining.get('ONE')).toBe(1);
  });
});
