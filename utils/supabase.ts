import { createClient, type Session } from '@supabase/supabase-js';
import { IS_DEMO_MODE } from './demoSeed';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables. Please set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY');
}

/** Demo mode never reaches the configured project, whichever screen asks. */
const demoFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ message: 'Demo mode: nothing is sent to Supabase.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  ...(IS_DEMO_MODE && { global: { fetch: demoFetch } }),
  auth: {
    storage: {
      getItem: (key: string) => {
        const value = localStorage.getItem(key);
        if (value) return value;
        return sessionStorage.getItem(key);
      },
      setItem: (key: string, value: string) => {
        const rememberMe = localStorage.getItem('squareone_remember_me') !== 'false';
        const [keep, drop] = rememberMe ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
        keep.setItem(key, value);
        drop.removeItem(key); // an older account's session left there could win over this one
      },
      removeItem: (key: string) => {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      }
    },
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true
  }
});

/**
 * Google/Apple sign-in and email links return to `/#/dashboard#access_token=…`. supabase-js only reads tokens from a
 * hash with no route in front, so take them out of the URL and sign in here, before the router reads the hash.
 */
if (typeof window !== 'undefined') {
  const [, route, callback] = /^(#\/[^#]*)#(.+)$/.exec(window.location.hash) ?? [];
  const tokens = new URLSearchParams(callback);
  const access_token = tokens.get('access_token');
  const refresh_token = tokens.get('refresh_token');
  if (access_token && refresh_token) {
    window.history.replaceState(window.history.state, '', route);
    void supabase.auth.setSession({ access_token, refresh_token }).then(({ error }) => {
      if (error) console.error('Sign-in from link failed:', error.message);
    });
  }
}

/** supabase-js default key for the saved session. */
const SESSION_KEY = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;

/** The saved session as-is, without refreshing it. Keeps you signed in offline after the access token expires. */
export function storedSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

/** Forget the saved session on this device (for sign-out when the server can't be reached). */
export function clearStoredSession(): void {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}
