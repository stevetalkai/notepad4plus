import { t } from '../../i18n/zh-Hans.js';
export function workspaceStatusNotice({ extensionStatus, search, scripts, workspaceFiles, workspaceComparison }) {
  if (extensionStatus) return typeof extensionStatus === 'string' ? extensionStatus : t(extensionStatus.localizationKey, extensionStatus.params);
  const notice = search.snapshot.notice ?? scripts.share.notice ?? scripts.packages.notice ?? scripts.demo.snapshot.notice;
  if (notice) return t(notice.localizationKey, notice.params);
  return workspaceFiles.notice ?? (workspaceComparison.status ? t('app.compare_baseline_marked_placeholder', { name: workspaceComparison.status.name }) : null);
}
