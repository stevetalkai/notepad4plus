import { useRef, useSyncExternalStore } from 'react';
import { MacImportController } from './MacImportController.js';
import { createMacImportTargets } from './macImportTargets.js';
import { getScriptLibraryStore } from '../scripts/ScriptLibraryStore.js';
import { getLocale } from '../../i18n/localeStore.js';
import { t } from '../../i18n/zh-Hans.js';

// One controller per document session. The stores it writes to are read from
// the latest render, so imported values go through the same live state.
export function useMacImport({ session, show, appearance, focus, snippets, search, extensionLists = [], sqlPreview }) {
  const latest = useRef(null);
  latest.current = { show, appearance, focus, snippets, search, extensionLists, sqlPreview };
  const holder = useRef(null);
  if (holder.current?.session !== session) {
    const library = getScriptLibraryStore(session.platform, { getLocale, t });
    const targets = createMacImportTargets({ session, library, platform: session.platform, latest: () => latest.current });
    holder.current = { session, controller: new MacImportController({ platform: session.platform, targets, translate: t,
      getLocale, show: dialog => latest.current.show(dialog) }) };
  }
  const { controller } = holder.current;
  const open = useSyncExternalStore(controller.subscribe, () => controller.getSnapshot().open, () => false);
  return { controller, open };
}
