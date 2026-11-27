import { CheckCircle2, Pin } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './scriptPinning.css';

export function ScriptPinControls({ state, actions, platform = globalThis.navigator?.platform ?? '' }) {
  const selected = state.selectedPlugin ?? state.plugins?.find(plugin => plugin.id === state.selectedId);
  const pinned = !!selected?.isPinned;
  const blocked = !selected || !!state.busy || !!state.demoProtected || !!state.packages?.busy || !!state.packages?.open
    || !state.library?.ready || !state.library?.writable || !!state.library?.saving;
  const pinUnavailable = !pinned && state.pinLimit === 0;
  const shortcutLabel = slot => /Mac/.test(platform) ? `⌘⌥${slot}` : `Ctrl+Alt+${slot}`;
  return <>
    <div className="script-selector-secondary script-pin-controls">
      <label className="script-pin-control" title={pinUnavailable
        ? t('app.pinned_scripts_limit_reached_placeholder', { count: state.pinLimit }) : undefined}>
        <input type="checkbox" checked={pinned} disabled={blocked || pinUnavailable}
          onChange={event => { if (!blocked && !pinUnavailable) actions.setPinned(event.target.checked); }} />
        <Pin size={11} aria-hidden="true" />{t('app.pin_to_main_toolbar')}
      </label>
      <label className="script-shortcut-control">{t('app.script_shortcut')}
        <select value={selected?.shortcutSlot ?? 'none'} disabled={blocked || !pinned}
          onChange={event => {
            if (blocked || !pinned) return;
            actions.setShortcutSlot(event.target.value === 'none' ? null : Number(event.target.value));
          }}>
          <option value="none">{t('app.no_shortcut')}</option>
          {Array.from({ length: 9 }, (_, index) => index + 1).map(slot =>
            <option key={slot} value={slot}>{shortcutLabel(slot)}</option>)}
        </select>
      </label>
    </div>
    {pinned && <p className="script-pin-hint"><CheckCircle2 size={10} aria-hidden="true" />{t('app.script_pinned_to_toolbar_hint')}</p>}
  </>;
}
