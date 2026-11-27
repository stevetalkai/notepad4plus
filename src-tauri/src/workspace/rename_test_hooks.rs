use std::{cell::RefCell, path::Path};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Stage {
    BeforeMove,
    AfterMove,
    BetweenCaseMoves,
}

type Hook = Box<dyn FnOnce(&Path)>;
thread_local! { static HOOK: RefCell<Option<(Stage, Hook)>> = const { RefCell::new(None) }; }

pub(super) fn run(stage: Stage, path: &Path) {
    let hook = HOOK.with(|current| {
        let mut current = current.borrow_mut();
        if current
            .as_ref()
            .is_some_and(|(expected, _)| *expected == stage)
        {
            current.take().map(|(_, hook)| hook)
        } else {
            None
        }
    });
    if let Some(hook) = hook {
        hook(path);
    }
}

pub(super) fn with_hook<T>(
    stage: Stage,
    hook: impl FnOnce(&Path) + 'static,
    action: impl FnOnce() -> T,
) -> T {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            HOOK.with(|current| current.borrow_mut().take());
        }
    }
    HOOK.with(|current| {
        assert!(current.borrow().is_none());
        *current.borrow_mut() = Some((stage, Box::new(hook)));
    });
    let _reset = Reset;
    action()
}
