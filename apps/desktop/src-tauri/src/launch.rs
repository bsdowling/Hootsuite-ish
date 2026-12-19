use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct RepoRoot(pub PathBuf);

fn looks_like_repo(path: &Path) -> bool {
    path.join("packages/core/src/server.ts").is_file()
        && path.join("scripts/launch-desktop.sh").is_file()
}

fn walk_for_repo(start: &Path) -> Option<PathBuf> {
    let mut current = start.to_path_buf();
    loop {
        if looks_like_repo(&current) {
            return Some(current);
        }
        if !current.pop() {
            return None;
        }
    }
}

fn saved_repo_path() -> Option<PathBuf> {
    let home = env::var_os("HOME")?;
    let home = PathBuf::from(home);
    let candidates = [
        home.join("Library/Application Support/Hootsuite-ish/repo-path"),
        home.join(".config/hootsuite-ish/repo-path"),
    ];
    for candidate in candidates {
        if let Ok(text) = fs::read_to_string(&candidate) {
            let path = PathBuf::from(text.trim());
            if looks_like_repo(&path) {
                return Some(path);
            }
        }
    }
    None
}

pub fn repo_root() -> Result<PathBuf, String> {
    if let Ok(from_env) = env::var("HOOTSUITE_ISH_ROOT") {
        let path = PathBuf::from(from_env);
        if looks_like_repo(&path) {
            return Ok(path);
        }
    }

    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            if let Some(found) = walk_for_repo(dir) {
                return Ok(found);
            }
        }
    }

    if let Ok(cwd) = env::current_dir() {
        if let Some(found) = walk_for_repo(&cwd) {
            return Ok(found);
        }
    }

    if let Some(saved) = saved_repo_path() {
        return Ok(saved);
    }

    Err("Could not find the Hootsuite-ish folder. Open the icon inside that folder once, then try again.".into())
}

fn parse_ui_url(stdout: &str) -> Option<String> {
    stdout.lines().find_map(|line| {
        line.strip_prefix("UI_URL=")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
    })
}

pub fn start_services(root: &Path) -> Result<String, String> {
    let script = root.join("scripts/launch-desktop.sh");
    let output = Command::new("/bin/bash")
        .arg(&script)
        .arg("--no-open")
        .env("HOOTSUITE_ISH_ROOT", root)
        .current_dir(root)
        .output()
        .map_err(|err| format!("Could not start Hootsuite-ish: {err}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        };
        return Err(if detail.is_empty() {
            "Hootsuite-ish could not start the local app. See data/desktop-launch.log.".into()
        } else {
            detail
        });
    }

    parse_ui_url(&String::from_utf8_lossy(&output.stdout)).ok_or_else(|| {
        "Hootsuite-ish started, but the local address was missing. See data/desktop-launch.log."
            .into()
    })
}

pub fn stop_services(root: &Path) {
    let script = root.join("scripts/launch-desktop.sh");
    let _ = Command::new("/bin/bash")
        .arg(script)
        .arg("--stop")
        .env("HOOTSUITE_ISH_ROOT", root)
        .current_dir(root)
        .status();
}

pub fn alert(message: &str) {
    eprintln!("{message}");
    #[cfg(target_os = "macos")]
    {
        let escaped = message.replace('\\', "\\\\").replace('"', "\\\"");
        let _ = Command::new("osascript")
            .arg("-e")
            .arg(format!(
                "display alert \"Hootsuite-ish\" message \"{escaped}\" as warning"
            ))
            .status();
    }
}
