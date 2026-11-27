use super::paths::{same_stamp, FileSnapshot};
use std::io::{self, Read};

pub(super) struct ResourceReader {
    snapshot: FileSnapshot,
    url: String,
    bytes_read: u64,
    finished: bool,
    failed: bool,
}

impl ResourceReader {
    pub(super) fn new(snapshot: FileSnapshot, url: String) -> Self {
        Self {
            snapshot,
            url,
            bytes_read: 0,
            finished: false,
            failed: false,
        }
    }

    fn verify(&self) -> io::Result<()> {
        self.snapshot
            .verify(&self.url)
            .map_err(|error| io::Error::other(format!("XML resource {}", error.code)))
    }

    fn read_checked(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.verify()?;
        let stamp = self.snapshot.file.metadata()?;
        if !same_stamp(&self.snapshot.stamp, &stamp) {
            return Err(io::Error::other("XML resource changed"));
        }
        let count = self.snapshot.file.read(buffer)?;
        self.bytes_read = self
            .bytes_read
            .checked_add(count as u64)
            .ok_or_else(|| io::Error::other("XML resource length overflow"))?;
        if self.bytes_read > self.snapshot.stamp.len() {
            return Err(io::Error::other("XML resource changed"));
        }
        if count == 0 {
            self.verify()?;
            if self.bytes_read != self.snapshot.stamp.len() {
                return Err(io::Error::other("XML resource changed"));
            }
            self.finished = true;
        }
        Ok(count)
    }
}

impl Read for ResourceReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.failed {
            return Err(io::Error::other("XML resource read failed"));
        }
        if buffer.is_empty() {
            return Ok(0);
        }
        if self.finished {
            self.verify()?;
            return Ok(0);
        }
        let result = self.read_checked(buffer);
        if result.is_err() {
            self.failed = true;
        }
        result
    }
}
