import { dayjs, endOfDayTz, inTz, startOfDayTz } from '../utils/time';

/** Resolve {from,to,range} query (YYYY-MM-DD in user tz) to concrete keys + UTC bounds. Default: last 30 days. */
export function resolveRange(q: { from?: string; to?: string; range?: number }, tz: string, defaultDays = 30) {
  const today = inTz(new Date(), tz).format('YYYY-MM-DD');
  const toKey = q.to ?? today;
  const fromKey = q.from ?? dayjs.utc(toKey).subtract((q.range ?? defaultDays) - 1, 'day').format('YYYY-MM-DD');
  return { fromKey, toKey, from: startOfDayTz(fromKey, tz), to: endOfDayTz(toKey, tz), today };
}
