//! AI service (R13), from fixed main Core/AI/AIProvider.swift and
//! AIProviderConfiguration.swift: OpenAI-compatible and Anthropic requests,
//! settings, the API key in the system credential store, error kinds.
mod catalog;
mod client;
pub mod commands;
mod errors;
mod protocol;
pub(crate) mod settings;
#[cfg(test)]
mod tests;

pub use commands::AiState;
