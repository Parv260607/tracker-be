import { Dayjs, dayjs, PERIODS, PeriodKey, coarsePeriodOfHour, daysBetween, dayKey, inTz, periodOfHour } from '../utils/time';

/** Pure analytics helpers over smoking logs; all bucketing happens in the supplied timezone. */
export interface LogLite {
  smokingDateTime: Date;
  quantity: number;
  totalCost: number;
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** dayjs .day(): 0=Sun..6=Sat -> Monday-first index */
export const weekdayIndex = (d: Dayjs) => (d.day() + 6) % 7;

export interface DayBucket {
  date: string;
  count: number;
  cost: number;
  sessions: number;
  first: Date | null;
  last: Date | null;
  times: Date[];
}

export function bucketByDay(logs: LogLite[], tz: string): Map<string, DayBucket> {
  const map = new Map<string, DayBucket>();
  for (const l of [...logs].sort((a, b) => a.smokingDateTime.getTime() - b.smokingDateTime.getTime())) {
    const k = dayKey(l.smokingDateTime, tz);
    let b = map.get(k);
    if (!b) map.set(k, (b = { date: k, count: 0, cost: 0, sessions: 0, first: null, last: null, times: [] }));
    b.count += l.quantity;
    b.cost += l.totalCost;
    b.sessions += 1;
    b.first ??= l.smokingDateTime;
    b.last = l.smokingDateTime;
    b.times.push(l.smokingDateTime);
  }
  return map;
}

/** Dense daily series (zeros for empty days). */
export function denseDays(map: Map<string, DayBucket>, fromKey: string, toKey: string): DayBucket[] {
  return daysBetween(fromKey, toKey).map(
    (k) => map.get(k) ?? { date: k, count: 0, cost: 0, sessions: 0, first: null, last: null, times: [] },
  );
}

/** Mean gap in minutes between consecutive smoking events (events as timestamps). */
export function avgGapMinutes(times: Date[]): number | null {
  if (times.length < 2) return null;
  const sorted = times.map((t) => t.getTime()).sort((a, b) => a - b);
  let sum = 0;
  for (let i = 1; i < sorted.length; i++) sum += sorted[i] - sorted[i - 1];
  return Math.round(sum / (sorted.length - 1) / 60000);
}

export function maxGap(times: Date[]): { minutes: number; from: Date; to: Date } | null {
  if (times.length < 2) return null;
  const sorted = [...times].sort((a, b) => a.getTime() - b.getTime());
  let best = { minutes: 0, from: sorted[0], to: sorted[1] };
  for (let i = 1; i < sorted.length; i++) {
    const m = Math.round((sorted[i].getTime() - sorted[i - 1].getTime()) / 60000);
    if (m > best.minutes) best = { minutes: m, from: sorted[i - 1], to: sorted[i] };
  }
  return best;
}

export function hourlyDistribution(logs: LogLite[], tz: string): number[] {
  const hours = Array<number>(24).fill(0);
  for (const l of logs) hours[inTz(l.smokingDateTime, tz).hour()] += l.quantity;
  return hours;
}

export function periodDistribution(hours: number[]) {
  const totals = new Map<PeriodKey, number>(PERIODS.map((p) => [p.key, 0]));
  hours.forEach((c, h) => totals.set(periodOfHour(h), (totals.get(periodOfHour(h)) ?? 0) + c));
  const sum = hours.reduce((a, b) => a + b, 0);
  const periods = PERIODS.map((p) => ({
    key: p.key,
    label: p.label,
    range: p.range,
    count: totals.get(p.key) ?? 0,
    percent: sum ? Math.round(((totals.get(p.key) ?? 0) / sum) * 1000) / 10 : 0,
  }));
  const most = sum ? [...periods].sort((a, b) => b.count - a.count)[0] : null;
  return { periods, mostActive: most ? { key: most.key, label: most.label, count: most.count } : null };
}

export function coarseDistribution(hours: number[]) {
  const labels = { MORNING: 'Morning (5–12)', AFTERNOON: 'Afternoon (12–17)', EVENING: 'Evening (17–21)', NIGHT: 'Night (21–5)' } as const;
  const totals: Record<keyof typeof labels, number> = { MORNING: 0, AFTERNOON: 0, EVENING: 0, NIGHT: 0 };
  hours.forEach((c, h) => (totals[coarsePeriodOfHour(h)] += c));
  return (Object.keys(labels) as (keyof typeof labels)[]).map((k) => ({ key: k, label: labels[k], count: totals[k] }));
}

/** Least-squares slope of y over x=0..n-1 (units: y per step). */
export function slope(ys: number[]): number {
  const n = ys.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  });
  return den === 0 ? 0 : num / den;
}

export const movingAverage = (ys: number[], window: number): number[] =>
  ys.map((_, i) => {
    const s = ys.slice(Math.max(0, i - window + 1), i + 1);
    return Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 100) / 100;
  });

export const pctChange = (current: number, previous: number): number | null =>
  previous === 0 ? (current === 0 ? 0 : null) : Math.round(((current - previous) / previous) * 1000) / 10;

export function weekdayStats(days: DayBucket[]) {
  const totals = Array<number>(7).fill(0);
  const occurrences = Array<number>(7).fill(0);
  for (const d of days) {
    const i = weekdayIndex(dayjs.utc(d.date));
    totals[i] += d.count;
    occurrences[i] += 1;
  }
  return WEEKDAYS.map((name, i) => ({
    weekday: name,
    short: name.slice(0, 3),
    total: totals[i],
    days: occurrences[i],
    average: occurrences[i] ? Math.round((totals[i] / occurrences[i]) * 100) / 100 : 0,
  }));
}
