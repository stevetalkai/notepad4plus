import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';
import { libraryUser } from './scriptLibraryTestSupport.js';
import { completed, resultOf } from './scriptTestSupport.js';

async function pinnedFixture(slot = 9, enabled = true) {
  const fixture = workspaceScriptFixture();
  fixture.libraryIO.state.plugins.push(libraryUser('user.script.pinned', 'function run(ctx) { return ctx.text; }',
    { name: 'app.save 用户脚本🙂', isPinned: true, pinnedAt: 20, shortcutSlot: slot, isEnabled: enabled }));
  await fixture.ready(); return fixture;
}

for (let slot = 1; slot <= 9; slot++) {
  test(`shortcut ${slot} executes its assigned enabled script once with the complete primary document`, async () => {
    const f = await pinnedFixture(slot);
    try {
      f.reply(completed(resultOf({ mode: 'analyze', text: f.model.getValue(), shouldApplyText: false })));
      await f.action(`script-slot-${slot}`); f.render();
      assert.equal(f.requests.length, 1);
      assert.equal(f.requests[0].source, 'function run(ctx) { return ctx.text; }');
      assert.equal(f.requests[0].context.text, 'first\n    foo\nlast');
      assert.equal(f.model.getValue(), 'first\n    foo\nlast');
      assert.equal(f.scripts.pinnedRun.open, false);
    } finally { f.dispose(); }
  });
  test(`shortcut ${slot} never executes its disabled script`, async () => {
    const f = await pinnedFixture(slot, false);
    try {
      await f.action(`script-slot-${slot}`); f.render();
      assert.equal(f.requests.length, 0);
      assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    } finally { f.dispose(); }
  });
}

test('toolbar confirmation does not run or select before confirmation, and cancel keeps both documents unchanged', async () => {
  const f = await pinnedFixture();
  try {
    assert.equal(f.scripts.actions.requestPinnedRun('user.script.pinned'), true); f.render();
    assert.equal(f.scripts.pinnedRun.open, true); assert.equal(f.scripts.pinnedRun.name, 'app.save 用户脚本🙂');
    assert.equal(f.requests.length, 0); assert.equal(f.libraryIO.saves.length, 0);
    assert.equal(await f.scripts.actions.setPinned(false), false);
    assert.equal(await f.scripts.actions.runCurrent(), null);
    await f.action('uppercase'); await f.action('quit'); await f.action('close'); f.render();
    assert.equal(f.scripts.pinnedRun.open, false); assert.equal(f.requests.length, 0);
    assert.equal(f.model.getValue(), 'first\n    foo\nlast');
  } finally { f.dispose(); }
});

test('confirmed toolbar run targets the focused full document and runs once despite duplicate confirmation', async () => {
  const f = await pinnedFixture();
  try {
    f.session.add({ id: 'secondary', name: 'second.txt', text: 'secondary body' });
    f.session.activate('source'); f.split.open('secondary'); f.split.onFocus('secondary');
    f.primary.setSelection(f.selection(2, 5, 2, 8));
    assert.equal(f.scripts.actions.requestPinnedRun('user.script.pinned'), true); f.render();
    f.reply(completed(resultOf({ text: 'replacement' })));
    const first = f.scripts.actions.confirmPinnedRun();
    assert.equal(f.scripts.actions.confirmPinnedRun(), null);
    await first; f.render();
    assert.equal(f.requests.length, 1); assert.equal(f.requests[0].context.text, 'secondary body');
    assert.equal(f.scripts.snapshot.preview.inputSnapshot.role, 'secondary');
    assert.equal(f.session.getBuffer('secondary').getValue(), 'secondary body');
    assert.equal(f.model.getValue(), 'first\n    foo\nlast');
  } finally { f.dispose(); }
});

for (const change of ['document', 'script', 'unpin', 'disable']) {
  test(`toolbar confirmation rejects a ${change} changed away and back`, async () => {
    const f = await pinnedFixture();
    try {
      assert.equal(f.scripts.actions.requestPinnedRun('user.script.pinned'), true); f.render();
      if (change === 'document') {
        f.session.add({ id: 'other', name: 'other', text: 'other' });
        f.session.activate('other'); f.session.activate('source');
      } else {
        const key = change === 'script' ? 'source' : change === 'unpin' ? 'isPinned' : 'isEnabled';
        const before = f.scripts.libraryStore.base.plugins.find(plugin => plugin.id === 'user.script.pinned')[key];
        const patch = value => {
          f.scripts.libraryStore.base.plugins = f.scripts.libraryStore.base.plugins.map(plugin =>
            plugin.id === 'user.script.pinned' ? { ...plugin, [key]: value } : plugin);
          f.scripts.libraryStore.publish();
        };
        patch(change === 'script' ? 'changed' : false); patch(before);
      }
      assert.equal(f.scripts.actions.confirmPinnedRun(), null); f.render();
      assert.equal(f.requests.length, 0); assert.equal(f.scripts.snapshot.error.code, 'scriptInputChanged');
    } finally { f.dispose(); }
  });
}

test('a new real dialog appearing during toolbar confirmation prevents execution', async () => {
  const f = await pinnedFixture();
  try {
    f.scripts.actions.requestPinnedRun('user.script.pinned'); f.render();
    f.flags.dialog = {}; f.render();
    assert.equal(f.scripts.actions.confirmPinnedRun(), null);
    assert.equal(f.requests.length, 0); assert.equal(f.scripts.controller.getSnapshot().error.code, 'scriptUnavailable');
  } finally { f.dispose(); }
});

test('numbered native command runs without confirmation and keeps the whole primary document target', async () => {
  const f = await pinnedFixture();
  try {
    f.reply(completed(resultOf({ mode: 'analyze', text: f.model.getValue(), shouldApplyText: false })));
    await f.action('script-slot-9'); f.render();
    assert.equal(f.scripts.pinnedRun.open, false); assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].context.text, 'first\n    foo\nlast');
    await f.action('script-slot-1'); assert.equal(f.requests.length, 1);
  } finally { f.dispose(); }
});

test('a slot removed during selection persistence cannot execute its former script', async () => {
  const f = await pinnedFixture();
  try {
    f.libraryIO.controls.onSave = (request, apply) => {
      const response = apply(request);
      response.plugins.find(plugin => plugin.id === 'user.script.pinned').shortcutSlot = null;
      return response;
    };
    await f.scripts.actions.runShortcut(9); f.render();
    assert.equal(f.requests.length, 0); assert.equal(f.scripts.snapshot.error.code, 'scriptInputChanged');
  } finally { f.dispose(); }
});

test('a delayed native menu click belongs to its displayed ID and version and never runs a replacement slot owner', async () => {
  const f = await pinnedFixture();
  try {
    const command = `script-menu:${JSON.stringify(['user.script.pinned', 9, f.scripts.library.version])}`;
    assert.equal(await f.scripts.actions.setShortcutSlot(9, 'user.custom.current-file'), true); f.render();
    await f.action(command); assert.equal(f.requests.length, 0);
    f.reply(completed(resultOf({ mode: 'analyze', text: f.model.getValue(), shouldApplyText: false })));
    await f.action('script-slot-9');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].source, f.libraryIO.state.plugins.find(plugin => plugin.id === 'user.custom.current-file').source);
  } finally { f.dispose(); }
});

test('a current native menu record runs its displayed script without toolbar confirmation', async () => {
  const f = await pinnedFixture();
  try {
    const command = `script-menu:${JSON.stringify(['user.script.pinned', 9, f.scripts.library.version])}`;
    f.reply(completed(resultOf({ mode: 'analyze', text: f.model.getValue(), shouldApplyText: false })));
    await f.action(command); f.render();
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].source, f.libraryIO.state.plugins.find(plugin => plugin.id === 'user.script.pinned').source);
    assert.equal(f.scripts.pinnedRun.open, false);
  } finally { f.dispose(); }
});

test('pin controls serialize changes, preserve confirmed source, and do not run the script', async () => {
  const f = await pinnedFixture();
  try {
    await f.scripts.actions.selectScript('user.script.pinned'); f.render();
    assert.equal(await f.scripts.actions.setShortcutSlot(4), true); f.render();
    assert.equal(f.scripts.panel.selectedPlugin.shortcutSlot, 4);
    assert.equal(await f.scripts.actions.setPinned(false), true); f.render();
    assert.equal(f.scripts.panel.selectedPlugin.isPinned, false); assert.equal(f.scripts.pinnedPlugins.length, 0);
    assert.equal(f.requests.length, 0); assert.equal(f.scripts.panel.source, 'function run(ctx) { return ctx.text; }');
  } finally { f.dispose(); }
});

test('unmount cancels an open toolbar confirmation and releases its document watchers', async () => {
  const f = await pinnedFixture();
  f.scripts.actions.requestPinnedRun('user.script.pinned');
  const controller = f.scripts.pinnedController;
  f.dispose();
  assert.equal(controller.confirm(), null); assert.equal(controller.pending, null); assert.equal(f.requests.length, 0);
});
