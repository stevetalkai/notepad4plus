// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/sqlPreview/controller.js.
import { isSQLModel, parseSQLTablePreviews } from "./parser.js";
import { sqlPreviewStrings } from "./localization.js";
import { SQLTablePreviewWidget } from "./SQLTablePreviewWidget.js";
import "./SQLTablePreview.css";

const DEFAULT_HOVER_DELAY = 600;
const REFRESH_DELAY = 140;
const HIDE_DELAY = 90;
const MAX_SOURCE_LENGTH = 512 * 1024;

export function createSQLTablePreviewController({
  monaco,
  editor,
  getLanguages = () => [],
  hoverDelay = DEFAULT_HOVER_DELAY,
}) {
  let previews = [];
  let decorationIDs = [];
  let hoverTimer = null;
  let hideTimer = null;
  let refreshTimer = null;
  let pendingPreview = null;
  let visiblePreview = null;
  let pointerInsideWidget = false;
  let disposed = false;

  const widget = new SQLTablePreviewWidget({
    monaco,
    editor,
    strings: () => sqlPreviewStrings(getLanguages()),
  });
  editor.addContentWidget(widget);

  const clearTimer = key => {
    if (key === "hover" && hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (key === "hide" && hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (key === "refresh" && refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  };

  const hide = () => {
    clearTimer("hover");
    clearTimer("hide");
    pendingPreview = null;
    visiblePreview = null;
    widget.hide();
  };

  const scheduleHide = () => {
    clearTimer("hide");
    hideTimer = window.setTimeout(() => {
      hideTimer = null;
      if (!pointerInsideWidget) hide();
    }, HIDE_DELAY);
  };

  const updateDecorations = model => {
    if (!isSQLModel(model) && decorationIDs.length === 0) return;
    const decorations = isSQLModel(model)
      ? previews.map(preview => {
          const start = model.getPositionAt(preview.tableRange.start);
          const end = model.getPositionAt(preview.tableRange.end);
          return {
            range: new monaco.Range(
              start.lineNumber,
              start.column,
              end.lineNumber,
              end.column
            ),
            options: {
              inlineClassName: "sql-table-preview-anchor",
              inlineClassNameAffectsLetterSpacing: false,
              stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            },
          };
        })
      : [];
    decorationIDs = editor.deltaDecorations(decorationIDs, decorations);
  };

  const refresh = () => {
    clearTimer("refresh");
    hide();
    const model = editor.getModel();
    if (!isSQLModel(model) || model.getValueLength() > MAX_SOURCE_LENGTH) {
      previews = [];
      updateDecorations(model);
      return;
    }
    previews = parseSQLTablePreviews(model.getValue());
    updateDecorations(model);
  };

  const scheduleRefresh = () => {
    clearTimer("refresh");
    refreshTimer = window.setTimeout(refresh, REFRESH_DELAY);
  };

  const previewAtPosition = position => {
    const model = editor.getModel();
    if (!isSQLModel(model) || !position) return null;
    const offset = model.getOffsetAt(position);
    return previews.find(preview =>
      offset >= preview.tableRange.start && offset <= preview.tableRange.end
    ) || null;
  };

  const scheduleShow = preview => {
    clearTimer("hide");
    if (visiblePreview === preview || pendingPreview === preview) return;
    clearTimer("hover");
    pendingPreview = preview;
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      if (disposed || pendingPreview !== preview) return;
      const model = editor.getModel();
      if (!isSQLModel(model)) return;
      visiblePreview = preview;
      widget.show(preview, model);
    }, hoverDelay);
  };

  widget.onPointerEnter = () => {
    pointerInsideWidget = true;
    clearTimer("hide");
  };
  widget.onPointerLeave = () => {
    pointerInsideWidget = false;
    scheduleHide();
  };

  const disposables = [
    editor.onMouseMove(event => {
      const preview = previewAtPosition(event.target?.position);
      if (preview) {
        scheduleShow(preview);
      } else if (!pointerInsideWidget) {
        pendingPreview = null;
        clearTimer("hover");
        scheduleHide();
      }
    }),
    editor.onMouseLeave(() => scheduleHide()),
    editor.onMouseDown(() => hide()),
    editor.onDidScrollChange(() => hide()),
    editor.onDidChangeModel(() => refresh()),
    editor.onDidChangeModelContent(() => {
      if (!isSQLModel(editor.getModel())) return;
      hide();
      scheduleRefresh();
    }),
    monaco.editor.onDidChangeModelLanguage?.(({ model }) => {
      if (model === editor.getModel()) refresh();
    }),
  ].filter(Boolean);

  refresh();

  return {
    refresh,
    dispose() {
      disposed = true;
      clearTimer("hover");
      clearTimer("hide");
      clearTimer("refresh");
      previews = [];
      decorationIDs = editor.deltaDecorations(decorationIDs, []);
      disposables.forEach(disposable => disposable.dispose?.());
      editor.removeContentWidget(widget);
      widget.dispose();
    },
  };
}
