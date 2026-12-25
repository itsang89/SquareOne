import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import type {
  Account, Category, Entry, EntryInput, Friend, Subscription, SubscriptionInput, Trip, TripInput,
} from '../types';
import { formatLastActivity, friendBalancesMap, friendLastActivityMsMap, refreshTimezoneCaches } from '../utils/calculations';
import { accountDeleteBlockReason, formatAccountDeleteError, hasAccountReference, subscriptionAccountError } from '../utils/accounts';
import { ALL_TABLES, TableSyncTracker, upsertByIdSorted, upsertEntrySorted, type DataTable, type FetchToken } from '../utils/collectionSync';
import { indexById } from '../utils/entryUi';
import { supabase } from '../utils/supabase';
import { isNetworkError, loadCache, loadOutbox, mergePending, saveCacheIdle, saveOutbox } from '../utils/offline';
import { loadActiveTripId, saveActiveTripId } from '../utils/trips';
import { buildDemoSeed, IS_DEMO_MODE } from '../utils/demoSeed';
import { useToast } from '../components/ToastContext';
import { AuthContext } from './AuthContext';

export type Result = { success: boolean; error?: Error };
export type IdResult = Result & { id?: string };

interface FriendRow { id: string; user_id: string; name: string; avatar: string | null }

interface AppContextType {
  // Data
  friends: Friend[]; // with balance (they owe me) / lastActivity / status
  accounts: Account[];
  categories: Category[];
  trips: Trip[];
  activeTripId: string | null;
  setActiveTripId: (id: string | null) => void;
  entries: Entry[]; // newest first, shares attached
  subscriptions: Subscription[];
  loading: boolean;
  error: Error | null;
  isProcessing: boolean;
  online: boolean;
  /** New entries saved offline, waiting to sync. */
  pendingCount: number;
  /** Queued entries the server refused on the last sync (need an edit or delete). */
  rejectedCount: number;
  /** Reload everything. Resolves to the server's entries, or null if they couldn't be loaded. */
  refetch: () => Promise<Entry[] | null>;
  // Entries
  /** onlineOnly: never queue offline (e.g. a reconcile delta computed from a balance that may go stale). */
  addEntry: (input: EntryInput, opts?: { onlineOnly?: boolean }) => Promise<IdResult & { queued?: boolean }>;
  updateEntry: (entry: Entry) => Promise<Result>;
  deleteEntry: (id: string) => Promise<Result & { undoable?: boolean }>;
  restoreEntry: (entry: Entry, ownerId: string) => Promise<Result>;
  // Accounts
  addAccount: (input: { name: string; currency?: string; sort?: number }) => Promise<IdResult>;
  updateAccount: (id: string, updates: Partial<Omit<Account, 'id'>>) => Promise<Result>;
  deleteAccount: (id: string) => Promise<Result>; // fails if entries reference it; archive instead
  // Categories
  addCategory: (input: Pick<Category, 'name' | 'kind'> & Partial<Pick<Category, 'icon' | 'color' | 'sort'>>) => Promise<IdResult>;
  updateCategory: (id: string, updates: Partial<Omit<Category, 'id'>>) => Promise<Result>;
  deleteCategory: (id: string) => Promise<Result>; // entries become uncategorised
  // Trips
  addTrip: (input: TripInput) => Promise<IdResult>;
  updateTrip: (id: string, updates: Partial<Omit<Trip, 'id'>>) => Promise<Result>;
  deleteTrip: (id: string) => Promise<Result>; // entries keep existing data with tripId cleared
  // Subscriptions
  addSubscription: (input: SubscriptionInput) => Promise<IdResult>;
  updateSubscription: (id: string, updates: Partial<Omit<Subscription, 'id'>>) => Promise<Result>;
  deleteSubscription: (id: string) => Promise<Result>;
  // Friends
  addFriend: (friend: Omit<Friend, 'id' | 'balance' | 'lastActivity' | 'status'>) => Promise<IdResult>;
  updateFriend: (friendId: string, updates: Partial<Friend>) => Promise<Result>;
  deleteFriend: (friendId: string) => Promise<Result>;
  getFriendById: (friendId: string) => Friend | undefined;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const PAGE = 1000; // PostgREST caps responses at 1000 rows

/** Fetch every row of a query, paging past the server's row cap. */
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { data: [], error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return { data: rows, error: null };
  }
}

const toError = (err: unknown, fallback: string): Error =>
  err instanceof Error ? err : new Error((err as { message?: string } | null)?.message || fallback);

const num = (v: unknown) => (typeof v === 'string' ? parseFloat(v) : (v as number));

/* eslint-disable @typescript-eslint/no-explicit-any */
const toAccount = (r: any): Account => ({ id: r.id, name: r.name, currency: r.currency, archived: r.archived, sort: r.sort });
const toCategory = (r: any): Category => ({
  id: r.id, name: r.name, kind: r.kind, icon: r.icon ?? undefined, color: r.color ?? undefined,
  archived: r.archived, sort: r.sort,
});
const toSubscription = (r: any): Subscription => ({
  id: r.id, kind: r.kind, title: r.title, amount: num(r.amount), currency: r.currency, fxRate: num(r.fx_rate),
  categoryId: r.category_id ?? undefined, accountId: r.account_id ?? undefined, cadence: r.cadence,
  nextDate: r.next_date, active: r.active,
});
const toTrip = (r: any): Trip => ({
  id: r.id, name: r.name, icon: r.icon ?? undefined,
  startDate: r.start_date ?? undefined, endDate: r.end_date ?? undefined,
  defaultCurrency: r.default_currency ?? 'GBP',
  budgetHkd: r.budget_hkd != null ? num(r.budget_hkd) : undefined,
  archived: Boolean(r.archived),
});
const toEntry = (r: any): Entry => ({
  id: r.id, kind: r.kind, occurredAt: r.occurred_at, title: r.title, note: r.note ?? undefined,
  amount: num(r.amount), currency: r.currency, fxRate: num(r.fx_rate),
  accountAmount: r.account_amount != null ? num(r.account_amount) : undefined,
  toAmount: r.to_amount != null ? num(r.to_amount) : undefined,
  accountId: r.account_id ?? undefined, toAccountId: r.to_account_id ?? undefined,
  categoryId: r.category_id ?? undefined, friendId: r.friend_id ?? undefined,
  tripId: r.trip_id ?? undefined,
  subscriptionId: r.subscription_id ?? undefined, requestId: r.request_id ?? undefined,
  shares: (r.entry_shares ?? []).map((s: any) => ({ friendId: s.friend_id, amount: num(s.amount) })),
});
/* eslint-enable @typescript-eslint/no-explicit-any */

const entryPayload = (e: EntryInput) => ({
  id: e.id, kind: e.kind, occurred_at: e.occurredAt ?? new Date().toISOString(), title: e.title ?? '',
  note: e.note ?? null, amount: e.amount, currency: e.currency ?? 'HKD', fx_rate: e.fxRate ?? 1,
  account_amount: e.accountAmount ?? null, to_amount: e.toAmount ?? null,
  account_id: e.accountId ?? null, to_account_id: e.toAccountId ?? null, category_id: e.categoryId ?? null,
  friend_id: e.friendId ?? null, trip_id: e.tripId ?? null,
  subscription_id: e.subscriptionId ?? null, request_id: e.requestId ?? null,
});

const tripRow = (t: Partial<Trip>) => ({
  ...(t.name !== undefined && { name: t.name.trim() }),
  ...('icon' in t && { icon: t.icon?.trim() || null }),
  ...('startDate' in t && { start_date: t.startDate || null }),
  ...('endDate' in t && { end_date: t.endDate || null }),
  ...(t.defaultCurrency !== undefined && { default_currency: t.defaultCurrency.trim().toUpperCase() || 'GBP' }),
  ...('budgetHkd' in t && { budget_hkd: t.budgetHkd ?? null }),
  ...(t.archived !== undefined && { archived: t.archived }),
});

const subscriptionRow = (s: Partial<Subscription>) => ({
  ...(s.kind !== undefined && { kind: s.kind }),
  ...(s.title !== undefined && { title: s.title }),
  ...(s.amount !== undefined && { amount: s.amount }),
  ...(s.currency !== undefined && { currency: s.currency }),
  ...(s.fxRate !== undefined && { fx_rate: s.fxRate }),
  ...('categoryId' in s && { category_id: s.categoryId ?? null }),
  ...('accountId' in s && { account_id: s.accountId ?? null }),
  ...(s.cadence !== undefined && { cadence: s.cadence }),
  ...(s.nextDate !== undefined && { next_date: s.nextDate }),
  ...(s.active !== undefined && { active: s.active }),
});

interface Snapshot { friendRows: FriendRow[]; accounts: Account[]; categories: Category[]; trips?: Trip[]; entries: Entry[]; subscriptions: Subscription[] }

const OFFLINE_ERROR = new Error("You're offline. This needs a connection.");
const STORAGE_ERROR = new Error('Could not save on this device (storage full). Try again when online.');

const REALTIME_TABLES = ['friends', 'accounts', 'categories', 'trips', 'entries', 'entry_shares', 'subscriptions'] as const;
const VISIBILITY_REFRESH_COOLDOWN_MS = 15_000;

const ACCOUNT_COLS = 'id, name, currency, archived, sort';
const CATEGORY_COLS = 'id, name, kind, icon, color, archived, sort';
const TRIP_COLS = 'id, name, icon, start_date, end_date, default_currency, budget_hkd, archived';
const SUBSCRIPTION_COLS = 'id, kind, title, amount, currency, fx_rate, category_id, account_id, cadence, next_date, active';
const FRIEND_COLS = 'id, user_id, name, avatar';
const ENTRY_COLS = 'id, kind, occurred_at, title, note, amount, currency, fx_rate, account_amount, to_amount, account_id, to_account_id, category_id, friend_id, trip_id, subscription_id, request_id, entry_shares(friend_id, amount)';

const compareBySortThenId = <T extends { id: string; sort: number }>(a: T, b: T) =>
  a.sort - b.sort || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const compareSubByNextDate = (a: Subscription, b: Subscription) =>
  (a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authContext = useContext(AuthContext);
  const user = authContext?.user || null;
  const demoSeed = useMemo(() => (IS_DEMO_MODE ? buildDemoSeed() : null), []);
  const [friendRows, setFriendRows] = useState<FriendRow[]>(() => demoSeed?.friendRows ?? []);
  const [accounts, setAccounts] = useState<Account[]>(() => demoSeed?.accounts ?? []);
  const [categories, setCategories] = useState<Category[]>(() => demoSeed?.categories ?? []);
  const [trips, setTrips] = useState<Trip[]>(() => demoSeed?.trips ?? []);
  const [activeTripIdState, setActiveTripIdState] = useState<string | null>(() => {
    const stored = loadActiveTripId();
    return stored ?? (IS_DEMO_MODE ? demoSeed?.defaultActiveTripId ?? null : null);
  });
  const [entries, setEntries] = useState<Entry[]>(() => demoSeed?.entries ?? []);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>(() => demoSeed?.subscriptions ?? []);
  const [loading, setLoading] = useState(!IS_DEMO_MODE);
  const [error, setError] = useState<Error | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [outbox, setOutbox] = useState<Entry[]>([]);
  const { clearActions } = useToast();

  const setActiveTripId = useCallback((id: string | null) => {
    setActiveTripIdState(id);
    saveActiveTripId(id);
  }, []);

  /** Stop auto-tagging this trip. Checks the current choice: another trip may have been picked during a slow save. */
  const stopAutoTag = useCallback((id: string) => {
    setActiveTripIdState((cur) => {
      if (cur !== id) return cur;
      saveActiveTripId(null);
      return null;
    });
  }, []);

  // Only expose activeTripId if it points to a live (non-archived) trip.
  const activeTripId = useMemo(
    () => (activeTripIdState && trips.some((t) => t.id === activeTripIdState && !t.archived) ? activeTripIdState : null),
    [activeTripIdState, trips]
  );
  const userId = user?.id;
  const activeUserId = useRef(userId);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useLayoutEffect(() => {
    activeUserId.current = userId;
    clearActions();
  }, [userId, clearActions]);
  const isCurrentUser = useCallback((uid: string) => mountedRef.current && activeUserId.current === uid, []);
  const flushingRef = useRef(false);
  /** The queued entry being sent right now, so a delete can wait for it. */
  const sendingRef = useRef<{ id: string; done: Promise<unknown> } | null>(null);
  const [rejectedCount, setRejectedCount] = useState(0);
  /** Tracks which user ID has already had its first data load, so background refreshes don't show skeletons. */
  const loadedUserIdRef = useRef<string | null>(null);
  /** Per-table fetch/mutation generations and error/readiness tracking. */
  const syncTrackerRef = useRef<TableSyncTracker>(new TableSyncTracker());
  const [cacheReady, setCacheReady] = useState(false);
  /** Shared debounce timer & dirty table set for Realtime and stale-read retries. */
  const realtimeRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyTablesRef = useRef<Set<DataTable>>(new Set());
  const realtimeDisconnectedRef = useRef(false);
  const realtimeJoinedOnceRef = useRef(false);
  const lastFullLoadAtRef = useRef<number>(0);

  const scheduleTablesReload = useRef<(tables: readonly DataTable[], delayMs?: number) => void>(() => {});

  const loadTables = useCallback(async (tables: readonly DataTable[]): Promise<Entry[] | null> => {
    if (IS_DEMO_MODE) {
      setLoading(false);
      return null;
    }
    if (!userId) {
      setFriendRows([]); setAccounts([]); setCategories([]); setTrips([]); setEntries([]); setSubscriptions([]); setOutbox([]);
      setLoading(false);
      loadedUserIdRef.current = null;
      syncTrackerRef.current = new TableSyncTracker();
      setCacheReady(false);
      return null;
    }

    const uid = userId;
    const want = new Set(tables);
    const isFull = want.size === ALL_TABLES.length;

    // Only show the loading skeleton on the first fetch for this user identity.
    const isFirstLoad = loadedUserIdRef.current !== uid;
    loadedUserIdRef.current = uid;
    if (isFirstLoad) {
      syncTrackerRef.current = new TableSyncTracker();
      setCacheReady(false);
      // Show the last good snapshot straight away; the fetch below refreshes it.
      // Always replace: never leave the previous user's rows on screen.
      const cached = loadCache<Snapshot>(uid);
      setFriendRows(cached?.friendRows ?? []); setAccounts(cached?.accounts ?? []); setCategories(cached?.categories ?? []);
      setTrips(cached?.trips ?? []); setEntries(cached?.entries ?? []); setSubscriptions(cached?.subscriptions ?? []);
      setOutbox(loadOutbox(uid));
      setLoading(!cached);
    }
    if (!navigator.onLine) { setLoading(false); return null; }

    const tracker = syncTrackerRef.current;
    const tokens = {} as Record<DataTable, FetchToken | undefined>;
    for (const t of want) tokens[t] = tracker.beginFetch(t);

    try {
      const noop = Promise.resolve(null);
      const [friendsRes, accountsRes, categoriesRes, tripsRes, entriesRes, subsRes] = await Promise.all([
        want.has('friends')
          ? fetchAll<FriendRow>((a, b) => supabase.from('friends').select(FRIEND_COLS).eq('user_id', uid)
              .order('created_at', { ascending: false }).order('id').range(a, b))
          : noop,
        want.has('accounts')
          ? fetchAll((a, b) => supabase.from('accounts').select(ACCOUNT_COLS).eq('user_id', uid)
              .order('sort').order('created_at').order('id').range(a, b))
          : noop,
        want.has('categories')
          ? fetchAll((a, b) => supabase.from('categories').select(CATEGORY_COLS).eq('user_id', uid)
              .order('sort').order('created_at').order('id').range(a, b))
          : noop,
        want.has('trips')
          ? fetchAll((a, b) => supabase.from('trips').select(TRIP_COLS).eq('user_id', uid)
              .order('created_at', { ascending: false }).order('id').range(a, b))
          : noop,
        want.has('entries')
          ? fetchAll((a, b) => supabase.from('entries').select(ENTRY_COLS).eq('user_id', uid)
              .order('occurred_at', { ascending: false }).order('id').range(a, b))
          : noop,
        want.has('subscriptions')
          ? fetchAll((a, b) => supabase.from('subscriptions').select(SUBSCRIPTION_COLS).eq('user_id', uid)
              .order('next_date').order('id').range(a, b))
          : noop,
      ]);

      // Drop stale results if user signed out, switched accounts, or provider unmounted mid-fetch.
      if (!isCurrentUser(uid) || syncTrackerRef.current !== tracker) return null;

      const staleMutated: DataTable[] = [];
      let loadedEntries: Entry[] | null = null;

      const applyTable = <R,>(
        table: DataTable,
        res: { data: R[]; error: { message: string } | null } | null,
        commit: (rows: R[]) => void,
        tolerateError?: (msg: string) => boolean
      ) => {
        if (!res || !tokens[table]) return;
        const decision = tracker.canCommitFetch(table, tokens[table]!);
        if (decision === 'stale_fetch') return;
        if (decision === 'stale_mutation') {
          // A local write landed while this read was in flight: don't overwrite the write; re-read soon.
          staleMutated.push(table);
          return;
        }
        if (res.error) {
          if (tolerateError?.(res.error.message)) {
            tracker.recordSuccess(table);
            return;
          }
          console.warn('Error loading data:', res.error.message);
          tracker.recordError(table, res.error.message);
          return;
        }
        tracker.recordSuccess(table);
        commit(res.data);
      };

      applyTable('friends', friendsRes, (rows) => setFriendRows(rows));
      applyTable('accounts', accountsRes, (rows) => setAccounts(rows.map(toAccount)));
      applyTable('categories', categoriesRes, (rows) => setCategories(rows.map(toCategory)));
      applyTable('trips', tripsRes, (rows) => setTrips(rows.map(toTrip)), (msg) => msg.includes('trips'));
      applyTable('entries', entriesRes, (rows) => {
        loadedEntries = rows.map(toEntry);
        setEntries(loadedEntries);
      });
      applyTable('subscriptions', subsRes, (rows) => setSubscriptions(rows.map(toSubscription)));

      setError(tracker.getCombinedError());
      const ready = tracker.isCacheReady();
      setCacheReady(ready);
      // Only start the visibility cooldown once Realtime is actually subscribed,
      // so a quick foreground switch before/during startup join isn't skipped.
      if (isFull && ready && realtimeJoinedOnceRef.current) lastFullLoadAtRef.current = Date.now();
      if (staleMutated.length > 0) scheduleTablesReload.current(staleMutated, 250);
      return loadedEntries;
    } catch (err: unknown) {
      if (!isCurrentUser(uid)) return null;
      console.error('Unexpected error loading data:', err);
      if (!isNetworkError(err)) setError(toError(err, 'Failed to load data'));
      return null;
    } finally {
      if (isCurrentUser(uid)) setLoading(false);
    }
  }, [userId, isCurrentUser]);

  const loadData = useCallback(() => loadTables(ALL_TABLES), [loadTables]);

  useEffect(() => {
    scheduleTablesReload.current = (tables, delayMs = 400) => {
      for (const t of tables) dirtyTablesRef.current.add(t);
      if (realtimeRefreshTimer.current) clearTimeout(realtimeRefreshTimer.current);
      realtimeRefreshTimer.current = setTimeout(() => {
        realtimeRefreshTimer.current = null;
        const batch = [...dirtyTablesRef.current];
        dirtyTablesRef.current.clear();
        if (batch.length) void loadTables(batch);
      }, delayMs);
    };
  }, [loadTables]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Persist snapshot off the active frame only when all tables loaded cleanly for the current user.
  useEffect(() => {
    if (IS_DEMO_MODE || !userId || !cacheReady || error || activeUserId.current !== userId) return;
    saveCacheIdle(userId, {
      friendRows, accounts, categories, trips, entries, subscriptions,
    } satisfies Snapshot);
  }, [userId, cacheReady, error, friendRows, accounts, categories, trips, entries, subscriptions]);

  // Realtime: single multiplexed channel; table-scoped debounced refreshes + initial-join/reconnect reconciliation.
  useEffect(() => {
    if (!userId || IS_DEMO_MODE) return;
    const dirty = dirtyTablesRef.current;
    realtimeJoinedOnceRef.current = false;
    realtimeDisconnectedRef.current = false;
    const channel = supabase.channel(`user-${userId}-changes`);
    for (const table of REALTIME_TABLES) {
      const target: DataTable = table === 'entry_shares' ? 'entries' : table;
      const onChange = () => scheduleTablesReload.current([target], 450);
      // Filter INSERT/UPDATE by user_id; leave DELETE unfiltered because default Postgres replica identity omits user_id on deletes.
      channel
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter: `user_id=eq.${userId}` }, onChange)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter: `user_id=eq.${userId}` }, onChange)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, onChange);
    }
    channel.subscribe((status) => {
      if (!isCurrentUser(userId)) return;
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        realtimeDisconnectedRef.current = true;
      } else if (status === 'SUBSCRIBED') {
        const reconnected = realtimeDisconnectedRef.current;
        realtimeJoinedOnceRef.current = true;
        realtimeDisconnectedRef.current = false;
        // Reconcile after reconnects without duplicating the initial startup load.
        if (reconnected) void loadData();
      }
    });
    return () => {
      if (realtimeRefreshTimer.current) {
        clearTimeout(realtimeRefreshTimer.current);
        realtimeRefreshTimer.current = null;
      }
      dirty.clear();
      realtimeJoinedOnceRef.current = false;
      realtimeDisconnectedRef.current = false;
      supabase.removeChannel(channel);
    };
  }, [userId, loadData, isCurrentUser]);

  const allEntries = useMemo(() => mergePending(entries, outbox), [entries, outbox]);

  const friends = useMemo<Friend[]>(() => {
    const balances = friendBalancesMap(allEntries);
    const now = new Date();
    const lastMs = friendLastActivityMsMap(allEntries, now);
    return friendRows.map((f) => {
      const balance = balances.get(f.id) ?? 0;
      return {
        id: f.id, user_id: f.user_id, name: f.name, avatar: f.avatar || '', balance,
        lastActivity: formatLastActivity(lastMs.get(f.id), now),
        status: Math.abs(balance) < 0.01 ? 'settled' : 'active',
      };
    });
  }, [friendRows, allEntries]);

  /** Run a write for the signed-in user without triggering a blocking 6-table reload. Never throws. */
  const write = useCallback(
    async <T extends object = object>(label: string, fn: (uid: string) => Promise<T | void>): Promise<Result & T> => {
      if (!userId) return { success: false, error: new Error('User not authenticated') } as Result & T;
      if (!navigator.onLine) return { success: false, error: OFFLINE_ERROR } as Result & T;
      const uid = userId;
      setIsProcessing(true);
      try {
        const extra = await fn(uid);
        return { success: true, ...(extra ?? {}) } as Result & T;
      } catch (err: unknown) {
        console.error(`Error ${label}:`, err);
        return { success: false, error: toError(err, `Failed ${label}`) } as Result & T;
      } finally {
        if (isCurrentUser(uid)) setIsProcessing(false);
      }
    },
    [userId, isCurrentUser]
  );

  const ok = ({ error }: { error: { message: string } | null }) => {
    if (error) throw error;
  };

  // ---- Entries ----
  const getVerifiedAccessToken = useCallback(async (uid: string): Promise<string> => {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!session?.access_token || session.user.id !== uid || !isCurrentUser(uid)) {
      throw new Error('Session changed; please sign in again');
    }
    return session.access_token;
  }, [isCurrentUser]);

  const saveEntry = useCallback(
    async (input: EntryInput, accessToken?: string): Promise<string> => {
      const request = supabase.rpc('save_entry', {
        p_entry: entryPayload(input),
        p_shares: (input.shares ?? []).map((s) => ({ friend_id: s.friendId, amount: s.amount })),
      });
      if (accessToken) request.setHeader('Authorization', `Bearer ${accessToken}`);
      const { data, error } = await request;
      if (error) throw error;
      return data as string;
    },
    []
  );

  /** Fence in-flight pre-write reads and capture write order before awaiting a DB mutation. */
  const startMutation = useCallback((table: DataTable) => ({
    mutSeq: syncTrackerRef.current.beginMutation(table),
    commitGen: syncTrackerRef.current.getCommitGen(table),
  }), []);

  /** Apply a confirmed write locally unless a newer write on `table` already started; reconcile on overlap. */
  const commitLocalWrite = useCallback(
    (uid: string, table: DataTable, token: { mutSeq: number; commitGen: number }, patch: () => void, alwaysReconcile = false) => {
      if (!isCurrentUser(uid)) return;
      const tracker = syncTrackerRef.current;
      tracker.completeMutation(table);
      const latest = tracker.isLatestMutation(table, token.mutSeq);
      if (latest) {
        patch();
      }
      if (!latest || tracker.getCommitGen(table) !== token.commitGen || alwaysReconcile) {
        scheduleTablesReload.current([table], 300);
      }
    },
    [isCurrentUser]
  );

  /** Queue a new entry locally; it syncs when the connection is back. False if it couldn't be stored. */
  const queueEntry = useCallback((entry: Entry): boolean => {
    if (!userId || !isCurrentUser(userId)) return false;
    const next = [...loadOutbox(userId).filter((e) => e.id !== entry.id), entry];
    if (!saveOutbox(userId, next)) return false;
    setOutbox(next);
    return true;
  }, [userId, isCurrentUser]);


  const addEntry = useCallback<AppContextType['addEntry']>(async (input, opts) => {
    // Client-made id: save_entry upserts on id, so a retried or replayed save never duplicates.
    const entry: Entry = {
      occurredAt: new Date().toISOString(), title: '', currency: 'HKD', fxRate: 1, shares: [],
      ...input, id: input.id ?? crypto.randomUUID(),
    };
    if (IS_DEMO_MODE) {
      setEntries((prev) => upsertEntrySorted(prev, entry));
      return { success: true, id: entry.id };
    }
    if (!navigator.onLine && !opts?.onlineOnly && userId) {
      if (!queueEntry(entry)) return { success: false, error: STORAGE_ERROR };
      return { success: true, id: entry.id, queued: true };
    }
    const r = await write('adding entry', async (uid) => {
      const mut = startMutation('entries');
      const token = await getVerifiedAccessToken(uid);
      const savedId = await saveEntry(entry, token);
      const committed = savedId === entry.id ? entry : { ...entry, id: savedId };
      // Immediate UI patch + coalesced background canonical reconcile.
      commitLocalWrite(uid, 'entries', mut, () => {
        setEntries((prev) => upsertEntrySorted(prev, committed));
      }, true);
      return { id: committed.id };
    });
    if (r.success || opts?.onlineOnly || !userId || !isCurrentUser(userId) || !(r.error === OFFLINE_ERROR || isNetworkError(r.error))) return r;
    if (!queueEntry(entry)) return { success: false, error: STORAGE_ERROR };
    return { success: true, id: entry.id, queued: true };
  }, [write, saveEntry, getVerifiedAccessToken, startMutation, commitLocalWrite, queueEntry, userId, isCurrentUser]);

  // Always check authoritative localStorage outbox (another tab or sync may have already flushed it).
  const isQueued = useCallback((id: string) => !!userId && loadOutbox(userId).some((e) => e.id === id), [userId]);
  const updateEntry = useCallback(async (entry: Entry): Promise<Result> => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => upsertEntrySorted(prev, entry));
      return { success: true };
    }
    if (isQueued(entry.id)) {
      return queueEntry({ ...entry, pending: undefined }) ? { success: true } : { success: false, error: STORAGE_ERROR };
    }
    return write('updating entry', async (uid) => {
      const mut = startMutation('entries');
      const token = await getVerifiedAccessToken(uid);
      await saveEntry(entry, token);
      commitLocalWrite(uid, 'entries', mut, () => {
        setEntries((prev) => upsertEntrySorted(prev, entry));
      }, true);
    });
  }, [write, saveEntry, getVerifiedAccessToken, startMutation, commitLocalWrite, isQueued, queueEntry]);
  const deleteEntry = useCallback<AppContextType['deleteEntry']>(async (id) => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => prev.filter((x) => x.id !== id));
      return { success: true, undoable: true };
    }
    if (userId && isQueued(id)) {
      const uid = userId;
      const currentOutbox = loadOutbox(uid);
      const queued = currentOutbox.find((e) => e.id === id);
      if (queued) {
        const next = currentOutbox.filter((e) => e.id !== id);
        if (!saveOutbox(uid, next)) return { success: false, error: STORAGE_ERROR };
        setOutbox(next);
        if (!navigator.onLine) return { success: true };
        // A sync may have sent it, or be sending it now: let that finish, then delete the server copy (no-op if none).
        const sending = sendingRef.current?.id === id ? sendingRef.current.done : null;
        await sending;
        const mut = startMutation('entries');
        try {
          const token = await getVerifiedAccessToken(uid);
          const { error } = await supabase.from('entries').delete().eq('id', id).eq('user_id', uid)
            .setHeader('Authorization', `Bearer ${token}`);
          if (error) throw error;
        } catch (err) {
          // Restore queued copy for `uid` so deletion intent is never silently lost on network error or account switch.
          const restored = [...loadOutbox(uid).filter((e) => e.id !== queued.id), queued];
          saveOutbox(uid, restored);
          if (isCurrentUser(uid)) setOutbox(restored);
          return { success: false, error: toError(err, 'Failed deleting entry') };
        }
        commitLocalWrite(uid, 'entries', mut, () => {
          setEntries((prev) => prev.filter((x) => x.id !== id));
        }, true);
        return { success: true };
      }
    }
    const result = await write('deleting entry', async (uid) => {
      const mut = startMutation('entries');
      const token = await getVerifiedAccessToken(uid);
      ok(await supabase.from('entries').delete().eq('id', id).eq('user_id', uid)
        .setHeader('Authorization', `Bearer ${token}`));
      commitLocalWrite(uid, 'entries', mut, () => {
        setEntries((prev) => prev.filter((x) => x.id !== id));
      });
    });
    return { ...result, undoable: result.success && activeUserId.current === userId };
  }, [write, isQueued, userId, isCurrentUser, getVerifiedAccessToken, startMutation, commitLocalWrite]);

  const restoreEntry = useCallback<AppContextType['restoreEntry']>((entry, ownerId) => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => upsertEntrySorted(prev, entry));
      return Promise.resolve({ success: true });
    }
    const wrongUser = new Error('Sign in as the user who deleted this entry');
    if (activeUserId.current !== ownerId) return Promise.resolve({ success: false, error: wrongUser });
    return write('restoring entry', async (uid) => {
      const mut = startMutation('entries');
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (session?.user.id !== ownerId || !isCurrentUser(uid) || activeUserId.current !== ownerId) throw wrongUser;
      // Pin the verified session for this request even if auth changes before fetch.
      await saveEntry(entry, session.access_token);
      commitLocalWrite(uid, 'entries', mut, () => {
        setEntries((prev) => upsertEntrySorted(prev, entry));
      }, true);
    });
  }, [write, saveEntry, isCurrentUser, startMutation, commitLocalWrite]);

  /** Send queued entries. Stops at the first network failure; a server rejection stays queued for the next try. */
  const flushOutbox = useCallback(async () => {
    if (!userId || !navigator.onLine || flushingRef.current) return;
    const uid = userId;
    const queued = loadOutbox(uid);
    if (!queued.length) return;
    flushingRef.current = true;
    let sent = 0;
    let rejected = 0;
    try {
      for (const { id } of queued) {
        if (!isCurrentUser(uid)) break;
        // Re-read: it may have been deleted or edited since this sync started.
        const e = loadOutbox(uid).find((x) => x.id === id);
        if (!e) continue;
        // Register in-flight BEFORE awaiting getSession so a concurrent delete always waits for this replay.
        let finishSending!: () => void;
        const done = new Promise<void>((resolve) => { finishSending = resolve; });
        sendingRef.current = { id, done };
        try {
          const { data: { session }, error: sessErr } = await supabase.auth.getSession();
          if (sessErr) throw sessErr;
          // save_entry owns rows by auth.uid(): never replay one user's queue under another session.
          if (!session?.access_token || session.user.id !== uid || !isCurrentUser(uid)) break;
          // Re-check outbox after getSession in case the user deleted it while session resolved.
          const latest = loadOutbox(uid).find((x) => x.id === id);
          if (!latest) continue;
          const mut = startMutation('entries');
          const savedId = await saveEntry(latest, session.access_token);
          const committed: Entry = { ...latest, id: savedId, pending: undefined };
          const sentJson = JSON.stringify(latest);
          const currentOutbox = loadOutbox(uid);
          const unchanged = currentOutbox.some((x) => x.id === latest.id && JSON.stringify(x) === sentJson);
          syncTrackerRef.current.completeMutation('entries');
          if (unchanged) {
            // Install the uploaded entry locally BEFORE dropping the outbox copy so a failed follow-up refresh never hides it.
            if (isCurrentUser(uid)) {
              setEntries((prev) => upsertEntrySorted(prev, committed));
            }
            saveOutbox(uid, currentOutbox.filter((x) => x.id !== latest.id || JSON.stringify(x) !== sentJson));
          }
          if (!syncTrackerRef.current.isLatestMutation('entries', mut.mutSeq) ||
              syncTrackerRef.current.getCommitGen('entries') !== mut.commitGen) {
            scheduleTablesReload.current(['entries'], 300);
          }
          sent++;
        } catch (err) {
          if (isNetworkError(err)) break;
          // Server said no (e.g. its category was deleted). It stays queued; the user edits or deletes it.
          console.warn('Queued entry rejected:', err);
          rejected++;
        } finally {
          sendingRef.current = null;
          finishSending();
        }
      }
      // Reconcile canonical DB rows after upload.
      if (sent && isCurrentUser(uid)) await loadTables(['entries']);
    } finally {
      flushingRef.current = false;
      if (isCurrentUser(uid)) {
        setRejectedCount(rejected);
        setOutbox(loadOutbox(uid));
      }
    }
  }, [userId, saveEntry, loadTables, isCurrentUser, startMutation]);

  // Track connectivity; on reconnect sync the outbox and refresh. Retry every 30 s while entries wait (flaky signal fires no event).
  // Same when the app is reopened (throttled once Realtime is joined; refreshes timezone caches on resume).
  useEffect(() => {
    const up = () => {
      setOnline(true);
      void flushOutbox().then(() => loadData());
    };
    const down = () => setOnline(false);
    const reopened = () => {
      if (document.visibilityState !== 'visible') return;
      refreshTimezoneCaches();
      const stale =
        !realtimeJoinedOnceRef.current ||
        realtimeDisconnectedRef.current ||
        Date.now() - lastFullLoadAtRef.current > VISIBILITY_REFRESH_COOLDOWN_MS;
      void flushOutbox().then(() => { if (stale) return loadData(); });
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    document.addEventListener('visibilitychange', reopened);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      document.removeEventListener('visibilitychange', reopened);
    };
  }, [flushOutbox, loadData]);

  useEffect(() => {
    if (!outbox.length) return;
    void flushOutbox();
    const t = setInterval(() => void flushOutbox(), 30_000);
    return () => clearInterval(t);
  }, [outbox.length, flushOutbox]);


  // ---- Accounts ----
  const addAccount = useCallback<AppContextType['addAccount']>(
    (input) => {
      const name = input.name.trim();
      const currency = input.currency ?? 'HKD';
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setAccounts((prev) => upsertByIdSorted(prev, { id, name, currency, archived: false, sort: input.sort ?? prev.length }, compareBySortThenId));
        return Promise.resolve({ success: true, id });
      }
      return write('adding account', async (uid) => {
        const mut = startMutation('accounts');
        const { data, error } = await supabase.from('accounts')
          .insert({ user_id: uid, name, currency, sort: input.sort ?? 0 })
          .select(ACCOUNT_COLS).single();
        if (error) throw error;
        const created = toAccount(data);
        commitLocalWrite(uid, 'accounts', mut, () => {
          setAccounts((prev) => upsertByIdSorted(prev, created, compareBySortThenId));
        });
        return { id: created.id };
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const updateAccount = useCallback<AppContextType['updateAccount']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === id ? { ...a, ...u, name: u.name !== undefined ? u.name.trim() : a.name } : a))
            .sort(compareBySortThenId)
        );
        return Promise.resolve({ success: true });
      }
      return write('updating account', async (uid) => {
        const mut = startMutation('accounts');
        const { data, error } = await supabase.from('accounts')
          .update({ ...(u.name !== undefined && { name: u.name.trim() }), ...(u.currency !== undefined && { currency: u.currency }),
            ...(u.archived !== undefined && { archived: u.archived }), ...(u.sort !== undefined && { sort: u.sort }) })
          .eq('id', id).eq('user_id', uid)
          .select(ACCOUNT_COLS).single();
        if (error) throw error;
        const updated = toAccount(data);
        commitLocalWrite(uid, 'accounts', mut, () => {
          setAccounts((prev) => upsertByIdSorted(prev, updated, compareBySortThenId));
        });
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const deleteAccount = useCallback(
    (id: string) => {
      if (IS_DEMO_MODE) {
        const reason = accountDeleteBlockReason(id, allEntries, subscriptions);
        if (reason) return Promise.resolve({ success: false, error: new Error(reason) });
        setAccounts((prev) => prev.filter((a) => a.id !== id));
        setSubscriptions((prev) => prev.map((s) => (s.accountId === id ? { ...s, accountId: undefined } : s)));
        return Promise.resolve({ success: true });
      }
      return write('deleting account', async (uid) => {
        // Queued offline entries aren't on the server yet; deleting the account would orphan them on sync.
        if (hasAccountReference(id, loadOutbox(uid))) {
          throw new Error('This account has pending offline entries. Sync or remove them first.');
        }
        const accMut = startMutation('accounts');
        const subMut = startMutation('subscriptions');
        const { error } = await supabase.from('accounts').delete().eq('id', id).eq('user_id', uid);
        if (error) throw formatAccountDeleteError(error);
        commitLocalWrite(uid, 'accounts', accMut, () => setAccounts((prev) => prev.filter((a) => a.id !== id)));
        commitLocalWrite(uid, 'subscriptions', subMut, () =>
          setSubscriptions((prev) => prev.map((s) => (s.accountId === id ? { ...s, accountId: undefined } : s)))
        );
      });
    },
    [write, allEntries, subscriptions, startMutation, commitLocalWrite]
  );

  // ---- Categories ----
  const addCategory = useCallback<AppContextType['addCategory']>(
    (input) => {
      const name = input.name.trim();
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setCategories((prev) => upsertByIdSorted(
          prev,
          { id, name, kind: input.kind, icon: input.icon, color: input.color, archived: false, sort: input.sort ?? prev.length },
          compareBySortThenId
        ));
        return Promise.resolve({ success: true, id });
      }
      return write('adding category', async (uid) => {
        const mut = startMutation('categories');
        const { data, error } = await supabase.from('categories')
          .insert({ user_id: uid, name, kind: input.kind, icon: input.icon ?? null, color: input.color ?? null, sort: input.sort ?? 0 })
          .select(CATEGORY_COLS).single();
        if (error) throw error;
        const created = toCategory(data);
        commitLocalWrite(uid, 'categories', mut, () => {
          setCategories((prev) => upsertByIdSorted(prev, created, compareBySortThenId));
        });
        return { id: created.id };
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const updateCategory = useCallback<AppContextType['updateCategory']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        setCategories((prev) =>
          prev.map((c) => (c.id === id ? { ...c, ...u, name: u.name !== undefined ? u.name.trim() : c.name } : c))
            .sort(compareBySortThenId)
        );
        return Promise.resolve({ success: true });
      }
      return write('updating category', async (uid) => {
        const mut = startMutation('categories');
        const { data, error } = await supabase.from('categories')
          .update({ ...(u.name !== undefined && { name: u.name.trim() }), ...(u.kind !== undefined && { kind: u.kind }),
            ...('icon' in u && { icon: u.icon ?? null }), ...('color' in u && { color: u.color ?? null }),
            ...(u.archived !== undefined && { archived: u.archived }), ...(u.sort !== undefined && { sort: u.sort }) })
          .eq('id', id).eq('user_id', uid)
          .select(CATEGORY_COLS).single();
        if (error) throw error;
        const updated = toCategory(data);
        commitLocalWrite(uid, 'categories', mut, () => {
          setCategories((prev) => upsertByIdSorted(prev, updated, compareBySortThenId));
        });
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const deleteCategory = useCallback(
    (id: string) => {
      const patch = () => {
        setCategories((prev) => prev.filter((c) => c.id !== id));
        setEntries((prev) => prev.map((e) => (e.categoryId === id ? { ...e, categoryId: undefined } : e)));
        setSubscriptions((prev) => prev.map((s) => (s.categoryId === id ? { ...s, categoryId: undefined } : s)));
      };
      if (IS_DEMO_MODE) {
        patch();
        return Promise.resolve({ success: true });
      }
      return write('deleting category', async (uid) => {
        const catMut = startMutation('categories');
        const entMut = startMutation('entries');
        const subMut = startMutation('subscriptions');
        ok(await supabase.from('categories').delete().eq('id', id).eq('user_id', uid));
        commitLocalWrite(uid, 'categories', catMut, () => setCategories((prev) => prev.filter((c) => c.id !== id)));
        commitLocalWrite(uid, 'entries', entMut, () =>
          setEntries((prev) => prev.map((e) => (e.categoryId === id ? { ...e, categoryId: undefined } : e)))
        );
        commitLocalWrite(uid, 'subscriptions', subMut, () =>
          setSubscriptions((prev) => prev.map((s) => (s.categoryId === id ? { ...s, categoryId: undefined } : s)))
        );
      });
    },
    [write, startMutation, commitLocalWrite]
  );

  // ---- Trips ----
  const addTrip = useCallback<AppContextType['addTrip']>(
    (input) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        const created: Trip = {
          id,
          name: input.name.trim(),
          icon: input.icon?.trim() || undefined,
          startDate: input.startDate || undefined,
          endDate: input.endDate || undefined,
          defaultCurrency: (input.defaultCurrency ?? 'GBP').trim().toUpperCase() || 'GBP',
          budgetHkd: input.budgetHkd,
          archived: Boolean(input.archived),
        };
        setTrips((prev) => upsertByIdSorted(prev, created, undefined, true));
        return Promise.resolve({ success: true, id });
      }
      return write('adding trip', async (uid) => {
        const mut = startMutation('trips');
        const { data, error } = await supabase.from('trips')
          .insert({ user_id: uid, ...tripRow({ defaultCurrency: 'GBP', archived: false, ...input }) })
          .select(TRIP_COLS).single();
        if (error) throw error;
        const created = toTrip(data);
        commitLocalWrite(uid, 'trips', mut, () => {
          setTrips((prev) => upsertByIdSorted(prev, created, undefined, true));
        });
        return { id: created.id };
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const updateTrip = useCallback<AppContextType['updateTrip']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        if (u.archived) stopAutoTag(id);
        setTrips((prev) =>
          prev.map((t) => (t.id === id ? {
            ...t,
            ...u,
            name: u.name !== undefined ? u.name.trim() : t.name,
            defaultCurrency: u.defaultCurrency !== undefined ? (u.defaultCurrency.trim().toUpperCase() || 'GBP') : t.defaultCurrency,
          } : t))
        );
        return Promise.resolve({ success: true });
      }
      return write('updating trip', async (uid) => {
        const mut = startMutation('trips');
        const { data, error } = await supabase.from('trips')
          .update(tripRow(u))
          .eq('id', id).eq('user_id', uid)
          .select(TRIP_COLS).single();
        if (error) throw error;
        const updated = toTrip(data);
        if (isCurrentUser(uid) && updated.archived) stopAutoTag(id);
        commitLocalWrite(uid, 'trips', mut, () => {
          setTrips((prev) => upsertByIdSorted(prev, updated, undefined, true));
        });
      });
    },
    [write, stopAutoTag, isCurrentUser, startMutation, commitLocalWrite]
  );
  const deleteTrip = useCallback(
    (id: string) => {
      const patch = () => {
        stopAutoTag(id);
        setTrips((prev) => prev.filter((t) => t.id !== id));
        setEntries((prev) => prev.map((e) => (e.tripId === id ? { ...e, tripId: undefined } : e)));
      };
      if (IS_DEMO_MODE) {
        patch();
        return Promise.resolve({ success: true });
      }
      return write('deleting trip', async (uid) => {
        const tripMut = startMutation('trips');
        const entMut = startMutation('entries');
        ok(await supabase.from('trips').delete().eq('id', id).eq('user_id', uid));
        if (isCurrentUser(uid)) stopAutoTag(id);
        commitLocalWrite(uid, 'trips', tripMut, () => setTrips((prev) => prev.filter((t) => t.id !== id)));
        commitLocalWrite(uid, 'entries', entMut, () =>
          setEntries((prev) => prev.map((e) => (e.tripId === id ? { ...e, tripId: undefined } : e)))
        );
      });
    },
    [write, stopAutoTag, isCurrentUser, startMutation, commitLocalWrite]
  );

  // ---- Subscriptions ----
  const addSubscription = useCallback<AppContextType['addSubscription']>(
    (input) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        const created: Subscription = { currency: 'HKD', fxRate: 1, active: true, ...input, id };
        const subErr = subscriptionAccountError(created);
        if (subErr) return Promise.resolve({ success: false, error: new Error(subErr) });
        setSubscriptions((prev) => upsertByIdSorted(prev, created, compareSubByNextDate));
        return Promise.resolve({ success: true, id });
      }
      return write('adding subscription', async (uid) => {
        const mut = startMutation('subscriptions');
        const { data, error } = await supabase.from('subscriptions')
          .insert({ user_id: uid, ...subscriptionRow({ currency: 'HKD', fxRate: 1, active: true, ...input }) })
          .select(SUBSCRIPTION_COLS).single();
        if (error) throw error;
        const created = toSubscription(data);
        commitLocalWrite(uid, 'subscriptions', mut, () => {
          setSubscriptions((prev) => upsertByIdSorted(prev, created, compareSubByNextDate));
        });
        return { id: created.id };
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  const updateSubscription = useCallback<AppContextType['updateSubscription']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        const existing = subscriptions.find((s) => s.id === id);
        if (existing) {
          const next = { ...existing, ...u, nextDate: u.nextDate ?? existing.nextDate };
          const subErr = subscriptionAccountError(next);
          if (subErr) return Promise.resolve({ success: false, error: new Error(subErr) });
        }
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, ...u, nextDate: u.nextDate ?? s.nextDate } : s))
            .sort(compareSubByNextDate)
        );
        return Promise.resolve({ success: true });
      }
      return write('updating subscription', async (uid) => {
        const mut = startMutation('subscriptions');
        const { data, error } = await supabase.from('subscriptions')
          .update(subscriptionRow(u))
          .eq('id', id).eq('user_id', uid)
          .select(SUBSCRIPTION_COLS).single();
        if (error) throw error;
        const updated = toSubscription(data);
        commitLocalWrite(uid, 'subscriptions', mut, () => {
          setSubscriptions((prev) => upsertByIdSorted(prev, updated, compareSubByNextDate));
        });
      });
    },
    [write, subscriptions, startMutation, commitLocalWrite]
  );
  const deleteSubscription = useCallback(
    (id: string) => {
      const patch = () => {
        setSubscriptions((prev) => prev.filter((s) => s.id !== id));
        setEntries((prev) => prev.map((e) => (e.subscriptionId === id ? { ...e, subscriptionId: undefined } : e)));
      };
      if (IS_DEMO_MODE) {
        patch();
        return Promise.resolve({ success: true });
      }
      return write('deleting subscription', async (uid) => {
        const subMut = startMutation('subscriptions');
        const entMut = startMutation('entries');
        ok(await supabase.from('subscriptions').delete().eq('id', id).eq('user_id', uid));
        commitLocalWrite(uid, 'subscriptions', subMut, () => setSubscriptions((prev) => prev.filter((s) => s.id !== id)));
        commitLocalWrite(uid, 'entries', entMut, () =>
          setEntries((prev) => prev.map((e) => (e.subscriptionId === id ? { ...e, subscriptionId: undefined } : e)))
        );
      });
    },
    [write, startMutation, commitLocalWrite]
  );

  // ---- Friends ----
  const addFriend = useCallback<AppContextType['addFriend']>(
    (f) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setFriendRows((prev) => upsertByIdSorted(prev, { id, user_id: userId ?? '', name: f.name, avatar: f.avatar || null }, undefined, true));
        return Promise.resolve({ success: true, id });
      }
      return write('adding friend', async (uid) => {
        const mut = startMutation('friends');
        const { data, error } = await supabase.from('friends')
          .insert({ user_id: uid, name: f.name, avatar: f.avatar || null })
          .select(FRIEND_COLS).single();
        if (error) throw error;
        const created = data as FriendRow;
        commitLocalWrite(uid, 'friends', mut, () => {
          setFriendRows((prev) => upsertByIdSorted(prev, created, undefined, true));
        });
        return { id: created.id };
      });
    },
    [write, userId, startMutation, commitLocalWrite]
  );
  const updateFriend = useCallback<AppContextType['updateFriend']>(
    (friendId, updates) => {
      const row: { name?: string; avatar?: string } = {};
      if (updates.name !== undefined) row.name = updates.name;
      if (updates.avatar !== undefined) row.avatar = updates.avatar;
      if (IS_DEMO_MODE) {
        setFriendRows((prev) => prev.map((f) => (f.id === friendId ? { ...f, ...row } : f)));
        return Promise.resolve({ success: true });
      }
      return write('updating friend', async (uid) => {
        const mut = startMutation('friends');
        const { data, error } = await supabase.from('friends')
          .update(row)
          .eq('id', friendId).eq('user_id', uid)
          .select(FRIEND_COLS).single();
        if (error) throw error;
        const updated = data as FriendRow;
        commitLocalWrite(uid, 'friends', mut, () => {
          setFriendRows((prev) => upsertByIdSorted(prev, updated, undefined, true));
        });
      });
    },
    [write, startMutation, commitLocalWrite]
  );
  // The database refuses to delete a friend that has any entries or shares (it would rewrite history).
  const deleteFriend = useCallback(
    (friendId: string) => {
      if (IS_DEMO_MODE) {
        if (entries.some((e) => e.friendId === friendId || e.shares.some((s) => s.friendId === friendId))) {
          return Promise.resolve({ success: false, error: new Error('This friend has history and cannot be deleted.') });
        }
        setFriendRows((prev) => prev.filter((f) => f.id !== friendId));
        return Promise.resolve({ success: true });
      }
      return write('deleting friend', async (uid) => {
        const mut = startMutation('friends');
        ok(await supabase.from('friends').delete().eq('id', friendId).eq('user_id', uid));
        commitLocalWrite(uid, 'friends', mut, () => {
          setFriendRows((prev) => prev.filter((f) => f.id !== friendId));
        });
      });
    },
    [write, entries, startMutation, commitLocalWrite]
  );
  const getFriendById = useCallback((friendId: string) => indexById(friends).get(friendId), [friends]);

  const value = useMemo<AppContextType>(() => ({
    friends, accounts, categories, trips, activeTripId, setActiveTripId, entries: allEntries, subscriptions, loading, error, isProcessing, refetch: loadData,
    online, pendingCount: outbox.length, rejectedCount,
    addEntry, updateEntry, deleteEntry, restoreEntry,
    addAccount, updateAccount, deleteAccount,
    addCategory, updateCategory, deleteCategory,
    addTrip, updateTrip, deleteTrip,
    addSubscription, updateSubscription, deleteSubscription,
    addFriend, updateFriend, deleteFriend, getFriendById,
  }), [
    friends, accounts, categories, trips, activeTripId, setActiveTripId, allEntries, subscriptions, loading, error, isProcessing, loadData, online, outbox.length, rejectedCount,
    addEntry, updateEntry, deleteEntry, restoreEntry, addAccount, updateAccount, deleteAccount,
    addCategory, updateCategory, deleteCategory, addTrip, updateTrip, deleteTrip, addSubscription, updateSubscription, deleteSubscription,
    addFriend, updateFriend, deleteFriend, getFriendById,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useAppContext(): AppContextType {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return context;
}
