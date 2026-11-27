import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { patchAppearance, readAppearance, writeAppearance } from './appearancePreferences.js';
import { allowedThemePackId } from '../themes/themeSelection.js';
import { allowedIconPackId } from '../icons/iconPacks.js';
import { customThemeSource } from '../themes/customThemes.js';
import { applyAppearance } from '../themes/themeApplication.js';

export function useAppearance() {
  const source = customThemeSource(), themes = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const [savedAppearance, setAppearance] = useState(() => {
    try { return readAppearance(window.localStorage, systemDark, themes); }
    catch { return readAppearance(null, systemDark, themes); }
  });
  const permitted = useMemo(() => ({ ...savedAppearance,
    themePackId: allowedThemePackId(savedAppearance.themePackId, themes),
    iconPackId: allowedIconPackId(savedAppearance.iconPackId),
  }), [savedAppearance, themes]);
  const appearance = useMemo(() => {
    const selected = themes.find(theme => theme.id === permitted.themePackId);
    const customTheme = selected && source.resolve(selected, systemDark ? 'dark' : 'light');
    return customTheme ? { ...permitted, customTheme, theme: customTheme.mode } : permitted;
  }, [permitted, themes, systemDark, source]);
  const [storageWarning, setStorageWarning] = useState(false);
  useEffect(() => {
    if (savedAppearance.themePackId !== permitted.themePackId || savedAppearance.iconPackId !== permitted.iconPackId) setAppearance(permitted);
  }, [savedAppearance, permitted]);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const changed = event => setSystemDark(event.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  useEffect(() => { applyAppearance(document.documentElement, appearance); }, [appearance]);
  useEffect(() => {
    try { setStorageWarning(!writeAppearance(window.localStorage, permitted)); }
    catch { setStorageWarning(true); }
  }, [permitted]);
  const update = (patch) => setAppearance(current => patchAppearance(current, patch, source.getSnapshot()));
  const toggle = (key) => setAppearance(current => patchAppearance(current, { [key]: !current[key] }, source.getSnapshot()));
  return { appearance, update, toggle, storageWarning };
}
