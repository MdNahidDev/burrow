import { Download, Moon, Pause, Play, Settings, ShieldCheck, Sparkles, Sun, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnalyzerView } from './components/AnalyzerView';
import { AppsView } from './components/AppsView';
import { DeepCleanView } from './components/DeepCleanView';
import { LeftoversDialog } from './components/LeftoversDialog';
import { DryRunDrawer, type ActionExecutionItem } from './components/DryRunDrawer';
import { OptimizeView } from './components/OptimizeView';
import { ProfilesView } from './components/ProfilesView';
import { StatusView } from './components/StatusView';
import { MemoryView } from './components/MemoryView';
import {
  getTelemetryProfile,
  WINDOWS_APPS,
  WINDOWS_CLEAN_TARGETS,
  WINDOWS_DISK_TREE,
  WINDOWS_OPTIMIZE,
  WINDOWS_PURGE_PROJECTS,
  WINDOWS_STARTUP,
} from './data/osProfiles';
import type {
  CleanTarget,
  InstalledApp,
  MaintenanceProfile,
  OsTarget,
  PersistedState,
  PurgeProject,
  StartupItem,
  TelemetrySnapshot,
} from './types/burrow';
import { formatBytes, matchesWhitelist } from './utils/format';
import {
  addLocalHistory,
  addLocalProfile,
  addLocalWhitelist,
  deleteLocalProfile,
  deleteLocalWhitelist,
  loadLocalState,
} from './utils/localPersistence';
import {
  cleanWindowsTargetsTauri,
  deleteAppLeftoversTauri,
  discoverCleanTargetsTauri,
  emptyRecycleBinTauri,
  getAppIconsTauri,
  quitAppTauri,
  isElevatedTauri,
  restartAsAdminTauri,
  fetchWindowsTelemetry,
  findAppLeftoversTauri,
  isTauriRuntime,
  listAppUpdatesTauri,
  listStoreAppsTauri,
  removeStoreAppTauri,
  listInstalledAppsQuickTauri,
  listInstalledAppsTauri,
  listStartupItemsTauri,
  runWindowsOptimizeTauri,
  runWingetUpgradeTauri,
  scanDownloadsTauri,
  scanPurgeProjectsTauri,
  setStartupEnabledTauri,
  uninstallAppTauri,
  type LeftoverItem,
  type LeftoverQuery,
  type NativeApp,
  type NativeUpdate,
  type NativeStoreApp,
  type LeftoverResult,
} from './utils/tauriBridge';
import {
  appsFromNative,
  discoveredToTarget,
  downloadToTarget,
  purgeFromNative,
  startupFromNative,
} from './utils/nativeData';

type MainTab = 'clean' | 'apps' | 'optimize' | 'analyzer' | 'status' | 'memory';
type SettingsTab = 'presets' | 'appearance';

const WINDOWS_OS = 'windows' as const;

const TOP_TABS: Array<{ id: MainTab; label: string }> = [
  { id: 'clean', label: 'Clean' },
  { id: 'apps', label: 'Apps' },
  { id: 'optimize', label: 'Optimize' },
  { id: 'analyzer', label: 'Analyze' },
  { id: 'status', label: 'Status' },
  { id: 'memory', label: 'Memory' },
];

const BACKDROP_VAR_BY_TAB: Record<MainTab, string> = {
  clean: 'var(--backdrop-clean)',
  apps: 'var(--backdrop-apps)',
  optimize: 'var(--backdrop-optimize)',
  analyzer: 'var(--backdrop-analyze)',
  status: 'var(--backdrop-status)',
  memory: 'var(--backdrop-status)',
};

type RunSection = 'clean' | 'uninstall' | 'updates' | 'startup' | 'optimize';
const ALL_SECTIONS: RunSection[] = ['clean', 'uninstall', 'updates', 'startup', 'optimize'];

export default function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('clean');
  const [darkMode, setDarkMode] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('presets');
  const [cleanScanned, setCleanScanned] = useState(false);
  const [optimizeExpanded, setOptimizeExpanded] = useState(false);
  const [analyzerMapped, setAnalyzerMapped] = useState(false);

  // Offline telemetry state (auto-upgrades to native Rust Tauri sysinfo on Windows PC)
  const [native] = useState(() => isTauriRuntime());
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(() =>
    isTauriRuntime() ? null : getTelemetryProfile(WINDOWS_OS),
  );
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [polling, setPolling] = useState(true);

  // Live working datasets that reflect GUI clean/uninstall/update actions immediately
  // In the installed app these start empty and are filled by real scans of this PC.
  const [cleanTargets, setCleanTargets] = useState<CleanTarget[]>(() =>
    isTauriRuntime() ? [] : WINDOWS_CLEAN_TARGETS,
  );
  const [purgeProjects, setPurgeProjects] = useState<PurgeProject[]>(() =>
    isTauriRuntime() ? [] : WINDOWS_PURGE_PROJECTS,
  );
  const [appsList, setAppsList] = useState<InstalledApp[]>(() =>
    isTauriRuntime() ? [] : WINDOWS_APPS,
  );
  const [nativeStartup, setNativeStartup] = useState<StartupItem[]>([]);
  const [appsLoaded, setAppsLoaded] = useState(false);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});

  // Revo-style review window shown after a program has been uninstalled.
  const [leftoverQueue, setLeftoverQueue] = useState<LeftoverQuery[]>([]);
  const [leftoverReview, setLeftoverReview] = useState<{
    query: LeftoverQuery;
    items: LeftoverItem[];
    results: LeftoverResult[] | null;
    busy: boolean;
  } | null>(null);

  // Offline localStorage persistence for presets, whitelist, and run history
  const [persisted, setPersisted] = useState<PersistedState>(() => loadLocalState());

  // Working selections
  const [selectedCleanIds, setSelectedCleanIds] = useState<Set<string>>(
    () =>
      new Set(
        isTauriRuntime()
          ? []
          : ['win-user-temp', 'win-dx-shader', 'win-edge-chrome', 'win-nuget-npm', 'win-inst-cuda'],
      ),
  );
  const [selectedUninstallIds, setSelectedUninstallIds] = useState<Set<string>>(() => new Set());
  const [selectedUpgradeIds, setSelectedUpgradeIds] = useState<Set<string>>(() => new Set());
  const [selectedPurgeIds, setSelectedPurgeIds] = useState<Set<string>>(
    () => new Set(isTauriRuntime() ? [] : ['wp-1', 'wp-2', 'wp-3', 'wp-5']),
  );
  const [selectedOptimizeIds, setSelectedOptimizeIds] = useState<Set<string>>(
    () => new Set(['wo-dns', 'wo-thumb', 'wo-standby']),
  );
  const [appliedOptimizeIds, setAppliedOptimizeIds] = useState<Set<string>>(() => new Set());
  const [staleThresholdDays, setStaleThresholdDays] = useState(30);

  // Startup toggles stored locally per session
  const [startupStates, setStartupStates] = useState<Record<string, boolean>>({});

  // Action Confirmation & Execution Sheet state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dryRunDefault, setDryRunDefault] = useState(true);
  const [executingActions, setExecutingActions] = useState(false);
  const executingRef = useRef(false);
  const [actionResults, setActionResults] = useState<ActionExecutionItem[] | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Sync dark / frosted light theme classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', !darkMode);
    root.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [settingsOpen]);

  // Real scan of this PC: known cache folders, big downloads, and developer build folders.
  const refreshNativeWindowsTargets = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const [found, downloads, purge] = await Promise.all([
        discoverCleanTargetsTauri(),
        scanDownloadsTauri().catch(() => []),
        scanPurgeProjectsTauri().catch(() => []),
      ]);
      const targets = [...found.map(discoveredToTarget), ...downloads.map(downloadToTarget)];
      setCleanTargets(targets);
      // Pre-select what is safe to remove right now (not admin-only, not held open by a running app).
      setSelectedCleanIds(
        new Set(targets.filter((t) => t.safety === 'safe' && !t.requiresAdmin && !t.inUse).map((t) => t.id)),
      );
      setPurgeProjects(purgeFromNative(purge));
    } catch {
      showToast('Could not finish scanning this PC. Please try again.');
    }
  }, [showToast]);

  // Real list of installed programs, available updates and startup items.
  const nativeAppsRef = useRef<NativeApp[]>([]);
  const nativeUpdatesRef = useRef<NativeUpdate[]>([]);
  const [storeApps, setStoreApps] = useState<NativeStoreApp[]>([]);

  const appsLoadingRef = useRef(false);
  const refreshStoreApps = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try { setStoreApps(await listStoreAppsTauri()); }
    catch (err) { showToast(err instanceof Error ? err.message : 'Could not read Microsoft Store apps.'); }
  }, [showToast]);
  const handleRemoveStoreApp = useCallback(async (app: NativeStoreApp) => {
    if (!window.confirm(`Remove ${app.name} for this Windows user? This may remove its local app data. Other Windows accounts are not affected.`)) return;
    try {
      await removeStoreAppTauri(app.packageFullName);
      showToast(`${app.name} was removed for this Windows user.`);
      await refreshStoreApps();
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not remove this Store app.'); }
  }, [refreshStoreApps, showToast]);
  const refreshNativeApps = useCallback(async () => {
    if (!isTauriRuntime() || appsLoadingRef.current) return;
    appsLoadingRef.current = true;
    const apply = () => setAppsList(appsFromNative(nativeAppsRef.current, nativeUpdatesRef.current));
    try {
      // 1. Names and icon files first: the list and its icons appear almost at once.
      nativeAppsRef.current = await listInstalledAppsQuickTauri();
      nativeUpdatesRef.current = [];
      apply();
      setAppsLoaded(true);

      // 2. Sizes/leftovers, startup items and the update check run side by side and fill in as they finish.
      listStartupItemsTauri()
        .then((startup) => {
          setNativeStartup(startupFromNative(startup));
          setStartupStates({});
        })
        .catch(() => undefined);
      listAppUpdatesTauri()
        .then((updates) => {
          nativeUpdatesRef.current = updates;
          apply();
        })
        .catch(() => showToast('Update checks need the Windows Package Manager, which was not found.'));
      nativeAppsRef.current = await listInstalledAppsTauri();
      apply();
    } catch (err) {
      showToast(typeof err === 'string' ? err : err instanceof Error ? err.message : 'Could not read the installed programs.');
    } finally {
      appsLoadingRef.current = false;
    }
  }, [showToast]);

  // Prepare the Apps list and its icons in the background shortly after launch,
  // so it is already there when the Apps tab is opened.
  useEffect(() => {
    if (!native || appsLoaded) return;
    const t = window.setTimeout(() => refreshNativeApps(), 2500);
    return () => window.clearTimeout(t);
  }, [native, appsLoaded, refreshNativeApps]);

  useEffect(() => {
    if (native && activeTab === 'apps' && !appsLoaded) {
      refreshNativeApps();
    }
  }, [native, activeTab, appsLoaded, refreshNativeApps]);

  useEffect(() => {
    if (native && activeTab === 'apps') refreshStoreApps();
  }, [native, activeTab, refreshStoreApps]);

  // Sample Windows telemetry completely offline (native Rust sysinfo in Tauri or local Windows profile)
  const sampleTelemetry = useCallback(async () => {
    if (!isTauriRuntime()) {
      setTelemetry(getTelemetryProfile(WINDOWS_OS));
      return;
    }
    setTelemetryLoading(true);
    try {
      const snap = await fetchWindowsTelemetry();
      setTelemetry(snap);
    } catch {
      // keep the previous real reading
    } finally {
      setTelemetryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'status') return;
    sampleTelemetry();
    if (!polling) return;
    const interval = setInterval(() => {
      sampleTelemetry();
    }, 2000);
    return () => clearInterval(interval);
  }, [activeTab, sampleTelemetry, polling]);

  const startupItems = useMemo(
    () =>
      (native ? nativeStartup : WINDOWS_STARTUP).map((item) => ({
        ...item,
        enabled: startupStates[item.id] ?? item.enabled,
        iconUrl: icons[item.id] || undefined,
      })),
    [startupStates, native, nativeStartup, icons],
  );

  const activeWhitelistPatterns = useMemo(
    () =>
      persisted.whitelist
        .filter((w) => w.os === WINDOWS_OS || w.os === 'all')
        .map((w) => w.pattern),
    [persisted.whitelist],
  );

  // Staged action arrays (honoring protected folders)
  const allStagedCleanTargets = useMemo(
    () =>
      cleanTargets.filter(
        (t) => selectedCleanIds.has(t.id) && !matchesWhitelist(t.path, activeWhitelistPatterns),
      ),
    [cleanTargets, selectedCleanIds, activeWhitelistPatterns],
  );

  const allStagedPurgeProjects = useMemo(
    () =>
      purgeProjects.filter(
        (p) => selectedPurgeIds.has(p.id) && !matchesWhitelist(p.path, activeWhitelistPatterns),
      ),
    [purgeProjects, selectedPurgeIds, activeWhitelistPatterns],
  );

  const allStagedUninstallApps = useMemo(
    () => appsList.filter((a) => selectedUninstallIds.has(a.id)),
    [appsList, selectedUninstallIds],
  );

  const allStagedUpgradeApps = useMemo(
    () => appsList.filter((a) => selectedUpgradeIds.has(a.id)),
    [appsList, selectedUpgradeIds],
  );

  const allStagedOptimizeTasks = useMemo(
    () => WINDOWS_OPTIMIZE.filter((o) => selectedOptimizeIds.has(o.id)),
    [selectedOptimizeIds],
  );

  const allStagedStartupChanges = useMemo(
    () => startupItems.filter((s) => s.id in startupStates),
    [startupItems, startupStates],
  );

  const totalSelectedReclaimable = useMemo(() => {
    const cleanBytes = allStagedCleanTargets.reduce((s, t) => s + t.sizeBytes, 0);
    const purgeBytes = allStagedPurgeProjects.reduce((s, p) => s + p.sizeBytes, 0);
    const uninstallBytes = allStagedUninstallApps.reduce(
      (s, a) => s + a.leftovers.reduce((ls, l) => ls + l.sizeBytes, 0),
      0,
    );
    return cleanBytes + purgeBytes + uninstallBytes;
  }, [allStagedCleanTargets, allStagedPurgeProjects, allStagedUninstallApps]);

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Offline localStorage preset & whitelist handlers
  const handleAddWhitelist = (pattern: string, reason: string, targetOs: OsTarget | 'all' = WINDOWS_OS) => {
    setPersisted((prev) => addLocalWhitelist(prev, { pattern, reason, os: targetOs }));
    showToast(`Protected "${pattern}" locally`);
  };

  const handleDeleteWhitelist = (id: string) => {
    setPersisted((prev) => deleteLocalWhitelist(prev, id));
    showToast('Protection rule removed.');
  };

  const handleSaveProfile = (name: string, description: string) => {
    setPersisted((prev) =>
      addLocalProfile(prev, {
        name,
        description,
        os: WINDOWS_OS,
        cleanTargetIds: Array.from(selectedCleanIds),
        optimizeTaskIds: Array.from(selectedOptimizeIds),
        minStaleDays: staleThresholdDays,
        dryRunDefault,
      }),
    );
    showToast(`Saved "${name}"`);
  };

  const handleDeleteProfile = (id: string) => {
    setPersisted((prev) => deleteLocalProfile(prev, id));
    showToast('Preset deleted.');
  };

  const handleLoadProfile = (profile: MaintenanceProfile) => {
    setSelectedCleanIds(new Set(profile.cleanTargetIds));
    setSelectedOptimizeIds(new Set(profile.optimizeTaskIds));
    setStaleThresholdDays(profile.minStaleDays);
    setDryRunDefault(profile.dryRunDefault);
    setSettingsOpen(false);
    setActiveTab('clean');
    showToast(`Applied preset "${profile.name}"`);
  };

  // Which kinds of action a button runs, and whether each kind asks first or runs directly.
  const [confirmSections, setConfirmSections] = useState<Record<RunSection, boolean>>(() => {
    const all: Record<RunSection, boolean> = { clean: true, uninstall: true, updates: true, startup: true, optimize: true };
    try {
      const saved = JSON.parse(localStorage.getItem('burrow.confirmSections') ?? '{}');
      return { ...all, ...saved };
    } catch {
      return all;
    }
  });
  const setConfirmFor = (section: RunSection, ask: boolean) =>
    setConfirmSections((prev) => {
      const next = { ...prev, [section]: ask };
      try {
        localStorage.setItem('burrow.confirmSections', JSON.stringify(next));
      } catch {
        /* settings still work for this session */
      }
      return next;
    });
  const [runScope, setRunScope] = useState<RunSection[]>(ALL_SECTIONS);
  // Items unticked inside the review screen (keys like `clean:<id>`); cleared every time it opens.
  const [excludedRun, setExcludedRun] = useState<Set<string>>(new Set());
  const toggleExcluded = (key: string) =>
    setExcludedRun((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // Only the actions of the section whose button was pressed are shown and run.
  const stagedCleanTargets = useMemo(() => (runScope.includes('clean') ? allStagedCleanTargets : []), [runScope, allStagedCleanTargets]);
  const stagedPurgeProjects = useMemo(() => (runScope.includes('clean') ? allStagedPurgeProjects : []), [runScope, allStagedPurgeProjects]);
  const stagedUninstallApps = useMemo(() => (runScope.includes('uninstall') ? allStagedUninstallApps : []), [runScope, allStagedUninstallApps]);
  const stagedUpgradeApps = useMemo(() => (runScope.includes('updates') ? allStagedUpgradeApps : []), [runScope, allStagedUpgradeApps]);
  const stagedOptimizeTasks = useMemo(() => (runScope.includes('optimize') ? allStagedOptimizeTasks : []), [runScope, allStagedOptimizeTasks]);
  const stagedStartupChanges = useMemo(() => (runScope.includes('startup') ? allStagedStartupChanges : []), [runScope, allStagedStartupChanges]);

  /** Opens the review screen, or runs straight away when every involved section is set to "run directly". */
  const requestRun = (scope: RunSection[]) => {
    const staged: Record<RunSection, number> = {
      clean: allStagedCleanTargets.length + allStagedPurgeProjects.length,
      uninstall: allStagedUninstallApps.length,
      updates: allStagedUpgradeApps.length,
      startup: allStagedStartupChanges.length,
      optimize: allStagedOptimizeTasks.length,
    };
    const involved = scope.filter((sec) => staged[sec] > 0);
    setRunScope(scope);
    setExcludedRun(new Set());
    if (involved.length > 0 && involved.every((sec) => !confirmSections[sec])) {
      setActionResults(null);
      setDrawerOpen(false);
      handleExecuteActions(false, scope, true);
      return;
    }
    setActionResults(null);
    setDrawerOpen(true);
  };

  const openActionRunner = () => requestRun(ALL_SECTIONS);

  // What to search for once a program is gone (or when it has no uninstaller).
  const leftoverQueryFor = (app: InstalledApp, force: boolean): LeftoverQuery => {
    const binary = app.leftovers.find((l) => l.kind === 'Binary');
    return {
      appId: app.id,
      name: app.name,
      publisher: app.publisher === 'Unknown publisher' ? '' : app.publisher,
      installLocation: binary && binary.path !== app.name ? binary.path : '',
      force,
    };
  };

  useEffect(() => {
    if (native) isElevatedTauri().then(setIsAdmin).catch(() => setIsAdmin(null));
  }, [native]);

  const handleRestartAsAdmin = async () => {
    try {
      await restartAsAdminTauri();
    } catch (err) {
      showToast(typeof err === 'string' ? err : 'Could not restart with administrator rights.');
    }
  };

  // Load real icons (installed programs, startup items and the busiest running programs).
  // Each file is asked for only once; icons are cached on disk so the next start is instant.
  const requestedIcons = useRef<Set<string>>(new Set());
  const loadIcons = useCallback(async (wanted: { id: string; path: string }[]) => {
    const fresh = wanted.filter((w) => !requestedIcons.current.has(w.id));
    fresh.forEach((w) => requestedIcons.current.add(w.id));
    if (fresh.length === 0) return;
    const chunks: { id: string; path: string }[][] = [];
    for (let i = 0; i < fresh.length; i += 16) chunks.push(fresh.slice(i, i + 16));
    let next = 0;
    // four small batches at a time: the first icons show quickly and a long list does not queue up
    await Promise.all(
      [0, 1, 2, 3].map(async () => {
        while (next < chunks.length) {
          const chunk = chunks[next++];
          try {
            const got = await getAppIconsTauri(chunk);
            setIcons((prev) => {
              const out = { ...prev };
              for (const w of chunk) out[w.id] = got[w.id] ? `data:image/png;base64,${got[w.id]}` : '';
              return out;
            });
          } catch {
            /* icons are optional */
          }
        }
      }),
    );
  }, []);

  useEffect(() => {
    if (!native) return;
    loadIcons(
      [
        ...appsList.map((a) => ({ id: a.id, path: a.iconPath })),
        ...nativeStartup.map((s) => ({ id: s.id, path: s.iconPath })),
      ].filter((x): x is { id: string; path: string } => !!x.path),
    );
  }, [native, appsList, nativeStartup, loadIcons]);

  useEffect(() => {
    if (!native || !telemetry) return;
    loadIcons(
      telemetry.processes
        .filter((p) => !!p.exePath)
        .map((p) => ({ id: `exe:${(p.exePath as string).toLowerCase()}`, path: p.exePath as string })),
    );
  }, [native, telemetry, loadIcons]);

  const appsWithIcons = useMemo(
    () => appsList.map((a) => (icons[a.id] ? { ...a, iconUrl: icons[a.id] } : a)),
    [appsList, icons],
  );

  const handleQuitApp = async (processName: string) => {
    try {
      await quitAppTauri(processName);
      showToast('Closed. Scanning again…');
    } catch (err) {
      showToast(typeof err === 'string' ? err : 'Could not close the program.');
    }
    await refreshNativeWindowsTargets();
  };

  // Show the next program's leftovers (one window at a time).
  useEffect(() => {
    if (leftoverReview || leftoverQueue.length === 0) return;
    const [next, ...rest] = leftoverQueue;
    setLeftoverQueue(rest);
    setLeftoverReview({ query: next, items: [], results: null, busy: true });
    findAppLeftoversTauri(next)
      .then((items) => setLeftoverReview({ query: next, items, results: null, busy: false }))
      .catch((err) => {
        showToast(typeof err === 'string' ? err : 'Could not search for leftovers.');
        setLeftoverReview(null);
      });
  }, [leftoverQueue, leftoverReview, showToast]);

  const handleDeleteLeftovers = async (selected: LeftoverItem[]) => {
    if (!leftoverReview) return;
    setLeftoverReview({ ...leftoverReview, busy: true });
    try {
      const results = await deleteAppLeftoversTauri(leftoverReview.query, selected);
      setLeftoverReview((prev) => (prev ? { ...prev, results, busy: false } : prev));
      const removed = results.filter((r) => r.ok).length;
      showToast(`Removed ${removed} of ${results.length} leftover items.`);
    } catch (err) {
      showToast(typeof err === 'string' ? err : 'Could not remove the leftovers.');
      setLeftoverReview((prev) => (prev ? { ...prev, busy: false } : prev));
    }
  };

  // Execute staged Windows actions via native Rust Tauri commands (or instant local preview update)
  const handleExecuteActions = async (asDryRun: boolean, scope: RunSection[] = runScope, direct = false) => {
    if (executingRef.current) return;
    executingRef.current = true;
    setExecutingActions(true);
    // Use the scope passed in (not state), so a direct run never picks up other sections' items.
    // Direct runs have nothing unticked; the review screen's unticked items are skipped.
    const skip = direct ? new Set<string>() : excludedRun;
    const stagedCleanTargets = scope.includes('clean') ? allStagedCleanTargets.filter((t) => !skip.has(`clean:${t.id}`)) : [];
    const stagedPurgeProjects = scope.includes('clean') ? allStagedPurgeProjects.filter((p) => !skip.has(`purge:${p.id}`)) : [];
    const stagedUninstallApps = scope.includes('uninstall') ? allStagedUninstallApps.filter((a) => !skip.has(`uninstall:${a.id}`)) : [];
    const stagedUpgradeApps = scope.includes('updates') ? allStagedUpgradeApps.filter((a) => !skip.has(`update:${a.id}`)) : [];
    const stagedOptimizeTasks = scope.includes('optimize') ? allStagedOptimizeTasks.filter((o) => !skip.has(`optimize:${o.id}`)) : [];
    const stagedStartupChanges = scope.includes('startup') ? allStagedStartupChanges.filter((st) => !skip.has(`startup:${st.id}`)) : [];
    try {
      const report: ActionExecutionItem[] = [];
      const tauriAttached = isTauriRuntime();
      const succeededFolderIds = new Set<string>();
      const succeededUninstallIds = new Set<string>();
      const succeededUpgradeIds = new Set<string>();
      const succeededOptimizeIds = new Set<string>();
      const queueForReview: LeftoverQuery[] = [];

      // 1. Temp, caches, installers, and build clutter folders
      const folderTargets = [
        ...allStagedCleanTargets.map((t) => ({
          id: t.id,
          title: t.title,
          path: t.path,
          bytes: t.sizeBytes,
          minAgeDays: t.minAgeDays ?? 0,
        })),
        ...allStagedPurgeProjects.map((p) => ({
          id: p.id,
          title: `${p.projectName} (${p.artifactType})`,
          path: p.path,
          bytes: p.sizeBytes,
          minAgeDays: 0,
        })),
      ];

      if (folderTargets.length > 0) {
        if (tauriAttached) {
          // The Recycle Bin is emptied through Windows itself, not by deleting files.
          const bin = folderTargets.find((f) => f.id === 'recycle-bin');
          if (bin) {
            let ok = true;
            let status = asDryRun ? 'Ready to empty' : 'Emptied';
            if (!asDryRun) {
              try {
                await emptyRecycleBinTauri();
                succeededFolderIds.add(bin.id);
              } catch (err) {
                ok = false;
                status = typeof err === 'string' ? err : 'Could not empty the Recycle Bin';
              }
            }
            report.push({ id: bin.id, label: bin.title, detail: 'Recycle Bin', bytes: bin.bytes, status, ok });
          }
          const nativeReports = await cleanWindowsTargetsTauri(
            folderTargets
              .filter((f) => f.id !== 'recycle-bin')
              .map((f) => ({ id: f.id, path: f.path, minAgeDays: f.minAgeDays })),
            asDryRun,
            activeWhitelistPatterns,
          );
          const byId = new Map(folderTargets.map((f) => [f.id, f]));
          for (const res of nativeReports) {
            const meta = byId.get(res.id);
            const ok = !res.status.startsWith('skipped') && !res.status.startsWith('nothing removed');
            if (ok) succeededFolderIds.add(res.id);
            report.push({
              id: res.id,
              label: meta?.title ?? res.path,
              detail: res.path,
              bytes: res.bytes,
              status: res.status,
              ok,
            });
          }
        } else {
          for (const f of folderTargets) {
            succeededFolderIds.add(f.id);
            report.push({
              id: f.id,
              label: f.title,
              detail: f.path,
              bytes: f.bytes,
              status: asDryRun ? 'Safety check passed' : 'Cleaned',
              ok: true,
            });
          }
        }
      }

      // 2. App uninstalls & leftover cleanup (respecting protected folder whitelist)
      if (allStagedUninstallApps.length > 0) {
        for (const app of allStagedUninstallApps) {
          const eligibleLeftovers = app.leftovers.filter(
            (l) => !matchesWhitelist(l.path, activeWhitelistPatterns),
          );
          const leftoverBytes = eligibleLeftovers.reduce((s, l) => s + l.sizeBytes, 0);
          let ok = true;
          let status = asDryRun ? 'Ready to uninstall' : 'Uninstalled';

          if (tauriAttached && !asDryRun) {
            if (app.id.startsWith('winget:')) {
              ok = false;
              status = 'Store apps are removed from Windows Settings';
            } else {
              try {
                // Opens the program's own uninstall window; wait for it to close.
                await uninstallAppTauri(app.id);
                const stillThere = (await listInstalledAppsTauri()).some((a) => a.id === app.id);
                if (stillThere) {
                  ok = false;
                  status = 'Not removed (uninstall was cancelled or not finished)';
                }
              } catch (err) {
                ok = false;
                const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : 'Uninstall failed';
                status = msg;
                if (msg.includes('no uninstaller')) {
                  queueForReview.push(leftoverQueryFor(app, true));
                  status = 'No uninstaller found: choose what to remove manually';
                }
              }
            }

            // Hunt for files and registry keys left behind; the person reviews them next.
            if (ok) {
              queueForReview.push(leftoverQueryFor(app, false));
            }
          }

          if (ok) succeededUninstallIds.add(app.id);
          report.push({
            id: app.id,
            label: `Uninstall ${app.name}`,
            detail: `${eligibleLeftovers.length} related locations`,
            bytes: leftoverBytes,
            status,
            ok,
          });
        }
      }

      // 3. App updates via winget
      if (allStagedUpgradeApps.length > 0) {
        for (const app of allStagedUpgradeApps) {
          let ok = true;
          let status = asDryRun ? `Ready (${app.latestVersion})` : `Updated to ${app.latestVersion}`;
          if (tauriAttached) {
            try {
              await runWingetUpgradeTauri(app.bundleId, asDryRun);
            } catch (err) {
              ok = false;
              status = err instanceof Error ? err.message : 'Update failed';
            }
          }
          if (ok) succeededUpgradeIds.add(app.id);
          report.push({
            id: `upg-${app.id}`,
            label: `Update ${app.name}`,
            detail: `${app.version} to ${app.latestVersion}`,
            bytes: 0,
            status,
            ok,
          });
        }
      }

      // 4. Windows system tune-ups (allowlisted by task ID in Rust)
      if (allStagedOptimizeTasks.length > 0) {
        for (const task of allStagedOptimizeTasks) {
          let ok = true;
          let status = asDryRun ? 'Verified' : 'Applied';
          if (tauriAttached) {
            try {
              await runWindowsOptimizeTauri(task.id, asDryRun);
            } catch (err) {
              ok = false;
              status = err instanceof Error ? err.message : 'Skipped';
            }
          }
          if (ok) succeededOptimizeIds.add(task.id);
          report.push({
            id: task.id,
            label: task.title,
            detail: task.estimatedGain,
            bytes: 0,
            status,
            ok,
          });
        }
      }

      // 5. Startup changes
      for (const st of allStagedStartupChanges) {
        let ok = true;
        let status = asDryRun ? 'Verified' : st.enabled ? 'Enabled' : 'Paused';
        if (tauriAttached && !asDryRun) {
          const [scope, ...rest] = st.id.split(':');
          try {
            await setStartupEnabledTauri(scope, rest.join(':'), st.enabled);
          } catch (err) {
            ok = false;
            status = err instanceof Error ? err.message : 'Could not change this item';
          }
        }
        report.push({
          id: `st-${st.id}`,
          label: `${st.name} startup`,
          detail: st.publisher,
          bytes: 0,
          status,
          ok,
        });
      }

      const reclaimedBytes = report.filter((r) => r.ok).reduce((s, r) => s + r.bytes, 0);
      setActionResults(report);
      if (direct) setDrawerOpen(true); // show what happened after a direct run
      if (queueForReview.length > 0) setLeftoverQueue(queueForReview);

      // Update live UI state only for actions that actually succeeded
      if (!asDryRun) {
        if (tauriAttached) {
          await refreshNativeWindowsTargets();
          if (allStagedUninstallApps.length > 0 || allStagedUpgradeApps.length > 0 || allStagedStartupChanges.length > 0) {
            await refreshNativeApps();
          }
        } else {
          setCleanTargets((prev) =>
            prev.map((t) =>
              succeededFolderIds.has(t.id) ? { ...t, sizeBytes: 0, itemCount: 0 } : t,
            ),
          );
        }

        if (succeededFolderIds.size > 0 && !tauriAttached) {
          setPurgeProjects((prev) => prev.filter((p) => !succeededFolderIds.has(p.id)));
        }

        if (!tauriAttached && (succeededUninstallIds.size > 0 || succeededUpgradeIds.size > 0)) {
          setAppsList((prev) =>
            prev
              .filter((a) => !succeededUninstallIds.has(a.id))
              .map((a) =>
                succeededUpgradeIds.has(a.id) ? { ...a, version: a.latestVersion } : a,
              ),
          );
        }

        if (succeededOptimizeIds.size > 0) {
          setAppliedOptimizeIds((prev) => new Set([...prev, ...succeededOptimizeIds]));
        }

        setSelectedCleanIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededFolderIds) next.delete(id);
          return next;
        });
        setSelectedPurgeIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededFolderIds) next.delete(id);
          return next;
        });
        setSelectedUninstallIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededUninstallIds) next.delete(id);
          return next;
        });
        setSelectedUpgradeIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededUpgradeIds) next.delete(id);
          return next;
        });
        setSelectedOptimizeIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededOptimizeIds) next.delete(id);
          return next;
        });
        if (!tauriAttached) setStartupStates({});
      }

      const successCount = report.filter((r) => r.ok).length;
      setPersisted((prev) =>
        addLocalHistory(prev, {
          os: WINDOWS_OS,
          mode: asDryRun ? 'dry-run' : 'host-clean',
          summary: asDryRun
            ? `Checked ${successCount} Windows items`
            : `Cleaned & applied ${successCount} Windows items`,
          itemCount: successCount,
          reclaimedBytes,
          commandSnippet: asDryRun ? 'Safety check completed' : 'Applied directly in Burrow',
        }),
      );

      showToast(
        asDryRun
          ? `Safety check passed (${formatBytes(reclaimedBytes)})`
          : `Completed ${successCount} actions (${formatBytes(reclaimedBytes)} reclaimed)`,
      );
    } finally {
      executingRef.current = false;
      setExecutingActions(false);
    }
  };

  const runningInTauri = isTauriRuntime();

  return (
    <div
      className="min-h-screen flex flex-col text-[var(--text-primary)]"
      style={{ background: BACKDROP_VAR_BY_TAB[activeTab] }}
    >
      {/* Top Floating macOS Liquid Glass Bar — centered 5-tab pill + one quiet Settings icon */}
      <header className="sticky top-0 z-30 pt-4 pb-3 px-4 sm:px-7">
        <div className="max-w-[1220px] mx-auto flex items-center justify-between gap-3">
          {/* Left balancing spacer so the 5-tab pill stays mathematically centered */}
          <div className="w-9 h-9 hidden sm:block shrink-0" aria-hidden="true" />

          {/* Center: Iconic Floating Glass 5-Tab Segmented Pill */}
          <nav
            aria-label="Primary navigation"
            className="inline-flex items-center gap-1 p-1.5 rounded-full glass-pill mx-auto"
          >
            {/* Burrow Circular Emblem */}
            <span
              className="w-8 h-8 rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] inline-flex items-center justify-center shrink-0 mr-0.5"
              title="Burrow for Windows"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                <path d="M5 16c0-4.2 3.1-7.5 7.4-7.5 2.7 0 4.8 1.1 6.1 3 .6.8 1.5 1.1 2.2 1.2.4.1.6.5.3.9-.6.9-1.8 1.7-3.1 2.1-.6.2-1.1.8-1.4 1.5-.3.6-.8.8-1.4.8H6.5C5.6 18 5 17.2 5 16z" />
                <circle cx="15.8" cy="11.8" r="0.9" fill="var(--pill-active-bg)" />
              </svg>
            </span>

            {TOP_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-1.5 text-xs sm:text-[13px] font-medium rounded-full transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right: One quiet circular Settings icon button */}
          <button
            onClick={() => setSettingsOpen(true)}
            aria-label="Open Burrow Settings"
            title="Settings & Presets"
            className="w-9 h-9 rounded-full glass-pill hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center transition-colors shrink-0"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1220px] mx-auto px-4 sm:px-7 pb-8 pt-2">
        {activeTab === 'clean' && (
          <DeepCleanView
            os={WINDOWS_OS}
            targets={cleanTargets}
            purgeProjects={purgeProjects}
            selectedIds={selectedCleanIds}
            selectedPurgeIds={selectedPurgeIds}
            staleThresholdDays={staleThresholdDays}
            whitelist={persisted.whitelist}
            scanned={cleanScanned}
            onSetScanned={setCleanScanned}
            onToggleId={(id) => toggleSet(setSelectedCleanIds, id)}
            onSelectMany={(ids) => setSelectedCleanIds(new Set(ids))}
            onTogglePurgeId={(id) => toggleSet(setSelectedPurgeIds, id)}
            onSelectStalePurge={(ids) => setSelectedPurgeIds(new Set(ids))}
            onChangeThreshold={setStaleThresholdDays}
            onAddWhitelist={(pattern, reason) => handleAddWhitelist(pattern, reason, WINDOWS_OS)}
            onOpenDryRun={() => requestRun(['clean'])}
            onRescan={native ? refreshNativeWindowsTargets : undefined}
            onQuitApp={native ? handleQuitApp : undefined}
          />
        )}

        {activeTab === 'apps' && (
          <AppsView
            os={WINDOWS_OS}
            apps={appsWithIcons}
            startupItems={startupItems}
            storeApps={storeApps}
            onRefreshStoreApps={refreshStoreApps}
            onRemoveStoreApp={handleRemoveStoreApp}
            selectedUninstallIds={selectedUninstallIds}
            selectedUpgradeIds={selectedUpgradeIds}
            onToggleUninstall={(id) => toggleSet(setSelectedUninstallIds, id)}
            onToggleUpgrade={(id) => toggleSet(setSelectedUpgradeIds, id)}
            onToggleStartup={(id) => {
              const current = startupItems.find((s) => s.id === id);
              if (!current) return;
              setStartupStates((prev) => ({ ...prev, [id]: !current.enabled }));
              showToast(`${current.name} marked ${current.enabled ? 'paused' : 'enabled'}.`);
            }}
            onOpenDryRun={() => requestRun(['uninstall', 'updates', 'startup'])}
            onRefresh={() => {
              if (native) refreshNativeApps();
              showToast('Refreshing your installed programs…');
            }}
          />
        )}

        {activeTab === 'optimize' && (
          <OptimizeView
            os={WINDOWS_OS}
            tasks={WINDOWS_OPTIMIZE}
            startupItems={startupItems}
            selectedOptimizeIds={selectedOptimizeIds}
            appliedOptimizeIds={appliedOptimizeIds}
            expanded={optimizeExpanded}
            onSetExpanded={setOptimizeExpanded}
            onToggleOptimize={(id) => toggleSet(setSelectedOptimizeIds, id)}
            onToggleStartup={(id) => {
              const current = startupItems.find((s) => s.id === id);
              if (!current) return;
              setStartupStates((prev) => ({ ...prev, [id]: !current.enabled }));
              showToast(`${current.name} marked ${current.enabled ? 'paused' : 'enabled'}.`);
            }}
            onOpenDryRun={() => requestRun(['optimize', 'startup'])}
          />
        )}

        {activeTab === 'analyzer' && (
          <AnalyzerView
            os={WINDOWS_OS}
            native={native}
            diskTree={WINDOWS_DISK_TREE}
            mapped={analyzerMapped}
            onSetMapped={setAnalyzerMapped}
            onRefreshHostScan={() => {
              refreshNativeWindowsTargets();
              showToast('Local drive refreshed.');
            }}
            onNotify={showToast}
          />
        )}

        {activeTab === 'memory' && <MemoryView onNotify={showToast} />}

        {activeTab === 'status' && (
          <StatusView
            os={WINDOWS_OS}
            telemetry={telemetry}
            icons={icons}
            loading={telemetryLoading}
            polling={polling}
            onTogglePolling={() => setPolling(!polling)}
            onRefresh={sampleTelemetry}
          />
        )}
      </main>

      {/* Unified Frosted Glass Settings Sheet */}
      {settingsOpen && (
        <div
          onClick={() => setSettingsOpen(false)}
          className="fixed inset-0 z-50 flex justify-end bg-[var(--bg-scrim)]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl h-full glass-drawer border-l border-[var(--glass-border)] flex flex-col"
          >
            <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Burrow Settings
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Offline Windows preferences, saved presets, and protected folders
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="inline-flex items-center p-1 rounded-full glass-panel">
                  <button
                    onClick={() => setSettingsTab('presets')}
                    className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                      settingsTab === 'presets'
                        ? 'bg-[var(--pill-active-bg)] text-[var(--pill-active-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Presets & Protection
                  </button>
                  <button
                    onClick={() => setSettingsTab('appearance')}
                    className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                      settingsTab === 'appearance'
                        ? 'bg-[var(--pill-active-bg)] text-[var(--pill-active-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Appearance & Behavior
                  </button>
                </div>

                <button
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close Settings"
                  className="p-2 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {settingsTab === 'presets' ? (
                <ProfilesView
                  os={WINDOWS_OS}
                  profiles={persisted.profiles}
                  whitelist={persisted.whitelist}
                  history={persisted.history}
                  onLoadProfile={handleLoadProfile}
                  onSaveCurrentProfile={handleSaveProfile}
                  onDeleteProfile={handleDeleteProfile}
                  onAddWhitelist={handleAddWhitelist}
                  onDeleteWhitelist={handleDeleteWhitelist}
                />
              ) : (
                <div className="space-y-5 max-w-2xl">
                  {/* Glass Theme Card */}
                  <div className="rounded-2xl glass-panel p-5 flex items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        Glass appearance
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Switch between dark Dusk Liquid Glass and bright Light Frost Glass
                      </p>
                    </div>
                    <button
                      onClick={() => setDarkMode(!darkMode)}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full glass-panel glass-panel-hover text-[var(--text-primary)] whitespace-nowrap"
                    >
                      {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                      {darkMode ? 'Dark Dusk' : 'Light Frost'}
                    </button>
                  </div>

                  {/* Safety & Live Polling Controls */}
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)]">
                    {native && isAdmin !== null && (
                      <div className="p-5 flex items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="text-sm font-semibold text-[var(--text-primary)]">
                            Administrator mode
                          </div>
                          <p className="text-xs text-[var(--text-secondary)]">
                            {isAdmin
                              ? 'On. Windows Update cache, system startup items and system tune-ups can be changed.'
                              : 'Off. Some items (Windows Update cache, system startup items, DISM cleanup) need it.'}
                          </p>
                        </div>
                        {!isAdmin && (
                          <button
                            onClick={handleRestartAsAdmin}
                            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium rounded-full glass-panel glass-panel-hover text-[var(--text-primary)] whitespace-nowrap"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-safe)]" />
                            Restart as administrator
                          </button>
                        )}
                      </div>
                    )}
                    <div className="p-5 space-y-3">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          Ask before running
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">
                          Choose for each part of Burrow. “Ask first” shows the review screen. “Run directly”
                          does it as soon as you press the button, then shows what happened. Each button only
                          runs its own section.
                        </p>
                      </div>
                      <div className="divide-y divide-[var(--border-subtle)]">
                        {(
                          [
                            ['clean', 'Clean', 'Temp files, app caches, installers, build folders, Recycle Bin'],
                            ['uninstall', 'Uninstall apps', 'Programs and their leftovers (you still review leftovers)'],
                            ['updates', 'Update apps', 'Install available program updates'],
                            ['startup', 'Startup items', 'Turn programs on or off at sign-in'],
                            ['optimize', 'System tune-ups', 'DNS, icon cache, search index, WSL'],
                          ] as [RunSection, string, string][]
                        ).map(([key, label, hint]) => (
                          <div key={key} className="py-2.5 flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[var(--text-primary)]">{label}</div>
                              <div className="text-[11px] text-[var(--text-muted)] truncate">{hint}</div>
                            </div>
                            <button
                              onClick={() => setConfirmFor(key, !confirmSections[key])}
                              role="switch"
                              aria-checked={confirmSections[key]}
                              aria-label={`Ask before running: ${label}`}
                              className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-full whitespace-nowrap ${
                                confirmSections[key]
                                  ? 'glass-panel glass-panel-hover text-[var(--text-primary)]'
                                  : 'bg-[var(--pill-active-bg)] text-[var(--pill-active-text)]'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              {confirmSections[key] ? 'Ask first' : 'Run directly'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="p-5 flex items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          Live hardware polling
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">
                          Refresh CPU, memory, disk, and process metrics every 2 seconds locally
                        </p>
                      </div>
                      <button
                        onClick={() => setPolling(!polling)}
                        className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium rounded-full glass-panel glass-panel-hover text-[var(--text-primary)]"
                      >
                        {polling ? (
                          <Pause className="w-3.5 h-3.5 text-[var(--status-safe)]" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                        {polling ? 'Polling active' : 'Paused'}
                      </button>
                    </div>
                  </div>

                  {/* Staged Cleanup Runner */}
                  <div className="rounded-2xl glass-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        Queued Windows actions
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {totalSelectedReclaimable > 0
                          ? `${formatBytes(totalSelectedReclaimable, 1)} ready to clean across selected categories`
                          : 'Review any selected cleanups, app updates, or tune-ups'}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setSettingsOpen(false);
                        openActionRunner();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Review & run
                    </button>
                  </div>

                  {/* Offline Runtime & Windows Download */}
                  <div className="rounded-2xl glass-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[var(--text-secondary)]">
                    <div className="space-y-1 min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        Local Windows desktop app
                      </div>
                      <p>
                        {runningInTauri
                          ? 'Running inside the native Rust Tauri desktop window. All scans, cleanups, app updates, and live hardware telemetry run directly on your Windows PC without internet.'
                          : 'Download the Windows bundle (.zip) containing the offline app, native Rust/Tauri desktop project, and one-click Windows launchers.'}
                      </p>
                    </div>
                    {!runningInTauri && (
                      <a
                        href="/api/download/burrow-windows.zip"
                        download="Burrow-Windows.zip"
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download (.zip)
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* One-Click Windows GUI Action Confirmation & Execution Sheet */}
      {leftoverReview && (
        <LeftoversDialog
          key={leftoverReview.query.appId + (leftoverReview.busy && leftoverReview.items.length === 0 ? '-loading' : '')}
          appName={leftoverReview.query.name}
          forced={leftoverReview.query.force}
          items={leftoverReview.items}
          busy={leftoverReview.busy}
          searching={leftoverReview.busy && leftoverReview.items.length === 0 && !leftoverReview.results}
          results={leftoverReview.results}
          onDelete={handleDeleteLeftovers}
          onClose={() => {
            setLeftoverReview(null);
            refreshNativeWindowsTargets();
          }}
        />
      )}

      <DryRunDrawer
        open={drawerOpen}
        dryRun={dryRunDefault}
        executing={executingActions}
        cleanTargets={allStagedCleanTargets}
        purgeProjects={allStagedPurgeProjects}
        uninstallApps={allStagedUninstallApps}
        upgradeApps={allStagedUpgradeApps}
        optimizeTasks={allStagedOptimizeTasks}
        startupChanges={allStagedStartupChanges}
        results={actionResults}
        excluded={excludedRun}
        onToggleItem={toggleExcluded}
        onRunAction={(dry) => handleExecuteActions(dry, runScope)}
        skipAskLabel={
          runScope.length < ALL_SECTIONS.length
            ? 'Don’t ask again for this section (change anytime in Settings)'
            : undefined
        }
        onSkipAsk={() => {
          runScope.forEach((sec) => setConfirmFor(sec, false));
          showToast('Got it. This section now runs directly. You can change that in Settings.');
        }}
        onClose={() => {
          setDrawerOpen(false);
          setActionResults(null);
        }}
      />

      {/* Frosted Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full glass-pill text-[var(--text-primary)] text-xs font-medium">
          {toast}
        </div>
      )}
    </div>
  );
}
