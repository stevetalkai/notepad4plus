import { useEffect, useId, useRef, useState } from 'react';
import { Bookmark, FileText, Navigation, Search, Settings, Eye, AlertCircle, Sparkles } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { filterPaletteCommands, paletteSelection, selectedPaletteCommand } from './paletteSearch.js';
import './commandPalette.css';

const icons = { navigation: Navigation, file: FileText, view: Eye, bookmarks: Bookmark, settings: Settings, ai: Sparkles };
// The original palette titles its AI group with app.quickaction_group.ai.
const groupTitle = group => t(group === 'ai' ? 'app.quickaction_group.ai' : `app.palette_group_${group}`);

export function CommandList({ commands, finish }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [warningId, setWarningId] = useState(null);
  const list = useRef(null);
  const prefix = useId();
  const matches = filterPaletteCommands(commands, query);
  const current = paletteSelection(selected, matches.length, 0);
  const warning = commands.find(command => command.id === warningId)?.unavailableReason ?? '';
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [current, query]);
  const run = index => {
    const command = selectedPaletteCommand(matches, index);
    if (command) finish(command.id);
    else setWarningId(matches[index]?.id ?? null);
  };
  const search = value => { setQuery(value); setSelected(0); setWarningId(null); };
  return <div className="command-palette">
    <label className="command-query"><Search size={16} aria-hidden="true" />
      <input data-default-focus value={query} onChange={event => search(event.target.value)}
        placeholder={t('app.palette_placeholder')} aria-label={t('app.command_palette')}
        role="combobox" aria-expanded="true" aria-controls={`${prefix}-results`}
        aria-activedescendant={matches[current] ? `${prefix}-row-${current}` : undefined}
        onKeyDown={event => {
          if (event.isComposing) return;
          if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault(); setSelected(index => paletteSelection(index, matches.length, event.key === 'ArrowDown' ? 1 : -1));
          } else if (event.key === 'Enter') { event.preventDefault(); run(current); }
        }} />
      {!!query && <button className="command-query-clear" onClick={() => search('')} aria-label={t('app.clear_search')}>×</button>}
    </label>
    <div className="command-results" ref={list} id={`${prefix}-results`} role="listbox" aria-label={t('app.command_palette')}>
      {matches.length ? matches.map((command, index) => {
        const group = command.group ?? 'navigation';
        const Icon = icons[group] ?? Navigation;
        return <div key={command.id}>
          {matches[index - 1]?.group !== group && <div className="command-group-title">{groupTitle(group)}</div>}
          <button id={`${prefix}-row-${index}`} role="option" aria-selected={index === current}
            aria-disabled={command.available === false} title={command.unavailableReason || command.subtitle}
            className={index === current ? 'is-selected' : ''} onClick={() => { setSelected(index); run(index); }}>
            <span className={`command-group-icon command-group-${group}`}><Icon size={13} aria-hidden="true" /></span>
            <span className="command-row-text"><strong>{command.label}</strong>
              {command.subtitle && <small>{command.subtitle}</small>}
            </span>
            {command.available === false && <AlertCircle size={12} aria-hidden="true" />}
            {command.shortcut && <kbd>{command.shortcut}</kbd>}
          </button>
        </div>;
      }) : <div className="command-empty"><p>{t('app.palette_no_match', { query })}</p>
        <p>{t('app.palette_try_these')}</p>
        {commands.filter(command => ['new', 'open', 'goto-line', 'settings'].includes(command.id)).map(command =>
          <button key={command.id} onClick={() => search(command.label)}>{command.label}</button>)}
      </div>}
    </div>
    {warning && <p className="command-warning" role="status">{warning}</p>}
    <footer className="command-hints">
      <span><kbd>↑↓</kbd>{t('app.palette_hint_navigate')}</span>
      <span><kbd>↵</kbd>{t('app.palette_hint_run')}</span><span><kbd>Esc</kbd>{t('app.palette_hint_close')}</span>
    </footer>
  </div>;
}
