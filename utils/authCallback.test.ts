import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const setSession = vi.hoisted(() => vi.fn(async () => ({ data: {}, error: null })));
const createClient = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const TOKENS = 'access_token=a.b.c&expires_at=1798769020&expires_in=3600&refresh_token=r1&sb=&token_type=bearer&type=signup';

/** Load the app's Supabase client on a page opened at this hash, and return the hash it leaves behind. */
async function openAt(hash: string): Promise<string> {
  const location = { hash };
  vi.stubGlobal('window', {
    location,
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { location.hash = url; } },
  });
  await import('./supabase');
  return location.hash;
}

beforeEach(() => {
  vi.resetModules();
  setSession.mockClear();
  createClient.mockReset().mockReturnValue({ auth: { setSession } });
  vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(['#/dashboard', '#/connect-agent?code=ABCDEF123456'])(
  'signs in from tokens Supabase adds after %s, and keeps that page',
  async (route) => {
    expect(await openAt(`${route}#${TOKENS}`)).toBe(route);
    expect(setSession).toHaveBeenCalledExactlyOnceWith({ access_token: 'a.b.c', refresh_token: 'r1' });
  },
);

it.each([
  '',
  '#/ledger?q=lunch',
  '#/ledger?q=#access_token=only',
  `#${TOKENS}`, // no route in front: supabase-js reads this one itself
])('leaves "%s" alone', async (hash) => {
  expect(await openAt(hash)).toBe(hash);
  expect(setSession).not.toHaveBeenCalled();
});

it.each([['false', 'session'], ['true', 'local']])(
  'with remember me = %s, a new sign-in replaces an older session kept in the other storage',
  async (remember, kept) => {
    const fakeStorage = () => {
      const items = new Map<string, string>();
      return {
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => void items.set(k, v),
        removeItem: (k: string) => void items.delete(k),
      };
    };
    const stores = { local: fakeStorage(), session: fakeStorage() };
    vi.stubGlobal('localStorage', stores.local);
    vi.stubGlobal('sessionStorage', stores.session);
    await openAt('');
    const { storage } = createClient.mock.calls[0][2].auth;

    stores.local.setItem('squareone_remember_me', remember);
    stores[kept === 'local' ? 'session' : 'local'].setItem('token', 'old account');
    storage.setItem('token', 'new account');
    expect(storage.getItem('token')).toBe('new account');
    expect(stores[kept as 'local' | 'session'].getItem('token')).toBe('new account');
    expect(stores[kept === 'local' ? 'session' : 'local'].getItem('token')).toBeNull();
  },
);
