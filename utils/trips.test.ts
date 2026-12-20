import { describe, expect, it } from 'vitest';
import type { Entry, Trip } from '../types';
import { computeTripStats, featuredTrip, filterByScope, isPreTripEntry, otherTripsTotalHkd } from './trips';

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

  it('prefers active trip for featuredTrip, falling back to first non-archived', () => {
    expect(featuredTrip([exeter, paris], paris.id)?.id).toBe(paris.id);
    expect(featuredTrip([exeter, paris], null)?.id).toBe(exeter.id);
    expect(featuredTrip([{ ...exeter, archived: true }, paris], exeter.id)?.id).toBe(paris.id);
  });
});
