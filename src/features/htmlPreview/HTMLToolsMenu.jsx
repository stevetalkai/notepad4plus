// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLToolsMenu.jsx.
import { useEffect, useMemo, useRef, useState } from "react";
import { HTMLQuickEditPanel } from "./HTMLQuickEditPanel.jsx";
import { resolveHTMLErrorPanelLocalization } from "./errorPanelLocalization.js";
import { resolveHTMLInspectionLocalization } from "./inspectionLocalization.js";
import { resolveHTMLLocatorLocalization } from "./locatorLocalization.js";
import { resolveHTMLOutlineLocalization } from "./outlineLocalization.js";
import { resolveHTMLQuickEditLocalization } from "./quickEditLocalization.js";
import "./HTMLToolsMenu.css";

export function HTMLToolsMenu({
  errorCount = 0,
  errorPanelOpen = false,
  interfaceLanguages = [],
  linkedTagEditingEnabled = true,
  locatorEnabled = false,
  outlineOpen = false,
  onApplyQuickEdit,
  onInspect,
  onInspectResources,
  onToggleErrorPanel,
  onToggleLocator,
  onToggleOutline,
  onToggleLinkedTagEditing,
}) {
  const rootRef = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState("tools");
  const localization = useMemo(
    () => resolveHTMLInspectionLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const quickEditLocalization = useMemo(
    () => resolveHTMLQuickEditLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const outlineLocalization = useMemo(
    () => resolveHTMLOutlineLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const locatorLocalization = useMemo(
    () => resolveHTMLLocatorLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const errorPanelLocalization = useMemo(
    () => resolveHTMLErrorPanelLocalization(interfaceLanguages),
    [interfaceLanguages]
  );

  useEffect(() => {
    if (!isOpen) return undefined;
    const handlePointerDown = event => {
      if (!rootRef.current?.contains(event.target)) {
        setIsOpen(false);
        setView("tools");
      }
    };
    const handleKeyDown = event => {
      if (event.key === "Escape") {
        setIsOpen(false);
        setView("tools");
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={rootRef} className="html-tools-menu" onClick={event => event.stopPropagation()}>
      <button
        type="button"
        className={`html-tools-trigger${isOpen ? " is-open" : ""}`}
        aria-label={localization.toolsMenuLabel}
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(value => {
            if (value) setView("tools");
            return !value;
          });
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
        </svg>
        <span>{localization.toolsTitle}</span>
        <span className="html-tools-chevron" aria-hidden="true">⌄</span>
      </button>

      {isOpen && (
        <div
          className={`html-tools-popover${view === "quickEdit" ? " is-quick-edit" : ""}`}
          role="menu"
        >
          {view === "quickEdit" ? (
            <HTMLQuickEditPanel
              localization={quickEditLocalization}
              onBack={() => setView("tools")}
              onAction={actionID => {
                setIsOpen(false);
                setView("tools");
                onApplyQuickEdit?.(actionID);
              }}
            />
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onInspect?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">✓</span>
                <span>
                  <strong>{localization.inspectAction}</strong>
                  <small>{localization.inspectDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={linkedTagEditingEnabled}
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onToggleLinkedTagEditing?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">↔</span>
                <span>
                  <strong className="html-tools-action-title">
                    <span>{localization.linkedTagAction}</span>
                    {linkedTagEditingEnabled && (
                      <span className="html-tools-action-check" aria-hidden="true">✓</span>
                    )}
                  </strong>
                  <small>{localization.linkedTagDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onInspectResources?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">⌁</span>
                <span>
                  <strong>{localization.resourceAction}</strong>
                  <small>{localization.resourceDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="html-tools-action"
                onClick={() => setView("quickEdit")}
              >
                <span className="html-tools-action-icon" aria-hidden="true">✎</span>
                <span>
                  <strong>{quickEditLocalization.menuAction}</strong>
                  <small>{quickEditLocalization.menuDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={outlineOpen}
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onToggleOutline?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">☷</span>
                <span>
                  <strong className="html-tools-action-title">
                    <span>{outlineLocalization.menuAction}</span>
                    {outlineOpen && (
                      <span className="html-tools-action-check" aria-hidden="true">✓</span>
                    )}
                  </strong>
                  <small>{outlineLocalization.menuDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={locatorEnabled}
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onToggleLocator?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">⌖</span>
                <span>
                  <strong className="html-tools-action-title">
                    <span>{locatorLocalization.menuAction}</span>
                    {locatorEnabled && (
                      <span className="html-tools-action-check" aria-hidden="true">✓</span>
                    )}
                  </strong>
                  <small>{locatorLocalization.menuDescription}</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={errorPanelOpen}
                className="html-tools-action"
                onClick={() => {
                  setIsOpen(false);
                  onToggleErrorPanel?.();
                }}
              >
                <span className="html-tools-action-icon" aria-hidden="true">!</span>
                <span>
                  <strong className="html-tools-action-title">
                    <span>{errorPanelLocalization.menuAction}</span>
                    {errorPanelOpen && (
                      <span className="html-tools-action-check" aria-hidden="true">
                        {`✓${errorCount > 0 ? ` ${errorCount}` : ""}`}
                      </span>
                    )}
                  </strong>
                  <small>{errorPanelLocalization.menuDescription}</small>
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
