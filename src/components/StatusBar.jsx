import { t } from '../i18n/zh-Hans.js';
import { DocumentFormatMenus } from './DocumentFormatMenus.jsx';
import { LanguageMenu, IndentationMenu } from '../features/editor/EditorStatusMenus.jsx';
import { FontSizeMenu } from '../features/editor/FontSizeMenu.jsx';
import { DocumentStatistics } from '../features/editor/DocumentStatistics.jsx';
import { Bookmark, Info } from 'lucide-react';
import { AnnotationStatusMenu } from '../features/layout/AnnotationStatusMenu.jsx';
import { StatusHistoryButton } from '../features/statusHistory/StatusHistoryButton.jsx';
import '../styles/statusBarLayout.css';

export function StatusBar({ active, statistics, onAction, busy, notice, messageHistory, clipboardPlatform, onError, wordWrap = false, fontSize = 14, autoSave, draftRecoveryFailed = false, bookmarks = 0, markers = [], extraItems = null }) {
  const status = autoSave?.status;
  const currentAutoSave = active?.id === status?.documentId && active?.revision === status?.revision;
  const saveKey = active?.saving ? 'app.saving' : active?.dirty
    ? currentAutoSave && !draftRecoveryFailed && status.kind === 'draftSaved' ? 'app.untitled_draft_saved_for_restore' : 'app.modified'
    : active?.path ? currentAutoSave && active.lastSaveKind === 'automatic' ? 'app.auto_saved' : 'app.saved' : 'app.unmodified';
  const lines = statistics.lines ?? 1;
  const maxColumn = (statistics.documentStatistics?.totalChars ?? 0) + 1;
  const selectionLabel = statistics.selected
    ? t('app.selection_stats', { words: statistics.selectionWords ?? 0, count: statistics.selected })
    : '';
  return <footer className="status-bar" aria-label={t('app.document_status')}>
    <span className={`save-status ${active?.dirty ? 'modified' : ''}`}>
      <span className="status-dot" />{t(saveKey)}
    </span>
    <div className="status-file-selection">
      {messageHistory ? <StatusHistoryButton history={messageHistory} platform={clipboardPlatform} onError={onError}
        fallback={notice ?? active?.path ?? active?.name} />
        : <span className="status-path" title={notice ?? active?.path} role={notice ? 'status' : undefined}>{notice ?? active?.path ?? active?.name}</span>}
      {selectionLabel && <span className="status-selection-count" title={selectionLabel}>{selectionLabel}</span>}
    </div>
    {extraItems}
    {active?.readOnly && <span>{t('app.read_only_file')}</span>}
    {statistics.large && <span>{t('app.large_file_mode')}</span>}
    <span className="status-cursor-position">
      <span className="status-size-sample" aria-hidden="true">{t('app.line_column', { line: lines, column: maxColumn })}</span>
      <span>{t('app.line_column', statistics)}</span>
    </span>
    <span>{t('app.line_count', { count: statistics.lines ?? 1 })}</span>
    <DocumentStatistics statistics={statistics.documentStatistics ?? statistics} disabled={busy || !active} />
    <button className="status-toggle" disabled={busy || !active} onClick={() => onAction('file-info')}
      aria-label={t('app.file_information')} title={t('app.file_information')}><Info size={12} /></button>
    <button className="status-toggle" disabled={busy || !active} onClick={() => onAction('bookmarks')}
      title={t('app.bookmarks')}><Bookmark size={12} color="#f0a329" />{bookmarks} {t('app.bookmarks')}</button>
    <AnnotationStatusMenu markers={markers} onAction={onAction} busy={busy || !active} />
    <FontSizeMenu size={fontSize} busy={busy} onAction={onAction} />
    <LanguageMenu active={active} statistics={statistics} busy={busy} onAction={onAction} />
    <DocumentFormatMenus active={active} onAction={onAction} busy={busy} />
    <IndentationMenu active={active} statistics={statistics} busy={busy} onAction={onAction} />
    <button className="status-toggle" disabled={busy || !active} aria-pressed={wordWrap} onClick={() => onAction('word-wrap')}
      title={statistics.large ? t('app.word_wrap_large_hint') : t('app.word_wrap')}>{t('app.word_wrap')}</button>
  </footer>;
}
