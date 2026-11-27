import { useEffect, useRef } from 'react';
import { List } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';

export function MarkdownPreviewToc({ state, controller, disabled }) {
  const toggle = useRef(null), panel = useRef(null), headings = state.headings;
  useEffect(() => {
    if (!state.tocOpen || !headings.length) return;
    const outside = event => {
      if (!toggle.current?.contains(event.target) && !panel.current?.contains(event.target)) controller.setTocOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [controller, state.tocOpen, headings]);
  if (!headings.length) return null;
  return <><button ref={toggle} type="button" className={`markdown-preview-action markdown-toc-toggle${state.tocOpen ? ' is-active' : ''}`}
    disabled={disabled} aria-label={t('app.markdown_outline')} title={t('app.markdown_outline')} aria-expanded={state.tocOpen}
    onClick={() => controller.setTocOpen(!state.tocOpen)}><List size={15} /></button>
    {state.tocOpen && <nav ref={panel} className="markdown-toc-panel" aria-label={t('app.markdown_outline')}>
      <div className="markdown-toc-title">{t('app.markdown_table_of_contents')}</div>
      <div className="markdown-toc-list">{headings.map(heading => <button key={`${heading.id}:${heading.startLine}`} type="button"
        className="markdown-toc-item" disabled={disabled} style={{ paddingLeft: `${Math.max(0, Number(heading.depth || 1) - 1) * 12 + 10}px` }}
        title={heading.title} onClick={() => controller.revealHeading(heading)}>
        <span className="markdown-toc-level">{t('app.markdown_heading_level', { level: heading.depth || 1 })}</span>
        <span className="markdown-toc-text">{heading.title || t('app.markdown_untitled_heading')}</span>
      </button>)}</div>
    </nav>}
  </>;
}
