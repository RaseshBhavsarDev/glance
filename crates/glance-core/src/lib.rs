//! Glance core: git, filesystem, search, watcher. No Tauri dependency.

pub mod bigfile;
pub mod definition;
pub mod edit;
pub mod fs;
pub mod git;
pub mod media;
#[cfg(unix)]
pub mod pty;
pub mod recent;
pub mod repo;
pub mod search;
pub mod settings;
pub mod types;
pub mod watcher;

pub use types::*;

pub type Result<T> = std::result::Result<T, String>;
