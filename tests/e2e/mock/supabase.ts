import type { Session } from '@supabase/supabase-js';
import { seed, userId, type Row } from './seed';

// One fake database per page load. The app's normal providers and calculations still run.
const tables = seed();
if (new URLSearchParams(location.search).has('featureFixtures')) {
  const gbpExpense = {
    user_id: userId, kind: 'expense', currency: 'GBP', account_id: 'wise', entry_shares: [],
  };
  tables.entries.push(
    {
      ...gbpExpense, id: 'exeter-groceries', title: 'Exeter groceries', amount: 60, fx_rate: 10,
      category_id: 'groceries', occurred_at: '2027-01-10T23:30:00Z',
    },
    {
      ...gbpExpense, id: 'exeter-lunch', title: 'Exeter campus lunch', amount: 24, fx_rate: 11,
      category_id: 'food', occurred_at: '2027-01-12T04:00:00Z',
      entry_shares: [{ friend_id: 'alex-chan', amount: 12 }],
    },
    {
      ...gbpExpense, id: 'exeter-cash', title: 'Exeter cash lunch', amount: 5, fx_rate: 10,
      account_id: null, category_id: 'food', occurred_at: '2027-01-12T04:00:00Z',
    },
  );
  tables.subscriptions.push({
    ...gbpExpense, id: 'meal-plan', title: 'Campus meal plan', amount: 10, fx_rate: 11,
    category_id: 'food', next_date: '2026-12-15', cadence: 'monthly', active: true,
  });
  tables.subscriptions.push({
    ...gbpExpense, id: 'walletless', title: 'Walletless GBP bill', amount: 10, fx_rate: 11,
    account_id: null, next_date: '2026-12-15', cadence: 'monthly', active: false,
  });
}
if (new URLSearchParams(location.search).has('largeHistory')) {
  const template = tables.entries[0];
  for (let i = 0; i < 2100; i++) {
    tables.entries.push({ ...template, id: `history-${i}`, occurred_at: '2020-01-01T00:00:00Z' });
  }
}
const email = 'student@example.test';
let session: Session | null = {
  access_token: 'squareone-mock-only',
  refresh_token: 'squareone-mock-only',
  expires_in: 3600,
  token_type: 'bearer',
  user: { id: userId, email, aud: 'authenticated', created_at: '', app_metadata: {}, user_metadata: { name: 'Demo Student' } },
};

class Query {
  private filters: [string, unknown][] = [];
  private orders: [string, boolean][] = [];
  private bounds: [number, number] = [0, Infinity];
  private operation: 'select' | 'delete' | 'update' | 'insert' = 'select';
  private values: Record<string, unknown> = {};
  private one = false;

  constructor(private table: string, private rows: Row[]) {}

  select() { return this; }
  eq(key: string, value: unknown) { this.filters.push([key, value]); return this; }
  order(key: string, options?: { ascending?: boolean }) {
    this.orders.push([key, options?.ascending !== false]);
    return this;
  }
  range(from: number, to: number) { this.bounds = [from, to + 1]; return this; }
  single() { this.one = true; return this; }
  delete() { this.operation = 'delete'; return this; }
  update(values: Record<string, unknown>) { this.operation = 'update'; this.values = values; return this; }
  insert(values: Record<string, unknown>) { this.operation = 'insert'; this.values = values; return this; }

  private execute() {
    if (this.operation === 'select' && location.search.includes('largeHistory')) {
      console.debug(`mock select: ${this.table} ${JSON.stringify(this.filters)} ${this.bounds[0]}`);
    }
    let matches = this.rows.filter((row) => this.filters.every(([key, value]) => row[key] === value));
    if (this.operation === 'insert') {
      matches = [{ ...this.values, id: crypto.randomUUID() }];
      this.rows.push(...matches);
    } else if (this.operation === 'update') {
      matches.forEach((row) => Object.assign(row, this.values));
    } else if (this.operation === 'delete') {
      for (const row of matches) this.rows.splice(this.rows.indexOf(row), 1);
    }
    matches.sort((a, b) => {
      for (const [key, ascending] of this.orders) {
        const left = a[key];
        const right = b[key];
        const comparison = typeof left === 'number' && typeof right === 'number'
          ? left - right : String(left ?? '').localeCompare(String(right ?? ''));
        if (comparison) return ascending ? comparison : -comparison;
      }
      return 0;
    });
    const data = structuredClone(matches.slice(...this.bounds));
    return this.one && data.length !== 1
      ? { data: null, error: { message: 'Mock query expected exactly one row' } }
      : { data: this.one ? data[0] : data, error: null };
  }

  then<T>(resolve: (result: ReturnType<Query['execute']>) => T, reject?: (reason: unknown) => never) {
    return Promise.resolve().then(() => this.execute()).then(resolve, reject);
  }
}

export const storedSession = () => session;
export function clearStoredSession() { session = null; }

export const supabase = {
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => { clearStoredSession(); return { error: null }; },
  },
  from(table: string) {
    if (!Object.hasOwn(tables, table)) throw new Error(`Unsupported mock table: ${table}`);
    return new Query(table, tables[table]);
  },
  rpc(name: string, { p_entry, p_shares }: { p_entry: Row; p_shares: unknown[] }) {
    return {
      setHeader() {},
      // Apply the mutation only when the caller awaits the request.
      then<T>(resolve: (result: { data: string; error: null }) => T, reject?: (reason: unknown) => never) {
        return Promise.resolve().then(() => {
          if (name !== 'save_entry') throw new Error(`Unsupported mock RPC: ${name}`);
          const row = { ...p_entry, user_id: userId, entry_shares: p_shares };
          const index = tables.entries.findIndex((e) => e.id === row.id);
          if (index < 0) tables.entries.push(row);
          else tables.entries[index] = row;
          return { data: row.id, error: null } as const;
        }).then(resolve, reject);
      },
    };
  },
  channel: () => ({
    on(_type: string, { table }: { table: string }, callback: (payload: unknown) => void) {
      const event = `mock-postgres:${table}`;
      const handler = (change: Event) => callback((change as CustomEvent).detail);
      return {
        subscribe() {
          window.addEventListener(event, handler);
          return { unsubscribe: () => window.removeEventListener(event, handler) };
        },
      };
    },
  }),
  removeChannel(channel: { unsubscribe: () => void }) { channel.unsubscribe(); },
};
