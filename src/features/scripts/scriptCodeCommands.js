const codeCommands = new Set(['undo', 'redo', 'select-all', 'cut', 'copy', 'paste', 'find', 'replace']);

// The code editor is not a DocumentSession target. Native menus must not edit a hidden body model.
export async function runScriptCodeCommand(id, element = globalThis.document?.activeElement) {
  if (element?.closest?.('.script-report-panel') && ['undo', 'redo', 'select-all'].includes(id)) {
    if (id === 'select-all') element.select?.();
    return true;
  }
  const host = element?.closest?.('[data-script-code-editor]');
  if (!host || !codeCommands.has(id)) return false;
  await host.scriptCodeCommand?.(id);
  return true;
}

export const isScriptCodeFocused = () => !!globalThis.document?.activeElement?.closest?.('[data-script-code-editor]');
export const isScriptReportFocused = () => !!globalThis.document?.activeElement?.closest?.('.script-report-panel');

export function scriptCloseSurface(element = globalThis.document?.activeElement) {
  if (element?.closest?.('.script-panel')) return 'panel';
  if (element?.closest?.('.script-report-panel')) return 'report';
  return null;
}
