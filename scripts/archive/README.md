# Archived scripts

The scripts in this folder are one-off scripts. Each script did one task
one time. The normal workflow does not use them.

**These scripts are not maintained.** Do not run them on the current data.
Some of them overwrite data files and remove manual edits. They stay here
as a record of how the data and the June 2026 report were made.

All the scripts find the repository root from their own location
(`scripts/archive/../..`). Run them from the repository root, for example
`node scripts/archive/apply-reloads.js`. No npm script runs them.

## generate-engagement-defaults.js

- **What it did:** It made the first data-driven engagement files from the
  legacy engagement code. It read `js/engagement.js` and `js/engine.js`,
  probed each system against each threat type, and changed each engagement
  Pk to a Pk for one shot.
- **When:** Phase 1 of the data-driven engine, 15 October 2026 (commit
  9bded9b). Commits 8011c6d and b35ff37 (15 October 2026) added the
  `--clone`, `--insert` and `--lock` options. The npm script
  `npm run defaults` ran it until it was archived.
- **Inputs:** `js/engagement.js` and `js/engine.js` from a git commit
  (`--ref REF`); `data/defenses.json`; `data/attacks.json`.
- **Outputs:** `data/pk-table.json`, `data/doctrine.json` and
  `data/defenses.json`. It overwrites all three files completely.
- **Known bugs:**
  - Without `--ref`, it crashes. It reads `js/engagement.js` from disk, and
    that file does not exist now.
  - With `--ref`, it overwrites all manual Pk and doctrine edits made after
    Phase 1. Examples: commit 832f907 (MEROPS Drone and Shahed-131),
    commit 811ca31 (the containerized laser cannot engage jet drones) and
    commit d56a4c1 (the F-15I patrol engages cruise missiles).
  - It puts the `--ref` value into a shell command (`git show REF:file`)
    without quotes. A value with shell characters runs as a command.

## apply-reloads.js

- **What it did:** It read loadout counts from the "Loadout Laydowns"
  spreadsheet and wrote them into the laydown files as `chips`.
- **When:** 8 June 2026 (commit 1d31de0, as reload counts). It changed to
  loadouts on 15 October 2026 (commit 6f5409c), to the `chips` field on
  19 October 2026 (commit e955e72), and to "one chip refills one system"
  on 21 October 2026 (commit 2e302c4).
- **Inputs:** the spreadsheet (argument 1, or
  `~/Downloads/Loadout Laydowns (1).xlsx`), with the sheets "Base" and
  "Strategy 1" to "Strategy 5".
- **Outputs:** `data/defaults.json` and the five
  `data/batch/laydowns/strategy_*_merged.json` files, rewritten in place.
- **Known bugs:**
  - It cannot set chips to 0. It skips a 0 in the spreadsheet.
  - It finds laydown entries by system only. When two entries at one
    location have the same system (for example, a U.S. and an allied
    battery), both get the same value.
  - `data/defaults.json` now comes from Box through
    `scripts/sync-laydown.js`. The next sync replaces a value that this
    script writes to that file.
  - `scripts/merge-laydowns.py` copies chips from the source files. If you
    run it after this script, it loses the Strategy values written here.

## add-narratives.js

- **What it did:** It made `combined_with_narratives.pdf` from a batch run
  folder. It added damage narrative pages after each combination. The fill
  color of each cell in a damage-level spreadsheet selected the narrative.
- **When:** 9 June 2026 (commit 6888328), for the June 2026 batch report.
- **Inputs:** a batch run folder (`output/<date>/`, with the `title__*.pdf`
  and content PDFs); a damage-level spreadsheet;
  `data/batch/attacks/strategy_*.json` (narrative text);
  `data/batch/laydowns/strategy_*_merged.json` (laydown names).
- **Outputs:** `<output-dir>/combined_with_narratives.pdf`.
- **Known bugs:**
  - The bookmark page index is wrong, and the script can crash, when a
    combination has no narrative items and an even page count.
  - It crashes when all the combinations of one laydown group are skipped
    (for example, because their PDFs are missing).
  - It puts the narrative text into the HTML without escape. A `<` or `&`
    in a narrative breaks the page.
  - It does not delete its temporary unzip folders.
  - The file names, column names and attack names are fixed to the five
    June 2026 strategies.
- **Replaced by:** `update-narrative-titles.js`.

## update-narrative-titles.js

- **What it did:** It made `combined_with_narratives_update.pdf`. This
  report has new title pages, one narrative page for each target (with a
  small map and the interceptors used) and a summary of the interceptors
  used.
- **When:** 9 to 10 June 2026 (commits 6888328, d7da161, af81f4d and
  eea9992).
- **Inputs:** a batch run folder (content PDFs and `sim_data.json`); a
  damage-level spreadsheet (fill colors and cell text);
  `data/batch/attacks/strategy_*.json`; `data/targets.json` (coordinates).
- **Outputs:** `<output-dir>/combined_with_narratives_update.pdf`.
- **Known bugs:**
  - The same bookmark bugs as `add-narratives.js`: the wrong page index or
    a crash when a combination has no narrative items and an even page
    count, and a crash when all the combinations of one laydown group are
    skipped.
  - It does not delete its temporary unzip folders.
  - The map puts a target without coordinates at 0°N 0°E.
  - The attack names, column names and tracked systems are fixed to the
    five June 2026 strategies.

## verify-narratives.js

- **What it did:** It checked `combined_with_narratives.pdf` (from
  `add-narratives.js`): the damage levels, the narrative text, the cell
  values in `results.xlsx` and the PDF page counts.
- **When:** 9 June 2026 (commit 6888328).
- **Inputs:** fixed paths only: `~/Downloads/Results_CH_JW.xlsx`, the batch
  run folder `output/2026-06-06_13-32-58/`, and
  `data/batch/attacks/strategy_*.json`.
- **Outputs:** a report on the console. It writes no file.
- **Known bugs:**
  - All the paths are fixed. It loads `pdf-lib` and `xlsx` from absolute
    paths on the original author's machine, so it does not start on other
    machines.
  - Some checks cannot fail. For example, it prints the page counts but
    does not compare them. The exit code is 0 also when it finds issues.
  - It does not delete its temporary unzip folders.
