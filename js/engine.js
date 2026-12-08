/**
 * engine.js — Pure air-defence simulation engine
 *
 * The engine is driven by two data files instead of code:
 *
 *   Pk table  (data/pk-table.json)  per-shot kill probability and shots for
 *                                   every defense system × attack platform
 *   Doctrine  (data/doctrine.json)  the order in which threat types are
 *                                   processed and, for each type, the ordered
 *                                   list of systems allowed to engage it
 *
 * The rule that turns a cell into an engagement lives in
 * engagement-models.js (kinetic, directed_energy, gun, patrol); each system
 * names its model in defenses.json.
 *
 * All functions receive their dependencies as explicit parameters so this
 * module runs in the browser (globals, loaded after engagement-models.js)
 * and in Node.js for the Vitest suite. Do not reference browser-only
 * globals here.
 *
 * Where it runs:
 *   Browser  index.html loads it after js/engagement-models.js and before
 *            js/catalog.js and js/simulate.js. The builder pages (blue/, red/,
 *            pk/, doctrine/) also load it, without engagement-models.js: they
 *            use only the catalog, doctrine and Pk-table helpers.
 *   Node     tests/setup.js (Vitest) and scripts/parity-check.js run the file
 *            source with an explicit `module` object and ENGAGEMENT_MODELS, so
 *            the export shim at the bottom returns the functions.
 *
 * Inputs: the raw `systems` arrays of data/defenses.json and data/attacks.json,
 * a raw Pk table and doctrine, a deployed-entry list and an attack manifest.
 * Outputs: catalogs, normalised tables with warnings, and simulation results.
 * In the browser every top-level `const` and function here is a global.
 * The file reads one optional global, ENGAGEMENT_MODELS, as the default for
 * config.models. It writes no global and no storage.
 *
 * Main entry point: runSimulationCore(). js/simulate.js wraps it as
 * runSimulation() for the browser.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/** The threat types the engine knows. A doctrine's typeOrder is a subset. */
const THREAT_TYPES = ['mrbm', 'srbm', 'cruise_missile', 'drone_jet', 'drone', 'fpv'];

// Tier number → display name. This is the only copy. buildDefenseCatalog()
// uses it (also in Node), and the pages read it as the global TIER_LABELS:
// every page loads this file before js/catalog.js and the page scripts.
const TIER_LABELS = {
  1: 'Exo-Atmospheric',
  2: 'Upper Endo-Atmospheric',
  3: 'Mid-Range SAM',
  4: 'Short-Range SAM',
  5: 'SHORAD',
  6: 'Close-In Defense'
};

/**
 * Display tier from range: 1 = longest range / exo-atmospheric.
 * Thresholds (km): ≥ 200 → 1, ≥ 100 → 2, ≥ 50 → 3, ≥ 25 → 4, ≥ 10 → 5, else 6.
 * A missing range (undefined) fails every test and gives tier 6.
 *
 * @param {number} range_km  system range in kilometres
 * @returns {number} tier 1–6
 */
function inferTier(range_km) {
  if (range_km >= 200) return 1;
  if (range_km >= 100) return 2;
  if (range_km >= 50)  return 3;
  if (range_km >= 25)  return 4;
  if (range_km >= 10)  return 5;
  return 6;
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalog builders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a defense-system catalog from the raw defenses.json `systems` array.
 * Returns a plain object keyed by system id; does not touch any global.
 * The pages copy the result into DEFENSE_CATALOG (js/catalog.js).
 *
 * Field sources and defaults: magazinePerBattery = armament.standard_loadout
 * (0 when missing, which means no magazine use is possible for kinetic
 * models); defaultBatteries = batteries (1); engagement = the `engagement`
 * block ({ model: 'kinetic' }); range_km (0). `type` is always 'SAM' and
 * `country` is always '' (the operator comes from the laydown entry).
 * `description` is "Range: N km", or "Range: not set" when range_km is
 * missing or not a number.
 *
 * Unknown model check: when the global ENGAGEMENT_MODELS exists (the tool
 * page and Node), an `engagement.model` that is not one of its keys gives one
 * console.warn per model name in each call. The engine treats such a system
 * as "Cannot engage". The builder pages do not load the models, so the check
 * does not run there. The return value does not change.
 *
 * @param {Array<object>} systems  defenses.json `systems`
 * @returns {Object<string, object>} catalog entries keyed by system id; a
 *          repeated id keeps the last entry
 */
function buildDefenseCatalog(systems) {
  const catalog = {};
  // Model names known in this context, or null when the models are not loaded.
  const knownModels = typeof ENGAGEMENT_MODELS !== 'undefined' && ENGAGEMENT_MODELS ? ENGAGEMENT_MODELS : null;
  // Unknown model names already reported in this call (one warning per name).
  const reported = new Set();
  for (const sys of systems) {
    // A missing or empty model means kinetic (see runSimulationCore), so only
    // a model name that is set is checked.
    const modelName = sys.engagement?.model;
    if (knownModels && modelName && !Object.prototype.hasOwnProperty.call(knownModels, modelName) && !reported.has(modelName)) {
      reported.add(modelName);
      console.warn(`[catalog] Unknown engagement model "${modelName}" (system "${sys.id}") in defenses.json — the system cannot engage`);
    }
    // An explicit `tier` in defenses.json overrides the range-based default
    // (used to place the F-15 patrols in the upper endo-atmospheric tier).
    const tier = Number.isInteger(sys.tier) ? sys.tier : inferTier(sys.range_km);
    catalog[sys.id] = {
      id:                   sys.id,
      name:                 sys.name,
      shortName:            sys.name,
      tier,
      tierLabel:            TIER_LABELS[tier] || 'Unknown',
      type:                 'SAM',
      country:              '',
      range_km:             sys.range_km || 0,
      defaultBatteries:     sys.batteries || 1,
      isShared:             sys.shared || false,
      threatRangeOverrides: sys.threat_range_overrides || {},
      magazinePerBattery:   sys.armament?.standard_loadout || 0,
      engagement:           sys.engagement || { model: 'kinetic' },
      description:          Number.isFinite(sys.range_km) ? `Range: ${sys.range_km} km` : 'Range: not set'
    };
  }
  return catalog;
}

/**
 * Build an attack-platform catalog from the raw attacks.json `systems` array.
 * Returns a plain object keyed by platform id; does not touch any global.
 * The pages copy the result into PLATFORM_CATALOG (js/catalog.js).
 * `type` is the threat type that decides which doctrine list engages the
 * platform. `warhead_kg` is taken from `payload_kg`.
 *
 * @param {Array<object>} systems  attacks.json `systems`
 * @returns {Object<string, object>} catalog entries keyed by platform id
 */
function buildPlatformCatalog(systems) {
  const catalog = {};
  for (const sys of systems) {
    catalog[sys.id] = {
      id:          sys.id,
      name:        sys.name,
      shortName:   sys.name,
      type:        sys.type,
      country:     '',
      range_km:    sys.range_km,
      warhead_kg:  sys.payload_kg,
      salvo_sizes: sys.salvo_sizes || [],
      description: `Range: ${sys.range_km} km · Payload: ${sys.payload_kg} kg`
    };
  }
  return catalog;
}

// ─────────────────────────────────────────────────────────────────────────────
// Doctrine helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalise a doctrine object and report problems. Unknown threat types and
 * unknown or duplicate system ids are dropped with a warning. Every type in
 * typeOrder gets an engage list (empty if missing). The input is not changed.
 * Engage lists for types that are not in typeOrder are not copied.
 *
 * @param {object} raw             doctrine file content
 *                                 ({ version, name, typeOrder, engage, locked? })
 * @param {object} defenseCatalog  catalog from buildDefenseCatalog(); decides
 *                                 which system ids are known
 * @returns {{ doctrine: object, warnings: string[] }}
 *          doctrine = { version, name, typeOrder, engage, locked }; version
 *          defaults to '1.0' and name to ''
 */
function normalizeDoctrine(raw, defenseCatalog) {
  const warnings = [];
  const out = { version: raw?.version || '1.0', name: raw?.name || '', typeOrder: [], engage: {} };

  const seenTypes = new Set();
  for (const t of Array.isArray(raw?.typeOrder) ? raw.typeOrder : []) {
    if (!THREAT_TYPES.includes(t))    { warnings.push(`Unknown threat type "${t}" in typeOrder — dropped`); continue; }
    if (seenTypes.has(t))             { warnings.push(`Duplicate threat type "${t}" in typeOrder — dropped`); continue; }
    seenTypes.add(t);
    out.typeOrder.push(t);
  }
  for (const t of THREAT_TYPES) {
    if (!seenTypes.has(t)) warnings.push(`Threat type "${t}" is not in typeOrder — it will never be processed`);
  }

  for (const t of out.typeOrder) {
    const list = raw?.engage?.[t];
    if (!Array.isArray(list)) { warnings.push(`No engage list for "${t}" — no system engages it`); out.engage[t] = []; continue; }
    const seen = new Set();
    out.engage[t] = [];
    for (const id of list) {
      if (!defenseCatalog[id]) { warnings.push(`Unknown system "${id}" in engage.${t} — dropped`); continue; }
      if (seen.has(id))        { warnings.push(`Duplicate system "${id}" in engage.${t} — dropped`); continue; }
      seen.add(id);
      out.engage[t].push(id);
    }
  }
  for (const t of Object.keys(raw?.engage || {})) {
    if (!seenTypes.has(t)) warnings.push(`engage.${t} is present but "${t}" is not in typeOrder — ignored`);
  }

  // Locked systems: the builder shows them fixed in place (not movable or
  // removable). The engine itself ignores the list.
  out.locked = [];
  for (const id of Array.isArray(raw?.locked) ? raw.locked : []) {
    if (!defenseCatalog[id]) { warnings.push(`Unknown system "${id}" in locked — dropped`); continue; }
    if (!out.locked.includes(id)) out.locked.push(id);
  }
  return { doctrine: out, warnings };
}

/**
 * Threat types (in doctrine order) whose engage list contains the system.
 *
 * @param {object} doctrine  normalised doctrine (may be null: returns [])
 * @param {string} systemId  defense system id
 * @returns {string[]} threat types
 */
function systemThreatTypes(doctrine, systemId) {
  return (doctrine?.typeOrder || []).filter(t => (doctrine.engage?.[t] || []).includes(systemId));
}

// ─────────────────────────────────────────────────────────────────────────────
// Pk table helpers
// ─────────────────────────────────────────────────────────────────────────────

// The "cannot engage" cell returned by pkCell() for a missing pairing.
// Frozen, because one object is shared by every caller.
const EMPTY_CELL = Object.freeze({ pk: 0, shots: 0 });

/**
 * Normalise a Pk table and report problems. The result is dense: every
 * system × platform pair has a cell. Missing cells become { pk: 0, shots: 0 }
 * (cannot engage). Unknown ids are dropped, values are clamped, and the
 * tier multipliers default to 1.0. The input is not changed.
 *
 * Every missing cell adds one warning, so a sparse table gives many warnings.
 * A tier multiplier must be a number ≥ 0 (NaN is rejected; no upper limit).
 * pk is clamped to [0, 1] and shots to ≥ 0; shots may be fractional.
 *
 * @param {object} raw              Pk table file content ({ version, name, tiers, cells })
 * @param {object} defenseCatalog   decides which system ids are known
 * @param {object} platformCatalog  decides which platform ids are known
 * @returns {{ table: object, warnings: string[] }}
 *          table = { version, name, tiers: { low, medium, high }, cells }
 */
function normalizePkTable(raw, defenseCatalog, platformCatalog) {
  const warnings = [];
  const tiers = { low: 1, medium: 1, high: 1 };
  for (const k of Object.keys(tiers)) {
    const v = raw?.tiers?.[k];
    if (v == null) continue;
    if (typeof v !== 'number' || !(v >= 0)) { warnings.push(`tiers.${k} is not a number ≥ 0 — using 1.0`); continue; }
    tiers[k] = v;
  }

  const cells = {};
  for (const sysId of Object.keys(defenseCatalog)) {
    cells[sysId] = {};
    for (const platId of Object.keys(platformCatalog)) {
      const c = raw?.cells?.[sysId]?.[platId];
      if (c == null) { cells[sysId][platId] = { pk: 0, shots: 0 }; warnings.push(`No cell for ${sysId} × ${platId} — treated as cannot engage`); continue; }
      let pk    = Number(c.pk);
      let shots = Number(c.shots);
      if (!Number.isFinite(pk))    { warnings.push(`${sysId} × ${platId}: pk is not a number — using 0`); pk = 0; }
      if (!Number.isFinite(shots)) { warnings.push(`${sysId} × ${platId}: shots is not a number — using 0`); shots = 0; }
      if (pk < 0 || pk > 1)        { warnings.push(`${sysId} × ${platId}: pk ${pk} clamped to [0, 1]`); pk = Math.min(1, Math.max(0, pk)); }
      if (shots < 0)               { warnings.push(`${sysId} × ${platId}: shots ${shots} clamped to 0`); shots = 0; }
      cells[sysId][platId] = { pk, shots };
    }
  }
  for (const sysId of Object.keys(raw?.cells || {})) {
    if (!defenseCatalog[sysId]) { warnings.push(`Unknown system "${sysId}" in cells — dropped`); continue; }
    for (const platId of Object.keys(raw.cells[sysId] || {})) {
      if (!platformCatalog[platId]) warnings.push(`Unknown platform "${platId}" under ${sysId} — dropped`);
    }
  }
  return { table: { version: raw?.version || '1.0', name: raw?.name || '', tiers, cells }, warnings };
}

/**
 * The cell for a pairing, or the empty cell.
 *
 * @param {object} table       normalised Pk table
 * @param {string} systemId    defense system id
 * @param {string} platformId  attack platform id
 * @returns {{ pk: number, shots: number }} do not change the result: it can be EMPTY_CELL
 */
function pkCell(table, systemId, platformId) {
  return table?.cells?.[systemId]?.[platformId] || EMPTY_CELL;
}

/**
 * Pick a tier multiplier. When all three multipliers are 1.0 the roll is
 * skipped (no rng call) and the tier name is null, so a deterministic table
 * does not consume random numbers.
 *
 * One draw u: u ≥ 0.67 → high (33 %), 0.33 ≤ u < 0.67 → medium (34 %),
 * u < 0.33 → low (33 %).
 *
 * @param {{ low: number, medium: number, high: number }} tiers  multipliers
 * @param {function} rng  () => number in [0,1); called once, or not at all
 * @returns {{ tier: (string|null), mult: number }}
 */
function rollTier(tiers, rng) {
  if (tiers.low === 1 && tiers.medium === 1 && tiers.high === 1) return { tier: null, mult: 1 };
  const u = rng();
  const tier = u >= 0.67 ? 'high' : u >= 0.33 ? 'medium' : 'low';
  return { tier, mult: tiers[tier] };
}

// ─────────────────────────────────────────────────────────────────────────────
// Core engagement arithmetic
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply one layer's engagement against a group of threats.
 *
 * @param {number} count          threats inbound to this layer
 * @param {number} P              probability that one engaged threat is killed
 * @param {number} magazine       interceptors available now
 * @param {number} shotsPerThreat magazine cost per engaged threat (0 = no magazine use)
 * @param {function} [partialP]   (shotsLeft, engagedFull) → probability of killing ONE more
 *                                threat with the leftover rounds; when given, a magazine that
 *                                cannot afford a full engagement is still spent on one threat
 * @returns {{ killed, survived, engaged, interceptorsUsed, magazineRemaining, note, partial }}
 *          partial is null or { shots, P } for the reduced final engagement
 *          note is null, 'Magazine exhausted' (magazine ≤ 0) or
 *          'Magazine too low' (magazine > 0 but less than one threat's cost)
 *
 * shotsPerThreat may be fractional (THAAD 1.5), so magazineRemaining can be.
 * The kill count is the rounded expected value (full engagements plus the
 * partial one): the only randomness in the engine is the Pk tier and any
 * shot roll, both decided before this call.
 *
 * Magazine arithmetic:
 *   engaged = min(count, floor(magazine / shotsPerThreat + 1e-9))
 *   used    = min(magazine, engaged × shotsPerThreat), or the whole magazine
 *             after a partial
 *   killed  = round(engaged × P [+ partial P])               (Math.round: .5 up)
 * killed ≤ engaged ≤ count, because P ≤ 1 for every model.
 * The + 1e-9 (as in forcedResult) stops a float error from losing one
 * engagement (for example 0.3 / 0.1 computes 2.9999999999999996, not 3).
 * The min() keeps that last engagement from spending more than the magazine,
 * so magazineRemaining is never below 0.
 */
function applyEngagement(count, P, magazine, shotsPerThreat, partialP = null) {
  if (count <= 0) return { killed: 0, survived: 0, engaged: 0, interceptorsUsed: 0, magazineRemaining: magazine, note: null, partial: null };

  // No magazine cost (directed energy, or a cell with 0 shots): every threat
  // is engaged and the magazine is not read or changed.
  if (shotsPerThreat === 0) {
    const killed = Math.round(count * P);
    return { killed, survived: count - killed, engaged: count, interceptorsUsed: 0, magazineRemaining: magazine, note: null, partial: null };
  }

  // An empty (or negative) magazine is reported as 0 remaining.
  if (magazine <= 0) {
    return { killed: 0, survived: count, engaged: 0, interceptorsUsed: 0, magazineRemaining: 0, note: 'Magazine exhausted', partial: null };
  }

  // + 1e-9: a float error must not lose one engagement (see the doc comment).
  const maxEngageable = Math.max(0, Math.floor(magazine / shotsPerThreat + 1e-9));
  let engaged  = Math.min(count, maxEngageable);
  let expected = engaged * P;
  // min(): with the tolerance, engaged × shotsPerThreat can be a float error
  // above the magazine; spend at most the magazine.
  let used     = Math.min(magazine, engaged * shotsPerThreat);
  let partial  = null;

  // Leftover rounds that cannot afford a full engagement still go at one
  // more threat, at the reduced probability the model gives for that many shots.
  const leftover = magazine - used;
  // The partial engagement uses the whole leftover; the magazine ends at 0.
  if (partialP && engaged < count && leftover > 0) {
    const pPartial = partialP(leftover, engaged);
    partial   = { shots: leftover, P: pPartial };
    expected += pPartial;
    used      = magazine;
    engaged  += 1;
  }

  const killed = Math.round(expected);
  return {
    killed,
    survived:          count - killed,
    engaged,
    interceptorsUsed:  used,
    magazineRemaining: magazine - used,
    note:              engaged === 0 ? 'Magazine too low' : null,
    partial
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Random draws that can be recorded and replayed
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Uniform number in [0,1) from a string (cyrb53-style hash, then mulberry32).
 * The same string always gives the same number, in every browser and in Node.
 *
 * @param {string} str  key, for example "<seed>|<type|platformId|defId>|<n>"
 * @returns {number} number in [0,1)
 */
function _hashUniform(str) {
  // Two 32-bit hash states with the cyrb53 start values and multipliers.
  // Math.imul does a 32-bit integer multiply (no float precision loss).
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  // Final mix of both states into h1 (h2 is not used after this line).
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  // One mulberry32 step from h1, as in js/prng.js; divide by 2^32 for [0,1).
  let t = (h1 + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
}

/**
 * Per-entry random streams for one attack, so the attack can be run again
 * with the same draws (after a manual override, or with different starting
 * magazines) and only the changed inputs change the outcome.
 *
 * Each deployed entry facing one platform group of one threat type has its
 * own stream, keyed "type|platformId|defId". A stream returns the recorded
 * draws in order; past the end of the record it takes a new draw and
 * records it. New draws come from `fresh` (the live generator, for a first
 * run: the draws, and their order, are then exactly those of a plain run) or,
 * without it, from a hash of `seed` and the key (a replay: an entry that did
 * not engage first time gets the same draws on every replay).
 *
 * Use one draw log for one run only. The read position of each stream is
 * kept inside the object; a second run with the same object continues past
 * the record and adds new draws. js/app.js makes a new object (from a deep
 * copy of snapshot.draws, seed = snapshot id) for every replay.
 *
 * @param {object}   [opts]
 * @param {object}   [opts.log={}]  { key: [u, …] } — recorded draws; extended in place
 * @param {string}   [opts.seed=''] seed for hashed draws
 * @param {function} [opts.fresh]   () => number in [0,1)
 * @returns {{ log: object, stream: (key: string) => (() => number) }}
 */
function createDrawLog({ log = {}, seed = '', fresh = null } = {}) {
  const used = {};
  return {
    log,
    /**
     * Returns the random-number function for one stream.
     *
     * @param {string} key  "type|platformId|defId"
     * @returns {function(): number} next draw; the i-th call returns the i-th
     *          recorded value, or a new one that is added to `log[key]`
     */
    stream(key) {
      return () => {
        const list = log[key] || (log[key] = []);
        // i = 1-based number of this call on this key, in this draw log.
        const i = used[key] = (used[key] || 0) + 1;
        if (i <= list.length) return list[i - 1];
        const u = fresh ? fresh() : _hashUniform(`${seed}|${key}|${i}`);
        list.push(u);
        return u;
      };
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Organic attrition
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Platforms of a salvo that arrive after organic attrition (launch failures,
 * duds, range) of `pct` percent. The number that arrives is rounded up, so a
 * salvo too small to lose a whole platform loses none.
 *
 * Example: 250 at 5 % → ceil(237.5) = 238 arrive; 10 at 5 % → ceil(9.5) = 10.
 * The −1e-9 stops a float error from rounding an exact whole number up
 * (for example 125 at 65.6 % computes 43.00000000000001: 43 arrive, not 44).
 * pct is clamped to 100: pct = 100 or more gives 0 arrivals. The result is
 * never below 0 and is +0, not −0.
 *
 * @param {number} count  platforms launched
 * @param {number} pct    percent lost (0–100; above 100 counts as 100);
 *                        missing, 0, negative or NaN = no loss
 * @returns {number} platforms that arrive at the first layer (≥ 0)
 */
function attritionArrivals(count, pct) {
  if (!(pct > 0)) return count;
  const p = Math.min(100, pct);
  // Math.max(0, …) removes a negative count and turns −0 into +0.
  return Math.max(0, Math.min(count, Math.ceil(count * (100 - p) / 100 - 1e-9)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Simulation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Group the attack manifest by threat type, preserving manifest order within
 * a type and merging repeated platform ids. Unknown platforms are skipped.
 * Entries with a count that is not > 0 are also skipped.
 *
 * @param {Array<{platformId: string, count: number}>} attackManifest  may be null
 * @param {object} platformCatalog  gives each platform's threat type
 * @returns {Object<string, Array<{platformId, count}>>} threat type → groups;
 *          new objects, so the manifest is not changed
 */
function groupManifest(attackManifest, platformCatalog) {
  const groups = {};
  for (const entry of attackManifest || []) {
    const platform = platformCatalog[entry.platformId];
    if (!platform || !(entry.count > 0)) continue;
    const list = groups[platform.type] || (groups[platform.type] = []);
    const existing = list.find(g => g.platformId === entry.platformId);
    if (existing) existing.count += entry.count;
    else list.push({ platformId: entry.platformId, count: entry.count });
  }
  return groups;
}

/**
 * Is this deployed entry excluded for the given type and platform?
 * `excluded[type]` may be an array of def ids (all platforms of the type)
 * or an object keyed by platform id (per platform).
 * In the object form, the key '*' lists entries excluded for every platform.
 *
 * @param {object} excludedByThreatType  see runSimulationCore
 * @param {string} threatType
 * @param {string} platformId
 * @param {string} defId                 deployed entry id
 * @returns {boolean}
 */
function isExcluded(excludedByThreatType, threatType, platformId, defId) {
  const ex = excludedByThreatType?.[threatType];
  if (!ex) return false;
  if (Array.isArray(ex)) return ex.includes(defId);
  const forAll  = Array.isArray(ex['*']) && ex['*'].includes(defId);
  const forPlat = Array.isArray(ex[platformId]) && ex[platformId].includes(defId);
  return forAll || forPlat;
}

/**
 * True when a manual override sets this entry's result (a disengage, kills, or interceptors used).
 * An override with only `incoming` is not forced: the entry then engages as usual.
 * `survived` is the kill field of overrides saved before `killed` existed.
 *
 * @param {object}  ov            override for this entry, or undefined
 * @param {boolean} usesMagazine  false = a `used` value alone does not count
 * @returns {boolean}
 */
function isForcedOverride(ov, usesMagazine) {
  return !!ov && (!!ov.disengaged || ov.killed != null || ov.survived != null || (ov.used != null && usesMagazine));
}

/**
 * The result of one engagement whose kills and/or interceptors used were set
 * by hand (not a disengage).
 *
 *   kills set, used not set  kills as set (capped at `remaining`); spends
 *                            kills × perKill, capped at the magazine
 *   used set, kills not set  fires `used` interceptors; kills follow from P
 *                            as in applyEngagement() with that budget
 *   both set                 both as set
 *
 * A `used` above the magazine takes the rest from the reserve, as far as it
 * goes; `short` is what could not be found. Systems without a magazine
 * spend nothing. perKill is the interceptors one kill costs (the shots per
 * threat; a gun's burst).
 *
 * Rounding and limits: kills are rounded (Math.round) and clamped to
 * [0, remaining]; a negative `used` counts as 0. With kills set, `engaged` =
 * min(remaining, floor(used / perKill + 1e-9)), so it can be less than the
 * kills (the tool allows more kills than interceptors). magazineRemaining
 * never goes below 0 when the magazine was ≥ 0.
 *
 * @param {object} ov  the override ({ killed?, survived?, used? }); not a disengage
 * @param {object} s   engagement state:
 *   remaining      threats that reach the entry
 *   magazine       interceptors loaded now
 *   reserve        interceptors in reserve chips (default 0)
 *   P              model P for one threat (used only when kills are not set)
 *   shotsPerThreat model cost per threat (used only when kills are not set)
 *   perKill        interceptors one kill costs
 *   usesMagazine   false = kills only, nothing spent
 *   partialP       as in applyEngagement() (optional)
 * @returns {{ killed, survived, engaged, interceptorsUsed, magazineRemaining,
 *             fromReserve, short, note, partial }}
 *          interceptorsUsed = from magazine + fromReserve; short = want − used
 */
function forcedResult(ov, { remaining, magazine, reserve = 0, P, shotsPerThreat, perKill, usesMagazine, partialP = null }) {
  const clampKills = n => Math.max(0, Math.min(remaining, Math.round(n)));
  const hasKills   = ov.killed != null || ov.survived != null;
  // Kills as set; an old override with only `survived` gives remaining − survived.
  const setKills   = () => clampKills(ov.killed ?? (remaining - (ov.survived ?? remaining)));
  if (!usesMagazine) {
    const killed = setKills();
    return { killed, survived: remaining - killed, engaged: remaining, interceptorsUsed: 0,
             magazineRemaining: magazine, fromReserve: 0, short: 0, note: 'Manual override', partial: null };
  }
  // want = interceptors to spend: the `used` value (may exceed the magazine),
  // else kills × perKill, which never exceeds the magazine (no reserve use).
  const loaded = Math.max(0, magazine);
  const want   = ov.used != null ? Math.max(0, ov.used)
               : Math.min(loaded, setKills() * perKill);
  // Take from the loaded magazine first, then from the reserve chips.
  const fromMag     = Math.min(want, loaded);
  const fromReserve = Math.min(want - fromMag, Math.max(0, reserve));
  const used        = fromMag + fromReserve;

  let killed, engaged, partial = null;
  if (hasKills) {
    killed  = setKills();
    // + 1e-9 so a fractional perKill (THAAD 1.5) divides an exact multiple fully.
    engaged = perKill > 0 ? Math.min(remaining, Math.floor(used / perKill + 1e-9)) : killed;
  } else {
    // Only `used` is set: fire that many as a magazine of size `used`.
    const r = applyEngagement(remaining, P, used, shotsPerThreat, partialP);
    killed  = r.killed;
    engaged = r.engaged;
    partial = r.partial;
  }
  return {
    killed, survived: remaining - killed, engaged,
    interceptorsUsed:  used,
    magazineRemaining: magazine - fromMag,
    fromReserve,
    short:             Math.max(0, want - used),
    note:              'Manual override',
    partial
  };
}

/**
 * Run a full layered-defence simulation.
 *
 * @param {Array}  attackManifest         [{platformId, count}]
 * @param {Array}  defenses               deployed entries: { id, system, quantity, notes?,
 *                                        locationName?, locationCountry?, restrictToThreatTypes?,
 *                                        movedFrom? (a moved CAP's home, copied to its records) }
 * @param {Object} [initialMagazineState] { defId: interceptorsRemaining }; a missing key = full
 * @param {Object} [excludedByThreatType] { type: [defId] } or { type: { platformId|'*': [defId] } }
 * @param {Object} config                 { pkTable, doctrine, defenseCatalog, platformCatalog,
 *                                        rng = Math.random, models = ENGAGEMENT_MODELS,
 *                                        draws?, overrides?, attrition?, reserves? }
 *   attrition  { type: percent } — share of each platform's salvo lost before
 *              the first layer (attritionArrivals); a missing type loses none
 *   draws      a createDrawLog() object: each entry draws from its own stream
 *              (recorded or replayed) instead of `rng`
 *   overrides  manual results { type: { platformId: { defId: { incoming?, killed?, survived?, used?, disengaged? } } } }.
 *              `incoming` sets how many threats reach the entry, whatever
 *              the layers before it left: the difference is added (or
 *              removed) at that layer, and earlier layers keep their results.
 *              An `incoming` on an entry that the pass cannot reach (its
 *              system is not in the engage list, or the entry is excluded or
 *              limited to other types) has no effect.
 *              A disengaged entry does not fire. `killed` forces the kills
 *              (capped at the threats it faces; for overrides saved without
 *              it, threats − `survived`). `used` sets the interceptors spent
 *              (systems with a magazine only). With kills and no `used`, the
 *              entry spends kills × interceptors per threat, capped at its
 *              magazine. With `used` and no kills, the entry fires only that
 *              many and its kills follow from its Pk as usual. A `used` above
 *              the magazine takes the rest from `reserves` (see forcedResult).
 *              Every later layer then engages the survivors as usual.
 *              Overrides also apply to an entry that cannot engage (pk 0).
 *   reserves   { defId: interceptors } held in reserve chips; only a `used`
 *              override draws on them. Records then carry reserveAtStart,
 *              and reserveUsed when some were drawn.
 * @returns {{ totalIn, totalOut, totalAdded, totalAttrited, initialThreats, finalThreats, byThreatType }}
 *          totalIn and initialCount are the platforms launched. totalAttrited
 *          (attritionLost on each type and platform, with attritionPct) were
 *          lost before the first layer. totalAdded (addedCount on each type
 *          and platform) is the net number added at layers by `incoming`
 *          overrides. Threats the defenses faced = launched − attrited + added.
 *          totalOut (finalCount on each type and platform) = threats left after
 *          the last layer. initialThreats lists every processed type with its
 *          launched count; finalThreats lists only types with finalCount > 0.
 *          A manifest type that is not in doctrine.typeOrder is not processed
 *          and is not counted anywhere.
 *
 * Engagement records (byThreatType[].platforms[].engagements[]), one per
 * deployed entry that the run reached, in processing order:
 *   always     defId, systemId, systemName, quantity, notes, locationName,
 *              locationCountry, threatType, platformId, platformName, model,
 *              modelParams, cellShots, threatsIn, killed, survived, pkShot,
 *              pkTier, tierMultiplier, pk, shotsPerEngagement,
 *              shotsPerEngagementTier, magazineAtStart, interceptorsUsed,
 *              magazineRemaining, note
 *   threatsIn  the threats that reached the entry ("remaining" at that layer:
 *              after attrition, earlier kills and any `incoming` override)
 *   pkTier     null when all tier multipliers are 1.0 (no roll)
 *   shotsPerEngagementTier  'elevated' / 'standard' only after a shot roll
 *   interceptorsUsed  magazineAtStart − magazineRemaining + reserve drawn;
 *              may be fractional (THAAD 1.5); never below 0 (a negative
 *              start magazine gives 0, not a negative use)
 *   partialShots, partialP  only on records of entries that can engage (pk > 0)
 *   movedFrom         only for a moved CAP (def.movedFrom)
 *   incomingFrom      only when an `incoming` override applied: the count before it
 *   reserveAtStart    only when config.reserves is given
 *   reserveUsed       only when reserve interceptors were drawn (> 0)
 *   usedShort         only when magazine and reserve could not cover `used` (> 0)
 *   isManualOverride  only for a forced override (disengage, kills or used)
 *   cannotEngage      only for a forced override on a pk-0 cell
 *
 * Processing order: doctrine.typeOrder → platforms of that type in manifest
 * order → doctrine.engage[type] → every deployed entry of that system.
 * Magazine depletion persists across platforms, types, and (through
 * initialMagazineState) successive runs.
 */
function runSimulationCore(attackManifest, defenses, initialMagazineState = {}, excludedByThreatType = {}, config = {}) {
  // rng defaults to Math.random: seeded by js/prng.js in the browser, not
  // seeded in Node (a test can pass its own rng). With `draws`, rng is not used.
  // models defaults to the global ENGAGEMENT_MODELS when it exists.
  const {
    pkTable, doctrine, defenseCatalog, platformCatalog,
    rng    = Math.random,
    models = (typeof ENGAGEMENT_MODELS !== 'undefined' ? ENGAGEMENT_MODELS : null),
    draws  = null,
    overrides = null,
    attrition = null,
    reserves  = null
  } = config;
  if (!pkTable || !doctrine || !defenseCatalog || !platformCatalog) {
    throw new Error('runSimulationCore: config needs pkTable, doctrine, defenseCatalog, platformCatalog');
  }
  if (!models) throw new Error('runSimulationCore: config.models (ENGAGEMENT_MODELS) is required');

  const groups = groupManifest(attackManifest, platformCatalog);

  // Deployed entries keyed by def.id, with their running magazine.
  // Entries that share one id (an older laydown's shared patrol listed at
  // several locations) collapse to one: the last listing's data is used at
  // the first listing's position, and the asset engages once. Entries whose system is not in the catalog are skipped.
  // Full magazine = magazinePerBattery × quantity. A key missing from
  // initialMagazineState means full (`??`, so a stored 0 stays 0).
  // reserveRemaining is in interceptors, not chips.
  const deployed = {};
  for (const def of defenses) {
    const catalog = defenseCatalog[def.system];
    if (!catalog) continue;
    const fullMag = (catalog.magazinePerBattery || 0) * def.quantity;
    deployed[def.id] = { def, magazineRemaining: initialMagazineState[def.id] ?? fullMag,
                         reserveRemaining: reserves?.[def.id] ?? 0 };
  }

  // Reserve bookkeeping on a record: the reserve the entry had when given
  // one, what a `used` override drew from it, and any shortfall.
  // Each field is added only when it applies (see the record list above).
  const reserveFields = (before, result) => ({
    ...(reserves ? { reserveAtStart: before } : {}),
    ...(result.fromReserve > 0 ? { reserveUsed: result.fromReserve } : {}),
    ...(result.short > 0 ? { usedShort: result.short } : {})
  });

  const byThreatType = [];
  let totalIn = 0, totalOut = 0, totalAdded = 0, totalAttrited = 0;

  for (const threatType of doctrine.typeOrder) {
    const platformGroups = groups[threatType];
    if (!platformGroups || platformGroups.length === 0) continue;

    // Caps (laser kills, gun bursts, patrol full-Pk count) apply per threat
    // type per run: give every battery a fresh pass-state object here.
    for (const e of Object.values(deployed)) e.pass = {};

    // Attrition is set per threat type; a missing type (or no config) = 0 %.
    const attritionPct = attrition?.[threatType] || 0;
    const typeBlock = { threatType, initialCount: 0, finalCount: 0, addedCount: 0, attritionLost: 0, attritionPct, platforms: [] };

    for (const group of platformGroups) {
      const platform = platformCatalog[group.platformId];
      const arrived  = attritionArrivals(group.count, attritionPct);
      const lost     = group.count - arrived;
      let remaining  = arrived;
      let added      = 0;
      typeBlock.initialCount  += group.count;
      typeBlock.attritionLost += lost;
      totalIn       += group.count;
      totalAttrited += lost;
      const engagements = [];
      // Overrides for this platform group, keyed by deployed entry id.
      const platOv  = overrides?.[threatType]?.[group.platformId] || {};
      // True when entry `e` takes part in this pass: it is not excluded and
      // not limited (restrictToThreatTypes) to other types. The system must
      // also be in the engage list (checked by the callers).
      const inPass = e =>
        !isExcluded(excludedByThreatType, threatType, group.platformId, e.def.id) &&
        (!e.def.restrictToThreatTypes || e.def.restrictToThreatTypes.includes(threatType));
      const engageList = doctrine.engage[threatType] || [];
      // Entries still to come that have threats set to reach them: the run
      // goes on to them even when the layers before leave nothing. Only
      // entries that this pass can reach are kept, so an override on any
      // other entry does not stop the early end of the loop.
      const pending = new Set(Object.keys(platOv).filter(id =>
        platOv[id]?.incoming != null && deployed[id] &&
        engageList.includes(deployed[id].def.system) && inPass(deployed[id])));
      // Applies an `incoming` override for entry `id`, if any: sets
      // `remaining` to the rounded count (min 0) and adds the difference to
      // `added`. Returns the count before the change, or null with no override.
      const takeIncoming = id => {
        pending.delete(id);
        const n = platOv[id]?.incoming;
        if (n == null) return null;
        const from = remaining;
        remaining = Math.max(0, Math.round(n));
        added += remaining - from;
        return from;
      };

      // Systems engage in doctrine order (outermost first). Stop when no
      // threats are left and no later entry has an `incoming` override.
      for (const systemId of engageList) {
        if (remaining <= 0 && pending.size === 0) break;
        const catalog = defenseCatalog[systemId];
        if (!catalog) continue;

        // Deployed entries of this system, in `defenses` order, that are not
        // excluded and not limited (restrictToThreatTypes) to other types.
        const entries = Object.values(deployed).filter(e => e.def.system === systemId && inPass(e));
        if (entries.length === 0) continue;
        if (remaining <= 0 && !entries.some(e => pending.has(e.def.id))) continue;

        // An unknown model name gives model = undefined; the system is then
        // treated as unable to engage (see the pk-0 branch below).
        const cell   = pkCell(pkTable, systemId, group.platformId);
        const model  = models[catalog.engagement?.model || 'kinetic'];
        const params = catalog.engagement || {};
        // Fields common to every record of entry `e` at this layer.
        const baseRecord = e => ({
          defId:           e.def.id,
          systemId,
          systemName:      catalog.name || systemId,
          quantity:        e.def.quantity,
          notes:           e.def.notes || '',
          locationName:    e.def.locationName    || '',
          locationCountry: e.def.locationCountry || '',
          ...(e.def.movedFrom ? { movedFrom: e.def.movedFrom } : {}),
          threatType,
          platformId:      group.platformId,
          platformName:    platform.name,
          model:           catalog.engagement?.model || 'kinetic',
          modelParams:     params,
          cellShots:       cell.shots
        });

        // A cell with pk 0 means the system cannot engage this platform,
        // unless a manual override sets its kills or interceptors used.
        // This branch draws no random numbers and calls no model function.
        // A disengage override here gives the usual "Cannot engage" record.
        if (!model || cell.pk <= 0) {
          for (const e of entries) {
            const from = takeIncoming(e.def.id);
            if (remaining <= 0 && from == null) continue;
            const ov = platOv[e.def.id];
            const usesMag = model ? model.usesMagazine !== false : true;
            if (isForcedOverride(ov, usesMag) && !ov.disengaged) {
              // One kill costs the cell's shots, or 1 interceptor when shots is 0.
              const perKill = cell.shots > 0 ? cell.shots : 1;
              const magazineBefore = e.magazineRemaining;
              const reserveBefore  = e.reserveRemaining;
              const result = forcedResult(ov, { remaining, magazine: magazineBefore, reserve: reserveBefore,
                P: 0, shotsPerThreat: perKill, perKill, usesMagazine: usesMag });
              e.magazineRemaining = result.magazineRemaining;
              e.reserveRemaining -= result.fromReserve;
              engagements.push({
                ...baseRecord(e),
                ...(from != null ? { incomingFrom: from } : {}),
                threatsIn: remaining, killed: result.killed, survived: result.survived,
                pkShot: 0, pkTier: null, tierMultiplier: 1, pk: 0,
                shotsPerEngagement: usesMag ? perKill : 0, shotsPerEngagementTier: null,
                magazineAtStart: magazineBefore, interceptorsUsed: result.interceptorsUsed,
                magazineRemaining: e.magazineRemaining,
                ...reserveFields(reserveBefore, result),
                note: 'Manual override', isManualOverride: true, cannotEngage: true
              });
              remaining = result.survived;
              continue;
            }
            engagements.push({
              ...baseRecord(e),
              ...(from != null ? { incomingFrom: from } : {}),
              threatsIn: remaining, killed: 0, survived: remaining,
              pkShot: 0, pkTier: null, tierMultiplier: 1, pk: 0,
              shotsPerEngagement: 0, shotsPerEngagementTier: null,
              magazineAtStart: e.magazineRemaining, interceptorsUsed: 0,
              magazineRemaining: e.magazineRemaining,
              ...reserveFields(e.reserveRemaining, {}),
              note: 'Cannot engage'
            });
          }
          continue;
        }

        // Resolve every entry first so each battery gets independent draws
        // before any kill is applied.
        // Every entry of the system is resolved, even one that the run does
        // not reach later. With a plain rng this consumes its draws anyway.
        const resolved = entries.map(e => {
          const erng = draws ? draws.stream(`${threatType}|${group.platformId}|${e.def.id}`) : rng;
          const { tier, mult } = rollTier(pkTable.tiers, erng);
          // The tier multiplier can push pk above 1; cap it at 1.
          const pkShot = Math.min(1, cell.pk * mult);
          const ctx = { pkShot, shots: cell.shots, params, threatType, remaining, pass: e.pass, rng: erng };
          const r = model.resolve(ctx);
          return { e, ctx, tier, mult, pkShot, ...r };
        });

        for (const r0 of resolved) {
          const { e, tier, mult, pkShot, shotsTier } = r0;
          const incomingFrom = takeIncoming(e.def.id);
          // No threats reach this entry: skip it if a later entry has an
          // `incoming` override, else stop this system. No record is made.
          if (remaining <= 0 && incomingFrom == null) {
            if (pending.size) continue;
            break;
          }
          // Models whose P depends on how many threats are left (patrol cap,
          // laser kill cap, gun bursts) are re-resolved with the threats this
          // entry actually faces — a second patrol of the same type sees the
          // survivors of the first, not the whole wave. Their resolve() draws
          // no random numbers, so the draw sequence is unchanged.
          let ctx = r0.ctx, P = r0.P, shotsPerThreat = r0.shotsPerThreat;
          if (model.usesRemaining && remaining !== ctx.remaining) {
            ctx = { ...ctx, remaining };
            ({ P, shotsPerThreat } = model.resolve(ctx));
          }
          const magazineBefore = e.magazineRemaining;
          const reserveBefore  = e.reserveRemaining;
          const ov = platOv[e.def.id];
          const usesMag = model.usesMagazine !== false;
          const forced  = isForcedOverride(ov, usesMag);
          const partialP = (shotsLeft, engagedFull) => model.partialProbability(ctx, shotsLeft, engagedFull);
          let result;
          // A disengage wins over any kills or `used` in the same override.
          // The record still carries isManualOverride (isForcedOverride is true).
          if (ov?.disengaged) {
            result = { killed: 0, survived: remaining, engaged: 0, interceptorsUsed: 0,
                       magazineRemaining: magazineBefore, note: 'Disengaged (manual)', partial: null };
          } else if (forced) {
            // One kill costs one threat's shots; a gun's costs one burst.
            const perKill = catalog.engagement?.model === 'gun' ? (ctx.shots || 0) : shotsPerThreat;
            result = forcedResult(ov, { remaining, magazine: magazineBefore, reserve: reserveBefore,
              P, shotsPerThreat, perKill, usesMagazine: usesMag, partialP });
            e.reserveRemaining -= result.fromReserve;
          } else {
            result = applyEngagement(remaining, P, magazineBefore, shotsPerThreat, partialP);
          }
          // The magazine change carries to later platforms, types and (through
          // the caller) later attacks. afterEngagement() updates the pass caps.
          e.magazineRemaining = result.magazineRemaining;
          model.afterEngagement(ctx, result);

          engagements.push({
            ...baseRecord(e),
            ...(incomingFrom != null ? { incomingFrom } : {}),
            threatsIn:              remaining,
            killed:                 result.killed,
            survived:               result.survived,
            pkShot,
            pkTier:                 tier,
            tierMultiplier:         mult,
            pk:                     P,
            shotsPerEngagement:     shotsPerThreat,
            shotsPerEngagementTier: shotsTier,
            magazineAtStart:        magazineBefore,
            // Clamped at 0: a negative start magazine becomes 0 remaining
            // (applyEngagement), which would otherwise give a negative use.
            interceptorsUsed:       Math.max(0, magazineBefore - e.magazineRemaining + (result.fromReserve || 0)),
            magazineRemaining:      e.magazineRemaining,
            ...reserveFields(reserveBefore, result),
            partialShots:           result.partial ? result.partial.shots : 0,
            partialP:               result.partial ? result.partial.P     : null,
            note:                   result.note,
            ...(forced ? { isManualOverride: true } : {})
          });
          // The survivors of this entry are the threats that reach the next one.
          remaining = result.survived;
        }
      }

      typeBlock.finalCount += remaining;
      typeBlock.addedCount += added;
      totalOut   += remaining;
      totalAdded += added;
      typeBlock.platforms.push({
        platformId:   group.platformId,
        platformName: platform.name,
        initialCount:  group.count,
        attritionLost: lost,
        attritionPct,
        addedCount:    added,
        finalCount:    remaining,
        engagements
      });
    }

    byThreatType.push(typeBlock);
  }

  const initialThreats = byThreatType.map(b => ({ type: b.threatType, count: b.initialCount }));
  const finalThreats   = byThreatType.filter(b => b.finalCount > 0).map(b => ({ type: b.threatType, count: b.finalCount }));
  return { totalIn, totalOut, totalAdded, totalAttrited, initialThreats, finalThreats, byThreatType };
}

/**
 * Flat list of every engagement record in processing order.
 *
 * @param {object} results  a runSimulationCore() result (may be null)
 * @returns {Array<object>} the records themselves (not copies)
 */
function allEngagements(results) {
  const out = [];
  for (const t of results?.byThreatType || []) for (const p of t.platforms || []) for (const e of p.engagements || []) out.push(e);
  return out;
}

// Node.js export shim — a no-op in the browser. Node callers run the file
// with a `module` object (see tests/setup.js), so the functions are exported.
// _hashUniform and TIER_LABELS are not exported.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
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
  };
}
