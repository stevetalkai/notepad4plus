// Three steps — choose, preview, apply — plus undo of the latest import.
// Reading never writes; applying first records the undo data natively.
import { buildImportPlan } from './macImportPlan.js';
import { applyImport, undoImport } from './macImportApply.js';
import { errorMessage } from '../../i18n/zh-Hans.js';

const initial = Object.freeze({ open: false, step: 'choose', busy: false, lastImport: null, plan: null,
  results: null, undoResults: null, error: null });

export class MacImportController {
  constructor({ platform, targets, translate, getLocale, show, uuid }) {
    Object.assign(this, { platform, targets, translate, getLocale, show, uuid });
    this.snapshot = initial;
    this.listeners = new Set();
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  }
  async run(task) {
    if (this.snapshot.busy) return;
    this.publish({ busy: true, error: null });
    try { await task(); }
    catch (error) { this.publish({ error: errorMessage(error) }); }
    finally { this.publish({ busy: false }); }
  }

  open = async () => {
    if (this.snapshot.open) return;
    this.publish({ ...initial, open: true });
    await this.refreshLastImport();
  };
  close = () => { if (!this.snapshot.busy) this.publish(initial); };
  back = () => { if (!this.snapshot.busy) this.publish({ step: 'choose', plan: null, error: null }); };
  refreshLastImport = async () => {
    try {
      const backup = await this.platform.readMacImportBackup();
      this.publish({ lastImport: backup ? { id: backup.id, createdAt: backup.createdAt } : null });
    } catch { this.publish({ lastImport: null }); }
  };

  async currentState() {
    const { targets } = this;
    const [library, snapshotRetention, ai] = await Promise.all([
      targets.scripts.state(), targets.snapshots.get().catch(() => null), targets.ai.get().catch(() => null)]);
    return { library, snapshotRetention, ai, snippets: targets.snippets.list(), appearance: targets.appearance.get(),
      focus: targets.focus.get(), searchHistory: targets.searchHistory.get(),
      lists: targets.lists().map(list => ({ ...list, current: list.get() })),
      sqlPreview: targets.sqlPreview.get(), watermarkHidden: targets.watermark.get(), ...targets.drafts.state() };
  }

  pick = kind => this.run(async () => {
    this.publish({ step: 'reading' });
    try {
      const source = await this.platform.pickMacImportSource({ kind, locale: this.getLocale() });
      if (!source) { this.publish({ step: 'choose' }); return; }
      const plan = buildImportPlan({ source, current: await this.currentState(), t: this.translate, uuid: this.uuid });
      this.publish({ step: 'preview', plan });
    } catch (error) { this.publish({ step: 'choose' }); throw error; }
  });

  updatePlan(update) {
    const { plan } = this.snapshot;
    if (!plan || this.snapshot.busy || this.snapshot.step !== 'preview') return;
    this.publish({ plan: { ...plan, categories: plan.categories.map(update) } });
  }
  toggleCategory = id => this.updatePlan(category => {
    if (category.id !== id || !category.available) return category;
    const selected = !category.selected;
    return category.items ? { ...category, selected, items: category.items.map(item => ({ ...item, selected })) }
      : { ...category, selected };
  });
  toggleItem = itemId => this.updatePlan(category => {
    if (!category.items?.some(item => item.id === itemId)) return category;
    const items = category.items.map(item => item.id === itemId ? { ...item, selected: !item.selected } : item);
    return { ...category, items, selected: items.some(item => item.selected) };
  });

  apply = () => this.run(async () => {
    const { plan, step } = this.snapshot;
    if (step !== 'preview' || !plan) return;
    this.publish({ step: 'applying' });
    const outcome = await applyImport({ plan, targets: this.targets, platform: this.platform });
    if (outcome.backupError) {
      this.publish({ step: 'preview', error: this.translate('app.mac_import.backup_failed_placeholder', { detail: errorMessage(outcome.backupError) }) });
      return;
    }
    if (!outcome.ok) { this.publish({ step: 'preview' }); return; }
    this.publish({ step: 'result', results: outcome.results, lastImport: { id: outcome.backupId } });
  });

  undo = async () => {
    if (this.snapshot.busy) return;
    const answer = await this.show({ type: 'confirm', title: this.translate('app.mac_import.undo_confirm_title'),
      message: this.translate('app.mac_import.undo_confirm'), approveLabel: this.translate('app.mac_import.undo_action') });
    if (answer !== 'ok') return;
    await this.run(async () => {
      const backup = await this.platform.readMacImportBackup();
      if (!backup) throw { code: 'macImportNothingToUndo' };
      const undoResults = await undoImport({ backup, targets: this.targets, platform: this.platform });
      this.publish({ step: 'undone', undoResults, lastImport: null });
    });
  };
}
