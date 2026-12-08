import { Types } from 'mongoose';
import { Purchase } from '../models/Purchase';
import { inventorySummary } from './inventoryService';
import { avgGapMinutes, bucketByDay, coarseDistribution, denseDays, hourlyDistribution, movingAverage, pctChange, slope, weekdayStats } from './analyticsCore';
import { firstActivityKey, loadLogs, loadPurchases } from './queries';
import { resolveRange } from './rangeUtil';
import { dayjs, daysBetween, inTz, monthKey, periodStarts, startOfDayTz } from '../utils/time';
import { divRound } from '../utils/money';

const WINDOW_DAYS = 30;

/** Shared basis for "what does my current pace cost" - used by dashboard and expense projections. */
export async function currentPace(userId: string, tz: string) {
  const now = new Date();
  const today = inTz(now, tz).format('YYYY-MM-DD');
  const first = await firstActivityKey(userId, tz);
  if (!first) return { avgPerDay: 0, costPerCigarette: 0, windowDays: 0 };
  const windowStart = dayjs.utc(today).subtract(WINDOW_DAYS - 1, 'day').format('YYYY-MM-DD');
  const startKey = first > windowStart ? first : windowStart;
  const windowDays = daysBetween(startKey, today).length;
  const from = startOfDayTz(startKey, tz);
  const logs = await loadLogs(userId, from, now);
  const cigs = logs.reduce((s, l) => s + l.quantity, 0);
  const cost = logs.reduce((s, l) => s + l.totalCost, 0);
  let costPerCigarette = cigs ? cost / cigs : 0;
  if (!costPerCigarette) {
    const [agg] = await Purchase.aggregate([
      { $match: { userId: new Types.ObjectId(userId), kind: 'PURCHASE' } },
      { $group: { _id: null, amount: { $sum: '$totalAmount' }, qty: { $sum: '$totalCigarettes' } } },
    ]);
    costPerCigarette = agg?.qty ? agg.amount / agg.qty : 0;
  }
  return { avgPerDay: cigs / windowDays, costPerCigarette, windowDays };
}

export async function overview(userId: string, tz: string) {
  const { todayStart, weekStart, monthStart } = periodStarts(tz);
  const [logs, purchases, stock, first] = await Promise.all([
    loadLogs(userId),
    loadPurchases(userId),
    inventorySummary(userId),
    firstActivityKey(userId, tz),
  ]);
  const sum = (arr: { quantity: number }[]) => arr.reduce((s, l) => s + l.quantity, 0);
  const since = (d: Date) => logs.filter((l) => l.smokingDateTime >= d);
  const today = inTz(new Date(), tz).format('YYYY-MM-DD');
  const days = first ? daysBetween(first, today).length : 0;

  const byDay = bucketByDay(logs, tz);
  let highest: { date: string; count: number } | null = null;
  for (const b of byDay.values()) if (!highest || b.count > highest.count) highest = { date: b.date, count: b.count };

  const totalSmoked = sum(logs);
  const consumptionCost = logs.reduce((s, l) => s + l.totalCost, 0);
  const totalSpent = purchases.reduce((s, p) => s + p.totalAmount, 0);
  const purchasedCigs = purchases.reduce((s, p) => s + p.totalCigarettes, 0);
  const spentSince = (d: Date) => purchases.filter((p) => p.purchaseDate >= d).reduce((s, p) => s + p.totalAmount, 0);
  const pace = await currentPace(userId, tz);

  return {
    consumption: {
      today: sum(since(todayStart)),
      yesterday: sum(logs.filter((l) => l.smokingDateTime >= inTz(todayStart, tz).subtract(1, 'day').startOf('day').toDate() && l.smokingDateTime < todayStart)),
      week: sum(since(weekStart)),
      month: sum(since(monthStart)),
      total: totalSmoked,
      averagePerDay: days ? Math.round((totalSmoked / days) * 100) / 100 : 0,
      trackedDays: days,
      highestDay: highest,
      stock: stock.available,
    },
    financial: {
      totalSpent,
      spentThisMonth: spentSince(monthStart),
      spentThisWeek: spentSince(weekStart),
      averageDailyExpense: days ? divRound(consumptionCost, days) : 0,
      averageCostPerCigarette: purchasedCigs ? totalSpent / purchasedCigs : 0,
      estimatedMonthlySpend: Math.round(pace.avgPerDay * pace.costPerCigarette * 30),
      consumptionCost,
    },
    stock,
  };
}

export async function consumption(userId: string, tz: string, q: { from?: string; to?: string; range?: number }) {
  const r = resolveRange(q, tz, 7);
  const logs = await loadLogs(userId, r.from, r.to);
  const days = denseDays(bucketByDay(logs, tz), r.fromKey, r.toKey);
  return {
    from: r.fromKey,
    to: r.toKey,
    total: days.reduce((s, d) => s + d.count, 0),
    series: days.map((d) => ({ date: d.date, count: d.count, cost: d.cost })),
  };
}

export async function expenses(userId: string, tz: string, months: number) {
  const now = inTz(new Date(), tz);
  const start = now.startOf('month').subtract(months - 1, 'month');
  const purchases = await loadPurchases(userId, start.toDate(), now.toDate());
  const map = new Map<string, { amount: number; cigarettes: number; purchases: number }>();
  for (const p of purchases) {
    const k = monthKey(p.purchaseDate, tz);
    const m = map.get(k) ?? { amount: 0, cigarettes: 0, purchases: 0 };
    m.amount += p.totalAmount;
    m.cigarettes += p.totalCigarettes;
    m.purchases += 1;
    map.set(k, m);
  }
  const series = Array.from({ length: months }, (_, i) => {
    const k = start.add(i, 'month').format('YYYY-MM');
    return { month: k, ...(map.get(k) ?? { amount: 0, cigarettes: 0, purchases: 0 }) };
  }).map((m, i, arr) => ({ ...m, changePercent: i ? pctChange(m.amount, arr[i - 1].amount) : null }));
  return { months, series };
}

export async function timeDistribution(userId: string, tz: string, q: { from?: string; to?: string; range?: number }) {
  const r = resolveRange(q, tz, 90);
  const logs = await loadLogs(userId, r.from, r.to);
  const hours = hourlyDistribution(logs, tz);
  return {
    from: r.fromKey,
    to: r.toKey,
    hourly: hours.map((count, hour) => ({ hour, label: `${String(hour).padStart(2, '0')}:00`, count })),
    periods: coarseDistribution(hours),
    averageGapMinutes: avgGapMinutes(logs.map((l) => l.smokingDateTime)),
  };
}

export async function trends(userId: string, tz: string, q: { from?: string; to?: string; range?: number }) {
  const r = resolveRange(q, tz, 60);
  const logs = await loadLogs(userId, r.from, r.to);
  const days = denseDays(bucketByDay(logs, tz), r.fromKey, r.toKey);
  const counts = days.map((d) => d.count);
  const ma = movingAverage(counts, 7);
  const n = counts.length;
  const half = Math.min(7, Math.floor(n / 2));
  const recent = counts.slice(n - half).reduce((a, b) => a + b, 0);
  const previous = counts.slice(n - 2 * half, n - half).reduce((a, b) => a + b, 0);
  const change = half ? pctChange(recent, previous) : null;
  const s = slope(counts);
  // Direction = least-squares trend over the whole window, expressed as % of the average daily level.
  const mean = counts.reduce((x, y) => x + y, 0) / (n || 1);
  const trendPercent = n >= 4 && mean > 0 ? Math.round(((s * (n - 1)) / mean) * 1000) / 10 : 0;
  const direction: 'INCREASING' | 'DECREASING' | 'STABLE' = trendPercent >= 10 ? 'INCREASING' : trendPercent <= -10 ? 'DECREASING' : 'STABLE';
  return {
    from: r.fromKey,
    to: r.toKey,
    series: days.map((d, i) => ({ date: d.date, count: d.count, movingAverage: ma[i] })),
    slopePerDay: Math.round(s * 1000) / 1000,
    trendPercent,
    recentPeriodDays: half,
    recentTotal: recent,
    previousTotal: previous,
    changePercent: change,
    direction,
    weekdays: weekdayStats(days),
  };
}

