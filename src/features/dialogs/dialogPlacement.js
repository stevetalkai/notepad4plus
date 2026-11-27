// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, DraggableDialog.swift:45–51.
export const DIALOG_EDGE_MARGIN = 12;
export const DIALOG_DRAG_DISTANCE = 8;

export function clampDialogOffset(offset, dialog, container) {
  const horizontal = Math.max(0, (container.width - dialog.width) / 2 - DIALOG_EDGE_MARGIN);
  const vertical = Math.max(0, (container.height - dialog.height) / 2 - DIALOG_EDGE_MARGIN);
  return {
    x: horizontal === 0 ? 0 : Math.min(horizontal, Math.max(-horizontal, Math.sign(offset.x) * Math.round(Math.abs(offset.x)))),
    y: vertical === 0 ? 0 : Math.min(vertical, Math.max(-vertical, Math.sign(offset.y) * Math.round(Math.abs(offset.y)))),
  };
}
