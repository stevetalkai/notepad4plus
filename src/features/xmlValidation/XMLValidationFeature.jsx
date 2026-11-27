// Original panel layout: fixed main de52d696 WebApp/src/xml/XMLValidationFeature.jsx.
import { Fragment, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { contributions } from '../../extensions.js';
import { issueFileName, xmlValidationError } from './xmlValidationState.js';
import './xmlValidation.css';

const label = name => t(`app.xml_validation_${name}`);

// Extensions add `xmlValidationActions: [{ placement: 'rule' | 'resources', render }]`;
// render({ state, actions, disabled }) returns the controls for that place.
function ExtensionActions({ placement, ...props }) {
  return contributions('xmlValidationActions').filter(action => action.placement === placement)
    .map((action, index) => <Fragment key={index}>{action.render(props)}</Fragment>);
}

export function XMLValidationFeature({ state, actions, disabled = false }) {
  const [open, setOpen] = useState(false), root = useRef(null);
  useEffect(() => { setOpen(false); }, [state?.id]);
  useEffect(() => {
    if (!open) return;
    const close = event => {
      if ((event.key === 'Escape' && !event.isComposing && event.keyCode !== 229)
        || (event.type === 'pointerdown' && !root.current?.contains(event.target))) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  if (!state) return null;
  const protectedInput = disabled || !state.connected || state.choosing;
  const status = state.phase === 'valid' && state.mode === 'syntax' ? 'syntax_valid' : state.phase;
  const warning = state.warning ?? (state.restoreError ? { code: state.restoreError } : null);
  return <div className="xml-validation-toolbar" ref={root} data-xml-validation>
    <button type="button" aria-label={label('title')} title={label('title')}
      aria-expanded={open} onClick={() => setOpen(value => !value)}>
      XML {state.issues.length > 0 ? `(${state.issues.length})` : ''}
    </button>
    {open && <section className="xml-validation-panel" role="dialog" aria-label={label('title')}>
      <header><strong>{label('title')}</strong>
        <button type="button" aria-label={label('close')} onClick={() => setOpen(false)}>×</button>
      </header>
      <label>{label('title')}
        <select value={state.mode} disabled={protectedInput} onChange={event => actions.setMode(event.target.value)}>
          <option value="syntax">{label('syntax')}</option>
          <option value="declaredDTD">{label('declared_dtd')}</option>
          {state.ruleName && <option value={state.ruleName.toLowerCase().endsWith('.xsd') ? 'xsd' : 'dtd'}>{state.ruleName}</option>}
        </select>
      </label>
      {contributions('xmlValidationActions').some(action => action.placement === 'rule')
        && <div className="xml-validation-resource-actions">
          <ExtensionActions placement="rule" state={state} actions={actions} disabled={protectedInput} />
        </div>}
      {state.ruleName && <div className="xml-validation-actions">
        <button type="button" disabled={protectedInput} onClick={() => actions.clearRule()}>{label('clear')}</button>
      </div>}
      {state.resourcePaths.length > 0 && <div role="alert" className="xml-validation-access-warning">
        <strong>{label(state.outsideDirectory ? 'external_directory_required' : 'resource_failed')}</strong>
        <p>{label('resource_access_help')}</p>
        <ul>{state.resourcePaths.map((path, index) => <li key={`${index}:${path}`}>{path}</li>)}</ul>
        <ExtensionActions placement="resources" state={state} actions={actions} disabled={protectedInput} />
      </div>}
      <div className="xml-validation-actions">
        <button type="button" disabled={protectedInput || state.phase === 'checking'} onClick={() => actions.validate()}>{label('validate')}</button>
        <span role="status" className={`xml-validation-status ${state.phase}`}>{label(status)}</span>
      </div>
      {state.error && <div role="alert" className="xml-validation-error">{xmlValidationError(state.error)}</div>}
      {warning && warning.code !== state.error?.code && <div role="alert" className="xml-validation-error">{xmlValidationError(warning)}</div>}
      {state.issues.length > 0 && <ol className="xml-validation-issues">
        {state.issues.map((issue, index) => <li key={index}>
          {issue.isDocument ? <button type="button" disabled={disabled} title={label('locate')} onClick={() => actions.reveal(issue)}>
            {issue.line}:{issue.column} · {issue.message}
          </button> : <span>{issue.file && `${issueFileName(issue.file)}:${issue.line} · `}{issue.message}</span>}
        </li>)}
      </ol>}
      <p>{label('help')}</p>
    </section>}
  </div>;
}
