import { describe, expect, it } from 'vitest';
import type { Entry, Trip } from '../types';
import { computeTripStats, featuredTrip, filterByScope, isPreTripEntry, otherTripsTotalHkd, tripAutoTagsOnDay, tripCountdown } from './trips';

const exeter: Trip = {
  id: 'trip-exeter',
  name: 'Exeter 2027',
  icon: '🇬🇧',
  startDate: '2027-01-07',
  endDate: '2027-06-05',
  defaultCurrency: 'GBP',
  budgetHkd: 50000,
  archived: false,
};

const paris: Trip = {
  id: 'trip-paris',
  name: 'Paris Apr',
  icon: '🇫🇷',
  startDate: '2027-04-02',
  endDate: '2027-04-06',
  defaultCurrency: 'EUR',
  budgetHkd: 8000,
  archived: false,
};

const mk = (over: Partial<Entry>): Entry => ({
  id: 'e1',
  kind: 'expense',
  occurredAt: '2027-01-10T12:00:00Z',
  title: 'Test',
  amount: 10,
  currency: 'GBP',
  fxRate: 10,
  shares: [],
  ...over,
});

describe('trips utilities', () => {
  it('filters entries cleanly by normal, all, trips, and single trip id', () => {
    const list: Entry[] = [
      mk({ id: 'hk', currency: 'HKD', fxRate: 1 }),
      mk({ id: 'ex', tripId: exeter.id }),
      mk({ id: 'pa', tripId: paris.id, currency: 'EUR', fxRate: 8.5 }),
    ];
    expect(filterByScope(list, 'normal').map((e) => e.id)).toEqual(['hk']);
    expect(filterByScope(list, 'trips').map((e) => e.id)).toEqual(['ex', 'pa']);
    expect(filterByScope(list, exeter.id).map((e) => e.id)).toEqual(['ex']);
    expect(filterByScope(list, 'all').map((e) => e.id)).toEqual(['hk', 'ex', 'pa']);
  });

  it('separates pre-trip bookings from daily UK living average', () => {
    const entries: Entry[] = [
      // Pre-trip flight booked in Dec 2026 (before 2027-01-07)
      mk({ id: 'flight', occurredAt: '2026-12-20T12:00:00Z', amount: 5000, currency: 'HKD', fxRate: 1, tripId: exeter.id }),
      // In-trip UK living expenses on days 1-4 (2027-01-07..2027-01-10 = 4 elapsed days)
      mk({ id: 'tesco', occurredAt: '2027-01-08T12:00:00Z', amount: 40, currency: 'GBP', fxRate: 10, tripId: exeter.id }),
      mk({ id: 'pub', occurredAt: '2027-01-10T12:00:00Z', amount: 80, currency: 'GBP', fxRate: 10, tripId: exeter.id }),
      // Separate Paris weekend trip should NOT pollute Exeter totals
      mk({ id: 'eurostar', occurredAt: '2027-01-09T12:00:00Z', amount: 100, currency: 'EUR', fxRate: 8.5, tripId: paris.id }),
    ];

    expect(isPreTripEntry(entries[0], exeter)).toBe(true);
    expect(isPreTripEntry(entries[1], exeter)).toBe(false);

    const stats = computeTripStats(exeter, entries, '2027-01-10');
    expect(stats.totalHkd).toBe(6200);
    expect(stats.preTripHkd).toBe(5000);
    expect(stats.inTripHkd).toBe(1200);
    expect(stats.elapsedDays).toBe(4);
    // Daily avg excludes the 5000 HKD flight: £120 / 4 days = £30/day!
    expect(stats.dailyAvgDefaultCurrency).toBe(30);
    expect(stats.dailyAvgHkd).toBe(300);
    expect(stats.budgetPct).toBe(12);
    expect(stats.budgetLeftHkd).toBe(43800);

    // Side trips total picks up Paris cleanly
    expect(otherTripsTotalHkd(exeter.id, entries)).toBe(850);
  });

  it('prefers active trip for featuredTrip, falling back to a non-archived one', () => {
    expect(featuredTrip([exeter, paris], paris.id)?.id).toBe(paris.id);
    expect(featuredTrip([exeter, paris], null, '2026-12-24')?.id).toBe(exeter.id);
    expect(featuredTrip([{ ...exeter, archived: true }, paris], exeter.id, '2026-12-24')?.id).toBe(paris.id);
  });

  it('features the nearest trip by date, not the newest created', () => {
    // AppContext lists trips newest-created first; Paris was added after Exeter.
    const list = [paris, exeter];
    const pick = (trips: Trip[], today: string) => featuredTrip(trips, null, today)?.id;
    expect(pick(list, '2026-12-24')).toBe(exeter.id); // both upcoming: soonest start
    expect(pick(list, '2027-02-01')).toBe(exeter.id); // ongoing beats upcoming
    const ended = { ...paris, id: 'ended', startDate: '2026-12-01', endDate: '2026-12-20' };
    const older = { ...paris, id: 'older', startDate: '2026-08-01', endDate: '2026-08-05' };
    const undated = { ...paris, id: 'undated', startDate: undefined, endDate: undefined };
    expect(pick([ended, undated, exeter], '2026-12-24')).toBe(exeter.id); // upcoming beats undated and ended
    expect(pick([ended, undated], '2026-12-24')).toBe('undated');
    expect(pick([older, ended], '2026-12-24')).toBe('ended'); // all over: most recent
    expect(pick([paris, exeter], '2027-04-03')).toBe(paris.id); // both ongoing: list order
  });
});

describe('tripCountdown', () => {
  const trip = { id: 't', name: 'Exeter', startDate: '2027-01-08', endDate: '2027-01-10', defaultCurrency: 'GBP', archived: false };
  it('counts down to the start, then to the end', () => {
    expect(tripCountdown(trip, '2027-01-07')).toBe('Starts in 1 day');
    expect(tripCountdown(trip, '2027-01-08')).toBe('2 days left');
    expect(tripCountdown(trip, '2027-01-10')).toBe('Last day');
    expect(tripCountdown(trip, '2027-01-11')).toBe('Ended');
    expect(tripCountdown({ ...trip, startDate: undefined, endDate: undefined }, '2027-01-11')).toBeNull();
  });
});

describe('tripAutoTagsOnDay', () => {
  it('auto-tags dated trips only within [startDate, endDate] inclusive', () => {
    expect(tripAutoTagsOnDay(exeter, '2027-01-06')).toBe(false);
    expect(tripAutoTagsOnDay(exeter, '2027-01-07')).toBe(true);
    expect(tripAutoTagsOnDay(exeter, '2027-03-15')).toBe(true);
    expect(tripAutoTagsOnDay(exeter, '2027-06-05')).toBe(true);
    expect(tripAutoTagsOnDay(exeter, '2027-06-06')).toBe(false);
  });

  it('auto-tags undated trips and never auto-tags archived or missing trips', () => {
    expect(tripAutoTagsOnDay({ ...exeter, startDate: undefined, endDate: undefined }, '2026-12-21')).toBe(true);
    expect(tripAutoTagsOnDay({ ...exeter, archived: true }, '2027-01-10')).toBe(false);
    expect(tripAutoTagsOnDay(undefined, '2027-01-10')).toBe(false);
  });
});
