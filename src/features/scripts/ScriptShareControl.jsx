import { Share2 } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function ScriptShareControl({ share, selected, disabled, actions }) {
  const editable = !!selected?.editable, targets = share?.targets ?? [];
  const unavailable = disabled || !editable || !!share?.loading;
  const retry = !share?.ready && !!share?.error;
  const title = !editable ? t('app.copy_as_my_script') : retry ? t('app.script_share_retry')
    : share?.ready && !targets.length ? errorMessage({ code: 'scriptShareUnavailable' })
      : targets.length === 1 ? t(targets[0].titleKey) : t('app.share_script');
  if (!share?.ready || targets.length <= 1) return <button className="script-tool"
    disabled={unavailable || (!retry && !targets.length)} title={title} aria-label={t('app.share_script')}
    onClick={() => { if (!unavailable) retry ? actions.retryShareTargets() : actions.sharePackage(targets[0].id); }}><Share2 size={15} /></button>;
  return <details className="script-future-menu script-package-menu script-share-menu app-popover" onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent?.isComposing || event.isComposing) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false;
  }}>
    <summary className="script-tool" aria-disabled={unavailable} tabIndex={unavailable ? -1 : 0}
      title={title} aria-label={t('app.share_script')} onClick={event => { if (unavailable) event.preventDefault(); }}><Share2 size={15} /></summary>
    <div className="script-future-menu-content">
      {targets.map(target => <button key={target.id} type="button" disabled={unavailable} onClick={event => {
        event.currentTarget.closest('details').open = false;
        if (!unavailable) actions.sharePackage(target.id);
      }}>{t(target.titleKey)}</button>)}
    </div>
  </details>;
}
