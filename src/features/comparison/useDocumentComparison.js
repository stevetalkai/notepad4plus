import { useCallback, useEffect, useRef, useState } from 'react';
import { captureDocumentComparison, comparisonSourcesAvailable, comparisonUsesDocument } from './documentComparison.js';
import { captureSavedComparison, captureClipboardComparison } from './comparisonSources.js';
import { t } from '../../i18n/zh-Hans.js';
import { contributions } from '../../extensions.js';

function labelSourceComparison(snapshot) {
  return Object.freeze({ ...snapshot, fileName: snapshot.originalName,
    originalName: snapshot.kind === 'saved' ? `${snapshot.originalName} · ${t('app.saved_content')}` : snapshot.originalName,
    modifiedName: snapshot.kind === 'saved' ? `${snapshot.modifiedName} · ${t('app.current_content')}` : t('app.clipboard_content') });
}

export function useDocumentComparison(session) {
  const [comparison, setComparison] = useState(null);
  const [mode, setModeState] = useState('side-by-side');
  const current = useRef(null);
  const request = useRef(0);
  const commandHandler = useRef(null);
  const registerCommands = useCallback(handler => {
    commandHandler.current = handler;
    return () => { if (commandHandler.current === handler) commandHandler.current = null; };
  }, []);
  const handleCommand = useCallback((...args) => commandHandler.current?.(...args) ?? false, []);
  const previousSession = useRef(session);
  const close = useCallback(() => { request.current += 1; current.current = null; setComparison(null); }, []);
  const commit = useCallback((snapshot) => {
    snapshot = Object.freeze({ ...snapshot, comparisonId: crypto.randomUUID() });
    current.current = snapshot;
    setComparison(snapshot);
    setModeState('side-by-side');
    return snapshot;
  }, []);
  const updateSnapshot = useCallback(patch => {
    if (!current.current) return;
    const snapshot = Object.freeze({ ...current.current, ...patch });
    current.current = snapshot; setComparison(snapshot);
  }, []);
  const restore = useCallback((snapshot, mode) => {
    if (!snapshot || typeof snapshot.originalText !== 'string' || typeof snapshot.modifiedText !== 'string') return;
    const restored = commit(snapshot);
    setModeState(mode === 'inline' ? 'inline' : 'side-by-side');
    return restored;
  }, [commit]);
  const open = useCallback((primaryId, otherId) => {
    request.current += 1;
    return commit(captureDocumentComparison(session, primaryId, otherId));
  }, [session, commit]);
  const openGroups = useCallback((first, second) => {
    request.current += 1;
    return commit(captureDocumentComparison(session, first, second, { anyGroup: true }));
  }, [session, commit]);
  const openSource = useCallback(async (capture, primaryId) => {
    const revision = ++request.current;
    let snapshot;
    try { snapshot = await capture(session, primaryId); }
    catch (error) { if (request.current !== revision) return null; throw error; }
    if (request.current !== revision) return null;
    return commit(labelSourceComparison(snapshot));
  }, [session, commit]);
  const openSaved = useCallback((id) => openSource(captureSavedComparison, id), [openSource]);
  const openClipboard = useCallback((id) => openSource(captureClipboardComparison, id), [openSource]);
  const openWorkspace = useCallback(async (capture) => {
    const revision = ++request.current;
    const isCurrent = () => request.current === revision;
    let snapshot;
    try { snapshot = await capture(isCurrent); }
    catch (error) { if (!isCurrent()) return null; throw error; }
    if (!snapshot || !isCurrent()) return null;
    return commit(snapshot);
  }, [commit]);
  const setMode = useCallback((next) => setModeState(next === 'inline' ? 'inline' : 'side-by-side'), []);
  const toggleMode = useCallback(() => setModeState((value) => value === 'inline' ? 'side-by-side' : 'inline'), []);
  useEffect(() => {
    if (previousSession.current !== session) { previousSession.current = session; close(); }
    const unsubscribeBeforeRemove = session.subscribeBeforeRemove((id) => {
      // Clear the authoritative comparison state before the source is disposed.
      // The displayed comparison models contain independent text snapshots.
      if (comparisonUsesDocument(current.current, id)) {
        const lifetime = contributions('comparisonLifetimes')[0];
        const next = lifetime?.beforeSourceRemoved?.(current.current, session.entries.get(id), id);
        if (next) { current.current = next; setComparison(next); } else close();
      }
    });
    const unsubscribe = session.subscribe(() => {
      if (current.current && !current.current.detached && !comparisonSourcesAvailable(session, current.current)) close();
    });
    return () => { unsubscribeBeforeRemove(); unsubscribe(); request.current += 1; current.current = null; };
  }, [session, close]);
  return { comparison, mode, open, openGroups, openSaved, openClipboard, openWorkspace, close, restore, updateSnapshot, setMode, toggleMode, registerCommands, handleCommand };
}
