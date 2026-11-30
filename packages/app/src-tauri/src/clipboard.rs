use arboard::{Clipboard, Error as ClipboardError};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{fs::File, io::Read, path::Path};

const MAX_CLIPBOARD_BYTES: u64 = 32 * 1024 * 1024;
const CLIPBOARD_ERROR: &str = "无法读取剪贴板，请重试或选择文件。";
const TOO_LARGE: &str = "剪贴板中的图片或文件过大，请选择文件导入。";

#[derive(Serialize)]
pub(crate) struct ClipboardFile {
    name: String,
    mime: &'static str,
    data: String,
}

fn file_type(path: &Path) -> Option<(&'static str, u64)> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match extension.as_str() {
        "txt" => return Some(("text/plain", 1024 * 1024)),
        "json" => return Some(("application/json", 8 * 1024 * 1024)),
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => return None,
    };
    Some((mime, MAX_CLIPBOARD_BYTES))
}

fn read_file(path: &Path, remaining: &mut u64) -> Result<Option<ClipboardFile>, &'static str> {
    let Some((mime, limit)) = file_type(path) else {
        return Ok(None);
    };
    let metadata = path.metadata().map_err(|_| CLIPBOARD_ERROR)?;
    if !metadata.is_file() {
        return Ok(None);
    }
    let limit = limit.min(*remaining);
    if metadata.len() > limit {
        return Err(TOO_LARGE);
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|_| CLIPBOARD_ERROR)?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| CLIPBOARD_ERROR)?;
    if bytes.len() as u64 > limit {
        return Err(TOO_LARGE);
    }
    *remaining -= bytes.len() as u64;
    Ok(Some(ClipboardFile {
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        mime,
        data: STANDARD.encode(bytes),
    }))
}

fn read_clipboard() -> Result<Vec<ClipboardFile>, &'static str> {
    let mut clipboard = Clipboard::new().map_err(|_| CLIPBOARD_ERROR)?;
    match clipboard.get().file_list() {
        Ok(paths) => {
            let mut remaining = MAX_CLIPBOARD_BYTES;
            let mut files = Vec::new();
            for path in paths {
                if let Some(file) = read_file(&path, &mut remaining)? {
                    files.push(file);
                }
            }
            if !files.is_empty() {
                return Ok(files);
            }
        }
        Err(ClipboardError::ContentNotAvailable) => {}
        Err(_) => return Err(CLIPBOARD_ERROR),
    }

    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(ClipboardError::ContentNotAvailable) => return Ok(Vec::new()),
        Err(_) => return Err(CLIPBOARD_ERROR),
    };
    if image.bytes.len() as u64 > MAX_CLIPBOARD_BYTES {
        return Err(TOO_LARGE);
    }
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, image.width as u32, image.height as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(|_| CLIPBOARD_ERROR)?;
    writer
        .write_image_data(&image.bytes)
        .map_err(|_| CLIPBOARD_ERROR)?;
    writer.finish().map_err(|_| CLIPBOARD_ERROR)?;
    Ok(vec![ClipboardFile {
        name: "screenshot.png".into(),
        mime: "image/png",
        data: STANDARD.encode(bytes),
    }])
}

#[tauri::command]
pub(crate) async fn read_import_clipboard() -> Result<Vec<ClipboardFile>, &'static str> {
    tauri::async_runtime::spawn_blocking(read_clipboard)
        .await
        .map_err(|_| CLIPBOARD_ERROR)?
}
