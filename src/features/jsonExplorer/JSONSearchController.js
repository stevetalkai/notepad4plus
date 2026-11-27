import { JSONSearchScope, searchJSONNodes } from './core/search.js';
import { nodeIsWithin, viewRootForNode } from './core/columns.js';
import { formatJSONPath } from './core/document.js';

export const initialJSONSearchState = () => ({ open: false, query: '', scope: JSONSearchScope.all,
  results: [], busy: false, viewRootPathKey: null });

export function resolveJSONViewRoot(document, selectedId, pathKey) {
  const root = document?.nodesByPath.get(pathKey) ?? document?.root;
  return nodeIsWithin(document, document?.nodesById.get(selectedId), root) ? root : document?.root;
}

export class JSONSearchController {
  constructor(owner, searchNodes = searchJSONNodes) { this.owner = owner; this.searchNodes = searchNodes; this.ticket = 0; }
  state = () => this.owner.snapshot.search;
  publish = patch => this.owner.publish({ search: { ...this.state(), ...patch } });
  current = (ticket, context, document) => ticket === this.ticket && this.owner.validParsed()
    && this.owner.parsedContext === context && this.owner.snapshot.document === document;
  viewRoot = () => resolveJSONViewRoot(this.owner.snapshot.document, this.owner.snapshot.selectedId, this.state().viewRootPathKey);
  invalidate = (reset = false) => {
    this.ticket++; this.lastDocument = null;
    this.owner.publish({ search: reset ? initialJSONSearchState() : { ...this.state(), results: [], busy: false } });
  };
  reconcile = () => {
    if (!this.owner.validParsed()) return;
    const document = this.owner.snapshot.document;
    if (this.state().viewRootPathKey && !nodeIsWithin(document, this.owner.node(), document.nodesByPath.get(this.state().viewRootPathKey))) {
      this.publish({ viewRootPathKey: null });
    }
    if (this.lastDocument === document) return;
    this.lastDocument = document;
    if (this.state().open) void this.compute();
  };
  begin = async () => {
    if (!this.owner.validParsed() || this.state().busy) return false;
    const ticket = ++this.ticket, context = this.owner.parsedContext, document = this.owner.snapshot.document;
    this.publish({ busy: true });
    const query = formatJSONPath(this.viewRoot().path), scope = this.state().scope;
    const results = this.searchNodes(document, query, scope);
    if (!this.current(ticket, context, document)) return false;
    this.publish({ open: true, query, results, busy: false }); return true;
  };
  compute = async () => {
    if (!this.owner.validParsed() || !this.state().open) return false;
    const ticket = ++this.ticket, context = this.owner.parsedContext, document = this.owner.snapshot.document;
    const { query, scope } = this.state();
    this.publish({ results: [], busy: !!query.trim() });
    if (!query.trim()) return true;
    const results = this.searchNodes(document, query, scope);
    if (!this.current(ticket, context, document)) return false;
    this.publish({ results, busy: false }); return true;
  };
  setQuery = query => {
    if (!this.owner.validParsed() || !this.state().open) return false;
    this.publish({ query: String(query ?? '') }); return this.compute();
  };
  setScope = scope => {
    if (!Object.values(JSONSearchScope).includes(scope) || !this.owner.validParsed() || !this.state().open) return false;
    this.publish({ scope }); return this.compute();
  };
  close = () => { this.ticket++; this.publish({ open: false, results: [], busy: false }); };
  selectResult = target => {
    const node = this.owner.node(target?.node ?? target), document = this.owner.snapshot.document;
    if (!node || !this.state().open || !this.state().results.some(result => result.node === node)) return false;
    this.ticket++;
    this.publish({ query: formatJSONPath(node.path), open: false, results: [], busy: false,
      viewRootPathKey: viewRootForNode(document, node).pathKey });
    return this.owner.selectNode(node);
  };
  navigate = target => {
    const node = this.owner.node(target); if (!node) return false;
    this.ticket++;
    this.publish({ query: formatJSONPath(node.path), open: false, results: [], busy: false, viewRootPathKey: node.pathKey });
    return this.owner.selectNode(node);
  };
}
