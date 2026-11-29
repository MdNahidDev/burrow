import {
  CheckCircle2,
  FolderX,
  HardDrive,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  CleanTarget,
  InstalledApp,
  OptimizeTask,
  PurgeProject,
  StartupItem,
} from '../types/burrow';
import { useEffect } from 'react';
import { formatBytes } from '../utils/format';

export interface ActionExecutionItem {
  id: string;
  label: string;
  detail: string;
  bytes: number;
  status: string;
  ok: boolean;
}

interface DryRunDrawerProps {
  open: boolean;
  dryRun: boolean;
  executing: boolean;
  cleanTargets: CleanTarget[];
  purgeProjects: PurgeProject[];
  uninstallApps: InstalledApp[];
  upgradeApps: InstalledApp[];
  optimizeTasks: OptimizeTask[];
  startupChanges: StartupItem[];
  results: ActionExecutionItem[] | null;
  onRunAction: (asDryRun: boolean) => void;
  onClose: () => void;
  /** Offer a tick to stop asking for this kind of action (shown at the bottom of the review). */
  skipAskLabel?: string;
  onSkipAsk?: () => void;
  /** Items the person unticked in this screen (keys like `clean:<id>`); they are not run. */
  excluded: Set<string>;
  onToggleItem: (key: string) => void;
}

function QueueRow({
  itemKey,
  off,
  onToggle,
  title,
  sub,
  mono,
  right,
  rightTone,
}: {
  itemKey: string;
  off: boolean;
  onToggle: (key: string) => void;
  title: string;
  sub: string;
  mono?: boolean;
  right: string;
  rightTone?: 'safe';
}) {
  return (
    <label
      className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-[var(--bg-surface-hover)] transition-opacity ${
        off ? 'opacity-50' : ''
      }`}
    >
      <div className="min-w-0 flex items-center gap-3">
        <input type="checkbox" checked={!off} onChange={() => onToggle(itemKey)} className="shrink-0" />
        <div className="min-w-0">
          <div className="font-medium text-[var(--text-primary)] truncate">{title}</div>
          <div className={`text-[11px] text-[var(--text-muted)] truncate ${mono ? 'font-mono' : ''}`}>{sub}</div>
        </div>
      </div>
      <span
        className={`shrink-0 tabular-nums ${
          rightTone === 'safe'
            ? 'font-medium text-[var(--status-safe)]'
            : 'font-semibold text-[var(--text-primary)]'
        }`}
      >
        {right}
      </span>
    </label>
  );
}

export function DryRunDrawer({
  open,
  skipAskLabel,
  onSkipAsk,
  excluded,
  onToggleItem,
  executing,
  cleanTargets,
  purgeProjects,
  uninstallApps,
  upgradeApps,
  optimizeTasks,
  startupChanges,
  results,
  onRunAction,
  onClose,
}: DryRunDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const off = (key: string) => excluded.has(key);
  const rawTotal =
    cleanTargets.length + purgeProjects.length + uninstallApps.length + upgradeApps.length + optimizeTasks.length + startupChanges.length;
  const inCleanTargets = cleanTargets.filter((t) => !off(`clean:${t.id}`));
  const inPurge = purgeProjects.filter((p) => !off(`purge:${p.id}`));
  const inUninstall = uninstallApps.filter((a) => !off(`uninstall:${a.id}`));
  const inUpgrade = upgradeApps.filter((a) => !off(`update:${a.id}`));
  const inOptimize = optimizeTasks.filter((o) => !off(`optimize:${o.id}`));
  const inStartup = startupChanges.filter((st) => !off(`startup:${st.id}`));

  const totalActions =
    inCleanTargets.length + inPurge.length + inUninstall.length + inUpgrade.length + inOptimize.length + inStartup.length;

  const totalBytes =
    inCleanTargets.reduce((s, c) => s + c.sizeBytes, 0) +
    inPurge.reduce((s, p) => s + p.sizeBytes, 0) +
    inUninstall.reduce((s, a) => s + a.leftovers.reduce((ls, l) => ls + l.sizeBytes, 0), 0);

  const requiresAdmin =
    inCleanTargets.some((c) => c.requiresAdmin) ||
    inOptimize.some((o) => o.requiresAdmin) ||
    inStartup.some((st) => st.requiresAdmin) ||
    inUninstall.some((a) => a.leftovers.some((l) => l.requiresAdmin));

  const resultReclaimed = results
    ? results.reduce((sum, item) => sum + item.bytes, 0)
    : 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-[var(--bg-scrim)]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full glass-drawer border-l border-[var(--glass-border)] flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {results ? 'Action Summary' : 'Confirm Windows Actions'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
              {results
                ? `Completed ${results.length} action${results.length === 1 ? '' : 's'} (${formatBytes(resultReclaimed)})`
                : `${totalActions} of ${rawTotal} selected${totalBytes > 0 ? ` (${formatBytes(totalBytes)} reclaimable)` : ''}`}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Safety Notice */}
        <div className="px-6 py-2.5 border-b border-[var(--border-subtle)] flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          {requiresAdmin ? (
            <>
              <Lock className="w-3.5 h-3.5 text-[var(--status-warn)] shrink-0" />
              <span>Some items may request Windows Administrator approval when applied.</span>
            </>
          ) : (
            <>
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-safe)] shrink-0" />
              <span>Safe user-level actions. Protected folders remain untouched.</span>
            </>
          )}
        </div>

        {/* Action Queue / Completion Report */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {results ? (
            <div className="space-y-3">
              <div className="rounded-2xl glass-panel p-4 flex items-center justify-between gap-4 border border-[var(--status-safe)] bg-[var(--status-safe-tint)]">
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-[var(--status-safe)] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      Finished on Windows
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {results.filter((r) => r.ok).length} of {results.length} actions completed cleanly
                    </div>
                  </div>
                </div>
                {resultReclaimed > 0 && (
                  <div className="text-right tabular-nums shrink-0">
                    <div className="text-sm font-semibold text-[var(--status-safe)]">
                      {formatBytes(resultReclaimed)}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">space handled</div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                {results.map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)] truncate">
                        {item.label}
                      </div>
                      <div className="text-[var(--text-muted)] truncate">{item.detail}</div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className={item.ok ? 'text-[var(--status-safe)] font-medium' : 'text-[var(--status-warn)] font-medium'}>
                        {item.status}
                      </div>
                      {item.bytes > 0 && (
                        <div className="text-[var(--text-muted)]">{formatBytes(item.bytes)}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : rawTotal === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--text-muted)]">
              No actions selected yet. Choose items in Clean, Apps, or Optimize to run them here.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Untick anything you do not want to run.</span>
                <span className="flex gap-3">
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-[var(--text-primary)]"
                    onClick={() => {
                      const all: string[] = [
                        ...cleanTargets.map((t) => `clean:${t.id}`),
                        ...purgeProjects.map((p) => `purge:${p.id}`),
                        ...uninstallApps.map((a) => `uninstall:${a.id}`),
                        ...upgradeApps.map((a) => `update:${a.id}`),
                        ...optimizeTasks.map((o) => `optimize:${o.id}`),
                        ...startupChanges.map((st) => `startup:${st.id}`),
                      ];
                      all.filter((k) => off(k)).forEach(onToggleItem);
                    }}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-[var(--text-primary)]"
                    onClick={() => {
                      const all: string[] = [
                        ...cleanTargets.map((t) => `clean:${t.id}`),
                        ...purgeProjects.map((p) => `purge:${p.id}`),
                        ...uninstallApps.map((a) => `uninstall:${a.id}`),
                        ...upgradeApps.map((a) => `update:${a.id}`),
                        ...optimizeTasks.map((o) => `optimize:${o.id}`),
                        ...startupChanges.map((st) => `startup:${st.id}`),
                      ];
                      all.filter((k) => !off(k)).forEach(onToggleItem);
                    }}
                  >
                    Select none
                  </button>
                </span>
              </div>

              {cleanTargets.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <HardDrive className="w-3.5 h-3.5 text-[var(--status-safe)]" />
                    Temp, caches & installers ({inCleanTargets.length}/{cleanTargets.length})
                  </div>
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {cleanTargets.map((t) => (
                      <QueueRow
                        key={t.id}
                        itemKey={`clean:${t.id}`}
                        off={off(`clean:${t.id}`)}
                        onToggle={onToggleItem}
                        title={t.title}
                        sub={t.displayPath ?? t.path}
                        mono
                        right={formatBytes(t.sizeBytes)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {purgeProjects.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <FolderX className="w-3.5 h-3.5 text-[var(--status-warn)]" />
                    Build clutter ({inPurge.length}/{purgeProjects.length})
                  </div>
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {purgeProjects.map((p) => (
                      <QueueRow
                        key={p.id}
                        itemKey={`purge:${p.id}`}
                        off={off(`purge:${p.id}`)}
                        onToggle={onToggleItem}
                        title={`${p.projectName} (${p.artifactType})`}
                        sub={p.path}
                        mono
                        right={formatBytes(p.sizeBytes)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {uninstallApps.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                    Apps to uninstall ({inUninstall.length}/{uninstallApps.length})
                  </div>
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {uninstallApps.map((app) => (
                      <QueueRow
                        key={app.id}
                        itemKey={`uninstall:${app.id}`}
                        off={off(`uninstall:${app.id}`)}
                        onToggle={onToggleItem}
                        title={app.name}
                        sub={`Removes app and ${app.leftovers.length} leftover location${app.leftovers.length === 1 ? '' : 's'}`}
                        right={formatBytes(app.leftovers.reduce((s, l) => s + l.sizeBytes, 0))}
                      />
                    ))}
                  </div>
                </section>
              )}

              {upgradeApps.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--status-safe)]" />
                    App updates ({inUpgrade.length}/{upgradeApps.length})
                  </div>
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {upgradeApps.map((app) => (
                      <QueueRow
                        key={app.id}
                        itemKey={`update:${app.id}`}
                        off={off(`update:${app.id}`)}
                        onToggle={onToggleItem}
                        title={app.name}
                        sub={`${app.version} to ${app.latestVersion}`}
                        right="Ready"
                        rightTone="safe"
                      />
                    ))}
                  </div>
                </section>
              )}

              {(optimizeTasks.length > 0 || startupChanges.length > 0) && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                    <Zap className="w-3.5 h-3.5 text-[var(--status-info)]" />
                    System tune-ups & startup ({inOptimize.length + inStartup.length}/{optimizeTasks.length + startupChanges.length})
                  </div>
                  <div className="rounded-2xl glass-panel divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {optimizeTasks.map((opt) => (
                      <QueueRow
                        key={opt.id}
                        itemKey={`optimize:${opt.id}`}
                        off={off(`optimize:${opt.id}`)}
                        onToggle={onToggleItem}
                        title={opt.title}
                        sub={opt.description}
                        right={opt.estimatedGain}
                        rightTone="safe"
                      />
                    ))}
                    {startupChanges.map((st) => (
                      <QueueRow
                        key={st.id}
                        itemKey={`startup:${st.id}`}
                        off={off(`startup:${st.id}`)}
                        onToggle={onToggleItem}
                        title={st.name}
                        sub={st.publisher}
                        right={st.enabled ? 'Enable at sign-in' : 'Pause startup'}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="px-6 py-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-full glass-panel glass-panel-hover text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {results ? 'Done' : 'Cancel'}
          </button>

          {!results && rawTotal > 0 && skipAskLabel && onSkipAsk && (
            <button
              type="button"
              onClick={onSkipAsk}
              className="text-[11px] text-[var(--text-muted)] underline underline-offset-2 hover:text-[var(--text-primary)] text-left"
            >
              {skipAskLabel}
            </button>
          )}

          {!results && rawTotal > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => onRunAction(true)}
                disabled={executing || totalActions === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full glass-panel glass-panel-hover text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-safe)]" />
                {executing ? 'Checking...' : 'Preview only'}
              </button>
              <button
                onClick={() => onRunAction(false)}
                disabled={executing || totalActions === 0}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {executing ? 'Running...' : 'Apply now'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
