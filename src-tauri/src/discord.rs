//! Discord Rich Presence through Discord's local IPC (a named pipe on
//! Windows, a Unix socket elsewhere). Nothing goes over the network from
//! CreaCore: the running Discord client shows the activity.
//!
//! One connection is shared by all windows; the last update wins, and the
//! frontend sends one when a window gains focus. When Discord is not running
//! updates report `unavailable` and the frontend tries again later.

use std::sync::Mutex;

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::{Deserialize, Serialize};

/// Application id baked in at build time (`CREACORE_DISCORD_CLIENT_ID`),
/// used when the `discord.applicationId` setting is empty.
pub const BUILT_IN_CLIENT_ID: Option<&str> = option_env!("CREACORE_DISCORD_CLIENT_ID");

/// What the frontend wants shown. Text fields are cut to Discord's limits.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub details: Option<String>,
    pub state: Option<String>,
    /// Unix time in milliseconds, shown as "elapsed".
    pub start: Option<i64>,
    pub large_image: Option<String>,
    pub large_text: Option<String>,
    pub small_image: Option<String>,
    pub small_text: Option<String>,
    #[serde(default)]
    pub buttons: Vec<PresenceButton>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct PresenceButton {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PresenceStatus {
    Connected,
    /// Discord is not running (or refused the connection).
    Unavailable,
    /// No application id in the settings or the build.
    NoClientId,
}

#[derive(Default)]
struct Inner {
    client: Option<DiscordIpcClient>,
    client_id: String,
    last: Option<Option<Presence>>,
}

#[derive(Default)]
pub struct DiscordPresence {
    inner: Mutex<Inner>,
}

/// Discord wants 2 to 128 characters; shorter text is padded, longer cut.
fn text(value: &Option<String>) -> Option<String> {
    let v = value.as_deref()?.trim();
    if v.is_empty() {
        return None;
    }
    let mut s: String = v.chars().take(128).collect();
    if s.chars().count() < 2 {
        s.push(' ');
    }
    Some(s)
}

/// Up to two buttons with a short label and an http(s) link.
fn buttons(list: &[PresenceButton]) -> Vec<(String, String)> {
    list.iter()
        .filter(|b| b.url.starts_with("https://") || b.url.starts_with("http://"))
        .filter(|b| !b.label.trim().is_empty())
        .take(2)
        .map(|b| (b.label.trim().chars().take(32).collect(), b.url.chars().take(512).collect()))
        .collect()
}

fn send(client: &mut DiscordIpcClient, presence: Option<&Presence>) -> Result<(), String> {
    let Some(p) = presence else {
        return client.clear_activity().map_err(|e| e.to_string());
    };
    let details = text(&p.details);
    let state = text(&p.state);
    let large_image = text(&p.large_image);
    let large_text = text(&p.large_text);
    let small_image = text(&p.small_image);
    let small_text = text(&p.small_text);
    let links = buttons(&p.buttons);

    let mut a = activity::Activity::new();
    if let Some(d) = &details {
        a = a.details(d.as_str());
    }
    if let Some(s) = &state {
        a = a.state(s.as_str());
    }
    if let Some(start) = p.start {
        a = a.timestamps(activity::Timestamps::new().start(start));
    }
    let mut assets = activity::Assets::new();
    let mut has_assets = false;
    if let Some(v) = &large_image {
        assets = assets.large_image(v.as_str());
        has_assets = true;
    }
    if let Some(v) = &large_text {
        assets = assets.large_text(v.as_str());
        has_assets = true;
    }
    if let Some(v) = &small_image {
        assets = assets.small_image(v.as_str());
        has_assets = true;
    }
    if let Some(v) = &small_text {
        assets = assets.small_text(v.as_str());
        has_assets = true;
    }
    if has_assets {
        a = a.assets(assets);
    }
    if !links.is_empty() {
        a = a.buttons(links.iter().map(|(l, u)| activity::Button::new(l.as_str(), u.as_str())).collect());
    }
    client.set_activity(a).map_err(|e| e.to_string())
}

impl DiscordPresence {
    /// Shows `presence` (or clears the activity with `None`). Connects on
    /// demand and reconnects once when the connection was lost.
    pub fn update(&self, client_id: &str, presence: Option<Presence>) -> PresenceStatus {
        let id = match client_id.trim() {
            "" => BUILT_IN_CLIENT_ID.unwrap_or("").trim(),
            id => id,
        };
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            Self::close(&mut inner);
            return PresenceStatus::NoClientId;
        }
        if inner.client_id != id {
            Self::close(&mut inner);
            inner.client_id = id.to_string();
        }
        // Discord rate-limits updates; an unchanged activity is not sent again.
        if inner.client.is_some() && inner.last.as_ref() == Some(&presence) {
            return PresenceStatus::Connected;
        }
        for attempt in 0..2 {
            if inner.client.is_none() {
                let mut client = DiscordIpcClient::new(id);
                if client.connect().is_err() {
                    return PresenceStatus::Unavailable;
                }
                inner.client = Some(client);
            }
            let client = inner.client.as_mut().expect("connected above");
            match send(client, presence.as_ref()) {
                Ok(()) => {
                    inner.last = Some(presence);
                    return PresenceStatus::Connected;
                }
                Err(error) => {
                    log::debug!("discord presence update failed (attempt {}): {error}", attempt + 1);
                    Self::close(&mut inner);
                }
            }
        }
        PresenceStatus::Unavailable
    }

    /// Clears the activity and closes the connection.
    pub fn disconnect(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(client) = inner.client.as_mut() {
            let _ = client.clear_activity();
        }
        Self::close(&mut inner);
    }

    fn close(inner: &mut Inner) {
        if let Some(mut client) = inner.client.take() {
            let _ = client.close();
        }
        inner.last = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_fits_discord_limits() {
        assert_eq!(text(&None), None);
        assert_eq!(text(&Some("  ".into())), None);
        assert_eq!(text(&Some("a".into())).as_deref(), Some("a "));
        assert_eq!(text(&Some("x".repeat(300))).map(|s| s.chars().count()), Some(128));
    }

    #[test]
    fn buttons_keep_two_web_links() {
        let b = |label: &str, url: &str| PresenceButton { label: label.into(), url: url.into() };
        let list = vec![b("Repo", "https://github.com/a/b"), b("Bad", "file:///c"), b("", "https://x.y"), b("Site", "http://a.b"), b("Third", "https://c.d")];
        let kept = buttons(&list);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0].0, "Repo");
        assert_eq!(kept[1].0, "Site");
    }

    #[test]
    fn no_client_id_without_a_valid_id() {
        let presence = DiscordPresence::default();
        if BUILT_IN_CLIENT_ID.is_none() {
            assert_eq!(presence.update("", None), PresenceStatus::NoClientId);
        }
        assert_eq!(presence.update("not-a-number", None), PresenceStatus::NoClientId);
    }
}
