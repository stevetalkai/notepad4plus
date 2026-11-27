import { t } from '../../i18n/zh-Hans.js';

// Only presentation data crosses into the script window. Body models, live
// controllers and ordinary report/preview snapshots stay in the main window.
const presentation = plugin => {
  if (!plugin) return null;
  const { source, ...metadata } = plugin;
  return metadata;
};

export function scriptWindowFrame({ scripts, appearance, locale }) {
  const library = scripts.libraryStore.getSnapshot();
  const selected = scripts.libraryStore.selected();
  const plugins = library.plugins.map(presentation);
  const panel = scripts.panel;
  return {
    title: t('app.js_script'), locale, appearance,
    panel: {
      open: true, selectedId: library.selectedId, selectedPlugin: presentation(selected), plugins,
      source: selected?.source ?? '', library: { ...library, plugins },
      busy: panel.busy, phase: panel.phase, error: panel.error, notice: panel.notice,
      demoProtected: scripts.demo.controller.protected(), canOpenDemo: scripts.demo.controller.canOpen(selected),
      packages: scripts.packageController.getSnapshot(), share: scripts.shareController.getSnapshot(),
      saveCopy: scripts.saveCopy,
    },
    saveCopy: scripts.saveCopy,
    packages: scripts.packageController.getSnapshot(),
    demo: scripts.demo.controller.getSnapshot(),
  };
}
