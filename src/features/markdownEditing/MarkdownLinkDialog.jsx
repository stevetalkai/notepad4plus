import { useState } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { markdownEditingError } from './markdownActionPresentation.js';
import { useMarkdownFormDialog, markdownDialogBackdrop, markdownFormComposition } from './markdownFormDialog.js';
import './markdownEditingForms.css';

export function MarkdownLinkDialog({ dialog, error, onCancel, onSubmit }) {
  const ref = useMarkdownFormDialog(), [title, setTitle] = useState(dialog.title), [url, setURL] = useState(dialog.url);
  const canSubmit = !!title.trim() && !!url.trim();
  return <dialog ref={ref} className="app-dialog markdown-editing-dialog markdown-link-dialog" data-markdown-editing-dialog
    aria-labelledby="markdown-link-title" onMouseDown={event => markdownDialogBackdrop(event, onCancel)}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <form onKeyDown={markdownFormComposition} onSubmit={event => { event.preventDefault(); if (canSubmit) onSubmit({ title: title.trim(), url: url.trim() }); }}>
      <h2 id="markdown-link-title">{t('app.markdown_link')}</h2>
      <label className="markdown-editing-field"><span>{t('app.markdown_title')}</span><input data-default-focus value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className="markdown-editing-field"><span>{t('app.markdown_url')}</span><input value={url} onChange={event => setURL(event.target.value)} /></label>
      {error && <p className="markdown-editing-form-error" role="alert">{markdownEditingError(error, t)}</p>}
      <footer className="markdown-editing-form-actions"><button type="button" onClick={onCancel}>{t('app.cancel')}</button>
        <button type="submit" disabled={!canSubmit}>{t(dialog.actionID === 'link.edit' ? 'app.save' : 'app.markdown_insert')}</button></footer>
    </form>
  </dialog>;
}
