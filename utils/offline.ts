import type { Entry } from '../types';

/**
 * Offline support: a per-user snapshot of the last good load, and an outbox of new entries
 * saved while offline. Outbox entries carry their own id, so replaying one is an idempotent upsert.
 * ponytail: localStorage (~5 MB). Move to IndexedDB if the snapshot outgrows it.
 */
const key = (kind: 'cache' | 'outbox' | 'profile', uid: string) => `squareone_${kind}_${uid}`;

function read<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** False when storage is full or blocked. */
function write(k: string, value: unknown): boolean {
  try {
    localStorage.setItem(k, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('Offline storage full or blocked:', err);
    return false;
  }
}

export const loadCache = <T>(uid: string): T | null => read<T | null>(key('cache', uid), null);
export const saveCache = (uid: string, snapshot: unknown) => void write(key('cache', uid), snapshot);

/** Defer expensive JSON.stringify cache writes off the active frame / interaction. */
let pendingCacheTimer: ReturnType<typeof setTimeout> | number | null = null;
let pendingCacheIsIdle = false;
let pendingCacheWrite: (() => void) | null = null;
let flushListenersAttached = false;

function cancelPendingCacheTimer(): void {
  if (pendingCacheTimer === null) return;
  if (pendingCacheIsIdle && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
    window.cancelIdleCallback(pendingCacheTimer as number);
  } else {
    clearTimeout(pendingCacheTimer as ReturnType<typeof setTimeout>);
  }
  pendingCacheTimer = null;
  pendingCacheIsIdle = false;
}

/** Synchronously flush any queued idle cache write (e.g. before pagehide/unload). */
export function flushPendingCache(): void {
  cancelPendingCacheTimer();
  const fn = pendingCacheWrite;
  pendingCacheWrite = null;
  fn?.();
}

function ensureFlushListeners(): void {
  if (flushListenersAttached || typeof window === 'undefined') return;
  flushListenersAttached = true;
  window.addEventListener('pagehide', flushPendingCache);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingCache();
  });
}

export const saveCacheIdle = (uid: string, snapshot: unknown) => {
  ensureFlushListeners();
  pendingCacheWrite = () => saveCache(uid, snapshot);
  if (pendingCacheTimer !== null) return;
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    pendingCacheIsIdle = true;
    pendingCacheTimer = window.requestIdleCallback(flushPendingCache, { timeout: 1500 });
  } else {
    pendingCacheIsIdle = false;
    pendingCacheTimer = setTimeout(flushPendingCache, 50);
  }
};

export const loadCachedProfile = <T>(uid: string): T | null => read<T | null>(key('profile', uid), null);
export const saveCachedProfile = (uid: string, profile: unknown) => void write(key('profile', uid), profile);

/** Drop every user's snapshot and cached profile (on sign-out). Outboxes stay so unsynced entries are never lost. */
export const clearCaches = () => {
  cancelPendingCacheTimer();
  pendingCacheWrite = null;
  Object.keys(localStorage)
    .filter((k) => k.startsWith('squareone_cache_') || k.startsWith('squareone_profile_'))
    .forEach((k) => localStorage.removeItem(k));
};

export const loadOutbox = (uid: string): Entry[] => read<Entry[]>(key('outbox', uid), []);
export const saveOutbox = (uid: string, entries: Entry[]) => write(key('outbox', uid), entries);

/** True when a failed request never reached the server (offline, flaky signal). */
export const isNetworkError = (err: unknown): boolean =>
  (typeof navigator !== 'undefined' && navigator.onLine === false) ||
  /failed to fetch|networkerror|load failed|network request failed/i.test(String((err as { message?: string })?.message ?? err));

/** Server entries plus queued ones (marked pending), ordered exactly like Postgres (occurred_at DESC, id ASC). */
export function mergePending(server: Entry[], outbox: Entry[]): Entry[] {
  if (outbox.length === 0) return server;
  const known = new Set(server.map((e) => e.id));
  const pending = outbox.filter((e) => !known.has(e.id)).map((e) => ({ ...e, pending: true }));
  return [...pending, ...server].sort((a, b) => {
    const dt = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
    if (dt !== 0) return dt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
