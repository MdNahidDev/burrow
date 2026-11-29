use serde::{Deserialize, Serialize};

use crate::native::run_powershell;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreApp {
    package_full_name: String,
    name: String,
    publisher: String,
    version: String,
    package_family_name: String,
    install_location: String,
    is_framework: bool,
    non_removable: bool,
}

const BLOCKED_PACKAGE_NAMES: &[&str] = &[
    "Microsoft.WindowsStore",
    "Microsoft.SecHealthUI",
    "Microsoft.Windows.ShellExperienceHost",
    "Microsoft.Windows.StartMenuExperienceHost",
    "Microsoft.DesktopAppInstaller",
    "Microsoft.VCLibs",
    "Microsoft.NET.Native",
    "Microsoft.UI.Xaml",
    "Microsoft.WindowsAppRuntime",
];

fn is_blocked_name(name: &str) -> bool {
    BLOCKED_PACKAGE_NAMES
        .iter()
        .any(|blocked| name.eq_ignore_ascii_case(blocked) || name.starts_with(&format!("{}.", blocked)))
}

#[tauri::command]
pub async fn list_store_apps() -> Result<Vec<StoreApp>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
$ErrorActionPreference = 'Stop'
$items = @(Get-AppxPackage | Where-Object {
    -not $_.IsFramework -and
    -not $_.IsResourcePackage -and
    -not $_.NonRemovable
} | ForEach-Object {
    [PSCustomObject]@{
        packageFullName = [string]$_.PackageFullName
        name = [string]$_.Name
        publisher = [string]$_.Publisher
        version = [string]$_.Version
        packageFamilyName = [string]$_.PackageFamilyName
        installLocation = [string]$_.InstallLocation
        isFramework = [bool]$_.IsFramework
        nonRemovable = [bool]$_.NonRemovable
    }
})
ConvertTo-Json -InputObject $items -Depth 3 -Compress
"#;
        let output = run_powershell(script, &[])?;
        let trimmed = output.trim();
        if trimmed.is_empty() || trimmed == "null" {
            return Ok(Vec::new());
        }
        let mut apps: Vec<StoreApp> = crate::parse_json_collection::<StoreApp>(trimmed)
            .map_err(|e| format!("Could not read Microsoft Store app inventory: {}", e))?;
        apps.retain(|app| {
            !app.is_framework && !app.non_removable && !is_blocked_name(&app.name)
        });
        apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(apps)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn valid_package_full_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && !value.starts_with('-')
        && value.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '=')
        })
}

#[tauri::command]
pub async fn remove_store_app(package_full_name: String) -> Result<String, String> {
    if !valid_package_full_name(&package_full_name) {
        return Err("Invalid Microsoft Store package identifier.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let encoded = package_full_name;
        let script = format!(r#"
$ErrorActionPreference = 'Stop'
$target = Get-AppxPackage | Where-Object {{ $_.PackageFullName -eq '{encoded}' }} | Select-Object -First 1
if ($null -eq $target) {{ throw 'This app is no longer installed for the current Windows user.' }}
if ($target.IsFramework -or $target.IsResourcePackage -or $target.NonRemovable) {{
    throw 'Windows has marked this package as protected. Burrow will not remove it.'
}}
$blocked = @({blocked})
$blockedMatch = $false
foreach ($blockedName in $blocked) {{
    if (($target.Name -ieq $blockedName) -or $target.Name.StartsWith(($blockedName + '.'), [StringComparison]::OrdinalIgnoreCase)) {{
        $blockedMatch = $true
        break
    }}
}}
if ($blockedMatch -or $target.Name -like 'Microsoft.VCLibs.*' -or $target.Name -like 'Microsoft.NET.Native.*' -or $target.Name -like 'Microsoft.UI.Xaml.*' -or $target.Name -like 'Microsoft.WindowsAppRuntime.*') {{
    throw 'This Windows component is protected. Burrow will not remove it.'
}}
Remove-AppxPackage -Package $target.PackageFullName -ErrorAction Stop
'Removed for the current Windows user.'
"#, encoded=encoded, blocked=BLOCKED_PACKAGE_NAMES.iter().map(|s| format!("'{}'", s)).collect::<Vec<_>>().join(","));
        run_powershell(&script, &[])
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_untrusted_package_identifiers() {
        assert!(valid_package_full_name("Microsoft.WindowsCamera_2024.1.1.0_x64__8wekyb3d8bbwe"));
        assert!(!valid_package_full_name("x'; Remove-Item C:\\ -Recurse"));
        assert!(!valid_package_full_name("-NoProfile"));
    }

    #[test]
    fn protects_windows_components() {
        assert!(is_blocked_name("Microsoft.WindowsStore"));
        assert!(is_blocked_name("Microsoft.VCLibs.140.00"));
        assert!(!is_blocked_name("Microsoft.WindowsCamera"));
    }
}
