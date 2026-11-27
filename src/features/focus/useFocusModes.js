import { useEffect, useState } from 'react';
import { readFocusPreferences, patchFocusPreferences, writeFocusPreferences } from './focusPreferences.js';

function initialPreferences() {
  try { return readFocusPreferences(window.localStorage); }
  catch { return readFocusPreferences(null); }
}

export function useFocusModes() {
  // The mode is temporary. Ordinary layout/preferences are never overwritten
  // when their controls are hidden, including direct Zen/Minimal transitions.
  const [mode, setMode] = useState('normal');
  const [preferences, setPreferences] = useState(initialPreferences);
  const [storageWarning, setStorageWarning] = useState(false);
  useEffect(() => {
    try { setStorageWarning(!writeFocusPreferences(window.localStorage, preferences)); }
    catch { setStorageWarning(true); }
  }, [preferences]);
  const select = requested => {
    if (!['normal', 'zen', 'minimal'].includes(requested)) return;
    setMode(current => current === requested ? 'normal' : requested);
  };
  return { mode, preferences, storageWarning, select, exit: () => setMode('normal'),
    update: patch => setPreferences(current => patchFocusPreferences(current, patch)) };
}
