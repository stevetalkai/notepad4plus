// Text for the import preview and results. Kept apart from the dialog so the
// wording can be tested without rendering.
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { scriptPluginName } from '../scripts/scriptPluginPresentation.js';

export const MAC_LIBRARY_PATH = '~/Library/Containers/com.yyl.notePadPlusPlusPlus/Data/Library';

const TITLES = { scripts: 'app.mac_import.category_scripts', builtins: 'app.mac_import.category_builtins',
  selected: 'app.mac_import.category_selected', snippets: 'app.snippets', settings: 'app.mac_import.category_settings',
  searchHistory: 'app.mac_import.category_search_history', drafts: 'app.mac_import.category_drafts' };
const RESULTS = { ...TITLES, appearance: 'app.mac_import.result_appearance', focus: 'app.minimal_mode',
  snapshots: 'app.snapshot_retention', sqlPreview: 'app.mac_import.setting_sql_preview',
  watermark: 'app.mac_import.setting_watermark_notice', ai: 'app.settings.tab.ai' };
const GROUPS = { editor: 'app.settings_editor', appearance: 'app.settings_appearance', tools: 'app.mac_import.group_tools', ai: 'app.settings.tab.ai' };

// Extension lists carry their own title key (see macImportTargets.js).
export const categoryTitle = category => t(category.titleKey ?? TITLES[category.id]);
export const resultTitle = (id, lists = []) => t(RESULTS[id] ?? TITLES[id] ?? lists.find(list => list.id === id)?.titleKey ?? id);
export const groupTitle = id => t(GROUPS[id]);
export const ignoredLabel = id => t(`app.mac_import.ignored_${id}`);
export const problemSource = source => t(`app.mac_import.problem_${source}`);

export function categoryLines(category) {
  const { plan } = category;
  switch (category.id) {
    case 'scripts': {
      if (plan.readOnly) return [t('app.mac_import.scripts_read_only')];
      const lines = [t('app.mac_import.add_summary_placeholder', { added: plan.adds.length, same: plan.identical })];
      if (plan.renamed) lines.push(t('app.mac_import.scripts_renamed_placeholder', { count: plan.renamed }));
      if (plan.draft?.action === 'replace') lines.push(t('app.mac_import.scripts_draft_replaced'));
      if (plan.draft?.action === 'add') lines.push(t('app.mac_import.scripts_draft_added'));
      if (plan.pinsDropped) lines.push(t('app.mac_import.scripts_pins_dropped'));
      if (plan.unknownCategories) lines.push(t('app.mac_import.scripts_unknown_category_placeholder', { count: plan.unknownCategories }));
      if (plan.skipped) lines.push(t('app.mac_import.scripts_skipped_placeholder', { count: plan.skipped }));
      return lines;
    }
    case 'builtins': return [t('app.mac_import.builtins_summary_placeholder', { count: plan.builtins.length })];
    case 'selected': return [t('app.mac_import.selected_summary_placeholder', { name: scriptPluginName(plan.selected, t) })];
    case 'snippets': return [t('app.mac_import.add_summary_placeholder', { added: category.adds.length, same: category.same })];
    case 'settings': return [category.available
      ? t('app.mac_import.settings_summary_placeholder', { count: category.items.length })
      : t('app.mac_import.already_matches')];
    case 'searchHistory': return historyLines(category);
    case 'drafts': {
      const lines = category.drafts.length ? [t('app.mac_import.drafts_summary_placeholder', { count: category.drafts.length })]
        : [t('app.mac_import.already_matches')];
      if (category.overflow) lines.push(t('app.mac_import.drafts_over_limit_placeholder', { count: category.overflow }));
      return lines;
    }
    default: return category.list ? historyLines(category) : [];
  }
}

const historyLines = category => [category.available
  ? t('app.mac_import.history_summary_placeholder', { added: category.added, count: category.after.length })
  : t('app.mac_import.already_matches')];

// Names shown under "Details" for categories that add entries.
export function categoryDetails(category) {
  if (category.id === 'scripts') return category.plan.adds.map(plugin => plugin.name);
  if (category.id === 'snippets') return category.adds.map(snippet => `${snippet.name} · ${snippet.prefix}`);
  if (category.id === 'drafts') return category.drafts.map(draft => draft.title);
  if (category.id === 'searchHistory' || category.list) return category.after.filter(value => !category.before.includes(value));
  return [];
}

export function statusText(result) {
  return result.status === 'failed' ? t('app.import_failed_placeholder', { detail: errorMessage(result.error) })
    : t(`app.mac_import.status_${result.status}`);
}

export function formatImportTime(value, locale) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : '';
}
