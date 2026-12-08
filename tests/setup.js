/**
 * tests/setup.js — Shared test utilities
 *
 * Loads js/engagement-models.js and js/engine.js by executing their source
 * with an explicit `module` / `exports` scope via new Function(). This
 * bypasses Vitest's Vite transform (which strips the `module` global and
 * breaks the CommonJS shim) while running the exact bytes the browser loads.
 *
 * Runs in: Vitest (Node environment), imported by every tests/*.test.js file.
 * Reads:   js/engagement-models.js, js/engine.js, and (for buildRealConfig)
 *          data/defenses.json, data/attacks.json, data/pk-table.json,
 *          data/doctrine.json.
 * Exports: the engine functions re-exported from js/engine.js;
 *          ENGAGEMENT_MODELS; real-data helpers (loadJson, buildRealConfig);
 *          mock fixtures (MOCK_DEFENSE_SYSTEMS, MOCK_PLATFORMS, MOCK_PK_TABLE,
 *          MOCK_DOCTRINE, buildMockConfig); small helpers (mkDef, extractMag, seq).
 *
 * The mock fixtures are small and fixed. All tier multipliers are 1 and the
 * default rng is a constant 0.5, so mock runs are deterministic.
 */

import { readFileSync }  from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT      = join(__dirname, '..');   // repository root

/**
 * Runs a browser script file and returns what it puts on `module.exports`.
 * The script gets `module` and `exports` as parameters, plus one parameter
 * for each key of `globals`. This replaces the browser globals that the
 * script expects from earlier <script> tags.
 *
 * @param {string} relPath  path of the script, relative to the repository root
 * @param {Object<string, *>} [globals={}]  names and values to give the script as globals
 * @returns {Object} the script's module.exports object
 */
function loadBrowserScript(relPath, globals = {}) {
  const code  = readFileSync(join(ROOT, relPath), 'utf8');
  const mod   = { exports: {} };
  const names = Object.keys(globals);
  // eslint-disable-next-line no-new-func
  const fn    = new Function('module', 'exports', ...names, code);
  fn(mod, mod.exports, ...names.map(n => globals[n]));
  return mod.exports;
}

// engagement-models.js has no dependencies. engine.js needs ENGAGEMENT_MODELS
// as a global (in the browser it comes from the earlier <script> tag).
const _models = loadBrowserScript('js/engagement-models.js');
export const { ENGAGEMENT_MODELS } = _models;

const _engine = loadBrowserScript('js/engine.js', { ENGAGEMENT_MODELS });
export const {
  THREAT_TYPES,
  inferTier,
  buildDefenseCatalog,
  buildPlatformCatalog,
  normalizeDoctrine,
  systemThreatTypes,
  normalizePkTable,
  pkCell,
  rollTier,
  applyEngagement,
  forcedResult,
  isForcedOverride,
  attritionArrivals,
  createDrawLog,
  groupManifest,
  runSimulationCore,
  allEngagements
} = _engine;

// ─────────────────────────────────────────────────────────────────────────────
// Real data
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Reads and parses one JSON file of the project.
 *
 * @param {string} relPath  path of the file, relative to the repository root
 * @returns {*} the parsed JSON value
 */
export function loadJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), 'utf8'));
}

/**
 * Build a full engine config from the project's real data files. Use for
 * integration tests that need real ids and the shipped Pk table / doctrine.
 * `rng` defaults to a constant 0.5 so tier rolls (if any) land on medium.
 *
 * @param {Object} [overrides={}]  config keys that replace the defaults
 *                                 (for example rng, draws, overrides, attrition)
 * @returns {Object} a runSimulationCore config. `_warnings` holds the
 *                   normalizer warnings ({ pk, doctrine }) for the data checks.
 */
export function buildRealConfig(overrides = {}) {
  const defenseCatalog  = buildDefenseCatalog(loadJson('data/defenses.json').systems);
  const platformCatalog = buildPlatformCatalog(loadJson('data/attacks.json').systems);
  const { table: pkTable, warnings: pkWarnings }    = normalizePkTable(loadJson('data/pk-table.json'), defenseCatalog, platformCatalog);
  const { doctrine, warnings: doctrineWarnings }    = normalizeDoctrine(loadJson('data/doctrine.json'), defenseCatalog);
  return {
    pkTable, doctrine, defenseCatalog, platformCatalog,
    models: ENGAGEMENT_MODELS,
    rng: () => 0.5,
    _warnings: { pk: pkWarnings, doctrine: doctrineWarnings },
    ...overrides
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Mock data — small, deterministic, no file dependency
// ─────────────────────────────────────────────────────────────────────────────

// Five mock defense systems, one for each engagement model, plus a second
// kinetic system. Each has 1 battery, so the full magazine of one entry is
// standard_loadout × quantity.
//   sam   — kinetic, 100 interceptors.
//   bmd   — kinetic, 10 interceptors, THAAD-style shot roll against MRBMs
//           (chance 0.1 of 1.5 shots per threat in place of the cell shots).
//   laser — directed energy, at most 10 kills per pass, uses no magazine.
//   gun   — gun model, 1 burst per pass (the cell shots, 150, are one burst).
//   cap   — patrol model: full Pk for the first 20 threats, then pLow 0.5.
export const MOCK_DEFENSE_SYSTEMS = [
  { id: 'sam',   name: 'Mock SAM',   range_km: 100, batteries: 1, armament: { standard_loadout: 100 }, engagement: { model: 'kinetic' } },
  { id: 'bmd',   name: 'Mock BMD',   range_km: 300, batteries: 1, armament: { standard_loadout: 10 },  engagement: { model: 'kinetic', shotRoll: { mrbm: { chance: 0.1, shots: 1.5 } } } },
  { id: 'laser', name: 'Mock Laser', range_km: 5,   batteries: 1, armament: { standard_loadout: 999 }, engagement: { model: 'directed_energy', killCapPerPass: 10 } },
  { id: 'gun',   name: 'Mock Gun',   range_km: 2,   batteries: 1, armament: { standard_loadout: 450 }, engagement: { model: 'gun', burstsPerPass: 1 } },
  { id: 'cap',   name: 'Mock CAP',   range_km: 200, batteries: 1, shared: true, armament: { standard_loadout: 50 }, engagement: { model: 'patrol', cap: 20, pLow: 0.5 } }
];

// Five mock platforms: two drones (so tests can check per-platform behaviour
// in one threat type), one SRBM, one MRBM and one cruise missile.
export const MOCK_PLATFORMS = [
  { id: 'drone_a', name: 'Drone A', type: 'drone',  payload_kg: 40,  range_km: 2000, salvo_sizes: [2, 10, 50] },
  { id: 'drone_b', name: 'Drone B', type: 'drone',  payload_kg: 50,  range_km: 2000, salvo_sizes: [2, 10, 50] },
  { id: 'srbm_a',  name: 'SRBM A',  type: 'srbm',   payload_kg: 450, range_km: 300,  salvo_sizes: [2, 10, 50] },
  { id: 'mrbm_a',  name: 'MRBM A',  type: 'mrbm',   payload_kg: 750, range_km: 1600, salvo_sizes: [2, 10, 50] },
  { id: 'cm_a',    name: 'CM A',    type: 'cruise_missile', payload_kg: 170, range_km: 1000, salvo_sizes: [2, 10, 50] }
];

/**
 * Mock Pk table. Cells hold the per-shot Pk and the shots per threat.
 * Most capable cells are pk 1 so expected kills are exact. Deliberate gaps:
 * sam cannot engage mrbm_a; bmd engages only srbm_a and mrbm_a. The laser cell
 * has pk 0.3 and shots 0 (no magazine use). The gun cell has shots 150 (one
 * burst). All tier multipliers are 1, so no tier roll uses the rng.
 */
export const MOCK_PK_TABLE = {
  version: '1.0', name: 'mock', tiers: { low: 1, medium: 1, high: 1 },
  cells: {
    sam:   { drone_a: { pk: 1, shots: 2 }, drone_b: { pk: 1, shots: 2 }, srbm_a: { pk: 1, shots: 2 }, mrbm_a: { pk: 0, shots: 0 }, cm_a: { pk: 1, shots: 2 } },
    bmd:   { drone_a: { pk: 0, shots: 0 }, drone_b: { pk: 0, shots: 0 }, srbm_a: { pk: 1, shots: 2 }, mrbm_a: { pk: 1, shots: 1 }, cm_a: { pk: 0, shots: 0 } },
    laser: { drone_a: { pk: 0.3, shots: 0 }, drone_b: { pk: 0.3, shots: 0 }, srbm_a: { pk: 0, shots: 0 }, mrbm_a: { pk: 0, shots: 0 }, cm_a: { pk: 0, shots: 0 } },
    gun:   { drone_a: { pk: 1, shots: 150 }, drone_b: { pk: 1, shots: 150 }, srbm_a: { pk: 0, shots: 0 }, mrbm_a: { pk: 0, shots: 0 }, cm_a: { pk: 0, shots: 0 } },
    cap:   { drone_a: { pk: 1, shots: 1 }, drone_b: { pk: 1, shots: 1 }, srbm_a: { pk: 0, shots: 0 }, mrbm_a: { pk: 0, shots: 0 }, cm_a: { pk: 1, shots: 1 } }
  }
};

// Mock doctrine: engagement order of systems for each threat type.
// drone_jet and fpv have no systems, so those threats always pass through.
export const MOCK_DOCTRINE = {
  version: '1.0', name: 'mock',
  typeOrder: ['mrbm', 'srbm', 'cruise_missile', 'drone_jet', 'drone', 'fpv'],
  engage: {
    mrbm:           ['bmd', 'sam'],
    srbm:           ['bmd', 'sam'],
    cruise_missile: ['cap', 'sam'],
    drone_jet:      [],
    drone:          ['cap', 'sam', 'laser', 'gun'],
    fpv:            []
  }
};

/**
 * Builds a runSimulationCore config from the mock fixtures.
 * `pkTableRaw` and `doctrineRaw` replace the raw mock Pk table or doctrine
 * before normalization. All other keys of `overrides` go into the config as
 * given (for example rng, draws, overrides, attrition, reserves).
 *
 * @param {Object} [overrides={}]  replacement fixtures and extra config keys
 * @returns {Object} config with pkTable, doctrine, defenseCatalog,
 *                   platformCatalog, models and rng (default: constant 0.5)
 */
export function buildMockConfig(overrides = {}) {
  const defenseCatalog  = buildDefenseCatalog(MOCK_DEFENSE_SYSTEMS);
  const platformCatalog = buildPlatformCatalog(MOCK_PLATFORMS);
  const { table: pkTable }  = normalizePkTable(overrides.pkTableRaw || MOCK_PK_TABLE, defenseCatalog, platformCatalog);
  const { doctrine }        = normalizeDoctrine(overrides.doctrineRaw || MOCK_DOCTRINE, defenseCatalog);
  const { pkTableRaw, doctrineRaw, ...rest } = overrides;
  return { pkTable, doctrine, defenseCatalog, platformCatalog, models: ENGAGEMENT_MODELS, rng: () => 0.5, ...rest };
}

/**
 * Makes a defense entry (one deployed system at one target).
 *
 * @param {string} id        entry id; the engine keys magazines and overrides by it
 * @param {string} system    defense system id in the catalog
 * @param {number} [quantity=1]  number of batteries; scales the full magazine
 * @param {Object} [opts={}] extra entry fields (for example locationName,
 *                           restrictToThreatTypes)
 * @returns {Object} the defense entry
 */
export function mkDef(id, system, quantity = 1, opts = {}) {
  return { id, system, quantity, notes: '', ...opts };
}

/**
 * Final magazineRemaining per defId, last write wins (same as the app's extractMagazineState).
 *
 * @param {Object} results  the return value of runSimulationCore
 * @returns {Object<string, number>} magazine state to pass to the next run
 */
export function extractMag(results) {
  const state = {};
  for (const e of allEngagements(results)) state[e.defId] = e.magazineRemaining;
  return state;
}

/**
 * A deterministic rng that returns the given sequence, then repeats the last value.
 *
 * @param {number[]} values  values in [0, 1) to return in order
 * @returns {function(): number} the rng function
 */
export function seq(values) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}
