// Layout preserved from fixed main WebApp/src/markdown/MarkdownInspectionDialog.jsx.
import { useEffect, useMemo } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { useLocale } from '../../i18n/useLocale.js';
import { createMarkdownInspectionMessages } from '../../i18n/markdownInspectionMessages.js';
import { completedInspectionCount } from './inspectionState.js';
import './MarkdownInspectionDialog.css';

export function MarkdownInspectionDialog({ state, controller }) {
  const locale = useLocale();
  const localization = useMemo(() => createMarkdownInspectionMessages(t), [locale]);
  const onCancel = () => controller.close();
  const onReveal = controller.reveal;
  useEffect(() => {
    if (!state.open) return;
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); controller.close(); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [state.open, controller]);
  if (!state.open) return null;
  const checkStates = state.checks, report = state.report;
  const runError = state.error?.message ?? (state.error ? String(state.error) : '');
  const completedCount = completedInspectionCount(checkStates);
  const totalCount = checkStates.length;
  const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const issues = report?.issues || [];

  return (
    <div data-markdown-inspection-dialog className="markdown-inspection-backdrop" onMouseDown={onCancel}>
      <section
        className="markdown-inspection-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={localization.title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="markdown-inspection-header">
          <div>
            <div className="markdown-inspection-eyebrow">{localization.title}</div>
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
            {checkStates.map((check) => (
              <InspectionCheckRow
                key={check.id}
                check={check}
                localization={localization}
              />
            ))}
          </div>

          {runError && (
            <div className="markdown-inspection-run-error">{runError}</div>
          )}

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
                <div className="markdown-inspection-empty">{localization.noFindings}</div>
              ) : (
                <div className="markdown-inspection-findings">
                  {issues.map((issue) => (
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
                        <strong>{localization.issueMessage(issue)}</strong>
                        {issue.excerpt && <code>{issue.excerpt}</code>}
                      </span>
                      <span className="markdown-inspection-line">
                        {localization.formatLine(issue.line)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="markdown-inspection-actions">
          {report && (
            <button type="button" onClick={controller.rerun}>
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

function InspectionCheckRow({ check, localization }) {
  const issues = check.issues || [];
  const note = localization.noteMessage(check);
  let resultText = localization.pending;
  if (check.status === "running") {
    resultText = localization.running;
  } else if (check.status === "completed") {
    resultText = issues.length > 0
      ? localization.completedWithIssues(issues.length)
      : localization.completedWithoutIssues;
  } else if (check.status === "skipped") {
    resultText = localization.skipped;
  } else if (check.status === "failed") {
    resultText = localization.failed;
  }

  return (
    <div className={`markdown-inspection-check is-${check.status}`}>
      <span className="markdown-inspection-check-icon" aria-hidden="true">
        {checkStatusIcon(check.status)}
      </span>
      <span className="markdown-inspection-check-copy">
        <strong>{localization.checks[check.id] || check.id}</strong>
        <span>{note || resultText}</span>
      </span>
      {issues.length > 0 && (
        <span className="markdown-inspection-check-count">{issues.length}</span>
      )}
    </div>
  );
}

function checkStatusIcon(status) {
  if (status === "completed") return "✓";
  if (status === "failed") return "×";
  if (status === "skipped") return "–";
  if (status === "running") return "";
  return "·";
}

