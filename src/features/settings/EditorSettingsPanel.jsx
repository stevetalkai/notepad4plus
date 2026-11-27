import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { parseRulers } from '../layout/appearancePreferences.js';
import { SnapshotSettings } from '../history/SnapshotSettings.jsx';
import { FullwidthSettings } from './FullwidthSettings.jsx';

function Row({ label, children }) {
  return <label className="preference-row"><span>{t(label)}</span><span className="preference-control">{children}</span></label>;
}

export function EditorSettingsPanel({ appearance, update, platform }) {
  const [rulersText, setRulersText] = useState(() => appearance.rulers.join(', '));
  const pendingRulers = useRef(rulersText);
  pendingRulers.current = rulersText;
  useEffect(() => { setRulersText(appearance.rulers.join(', ')); }, [appearance.rulers.join(',')]);
  const commitRulers = () => {
    const rulers = parseRulers(rulersText);
    update({ rulers });
    setRulersText(rulers.join(', '));
  };
  useEffect(() => () => update({ rulers: parseRulers(pendingRulers.current) }), []);
  const number = (key, min, max) => <input type="number" min={min} max={max} step="1" value={appearance[key]}
    onChange={(event) => { if (event.target.value !== '') update({ [key]: Number(event.target.value) }); }} />;
  return <div className="editor-settings-panel">
    <Row label="app.theme_font_family"><input type="text" value={appearance.fontFamily} maxLength={120}
      placeholder={t('app.theme_font_default')} onChange={event => update({ fontFamily: event.target.value })} /></Row>
    <Row label="app.theme_line_height"><select value={appearance.lineHeightMultiplier} onChange={event => update({ lineHeightMultiplier: Number(event.target.value) })}>
      <option value={0}>{t('app.theme_font_default')}</option>{[1, 1.2, 1.4, 1.6, 1.8, 2, 2.4, 2.5].map(value => <option key={value} value={value}>{value}×</option>)}
    </select></Row>
    <Row label="app.font_size">{number('fontSize', 8, 48)}<span>pt</span></Row>
    <Row label="app.tab_width">{number('tabSize', 1, 8)}</Row>
    <h3>{t('app.editor_display')}</h3>
    {[
      ['lineNumbers', 'line_numbers'], ['minimap', 'minimap'], ['stickyScroll', 'sticky_scroll'],
      ['bracketPairColorization', 'bracket_pair_colorization'], ['autoClosingBrackets', 'auto_closing_brackets'],
      ['indentGuides', 'indent_guides'],
    ].map(([name, label]) => <Row label={`app.${label}`} key={name}>
      <input type="checkbox" checked={appearance[name]} onChange={(event) => update({ [name]: event.target.checked })} />
    </Row>)}
    <FullwidthSettings appearance={appearance} update={update} />
    <Row label="app.cursor_blinking"><select value={appearance.cursorBlinking} onChange={(event) => update({ cursorBlinking: event.target.value })}>
      {['blink', 'smooth', 'solid', 'expand', 'phase'].map((value) => <option key={value} value={value}>{t(`app.cursor_${value}`)}</option>)}
    </select></Row>
    <Row label="app.whitespace"><select value={appearance.renderWhitespace} onChange={(event) => update({ renderWhitespace: event.target.value })}>
      {['none', 'boundary', 'all'].map((value) => <option key={value} value={value}>{t(`app.whitespace_${value}`)}</option>)}
    </select></Row>
    <h3>{t('app.editor_save')}</h3>
    <Row label="app.auto_save"><select value={appearance.autoSaveInterval} onChange={(event) => update({ autoSaveInterval: Number(event.target.value) })}>
      {[0, 10, 30, 60, 300].map((seconds) => <option key={seconds} value={seconds}>
        {seconds === 0 ? t('app.auto_save_off') : seconds < 60 ? t('app.auto_save_seconds', { seconds })
          : t(seconds === 60 ? 'app.auto_save_one_minute' : 'app.auto_save_five_minutes')}
      </option>)}
    </select></Row>
    <SnapshotSettings platform={platform} />
    <h3>{t('app.editor_other')}</h3>
    <Row label="app.show_rulers"><input type="checkbox" checked={appearance.showRulers} onChange={(event) => update({ showRulers: event.target.checked })} />
      <input type="text" className="rulers-input" value={rulersText} aria-label={t('app.rulers_columns')} disabled={!appearance.showRulers}
        placeholder="80, 120" onChange={(event) => setRulersText(event.target.value)} onBlur={commitRulers}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitRulers(); } }} />
    </Row>
    <Row label="app.scroll_beyond_last_line"><input type="checkbox" checked={appearance.scrollBeyondLastLine}
      onChange={(event) => update({ scrollBeyondLastLine: event.target.checked })} /></Row>
    <Row label="app.font_ligatures"><input type="checkbox" checked={appearance.fontLigatures}
      onChange={(event) => update({ fontLigatures: event.target.checked })} /></Row>
  </div>;
}
