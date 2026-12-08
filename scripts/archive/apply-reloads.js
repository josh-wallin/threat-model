#!/usr/bin/env node
/**
 * apply-reloads.js — One-shot migration script.
 *
 * Reads reload counts from "Loadout Laydowns" xlsx and writes them into
 * all six laydown JSON files (defaults.json + five strategy files).
 *
 * Rules:
 *   • defaults.json        ← Base sheet values only
 *   • strategy_N_*.json    ← Strategy N value if present, else Base value;
 *                            if neither is present the existing JSON value
 *                            is left unchanged
 *   • Values are NOT additive — the spreadsheet value is the total reload
 *     count, not a delta on top of anything else
 *   • The JSON field is `chips`: the entry's TOTAL chips, including those its
 *     systems start loaded with (0 = starts empty). One chip is one full load
 *     of ONE system, so an entry of N systems starts by using N chips.
 *     Spreadsheet values must be expressed as totals before this script is
 *     run. Any legacy `reloads` field on an entry is replaced by `chips`.
 *
 * Usage:
 *   node scripts/archive/apply-reloads.js [path-to-xlsx]
 *   node scripts/archive/apply-reloads.js          # defaults to ~/Downloads/Loadout Laydowns (1).xlsx
 * No npm script runs it. No options.
 *
 * Inputs:  the xlsx workbook (sheets "Base" and "Strategy 1" … "Strategy 5";
 *          row 1 has a "Location" column and one column per system name in
 *          SYSTEM_MAP); the six laydown files below.
 * Outputs: data/defaults.json and data/batch/laydowns/strategy_*_merged.json,
 *          rewritten in place (2-space JSON); a report on the console.
 *
 * Runs in: Node script.
 *
 * Status: ONE-OFF MIGRATION (June 2026, updated for chips in October 2026).
 * It is not part of the normal workflow. data/defaults.json now comes from
 * Box through scripts/sync-laydown.js; a change written here to defaults.json
 * is replaced by the next hourly sync. Run scripts/merge-laydowns.py first if
 * the merged strategy files must be rebuilt: that script copies chips from
 * defaults.json and the standalone files, so it loses the Strategy values
 * written here.
 */

import XLSXModule from 'xlsx';
const XLSX = XLSXModule;   // xlsx is a CommonJS package: use its default export
import * as fs   from 'fs';
import * as path from 'path';
import * as os   from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..', '..');   // the file is in scripts/archive/

// ── Spreadsheet column name → JSON system ID ──────────────────────────────────
// Columns not listed here are ignored. Aegis (SM-2/3/6) and patrol systems have no column.

const SYSTEM_MAP = {
  'THAAD':               'thaad',
  'Patriot':             'patriot',
  'Arrow 2/3':           'arrow',
  "David's Sling":       'davids_sling',
  'Iron Dome':           'iron_dome',
  'Cheongung II':        'cheongung2',
  'NASAMs':              'nasams',
  'MEROPS':              'merops',
  'FS-LIDS':             'fslids',
  'IFPC-2':              'ifpc2',
  'M-SHORAD':            'm_shorad',
  'HPM':                 'high_powered_microwave',
  'Containerized Laser': 'containerized_laser',
  'Centurion C-RAM':     'phalanx_cram',
  'Tactical Jammer':     'tactical_jammer',
};

// ── Spreadsheet location name → JSON targetId ─────────────────────────────────
// Rows whose Location is not listed here are ignored (no warning).

const LOCATION_MAP = {
  'Manama':                                         'manama',
  'U.S. Fifth Fleet':                               'us_fifth_fleet',
  'Isa AB':                                         'isa_ab',
  'Baghdad':                                        'baghdad',
  'Basra':                                          'basra',
  'Mosul':                                          'mosul',
  'Erbil AB':                                       'erbil_ab',
  'Al Asad AB':                                     'al_asad_ab',
  'Rumaila Oil Field':                              'rumaila_oil_field',
  'Lanaz Refinery':                                 'lanaz_refinery',
  'Tel Aviv':                                       'tel_aviv',
  'Haifa':                                          'haifa',
  'Jerusalem':                                      'jerusalem',
  "Be'er Sheva":                                    'beer_sheva',
  'Tel Nof AB':                                     'tel_nof_ab',
  'Ramat David AB':                                 'ramat_david_ab',
  'Hatzerim AB':                                    'hatzerim_ab',
  'Nevatim AB':                                     'nevatim_ab',
  'Amman':                                          'amman',
  'Muwaffaq al Salti AB':                           'muwaffaq_al_salti_ab',
  'King Faisal AB':                                 'king_faisal_ab',
  'King Khalid AB':                                 'king_khalid_ab',
  'Kuwait City':                                    'kuwait_city',
  'Shuaiba Port':                                   'shuaiba_port',
  'Burgan Oil Field':                               'burgan_oil_field',
  'Camp Buehring':                                  'camp_buehring',
  'Ali Al Salem AB':                                'ali_al_salem_ab',
  'Ahmed Al Jaber AB':                              'ahmed_al_jaber_ab',
  'Camp Arifjan':                                   'camp_arifjan',
  'Mohammed al Ahmed Naval Base':                   'mohammed_al_ahmed_naval_base',
  'Muscat':                                         'muscat',
  'Masirah AB':                                     'masirah_ab',
  'Thumrait AB':                                    'thumrait_ab',
  'Port of Salalah':                                'port_of_salalah',
  'Duqm Port':                                      'duqm_port',
  'Doha':                                           'doha',
  'Hamad Port':                                     'hamad_port',
  'Al Udeid AB':                                    'al_udeid_ab',
  'Ras Laffan LNG Facility':                        'ras_laffan_lng',
  'Riyadh':                                         'riyadh',
  'Dammam':                                         'dammam',
  'Jeddah':                                         'jeddah',
  'Prince Sultan AB':                               'prince_sultan_ab',
  'ARAMCO - Persian Gulf Corridor':                 'aramco_persian_gulf_corridor',
  'ARAMCO - Riyadh':                                'aramco_riyadh',
  'ARAMCO-Red Sea Corridor':                        'aramco_red_sea_corridor',
  'Ruwais Refinery':                                'ruwais_refinery',
  'Upper Zakum Oil Field':                          'upper_zakum_oil_field',
  'Murban Bab and Hashah Oil and Gas Facilities':   'murban_bab_hashah',
  'Fujairah Port':                                  'fujairah_port',
  'Dubai':                                          'dubai',
  'Abu Dhabi':                                      'abu_dhabi',
  'Al Dhafra AB':                                   'al_dhafra_ab',
  'Jebel Ali Port':                                 'jebel_ali_port',
};

// ── Target JSON files ─────────────────────────────────────────────────────────
// Each laydown file and the workbook sheet that supplies its values.

const LAYDOWN_FILES = [
  {
    file:  path.join(ROOT, 'data', 'defaults.json'),
    sheet: 'Base',
  },
  {
    file:  path.join(ROOT, 'data', 'batch', 'laydowns', 'strategy_1_gulf_coast_merged.json'),
    sheet: 'Strategy 1',
  },
  {
    file:  path.join(ROOT, 'data', 'batch', 'laydowns', 'strategy_2_us_allied_bases_merged.json'),
    sheet: 'Strategy 2',
  },
  {
    file:  path.join(ROOT, 'data', 'batch', 'laydowns', 'strategy_3_proxy_wall_merged.json'),
    sheet: 'Strategy 3',
  },
  {
    file:  path.join(ROOT, 'data', 'batch', 'laydowns', 'strategy_4_defend_israel_merged.json'),
    sheet: 'Strategy 4',
  },
  {
    file:  path.join(ROOT, 'data', 'batch', 'laydowns', 'strategy_5_hedge_merged.json'),
    sheet: 'Strategy 5',
  },
];

// ── Parse a worksheet → Map<targetId, Map<systemId, reloadCount>> ─────────────

/**
 * Reads the chip counts from one worksheet.
 * Only cells with a number greater than 0 are read; empty, zero and
 * non-numeric cells are skipped.
 *
 * @param {Object} ws  an xlsx worksheet object
 * @returns {Map<string, Map<string, number>>} target id → (system id → count);
 *   targets with no counts are left out
 */
function parseSheet(ws) {
  // header: 1 → array of row arrays; defval '' → empty cells are '' (not missing).
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (rows.length < 2) return new Map();

  const headers = rows[0];
  const locCol  = headers.indexOf('Location');
  if (locCol === -1) throw new Error('No "Location" column found in sheet');

  // Build col → systemId index
  const systemCols = {};
  for (let c = 0; c < headers.length; c++) {
    const sysId = SYSTEM_MAP[String(headers[c]).trim()];
    if (sysId) systemCols[c] = sysId;
  }

  const result = new Map();
  for (let r = 1; r < rows.length; r++) {
    const row      = rows[r];
    const locName  = String(row[locCol] || '').trim();
    const targetId = LOCATION_MAP[locName];
    if (!targetId) continue;

    const sysMap = new Map();
    for (const [col, sysId] of Object.entries(systemCols)) {
      const raw = row[col];
      if (raw === '' || raw === null || raw === undefined) continue;
      const n = Number(raw);
      // n > 0: a 0 in the sheet cannot set chips to 0 (starts empty); it is skipped.
      if (!isNaN(n) && n > 0) sysMap.set(sysId, n);
    }
    if (sysMap.size > 0) result.set(targetId, sysMap);
  }
  return result;
}

// ── Merge base + strategy maps (strategy overrides base) ──────────────────────

/**
 * Combines the Base counts with one strategy's counts; a strategy value
 * replaces the Base value for the same target and system.
 *
 * @param {Map<string, Map<string, number>>} baseMap   counts from the Base sheet
 * @param {Map<string, Map<string, number>>} stratMap  counts from a Strategy sheet
 * @returns {Map<string, Map<string, number>>} a new map; the inputs are not changed
 */
function mergeWithBase(baseMap, stratMap) {
  const merged = new Map();
  // Start with all base entries
  for (const [tid, sysMap] of baseMap) {
    merged.set(tid, new Map(sysMap));
  }
  // Overlay strategy values
  for (const [tid, stratSysMap] of stratMap) {
    const existing = merged.get(tid) || new Map();
    for (const [sysId, count] of stratSysMap) {
      existing.set(sysId, count);
    }
    merged.set(tid, existing);
  }
  return merged;
}

// ── Apply effective reload map to a laydown JSON object ───────────────────────

/**
 * Writes the chip counts into the entries of a laydown, in place.
 * Entries are matched by target id and system id only, so two entries of
 * the same system at one target get the same count.
 *
 * @param {Object} laydown  a parsed laydown file ({ defaults: { targetId: [entries] } });
 *                          its entries are changed
 * @param {Map<string, Map<string, number>>} effectiveMap  target id → (system id → chips)
 * @returns {{updated: number, skipped: number}} updated = entries changed;
 *   skipped = entries with no value in the sheet (left unchanged)
 */
function applyReloads(laydown, effectiveMap) {
  let updated  = 0;
  let skipped  = 0;

  for (const [targetId, entries] of Object.entries(laydown.defaults)) {
    const sysMap = effectiveMap.get(targetId);
    for (const entry of entries) {
      const count = sysMap?.get(entry.system);
      if (count !== undefined) {
        // Also rewrite an entry that has the right value under the legacy `reloads` key.
        if (entry.chips !== count || 'reloads' in entry) {
          delete entry.reloads;
          entry.chips = count;
          updated++;
        }
      } else {
        skipped++;
      }
    }
  }
  return { updated, skipped };
}

// ── Main ──────────────────────────────────────────────────────────────────────

const xlsxPath = process.argv[2]
  || path.join(os.homedir(), 'Downloads', 'Loadout Laydowns (1).xlsx');

console.log(`[apply-reloads] Reading xlsx: ${xlsxPath}`);
if (!fs.existsSync(xlsxPath)) {
  console.error(`[apply-reloads] File not found: ${xlsxPath}`);
  process.exit(1);
}

const wb      = XLSX.readFile(xlsxPath);
const baseMap = parseSheet(wb.Sheets['Base']);

console.log(`[apply-reloads] Base sheet: ${baseMap.size} locations with reload data\n`);

for (const { file, sheet } of LAYDOWN_FILES) {
  const isBase      = sheet === 'Base';
  const stratSheet  = wb.Sheets[sheet];

  if (!stratSheet) {
    console.warn(`[${sheet}] Sheet not found in workbook — skipping`);
    continue;
  }

  // defaults.json takes the Base sheet only; a strategy file takes Base plus its own sheet.
  const effectiveMap = isBase
    ? baseMap
    : mergeWithBase(baseMap, parseSheet(stratSheet));

  const laydown = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { updated, skipped } = applyReloads(laydown, effectiveMap);

  // The file is always rewritten (2-space JSON), also when no entry changed.
  fs.writeFileSync(file, JSON.stringify(laydown, null, 2) + '\n', 'utf8');
  console.log(`[${sheet}]  ${path.basename(file)}`);
  console.log(`           ${updated} reloads updated, ${skipped} entries not in spreadsheet (left unchanged)`);
}

console.log('\n[apply-reloads] Done.');
