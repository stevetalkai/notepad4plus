import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';

// Execute the actual component/hook module without a DOM or application. The
// replay option matches React 18 Fast Refresh: ref slots survive, dependency
// checks are invalidated, all old layout cleanups precede the new setups.
export async function componentHarness(path, modules) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: path.endsWith('.jsx') ? 'jsx' : 'js',
    format: 'cjs', jsx: 'automatic' });
  const slots = [];
  let cursor = 0, replay = false, pending = [];
  const changed = (next, previous) => replay || !previous || !next
    || next.length !== previous.length || next.some((value, index) => !Object.is(value, previous[index]));
  const hooks = {
    useRef(initial) {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useLayoutEffect(setup, dependencies) {
      const index = cursor++;
      const slot = slots[index] ??= {};
      if (changed(dependencies, slot.dependencies)) pending.push({ slot, setup, dependencies });
    },
    useMemo(create, dependencies) {
      const index = cursor++;
      const slot = slots[index] ??= {};
      if (changed(dependencies, slot.dependencies)) { slot.value = create(); slot.dependencies = dependencies; }
      return slot.value;
    },
    useSyncExternalStore(_subscribe, snapshot) { cursor++; return snapshot(); },
  };
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, require(specifier) {
    if (specifier === 'react') return hooks;
    if (specifier === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }) };
    if (specifier.endsWith('.css')) return {};
    if (!Object.hasOwn(modules, specifier)) throw new Error(`Missing fixture module: ${specifier}`);
    return modules[specifier];
  } });
  new vm.Script(compiled.code, { filename: path }).runInContext(context);
  return {
    exports: module.exports,
    render(component, props, forceReplay = false) {
      cursor = 0; replay = forceReplay; pending = [];
      const result = component(props);
      if (result?.props?.ref) result.props.ref.current ??= {};
      for (const effect of pending) effect.slot.cleanup?.();
      for (const effect of pending) {
        effect.slot.dependencies = effect.dependencies;
        effect.slot.cleanup = effect.setup();
      }
      return result;
    },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

export function fixtureEditor() {
  let model = null, position = { lineNumber: 1, column: 1 }, scrollTop = 0;
  const listeners = new Map();
  const instance = {
    disposed: false, options: {}, focuses: 0,
    getModel: () => model,
    setModel(next) {
      model = next; position = { lineNumber: 1, column: 1 }; scrollTop = 0;
      for (const callback of listeners.get('onDidChangeModel') ?? []) callback();
    },
    getPosition: () => position,
    getSelection: () => ({ startLineNumber: position.lineNumber, startColumn: position.column,
      endLineNumber: position.lineNumber, endColumn: position.column }),
    setPosition(next) { position = next; },
    setScrollTop(next) { scrollTop = next; },
    saveViewState: () => structuredClone({ position, scrollTop }),
    restoreViewState(state) { ({ position, scrollTop } = structuredClone(state)); },
    updateOptions(options) {
      if (this.disposed) throw new Error('updating a disposed editor');
      Object.assign(this.options, options);
    },
    focus() { this.focuses++; },
    dispose() {
      if (model) throw new Error('disposing an attached editor');
      this.disposed = true;
    },
  };
  for (const event of ['onDidChangeCursorPosition', 'onDidChangeCursorSelection', 'onDidChangeModelContent',
    'onDidChangeModel', 'onDidChangeModelLanguage', 'onDidChangeModelOptions', 'onDidFocusEditorText']) {
    instance[event] = (callback) => {
      const callbacks = listeners.get(event) ?? new Set();
      listeners.set(event, callbacks); callbacks.add(callback);
      return { dispose: () => callbacks.delete(callback) };
    };
  }
  return instance;
}
