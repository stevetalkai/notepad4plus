import { useEffect, useRef } from 'react';
import { Command, AlertCircle, X } from 'lucide-react';
import { t } from '../i18n/zh-Hans.js';
import { RecentFileList } from './RecentFiles.jsx';
import { DiskComparisonDialog } from '../features/comparison/DiskComparisonDialog.jsx';
import { FileHistoryDialog } from '../features/history/FileHistoryDialog.jsx';
import { HistoryComparisonDialog } from '../features/history/HistoryComparisonDialog.jsx';
import { SettingsDialog } from '../features/settings/SettingsDialog.jsx';
import { PackIcon } from '../features/icons/PackIcon.jsx';
import { FileInfoDialog } from '../features/fileInfo/FileInfoDialog.jsx';
import { WorkspaceRecordsDialog } from '../features/workspace/WorkspaceRecordsDialog.jsx';
import { WorkspaceLocatorDialog } from '../features/workspace/WorkspaceLocatorDialog.jsx';
import { QuickOpenDialog } from '../features/navigation/QuickOpenDialog.jsx';
import { CommandList } from '../features/commands/CommandList.jsx';
import { ExportWatermarkDialog } from '../features/export/ExportWatermarkDialog.jsx';
import { contributions } from '../extensions.js';
import { AIResultDialog } from '../features/ai/AIResultDialog.jsx';
import { KeyboardShortcutsDialog } from '../features/shortcuts/KeyboardShortcutsDialog.jsx';
import { AITranslateDialog } from '../features/ai/AITranslateDialog.jsx';

export function Dialog(props) {
  const { dialog, finish, appearance, clipboardPlatform } = props;
  if (dialog.type === 'workspace-records') return <WorkspaceRecordsDialog {...props} />;
  if (dialog.type === 'workspace-locator') return <WorkspaceLocatorDialog {...props} />;
  if (dialog.type === 'keyboard-shortcuts') return <KeyboardShortcutsDialog finish={finish} />;
  if (dialog.type === 'quick-open') return <QuickOpenDialog {...props} />;
  if (dialog.type === 'export-watermark') return <ExportWatermarkDialog finish={finish} />;

  if (dialog.type === 'ai-result') return <AIResultDialog dialog={dialog} finish={finish} />;
  if (dialog.type === 'ai-translate') return <AITranslateDialog dialog={dialog} finish={finish} />;
  if (dialog.type === 'settings') return <SettingsDialog {...props} />;
  if (dialog.type === 'file-info') return <FileInfoDialog dialog={dialog} finish={finish} platform={clipboardPlatform} />;
  if (dialog.type === 'disk-comparison') return <DiskComparisonDialog preview={dialog.preview} finish={finish} theme={appearance.theme} themePackId={appearance.themePackId} clipboardPlatform={clipboardPlatform} />;
  if (dialog.type === 'file-history') return <FileHistoryDialog session={dialog.session} target={dialog.target} finish={finish} />;
  if (dialog.type === 'history-comparison') return <HistoryComparisonDialog preview={dialog.preview} finish={finish} theme={appearance.theme} themePackId={appearance.themePackId} clipboardPlatform={clipboardPlatform} />;
  // Extensions add `dialogs: [{ type, render({ dialog, finish }) }]`.
  const extension = contributions('dialogs').find(item => item.type === dialog.type);
  if (extension) return extension.render({ dialog, finish });
  return <BasicDialog {...props} />;
}

function BasicDialog({ dialog, finish }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
    ref.current.querySelector('[data-default-focus]')?.focus();
  }, []);
  const type = dialog.type;
  const batch = type === 'close-batch' || type === 'quit';
  const title = type === 'close' ? t('app.close_prompt', { name: dialog.document.name })
    : batch ? t(type === 'quit' ? 'app.quit_prompt' : 'app.close_batch_prompt', { count: dialog.documents.length })
    : type === 'confirm' ? dialog.title : type === 'recent' ? t('app.recent_files')
    : t(`app.${type === 'error' ? 'error_title' : type === 'commands' ? 'command_palette' : type}`);
  return <dialog className={`app-dialog dialog-${type}`} ref={ref} aria-labelledby="dialog-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading"><h2 id="dialog-title">{type === 'error' && <AlertCircle size={18} />}
      {type === 'commands' && <PackIcon iconKey="command-palette" Fallback={Command} size={18} />}{title}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    {type === 'close' && <p>{t('app.close_detail')}</p>}
    {batch && <><p>{t(type === 'quit' ? 'app.quit_detail' : 'app.close_batch_detail')}</p>
      {type === 'quit' && dialog.recoveryFailed && <p role="alert" className="quit-recovery-warning">{t('app.quit_recovery_failed')}</p>}
      <ul className="close-batch-list">{dialog.documents.map((document) => <li key={document.id}>{document.name}</li>)}</ul>
    </>}
    {type === 'confirm' && <p className="dialog-confirm-message">{dialog.message}</p>}
    {type === 'recent' && <RecentFileList recent={dialog.recent} warning={dialog.warning}
      onOpen={finish} onClear={() => finish('clear')} />}
    {type === 'error' && <p className="error-detail">{dialog.message}</p>}
    {type === 'about' && <><div className="about-name">notePad++++</div><p>{t('app.about_detail')}</p></>}
    {type === 'commands' && <CommandList commands={dialog.getCommands()} finish={finish} />}
    {type !== 'commands' && <div className="dialog-actions">
      {type === 'close' || batch ? <>
        <button className="discard-button" onClick={() => finish('discard')}>{t(type === 'close' ? 'app.discard' : 'app.discard_all')}</button>
        <button onClick={() => finish('cancel')}>{t('app.cancel')}</button>
        <button className="primary-button" data-default-focus onClick={() => finish('save')}>{t(type === 'close' ? 'app.save' : 'app.save_all')}</button>
      </> : type === 'recent' ? <button data-default-focus onClick={() => finish('cancel')}>{t('app.cancel')}</button> : <>
        {type === 'confirm' && <button onClick={() => finish('cancel')}>{t('app.cancel')}</button>}
        <button className="primary-button" data-default-focus onClick={() => finish('ok')}>{dialog.approveLabel ?? t('app.ok')}</button>
      </>}
    </div>}
  </dialog>;
}
