use super::protocol::ProtocolResult;
use serde::{de::DeserializeOwned, Serialize};
use std::io::{self, Read, Write};

struct LimitedBuffer {
    bytes: Vec<u8>,
    limit: usize,
}

impl Write for LimitedBuffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.limit.saturating_sub(self.bytes.len()) {
            return Err(io::Error::other("XML protocol byte limit"));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(super) fn encode(
    value: &impl Serialize,
    limit: usize,
    too_large: &'static str,
) -> ProtocolResult<Vec<u8>> {
    let mut output = LimitedBuffer {
        bytes: Vec::new(),
        limit,
    };
    serde_json::to_writer(&mut output, value).map_err(|error| {
        if error.is_io() {
            too_large
        } else {
            "worker_protocol"
        }
    })?;
    Ok(output.bytes)
}

pub(super) fn write_frame(mut output: impl Write, bytes: &[u8]) -> ProtocolResult<()> {
    let length = u32::try_from(bytes.len()).map_err(|_| "worker_protocol")?;
    output
        .write_all(&length.to_be_bytes())
        .and_then(|()| output.write_all(bytes))
        .and_then(|()| output.flush())
        .map_err(|_| "worker_protocol")
}

pub(super) fn read_frame<T: DeserializeOwned>(
    mut input: impl Read,
    limit: usize,
    too_large: &'static str,
) -> ProtocolResult<T> {
    let mut length = [0; 4];
    input
        .read_exact(&mut length)
        .map_err(|_| "worker_protocol")?;
    let length = u32::from_be_bytes(length) as usize;
    if length > limit {
        return Err(too_large);
    }
    let mut bytes = vec![0; length];
    input
        .read_exact(&mut bytes)
        .map_err(|_| "worker_protocol")?;
    serde_json::from_slice(&bytes).map_err(|_| "worker_protocol")
}

pub(super) fn require_eof(mut input: impl Read) -> ProtocolResult<()> {
    let mut extra = [0];
    match input.read(&mut extra) {
        Ok(0) => Ok(()),
        _ => Err("worker_protocol"),
    }
}
