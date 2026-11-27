// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json5Support.js。
// 语法注册由按需资源管理器负责，此模块只管理 JSON5 诊断及模型生命周期。
import JSON5 from 'json5';
import { isLargeModel } from './performance.js';
import { t } from '../../i18n/zh-Hans.js';

export const JSON5_LANGUAGE_ID = 'json5';
const JSON5_MARKER_OWNER = 'json5';
const VALIDATION_DELAY_MS = 150;

function positiveInteger(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function parseJSON5Diagnostic(text) {
  try {
    JSON5.parse(text);
    return null;
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : t('app.json_invalid_title'),
      lineNumber: positiveInteger(error?.lineNumber, 1),
      columnNumber: positiveInteger(error?.columnNumber, 1),
    };
  }
}

export function validateJSON5Model(monaco, model) {
  if (!model || model.isDisposed()) return;
  if (model.getLanguageId() !== JSON5_LANGUAGE_ID || isLargeModel(model)) {
    monaco.editor.setModelMarkers(model, JSON5_MARKER_OWNER, []);
    return;
  }
  const diagnostic = parseJSON5Diagnostic(model.getValue());
  if (!diagnostic) {
    monaco.editor.setModelMarkers(model, JSON5_MARKER_OWNER, []);
    return;
  }
  const startLineNumber = Math.min(diagnostic.lineNumber, Math.max(model.getLineCount(), 1));
  const maxColumn = Math.max(model.getLineMaxColumn(startLineNumber), 1);
  const startColumn = Math.min(diagnostic.columnNumber, maxColumn);
  monaco.editor.setModelMarkers(model, JSON5_MARKER_OWNER, [{
    severity: monaco.MarkerSeverity.Error,
    source: 'JSON5', message: diagnostic.message,
    startLineNumber, startColumn,
    endLineNumber: startLineNumber,
    endColumn: Math.min(startColumn + 1, maxColumn),
  }]);
}

export function registerJSON5Diagnostics(monaco, {
  setTimeout = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimeout = timer => globalThis.clearTimeout(timer),
} = {}) {
  const modelStates = new Map();
  let disposed = false;
  const clearTimer = state => {
    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = null;
  };
  const scheduleValidation = model => {
    const state = modelStates.get(model);
    if (!state || disposed || model.isDisposed()) return;
    clearTimer(state);
    if (isLargeModel(model)) {
      monaco.editor.setModelMarkers(model, JSON5_MARKER_OWNER, []);
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = null;
      if (!disposed && modelStates.get(model) === state) validateJSON5Model(monaco, model);
    }, VALIDATION_DELAY_MS);
  };
  const attachModel = model => {
    if (disposed || !model || model.isDisposed()
      || model.getLanguageId() !== JSON5_LANGUAGE_ID || modelStates.has(model)) return;
    const state = {
      timer: null,
      contentDisposable: model.onDidChangeContent(() => scheduleValidation(model)),
    };
    modelStates.set(model, state);
    scheduleValidation(model);
  };
  const detachModel = (model, clearMarkers) => {
    const state = modelStates.get(model);
    if (!state) return;
    clearTimer(state);
    state.contentDisposable.dispose();
    modelStates.delete(model);
    if (clearMarkers && !model.isDisposed()) monaco.editor.setModelMarkers(model, JSON5_MARKER_OWNER, []);
  };
  const registrations = [
    monaco.editor.onDidCreateModel(attachModel),
    monaco.editor.onDidChangeModelLanguage(({ model }) => {
      if (model.getLanguageId() === JSON5_LANGUAGE_ID) attachModel(model);
      else detachModel(model, true);
    }),
    monaco.editor.onWillDisposeModel(model => detachModel(model, false)),
  ];
  monaco.editor.getModels().forEach(attachModel);
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      registrations.forEach(registration => registration.dispose());
      [...modelStates.keys()].forEach(model => detachModel(model, true));
    },
  };
}
