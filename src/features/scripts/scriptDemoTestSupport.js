import { ScriptDemoController } from './ScriptDemoController.js';
import { SCRIPT_PLUGINS } from './scriptCatalog.js';
import { scriptFixture, createTestDiffClient } from './scriptTestSupport.js';

export const demoPlugin = (id = 'builtin.trim-trailing-whitespace') => {
  const plugin = SCRIPT_PLUGINS.find(item => item.id === id);
  return { ...plugin, kind: 'builtIn', isEnabled: true };
};
export function demoFixture(options = {}) {
  const file = scriptFixture(options);
  let timerId = 10000;
  const controller = new ScriptDemoController({ session: file.session, platform: file.native,
    getBlocked: () => file.state.blocked, diffClient: options.diffClient ?? createTestDiffClient(),
    onSampleOpened: options.onSampleOpened,
    runtimeOptions: { setTimer(fn) { const id = ++timerId; file.timers.set(id, fn); return id; },
      clearTimer: id => file.timers.delete(id) } });
  return { ...file, ordinary: file.controller, controller,
    open: (plugin = demoPlugin()) => controller.open(plugin),
    dispose() { controller.dispose(); file.dispose(); } };
}
