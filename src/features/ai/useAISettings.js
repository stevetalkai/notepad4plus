import { useCallback, useEffect, useRef, useState } from 'react';
import { desktop } from '../../platform/desktop.js';
import { aiErrorMessage } from './aiMessages.js';

// The settings view from Rust: Base URL, model, translation target, whether a
// key is saved (never the key itself) and the provider catalog.
export function useAISettings(platform = desktop) {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    platform.getAiSettings().then(value => alive.current && setSettings(value),
      failure => alive.current && setError(aiErrorMessage(failure)));
    return () => { alive.current = false; };
  }, [platform]);
  const run = useCallback(async action => {
    try {
      const next = await action();
      if (alive.current) { setSettings(next); setError(''); }
      return next;
    } catch (failure) {
      if (alive.current) setError(aiErrorMessage(failure));
      return null;
    }
  }, []);
  return {
    settings, error,
    save: update => run(() => platform.saveAiSettings(update)),
    saveKey: key => run(() => platform.saveAiApiKey({ key })),
  };
}
