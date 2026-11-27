import { encodings, encodingName } from '../features/documents/encodings.js';
import { lineEndings } from '../features/documents/lineEndings.js';
import { Popover } from './Popover.jsx';
import { t } from '../i18n/zh-Hans.js';

export function DocumentFormatMenus({ active, onAction, busy }) {
  const choose = (close, action, value) => { close(); onAction(action, active.id, value); };
  return <>
    <Popover className="encoding-menu" label={encodingName(active?.encoding ?? 'utf-8')} disabled={busy || !active}>
      {(close) => <div role="menu" aria-label={t('app.encoding_menu')}>
        <p className="menu-section">{t('app.redecode_encoding')}</p>
        {(!active?.path || active?.dirty) && <p className="menu-hint">{t(active?.path ? 'app.redecode_unsaved_hint' : 'app.redecode_file_hint')}</p>}
        {encodings.map(([id, name]) => <button role="menuitem" key={`decode-${id}`} disabled={!active?.path || active?.dirty}
          onClick={() => choose(close, 'redecode', { encoding: id })}>{name}</button>)}
        <p className="menu-section">{t('app.save_encoding')}</p>
        <p className="menu-hint">{t(active?.path ? 'app.save_encoding_hint' : 'app.future_encoding_hint')}</p>
        {encodings.map(([id, name]) => <button role="menuitem" key={`encode-${id}`}
          onClick={() => choose(close, 'save-encoding', { encoding: id })}>{name}</button>)}
      </div>}
    </Popover>
    <Popover label={active?.eol ?? 'LF'} disabled={busy || !active}>
      {(close) => <div role="menu" aria-label={t('app.line_endings')}>
        <p className="menu-section">{t('app.line_endings')}</p>
        {lineEndings.map((ending) => <button role="menuitemradio" aria-checked={active?.eol === ending} key={ending}
          onClick={() => choose(close, 'line-ending', { ending })}>{t(`app.line_ending_${ending.toLowerCase()}`)}</button>)}
      </div>}
    </Popover>
  </>;
}
