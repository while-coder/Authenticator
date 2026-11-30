use std::io::Write;
#[cfg(desktop)]
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
#[cfg(mobile)]
use tauri_plugin_fs::{FsExt, OpenOptions};

#[cfg(desktop)]
mod clipboard;

const EXPORT_FILENAME: &str = "authenticator.txt";
const SAVE_ERROR: &str = "无法保存导出文件。";

#[tauri::command]
fn updates_configured(app: tauri::AppHandle) -> bool {
    cfg!(desktop) && app.config().plugins.0.contains_key("updater")
}

#[cfg(desktop)]
#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

#[tauri::command]
async fn save_accounts(window: tauri::WebviewWindow, contents: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || save_accounts_file(&window, contents.as_bytes()))
        .await
        .map_err(|_| SAVE_ERROR.to_string())?
}

#[cfg(desktop)]
fn save_accounts_file(window: &tauri::WebviewWindow, contents: &[u8]) -> Result<bool, String> {
    use std::io::ErrorKind;
    use tauri_plugin_dialog::MessageDialogButtons;

    let Some(folder) = window
        .dialog()
        .file()
        .set_title("选择 TXT 导出目录")
        .set_parent(window)
        .blocking_pick_folder()
    else {
        return Ok(false);
    };

    let folder = folder
        .into_path()
        .map_err(|_| "无法访问所选导出目录。".to_string())?;
    let path = folder.join(EXPORT_FILENAME);
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|_| SAVE_ERROR.to_string())?;
    file.write_all(contents)
        .map_err(|_| SAVE_ERROR.to_string())?;

    match file.persist_noclobber(&path) {
        Ok(_) => Ok(true),
        Err(error) if error.error.kind() == ErrorKind::AlreadyExists => {
            let overwrite = window
                .dialog()
                .message("所选目录已有 authenticator.txt。要覆盖该文件吗？")
                .title("导出账号")
                .parent(window)
                .buttons(MessageDialogButtons::OkCancel)
                .blocking_show();
            if !overwrite {
                return Ok(false);
            }
            error
                .file
                .persist(path)
                .map(|_| true)
                .map_err(|_| SAVE_ERROR.into())
        }
        Err(_) => Err(SAVE_ERROR.into()),
    }
}

#[cfg(mobile)]
fn save_accounts_file(window: &tauri::WebviewWindow, contents: &[u8]) -> Result<bool, String> {
    let Some(path) = window
        .dialog()
        .file()
        .set_title("导出账号")
        .set_file_name(EXPORT_FILENAME)
        .add_filter("TXT", &["txt"])
        .blocking_save_file()
    else {
        return Ok(false);
    };

    let mut options = OpenOptions::new();
    options.read(false).write(true).create(true).truncate(true);
    window
        .fs()
        .open(path, options)
        .and_then(|mut file| file.write_all(contents))
        .map(|()| true)
        .map_err(|_| SAVE_ERROR.into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    let builder = builder
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("authenticator".into()),
                    }),
                ])
                .level(log::LevelFilter::Warn)
                .level_for(
                    "authenticator_lib",
                    if cfg!(debug_assertions) {
                        log::LevelFilter::Debug
                    } else {
                        log::LevelFilter::Info
                    },
                )
                .level_for(tauri_plugin_log::WEBVIEW_TARGET, log::LevelFilter::Info)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        .setup(|app| {
            log::info!("Authenticator {} started", app.package_info().version);
            Ok(())
        })
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .invoke_handler(tauri::generate_handler![save_accounts, updates_configured]);

    #[cfg(desktop)]
    let builder =
        builder
            .plugin(tauri_plugin_process::init())
            .invoke_handler(tauri::generate_handler![
                save_accounts,
                updates_configured,
                open_devtools,
                clipboard::read_import_clipboard
            ]);

    let context = tauri::generate_context!();
    #[cfg(desktop)]
    let builder = if context.config().plugins.0.contains_key("updater") {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };

    builder.run(context).expect("failed to start Authenticator");
}
