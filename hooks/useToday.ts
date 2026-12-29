import { useSyncExternalStore } from 'react';
import { localDay, refreshTimezoneCaches } from '../utils/calculations';

const today = () => localDay(new Date().toISOString());

const subscribe = (cb: () => void) => {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(refresh, midnight.getTime() - now.getTime());
  };
  const refresh = () => {
    clearTimeout(timer);
    schedule();
    refreshTimezoneCaches();
    cb();
  };
  schedule();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
  };
};

/** Local YYYY-MM-DD. Refresh at local midnight and on resume, even offline. */
export const useToday = (): string => useSyncExternalStore(subscribe, today, today);
