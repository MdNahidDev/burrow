# Burrow — Windows PC cleaner & storage studio

React + TypeScript UI, optional local Express server, and a Tauri (Rust) desktop shell.

## Run in the browser (any OS, demo data)
```
npm install
npm run dev        # http://127.0.0.1:3000
```

## Build the Windows desktop app (.exe / installer)
Requires Node.js 20+, Rust (`winget install Rustlang.Rustup`) and the MSVC Build Tools + WebView2.
```
npm install
npm run tauri build
```
Installers appear in `src-tauri\target\release\bundle\`.
`npm run tauri dev` runs the native app with hot reload.

## Safety
The native cleaner only deletes inside an allowlist of cache/temp folders, never touches
virtual disks (.vhdx etc.), `.ssh`, Documents/Desktop/Pictures, and honours your protected
rules (`*` / `?` wildcards). Always use Dry-run first.

## What is real in the installed Windows app
- **Apps**: lists installed Win32 programs (from the Windows registry) and update availability.
  Uninstall opens each program's own uninstaller, then Burrow searches for leftover files and registry keys
  for review. The **Store apps** tab separately lists removable Microsoft Store / AppX packages for the
  signed-in Windows user. It skips packages marked non-removable and protected Windows components.
- **Deep Clean**: scans your real temp/cache folders, big installers in Downloads and developer
  build folders (node_modules, target, ...).
- **Analyzer**: maps a real folder on your PC (choose any folder with the picker).
- **Startup**: real startup programs; turning one off/on changes the same switch Task Manager uses.
- **Hardware health**: Status reads physical-drive health/reliability counters and battery capacity data
  when Windows and the device firmware expose them. Battery health is calculated from full-charge
  capacity divided by design capacity; it is not a laboratory measurement. Unsupported values stay blank.
- Store app removal is scoped to the current Windows user. Burrow does not use `-AllUsers` or remove
  provisioned packages; framework packages, packages marked `NonRemovable`, and protected Windows
  components (including Microsoft Store) are excluded.
- Some items (Windows Update cache, system startup items) need **Run as administrator**.

## New in this version
- **Clean** finds each app's caches on your PC: every Chrome, Edge and Brave profile, Firefox, Steam, Discord,
  Slack, VS Code, Cursor, package managers and Windows temp/crash/shader caches. It shows when an app
  (for example Chrome) is open, with a **Close it** button, keeps temp files from the last 3 days, and can
  empty the Recycle Bin. Only folders Burrow itself discovered can be deleted.
- **Analyze**: right-click any tile or row for *Copy path*, *Open in File Explorer*, *Move to Recycle Bin* or
  *Delete permanently* (both ask first). Rows show their share of the folder as a bar.
- **Duplicates**: files are compared by content (not name). Tick the copies you want to remove; one copy of
  each file is always kept, and every file is re-checked right before it is deleted.
- **Apps**: real program icons are shown for installed programs and startup items.

## Hardware data availability

Drive temperature, wear, power-on hours and error counters depend on the drive, controller and Windows
Storage Management provider. Battery design/full-charge capacity and cycle count depend on the ACPI
battery driver and firmware. A blank value means Windows did not provide that measurement; Burrow does
not estimate or substitute a fabricated sensor reading.

## Development checks

On the `feature/windows-health-and-appx` branch, the Windows workflow runs TypeScript checks and
builds the Tauri Windows app. Rust unit tests are also invoked in the workflow.


## Burrow Memory (Intelligence preview)

Burrow Memory adds a local, evidence-led history of selected system inventory:

- Manual snapshots of aggregate volume capacity/used space, installed desktop-app inventory and Windows startup entries.
- Optional snapshots of folders explicitly selected by the user, reporting aggregate bytes and item counts only.
- A change timeline for added, removed and changed observations, with expandable before/after evidence.
- Pause/resume controls, removal of monitored folder roots, and deletion of local snapshot history.
- A bounded history of the latest 100 snapshots.

Snapshots are stored in a SQLite database under the Tauri application data directory. The feature does not run background monitoring and does not collect file contents, file names, browser history, screenshots or keystrokes. Startup command strings are excluded because they may contain private arguments. Installed-app inventory is read from Windows uninstall registry entries and may omit portable apps and some Store apps. Folder paths are retained locally so selected roots can be scanned again; remove a root to stop future measurements. Folder scans skip links/reparse points and stop after 100,000 entries, 32 directory levels or 8 seconds. Inaccessible and truncated scans are explicitly marked; they are not treated as reliable size deltas. Volume and folder measurements describe observed metadata, not the cause of a change.

Open **Memory** in the main navigation. Select **Add folder** only for roots you want included, then choose **Take snapshot**. The first snapshot establishes a baseline; later snapshots compare observations.
