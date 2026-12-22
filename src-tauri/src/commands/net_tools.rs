//! Sending requests for the API client (see `crate::http_client`).

use crate::error::{AppError, AppResult};
use crate::http_client::{self, HttpRequest, HttpResponse};

#[tauri::command]
pub async fn http_send(request: HttpRequest) -> AppResult<HttpResponse> {
    tauri::async_runtime::spawn_blocking(move || http_client::send(request)).await.map_err(|e| AppError::Internal(e.to_string()))?
}
