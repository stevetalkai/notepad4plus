import { computeMarkdownAlignmentZones, correctedPreviewZoneBox, measureEditorBlockTops,
  measurePreviewBlockTops, topLevelMarkdownBlocks } from './sourceAlignment.js';
import { blockLineRatio, findPreviewBlockForLine, resolvePreviewBlockAnchor, resolveConnectionGeometry } from './connectionLine.js';
import { keepEditorPositionWhile } from './markdownSyncEditing.js';

// Fixed main scroll/alignment/connection hooks, scoped to the live primary model.
export class MarkdownPreviewSync {
  constructor(owner, { frame = callback => requestAnimationFrame(callback), cancelFrame = id => cancelAnimationFrame(id),
    setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = id => clearTimeout(id),
    ResizeObserver = globalThis.ResizeObserver } = {}) {
    Object.assign(this, { owner, frame, cancelFrame, setTimer, clearTimer, ResizeObserver });
    this.zones = []; this.spacers = []; this.decorations = []; this.removers = [];
    this.heights = new WeakMap();
  }
  bind(editor, preview) {
    if (this.editor === editor && this.preview === preview) return;
    this.disconnect(); this.editor = editor; this.preview = preview;
    const scroll = editor?.onDidScrollChange?.(() => this.editorScrolled());
    const cursor = editor?.onDidChangeCursorPosition?.(() => this.connection());
    const layout = editor?.onDidLayoutChange?.(() => this.refresh());
    [scroll, cursor, layout].forEach(value => { if (value) this.removers.push(() => value.dispose()); });
    if (preview) {
      const onScroll = () => this.previewScrolled();
      preview.addEventListener('scroll', onScroll, { passive: true });
      this.removers.push(() => preview.removeEventListener('scroll', onScroll));
    }
    this.refresh();
  }
  valid() { return this.owner.validRendered() && this.editor === this.owner.editor && this.preview === this.owner.preview; }
  mark(source) {
    this.source = source; this.clearTimer(this.sourceTimer);
    this.sourceTimer = this.setTimer(() => { this.source = null; }, 120);
  }
  editorScrolled() {
    if (!this.valid() || this.source === 'layout' || this.source === 'preview') return;
    this.mark('editor'); this.preview.scrollTop = this.editor.getScrollTop(); this.connection();
  }
  previewScrolled() {
    if (!this.valid() || this.source === 'editor' || this.source === 'layout') return;
    this.mark('preview'); this.editor.setScrollTop(this.preview.scrollTop, 1);
    const top = this.preview.scrollTop + 16;
    const blocks = [...this.preview.querySelectorAll('[data-source-line]')];
    let block = blocks[0];
    for (const candidate of blocks) { if (candidate.offsetTop > top) break; block = candidate; }
    const start = Number(block?.dataset.sourceLine), end = Number(block?.dataset.sourceEndLine ?? start);
    const ratio = Math.min(1, Math.max(0, (top - (block?.offsetTop ?? 0)) / Math.max(1, block?.offsetHeight ?? 0)));
    this.connection(Number.isInteger(start) ? Math.max(1, Math.round(start + (end - start) * ratio)) : undefined);
  }
  clearAlignment() {
    if (this.alignFrame != null) this.cancelFrame(this.alignFrame);
    this.alignFrame = null; this.observer?.disconnect();
    if (this.zones.length) this.editor?.changeViewZones?.(accessor => this.zones.forEach(id => accessor.removeZone(id)));
    this.zones = []; this.spacers.forEach(node => node.remove()); this.spacers = [];
  }
  edited(event) {
    if (!this.owner.snapshot.syncEnabled || event?.isFlush || !event?.changes?.length) return;
    this.owner.setSyncEnabled(false, { fromEdit: true, clear: false });
    this.mark('layout'); keepEditorPositionWhile(this.editor, () => this.clearAlignment()); this.connection();
  }
  refresh() {
    this.mark('layout'); this.clearAlignment();
    this.alignFrame = this.frame(() => {
      this.alignFrame = null;
      if (!this.valid() || !this.owner.snapshot.syncEnabled) { this.connection(); return; }
      const blocks = topLevelMarkdownBlocks(this.owner.snapshot.blocks);
      const editorTops = measureEditorBlockTops(this.editor, blocks), previewTops = measurePreviewBlockTops(this.preview, blocks);
      const zones = computeMarkdownAlignmentZones({ anchors: blocks.map(block => ({ blockID: block.id,
        startLine: block.startLine, editorTop: editorTops.get(block.id), previewTop: previewTops.get(block.id) })) });
      this.editor.changeViewZones?.(accessor => {
        this.zones = zones.editorZones.map(zone => {
          const node = this.preview.ownerDocument.createElement('div');
          node.className = 'markdown-source-align-zone'; node.setAttribute('aria-hidden', 'true');
          return accessor.addZone({ afterLineNumber: zone.afterLineNumber, heightInPx: zone.heightInPx, domNode: node, suppressMouseDown: true });
        });
      });
      const added = [];
      for (const zone of zones.previewZones) {
        const target = this.preview.querySelector(`[data-md-block-id="${zone.beforeBlockID}"]`);
        if (!target) continue;
        const node = this.preview.ownerDocument.createElement('div');
        node.className = 'markdown-source-align-zone markdown-preview-align-zone'; node.setAttribute('aria-hidden', 'true');
        node.style.height = `${zone.heightInPx}px`; target.before(node); this.spacers.push(node); added.push({ node, zone });
      }
      if (added.length) {
        const shifted = measurePreviewBlockTops(this.preview, blocks);
        let desired = 0, previousShift = 0;
        for (const { node, zone } of added) {
          desired += zone.heightInPx;
          const originalTop = previewTops.get(zone.blockID), shiftedTop = shifted.get(zone.blockID);
          if (!Number.isFinite(originalTop) || !Number.isFinite(shiftedTop)) continue;
          const cumulativeShift = shiftedTop - originalTop - desired;
          const box = correctedPreviewZoneBox({ desiredHeight: zone.heightInPx,
            measuredShift: zone.heightInPx + cumulativeShift - previousShift });
          node.style.height = `${box.heightInPx}px`; node.style.marginBottom = `${box.marginBottomInPx}px`; previousShift = cumulativeShift;
        }
      }
      this.observe(blocks); this.connection();
    });
  }
  observe(blocks) {
    if (!this.ResizeObserver) return;
    this.observer ??= new this.ResizeObserver(entries => {
      let changed = false;
      for (const entry of entries) {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        const previous = this.heights.get(entry.target);
        if (Number.isFinite(previous) && Math.abs(previous - height) > .5) changed = true;
        this.heights.set(entry.target, height);
      }
      if (changed && this.valid()) this.refresh();
    });
    this.observer.disconnect();
    for (const block of blocks) {
      const node = this.preview.querySelector(`[data-md-block-id="${block.id}"]`);
      if (node) this.observer.observe(node);
    }
  }
  clearConnection() {
    this.activeBlock?.classList.remove('markdown-connection-target'); this.activeBlock = null;
    if (this.decorations.length) this.decorations = this.editor?.deltaDecorations?.(this.decorations, []) ?? [];
    this.owner.publish({ connectionLine: null });
  }
  connection(line) {
    if (this.connectionFrame != null) this.cancelFrame(this.connectionFrame);
    this.connectionFrame = this.frame(() => {
      this.connectionFrame = null;
      if (!this.valid() || !this.owner.row) { this.clearConnection(); return; }
      const next = line ?? this.editor.getPosition?.()?.lineNumber, model = this.editor.getModel();
      if (!Number.isInteger(next) || next < 1 || next > model.getLineCount()) { this.clearConnection(); return; }
      const block = findPreviewBlockForLine(this.preview, next), editorElement = this.editor.getDomNode?.();
      const position = this.editor.getScrolledVisiblePosition?.({ lineNumber: next, column: 1 });
      if (!block || !editorElement || !position) { this.clearConnection(); return; }
      const row = this.owner.row.getBoundingClientRect(), edit = editorElement.getBoundingClientRect();
      const geometry = resolveConnectionGeometry({ editorAnchor: { x: edit.right - row.left - 10,
        y: edit.top - row.top + position.top + position.height / 2 },
        previewAnchor: resolvePreviewBlockAnchor({ blockRect: block.getBoundingClientRect(), blockHeight: block.offsetHeight,
          rowRect: row, ratio: blockLineRatio(block, next) }) });
      if (!geometry || row.height <= 0 || edit.width <= 0 || [geometry.editorDot.y, geometry.previewDot.y].some(y => y < 0 || y > row.height)) {
        this.clearConnection(); return;
      }
      if (this.activeBlock !== block) {
        this.activeBlock?.classList.remove('markdown-connection-target'); block.classList.add('markdown-connection-target'); this.activeBlock = block;
      }
      this.decorations = this.editor.deltaDecorations?.(this.decorations, [{ range: { startLineNumber: next, endLineNumber: next,
        startColumn: 1, endColumn: 1 }, options: { isWholeLine: true, className: 'markdown-connection-editor-line', stickiness: 1 } }]) ?? [];
      this.owner.publish({ connectionLine: { ...geometry, width: Math.round(row.width), height: Math.round(row.height) } });
    });
  }
  disconnect() {
    this.removers.forEach(remove => remove()); this.removers = [];
    this.clearTimer(this.sourceTimer); this.source = null;
    if (this.connectionFrame != null) this.cancelFrame(this.connectionFrame);
    this.connectionFrame = null; this.clearAlignment(); this.clearConnection(); this.editor = this.preview = null;
  }
}
