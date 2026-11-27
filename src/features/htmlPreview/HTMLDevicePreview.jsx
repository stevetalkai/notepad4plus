// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLDevicePreview.jsx.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { badgedLabel, guardAllows } from "../../extensions.js";
import {
  HTML_DEVICE_PREVIEW_MODE,
  defaultPresetForHTMLDeviceMode,
  fitHTMLViewportScale,
  htmlPreviewDevices,
  matchingHTMLDevicePreset,
  normalizeHTMLDevicePreviewSettings,
  presetsForHTMLDeviceMode,
  readStoredHTMLDevicePreview,
  writeStoredHTMLDevicePreview,
} from "./devicePreview.js";
import { resolveHTMLDeviceLabel, resolveHTMLDevicePreviewLocalization } from "./devicePreviewLocalization.js";
import { resolveHTMLErrorPanelLocalization } from "./errorPanelLocalization.js";
import { HTMLPreviewErrorPanel } from "./HTMLPreviewErrorPanel.jsx";
import { HTMLStructurePanel } from "./HTMLStructurePanel.jsx";
import { HTMLToolsMenu } from "./HTMLToolsMenu.jsx";
import {
  buildHTMLEnhancedPreview,
  HTML_PREVIEW_ERROR_CHANNEL,
} from "./htmlPreviewLocator.js";
import { resolveHTMLOutlineLocalization } from "./outlineLocalization.js";
import { mergeHTMLPreviewError } from "./previewErrors.js";
import "./HTMLDevicePreview.css";

export function HTMLDevicePreview({
  documentID,
  interfaceLanguages = [],
  linkedTagEditingEnabled = true,
  onApplyHTMLQuickEdit,
  onInspectHTML,
  onInspectHTMLResources,
  onLocatorEnabledChange,
  onRevealHTMLPreviewElement,
  onRevealHTMLSourceNode,
  onToggleLinkedTagEditing,
  onDocument,
  source = "",
  src,
  srcDoc,
  previewFrameRef,
}) {
  const stageRef = useRef(null);
  const internalIframeRef = useRef(null);
  const iframeRef = previewFrameRef || internalIframeRef;
  const [settings, setSettings] = useState(() => (
    readStoredHTMLDevicePreview(globalThis.localStorage)
  ));
  const [isOutlineOpen, setIsOutlineOpen] = useState(false);
  const [isLocatorEnabled, setIsLocatorEnabled] = useState(false);
  const [isErrorPanelOpen, setIsErrorPanelOpen] = useState(false);
  const [previewErrors, setPreviewErrors] = useState([]);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const localization = useMemo(
    () => resolveHTMLDevicePreviewLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const modes = useMemo(() => [
    { mode: HTML_DEVICE_PREVIEW_MODE.responsive, label: localization.responsive },
    ...htmlPreviewDevices().map(device => ({ mode: device.mode, device, label: badgedLabel(device,
      localization[device.mode] ?? resolveHTMLDeviceLabel(device.labels, interfaceLanguages)) })),
  ], [interfaceLanguages, localization]);
  const outlineLocalization = useMemo(
    () => resolveHTMLOutlineLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const errorPanelLocalization = useMemo(
    () => resolveHTMLErrorPanelLocalization(interfaceLanguages),
    [interfaceLanguages]
  );
  const usesEnhancedPreview = isLocatorEnabled || isErrorPanelOpen;
  const enhancedPreview = useMemo(
    () => usesEnhancedPreview
      ? buildHTMLEnhancedPreview(source, "", {
          errorMonitor: isErrorPanelOpen,
          locator: isLocatorEnabled,
        })
      : "",
    [isErrorPanelOpen, isLocatorEnabled, source, usesEnhancedPreview]
  );
  useEffect(() => {
    writeStoredHTMLDevicePreview(globalThis.localStorage, settings);
  }, [settings]);

  useEffect(() => {
    setPreviewErrors([]);
  }, [documentID, source]);

  useEffect(() => {
    onLocatorEnabledChange?.(isLocatorEnabled);
  }, [isLocatorEnabled, onLocatorEnabledChange]);

  useEffect(() => () => {
    onLocatorEnabledChange?.(false);
  }, [onLocatorEnabledChange]);

  useEffect(() => {
    if (!isErrorPanelOpen) return undefined;
    const handleMessage = event => {
      if (
        event.source !== iframeRef.current?.contentWindow
        || event.data?.channel !== HTML_PREVIEW_ERROR_CHANNEL
        || event.data.type !== "issue"
      ) {
        return;
      }
      setPreviewErrors(errors => mergeHTMLPreviewError(errors, event.data.issue));
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [isErrorPanelOpen]);

  // Tauri: the page (plain or with the locator/error bridges) is served at the
  // document's own URL, so relative resources resolve without a <base> tag.
  useEffect(() => {
    onDocument?.(usesEnhancedPreview ? enhancedPreview : source);
  }, [enhancedPreview, onDocument, source, usesEnhancedPreview]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return undefined;
    }

    const updateSize = () => {
      const bounds = stage.getBoundingClientRect();
      setStageSize({ width: bounds.width, height: bounds.height });
    };
    updateSize();

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(updateSize);
      observer.observe(stage);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  const isResponsive = settings.mode === HTML_DEVICE_PREVIEW_MODE.responsive;
  const presets = presetsForHTMLDeviceMode(settings.mode);
  const matchingPreset = matchingHTMLDevicePreset(
    settings.mode,
    settings.width,
    settings.height
  );
  const scale = isResponsive
    ? 1
    : fitHTMLViewportScale(
      stageSize.width,
      stageSize.height,
      settings.width,
      settings.height
    );
  const frameStyle = isResponsive
    ? undefined
    : {
        width: `${settings.width}px`,
        height: `${settings.height}px`,
        transform: `translate(-50%, -50%) scale(${scale})`,
      };

  const selectMode = (mode, device) => {
    if (device && !guardAllows(device)) return;
    if (mode === HTML_DEVICE_PREVIEW_MODE.responsive) {
      setSettings(previous => ({ ...previous, mode }));
      return;
    }

    const preset = defaultPresetForHTMLDeviceMode(mode);
    setSettings({ mode, width: preset.width, height: preset.height });
  };

  const selectPreset = presetID => {
    const preset = presets.find(item => item.id === presetID);
    if (preset) {
      setSettings(previous => ({
        ...previous,
        width: preset.width,
        height: preset.height,
      }));
    }
  };

  const updateDimension = (property, rawValue) => {
    setSettings(previous => normalizeHTMLDevicePreviewSettings({
      ...previous,
      [property]: rawValue,
    }));
  };

  const rotate = () => {
    setSettings(previous => ({
      ...previous,
      width: previous.height,
      height: previous.width,
    }));
  };

  return (
    <div className="html-device-preview">
      <div className="html-device-preview-toolbar">
        <div className="html-device-mode-selector" role="group" aria-label={localization.previewDevice}>
          {modes.map(({ mode, device, label }) => (
            <button
              key={mode}
              type="button"
              className={settings.mode === mode ? "is-active" : undefined}
              aria-pressed={settings.mode === mode}
              onClick={() => selectMode(mode, device)}
            >
              {label}
            </button>
          ))}
        </div>

        {isResponsive ? (
          <span className="html-device-responsive-note">{localization.followsPane}</span>
        ) : (
          <>
            <select
              className="html-device-preset-select"
              aria-label={localization.commonSizes}
              value={matchingPreset?.id || "custom"}
              onChange={event => selectPreset(event.target.value)}
            >
              {presets.map(preset => (
                <option key={preset.id} value={preset.id}>{preset.label}</option>
              ))}
              <option value="custom">{localization.custom}</option>
            </select>

            <div className="html-device-size-inputs">
              <input
                key={`width-${settings.width}`}
                type="number"
                min="240"
                max="5120"
                defaultValue={settings.width}
                aria-label={localization.width}
                title={localization.width}
                onBlur={event => updateDimension("width", event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <span aria-hidden="true">×</span>
              <input
                key={`height-${settings.height}`}
                type="number"
                min="240"
                max="5120"
                defaultValue={settings.height}
                aria-label={localization.height}
                title={localization.height}
                onBlur={event => updateDimension("height", event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </div>

            <button
              type="button"
              className="html-device-rotate-button"
              aria-label={localization.rotate}
              title={localization.rotate}
              onClick={rotate}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 7h10v10H7z" />
                <path d="M4 9a8 8 0 0 1 13.7-5.6L20 6" />
                <path d="M20 2v4h-4" />
                <path d="M20 15a8 8 0 0 1-13.7 5.6L4 18" />
                <path d="M4 22v-4h4" />
              </svg>
            </button>

          </>
        )}

        <HTMLToolsMenu
          errorCount={previewErrors.length}
          errorPanelOpen={isErrorPanelOpen}
          interfaceLanguages={interfaceLanguages}
          linkedTagEditingEnabled={linkedTagEditingEnabled}
          locatorEnabled={isLocatorEnabled}
          outlineOpen={isOutlineOpen}
          onApplyQuickEdit={onApplyHTMLQuickEdit}
          onInspect={onInspectHTML}
          onInspectResources={onInspectHTMLResources}
          onToggleErrorPanel={() => {
            if (!isErrorPanelOpen) setPreviewErrors([]);
            setIsErrorPanelOpen(value => !value);
          }}
          onToggleLocator={() => setIsLocatorEnabled(value => !value)}
          onToggleOutline={() => setIsOutlineOpen(value => !value)}
          onToggleLinkedTagEditing={onToggleLinkedTagEditing}
        />
      </div>

      <div className="html-device-preview-stage">
        {isOutlineOpen && (
          <HTMLStructurePanel
            localization={outlineLocalization}
            onClose={() => setIsOutlineOpen(false)}
            onReveal={onRevealHTMLSourceNode}
            source={source}
          />
        )}
        <div className="html-device-preview-content">
          <div
            ref={stageRef}
            className={`html-device-preview-canvas${isResponsive ? " is-responsive" : ""}`}
          >
            {!isResponsive && (
              <span className="html-device-zoom">
                {localization.zoom(Math.round(scale * 100))}
              </span>
            )}
            <div className="html-device-preview-viewport" style={frameStyle}>
              <iframe
                ref={iframeRef}
                key={documentID || "no-doc"}
                title="HTML Preview"
                className="preview-html-frame"
                sandbox="allow-downloads allow-forms allow-modals allow-popups allow-scripts"
                src={src || undefined}
                srcDoc={src ? undefined : srcDoc ?? undefined}
              />
            </div>
          </div>
          {isErrorPanelOpen && (
            <HTMLPreviewErrorPanel
              errors={previewErrors}
              localization={errorPanelLocalization}
              onClear={() => setPreviewErrors([])}
              onClose={() => setIsErrorPanelOpen(false)}
              onReveal={onRevealHTMLPreviewElement}
            />
          )}
        </div>
      </div>
    </div>
  );
}
