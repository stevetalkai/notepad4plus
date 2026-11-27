// Map allow-listed macOS UserDefaults values onto this app's settings. Every
// value passes through the same normalizers the settings UI uses; only keys
// that exist in the copied file are imported (word wrap excepted, see below),
// and only values that differ from the current ones are listed.
import { t } from '../../i18n/zh-Hans.js';
import { normalizeAppearance } from '../layout/appearancePreferences.js';
import { minimalColors, normalizeFocusPreferences } from '../focus/focusPreferences.js';
import { themePacks } from '../themes/themePacks.js';
import { iconPacks } from '../icons/iconPacks.js';

const onOff = value => t(value ? 'app.mac_import.value_on' : 'app.mac_import.value_off');
const autoSave = seconds => seconds === 0 ? t('app.auto_save_off') : seconds < 60 ? t('app.auto_save_seconds', { seconds })
  : t(seconds === 60 ? 'app.auto_save_one_minute' : 'app.auto_save_five_minutes');
const packName = (packs, id) => packs.find(pack => pack.id === id)?.name ?? id;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// [mac key, appearance field, label key, value formatter, group]
const APPEARANCE = [
  ['editor.fontSize', 'fontSize', 'app.font_size', value => `${value} pt`],
  ['editor.tabSize', 'tabSize', 'app.tab_width'],
  ['editor.lineNumbers', 'lineNumbers', 'app.line_numbers'],
  ['editor.minimap', 'minimap', 'app.minimap'],
  ['editor.stickyScroll', 'stickyScroll', 'app.sticky_scroll'],
  ['editor.bracketPairColorization', 'bracketPairColorization', 'app.bracket_pair_colorization'],
  ['editor.autoClosingBrackets', 'autoClosingBrackets', 'app.auto_closing_brackets'],
  ['editor.indentGuides', 'indentGuides', 'app.indent_guides'],
  ['editor.highlightFullwidthPunctuation', 'highlightFullwidthPunctuation', 'app.highlight_fullwidth_punctuation'],
  ['editor.fullwidthPunctuationHighlightScope', 'fullwidthPunctuationHighlightScope', 'app.fullwidth_scope', value => t(`app.fullwidth_scope_${value}`)],
  ['editor.cursorBlinking', 'cursorBlinking', 'app.cursor_blinking', value => t(`app.cursor_${value}`)],
  ['editor.renderWhitespace', 'renderWhitespace', 'app.whitespace', value => t(`app.whitespace_${value}`)],
  ['editor.autoSaveInterval', 'autoSaveInterval', 'app.auto_save', autoSave],
  ['editor.showRulers', 'showRulers', 'app.show_rulers'],
  ['editor.rulers', 'rulers', 'app.rulers_columns', value => value.join(', ') || '—'],
  ['editor.scrollBeyondLastLine', 'scrollBeyondLastLine', 'app.scroll_beyond_last_line'],
  ['editor.fontLigatures', 'fontLigatures', 'app.font_ligatures'],
  ['notePadPlusPlusPlus.wordWrapEnabled', 'wordWrap', 'app.word_wrap'],
  ['notePadPlusPlusPlus.largeFileModeNoticeSuppressed', 'largeFileNoticeSuppressed', 'app.mac_import.setting_large_file_notice'],
  ['workspace.sidebar.width', 'sidebarWidth', 'app.mac_import.setting_sidebar_width', value => `${Math.round(value)} px`],
  ['com.yyl.notePadPlusPlusPlus.activeThemeID', 'themePackId', 'app.mac_import.setting_theme_pack', id => packName(themePacks(), id), 'appearance'],
  ['selectedIconPackID', 'iconPackId', 'app.settings_icon_pack', id => packName(iconPacks(), id), 'appearance'],
];
// A pack this app does not have is not listed.
const PACKS = { themePackId: themePacks, iconPackId: iconPacks };

const FOCUS = [
  ['background', ['minimalMode.backgroundID', 'backgroundId'], ['minimalMode.usesCustomBackground', 'usesCustomBackground'],
    ['minimalMode.customBackgroundHex', 'customBackground'], 'app.minimal_mode_background'],
  ['foreground', ['minimalMode.textColorID', 'textColorId'], ['minimalMode.usesCustomTextColor', 'usesCustomTextColor'],
    ['minimalMode.customTextColorHex', 'customTextColor'], 'app.minimal_mode_text_color'],
];

// The first non-empty line, as main's AISettingsStore reads aiBaseURL.
const firstLine = value => value.split(/\r\n|\r|\n/).map(line => line.trim()).find(Boolean) ?? '';

export function planSettings({ values, appearance, focus, snapshotRetention = null, sqlPreview, watermarkHidden, ai = null }) {
  const items = [];
  let unchanged = 0;
  const push = (item, current, imported) => {
    if (same(current, imported)) { unchanged++; return; }
    items.push({ selected: true, ...item, before: current, after: imported });
  };
  for (const [mac, field, label, format = onOff, group = 'editor'] of APPEARANCE) {
    let requested = values[mac];
    let note = null;
    // Main registers word wrap as on by default; a file with any setting but
    // no word-wrap key means it was never turned off on the Mac.
    if (requested === undefined && field === 'wordWrap' && Object.keys(values).length) { requested = true; note = 'macDefault'; }
    if (requested === undefined) continue;
    if (PACKS[field] && !PACKS[field]().some(pack => pack.id === requested)) continue;
    const imported = normalizeAppearance({ ...appearance, [field]: requested })[field];
    const item = { id: `appearance.${field}`, group, target: 'appearance', field, label: t(label), display: format, note };
    push(item, appearance[field], imported);
  }
  for (const [id, preset, flag, custom, label] of FOCUS) {
    if (![preset, flag, custom].some(([mac]) => values[mac] !== undefined)) continue;
    const patch = Object.fromEntries([preset, flag, custom].filter(([mac]) => values[mac] !== undefined)
      .map(([mac, field]) => [field, values[mac]]));
    const next = normalizeFocusPreferences({ ...focus, ...patch });
    const fields = [preset[1], flag[1], custom[1]];
    const pick = source => Object.fromEntries(fields.map(field => [field, source[field]]));
    const display = value => minimalColors({ ...focus, ...value })[id];
    push({ id: `focus.${id}`, group: 'appearance', target: 'focus', fields,
      label: `${t('app.minimal_mode')} · ${t(label)}`, display, kind: 'color' }, pick(focus), pick(next));
  }
  if (values['minimalMode.fontSize'] !== undefined) {
    const next = normalizeFocusPreferences({ ...focus, fontSize: values['minimalMode.fontSize'] });
    push({ id: 'focus.fontSize', group: 'appearance', target: 'focus', fields: ['fontSize'],
      label: `${t('app.minimal_mode')} · ${t('app.font_size')}`, display: value => `${value.fontSize} pt` },
    { fontSize: focus.fontSize }, { fontSize: next.fontSize });
  }
  const retention = values['editor.snapshotRetentionCount'];
  if (Number.isInteger(retention) && Number.isInteger(snapshotRetention)) {
    push({ id: 'snapshots', group: 'editor', target: 'snapshots', label: t('app.snapshot_retention'),
      display: count => t('app.snapshot_retention_count', { count }) }, snapshotRetention, Math.min(10, Math.max(3, retention)));
  }
  if (typeof values.sqlTablePreviewEnabled === 'boolean') {
    push({ id: 'sqlPreview', group: 'tools', target: 'sqlPreview', label: t('app.mac_import.setting_sql_preview'), display: onOff },
      sqlPreview, values.sqlTablePreviewEnabled);
  }
  const hideNotice = values['notePadPlusPlusPlus.exportWatermark.hideNotice'];
  if (typeof hideNotice === 'boolean') {
    push({ id: 'watermark', group: 'tools', target: 'watermark', label: t('app.mac_import.setting_watermark_notice'), display: onOff },
      watermarkHidden, hideNotice);
  }
  if (ai) {
    for (const [mac, field, label, read] of [
      ['notePadPlusPlusPlus.aiBaseURL', 'baseUrl', 'app.settings.ai.base_url', firstLine],
      ['notePadPlusPlusPlus.aiModel', 'model', 'app.settings.ai.model', value => value.trim()],
      ['notePadPlusPlusPlus.aiTranslateTarget', 'translateTarget', 'app.mac_import.setting_translate_target', value => value.trim()],
    ]) {
      const value = typeof values[mac] === 'string' ? read(values[mac]) : '';
      if (value) push({ id: `ai.${field}`, group: 'ai', target: 'ai', field, label: t(label), display: text => text }, ai[field], value);
    }
  }
  return { items, unchanged };
}

// Group the chosen items into one change per target.
export function settingChanges(items) {
  const changes = {};
  for (const item of items.filter(item => item.selected)) {
    if (item.target === 'appearance' || item.target === 'ai') {
      changes[item.target] ??= { before: {}, after: {} };
      changes[item.target].before[item.field] = item.before;
      changes[item.target].after[item.field] = item.after;
    } else if (item.target === 'focus') {
      changes.focus ??= { before: {}, after: {} };
      Object.assign(changes.focus.before, item.before);
      Object.assign(changes.focus.after, item.after);
    } else changes[item.target] = { before: item.before, after: item.after };
  }
  return changes;
}

export const formatSettingValue = (item, value) => item.display(value);
