// R14: local import of data copied from the macOS edition (fixed main
// de52d6964f6fe4254d6d852ae4e07829a6ee6ac0). Native code only locates and
// parses the copied files read-only; the renderer plans the merge against the
// live stores, shows a preview and applies it. Before applying, the previous
// values are written to ImportBackups so the import can be undone.
mod backup;
pub mod commands;
mod drafts;
mod plist_prefs;
mod probe;
mod report;
mod scripts;

pub use backup::ImportBackups;

#[cfg(test)]
mod tests;
