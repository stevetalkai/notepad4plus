import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle, Circle } from 'lucide-react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/zh-Hans.js';
import { extensionGrid } from './folderSearchPresentation.js';

export function FolderSearchExtensions({ state, actions, disabled = false }) {
  const host = useRef(null), trigger = useRef(null), [width, setWidth] = useState(240), [open, setOpen] = useState(false);
  const id = useId();
  useLayoutEffect(() => {
    const node = host.current, window = node.ownerDocument.defaultView;
    const measure = () => setWidth(Math.max(1, Math.floor(node.clientWidth)));
    const observer = window.ResizeObserver ? new window.ResizeObserver(measure) : null;
    observer?.observe(node); measure(); return () => observer?.disconnect();
  }, []);
  const selected = new Set(state.selectedExtensions), all = selected.size === 0;
  const summary = t(all ? 'app.workspace_types_all' : 'app.workspace_types_selected_count', { count: selected.size });
  const grid = extensionGrid(state.extensions, width);
  useEffect(() => { if (!grid.hasMore) setOpen(false); }, [grid.hasMore]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  return <div ref={host} className="folder-search-extensions">
    <div className="folder-search-extension-summary"><span>{summary}</span>
      {grid.hasMore && <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}>{t('app.workspace_types_more_count', { count: state.extensions.length })}</button>}
    </div>
    {state.extensions.length ? <div className="folder-search-extension-grid" style={{ gridTemplateColumns: `repeat(${grid.columns}, minmax(0,1fr))` }}>
      <Chip label={t('app.workspace_search_all_types')} selected={all} onClick={actions.selectAllExtensions} />
      {grid.visible.map(extension => <Chip key={extension} label={`.${extension}`} selected={selected.has(extension)}
        onClick={() => actions.toggleExtension(extension)} />)}
    </div> : <span className="folder-search-no-types">{t('app.no_files_found')}</span>}
    {open && !disabled && grid.hasMore && trigger.current && <ExtensionPicker id={id} state={state} actions={actions} summary={summary} trigger={trigger}
      onClose={focus => { setOpen(false); if (focus) trigger.current?.focus(); }} />}
  </div>;
}

function Chip({ label, selected, onClick }) {
  return <button type="button" aria-pressed={selected} title={label} onClick={onClick}>{label}</button>;
}

function ExtensionPicker({ id, state, actions, summary, trigger, onClose }) {
  const panel = useRef(null), input = useRef(null), [query, setQuery] = useState(''), [position, setPosition] = useState({ left: 12, top: 12 });
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const window = trigger.current.ownerDocument.defaultView;
    const place = () => {
      const anchor = trigger.current.getBoundingClientRect(), bounds = panel.current.getBoundingClientRect();
      setPosition({ left: Math.max(12, Math.min(anchor.right + 8, window.innerWidth - bounds.width - 12)),
        top: Math.max(12, Math.min(anchor.top, window.innerHeight - bounds.height - 12)) });
    };
    place(); input.current.focus(); window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);
  useEffect(() => {
    const page = trigger.current.ownerDocument;
    const outside = event => { if (!panel.current.contains(event.target) && !trigger.current.contains(event.target)) close.current(false); };
    const keyboard = event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); close.current(true);
    };
    page.addEventListener('pointerdown', outside, true); page.addEventListener('focusin', outside); page.addEventListener('keydown', keyboard, true);
    return () => { page.removeEventListener('pointerdown', outside, true); page.removeEventListener('focusin', outside); page.removeEventListener('keydown', keyboard, true); };
  }, []);
  const selected = new Set(state.selectedExtensions), all = selected.size === 0, Icon = all ? CheckCircle : Circle;
  const search = query.trim().toLocaleLowerCase();
  const filtered = state.extensions.filter(extension => `.${extension}`.toLocaleLowerCase().includes(search));
  return createPortal(<div ref={panel} id={id} className="folder-search-extension-picker" role="dialog" aria-modal="false"
    aria-label={t('app.workspace_types_title')} style={position}>
    <h3>{t('app.workspace_types_title')}</h3><input ref={input} value={query} onChange={event => setQuery(event.target.value)}
      aria-label={t('app.workspace_types_search_placeholder')} placeholder={t('app.workspace_types_search_placeholder')} spellCheck={false} />
    <div className="folder-search-picker-summary"><button type="button" onClick={actions.selectAllExtensions}><Icon size={13} aria-hidden="true" />
      {t('app.workspace_types_all')}</button><span>{summary}</span></div>
    <div className="folder-search-picker-types">{filtered.map(extension => <label key={extension}>
      <input type="checkbox" checked={selected.has(extension)} onChange={() => actions.toggleExtension(extension)} />.{extension}</label>)}
      {!filtered.length && <div>{t('app.workspace_types_no_matches')}</div>}</div>
    <footer><button type="button" onClick={() => onClose(true)}>{t('app.close')}</button></footer>
  </div>, trigger.current.ownerDocument.body);
}
