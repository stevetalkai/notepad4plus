import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Search, FileText, Clock, X } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { useQuickOpen } from './useQuickOpen.js';
import { MiddlePath, parentDirectory } from './MiddlePath.jsx';
import './quickOpen.css';

export function QuickOpenDialog({ dialog, finish }) {
  const ref = useRef(null), input = useRef(null), list = useRef(null);
  const quick = useQuickOpen(dialog.session);
  const [selected, select] = useState(0);
  const drag = useDialogDrag(ref);
  const count = quick.items.length;
  const selection = Math.max(0, Math.min(selected, count - 1));
  const close = () => finish('cancel');
  const open = item => { if (item) finish(item); };
  useEffect(() => { ref.current.showModal(); input.current.focus(); }, []);
  useEffect(() => { select(0); }, [quick.query]);
  useLayoutEffect(() => {
    if (!count) return;
    const row = list.current?.querySelector(`[data-quick-open-index="${selection}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [selection, count]);
  const sections = [
    ['tabs', 'app.quick_open_open_tabs'], ['recent', 'app.quick_open_recent_files'],
  ].map(([group, key]) => ({ group, key,
    items: quick.items.map((item, index) => ({ item, index })).filter(({ item }) => item.group === group) }));
  return <dialog ref={ref} className="app-dialog quick-open-dialog" aria-labelledby="quick-open-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
      if (event.target !== ref.current) return;
      const bounds = ref.current.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <div className="quick-open-heading" {...drag}>
      <span className="quick-open-symbol"><ArrowLeftRight size={16} /></span>
      <div><h2 id="quick-open-title">{t('app.quick_open_title')}</h2><p>{t('app.quick_open_subtitle')}</p></div>
      <button onClick={close} aria-label={t('app.dismiss_dialog')}><X size={15} /></button>
    </div>
    <div className="quick-open-search"><Search size={13} />
      <input ref={input} value={quick.query} placeholder={t('app.quick_open_placeholder')} aria-label={t('app.quick_open_placeholder')}
        spellCheck={false} autoComplete="off" aria-controls="quick-open-results"
        aria-activedescendant={count ? `quick-open-option-${selection}` : undefined}
        onChange={event => quick.store.setQuery(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent?.isComposing || event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'ArrowUp') select(Math.max(0, selection - 1));
          else if (event.key === 'ArrowDown') select(Math.min(Math.max(0, count - 1), selection + 1));
          else open(quick.items[selection]);
        }} />
      {quick.query && <button aria-label={t('app.clear')} onClick={() => { quick.store.setQuery(''); input.current.focus(); }}><X size={13} /></button>}
    </div>
    {quick.recentWarning && <div role="alert" className="quick-open-warning">{errorMessage(quick.recentWarning)}</div>}
    {count ? <div ref={list} id="quick-open-results" role="listbox" aria-label={t('app.quick_open_title')} className="quick-open-results">
      {sections.map(section => !!section.items.length && <div role="group" aria-label={t(section.key)} key={section.group}>
        <h3>{t(section.key)}</h3>{section.items.map(({ item, index }) => <button role="option" aria-selected={selection === index}
          id={`quick-open-option-${index}`} data-quick-open-index={index} tabIndex={-1} key={`${item.type}:${item.id}`}
          title={item.path || item.name} className="quick-open-row" onClick={() => open(item)}>
          {item.type === 'open' ? <FileText size={14} /> : <Clock size={14} />}
          <span className="quick-open-name"><strong>{item.name}</strong>{item.path && <MiddlePath path={parentDirectory(item.path)} />}</span>
          {item.type === 'open' && <span className="quick-open-open-badge">{t('app.open')}</span>}
        </button>)}</div>)}
    </div> : <div className="quick-open-empty">{t('app.no_matching_files')}</div>}
    <div className="quick-open-footer"><span>{count ? t('app.placeholder_results', { count }) : ''}</span>
      <span>{t('app.quick_open_shortcuts_hint')}</span></div>
  </dialog>;
}
