use super::{
    paths::Node,
    search_matcher::{MatchPage, SearchMatcher},
    search_models::{SearchRequest, PAGE_SIZE},
    search_read::{read_search_file, MAX_SEARCH_BYTES},
    search_scope::SearchScope,
};
use crate::files::FileError;
use std::sync::{atomic::AtomicBool, mpsc};

pub(super) struct SearchJob {
    pub node: Node,
    pub after_line: usize,
}
pub(super) struct CompletedFile {
    pub job: SearchJob,
    pub result: Result<MatchPage, FileError>,
}

pub(super) struct SearchWorker {
    matchers: Vec<SearchMatcher>,
}

impl SearchWorker {
    pub fn new(request: &SearchRequest) -> Result<Self, FileError> {
        Ok(Self {
            matchers: (0..4)
                .map(|_| SearchMatcher::new(request))
                .collect::<Result<_, _>>()?,
        })
    }

    pub fn run_batch(
        &mut self,
        scope: &SearchScope,
        jobs: Vec<SearchJob>,
        cancel: &AtomicBool,
        mut accept: impl FnMut(CompletedFile),
    ) -> Result<(), FileError> {
        std::thread::scope(|threads| {
            let (tx, rx) = mpsc::channel();
            let mut handles = Vec::new();
            for (matcher, job) in self.matchers.iter_mut().zip(jobs) {
                let tx = tx.clone();
                handles.push(threads.spawn(move || {
                    let result = read_search_file(scope, &job.node, cancel).and_then(|text| {
                        debug_assert!(text.size_bytes <= MAX_SEARCH_BYTES);
                        matcher.rows(&text.text, job.after_line, PAGE_SIZE, cancel)
                    });
                    let _ = tx.send(CompletedFile { job, result });
                }));
            }
            drop(tx);
            for complete in rx {
                accept(complete);
            }
            for handle in handles {
                if handle.join().is_err() {
                    return Err(FileError::new("state", "folder search worker failed"));
                }
            }
            Ok(())
        })
    }
}
