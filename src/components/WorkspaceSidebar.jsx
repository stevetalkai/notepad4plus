import { Fragment } from 'react';
import { Folder, FolderOpen, FolderPlus, RefreshCw, XCircle, Star, Search, FilePlus2 } from 'lucide-react';
import { t, errorMessage } from '../i18n/zh-Hans.js';
import { PackIcon } from '../features/icons/PackIcon.jsx';
import { WorkspaceTree } from '../features/workspace/WorkspaceTree.jsx';
import { WorkspaceRecordsMenu } from '../features/workspace/WorkspaceRecordsMenu.jsx';
import { FolderSearchSidebar } from '../features/folderSearch/FolderSearchSidebar.jsx';
import { BatchHistorySidebar } from '../features/batchHistory/BatchHistorySidebar.jsx';
import '../features/workspace/workspaceRecords.css';

export function WorkspaceSidebar({ width, onWidthChange, workspace, activePath, busy, onAction, comparisonBaseline, folderSearch, folderReplace, extensionSections = [], batchHistory }) {
  const selecting = workspace.picking || workspace.openingSaved || workspace.restoring;
  const favorite = workspace.root && workspace.records.favorites.some((record) => workspace.root.recordId
    ? record.id === workspace.root.recordId : record.path === workspace.root.path);
  const startResize = (event) => {
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = width;
    const move = (next) => onWidthChange(Math.max(200, Math.min(520, startWidth + next.clientX - startX)));
    const finish = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  };
  return <aside className="workspace-sidebar" style={{ width }} aria-label={t('app.workspace')}>
    <div className="sidebar-heading workspace-heading">
      <div className="workspace-heading-row">
        <button className="workspace-root-button" onClick={() => onAction('open-folder')}
          aria-label={workspace.root ? `${t('app.open_folder')} · ${workspace.root.name}` : t('app.open_workspace')}
          title={workspace.root?.path ?? t('app.open_workspace')} disabled={busy || workspace.picking || workspace.openingSaved}>
          <PackIcon iconKey="folder" Fallback={Folder} size={15} /><span>{workspace.root?.name ?? t('app.open_workspace')}</span>
        </button>
        {!workspace.root && <WorkspaceRecordsMenu workspace={workspace} onAction={onAction} busy={busy} />}
        {workspace.root && <>
          <button aria-label={t('app.new_file_in_workspace')} title={t('app.new_file_in_workspace')}
            disabled={busy || selecting || workspace.closing} onClick={() => onAction('workspace-create-file')}><FilePlus2 size={12} /></button>
          <button className="workspace-favorite-button" aria-label={t(favorite ? 'app.unfavorite_workspace' : 'app.favorite_workspace')}
            title={t(favorite ? 'app.unfavorite_workspace' : 'app.favorite_workspace')} aria-pressed={!!favorite}
            disabled={busy || selecting || workspace.recordsBusy} onClick={() => onAction('toggle-workspace-favorite')}>
            <Star size={12} fill={favorite ? 'currentColor' : 'none'} /></button>
          <button aria-label={t('app.refresh_file_tree')} title={t('app.refresh_file_tree')} disabled={busy || workspace.refreshing}
            onClick={() => onAction('refresh-workspace')}><RefreshCw size={12} /></button>
          <button aria-label={t('app.close_workspace')} title={t('app.close_workspace')} disabled={busy || workspace.closing}
            onClick={() => onAction('close-workspace')}><XCircle size={12} /></button>
        </>}
      </div>
      {workspace.root && <button className="workspace-locator-button" disabled={busy || selecting || workspace.closing}
        onClick={() => onAction('workspace-locator')}><Search size={13} /><span>{t('app.workspace_file_locator')}</span></button>}
    </div>
    {workspace.restoring && <div className="workspace-records-notice" role="status">{t('app.workspace_restoring')}</div>}
    {workspace.recordsWarning && <div className="workspace-records-notice" role="alert" title={errorMessage(workspace.recordsWarning)}>
      {t('app.workspace_records_warning')}</div>}
    {workspace.restoreWarning && !workspace.root && <div className="workspace-root-error" role="alert">
      {t('app.workspace_restore_failed')}<br />{errorMessage(workspace.restoreWarning)}</div>}
    {workspace.rootError && <div className="workspace-root-error" role="alert">{errorMessage(workspace.rootError)}</div>}
    {workspace.root && workspace.watchWarning && <div className="workspace-records-notice" role="alert" title={errorMessage(workspace.watchWarning)}>
      {t('app.workspace_watch_failed')}<button disabled={busy || workspace.index?.loading}
        onClick={() => workspace.store.refreshIndex().catch(() => {})}>{t('app.workspace_watch_retry')}</button></div>}
    {workspace.root && (workspace.index?.error || !!workspace.scanErrors?.length) && <div className="workspace-records-notice" role="alert"
      title={workspace.index?.error ? errorMessage(workspace.index.error) : workspace.scanErrors.map(errorMessage).join('\n')}>
      {t('app.workspace_index_failed')}<button disabled={busy || workspace.index?.loading || workspace.index?.isScanning}
        onClick={() => workspace.store.refreshIndex().catch(() => {})}>{t('app.folder_tree_retry')}</button></div>}
    {workspace.root ? <WorkspaceTree key={`${workspace.root.id}:${workspace.root.generation}`} workspace={workspace}
      activePath={activePath} busy={busy || selecting || workspace.closing}
      baseline={comparisonBaseline} onAction={onAction}
      onOpen={(nodeId) => onAction('workspace-file', undefined, { nodeId })} /> : <div className="sidebar-empty">
      <FolderOpen className="sidebar-empty-icon" size={37} strokeWidth={1.35} />
      <strong>{t('app.no_folder')}</strong>
      <p>{t('app.workspace_browse_hint')}</p>
      <button onClick={() => onAction('open-folder')} disabled={busy || workspace.picking || workspace.openingSaved}>
        <FolderPlus size={13} />{t('app.open_folder')}</button>
    </div>}
    {folderSearch && <FolderSearchSidebar state={folderSearch} actions={folderSearch.store} folderReplace={folderReplace} busy={busy} />}
    {workspace.root && extensionSections.map((section, index) => <Fragment key={index}>{section({ busy })}</Fragment>)}
    {workspace.root && batchHistory && <BatchHistorySidebar state={batchHistory} busy={busy} />}
    <div className="sidebar-resize" role="separator" aria-label={t('app.resize_sidebar')} aria-orientation="vertical"
      tabIndex={0} onPointerDown={startResize} onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') onWidthChange(Math.max(200, width - 10));
        if (event.key === 'ArrowRight') onWidthChange(Math.min(520, width + 10));
      }} />
  </aside>;
}
