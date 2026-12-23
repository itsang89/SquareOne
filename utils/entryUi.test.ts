import { describe, expect, it } from 'vitest';
import { categoriesByUse, dayToIso, entryView, firstWholeDays, lastUsedAccountId, latestFx, splitEqual, tooSmallToSplit } from './entryUi';
import { localDay } from './calculations';
import type { Account, Category, Entry, Friend } from '../types';

const accounts: Account[] = [
  { id: 'a1', name: 'Bank', currency: 'HKD', archived: false, sort: 0 },
  { id: 'a2', name: 'Old', currency: 'HKD', archived: true, sort: 1 },
];
const categories: Category[] = [
  { id: 'c1', name: 'Food', kind: 'expense', archived: false, sort: 0 },
  { id: 'c2', name: 'Taxi', kind: 'expense', archived: false, sort: 1 },
  { id: 'c3', name: 'Gone', kind: 'expense', archived: true, sort: 2 },
];
const friends = [{ id: 'f1', name: 'Alex Kim', avatar: '', balance: 0, lastActivity: '', status: 'active' }] as Friend[];
const e = (p: Partial<Entry>): Entry => ({
  id: 'e', kind: 'expense', occurredAt: '2026-11-20T10:00:00Z', title: '', amount: 100, currency: 'HKD', fxRate: 1, shares: [], ...p,
});

describe('entryUi', () => {
  it('orders active categories by use, then sort', () => {
    const list = categoriesByUse(categories, [e({ categoryId: 'c2' }), e({ categoryId: 'c2' }), e({ categoryId: 'c1' })], 'expense');
    expect(list.map((c) => c.id)).toEqual(['c2', 'c1']);
  });

  it('never cuts a day in half, so its day total is complete', () => {
    const on = (day: string, id: string) => e({ id, occurredAt: dayToIso(day) });
    const list = [on('2026-11-20', '1'), on('2026-11-19', '2'), on('2026-11-19', '3'), on('2026-11-19', '4'), on('2026-11-18', '5')];
    const ids = (limit: number) => firstWholeDays(list, limit).map((x) => x.id).join('');
    expect(ids(2)).toBe('1234'); // cut mid-day: finish the day
    expect(ids(1)).toBe('1'); // cut between days: nothing extra
    expect(ids(4)).toBe('1234');
    expect(ids(99)).toBe('12345');
    expect(firstWholeDays([], 2)).toEqual([]);
  });

  it('defaults to the newest entry\'s active account, else the first active one', () => {
    expect(lastUsedAccountId(accounts, [e({ accountId: 'a2' }), e({ accountId: 'a1' })])).toBe('a1');
    expect(lastUsedAccountId(accounts, [])).toBe('a1');
  });

  it('splits equally between me and friends', () => {
    expect(splitEqual(90, 2)).toBe(30);
    expect(splitEqual(100, 2)).toBe(33.33);
    expect(splitEqual(100, 0)).toBe(0);
    expect(tooSmallToSplit(0.01, 2)).toBe(true); // same rule as agent_save_entry
    expect(tooSmallToSplit(0.03, 2)).toBe(false);
    expect(tooSmallToSplit(0.01, 0)).toBe(false);
  });

  it('keeps time of day when the day is unchanged, else noon of the new day', () => {
    const orig = '2026-11-20T10:00:00Z';
    expect(dayToIso(localDay(orig), orig)).toBe(orig);
    expect(localDay(dayToIso('2026-01-05'))).toBe('2026-01-05');
  });

  it('shows my share for a split expense and what is owed for a receivable-only one', () => {
    const lookups = { accounts, categories, friends };
    const split = entryView(e({ accountId: 'a1', shares: [{ friendId: 'f1', amount: 40 }] }), lookups);
    expect([split.amount, split.sign]).toEqual([60, '-']);
    expect(split.sub).toContain('total');
    const owed = entryView(e({ shares: [{ friendId: 'f1', amount: 100 }] }), lookups);
    expect([owed.amount, owed.sign, owed.tone]).toEqual([100, '', 'muted']);
    const theirs = entryView(e({ shares: [{ friendId: 'f1', amount: 40 }] }), lookups, 'f1');
    expect([theirs.amount, theirs.sign]).toEqual([40, '']);
    const repaid = entryView(e({ kind: 'settlement', friendId: 'f1', accountId: 'a1' }), lookups, 'f1');
    expect([repaid.sign, repaid.tone]).toEqual(['+', 'in']);
    const paidByFriend = entryView(e({ kind: 'expense', friendId: 'f1', categoryId: 'c1', title: 'Lunch', amount: 120 }), lookups);
    expect([paidByFriend.amount, paidByFriend.sign, paidByFriend.tone]).toEqual([120, '-', 'out']);
    expect(paidByFriend.sub).toBe('Food · Paid by Alex Kim');
    const paidByFriendInDetail = entryView(e({ kind: 'expense', friendId: 'f1', categoryId: 'c1', title: 'Lunch', amount: 120 }), lookups, 'f1');
    expect([paidByFriendInDetail.amount, paidByFriendInDetail.sign, paidByFriendInDetail.tone]).toEqual([120, '-', 'muted']);
    expect(paidByFriendInDetail.sub).toBe('Paid for you · off loan');
  });

  it('does not repeat the category in the subtitle when it is already the title', () => {
    const lookups = { accounts, categories, friends };
    const cat = categories[0];
    expect(entryView(e({ accountId: 'a1', categoryId: cat.id, title: cat.name }), lookups).sub).not.toContain(cat.name);
    expect(entryView(e({ accountId: 'a1', categoryId: cat.id, title: 'Lunch' }), lookups).sub).toContain(cat.name);
  });
});

describe('latestFx', () => {
  const accounts = [
    { id: 'hk', name: 'HSBC', currency: 'HKD', archived: false, sort: 0 },
    { id: 'gb', name: 'Monzo', currency: 'GBP', archived: false, sort: 1 },
  ];
  const topUp = {
    id: 't', kind: 'transfer' as const, occurredAt: '2026-12-02T00:00:00Z', title: '', amount: 10000, currency: 'HKD',
    fxRate: 1, accountId: 'hk', toAccountId: 'gb', toAmount: 985.5, shares: [],
  };

  it('implies a rate from a top-up when nothing is booked in that currency', () => {
    expect(latestFx([topUp], accounts)).toEqual({ HKD: 1, GBP: 10.147133 });
  });

  it('prefers a booked rate, even an older one', () => {
    const coffee = { ...topUp, id: 'c', kind: 'expense' as const, occurredAt: '2026-12-01T00:00:00Z', currency: 'GBP', fxRate: 10, amount: 3, accountId: 'gb', toAccountId: undefined, toAmount: undefined };
    expect(latestFx([topUp, coffee], accounts).GBP).toBe(10);
  });
});

describe('tooSmallToSplit rounding up', () => {
  it('rejects shares that would exceed the total', () => {
    expect(tooSmallToSplit(0.03, 5)).toBe(true); // 0.01 × 5 > 0.03
    expect(tooSmallToSplit(100, 2)).toBe(false);
  });
});

describe('latestFx rounding', () => {
  const accounts = [{ id: 'gb', name: 'Monzo', currency: 'GBP', archived: false, sort: 0 }];
  const entry = { id: 't', kind: 'transfer' as const, occurredAt: '2026-12-02T00:00:00Z', title: '', amount: 1024.04, currency: 'HKD', fxRate: 1, toAccountId: 'gb', toAmount: 128, shares: [] };

  it('rounds ties like Postgres and ignores a rate that rounds to zero', () => {
    expect(latestFx([entry], accounts).GBP).toBe(8.000313);
    expect(latestFx([{ ...entry, amount: 0.01, toAmount: 100000 }], accounts).GBP).toBeUndefined();
  });
});

describe('latestFx unset rates', () => {
  it('skips a foreign entry stored at 1:1', () => {
    const base = { kind: 'expense' as const, occurredAt: '2026-12-02T00:00:00Z', title: '', amount: 10, currency: 'GBP', shares: [] };
    expect(latestFx([{ ...base, id: 'a', fxRate: 1 }, { ...base, id: 'b', fxRate: 10.12 }]).GBP).toBe(10.12);
  });
});

describe('latestFx and subscriptions', () => {
  const own = e({ id: 'own', currency: 'GBP', fxRate: 10, occurredAt: '2026-11-01T10:00:00Z' });
  const posted = e({ id: 'sub', currency: 'GBP', fxRate: 9, subscriptionId: 's1' });
  it('ignores a newer subscription rate when you booked one yourself', () => {
    expect(latestFx([posted, own]).GBP).toBe(10);
    expect(latestFx([posted]).GBP).toBe(9);
  });
  it('prefers a bank-implied rate, even if the posted entry stores a billed amount', () => {
    const gbp: Account = { id: 'g', name: 'Monzo', currency: 'GBP', archived: false, sort: 0 };
    const billed = { ...posted, accountId: 'g', accountAmount: 100 };
    const online = e({ id: 'o', amount: 110, accountId: 'g', accountAmount: 10, occurredAt: '2026-11-01T10:00:00Z' });
    expect(latestFx([billed, online], [gbp]).GBP).toBe(11);
  });
});
