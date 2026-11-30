import { useCallback, useEffect, useState } from 'react';
import { Activity, Clock3, Database, Pause, Play, RefreshCw, ShieldCheck, Trash2, HardDrive, Package, Rocket, FolderPlus, Folder, X, ChevronDown, ChevronUp } from 'lucide-react';
import {
  clearMemoryHistoryTauri,
  createMemorySnapshotTauri,
  getMemoryStatusTauri,
  listMemoryEventsTauri,
  setMemoryPausedTauri,
  listMemoryFoldersTauri, addMemoryFolderTauri, removeMemoryFolderTauri, pickFolderTauri,
  type MonitoredFolder,
  isTauriRuntime,
  type MemoryEvent,
  type MemoryStatus,
} from '../utils/tauriBridge';

function displayTime(value: string | null | undefined) {
  if (!value) return 'No snapshots yet';
  const match = value.match(/^unix:(\d+)$/);
  const date = match ? new Date(Number(match[1]) * 1000) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
function categoryIcon(category: string) {
  return category === 'storage' ? HardDrive : category === 'application' ? Package : category === 'startup' ? Rocket : category === 'folder' ? Folder : Activity;
}

export function MemoryView({ onNotify }: { onNotify: (message: string) => void }) {
  const nativeRuntime = isTauriRuntime();
  const [status, setStatus] = useState<MemoryStatus | null>(null);
  const [events, setEvents] = useState<MemoryEvent[]>([]);
  const [folders, setFolders] = useState<MonitoredFolder[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (!nativeRuntime) return;
    try {
      const [nextStatus, nextEvents, nextFolders] = await Promise.all([getMemoryStatusTauri(), listMemoryEventsTauri(150), listMemoryFoldersTauri()]);
      setStatus(nextStatus); setEvents(nextEvents); setFolders(nextFolders); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [nativeRuntime]);
  useEffect(() => { void refresh(); }, [refresh]);

  const addFolder = async () => {
    setBusy(true); setError(null);
    try { const path = await pickFolderTauri(); if (!path) return; await addMemoryFolderTauri(path); await refresh(); onNotify('Folder added to Burrow Memory.'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const removeFolder = async (id: string) => {
    setBusy(true);
    try { await removeMemoryFolderTauri(id); await refresh(); onNotify('Folder removed from future snapshots.'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const takeSnapshot = async () => {
    setBusy(true); setError(null);
    try {
      const result = await createMemorySnapshotTauri();
      await refresh();
      onNotify(result.baseline
        ? `Baseline saved · ${result.observationCount} observations`
        : `Snapshot saved · ${result.eventCount} changes found`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const togglePaused = async () => {
    if (!status) return;
    setBusy(true);
    try { await setMemoryPausedTauri(!status.paused); await refresh(); onNotify(status.paused ? 'Burrow Memory resumed.' : 'Burrow Memory paused.'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const clearHistory = async () => {
    if (!window.confirm('Delete all Burrow Memory snapshots and timeline events from this PC? Selected folder settings will remain so future snapshots can continue. This cannot be undone.')) return;
    setBusy(true);
    try { await clearMemoryHistoryTauri(); await refresh(); onNotify('Burrow Memory history deleted.'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  if (!nativeRuntime) return <div className="glass-panel rounded-2xl p-8 text-center space-y-3"><ShieldCheck className="w-9 h-9 mx-auto text-[var(--text-muted)]"/><h1 className="text-2xl font-semibold">Burrow Memory</h1><p className="max-w-xl mx-auto text-sm text-[var(--text-secondary)]">Memory uses a local SQLite database and Windows system collectors. Open the installed Burrow desktop app to create snapshots and view your PC history. The browser preview does not collect system data.</p></div>;

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><div className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-[var(--text-muted)]"><ShieldCheck className="w-3.5 h-3.5" /> Local-first intelligence</div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Burrow Memory</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--text-secondary)]">A private history of what changes on your PC. Take snapshots, compare inventories, and inspect the evidence behind every detected change.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => void togglePaused()} disabled={!status || busy} className="glass-pill rounded-full px-4 py-2 text-sm inline-flex items-center gap-2 disabled:opacity-50">{status?.paused ? <Play className="w-4 h-4"/> : <Pause className="w-4 h-4"/>}{status?.paused ? 'Resume' : 'Pause'}</button>
        <button onClick={() => void takeSnapshot()} disabled={busy || status?.paused} className="rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"><RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`}/> {busy ? 'Working…' : 'Take snapshot'}</button>
      </div>
    </div>

    {error && <div role="alert" className="rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/10 p-3 text-sm">{error}</div>}
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="glass-panel rounded-2xl p-4"><div className="text-xs text-[var(--text-muted)]">Snapshots stored</div><div className="mt-2 text-2xl font-semibold tabular-nums">{status?.snapshotCount ?? '—'}</div><div className="mt-1 text-xs text-[var(--text-secondary)]">Local database</div></div>
      <div className="glass-panel rounded-2xl p-4"><div className="text-xs text-[var(--text-muted)]">Changes detected</div><div className="mt-2 text-2xl font-semibold tabular-nums">{status?.eventCount ?? '—'}</div><div className="mt-1 text-xs text-[var(--text-secondary)]">Across snapshots</div></div>
      <div className="glass-panel rounded-2xl p-4"><div className="text-xs text-[var(--text-muted)]">Latest snapshot</div><div className="mt-2 text-sm font-semibold">{displayTime(status?.lastSnapshot)}</div><div className="mt-1 text-xs text-[var(--text-secondary)]">{status?.paused ? 'Collection paused' : 'Manual snapshots · no background monitoring'}</div></div>
    </div>

    <div className="glass-panel rounded-2xl p-5">
      <div className="flex items-center gap-2 font-semibold"><Database className="w-4 h-4"/> What Burrow records</div>
      <div className="mt-3 grid sm:grid-cols-2 gap-3 text-sm text-[var(--text-secondary)]">
        <div className="flex gap-2"><HardDrive className="w-4 h-4 mt-0.5 shrink-0"/> Aggregate volume capacity and used-space measurements</div>
        <div className="flex gap-2"><Folder className="w-4 h-4 mt-0.5 shrink-0"/> Metadata-only measurements for folders you explicitly select</div>
        <div className="flex gap-2"><Package className="w-4 h-4 mt-0.5 shrink-0"/> Installed desktop app names, versions and publishers</div>
        <div className="flex gap-2"><Rocket className="w-4 h-4 mt-0.5 shrink-0"/> Startup entry names, locations, publishers and enabled state</div>
      </div>
      <p className="mt-3 text-xs text-[var(--text-muted)]">Stored in a local SQLite database. Startup command strings are deliberately excluded. No file contents, personal documents, browser history, screenshots or keystrokes are collected. Snapshots run only when you request them.</p>
    </div>

    <section className="glass-panel rounded-2xl p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold flex items-center gap-2"><Folder className="w-4 h-4"/> Folder storage history</h2><p className="mt-1 text-xs text-[var(--text-secondary)]">Choose specific folders to compare aggregate size and item counts across manual snapshots.</p></div>
      <button onClick={() => void addFolder()} disabled={busy} className="glass-pill rounded-full px-3 py-2 text-sm inline-flex items-center gap-2 disabled:opacity-50"><FolderPlus className="w-4 h-4"/> Add folder</button></div>
      <p className="text-xs text-[var(--text-muted)]">Burrow stores the selected folder path locally so it can scan it again. Scans read metadata only, never file contents or names; symbolic links are skipped. Each scan stops at 100,000 files, 32 directory levels or 8 seconds. Some results may therefore be incomplete.</p>
      {folders.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">No folders selected. Nothing outside system volume totals is scanned.</p> : <ul className="space-y-2">{folders.map(folder => <li key={folder.id} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-inset)] px-3 py-2"><span className="min-w-0"><strong className="block text-sm truncate">{folder.label}</strong><span className="block text-xs text-[var(--text-muted)] truncate">{folder.path}</span></span><button aria-label={`Remove ${folder.label}`} title="Remove folder" onClick={() => void removeFolder(folder.id)} disabled={busy} className="p-2 text-[var(--text-muted)] hover:text-[var(--status-danger)]"><X className="w-4 h-4"/></button></li>)}</ul>}
    </section>

    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Change timeline</h2><p className="text-xs text-[var(--text-secondary)]">New, removed and changed inventory items, with evidence.</p></div><button onClick={() => void refresh()} className="glass-pill rounded-full p-2" aria-label="Refresh timeline"><RefreshCw className="w-4 h-4"/></button></div>
    {events.length === 0 ? <div className="glass-panel rounded-2xl p-8 text-center"><Clock3 className="w-8 h-8 mx-auto text-[var(--text-muted)]"/><div className="mt-3 font-medium">Your timeline starts with a baseline</div><p className="mt-1 text-sm text-[var(--text-secondary)]">Take your first snapshot. Later snapshots reveal what changed.</p></div> :
      <div className="space-y-2">{events.map(event => {
        const Icon = categoryIcon(event.category);
        const isOpen = expanded === event.id;
        return <article key={event.id} className="glass-panel rounded-xl overflow-hidden">
          <button onClick={() => setExpanded(isOpen ? null : event.id)} className="w-full p-4 text-left flex items-start gap-3">
            <span className="rounded-lg p-2 bg-[var(--bg-inset)]"><Icon className="w-4 h-4"/></span>
            <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><strong className="text-sm">{event.subject}</strong><span className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">{event.eventType}</span></span><span className="block mt-1 text-sm text-[var(--text-secondary)]">{event.summary}</span><span className="block mt-1 text-xs text-[var(--text-muted)]">{displayTime(event.observedAt)} · Snapshot #{event.snapshotId}</span></span>
            {isOpen ? <ChevronUp className="w-4 h-4"/> : <ChevronDown className="w-4 h-4"/>}
          </button>
          {isOpen && <div className="border-t border-[var(--border-subtle)] px-4 py-3 space-y-3 text-xs">
            {event.beforeValue && <div><div className="text-[var(--text-muted)] mb-1">Previous observation</div><pre className="whitespace-pre-wrap break-all rounded-lg bg-[var(--bg-inset)] p-2">{JSON.stringify(JSON.parse(event.beforeValue), null, 2)}</pre></div>}
            {event.afterValue && <div><div className="text-[var(--text-muted)] mb-1">Latest observation</div><pre className="whitespace-pre-wrap break-all rounded-lg bg-[var(--bg-inset)] p-2">{JSON.stringify(JSON.parse(event.afterValue), null, 2)}</pre></div>}
            <div><div className="text-[var(--text-muted)] mb-1">Evidence & limitations</div><p className="text-[var(--text-secondary)]">{event.evidence}</p></div>
          </div>}
        </article>;
      })}</div>}
    <div className="flex justify-end"><button onClick={() => void clearHistory()} disabled={busy || !status?.snapshotCount} className="text-xs text-[var(--text-muted)] hover:text-[var(--status-danger)] inline-flex items-center gap-2 disabled:opacity-40"><Trash2 className="w-3.5 h-3.5"/> Delete all memory history</button></div>
  </div>;
}
