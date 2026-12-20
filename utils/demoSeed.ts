import type { Account, Category, Entry, Subscription, Trip, User } from '../types';

export const IS_DEMO_MODE = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === '1';

export const DEMO_USER: User = {
  id: 'demo-user-isaac',
  name: 'Isaac (Demo)',
  email: 'isaac@demo.local',
  avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Isaac',
};

const daysAgo = (n: number, hour = 12): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
};

const dayOffset = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export interface DemoSeed {
  friendRows: { id: string; user_id: string; name: string; avatar: string | null }[];
  accounts: Account[];
  categories: Category[];
  trips: Trip[];
  entries: Entry[];
  subscriptions: Subscription[];
  defaultActiveTripId: string;
}

export function buildDemoSeed(): DemoSeed {
  const uid = DEMO_USER.id;
  const exeterId = 'trip-exeter-2027';
  const parisId = 'trip-paris-apr';

  const accounts: Account[] = [
    { id: 'acc-mox', name: 'Mox Credit', currency: 'HKD', archived: false, sort: 0 },
    { id: 'acc-hsbc', name: 'HSBC HK', currency: 'HKD', archived: false, sort: 1 },
    { id: 'acc-oct', name: 'Octopus', currency: 'HKD', archived: false, sort: 2 },
    { id: 'acc-monzo', name: 'Monzo UK', currency: 'GBP', archived: false, sort: 3 },
    { id: 'acc-wise-eur', name: 'Wise EUR', currency: 'EUR', archived: false, sort: 4 },
  ];

  const categories: Category[] = [
    { id: 'cat-food', name: 'Food', kind: 'expense', icon: 'utensils', color: '#FFD23F', archived: false, sort: 0 },
    { id: 'cat-transport', name: 'Transport', kind: 'expense', icon: 'bus', color: '#82B8FF', archived: false, sort: 1 },
    { id: 'cat-groceries', name: 'Groceries', kind: 'expense', icon: 'cart', color: '#62E3A4', archived: false, sort: 2 },
    { id: 'cat-coffee', name: 'Coffee', kind: 'expense', icon: 'cup', color: '#FF9F7A', archived: false, sort: 3 },
    { id: 'cat-travel', name: 'Flights & Setup', kind: 'expense', icon: 'plane', color: '#FFB3D1', archived: false, sort: 4 },
    { id: 'cat-rent', name: 'Housing', kind: 'expense', icon: 'home', color: '#C9B8FF', archived: false, sort: 5 },
    { id: 'cat-shopping', name: 'Shopping', kind: 'expense', icon: 'shirt', color: '#7FDDE0', archived: false, sort: 6 },
    { id: 'cat-salary', name: 'Allowance / Income', kind: 'income', icon: 'banknote', color: '#62E3A4', archived: false, sort: 7 },
  ];

  const trips: Trip[] = [
    {
      id: exeterId,
      name: 'Exeter 2027',
      icon: '🇬🇧',
      startDate: dayOffset(18), // upcoming exchange start date so pre-trip vs in-trip is immediately visible
      endDate: dayOffset(168),
      defaultCurrency: 'GBP',
      budgetHkd: 50000,
      archived: false,
    },
    {
      id: parisId,
      name: 'Paris Apr',
      icon: '🇫🇷',
      startDate: dayOffset(105),
      endDate: dayOffset(110),
      defaultCurrency: 'EUR',
      budgetHkd: 8000,
      archived: false,
    },
  ];

  const friendRows = [
    { id: 'fr-alex', user_id: uid, name: 'Alex Chen', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Alex' },
    { id: 'fr-sam', user_id: uid, name: 'Sam Wong', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Sam' },
  ];

  const rawEntries: Entry[] = [
    // Opening balances via income
    {
      id: 'e-init-hsbc', kind: 'income', occurredAt: daysAgo(35, 9), title: 'Opening balance',
      amount: 65000, currency: 'HKD', fxRate: 1, accountId: 'acc-hsbc', categoryId: 'cat-salary', shares: [],
    },
    {
      id: 'e-init-oct', kind: 'income', occurredAt: daysAgo(35, 9), title: 'Octopus top-up',
      amount: 1200, currency: 'HKD', fxRate: 1, accountId: 'acc-oct', categoryId: 'cat-salary', shares: [],
    },
    // Normal HK spending (untagged -> stays in "Normal HK")
    {
      id: 'e-hk-1', kind: 'expense', occurredAt: daysAgo(0, 13), title: 'TamJai Lunch',
      amount: 58, currency: 'HKD', fxRate: 1, accountId: 'acc-oct', categoryId: 'cat-food', shares: [],
    },
    {
      id: 'e-hk-2', kind: 'expense', occurredAt: daysAgo(1, 19), title: 'Dinner with Alex',
      amount: 420, currency: 'HKD', fxRate: 1, accountId: 'acc-mox', categoryId: 'cat-food',
      shares: [{ friendId: 'fr-alex', amount: 210 }],
    },
    {
      id: 'e-hk-3', kind: 'expense', occurredAt: daysAgo(2, 9), title: 'MTR + Coffee',
      amount: 74.5, currency: 'HKD', fxRate: 1, accountId: 'acc-oct', categoryId: 'cat-coffee', shares: [],
    },
    {
      id: 'e-hk-4', kind: 'expense', occurredAt: daysAgo(5, 18), title: 'Wellcome groceries',
      amount: 245, currency: 'HKD', fxRate: 1, accountId: 'acc-mox', categoryId: 'cat-groceries', shares: [],
    },
    // Pre-trip Exeter expenses (GBP on Mox HKD + HKD flight on HSBC)
    {
      id: 'e-ex-railcard', kind: 'expense', occurredAt: daysAgo(0, 10), title: '16-25 Railcard (1 yr)',
      note: 'Ref 08ZMA0290505488', amount: 35, currency: 'GBP', fxRate: 10.12, accountAmount: 354.2,
      accountId: 'acc-mox', categoryId: 'cat-transport', tripId: exeterId, shares: [],
    },
    {
      id: 'e-ex-eta', kind: 'expense', occurredAt: daysAgo(0, 9), title: 'UK ETA Visa',
      amount: 16, currency: 'GBP', fxRate: 10.12, accountAmount: 161.92,
      accountId: 'acc-mox', categoryId: 'cat-travel', tripId: exeterId, shares: [],
    },
    {
      id: 'e-ex-flight', kind: 'expense', occurredAt: daysAgo(8, 15), title: 'HKG → LHR Flight',
      amount: 5455.8, currency: 'HKD', fxRate: 1, accountId: 'acc-hsbc', categoryId: 'cat-travel', tripId: exeterId, shares: [],
    },
    // Separate side-trip booking (Paris Apr in EUR on Mox HKD)
    {
      id: 'e-paris-eurostar', kind: 'expense', occurredAt: daysAgo(3, 14), title: 'Eurostar London → Paris',
      amount: 118, currency: 'EUR', fxRate: 8.45, accountAmount: 997.1,
      accountId: 'acc-mox', categoryId: 'cat-transport', tripId: parisId, shares: [],
    },
    // Cross-currency transfer: HSBC HKD -> Monzo GBP
    {
      id: 'e-fx-xfer', kind: 'transfer', occurredAt: daysAgo(1, 16), title: 'Top up UK spending',
      amount: 10000, currency: 'HKD', fxRate: 1, toAmount: 985.5,
      accountId: 'acc-hsbc', toAccountId: 'acc-monzo', shares: [],
    },
    // Normal HK same-currency transfer: HSBC HKD -> Octopus HKD
    {
      id: 'e-hk-xfer', kind: 'transfer', occurredAt: daysAgo(4, 11), title: 'Octopus AAVS',
      amount: 500, currency: 'HKD', fxRate: 1,
      accountId: 'acc-hsbc', toAccountId: 'acc-oct', shares: [],
    },
    // Direct GBP debit spend on Monzo GBP (same currency -> no accountAmount needed!)
    {
      id: 'e-ex-bedding', kind: 'expense', occurredAt: daysAgo(1, 17), title: 'UniKitOut Bedding Pack',
      amount: 65, currency: 'GBP', fxRate: 10.12,
      accountId: 'acc-monzo', categoryId: 'cat-shopping', tripId: exeterId, shares: [],
    },
  ];
  const entries = [...rawEntries].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  return {
    friendRows,
    accounts,
    categories,
    trips,
    entries,
    subscriptions: [
      { id: 'sub-phone', kind: 'expense', title: 'Giffgaff SIM', amount: 10, currency: 'GBP', fxRate: 10.12,
        categoryId: 'cat-shopping', accountId: 'acc-monzo', cadence: 'monthly', nextDate: dayOffset(20), active: true },
    ],
    defaultActiveTripId: exeterId,
  };
}
