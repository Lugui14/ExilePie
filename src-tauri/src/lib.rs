use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use tauri::Window;

#[derive(Serialize)]
struct LocalBuildFile {
    filename: String,
    content: String,
}

/// Toggle HunterPie-style overlay mode (always-on-top + optional click-through).
/// 100% external window manipulation — never touches Path of Exile 2's memory or process.
#[tauri::command]
fn set_overlay_mode(window: Window, always_on_top: bool, click_through: bool) -> Result<(), String> {
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| format!("Failed to set always-on-top: {e}"))?;
    window
        .set_ignore_cursor_events(click_through)
        .map_err(|e| format!("Failed to set click-through: {e}"))?;
    Ok(())
}

/// Fetch an online build source (e.g. pobb.in/<id>/raw, maxroll/mobalytics JSON, or official GGG tree data)
/// without hitting browser CORS limits.
#[tauri::command]
async fn fetch_text_url(url: String) -> Result<String, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only http(s) URLs are allowed".to_string());
    }
    let client = reqwest::Client::builder()
        .user_agent("ExilePie/0.1 (Path of Exile 2 Companion)")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    resp.text()
        .await
        .map_err(|e| format!("Failed to read response body: {e}"))
}

/// Read the last `max_lines` from PoE 2's logs/Client.txt (ToS-safe local log reading).
#[tauri::command]
fn read_client_log_tail(path: String, max_lines: usize) -> Result<Vec<String>, String> {
    let mut file = fs::File::open(&path).map_err(|e| format!("Cannot open Client.txt at '{path}': {e}"))?;
    let file_len = file.metadata().map_err(|e| e.to_string())?.len();
    // Seek to last ~128 KB for fast tailing even on huge multi-week log files
    let read_window: u64 = 128 * 1024;
    if file_len > read_window {
        file.seek(SeekFrom::End(-(read_window as i64)))
            .map_err(|e| e.to_string())?;
    }

    let reader = BufReader::new(file);
    let mut lines: Vec<String> = reader.lines().map_while(Result::ok).collect();
    if lines.len() > max_lines {
        let start = lines.len() - max_lines;
        lines = lines.split_off(start);
    }
    Ok(lines)
}

fn poe2_build_planner_dir() -> Result<PathBuf, String> {
    let docs = dirs::document_dir().ok_or_else(|| "Could not resolve Documents directory".to_string())?;
    Ok(docs.join("My Games").join("Path of Exile 2").join("BuildPlanner"))
}

/// Load native PoE 2 `.build` JSON files from `Documents/My Games/Path of Exile 2/BuildPlanner/`.
#[tauri::command]
fn list_local_build_planner_files() -> Result<Vec<LocalBuildFile>, String> {
    let dir = poe2_build_planner_dir()?;
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut results = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("Failed to read BuildPlanner dir: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("build") {
            if let Ok(content) = fs::read_to_string(&path) {
                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    results.push(LocalBuildFile {
                        filename: name.to_string(),
                        content,
                    });
                }
            }
        }
    }
    Ok(results)
}

/// Export an optimized build directly into PoE 2's native BuildPlanner directory.
#[tauri::command]
fn save_build_planner_file(filename: String, content: String) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_' || *c == ' ' || *c == '.')
        .collect();
    let final_name = if safe_name.ends_with(".build") {
        safe_name
    } else {
        format!("{safe_name}.build")
    };
    let dir = poe2_build_planner_dir()?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create BuildPlanner dir: {e}"))?;
    let target = dir.join(&final_name);
    fs::write(&target, content).map_err(|e| format!("Failed to write .build file: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            set_overlay_mode,
            fetch_text_url,
            read_client_log_tail,
            list_local_build_planner_files,
            save_build_planner_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running ExilePie");
}
