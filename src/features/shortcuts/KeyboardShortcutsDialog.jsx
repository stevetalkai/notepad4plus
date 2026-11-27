import { useEffect, useRef, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { shortcutSections } from './shortcutCatalog.js';
import './keyboardShortcuts.css';

export function KeyboardShortcutsDialog({ finish }) {
  const ref = useRef(null), input = useRef(null);
  const [query, setQuery] = useState('');
  const drag = useDialogDrag(ref);
  const sections = shortcutSections(navigator.platform, query);
  const all = shortcutSections(navigator.platform);
  const count = all.reduce((total, section) => total + section.items.length, 0);
  const close = () => finish('cancel');
  useEffect(() => { ref.current.showModal(); input.current.focus(); }, []);
  return <dialog ref={ref} className="app-dialog keyboard-shortcuts-dialog" aria-labelledby="keyboard-shortcuts-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="keyboard-shortcuts-heading" {...drag}>
      <span className="keyboard-shortcuts-icon"><Keyboard size={22} /></span>
      <div><h2 id="keyboard-shortcuts-title">{t('app.keyboard_shortcuts')}</h2>
        <p>{t('app.keyboard_shortcuts_summary', { count, categories: all.length })}</p></div>
      <button onClick={close} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <div className="keyboard-shortcuts-search"><Search size={15} />
      <input ref={input} value={query} onChange={event => setQuery(event.target.value)} spellCheck={false}
        placeholder={t('app.search_shortcuts_placeholder')} aria-label={t('app.search_shortcuts_placeholder')} />
      {query && <button onClick={() => { setQuery(''); input.current.focus(); }} aria-label={t('app.clear')}><X size={14} /></button>}
    </div>
    <div className="keyboard-shortcuts-list">
      {sections.map(section => <section key={section.id} aria-labelledby={`shortcut-category-${section.id}`}>
        <h3 id={`shortcut-category-${section.id}`}>{section.title}</h3>
        <dl>{section.items.map(item => <div className="keyboard-shortcuts-row" key={item.id}>
          <dt>{item.label}</dt><dd><kbd>{item.keys}</kbd></dd>
        </div>)}</dl>
      </section>)}
      {!sections.length && <p className="keyboard-shortcuts-empty" role="status">{t('app.keyboard_shortcuts_empty')}</p>}
    </div>
    <div className="dialog-actions keyboard-shortcuts-footer"><button onClick={close}>{t('app.close')}</button></div>
  </dialog>;
}
