import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { elapsedDays, monthRange, previousDay, refreshTimezoneCaches } from './calculations';
import { dayLabel } from './entryUi';

// UK clocks: 23 h day on Sun 28 Mar 2027, 25 h day on Sun 31 Oct 2027.
describe('days when UK clocks change', () => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'Europe/London'; refreshTimezoneCaches(); });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
    refreshTimezoneCaches();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('labels the calendar day before as Yesterday', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 2, 29, 0, 30));
    expect(dayLabel('2027-03-28')).toBe('Yesterday');
    expect(dayLabel('2027-03-27')).not.toBe('Yesterday');
    vi.setSystemTime(new Date(2027, 9, 31, 23, 30));
    expect(dayLabel('2027-10-30')).toBe('Yesterday');
    expect(previousDay('2027-03-01')).toBe('2027-02-28');
  });

  it('counts calendar days for the daily average', () => {
    expect(elapsedDays(monthRange(2027, 9), new Date(2028, 0, 1))).toBe(31); // was 32
    expect(elapsedDays(monthRange(2027, 2), new Date(2028, 0, 1))).toBe(31);
    expect(elapsedDays(monthRange(2027, 9), new Date(2027, 9, 1, 0, 0))).toBe(1);
    expect(elapsedDays(monthRange(2027, 9), new Date(2027, 9, 31, 23, 30))).toBe(31);
  });
});
