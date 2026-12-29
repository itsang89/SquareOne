import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DayGroups } from '../components/DayGroups';

vi.mock('../components/EntryRow', () => ({ EntryRow: () => null }));
vi.mock('../hooks/useAnimations', () => ({
  useAnimations: () => {
    // Re-render the same group across midnight without a focus event or new entries.
    const [nextDay, setNextDay] = useState(false);
    if (nextDay) vi.setSystemTime(new Date(2027, 2, 29, 0, 1));
    else setNextDay(true);
    return { prefersReducedMotion: true };
  },
}));

it('relabels the previous day in the open ledger at midnight', () => {
  vi.useFakeTimers({ now: new Date(2027, 2, 28, 23, 59) });
  try {
    const html = renderToStaticMarkup(createElement(DayGroups, {
      entries: [{ id: 'e', kind: 'expense', title: '', amount: 1, currency: 'GBP', fxRate: 10, shares: [], occurredAt: new Date().toISOString() }],
      lookups: { accounts: [], categories: [], friends: [], trips: [] },
    }));
    expect(html).toContain('aria-label="Yesterday"');
  } finally {
    vi.useRealTimers();
  }
});
