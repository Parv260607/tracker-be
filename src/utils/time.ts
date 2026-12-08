import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import isoWeek from 'dayjs/plugin/isoWeek';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isoWeek);
dayjs.extend(customParseFormat);

export { dayjs };
export type Dayjs = dayjs.Dayjs;

export const DEFAULT_TZ = 'Asia/Kolkata';

export const isValidTimezone = (tz: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Convert an instant to a dayjs in the given timezone. */
export const inTz = (d: Date | string | number, tz: string): Dayjs => dayjs(d).tz(tz);

export const dayKey = (d: Date, tz: string): string => inTz(d, tz).format('YYYY-MM-DD');
export const monthKey = (d: Date, tz: string): string => inTz(d, tz).format('YYYY-MM');
/** ISO week start (Monday) key for a date in tz. */
export const weekKey = (d: Date, tz: string): string => inTz(d, tz).startOf('isoWeek').format('YYYY-MM-DD');

/** Start of "now"-relative periods in the user's timezone, returned as UTC Dates. */
export function periodStarts(tz: string, now = new Date()) {
  const n = inTz(now, tz);
  return {
    now: n,
    todayStart: n.startOf('day').toDate(),
    weekStart: n.startOf('isoWeek').toDate(),
    monthStart: n.startOf('month').toDate(),
  };
}

/** Parse a YYYY-MM-DD string as the start of that day in tz. */
export const startOfDayTz = (ymd: string, tz: string): Date => dayjs.tz(ymd, tz).startOf('day').toDate();
export const endOfDayTz = (ymd: string, tz: string): Date => dayjs.tz(ymd, tz).endOf('day').toDate();

/** List of YYYY-MM-DD keys from..to inclusive (both keys). */
export function daysBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  let cur = dayjs.utc(fromKey);
  const end = dayjs.utc(toKey);
  while (!cur.isAfter(end)) {
    out.push(cur.format('YYYY-MM-DD'));
    cur = cur.add(1, 'day');
  }
  return out;
}

/** Smoking periods (hours in user's local time). */
export const PERIODS = [
  { key: 'EARLY_MORNING', label: 'Early morning', range: '5 AM – 9 AM' },
  { key: 'MORNING', label: 'Morning', range: '9 AM – 12 PM' },
  { key: 'AFTERNOON', label: 'Afternoon', range: '12 PM – 5 PM' },
  { key: 'EVENING', label: 'Evening', range: '5 PM – 9 PM' },
  { key: 'NIGHT', label: 'Night', range: '9 PM – 5 AM' },
] as const;
export type PeriodKey = (typeof PERIODS)[number]['key'];

export function periodOfHour(h: number): PeriodKey {
  if (h >= 5 && h < 9) return 'EARLY_MORNING';
  if (h >= 9 && h < 12) return 'MORNING';
  if (h >= 12 && h < 17) return 'AFTERNOON';
  if (h >= 17 && h < 21) return 'EVENING';
  return 'NIGHT';
}

/** Coarser 4-way grouping used on the dashboard. */
export function coarsePeriodOfHour(h: number): 'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT' {
  if (h >= 5 && h < 12) return 'MORNING';
  if (h >= 12 && h < 17) return 'AFTERNOON';
  if (h >= 17 && h < 21) return 'EVENING';
  return 'NIGHT';
}
