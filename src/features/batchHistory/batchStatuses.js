// Per-file statuses of a batch script run, as its live results and saved
// report list them.
export const BATCH_STATUSES = Object.freeze(['dryRunPreview', 'transformed', 'analyzed', 'noChange', 'error', 'skipped', 'reverted']);

export const batchStatusKey = status => ({ dryRunPreview: 'app.batch_status_modified', transformed: 'app.batch_status_modified', analyzed: 'app.batch_status_analyzed',
  noChange: 'app.unchanged', error: 'app.batch_status_errors', skipped: 'app.batch_status_skipped', reverted: 'app.batch_status_reverted' })[status];
