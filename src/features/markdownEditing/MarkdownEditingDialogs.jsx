import { MarkdownLinkDialog } from './MarkdownLinkDialog.jsx';
import { MarkdownTableDialog } from './MarkdownTableDialog.jsx';

export function MarkdownEditingDialogs({ state, controller }) {
  return <>
    {state.linkDialog && <MarkdownLinkDialog key={state.linkDialog.id} dialog={state.linkDialog} error={state.error}
      onCancel={controller.cancelLink} onSubmit={controller.submitLink} />}
    {state.tableDialog && <MarkdownTableDialog key={state.tableDialog.id} dialog={state.tableDialog} error={state.error}
      onCancel={controller.cancelTable} onSubmit={controller.submitTable} />}
  </>;
}
