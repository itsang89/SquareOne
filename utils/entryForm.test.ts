import { describe, expect, it } from 'vitest';
import type { Entry } from '../types';
import { offsetAmount, recentEntryTemplates, settlementAmount } from './entryForm';
import { boundText, knownRate, subscriptionCurrency } from './entryForm';

const entry = (id: string, data: Partial<Entry> = {}): Entry => ({
  id, kind: 'expense', occurredAt: '2026-11-21', title: 'Lunch', amount: 50,
  categoryId: 'food', currency: 'HKD', fxRate: 1, shares: [], ...data,
});

describe('settlementAmount', () => {
  it('converts and rounds a balance into the entry currency', () => {
    expect(settlementAmount(100, 7.8)).toBe(12.82);
    expect(settlementAmount(100, 1)).toBe(100);
    expect(settlementAmount(100, 0)).toBe(0);
  });

  it('chooses a cent amount that never overpays the rounded HKD balance', () => {
    expect(settlementAmount(1, 7.8)).toBe(0.12);
    expect(offsetAmount(settlementAmount(1, 7.8), 7.8)).toBe(0.94);
    expect(settlementAmount(0.04, 7.8)).toBe(0);
    expect(settlementAmount(1, 1.005)).toBe(0.99);
    expect(settlementAmount(-1, 7.8)).toBe(0);
    expect(settlementAmount(0.01 + 0.06, 1)).toBe(0.07); // editing a repayment re-adds it as a float
  });
});

describe('offsetAmount', () => {
  it('preserves the HKD value when removing a foreign account', () => {
    expect(offsetAmount(12.82, 7.8)).toBe(100);
    expect(offsetAmount(100, 1)).toBe(100);
  });
});

describe('recentEntryTemplates', () => {
  it('keeps up to three distinct title, category and amount combinations, newest first', () => {
    const entries = [
      entry('1'), entry('2', { note: 'Different note' }), entry('3', { categoryId: 'travel' }),
      entry('4', { amount: 60 }), entry('5', { title: 'Dinner' }),
    ];
    expect(recentEntryTemplates(entries, 3).map((item) => item.id)).toEqual(['1', '3', '4']);
    expect(recentEntryTemplates(entries.slice(0, 2))).toEqual([entries[0]]);
    expect(recentEntryTemplates([])).toEqual([]);
  });
});

describe('boundText', () => {
  it('applies only to the amount it was typed or saved against', () => {
    const billed = { text: '354.20', amount: 35 };
    expect(boundText(billed, 35)).toBe('354.20');
    expect(boundText(billed, 40)).toBeUndefined();
    expect(boundText(billed, 0)).toBe('354.20'); // expression still being typed
    expect(boundText({ text: '98.55', amount: 0 }, 1000)).toBe('98.55'); // typed before the amount
  });
});

describe('subscriptionCurrency', () => {
  it('follows the account, keeps the chosen currency without one', () => {
    expect(subscriptionCurrency({ currency: 'GBP' }, 'HKD')).toBe('GBP');
    expect(subscriptionCurrency(undefined, 'GBP')).toBe('GBP');
    expect(subscriptionCurrency()).toBe('HKD');
  });
});

describe('knownRate', () => {
  it('skips an unset 1:1 rate', () => {
    expect(knownRate(1, 10.12)).toBe(10.12);
    expect(knownRate(undefined, 1)).toBeUndefined();
    expect(knownRate(0, -2)).toBeUndefined();
  });
});
