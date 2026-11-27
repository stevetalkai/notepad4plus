import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronsRight, ClipboardCopy, Columns2, Copy, FilePlus2, FileText, Flag, Folder, Pencil, Search, TextCursorInput, Trash2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './workspaceNodeMenu.css';
import { EditorGroupPicker } from '../split/EditorGroupPicker.jsx';

// Keep the relative order of migrated actions in main FileTreeView+Nodes.
export function WorkspaceNodeMenu({ target, baseline, onAction, onDismiss, onRename }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: target.x, top: target.y });
  useLayoutEffect(() => {
    const node = ref.current, rect = node.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(target.x, innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(target.y, innerHeight - rect.height - 8)) });
    node.querySelector('button')?.focus();
    const outside = event => { if (!node.contains(event.target)) onDismiss(false); };
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDismiss(); } };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape, true);
    const blur = () => onDismiss(false);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', blur); };
  }, []);
  const run = id => { onDismiss(); onAction(id, undefined, target.isDirectory
    ? { directoryId: target.nodeId } : { nodeId: target.nodeId }); };
  const runUtility = id => { onDismiss(); onAction(id, undefined, { nodeId: target.nodeId,
    target: { root: target.root, node: target.node, treeGeneration: target.treeGeneration } }); };
  // WebKit on macOS does not focus a clicked button: without keeping focus on
  // mouse down, the blur below would close the menu before the click arrives.
  return <div className="workspace-node-menu" ref={ref} role="menu" aria-label={t('app.workspace')} style={position}
    onMouseDown={event => event.preventDefault()}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onDismiss(false); }}
    onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const buttons = [...ref.current.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }}>
    {target.isDirectory && <><button role="menuitem" onClick={() => run('workspace-search-folder')}>
      <Search size={13} /><span>{t('app.folder_search_here')}</span></button><div role="separator" /></>}
    {!target.isDirectory && <><button role="menuitem" onClick={() => run('workspace-file')}>
      <FileText size={13} /><span>{t('app.open_in_editor')}</span></button><div role="separator" /></>}
    {!target.isDirectory && <details><summary>{t('app.open_in_editor_group')}</summary><EditorGroupPicker onSelect={group => {
      onDismiss(); onAction('workspace-file-group', undefined, { nodeId: target.nodeId, group });
    }} /></details>}
    <button role="menuitem" onClick={onRename}><Pencil size={13} /><span>{t('app.rename')}</span></button>
    <div role="separator" />
    <button role="menuitem" onClick={() => runUtility('workspace-show-node')}><Folder size={13} /><span>{t('app.reveal_in_file_manager')}</span></button>
    <div role="separator" />
    <button role="menuitem" onClick={() => runUtility('workspace-copy-path')}><ClipboardCopy size={13} /><span>{t('app.copy_file_path')}</span></button>
    <button role="menuitem" onClick={() => runUtility('workspace-copy-name')}><TextCursorInput size={13} /><span>{t('app.copy_file_name')}</span></button>
    {target.isDirectory ? <><div role="separator" /><button role="menuitem" onClick={() => run('workspace-create-file')}>
      <FilePlus2 size={13} /><span>{t('app.new_file_here')}</span>
    </button></> : <>
      <button role="menuitem" onClick={() => run('workspace-duplicate-file')}><Copy size={13} /><span>{t('app.duplicate_file')}</span></button>
      <div role="separator" />
      <button role="menuitem" onClick={() => run('workspace-compare-mark')}><Flag size={13} /><span>{t('app.compare_mark_as_baseline')}</span></button>
      {baseline && baseline.nodeId !== target.nodeId && <button role="menuitem" onClick={() => run('workspace-compare')}>
        <Columns2 size={13} /><span>{t('app.compare_with_baseline_placeholder', { name: baseline.name })}</span>
      </button>}
    </>}
    {target.isDirectory && <><div role="separator" /><button role="menuitem" onClick={() => runUtility('workspace-collapse-directory')}>
      <ChevronsRight size={13} /><span>{t('app.collapse_all')}</span></button></>}
    <div role="separator" />
    <button role="menuitem" className="workspace-trash-action" onClick={() => {
      onDismiss();
      onAction('workspace-trash', undefined, { nodeId: target.nodeId,
        target: { root: target.root, node: target.node, treeGeneration: target.treeGeneration } });
    }}><Trash2 size={13} /><span>{t('app.move_to_trash')}</span></button>
  </div>;
}
