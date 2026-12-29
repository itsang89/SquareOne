import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, initTheme, type Theme } from './theme';

/** Fake browser: a body class list, storage, and a device colour scheme that can change while the app is open. */
function setup(stored: Theme) {
  const classes = new Set<string>();
  const store = new Map([['squareone_theme', stored as string]]);
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('document', {
    body: {
      classList: {
        add: (c: string) => classes.add(c),
        remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
      },
    },
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  vi.stubGlobal('window', { matchMedia: () => media });
  const setDeviceDark = (dark: boolean) => {
    media.matches = dark;
    media.dispatchEvent(new Event('change'));
  };
  return { classes, store, setDeviceDark };
}

afterEach(() => vi.unstubAllGlobals());

describe('initTheme', () => {
  it('follows the device while the theme is System', () => {
    const { classes, store, setDeviceDark } = setup('system');
    initTheme();
    expect([...classes]).toEqual(['light']);
    setDeviceDark(true);
    expect([...classes]).toEqual(['dark']);
    setDeviceDark(false);
    expect([...classes]).toEqual(['light']);
    expect(store.get('squareone_theme')).toBe('system');
  });

  it('ignores device changes for a fixed theme, including one picked after startup', () => {
    const { classes, setDeviceDark } = setup('system');
    initTheme();
    applyTheme('light');
    setDeviceDark(true);
    expect([...classes]).toEqual(['light']);
  });
});
