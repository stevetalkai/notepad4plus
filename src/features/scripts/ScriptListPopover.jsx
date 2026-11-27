import { useEffect, useRef } from 'react';
import { Pin, PinOff } from 'lucide-react';
import { PackIcon } from '../icons/PackIcon.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { scriptShortcutLabel } from '../../platform/scriptShortcuts.js';
import { scriptPluginName, scriptPluginSummary } from './scriptPluginPresentation.js';
import { scriptPluginGroups } from './scriptPluginGroups.js';
import { ScriptCategoryIcon, ScriptPluginBadge } from './ScriptPluginBadge.jsx';
import { ScriptLibraryStatus } from './ScriptLibraryStatus.jsx';
import './scriptLibraryUi.css';

export function ScriptListPopover({ state, actions, disabled, canRunDocument, iconPackId,
  platform = globalThis.navigator?.platform ?? '' }) {
  const ref = useRef(null), trigger = useRef(null);
  const latest = useRef(null); latest.current = { state, actions };
  useEffect(() => { if (disabled && state?.open) actions.closeList(); }, [disabled, state?.open, actions?.closeList]);
  useEffect(() => {
    if (!state?.open) return;
    const owner = ref.current.ownerDocument, window = owner.defaultView;
    const close = () => latest.current.actions.closeList();
    const outside = event => { if (!ref.current?.contains(event.target)) close(); };
    const escape = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); close(); trigger.current?.focus();
    };
    owner.addEventListener('pointerdown', outside); owner.addEventListener('keydown', escape);
    window.addEventListener('blur', close);
    return () => {
      owner.removeEventListener('pointerdown', outside); owner.removeEventListener('keydown', escape);
      window.removeEventListener('blur', close);
    };
  }, [state?.open]);
  const groups = scriptPluginGroups(state?.plugins ?? []);
  const canRun = !!state?.ready && !!canRunDocument && !disabled && !state.busy;
  const library = state?.library ?? state;
  const canPin = !!state?.ready && !!library?.ready && !!library.writable && !disabled && !state.busy
    && !state.saving && !library.saving;
  const pinnedCount = (state?.plugins ?? []).filter(plugin => plugin.isPinned).length;
  return <div className="script-list-popover" ref={ref}>
    <button ref={trigger} type="button" className="toolbar-button color-script" disabled={disabled || !state}
      aria-label={t('app.script_list')} title={t('app.script_list')} aria-haspopup="menu" aria-expanded={!!state?.open}
      onClick={() => state.open ? actions.closeList() : actions.openList()}>
      <PackIcon iconKey="pin" packId={iconPackId} Fallback={Pin} size={18} symbolSize={13} /><span className="script-list-trigger-count">{pinnedCount}</span>
    </button>
    {state?.open && !disabled && <div className="script-list-content" role="menu" aria-label={t('app.script_list')}
      onKeyDown={event => {
        if (event.nativeEvent?.isComposing || event.isComposing) return;
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const buttons = [...event.currentTarget.querySelectorAll('[role="menuitem"]:not(:disabled)')];
        if (!buttons.length) return;
        const current = buttons.indexOf(event.currentTarget.ownerDocument.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : current < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
            : (current + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
        event.preventDefault(); buttons[next].focus();
      }}>
      <header><h3>{t('app.pinned_scripts')}</h3><span className="script-list-count">{pinnedCount}/1</span></header>
      <p className="script-list-pin-hint"><Pin size={10} />{t('app.pinned_scripts_pin_hint')}</p>
      <ScriptLibraryStatus library={library} actions={actions} />
      <div className="script-list-scroll">{groups.map(group => <section key={group.id}>
        <h4><ScriptCategoryIcon category={group.id} />{t(group.titleKey)}</h4>
        {group.plugins.map(plugin => <div className="script-list-row" key={plugin.id}>
          <button type="button" role="menuitem" className={`script-list-run ${state.selectedId === plugin.id ? 'is-selected' : ''}`}
            disabled={!canRun || plugin.isEnabled === false} title={scriptPluginSummary(plugin, t)} onClick={() => {
              if (!canRun || plugin.isEnabled === false) return;
              actions.closeList(); actions.runPlugin(plugin.id);
            }}><ScriptPluginBadge plugin={plugin} /><span className="script-list-name">{scriptPluginName(plugin, t)}</span>
            {plugin.isPinned && Number.isInteger(plugin.shortcutSlot) && plugin.shortcutSlot >= 1 && plugin.shortcutSlot <= 9
              && <span className="script-list-shortcut">{scriptShortcutLabel(plugin.shortcutSlot, platform)}</span>}</button>
          <button type="button" className={`script-list-pin ${plugin.isPinned ? 'is-pinned' : ''}`} disabled={!canPin}
            title={t(plugin.isPinned ? 'app.unpin_from_main_toolbar' : 'app.pin_to_main_toolbar')}
            aria-label={t(plugin.isPinned ? 'app.unpin_from_main_toolbar' : 'app.pin_to_main_toolbar')}
            aria-pressed={!!plugin.isPinned} onClick={event => {
              event.preventDefault(); event.stopPropagation();
              if (canPin) actions.setPinned(!plugin.isPinned, plugin.id);
            }}>{plugin.isPinned ? <PinOff size={11} />
              : <PackIcon iconKey="pin" packId={iconPackId} Fallback={Pin} size={18} symbolSize={11} />}</button>
        </div>)}
      </section>)}</div>
    </div>}
  </div>;
}
