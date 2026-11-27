import { useEffect, useMemo, useRef, useState } from 'react';
import { useAnnotations } from '../annotations/useAnnotations.js';
import { captureAnnotationTarget, runAnnotationCommand } from '../annotations/annotationCommands.js';
import { openAnnotationDocument } from '../annotations/openAnnotationDocument.js';
import { adjacentBookmark } from '../annotations/adjacentBookmark.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function useAnnotationControls({ session, split, workspace, locale, show }) {
  const labels = useMemo(() => ({ bookmark: line => `${t('app.bookmarks')} · ${line}`,
    marker: (style, line) => `${t(`app.line_marker_${style}`)} · ${line}` }), [locale]);
  const { store, documents, warning, workspaceLoading, workspaceSaving, workspaceReady } = useAnnotations(session, { workspace, labels });
  const [panel, setPanel] = useState(null);
  const [menu, setMenu] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [styleId, setStyleId] = useState(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const intent = useRef(null);
  const close = () => { intent.current = null; setOpening(false); setPanel(null); setMenu(null); setError(null); };
  useEffect(() => {
    if (panel?.target.documentId === session.activeId) return;
    if (!intent.current || (session.activeId !== intent.current.initialId && session.activeId !== intent.current.expectedId)) close();
  }, [session.activeId]);
  useEffect(close, [split.secondaryId, store.getWorkspace()]);
  useEffect(() => () => { intent.current = null; }, []);
  useEffect(() => {
    if (workspaceReady && panel?.defaultScopePending) setPanel(previous => previous && ({ ...previous,
      scope: store.preferredScope(previous.target.documentId), defaultScopePending: false }));
  }, [workspaceReady, panel?.defaultScopePending]);
  const capture = (target) => target && captureAnnotationTarget(store, target.documentId, target.editor);
  const openPanel = (type, target, initialStyleId = null) => {
    const captured = capture(target);
    if (!captured) return;
    close(); setSelectedId(null); setStyleId(initialStyleId);
    setPanel({ type, target: captured, scope: store.preferredScope(captured.documentId),
      defaultScopePending: !!store.getWorkspace() && !workspaceReady });
  };
  const openItem = async (item, captured = panel?.target, keepPanel = false) => {
    if (intent.current) return;
    if (captured && item.documentId === captured.documentId && captured.editor.getModel() === captured.model
      && session.getBuffer(captured.documentId) === captured.model && !captured.model.isDisposed()) {
      const line = Math.max(1, Math.min(item.line, captured.model.getLineCount()));
      captured.editor.setPosition({ lineNumber: line, column: 1 });
      captured.editor.revealLineInCenter(line);
      if (keepPanel) {
        setSelectedId(item.id); setPanel(previous => previous && ({ ...previous, target: { ...captured, line } }));
        return;
      }
      close();
      split.focus(captured.editor === split.secondaryEditor.current ? 'secondary' : 'primary');
      return;
    }
    const request = { initialId: session.activeId, expectedId: null };
    intent.current = request; setOpening(true); setError(null);
    try {
      const documentId = await openAnnotationDocument({ session, workspace, item,
        isCurrent: () => intent.current === request,
        onActivate: id => { request.expectedId = id; } });
      if (intent.current !== request) return;
      if (!split.navigatePrimary(documentId, item.line)) throw { code: 'documentChanged' };
      if (keepPanel) {
        intent.current = null; setOpening(false); setSelectedId(item.id);
        const model = session.getBuffer(documentId);
        setPanel(previous => previous && ({ ...previous, target: { documentId,
          model, editor: split.primaryEditor.current, line: Math.max(1, Math.min(item.line, model.getLineCount())) } }));
        return;
      }
      close();
    } catch (failure) {
      if (intent.current !== request) return;
      intent.current = null; setOpening(false);
      if (panel) setError(failure);
      else await show({ type: 'error', message: errorMessage(failure) });
    }
  };
  const handleAction = async (id, target, options = {}) => {
    if (id === 'bookmarks' || id === 'line-markers') { openPanel(id, target, options.styleId ?? null); return true; }
    if (id === 'clear-bookmarks') {
      const scope = options.annotationScope ?? panel?.scope ?? store.preferredScope(target.documentId);
      const captured = store.captureBookmarkClearTarget({ documentId: target.documentId, scope });
      if (!captured?.count) return true;
      close();
      if (await show({ type: 'confirm', title: t(`app.bookmarks_clear_confirm_${scope}_title`),
        message: t(`app.bookmarks_clear_confirm_${scope}_message`, { count: captured.count }) }) === 'ok') {
        await store.clearBookmarks(captured);
        setStatus(scope === 'workspace' ? 'app.bookmarks_cleared_workspace' : 'app.bookmarks_cleared_current_file');
      }
      return true;
    }
    if (id === 'next-bookmark' || id === 'previous-bookmark') {
      const captured = options.annotationTarget ?? capture(target);
      if (!captured) throw { code: 'documentChanged' };
      const scope = store.preferredScope(captured.documentId);
      const list = store.getItems({ documentId: captured.documentId, type: 'bookmark', scope, order: 'navigation' });
      const selected = panel?.type === 'bookmarks' ? items.find(item => item.id === selectedId) : null;
      const item = adjacentBookmark(list, { ...captured, path: session.entries.get(captured.documentId)?.metadata.path,
        relativePath: store.getDocument(captured.documentId)?.relativePath },
        id === 'next-bookmark' ? 1 : -1, locale, selected);
      if (item) await openItem(item, captured, panel?.type === 'bookmarks');
      return true;
    }
    if (['toggle-bookmark', 'next-bookmark', 'previous-bookmark', 'set-line-marker', 'remove-line-marker'].includes(id)) {
      runAnnotationCommand({ id, store, target: options.annotationTarget ?? capture(target), styleId: options.styleId });
      setMenu(null); return true;
    }
    return false;
  };
  const items = panel ? store.getItems({ documentId: panel.target.documentId,
    type: panel.type === 'line-markers' ? 'marker' : 'bookmark', scope: panel.scope }) : [];
  // A model change can remove rows while the panel remains open.
  const visibleItems = panel?.type === 'line-markers' && styleId ? items.filter(item => item.styleId === styleId) : items;
  useEffect(() => {
    if (visibleItems.some(item => item.id === selectedId)) return;
    const target = panel?.target, path = session.entries.get(target?.documentId)?.metadata.path;
    const current = visibleItems.filter(item => item.documentId === target?.documentId || path && item.path === path)
      .sort((a, b) => Math.abs(a.line - target.line) - Math.abs(b.line - target.line));
    setSelectedId(current[0]?.id ?? visibleItems[0]?.id ?? null);
  }, [visibleItems.map(item => item.id).join('|'), styleId, panel?.target.documentId]);
  const setScope = (scope) => {
    if (opening || !store.availableScopes().includes(scope)) return;
    setPanel(previous => previous && ({ ...previous, scope, defaultScopePending: false })); setSelectedId(null); setError(null);
  };
  return { store, documents, warning, status, panel, menu, items, selectedId, setSelectedId, styleId, setStyleId,
    scope: panel?.scope ?? 'file', availableScopes: store.availableScopes(), setScope,
    loading: (panel?.scope === 'workspace' || panel?.defaultScopePending) && workspaceLoading,
    opening, error, saving: workspaceSaving,
    retry: () => store.retryPersistence(),
    openMenu: setMenu, close, handleAction, openItem };
}
