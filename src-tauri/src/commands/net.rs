//! Commands for the Sync module's own UI (docs/decisions/0043). Only this
//! app's windows reach these; other devices reach `net::service` requests.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::net::service::{Answer, InviteInfo, NetStatus, SendResult};
use crate::net::NetService;
use crate::util::blocking;

#[tauri::command]
pub fn net_status(net: State<'_, NetService>) -> NetStatus {
    net.status()
}

#[tauri::command]
pub async fn net_set_enabled(net: State<'_, NetService>, enabled: bool) -> AppResult<()> {
    net.set_enabled(enabled).await
}

#[tauri::command]
pub async fn net_set_device_name(net: State<'_, NetService>, name: String) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.set_device_name(&name)).await
}

#[tauri::command]
pub async fn net_add_share(net: State<'_, NetService>, name: String, path: String) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.add_share(&name, &path)).await
}

#[tauri::command]
pub async fn net_remove_share(net: State<'_, NetService>, name: String) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.remove_share(&name)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteWithQr {
    #[serde(flatten)]
    invite: InviteInfo,
    /// The code as a QR code (SVG markup made here, from the code only).
    qr_svg: String,
}

#[tauri::command]
pub fn net_create_invite(net: State<'_, NetService>) -> AppResult<InviteWithQr> {
    let invite = net.create_invite()?;
    let qr = qrcode::QrCode::with_error_correction_level(invite.code.as_bytes(), qrcode::EcLevel::M)
        .map_err(|e| AppError::Internal(format!("cannot make the QR code: {e}")))?;
    let qr_svg = qr
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .quiet_zone(true)
        .dark_color(qrcode::render::svg::Color("#000000"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .build();
    Ok(InviteWithQr { invite, qr_svg })
}

#[tauri::command]
pub fn net_cancel_invite(net: State<'_, NetService>) {
    net.cancel_invite();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteSummary {
    device_id: String,
    device_name: String,
}

/// Who a pairing code is from, to show before pairing.
#[tauri::command]
pub fn net_inspect_invite(code: String) -> AppResult<InviteSummary> {
    let (device_id, device_name) = NetService::inspect_invite(&code)?;
    Ok(InviteSummary { device_id, device_name })
}

#[tauri::command]
pub async fn net_pair(net: State<'_, NetService>, code: String, allow_read: bool, allow_write: bool) -> AppResult<String> {
    net.pair(&code, allow_read, allow_write).await
}

#[tauri::command]
pub fn net_answer(net: State<'_, NetService>, prompt: u64, answer: Answer) {
    net.answer(prompt, answer);
}

#[tauri::command]
pub async fn net_set_peer_access(net: State<'_, NetService>, id: String, allow_read: bool, allow_write: bool) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.set_peer_access(&id, allow_read, allow_write)).await
}

#[tauri::command]
pub async fn net_forget_peer(net: State<'_, NetService>, id: String) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.forget_peer(&id)).await
}

#[tauri::command]
pub async fn net_connect(net: State<'_, NetService>, id: String) -> AppResult<()> {
    net.connect(&id).await
}

#[tauri::command]
pub fn net_disconnect(net: State<'_, NetService>, id: String) {
    net.disconnect(&id);
}

/// A file request (`fs.*`) or access request to a connected device.
#[tauri::command]
pub async fn net_remote(net: State<'_, NetService>, id: String, method: String, params: Value) -> AppResult<Value> {
    if !(method.starts_with("fs.") || method == "access.request") {
        return Err(AppError::InvalidArgument(format!("unknown request: {method}")));
    }
    net.call(&id, &method, params).await
}

/// Sends files to a connected device once its user agrees. `transfer` names
/// this send in `net://transfer` events and `net_cancel_send`.
#[tauri::command]
pub async fn net_send_files(net: State<'_, NetService>, id: String, paths: Vec<String>, backup: bool, transfer: u64) -> AppResult<SendResult> {
    let paths: Vec<std::path::PathBuf> = paths.into_iter().map(Into::into).collect();
    net.send_files(&id, &paths, backup, transfer).await
}

#[tauri::command]
pub fn net_cancel_send(net: State<'_, NetService>, transfer: u64) {
    net.cancel_send(transfer);
}

#[tauri::command]
pub async fn net_send_clipboard(net: State<'_, NetService>, text: String) -> AppResult<()> {
    net.send_clipboard(text).await;
    Ok(())
}

#[tauri::command]
pub async fn net_set_peer_options(net: State<'_, NetService>, id: String, clipboard: bool, allow_backup: bool) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.set_peer_options(&id, clipboard, allow_backup)).await
}

/// Where received files go; null for the Downloads folder.
#[tauri::command]
pub async fn net_set_receive_folder(net: State<'_, NetService>, path: Option<String>) -> AppResult<()> {
    let net = net.inner().clone();
    blocking(move || net.set_receive_folder(path)).await
}

/// Starts listening and reconnecting when sync was left on. The Sync module
/// calls this when it loads, so a disabled module means no networking at all.
#[tauri::command]
pub async fn net_start(net: State<'_, NetService>) -> AppResult<()> {
    net.start().await
}

/// Closes everything without changing whether sync is on (the module unloads).
#[tauri::command]
pub fn net_stop(net: State<'_, NetService>) {
    net.stop();
}

/// A file request of a guest of a Live Share session (docs/decisions/0073).
/// The page knows who may change what; `net::live` keeps it in the folder.
#[tauri::command]
pub async fn live_files(net: State<'_, NetService>, shared: crate::net::live::Shared, request: crate::net::live::Request) -> AppResult<Value> {
    let protected = net.protected();
    tauri::async_runtime::spawn_blocking(move || shared.run(protected, request)).await.map_err(|e| AppError::Internal(e.to_string()))?
}

/// The service, idle: nothing listens until `net_start` with sync turned on.
pub fn setup(app: &AppHandle) -> AppResult<NetService> {
    use tauri::{Emitter, Manager};
    let paths = app.path();
    let dir = paths.app_config_dir().map_err(|e| AppError::Internal(e.to_string()))?.join("net");
    // Never reachable through a shared folder: the device key, settings, app state, web data, logs.
    let protected: Vec<std::path::PathBuf> = [paths.app_config_dir(), paths.app_data_dir(), paths.app_local_data_dir(), paths.app_cache_dir(), paths.app_log_dir()]
        .into_iter()
        .filter_map(Result::ok)
        .chain(std::iter::once(crate::commands::app::state_dir(app)))
        .collect();
    let handle = app.clone();
    let service = NetService::new(dir, &protected, std::sync::Arc::new(move |event: &str, payload: Value| {
        let _ = handle.emit(event, payload);
    }))?;
    // On Android the paths Tauri knows are inside the app's own folder, which no file app shows.
    let (downloads, pictures) = if cfg!(target_os = "android") {
        ("/storage/emulated/0/Download".into(), "/storage/emulated/0/Pictures".into())
    } else {
        let home = paths.home_dir().unwrap_or_default();
        (paths.download_dir().unwrap_or_else(|_| home.clone()), paths.picture_dir().unwrap_or(home))
    };
    service.set_folders(downloads, pictures);
    Ok(service)
}
