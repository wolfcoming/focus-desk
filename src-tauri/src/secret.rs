use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static ROOT: OnceLock<PathBuf> = OnceLock::new();

pub fn init(dir: &Path) {
    let _ = std::fs::create_dir_all(dir);
    let _ = ROOT.set(dir.to_path_buf());
}

/// Build the file path for a given (service, account) pair.
/// Both components are sanitized to safe filename characters.
fn file_path(service: &str, account: &str) -> Result<PathBuf, String> {
    let root = ROOT.get().ok_or("凭据目录还没有准备好")?;
    std::fs::create_dir_all(root).map_err(|err| err.to_string())?;
    let safe_name = |s: &str| -> String {
        s.chars()
            .map(|ch| {
                if ch.is_ascii_alphanumeric() || ch == '-' || ch == '.' {
                    ch
                } else {
                    '_'
                }
            })
            .collect()
    };
    let file = format!("{}__{}.secret", safe_name(service), safe_name(account));
    Ok(root.join(file))
}

pub fn has(service: &str, account: &str) -> Result<bool, String> {
    Ok(get(service, account)?.is_some_and(|value| !value.trim().is_empty()))
}

pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
    let path = file_path(service, account)?;
    match std::fs::read_to_string(&path) {
        Ok(value) if !value.trim().is_empty() => Ok(Some(value)),
        Ok(_) => Ok(None),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

pub fn set(service: &str, account: &str, value: &str) -> Result<(), String> {
    let path = file_path(service, account)?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    } else {
        std::fs::write(path, trimmed).map_err(|err| err.to_string())
    }
}
