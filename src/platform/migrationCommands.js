export function migrationCommands(native) {
  return {
    pickMacImportSource: request => native('pick_mac_import_source', { request }),
    writeMacImportBackup: record => native('write_mac_import_backup', { request: { record } }),
    readMacImportBackup: () => native('read_mac_import_backup'),
    finishMacImportUndo: id => native('finish_mac_import_undo', { request: { id } }),
  };
}
