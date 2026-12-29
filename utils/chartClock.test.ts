import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { Charts } from '../screens/Charts';
import { refreshTimezoneCaches } from './calculations';

const data = {
  accounts: [], categories: [], trips: [],
  entries: [{ kind: 'expense', amount: 1, fxRate: 1, shares: [], occurredAt: '2027-01-31T20:00:00Z' }],
};
let resume: () => void;
vi.mock('../context/AppContext', () => ({
  useAppContext: () => {
    const [resumed, setResumed] = useState(false);
    if (resumed) resume();
    else setResumed(true);
    return data;
  },
}));
vi.mock('../components/Charts/CategoryBreakdown', () => ({
  CategoryBreakdown: ({ rows }: { rows: unknown[] }) => `categories=${rows.length}`,
}));
vi.mock('../components/Charts/NetWorthChart', () => ({
  NetWorthChart: ({ points }: { points: unknown[] }) => `points=${points.length}`,
}));

const zone = process.env.TZ;
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  refreshTimezoneCaches();
});
const render = (url: string) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(Charts)));

it('drops a January London expense from February after leaving Hong Kong on the same local day', () => {
  process.env.TZ = 'Asia/Hong_Kong';
  refreshTimezoneCaches();
  vi.useFakeTimers({ now: new Date('2027-02-03T10:00:00Z') });
  resume = () => { process.env.TZ = 'Europe/London'; refreshTimezoneCaches(); };
  expect(render('/charts')).toContain('categories=0');
});

it('adds the new net worth day after midnight without new entries', () => {
  vi.useFakeTimers({ now: new Date(2027, 2, 28, 23, 59) });
  resume = () => vi.setSystemTime(new Date(2027, 2, 29, 0, 1));
  expect(render('/charts?tab=networth')).toContain('points=30'); // opening plus 29 days
});
