use super::protocol::{ScriptError, ScriptRequest, ScriptResult, MAX_RESULT_BYTES};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::{Read, Write};

pub(super) const INIT_BYTES: usize = 4096;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Initialize {
    pub run_id: String,
    pub default_locale: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Execute {
    pub run_id: String,
    pub request: ScriptRequest,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum WorkerMessage {
    Ready {
        run_id: String,
    },
    Completed {
        run_id: String,
        result: Result<ScriptResult, ScriptError>,
    },
}

struct LimitedBuffer {
    bytes: Vec<u8>,
    limit: usize,
}

impl Write for LimitedBuffer {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        if data.len() > self.limit.saturating_sub(self.bytes.len()) {
            return Err(std::io::Error::other("script message exceeds byte limit"));
        }
        self.bytes.extend_from_slice(data);
        Ok(data.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub(super) fn encode(value: &impl Serialize, limit: usize) -> Result<Vec<u8>, ScriptError> {
    let mut buffer = LimitedBuffer {
        bytes: Vec::new(),
        limit,
    };
    serde_json::to_writer(&mut buffer, value).map_err(|_| {
        ScriptError::new("scriptMessageBytesExceeded", "脚本传输消息超过字节上限。")
    })?;
    Ok(buffer.bytes)
}

pub(super) fn write_frame(mut writer: impl Write, bytes: &[u8]) -> Result<(), ScriptError> {
    let length = u32::try_from(bytes.len()).map_err(|_| invalid_message())?;
    writer
        .write_all(&length.to_be_bytes())
        .map_err(|_| invalid_message())?;
    writer.write_all(bytes).map_err(|_| invalid_message())?;
    writer.flush().map_err(|_| invalid_message())
}

pub(super) fn read_frame<T: DeserializeOwned>(
    mut reader: impl Read,
    limit: usize,
) -> Result<T, ScriptError> {
    let mut length = [0; 4];
    reader
        .read_exact(&mut length)
        .map_err(|_| invalid_message())?;
    let length = u32::from_be_bytes(length) as usize;
    if length > limit {
        return Err(ScriptError::new(
            "scriptMessageBytesExceeded",
            "脚本传输消息超过字节上限。",
        ));
    }
    let mut bytes = vec![0; length];
    reader
        .read_exact(&mut bytes)
        .map_err(|_| invalid_message())?;
    serde_json::from_slice(&bytes).map_err(|_| invalid_message())
}

pub(super) fn require_eof(mut reader: impl Read) -> Result<(), ScriptError> {
    let mut byte = [0];
    match reader.read(&mut byte) {
        Ok(0) => Ok(()),
        _ => Err(invalid_message()),
    }
}

pub(super) fn bounded_error(error: ScriptError) -> ScriptError {
    // Neither script exceptions nor an untrusted worker may send unbounded errors.
    if error.code.len() > 128 || error.message.len() > 16 * 1024 {
        invalid_message()
    } else {
        error
    }
}

pub(super) fn response_bytes(message: &WorkerMessage) -> Result<Vec<u8>, ScriptError> {
    encode(message, MAX_RESULT_BYTES)
}

fn invalid_message() -> ScriptError {
    ScriptError::new("scriptTransport", "脚本子进程返回的消息不完整或格式错误。")
}

#[cfg(test)]
#[path = "transport_tests.rs"]
mod tests;
