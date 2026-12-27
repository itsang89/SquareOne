import { useSyncExternalStore } from 'react';
import { localDay } from '../utils/calculations';

const today = () => localDay(new Date().toISOString());

const subscribe = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb);
  window.addEventListener('focus', cb);
  return () => {
    document.removeEventListener('visibilitychange', cb);
    window.removeEventListener('focus', cb);
  };
};

/** Local YYYY-MM-DD. Re-renders when the app is reopened on a new day, even offline. */
export const useToday = (): string => useSyncExternalStore(subscribe, today, today);
