import { expect, it } from 'vitest';
import type { Account, Category, Entry, Subscription } from '../types';
import { budgetStatus, parseBudget, readBudgets } from './categoryBudget';
import { presetAvailable, readPresets, samePresetName } from './expensePresets';
import { tripSummary } from './tripSummary';

const at = (day: string) => new Date(day + 'T12:00:00').toISOString();
const expense = (overrides: Partial<Entry> = {}): Entry => ({
  id: 'entry', title: 'Lunch', kind: 'expense', categoryId: 'meals', accountId: 'wise',
  occurredAt: at('2027-01-11'), currency: 'GBP', amount: 20, fxRate: 10, shares: [], ...overrides,
});

it('values inclusive trip expenses at their individual booked rates and excludes other currencies and transfers', () => {
  const entries = [
    expense({ shares: [{ friendId: 'friend', amount: 8 }] }),
    expense({ id: 'end', occurredAt: at('2027-01-12'), fxRate: 11, amount: 8, categoryId: 'ride' }),
    expense({ occurredAt: at('2027-01-10') }),
    expense({ accountId: 'cash' }),
    expense({ currency: 'EUR' }),
    expense({ kind: 'transfer' }),
  ];
  const filters = { start: '2027-01-11', end: '2027-01-12', currency: 'GBP', wallets: ['wise'], categories: [] };
  const result = tripSummary(entries, filters);
  expect(result).toMatchObject({ spend: 20, booked: 208, days: 2, daily: 10 });
  expect(result?.top.map((row) => row.categoryId)).toEqual(['meals', 'ride']);
  expect(tripSummary(entries, { ...filters, categories: ['ride'] })?.booked).toBe(88);
  expect(tripSummary(entries, { ...filters, currency: 'EUR' })?.spend).toBe(20);
  expect(tripSummary(entries, { ...filters, end: '' })).toBeNull();
  expect(tripSummary(entries, { ...filters, end: '2027-01-10' })).toBeNull();
  expect(tripSummary(entries, { ...filters, end: '2027-02-29' })).toBeNull();
  expect(tripSummary(entries, { ...filters, end: '10000-01-01' })).toBeNull();
});

it('projects split-adjusted spending without extrapolating posted recurring bills or counting them twice', () => {
  const rules: Subscription[] = [{
    id: 'weekly', title: 'Meal box', categoryId: 'meals', kind: 'expense', active: true,
    amount: 5, currency: 'GBP', fxRate: 11, cadence: 'weekly', nextDate: '2027-02-01',
  }];
  const entries = [
    expense({ occurredAt: at('2027-02-05'), shares: [{ friendId: 'friend', amount: 6 }] }),
    expense({ occurredAt: at('2027-02-01'), amount: 5, fxRate: 11, subscriptionId: 'weekly' }),
    expense({ occurredAt: at('2027-01-31') }),
  ];
  expect(budgetStatus(entries, [...rules,
    { ...rules[0], id: 'inactive', active: false },
    { ...rules[0], id: 'income', kind: 'income' },
  ], '2027-02-14').get('meals')).toEqual({ spent: 195, due: 165, projected: 500 });
  const futureLunch = expense({ occurredAt: at('2027-02-25'), amount: 20 });
  expect(budgetStatus([...entries, futureLunch], rules, '2027-02-14').get('meals')?.projected).toBe(560);
});

it('honours subscription anchors across a short month and counts only selected-month occurrences', () => {
  const rule: Subscription = {
    id: 'rent', title: 'Rent', categoryId: 'rent', kind: 'expense', active: true,
    amount: 100, currency: 'HKD', fxRate: 1, cadence: 'monthly', nextDate: '2027-02-28', anchorDay: 31,
  };
  expect(budgetStatus([], [rule], '2027-03-10').get('rent')?.due).toBe(100);
  const postedEarly = expense({ occurredAt: at('2027-03-31'), categoryId: 'rent', subscriptionId: 'rent', amount: 10 });
  expect(budgetStatus([postedEarly], [rule], '2027-03-10').get('rent')).toEqual({ spent: 0, due: 0, projected: 100 });
  expect(parseBudget('220.50')).toBe(220.5);
  expect(parseBudget('-220')).toBeNaN();
  expect(parseBudget('1.234')).toBeNaN();
  expect(readBudgets({ rent: 120, meals: '4', ride: -1 })).toEqual({ rent: 120 });
});

it('rounds a half-cent FX conversion identically before and after a bill posts', () => {
  const rule: Subscription = {
    id: 'bill', title: 'Bill', categoryId: 'meals', kind: 'expense', active: true,
    amount: 0.2, currency: 'GBP', fxRate: 10.675, cadence: 'monthly', nextDate: '2027-01-11',
  };
  const posted = expense({ amount: 0.2, fxRate: rule.fxRate, subscriptionId: rule.id });
  expect(budgetStatus([], [rule], '2027-01-11').get('meals')).toEqual({ spent: 0, due: 2.14, projected: 2.14 });
  expect(budgetStatus([posted], [rule], '2027-01-11').get('meals')).toEqual({ spent: 2.14, due: 0, projected: 2.14 });
  expect(tripSummary([posted], {
    start: '2027-01-11', end: '2027-01-11', currency: 'GBP', wallets: [], categories: [],
  })?.booked).toBe(2.14);
});

it('restores valid presets and disables them when the wallet or category can no longer be reused', () => {
  const item = { title: 'Campus lunch', amount: 8.5, currency: 'GBP', accountId: 'wise', categoryId: 'meals' };
  const account: Account = { id: 'wise', name: 'Wise GBP', currency: 'GBP', archived: false, sort: 0 };
  const category: Category = { id: 'meals', name: 'Meals', kind: 'expense', archived: false, sort: 0 };
  expect(readPresets([item, null, { ...item, amount: -1 }, { ...item, title: ' ' }])).toEqual([item]);
  expect(presetAvailable(item, [account], [category])).toBe(true);
  expect(presetAvailable(item, [{ ...account, currency: 'HKD' }], [category])).toBe(false);
  expect(presetAvailable(item, [account], [{ ...category, archived: true }])).toBe(false);
  expect(samePresetName(item.title, ' CAMPUS LUNCH ')).toBe(true);
});

it('averages an in-progress trip over the days elapsed so far', () => {
  const filters = { start: '2027-01-11', end: '2027-06-11', currency: 'GBP', wallets: [], categories: [] };
  const entries = [expense(), expense({ id: 'b', occurredAt: at('2027-01-20') })];
  expect(tripSummary(entries, filters, '2027-01-20')).toMatchObject({ spend: 40, days: 152, elapsed: 10, daily: 4 });
  expect(tripSummary(entries, filters, '2027-07-01')).toMatchObject({ elapsed: 152, daily: 0.26 });
  expect(tripSummary(entries, filters, '2026-12-10')).toMatchObject({ elapsed: 152, daily: 0.26 });
});
