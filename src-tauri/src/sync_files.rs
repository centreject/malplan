//! Thin file access for the sync folder (local disk, NAS share, or a cloud-synced folder).
//! All merge logic lives in TypeScript; these commands only list, read and write files.

use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use tauri::{AppHandle, Manager};

/// Only plain file names inside the chosen folder: no separators, no "..", nothing Windows forbids. Cloud
/// clients name their copies freely ("log-a (1).jsonl", "log-a - 복사본.jsonl"), and those must be readable.
fn file_path(dir: &str, name: &str) -> Result<PathBuf, String> {
    let valid = !name.is_empty()
        && name.len() <= 255
        && !name.contains("..")
        && !name.starts_with('.')
        && !name.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'));

    if !valid {
        return Err(format!("invalid sync file name: {name}"));
    }

    Ok(Path::new(dir).join(name))
}

fn text_error(error: std::io::Error) -> String {
    error.to_string()
}

/// A development run (`tauri dev`, a debug build) shares the installed app's data folder, and the installed app
/// syncs its default folder to Google Drive and on to other PCs: what a development run writes must land elsewhere.
const DEFAULT_DIR: &str = if cfg!(debug_assertions) { "sync-dev" } else { "sync" };

#[tauri::command(async)]
pub fn sync_default_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(DEFAULT_DIR);

    fs::create_dir_all(&dir).map_err(text_error)?;

    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn sync_list(dir: String) -> Result<Vec<String>, String> {
    fs::create_dir_all(&dir).map_err(text_error)?;

    let mut names = Vec::new();

    for entry in fs::read_dir(&dir).map_err(text_error)? {
        let entry = entry.map_err(text_error)?;

        if entry.file_type().map_err(text_error)?.is_file() {
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
    }

    Ok(names)
}

/// Every file's name, size and modification time: unchanged text means nothing in the folder changed, so the
/// minute refresh can skip reading and parsing it all.
#[tauri::command(async)]
pub fn sync_stamp(dir: String) -> Result<String, String> {
    let mut parts = Vec::new();

    for entry in fs::read_dir(&dir).map_err(text_error)? {
        let entry = entry.map_err(text_error)?;
        let meta = entry.metadata().map_err(text_error)?;

        if meta.is_file() {
            // A time before 1970 (some network shares) is still a time: zero, not a failed refresh.
            let modified = meta.modified().map_err(text_error)?.duration_since(UNIX_EPOCH).unwrap_or_default();

            parts.push(format!("{}	{}	{}", entry.file_name().to_string_lossy(), meta.len(), modified.as_nanos()));
        }
    }

    parts.sort();

    Ok(parts.join("
"))
}

#[tauri::command(async)]
pub fn sync_read(dir: String, name: String) -> Result<Option<String>, String> {
    match fs::read(file_path(&dir, &name)?) {
        // A line cut short inside a multi-byte character must not make the whole log unreadable:
        // decode lossily, and the log parser drops just that broken line.
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Write via a temp file and rename, so readers never see a half-written file. The temp file is on disk before
/// the rename: a crash right after must not leave an empty file in place of the old one.
#[tauri::command(async)]
pub fn sync_write(dir: String, name: String, content: String) -> Result<(), String> {
    let target = file_path(&dir, &name)?;
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp = file_path(&dir, &format!("{name}.{}.{seq}.tmp", std::process::id()))?;
    let write_and_rename = || -> std::io::Result<()> {
        let mut file = fs::File::create(&temp)?;

        file.write_all(content.as_bytes())?;
        file.sync_data()?;
        drop(file);
        fs::rename(&temp, &target)
    };

    write_and_rename().map_err(|error| {
        let _ = fs::remove_file(&temp);
        error.to_string()
    })
}

/// Append one line. If an earlier append was cut short (no trailing newline), start on a fresh
/// line so only the broken line is lost, not the new one.
#[tauri::command(async)]
pub fn sync_append(dir: String, name: String, line: String) -> Result<(), String> {
    let path = file_path(&dir, &name)?;
    let mut file = OpenOptions::new()
        .create(true)
        .read(true)
        .append(true)
        .open(&path)
        .map_err(text_error)?;
    let length = file.metadata().map_err(text_error)?.len();
    let mut prefix = "";

    if length > 0 {
        let mut last = [0u8; 1];

        file.seek(SeekFrom::Start(length - 1)).map_err(text_error)?;
        file.read_exact(&mut last).map_err(text_error)?;

        if last[0] != b'\n' {
            prefix = "\n";
        }
    }

    file.write_all(format!("{prefix}{line}").as_bytes()).map_err(text_error)?;
    file.sync_data().map_err(text_error)
}

/// Save an export (backup JSON, .ics) to the path the user picked in the save dialog.
#[tauri::command(async)]
pub fn save_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(path, content).map_err(text_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_copies_are_readable_names_but_paths_are_not() {
        for name in ["log-a.jsonl", "log-a (1).jsonl", "log-a - 복사본.jsonl", "log-a-DESKTOP-1.jsonl"] {
            assert!(file_path("dir", name).is_ok(), "{name}");
        }

        for name in ["", ".", "..", "../log-a.jsonl", "a/b", "a\\b", "C:x", ".hidden", "a\nb"] {
            assert!(file_path("dir", name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn a_line_cut_inside_a_character_costs_only_that_line() {
        let dir = std::env::temp_dir().join(format!("malplan-sync-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let dir_name = dir.to_string_lossy().into_owned();
        // An append cut short (power loss) inside "치" (0xEC 0xB9 0x98), then the next save.
        let mut bytes = b"{\"v\":\"ok\"}\n{\"v\":\"".to_vec();
        bytes.push(0xEC);
        fs::write(dir.join("log-x.jsonl"), &bytes).unwrap();
        sync_append(dir_name.clone(), "log-x.jsonl".into(), "{\"v\":\"next\"}\n".into()).unwrap();

        let text = sync_read(dir_name, "log-x.jsonl".into());
        fs::remove_dir_all(&dir).unwrap();

        let text = text.unwrap().unwrap();
        assert!(text.starts_with("{\"v\":\"ok\"}\n"));
        assert!(text.ends_with("\n{\"v\":\"next\"}\n"));
    }
}
