# Strike Assessment Tool — Developer Guide

This guide is for people who change the code or the data. For how to use
the tool, see the [User Guide](USER_GUIDE.md). For the engagement
mathematics, overrides, replays and attrition, see
[ENGAGEMENT.md](ENGAGEMENT.md).

- Repository: <https://github.com/josh-wallin/threat-model>
- Live site (GitHub Pages, branch `main`, repository root): <https://josh-wallin.github.io/threat-model/>

Every code file has a header comment and a doc comment on every function
(purpose, inputs, outputs, side effects). Read the code with this guide.

---

## 1. The tool at a high level

The tool is a **static web site**. It is plain HTML, CSS and JavaScript,
with **no build step** and no server code. GitHub Pages serves the files
as they are in the repository. The pages read JSON data files with
`fetch()`, and keep all user work in the browser's `localStorage`.

There are five pages:

| Page | Path | Script | Purpose |
|---|---|---|---|
| The tool | `index.html` | `js/app.js` | Laydown, attacks, simulation, results, overrides, history, reports |
| Blue Builder | `blue/index.html` | `js/blue.js` | Make a laydown file |
| Red Builder | `red/index.html` | `js/red.js` | Make an attacks file |
| Pk Builder | `pk/index.html` | `js/pk.js` | Make a Pk table file |
| Doctrine Builder | `doctrine/index.html` | `js/doctrine.js` | Make a doctrine file |

The builders never change the tool's storage. They talk to the tool only
through exported files.

### 1.1 Script model

The browser scripts are **classic scripts, not modules**. Each one defines
globals that the scripts after it use, so **the load order matters**.

`index.html` loads, in this order:

1. `js/prng.js` (in `<head>`): replaces `Math.random` with a seeded
   generator (mulberry32). Simulations are reproducible.
2. `js/engagement-models.js`: `ENGAGEMENT_MODELS`.
3. `js/engine.js`: the simulation engine and data normalisers.
4. `js/leaflet.js`: the Leaflet map library (third party, not changed).
5. `js/catalog.js`: `DEFENSE_CATALOG`, `PLATFORM_CATALOG`, labels and colours.
6. `js/simulate.js`: `runSimulation()`, the browser wrapper of the engine.
7. `js/ui.js`: `showModal()`, `showToast()`.
8. `js/app.js`: the tool.

The builder pages load `engine.js → catalog.js → ui.js →
builder-common.js →` their page script. They use `<base href="../">`, so
`css/`, `js/` and `data/` resolve from the repository root.

`js/engine.js` and `js/engagement-models.js` also run in **Node**. Each
ends with a small `module.exports` block that does nothing in the
browser. The tests and `scripts/parity-check.js` run their source with a
`module` object (see `loadBrowserScript()` in `tests/setup.js`).

### 1.2 Data flow in the tool

```
data/*.json ──fetch──► loadData() ──► mergeLoadedData()      (catalogs, targets, laydown)
                                   └► applyEngagementConfig() (Pk table, doctrine)
user actions ──► attack manifest / queue
              └► _attackDefenses(targetId)  (own + in-range systems, CAP positions)
              └► _runNewAttack() ──► runSimulation() ──► runSimulationCore()  (engine)
                                 └► draw log, results ──► history snapshot (simHistory)
results panel ◄── renderSimulationResults() / rerenderWithOverrides()
change (override, CAP move, outside doctrine)
              └► _changeOverrides() ──► _replayAttack() (same draws)
                                     └► _propagateHistory() (re-runs later attacks and reloads)
all state ──► localStorage (see section 4.3)
```

### 1.3 The engine

`runSimulationCore(manifest, defenses, initialMagazineState, excluded,
config)` in `js/engine.js` is a pure function. It reads no DOM and no
storage. For each **threat type** in `doctrine.typeOrder`, for each
**platform** of that type in the manifest, it applies organic attrition,
then lets each **system** in `doctrine.engage[type]` engage the threats
that are left, in order. Each deployed entry of a system fires from its
own magazine. The **engagement model** of the system
(`js/engagement-models.js`: kinetic, directed energy, gun, patrol) gives
the kill probability and the interceptors per threat.

Optional `config` keys:

| Key | Purpose |
|---|---|
| `draws` | A draw log (`createDrawLog()`): records or replays the random numbers of each entry, so a re-run with a change gives the same luck |
| `overrides` | Manual results per row: `incoming`, `killed`, `used`, `disengaged` |
| `attrition` | Percentage lost before the first layer, per threat type |
| `reserves` | Interceptors in reserve chips, used by an interceptors-used override |
| `doctrine` | A doctrine for this run only (systems engaged outside the doctrine) |

The engine returns one record per engagement (`byThreatType → platforms
→ engagements`). [ENGAGEMENT.md](ENGAGEMENT.md) gives the rules in detail.

### 1.4 History, replays and propagation

Each attack, reload and the initial state is a **snapshot** in
`simHistory`. An attack snapshot keeps its manifest, its defenses, the
magazines and reserves before and after, its **draw log**, its overrides,
its attrition rates, its CAP moves (`capMoves`) and its systems engaged
outside the doctrine (`doctrineAdds`).

When the user changes an attack (override, CAP move, outside doctrine),
`_changeOverrides()` re-runs that attack with its own draw log, then
`_propagateHistory()` re-runs each later attack from its new start state
and redoes each reload. Attacks recorded under another Pk table or
doctrine, or before draw logs existed, cannot be re-run; their magazines
only move by the difference (`_canReplay()`).

---

## 2. Directory structure

```
threat-model/
├── index.html              The tool page
├── blue/ red/ pk/ doctrine/ The four builder pages (index.html each)
├── css/                    Stylesheets
├── js/                     Browser code
├── data/                   Data files read by the pages and scripts
│   ├── schemas/            JSON Schemas of the data files
│   └── batch/              Laydowns and attack files for batch runs
├── scripts/                Node and Python tools (batch, checks, data maintenance)
├── tests/                  Vitest unit tests
├── docs/                   Guides, plans and screenshots
├── .github/workflows/      GitHub Actions (hourly laydown sync from Box)
├── output/                 Batch output (ignored by git, except .gitkeep)
├── package.json            npm scripts and dependencies
└── vitest.config.js        Unit-test configuration
```

### 2.1 Pages and styles

| File | What it does |
|---|---|
| `index.html` | The tool page: header and toolbar, left panel (target, map, defense cards, add form), right panel (attack builder, manifest, queue, results), print area, history dialog, modal, hidden file inputs. |
| `blue/index.html`, `red/index.html`, `pk/index.html`, `doctrine/index.html` | Builder page shells: header with name field and buttons, an empty main area that the page script fills, a storage notice, the modal. |
| `css/style.css` | The shared stylesheet (tool and builders): design variables in `:root`, every component, the print styles (`@media print`, `.pr-*`) for the PDF report. |
| `css/pk.css`, `css/doctrine.css` | Extra styles for the Pk and Doctrine Builders. |
| `css/leaflet.css` | Leaflet map styles (third party). |

### 2.2 Browser code (`js/`)

| File | What it does |
|---|---|
| `app.js` | The tool controller (about 7,600 lines with comments). Start-up (`init()`, `loadData()`), defense panel, attack builder and Layers editor, simulation (`simulate()`, `simulateQueue()`), results panel, overrides (`activateOverrideEdit()`, `_changeOverrides()`), replays and history (`_replayAttack()`, `_propagateHistory()`, `navigateToSnapshot()`), reload, CAP moves, outside doctrine, imports and exports, PDF report (`_buildPrintDocument()`), `localStorage` persistence, and test hooks (`window._…Direct`). Its sections have `// ───` banners. |
| `engine.js` | The simulation engine (`runSimulationCore()`), catalog builders, Pk-table and doctrine normalisers, draw logs, attrition, manual results. Runs in the browser and Node. |
| `engagement-models.js` | The four engagement models: `kinetic`, `directed_energy`, `gun`, `patrol`. Each gives the kill probability, the cost per threat, and the per-pass caps. |
| `simulate.js` | `engineConfig()` and `runSimulation()`: give the engine the active Pk table, doctrine and catalogs. |
| `prng.js` | The seeded random generator; `window._setSeed()`, `window._getSeed()`. |
| `catalog.js` | The catalog globals (filled at start-up) and display constants (tier colours, threat labels and icons). |
| `ui.js` | `showModal()` (a Promise-based dialog) and `showToast()`. |
| `builder-common.js` | Shared builder code: catalog loading, the type-ahead search box (`attachTypeAhead()`), file download and read, draft storage. |
| `blue.js`, `red.js`, `pk.js`, `doctrine.js` | The four builder pages. Each keeps a draft in `localStorage` and exports a file. Each has test hooks (`window._blueState`, `_redBuildExport`, …). |
| `leaflet.js` | Leaflet 1.x (third party). |

### 2.3 Scripts (`scripts/`)

| Script | Status | What it does |
|---|---|---|
| `batch-sim.js` (`npm run batch`) | Live | Runs every laydown × attacks file in `data/batch/` in headless Chromium. Writes PDFs, `combined.pdf`, `results.xlsx` and `sim_data.json` to `output/<date>/`. Options `--pk`, `--doctrine`. |
| `e2e-check.js` (`npm run e2e`) | Live | Browser checks of the tool and the builders (about 190 checks). `--only <section>` runs one section. |
| `parity-check.js` (`npm run parity`) | Live | Compares the engine with the legacy engine at git ref `9bded9b` on every batch combination. |
| `verify-results.js` | Live | Re-runs a batch and checks `results.xlsx` and the reports. |
| `compare-results.js` | Live | Compares the cell colours of two `results.xlsx` files. |
| `sync-laydown.js` (`npm run sync-laydown`) | Live | Validates a laydown file (path or Box link) and writes it into `data/defaults.json`. The hourly workflow runs it. |
| `laydown-docx.py` | Live | Writes a Word document of a laydown file, grouped by country. |
| `docs-screenshots.js` | Live | Takes the screenshots in `docs/images/` for the user guide. |
| `merge-laydowns.py` | Occasional | Merges the standalone batch laydowns onto `defaults.json`. |
| `generate-engagement-defaults.js` (`npm run defaults`) | **One-off — do not run** | Made the first `pk-table.json` and `doctrine.json` from the legacy engine. Running it now overwrites later manual edits. |
| `apply-reloads.js` | One-off | Wrote chip counts from a spreadsheet into the laydowns. |
| `add-narratives.js`, `update-narrative-titles.js`, `verify-narratives.js` | One-off | Added narrative pages to a June 2026 batch report. `verify-narratives.js` has fixed paths on the original machine. |

Each script header gives its usage, options, inputs and outputs.

### 2.4 Tests (`tests/`)

| File | What it tests |
|---|---|
| `setup.js` | Not a test. Loads the browser engine into Node, and builds mock catalogs, a mock Pk table and a mock doctrine (`buildMockConfig()`), and the real-data config (`buildRealConfig()`). |
| `applyEngagement.test.js` | Kill and magazine arithmetic. |
| `models.test.js` | Each engagement model, and the tier roll. |
| `runSimulation.test.js` | The engine on mock data: order, magazines, caps, draw logs, overrides, attrition, normalisers. |
| `realData.test.js` | The shipped data loads cleanly, and worked examples on real data. |

---

## 3. Data files (`data/`)

The tool reads these files at start-up (`loadData()` in `js/app.js`).
JSON Schemas are in `data/schemas/`.

| File | Contents | Used by |
|---|---|---|
| `targets.json` | Locations: `id`, `name`, `country`, `location` [lat, lon], `infrastructure`, and for sea locations `coverage_operators` (partner countries included by default) | Tool, builders, scripts |
| `defenses.json` | Defense systems: `id`, `name`, `range_km`, `threat_range_overrides` (range per threat type), `batteries` (systems per file unit), `armament.standard_loadout` (interceptors per battery), `shared` (patrols), `engagement` (model and its parameters) | Tool, builders, scripts |
| `attacks.json` | Attack platforms: `id`, `name`, `type` (threat type), `payload_kg`, `range_km`, `salvo_sizes` | Tool, builders, scripts |
| `defaults.json` | The default laydown (laydown file format, with an `_instructions` block). **Synced hourly from Box** — see 4.1. | Tool, Blue Builder, scripts |
| `pk-table.json` | The default Pk table: per-shot `pk` and `shots` for every system × platform, and tier multipliers | Tool, Pk Builder, tests |
| `doctrine.json` | The default doctrine: `typeOrder`, `engage` (systems per threat type, in order), `locked` | Tool, Doctrine Builder, tests |
| `attrition.json` | Organic attrition: `ballistic.pct`; `distance.pct_by_country` and `pct_by_target` for drones and cruise missiles | Tool |
| `presets.json` | Preset groups (for example a Carrier Strike Group) and their component systems | Tool, Blue Builder |
| `data.json` | An empty list of scenario targets that the tool still reads (kept for compatibility) | Tool, batch scripts |
| `batch/laydowns/*.json`, `batch/attacks/*.json` | Inputs of `batch-sim.js`. Attack files can have `narratives` per damage level. `batch/laydowns/standalone/` holds the inputs of `merge-laydowns.py`. | Batch scripts |
| `sample-attacks.json`, `sample-laydown.json` | Small example files | Batch scripts, people |
| `emplacements.json` | Empty; not used | — |
| `attacks.data.js`, `defenses.data.js`, `targets.data.js` | Retired stubs; nothing loads them | — |

The exchange file formats (laydown, attacks, Pk table, doctrine) are in
the [User Guide, section 2.7](USER_GUIDE.md#27-file-formats).

Units to remember:

- A laydown `quantity` counts **systems**. The tool multiplies it by
  `batteries` in `defenses.json` to get batteries. A system's full
  magazine is `standard_loadout × batteries`.
- A laydown `chips` is the **total** loads, including the first.
  In memory the tool keeps the **reserve** (`def.reloads` = chips −
  systems, never below 0, can be fractional).

---

## 4. Other inputs and stores

### 4.1 Laydown sync from Box (GitHub Actions)

`.github/workflows/sync-laydown.yml` runs every hour (at :17) and on
demand (**Actions → Sync default laydown from Box → Run workflow**). It
downloads the authoritative laydown from Box, validates it with
`scripts/sync-laydown.js`, and commits `data/defaults.json` if it changed.
An invalid file fails the run and changes nothing.

It needs the repository secret **`BOX_LAYDOWN_URL`**: the Box shared link
of the laydown file, shared with "People with the link". The link is
private: never write it in the repository or print it in logs.

Because of this sync, **do not edit `data/defaults.json` by hand**: the
next sync replaces it. Change the Box file instead.

### 4.2 Map tiles

The mini-map loads basemap tiles from CARTO (with the API key in
`js/app.js`, `CARTO_API_KEY`) and falls back to Esri World Dark Gray. The
CARTO key only works on the web origins that its owner allowed. After a
change of site address, add the new origin to the key, or the map uses
the Esri fallback. Tiles are refused on `127.0.0.1` during local tests;
the e2e checks ignore those errors.

### 4.3 Browser storage (`localStorage`)

| Key | Written by | Contents |
|---|---|---|
| `threatmodel_targets_v2` | Tool | Target catalog with the current laydown |
| `threatmodel_mag_v2` | Tool | Magazines (`defId → interceptors`; a missing key means full) |
| `threatmodel_session_v2` | Tool | Selected target, manifest, queue, per-target results, pending CAP moves |
| `threatmodel_history_v2` | Tool | `simHistory` and the cursor |
| `threatmodel_seed_v2` | Tool | Random generator state |
| `threatmodel_laydown_name_v2`, `threatmodel_attack_name_v2` | Tool | Names in the header badges |
| `threatmodel_pk_v1`, `threatmodel_doctrine_v1` | Tool | Imported Pk table and doctrine (`{ name, data }`) |
| `threatmodel_blue_builder_v1`, `_red_builder_v1`, `_pk_builder_v1`, `_doctrine_builder_v1` | Builders | Builder drafts |

**Reset to Default** in the tool (`resetData()`) clears the tool's keys;
the builder drafts stay. When you change
the format of a stored value, add a migration in the load code (see
`_migrateReloadUnits()` and `_normalizeOverrides()` in `js/app.js`) or
change the key's version suffix.

### 4.4 Test hooks

Scripts drive the pages through `window` functions: `_setSeed`,
`_importLaydownDirect`, `_importAttackQueueDirect`, `_importPkTableDirect`,
`_importDoctrineDirect`, `_simulateQueueDirect`, `_getSimulationResults`,
`_buildPrintDocument`, `_appReady` (tool); `_blueState`, `_redBuildExport`,
`_pkApplyData`, `_doctrineReady` and similar (builders). Keep them when you
refactor: `batch-sim.js`, `verify-results.js` and `e2e-check.js` use them.

---

## 5. Set up and run locally

Requirements: Node 18 or later (Node 20 recommended), Python 3, git.

```bash
git clone git@github.com:josh-wallin/threat-model.git
cd threat-model
npm install
npx playwright install chromium     # for e2e, batch and screenshots
```

Serve the repository over HTTP (the pages use `fetch()`, which does not
work from `file://`):

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

| Command | Purpose |
|---|---|
| `npm test` | Unit tests (Vitest) |
| `npm run e2e` | Browser checks (`-- --only tool` for one section) |
| `npm run parity` | Engine parity with the legacy engine |
| `npm run batch` | Batch run of `data/batch/` into `output/` |
| `node scripts/docs-screenshots.js` | Retake the user-guide screenshots |

Before you push a change to the engine, the tool or the data, run
`npm test` and `npm run e2e`. Run `npm run parity` after an engine change.

---

## 6. Deploy

GitHub Pages serves the `main` branch from the repository root. A push to
`main` deploys the site within a few minutes. There is no build.
Collaborators push to `main` directly, or open a pull request.

After the move to `josh-wallin/threat-model`, check these settings once:

- **Settings → Pages**: source is `main`, folder `/` (root).
- **Settings → Secrets and variables → Actions**: `BOX_LAYDOWN_URL` exists.
- **Settings → Actions → General → Workflow permissions**: read and write,
  so the sync workflow can commit.
- The CARTO key allows `https://josh-wallin.github.io` (see 4.2).

---

## 7. Common changes

**Add a target.** Add it to `data/targets.json` (id, name, country,
location, infrastructure). For a sea location, add `coverage_operators`
and add a rate to `data/attrition.json` (`pct_by_target`). Add systems to
it in the Box laydown.

**Add a defense system.** Add it to `data/defenses.json` with an
`engagement` model. Add its row to `data/pk-table.json` (Pk Builder, then
replace the file) and add it to the doctrine lists in `data/doctrine.json`
(Doctrine Builder). Run `npm test`: `realData.test.js` checks that the Pk
table is complete.

**Add an attack platform.** Add it to `data/attacks.json` with a threat
`type`, then add its column to `data/pk-table.json`.

**Change the default Pk table or doctrine.** Make the file in the
builder, export it, and replace `data/pk-table.json` or
`data/doctrine.json`. Do not run `npm run defaults`.

**Change the engine.** Change `js/engine.js` or
`js/engagement-models.js`, add a unit test, and run `npm test`,
`npm run e2e` and `npm run parity`. Update [ENGAGEMENT.md](ENGAGEMENT.md).

---

## 8. Conventions

- **No build, no modules in the browser.** New browser code goes in a
  classic script; keep the load order in each HTML page.
- **Comments.** Every file has a header. Every function has a doc comment:
  purpose, `@param`, `@returns` (or "Returns nothing" with its side
  effects). Comment lines that are not obvious. Write comments and docs in
  ASD-STE100 Simplified Technical English: short sentences, active voice,
  one idea per sentence.
- **Terms.** Use the terms of the [User Guide](USER_GUIDE.md#terms):
  laydown, entry, chip, magazine, engagement, snapshot, override, CAP.
- **Data ids** are lowercase with underscores and never change: saved
  sessions and files refer to them.
- **Plans** for larger features go in `docs/plans/`. The shot-doctrine
  plan (`docs/plans/shot-doctrine.md`) is designed but not built.

---

## 9. Known issues

These issues were found while the code was commented. None is fixed yet.

**Tool (`js/app.js`, `css/style.css`)**

- `simulateQueue()`: after the queue runs, the tool saves the selected
  target's old view over the result that the queue stored for it. A target
  that was selected during the run then shows no result (the attack is in
  the history). Fix: save the target state before the loop, not after.
- `css/style.css`: the history dialog panel uses `--surface` and
  `--surface-raised`, and the engagement prose uses `--text-primary` and
  `--text-muted`. None of these variables is defined, so the history panel
  is transparent.
- `importLaydown()`: keeps the old history (its entries refer to the
  replaced laydown) and does not clear pending CAP moves.
- `importAttackQueue()`, `_importAttackQueueDirect()`: reset the magazines
  without `_applyInitialMagazine()`, so an entry with fewer chips than
  systems starts full.
- `_restoreSession()`: does not restore `lastSimSnapshotId`; after a page
  reload the shown attack can be the wrong history entry.
- "Attack #n" in the history counts reloads; the CAP strip does not.
- The per-attack "Interceptor Expenditure" table of the report leaves out
  interceptors drawn from reserve chips (the totals include them).
- `performGlobalReload()`: asks about later history even when nothing
  needs a reload.
- `renderAttackManifest()`: `THREAT_ORDER` has no `drone_jet`.
- Some CSS rules are unused, and the srbm and mrbm chips have no colour.

**Engine (`js/engine.js`, `js/ui.js`)**

- `attritionArrivals()`: a rate above 100 gives negative arrivals.
- A misspelled `engagement.model` in `defenses.json` makes the system
  "Cannot engage" without a warning.
- `applyEngagement()`: `Math.floor(magazine / shots)` has no small
  tolerance; with fractional magazines it can engage one threat fewer.
- `showModal()`: a second call while a dialog is open leaves the first
  Promise unresolved.

**Builders**

- Pk Builder: on a first visit with no `pk-table.json`, the error message
  is replaced by a success message.
- Doctrine Builder: **Clear All** counts locked systems and always says
  locked systems were kept.
- Blue Builder: entries with `disabled: true` are kept but not shown.
- Red Builder: a negative salvo is ignored without a message.

**Scripts**

- `verify-results.js`: exits 0 when checks fail, and can compare the
  wrong rows if a combination runs no attacks.
- `generate-engagement-defaults.js`: crashes without `--ref`, and
  overwrites manual Pk and doctrine edits with it.
- `merge-laydowns.py`, `apply-reloads.js`: match entries by system only.
- `e2e-check.js`: the summaries and water sections do not ignore refused
  map tiles.
- The narrative scripts duplicate helper code and have fixed paths.
