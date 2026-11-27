import { t } from '../../i18n/zh-Hans.js';

export function EditorGroupPicker({ onSelect, disabled = false }) {
  return <div className="editor-group-picker" role="group" aria-label={t('app.open_in_editor_group')}>
    {[1, 2, 3, 4].map(group => <button key={group} type="button" disabled={disabled} onClick={() => onSelect(group)}>
      {t('app.editor_group_number_placeholder', { group })}
    </button>)}
  </div>;
}
