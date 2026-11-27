use std::{cell::RefCell, path::Path};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Stage {
    BeforeCreate,
    AfterCreate,
    AfterCopy,
    BeforeCommit,
}

type Hook = Box<dyn FnMut(Stage, &Path)>;
thread_local! { static HOOK: RefCell<Option<Hook>> = const { RefCell::new(None) }; }

pub(super) fn run(stage: Stage, path: &Path) {
    HOOK.with(|hook| {
        if let Some(callback) = hook.borrow_mut().as_mut() {
            callback(stage, path);
        }
    });
}

pub(super) fn with_hook<T>(
    hook: impl FnMut(Stage, &Path) + 'static,
    action: impl FnOnce() -> T,
) -> T {
    struct Reset(Option<Hook>);
    impl Drop for Reset {
        fn drop(&mut self) {
            HOOK.with(|hook| *hook.borrow_mut() = self.0.take());
        }
    }
    let previous = HOOK.with(|current| current.replace(Some(Box::new(hook))));
    let _reset = Reset(previous);
    action()
}
