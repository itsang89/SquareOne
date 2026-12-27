import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entry } from '../types';
import { Home } from '../screens/Home';

const sunday = new Date(2026, 11, 27, 23, 50);
const monday = new Date(2026, 11, 28, 9, 0);
const entry = (title: string, at: Date): Entry => ({
  id: title, kind: 'expense', title, occurredAt: at.toISOString(), amount: 10, currency: 'HKD', fxRate: 1, shares: [],
});
const data = {
  friends: [], accounts: [], categories: [], trips: [], activeTripId: null, loading: false, error: null,
  entries: [entry('Monday coffee', new Date(2026, 11, 28, 8, 30)), entry('Sunday dinner', new Date(2026, 11, 27, 19, 0))],
};

vi.mock('../context/AppContext', () => ({
  // First pass on Sunday night, then a data refresh re-renders the same mounted Home on Monday.
  useAppContext: () => {
    const [refreshed, setRefreshed] = useState(false);
    if (refreshed) vi.setSystemTime(monday);
    else setRefreshed(true);
    return data;
  },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../context/SearchContext', () => ({ useSearch: () => ({ openSearch: () => {} }) }));
// Its own useAppContext call would move the clock; only Home's week list is under test.
vi.mock('../components/Home/MonthSummary', () => ({ MonthSummary: () => null }));

describe('Home week list', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(sunday); });
  afterEach(() => { vi.useRealTimers(); });

  it('moves "This week" on when the app stays open past Sunday midnight', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Home)));
    expect(html).toContain('This week');
    expect(html).toContain('Monday coffee');
    expect(html).not.toContain('Sunday dinner');
  });
});
