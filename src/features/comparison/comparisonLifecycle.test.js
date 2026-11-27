import test from 'node:test';
import assert from 'node:assert/strict';
import { InstantiationService } from 'monaco-editor/esm/vs/platform/instantiation/common/instantiationService.js';
import { ServiceCollection } from 'monaco-editor/esm/vs/platform/instantiation/common/serviceCollection.js';
import { createInstantHoverDelegate, getDefaultHoverDelegate, setHoverDelegateFactory } from 'monaco-editor/esm/vs/base/browser/ui/hover/hoverDelegateFactory.js';
import { restoreStandaloneHoverFactory } from './comparisonLifecycle.js';

class HoverDelegate {
  constructor(placement, options, overrides) {
    Object.assign(this, { placement, options, overrides });
  }
}

test('quick-access hover creation survives repeated comparison service disposal', () => {
  const root = new InstantiationService();
  try {
    for (let comparison = 0; comparison < 3; comparison += 1) {
      const scoped = root.createChild(new ServiceCollection());
      // StandaloneCodeEditor installs this factory for each diff child.
      setHoverDelegateFactory((placement, instantHover) =>
        scoped.createInstance(HoverDelegate, placement, { instantHover }, {}));
      scoped.dispose();
      assert.throws(() => createInstantHoverDelegate(), /InstantiationService has been disposed/);
      restoreStandaloneHoverFactory(root, HoverDelegate);
      const delegate = createInstantHoverDelegate();
      assert.equal(delegate.placement, 'element');
      assert.deepEqual(delegate.options, { instantHover: true });
      assert.deepEqual(delegate.overrides, {});
    }
  } finally {
    setHoverDelegateFactory(() => undefined);
    root.dispose();
  }
});

test('restoring after comparison creation keeps Monaco mouse, element and instant parameters', () => {
  const root = new InstantiationService();
  const scoped = root.createChild(new ServiceCollection());
  try {
    setHoverDelegateFactory((placement, instantHover) =>
      scoped.createInstance(HoverDelegate, placement, { instantHover }, {}));
    restoreStandaloneHoverFactory(root, HoverDelegate);
    const instant = createInstantHoverDelegate();
    const mouse = getDefaultHoverDelegate('mouse');
    const element = getDefaultHoverDelegate('element');
    assert.deepEqual([instant, mouse, element].map(({ placement, options, overrides }) =>
      ({ placement, options, overrides })), [
      { placement: 'element', options: { instantHover: true }, overrides: {} },
      { placement: 'mouse', options: { instantHover: false }, overrides: {} },
      { placement: 'element', options: { instantHover: false }, overrides: {} },
    ]);
    scoped.dispose();
    assert.doesNotThrow(() => createInstantHoverDelegate());
  } finally {
    setHoverDelegateFactory(() => undefined);
    root.dispose();
  }
});
