# Burrow — Product Vision & Technical Roadmap

**Product direction:** The Intelligence Layer for Your PC  
**Product promise:** Understand what is happening, discover what changed, and make informed decisions without surrendering control.  
**Principles:** Local-first, evidence-led, privacy-preserving, explainable, reversible where possible.

## 1. The product thesis

Burrow is not primarily a cleaner, optimizer, or dashboard. It is a personal system intelligence layer that builds a useful, private understanding of one Windows PC over time.

Traditional utilities show isolated facts: disk usage, installed applications, startup entries, temperatures, or cleanup candidates. Burrow should connect those facts across time and explain meaningful changes.

Example:

> Storage increased by 8.4 GB since the previous snapshot. 5.1 GB of the increase is inside two application-data folders, 2.2 GB is in Downloads, and 1.1 GB is in temporary locations. Here are the paths, timestamps, and confidence levels. Nothing has been deleted.

The differentiator is not a magical AI chatbot. It is the combination of a local history, change detection, evidence-linked explanations, and safe actions.

## 2. Product pillars

### A. Memory — know what changed
- Take user-visible, scheduled local snapshots of selected system facts.
- Compare snapshots and produce a chronological change ledger.
- Track installed/uninstalled apps, startup configuration changes, storage growth by selected roots, cleanup actions, and hardware readings where available.
- Explain the observation window and the limits of each comparison.

### B. Understanding — explain why it matters
- Attribute changes only when evidence supports attribution.
- Link every finding to its source records, paths, timestamps, and measurement method.
- Separate facts, correlations, estimates, and hypotheses.
- Use deterministic local rules first; optional AI may summarize already-collected evidence but must not invent causes.

### C. Foresight — help users decide
- Preview the known consequences of a proposed action.
- Show expected scope, affected items, permissions, risks, and reversibility.
- Compare a proposed state with the current state where a reliable preview is possible.
- Never claim an exact performance gain without a defensible measurement.

### D. Protection — preserve user control
- Dry-run by default for destructive operations.
- Quarantine or Recycle Bin workflows where technically supported.
- Record what Burrow changed and provide restore instructions where possible.
- Explicitly mark actions that cannot be rolled back.

### E. Personal baseline — learn normal patterns
- Establish a baseline only after sufficient observations.
- Detect meaningful deviations from the machine's own history rather than relying only on generic thresholds.
- Let users pause, reset, export, or delete their local history.
- Do not inspect file contents, browser history, keystrokes, or personal communications.

## 3. Signature experiences

1. **The Burrow Timeline** — a chronological, filterable account of meaningful system changes.
2. **Change Stories** — evidence-backed explanations such as "this folder grew 4.2 GB since Tuesday", with paths and confidence labels.
3. **Storage Drift** — trend and attribution for growth across selected folders, not just a one-time largest-files scan.
4. **System Baseline** — a personal reference for startup entries, installed apps, drive health, battery readings, and storage patterns.
5. **What-if Preview** — a preflight report for supported changes, showing exactly what will be affected and what is reversible.
6. **Safehouse Ledger** — a record of Burrow actions, quarantine contents, restore availability, and irreversible outcomes.
7. **Evidence Cards** — every insight can be opened to see raw observations, collection time, method, and confidence.

## 4. Trust contract

- Local-first: the default product must work without an account, cloud service, or AI API.
- No hidden monitoring: no keylogging, screenshots, content scanning, or continuous process surveillance.
- Explicit collection: show what categories are monitored and allow users to disable them.
- Bounded retention: user-configurable retention, with a conservative default and a one-click clear-history control.
- No fabricated insight: unavailable data stays unavailable; correlation is not causation.
- No autonomous destructive actions: Burrow may recommend, but the user authorizes.
- Minimize privileges: collect standard-user data where possible; request elevation only for a clearly explained action.

## 5. Intelligence architecture

### Data flow

`Windows collectors → normalized observations → local event store → snapshot/diff engine → rule engine → evidence-backed insights → UI`

### Proposed layers

- **Collectors (Rust):** narrow, read-only collectors for installed apps, startup entries, selected folder metadata, storage volumes, drive/battery health, and Burrow action results.
- **Normalizer:** convert platform-specific results into versioned, typed records with timestamps and stable identifiers.
- **Local store:** SQLite database in the Tauri app's application-data directory. Use migrations, transactions, indexes, and retention/size limits. Do not store file contents.
- **Snapshot engine:** create a baseline and periodic snapshots for selected scopes.
- **Diff engine:** compare stable IDs and metadata; distinguish added, removed, changed, and unknown.
- **Attribution engine:** attach a cause only when a direct relationship exists; otherwise label it "associated change" or "cause unknown".
- **Rule engine:** deterministic, testable rules that produce insight candidates with evidence references and confidence.
- **Action planner:** generate a read-only preflight plan; execution remains behind explicit confirmation and existing safety checks.
- **Presentation layer (React):** timeline, evidence cards, comparisons, and action review.

### Initial event model

Each event should include:
- schema version and event ID
- observed-at timestamp (UTC) and collection source
- event category and event type
- stable subject identifier and display label
- before/after values or a typed payload
- optional path or app identifier, normalized carefully
- evidence references
- confidence / attribution status
- whether the event was observed directly or inferred from snapshot differences

Never store secrets, file contents, command-line arguments that may contain secrets, or full lists of personal filenames by default. Prefer aggregate folder measurements and user-selected roots.

## 6. Technical roadmap

### Phase 0 — Product foundation
- Document the trust contract and data categories.
- Define versioned event and snapshot schemas.
- Establish SQLite storage, migrations, retention, and corruption recovery.
- Add unit tests for normalization, diffing, migrations, and retention.
- Add a visible monitoring status and pause/reset controls.

**Exit criteria:** local history is reliable, inspectable, bounded, and user-controllable.

### Phase 1 — Burrow Memory (first implementation slice)
- [x] Local SQLite snapshots, timeline and bounded retention (latest 100 snapshots).
- [x] Installed desktop-app inventory and Windows startup entry comparisons; command strings are excluded.
- [x] Aggregate mounted-volume measurements.
- [x] Opt-in, user-selected folder measurements with metadata-only bounded traversal.
- [x] Pause/resume, remove monitored roots, clear history and browser-runtime explanation.
- [ ] First-run baseline wizard and explicit per-category collection controls.
- [ ] Record Burrow's own cleanup, uninstall and optimization actions.
- [ ] Database migrations, corruption recovery and fuller integration tests.

**Exit criteria:** users can answer "what changed since last week?" with evidence and without cloud access.

### Phase 2 — Change Intelligence
- [x] Detect newly added/removed startup entries and installed desktop apps.
- [x] Compare selected-folder storage measurements and report observed deltas when both scans are complete.
- [x] Explain incomplete/unavailable folder scans without claiming deletion or inventing size deltas.
- [ ] Attribution across multiple folders and whole-volume changes.
- [ ] Anomaly rules based on the machine's own baseline.
- [ ] Confidence controls and the ability to dismiss or challenge insights.

**Exit criteria:** each insight links to evidence and can be challenged or dismissed.

### Phase 3 — Foresight & Safehouse
- Read-only action plans for supported cleanup and startup changes.
- Quarantine/restore workflows for supported file operations.
- Action ledger with outcomes and recovery limitations.
- Compare current state with the proposed state.

**Exit criteria:** users understand scope and reversibility before authorizing changes.

### Phase 4 — Adaptive intelligence
- Personal baselines with minimum sample requirements.
- User-tunable sensitivity and notification controls.
- Optional local model integration only if it adds measurable value.
- Exportable diagnostic reports with private paths redacted by default.

**Exit criteria:** useful personalization without cloud dependency or opaque claims.

## 7. First implementation slice

Do not attempt all pillars at once. The first engineering milestone should be **Burrow Memory: a local event ledger and snapshot comparison**.

Recommended order:
1. Add SQLite and a migration framework to the Rust/Tauri backend.
2. Define versioned observation/event types and repository methods.
3. Implement a collector for installed-app inventory and startup inventory.
4. Implement snapshot persistence and deterministic diffs.
5. Expose Tauri commands for create snapshot, list events, compare snapshots, pause/resume, and clear history.
6. Build a Timeline screen with evidence detail.
7. Add integration tests using fixture data and a Windows CI build.

Keep current Clean, Apps, Analyze, Optimize, and Status capabilities. The intelligence layer should connect them rather than replace them.

## 8. Success measures

Measure product value, not vanity metrics:
- Time to answer "what changed?" for a user.
- Percentage of insights with complete evidence references.
- False-positive rate for anomaly findings.
- Percentage of actions with a clear preflight and recorded outcome.
- Snapshot reliability and database recovery success.
- CPU, memory, disk I/O, and storage overhead while idle.
- User trust: ability to inspect, pause, export, and delete collected history.

## 9. Explicit non-goals

- Do not become a generic AI chat wrapper.
- Do not promise one-click PC speed boosts.
- Do not continuously monitor every process or file.
- Do not scan personal document contents or browser activity.
- Do not automatically delete, disable, or uninstall items.
- Do not hide uncertainty behind a single arbitrary "PC health score".
- Do not upload telemetry by default.

**North star:** Burrow should be the most understandable and trustworthy explanation of what is happening on a person's own PC.


## Implementation status — 30 November 2026

The first Burrow Memory slice is implemented on `feature/burrow-intelligence`:
- Local SQLite snapshots and bounded timeline history (latest 100 snapshots).
- Aggregate volume measurements and installed desktop application inventory.
- Windows Run startup entry inventory with enabled-state comparisons; startup command strings are not retained.
- Opt-in, user-selected folder metadata snapshots. Scans do not read file contents or persist file names. Traversal skips symbolic links and is bounded by 100,000 files, 32 directory levels, and 8 seconds per selected root. Inaccessible or removed roots are skipped; bounded scans are explicitly marked as truncated.
- Folder paths are retained locally to allow repeat snapshots; users can remove a monitored root.
- Browser preview explains that native Windows collection requires the desktop app.

Folder measurements describe observed metadata, not the cause of storage changes. They are manual snapshots, not background monitoring. The latest Windows workflow passed on commit 281ba147; subsequent hardening changes require their own CI verification before release.
