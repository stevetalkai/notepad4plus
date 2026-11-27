import { t } from '../../i18n/zh-Hans.js';

export async function handleDiskAction(session, id, documentId, show) {
  if (id === 'ignore-disk') { session.ignoreDiskChange(documentId); return; }
  const entry = session.entries.get(documentId);
  if (!entry?.metadata.path) throw { code: 'fileRequired' };
  const revision = entry.metadata.revision;
  const path = entry.metadata.path;
  const version = entry.metadata.version;
  let preview;
  if (id === 'compare-disk') {
    preview = await session.readDiskPreview(documentId, { includeCurrentText: true });
    const choice = await show({ type: 'disk-comparison', preview });
    if (choice !== 'reload') return;
  }
  if (entry.metadata.dirty) {
    const approved = await show({ type: 'confirm', title: t('app.reload_disk'),
      message: t('app.reload_disk_confirmation', { name: entry.metadata.name }) });
    if (approved !== 'ok') return;
  }
  if (session.entries.get(documentId) !== entry || entry.metadata.revision !== revision
    || entry.metadata.path !== path || entry.metadata.version !== version) throw { code: 'documentChanged' };
  if (preview) await session.applyDiskPreview(preview);
  else await session.reloadDiskDocument(documentId, { expectedRevision: revision });
}
