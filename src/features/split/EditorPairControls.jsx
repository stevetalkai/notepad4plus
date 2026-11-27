import { ArrowLeftRight, ArrowUpDown, Columns2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';

export function EditorPairControls({ first, second, direction, split, busy, onAction }) {
  const controller = split.controller ?? split;
  const a = controller.documentForRole(['primary', 'secondary', 'tertiary', 'quaternary'][first - 1]);
  const b = controller.documentForRole(['primary', 'secondary', 'tertiary', 'quaternary'][second - 1]);
  const disabled = busy || !a || !b || a === b;
  const Swap = direction === 'rows' ? ArrowUpDown : ArrowLeftRight;
  const label = `${t('app.editor_group_number_placeholder', { group: first })} / ${t('app.editor_group_number_placeholder', { group: second })}`;
  return <div className="editor-pair-controls" onPointerDown={event => event.stopPropagation()}>
    <button disabled={disabled} title={`${t('app.compare')} · ${label}`} aria-label={`${t('app.compare')} · ${label}`}
      onClick={() => onAction('compare-groups', undefined, { first, second })}><Columns2 size={13} /></button>
    <button disabled={disabled} title={`${t('app.split_swap')} · ${label}`} aria-label={`${t('app.split_swap')} · ${label}`}
      onClick={() => onAction('swap-groups', undefined, { first, second })}><Swap size={13} /></button>
  </div>;
}
