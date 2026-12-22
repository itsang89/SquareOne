import { describe, expect, it } from 'vitest';
import { clearCaches, flushPendingCache, isNetworkError, loadCache, mergePending, saveCacheIdle } from './offline';
import type { Entry } from '../types';

const e = (id: string, occurredAt: string): Entry =>
  ({ id, kind: 'expense', occurredAt, title: '', amount: 1, currency: 'HKD', fxRate: 1, shares: [] });

function installMockStorage() {
  const store = new Map<string, string>();
  const mock: Storage = {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => [...store.keys()][i] ?? null,
    removeItem: (k: string) => { store.delete(k); },
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  const proxy = new Proxy(mock, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_, prop) =>
      typeof prop === 'string' && store.has(prop)
        ? { enumerable: true, configurable: true, value: store.get(prop) }
        : undefined,
  });
  Object.defineProperty(globalThis, 'localStorage', { value: proxy, configurable: true });
  return store;
}

describe('offline outbox', () => {
  it('merges queued entries newest first, breaks timestamp ties by id ASC, and drops ones the server already has', () => {
    const server = [
      e('s2', '2026-11-20T10:00:00+00:00'),
      e('s1', '2026-11-18T10:00:00+00:00'),
    ];
    const merged = mergePending(server, [
      e('a0', '2026-11-20T10:00:00.000Z'),
      e('q1', '2026-11-19T10:00:00.000Z'),
      e('s2', '2026-11-20T10:00:00.000Z'),
    ]);
    expect(merged.map((x) => [x.id, !!x.pending])).toEqual([
      ['a0', true],
      ['s2', false],
      ['q1', true],
      ['s1', false],
    ]);
    expect(mergePending(server, [])).toBe(server);
  });

  it('recognises network failures but not server rejections', () => {
    expect(isNetworkError(new Error('TypeError: Failed to fetch'))).toBe(true);
    expect(isNetworkError({ message: 'Load failed' })).toBe(true);
    expect(isNetworkError({ message: 'violates check constraint' })).toBe(false);
  });

  it('flushes queued idle cache writes on demand and cancels them on clearCaches', () => {
    installMockStorage();
    saveCacheIdle('user-a', { ok: 1 });
    flushPendingCache();
    expect(loadCache<{ ok: number }>('user-a')).toEqual({ ok: 1 });

    // Queuing a write then signing out (clearCaches) must cancel it so it never writes back.
    saveCacheIdle('user-a', { ok: 2 });
    clearCaches();
    flushPendingCache();
    expect(loadCache('user-a')).toBeNull();
  });
});
