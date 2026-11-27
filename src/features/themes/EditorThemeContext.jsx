import { createContext, useContext, useLayoutEffect } from 'react';
import { editorThemeName } from './themePacks.js';
const ThemeContext = createContext(null);
export function EditorThemeProvider({ appearance, children }) {
  return <ThemeContext.Provider value={appearance.customTheme ?? null}>{children}</ThemeContext.Provider>;
}
export function useEditorTheme(monaco, packId, mode) {
  const custom = useContext(ThemeContext);
  const selected = custom?.id === packId ? custom : null;
  const name = selected ? `${selected.id}-${selected.mode}` : editorThemeName(packId, mode);
  useLayoutEffect(() => {
    if (selected) monaco.editor.defineTheme(name, structuredClone(selected.editor));
    monaco.editor.setTheme(name);
  }, [monaco, name, selected]);
  return name;
}
