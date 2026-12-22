import type { Account, Category, CategoryKind, Entry, EntryKind, Friend, Trip } from '../types';
import { exactRate, friendDeltas, localDay, round2, sharesTotal } from './calculations';
import { formatCurrency } from './formatters';

export const KIND_LABEL: Record<EntryKind, string> = {
  expense: 'Expense', income: 'Income', transfer: 'Transfer', settlement: 'Settle up',
};

export const CATEGORY_COLORS = ['#FF99C8', '#FFDE59', '#5CE1E6', '#C3F53C', '#C3B1E1', '#FF914D', '#FF4D4D', '#26C485'];
export const CATEGORY_EMOJI = ['🍜', '🚇', '🛒', '🏠', '🎬', '💊', '🎁', '👕', '☕', '📱', '💼', '💰', '✈️', '🎮', '📚', '🐶'];
export const NO_COLOR = '#E5E7EB';

/** Active (or all) categories of a kind, most-used first. */
export function categoriesByUse(categories: Category[], entries: Entry[], kind: CategoryKind, withArchived = false): Category[] {
  const uses = new Map<string, number>();
  for (const e of entries) if (e.categoryId) uses.set(e.categoryId, (uses.get(e.categoryId) ?? 0) + 1);
  return categories
    .filter((c) => c.kind === kind && (withArchived || !c.archived))
    .sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.sort - b.sort || a.name.localeCompare(b.name));
}

/** Account of the newest entry that still points at an active account (entries are newest first). */
export function lastUsedAccountId(accounts: Account[], entries: Entry[]): string | undefined {
  const live = new Set(accounts.filter((a) => !a.archived).map((a) => a.id));
  for (const e of entries) {
    const id = [e.accountId, e.toAccountId].find((x) => x && live.has(x));
    if (id && e.accountId === id) return id;
  }
  return accounts.find((a) => !a.archived)?.id;
}

/**
 * Latest fx rate to HKD per currency, from newest entries. A currency nothing was booked in yet (e.g. only an
 * HKD → GBP top-up) falls back to the newest rate implied by the bank amounts, then to a posted subscription's.
 * Mirrors agent_fx_rate in SQL.
 */
export function latestFx(entries: Entry[], accounts: Account[] = []): Record<string, number> {
  const fx: Record<string, number> = {};
  const book = (e: Entry) => {
    // A foreign rate of 1 is an unset one (old recurring rules posted that way), never a booked rate.
    if (!(e.currency in fx) && (e.currency === 'HKD' || e.fxRate !== 1)) fx[e.currency] = e.fxRate;
  };
  for (const e of entries) if (!e.subscriptionId) book(e);
  const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
  for (const e of entries) {
    for (const [id, amount] of [[e.accountId, e.accountAmount], [e.toAccountId, e.toAmount]] as const) {
      const c = id ? currencyOf.get(id) : undefined;
      if (!c || c === 'HKD' || c === e.currency || !amount || c in fx) continue;
      const rate = exactRate(e.amount, e.fxRate, amount);
      if (rate > 0) fx[c] = rate;
    }
  }
  // Last resort: a posted subscription carries the rate saved on its rule, which may be old.
  for (const e of entries) book(e);
  return fx;
}

/**
 * Split `total` equally between me and `n` friends. Friends get rounded shares; I absorb the remainder.
 * Same rule as the agent API (agent_save_entry): a share that rounds to 0 means "too small to split".
 */
export function splitEqual(total: number, n: number): number {
  return n > 0 ? round2(total / (n + 1)) : 0;
}

/** Shares round to 0, or rounding up makes them exceed the total (e.g. 0.03 between me and 5). */
export const tooSmallToSplit = (total: number, n: number): boolean =>
  n > 0 && total > 0 && (splitEqual(total, n) <= 0 || round2(splitEqual(total, n) * n) > total);

/** Local YYYY-MM-DD → ISO timestamp. Keeps the original time-of-day when the day is unchanged; else noon. */
export function dayToIso(day: string, original?: string): string {
  const base = original ?? new Date().toISOString();
  return day === localDay(base) ? base : new Date(`${day}T12:00:00`).toISOString();
}

export const dayLabel = (day: string): string => {
  const d = new Date(`${day}T12:00:00`);
  const today = localDay(new Date().toISOString());
  if (day === today) return 'Today';
  if (day === localDay(new Date(Date.now() - 864e5).toISOString())) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
};

export interface Lookups {
  categories: Category[];
  accounts: Account[];
  friends: Friend[];
  trips?: Trip[];
}

export interface EntryView {
  cat?: Category;
  trip?: Trip;
  kind: EntryKind;
  title: string;
  sub: string;
  amount: number;
  currency: string;
  /** Secondary amount shown beneath primary (e.g. HKD billed on Mox, or GBP received on cross-currency transfer). */
  secondary?: string;
  sign: '+' | '-' | '';
  tone: 'in' | 'out' | 'muted';
}

/** How one entry reads in a list. `forFriend` shows it from that friend's side (what they owe / repaid). */
export function entryView(e: Entry, { categories, accounts, friends, trips = [] }: Lookups, forFriend?: string): EntryView {
  const cat = categories.find((c) => c.id === e.categoryId);
  const trip = e.tripId ? trips.find((t) => t.id === e.tripId) : undefined;
  const acctObj = (id?: string) => accounts.find((a) => a.id === id);
  const acc = (id?: string) => acctObj(id)?.name;
  const fname = (id?: string) => friends.find((f) => f.id === id)?.name ?? 'Friend';
  const base = { currency: e.currency, cat, trip, kind: e.kind };
  const fromAcct = acctObj(e.accountId);
  const toAcct = acctObj(e.toAccountId);
  const billedSecondary = e.accountAmount && fromAcct && fromAcct.currency !== e.currency
    ? formatCurrency(e.accountAmount, fromAcct.currency)
    : undefined;

  if (forFriend) {
    const delta = friendDeltas(e).find(([id]) => id === forFriend)?.[1] ?? 0;
    if (e.kind === 'expense' && e.friendId === forFriend) {
      return {
        ...base,
        title: e.title || cat?.name || KIND_LABEL[e.kind],
        sub: 'Paid for you · off loan',
        currency: 'HKD',
        amount: Math.abs(delta),
        sign: '-',
        tone: 'muted',
      };
    }
    // Money in is "+" (a repayment, same as Ledger); a share they owe me is not money moved, so no sign.
    const repay = e.kind === 'settlement';
    const sign = repay && e.accountId ? '+' : '';
    return {
      ...base, title: e.title || cat?.name || KIND_LABEL[e.kind],
      sub: e.kind === 'settlement' ? (acc(e.accountId) ?? 'Offset') : `of ${formatCurrency(e.amount, e.currency)}${acc(e.accountId) ? ` · ${acc(e.accountId)}` : ''}`,
      currency: 'HKD', amount: Math.abs(delta), sign, tone: repay ? (e.accountId ? 'in' : 'muted') : 'out',
    };
  }

  switch (e.kind) {
    case 'income':
      return { ...base, title: e.title || cat?.name || 'Income',
        sub: [e.title && e.title !== cat?.name && cat?.name, acc(e.accountId)].filter(Boolean).join(' · '),
        amount: e.amount, secondary: billedSecondary, sign: '+', tone: 'in' };
    case 'transfer':
      return {
        ...base, title: e.title || 'Transfer',
        sub: `${acc(e.accountId) ?? '?'} → ${acc(e.toAccountId) ?? '?'}`,
        amount: e.amount,
        secondary: e.toAmount && toAcct && toAcct.currency !== e.currency ? `→ ${formatCurrency(e.toAmount, toAcct.currency)}` : undefined,
        sign: '', tone: 'muted',
      };
    case 'settlement':
      return { ...base, title: e.title || `${fname(e.friendId)} repaid`,
        sub: `${fname(e.friendId)} · ${acc(e.accountId) ?? 'offset, no money moved'}`,
        amount: e.amount, secondary: billedSecondary, sign: e.accountId ? '+' : '', tone: e.accountId ? 'in' : 'muted' };
    default: {
      const split = e.shares.length > 0;
      const mine = round2(e.amount - sharesTotal(e));
      const source = e.friendId ? `Paid by ${fname(e.friendId)}` : acc(e.accountId);
      return {
        ...base, title: e.title || cat?.name || 'Expense',
        // Category only when the title isn't already the category name.
        sub: [e.title && e.title !== cat?.name && cat?.name, source, split && mine > 0 && `total ${formatCurrency(e.amount, e.currency)}`].filter(Boolean).join(' · '),
        // Receivable-only entries cost me nothing: show what's owed instead.
        amount: mine > 0 || !split ? mine : sharesTotal(e),
        secondary: billedSecondary,
        sign: mine > 0 || !split ? '-' : '', tone: mine > 0 || !split ? 'out' : 'muted',
      };
    }
  }
}
