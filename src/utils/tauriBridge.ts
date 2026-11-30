import { getTelemetryProfile } from '../data/osProfiles';
import type { TelemetrySnapshot } from '../types/burrow';

type TauriInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface CleanTargetInput {
  id: string;
  path: string;
  minAgeDays?: number;
}

export interface CleanScanResult {
  id: string;
  path: string;
  sizeBytes: number;
  itemCount: number;
}

export interface CleanActionReport {
  id: string;
  path: string;
  bytes: number;
  status: string;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn };
    __TAURI__?: { core?: { invoke?: TauriInvokeFn } };
  };
  return Boolean(w.__TAURI_INTERNALS__?.invoke || w.__TAURI__?.core?.invoke);
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const w = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn };
    __TAURI__?: { core?: { invoke?: TauriInvokeFn } };
  };
  const fn = w.__TAURI__?.core?.invoke ?? w.__TAURI_INTERNALS__?.invoke;
  if (!fn) {
    throw new Error('Tauri native runtime is not attached in this browser preview.');
  }
  return fn<T>(cmd, args);
}

export async function fetchWindowsTelemetry(): Promise<TelemetrySnapshot> {
  if (isTauriRuntime()) {
    // Real PC data only: if this fails the caller keeps the previous reading.
    return invokeTauri<TelemetrySnapshot>('get_system_telemetry');
  }
  return getTelemetryProfile('windows');
}


export interface NativeDriveHealth {
  deviceId: string;
  friendlyName: string;
  mediaType: string;
  busType: string;
  sizeBytes: number;
  healthStatus: string;
  operationalStatus: string;
  temperatureCelsius: number | null;
  wearPercent: number | null;
  powerOnHours: number | null;
  readErrorsTotal: number | null;
  writeErrorsTotal: number | null;
}


export interface NativeBatteryHealth {
  instanceName: string;
  deviceName: string;
  manufacturerName: string;
  chemistry: string;
  designedCapacityMwh: number | null;
  fullChargeCapacityMwh: number | null;
  remainingCapacityMwh: number | null;
  designedVoltageMv: number | null;
  voltageMv: number | null;
  cycleCount: number | null;
  charging: boolean | null;
  discharging: boolean | null;
  powerOnline: boolean | null;
  healthPercent: number | null;
  wearPercent: number | null;
}

export const getBatteryHealthTauri = () => invokeTauri<NativeBatteryHealth[]>('get_battery_health');

export const getDriveHealthTauri = () => invokeTauri<NativeDriveHealth[]>('get_drive_health');

export async function scanWindowsTargetsTauri(targets: CleanTargetInput[]): Promise<CleanScanResult[]> {
  return invokeTauri<CleanScanResult[]>('scan_windows_targets', { targets });
}

export async function cleanWindowsTargetsTauri(
  targets: CleanTargetInput[],
  dryRun: boolean,
  protectedPatterns: string[] = [],
): Promise<CleanActionReport[]> {
  return invokeTauri<CleanActionReport[]>('clean_windows_targets', {
    targets,
    dryRun,
    protectedPatterns,
  });
}

export async function runWindowsOptimizeTauri(taskId: string, dryRun: boolean): Promise<string> {
  return invokeTauri<string>('run_windows_optimize', { taskId, dryRun });
}

export async function runWingetUpgradeTauri(packageId: string, dryRun: boolean): Promise<string> {
  return invokeTauri<string>('run_winget_upgrade', { packageId, dryRun });
}

// ---- Native PC features (installed apps, updates, startup, scans) ----

export interface NativeLeftover {
  id: string;
  path: string;
  kind: string;
  sizeBytes: number;
  requiresAdmin: boolean;
}

export interface NativeApp {
  id: string;
  name: string;
  version: string;
  publisher: string;
  installLocation: string;
  binarySizeBytes: number;
  installedDaysAgo: number;
  iconPath?: string;
  leftovers: NativeLeftover[];
}

export interface NativeUpdate {
  id: string;
  name: string;
  version: string;
  available: string;
}

export interface NativeStartup {
  scope: string;
  name: string;
  command: string;
  publisher: string;
  enabled: boolean;
  iconPath?: string;
}

export interface NativeDownload {
  path: string;
  name: string;
  sizeBytes: number;
  modifiedDaysAgo: number;
}

export interface NativePurge {
  projectName: string;
  artifactType: string;
  framework: string;
  path: string;
  sizeBytes: number;
  staleDays: number;
  fileCount: number;
}

export interface NativeDiskNode {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  kind: 'directory' | 'file';
  modifiedDaysAgo: number;
  hashGroup?: string;
  children?: NativeDiskNode[];
}

export interface NativeAnalyzeResult {
  root: NativeDiskNode;
  scannedFiles: number;
  scannedDirs: number;
  truncated: boolean;
}


export interface NativeStoreApp {
  packageFullName: string;
  name: string;
  publisher: string;
  version: string;
  packageFamilyName: string;
  installLocation: string;
  isFramework: boolean;
  nonRemovable: boolean;
}

export const listStoreAppsTauri = () => invokeTauri<NativeStoreApp[]>('list_store_apps');
export const removeStoreAppTauri = (packageFullName: string) =>
  invokeTauri<string>('remove_store_app', { packageFullName });

export const listInstalledAppsTauri = () => invokeTauri<NativeApp[]>('list_installed_apps');
export const listInstalledAppsQuickTauri = () => invokeTauri<NativeApp[]>('list_installed_apps_quick');
export const uninstallAppTauri = (appId: string) => invokeTauri<string>('uninstall_app', { appId });
export const listAppUpdatesTauri = () => invokeTauri<NativeUpdate[]>('list_app_updates');
export const listStartupItemsTauri = () => invokeTauri<NativeStartup[]>('list_startup_items');
export const setStartupEnabledTauri = (scope: string, name: string, enabled: boolean) =>
  invokeTauri<string>('set_startup_enabled', { scope, name, enabled });
export const scanDownloadsTauri = () => invokeTauri<NativeDownload[]>('scan_downloads');
export const scanPurgeProjectsTauri = () => invokeTauri<NativePurge[]>('scan_purge_projects');
export const analyzePathTauri = (path: string) =>
  invokeTauri<NativeAnalyzeResult>('analyze_path', { path });
export const pickFolderTauri = () => invokeTauri<string | null>('pick_folder');

// ---- Deep leftover removal (files, folders, registry keys) ----

export interface LeftoverQuery {
  appId: string;
  name: string;
  publisher: string;
  installLocation: string;
  force: boolean;
}

export interface LeftoverItem {
  kind: 'folder' | 'file' | 'registry';
  path: string;
  sizeBytes: number;
  risk: 'safe' | 'review';
}

export interface LeftoverResult {
  path: string;
  ok: boolean;
  message: string;
}

export const findAppLeftoversTauri = (query: LeftoverQuery) =>
  invokeTauri<LeftoverItem[]>('find_app_leftovers', { query });
export const deleteAppLeftoversTauri = (query: LeftoverQuery, items: LeftoverItem[]) =>
  invokeTauri<LeftoverResult[]>('delete_app_leftovers', { query, items });

export const isElevatedTauri = () => invokeTauri<boolean>('is_elevated');
export const restartAsAdminTauri = () => invokeTauri<void>('restart_as_admin');

// ---- Smarter cleaning, file actions, duplicates and icons ----

export interface NativeDiscovered {
  id: string;
  title: string;
  description: string;
  category: string;
  path: string;
  displayPath: string;
  sizeBytes: number;
  itemCount: number;
  safety: 'safe' | 'moderate' | 'caution';
  requiresAdmin: boolean;
  holder: string | null;
  holderProcess: string | null;
  inUse: boolean;
  minAgeDays: number;
}

export interface TrashResult {
  path: string;
  ok: boolean;
  message: string;
}

export interface DupFile {
  path: string;
  name: string;
  modifiedDaysAgo: number;
}

export interface DupGroup {
  hash: string;
  sizeBytes: number;
  wastedBytes: number;
  files: DupFile[];
}

export interface DupResult {
  groups: DupGroup[];
  scannedFiles: number;
  truncated: boolean;
}

export const discoverCleanTargetsTauri = () => invokeTauri<NativeDiscovered[]>('discover_clean_targets');
export const quitAppTauri = (process: string) => invokeTauri<string>('quit_app', { process });
export const emptyRecycleBinTauri = () => invokeTauri<string>('empty_recycle_bin');
export const trashPathsTauri = (paths: string[], permanent: boolean) =>
  invokeTauri<TrashResult[]>('trash_paths', { paths, permanent });
export const revealInExplorerTauri = (path: string) => invokeTauri<void>('reveal_in_explorer', { path });
export const findDuplicatesTauri = (path: string) => invokeTauri<DupResult>('find_duplicates', { path });
export const deleteDuplicatesTauri = (items: { keep: string; delete: string[] }[], permanent: boolean) =>
  invokeTauri<TrashResult[]>('delete_duplicates', { items, permanent });
export const getAppIconsTauri = (items: { id: string; path: string }[]) =>
  invokeTauri<Record<string, string>>('get_app_icons', { items });


// ---- Burrow Memory: local snapshots, timeline and evidence ----
export interface MemoryEvent {
  id: number;
  snapshotId: number;
  observedAt: string;
  category: string;
  eventType: 'added' | 'removed' | 'changed' | string;
  subject: string;
  summary: string;
  beforeValue: string | null;
  afterValue: string | null;
  evidence: string;
}
export interface MemoryStatus {
  paused: boolean;
  snapshotCount: number;
  eventCount: number;
  lastSnapshot: string | null;
}
export interface MemorySnapshotResult {
  snapshotId: number;
  observedAt: string;
  observationCount: number;
  eventCount: number;
  baseline: boolean;
}
export const createMemorySnapshotTauri = () => invokeTauri<MemorySnapshotResult>('intelligence_create_snapshot');
export const listMemoryEventsTauri = (limit = 100) => invokeTauri<MemoryEvent[]>('intelligence_list_events', { limit });
export const getMemoryStatusTauri = () => invokeTauri<MemoryStatus>('intelligence_get_status');
export const setMemoryPausedTauri = (paused: boolean) => invokeTauri<void>('intelligence_set_paused', { paused });
export const clearMemoryHistoryTauri = () => invokeTauri<void>('intelligence_clear_history');
export interface MonitoredFolder { id: string; label: string; path: string }
export const listMemoryFoldersTauri = () => invokeTauri<MonitoredFolder[]>('intelligence_list_folders');
export const addMemoryFolderTauri = (path: string) => invokeTauri<MonitoredFolder>('intelligence_add_folder', { path });
export const removeMemoryFolderTauri = (id: string) => invokeTauri<void>('intelligence_remove_folder', { id });
export const pickFolderTauri = () => invokeTauri<string | null>('pick_folder');
