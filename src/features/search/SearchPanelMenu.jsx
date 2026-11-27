import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

export function SearchPanelMenu({ label, title, Icon, items, selectedId, disabled, onSelect, className = '' }) {
  const id = useId(), ref = useRef(null), trigger = useRef(null), menu = useRef(null);
  const [open, setOpen] = useState(false);
  const close = (focus = false) => { setOpen(false); if (focus) trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const page = ref.current.ownerDocument;
    const outside = event => { if (!ref.current.contains(event.target)) close(); };
    const blur = event => { if (!ref.current.contains(event.target)) close(); };
    page.addEventListener('pointerdown', outside, true);
    page.addEventListener('focusin', blur);
    return () => { page.removeEventListener('pointerdown', outside, true); page.removeEventListener('focusin', blur); };
  }, [open]);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  useLayoutEffect(() => {
    if (!open) return;
    const buttons = [...menu.current.querySelectorAll('button')];
    (buttons.find(button => button.dataset.selected === 'true') ?? buttons[0])?.focus();
  }, [open]);
  return <div ref={ref} className={`search-panel-menu ${className}`}>
    <button ref={trigger} className="search-panel-menu-trigger" type="button" disabled={disabled}
      title={title} aria-label={title ?? label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(value => !value)} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
      }}>{Icon && <Icon size={12} aria-hidden="true" />}{label && <span>{label}</span>}
      {label && <ChevronsUpDown size={10} aria-hidden="true" />}
    </button>
    {open && <div ref={menu} id={id} className="search-panel-menu-popover" role="menu" aria-label={title ?? label}
      onKeyDown={event => {
        if (event.nativeEvent?.isComposing || event.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const buttons = [...menu.current.querySelectorAll('button')], index = buttons.indexOf(event.target);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>
      {items.map(item => <button key={item.id} type="button" role={selectedId === undefined ? 'menuitem' : 'menuitemradio'}
        aria-checked={selectedId === undefined ? undefined : selectedId === item.id} data-selected={selectedId === item.id}
        className={item.destructive ? 'is-destructive' : ''} onClick={() => { close(true); onSelect(item.id); }}>
        {selectedId === item.id ? <Check size={12} /> : item.Icon ? <item.Icon size={12} /> : <span className="search-panel-menu-icon" />}
        <span>{item.label}</span>
      </button>)}
    </div>}
  </div>;
}
