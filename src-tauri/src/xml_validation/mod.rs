//! XML validation runs in a dedicated child before the desktop UI initializes.
mod access;
pub(crate) mod commands;
pub(crate) mod engine;
mod models;
pub(crate) mod process;
pub(crate) mod process_limits;
pub(crate) mod protocol;
pub(crate) mod resources;
pub mod rule_choice;
mod runs;
mod sessions;
mod state;
mod store;
pub(crate) mod transport;
mod worker;

pub use state::XmlValidationState;
pub use worker::worker_entry;
