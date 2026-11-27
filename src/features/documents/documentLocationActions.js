// R15: "Show in File Manager" and "Copy File Path" for an open document (fixed
// main TabBarView.swift:581-591, File menu and command palette; Finder becomes
// the system file manager). The reveal request names the document by id.
export async function handleDocumentLocationAction({ id, documentId, session, notify }) {
  if (id !== 'reveal-document' && id !== 'copy-document-path') return false;
  const entry = session.entries.get(documentId);
  if (!entry?.metadata.path) {
    notify('app.current_tab_is_not_saved_yet_cannot_reveal_location', {}, 'warning');
    return true;
  }
  const { name, path } = entry.metadata;
  if (id === 'copy-document-path') {
    await session.platform.writeClipboardText({ text: path, columnBlockLineCount: null });
    notify('app.workspace_file_path_copied', {}, 'success');
  } else {
    const result = await session.platform.revealDocument(documentId);
    notify(result?.mode === 'parentOpened' ? 'app.workspace_reveal_parent_requested' : 'app.workspace_reveal_requested',
      { name }, 'success');
  }
  return true;
}
