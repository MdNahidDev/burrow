use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

pub struct IntelligenceState {
    db: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceEvent {
    pub id: i64,
    pub snapshot_id: i64,
    pub observed_at: String,
    pub category: String,
    pub event_type: String,
    pub subject: String,
    pub summary: String,
    pub before_value: Option<String>,
    pub after_value: Option<String>,
    pub evidence: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceSnapshotResult {
    pub snapshot_id: i64,
    pub observed_at: String,
    pub observation_count: usize,
    pub event_count: usize,
    pub baseline: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceStatus {
    pub paused: bool,
    pub snapshot_count: u64,
    pub event_count: u64,
    pub last_snapshot: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitoredFolder { pub id: String, pub label: String, pub path: String }

#[derive(Debug, Clone)]
struct FolderMeasurement { bytes: u64, files: u64, directories: u64, truncated: bool }

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Observation {
    key: String,
    category: String,
    label: String,
    value: Value,
    evidence: String,
}

fn now_iso() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    // UTC timestamp generated without a date-time dependency; RFC3339 is produced by SQLite consumers as epoch.
    format!("unix:{}", secs)
}

fn db_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create Burrow data directory: {e}"))?;
    Ok(dir.join("intelligence.sqlite3"))
}

const DATABASE_SCHEMA_VERSION: i64 = 1;

fn initialize_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")
        .map_err(|e| format!("Could not configure intelligence database: {e}"))?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| format!("Could not read intelligence database version: {e}"))?;
    if version > DATABASE_SCHEMA_VERSION {
        return Err(format!("Burrow Memory database version {version} is newer than this app supports."));
    }
    if version == 0 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS snapshots (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               observed_at TEXT NOT NULL,
               schema_version INTEGER NOT NULL,
               observation_count INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS observations (
               snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
               observation_key TEXT NOT NULL,
               category TEXT NOT NULL,
               label TEXT NOT NULL,
               value_json TEXT NOT NULL,
               evidence TEXT NOT NULL,
               PRIMARY KEY(snapshot_id, observation_key)
             );
             CREATE TABLE IF NOT EXISTS events (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
               observed_at TEXT NOT NULL,
               category TEXT NOT NULL,
               event_type TEXT NOT NULL,
               subject TEXT NOT NULL,
               summary TEXT NOT NULL,
               before_value TEXT,
               after_value TEXT,
               evidence TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS monitored_folders (id TEXT PRIMARY KEY, label TEXT NOT NULL, path TEXT NOT NULL);
             INSERT OR IGNORE INTO settings(key, value) VALUES ('paused', 'false');
             PRAGMA user_version=1;"
        ).map_err(|e| format!("Could not initialize intelligence database schema: {e}"))?;
    }
    Ok(())
}

impl IntelligenceState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let conn = Connection::open(db_path(app)?).map_err(|e| format!("Could not open local intelligence database: {e}"))?;
        conn.execute_batch("PRAGMA journal_mode=WAL;")
            .map_err(|e| format!("Could not configure local database journal: {e}"))?;
        initialize_schema(&conn)?;
        Ok(Self { db: Mutex::new(conn) })
    }
}

fn measure_folder(root: &Path) -> Result<FolderMeasurement, String> {
    if !root.is_dir() { return Err("The selected folder is unavailable or is no longer a directory.".into()); }
    let started = Instant::now();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    let mut result = FolderMeasurement { bytes: 0, files: 0, directories: 0, truncated: false };
    let mut entries_seen = 0u64;
    while let Some((dir, depth)) = stack.pop() {
        if started.elapsed() > std::time::Duration::from_secs(8) || entries_seen >= 100_000 || depth >= 32 {
            result.truncated = true; break;
        }
        let entries = match std::fs::read_dir(&dir) { Ok(v) => v, Err(_) => { result.truncated = true; continue; } };
        for entry in entries.flatten() {
            if started.elapsed() > std::time::Duration::from_secs(8) || entries_seen >= 100_000 {
                result.truncated = true; break;
            }
            entries_seen += 1;
            let path = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&path) else { result.truncated = true; continue; };
            if meta.file_type().is_symlink() { continue; }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
                if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 { continue; }
            }
            if meta.is_dir() { result.directories += 1; stack.push((path, depth + 1)); }
            else if meta.is_file() { result.files += 1; result.bytes = result.bytes.saturating_add(meta.len()); }
        }
    }
    Ok(result)
}

fn folder_observations(roots: &[MonitoredFolder]) -> Vec<Observation> {
    roots.iter().map(|root| {
        let (value, evidence) = match measure_folder(Path::new(&root.path)) {
            Ok(measurement) => (
                json!({"available":true,"bytes":measurement.bytes,"files":measurement.files,"directories":measurement.directories,"truncated":measurement.truncated}),
                if measurement.truncated {
                    "User-selected folder metadata scan; bounded at 100,000 total entries, 32 directory levels or 8 seconds. The measurement is incomplete and should not be treated as a full size comparison. No names or file contents are stored; links and reparse points are skipped."
                } else {
                    "User-selected folder metadata scan. Aggregate file sizes and counts only; no names or file contents are stored. Links and reparse points are skipped."
                }
            ),
            Err(_) => (
                json!({"available":false}),
                "The selected folder could not be read during this snapshot. It may have moved, been removed or become inaccessible; this is not evidence that its contents were deleted."
            ),
        };
        Observation { key: format!("folder:{}", root.id), category: "folder".into(), label: root.label.clone(), value, evidence: evidence.into() }
    }).collect()
}

fn collect_observations(roots: Vec<MonitoredFolder>) -> Result<Vec<Observation>, String> {
    let mut out = Vec::new();

    // Volume measurements are aggregate metadata only; no file names or contents are collected.
    let disks = sysinfo::Disks::new_with_refreshed_list();
    for disk in disks.iter() {
        let mount = disk.mount_point().to_string_lossy().to_string();
        let total = disk.total_space();
        let available = disk.available_space();
        out.push(Observation {
            key: format!("volume:{}", mount.to_lowercase()),
            category: "storage".into(),
            label: format!("{} volume", mount),
            value: json!({"mount": mount, "totalBytes": total, "availableBytes": available, "usedBytes": total.saturating_sub(available)}),
            evidence: "Windows volume metadata via sysinfo; aggregate capacity only.".into(),
        });
    }

    #[cfg(windows)]
    {
        let script = r#"
$items = @(
  Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and -not $_.SystemComponent } |
  ForEach-Object {
    [PSCustomObject]@{
      name = [string]$_.DisplayName
      version = [string]$_.DisplayVersion
      publisher = [string]$_.Publisher
      key = [string]$_.PSChildName
    }
  }
)
ConvertTo-Json -InputObject $items -Depth 3 -Compress
"#;
        let raw = crate::native::run_powershell(script, &[])?;
        let apps: Vec<Value> = if raw.trim().is_empty() || raw.trim() == "null" {
            Vec::new()
        } else {
            let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("Could not parse app inventory: {e}"))?;
            match parsed { Value::Array(a) => a, Value::Object(_) => vec![parsed], _ => Vec::new() }
        };
        for app in apps {
            let name = app.get("name").and_then(Value::as_str).unwrap_or("").trim();
            let key = app.get("key").and_then(Value::as_str).unwrap_or("").trim();
            if name.is_empty() || key.is_empty() { continue; }
            let identity = format!("{}:{}", key.to_lowercase(), name.to_lowercase());
            out.push(Observation {
                key: format!("app:{identity}"),
                category: "application".into(),
                label: name.to_string(),
                value: json!({
                    "name": name,
                    "version": app.get("version").and_then(Value::as_str).unwrap_or(""),
                    "publisher": app.get("publisher").and_then(Value::as_str).unwrap_or("")
                }),
                evidence: "Windows uninstall registry inventory (HKLM/HKCU); entries may not represent every portable or Store app.".into(),
            });
        }
    }

    out.extend(folder_observations(&roots));
    out.sort_by(|a,b| a.key.cmp(&b.key));
    Ok(out)
}

#[tauri::command]
pub async fn intelligence_create_snapshot(
    state: tauri::State<'_, IntelligenceState>,
) -> Result<IntelligenceSnapshotResult, String> {
    {
        let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
        let paused: String = conn.query_row("SELECT value FROM settings WHERE key='paused'", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if paused == "true" {
            return Err("Burrow Memory is paused. Resume it before taking a snapshot.".into());
        }
    }
    // Read opt-in folder roots before scanning; the paths are stored locally so the user can remove them.
    let roots = {
        let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
        let mut stmt = conn.prepare("SELECT id,label,path FROM monitored_folders ORDER BY label").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(MonitoredFolder { id:r.get(0)?, label:r.get(1)?, path:r.get(2)? }))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())?
    };
    let mut observations = tauri::async_runtime::spawn_blocking(move || collect_observations(roots))
        .await.map_err(|e| e.to_string())??;

    // Reuse Burrow's existing read-only startup inventory collector. Never persist
    // command strings: they can contain private arguments, paths, or credentials.
    #[cfg(windows)]
    {
        let startup_items = crate::native::list_startup_items().await?;
        for item in startup_items {
            let stable_name = item.name.trim();
            if stable_name.is_empty() { continue; }
            let scope = item.scope.trim();
            let key = format!("startup:{}:{}", scope.to_lowercase(), stable_name.to_lowercase());
            observations.push(Observation {
                key,
                category: "startup".into(),
                label: format!("{} ({})", stable_name, scope),
                value: json!({
                    "name": stable_name,
                    "scope": scope,
                    "publisher": item.publisher,
                    "enabled": item.enabled
                }),
                evidence: "Windows Run registry entry and StartupApproved state, read through Burrow's existing startup inventory collector. Command strings are deliberately not retained.".into(),
            });
        }
    }
    observations.sort_by(|a,b| a.key.cmp(&b.key));
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    let paused: String = conn.query_row("SELECT value FROM settings WHERE key='paused'", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if paused == "true" { return Err("Burrow Memory is paused. Resume it before taking a snapshot.".into()); }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let observed_at = now_iso();
    let previous_id: Option<i64> = tx.query_row("SELECT id FROM snapshots ORDER BY id DESC LIMIT 1", [], |r| r.get(0)).ok();
    let baseline = previous_id.is_none();
    tx.execute("INSERT INTO snapshots(observed_at, schema_version, observation_count) VALUES (?1, 1, ?2)", params![observed_at, observations.len() as i64]).map_err(|e| e.to_string())?;
    let snapshot_id = tx.last_insert_rowid();

    let mut previous: HashMap<String, (String, String, String)> = HashMap::new();
    if let Some(pid) = previous_id {
        let mut stmt = tx.prepare("SELECT observation_key, category, label, value_json FROM observations WHERE snapshot_id=?1").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([pid], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))).map_err(|e| e.to_string())?;
        for row in rows { let (k,c,l,v)=row.map_err(|e| e.to_string())?; previous.insert(k,(c,l,v)); }
    }

    let mut event_count = 0usize;
    for item in &observations {
        let value_json = serde_json::to_string(&item.value).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO observations(snapshot_id, observation_key, category, label, value_json, evidence) VALUES (?1,?2,?3,?4,?5,?6)",
            params![snapshot_id,item.key,item.category,item.label,value_json,item.evidence]).map_err(|e| e.to_string())?;

        let old = previous.remove(&item.key);
        let (event_type, before, summary) = match old {
            None if !baseline => ("added", None, format!("{} appeared in the latest inventory.", item.label)),
            None => continue,
            Some((_,_,old_value)) if old_value != value_json => {
                let summary = if item.category == "storage" {
                    let before_v: Value = serde_json::from_str(&old_value).unwrap_or(Value::Null);
                    let old_used = before_v.get("usedBytes").and_then(Value::as_u64).unwrap_or(0);
                    let new_used = item.value.get("usedBytes").and_then(Value::as_u64).unwrap_or(0);
                    let old_total = before_v.get("totalBytes").and_then(Value::as_u64).unwrap_or(0);
                    let new_total = item.value.get("totalBytes").and_then(Value::as_u64).unwrap_or(0);
                    // Ignore routine filesystem churn below 64 MiB unless volume capacity changed.
                    if old_total == new_total && old_used.abs_diff(new_used) < 64 * 1024 * 1024 {
                        continue;
                    }
                    let delta = new_used as i128 - old_used as i128;
                    format!("{} used space {} by {}.", item.label, if delta >= 0 {"increased"} else {"decreased"}, format_bytes(delta.unsigned_abs() as u64))
                } else if item.category == "folder" {
                    let before_v: Value = serde_json::from_str(&old_value).unwrap_or(Value::Null);
                    let was_available = before_v.get("available").and_then(Value::as_bool).unwrap_or(true);
                    let is_available = item.value.get("available").and_then(Value::as_bool).unwrap_or(true);
                    let was_truncated = before_v.get("truncated").and_then(Value::as_bool).unwrap_or(false);
                    let is_truncated = item.value.get("truncated").and_then(Value::as_bool).unwrap_or(false);
                    if !is_available {
                        format!("{} could not be measured in this snapshot. Its previous measurement is retained as history; this is not evidence of deletion.", item.label)
                    } else if !was_available {
                        format!("{} is accessible again. This snapshot establishes a new measurement; no size delta is inferred from the unavailable period.", item.label)
                    } else if was_truncated || is_truncated {
                        format!("{} produced an incomplete scan in at least one of the compared snapshots. A reliable size change cannot be calculated.", item.label)
                    } else {
                        let old_bytes = before_v.get("bytes").and_then(Value::as_u64).unwrap_or(0);
                        let new_bytes = item.value.get("bytes").and_then(Value::as_u64).unwrap_or(0);
                        let old_files = before_v.get("files").and_then(Value::as_u64).unwrap_or(0);
                        let new_files = item.value.get("files").and_then(Value::as_u64).unwrap_or(0);
                        let delta = new_bytes as i128 - old_bytes as i128;
                        format!("{} measured size {} by {}; file count {} → {}. This is an observed difference, not a cause attribution.",
                            item.label, if delta >= 0 {"increased"} else {"decreased"}, format_bytes(delta.unsigned_abs() as u64), old_files, new_files)
                    }
                } else { format!("{} changed between snapshots.", item.label) };
                ("changed", Some(old_value), summary)
            }
            _ => continue,
        };
        tx.execute("INSERT INTO events(snapshot_id, observed_at, category, event_type, subject, summary, before_value, after_value, evidence) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![snapshot_id,observed_at,item.category,event_type,item.label,summary,before,value_json,item.evidence]).map_err(|e| e.to_string())?;
        event_count += 1;
    }
    for (key,(category,label,old_value)) in previous {
        if category == "folder" { continue; }
        let evidence = format!("Present in previous snapshot only; current inventory no longer reports this item. Key: {key}");
        tx.execute("INSERT INTO events(snapshot_id, observed_at, category, event_type, subject, summary, before_value, after_value, evidence) VALUES (?1,?2,?3,'removed',?4,?5,?6,NULL,?7)",
            params![snapshot_id,observed_at,category,label,format!("{} is no longer present in the latest inventory.",label),old_value,evidence]).map_err(|e| e.to_string())?;
        event_count += 1;
    }
    // Keep the history bounded; deleting a snapshot cascades to its observations and events.
    tx.execute("DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT 100)", []).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(IntelligenceSnapshotResult { snapshot_id, observed_at, observation_count: observations.len(), event_count, baseline })
}

fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B","KB","MB","GB"];
    let mut n=bytes as f64; let mut i=0;
    while n >= 1024.0 && i < UNITS.len()-1 { n/=1024.0; i+=1; }
    format!("{:.1} {}",n,UNITS[i])
}

#[tauri::command]
pub fn intelligence_list_events(state: tauri::State<'_, IntelligenceState>, limit: Option<u32>) -> Result<Vec<IntelligenceEvent>, String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    let mut stmt = conn.prepare("SELECT id,snapshot_id,observed_at,category,event_type,subject,summary,before_value,after_value,evidence FROM events ORDER BY id DESC LIMIT ?1").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([limit.unwrap_or(100).clamp(1,500)], |r| Ok(IntelligenceEvent {
        id:r.get(0)?, snapshot_id:r.get(1)?, observed_at:r.get(2)?, category:r.get(3)?, event_type:r.get(4)?, subject:r.get(5)?, summary:r.get(6)?, before_value:r.get(7)?, after_value:r.get(8)?, evidence:r.get(9)?
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn intelligence_get_status(state: tauri::State<'_, IntelligenceState>) -> Result<IntelligenceStatus, String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    let paused: String = conn.query_row("SELECT value FROM settings WHERE key='paused'", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    let snapshot_count: u64 = conn.query_row("SELECT COUNT(*) FROM snapshots", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    let event_count: u64 = conn.query_row("SELECT COUNT(*) FROM events", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    let last_snapshot: Option<String> = conn.query_row("SELECT observed_at FROM snapshots ORDER BY id DESC LIMIT 1", [], |r| r.get(0)).ok();
    Ok(IntelligenceStatus { paused: paused=="true", snapshot_count, event_count, last_snapshot })
}

#[tauri::command]
pub fn intelligence_set_paused(state: tauri::State<'_, IntelligenceState>, paused: bool) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    conn.execute("UPDATE settings SET value=?1 WHERE key='paused'", [if paused {"true"} else {"false"}]).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn intelligence_list_folders(state: tauri::State<'_, IntelligenceState>) -> Result<Vec<MonitoredFolder>, String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    let mut stmt = conn.prepare("SELECT id,label,path FROM monitored_folders ORDER BY label").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok(MonitoredFolder { id:r.get(0)?, label:r.get(1)?, path:r.get(2)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn intelligence_add_folder(state: tauri::State<'_, IntelligenceState>, path: String) -> Result<MonitoredFolder, String> {
    if path.trim().is_empty() || path.len() > 4096 { return Err("Choose a valid folder.".into()); }
    let canonical = std::fs::canonicalize(&path).map_err(|_| "The selected folder could not be accessed.".to_string())?;
    if !canonical.is_dir() { return Err("Choose a folder, not a file.".into()); }
    let path_string = canonical.to_string_lossy().to_string();
    let mut hasher = Sha256::new(); hasher.update(path_string.to_lowercase().as_bytes());
    let id = format!("{:x}", hasher.finalize());
    let label = canonical.file_name().and_then(|n| n.to_str()).filter(|s| !s.is_empty()).unwrap_or("Selected folder").to_string();
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    conn.execute("INSERT OR REPLACE INTO monitored_folders(id,label,path) VALUES (?1,?2,?3)", params![id,label,path_string]).map_err(|e| e.to_string())?;
    Ok(MonitoredFolder { id, label, path: path_string })
}

#[tauri::command]
pub fn intelligence_remove_folder(state: tauri::State<'_, IntelligenceState>, id: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    conn.execute("DELETE FROM monitored_folders WHERE id=?1", [id]).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn intelligence_clear_history(state: tauri::State<'_, IntelligenceState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "Intelligence database is unavailable.".to_string())?;
    conn.execute("DELETE FROM snapshots", []).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;").map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn initializes_local_schema_and_settings() {
        let conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();
        let paused: String = conn.query_row("SELECT value FROM settings WHERE key='paused'", [], |r| r.get(0)).unwrap();
        assert_eq!(paused,"false");
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, DATABASE_SCHEMA_VERSION);
        let table_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('snapshots','observations','events','settings','monitored_folders')",
            [], |r| r.get(0)
        ).unwrap();
        assert_eq!(table_count, 5);
    }

    #[test]
    fn rejects_newer_database_schema() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA user_version=99;").unwrap();
        assert!(initialize_schema(&conn).unwrap_err().contains("newer than this app supports"));
    }
    #[test]
    fn formats_storage_sizes() {
        assert_eq!(format_bytes(1024),"1.0 KB");
        assert_eq!(format_bytes(1024*1024),"1.0 MB");
    }

    #[test]
    fn folder_measurement_counts_metadata_only() {
        let root = std::env::temp_dir().join(format!("burrow-memory-test-{}", std::process::id()));
        let nested = root.join("nested");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(root.join("one.bin"), vec![0u8; 17]).unwrap();
        std::fs::write(nested.join("two.bin"), vec![0u8; 29]).unwrap();

        let measured = measure_folder(&root).unwrap();
        assert_eq!(measured.bytes, 46);
        assert_eq!(measured.files, 2);
        assert!(measured.directories >= 1);
        assert!(!measured.truncated);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn folder_observation_never_contains_file_names() {
        let root = std::env::temp_dir().join(format!("burrow-memory-private-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("private-document-name.txt"), b"secret content").unwrap();
        let root_entry = MonitoredFolder { id: "folder-test".into(), label: "Selected folder".into(), path: root.to_string_lossy().to_string() };
        let observations = folder_observations(&[root_entry]);
        let serialized = serde_json::to_string(&observations[0].value).unwrap();
        assert!(!serialized.contains("private-document-name"));
        assert!(!serialized.contains("secret content"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
