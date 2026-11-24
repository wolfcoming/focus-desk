use std::sync::Mutex;

use serde::{Deserialize, Serialize};
#[cfg(desktop)]
use tauri::Manager;
use tauri::{AppHandle, Emitter, State};

/// Shared countdown snapshot. Kept in Rust so the main window, the detached
/// desktop widget and the Android overlay can all read and mirror the same
/// state instead of each owning a private copy.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountdownState {
    pub status: String,
    pub end_at: Option<i64>,
    pub remaining_seconds: i64,
    pub duration_minutes: i64,
}

impl Default for CountdownState {
    fn default() -> Self {
        Self {
            status: "idle".into(),
            end_at: None,
            remaining_seconds: 0,
            duration_minutes: 30,
        }
    }
}

pub struct CountdownStore(pub Mutex<CountdownState>);

impl Default for CountdownStore {
    fn default() -> Self {
        Self(Mutex::new(CountdownState::default()))
    }
}

#[tauri::command]
pub fn countdown_state(store: State<'_, CountdownStore>) -> CountdownState {
    store
        .0
        .lock()
        .map(|state| state.clone())
        .unwrap_or_default()
}

/// Store the latest snapshot and fan it out to every window/webview.
#[tauri::command]
pub fn countdown_broadcast(
    state: CountdownState,
    store: State<'_, CountdownStore>,
    app: AppHandle,
) -> Result<(), String> {
    if let Ok(mut guard) = store.0.lock() {
        *guard = state.clone();
    }
    app.emit("countdown://state", &state)
        .map_err(|err| err.to_string())
}

/// Forward a control action (pause / resume / stop / finish) from a detached
/// widget back to the main window, which owns the authoritative timer.
#[tauri::command]
pub fn countdown_action(action: String, app: AppHandle) -> Result<(), String> {
    app.emit("countdown://action", action)
        .map_err(|err| err.to_string())
}

/// Place the floating widget at the top-right of the primary monitor's work
/// area (excluding the macOS menu bar / Windows taskbar), then show it.
#[tauri::command]
pub fn countdown_show_window(app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::LogicalPosition;
        if let Some(window) = app.get_webview_window("countdown") {
            if let Ok(Some(monitor)) = app.primary_monitor() {
                let area = monitor.work_area();
                let scale = monitor.scale_factor();
                let size = window.inner_size().map_err(|err| err.to_string())?;
                let width = size.width as f64 / scale;
                let x = (area.position.x as f64 + area.size.width as f64) / scale - width - 16.0;
                let y = (area.position.y as f64) / scale + 16.0;
                let _ = window.set_position(LogicalPosition::new(x, y));
            }
            window.show().map_err(|err| err.to_string())?;
            let _ = window.set_focus();
        }
    }
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}

#[tauri::command]
pub fn countdown_hide_window(app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(window) = app.get_webview_window("countdown") {
            window.hide().map_err(|err| err.to_string())?;
        }
    }
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}
