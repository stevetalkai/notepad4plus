import { Fragment, useEffect, useRef, useState } from 'react';
import { Braces, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';

// Source: fixed main de52d696 WebApp/src/json/JSONToolsToolbar.jsx.
// All actions use the actual primary model. Extensions add their own sections.
export function JSONToolsToolbar({ documentId, busy, canFormat, previewEnabled, onAction, extensions = [] }) {
  const [open, setOpen] = useState(false), [status, setStatus] = useState('idle');
  const sections = extensions.filter(part => part.jsonTools);
  const closeSections = () => sections.forEach(part => part.jsonTools.close?.());
  const host = useRef(null), ticket = useRef(0), timer = useRef(null);
  useEffect(() => {
    ticket.current++; setOpen(false); setStatus('idle');
    return () => { ticket.current++; globalThis.clearTimeout(timer.current); };
  }, [documentId]);
  useEffect(() => {
    if (!open) return;
    // Clicking the editor only hides the tools; work a section started may continue,
    // and its dialogs are outside this toolbar's DOM tree.
    const outside = event => { if (!host.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape' && !event.isComposing) { event.stopPropagation(); setOpen(false); closeSections(); } };
    globalThis.document.addEventListener('pointerdown', outside, true);
    host.current?.addEventListener('keydown', escape);
    return () => { globalThis.document.removeEventListener('pointerdown', outside, true); host.current?.removeEventListener('keydown', escape); };
  }, [open]);
  const format = async () => {
    if (busy || !canFormat || status === 'formatting') return;
    globalThis.clearTimeout(timer.current);
    const current = ++ticket.current;
    setStatus('formatting');
    const ok = await onAction('format', documentId, { editorRole: 'primary' });
    if (ticket.current !== current) return;
    setStatus(ok === true ? 'done' : 'idle');
    if (ok === true) timer.current = globalThis.setTimeout(() => { if (ticket.current === current) setStatus('idle'); }, 1200);
  };
  return <div className="json-tools-toolbar" ref={host}>
    <button type="button" className="json-tools-toggle" disabled={busy} title={t('app.json_tools_title')}
      aria-label={t('app.json_tools_title')} aria-expanded={open} onClick={() => {
        if (open) closeSections(); setOpen(value => !value);
      }}>
      <Braces size={14} /><span>JSON</span>
    </button>
    {open && <section className="json-tools-panel" role="dialog" aria-label={t('app.json_tools_title')}>
      <header><strong>{t('app.json_tools_title')}</strong><button type="button" onClick={() => { setOpen(false); closeSections(); }}
        aria-label={t('app.close')}><X size={14} /></button></header>
      <div className="json-tools-format-row"><div><strong>{t('app.json_format_title')}</strong><p>{t('app.json_format_help')}</p></div>
        <button type="button" disabled={busy || !canFormat || status === 'formatting'} onClick={() => { void format(); }}>
          {t(status === 'formatting' ? 'app.json_formatting' : status === 'done' ? 'app.json_format_done' : 'app.json_format_action')}
        </button></div>
      <button type="button" className="json-tools-structure" disabled={busy} aria-pressed={previewEnabled}
        onClick={() => onAction('preview', documentId)}><Braces size={14} />{t('app.json_structure')}</button>
      {sections.map((part, index) => <Fragment key={index}>{part.jsonTools.render({ disabled: busy })}</Fragment>)}
    </section>}
  </div>;
}
