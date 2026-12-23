import { describe, expect, it } from 'vitest';
import { filterFriendsByQuery, matchesEntryQuery, normalizeSearchQuery, searchAll } from './search';
import type { Entry, Friend } from '../types';

const friends: Friend[] = [
  { id: 'f1', name: 'Alex Kim', avatar: 'a', balance: 10, lastActivity: '', status: 'active' },
  { id: 'f2', name: 'Sam Lee', avatar: 'b', balance: 0, lastActivity: '', status: 'active' },
];
const lookups = {
  friends,
  categories: [{ id: 'c1', name: 'Dining', kind: 'expense' as const, archived: false, sort: 0 }],
  accounts: [{ id: 'a1', name: 'Octopus', currency: 'HKD', archived: false, sort: 0 }],
  trips: [{ id: 't1', name: 'Japan 2026', defaultCurrency: 'JPY', archived: false }],
};
const dinner: Entry = {
  id: 'e1', kind: 'expense', occurredAt: new Date().toISOString(), title: 'Dinner', note: 'ramen', amount: 42.5,
  currency: 'HKD', fxRate: 1, accountId: 'a1', categoryId: 'c1', shares: [{ friendId: 'f1', amount: 20 }],
};

describe('search', () => {
  it('normalizes', () => expect(normalizeSearchQuery('  Hello ')).toBe('hello'));
  it('matches title, note, amount, category, account and shared friend', () => {
    for (const q of ['dinner', 'ramen', '42', 'dining', 'octopus', 'alex']) {
      expect(matchesEntryQuery(dinner, q, lookups)).toBe(true);
    }
    expect(matchesEntryQuery(dinner, 'sam', lookups)).toBe(false);
  });
  it('matches an amount typed the way the list shows it', () => {
    const rent: Entry = { ...dinner, id: 'e2', title: 'Rent', note: undefined, amount: 1234.5, shares: [] };
    for (const q of ['42.50', 'HK$42.50', '$42.5']) {
      expect(searchAll(lookups, [dinner, rent], q).entries.map((e) => e.id), q).toEqual(['e1']);
    }
    for (const q of ['1234.5', '1234.50', '1,234', '1,234.50', 'HK$1,234.50']) {
      expect(searchAll(lookups, [dinner, rent], q).entries.map((e) => e.id), q).toEqual(['e2']);
    }
    expect(searchAll(lookups, [dinner, rent], '42.51').entries).toEqual([]);
  });
  it('matches my share, a friend share, signs and currencies with a space', () => {
    const chf: Entry = { ...dinner, id: 'e3', currency: 'CHF', shares: [] };
    for (const q of ['22.50', '-HK$22.50', 'HK$20.00', '-HK$42.50']) {
      expect(searchAll(lookups, [dinner], q).entries, q).toHaveLength(1);
    }
    expect(searchAll(lookups, [dinner, chf], 'CHF 42.50').entries.map((e) => e.id)).toEqual(['e3']);
    expect(searchAll(lookups, [chf], '22.50').entries).toEqual([]);
  });
  it('finds entries by trip name', () => {
    expect(searchAll(lookups, [{ ...dinner, tripId: 't1' }, dinner], 'japan').entries).toHaveLength(1);
  });
  it('filters friends', () => expect(filterFriendsByQuery(friends, 'sam').map((f) => f.id)).toEqual(['f2']));
  it('returns nothing for a blank query', () => {
    expect(searchAll(lookups, [dinner], '  ')).toEqual({ friends: [], entries: [] });
  });
  it('returns friend and entry matches', () => {
    const r = searchAll(lookups, [dinner], 'alex');
    expect(r.friends).toHaveLength(1);
    expect(r.entries).toHaveLength(1);
  });
});
