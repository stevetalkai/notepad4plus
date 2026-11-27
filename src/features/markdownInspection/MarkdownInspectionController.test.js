import test from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownInspectionController } from './MarkdownInspectionController.js';
import { INSPECTION_CHECK_IDS, completedInspectionCount } from './inspectionState.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(complete => { resolve = complete; });
  return { promise, resolve };
};

function fixture({ text = '# Title\nBody', readOnly = false } = {}) {
  let source = text, version = 1;
  const modelListeners = new Set(), editorListeners = new Set();
  const sessionListeners = new Set(), splitListeners = new Set();
  const calls = { selections: [], reveals: [], focused: 0, secondaryFocused: 0, writes: 0 };
  const model = {
    getValue: () => source,
    getVersionId: () => version,
    getLanguageId: () => 'markdown',
    getLineCount: () => source.split('\n').length,
    getLineMaxColumn: line => source.split('\n')[line - 1].length + 1,
    isDisposed: () => false,
    onDidChangeContent(listener) {
      modelListeners.add(listener);
      return { dispose: () => modelListeners.delete(listener) };
    },
    setValue(next) {
      source = next; version++;
      [...modelListeners].forEach(listener => listener());
    },
  };
  const editor = {
    getModel: () => model,
    getRawOptions: () => ({ readOnly }),
    onDidChangeModel(listener) {
      editorListeners.add(listener);
      return { dispose: () => editorListeners.delete(listener) };
    },
    setSelection: selection => calls.selections.push(selection),
    revealLineInCenter: line => calls.reveals.push(line),
    focus: () => calls.focused++,
    executeEdits() { calls.writes++; throw new Error('Inspection must not edit text'); },
  };
  const entry = { buffer: model, metadata: { name: 'test.md', path: '/documents/test.md' } };
  const session = {
    activeId: 'primary', entries: new Map([['primary', entry]]), disposed: false, restoring: false,
    subscribe(listener) { sessionListeners.add(listener); return () => sessionListeners.delete(listener); },
  };
  const split = {
    primaryEditor: { current: editor }, focusedRole: 'primary',
    secondaryEditor: { current: { focus: () => calls.secondaryFocused++ } },
    subscribe(listener) { splitListeners.add(listener); return () => splitListeners.delete(listener); },
  };
  return {
    session, split, editor, model, calls,
    changeActive(id) { session.activeId = id; [...sessionListeners].forEach(listener => listener()); },
    focusSecondary() { split.focusedRole = 'secondary'; [...splitListeners].forEach(listener => listener()); },
    listenerCounts: () => [modelListeners.size, editorListeners.size, sessionListeners.size, splitListeners.size],
  };
}

test('Markdown inspection loads diagnostics lazily and publishes all nine check states and the real report', async t => {
  const f = fixture({ text: '# Title\n\n![Cover](images/cover.png)' });
  const loading = deferred(), done = deferred(), starts = [];
  let loads = 0;
  const controller = new MarkdownInspectionController({ ...f,
    loadDiagnostics: () => { loads++; return loading.promise.then(() => import('./diagnostics.js')); },
    yieldToUI: async () => {},
  });
  controller.connect();
  t.after(() => { controller.dispose(); assert.deepEqual(f.listenerCounts(), [0, 0, 0, 0]); });
  controller.subscribe(() => {
    const state = controller.getSnapshot();
    const running = state.checks.find(check => check.status === 'running');
    if (running) starts.push(running.id);
    if (state.report || state.error) done.resolve(state);
  });

  assert.equal(loads, 0);
  assert.equal(controller.getSnapshot().open, false);
  assert.deepEqual(controller.getSnapshot().checks.map(check => check.id), INSPECTION_CHECK_IDS);
  assert.equal(controller.open(), true);
  assert.equal(loads, 1);
  assert.equal(controller.getSnapshot().running, true);
  assert.equal(controller.getSnapshot().checks.every(check => check.status === 'pending'), true);
  loading.resolve();
  const final = await done.promise;

  assert.equal(final.error, null);
  assert.equal(final.running, false);
  assert.deepEqual(starts, INSPECTION_CHECK_IDS);
  assert.deepEqual(final.checks.map(check => check.status), [
    'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'skipped',
  ]);
  assert.equal(completedInspectionCount(final.checks), 9);
  assert.equal(final.report.completedCount, 8);
  assert.equal(final.report.skippedCount, 1);
  assert.equal(final.report.failedCount, 0);
  assert.equal(final.report.results.at(-1).noteCode, 'local-resource-unavailable');
  assert.equal(f.calls.writes, 0);
});

test('Closing during lazy loading prevents an old import from running or replacing a newly opened inspection', async t => {
  const f = fixture(), firstLoad = deferred(), secondLoad = deferred(), done = deferred();
  let loads = 0, oldRuns = 0;
  const controller = new MarkdownInspectionController({ ...f,
    loadDiagnostics: () => (++loads === 1 ? firstLoad.promise : secondLoad.promise),
  });
  controller.connect(); t.after(() => controller.dispose());
  controller.open();
  controller.close({ focus: false });
  f.model.setValue('# New document text');
  controller.open();
  const currentState = controller.getSnapshot();
  firstLoad.resolve({ runMarkdownInspection: async () => { oldRuns++; return { issues: [] }; } });
  await firstLoad.promise;
  await Promise.resolve();
  assert.equal(oldRuns, 0);
  assert.equal(controller.getSnapshot(), currentState);

  const report = { issues: [], results: [], completedCount: 9 };
  controller.subscribe(() => { if (controller.getSnapshot().report) done.resolve(); });
  secondLoad.resolve({ runMarkdownInspection: async source => {
    assert.equal(source, '# New document text');
    return report;
  } });
  await done.promise;
  assert.equal(controller.getSnapshot().report, report);
  assert.equal(controller.getSnapshot().running, false);
});

test('Switching away and back or changing the model permanently discards old asynchronous check results', async t => {
  for (const change of ['document', 'model']) {
    const f = fixture(), started = deferred(), finished = deferred();
    let callbacks;
    const controller = new MarkdownInspectionController({ ...f,
      loadDiagnostics: async () => ({ runMarkdownInspection: (_source, options) => {
        callbacks = options; options.onCheckStart({ id: 'headings' }); started.resolve();
        return finished.promise;
      } }),
    });
    controller.connect(); t.after(() => controller.dispose());
    controller.open(); await started.promise;
    assert.equal(controller.getSnapshot().checks[1].status, 'running');
    if (change === 'document') {
      f.changeActive('different'); f.changeActive('primary');
    } else {
      f.model.setValue('# Changed'); f.model.setValue('# Title\nBody');
    }
    assert.equal(callbacks.signal.aborted, true);
    assert.equal(controller.getSnapshot().open, false);
    const closed = controller.getSnapshot();
    callbacks.onCheckComplete({ id: 'headings', status: 'completed', issues: [{ line: 1 }] });
    finished.resolve({ issues: [{ line: 1 }], results: [] });
    await finished.promise;
    await Promise.resolve();
    assert.equal(controller.getSnapshot(), closed);
    assert.equal(closed.report, null);
    assert.equal(closed.running, false);
    assert.equal(closed.checks.every(check => check.status === 'pending'), true);
    controller.dispose();
    assert.deepEqual(f.listenerCounts(), [0, 0, 0, 0]);
  }
});

test('A report issue selects the captured read-only primary editor rather than the later focused split', async t => {
  const f = fixture({ readOnly: true }), done = deferred();
  const issue = { line: 2, startColumn: 2, endColumn: 100 };
  const report = { issues: [issue], results: [] };
  let blocked = false;
  const controller = new MarkdownInspectionController({ ...f, getBlocked: () => blocked,
    loadDiagnostics: async () => ({ runMarkdownInspection: async () => report }),
  });
  controller.connect(); t.after(() => controller.dispose());
  controller.subscribe(() => { if (controller.getSnapshot().report) done.resolve(); });
  controller.open(); await done.promise;
  const source = f.model.getValue(), version = f.model.getVersionId();
  f.focusSecondary();
  assert.equal(controller.getSnapshot().open, true);
  assert.equal(controller.reveal({ ...issue }), false);
  blocked = true;
  assert.equal(controller.reveal(issue), false);
  assert.equal(f.calls.selections.length, 0);
  blocked = false;
  assert.equal(controller.reveal(issue), true);
  assert.deepEqual(f.calls.selections, [{ startLineNumber: 2, startColumn: 2, endLineNumber: 2, endColumn: 5 }]);
  assert.deepEqual(f.calls.reveals, [2]);
  assert.equal(f.calls.focused, 1);
  assert.equal(f.calls.secondaryFocused, 0);
  assert.equal(controller.getSnapshot().open, false);
  assert.equal(f.model.getValue(), source);
  assert.equal(f.model.getVersionId(), version);
  assert.equal(f.calls.writes, 0);
});
