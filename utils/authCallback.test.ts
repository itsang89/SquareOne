import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const setSession = vi.hoisted(() => vi.fn(async () => ({ data: {}, error: null })));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { setSession } }) }));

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
