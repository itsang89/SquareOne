import { describe, expect, it, vi } from 'vitest';
import {
  ALL_TABLES,
  TableSyncTracker,
  compareEntries,
  upsertByIdSorted,
  upsertEntrySorted,
} from './collectionSync';
import {
  dailySeries,
  formatLastActivity,
  friendLastActivityMsMap,
  getTimezoneRevision,
  localDay,
  monthlySeries,
  netWorthSeries,
  refreshTimezoneCaches,
} from './calculations';
import { dayLabel, latestFx } from './entryUi';
import type { Entry } from '../types';

const mkEntry = (id: string, occurredAt: string, overrides: Partial<Entry> = {}): Entry => ({
  id,
  kind: 'expense',
  occurredAt,
  title: id,
  amount: 100,
  currency: 'HKD',
  fxRate: 1,
  shares: [],
  ...overrides,
});

describe('collectionSync ordering & deduplication', () => {
  it('orders equal timestamps by id ASC to match Postgres and keep latestFx deterministic', () => {
    const noon = '2026-12-01T12:00:00.000Z';
    const eB = mkEntry('b-entry', noon, { currency: 'GBP', fxRate: 11 });
    const eA = mkEntry('a-entry', noon, { currency: 'GBP', fxRate: 9 });

    let list = upsertEntrySorted([], eB);
    list = upsertEntrySorted(list, eA);
    expect(list.map((x) => x.id)).toEqual(['a-entry', 'b-entry']);
    expect(latestFx(list).GBP).toBe(9);

    // Reverse insertion order produces the exact same DB-matching order.
    let rev = upsertEntrySorted([], eA);
    rev = upsertEntrySorted(rev, eB);
    expect(rev.map((x) => x.id)).toEqual(['a-entry', 'b-entry']);
    expect(compareEntries(eA, eB)).toBeLessThan(0);
  });

  it('replaces existing entry without duplicating when updated or re-saved', () => {
    const list = [
      mkEntry('e2', '2026-12-02T12:00:00.000Z', { amount: 20 }),
      mkEntry('e1', '2026-12-01T12:00:00.000Z', { amount: 10 }),
    ];
    const updated = upsertEntrySorted(list, mkEntry('e1', '2026-12-03T12:00:00.000Z', { amount: 99 }));
    expect(updated.map((x) => [x.id, x.amount])).toEqual([['e1', 99], ['e2', 20]]);
  });

  it('upserts by ID without duplicating rows when a concurrent refresh already inserted the row', () => {
    const existing = [
      { id: 'acc-1', name: 'Bank', sort: 0 },
      { id: 'acc-2', name: 'Mox', sort: 1 },
    ];
    const next = upsertByIdSorted(
      existing,
      { id: 'acc-2', name: 'Mox HK', sort: 1 },
      (a, b) => a.sort - b.sort || a.id.localeCompare(b.id)
    );
    expect(next).toEqual([
      { id: 'acc-1', name: 'Bank', sort: 0 },
      { id: 'acc-2', name: 'Mox HK', sort: 1 },
    ]);
  });
});

describe('TableSyncTracker', () => {
  it('rejects a delayed read when a local mutation landed while the read was in flight', () => {
    const tracker = new TableSyncTracker();
    const readToken = tracker.beginFetch('entries');
    tracker.noteMutation('entries');

    expect(tracker.canCommitFetch('entries', readToken)).toBe('stale_mutation');
  });

  it('rejects an older read when a newer read started for the same table', () => {
    const tracker = new TableSyncTracker();
    const first = tracker.beginFetch('entries');
    const second = tracker.beginFetch('entries');

    expect(tracker.canCommitFetch('entries', first)).toBe('stale_fetch');
    expect(tracker.canCommitFetch('entries', second)).toBe('ok');
  });

  it('fences pre-write and mid-write reads and prevents older concurrent writes from overwriting newer writes', () => {
    const tracker = new TableSyncTracker();
    const preWriteRead = tracker.beginFetch('entries');
    const firstWrite = tracker.beginMutation('entries');

    // Pre-write read finishing while firstWrite is in flight is rejected as stale.
    expect(tracker.canCommitFetch('entries', preWriteRead)).toBe('stale_mutation');
    expect(tracker.isLatestMutation('entries', firstWrite)).toBe(true);

    // Completing firstWrite fences out reads that started while the write was in flight.
    const midWriteRead = tracker.beginFetch('entries');
    tracker.completeMutation('entries');
    expect(tracker.canCommitFetch('entries', midWriteRead)).toBe('stale_mutation');
    expect(tracker.isLatestMutation('entries', firstWrite)).toBe(true);

    // If a second write starts before the first finishes, only the second is latest.
    const secondWrite = tracker.beginMutation('entries');
    expect(tracker.isLatestMutation('entries', firstWrite)).toBe(false);
    expect(tracker.isLatestMutation('entries', secondWrite)).toBe(true);
  });

  it('preserves unrelated table errors on partial refresh and blocks cache readiness until all tables succeed', () => {
    const tracker = new TableSyncTracker();
    for (const t of ALL_TABLES) {
      if (t === 'entries') tracker.recordError('entries', 'entries failed');
      else tracker.recordSuccess(t);
    }
    expect(tracker.getCombinedError()?.message).toBe('entries failed');
    expect(tracker.isCacheReady()).toBe(false);

    // Partial refresh on friends must not clear the entries error or allow caching.
    tracker.recordSuccess('friends');
    expect(tracker.getCombinedError()?.message).toBe('entries failed');
    expect(tracker.isCacheReady()).toBe(false);

    // Only once entries succeeds does error clear and cache become ready.
    tracker.recordSuccess('entries');
    expect(tracker.getCombinedError()).toBeNull();
    expect(tracker.isCacheReady()).toBe(true);
  });
});

describe('localDay timezone invalidation & non-finite timestamps', () => {
  it('clears cached localDay entries and bumps revision when refreshTimezoneCaches detects a timezone offset change', () => {
    const iso = '2026-12-01T00:30:00.000Z';
    const initial = localDay(iso);
    const revBefore = getTimezoneRevision();
    const spy = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(999);
    try {
      expect(refreshTimezoneCaches()).toBe(true);
      expect(getTimezoneRevision()).toBe(revBefore + 1);
      expect(refreshTimezoneCaches()).toBe(false);
      expect(localDay(iso)).toBe(initial);
    } finally {
      spy.mockRestore();
      refreshTimezoneCaches();
    }
  });

  it('skips non-finite timestamps like Postgres infinity without crashing series, friend activity, or day labels', () => {
    const bad = [
      mkEntry('inf', 'infinity', { amount: 50, accountId: 'a1', friendId: 'f1' }),
      mkEntry('nan', 'not-a-date', { amount: 25, accountId: 'a1', friendId: 'f1' }),
      mkEntry('ok', '2026-12-15T12:00:00.000Z', { amount: 100, accountId: 'a1', friendId: 'f1' }),
    ];
    const monthly = monthlySeries(bad, 2026);
    expect(monthly[11].expense).toBe(100);
    const daily = dailySeries(bad, 2026, 11);
    expect(daily[14].expense).toBe(100);
    const nw = netWorthSeries(
      [{ id: 'a1', name: 'Cash', currency: 'HKD', archived: false, sort: 0 }],
      bad,
      [new Date('2026-12-20T00:00:00.000Z')]
    );
    expect(nw[0].value).toBe(-100);
    const now = new Date('2026-12-15T13:00:00.000Z');
    expect(formatLastActivity(friendLastActivityMsMap(bad, now).get('f1'), now)).toBe('Today');
    expect(formatLastActivity(Number.NaN, Date.now())).toBe('Never');
    expect(dayLabel('NaN-NaN-NaN')).toBe('NaN-NaN-NaN');
  });
});
