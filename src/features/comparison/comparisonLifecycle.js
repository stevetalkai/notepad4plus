import { setHoverDelegateFactory } from 'monaco-editor/esm/vs/base/browser/ui/hover/hoverDelegateFactory.js';

// Monaco 0.54's diff children replace the global factory with their scoped
// service. Use the standalone root service so closing a comparison leaves
// find inputs and quick-access widgets able to create new hover delegates.
export function restoreStandaloneHoverFactory(instantiationService, HoverDelegate) {
  setHoverDelegateFactory((placement, enableInstantHover) =>
    instantiationService.createInstance(HoverDelegate, placement, { instantHover: enableInstantHover }, {}));
}
