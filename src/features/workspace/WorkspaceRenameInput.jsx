import { useLayoutEffect, useRef } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import './workspaceRename.css';

export function WorkspaceRenameInput({ editing, onChange, onCommit, onCancel }) {
  const input = useRef(null);
  const composing = useRef(false);
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  return <input ref={input} className="workspace-rename-input" aria-label={t('app.rename')}
    title={editing.node.name} value={editing.value} spellCheck={false} autoComplete="off"
    onChange={event => onChange(event.target.value)}
    onClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      event.stopPropagation();
      if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        if (event.key === 'Enter') onCommit(); else onCancel();
      }
    }} />;
}
