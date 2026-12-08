import {
  WEEKDAYS, avgGapMinutes, bucketByDay, denseDays, hourlyDistribution, maxGap, pctChange, periodDistribution, weekdayIndex,
} from './analyticsCore';
import { firstActivityKey, loadLogs, loadPurchases } from './queries';
import { resolveRange } from './rangeUtil';
import { dayjs, daysBetween, endOfDayTz, inTz, startOfDayTz } from '../utils/time';

const hhmm = (d: Date | null, tz: string) => (d ? inTz(d, tz).format('HH:mm') : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function daily(userId: string, tz: string, q: { from?: string; to?: string; range?: number }) {
  const r = resolveRange(q, tz, 30);
  const logs = await loadLogs(userId, r.from, r.to);
  const days = denseDays(bucketByDay(logs, tz), r.fromKey, r.toKey);
  const rows = days.map((d) => ({
    date: d.date,
    count: d.count,
    cost: d.cost,
    sessions: d.sessions,
    firstAt: d.first,
    lastAt: d.last,
    firstTime: hhmm(d.first, tz),
    lastTime: hhmm(d.last, tz),
    averageGapMinutes: avgGapMinutes(d.times),
  }));
  const max = rows.reduce<typeof rows[number] | null>((m, d) => (d.count > (m?.count ?? 0) ? d : m), null);
  return {
    from: r.fromKey,
    to: r.toKey,
    days: rows,
    summary: {
      total: rows.reduce((s, d) => s + d.count, 0),
      totalCost: rows.reduce((s, d) => s + d.cost, 0),
      maxInOneDay: max ? { date: max.date, count: max.count } : null,
      averageGapMinutes: avgGapMinutes(logs.map((l) => l.smokingDateTime)),
      averagePerDay: rows.length ? r2(rows.reduce((s, d) => s + d.count, 0) / rows.length) : 0,
    },
  };
}

export async function hourly(userId: string, tz: string, q: { from?: string; to?: string; range?: number }) {
  const r = resolveRange(q, tz, 90);
  const logs = await loadLogs(userId, r.from, r.to);
  const hours = hourlyDistribution(logs, tz);
  return {
    from: r.fromKey,
    to: r.toKey,
    hourly: hours.map((count, hour) => ({ hour, label: `${String(hour).padStart(2, '0')}:00`, count })),
    ...periodDistribution(hours),
    averageGapMinutes: avgGapMinutes(logs.map((l) => l.smokingDateTime)),
    peakHour: hours.some(Boolean) ? hours.indexOf(Math.max(...hours)) : null,
  };
}

export async function weekly(userId: string, tz: string, weeks: number) {
  const now = inTz(new Date(), tz);
  const firstWeek = now.startOf('isoWeek').subtract(weeks - 1, 'week');
  const from = firstWeek.toDate();
  const [logs, purchases] = await Promise.all([loadLogs(userId, from, now.toDate()), loadPurchases(userId, from, now.toDate())]);
  const byDay = bucketByDay(logs, tz);
  const rows = Array.from({ length: weeks }, (_, i) => {
    const ws = firstWeek.add(i, 'week');
    const startKey = ws.format('YYYY-MM-DD');
    const endKey = ws.add(6, 'day').format('YYYY-MM-DD');
    const todayKey = now.format('YYYY-MM-DD');
    const keys = daysBetween(startKey, endKey);
    const elapsed = keys.filter((k) => k <= todayKey).length || 1;
    const days = denseDays(byDay, startKey, endKey);
    const total = days.reduce((s, d) => s + d.count, 0);
    const perWeekday = Array<number>(7).fill(0);
    days.forEach((d) => (perWeekday[weekdayIndex(dayjs.utc(d.date))] += d.count));
    const top = total ? perWeekday.indexOf(Math.max(...perWeekday)) : -1;
    const spend = purchases
      .filter((p) => p.purchaseDate >= startOfDayTz(startKey, tz) && p.purchaseDate <= endOfDayTz(endKey, tz))
      .reduce((s, p) => s + p.totalAmount, 0);
    return {
      weekStart: startKey,
      weekEnd: endKey,
      isCurrent: now.format('YYYY-MM-DD') >= startKey && now.format('YYYY-MM-DD') <= endKey,
      total,
      averagePerDay: r2(total / elapsed),
      consumptionCost: days.reduce((s, d) => s + d.cost, 0),
      purchaseSpend: spend,
      mostActiveWeekday: top >= 0 ? WEEKDAYS[top] : null,
      changePercent: null as number | null,
      perWeekday,
    };
  });
  rows.forEach((w, i) => (w.changePercent = i ? pctChange(w.total, rows[i - 1].total) : null));
  const agg = Array<number>(7).fill(0);
  rows.forEach((w) => w.perWeekday.forEach((c, i) => (agg[i] += c)));
  const mostActive = agg.some(Boolean) ? WEEKDAYS[agg.indexOf(Math.max(...agg))] : null;
  return { weeks: rows, mostActiveWeekday: mostActive, weekdayTotals: WEEKDAYS.map((weekday, i) => ({ weekday, total: agg[i] })) };
}

export async function monthly(userId: string, tz: string, months: number) {
  const now = inTz(new Date(), tz);
  const first = now.startOf('month').subtract(months - 1, 'month');
  const [logs, purchases] = await Promise.all([loadLogs(userId, first.toDate(), now.toDate()), loadPurchases(userId, first.toDate(), now.toDate())]);
  const rows = Array.from({ length: months }, (_, i) => {
    const m = first.add(i, 'month');
    const key = m.format('YYYY-MM');
    const inM = logs.filter((l) => inTz(l.smokingDateTime, tz).format('YYYY-MM') === key);
    const total = inM.reduce((s, l) => s + l.quantity, 0);
    const elapsed = key === now.format('YYYY-MM') ? now.date() : m.daysInMonth();
    return {
      month: key,
      total,
      averagePerDay: r2(total / elapsed),
      consumptionCost: inM.reduce((s, l) => s + l.totalCost, 0),
      purchaseSpend: purchases.filter((p) => inTz(p.purchaseDate, tz).format('YYYY-MM') === key).reduce((s, p) => s + p.totalAmount, 0),
      changePercent: null as number | null,
      changeAbsolute: null as number | null,
    };
  });
  rows.forEach((m, i) => {
    if (i) {
      m.changePercent = pctChange(m.total, rows[i - 1].total);
      m.changeAbsolute = m.total - rows[i - 1].total;
    }
  });
  return { months: rows };
}

export async function calendar(userId: string, tz: string, month: string) {
  const start = dayjs.tz(`${month}-01`, tz).startOf('month');
  const end = start.endOf('month');
  const logs = await loadLogs(userId, start.toDate(), end.toDate());
  const days = denseDays(bucketByDay(logs, tz), start.format('YYYY-MM-DD'), end.format('YYYY-MM-DD'));
  const max = Math.max(0, ...days.map((d) => d.count));
  return {
    month,
    firstWeekday: weekdayIndex(dayjs.utc(`${month}-01`)),
    max,
    totalCount: days.reduce((s, d) => s + d.count, 0),
    totalCost: days.reduce((s, d) => s + d.cost, 0),
    days: days.map((d) => ({
      date: d.date,
      count: d.count,
      cost: d.cost,
      sessions: d.sessions,
      level: d.count === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((4 * d.count) / max))),
    })),
  };
}

/**
 * Personal records. "Reduction streak" = longest run of consecutive days at/below your daily target
 * (or at/below your overall average when no target is set).
 */
export async function records(userId: string, tz: string, dailyTarget: number | null) {
  const first = await firstActivityKey(userId, tz);
  const today = inTz(new Date(), tz).format('YYYY-MM-DD');
  if (!first) return { hasData: false };
  const logs = await loadLogs(userId);
  const smokeFirst = logs.length ? inTz(logs[0].smokingDateTime, tz).format('YYYY-MM-DD') : first;
  const days = denseDays(bucketByDay(logs, tz), smokeFirst, today);
  const times = logs.map((l) => l.smokingDateTime);
  const avg = days.length ? days.reduce((s, d) => s + d.count, 0) / days.length : 0;
  const threshold = dailyTarget ?? avg;
  let best = { length: 0, from: '', to: '' };
  let cur = { length: 0, from: '' };
  for (const d of days) {
    if (d.count <= threshold) {
      if (!cur.length) cur.from = d.date;
      cur.length++;
      if (cur.length > best.length) best = { length: cur.length, from: cur.from, to: d.date };
    } else cur = { length: 0, from: '' };
  }
  const sorted = [...days].sort((a, b) => a.count - b.count);
  const weeks = new Map<string, number>();
  for (const d of days) {
    const k = dayjs.utc(d.date).startOf('isoWeek').format('YYYY-MM-DD');
    weeks.set(k, (weeks.get(k) ?? 0) + d.count);
  }
  const currentWeek = inTz(new Date(), tz).startOf('isoWeek').format('YYYY-MM-DD');
  const completeWeeks = [...weeks.entries()].filter(([k]) => k < currentWeek);
  const lowestWeek = completeWeeks.length ? completeWeeks.reduce((m, w) => (w[1] < m[1] ? w : m)) : null;
  const gap = maxGap(times);
  return {
    hasData: logs.length > 0,
    longestGap: gap && { minutes: gap.minutes, from: gap.from, to: gap.to },
    lowestDay: sorted[0] ? { date: sorted[0].date, count: sorted[0].count } : null,
    highestDay: sorted.length ? { date: sorted[sorted.length - 1].date, count: sorted[sorted.length - 1].count } : null,
    lowestWeek: lowestWeek ? { weekStart: lowestWeek[0], count: lowestWeek[1] } : null,
    bestReductionStreak: { ...best, threshold: r2(threshold), basis: dailyTarget != null ? 'daily target' : 'overall daily average' },
  };
}
