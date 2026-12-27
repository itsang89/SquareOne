import type { Account, Category, CategoryKind, Entry } from '../types';

/**
 * Pure functions over the entries model. Conventions:
 * - Entries are always paid by me. An expense's `amount` is the full total.
 * - Friend balance = sum of their shares − their settlements, in HKD (× fxRate per entry). Positive = they owe me.
 * - "My expense" = (amount − sum(shares)) × fxRate, in HKD. Income = amount × fxRate.
 * - Account balances are in the account's own currency (raw `amount`, no fx).
 * - Day/month bucketing uses the device's local time.
 */

/** Round to cents, halves away from zero (like Postgres numeric). toPrecision drops float noise: 0.2 × 10.675 → 2.14. */
export const round2 = (n: number): number =>
  (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toPrecision(15)))) / 100 + 0;

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const DATE_CACHE_MAX = 20_000;
const isoTimeCache = new Map<string, number>();
const localDayCache = new Map<string, string>();
let cachedTzKey = '';
let tzRevision = 0;
let shortMonthDayFmt: Intl.DateTimeFormat | null = null;
const tzListeners = new Set<() => void>();

/** Monotonic counter incremented whenever `refreshTimezoneCaches()` detects a timezone change. */
export function getTimezoneRevision(): number {
  return tzRevision;
}

function currentTimezoneKey(): string {
  try {
    return `${Intl.DateTimeFormat().resolvedOptions().timeZone}|${new Date().getTimezoneOffset()}`;
  } catch {
    return String(new Date().getTimezoneOffset());
  }
}

/** Subscribe to timezone changes detected by `refreshTimezoneCaches()`. */
export function onTimezoneChange(cb: () => void): () => void {
  tzListeners.add(cb);
  return () => { tzListeners.delete(cb); };
}

/**
 * Check device timezone once (e.g. on visibility resume or focus) and clear timezone-dependent
 * caches & formatters only when the timezone actually changed. Never called per-entry in hot loops.
 */
export function refreshTimezoneCaches(): boolean {
  const tz = currentTimezoneKey();
  if (tz === cachedTzKey) return false;
  cachedTzKey = tz;
  tzRevision++;
  localDayCache.clear();
  shortMonthDayFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  for (const cb of tzListeners) cb();
  return true;
}

// Initialize once at module load.
refreshTimezoneCaches();

/** Cached epoch ms for an ISO timestamp string (UTC epoch is timezone-independent). */
export const parseIsoTime = (iso: string): number => {
  let t = isoTimeCache.get(iso);
  if (t === undefined) {
    t = Date.parse(iso);
    if (isoTimeCache.size >= DATE_CACHE_MAX) isoTimeCache.clear();
    isoTimeCache.set(iso, t);
  }
  return t;
};

export const localDay = (iso: string): string => {
  let day = localDayCache.get(iso);
  if (day === undefined) {
    const d = new Date(parseIsoTime(iso));
    day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (localDayCache.size >= DATE_CACHE_MAX) localDayCache.clear();
    localDayCache.set(iso, day);
  }
  return day;
};
/** The calendar day before a local YYYY-MM-DD. Not "minus 24 h": days are 23 or 25 h long when clocks change. */
export const previousDay = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d - 1, 12).toISOString());
};
export const localMonth = (iso: string): string => localDay(iso).slice(0, 7);

/** amount × fxRate ÷ per, to 6 decimals in integers, so ties round like Postgres: 1024.04 / 128 → 8.000313. */
export function exactRate(amount: number, fxRate: number, per: number): number {
  const n = BigInt(Math.round(amount * 100)) * BigInt(Math.round(fxRate * 1e6));
  const d = BigInt(Math.round(per * 100));
  return n > 0 && d > 0 ? Number((n * BigInt(2) + d) / (d * BigInt(2))) / 1e6 : 0;
}

/** Half-open time range [from, to). */
export interface DateRange {
  from: Date;
  to: Date;
}
/** `month` is 0-based (JS convention). */
export const monthRange = (year: number, month: number): DateRange => ({
  from: new Date(year, month, 1),
  to: new Date(year, month + 1, 1),
});
export const yearRange = (year: number): DateRange => ({ from: new Date(year, 0, 1), to: new Date(year + 1, 0, 1) });
/** Monday-start local week; `offset` 0 = this week, -1 = last week. */
export const weekRange = (offset = 0, now = new Date()): DateRange => {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return { from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7) };
};

const inBounds = (e: Entry, fromMs: number, toMs: number): boolean => {
  const t = parseIsoTime(e.occurredAt);
  return Number.isFinite(t) && t >= fromMs && t < toMs;
};

// ---------------------------------------------------------------------------
// Per-entry
// ---------------------------------------------------------------------------

export const sharesTotal = (e: Entry): number => round2(e.shares.reduce((s, x) => s + x.amount, 0));

/** My own cost of an expense, in the entry's currency. 0 for non-expenses. */
export const myShare = (e: Entry): number => (e.kind === 'expense' ? round2(e.amount - sharesTotal(e)) : 0);

/** My own cost of an expense in HKD (what stats show). 0 for non-expenses. */
export const myExpense = (e: Entry): number => round2(myShare(e) * e.fxRate);

/** Income in HKD. 0 for non-income. */
export const incomeAmount = (e: Entry): number => (e.kind === 'income' ? round2(e.amount * e.fxRate) : 0);

/** Account movements an entry causes: [accountId, signed delta in account currency]. */
export function accountDeltas(e: Entry): [string, number][] {
  const out: [string, number][] = [];
  const acctAmt = e.accountAmount ?? e.amount;
  switch (e.kind) {
    case 'expense':
      if (e.accountId) out.push([e.accountId, -acctAmt]);
      break;
    case 'income':
    case 'settlement':
      if (e.accountId) out.push([e.accountId, acctAmt]);
      break;
    case 'transfer':
      if (e.accountId) out.push([e.accountId, -e.amount]);
      if (e.toAccountId) out.push([e.toAccountId, e.toAmount ?? e.amount]);
      break;
  }
  return out;
}

/** Friend balance movements an entry causes: [friendId, signed delta in HKD (amount × fxRate, rounded per share)]. */
export function friendDeltas(e: Entry): [string, number][] {
  if (e.kind === 'expense') {
    if (e.friendId) return [[e.friendId, -round2(e.amount * e.fxRate)]];
    return e.shares.map((s) => [s.friendId, round2(s.amount * e.fxRate)]);
  }
  if (e.kind === 'settlement' && e.friendId) return [[e.friendId, -round2(e.amount * e.fxRate)]];
  return [];
}

// ---------------------------------------------------------------------------
// Friends
// ---------------------------------------------------------------------------

export function friendBalancesMap(entries: Entry[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) for (const [id, d] of friendDeltas(e)) m.set(id, (m.get(id) ?? 0) + d);
  for (const [id, v] of m) m.set(id, round2(v));
  return m;
}

export const friendBalance = (friendId: string, entries: Entry[]): number =>
  friendBalancesMap(entries).get(friendId) ?? 0;

/** Sum of balances friends owe me (positive balances only). */
export function totalOwed(entries: Entry[]): number {
  let t = 0;
  for (const v of friendBalancesMap(entries).values()) if (v > 0) t += v;
  return round2(t);
}

/** Sum of overpayments: friends whose balance is negative (they paid more than they owed). */
export function totalOwing(entries: Entry[]): number {
  let t = 0;
  for (const v of friendBalancesMap(entries).values()) if (v < 0) t -= v;
  return round2(t);
}

// Local calendar date as a UTC day number, so every day is exactly 24 h (no DST).
const localDayNumber = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;

/** Calendar days of `range` that have started by `now` (today counts). Below 1 when the range is in the future. */
export const elapsedDays = (range: DateRange, now = new Date()): number =>
  localDayNumber(new Date(Math.min(now.getTime(), range.to.getTime() - 1))) - localDayNumber(range.from) + 1;

export function formatLastActivity(maxMs: number | null | undefined, now: Date | number = new Date()): string {
  if (maxMs === undefined) return 'Never';
  if (maxMs === null) return 'Upcoming';
  if (!Number.isFinite(maxMs)) return 'Never';
  const nowDate = typeof now === 'number' ? new Date(now) : now;
  const diffDays = localDayNumber(nowDate) - localDayNumber(new Date(maxMs));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 30) {
    const weeks = Math.floor(diffDays / 7);
    return `${weeks} week${weeks > 1 ? 's' : ''} ago`;
  }
  return shortMonthDayFmt!.format(new Date(maxMs));
}

/** Single-pass O(N) map of friendId -> latest past entry timestamp (ms), or null if only future entries exist. */
export function friendLastActivityMsMap(entries: Entry[], now = new Date()): Map<string, number | null> {
  const latest = new Map<string, number | null>();
  const todayNum = localDayNumber(now);
  const record = (friendId: string, t: number, isPast: boolean) => {
    const prev = latest.get(friendId);
    if (isPast) {
      if (prev === undefined || prev === null || t > prev) latest.set(friendId, t);
    } else if (prev === undefined) {
      latest.set(friendId, null);
    }
  };
  for (const e of entries) {
    const t = parseIsoTime(e.occurredAt);
    if (!Number.isFinite(t)) continue;
    const isPast = localDayNumber(new Date(t)) <= todayNum;
    if (e.friendId) record(e.friendId, t, isPast);
    for (const s of e.shares) record(s.friendId, t, isPast);
  }
  return latest;
}

export function getLastActivity(friendId: string, entries: Entry[], now = new Date()): string {
  const todayNum = localDayNumber(now);
  let maxMs: number | null | undefined;
  for (const e of entries) {
    if (e.friendId !== friendId && !e.shares.some((s) => s.friendId === friendId)) continue;
    const t = parseIsoTime(e.occurredAt);
    if (!Number.isFinite(t)) continue;
    if (localDayNumber(new Date(t)) <= todayNum) {
      if (maxMs === undefined || maxMs === null || t > maxMs) maxMs = t;
    } else if (maxMs === undefined) {
      maxMs = null;
    }
  }
  return formatLastActivity(maxMs, now);
}

// ---------------------------------------------------------------------------
// Accounts and net worth
// ---------------------------------------------------------------------------

/** Balance per account id (every account in `accounts` is present, even with no entries). */
export function accountBalances(accounts: Account[], entries: Entry[]): Map<string, number> {
  const m = new Map<string, number>(accounts.map((a) => [a.id, 0]));
  for (const e of entries) for (const [id, d] of accountDeltas(e)) m.set(id, (m.get(id) ?? 0) + d);
  for (const [id, v] of m) m.set(id, round2(v));
  return m;
}

/** HKD rate for a currency. HKD (or unknown, rough accuracy) = 1. */
const rate = (fx: Record<string, number> | undefined, currency: string) => fx?.[currency] ?? 1;

/**
 * Net worth in HKD = non-archived account balances + what friends owe me.
 * `fx` maps currency → HKD for non-HKD accounts (missing = 1).
 */
export function netWorth(accounts: Account[], entries: Entry[], fx?: Record<string, number>): number {
  const bal = accountBalances(accounts, entries);
  let t = totalOwed(entries);
  for (const a of accounts) if (!a.archived) t += (bal.get(a.id) ?? 0) * rate(fx, a.currency);
  return round2(t);
}

/** Net worth at each point in time (entries with occurredAt <= point). `points` need not be sorted. */
export function netWorthSeries(
  accounts: Account[],
  entries: Entry[],
  points: Date[],
  fx?: Record<string, number>
): { at: Date; value: number }[] {
  const live = new Map(accounts.filter((a) => !a.archived).map((a) => [a.id, rate(fx, a.currency)]));
  const sorted = entries
    .map((e) => ({ e, t: parseIsoTime(e.occurredAt) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t);
  const friends = new Map<string, number>();
  let cash = 0;
  let owed = 0;
  let i = 0;
  return points
    .map((p, idx) => ({ p, t: p.getTime(), idx }))
    .sort((a, b) => a.t - b.t)
    .map(({ p, t, idx }) => {
      while (i < sorted.length && sorted[i].t <= t) {
        const e = sorted[i++].e;
        for (const [id, d] of accountDeltas(e)) cash += d * (live.get(id) ?? 0);
        for (const [id, d] of friendDeltas(e)) {
          const before = friends.get(id) ?? 0;
          const after = before + d;
          friends.set(id, after);
          owed += Math.max(after, 0) - Math.max(before, 0);
        }
      }
      return { idx, at: p, value: round2(cash + owed) };
    })
    .sort((a, b) => a.idx - b.idx)
    .map(({ at, value }) => ({ at, value }));
}

// ---------------------------------------------------------------------------
// Stats (HKD)
// ---------------------------------------------------------------------------

export function rangeTotals(entries: Entry[], range?: DateRange): { expense: number; income: number; net: number } {
  let expense = 0;
  let income = 0;
  const fromMs = range ? range.from.getTime() : -Infinity;
  const toMs = range ? range.to.getTime() : Infinity;
  for (const e of entries) {
    if (range && !inBounds(e, fromMs, toMs)) continue;
    expense += myExpense(e);
    income += incomeAmount(e);
  }
  return { expense: round2(expense), income: round2(income), net: round2(income - expense) };
}

export interface CategoryTotal {
  categoryId: string | null; // null = uncategorised
  total: number;
  percent: number; // 0..100, one decimal
}

/** Totals per category for one kind, largest first. Entries with a zero amount are skipped. */
export function totalsByCategory(entries: Entry[], kind: CategoryKind, range?: DateRange): CategoryTotal[] {
  const m = new Map<string | null, number>();
  const fromMs = range ? range.from.getTime() : -Infinity;
  const toMs = range ? range.to.getTime() : Infinity;
  for (const e of entries) {
    if (e.kind !== kind || (range && !inBounds(e, fromMs, toMs))) continue;
    const v = kind === 'expense' ? myExpense(e) : incomeAmount(e);
    if (v > 0) m.set(e.categoryId ?? null, (m.get(e.categoryId ?? null) ?? 0) + v);
  }
  let sum = 0;
  for (const v of m.values()) sum += v;
  return [...m.entries()]
    .map(([categoryId, total]) => ({
      categoryId,
      total: round2(total),
      percent: sum > 0 ? Math.round((total / sum) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

/** Entries of one kind in one category (null = uncategorised) within a range, newest first. */
export function categoryEntries(entries: Entry[], kind: CategoryKind, categoryId: string | null, range?: DateRange): Entry[] {
  const amt = kind === 'expense' ? myExpense : incomeAmount;
  const fromMs = range ? range.from.getTime() : -Infinity;
  const toMs = range ? range.to.getTime() : Infinity;
  return entries
    .filter((e) => e.kind === kind && (e.categoryId ?? null) === categoryId && (!range || inBounds(e, fromMs, toMs)) && amt(e) > 0)
    .sort((a, b) => parseIsoTime(b.occurredAt) - parseIsoTime(a.occurredAt));
}

export interface SeriesPoint {
  key: string; // 'YYYY-MM-DD' (daily) or 'YYYY-MM' (monthly)
  income: number;
  expense: number;
}

/** Income vs my expense for every day of a month (`month` is 0-based). */
export function dailySeries(entries: Entry[], year: number, month: number): SeriesPoint[] {
  const fromMs = new Date(year, month, 1).getTime();
  const toMs = new Date(year, month + 1, 1).getTime();
  const days = new Date(year, month + 1, 0).getDate();
  const pts = Array.from({ length: days }, (_, i) => ({
    key: `${year}-${pad(month + 1)}-${pad(i + 1)}`,
    income: 0,
    expense: 0,
  }));
  for (const e of entries) {
    const t = parseIsoTime(e.occurredAt);
    if (!Number.isFinite(t) || t < fromMs || t >= toMs) continue;
    const p = pts[new Date(t).getDate() - 1];
    if (!p) continue;
    p.income += incomeAmount(e);
    p.expense += myExpense(e);
  }
  for (const p of pts) {
    p.income = round2(p.income);
    p.expense = round2(p.expense);
  }
  return pts;
}

/** Income vs my expense for each of the 12 months of a year. */
export function monthlySeries(entries: Entry[], year: number): SeriesPoint[] {
  const fromMs = new Date(year, 0, 1).getTime();
  const toMs = new Date(year + 1, 0, 1).getTime();
  const pts = Array.from({ length: 12 }, (_, i) => ({ key: `${year}-${pad(i + 1)}`, income: 0, expense: 0 }));
  for (const e of entries) {
    const t = parseIsoTime(e.occurredAt);
    if (!Number.isFinite(t) || t < fromMs || t >= toMs) continue;
    const p = pts[new Date(t).getMonth()];
    if (!p) continue;
    p.income += incomeAmount(e);
    p.expense += myExpense(e);
  }
  for (const p of pts) {
    p.income = round2(p.income);
    p.expense = round2(p.expense);
  }
  return pts;
}

/** % change from prev to cur, rounded. null when there is no previous amount to compare. */
export const pctChange = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);

const categoryMapCache = new WeakMap<Category[], Map<string, Category>>();
/** Category lookup helper for UIs. */
export const categoryName = (categories: Category[], id?: string | null): string => {
  if (!id) return 'Uncategorised';
  let map = categoryMapCache.get(categories);
  if (!map) {
    map = new Map(categories.map((c) => [c.id, c]));
    categoryMapCache.set(categories, map);
  }
  return map.get(id)?.name ?? 'Uncategorised';
};
