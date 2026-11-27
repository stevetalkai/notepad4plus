import { detectLineEnding, applyLineEnding } from '../documents/lineEndings.js';

// Monaco stores LF/CRLF internally. Keep only the original newline pattern so
// mixed endings survive reload/restore/undo without retaining another full text.
export function attachBufferFormatting(model, file) {
  model.documentEnding = file.eol ?? detectLineEnding(file.text);
  const originals = new Map();
  const endings = ['\n', '\r\n', '\r'];
  const remember = (text, ending) => {
    if (!text || (ending === 'LF' && !text.includes('\r')) || (ending === 'CR' && !text.includes('\n'))) return;
    if (ending === 'CRLF') {
      let mixed = false;
      for (let at = text.search(/[\r\n]/); at >= 0 && at < text.length;) {
        if (text.charCodeAt(at) !== 13 || text.charCodeAt(at + 1) !== 10) { mixed = true; break; }
        const nextCR = text.indexOf('\r', at + 2), nextLF = text.indexOf('\n', at + 2);
        at = nextCR < 0 ? nextLF : nextLF < 0 ? nextCR : Math.min(nextCR, nextLF);
      }
      if (!mixed) return;
    }
    const pattern = new Uint8Array(model.getLineCount() - 1);
    let index = 0; let mixed = false; let extra = 0;
    for (const match of text.matchAll(/\r\n|\r|\n/g)) {
      pattern[index++] = endings.indexOf(match[0]);
      mixed ||= match[0] !== endings[ending === 'LF' ? 0 : ending === 'CRLF' ? 1 : 2];
      extra += match[0].length - model.getEOL().length;
    }
    if (mixed) originals.set(model.getAlternativeVersionId(), { pattern, ending, extra });
  };
  remember(file.text, model.documentEnding);
  model.serializeText = (ending) => {
    const original = originals.get(model.getAlternativeVersionId());
    if (original?.ending !== ending) return applyLineEnding(model.getValue(), ending);
    let index = 0;
    return model.getValue().replace(/\r\n|\r|\n/g, () => endings[original.pattern[index++]]);
  };
  model.getDocumentLength = () => {
    const original = originals.get(model.getAlternativeVersionId());
    return model.getValueLength() + (original?.ending === model.documentEnding ? original.extra
      : ((model.documentEnding === 'CRLF' ? 2 : 1) - model.getEOL().length) * (model.getLineCount() - 1));
  };
  model.changeLineEnding = (ending) => {
    let target = ending === 'CRLF' ? 1 : 0;
    // A CR-only conversion also needs a model version so it can be undone.
    if (model.getEOL() === (target ? '\r\n' : '\n')) target = target ? 0 : 1;
    model.pushStackElement();
    model.pushEOL(target);
    model.pushStackElement();
  };
  model.replaceFromDisk = (text, ending) => {
    originals.clear();
    model.setValue(text);
    if (typeof text === 'string') remember(text, ending);
  };
  model.replaceUndoable = (text, ending) => {
    model.pushStackElement();
    const target = ending === 'CRLF' ? 1 : 0;
    if (model.getEOL() !== (target ? '\r\n' : '\n')) model.pushEOL(target);
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }], () => null);
    remember(text, ending);
    model.pushStackElement();
  };
  return model;
}
