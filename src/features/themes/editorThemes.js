// Shared with the native macOS theme implementation; definitions remain unchanged.
import catalog from './EditorThemeCatalog.json' with { type: 'json' };
import { themePacks } from './themePacks.js';

function definitions() {
  return Object.assign({}, catalog, ...themePacks().map(pack => pack.editorThemes ?? {}));
}

export function registerEditorThemes(monaco) {
  for (const [id, definition] of Object.entries(definitions())) monaco.editor.defineTheme(id, structuredClone(definition));
}

export function editorThemeDefinition(name) {
  const definition = definitions()[name];
  return definition && structuredClone(definition);
}
