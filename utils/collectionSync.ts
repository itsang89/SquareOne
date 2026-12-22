import type { Entry } from '../types';
import { parseIsoTime } from './calculations';

export type DataTable = 'friends' | 'accounts' | 'categories' | 'trips' | 'entries' | 'subscriptions';
export const ALL_TABLES: readonly DataTable[] = ['friends', 'accounts', 'categories', 'trips', 'entries', 'subscriptions'];

/** Exact match to Postgres `order('occurred_at', { ascending: false }).order('id')`. */
export function compareEntries(a: Pick<Entry, 'id' | 'occurredAt'>, b: Pick<Entry, 'id' | 'occurredAt'>): number {
  const ta = parseIsoTime(a.occurredAt);
  const tb = parseIsoTime(b.occurredAt);
  const dt = (Number.isFinite(tb) ? tb : -Infinity) - (Number.isFinite(ta) ? ta : -Infinity);
  if (dt !== 0) return dt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Insert or replace an entry by ID, preserving `(occurred_at DESC, id ASC)` order without duplicates. */
export function upsertEntrySorted(list: Entry[], entry: Entry): Entry[] {
  const without = list.some((x) => x.id === entry.id) ? list.filter((x) => x.id !== entry.id) : list;
  if (without.length === 0 || compareEntries(entry, without[0]) <= 0) {
    return [entry, ...without];
  }
  const out = new Array<Entry>(without.length + 1);
  let inserted = false;
  let j = 0;
  for (let i = 0; i < without.length; i++) {
    if (!inserted && compareEntries(entry, without[i]) <= 0) {
      out[j++] = entry;
      inserted = true;
    }
    out[j++] = without[i];
  }
  if (!inserted) out[j] = entry;
  return out;
}

/** Upsert an item by ID (never duplicates even if a concurrent read already inserted it) and optionally sort. */
export function upsertByIdSorted<T extends { id: string }>(
  list: T[],
  item: T,
  compare?: (a: T, b: T) => number,
  prepend = false
): T[] {
  const exists = list.some((x) => x.id === item.id);
  const next = exists
    ? list.map((x) => (x.id === item.id ? item : x))
    : prepend
      ? [item, ...list]
      : [...list, item];
  return compare ? next.sort(compare) : next;
}

export interface FetchToken {
  fetchGen: number;
  mutGenAtStart: number;
}

export type FetchCommitDecision = 'ok' | 'stale_fetch' | 'stale_mutation';

/**
 * Per-table fetch/mutation generation tracker and error/readiness state.
 * Prevents delayed reads from overwriting newer writes and prevents partial refreshes
 * from clearing unrelated table errors or caching incomplete snapshots.
 */
export class TableSyncTracker {
  private fetchGen: Record<DataTable, number> = {
    friends: 0, accounts: 0, categories: 0, trips: 0, entries: 0, subscriptions: 0,
  };
  private mutGen: Record<DataTable, number> = {
    friends: 0, accounts: 0, categories: 0, trips: 0, entries: 0, subscriptions: 0,
  };
  private writeSeq: Record<DataTable, number> = {
    friends: 0, accounts: 0, categories: 0, trips: 0, entries: 0, subscriptions: 0,
  };
  private commitGen: Record<DataTable, number> = {
    friends: 0, accounts: 0, categories: 0, trips: 0, entries: 0, subscriptions: 0,
  };
  private errors: Partial<Record<DataTable, string>> = {};
  private loaded = new Set<DataTable>();

  beginFetch(table: DataTable): FetchToken {
    const fetchGen = ++this.fetchGen[table];
    return { fetchGen, mutGenAtStart: this.mutGen[table] };
  }

  beginMutation(table: DataTable): number {
    this.mutGen[table]++;
    return ++this.writeSeq[table];
  }

  completeMutation(table: DataTable): void {
    this.mutGen[table]++;
  }

  noteMutation(...tables: DataTable[]): void {
    for (const t of tables) this.mutGen[t]++;
  }

  isLatestMutation(table: DataTable, writeSeq: number): boolean {
    return this.writeSeq[table] === writeSeq;
  }

  getCommitGen(table: DataTable): number {
    return this.commitGen[table];
  }

  canCommitFetch(table: DataTable, token: FetchToken): FetchCommitDecision {
    if (this.fetchGen[table] !== token.fetchGen) return 'stale_fetch';
    if (this.mutGen[table] !== token.mutGenAtStart) return 'stale_mutation';
    return 'ok';
  }

  recordSuccess(table: DataTable): void {
    delete this.errors[table];
    this.loaded.add(table);
    this.commitGen[table]++;
  }

  recordError(table: DataTable, message: string): void {
    this.errors[table] = message;
  }

  getCombinedError(): Error | null {
    const msgs = Object.values(this.errors).filter(Boolean) as string[];
    return msgs.length ? new Error(msgs.join('; ')) : null;
  }

  isCacheReady(): boolean {
    if (Object.keys(this.errors).length > 0) return false;
    for (const t of ALL_TABLES) if (!this.loaded.has(t)) return false;
    return true;
  }
}
