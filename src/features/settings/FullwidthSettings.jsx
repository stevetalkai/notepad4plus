import { t } from '../../i18n/zh-Hans.js';

export function FullwidthSettings({ appearance, update }) {
  return <div className="fullwidth-settings">
    <label className="preference-row"><span>{t('app.highlight_fullwidth_punctuation')}</span>
      <span className="preference-control">
        <select aria-label={t('app.fullwidth_scope')} value={appearance.fullwidthPunctuationHighlightScope}
          disabled={!appearance.highlightFullwidthPunctuation}
          onChange={(event) => update({ fullwidthPunctuationHighlightScope: event.target.value })}>
          <option value="code">{t('app.fullwidth_scope_code')}</option><option value="all">{t('app.fullwidth_scope_all')}</option>
        </select>
        <input type="checkbox" aria-label={t('app.highlight_fullwidth_punctuation')}
          checked={appearance.highlightFullwidthPunctuation}
          onChange={(event) => update({ highlightFullwidthPunctuation: event.target.checked })} />
      </span>
    </label>

  </div>;
}
