import { JSON_COLUMN_KEYBOARD_STEP, JSON_COLUMN_MAX_WIDTH, JSON_COLUMN_MIN_WIDTH } from './useJSONColumnResize.js';

export function JSONColumnResizeHandle({ columnKey, width, localization, resize }) {
  return <div role="separator" tabIndex={0}
    className={`json-explorer-column-resize-handle${resize.activeColumnKey === columnKey ? ' is-active' : ''}`}
    aria-label={localization.resizeColumn} aria-orientation="vertical" aria-valuemin={JSON_COLUMN_MIN_WIDTH}
    aria-valuemax={JSON_COLUMN_MAX_WIDTH} aria-valuenow={width} title={localization.resizeColumn}
    onPointerDown={event => resize.beginColumnResize(event, columnKey, width)}
    onDoubleClick={() => resize.resetColumnWidth(columnKey)} onKeyDown={event => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      const delta = event.key === 'ArrowLeft' ? -JSON_COLUMN_KEYBOARD_STEP : event.key === 'ArrowRight' ? JSON_COLUMN_KEYBOARD_STEP : 0;
      if (!delta) return;
      event.preventDefault(); event.stopPropagation(); resize.setColumnWidth(columnKey, width + delta);
    }} />;
}
