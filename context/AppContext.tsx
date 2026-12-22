import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import type {
  Account, Category, Entry, EntryInput, Friend, Subscription, SubscriptionInput, Trip, TripInput,
} from '../types';
import { friendBalancesMap, getLastActivity } from '../utils/calculations';
import { supabase } from '../utils/supabase';
import { isNetworkError, loadCache, loadOutbox, mergePending, saveCache, saveOutbox } from '../utils/offline';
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

const REALTIME_TABLES = ['friends', 'accounts', 'categories', 'trips', 'entries', 'entry_shares', 'subscriptions'];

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
  useLayoutEffect(() => {
    activeUserId.current = userId;
    clearActions();
  }, [userId, clearActions]);
  const flushingRef = useRef(false);
  /** The queued entry being sent right now, so a delete can wait for it. */
  const sendingRef = useRef<{ id: string; done: Promise<unknown> } | null>(null);
  const [rejectedCount, setRejectedCount] = useState(0);
  /** Tracks which user ID has already had its first data load, so background refreshes don't show skeletons. */
  const loadedUserIdRef = useRef<string | null>(null);
  /** Shared debounce timer for all Realtime subscription callbacks. */
  const realtimeRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadData = useCallback(async (): Promise<Entry[] | null> => {
    if (IS_DEMO_MODE) {
      setLoading(false);
      return null;
    }
    if (!user) {
      setFriendRows([]); setAccounts([]); setCategories([]); setTrips([]); setEntries([]); setSubscriptions([]); setOutbox([]);
      setLoading(false);
      loadedUserIdRef.current = null;
      return null;
    }

    // Only show the loading skeleton on the first fetch for this user identity.
    const isFirstLoad = loadedUserIdRef.current !== user.id;
    loadedUserIdRef.current = user.id;
    if (isFirstLoad) {
      // Show the last good snapshot straight away; the fetch below refreshes it.
      // Always replace: never leave the previous user's rows on screen.
      const cached = loadCache<Snapshot>(user.id);
      setFriendRows(cached?.friendRows ?? []); setAccounts(cached?.accounts ?? []); setCategories(cached?.categories ?? []);
      setTrips(cached?.trips ?? []); setEntries(cached?.entries ?? []); setSubscriptions(cached?.subscriptions ?? []);
      setOutbox(loadOutbox(user.id));
      setLoading(!cached);
    }
    if (!navigator.onLine) { setLoading(false); return null; }
    try {
      const uid = user.id;
      const [friendsRes, accountsRes, categoriesRes, tripsRes, entriesRes, subsRes] = await Promise.all([
        fetchAll<FriendRow>((a, b) => supabase.from('friends').select('*').eq('user_id', uid)
          .order('created_at', { ascending: false }).order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('accounts').select('*').eq('user_id', uid)
          .order('sort').order('created_at').order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('categories').select('*').eq('user_id', uid)
          .order('sort').order('created_at').order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('trips').select('*').eq('user_id', uid)
          .order('created_at', { ascending: false }).order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('entries').select('*, entry_shares(friend_id, amount)').eq('user_id', uid)
          .order('occurred_at', { ascending: false }).order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('subscriptions').select('*').eq('user_id', uid)
          .order('next_date').order('id').range(a, b)),
      ]);

      if (loadedUserIdRef.current !== uid) return null; // user changed mid-fetch: drop stale results
      // Tolerate missing `trips` table if frontend deploys ahead of SQL migration.
      const tripsMissing = tripsRes.error?.message?.includes('trips');
      const failures = [friendsRes, accountsRes, categoriesRes, tripsMissing ? { error: null } : tripsRes, entriesRes, subsRes]
        .map((r) => r.error?.message).filter(Boolean);
      failures.forEach((m) => console.warn('Error loading data:', m));
      // Surface a recoverable error; successful results below are still applied.
      setError(failures.length ? new Error(failures.join('; ')) : null);

      // Never overwrite a good snapshot with [] when only one query failed.
      if (!friendsRes.error) setFriendRows(friendsRes.data);
      if (!accountsRes.error) setAccounts(accountsRes.data.map(toAccount));
      if (!categoriesRes.error) setCategories(categoriesRes.data.map(toCategory));
      if (!tripsRes.error) setTrips(tripsRes.data.map(toTrip));
      const loaded = entriesRes.error ? null : entriesRes.data.map(toEntry);
      if (loaded) setEntries(loaded);
      if (!subsRes.error) setSubscriptions(subsRes.data.map(toSubscription));
      if (!failures.length) {
        saveCache(uid, {
          friendRows: friendsRes.data, accounts: accountsRes.data.map(toAccount), categories: categoriesRes.data.map(toCategory),
          trips: tripsRes.error ? [] : tripsRes.data.map(toTrip),
          entries: entriesRes.data.map(toEntry), subscriptions: subsRes.data.map(toSubscription),
        } satisfies Snapshot);
      }
      return loaded;
    } catch (err: unknown) {
      console.error('Unexpected error loading data:', err);
      if (!isNetworkError(err)) setError(toError(err, 'Failed to load data'));
      return null;
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Realtime: every table feeds one debounced refresh.
  useEffect(() => {
    if (!user || IS_DEMO_MODE) return;
    const schedule = () => {
      if (realtimeRefreshTimer.current) clearTimeout(realtimeRefreshTimer.current);
      realtimeRefreshTimer.current = setTimeout(() => void loadData(), 400);
    };
    const channels = REALTIME_TABLES.map((table) =>
      supabase
        .channel(`${table}-changes`)
        .on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${user.id}` }, schedule)
        .subscribe()
    );
    return () => {
      if (realtimeRefreshTimer.current) {
        clearTimeout(realtimeRefreshTimer.current);
        realtimeRefreshTimer.current = null;
      }
      channels.forEach((c) => supabase.removeChannel(c));
    };
  }, [user, loadData]);

  const allEntries = useMemo(() => mergePending(entries, outbox), [entries, outbox]);

  const friends = useMemo<Friend[]>(() => {
    const balances = friendBalancesMap(allEntries);
    return friendRows.map((f) => {
      const balance = balances.get(f.id) ?? 0;
      return {
        id: f.id, user_id: f.user_id, name: f.name, avatar: f.avatar || '', balance,
        lastActivity: getLastActivity(f.id, allEntries),
        status: Math.abs(balance) < 0.01 ? 'settled' : 'active',
      };
    });
  }, [friendRows, allEntries]);

  /** Run a write for the signed-in user, then reload. Never throws. */
  const write = useCallback(
    async <T extends object = object>(label: string, fn: (uid: string) => Promise<T | void>): Promise<Result & T> => {
      if (!user) return { success: false, error: new Error('User not authenticated') } as Result & T;
      if (!navigator.onLine) return { success: false, error: OFFLINE_ERROR } as Result & T;
      setIsProcessing(true);
      try {
        const extra = await fn(user.id);
        await loadData();
        return { success: true, ...(extra ?? {}) } as Result & T;
      } catch (err: unknown) {
        console.error(`Error ${label}:`, err);
        return { success: false, error: toError(err, `Failed ${label}`) } as Result & T;
      } finally {
        setIsProcessing(false);
      }
    },
    [user, loadData]
  );

  const ok = ({ error }: { error: { message: string } | null }) => {
    if (error) throw error;
  };

  // ---- Entries ----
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

  /** Queue a new entry locally; it syncs when the connection is back. False if it couldn't be stored. */
  const queueEntry = useCallback((entry: Entry): boolean => {
    if (!user) return false;
    const next = [...loadOutbox(user.id).filter((e) => e.id !== entry.id), entry];
    if (!saveOutbox(user.id, next)) return false;
    setOutbox(next);
    return true;
  }, [user]);


  const addEntry = useCallback<AppContextType['addEntry']>(async (input, opts) => {
    // Client-made id: save_entry upserts on id, so a retried or replayed save never duplicates.
    const entry: Entry = {
      occurredAt: new Date().toISOString(), title: '', currency: 'HKD', fxRate: 1, shares: [],
      ...input, id: input.id ?? crypto.randomUUID(),
    };
    if (IS_DEMO_MODE) {
      setEntries((prev) => [entry, ...prev.filter((x) => x.id !== entry.id)].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
      return { success: true, id: entry.id };
    }
    const r = await write('adding entry', async () => ({ id: await saveEntry(entry) }));
    if (r.success || opts?.onlineOnly || !user || !(r.error === OFFLINE_ERROR || isNetworkError(r.error))) return r;
    if (!queueEntry(entry)) return { success: false, error: STORAGE_ERROR };
    return { success: true, id: entry.id, queued: true };
  }, [write, saveEntry, queueEntry, user]);

  // A still-queued entry is edited or deleted in the queue; anything else goes to the server.
  const isQueued = useCallback((id: string) => !!user && loadOutbox(user.id).some((e) => e.id === id), [user]);
  const updateEntry = useCallback(async (entry: Entry): Promise<Result> => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => prev.map((x) => (x.id === entry.id ? entry : x)).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
      return { success: true };
    }
    if (isQueued(entry.id)) {
      return queueEntry({ ...entry, pending: undefined }) ? { success: true } : { success: false, error: STORAGE_ERROR };
    }
    return write('updating entry', async () => { await saveEntry(entry); });
  }, [write, saveEntry, isQueued, queueEntry]);
  const deleteEntry = useCallback<AppContextType['deleteEntry']>(async (id) => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => prev.filter((x) => x.id !== id));
      return { success: true, undoable: true };
    }
    if (user && isQueued(id)) {
      const queued = loadOutbox(user.id).find((e) => e.id === id)!;
      const next = loadOutbox(user.id).filter((e) => e.id !== id);
      if (!saveOutbox(user.id, next)) return { success: false, error: STORAGE_ERROR };
      setOutbox(next);
      if (!navigator.onLine) return { success: true };
      // A sync may have sent it, or be sending it now: let that finish, then delete the server copy (no-op if none).
      const sending = sendingRef.current?.id === id ? sendingRef.current.done : null;
      await sending;
      const { error } = await supabase.from('entries').delete().eq('id', id).eq('user_id', user.id);
      if (error) {
        queueEntry(queued); // keep it visible so it can be deleted again
        return { success: false, error: toError(error, 'Failed deleting entry') };
      }
      if (sending) await loadData();
      return { success: true };
    }
    const result = await write('deleting entry', async (uid) => {
      ok(await supabase.from('entries').delete().eq('id', id).eq('user_id', uid));
    });
    return { ...result, undoable: result.success && activeUserId.current === user?.id };
  }, [write, isQueued, queueEntry, loadData, user]);

  const restoreEntry = useCallback<AppContextType['restoreEntry']>((entry, ownerId) => {
    if (IS_DEMO_MODE) {
      setEntries((prev) => [entry, ...prev.filter((x) => x.id !== entry.id)].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
      return Promise.resolve({ success: true });
    }
    const wrongUser = new Error('Sign in as the user who deleted this entry');
    if (activeUserId.current !== ownerId) return Promise.resolve({ success: false, error: wrongUser });
    return write('restoring entry', async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id !== ownerId || activeUserId.current !== ownerId) throw wrongUser;
      // Pin the verified session for this request even if auth changes before fetch.
      await saveEntry(entry, session.access_token);
    });
  }, [write, saveEntry]);

  /** Send queued entries. Stops at the first network failure; a server rejection stays queued for the next try. */
  const flushOutbox = useCallback(async () => {
    if (!user || !navigator.onLine || flushingRef.current) return;
    const queued = loadOutbox(user.id);
    if (!queued.length) return;
    flushingRef.current = true;
    const uid = user.id;
    let sent = 0;
    let rejected = 0;
    try {
      for (const { id } of queued) {
        // Re-read: it may have been deleted or edited since this sync started.
        const e = loadOutbox(uid).find((x) => x.id === id);
        if (!e) continue;
        // save_entry owns rows by auth.uid(): never replay one user's queue under another session.
        if ((await supabase.auth.getSession()).data.session?.user.id !== uid) break;
        try {
          const sending = saveEntry(e);
          sendingRef.current = { id, done: sending.catch(() => undefined) };
          await sending;
          // Drop it only if unchanged since we sent it; an edit made meanwhile stays queued and syncs next round.
          const sentJson = JSON.stringify(e);
          saveOutbox(uid, loadOutbox(uid).filter((x) => x.id !== e.id || JSON.stringify(x) !== sentJson));
          sent++;
        } catch (err) {
          if (isNetworkError(err)) break;
          // Server said no (e.g. its category was deleted). It stays queued; the user edits or deletes it.
          console.warn('Queued entry rejected:', err);
          rejected++;
        } finally {
          sendingRef.current = null;
        }
      }
      // Load server rows before dropping pending copies, so an open entry never flickers to "not found".
      if (sent) await loadData();
    } finally {
      flushingRef.current = false;
      setRejectedCount(rejected);
      setOutbox(loadOutbox(uid));
    }
  }, [user, saveEntry, loadData]);

  // Track connectivity; on reconnect sync the outbox and refresh. Retry every 30 s while entries wait (flaky signal fires no event).
  // Same when the app is reopened: Realtime never replays what changed while the phone or laptop slept.
  useEffect(() => {
    const refresh = () => void flushOutbox().then(() => loadData());
    const up = () => { setOnline(true); refresh(); };
    const down = () => setOnline(false);
    const reopened = () => { if (document.visibilityState === 'visible') refresh(); };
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
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setAccounts((prev) => [...prev, { id, name: input.name.trim(), currency: input.currency ?? 'HKD', archived: false, sort: input.sort ?? prev.length }]);
        return Promise.resolve({ success: true, id });
      }
      return write('adding account', async (uid) => {
        const { data, error } = await supabase.from('accounts')
          .insert({ user_id: uid, name: input.name.trim(), currency: input.currency ?? 'HKD', sort: input.sort ?? 0 })
          .select('id').single();
        if (error) throw error;
        return { id: data.id as string };
      });
    },
    [write]
  );
  const updateAccount = useCallback<AppContextType['updateAccount']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, ...u, name: u.name !== undefined ? u.name.trim() : a.name } : a)));
        return Promise.resolve({ success: true });
      }
      return write('updating account', async (uid) => ok(await supabase.from('accounts')
        .update({ ...(u.name !== undefined && { name: u.name.trim() }), ...(u.currency !== undefined && { currency: u.currency }),
          ...(u.archived !== undefined && { archived: u.archived }), ...(u.sort !== undefined && { sort: u.sort }) })
        .eq('id', id).eq('user_id', uid)));
    },
    [write]
  );
  const deleteAccount = useCallback(
    (id: string) => {
      if (IS_DEMO_MODE) {
        setAccounts((prev) => prev.filter((a) => a.id !== id));
        return Promise.resolve({ success: true });
      }
      return write('deleting account', async (uid) => ok(await supabase.from('accounts').delete().eq('id', id).eq('user_id', uid)));
    },
    [write]
  );

  // ---- Categories ----
  const addCategory = useCallback<AppContextType['addCategory']>(
    (input) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setCategories((prev) => [...prev, { id, name: input.name.trim(), kind: input.kind, icon: input.icon, color: input.color, archived: false, sort: input.sort ?? prev.length }]);
        return Promise.resolve({ success: true, id });
      }
      return write('adding category', async (uid) => {
        const { data, error } = await supabase.from('categories')
          .insert({ user_id: uid, name: input.name.trim(), kind: input.kind, icon: input.icon ?? null, color: input.color ?? null, sort: input.sort ?? 0 })
          .select('id').single();
        if (error) throw error;
        return { id: data.id as string };
      });
    },
    [write]
  );
  const updateCategory = useCallback<AppContextType['updateCategory']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...u, name: u.name !== undefined ? u.name.trim() : c.name } : c)));
        return Promise.resolve({ success: true });
      }
      return write('updating category', async (uid) => ok(await supabase.from('categories')
        .update({ ...(u.name !== undefined && { name: u.name.trim() }), ...(u.kind !== undefined && { kind: u.kind }),
          ...('icon' in u && { icon: u.icon ?? null }), ...('color' in u && { color: u.color ?? null }),
          ...(u.archived !== undefined && { archived: u.archived }), ...(u.sort !== undefined && { sort: u.sort }) })
        .eq('id', id).eq('user_id', uid)));
    },
    [write]
  );
  const deleteCategory = useCallback(
    (id: string) => {
      if (IS_DEMO_MODE) {
        setCategories((prev) => prev.filter((c) => c.id !== id));
        return Promise.resolve({ success: true });
      }
      return write('deleting category', async (uid) => ok(await supabase.from('categories').delete().eq('id', id).eq('user_id', uid)));
    },
    [write]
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
        setTrips((prev) => [created, ...prev]);
        return Promise.resolve({ success: true, id });
      }
      return write('adding trip', async (uid) => {
        const { data, error } = await supabase.from('trips')
          .insert({ user_id: uid, ...tripRow({ defaultCurrency: 'GBP', archived: false, ...input }) })
          .select('id').single();
        if (error) throw error;
        return { id: data.id as string };
      });
    },
    [write]
  );
  const updateTrip = useCallback<AppContextType['updateTrip']>(
    async (id, u) => {
      if (IS_DEMO_MODE) {
        if (u.archived) stopAutoTag(id);
        setTrips((prev) => prev.map((t) => (t.id === id ? { ...t, ...u, name: u.name !== undefined ? u.name.trim() : t.name } : t)));
        return { success: true };
      }
      const r = await write('updating trip', async (uid) => ok(await supabase.from('trips')
        .update(tripRow(u))
        .eq('id', id).eq('user_id', uid)));
      if (r.success && u.archived) stopAutoTag(id);
      return r;
    },
    [write, stopAutoTag]
  );
  const deleteTrip = useCallback(
    async (id: string): Promise<Result> => {
      if (IS_DEMO_MODE) {
        stopAutoTag(id);
        setTrips((prev) => prev.filter((t) => t.id !== id));
        setEntries((prev) => prev.map((e) => (e.tripId === id ? { ...e, tripId: undefined } : e)));
        return { success: true };
      }
      const r = await write('deleting trip', async (uid) => ok(await supabase.from('trips').delete().eq('id', id).eq('user_id', uid)));
      if (r.success) stopAutoTag(id);
      return r;
    },
    [write, stopAutoTag]
  );

  // ---- Subscriptions ----
  const addSubscription = useCallback<AppContextType['addSubscription']>(
    (input) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setSubscriptions((prev) => [...prev, { currency: 'HKD', fxRate: 1, active: true, ...input, id }]);
        return Promise.resolve({ success: true, id });
      }
      return write('adding subscription', async (uid) => {
        const { data, error } = await supabase.from('subscriptions')
          .insert({ user_id: uid, ...subscriptionRow({ currency: 'HKD', fxRate: 1, active: true, ...input }) })
          .select('id').single();
        if (error) throw error;
        return { id: data.id as string };
      });
    },
    [write]
  );
  const updateSubscription = useCallback<AppContextType['updateSubscription']>(
    (id, u) => {
      if (IS_DEMO_MODE) {
        setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, ...u, nextDate: u.nextDate ?? s.nextDate } : s)));
        return Promise.resolve({ success: true });
      }
      return write('updating subscription', async (uid) =>
        ok(await supabase.from('subscriptions').update(subscriptionRow(u)).eq('id', id).eq('user_id', uid)));
    },
    [write]
  );
  const deleteSubscription = useCallback(
    (id: string) => {
      if (IS_DEMO_MODE) {
        setSubscriptions((prev) => prev.filter((s) => s.id !== id));
        return Promise.resolve({ success: true });
      }
      return write('deleting subscription', async (uid) => ok(await supabase.from('subscriptions').delete().eq('id', id).eq('user_id', uid)));
    },
    [write]
  );

  // ---- Friends ----
  const addFriend = useCallback<AppContextType['addFriend']>(
    (f) => {
      if (IS_DEMO_MODE) {
        const id = crypto.randomUUID();
        setFriendRows((prev) => [{ id, user_id: user?.id ?? '', name: f.name, avatar: f.avatar || null }, ...prev]);
        return Promise.resolve({ success: true, id });
      }
      return write('adding friend', async (uid) => {
        const { data, error } = await supabase.from('friends').insert({ user_id: uid, name: f.name, avatar: f.avatar || null }).select('id').single();
        if (error) throw error;
        return { id: data.id as string };
      });
    },
    [write, user]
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
      return write('updating friend', async (uid) => ok(await supabase.from('friends').update(row).eq('id', friendId).eq('user_id', uid)));
    },
    [write]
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
      return write('deleting friend', async (uid) => ok(await supabase.from('friends').delete().eq('id', friendId).eq('user_id', uid)));
    },
    [write, entries]
  );
  const getFriendById = useCallback((friendId: string) => friends.find((f) => f.id === friendId), [friends]);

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
