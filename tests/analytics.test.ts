import { describe, expect, it } from 'vitest';
import { avgGapMinutes, bucketByDay, denseDays, hourlyDistribution, maxGap, movingAverage, pctChange, periodDistribution, slope, weekdayStats } from '../src/services/analyticsCore';
import { periodOfHour } from '../src/utils/time';

const log = (iso: string, quantity = 1, totalCost = 900) => ({ smokingDateTime: new Date(iso), quantity, totalCost });

describe('analytics core', () => {
  it('buckets by the user timezone day (IST rolls over at 18:30 UTC)', () => {
    const logs = [log('2025-03-01T18:00:00Z'), log('2025-03-01T19:00:00Z', 2)];
    expect([...bucketByDay(logs, 'Asia/Kolkata').keys()]).toEqual(['2025-03-01', '2025-03-02']);
    const utc = bucketByDay(logs, 'UTC');
    expect([...utc.keys()]).toEqual(['2025-03-01']);
    expect(utc.get('2025-03-01')).toMatchObject({ count: 3, cost: 1800, sessions: 2 });
  });
  it('gaps', () => {
    const t = [new Date('2025-01-01T08:00Z'), new Date('2025-01-01T10:00Z'), new Date('2025-01-01T16:00Z')];
    expect(avgGapMinutes(t)).toBe(240);
    expect(maxGap(t)!.minutes).toBe(360);
    expect(avgGapMinutes([t[0]])).toBeNull();
  });
  it('periods follow the spec boundaries', () => {
    expect([4, 5, 8, 9, 11, 12, 16, 17, 20, 21, 23, 0].map(periodOfHour)).toEqual([
      'NIGHT', 'EARLY_MORNING', 'EARLY_MORNING', 'MORNING', 'MORNING', 'AFTERNOON', 'AFTERNOON', 'EVENING', 'EVENING', 'NIGHT', 'NIGHT', 'NIGHT',
    ]);
    const hours = hourlyDistribution([log('2025-01-01T03:30:00Z', 3), log('2025-01-01T12:00:00Z')], 'Asia/Kolkata'); // 09:00 and 17:30 IST
    const { periods, mostActive } = periodDistribution(hours);
    expect(periods.find((p) => p.key === 'MORNING')!.count).toBe(3);
    expect(mostActive!.key).toBe('MORNING');
  });
  it('trend helpers', () => {
    expect(slope([1, 2, 3, 4])).toBeCloseTo(1);
    expect(slope([4, 3, 2, 1])).toBeCloseTo(-1);
    expect(movingAverage([2, 4, 6], 2)).toEqual([2, 3, 5]);
    expect(pctChange(15, 10)).toBe(50);
    expect(pctChange(0, 0)).toBe(0);
    expect(pctChange(3, 0)).toBeNull();
  });
  it('weekday stats average over occurrences', () => {
    const map = bucketByDay([log('2025-03-03T05:00Z', 4), log('2025-03-10T05:00Z', 2)], 'UTC'); // two Mondays
    const days = denseDays(map, '2025-03-03', '2025-03-16');
    expect(weekdayStats(days)[0]).toMatchObject({ weekday: 'Monday', total: 6, days: 2, average: 3 });
  });
});
