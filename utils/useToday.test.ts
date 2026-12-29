import { expect, it, vi } from 'vitest';
import { useToday } from '../hooks/useToday';

const changed = vi.fn();
let unsubscribe: () => void;
vi.mock('react', () => ({
  useSyncExternalStore: (subscribe: (cb: () => void) => () => void, snapshot: () => string) => {
    unsubscribe = subscribe(() => changed(snapshot()));
    return snapshot();
  },
}));

it('ticks at consecutive local midnights including the 23-hour UK day without focus events', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/London';
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  vi.useFakeTimers({ now: new Date(2027, 2, 27, 23, 59, 59) });
  try {
    expect(useToday()).toBe('2027-03-27');
    vi.advanceTimersByTime(1000);
    expect(changed).toHaveBeenLastCalledWith('2027-03-28');
    vi.advanceTimersByTime(23 * 3600000);
    expect(changed).toHaveBeenLastCalledWith('2027-03-29');
    vi.setSystemTime(new Date(2027, 2, 30, 23, 59, 59));
    window.dispatchEvent(new Event('focus'));
    expect(changed).toHaveBeenLastCalledWith('2027-03-30');
    vi.advanceTimersByTime(1000);
    expect(changed).toHaveBeenLastCalledWith('2027-03-31');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
