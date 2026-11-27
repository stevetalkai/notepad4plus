export const EDITOR_ROLES = ['primary', 'secondary', 'tertiary', 'quaternary'];
export const EDITOR_LAYOUTS = ['single', 'columns', 'rows', 'grid'];
export const layoutRoles = layout => EDITOR_ROLES.slice(0, layout === 'grid' ? 4 : layout === 'single' ? 1 : 2);
export const roleForGroup = group => EDITOR_ROLES[Number(group) - 1] ?? null;
export const groupForRole = role => EDITOR_ROLES.indexOf(role) + 1;
export const groupField = role => role === 'primary' ? null : `${role}Id`;
export function readEditorLayout(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem('notepad.editorLayout');
    return EDITOR_LAYOUTS.includes(value) ? value : 'single';
  } catch { return 'single'; }
}
export function writeEditorLayout(layout, storage = globalThis.localStorage) {
  try { storage?.setItem('notepad.editorLayout', layout); } catch { /* Keep this session's layout. */ }
}
export const groupPairs = layout => layout === 'grid'
  ? [[1, 2, 'columns'], [3, 4, 'columns'], [1, 3, 'rows'], [2, 4, 'rows']]
  : layout === 'single' ? [] : [[1, 2, layout]];
