use std::path::PathBuf;

use crate::accounts::{self, Account, HelperInfo, Provider, PublishOptions};
use crate::error::{AppError, AppResult};

async fn blocking<T: Send + 'static>(task: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(task).await.map_err(|e| AppError::Internal(e.to_string()))?
}

fn check_host(host: &str) -> AppResult<()> {
    let ok = !host.is_empty() && host.len() < 254 && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'));
    if ok { Ok(()) } else { Err(AppError::InvalidArgument(format!("invalid host {host}"))) }
}

#[tauri::command]
pub async fn account_helper() -> AppResult<HelperInfo> {
    blocking(|| Ok(accounts::helper_info())).await
}

#[tauri::command]
pub async fn account_sign_in(provider: Provider, host: String) -> AppResult<Account> {
    check_host(&host)?;
    blocking(move || accounts::sign_in(provider, &host)).await
}

#[tauri::command]
pub async fn account_sign_in_token(provider: Provider, host: String, username: String, token: String) -> AppResult<Account> {
    check_host(&host)?;
    blocking(move || accounts::sign_in_with_token(provider, &host, username.trim(), token.trim())).await
}

#[tauri::command]
pub async fn account_sign_out(host: String, username: String) -> AppResult<()> {
    check_host(&host)?;
    blocking(move || accounts::sign_out(&host, &username)).await
}

#[tauri::command]
pub async fn git_publish(root: String, options: PublishOptions) -> AppResult<String> {
    check_host(&options.host)?;
    blocking(move || accounts::publish(&PathBuf::from(root), &options)).await
}
