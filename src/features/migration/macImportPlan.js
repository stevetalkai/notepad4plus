// Build the preview: what each category would add or change compared with the
// current state, which parts are optional, and what is only counted.
import { planScripts, scriptPlanHasWork } from './macImportScripts.js';
import { planSettings } from './macImportSettings.js';

export const SEARCH_HISTORY_LIMIT = 10;
export const IGNORED_ORDER = ['pipelines', 'cloudSync', 'license', 'analytics', 'aiUsage', 'fileAccess',
  'columnSelection', 'filters', 'fileTypes', 'workspaces', 'annotations', 'fileTabs'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// Current entries first, then imported ones, without duplicates.
const merged = (current, imported, limit) => [...new Set([...current, ...imported])].slice(0, limit);

function snippetCategory(snippets, current, uuid) {
  if (!Array.isArray(snippets)) return null;
  // Main gives its built-in defaults random ids on first save, so compare content, not ids.
  const key = snippet => JSON.stringify([snippet.name, snippet.prefix, snippet.content]);
  const known = new Set(current.map(key));
  const ids = new Set(current.map(snippet => snippet.id.toLowerCase()));
  const adds = [];
  let same = 0;
  for (const snippet of snippets) {
    if (known.has(key(snippet))) { same++; continue; }
    known.add(key(snippet));
    const id = UUID.test(snippet.id) && !ids.has(snippet.id.toLowerCase()) ? snippet.id.toLowerCase() : uuid().toLowerCase();
    ids.add(id);
    adds.push({ id, name: snippet.name, prefix: snippet.prefix, content: snippet.content });
  }
  return { id: 'snippets', selected: adds.length > 0, available: adds.length > 0, adds, same };
}

function listCategory(id, current, imported, limit) {
  if (!Array.isArray(imported)) return null;
  const after = merged(current, imported, limit);
  if (same(after, current)) return { id, selected: false, available: false, before: current, after, added: 0 };
  return { id, selected: true, available: true, before: current, after,
    added: after.filter(value => !current.includes(value)).length };
}

export function buildImportPlan({ source, current, t, uuid = () => globalThis.crypto.randomUUID() }) {
  const values = source.preferences?.values ?? {};
  const categories = [];
  if (source.scripts && current.library) {
    const plan = planScripts({ library: current.library, scripts: source.scripts,
      selectedId: values['notePadPlusPlusPlus.selectedScriptID'] ?? null, t, uuid });
    const work = scriptPlanHasWork(plan);
    categories.push({ id: 'scripts', selected: work && !plan.readOnly, available: work && !plan.readOnly, plan });
    if (plan.builtins.length) categories.push({ id: 'builtins', optional: true, selected: false, available: !plan.readOnly, plan });
    if (plan.selected) categories.push({ id: 'selected', optional: true, selected: false, available: !plan.readOnly, plan });
  }
  const snippets = snippetCategory(values['com.yyl.notePadPlusPlusPlus.snippets'], current.snippets, uuid);
  if (snippets) categories.push(snippets);
  if (source.preferences) {
    const { items, unchanged } = planSettings({ values, appearance: current.appearance, focus: current.focus,
      snapshotRetention: current.snapshotRetention, sqlPreview: current.sqlPreview, watermarkHidden: current.watermarkHidden,
      ai: current.ai });
    const available = items.length > 0;
    categories.push({ id: 'settings', selected: available, available, items, unchanged });
  }
  const history = values['notePadPlusPlusPlus.searchHistory'];
  const searchHistory = listCategory('searchHistory', current.searchHistory,
    Array.isArray(history) ? history.map(value => value.trim()).filter(Boolean) : null, SEARCH_HISTORY_LIMIT);
  if (searchHistory) categories.push(searchHistory);
  for (const list of current.lists ?? []) {
    const imported = values[list.sourceKey];
    const category = listCategory(list.id, list.current,
      Array.isArray(imported) ? imported.map(list.normalize).filter(Boolean) : null, list.limit);
    if (category) categories.push({ ...category, list: true, titleKey: list.titleKey, icon: list.icon });
  }
  if (source.drafts?.length) {
    const open = new Set(current.untitledTexts);
    const drafts = source.drafts.filter(draft => draft.text && !open.has(draft.text));
    const capacity = Math.max(0, current.tabCapacity);
    categories.push({ id: 'drafts', optional: true, selected: false, available: drafts.length > 0 && capacity > 0,
      drafts: drafts.slice(0, capacity), overflow: Math.max(0, drafts.length - capacity), same: source.drafts.length - drafts.length });
  }
  const ignored = IGNORED_ORDER.filter(id => source.ignored?.[id]).map(id => ({ id, count: source.ignored[id] }));
  return {
    label: source.label, formats: source.formats, library: current.library,
    problems: source.problems ?? [], skippedKeys: source.preferences?.skippedKeys ?? [],
    categories, ignored,
  };
}

export const planHasWork = plan => plan.categories.some(category => category.available);
export const chosenCategory = (plan, id) => plan.categories.find(category => category.id === id && category.selected && category.available);
