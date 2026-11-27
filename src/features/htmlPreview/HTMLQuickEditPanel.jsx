// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLQuickEditPanel.jsx.
import { HTML_QUICK_EDIT_GROUPS } from "./htmlQuickEdits.js";

const ACTION_MARKERS = {
  "wrap.div": "div",
  "wrap.p": "p",
  "wrap.span": "span",
  "wrap.strong": "strong",
  "wrap.link": "a",
  "wrap.comment": "<!-- -->",
  "insert.image": "img",
  "insert.stylesheet": "link",
  "insert.script": "script",
  "insert.viewport": "meta",
};

export function HTMLQuickEditPanel({ localization, onAction, onBack }) {
  return (
    <div className="html-quick-edit-panel">
      <div className="html-quick-edit-header">
        <button
          type="button"
          className="html-quick-edit-back"
          aria-label={localization.back}
          title={localization.back}
          onClick={onBack}
        >
          ←
        </button>
        <strong>{localization.title}</strong>
      </div>

      {HTML_QUICK_EDIT_GROUPS.map(group => (
        <section key={group.id} className="html-quick-edit-section">
          <h3>{localization.groups[group.id]}</h3>
          <div className="html-quick-edit-grid">
            {group.actionIDs.map(actionID => (
              <button
                key={actionID}
                type="button"
                role="menuitem"
                className="html-quick-edit-action"
                onClick={() => onAction?.(actionID)}
              >
                <code>{ACTION_MARKERS[actionID]}</code>
                <span>{localization.actions[actionID]}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
