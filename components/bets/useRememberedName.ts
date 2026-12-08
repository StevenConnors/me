'use client';

import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'bets:name';

/** People have no accounts, so the browser remembers the name they last bet under. */
export function useRememberedName(): [string, (name: string) => void] {
  const [name, setName] = useState('');
  useEffect(() => {
    try {
      setName(window.localStorage.getItem(STORAGE_KEY) ?? '');
    } catch {
      // Storage can be unavailable (private mode); typing the name each time still works.
    }
  }, []);
  const remember = useCallback((value: string) => {
    setName(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value.trim());
    } catch {
      // See above.
    }
  }, []);
  return [name, remember];
}
