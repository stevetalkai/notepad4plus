// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLPreviewErrorPanel.jsx.
export function HTMLPreviewErrorPanel({ errors, localization, onClear, onClose, onReveal }) {
  const items = Array.isArray(errors) ? errors : [];

  return (
    <section className="html-preview-errors" aria-label={localization.title}>
      <div className="html-preview-errors-header">
        <strong>{localization.title}</strong>
        {items.length > 0 && <span className="html-preview-errors-count">{items.length}</span>}
        <span className="html-preview-errors-spacer" />
        {items.length > 0 && (
          <button type="button" className="html-preview-errors-clear" onClick={onClear}>
            {localization.clear}
          </button>
        )}
        <button
          type="button"
          className="html-preview-errors-close"
          aria-label={localization.close}
          title={localization.close}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {items.length > 0 ? (
        <div className="html-preview-errors-list">
          {items.map(error => {
            const canReveal = Number.isInteger(error.startOffset);
            const Component = canReveal ? "button" : "div";
            return (
              <Component
                key={error.id}
                {...(canReveal ? { type: "button", onClick: () => onReveal?.(error) } : {})}
                className={`html-preview-error-item${canReveal ? " can-reveal" : ""}`}
              >
                <span className={`html-preview-error-kind is-${error.kind}`}>
                  {localization.kinds[error.kind] || localization.kinds.runtime}
                </span>
                <span className="html-preview-error-content">
                  <strong>{error.message}</strong>
                  <small>{errorDetail(error, localization)}</small>
                </span>
                {error.count > 1 && (
                  <span className="html-preview-error-repeat">
                    {localization.repeated(error.count)}
                  </span>
                )}
              </Component>
            );
          })}
        </div>
      ) : (
        <p className="html-preview-errors-empty">{localization.empty}</p>
      )}
    </section>
  );
}

function errorDetail(error, localization) {
  const address = error.resourceURL || error.sourceURL;
  const location = error.line ? localization.location(error.line, error.column) : "";
  return [shortAddress(address), location].filter(Boolean).join(" · ");
}

function shortAddress(value) {
  const text = String(value || "");
  if (!text) return "";
  try {
    const url = new URL(text);
    return `${url.host}${url.pathname}`;
  } catch {
    return text;
  }
}
