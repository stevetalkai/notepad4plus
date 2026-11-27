// Active UUID leases protect preparation, comparison, restoration and deletion.
// A store's held identity also prevents a spelling/case alias bypassing a lease.
use super::paths::Identity;
use crate::files::FileError;
use std::sync::{Mutex, OnceLock};

type ActiveKeys = Vec<(Identity, String)>;
fn registry() -> &'static Mutex<ActiveKeys> {
    static ACTIVE: OnceLock<Mutex<ActiveKeys>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(vec![]))
}

pub struct ActiveRunGuard {
    identity: Identity,
    id: String,
}

impl ActiveRunGuard {
    pub fn acquire(identity: Identity, id: &str) -> Result<Self, FileError> {
        let mut keys = registry().lock().map_err(|_| busy())?;
        if keys.iter().any(|key| key.0 == identity && key.1 == id) {
            return Err(busy());
        }
        keys.push((identity, id.to_owned()));
        Ok(Self {
            identity,
            id: id.to_owned(),
        })
    }
}

pub(super) fn is_active(identity: Identity, id: &str) -> Result<bool, FileError> {
    let keys = registry().lock().map_err(|_| busy())?;
    Ok(keys.iter().any(|key| key.0 == identity && key.1 == id))
}

impl Drop for ActiveRunGuard {
    fn drop(&mut self) {
        // A poisoned mutex retains protection rather than exposing an active run.
        if let Ok(mut keys) = registry().lock() {
            keys.retain(|key| key.0 != self.identity || key.1 != self.id);
        }
    }
}

pub(super) fn busy() -> FileError {
    FileError::new("workspaceReplaceBusy", "replace run is active")
}
