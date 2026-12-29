import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../context/AuthContext';

const request = vi.hoisted(() => vi.fn(() => new Promise<Response>(() => {})));
vi.mock('./supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    storedSession: () => ({ user: { id: 'test' } }),
    supabase: createClient('http://127.0.0.1', 'fake', { global: { fetch: request } }),
  };
});
vi.mock('./demoSeed', () => ({ IS_DEMO_MODE: false }));

it('returns from a slow profile reload after five seconds without sending another request', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    let refresh!: () => Promise<void>;
    function Probe() {
      refresh = useAuth().refreshUser;
      return null;
    }
    renderToStaticMarkup(createElement(AuthProvider, { children: createElement(Probe) }));
    const pending = refresh();
    await vi.advanceTimersByTimeAsync(5000);
    await pending;
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
    vi.useRealTimers();
  }
});
