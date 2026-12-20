export interface User {
  id: string;
  name: string;
  email: string;
  avatar: string;
}

export type FriendStatus = 'settled' | 'active';

export interface Friend {
  id: string; // UUID
  user_id?: string; // UUID
  name: string;
  avatar: string;
  balance: number; // Positive = they owe you, Negative = you owe them
  lastActivity: string;
  status: FriendStatus;
}

export type EntryKind = 'expense' | 'income' | 'transfer' | 'settlement';
export type CategoryKind = 'expense' | 'income';
export type Cadence = 'weekly' | 'monthly' | 'yearly';

export interface Account {
  id: string;
  name: string;
  currency: string;
  archived: boolean;
  sort: number;
}

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  icon?: string;
  color?: string;
  archived: boolean;
  sort: number;
}

export interface Trip {
  id: string;
  name: string;
  icon?: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  defaultCurrency: string;
  budgetHkd?: number;
  archived: boolean;
}

export type TripInput = Pick<Trip, 'name'> &
  Partial<Omit<Trip, 'id' | 'name'>>;

/** Scope filter for Home / Ledger / Charts: normal (no trip), all entries, all trips, or one trip ID. */
export type SpendScope = 'normal' | 'all' | 'trips' | string;

/** A friend's share of an expense: they owe me this much. */
export interface EntryShare {
  friendId: string;
  amount: number;
}

/** One money event. `amount` is the full total in `currency`; `fxRate` converts it to HKD. */
export interface Entry {
  id: string;
  kind: EntryKind;
  occurredAt: string; // ISO timestamp
  title: string;
  note?: string;
  amount: number; // > 0
  currency: string;
  fxRate: number;
  /** Exact amount deducted/credited in account's currency when `currency !== account.currency`. */
  accountAmount?: number;
  /** Exact amount credited to `toAccountId` in its currency for cross-currency transfers. */
  toAmount?: number;
  accountId?: string;
  toAccountId?: string; // transfer only
  categoryId?: string;
  friendId?: string; // settlement or friend-paid expense
  tripId?: string;
  subscriptionId?: string;
  requestId?: string;
  shares: EntryShare[]; // expense only
  pending?: boolean; // saved offline, not yet on the server
}

/** Fields the caller supplies; defaults: currency HKD, fxRate 1, occurredAt now, shares []. */
export type EntryInput = Pick<Entry, 'kind' | 'amount'> &
  Partial<Omit<Entry, 'kind' | 'amount' | 'id'>> & { id?: string };

export interface Subscription {
  id: string;
  kind: 'expense' | 'income';
  title: string;
  amount: number;
  currency: string;
  fxRate: number;
  categoryId?: string;
  accountId?: string;
  cadence: Cadence;
  nextDate: string; // YYYY-MM-DD
  active: boolean;
}

export type SubscriptionInput = Omit<Subscription, 'id' | 'fxRate' | 'currency' | 'active'> &
  Partial<Pick<Subscription, 'id' | 'fxRate' | 'currency' | 'active'>>;

export interface ExpenseChartData {
  name: string;
  value: number;
  color: string;
  [key: string]: unknown;
}
