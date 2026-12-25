/** Shared lazy route loaders so App.tsx and navigation prefetching use the exact same chunk imports. */
export const routeLoaders = {
  '/login': () => import('../screens/Login'),
  '/dashboard': () => import('../screens/Home'),
  '/friends': () => import('../screens/Friends'),
  '/friends/:id': () => import('../screens/FriendDetail'),
  '/add': () => import('../screens/AddEntry'),
  '/ledger': () => import('../screens/Ledger'),
  '/wallet': () => import('../screens/Wallet'),
  '/charts': () => import('../screens/Charts'),
  '/settings/categories': () => import('../screens/Categories'),
  '/trips': () => import('../screens/Trips'),
  '/settings/subscriptions': () => import('../screens/Subscriptions'),
  '/profile': () => import('../screens/Profile'),
  '/profile/agent-access': () => import('../screens/AgentAccess'),
  '/profile/import': () => import('../screens/ImportMoneyPlus'),
  '/connect-agent': () => import('../screens/ConnectAgent'),
} as const;

export type RouteKey = keyof typeof routeLoaders;

const prefetched = new Set<string>();

/** Warm a lazy route chunk on hover/focus/touchstart so tab switches don't wait on network. */
export function prefetchRoute(path: string): void {
  const base = path.split('?')[0];
  const key = (base in routeLoaders ? base : base.startsWith('/entry/') ? '/add' : base.startsWith('/friends/') ? '/friends/:id' : null) as RouteKey | null;
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  void routeLoaders[key]().catch(() => { prefetched.delete(key); });
}

let corePrefetched = false;

/** Warm every main tab and the most-visited screens during browser idle time after initial paint. */
export function prefetchCoreRoutes(): void {
  if (corePrefetched || typeof window === 'undefined') return;
  corePrefetched = true;
  const run = () => {
    prefetchRoute('/dashboard');
    prefetchRoute('/add');
    prefetchRoute('/ledger');
    prefetchRoute('/wallet');
    prefetchRoute('/friends');
    prefetchRoute('/charts');
  };
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    setTimeout(run, 800);
  }
}
