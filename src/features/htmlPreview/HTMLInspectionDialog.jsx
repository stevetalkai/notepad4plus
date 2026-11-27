// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLInspectionDialog.jsx.
import { useEffect, useMemo, useState } from "react";
import { HTML_INSPECTION_CHECKS, runHTMLInspection } from "./diagnostics.js";
import {
  HTML_RESOURCE_INSPECTION_CHECKS,
  runHTMLResourceInspection,
} from "./resourceDiagnostics.js";
import {
  htmlInspectionIssueMessage,
  resolveHTMLInspectionLocalization,
} from "./inspectionLocalization.js";
import "../markdownInspection/MarkdownInspectionDialog.css";

export function HTMLInspectionDialog({ dialog, onCancel, onReport, onReveal }) {
  const localization = useMemo(
    () => resolveHTMLInspectionLocalization(dialog?.languages),
    [dialog?.languages]
  );
  const [runVersion, setRunVersion] = useState(0);
  const [checkStates, setCheckStates] = useState(() => initialCheckStates(dialog?.mode));
  const [report, setReport] = useState(null);
  const [runError, setRunError] = useState("");
  const isResourceInspection = dialog?.mode === "resources";
  const title = isResourceInspection ? localization.resourceTitle : localization.title;
  const noFindings = isResourceInspection ? localization.resourceNoFindings : localization.noFindings;
  const checkLabels = isResourceInspection ? localization.resourceChecks : localization.checks;

  useEffect(() => {
    if (!dialog) return undefined;

    const controller = new AbortController();
    let disposed = false;
    setCheckStates(initialCheckStates(dialog.mode));
    setReport(null);
    setRunError("");

    const runInspection = dialog.mode === "resources"
      ? runHTMLResourceInspection
      : runHTMLInspection;
    runInspection(dialog.source, {
      baseURL: dialog.baseURL,
      fetchImpl: dialog.fetchImpl,
      signal: controller.signal,
      yieldToUI: nextEventLoop,
      onCheckStart: ({ id }) => {
        if (!disposed) setCheckStates(states => updateCheckState(states, id, { status: "running" }));
      },
      onCheckComplete: result => {
        if (!disposed) setCheckStates(states => updateCheckState(states, result.id, result));
      },
    }).then(nextReport => {
      if (disposed) return;
      setReport(nextReport);
      onReport?.(nextReport, dialog);
    }).catch(error => {
      if (!disposed && error?.name !== "AbortError") {
        setRunError(error instanceof Error ? error.message : String(error));
      }
    });

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [dialog, onReport, runVersion]);

  useEffect(() => {
    if (!dialog) return undefined;
    const handleKeyDown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialog, onCancel]);

  if (!dialog) return null;

  const completedCount = checkStates.filter(check => (
    check.status === "completed" || check.status === "failed"
  )).length;
  const totalCount = checkStates.length;
  const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const issues = report?.issues || [];

  return (
    <div className="markdown-inspection-backdrop" onMouseDown={onCancel}>
      <section
        className="markdown-inspection-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={event => event.stopPropagation()}
      >
        <header className="markdown-inspection-header">
          <div>
            <div className="markdown-inspection-eyebrow">{title}</div>
            <h2>{report ? localization.completeTitle : localization.runningTitle}</h2>
          </div>
          <div className="markdown-inspection-progress" aria-label={`${localization.progressLabel} ${progress}%`}>
            <strong>{progress}%</strong>
            <span>{completedCount}/{totalCount}</span>
          </div>
        </header>

        <div className="markdown-inspection-progress-track" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>

        <div className="markdown-inspection-body" aria-live="polite">
          <div className="markdown-inspection-checks">
            {checkStates.map(check => (
              <InspectionCheckRow
                key={check.id}
                check={check}
                checkLabels={checkLabels}
                localization={localization}
              />
            ))}
          </div>

          {runError && <div className="markdown-inspection-run-error">{runError}</div>}

          {report && (
            <div className="markdown-inspection-report">
              <div className={`markdown-inspection-summary ${issues.length === 0 ? "is-clean" : "has-issues"}`}>
                <div className="markdown-inspection-summary-icon" aria-hidden="true">
                  {issues.length === 0 ? "✓" : "!"}
                </div>
                <div>
                  <strong>{issues.length === 0 ? localization.reportClean : localization.issueCount(issues.length)}</strong>
                  <span>{localization.reportSummary(report.errorCount, report.warningCount, report.infoCount)}</span>
                </div>
              </div>

              <h3>{localization.detailTitle}</h3>
              {issues.length === 0 ? (
                <div className="markdown-inspection-empty">{noFindings}</div>
              ) : (
                <div className="markdown-inspection-findings">
                  {issues.map(issue => (
                    <button
                      key={issue.id}
                      type="button"
                      className="markdown-inspection-finding"
                      onClick={() => onReveal(issue)}
                    >
                      <span className={`markdown-inspection-severity is-${issue.severity}`}>
                        {localization.severity[issue.severity] || issue.severity}
                      </span>
                      <span className="markdown-inspection-finding-copy">
                        <strong>{htmlInspectionIssueMessage(issue, localization)}</strong>
                        {issue.excerpt && <code>{issue.excerpt}</code>}
                      </span>
                      <span className="markdown-inspection-line">{localization.formatLine(issue.line)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="markdown-inspection-actions">
          {report && (
            <button type="button" onClick={() => setRunVersion(value => value + 1)}>
              {localization.rerun}
            </button>
          )}
          <button type="button" className="is-primary" onClick={onCancel}>
            {localization.close}
          </button>
        </footer>
      </section>
    </div>
  );
}

function InspectionCheckRow({ check, checkLabels, localization }) {
  const issues = check.issues || [];
  let resultText = localization.pending;
  if (check.status === "running") resultText = localization.running;
  else if (check.status === "completed") {
    resultText = issues.length > 0
      ? localization.completedWithIssues(issues.length)
      : localization.completedWithoutIssues;
  } else if (check.status === "failed") resultText = localization.failed;

  return (
    <div className={`markdown-inspection-check is-${check.status}`}>
      <span className="markdown-inspection-check-icon" aria-hidden="true">
        {checkStatusIcon(check.status)}
      </span>
      <span className="markdown-inspection-check-copy">
        <strong>{checkLabels[check.id] || check.id}</strong>
        <span>{resultText}</span>
      </span>
      {issues.length > 0 && <span className="markdown-inspection-check-count">{issues.length}</span>}
    </div>
  );
}

function initialCheckStates(mode) {
  const checks = mode === "resources"
    ? HTML_RESOURCE_INSPECTION_CHECKS
    : HTML_INSPECTION_CHECKS;
  return checks.map(check => ({ id: check.id, status: "pending", issues: [] }));
}

function updateCheckState(states, checkID, update) {
  return states.map(check => check.id === checkID ? { ...check, ...update } : check);
}

function checkStatusIcon(status) {
  if (status === "completed") return "✓";
  if (status === "failed") return "×";
  if (status === "running") return "";
  return "·";
}

function nextEventLoop() {
  return new Promise(resolve => window.setTimeout(resolve, 0));
}
