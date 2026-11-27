import { t } from '../i18n/zh-Hans.js';
import { Fragment, useSyncExternalStore } from 'react';
import { toolbarVisibilityStore } from '../features/toolbar/ToolbarVisibilityStore.js';
import { CompactToolbarButton } from '../features/toolbar/CompactToolbarButton.jsx';
import { ToolbarLayout } from '../features/toolbar/ToolbarLayout.jsx';
import { RecentFilesMenu } from './RecentFiles.jsx';
import { CompareMenu } from './CompareMenu.jsx';
import { TOOLBAR_GROUPS } from '../features/toolbar/toolbarItems.js';
import { ToolbarItemIcon } from '../features/toolbar/ToolbarItemIcon.jsx';
import { DisplayModeMenu } from '../features/focus/DisplayModeMenu.jsx';
import { SnippetMenu } from '../features/snippets/SnippetMenu.jsx';
import { ScriptListPopover } from '../features/scripts/ScriptListPopover.jsx';
import { ScriptPinnedToolbar } from '../features/scripts/ScriptPinnedToolbar.jsx';
import { AIToolbarMenu } from '../features/ai/AIToolbarMenu.jsx';

export function Toolbar({ onAction, busy, scriptBusy = busy, active, primaryActive = active, documents = [], comparison, comparisonMode, appearance, recent, recentWarning, focusMode = 'normal', snippets, snippetTarget, scripts, previewAvailable = false, previewEnabled = false, ai = null }) {
  const visibility = toolbarVisibilityStore();
  useSyncExternalStore(visibility.subscribe, visibility.getSnapshot);
  const visibleGroups = TOOLBAR_GROUPS.map(group => group.filter(item => visibility.isVisible(item.id, !!comparison))).filter(group => group.length);
  const selected = { sidebar: appearance.sidebar, minimap: appearance.minimap, 'column-selection': appearance.columnSelection, preview: previewEnabled };
  return <ToolbarLayout label={t('app.main_toolbar')}>
    {visibleGroups.map((group, index) => <Fragment key={index}>
      {index > 0 && <span className="toolbar-separator" aria-hidden="true" />}
      {group.map(({ id, key, iconKey, color = 'file' }) => {
        if (id === 'mode') return <DisplayModeMenu key={id} mode={focusMode} busy={busy}
          onSelect={mode => onAction(`${mode}-mode`)} />;
        if (id === 'ai') return <AIToolbarMenu key={id} controller={ai?.controller} onAction={onAction} disabled={busy || !primaryActive} />;
        if (id === 'compare') return <CompareMenu key={id} active={primaryActive} documents={documents} onAction={onAction}
          busy={busy} comparison={comparison} mode={comparisonMode} />;
        if (id === 'snippets') return <SnippetMenu key={id} store={snippets} target={snippetTarget}
          disabled={busy || !!comparison || !active || !!active.saving || active.readOnlyInEditor}
          iconPackId={appearance.iconPackId} onManage={() => onAction('snippets-settings')}
          onInsert={(snippet, capturedTarget) => onAction('insert-snippet', capturedTarget?.documentId,
            { capturedTarget, content: snippet.content })} />;
        if (id === 'script-list') return <Fragment key={id}><ScriptListPopover state={scripts?.list} actions={scripts?.actions}
          disabled={scriptBusy || !!comparison || !!scripts?.snapshot.preview || !!scripts?.saveCopy?.open} canRunDocument={!!primaryActive}
          iconPackId={appearance.iconPackId} /><ScriptPinnedToolbar plugins={scripts?.pinnedPlugins ?? []}
            selectedId={scripts?.library?.selectedId} iconPackId={appearance.iconPackId}
            disabled={scriptBusy || !!comparison || !primaryActive || !scripts?.library?.ready || !!scripts?.snapshot.busy}
            onRun={scripts?.actions.requestPinnedRun} /></Fragment>;
        const label = t(`app.${key}`);
        const disabled = (id === 'scripts' ? scriptBusy : busy) || (comparison && ['find', 'bookmarks', 'goto-symbol', 'scripts'].includes(id)) || (['bookmarks', 'goto-symbol'].includes(id) && !active)
          || (id === 'scripts' && (!!scripts?.snapshot.preview))
          || (id === 'preview' && (!previewAvailable || !!comparison))
          || (['save', 'save-as'].includes(id) && (!active || active.saving))
          || (id === 'history' && (!primaryActive?.path || primaryActive.saving));
        const button = <button className={`toolbar-button color-${color} ${selected[id] ? 'is-active' : ''}`} data-command={id}
          disabled={disabled} onClick={() => onAction(id)}
          title={label}
          aria-label={label} aria-pressed={id in selected ? selected[id] : undefined}>
          <ToolbarItemIcon iconKey={iconKey} size={22} symbolSize={14} /><span>{label}</span>
        </button>;
        return id === 'open' ? <span className="toolbar-open-file" key={id}>{button}
          <RecentFilesMenu recent={recent} warning={recentWarning} onAction={onAction} busy={busy} /></span>
          : <Fragment key={id}>{button}</Fragment>;
      })}
    </Fragment>)}
    <CompactToolbarButton busy={busy} />
  </ToolbarLayout>;
}
