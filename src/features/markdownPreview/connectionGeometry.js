// Source: fixed main de52d696.
export function buildConnectionPath(from, to) {
  const start = roundPoint(from);
  const end = roundPoint(to);
  const distance = Math.max(48, Math.abs(end.x - start.x));
  const handle = Math.round(distance / 3);

  return [
    `M ${start.x} ${start.y}`,
    `C ${start.x + handle} ${start.y}`,
    `${end.x - handle} ${end.y}`,
    `${end.x} ${end.y}`,
  ].join(" ");
}

export function resolveConnectionGeometry({ editorAnchor, previewAnchor }) {
  if (!isPoint(editorAnchor) || !isPoint(previewAnchor)) {
    return null;
  }

  const editorDot = roundPoint(editorAnchor);
  const previewDot = roundPoint(previewAnchor);
  return {
    editorDot,
    previewDot,
    path: buildConnectionPath(editorDot, previewDot),
  };
}

function isPoint(value) {
  return Number.isFinite(value?.x) && Number.isFinite(value?.y);
}

function roundPoint(point) {
  return {
    x: Math.round(point.x),
    y: Math.round(point.y),
  };
}
