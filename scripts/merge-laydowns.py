#!/usr/bin/env python3
# Usage: python3 scripts/merge-laydowns.py   (no arguments, no options, no npm script)
# Runs in: Python 3 script (standard library only).
# Inputs:  data/defaults.json; every *.json in data/batch/laydowns/standalone/;
#          data/targets.json (target countries, for a missing operator).
# Outputs: data/batch/laydowns/<stem>_merged.json, one per standalone file
#          (overwritten); one summary line per file on stdout.
# Status: OCCASIONAL MAINTENANCE step for the batch laydowns (last run June
#   2026). It is not part of the normal workflow. data/defaults.json changes
#   hourly from Box, so the committed *_merged.json files no longer match a
#   new merge. A new run also drops the Strategy chips values that
#   scripts/archive/apply-reloads.js wrote into the merged files (chips come
#   from defaults.json and the standalone files only).
"""
merge-laydowns.py — Re-merge defaults.json with each standalone laydown file.

Merge rules (additive):
  1. Start with every entry in defaults.json for every target.
  2. For each target in the standalone file:
       a. If the target already has an entry with the SAME system AND the SAME
          operator in defaults:
            → add the standalone quantity to the existing entry (keep defaults
              id/operator/notes), and add the standalone chips to its chips
              (see rule 4). With two or more such entries, the first one gets
              the addition, and the script prints a note.
       b. Else (a new system, or the same system with another operator, for
          example a U.S. battery at an allied entry):
            → append the standalone entry unchanged.
       c. If the target does not exist in defaults at all:
            → include all standalone entries for it as-is.
     A missing operator means the target's country (data/targets.json), as
     in the tool.
  3. The merged file carries the standalone's "name" field and the
     "_instructions" block of defaults.json. (The tool, batch-sim.js,
     verify-results.js and parity-check.js read only "name" and "defaults";
     they ignore other top-level keys.)
  4. Chips are the entry's total full loads; one chip is one load of one
     system. The standalone systems come with their own chips, so the merged
     chips = existing chips + standalone chips. A missing chips value counts
     as 1, the same as the tool (parseLoadouts() in js/app.js). The merged
     entry therefore starts with the same loads as the two separate entries.

Output: data/batch/laydowns/<stem>_merged.json  (overwrites existing files)
"""

import json
import pathlib
import sys
import copy

# Repository root: the parent of scripts/.
ROOT         = pathlib.Path(__file__).resolve().parent.parent
DEFAULTS_PATH = ROOT / 'data' / 'defaults.json'
TARGETS_PATH  = ROOT / 'data' / 'targets.json'
STANDALONE_DIR = ROOT / 'data' / 'batch' / 'laydowns' / 'standalone'
MERGED_DIR     = ROOT / 'data' / 'batch' / 'laydowns'


# Reads the chips (total full loads) of one entry, as the tool does.
# Args: entry — a laydown entry.
# Returns: `chips`, else legacy `reloads`; 1 when missing or not a number;
#          never below 0; an int when whole, else a float.
def chips_of(entry: dict) -> 'int | float':
    raw = entry.get('chips', entry.get('reloads'))
    if raw is None or raw == '':
        return 1
    try:
        n = float(raw)
    except (TypeError, ValueError):
        return 1
    if n != n or n in (float('inf'), float('-inf')):   # NaN or infinite: as the tool, 1
        return 1
    n = max(0.0, n)
    return int(n) if n.is_integer() else n


# Adds one standalone laydown on top of the default laydown (rules in the
# module docstring). Entries match by system id AND operator.
# Args: defaults — { target id: [entries] } from defaults.json (not changed);
#       standalone — { target id: [entries] } from one standalone file (not changed);
#       countries — { target id: country } (data/targets.json), for a missing operator;
#       notes — a list; a line is appended for each target with two or more
#               matching entries (optional).
# Returns: a new { target id: [entries] }; defaults targets first, then new targets.
def merge(defaults: dict, standalone: dict, countries: dict = None, notes: list = None) -> dict:
    countries = countries or {}
    # Deep-copy defaults as starting point so we don't mutate the original
    result = copy.deepcopy(defaults)

    for target_id, sa_entries in standalone.items():
        if target_id not in result:
            # Target is only in standalone — include as-is
            result[target_id] = copy.deepcopy(sa_entries)
            continue

        # Target exists in both — merge entry-by-entry by system and operator.
        existing = result[target_id]
        # The operator of an entry; a missing one is the target's country (as in the tool).
        def operator_of(e):
            return e.get('operator') or countries.get(target_id, '')

        for sa_entry in sa_entries:
            key = (sa_entry['system'], operator_of(sa_entry))
            # Only the entries from defaults.json can get an addition, not the
            # standalone entries appended above.
            matches = [e for e in existing[:len(defaults[target_id])]
                       if (e['system'], operator_of(e)) == key]
            if matches:
                target = matches[0]
                if len(matches) > 1 and notes is not None:
                    notes.append(f'{target_id}: {len(matches)} entries of {key[0]} ({key[1]}); '
                                 f'added {sa_entry.get("id")} to the first, {target.get("id")}')
                # Same system and operator — add quantities and chips
                # (changes the copied entry in `result`).
                target['quantity'] += sa_entry['quantity']
                target['chips'] = chips_of(target) + chips_of(sa_entry)
            else:
                # New system, or another operator, for this target — append
                existing.append(copy.deepcopy(sa_entry))

    return result


# Command-line entry point: merges every standalone file with defaults.json
# and writes the *_merged.json files.
# Returns: None. Exits with code 1 when there is no standalone file.
def main():
    defaults_data = json.loads(DEFAULTS_PATH.read_text())
    defaults      = defaults_data['defaults']
    countries     = {t['id']: t.get('country', '')
                     for t in json.loads(TARGETS_PATH.read_text()).get('targets', [])}

    standalone_files = sorted(STANDALONE_DIR.glob('*.json'))
    if not standalone_files:
        print(f'No standalone files found in {STANDALONE_DIR}')
        sys.exit(1)

    for sa_path in standalone_files:
        sa_data = json.loads(sa_path.read_text())
        sa_defaults = sa_data['defaults']
        sa_name     = sa_data.get('name')          # preserve strategy name
        sa_version  = sa_data.get('version', '1.0')

        notes = []
        merged_defaults = merge(defaults, sa_defaults, countries, notes)

        # Derive output filename: strip trailing .json, append _merged.json
        stem = sa_path.stem                        # e.g. "strategy_1_gulf_coast"
        if stem.endswith('_merged'):
            stem = stem[:-len('_merged')]
        out_path = MERGED_DIR / f'{stem}_merged.json'

        # Output keys: version, name (when set), _instructions (when
        # defaults.json has it), defaults.
        out_data = {'version': sa_version}
        if sa_name:
            out_data['name'] = sa_name
        if '_instructions' in defaults_data:
            out_data['_instructions'] = defaults_data['_instructions']
        out_data['defaults'] = merged_defaults

        # json.dumps escapes non-ASCII characters (ensure_ascii default is True).
        out_path.write_text(json.dumps(out_data, indent=2) + '\n')

        n_targets = len(merged_defaults)
        n_entries = sum(len(v) for v in merged_defaults.values())
        print(f'  {sa_path.name} → {out_path.name}  '
              f'({n_targets} targets, {n_entries} total entries)')
        for note in notes:
            print(f'    note: {note}')

    print('Done.')


if __name__ == '__main__':
    main()
