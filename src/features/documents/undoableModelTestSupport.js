// Model storage normalizes newlines like Monaco. The production formatting
// wrapper must retain their original order independently of this storage.
export function normalizedModel(text) {
  const normalize = (value) => value.replace(/\r\n|\r/g, '\n');
  const newline = (value) => {
    const crlf = value.match(/\r\n/g)?.length ?? 0;
    const lf = value.replace(/\r\n/g, '').match(/\n/g)?.length ?? 0;
    return crlf > 0 && crlf >= lf ? '\r\n' : '\n';
  };
  let value = normalize(text), eol = newline(text), version = 1, alternative = 1;
  let pending = null;
  const undo = [], redo = [], listeners = new Set();
  const state = () => ({ value, eol, alternative });
  const notify = () => listeners.forEach((listener) => listener());
  const change = () => { alternative = ++version; redo.length = 0; notify(); };
  const restore = (snapshot) => { ({ value, eol, alternative } = snapshot); version += 1; notify(); };
  const offset = (line, column) => value.split('\n').slice(0, line - 1).reduce((size, content) => size + content.length + 1, 0) + column - 1;
  return {
    getValue: () => value.replace(/\n/g, eol),
    getValueLength: () => value.length + (eol.length - 1) * (value.split('\n').length - 1),
    getEOL: () => eol,
    getLineCount: () => value.split('\n').length,
    getAlternativeVersionId: () => alternative,
    getFullModelRange: () => ({ startLineNumber: 1, startColumn: 1,
      endLineNumber: value.split('\n').length, endColumn: value.split('\n').at(-1).length + 1 }),
    onDidChangeContent: (listener) => { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
    setValue(next) {
      value = normalize(next); eol = newline(next); pending = null;
      undo.length = 0; redo.length = 0; change();
    },
    pushStackElement() {
      if (pending && pending.alternative !== alternative) { undo.push(pending); pending = null; }
      else pending = state();
    },
    pushEOL(ending) { eol = ending === 1 ? '\r\n' : '\n'; change(); },
    pushEditOperations(_selections, edits) {
      for (const { range, text } of edits) {
        const start = offset(range.startLineNumber, range.startColumn);
        const end = offset(range.endLineNumber, range.endColumn);
        value = value.slice(0, start) + normalize(text) + value.slice(end);
      }
      change();
    },
    undo() {
      const previous = undo.pop();
      if (!previous) return false;
      redo.push(state()); restore(previous); return true;
    },
    redo() {
      const next = redo.pop();
      if (!next) return false;
      undo.push(state()); restore(next); return true;
    },
    dispose: () => listeners.clear(),
  };
}
