use std::io::Write;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

#[tauri::command]
async fn save_accounts(window: tauri::WebviewWindow, contents: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = window
            .dialog()
            .file()
            .set_title("导出账号")
            .set_file_name("Authenticator-accounts.json")
            .add_filter("JSON", &["json"]);
        #[cfg(desktop)]
        let dialog = dialog.set_parent(&window);
        let Some(path) = dialog.blocking_save_file() else {
            return Ok(false);
        };

        let mut options = OpenOptions::new();
        options.read(false).write(true).create(true).truncate(true);
        window
            .fs()
            .open(path, options)
            .and_then(|mut file| file.write_all(contents.as_bytes()))
            .map(|()| true)
            .map_err(|_| "无法保存导出文件。".into())
    })
    .await
    .map_err(|_| "无法打开保存对话框。".to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_accounts]);

    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());

    builder
        .run(tauri::generate_context!())
        .expect("failed to start Authenticator");
}
