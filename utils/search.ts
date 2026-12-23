import type { Account, Category, Entry, Friend, Trip } from '../types';
import { myShare } from './calculations';
import { formatCurrency } from './formatters';

/** Lowercase query string (trimmed). */
export function normalizeSearchQuery(raw: string): string {
  return raw.trim().toLowerCase();
}

export interface SearchLookups {
  friends: Friend[];
  categories: Category[];
  accounts: Account[];
  trips?: Trip[];
}

const lowerNameMapCache = new WeakMap<readonly { id: string; name: string }[], Map<string, string>>();
function lowerNameMap(list: readonly { id: string; name: string }[] | undefined): Map<string, string> | undefined {
  if (!list || list.length === 0) return undefined;
  let map = lowerNameMapCache.get(list);
  if (!map) {
    map = new Map();
    for (const x of list) map.set(x.id, x.name.toLowerCase());
    lowerNameMapCache.set(list, map);
  }
  return map;
}

/**
 * The total, my share or a friend's share (in the entry's currency), typed plainly (1234.5, 1234.50) or as shown
 * (-HK$1,234.50). Without a digit it's not an amount search.
 */
function matchesAmount(e: Entry, q: string): boolean {
  if (!/\d/.test(q)) return false;
  const typed = q.replace(/^[+-]/, '').replace(/\s/g, ' ');
  // Intl puts a non-breaking space in "CHF 42.50".
  const hit = (n: number) => n > 0 && (n.toFixed(2).includes(typed)
    || formatCurrency(n, e.currency).toLowerCase().replace(/\s/g, ' ').includes(typed));
  return hit(e.amount) || (e.shares.length > 0 && (hit(myShare(e)) || e.shares.some((s) => hit(s.amount))));
}

/** Whether an entry matches a **lowercased** query: title, note, amount, category, account, trip or friend names. */
export function matchesEntryQuery(e: Entry, q: string, { friends, categories, accounts, trips }: SearchLookups): boolean {
  if (!q) return true;
  if (e.title && e.title.toLowerCase().includes(q)) return true;
  if (e.note && e.note.toLowerCase().includes(q)) return true;
  if (matchesAmount(e, q)) return true;
  if (e.currency.toLowerCase().includes(q)) return true;
  if (e.categoryId && lowerNameMap(categories)?.get(e.categoryId)?.includes(q)) return true;
  const accNames = lowerNameMap(accounts);
  if (e.accountId && accNames?.get(e.accountId)?.includes(q)) return true;
  if (e.toAccountId && accNames?.get(e.toAccountId)?.includes(q)) return true;
  if (e.tripId && lowerNameMap(trips)?.get(e.tripId)?.includes(q)) return true;
  if (e.friendId || e.shares.length > 0) {
    const fNames = lowerNameMap(friends);
    if (e.friendId && fNames?.get(e.friendId)?.includes(q)) return true;
    for (const s of e.shares) {
      if (fNames?.get(s.friendId)?.includes(q)) return true;
    }
  }
  return false;
}

export function filterFriendsByQuery(friends: Friend[], queryLower: string): Friend[] {
  if (!queryLower.trim()) return friends;
  const out: Friend[] = [];
  for (const f of friends) {
    if (f.name.toLowerCase().includes(queryLower)) out.push(f);
  }
  return out;
}

const FRIEND_LIMIT = 12;
const ENTRY_LIMIT = 15;

export function searchAll(
  lookups: SearchLookups,
  entries: Entry[],
  rawQuery: string
): { friends: Friend[]; entries: Entry[] } {
  const q = normalizeSearchQuery(rawQuery);
  if (!q) return { friends: [], entries: [] };
  const matchedFriends: Friend[] = [];
  for (const f of lookups.friends) {
    if (f.name.toLowerCase().includes(q)) {
      matchedFriends.push(f);
      if (matchedFriends.length >= FRIEND_LIMIT) break;
    }
  }
  const matchedEntries: Entry[] = [];
  for (const e of entries) {
    if (matchesEntryQuery(e, q, lookups)) {
      matchedEntries.push(e);
      if (matchedEntries.length >= ENTRY_LIMIT) break;
    }
  }
  return { friends: matchedFriends, entries: matchedEntries };
}
