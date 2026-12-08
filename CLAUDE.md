# CLAUDE.md — Strike Assessment Tool

Working rules for Claude Code sessions on this repository. Claude Code
loads this file into every session. The full context (design decisions,
data sources, history, open issues) is in **`docs/HANDOFF.md`**: read the
sections that apply before you change the engine, overrides/history, data
files, or deploy settings.

## What this is

A static, vanilla-JavaScript web tool (no build step) that adjudicates
Iranian missile and drone attacks against layered air defenses in the
Middle East, for wargames. GitHub Pages serves `main` from the repository
root: **every push to `main` deploys the live site.**

- Repository: https://github.com/josh-wallin/threat-model
- Live site: https://josh-wallin.github.io/threat-model/
- Docs: `docs/HANDOFF.md` (context), `docs/DEVELOPER_GUIDE.md` (architecture,
  files, formats, storage), `docs/USER_GUIDE.md` (users), `docs/ENGAGEMENT.md`
  (engine rules). PDFs of the two guides are in `docs/`.

## Commands

```bash
npm install && npx playwright install chromium   # once
python3 -m http.server 8000                      # serve locally → http://localhost:8000/
npm test                                         # unit tests (Vitest)
npm run e2e                                      # browser checks (Playwright)
npm run e2e -- --only <section>                  # tool|water|replay|used|caps|doctrine-off|attrition|reload|export|patrols|pk|doctrine|blue|red|fixes
npm run parity                                   # engine vs legacy engine (after engine changes)
npm run batch                                    # 25 laydown × attack runs → output/<date>/
node scripts/verify-results.js [output-dir]      # re-check a batch
node scripts/docs-screenshots.js                 # retake docs/images/ after UI changes
node scripts/docs-pdf.js                         # rebuild docs/*.pdf after guide changes
```

## How changes reach the site

- The maintainers commit and push to `main` directly.
- **Always `git pull --rebase origin main` before you push**: a GitHub
  Actions bot commits `data/defaults.json` (hourly Box sync).
- Before a push: `npm test` and the relevant `npm run e2e -- --only …`
  sections; the full `npm run e2e` for larger changes; `npm run parity`
  after engine changes.
- Commit messages: a short title, then a body that says what changed and
  why. If simulation numbers change, say which and by how much (compare
  `sim_data.json` of a batch run before and after).

## Architecture in one screen

- Pages: `index.html` + `js/app.js` (the tool); `blue/`, `red/`, `pk/`,
  `doctrine/` builder pages + `js/blue.js`, `red.js`, `pk.js`,
  `doctrine.js` (+ `js/builder-common.js`). Builders talk to the tool only
  through exported JSON files.
- **Classic scripts with globals; load order matters.** `index.html`:
  `prng.js` → `engagement-models.js` → `engine.js` → `leaflet.js` →
  `catalog.js` → `simulate.js` → `ui.js` → `app.js`.
- `js/engine.js` (`runSimulationCore`) is a pure function and also runs in
  Node (tests, parity). Keep it free of DOM and storage access.
- Data: `data/targets.json` (61 locations), `defenses.json` (24 systems),
  `attacks.json` (23 platforms), `pk-table.json`, `doctrine.json`,
  `attrition.json`, `presets.json`, `defaults.json` (default laydown).
- State lives in `localStorage` (keys `threatmodel_*`; list in the
  developer guide, section 4.3). History = `simHistory` snapshots; each
  attack keeps a **draw log** so it can be replayed with the same random
  numbers after a change.

## Rules

1. **Do not edit `data/defaults.json` by hand.** The hourly workflow
   (`.github/workflows/sync-laydown.yml`, `scripts/sync-laydown.js`)
   replaces it from the authoritative laydown on Box.
2. **Never print, write or commit the Box link** (secret
   `BOX_LAYDOWN_URL`).
3. **Any change to an attack after it ran** (override, CAP move, doctrine
   change, defenses) must go through `_changeOverrides()` in `js/app.js`,
   so the attack is replayed and later attacks are re-run
   (`_propagateHistory()`). Never mutate a snapshot's results directly.
4. **Keep the engine pure and deterministic.** Random numbers come only
   from `Math.random` (seeded by `prng.js`) or a draw log. Do not change
   the order in which entries draw numbers, or entry ids, without a reason:
   replays depend on draw streams keyed `type|platformId|defId`.
5. **Ids are permanent** (targets, systems, platforms, laydown entries):
   saved sessions, files and history refer to them. Add new ids; do not
   rename.
6. **Stored formats:** when you change what is saved in `localStorage` or
   in an exported file, add a migration on load (see
   `_migrateReloadUnits()`, `_normalizeOverrides()`, `restoreBlue()`) or
   change the key's version suffix.
7. **Keep the automation hooks** (`window._…Direct`, `_getSimulationResults`,
   `_buildPrintDocument`, `_setSeed`, builder `_…State`/`_…ApplyData`):
   batch, verify, e2e and screenshot scripts use them.
8. **Do not run `scripts/archive/*`.** They are one-off scripts;
   `generate-engagement-defaults.js` would overwrite manual Pk and doctrine
   edits.
9. **Shot doctrine** (`docs/plans/shot-doctrine.md`) is **deferred: ask
   Josh Wallin before you start it.**
10. **Comments and docs:** every file has a header; every function a doc
    comment (purpose, `@param`, `@returns` or "Returns nothing." + side
    effects); comment non-obvious lines. Write in ASD-STE100 Simplified
    Technical English (short sentences, active voice, present tense, one
    idea per sentence, the project's terms). Update the guides when
    behaviour changes, then rebuild the PDFs (and screenshots after UI
    changes).
11. Add or update tests with every fix: unit tests for engine logic, an
    e2e check for anything the browser shows.

## Units and terms (easy to get wrong)

- Laydown `quantity` = **systems**; the tool multiplies by `batteries`
  (Patriot: 1 system = 3 batteries × 12 = 36 interceptors).
- `chips` = **total** loads **including** the first; one chip = one full
  load of one system. Reserve chips (`def.reloads`) = chips − systems
  (can be fractional). Fewer chips than systems → starts partly loaded.
- Each patrol (CAP) entry is its own asset, numbered #1, #2 per type; a
  legacy id `shared_<system>` is one patrol across its listings.
- Capability = Pk > 0 in the Pk table (`canEngage`); use = doctrine
  (`effectiveAgainst`).
- Threat types, engine order: mrbm, srbm, cruise_missile, drone_jet,
  drone, fpv.
- Terms: laydown, entry, chip, magazine, reserve chips, engagement,
  snapshot, cursor, override, replay, CAP, place point (sea location).

## Pitfalls

- Pages use `fetch()`: serve over HTTP, not `file://`; hard-refresh after
  data changes (JSON is cached).
- Test in a clean state (**Reset to Default** or a private window):
  `localStorage` keeps old work across code changes.
- `app.js` builds HTML in template literals: escape user text; no
  comments inside them.
- CSS class names are built at run time (`threat-${type}`,
  `threat-row-…`, `threat-section-…`, `tier-…`, `tc-…`): search those
  patterns before you delete a rule.
- Map tiles are refused for `127.0.0.1` in tests; checks ignore
  `status of 403` errors.
- Run one `npm run batch` at a time (fixed port 8732).

## Open issues and decisions

See `docs/HANDOFF.md`, section 11: ⊘ at home still covers other
locations; stale merged batch laydowns; Red losses vs added threats; the
Gulf of Oman point is in the Arabian Sea; Arrow's 2,400 km range; the
CARTO key restriction.
