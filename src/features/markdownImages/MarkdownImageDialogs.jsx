import { Fragment } from 'react';
import { MarkdownImageEditDialog } from './MarkdownImageEditDialog.jsx';
import { MarkdownHostedLinkDialog } from './MarkdownImageHostingDialogs.jsx';

// `editTools` are render functions from extensions for the edit dialog's tool row.
export function MarkdownImageDialogs({ state, editTools = [] }) {
  const { controller } = state;
  return <>
    {state.edit && <MarkdownImageEditDialog key={state.edit.id} edit={state.edit}
      onCancel={controller.cancelEdit} onSave={controller.save}
      tools={busy => editTools.map((render, index) => <Fragment key={index}>{render({ edit: state.edit, busy })}</Fragment>)} />}
    {state.prompt && <MarkdownHostedLinkDialog key={state.prompt.id} prompt={state.prompt}
      onCancel={controller.hosting.cancelPrompt} onSubmit={controller.hosting.submitPrompt} />}
  </>;
}
