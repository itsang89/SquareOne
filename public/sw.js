/* global self, caches, fetch, URL, Response */
// Offline app shell. Registered with ?v=<entry chunk path>, so every deploy installs a fresh copy.
// Pages: network first, cached copy when offline. Hashed assets and fonts: cache first.
// Supabase and other cross-origin calls are never touched.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `squareone-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Precache the shell + every built file for this VERSION only, so a mid-deploy fetch can never mix builds.
    const [manifestRes, shellRes] = await Promise.all([
      fetch('/asset-manifest.json', { cache: 'no-store' }),
      fetch('/', { cache: 'no-store' }),
    ]);
    if (!manifestRes.ok || !shellRes.ok) throw new Error('Install fetch failed');
    const [manifest, shellHtml] = await Promise.all([manifestRes.json(), shellRes.clone().text()]);
    const files = new Set();
    for (const chunk of Object.values(manifest)) {
      [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])].forEach((f) => files.add(`/${f}`));
    }
    const versionPath = VERSION.startsWith('/') ? VERSION : `/${VERSION}`;
    if (VERSION !== 'dev' && (!files.has(versionPath) || !shellHtml.includes(versionPath))) {
      throw new Error('Build mismatch during SW install');
    }
    await cache.addAll([...files]);
    await cache.put('/', shellRes);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Keep the single previous build cache so already-open tabs can still load its immutable lazy chunks.
    const names = (await caches.keys()).filter((n) => n !== CACHE && n.startsWith('squareone-'));
    const toDelete = names.length > 1 ? names.slice(0, -1) : [];
    await Promise.all(toDelete.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== self.location.origin && !font) return;

  if (request.mode === 'navigate') {
    // Network-first keeps each version's HTML paired with its precached JS chunks;
    // only refresh CACHE's '/' when the HTML actually references this worker's VERSION entry chunk.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(request);
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('text/html')) {
          const copy = res.clone();
          event.waitUntil((async () => {
            const html = await copy.clone().text();
            const versionPath = VERSION.startsWith('/') ? VERSION : `/${VERSION}`;
            if (VERSION === 'dev' || html.includes(versionPath)) {
              await cache.put('/', copy);
            }
          })());
          return res;
        }
        return (await cache.match('/', { ignoreVary: true })) ?? res;
      } catch {
        return (await cache.match('/', { ignoreVary: true })) ?? new Response('Offline', { status: 503 });
      }
    })());
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((hit) => hit ?? fetch(request).then((res) => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request, copy)); }
      return res;
    })),
  );
});
