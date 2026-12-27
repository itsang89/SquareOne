import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Entry } from '../types';
import { Trips } from '../screens/Trips';

const dinner: Entry = {
  id: 'e1', kind: 'expense', title: 'Dinner', occurredAt: '2026-12-20T12:00:00Z', amount: 300, currency: 'HKD', fxRate: 1,
  tripId: 't1', shares: [{ friendId: 'f1', amount: 200 }],
};
const ticket: Entry = { ...dinner, id: 'e2', title: 'Ticket for Bob', amount: 90, shares: [{ friendId: 'f1', amount: 90 }] };
vi.mock('../context/AppContext', () => ({
  useAppContext: () => ({
    trips: [{ id: 't1', name: 'Tokyo', defaultCurrency: 'JPY', archived: false }], entries: [dinner, ticket],
    friends: [], accounts: [], categories: [], activeTripId: null, loading: false, error: null,
  }),
}));
vi.mock('../components/ToastContext', () => ({ useToast: () => ({}) }));

it('Trips lists my share of a split expense, not the full bill', () => {
  const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/trips?id=t1'] }, createElement(Trips)));
  expect(html).toContain('-HK$100.00');
  expect(html).toContain('total HK$300.00');
  expect(html).not.toContain('-HK$300.00');
  // Costs me nothing: shown as what friends owe, not as my spending.
  expect(html).toContain('all owed by friends');
  expect(html).not.toContain('-HK$90.00');
});
