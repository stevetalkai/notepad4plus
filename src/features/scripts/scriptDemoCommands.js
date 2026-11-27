import { copyScriptDemoSelection } from './scriptDemoClipboard.js';

// The demo is a separate read-only command surface. Commands must never fall
// through to the body editor, even after Close while its child is still stopping.
export async function runScriptDemoCommand({ id, demo, platform, root = globalThis.document }) {
  if (!demo?.controller.protected()) return false;
  if (id === 'close') { demo.actions.close(); return true; }
  const field = root?.activeElement;
  if (id === 'copy' && demo.controller.getSnapshot().open) {
    const plugin = demo.controller.getSnapshot().plugin;
    try { await copyScriptDemoSelection({ platform, root }); }
    catch (error) {
      const current = demo.controller.getSnapshot();
      if (current.open && current.plugin === plugin) demo.actions.fail(error);
    }
  } else if (id === 'select-all' && field?.closest?.('.script-demo-dialog')
    && ['INPUT', 'TEXTAREA'].includes(field.tagName)) field.select();
  return true;
}
