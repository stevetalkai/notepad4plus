// Apply the chosen categories through the app's own stores, after recording
// every previous value in ImportBackups. One failed category never stops the
// others. Undo restores a value only while it still equals what the import
// wrote; anything edited since then is kept.
import { chosenCategory } from './macImportPlan.js';
import { composeScripts, librarySignature } from './macImportScripts.js';
import { settingChanges } from './macImportSettings.js';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const error = reason => ({ code: typeof reason?.code === 'string' ? reason.code : 'macImportFailed', detail: reason?.detail ?? reason?.message ?? '' });

function scriptsChange(plan) {
  const parts = { scripts: !!chosenCategory(plan, 'scripts'), builtins: !!chosenCategory(plan, 'builtins'), selected: !!chosenCategory(plan, 'selected') };
  if (!parts.scripts && !parts.builtins && !parts.selected) return null;
  const scriptPlan = plan.categories.find(category => category.id === 'scripts').plan;
  const composed = composeScripts(plan.library, scriptPlan, parts);
  return { composed, record: {
    before: { plugins: plan.library.plugins, selectedId: plan.library.selectedId },
    after: { signature: librarySignature(composed.plugins), selectedId: composed.selectedId },
  } };
}

// The undo record and the ordered work for every chosen category.
export function prepareImport(plan) {
  const record = { source: { label: plan.label, formats: plan.formats }, categories: {} };
  const steps = [];
  const scripts = scriptsChange(plan);
  if (scripts) {
    record.categories.scripts = scripts.record;
    steps.push({ id: 'scripts', run: targets => targets.scripts.replace({ ...scripts.composed, version: plan.library.version }) });
  }
  const snippets = chosenCategory(plan, 'snippets');
  if (snippets) {
    record.categories.snippets = { added: snippets.adds };
    steps.push({ id: 'snippets', run: targets => snippets.adds.every(entry => targets.snippets.add(entry)) });
  }
  const settings = chosenCategory(plan, 'settings');
  for (const [target, change] of Object.entries(settings ? settingChanges(settings.items) : {})) {
    record.categories[target] = change;
    steps.push({ id: target, run: targets => targets[target].set(change.after) });
  }
  for (const { id } of plan.categories.filter(category => category.id === 'searchHistory' || category.list)) {
    const category = chosenCategory(plan, id);
    if (!category) continue;
    record.categories[id] = { before: category.before, after: category.after };
    steps.push({ id, run: targets => (targets[id] ?? targets.list(id)).set(category.after) });
  }
  const drafts = chosenCategory(plan, 'drafts');
  if (drafts) {
    record.categories.drafts = { opened: drafts.drafts.length };
    steps.push({ id: 'drafts', run: targets => targets.drafts.open(drafts.drafts) });
  }
  return { record, steps };
}

export async function applyImport({ plan, targets, platform }) {
  const { record, steps } = prepareImport(plan);
  if (!steps.length) return { ok: false, results: [] };
  let backupId;
  try { ({ id: backupId } = await platform.writeMacImportBackup(record)); }
  catch (reason) { return { ok: false, backupError: error(reason), results: [] }; }
  const results = [];
  for (const step of steps) {
    try {
      const outcome = await step.run(targets);
      results.push(outcome === false || outcome?.ok === false
        ? { id: step.id, status: 'failed', error: error(outcome?.error) } : { id: step.id, status: 'applied' });
    } catch (reason) { results.push({ id: step.id, status: 'failed', error: error(reason) }); }
  }
  return { ok: true, backupId, results };
}

// Field-wise undo for object values (appearance, minimal mode, AI).
function undoFields(current, before, after) {
  const restore = {};
  let changed = 0;
  for (const field of Object.keys(after)) {
    if (same(current[field], after[field])) restore[field] = before[field];
    else if (!same(current[field], before[field])) changed++;
  }
  const status = !Object.keys(restore).length ? changed ? 'changed' : 'unchanged' : changed ? 'partial' : 'restored';
  return { restore, status };
}

async function undoCategory(id, change, targets) {
  if (id === 'drafts') return 'kept';
  if (id === 'scripts') {
    const result = await targets.scripts.replace({ plugins: change.before.plugins,
      selectedId: current => current === change.after.selectedId || !change.before.plugins.some(plugin => plugin.id === current)
        ? change.before.selectedId : current,
      matches: plugins => librarySignature(plugins) === change.after.signature });
    if (result.ok) return 'restored';
    if (result.changed) return 'changed';
    throw result.error;
  }
  if (id === 'snippets') {
    const current = targets.snippets.list();
    let removed = 0, changed = 0;
    for (const entry of change.added) {
      const existing = current.find(snippet => snippet.id === entry.id);
      if (existing && same([existing.name, existing.prefix, existing.content], [entry.name, entry.prefix, entry.content])) {
        if (targets.snippets.remove(entry.id)) removed++;
      } else changed++;
    }
    return !removed ? changed ? 'changed' : 'unchanged' : changed ? 'partial' : 'restored';
  }
  // A list from an extension that is not installed now cannot be undone.
  const target = targets[id] ?? targets.list?.(id);
  if (!target) return 'kept';
  const current = await target.get();
  if (['appearance', 'focus', 'ai'].includes(id)) {
    const { restore, status } = undoFields(current ?? {}, change.before, change.after);
    if (Object.keys(restore).length && await target.set(restore) === false) throw { code: 'macImportFailed' };
    return status;
  }
  if (same(current, change.after)) {
    if (await target.set(change.before) === false) throw { code: 'macImportFailed' };
    return 'restored';
  }
  return same(current, change.before) ? 'unchanged' : 'changed';
}

export async function undoImport({ backup, targets, platform }) {
  const results = [];
  for (const [id, change] of Object.entries(backup.record?.categories ?? {})) {
    try { results.push({ id, status: await undoCategory(id, change, targets) }); }
    catch (reason) { results.push({ id, status: 'failed', error: error(reason) }); }
  }
  await platform.finishMacImportUndo(backup.id);
  return results;
}
