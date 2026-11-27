import { useEffect, useRef } from 'react';
import { nodeLineage } from './core/columns.js';
import { JSONSearchScope } from './core/search.js';

export function JSONSearchToolbar({ document, viewRoot, search, localization, actions, disabled, toolbarContent = null }) {
  const input = useRef(null);
  useEffect(() => {
    if (!search.open || disabled) return;
    const frame = requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
    return () => cancelAnimationFrame(frame);
  }, [search.open, disabled]);
  return <header className="json-explorer-toolbar">
    {toolbarContent}
    <div className={`json-explorer-search${search.open ? ' is-searching' : ' is-address'}`}
      onClick={event => { if (!disabled && !search.open && !event.target.closest?.('button')) void actions.beginSearch(); }}>
      <button type="button" className="json-explorer-search-trigger" disabled={disabled || (!search.open && search.busy)}
        aria-label={localization.searchPlaceholder} title={localization.searchPlaceholder}
        onClick={() => { void actions.beginSearch(); }}><span aria-hidden="true">⌕</span></button>
      {search.open ? <input ref={input} type="search" value={search.query} disabled={disabled}
        onChange={event => { void actions.setSearchQuery(event.target.value); }}
        onKeyDown={event => {
          if (event.isComposing || event.key !== 'Escape') return;
          event.preventDefault(); event.stopPropagation(); actions.closeSearch();
        }} placeholder={localization.searchPlaceholder} aria-label={localization.searchPlaceholder} />
        : <nav className="json-explorer-breadcrumbs" aria-label={localization.path}>
          {nodeLineage(document, viewRoot).map((item, index) => <span key={item.id}>
            {index > 0 && <span className="json-explorer-breadcrumb-separator" aria-hidden="true">›</span>}
            <button type="button" disabled={disabled} className={item === viewRoot ? 'is-view-root' : undefined}
              aria-current={item === viewRoot ? 'location' : undefined}
              onClick={() => actions.navigateToPathSegment(item)}>{item.path.length ? String(item.key) : '$'}</button>
          </span>)}
        </nav>}
    </div>
    {search.open && <select className="json-explorer-search-scope" value={search.scope} disabled={disabled}
      onChange={event => { void actions.setSearchScope(event.target.value); }} aria-label={localization.searchPlaceholder}>
      <option value={JSONSearchScope.all}>{localization.searchScopeAll}</option>
      <option value={JSONSearchScope.key}>{localization.searchScopeKey}</option>
      <option value={JSONSearchScope.path}>{localization.searchScopePath}</option>
      <option value={JSONSearchScope.value}>{localization.searchScopeValue}</option>
    </select>}
  </header>;
}
