import { t } from '../../i18n/zh-Hans.js';

// Bind conversion, Save As and image insertion to the same editor and model.
// Mixed text/image clipboard contents continue through ordinary text paste.
export async function pastePlainTextImage({ session, target, show, notify, setLanguage, insertImage, onConverted }) {
  const { documentId, model, editor } = target ?? {};
  const entry = session.entries.get(documentId);
  if (!entry || !editor || editor.getModel() !== model || entry.metadata.readOnlyInEditor
    || (model.preferredLanguage ?? model.requestedLanguage ?? model.getLanguageId?.()) !== 'plaintext') return false;
  const version = model.getVersionId();
  const current = () => !session.disposed && session.entries.get(documentId) === entry && entry.buffer === model
    && !model.isDisposed?.() && model.getVersionId() === version && editor.getModel() === model;
  try {
    const text = await session.platform.readClipboardText();
    if (!current() || text?.text) return false;
  } catch { if (!current()) return false; }
  if (typeof session.platform.readMarkdownClipboardImage !== 'function') return false;
  let image;
  try { image = await session.platform.readMarkdownClipboardImage({ documentId, saved: false }); }
  catch { return false; }
  if (!current() || !image || image.kind === 'none') return false;
  if (entry.metadata.path) { notify('app.paste_image_plain_text_unsupported', {}, 'warning'); return true; }
  const choice = await show({ type: 'confirm', title: t('app.paste_image_convert_markdown_title'),
    message: t('app.paste_image_convert_markdown_message') });
  if (!current()) return true;
  if (choice !== 'ok') { notify('app.paste_image_plain_text_unsupported', {}, 'info'); return true; }
  const previous = model.preferredLanguage ?? null;
  await setLanguage('markdown');
  if (!current()) return true;
  let saved = false;
  try { saved = await session.save(documentId, { saveAs: true }); }
  finally { if (!saved && current()) await setLanguage(previous); }
  if (!saved || !current()) return true;
  onConverted?.(documentId);
  await insertImage({ editor });
  return true;
}
