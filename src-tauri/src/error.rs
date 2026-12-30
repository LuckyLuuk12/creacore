//! Application error type shared by all Tauri commands.
//!
//! Errors cross the IPC boundary as `{ kind, message }` so the frontend can
//! branch on `kind` without parsing human-readable text.

use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("invalid argument: {0}")]
    InvalidArgument(String),

    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),

    /// The same, with the file or folder it was about.
    #[error("{path}: {source}")]
    File { path: String, source: std::io::Error },

    /// What was asked for is not there.
    #[error("{0}")]
    NotFound(String),

    /// The person stopped it.
    #[error("cancelled")]
    Cancelled,

    /// Something could not be done; the message says why, often in the words of
    /// a program (git, FFmpeg), a server or another device.
    #[error("{0}")]
    Command(String),

    #[error("{0}")]
    Internal(String),
}

impl AppError {
    fn kind(&self) -> &'static str {
        match self {
            AppError::InvalidArgument(_) => "invalidArgument",
            AppError::Io(_) | AppError::File { .. } => "io",
            AppError::NotFound(_) => "notFound",
            AppError::Cancelled => "cancelled",
            AppError::Command(_) => "command",
            AppError::Internal(_) => "internal",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

/// Says which file or folder an error was about.
pub trait AtPath<T> {
    fn at(self, path: &std::path::Path) -> AppResult<T>;
}

impl<T> AtPath<T> for std::io::Result<T> {
    fn at(self, path: &std::path::Path) -> AppResult<T> {
        self.map_err(|source| AppError::File { path: path.display().to_string(), source })
    }
}
