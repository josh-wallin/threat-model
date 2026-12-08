#!/usr/bin/env node
/**
 * generate-engagement-defaults.js — Derive the data-driven engagement files
 * from the legacy code-driven engagement functions.
 *
 * Reads the legacy `js/engagement.js` (ENGAGEMENT_FUNCTIONS) and `js/engine.js`
 * (ENGAGEMENT_PRIORITY, THREAT_PRIORITY), probes every system against every
 * threat type, and writes:
 *
 *   data/pk-table.json   — dense system × platform matrix of { pk, shots }
 *   data/doctrine.json   — typeOrder + ordered engage lists per threat type
 *   data/defenses.json   — each system gains an `engagement` block (model +
 *                          parameters); all other fields are left as they are
 *
 * Pk conversion. The legacy functions give a probability for the WHOLE
 * engagement (all shots). The new table is per shot, independent:
 *   P_engagement = 1 − (1 − p_shot)^shots   ⇒   p_shot = 1 − (1 − P)^(1/shots)
 * For systems that rolled a low/medium/high tier, P is the mean of the three
 * tier values (each tier is equally likely). Pairings a system cannot engage
 * (its function returns null) get pk 0 and shots 0.
 *
 * Special systems. Lasers, the jammer, Phalanx and the patrols scale their
 * legacy Pk by salvo size. They are probed with a salvo of 1 so the base
 * value comes through; the salvo-dependent behaviour moves to the model
 * parameters in MODEL_MAP below.
 *
 * Usage:
 *   node scripts/archive/generate-engagement-defaults.js            # read js/*.js from disk
 *   node scripts/archive/generate-engagement-defaults.js --ref 6f5409c   # read legacy files from a git ref
 *   node scripts/archive/generate-engagement-defaults.js --dry-run  # print, write nothing
 *   node scripts/archive/generate-engagement-defaults.js --ref 9bded9b --clone vampire=ifpc2 \
 *        --insert f15i_patrol:after=fa18_patrol --lock f15i_patrol
 *   (package.json had this last command as `npm run defaults`; that entry is
 *   removed because the script is archived.)
 *
 * Options:
 *   --ref REF             read js/engagement.js and js/engine.js from git commit REF
 *                         (git show); without it, read them from disk
 *   --dry-run             print the Pk table and doctrine as JSON; write no file
 *   --clone NEW=SRC[,…]   NEW copies the Pk row and doctrine slots of SRC
 *   --insert ID:after=ANCHOR[,…]  add ID to each doctrine list after ANCHOR
 *   --lock ID[,…]         write ID to doctrine.json `locked`
 *
 * Inputs:  js/engagement.js and js/engine.js (legacy, from disk or --ref);
 *          data/defenses.json (system ids); data/attacks.json (platform ids
 *          and threat types).
 * Outputs: data/pk-table.json, data/doctrine.json, data/defenses.json (all
 *          three overwritten completely); a report on the console.
 *
 * Runs in: Node script.
 *
 * Status: ONE-OFF MIGRATION (Phase 1, October 2026). It is not part of the
 * normal workflow. js/engagement.js no longer exists on disk, so the script
 * works only with --ref. The data files have had manual edits since then (Pk
 * cells, doctrine lists). A new run replaces
 * them with the legacy values and loses those edits. Edit the data files
 * directly, or use the Pk and Doctrine Builders in the tool.
 */

import * as fs           from 'fs';
import * as path         from 'path';
import { execSync }      from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..', '..');   // the file is in scripts/archive/

// ── CLI ───────────────────────────────────────────────────────────────────────

// Each option value is the argument right after its flag.
const args   = process.argv.slice(2);
const refIdx = args.indexOf('--ref');
const REF    = refIdx >= 0 ? args[refIdx + 1] : null;
const DRY    = args.includes('--dry-run');
// --clone new=existing[,new2=existing2]: systems with no legacy function that
// copy another system's Pk row and doctrine slots (inserted right after it).
// --insert id:after=anchor[,…]: a system with a legacy function that was NOT in
// ENGAGEMENT_PRIORITY, placed right after `anchor` in every list where its
// legacy function accepts the type (F-15I after the F/A-18 patrol).
// --lock id[,id…]: systems the Doctrine Builder shows fixed in place.
const insertIdx = args.indexOf('--insert');
// "id:after=anchor" → { id, after: anchor }; a spec without ":after=…" gives after = ''.
const INSERTS   = insertIdx >= 0
  ? args[insertIdx + 1].split(',').map(spec => { const [id, rest] = spec.split(':'); return { id: id.trim(), after: (rest || '').replace(/^after=/, '').trim() }; })
  : [];
const lockIdx = args.indexOf('--lock');
const LOCKED  = lockIdx >= 0 ? args[lockIdx + 1].split(',').map(s => s.trim()) : [];
const cloneIdx = args.indexOf('--clone');
// "new=src,new2=src2" → { new: 'src', new2: 'src2' }
const CLONES   = cloneIdx >= 0
  ? Object.fromEntries(args[cloneIdx + 1].split(',').map(pair => pair.split('=').map(s => s.trim())))
  : {};

// ── Engagement model classification ──────────────────────────────────────────
// This mapping is a design decision, not something the legacy code states.
// Every system not listed here is `kinetic` with no parameters.
// Parameter meanings are in docs/ENGAGEMENT.md and js/engagement-models.js
// (for example: THAAD fires 1.5 shots per MRBM on 10% of engagements;
// killCapPerPass limits kills per pass; patrol cap and pLow).

const MODEL_MAP = {
  thaad:                  { model: 'kinetic', shotRoll: { mrbm: { chance: 0.1, shots: 1.5 } } },
  containerized_laser:    { model: 'directed_energy', killCapPerPass: 10 },
  iron_beam:              { model: 'directed_energy', killCapPerPass: 10 },
  tactical_jammer:        { model: 'directed_energy', killCapPerPass: 5 },
  high_powered_microwave: { model: 'directed_energy' },
  phalanx_cram:           { model: 'gun', burstsPerPass: 1 },
  f15e_patrol:            { model: 'patrol', cap: 20, pLow: 0.5 },
  fa18_patrol:            { model: 'patrol', cap: 20, pLow: 0.5 },
  f15i_patrol:            { model: 'patrol', cap: 25, pLow: 0 }
};

// ── Load legacy sources ───────────────────────────────────────────────────────

/**
 * Reads a repository file as text, from git commit REF when --ref is given,
 * else from disk.
 *
 * @param {string} rel  path relative to the repository root (forward slashes)
 * @returns {string} the file text (throws if the file or commit does not exist)
 */
function readSource(rel) {
  // The ref goes into a shell command without quotes: use only plain commit ids or branch names.
  if (REF) return execSync(`git show ${REF}:${rel}`, { cwd: ROOT, encoding: 'utf8' });
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * Runs a browser script in Node and returns what it exports.
 * The legacy files end with `if (typeof module !== 'undefined') module.exports = …`,
 * so the script supplies its own `module` and `exports` objects.
 *
 * @param {string} rel  path relative to the repository root
 * @returns {Object} the script's module.exports
 */
function loadBrowserScript(rel) {
  const code = readSource(rel);
  const mod  = { exports: {} };
  // Runs trusted repository code (not user input) in the global scope.
  new Function('module', 'exports', code)(mod, mod.exports);
  return mod.exports;
}

const { ENGAGEMENT_FUNCTIONS }                  = loadBrowserScript('js/engagement.js');
const { ENGAGEMENT_PRIORITY, THREAT_PRIORITY }  = loadBrowserScript('js/engine.js');

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const defensesFile = readJson('data/defenses.json');
const attacksFile  = readJson('data/attacks.json');

// ── Probe helpers ─────────────────────────────────────────────────────────────

/**
 * Call fn with Math.random pinned to `roll`, salvo of 1, generous magazine.
 * Math.random is restored afterwards, also when fn throws.
 *
 * @param {Function} fn          a legacy engagement function
 *                               (threatType, quantity, magazineRemaining, salvoSize)
 * @param {string}   threatType  mrbm, srbm, cruise_missile, drone_jet, drone or fpv
 * @param {number}   roll        the fixed value that Math.random returns (0–1)
 * @returns {?{pk: number, shotsPerEngagement: number}} the legacy result,
 *   or null when the system cannot engage the threat type
 */
function probe(fn, threatType, roll) {
  const saved = Math.random;
  Math.random = () => roll;
  // Arguments: quantity 1, magazine 10 000 (never the limit), salvo size 1.
  try { return fn(threatType, 1, 10_000, 1); }
  finally { Math.random = saved; }
}

/**
 * Expected per-engagement Pk and base shots for one system × threat type, or null.
 *
 * @param {string} systemId    system id (key of ENGAGEMENT_FUNCTIONS)
 * @param {string} threatType  threat type
 * @returns {?{P: number, shots: number}} P = mean whole-engagement Pk of the
 *   three tiers; shots = shots per engagement. Null when the system has no
 *   legacy function or cannot engage the type.
 */
function legacyParams(systemId, threatType) {
  const fn = ENGAGEMENT_FUNCTIONS[systemId];
  if (!fn) return null;
  const low  = probe(fn, threatType, 0.10);   // tier low   (and THAAD 1.5-shot branch)
  const med  = probe(fn, threatType, 0.50);   // tier medium
  const high = probe(fn, threatType, 0.90);   // tier high
  // A legacy function returns null for a pairing it cannot engage. Only the
  // medium probe is tested: the three probes differ only in the random tier.
  if (!med) return null;
  const P     = (low.pk + med.pk + high.pk) / 3;
  const shots = med.shotsPerEngagement;        // base shot count (THAAD: the 1.0 branch)
  return { P, shots };
}

/**
 * Converts a whole-engagement Pk to an independent per-shot Pk:
 * p_shot = 1 − (1 − P)^(1/shots). Works for fractional shot counts.
 *
 * @param {number} P      whole-engagement kill probability (0–1)
 * @param {number} shots  shots per engagement (0 for directed energy)
 * @returns {number} per-shot kill probability (0–1)
 */
function toPerShot(P, shots) {
  if (shots <= 0) return P;                     // directed energy: one "attempt"
  if (P >= 1)     return 1;
  return 1 - Math.pow(1 - P, 1 / shots);
}

/**
 * Rounds to 4 decimal places (the precision stored in pk-table.json).
 *
 * @param {number} x
 * @returns {number}
 */
const round4 = x => Math.round(x * 10_000) / 10_000;

// ── Build the Pk table ────────────────────────────────────────────────────────

const systems   = defensesFile.systems.map(s => s.id);
const platforms = attacksFile.systems.map(p => ({ id: p.id, type: p.type }));

// cells[systemId][platformId] = { pk, shots }. Each platform uses the probe
// result for its threat type, so platforms of one type get the same cell.
const cells = {};
for (const sys of systems) {
  cells[sys] = {};
  for (const p of platforms) {
    const lp = legacyParams(sys, p.type);
    cells[sys][p.id] = lp
      ? { pk: round4(toPerShot(lp.P, lp.shots)), shots: lp.shots }
      : { pk: 0, shots: 0 };
  }
}

// Clones: copy the source row cell for cell.
for (const [newId, srcId] of Object.entries(CLONES)) {
  if (!cells[srcId]) { console.warn(`[generate] --clone ${newId}=${srcId}: unknown source system`); continue; }
  if (!systems.includes(newId)) { console.warn(`[generate] --clone ${newId}: not in defenses.json`); continue; }
  cells[newId] = JSON.parse(JSON.stringify(cells[srcId]));   // deep copy
}

// All tier multipliers are 1.0: the tier spread is already averaged into P above.
const pkTable = {
  version: '1.0',
  name:    'Baseline (generated from legacy engagement.js)',
  tiers:   { low: 1.0, medium: 1.0, high: 1.0 },
  cells
};

// ── Build the doctrine ────────────────────────────────────────────────────────

// engage[type] = systems in ENGAGEMENT_PRIORITY order that can engage the type.
const engage = {};
for (const type of THREAT_PRIORITY) {
  engage[type] = ENGAGEMENT_PRIORITY.filter(sys => legacyParams(sys, type) !== null);
}

// Clones: slot right after the source system in every list that has it.
for (const [newId, srcId] of Object.entries(CLONES)) {
  for (const list of Object.values(engage)) {
    const i = list.indexOf(srcId);
    if (i >= 0 && !list.includes(newId)) list.splice(i + 1, 0, newId);
  }
}

// Inserts: after the anchor, in every type the system's legacy function accepts.
for (const { id, after } of INSERTS) {
  if (!ENGAGEMENT_FUNCTIONS[id]) { console.warn(`[generate] --insert ${id}: no legacy function`); continue; }
  for (const type of THREAT_PRIORITY) {
    const list = engage[type];
    if (list.includes(id) || legacyParams(id, type) === null) continue;
    const i = list.indexOf(after);
    list.splice(i + 1, 0, id);   // i = -1 → front of the list
  }
}

const doctrine = {
  version:   '1.0',
  name:      'Baseline (generated from legacy ENGAGEMENT_PRIORITY)',
  typeOrder: [...THREAT_PRIORITY],
  locked:    LOCKED.filter(id => systems.includes(id)),
  engage
};

// ── Add engagement blocks to defenses.json ────────────────────────────────────

// Any `engagement` block already in defenses.json is replaced, not merged.
const defensesOut = {
  ...defensesFile,
  systems: defensesFile.systems.map(s => {
    const block = MODEL_MAP[s.id] ? { ...MODEL_MAP[s.id] } : { model: 'kinetic' };
    // Insert `engagement` right after `armament` so the file reads naturally.
    const out = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === 'engagement') continue;
      out[k] = v;
      if (k === 'armament') out.engagement = block;
    }
    if (!out.engagement) out.engagement = block;
    return out;
  })
};

// ── Report ────────────────────────────────────────────────────────────────────

const engageable = Object.values(cells).reduce((n, row) => n + Object.values(row).filter(c => c.pk > 0).length, 0);
console.log(`[generate] ${systems.length} systems × ${platforms.length} platforms = ${systems.length * platforms.length} cells, ${engageable} engageable`);
for (const type of doctrine.typeOrder) console.log(`[generate] ${type.padEnd(15)} ${engage[type].length} systems: ${engage[type].join(', ')}`);
const missing = systems.filter(s => !ENGAGEMENT_FUNCTIONS[s]);
if (missing.length) console.warn(`[generate] systems with no legacy function (all cells 0): ${missing.join(', ')}`);
const unlisted = systems.filter(s => ENGAGEMENT_FUNCTIONS[s] && !ENGAGEMENT_PRIORITY.includes(s));
if (unlisted.length) console.warn(`[generate] systems with a function but absent from ENGAGEMENT_PRIORITY (not in doctrine): ${unlisted.join(', ')}`);

if (DRY) {
  console.log(JSON.stringify({ pkTable, doctrine }, null, 2));
  process.exit(0);
}

/**
 * JSON.stringify with 2-space indent, but arrays of primitives that fit on
 * one line stay on one line — the style the hand-edited data files use.
 * Objects that hold only primitives and fit in 60 characters also go on one line.
 *
 * @param {*} value  the value to serialize
 * @returns {string} the formatted JSON text (no final newline)
 */
function formatJson(value) {
  const text = JSON.stringify(value, null, 2);
  // Returns a replace() callback: join the matched lines with spaces between
  // open/close, but keep the original match `m` when the result is longer than `limit`.
  const collapse = (open, close, limit) => (m, body) => {
    const items = body.split('\n').map(l => l.trim()).filter(Boolean);
    const line  = open + items.join(' ') + close;
    return line.length <= limit ? line : m;
  };
  // Each pattern matches a bracket pair whose body has no nested [ ] { },
  // so only innermost (primitive-only) arrays and objects collapse.
  return text
    .replace(/\[\n([^\[\]{}]*?)\n\s*\]/g, collapse('[', ']', 100))      // short arrays of primitives
    .replace(/\{\n([^\[\]{}]*?)\n\s*\}/g, collapse('{ ', ' }', 60));    // short objects of primitives
}

fs.writeFileSync(path.join(ROOT, 'data/pk-table.json'), formatJson(pkTable) + '\n');
fs.writeFileSync(path.join(ROOT, 'data/doctrine.json'), formatJson(doctrine) + '\n');
fs.writeFileSync(path.join(ROOT, 'data/defenses.json'), formatJson(defensesOut) + '\n');
console.log('[generate] wrote data/pk-table.json, data/doctrine.json, data/defenses.json');
