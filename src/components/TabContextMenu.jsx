import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n/zh-Hans.js';
import { badgedLabel } from '../extensions.js';
import { EditorGroupPicker } from '../features/split/EditorGroupPicker.jsx';

// `extraItems` are [action id, label key, disabled, options, badge] from extensions, after the built-in items.
export function TabContextMenu({ target, document, canReopen, documents, onAction, onDismiss, canPreview = false, previewActive = false, extraItems = [] }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: target.x, top: target.y });
  useLayoutEffect(() => {
    const rect = ref.current.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(target.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(target.y, window.innerHeight - rect.height - 8)) });
    ref.current.querySelector('button:not(:disabled)')?.focus();
    const outside = (event) => { if (!ref.current.contains(event.target)) onDismiss(); };
    const escape = (event) => { if (event.key === 'Escape') onDismiss(); };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', onDismiss);
    };
  }, []);
  const index = documents.findIndex((item) => item.id === document.id);
  const run = (id, options) => { onDismiss(); onAction(id, document.id, options); };
  const items = [
    ['pin', document.pinned ? 'unpin_tab' : 'pin_tab'],
    ['split-open', 'split_open', document.readOnlyInEditor],
    ['reveal-document', 'reveal_in_file_manager', !document.path],
    ['reveal-workspace-document', 'locate_in_workspace', !document.path],
    ['copy-document-path', 'copy_file_path', !document.path],
    ['close', 'close_tab', document.pinned],
    ['close-tabs', 'close_other_tabs', !documents.some((item) => item.id !== document.id && !item.pinned), { scope: 'others' }],
    ['close-tabs', 'close_right_tabs', !documents.slice(index + 1).some((item) => !item.pinned), { scope: 'right' }],
    ['close-tabs', 'close_all_tabs', !documents.some((item) => !item.pinned), { scope: 'all' }],
    ['reopen', 'reopen_closed', !canReopen],
    ...(canPreview ? [['preview', previewActive ? 'hide_preview' : 'preview']] : []),
    ...extraItems,
  ];
  return <div className="tab-context-menu" role="menu" aria-label={t('app.tab_actions')} ref={ref} style={position}
    onKeyDown={(event) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
      const current = buttons.indexOf(window.document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }}>
    {items.map(([id, key, disabled, options, badge]) => <button key={key} role="menuitem" disabled={disabled}
      onClick={() => run(id, options)}>{badgedLabel({ badge }, t(`app.${key}`))}</button>)}
    <details><summary>{t('app.open_in_editor_group')}</summary><EditorGroupPicker disabled={document.readOnlyInEditor}
      onSelect={group => run('open-in-group', { group })} /></details>
  </div>;
}
