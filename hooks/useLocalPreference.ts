import { useEffect, useState } from 'react';

function readPreference<T>(key: string, decode: (value: unknown) => T) {
  try {
    return decode(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch {
    return decode(null);
  }
}

/** Account-scoped browser preferences. A failed write leaves the saved value visible. */
export function useLocalPreference<T>(key: string, decode: (value: unknown) => T) {
  const [value, setValue] = useState(() => readPreference(key, decode));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === key || event.key === null)) {
        setValue(readPreference(key, decode));
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key, decode]);

  function save(update: (previous: T) => T) {
    try {
      const next = update(readPreference(key, decode));
      localStorage.setItem(key, JSON.stringify(next));
      setValue(next);
      return true;
    } catch {
      return false;
    }
  }
  return [value, save] as const;
}
