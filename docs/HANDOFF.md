# Strike Assessment Tool — Project Handoff

This file is the complete handoff of the Strike Assessment Tool to its new
maintainers. It is written for people **and** for Claude Code sessions.
`CLAUDE.md` at the repository root is loaded into every Claude Code session
and gives the working rules; this file gives the full context behind them.

Read this file before you change the engine, the overrides and history
code, the data files, or the deploy setup. For other work, read the
sections that apply.

| Document | Use it for |
|---|---|
| [`CLAUDE.md`](../CLAUDE.md) | Working rules for every session (always loaded by Claude Code) |
| **`docs/HANDOFF.md`** (this file) | Why the project is the way it is: decisions, data sources, history, open issues |
| [`docs/DEVELOPER_GUIDE.md`](DEVELOPER_GUIDE.md) | Architecture, file-by-file map, data formats, storage keys, setup |
| [`docs/USER_GUIDE.md`](USER_GUIDE.md) | How players and facilitators use the tool |
| [`docs/ENGAGEMENT.md`](ENGAGEMENT.md) | The engagement mathematics, Pk table, doctrine, overrides, replays, CAP moves |
| [`scripts/archive/README.md`](../scripts/archive/README.md) | The archived one-off scripts and their known bugs |
| [`docs/plans/`](plans/) | Feature plans (`shot-doctrine.md` is deferred; `builder-type-ahead.md` is built) |

The state described here is the state of `main` on 8 December 2026.

---

## Contents

1. [What the tool is](#1-what-the-tool-is)
2. [Ownership, accounts and deployment](#2-ownership-accounts-and-deployment)
3. [Daily workflow](#3-daily-workflow)
4. [Architecture](#4-architecture)
5. [Where files live](#5-where-files-live)
6. [Data: files, sources and current content](#6-data-files-sources-and-current-content)
7. [The engagement model in brief](#7-the-engagement-model-in-brief)
8. [Design decisions](#8-design-decisions)
9. [Testing and verification](#9-testing-and-verification)
10. [How to make common changes](#10-how-to-make-common-changes)
11. [Known issues and open decisions](#11-known-issues-and-open-decisions)
12. [Pitfalls](#12-pitfalls)
13. [Project history](#13-project-history)
14. [Terms](#14-terms)

---

## 1. What the tool is

The **Strike Assessment Tool** (subtitle: *Layered Air Defense Adjudicator —
Middle East*) is a wargame adjudication tool built at CNAS. It answers one
question per attack: **when Iran launches a given mix of ballistic
missiles, cruise missiles and drones at a given location, which defensive
systems engage them, how many threats do they destroy, how many
interceptors do they use, and how many threats get through?**

Who uses it:

- **Facilitators** run the tool during a game. They enter or import the
  Blue laydown and the Red attacks, simulate, and record results.
- **The Blue team** decides the laydown (which systems are at which
  locations). The **Red team** decides the attacks. Both use the builder
  pages to make files.
- **Players** argue about results. The tool lets the facilitator change a
  result (an override), move a combat air patrol, or engage a system
  outside the doctrine, and then re-simulates everything that follows.

What it is not: it is not a physics model. It uses probability-of-kill
(Pk) values per system and threat platform, an engagement order (doctrine),
magazine sizes and ranges. The numbers are game values agreed by the
project team, not authoritative estimates.

The tool was used in a live test in October 2026. During the live test
only quick fixes were deployed; larger features waited (see the
shot-doctrine plan, [section 8.16](#816-shot-doctrine-deferred)).

---

## 2. Ownership, accounts and deployment

### 2.1 Repository and site

| Item | Value |
|---|---|
| Repository | <https://github.com/josh-wallin/threat-model> (moved from `jwallin-cnas/threat-model` in December 2026; GitHub redirects the old URL) |
| Live site | <https://josh-wallin.github.io/threat-model/> (GitHub Pages, branch `main`, folder `/`) |
| Default branch | `main`. **A push to `main` deploys the live site** within a few minutes. |
| Previous owner | Josh Wallin, who keeps collaborator access |
| Maintainers | The collaborators who receive this handoff. They are in charge of the project and push to `main` directly. |

### 2.2 Accounts, secrets and keys

| Item | Where | Notes |
|---|---|---|
| **Box laydown link** | Repository secret `BOX_LAYDOWN_URL` (Settings → Secrets and variables → Actions) | The Box shared link of the authoritative Blue laydown file, shared with "People with the link". **Private: never write it in the repository, a commit message, an issue or a log.** `scripts/sync-laydown.js` never prints it. |
| **CARTO basemap key** | `CARTO_API_KEY` near the top of `js/app.js` | A browser key for CARTO's dark raster basemap (free tier, 5M tiles/month, non-commercial; issued at <https://carto.com/basemaps/apikey/>). Browser keys are public by nature; protect it with a website restriction. The key was replaced on 8 December 2026 for the new site address. **A test on that day showed the new key served tiles to an unrelated site, so it may not be restricted yet.** Restrict it to `https://josh-wallin.github.io` (plus `localhost` and `127.0.0.1` for local testing). If CARTO refuses the key, the map falls back to Esri's World Dark Gray basemap, which needs no key. |
| GitHub Actions token | Automatic (`github.token`) | The sync workflow commits and requests a Pages build with it. It needs **Settings → Actions → General → Workflow permissions: Read and write**. |

### 2.3 Checks to do once after the move to `josh-wallin`

- [ ] **Settings → Pages**: source is the `main` branch, folder `/`.
- [ ] **Settings → Secrets and variables → Actions**: `BOX_LAYDOWN_URL` exists.
      If it is missing, the hourly sync fails (Actions tab shows red runs).
- [ ] **Settings → Actions → General → Workflow permissions**: read and write.
- [ ] The CARTO key is restricted to the new site (see above).
- [ ] The live site loads, the map shows "© CARTO" in its corner credit,
      and **History**, **Export PDF** and an import work.

### 2.4 The hourly laydown sync (Box → `data/defaults.json`)

`.github/workflows/sync-laydown.yml` runs every hour at :17 and on demand
(**Actions → Sync default laydown from Box → Run workflow**):

1. Downloads the laydown from `BOX_LAYDOWN_URL`. A Box page link
   (`/s/<id>`) is changed to its direct download form (`/shared/static/<id>`).
2. Validates it with `scripts/sync-laydown.js`: JSON (not a Box sign-in
   page), known target ids, known system ids, whole quantities ≥ 1,
   chips ≥ 0, an operator on every entry, unique ids (a legacy shared
   patrol id may repeat).
3. If the laydown changed, commits `data/defaults.json` as
   `github-actions[bot]` with a message that lists each change by
   location, then asks GitHub for a Pages build.
4. If the file is invalid, the run fails and nothing changes; the live
   laydown stays as it was.

Consequences for maintainers:

- **Do not edit `data/defaults.json` by hand.** The next sync replaces it.
  Change the Box file instead (or turn the workflow off).
- The bot can push to `main` at any time: **always `git pull --rebase`
  before you push.**

---

## 3. Daily workflow

### 3.1 Set up

Requirements: Node 18 or later (Node 20 recommended; the workflow uses
20), Python 3 (standard library only), git, and a modern browser.

```bash
git clone git@github.com:josh-wallin/threat-model.git
cd threat-model
npm install
npx playwright install chromium     # browser for e2e, batch, screenshots, PDFs
```

### 3.2 Run the tool locally

The pages load JSON with `fetch()`, which does not work from `file://`.
Serve the repository root over HTTP:

```bash
python3 -m http.server 8000         # then open http://localhost:8000/
```

The tool keeps your work in the browser's `localStorage` for that address.
**Reset to Default** (header) clears the tool's storage. After you change
a data file, reload with a hard refresh (Cmd+Shift+R / Ctrl+Shift+R): the
browser caches JSON files.

### 3.3 Check, commit, push

```bash
npm test                 # unit tests (Vitest), about 125 tests, a few seconds
npm run e2e              # browser checks (Playwright), about 210 checks, a few minutes
npm run parity           # after an engine change
git pull --rebase origin main
git push origin main     # deploys the live site
```

- Commit to `main` directly (agreed practice). Run `npm test` and the
  relevant `npm run e2e -- --only <section>` before every push, and the
  full `npm run e2e` before larger pushes.
- Write commit messages with a short title and a body that says what
  changed and why. If a change moves simulation numbers, say which
  numbers and by how much (see [9.4](#94-when-a-change-moves-results)).
- After a push, open the live site with a hard refresh and check the
  change. Pages takes a few minutes.

---

## 4. Architecture

### 4.1 Pages

| Page | URL path | Script | Purpose |
|---|---|---|---|
| The tool | `/` (`index.html`) | `js/app.js` | Laydown, attacks, simulation, results, overrides, history, reports |
| Blue Builder | `/blue/` | `js/blue.js` | Make a laydown file |
| Red Builder | `/red/` | `js/red.js` | Make an attacks file (up to five attacks on screen) |
| Pk Builder | `/pk/` | `js/pk.js` | Make a Pk table file |
| Doctrine Builder | `/doctrine/` | `js/doctrine.js` | Make a doctrine file |

The builders keep their own drafts in `localStorage` and never touch the
tool's storage. Files are the only link between a builder and the tool.

### 4.2 No build, classic scripts, globals

- Plain HTML, CSS and JavaScript. No framework, bundler or transpiler.
  GitHub Pages serves the files as they are.
- The browser scripts are **classic scripts** (not ES modules). Each one
  defines **globals** that later scripts use, so **script order matters**.
  `index.html` loads: `prng.js` (in `<head>`) → `engagement-models.js` →
  `engine.js` → `leaflet.js` → `catalog.js` → `simulate.js` → `ui.js` →
  `app.js`. The builders load `engine.js → catalog.js → ui.js →
  builder-common.js →` their page script, with `<base href="../">`.
- `js/engine.js` and `js/engagement-models.js` also run in **Node**: each
  ends with a `module.exports` shim that does nothing in the browser. The
  tests and `scripts/parity-check.js` run their source text with a
  `module` object (`loadBrowserScript()` in `tests/setup.js`).
- The Node scripts in `scripts/` are ES modules (`"type": "module"` in
  `package.json`).

### 4.3 Data flow in the tool

```
data/*.json ──fetch──► loadData() ──► mergeLoadedData()       catalogs, targets, laydown
                                   └► applyEngagementConfig()  Pk table + doctrine (default or imported)
user ──► target, defenses, attack manifest, queue
     └► _attackDefenses(targetId)        own + in-range systems; CAP positions; on/off rules
     └► _runNewAttack() ─► runSimulation() ─► runSimulationCore()     the engine (pure)
                        └► draw log + results ─► snapshot in simHistory
results panel ◄── renderSimulationResults() / rerenderWithOverrides()
a change (override, CAP move, outside doctrine)
     └► _changeOverrides() ─► _replayAttack()      same attack, same recorded random draws
                          └► _propagateHistory()   later attacks re-run, reloads redone
state ──► localStorage (developer guide, section 4.3)
```

### 4.4 The engine

`runSimulationCore(manifest, defenses, initialMagazineState, excluded,
config)` in `js/engine.js` is a **pure function**: no DOM, no storage, no
globals except `ENGAGEMENT_MODELS`. Order of work:

1. For each threat type in `doctrine.typeOrder`
   (mrbm → srbm → cruise_missile → drone_jet → drone → fpv),
2. for each platform of that type in the manifest,
3. apply organic attrition (arrivals rounded **up**),
4. then for each system in `doctrine.engage[type]`, in order, let every
   deployed entry of that system that is in range for the type engage
   the threats that are left, from its own magazine.

Optional `config` keys: `draws` (a draw log for replays), `overrides`
(manual results), `attrition`, `reserves` (reserve-chip interceptors for
"interceptors used" overrides), `doctrine` (a per-attack doctrine). The
result is `byThreatType[].platforms[].engagements[]`, one record per
engagement, with optional fields documented in the `runSimulationCore`
doc comment.

### 4.5 History, replays and propagation

- `simHistory` is a list of **snapshots**: the initial state, attacks and
  reloads. `simHistoryCursor` is the entry the session is at.
- An attack snapshot keeps: manifest, target, defense list
  (`allDefenses`), magazines before/after, reserves before/after
  (`preReloadsState`/`reloadsState`), the **draw log**, overrides
  (`manualOverrides`), attrition rates, CAP moves (`capMoves`) and systems
  engaged outside the doctrine (`doctrineAdds`), plus the Pk/doctrine
  fingerprint it ran under.
- A **draw log** keeps one stream of random numbers per
  `threatType|platformId|defId`. A replay uses the same numbers, so a
  change affects only what follows from it. An entry with no recorded
  draw gets a hashed draw seeded by the snapshot id (same on every replay).
- `_changeOverrides()` re-runs the changed attack; `_propagateHistory()`
  then re-runs every later attack from its new start state and redoes
  each reload. `_carry()` keeps values set outside the history (a manual
  magazine edit).
- Attacks that cannot be replayed (recorded before draw logs, or under
  another Pk table/doctrine; see `_canReplay()`) only shift their
  magazines by the difference.

### 4.6 Persistence

All state is in `localStorage`; the keys and their contents are listed in
the developer guide, section 4.3. Formats changed several times; old saved
data is converted on load (`_migrateReloadUnits()`,
`_normalizeOverrides()`, `restoreBlue()`). **When you change a stored
format, add a migration or change the key's version suffix.**

### 4.7 Automation hooks

Scripts drive the pages through `window` functions: `_setSeed`,
`_importLaydownDirect`, `_importAttackQueueDirect`, `_importPkTableDirect`,
`_importDoctrineDirect`, `_simulateQueueDirect`, `_getSimulationResults`,
`_buildPrintDocument`, `_appReady` (tool), and `_blueState`,
`_blueApplyData`, `_blueBuildExport`, `_redState`, `_pkState`,
`_doctrineApplyData`, `…Ready` (builders). `batch-sim.js`,
`verify-results.js`, `e2e-check.js`, `docs-screenshots.js` use them.
**Keep them when you refactor.**

---

## 5. Where files live

```
threat-model/
├── index.html                 The tool page
├── blue/ red/ pk/ doctrine/   Builder pages (index.html each)
├── css/
│   ├── style.css              Shared stylesheet (tool, builders, print/PDF styles)
│   ├── pk.css, doctrine.css   Pk and Doctrine Builder styles
│   └── leaflet.css            Leaflet (third party)
├── js/
│   ├── app.js                 The tool (about 7,600 lines; `// ───` section banners)
│   ├── engine.js              Simulation engine, normalisers, draw logs (browser + Node)
│   ├── engagement-models.js   kinetic, directed_energy, gun, patrol
│   ├── simulate.js            runSimulation(): engine + active Pk table/doctrine
│   ├── prng.js                Seeded Math.random (mulberry32)
│   ├── catalog.js             Catalog globals, threat labels, tier colours
│   ├── ui.js                  showModal(), showToast()
│   ├── builder-common.js      Shared builder code (catalogs, type-ahead, files, drafts)
│   ├── blue.js red.js pk.js doctrine.js   Builder pages
│   └── leaflet.js             Leaflet 1.9.4 (vendored, third party)
├── data/
│   ├── targets.json           61 locations (5 sea "place points")
│   ├── defenses.json          24 defense systems
│   ├── attacks.json           23 attack platforms
│   ├── defaults.json          Default laydown — synced hourly from Box
│   ├── pk-table.json          Default Pk table
│   ├── doctrine.json          Default doctrine
│   ├── attrition.json         Organic attrition rates
│   ├── presets.json           Preset groups (CSG, SAG)
│   ├── data.json              Legacy empty scenario list (still fetched)
│   ├── sample-*.json          Small example files
│   ├── schemas/               JSON Schemas of the data files
│   └── batch/                 Batch inputs: laydowns/ (5 strategies + standalone/), attacks/ (5 strategies)
├── scripts/
│   ├── batch-sim.js           npm run batch
│   ├── e2e-check.js           npm run e2e
│   ├── parity-check.js        npm run parity
│   ├── verify-results.js      Re-check a batch output
│   ├── compare-results.js     Compare cell colours of two results.xlsx
│   ├── sync-laydown.js        Box → defaults.json (workflow)
│   ├── laydown-docx.py        Laydown file → Word document
│   ├── merge-laydowns.py      Standalone batch laydowns + defaults → *_merged.json
│   ├── docs-screenshots.js    Retake docs/images/
│   ├── docs-pdf.js            Rebuild docs/*.pdf
│   └── archive/               One-off scripts, not maintained (README inside)
├── tests/                     Vitest: setup.js + 5 test files
├── docs/                      Guides, this file, plans/, images/, PDFs
├── .github/workflows/sync-laydown.yml
├── output/                    Batch output (git ignores it)
├── CLAUDE.md, README.md, package.json, vitest.config.js
```

The developer guide, section 2, describes every file in a table.

A file named `CODEGUIDE.md` may exist in older local copies. Git ignores
it. It is from May 2026 and describes files that no longer exist; do not
use it.

---

## 6. Data: files, sources and current content

### 6.1 Sources and provenance

| Data | Source | How it changes |
|---|---|---|
| Default Blue laydown (`defaults.json`) | The authoritative laydown file on **Box** (the "Blue Laydown", ally/partner laydown, since 21 Oct 2026) | Edit the Box file; the hourly workflow syncs it |
| Defense systems (`defenses.json`): ranges, batteries, loadouts | Project team game values, set in the first versions (May–June 2026) and adjusted since (see git history) | Edit the file; run `npm test` |
| Attack platforms (`attacks.json`) | Project team game values (names, threat type, payload, range, salvo sizes) | Edit the file; add Pk cells |
| Pk table (`pk-table.json`) | Generated on 15 Oct 2026 from the **legacy engine** (git ref `9bded9b`) by converting each whole-engagement Pk to a per-shot Pk: `p = 1 − (1 − P)^(1/shots)`; then edited by hand (commits `832f907`, `811ca31`, `d56a4c1`, and later doctrine/Pk commits) | Pk Builder → export → replace the file |
| Doctrine (`doctrine.json`) | Generated from the legacy engine's engagement priority (same date), then edited (F-15I added and locked, VAMPIRE added, F-15I on cruise missiles) | Doctrine Builder → export → replace the file |
| Organic attrition (`attrition.json`) | Project decision, 3 Nov 2026 (see 8.11) | Edit the file |
| Target coordinates (`targets.json`) | Chosen by the team; recent additions justified in their commits (Strait of Hormuz 26.6 N 56.45 E; Seeb Air Base 23.601 N 58.282 E) | Edit the file |
| Batch strategies (`data/batch/`) | Five Blue strategies and five Red strategies from the June 2026 study; attack files carry damage narratives | Edit the files; see 11 for the stale merged laydowns |

Pk values and ranges are **game values**. When players dispute a value,
the agreed practice is an override in the game, then a data change later
if the team agrees.

### 6.2 Current catalog (8 Dec 2026)

**Threat types** (engine order): `mrbm`, `srbm`, `cruise_missile`,
`drone_jet`, `drone`, `fpv`. (`hypersonic` labels exist in `catalog.js`,
but no platform has that type.)

**Platforms (23):**

| Type | Platforms |
|---|---|
| MRBM | Ghadr, Haj Qasem, Khorramshahr, Shahab-3 |
| SRBM | Fateh-110, Khalij-e Fars, Qaem-1 / Borkan-H2, Zulfagher, Zulfagher-e Basir |
| Cruise missile | Abu Mahdi, Paveh / Quds-351 / Quds-2, Soumar |
| Jet drone | Shahed-238 (Geran-3), Geran-4, Geran-5 |
| Drone | Arash-2, Geran-2, Samad-3, Shahed-101, Shahed-129, Shahed-131, Shahed-136 |
| FPV | DJI FPV UAV |

**Defense systems (24)** (range km; batteries per system; interceptors per
battery; model):

| System | Range | Batt. | Load | Model / notes |
|---|---|---|---|---|
| THAAD | 200 | 1 | 48 | kinetic; vs MRBM a 10% chance of 1.5 shots (the only random element by default) |
| Arrow 2/3 | **2,400** | 1 | 24 | kinetic (see issue 11.6) |
| Aegis SM3 | 1,200 | 1 | 75 | kinetic |
| Patriot | 110 (30 vs SRBM/MRBM) | 3 | 12 | kinetic; one system = 3 batteries = 36 |
| David's Sling | 300 | 1 | 36 | kinetic |
| Cheongung II | 40 | 1 | 32 | kinetic |
| Aegis SM2 | 150 | 1 | 75 | kinetic |
| Aegis SM6 | 370 | 1 | 75 | kinetic |
| Iron Dome | 70 | 1 | 60 | kinetic |
| NASAMS | 60 | 1 | 18 | kinetic |
| IFPC-2 | 15 | 1 | 36 | kinetic |
| VAMPIRE | 15 | 1 | 20 | kinetic (cloned from IFPC-2) |
| Pantsir-S1E | 20 | 1 | 36 | kinetic |
| FS-LIDS | 15 | 1 | 16 | kinetic |
| M-SHORAD | 4 | 1 | 24 | kinetic |
| Merops | 20 | 1 | 10 | kinetic ("MEROPS Drone") |
| Phalanx C-RAM | 2 | 1 | 1,550 rounds | gun, 1 burst per pass |
| Tactical Jammer | 2 | 1 | — | directed energy, at most 5 kills per pass |
| High-Powered Microwave | 2 | 1 | — | directed energy |
| Containerized Laser | 2 | 1 | — | directed energy, at most 10 kills per pass; Pk 0 vs jet drones |
| Iron Beam | 10 | 1 | — | directed energy, at most 10 kills per pass |
| F-15E Patrol (×4) | 200 | 1 | 200 | patrol: first 20 threats per type at cell Pk, then 0.5 |
| F-15I Patrol (×4) | 200 | 1 | 100 | patrol: first 25 at cell Pk, then 0; **locked** in the doctrine |
| F/A-18 Patrol (×4) | 100 | 1 | 72 | patrol: first 20, then 0.5 |

**Locations (61):** Bahrain 3, Iraq 7, Israel 8, Jordan 3, Kuwait 8, Oman 6,
Qatar 5, Saudi Arabia 8, UAE 8, and 5 sea "place points" listed under
"United States": Mediterranean Sea, Persian Gulf, Strait of Hormuz, Red
Sea, Gulf of Oman.

**Default laydown:** 33 locations, 52 entries (changes with each Box sync).

**Doctrine:** `typeOrder` as above. List lengths: MRBM 7, SRBM 7, cruise
missile 13, jet drone 17, drone 21, FPV 21 systems. Patrols come **first**
in the cruise-missile and drone lists (outer layer), then Patriot, David's
Sling, Cheongung II, Aegis SM2/SM6, then shorter-range systems; Aegis
therefore engages only what the CAPs leave. `locked: ["f15i_patrol"]`.

**Presets:** Carrier Strike Group (F/A-18 patrol, SM3, SM6, SM2) and
Surface Action Group (SM3, SM6, SM2).

**Batch strategies:** Blue — Gulf Coast, U.S./Allied Bases, Proxy Wall,
Defend Israel, Hedge (`*_merged.json` = standalone strategy merged onto the
default laydown). Red — Economic Hardship, Double Tap, Attacking the
Aggressor, U.S. Military Targets, Commercial Shipping (5 attacks each).

### 6.3 Units (read before you touch laydowns)

- A laydown `quantity` counts **systems**. The tool multiplies it by
  `batteries` from `defenses.json` (Patriot: 1 system = 3 batteries).
- Full magazine of an entry = `standard_loadout × batteries × quantity`.
- **Chip** = one full load of **one system** (`standard_loadout ×
  batteries`; Patriot 36, THAAD 48; a patrol's whole magazine).
- A laydown's `chips` is the **total** loads **including** the first. An
  entry of N systems starts by using N chips; the rest are **reserve
  chips** (`def.reloads` in memory; can be fractional). Fewer chips than
  systems → starts partly loaded; 0 → starts empty. Default chips = 1.
- **Reload** spends reserve chips one system load at a time.
- **Patrols:** since 2 Nov 2026 every patrol entry is its own asset (own
  id, magazine, chips, per-attack cap), numbered #1, #2, … per type in
  target-list order. A legacy id `shared_<system>` is still one patrol
  wherever it is listed (one magazine, one chip pool).

---

## 7. The engagement model in brief

[`docs/ENGAGEMENT.md`](ENGAGEMENT.md) is the full reference. The rules
you need most often:

- **Per-shot Pk** `p` and **shots** per threat come from the Pk table.
  Kinetic engagement Pk: `P = 1 − (1 − p)^shots`. Example: Patriot vs
  Shahed-136, `p = 0.4687`, 3 shots → `P = 0.85`.
- Threats engaged = `min(threats left, floor(magazine / cost + 1e-9))`.
  Kills = `round(engaged × P)` (Math.round, .5 up). Leftover rounds that
  cannot pay a full engagement fire one **partial engagement** at a
  reduced P.
- **Tier multipliers** (low/medium/high) are all 1 by default, so no tier
  roll happens. The THAAD MRBM shot roll is the only default randomness.
- **Patrol** caps, **laser** kill caps and **gun** bursts apply per threat
  type per attack ("per pass"), across the platforms of that type.
- **Organic attrition** happens before the first layer (8.11).
- **Pk 0** = "Cannot engage": a doctrine system with Pk 0 against a
  platform shows a "Cannot engage" row. A system not in the doctrine list
  for a type shows no row.
- **Random numbers** come from the seeded generator in `prng.js`. The seed
  state is saved, so a session continues the same sequence after a reload.
  `batch-sim.js` sets the seed once per batch, so each combination's draws
  depend on the combinations before it.

---

## 8. Design decisions

Each decision gives what was decided, why, and where the code is. Dates
are commit dates.

### 8.1 Static site, no build (May 2026)
Plain files on GitHub Pages: no server to run, no secrets in the client
(except the public CARTO browser key), works offline once loaded, easy to
hand over. Leaflet is vendored (`js/leaflet.js`) to remove a CDN
dependency (25 May).

### 8.2 Cross-target coverage by range (22 May)
The first design used hand-placed "emplacements"; it was replaced by
automatic coverage: a system at location A defends location B when B is
within the system's range (`range_km`, or `threat_range_overrides` per
threat type, e.g. Patriot 30 km vs ballistic missiles). The range filter
now uses every type the system **can** engage (capability), not only the
doctrine's types (3 Nov). Code: `getCrossTargetDefenses()`,
`_attackDefenses()` in `js/app.js`.

### 8.3 Operators and default coverage (26 May, 3 Nov)
Every entry has an `operator` (the nation). A system at another location
is **on by default** if its operator is the United States, the target's
own country, or listed in the target's `coverage_operators` (sea place
points list their littoral partners: Mediterranean → Israel; Persian Gulf
→ Bahrain, Qatar, Kuwait, Saudi Arabia, UAE; Strait of Hormuz → Oman, UAE;
Red Sea → Saudi Arabia; Gulf of Oman → Oman, UAE). Other systems are
EXCLUDED by default; the user can switch each one on per target (⊘).
Code: `isCrossTargetDefenseDisabled()`.

### 8.4 Threat types (27 May, 6 Jun)
Ballistic missiles are split into SRBM and MRBM (different shot counts and
ranges); FPV is separate from drones; `drone_jet` was added for the
Shahed-238 family (6 Jun). Defense cards show one "Ballistic Missiles" chip
when a system engages both SRBM and MRBM.

### 8.5 Reproducibility (3 Jun)
`prng.js` replaces `Math.random` with a seeded generator so a batch run
gives the same numbers every time, and so replays are possible.

### 8.6 History with a cursor (28 May)
Every attack and reload is a snapshot. The user can go back to any entry;
a new attack or reload from an earlier entry asks before it deletes the
later entries (`_confirmTruncate()`).

### 8.7 Queue (28 May) and imports (31 May)
Attacks can be staged and run in order; magazines carry over. Laydowns and
attacks can be imported from files. **Import Laydown starts a new game**
(8 Dec 2026): it replaces every location's defenses, resets magazines from
the chips, and clears the history, results and pending CAP moves; the
confirmation suggests Export PDF first. **Import Attacks** fills the queue
and resets magazines from the chips (it no longer refills every magazine
to full; fixed 8 Dec).

### 8.8 Chips (15 Oct – 21 Oct)
Laydown files first had `reloads` (extra loads), then "loadouts", now
**`chips`** = total loads including the first, one chip per system load,
matching the physical game tokens. Old saved data and old files are
converted. Shared patrols use one chip pool (21 Oct). **Export Laydown**
(22 Oct) saves the current state, with remaining ammunition as chips, so a
game can continue from the file.

### 8.9 Data-driven engine (15 Oct, "Phases 1–6")
The engine was rebuilt to run from two data files instead of code: the
**Pk table** (per-shot Pk and shots per system × platform) and the
**doctrine** (systems per threat type, in order). The first versions were
generated from the legacy engine (`9bded9b`); `npm run parity` checks that
the new engine matches the legacy one on every batch combination
(stage 1 pinned within ±2, stage 2 averaged over seeds within ±5). The Pk
and Doctrine Builders edit these files. The generator is now archived
(it would overwrite later manual edits).

### 8.10 Overrides and replays (22 May; reworked 3 Nov)
Facilitators change a result row with the ⚙ form:

| Box | Rule |
|---|---|
| **Incoming** | Threats reaching this layer. The difference is added or removed at this layer; earlier layers keep their results. Can also be pre-set before an attack in the manifest's **Layers** editor; after simulating, the Layers editor edits the shown attack live. |
| **Killed** | Kills as set (at most the threats faced). |
| **Interceptors used** | Interceptors as set. Above the loaded magazine, the rest comes from reserve chips; the form refuses more than magazine + reserve. |
| Kills only | Interceptors = kills × shots per threat (one burst per kill for a gun), capped at the magazine. |
| Interceptors only | Kills stay as shown; to let kills follow the Pk with that budget, empty Killed. |
| **Disengage** | The system does not fire; its threats go to the next layer. |

An empty box is automatic. Every change replays the attack with its
recorded draws and re-runs every later attack (8.6, 4.5). No second attack
is created. Rows on a Pk-0 ("Cannot engage") system and on an exhausted
magazine can be overridden too.

### 8.11 Organic attrition (3 Nov)
Platforms lost before the first defenses (launch failures, duds, range):
ballistic missiles 5% everywhere; drones, jet drones, FPV and cruise
missiles by distance from Iran: **5%** Gulf states and Iraq, **10%** Saudi
Arabia and Oman, **15%** Israel, Jordan, Lebanon; sea points: Persian
Gulf, Hormuz, Gulf of Oman 5%, Red Sea 10%, Mediterranean 15%. Arrivals
are **rounded up**. The results open with a launched → lost → arrive
table. Data: `data/attrition.json`.

### 8.12 CAP moves (3 Nov)
A patrol (CAP) can be moved to any location **from a chosen attack on**,
and stays there until moved again or returned home. It is counted from
its new position: it engages there and at every location within range
under the usual on/off rules (so a CAP moved within 200 km of home still
covers home). One magazine wherever it is. Moves can be made on a
simulated attack (re-simulates it and later attacks) or for the next
attack (left-panel card, "CAPs elsewhere → Move here"). Stored as
`snapshot.capMoves`; pending moves in `pendingCapMoves`.

### 8.13 Capability vs doctrine; outside doctrine (3 Nov)
**Capability** = Pk > 0 in the active Pk table (`canEngage`). **Use** =
the doctrine (`effectiveAgainst`). Cards show capable-but-unused types as
dimmed dashed chips. On a simulated attack, a capable system that the
doctrine does not use against a type can be engaged for **that attack
only** ("Engage outside doctrine"), in the slot the **default** doctrine
gives it (after the nearest earlier system the active doctrine uses; by
tier if the default doctrine does not list it). Stored as
`snapshot.doctrineAdds`.

### 8.14 Reports (28 May; 21 Oct; 3 Nov)
**Export PDF** prints the history: per attack (platforms, attrition, every
engagement, interceptor expenditure, CAP moves, outside-doctrine use),
then final magazines, **chip changes** by country and location (which
chips to take off the board), Blue totals by interceptor type and
operator group (United States / Israel / Ally-Partner, e.g.
"United States: Patriot: -300 (150/450)"), and Red losses by class and
platform.

### 8.15 Builders (6 Oct; 21–23 Oct)
Blue and Red Builders for facilitators (type-ahead search, keyboard-first
entry; plan in `docs/plans/builder-type-ahead.md`), then Pk and Doctrine
Builders (15 Oct). Drafts are per browser; export/import files connect
them to the tool. The Blue Builder shows disabled entries as EXCLUDED with
a ⊘ toggle (8 Dec).

### 8.16 Shot doctrine (deferred)
`docs/plans/shot-doctrine.md` designs firing patterns (S, S-S, S-S-S,
S-L-S, S-S-L-S, S-L-S-L-S) per system × threat type in the Doctrine
Builder: the doctrine would own shot counts, the Pk table would hold Pk
only, and THAAD's random roll would go. It was deferred during the
October live test. **Status: deferred — ask Josh Wallin before you start
it.** When it is approved, build it from the plan's phases and recorded
decisions, in its own change.

### 8.17 Comments and documentation (Dec 2026)
Every code file has a header and every function a doc comment (purpose,
`@param`, `@returns` or "Returns nothing" + side effects), with comments
on non-obvious lines. Comments and docs follow **ASD-STE100 Simplified
Technical English**: short sentences, active voice, present tense, one
idea per sentence, one word per concept, the project's terms. The
commenting pass was proved behaviour-free by comparing syntax trees
(acorn for JS, Python `ast`) before and after.

### 8.18 December 2026 fixes
About 50 issues found during the commenting pass were fixed on 8 Dec
(commit `47fbbd0`; list in its message). `npm run e2e -- --only fixes`
holds one regression check per browser-visible fix. Two fixes changed
results: the attacks import now respects chips (one batch attack changed:
the Saudi Patriot at Prince Sultan AB, 4 systems with 3 chips, now starts
with 108 interceptors, not 144), and the engine's float tolerance (no
batch result changed).

### 8.19 Locations added in November
Strait of Hormuz place point at 26.6 N, 56.45 E (mid-strait, between
Musandam and Iran); Seeb Air Base / Muscat International Airport at
23.601 N, 58.282 E. The F-15I patrol was added to the cruise-missile
doctrine list (3 Nov).

---

## 9. Testing and verification

### 9.1 The checks

| Command | What it covers | Time |
|---|---|---|
| `npm test` | Vitest: engine arithmetic, models, full runs on mock data, real-data sanity and worked examples, the dialog helper | seconds |
| `npm run e2e` | Playwright: every tool feature, the four builders, scripts (`sync-laydown --check`, `laydown-docx.py`), and the December fixes | minutes |
| `npm run e2e -- --only <s>` | One section: `tool` (all tool sections), `water`, `replay`, `used`, `caps`, `doctrine-off`, `attrition`, `reload`, `export`, `patrols`, `pk`, `doctrine`, `blue`, `red`, `fixes` | faster |
| `npm run parity` | New engine vs legacy engine at `9bded9b` on all batch combinations | about a minute |
| `npm run batch` | All 25 laydown × attack combinations → `output/<date>/` (PDFs, `results.xlsx`, `sim_data.json`) | a few minutes |
| `node scripts/verify-results.js [dir]` | Re-runs a batch and checks `results.xlsx` and the report numbers (use the same `--pk`/`--doctrine` as the batch) | a few minutes |

Map tiles are refused for `127.0.0.1` during tests; the checks ignore
those errors (`status of 403`). Run only one `batch-sim.js` at a time: it
uses a fixed port (8732).

### 9.2 Unit-test fixtures
`tests/setup.js` loads the browser engine into Node and builds a small mock
world: five systems covering the four models (`sam`, `bmd` with a shot
roll, `laser`, `gun`, `cap`), five platforms, a Pk table with tier
multipliers 1 and mostly Pk 1 (exact kills), and a mock doctrine.
`buildMockConfig(overrides)` passes extra config keys through;
`buildRealConfig()` uses the shipped data.

### 9.3 Proving a refactor changes nothing
For comment-only or refactoring work, compare syntax trees: parse every
JS file with `acorn` (in `node_modules`) and every Python file with
`ast.dump`, strip positions, and compare hashes before and after. Then
run `npm test`, `npm run e2e`, `npm run parity`, and compare a batch (9.4).

### 9.4 When a change moves results
Run `npm run batch` before and after, and compare the two
`sim_data.json` files (ignore timestamps). State the differences in the
commit message: which combinations, which numbers, why. Example: the
8 Dec chips fix changed one attack under five laydowns.

---

## 10. How to make common changes

**Add a location.** Add it to `data/targets.json` (`id`, `name`, `country`,
`location` [lat, lon], `infrastructure`). For a sea point, add
`coverage_operators` and an attrition rate in `data/attrition.json`
(`pct_by_target`); for a land point in a new country, add the country to
`pct_by_country`. Add systems to it in the Box laydown.

**Add a defense system.** Add it to `data/defenses.json` (range, batteries,
`armament.standard_loadout`, `engagement.model` and its parameters; an
unknown model logs a warning and makes the system "Cannot engage"). Add
its Pk row (Pk Builder → export → replace `data/pk-table.json`) and add it
to the doctrine lists (Doctrine Builder → replace `data/doctrine.json`).
`npm test` checks that the Pk table is complete.

**Add an attack platform.** Add it to `data/attacks.json` with a threat
`type`, then its Pk column.

**Change Pk values or the doctrine.** Use the builders and replace the
default files. Run `npm test`, `npm run e2e`, and compare a batch (9.4).
Do not run `scripts/archive/generate-engagement-defaults.js`.

**Change the default laydown.** Change the Box file (the hourly sync
applies it), or run the workflow by hand.

**Add a tool feature.** Follow the existing patterns: state in `app.js`
globals, saved in `localStorage` (with a migration when a format
changes); a change to an attack's result goes through
`_changeOverrides()` so history propagation and replays stay correct; add
an e2e section or extend one; update the user guide.

**Change the guides.** Edit the Markdown; then `node scripts/docs-pdf.js`
(PDFs) and, after a UI change, `node scripts/docs-screenshots.js`
(screenshots; macOS renders the PDF page image with `qlmanage`).

---

## 11. Known issues and open decisions

### 11.1 Open decisions (need a choice before a change)
1. **A system switched off (⊘) at its own location still covers other
   locations.** ⊘ on an own card sets `disabled` on the laydown entry;
   `_attackDefenses()` uses it only for that target's own list. Decide
   whether ⊘ means "off everywhere".
2. **The committed merged batch laydowns** (`data/batch/laydowns/*_merged.json`)
   were made by the old `merge-laydowns.py`, which added some U.S.
   Patriot/THAAD batteries to allied entries of the same system. The fixed
   script matches by system and operator. Re-running it corrects the files
   and changes batch results.
3. **Red losses in the report count the launched manifest only**, not
   threats added at a layer by an Incoming override. Decide whether added
   threats count as Red losses.

### 11.2 Data questions
4. **Gulf of Oman place point** is at 23.699 N, 61.496 E, which is in the
   Arabian Sea, east of the Gulf of Oman proper. A point near 24.5 N,
   58.5 E would be inside the gulf. Not changed.
5. A **Musandam / Khasab** location was suggested (Strait of Hormuz
   coverage) and not added.
6. **Arrow 2/3 has a 2,400 km range**, so Israeli Arrow batteries appear
   (EXCLUDED by the operator rule) as cross-target cards at Gulf locations
   2,000+ km away. Consider a smaller range or a range per threat type.

### 11.3 Code issues (minor)
7. **CARTO key restriction** may be missing (2.2).
8. Older attacks recorded before draw logs re-run with live random numbers
   when overridden (`_computeDisplayResults()`), so two views can differ.
9. `sync-laydown.js`: a change only in the order of entries at a location
   writes the file with a "0 changes" message.
10. `appTargets` (from `data/data.json`) is loaded but not read.
11. `tests/setup.js` re-exports a few engine functions no test uses (kept
    as the helper's public list).
12. Intended behaviours that look like bugs: the Pk Builder writes
    `shots: 0` for directed-energy cells; the Doctrine Builder export drops
    locked ids that no type lists; the Pk Builder's `focusNeighbour` keeps
    an unused upward branch.
13. The archived scripts keep their bugs (`scripts/archive/README.md`).

---

## 12. Pitfalls

- **Script order and globals.** A new browser script must load after the
  scripts it uses; check every HTML page that loads it.
- **Template literals build most HTML** in `app.js`. Escape user text, and
  do not put comments inside them.
- **Class names built at run time**: `threat-${type}`, `threat-row-${type}`,
  `threat-dot-${type}`, `threat-section-${type}`, `tier-…`, `tc-…`,
  `btn-…`. Search for these patterns before you delete a CSS rule.
- **`localStorage` survives code changes.** Test with **Reset to Default**
  or a private window; add migrations for format changes.
- **The browser caches JSON**: hard-refresh after a data change.
- **Ids are stable keys** in saved sessions, files and history snapshots:
  never rename a target, system or platform id; add a new one instead.
- **`defaults.json` is owned by the Box sync** (2.4).
- **Replays depend on draw streams keyed by `type|platformId|defId`.**
  Changing entry ids or the order in which an entry draws random numbers
  changes replayed results.
- **The engine's `forcedResult()` and `applyEngagement()`** share
  magazine rules; change them together.
- **History propagation:** any feature that changes an attack after it
  ran must go through `_changeOverrides()` (with `forced`/`rerun` options
  when defenses or doctrine change), or later attacks go stale.
- **Pages deploy is immediate**: a broken push breaks the live site for
  everyone; run the checks first.

---

## 13. Project history

| Period | Main work |
|---|---|
| 21–31 May 2026 | First version: targets, defenses, attack builder, cross-target coverage, overrides, history, PDF export, queue, imports, operators, threat-type split |
| 1–10 Jun 2026 | Tests, batch runner, seeded PRNG, presets, sea locations, strategies, reloads, F-15I CAP, jet drones, batch report narratives (scripts now archived) |
| 6 Oct 2026 | Blue and Red Builders, CARTO basemap, new jet drones |
| 15 Oct 2026 | Data-driven engine (Pk table, doctrine, models), parity check, Pk and Doctrine Builders, e2e checks, chips (loadouts); shot-doctrine plan (deferred); live test begins |
| 19–23 Oct 2026 | Operator badges, chips in files, laydown Word export, type-ahead, ally/partner default laydown, report chip summaries, hourly Box sync, Export Laydown |
| 2–3 Nov 2026 | Independent patrols; report totals by class/operator; Strait of Hormuz and Seeb; water-point partners; overrides with replays and propagation; incoming overrides; organic attrition; interceptors-used overrides; CAP moves; capability vs doctrine and outside-doctrine engagement |
| 8 Dec 2026 | Repository moved to `josh-wallin`; full code comments; user and developer guides with screenshots and PDFs; about 50 fixes; one-off scripts archived; new CARTO key; this handoff |

`git log` has the detail; commit messages explain the why.

---

## 14. Terms

The user guide's [Terms](USER_GUIDE.md#terms) table defines the player
terms. Extra terms for developers:

| Term | Meaning |
|---|---|
| Entry / defense entry | One deployed system line at one location (`{ id, system, quantity, operator, chips, notes, disabled }`) |
| Snapshot / history entry | One item of `simHistory` (initial, attack, reload) |
| Cursor | The history entry the session is at |
| Draw log | Recorded random numbers of an attack, per entry stream |
| Replay | Re-running a recorded attack with its draw log |
| Propagation | Re-running every later history entry after a change |
| Pass | One threat type in one attack; per-pass caps apply to it |
| Place point | A sea location in `targets.json` (id ends in `_place_point`) |
| Capability / `canEngage` | Threat types with Pk > 0 in the active Pk table |
| `effectiveAgainst` | Threat types the doctrine uses the system against |
| Outside doctrine | A capable system engaged on one attack although the doctrine does not use it |
| Pending CAP move | A move for the next attack, not yet attached to a snapshot |
