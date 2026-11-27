import { SCRIPT_CATEGORIES } from './scriptCatalog.js';

// Fixed main ScriptPluginGroupedMenuContent and ToolbarView: users first,
// then seven built-in categories. Disabled scripts remain visible.
export function scriptPluginGroups(plugins) {
  const isUser = plugin => plugin.kind === 'user' || plugin.kind === undefined && plugin.editable;
  const users = plugins.filter(isUser);
  const groups = users.length ? [{ id: 'user', titleKey: 'app.script_category_my_scripts', plugins: users }] : [];
  for (const category of SCRIPT_CATEGORIES) {
    const rows = plugins.filter(plugin => !isUser(plugin) && plugin.category === category.id);
    if (rows.length) groups.push({ ...category, plugins: rows });
  }
  return groups;
}
