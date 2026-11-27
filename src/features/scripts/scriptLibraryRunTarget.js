import { captureScriptInput, isScriptInputCurrent } from './scriptInputSnapshot.js';

// Selecting a library row requires an asynchronous preference write. Hold the
// clicked document across that delay; switching away and back is still stale.
export function prepareScriptLibraryRunTarget(session, target, getTarget) {
  const input = captureScriptInput({ session, target });
  const resources = [];
  const current = () => isScriptInputCurrent(session, input, getTarget(input));
  const changed = () => { if (!current()) input.invalidated = true; };
  resources.push(session.subscribe(changed));
  resources.push(input.model.onDidChangeContent(changed), input.editor.onDidChangeModel?.(changed),
    input.editor.onDidDispose?.(() => { input.invalidated = true; }));
  return { target, current, dispose: () => resources.forEach(resource => typeof resource === 'function' ? resource() : resource?.dispose()) };
}
