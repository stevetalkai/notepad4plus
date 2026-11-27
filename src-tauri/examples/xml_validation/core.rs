//! Include the production core without the desktop command/state adapter.
//! This keeps the read-only child check independent of AppHandle initialization.
#[path = "../../src/xml_validation/engine/mod.rs"]
pub(crate) mod engine;
#[path = "../../src/xml_validation/process.rs"]
#[allow(dead_code)]
pub(crate) mod process;
#[path = "../../src/xml_validation/process_limits.rs"]
pub(crate) mod process_limits;
#[path = "../../src/xml_validation/protocol.rs"]
pub(crate) mod protocol;
#[path = "../../src/xml_validation/resources/mod.rs"]
pub(crate) mod resources;
#[path = "../../src/xml_validation/transport.rs"]
pub(crate) mod transport;
#[path = "../../src/xml_validation/worker.rs"]
mod worker;

pub use worker::worker_entry;
