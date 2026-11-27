import { useCallback } from 'react';
import { X } from 'lucide-react';
import { MonacoEditor } from '../editor/MonacoEditor.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { groupForRole } from './editorGroups.js';

export function EditorGroupPane({ role, session, split, appearance, busy, onAction, onStatistics,
  annotationStore, onAnnotationMenu, children, style }) {
  const number = groupForRole(role);
  const id = role === 'primary' ? session.activeId : split[`${role}Id`];
  const entry = session.entries.get(id), metadata = entry?.metadata;
  const ready = useCallback((instance, previous) => split.onReady(role, instance, previous), [role, split.onReady]);
  const title = t('app.editor_group_number_placeholder', { group: number });
  return <section className={`split-editor-pane ${role}-editor-pane${split.focusedRole === role ? ' is-focused' : ''}`}
    style={style} aria-label={title}>
    {split.layout !== 'single' && <header className="editor-pane-header">
      <span className="editor-pane-number">{number}</span>
      <span className="editor-pane-title" title={metadata?.path ?? metadata?.name}>{metadata?.name ?? title}</span>
      {role !== 'primary' && id && <button className="editor-pane-action" disabled={busy}
        onClick={() => split.close(role)} title={t('app.split_close')} aria-label={`${t('app.split_close')} ${title}`}><X size={14} /></button>}
    </header>}
    <div className="split-editor-body">
      <MonacoEditor model={entry?.buffer ?? null} name={metadata?.name} ending={metadata?.eol} revision={metadata?.revision}
        theme={appearance.theme} themePackId={appearance.themePackId} minimap={appearance.minimap}
        columnSelection={appearance.columnSelection} editorPreferences={appearance}
        annotationStore={annotationStore} documentId={id} onAnnotationMenu={onAnnotationMenu}
        tabSize={appearance.tabSize} wordWrap={appearance.wordWrap} readOnly={!!busy || !!metadata?.readOnlyInEditor}
        focusOnModelChange={false} onReady={ready} onFocus={() => split.onFocus(role)}
        onEditorAction={action => onAction(action, id, { editorRole: role })}
        onStatistics={statistics => onStatistics?.(role, statistics, id)} />
      {!entry && <div className="editor-group-empty">{t('app.editor_group_empty')}</div>}
      {role === 'primary' && children}
    </div>
  </section>;
}
