#[tauri::command]
pub async fn open_sticky(app: tauri::AppHandle, id: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

        let id = uuid::Uuid::parse_str(&id).map_err(|_| "便签编号无效".to_string())?;
        let label = format!("sticky-{id}");
        if let Some(window) = app.get_webview_window(&label) {
            window.show().map_err(|e| e.to_string())?;
            window.unminimize().map_err(|e| e.to_string())?;
            return window.set_focus().map_err(|e| e.to_string());
        }
        let url = WebviewUrl::App(format!("index.html?view=sticky&id={id}").into());
        WebviewWindowBuilder::new(&app, label, url)
            .title("桌面便签 · Little Fun")
            .inner_size(108.0, 88.0)
            .min_inner_size(106.0, 82.0)
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .always_on_top(true)
            .resizable(true)
            .build()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, id);
        Err("便签仅支持桌面端".into())
    }
}
