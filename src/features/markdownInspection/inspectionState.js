// Check order and statuses from fixed main WebApp/src/markdown/diagnostics.js.
export const INSPECTION_CHECK_IDS = Object.freeze([
  'structure', 'headings', 'links', 'images', 'tables', 'references', 'code', 'frontmatter', 'localResources',
]);

export const initialInspectionChecks = () => INSPECTION_CHECK_IDS.map(id => ({ id, status: 'pending', issues: [] }));
export const updateInspectionCheck = (checks, id, update) => checks.map(check => check.id === id ? { ...check, ...update } : check);
export const completedInspectionCount = checks => checks.filter(check => ['completed', 'skipped', 'failed'].includes(check.status)).length;
