mod launch;

use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let root = match launch::repo_root() {
                Ok(path) => path,
                Err(message) => {
                    launch::alert(&message);
                    return Err(message.into());
                }
            };

            let ui_url = match launch::start_services(&root) {
                Ok(url) => url,
                Err(message) => {
                    launch::alert(&message);
                    return Err(message.into());
                }
            };

            let window = app
                .get_webview_window("main")
                .ok_or_else(|| "Hootsuite-ish window is missing.".to_string())?;
            let parsed: tauri::Url = ui_url
                .parse()
                .map_err(|err| format!("Invalid local address {ui_url}: {err}"))?;
            window.navigate(parsed)?;
            window.show()?;
            app.manage(launch::RepoRoot(root));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Hootsuite-ish")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                if let Some(root) = app.try_state::<launch::RepoRoot>() {
                    launch::stop_services(&root.0);
                }
            }
        });
}
