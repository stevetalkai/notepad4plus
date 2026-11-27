import { useEffect, useState } from 'react';
import { monaco } from '../editor/runtime.js';
import { getLocale } from '../../i18n/localeStore.js';
import { createSQLTablePreviewController } from './controller.js';
import { createSQLPreviewPreference } from './previewPreference.js';
import { readSQLTablePreviewEnabled, writeSQLTablePreviewEnabled } from './sqlPreviewSettings.js';

// Both editors behave the same, like the original preference applied to the
// primary and secondary Monaco instances. Each instance owns one controller.
export function useSQLTablePreview({ split }) {
  const splitController = split.controller ?? split;
  const [enabled, setEnabledState] = useState(readSQLTablePreviewEnabled);
  const [editors, setEditors] = useState(() => [splitController.primaryEditor.current, splitController.secondaryEditor.current]);
  useEffect(() => splitController.subscribe(() => setEditors(previous => {
    const next = [splitController.primaryEditor.current, splitController.secondaryEditor.current];
    return next[0] === previous[0] && next[1] === previous[1] ? previous : next;
  })), [splitController]);
  useEffect(() => {
    const preferences = editors.filter(Boolean).map(editor => createSQLPreviewPreference({ enabled,
      createController: () => createSQLTablePreviewController({ monaco, editor, getLanguages: () => [getLocale()] }) }));
    return () => preferences.forEach(preference => preference.dispose());
  }, [editors, enabled]);
  const setEnabled = value => { writeSQLTablePreviewEnabled(value); setEnabledState(value); };
  return { enabled, setEnabled };
}
