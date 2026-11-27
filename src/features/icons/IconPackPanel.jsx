import { CheckCircle2, Columns2, Pin, Save, Settings, Sparkles } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useLocale } from '../../i18n/useLocale.js';
import { badgedLabel, guardAllows } from '../../extensions.js';
import { iconPacks, getIconPack } from './iconPacks.js';
import { PackIcon } from './PackIcon.jsx';
import './iconPacks.css';

const previewIcons = { save: Save, ai: Sparkles, diff: Columns2, pin: Pin, settings: Settings };

export function IconPackPanel({ selectedId, onSelect }) {
  useLocale();
  const activeId = getIconPack(selectedId).id;

  return <section className="icon-pack-panel" aria-labelledby="icon-pack-heading">
    <h3 id="icon-pack-heading">{t('app.settings_icon_pack')}</h3>
    <div className="icon-pack-list">
      {iconPacks().map(pack => {
        const selected = pack.id === activeId;
        return <button type="button" key={pack.id} className="icon-pack-card"
          aria-pressed={selected} aria-label={pack.name} data-icon-pack-choice={pack.id}
          title={pack.name} onClick={() => guardAllows(pack) && onSelect(pack.id)}>
          <span className="icon-pack-name-column">
            <span className="icon-pack-name"><strong>{badgedLabel(pack, pack.name)}</strong></span>
            <span className="icon-pack-description">{t(`app.icon_pack_description_${pack.id.replaceAll('-', '_')}`)}</span>
          </span>
          <span className="icon-pack-preview" aria-hidden="true">
            {Object.entries(previewIcons).map(([key, Fallback]) =>
              <PackIcon key={key} iconKey={key} packId={pack.id} size={24} symbolSize={13} Fallback={Fallback} />)}
          </span>
          <span className="icon-pack-state" aria-hidden="true">
            {selected && <CheckCircle2 className="icon-pack-check" size={16} />}
          </span>
        </button>;
      })}
    </div>
  </section>;
}
