import { useState } from 'react';
import { Link } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useMarkdownFormDialog, markdownDialogBackdrop, markdownFormComposition } from '../markdownEditing/markdownFormDialog.js';
import './markdownImageDialogs.css';

// A compact confirmation-style sheet, also used by extensions.
export function SmallDialog({ labelledBy, icon, onCancel, children }) {
  const ref = useMarkdownFormDialog();
  return <dialog ref={ref} className="app-dialog markdown-image-dialog markdown-image-small-dialog" aria-labelledby={labelledBy}
    onMouseDown={event => markdownDialogBackdrop(event, onCancel)} onCancel={event => { event.preventDefault(); onCancel(); }}>
    <div className="markdown-image-small-body"><span className="markdown-image-small-icon" aria-hidden="true">{icon}</span>
      <div className="markdown-image-small-content">{children}</div></div>
  </dialog>;
}

// The original NSAlert accessory field: prefilled with the clipboard text.
export function MarkdownHostedLinkDialog({ prompt, onCancel, onSubmit }) {
  const [text, setText] = useState(prompt.text);
  return <SmallDialog labelledBy="markdown-hosted-link-title" icon={<Link size={20} />} onCancel={onCancel}>
    <form onKeyDown={markdownFormComposition} onSubmit={event => { event.preventDefault(); onSubmit(text); }}>
      <h2 id="markdown-hosted-link-title">{t('app.markdown_image_hosting_insert_link')}</h2>
      <input className="markdown-image-link-input" data-default-focus value={text} placeholder="https://example.com/image.png"
        onChange={event => setText(event.target.value)} />
      <footer className="markdown-image-actions"><span />
        <button type="button" onClick={onCancel}>{t('app.cancel')}</button>
        <button type="submit" className="is-primary">{t('app.ok')}</button></footer>
    </form>
  </SmallDialog>;
}
