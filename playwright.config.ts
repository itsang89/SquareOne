import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4317';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: origin,
    channel: 'chrome',
    locale: 'en-HK',
    timezoneId: 'Asia/Hong_Kong',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run dev -- --mode mock --port 4317 --strictPort',
    url: origin,
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: 'http://127.0.0.1:9', VITE_SUPABASE_ANON_KEY: 'mock-only' },
  },
});
