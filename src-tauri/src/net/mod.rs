//! Device-to-device networking for sync (docs/decisions/0043): an encrypted,
//! mutually authenticated channel between paired CreaCore devices, and the
//! small set of file operations a paired device may run on the folders this
//! device shares. Off by default.

pub mod channel;
pub mod config;
pub mod fs_api;
pub mod identity;
pub mod live;
pub mod service;
pub mod transfer;
pub mod webrtc;

#[cfg(test)]
mod tests;

pub use service::NetService;
