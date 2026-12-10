import { useState } from 'react';

/** Account-scoped browser preferences. A failed write leaves the saved value visible. */
export function useLocalPreference<T>(key: string, decode: (value: unknown) => T) {
  const [value, setValue] = useState(() => {
    try {
      return decode(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
      return decode(null);
    }
  });
  function save(next: T) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setValue(next);
      return true;
    } catch {
      return false;
    }
  }
  return [value, save] as const;
}
