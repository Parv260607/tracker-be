import { inventorySummary } from './inventoryService';
import { currentPace } from './dashboardService';
import { firstActivityKey, loadLogs, loadPurchases } from './queries';
import { daysBetween, inTz, monthKey, periodStarts } from '../utils/time';
import { divRound } from '../utils/money';
import { pctChange } from './analyticsCore';

/** Actual expenses = what you paid (purchases). Consumption cost = FIFO value of what you smoked. Kept separate. */
export async function summary(userId: string, tz: string) {
  const { weekStart, monthStart } = periodStarts(tz);
  const [purchases, logs, inv, first] = await Promise.all([loadPurchases(userId), loadLogs(userId), inventorySummary(userId), firstActivityKey(userId, tz)]);
  const today = inTz(new Date(), tz).format('YYYY-MM-DD');
  const days = first ? daysBetween(first, today).length : 0;
  const months = Math.max(1, days / 30.4375);
  const spend = (from?: Date) => purchases.filter((p) => !from || p.purchaseDate >= from).reduce((s, p) => s + p.totalAmount, 0);
  const cost = (from?: Date) => logs.filter((l) => !from || l.smokingDateTime >= from).reduce((s, l) => s + l.totalCost, 0);
  const purchasedCigs = purchases.reduce((s, p) => s + p.totalCigarettes, 0);
  const totalSpend = spend();
  const totalCost = cost();
  return {
    actual: {
      lifetime: totalSpend,
      thisMonth: spend(monthStart),
      thisWeek: spend(weekStart),
      perDay: days ? divRound(totalSpend, days) : 0,
      perMonth: Math.round(totalSpend / months),
      purchaseCount: purchases.length,
    },
    consumption: {
      lifetime: totalCost,
      thisMonth: cost(monthStart),
      thisWeek: cost(weekStart),
      perDay: days ? divRound(totalCost, days) : 0,
      perMonth: Math.round(totalCost / months),
    },
    averageCostPerCigarette: purchasedCigs ? totalSpend / purchasedCigs : 0,
    remainingInventoryValue: inv.remainingValue,
    remainingStock: inv.available,
    trackedDays: days,
  };
}

export async function monthly(userId: string, tz: string, months: number) {
  const now = inTz(new Date(), tz);
  const first = now.startOf('month').subtract(months - 1, 'month');
  const [purchases, logs] = await Promise.all([loadPurchases(userId, first.toDate(), now.toDate()), loadLogs(userId, first.toDate(), now.toDate())]);
  const rows = Array.from({ length: months }, (_, i) => {
    const key = first.add(i, 'month').format('YYYY-MM');
    return {
      month: key,
      actualSpend: purchases.filter((p) => monthKey(p.purchaseDate, tz) === key).reduce((s, p) => s + p.totalAmount, 0),
      purchasedCigarettes: purchases.filter((p) => monthKey(p.purchaseDate, tz) === key).reduce((s, p) => s + p.totalCigarettes, 0),
      consumptionCost: logs.filter((l) => monthKey(l.smokingDateTime, tz) === key).reduce((s, l) => s + l.totalCost, 0),
      smoked: logs.filter((l) => monthKey(l.smokingDateTime, tz) === key).reduce((s, l) => s + l.quantity, 0),
      actualChangePercent: null as number | null,
    };
  });
  rows.forEach((r, i) => (r.actualChangePercent = i ? pctChange(r.actualSpend, rows[i - 1].actualSpend) : null));
  return { months: rows };
}

/** ESTIMATES: recent daily pace (last 30 days) x recent cost per cigarette x horizon. */
export async function projections(userId: string, tz: string) {
  const pace = await currentPace(userId, tz);
  const horizons = [
    { key: '7d', label: 'Next 7 days', days: 7 },
    { key: '30d', label: 'Next 30 days', days: 30 },
    { key: '90d', label: 'Next 90 days', days: 90 },
    { key: '12m', label: 'Next 12 months', days: 365 },
  ];
  return {
    isEstimate: true,
    basis: {
      averageCigarettesPerDay: Math.round(pace.avgPerDay * 100) / 100,
      costPerCigarette: pace.costPerCigarette,
      windowDays: pace.windowDays,
      note: 'Estimate based on your last 30 days of consumption and recent cost per cigarette. Not an actual expense.',
    },
    projections: horizons.map((h) => ({
      key: h.key,
      label: h.label,
      days: h.days,
      cigarettes: Math.round(pace.avgPerDay * h.days),
      estimatedCost: Math.round(pace.avgPerDay * h.days * pace.costPerCigarette),
    })),
  };
}

