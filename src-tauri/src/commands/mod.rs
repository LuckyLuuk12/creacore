//! Tauri command handlers.
//!
//! Handlers are intentionally thin: they translate IPC arguments, delegate to
//! domain modules and move blocking work off the main thread.

pub mod accounts;
pub mod app;
pub mod assistant;
pub mod images;
pub mod convert;
pub mod extensions;
pub mod file_types;
pub mod node;
pub mod open_dialog;
pub mod kernel;
pub mod mobile_update;
pub mod net;
pub mod net_tools;
pub mod places;
pub mod preview;
pub mod spotify;
pub mod thumbnails;
pub mod video;
pub mod discord;
pub mod external_files;
pub mod files;
pub mod history;
pub mod git;
pub mod project;
pub mod search;
pub mod storage;
pub mod terminal;
