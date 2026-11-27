import { Pin } from 'lucide-react';
import { graphemeSegments } from 'unicode-segmenter/grapheme';
import { t } from '../../i18n/zh-Hans.js';
import { PackIcon } from '../icons/PackIcon.jsx';
import { scriptPluginName, trimScriptName } from './scriptPluginPresentation.js';
import './scriptPinning.css';

// Fixed main uses Swift String.prefix(2), which counts complete characters.
function shortTitle(name, id) {
  const value = trimScriptName(name) || id;
  const parts = [];
  for (const { segment } of graphemeSegments(value)) {
    parts.push(segment);
    if (parts.length === 2) break;
  }
  return parts.join('') || id;
}

export function ScriptPinnedToolbar({ plugins = [], disabled, onRun, iconPackId, selectedId }) {
  return plugins.map(plugin => {
    const name = scriptPluginName(plugin, t);
    const fullName = trimScriptName(name) ? name : plugin.id;
    const blocked = !!disabled || plugin.isEnabled === false;
    return <button key={plugin.id} type="button"
      className={`toolbar-button script-pinned-toolbar-button ${plugin.id === selectedId ? 'is-selected' : ''}`}
      disabled={blocked} title={t('app.run_script_placeholder', { name: fullName })}
      aria-label={t('app.run_script_placeholder', { name: fullName })}
      onClick={() => { if (!blocked) onRun(plugin.id); }}>
      <PackIcon iconKey="pin" packId={iconPackId} Fallback={Pin} size={22} symbolSize={14} />
      <span>{shortTitle(name, plugin.id)}</span>
    </button>;
  });
}
