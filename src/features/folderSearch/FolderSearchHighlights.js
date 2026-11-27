import { containsAllTokens, findMultiKeywordHighlightRanges, isMultiKeywordMode } from '../search/multiKeywordSearch.js';
import { parseFolderSearchKeywords, trimFolderSearchQuery } from './folderSearchRequest.js';

// Own only this feature's decoration IDs. Current-file search keeps its own IDs.
export class FolderSearchHighlights {
  constructor() { this.ids = []; this.model = null; this.editor = null; }
  clear = () => {
    this.contentSubscription?.dispose(); this.modelSubscription?.dispose(); this.disposeSubscription?.dispose();
    this.contentSubscription = null; this.modelSubscription = null; this.disposeSubscription = null;
    if (this.model && !this.model.isDisposed?.()) this.model.deltaDecorations?.(this.ids, []);
    this.ids = []; this.model = null; this.editor = null; this.isCurrent = null;
  };
  reconcile = () => { if (this.isCurrent && !this.isCurrent()) this.clear(); };
  apply = ({ editor, model, selection, request, isCurrent }) => {
    this.clear();
    if (!isCurrent() || editor.getModel() !== model || model.isDisposed?.()) return false;
    const tokens = parseFolderSearchKeywords(request.query);
    if (!isMultiKeywordMode(request.mode) || tokens.length < 2 || tokens.length > 8) return false;
    const config = { tokens, mode: request.mode, matchCase: !!request.matchCase };
    const line = selection.startLineNumber;
    let start = line, end = line;
    if (config.mode === 'multiKeywordParagraph') {
      if (!trimFolderSearchQuery(model.getLineContent(line))) return false;
      while (start > 1 && trimFolderSearchQuery(model.getLineContent(start - 1))) start--;
      while (end < model.getLineCount() && trimFolderSearchQuery(model.getLineContent(end + 1))) end++;
    }
    const lines = [];
    for (let current = start; current <= end; current++) lines.push(model.getLineContent(current));
    if (!containsAllTokens(lines.join('\n'), config.tokens, config.matchCase)) return false;
    const ranges = findMultiKeywordHighlightRanges(lines, config.tokens, config.matchCase, start);
    if (!isCurrent() || !ranges.length) return false;
    this.model = model; this.editor = editor; this.isCurrent = isCurrent;
    this.ids = editor.deltaDecorations([], ranges.map(range => ({ range,
      options: { inlineClassName: 'multi-keyword-search-highlight' } })));
    this.contentSubscription = model.onDidChangeContent?.(this.clear);
    this.modelSubscription = editor.onDidChangeModel?.(this.clear);
    this.disposeSubscription = editor.onDidDispose?.(this.clear);
    return true;
  };
  dispose = () => this.clear();
}
