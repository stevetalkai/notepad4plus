// Source: fixed main EditorViewModel+MarkdownImageHosting.swift: inserting an
// existing hosted link and restoring a recorded local source.
import { insertableMarkdownImage, replacingFirstImageURL } from './markdownImageHosting.js';

export class MarkdownImageHostingActions {
  constructor(owner) { this.owner = owner; this.sequence = 0; }

  fail = error => {
    const owner = this.owner;
    if (error?.code === 'markdownHostedSourceNotFound') owner.warn('app.markdown_image_hosting_local_source_not_found');
    else if (error?.code === 'markdownHostedSourceMissing') owner.warn('app.markdown_image_hosting_local_source_missing');
    else if (error?.code === 'markdownHostedLinkInvalid') owner.warn('app.markdown_image_hosting_link_invalid');
    else owner.fail(error);
  };
  insertMarkdown(target, markdown) {
    if (!this.owner.insertText(target, markdown)) return false;
    this.owner.notify('app.markdown_image_hosting_link_inserted');
    return true;
  }

  // “Insert Hosted Image Link…”: a link on the clipboard first, otherwise a prompt.
  insertLink = async target => {
    const owner = this.owner;
    if (!target || !owner.available()) return false;
    let text = '';
    try { text = String((await owner.platform.readClipboardText())?.text ?? ''); } catch { text = ''; }
    if (!owner.current(target)) { owner.warn('app.operation_canceled'); return false; }
    const markdown = insertableMarkdownImage(text);
    if (markdown) return this.insertMarkdown(target, markdown);
    owner.publish({ prompt: { id: ++this.sequence, target, text: text.trim() } });
    return true;
  };
  submitPrompt = text => {
    const prompt = this.owner.snapshot.prompt;
    if (!prompt) return false;
    this.owner.publish({ prompt: null });
    const markdown = insertableMarkdownImage(text);
    if (!markdown) { this.owner.warn('app.markdown_image_hosting_link_invalid'); return false; }
    return this.insertMarkdown(prompt.target, markdown);
  };
  cancelPrompt = () => this.owner.publish({ prompt: null });

  // “Replace with Local Source Image”: only a recorded upload whose source still exists.
  restoreLocal = async (target, hostedURL) => {
    const owner = this.owner, url = String(hostedURL ?? '').trim();
    if (!target || !owner.available()) return false;
    if (!target.path) { owner.warn('app.no_file_path_document_not_saved'); return false; }
    if (!url) { owner.warn('app.markdown_image_hosting_reference_not_found'); return false; }
    return owner.run(async () => {
      try {
        const source = await owner.platform.findMarkdownHostedSource({ documentId: target.documentId, hostedUrl: url });
        if (!owner.current(target)) { owner.warn('app.operation_canceled'); return false; }
        const updated = replacingFirstImageURL(target.model.getValue(), url, source.localMarkdownUrl);
        if (updated == null) { owner.warn('app.markdown_image_hosting_reference_not_found'); return false; }
        if (!owner.replaceDocument(target, updated)) return false;
        owner.notify('app.markdown_image_hosting_local_source_restored'); return true;
      } catch (error) { this.fail(error); return false; }
    });
  };
}
