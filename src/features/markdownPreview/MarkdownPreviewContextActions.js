import { markdownPreviewSelection } from './markdownPreviewClipboard.js';
import { exportPreviewContextImage, previewImageLoaded, previewImageURL, previewImageReference } from './previewContextImage.js';

export class MarkdownPreviewContextActions {
  constructor(owner) { this.owner = owner; this.sequence = 0; this.operation = 0; }
  close = () => { this.sequence++; this.owner.publish({ contextMenu: null }); };
  invalidate = () => { this.operation++; this.close(); };
  valid = menu => !!menu && this.owner.validRendered() && this.owner.renderedContext === menu.context
    && this.owner.preview === menu.preview && menu.preview.isConnected
    && (!menu.image || menu.preview.contains(menu.image) && previewImageURL(menu.image) === menu.url && this.owner.assets === menu.assets);
  open = event => {
    const owner = this.owner, preview = owner.preview;
    if (!preview?.contains(event.target)) return false;
    // Even blank or not-yet-rendered preview space suppresses source menus.
    event.preventDefault(); event.stopPropagation(); this.operation++; this.close();
    if (!owner.validRendered() || !preview.isConnected || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return true;
    preview.focus?.({ preventScroll: true });
    const image = event.target.closest?.('img'), selectedText = markdownPreviewSelection(preview)?.text ?? '';
    const menu = { id: ++this.sequence, x: event.clientX, y: event.clientY, preview, context: owner.renderedContext, selectedText };
    if (image && preview.contains(image)) {
      const url = previewImageURL(image), registered = previewImageReference(owner.assets, url, preview.ownerDocument);
      // Native receives an opaque registered source, never a path or URL from
      // this menu. A missing registration is reported if a loaded image is copied.
      Object.assign(menu, { image, url, assets: owner.assets, reference: registered?.reference ?? null,
        loaded: previewImageLoaded(image), local: registered?.isLocal === true });
    } else if (!selectedText.trim()) return true;
    owner.publish({ contextMenu: menu, imageCopyError: null }); return true;
  };
  copyText = async menu => {
    if (!this.valid(menu) || menu.image || !menu.selectedText.trim()) return false;
    this.operation++; this.close(); return this.owner.copyText(menu.selectedText);
  };
  copyImage = async menu => {
    if (!this.valid(menu) || !previewImageLoaded(menu.image)) return false;
    if (!menu.reference) { this.close(); this.owner.publish({ imageCopyError: { code: 'markdownPreviewUnavailable' } }); return false; }
    const owner = this.owner, ticket = ++this.operation, current = () => ticket === this.operation && this.valid(menu);
    const renderedDataURL = exportPreviewContextImage(menu);
    if (!current()) return false;
    this.close(); owner.publish({ imageCopyError: null });
    try {
      const result = await owner.platform.copyMarkdownPreviewImage({ contextId: menu.assets.contextId, requestId: menu.assets.requestId,
        reference: menu.reference, renderedDataURL });
      if (!result || result.copied !== true || !Number.isInteger(result.width) || result.width <= 0 || !Number.isInteger(result.height) || result.height <= 0
        || result.width * result.height > 40_000_000) throw { code: 'markdownPreviewUnavailable' };
      if (current()) owner.onCopied?.();
      return true;
    } catch (error) { if (current()) owner.publish({ imageCopyError: error }); return false; }
  };
  revealImage = async menu => {
    if (!this.valid(menu) || !menu.reference || !menu.local || this.owner.getBlocked()) return false;
    const owner = this.owner, ticket = ++this.operation, current = () => ticket === this.operation && this.valid(menu);
    this.close();
    try {
      const result = await owner.platform.revealMarkdownPreviewImage({ contextId: menu.assets.contextId, requestId: menu.assets.requestId, reference: menu.reference });
      if (!result || !['selectionRequested', 'parentOpened'].includes(result.mode)) throw { code: 'markdownPreviewUnavailable' };
      return true;
    } catch (error) { if (current()) owner.publish({ resourceWarning: error }); return false; }
  };
}
