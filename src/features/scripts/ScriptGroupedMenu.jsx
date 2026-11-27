import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { scriptPluginGroups } from './scriptPluginGroups.js';
import { scriptPluginName, scriptPluginSummary } from './scriptPluginPresentation.js';
import { ScriptCategoryIcon, ScriptPluginBadge } from './ScriptPluginBadge.jsx';
import './scriptGroupedMenu.css';

const GAP = 4;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

// Fixed main ScriptPluginGroupedMenuContent (ScriptPanelView and the batch
// sidebar): "My Scripts" and each built-in category are submenus, so the menu
// first shows only the categories. Disabled scripts keep the "(Disabled)" label
// and can be refused for selection, as in the batch sidebar.
export function ScriptGroupedMenu({ plugins, selectedId, disabled = false, disableDisabledScripts = false, ariaLabel,
  className = '', title, children, onSelect }) {
  const trigger = useRef(null), menu = useRef(null), submenu = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const [placement, setPlacement] = useState(null);
  const groups = scriptPluginGroups(plugins ?? []);
  const activeGroup = groups.find(group => group.id === active) ?? null;

  const close = (focusTrigger = false) => {
    setOpen(false); setActive(null); setPlacement(null);
    if (focusTrigger) trigger.current?.focus();
  };
  useEffect(() => { if (disabled && open) close(); }, [disabled, open]);
  useEffect(() => {
    if (!open) return undefined;
    const owner = trigger.current.ownerDocument, view = owner.defaultView;
    const outside = event => {
      if (![trigger, menu, submenu].some(ref => ref.current?.contains(event.target))) close();
    };
    const dismiss = () => close();
    owner.addEventListener('pointerdown', outside);
    view.addEventListener('blur', dismiss); view.addEventListener('resize', dismiss);
    return () => {
      owner.removeEventListener('pointerdown', outside);
      view.removeEventListener('blur', dismiss); view.removeEventListener('resize', dismiss);
    };
  }, [open]);

  // Fixed coordinates keep both panels clear of scrolling or clipped parents.
  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    const view = trigger.current.ownerDocument.defaultView;
    const anchor = trigger.current.getBoundingClientRect(), panel = menu.current.getBoundingClientRect();
    const below = view.innerHeight - anchor.bottom - GAP;
    const top = below >= panel.height || below >= anchor.top ? anchor.bottom + GAP : Math.max(GAP, anchor.top - GAP - panel.height);
    const left = clamp(anchor.left, GAP, view.innerWidth - panel.width - GAP);
    let child = null;
    if (activeGroup && submenu.current) {
      const row = menu.current.querySelector(`[data-group="${activeGroup.id}"]`)?.getBoundingClientRect();
      const box = submenu.current.getBoundingClientRect();
      if (row) {
        const right = left + panel.width + 2;
        child = { left: right + box.width <= view.innerWidth - GAP ? right : Math.max(GAP, left - box.width - 2),
          top: clamp(row.top - 5 + (top - panel.top), GAP, view.innerHeight - box.height - GAP) };
      }
    }
    setPlacement(previous => previous && previous.left === left && previous.top === top
      && previous.child?.left === child?.left && previous.child?.top === child?.top ? previous : { left, top, child });
  }, [open, active, groups.length]);

  const focusIn = (ref, index) => {
    const items = [...(ref.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') ?? [])];
    items.at(index === 'last' ? -1 : index)?.focus();
  };
  const openMenu = () => {
    if (disabled) return;
    setOpen(true);
    const current = groups.find(group => group.plugins.some(plugin => plugin.id === selectedId));
    setActive(null);
    requestAnimationFrame(() => {
      const row = current && menu.current?.querySelector(`[data-group="${current.id}"]`);
      if (row) row.focus(); else focusIn(menu, 0);
    });
  };
  const openGroup = (id, focusFirst = false) => {
    setActive(id);
    if (focusFirst) requestAnimationFrame(() => focusIn(submenu, 0));
  };
  const cycle = (event, ref) => {
    const items = [...ref.current.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    if (!items.length) return;
    const index = items.indexOf(event.currentTarget.ownerDocument.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : index < 0 ? 0 : (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    event.preventDefault(); items[next].focus();
  };
  const choose = plugin => {
    if (disableDisabledScripts && plugin.isEnabled === false) return;
    close(true);
    if (plugin.id !== selectedId) onSelect(plugin.id);
  };
  const label = plugin => plugin.isEnabled === false
    ? t('app.placeholder_disabled', { name: scriptPluginName(plugin, t) }) : scriptPluginName(plugin, t);

  const style = placement ? { left: placement.left, top: placement.top } : { visibility: 'hidden', left: 0, top: 0 };
  const owner = trigger.current?.ownerDocument;
  return <>
    <button ref={trigger} type="button" className={`script-grouped-trigger ${className}`} disabled={disabled}
      aria-label={ariaLabel} title={title} aria-haspopup="menu" aria-expanded={open}
      onClick={() => open ? close() : openMenu()}
      onKeyDown={event => {
        if (['ArrowDown', 'Enter', ' '].includes(event.key) && !open) { event.preventDefault(); openMenu(); }
      }}>
      {children}<ChevronDown size={10} aria-hidden="true" />
    </button>
    {open && owner && createPortal(<>
      <div ref={menu} className="script-grouped-menu" role="menu" aria-label={ariaLabel} style={style}
        onKeyDown={event => {
          if (event.nativeEvent?.isComposing) return;
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) cycle(event, menu);
          else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
          else if (['ArrowRight', 'Enter', ' '].includes(event.key)) {
            const id = event.target.closest('[data-group]')?.dataset.group;
            if (id) { event.preventDefault(); openGroup(id, true); }
          }
        }}>
        {groups.map(group => <button key={group.id} type="button" role="menuitem" aria-haspopup="menu"
          aria-expanded={active === group.id} data-group={group.id}
          className={`script-grouped-category${active === group.id ? ' is-active' : ''}`}
          onPointerEnter={() => openGroup(group.id)} onClick={() => openGroup(group.id, true)}>
          <ScriptCategoryIcon category={group.id} /><span className="script-grouped-title">{t(group.titleKey)}</span>
          <span className="script-grouped-count">{group.plugins.length}</span><ChevronRight size={11} aria-hidden="true" />
        </button>)}
      </div>
      {activeGroup && <div ref={submenu} className="script-grouped-menu script-grouped-submenu" role="menu"
        aria-label={t(activeGroup.titleKey)}
        style={placement?.child ? placement.child : { visibility: 'hidden', left: 0, top: 0 }}
        onKeyDown={event => {
          if (event.nativeEvent?.isComposing) return;
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) cycle(event, submenu);
          else if (event.key === 'Escape' || event.key === 'ArrowLeft') {
            event.preventDefault(); event.stopPropagation();
            const id = activeGroup.id; setActive(null);
            menu.current?.querySelector(`[data-group="${id}"]`)?.focus();
          }
        }}>
        {activeGroup.plugins.map(plugin => <button key={plugin.id} type="button" role="menuitemradio"
          aria-checked={plugin.id === selectedId} title={scriptPluginSummary(plugin, t)}
          disabled={disableDisabledScripts && plugin.isEnabled === false}
          className={`script-grouped-item${plugin.id === selectedId ? ' is-selected' : ''}`} onClick={() => choose(plugin)}>
          <ScriptPluginBadge plugin={plugin} size={16} /><span className="script-grouped-title">{label(plugin)}</span>
          {plugin.id === selectedId && <Check size={12} aria-hidden="true" />}
        </button>)}
      </div>}
    </>, owner.body)}
  </>;
}
