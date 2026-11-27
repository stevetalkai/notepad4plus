import { MenuId, MenuRegistry } from 'monaco-editor/esm/vs/platform/actions/common/actions.js';
import { ContextKeyExpr } from 'monaco-editor/esm/vs/platform/contextkey/common/contextkey.js';
import { t, subscribeLocale } from '../../i18n/zh-Hans.js';
import { transformKind } from './applyTextTransform.js';

export const TRANSFORM_GROUPS = {
  case: ['upperCase', 'lowerCase', 'titleCase', 'camelCase', 'snakeCase', 'kebabCase', 'constantCase'],
  encoding: ['base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', 'htmlEncode', 'htmlDecode', 'unicodeEscape', 'unicodeUnescape', 'jsonEscape', 'jsonUnescape'],
  lines: ['sortAscending', 'sortDescending', 'reverseLines', 'removeDuplicates', 'removeEmptyLines', 'trimTrailingWhitespace', 'joinWithCommas'],
  tools: ['timestamp', 'copyMD5', 'copySHA256', 'insertUUID'],
};
const styles = { camelCase: 'camelCase', snakeCase: 'snake_case', kebabCase: 'kebab-case', constantCase: 'CONSTANT_CASE' };
export const transformLabel = id => styles[id] ?? t(`app.text_transform.${id}`);

export function installTextTransformMenu(editor, onAction) {
  const editorId = editor.getId();
  const menus = Object.fromEntries(Object.keys(TRANSFORM_GROUPS).map(group => [group, new MenuId(`${editorId}.convert.${group}`)]));
  let registrations = [], disposed = false;
  const refresh = () => {
    registrations.forEach(item => item.dispose()); registrations = [];
    if (disposed) return;
    const scope = ContextKeyExpr.equals('editorId', editorId);
    Object.entries(TRANSFORM_GROUPS).forEach(([group, ids], groupIndex) => {
      registrations.push(MenuRegistry.appendMenuItem(MenuId.EditorContext, {
        submenu: menus[group], title: t(`app.text_transform.group.${group}`), when: scope,
        group: '9_cutcopypaste', order: 10 + groupIndex,
      }));
      ids.forEach((id, order) => {
        const actionId = `notepad.convert.${id}`, label = transformLabel(id), kind = transformKind(id);
        const selected = !['lines', 'insert'].includes(kind);
        const condition = ContextKeyExpr.and(scope, selected ? ContextKeyExpr.has('editorHasSelection') : undefined,
          kind !== 'copy' ? ContextKeyExpr.not('editorReadonly') : undefined);
        registrations.push(editor.addAction({ id: actionId, label, precondition: condition.serialize(),
          run: () => onAction(`text-transform:${id}`) }));
        registrations.push(MenuRegistry.appendMenuItem(menus[group], { command: {
          id: `${editorId}:${actionId}`, title: label, precondition: condition,
        }, group: 'convert', order }));
      });
    });
  };
  refresh();
  const unsubscribe = subscribeLocale(refresh);
  return () => { disposed = true; unsubscribe(); registrations.forEach(item => item.dispose()); };
}
