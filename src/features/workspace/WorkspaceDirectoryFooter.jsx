import { LoaderCircle, RotateCw, ChevronDown, FolderOpen } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function WorkspaceDirectoryFooter({ row, selected, disabled, onActivate, style }) {
  const interactive = row.kind === 'more' || row.kind === 'error';
  const label = t(row.kind === 'more' ? 'app.folder_tree_load_more' : row.kind === 'error'
    ? 'app.folder_tree_retry' : row.kind === 'loading' ? 'app.workspace_loading' : 'app.workspace_empty_folder');
  const Icon = row.kind === 'more' ? ChevronDown : row.kind === 'error' ? RotateCw : row.kind === 'loading' ? LoaderCircle : FolderOpen;
  const common = { id: `workspace-row-${row.id}`, role: 'treeitem', 'aria-level': row.depth + 1,
    'aria-selected': selected, 'aria-disabled': !interactive || disabled,
    title: row.error ? errorMessage(row.error) : undefined,
    className: `workspace-tree-row workspace-directory-footer${selected ? ' is-selected' : ''}${row.kind === 'error' ? ' is-error' : ''}`,
    style: { ...style, paddingLeft: row.depth * 16 + 16 } };
  return interactive ? <button {...common} tabIndex={-1} disabled={disabled} onClick={() => onActivate(row)}>
    <Icon size={12} /><span>{label}</span>
  </button> : <div {...common}><Icon size={12} className={row.kind === 'loading' ? 'workspace-spinning' : ''} /><span>{label}</span></div>;
}
