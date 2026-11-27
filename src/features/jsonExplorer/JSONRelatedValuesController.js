import { inspectRelatedValues } from './core/relatedValues.js';

export class JSONRelatedValuesController {
  constructor(owner, inspect = inspectRelatedValues) { this.owner = owner; this.inspect = inspect; this.ticket = 0; }
  invalidate = () => {
    this.ticket++; this.lastNode = this.lastContext = null;
    this.owner.publish({ relatedValues: null, relatedBusy: false });
  };
  current = (ticket, context, node) => ticket === this.ticket && this.owner.validParsed()
    && this.owner.parsedContext === context && this.owner.node() === node;
  reconcile = () => {
    const node = this.owner.node(), context = this.owner.parsedContext;
    if (node === this.lastNode && context === this.lastContext) return;
    this.lastNode = node; this.lastContext = context;
    this.load();
  };
  load = () => {
    const node = this.owner.node(), context = this.owner.parsedContext;
    if (this.owner.snapshot.relatedBusy) return null;
    const ticket = ++this.ticket;
    const inspected = this.owner.validParsed() ? this.inspect(this.owner.snapshot.document, node) || null : null;
    if (!this.current(ticket, context, node)) return null;
    this.owner.publish({ relatedValues: inspected, relatedBusy: false });
    return inspected;
  };
  copy = async () => {
    const context = this.owner.parsedContext, node = this.owner.node(), epoch = this.owner.accessEpoch;
    const related = await this.load();
    if (!related || !this.owner.validParsed() || this.owner.parsedContext !== context || this.owner.node() !== node
      || epoch !== this.owner.accessEpoch) return false;
    return this.owner.writeCopiedText('related-values', related.copyValues.join('\n'), context,
      () => this.owner.validParsed() && this.owner.parsedContext === context && this.owner.node() === node
        && epoch === this.owner.accessEpoch);
  };
}
