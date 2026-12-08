#!/usr/bin/env node
/**
 * parity-check.js — Compare the data-driven engine against the legacy
 * code-driven engine on every batch combination.
 *
 * The legacy engine (engine.js + engagement.js at a git ref) rolled a Pk tier
 * at random, so it is run over many seeds and averaged. The new engine with
 * the shipped pk-table.json / doctrine.json is deterministic and is run once.
 * (Exception: some systems, such as THAAD, roll their shots per threat.
 * Stage 2 therefore averages the new engine over the same seeds too.)
 *
 * Two stages, both per combination, per attack, per threat type and system:
 *   1. Pinned: both engines deterministic at the medium tier (Math.random
 *      and rng fixed at 0.5). Leakers and interceptors must agree within
 *      --tol-pinned (default 2; the residual is per-platform rounding).
 *      Systems whose legacy Pk and shot count never rolled must match
 *      exactly.
 *   2. Mean: the new engine once vs the legacy mean over --seeds random
 *      seeds, within --tol-mean (default 5). Guards against gross drift.
 *
 * Laydown assembly (own defenses + enabled cross-target coverage, quantity ×
 * batteries, operator rule, per-type range restriction) is re-implemented
 * here from app.js so the check runs in Node without a browser. Both engines
 * receive the identical defense list, so a difference in assembly cannot
 * create a false pass.
 *
 * Runs as a Node script, without a browser. It loads js/engine.js and
 * js/engagement.js from the git ref (`git show`) and the current
 * js/engine.js and js/engagement-models.js from the working tree, through
 * new Function() (the files are browser scripts, not ES modules).
 *
 * Usage:
 *   npm run parity                     (same as --old-ref 9bded9b)
 *   node scripts/parity-check.js --old-ref 9bded9b [--seeds 50] [--tol-pinned 2] [--tol-mean 5] [--full-doctrine]
 *   node scripts/parity-check.js --old-ref 9bded9b --dump <laydownStem> <attackStem> <attackNumber>
 *
 * Options:
 *   --old-ref <ref>     required: git ref that holds the legacy engine
 *   --seeds <n>         number of random seeds in stage 2 (default 50)
 *   --tol-pinned <x>    stage 1 tolerance, leakers and interceptors (default 2)
 *   --tol-mean <x>      stage 2 tolerance (default 5)
 *   --full-doctrine     keep systems that the legacy engine did not know
 *                       (F-15I, VAMPIRE) in the new engine's doctrine
 *   --dump <l> <a> <n>  print every engagement row of attack <n> (1-based)
 *                       of attack file <a> on laydown <l> (file stems in
 *                       data/batch/), for both engines at the pinned value,
 *                       then exit 0
 *
 * Inputs: data/defenses.json, data/attacks.json, data/targets.json,
 *   data/pk-table.json, data/doctrine.json, data/batch/laydowns/*.json,
 *   data/batch/attacks/*.json, and the git history (the script runs `git
 *   show` in the repository root).
 *
 * Outputs: one PASS/FAIL line per combination and stage on stdout, with the
 *   values outside tolerance, then a stage summary. Writes no files.
 *   Exit code 0 when both stages pass, 1 on any failure, 2 when --old-ref
 *   is missing.
 */

import * as fs           from 'fs';
import * as path         from 'path';
import { execSync }      from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..');

// ── CLI ───────────────────────────────────────────────────────────────────────
const args  = process.argv.slice(2);
/**
 * Gets the value that follows a command-line flag.
 * @param {string} name  flag, for example "--seeds"
 * @param {*} dflt  value to return when the flag is absent
 * @returns {string|*} the next argument, or dflt
 */
const opt   = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const OLD_REF    = opt('--old-ref', null);
const SEEDS      = parseInt(opt('--seeds', '50'), 10);
const TOL_PINNED = parseFloat(opt('--tol-pinned', '2'));   // both engines at the medium tier
const TOL_MEAN   = parseFloat(opt('--tol-mean', '5'));     // new (deterministic) vs legacy mean over seeds
if (!OLD_REF) { console.error('usage: node scripts/parity-check.js --old-ref <git-ref> [--seeds N] [--tol-pinned X] [--tol-mean Y] [--full-doctrine] [--dump laydown attack n]'); process.exit(2); }
const OLD_RNG = '0.5';   // pinned value for the dump and the pinned stage
// ── Loaders ───────────────────────────────────────────────────────────────────
/**
 * Runs the source of a browser script in Node and returns what it exports.
 * The code runs inside new Function() with CommonJS-style `module` and
 * `exports` arguments, plus one argument per injected global.
 *
 * @param {string} code  the script source (it must assign module.exports)
 * @param {Object<string, *>} [globals={}]  names the script expects as
 *   globals (for example ENGAGEMENT_MODELS), with their values
 * @returns {object} module.exports after the script ran
 */
function loadScript(code, globals = {}) {
  const mod = { exports: {} };
  const names = Object.keys(globals);
  new Function('module', 'exports', ...names, code)(mod, mod.exports, ...names.map(n => globals[n]));
  return mod.exports;
}
// Read a repository file (path relative to ROOT) from the legacy git ref;
// throws when the ref or the path does not exist.
const gitShow  = rel => execSync(`git show ${OLD_REF}:${rel}`, { cwd: ROOT, encoding: 'utf8' });
// Read a working-tree file as text (path relative to ROOT).
const readFile = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// Read and parse a working-tree JSON file (path relative to ROOT).
const readJson = rel => JSON.parse(readFile(rel));

// Legacy engine: core loop + per-system engagement functions (Pk tier rolled by Math.random).
// New engine: core loop + engagement models, driven by the Pk table and doctrine data.
const oldEngine = loadScript(gitShow('js/engine.js'));
const oldEngFns = loadScript(gitShow('js/engagement.js')).ENGAGEMENT_FUNCTIONS;
const { ENGAGEMENT_MODELS } = loadScript(readFile('js/engagement-models.js'));
const newEngine = loadScript(readFile('js/engine.js'), { ENGAGEMENT_MODELS });

// ── Data ──────────────────────────────────────────────────────────────────────
const defensesRaw = readJson('data/defenses.json').systems;
const attacksRaw  = readJson('data/attacks.json').systems;
const targets     = readJson('data/targets.json').targets;
const T           = Object.fromEntries(targets.map(t => [t.id, t]));       // targetId → target
const DS          = Object.fromEntries(defensesRaw.map(s => [s.id, s]));   // systemId → raw defenses.json system

const oldDC = oldEngine.buildDefenseCatalog(defensesRaw);
const oldPC = oldEngine.buildPlatformCatalog(attacksRaw);
const newDC = newEngine.buildDefenseCatalog(defensesRaw);
const newPC = newEngine.buildPlatformCatalog(attacksRaw);
const { table: pkTable, warnings: pkW }   = newEngine.normalizePkTable(readJson('data/pk-table.json'), newDC, newPC);
const { doctrine: shippedDoctrine, warnings: docW } = newEngine.normalizeDoctrine(readJson('data/doctrine.json'), newDC);
// The comparison is about engine logic, so the new engine runs the shipped
// doctrine restricted to the systems the legacy ENGAGEMENT_PRIORITY knew.
// Systems added since (F-15I, VAMPIRE) are deliberate behaviour changes and
// are left out here; --full-doctrine keeps them.
const FULL_DOCTRINE = args.includes('--full-doctrine');
const doctrine = FULL_DOCTRINE ? shippedDoctrine : {
  ...shippedDoctrine,
  engage: Object.fromEntries(Object.entries(shippedDoctrine.engage).map(([t, l]) => [t, l.filter(id => oldEngine.ENGAGEMENT_PRIORITY.includes(id))]))
};
if (pkW.length || docW.length) { console.warn('[parity] data warnings:', [...pkW, ...docW].slice(0, 10)); }
// Capability (which threat types a system can engage) comes from the doctrine
// for BOTH engines, so the cross-target range filter is identical.
const CAPABILITY = Object.fromEntries(Object.keys(newDC).map(id => [id, newEngine.systemThreatTypes(doctrine, id)]));

// Systems whose legacy Pk never rolled (pkIsFixed true for every type they engage).
// Probe: call each legacy engagement function (threat type, 1 threat, 1000
// interceptors, 1 battery) with Math.random pinned at 0.5, then again at
// 0.05. A system is "fixed" when every type reports pkIsFixed and the shot
// count is the same at both values. A null result means "cannot engage".
// Math.random is restored afterwards.
const FIXED = new Set(Object.keys(oldEngFns).filter(id => {
  const saved = Math.random; Math.random = () => 0.5;
  try {
    return oldEngine.THREAT_PRIORITY.every(t => {
      const p = oldEngFns[id](t, 1, 1000, 1); if (!p) return true;
      Math.random = () => 0.05; const q = oldEngFns[id](t, 1, 1000, 1); Math.random = () => 0.5;
      return p.pkIsFixed && q.shotsPerEngagement === p.shotsPerEngagement;
    });
  }
  finally { Math.random = saved; }
}));

// ── Laydown assembly (mirrors app.js) ─────────────────────────────────────────
/**
 * Great-circle distance between two points (haversine formula, Earth radius 6371 km).
 * @param {number} a  latitude of point 1, degrees
 * @param {number} b  longitude of point 1, degrees
 * @param {number} c  latitude of point 2, degrees
 * @param {number} d  longitude of point 2, degrees
 * @returns {number} distance in km
 */
const hav =(a, b, c, d) => { const R = 6371, r = x => x * Math.PI / 180, dLat = r(c - a), dLon = r(d - b);
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dLon / 2) ** 2; return R * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q)); };

/**
 * laydown file → { targetId: [entry] } with app.js ingest semantics.
 * Unknown targets and unknown systems are dropped. quantity becomes
 * batteries: file quantity (default 1) × the system's batteries per system.
 * A missing operator becomes the target's country.
 *
 * @param {{defaults: Object<string, Array<object>>}} file  parsed laydown file
 * @returns {Object<string, Array<object>>} defense entries per targetId
 */
function ingestLaydown(file) {
  const out = {};
  for (const [tid, entries] of Object.entries(file.defaults)) {
    const t = T[tid]; if (!t) continue;
    out[tid] = entries.filter(d => DS[d.system]).map(d => ({
      ...d,
      quantity: (parseInt(d.quantity, 10) || 1) * (DS[d.system]?.batteries ?? 1),
      operator: d.operator || t.country || ''
    }));
  }
  return out;
}

/**
 * Deployed defense list for one target: own + enabled cross-target, as simulate() builds it.
 * Own entries that are switched off are left out. Cross-target entries are
 * kept also when they are switched off at their own location, as in the
 * tool (_attackDefenses() in js/app.js). A cross-target defense is
 * kept when its range (or its per-threat-type range override) reaches the
 * target for at least one threat type it is capable of, and its operator is
 * the United States or the target's own country (the default-on rule).
 * Cross-target defenses come after the own ones, nearest first.
 *
 * @param {Object<string, Array<object>>} laydown  output of ingestLaydown()
 * @param {string} tid  attacked targetId
 * @param {Object<string, object>} dc  defense catalog (old or new engine) for range_km
 * @returns {Array<object>} defense entries for runSimulationCore(); a cross-target
 *   entry has restrictToThreatTypes when only some of its types are in range
 */
function defensesFor(laydown, tid, dc) {
  const t = T[tid];
  const own = (laydown[tid] || []).filter(d => !d.disabled).map(d => ({ ...d, locationName: t.name, locationCountry: t.country || '' }));
  const cross = [];
  for (const [oid, o] of Object.entries(T)) {
    if (oid === tid || !laydown[oid]) continue;
    const dist = hav(...t.location, ...o.location);   // location is [lat, lon]
    // The disabled flag is not checked here, unlike for own entries. This is
    // the same as the tool: _attackDefenses() in js/app.js excludes a
    // cross-target entry only by isCrossTargetDefenseDisabled() (the covered
    // target's enable/disable lists and the operator rule), and by `disabled`
    // only for a CAP moved to the target. No batch laydown sets `disabled`.
    for (const d of laydown[oid]) {
      const c = dc[d.system]; if (!c || c.range_km <= 0) continue;
      const ov = c.threatRangeOverrides || {};
      const types = (CAPABILITY[d.system] || []).filter(tt => dist <= (ov[tt] ?? c.range_km));
      if (!types.length) continue;
      const op = d.operator || '';
      if (op !== 'United States' && op !== (t.country || '')) continue;   // default-disabled coverage
      cross.push({ id: d.id, system: d.system, quantity: d.quantity, notes: d.notes || '', operator: op,
        locationName: o.name, locationCountry: o.country || '',
        restrictToThreatTypes: types.length < (CAPABILITY[d.system] || []).length ? types : null, _dist: dist });
    }
  }
  cross.sort((a, b) => a._dist - b._dist);
  return [...own, ...cross];
}

/**
 * Reads the magazine left in each defense after one attack.
 * The two engines store engagements in different shapes: the legacy one per
 * threat type, the new one per platform (read through allEngagements()).
 *
 * @param {'old'|'new'} engine  which engine produced the results
 * @param {object} results  runSimulationCore() return value
 * @returns {Object<string, number>} defId → magazineRemaining (the last
 *   engagement of a defId wins, so it is the value after the attack)
 */
function extractMag(engine, results) {
  const state = {};
  const walk = engine === 'old'
    ? results.byThreatType.flatMap(g => g.engagements)
    : newEngine.allEngagements(results);
  for (const e of walk) state[e.defId] = e.magazineRemaining;
  return state;
}

// ── Seeded rng (same mulberry32 as js/prng.js) ────────────────────────────────
/**
 * Makes a seeded pseudo-random generator (mulberry32), the same algorithm as
 * js/prng.js, so a seed gives the same sequence as in the browser.
 *
 * @param {number} seed  any number; only its unsigned 32-bit value is used
 * @returns {function(): number} generator of values in [0, 1)
 */
function mulberry32(seed) {
  // >>> 0 keeps the state an unsigned 32-bit integer; the constants and
  // shifts are the published mulberry32 mix. Do not change them.
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 0x100000000; };
}

// ── One combination on one engine ─────────────────────────────────────────────
/**
 * Runs every attack of one attack file in order on one engine.
 * Magazines carry from attack to attack, as in the tool's attack queue.
 * The legacy engine reads Math.random, so it is replaced by rng for the
 * call and restored after; the new engine receives rng as an option.
 * Overrides are always empty.
 *
 * @param {'old'|'new'} engine  which engine to run
 * @param {Object<string, Array<object>>} laydown  output of ingestLaydown()
 * @param {{attacks: Array<object>}} attackFile  parsed attack file
 * @param {function(): number} rng  random source in [0, 1)
 * @returns {Array<{targetId: string, leakers: Object<string, number>, used: Object<string, number>}>}
 *   per attack: leakers per threat type and interceptors used per system
 */
function runCombo(engine, laydown, attackFile, rng) {
  let mag = {};
  const out = [];
  for (const atk of attackFile.attacks) {
    const manifest = atk.platforms.map(p => ({ platformId: p.platformId, count: parseInt(p.quantity, 10) }));
    const dc = engine === 'old' ? oldDC : newDC;
    const defs = defensesFor(laydown, atk.targetId, dc);
    let results;
    if (engine === 'old') {
      const saved = Math.random; Math.random = rng;
      try { results = oldEngine.runSimulationCore(manifest, defs, mag, {}, oldEngFns, oldPC, oldDC); }
      finally { Math.random = saved; }
    } else {
      results = newEngine.runSimulationCore(manifest, defs, mag, {}, { pkTable, doctrine, defenseCatalog: newDC, platformCatalog: newPC, models: ENGAGEMENT_MODELS, rng });
    }
    mag = { ...mag, ...extractMag(engine, results) };   // merge: defenses not engaged keep their old value
    const leakers = {}; for (const g of results.byThreatType) leakers[g.threatType] = g.finalCount;
    const used = {};
    const recs = engine === 'old' ? results.byThreatType.flatMap(g => g.engagements) : newEngine.allEngagements(results);
    for (const e of recs) used[e.systemId] = (used[e.systemId] || 0) + (e.interceptorsUsed || 0);
    out.push({ targetId: atk.targetId, leakers, used });
  }
  return out;
}

// ── Optional dump of one attack on both engines ───────────────────────────────
// --dump <laydownStem> <attackStem> <attackNumber>   prints every engagement row
const dumpIdx = args.indexOf('--dump');
if (dumpIdx >= 0) {
  const [ls, as_, num] = args.slice(dumpIdx + 1, dumpIdx + 4);
  const laydown    = ingestLaydown(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/batch/laydowns', ls + '.json'), 'utf8')));
  const attackFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/batch/attacks', as_ + '.json'), 'utf8'));
  const n = parseInt(num, 10) - 1;   // 0-based index of the attack to print
  // Attacks before n run silently, only to bring the magazines to their state at attack n.
  for (const engine of ['old', 'new']) {
    let mag = {};
    for (let i = 0; i <= n; i++) {
      const atk = attackFile.attacks[i];
      const manifest = atk.platforms.map(p => ({ platformId: p.platformId, count: parseInt(p.quantity, 10) }));
      const dc = engine === 'old' ? oldDC : newDC;
      const defs = defensesFor(laydown, atk.targetId, dc);
      let results;
      if (engine === 'old') { const saved = Math.random; Math.random = () => parseFloat(OLD_RNG);
        try { results = oldEngine.runSimulationCore(manifest, defs, mag, {}, oldEngFns, oldPC, oldDC); } finally { Math.random = saved; } }
      // Both engines run pinned at OLD_RNG (a constant).
      else results = newEngine.runSimulationCore(manifest, defs, mag, {}, { pkTable, doctrine, defenseCatalog: newDC, platformCatalog: newPC, models: ENGAGEMENT_MODELS, rng: () => parseFloat(OLD_RNG) });
      mag = { ...mag, ...extractMag(engine, results) };
      if (i !== n) continue;
      console.log(`\n=== ${engine.toUpperCase()} engine — attack ${num} on ${atk.targetId}: ${manifest.map(m => m.count + '× ' + m.platformId).join(', ')}`);
      console.log('    defenses: ' + defs.map(d => `${d.id}(${d.system} q${d.quantity}${d.restrictToThreatTypes ? ' only ' + d.restrictToThreatTypes.join('/') : ''})`).join(', '));
      // Legacy rows are per threat type, so they get the placeholder platform "(type)".
      const recs = engine === 'old' ? results.byThreatType.flatMap(g => g.engagements.map(e => ({ ...e, platformId: '(type)' }))) : newEngine.allEngagements(results);
      for (const e of recs) console.log(`    ${e.threatType.padEnd(14)} ${String(e.platformId).padEnd(12)} ${e.systemId.padEnd(12)} ${e.defId.padEnd(22)} in=${String(e.threatsIn).padStart(3)} P=${(e.pk ?? 0).toFixed(3)} s=${e.shotsPerEngagement} mag ${e.magazineAtStart}->${e.magazineRemaining} killed=${e.killed} ${e.note || ''}`);
      for (const g of results.byThreatType) console.log(`    >> ${g.threatType}: ${g.initialCount} in, ${g.finalCount} leak`);
    }
  }
  process.exit(0);
}

// ── Main: two stages ─────────────────────────────────────────────────────────
// Stage 1 (pinned): both engines deterministic at the medium tier — catches
//   logic errors; small differences come from per-platform rounding.
// Stage 2 (mean):   new engine once vs legacy mean over SEEDS random seeds —
//   catches gross drift from the legacy expectation. (runStage averages the
//   new engine over the same seeds, for its shot rolls.)
const laydownDir = path.join(ROOT, 'data/batch/laydowns');
const attackDir  = path.join(ROOT, 'data/batch/attacks');
const laydownFiles = fs.readdirSync(laydownDir).filter(f => f.toLowerCase().endsWith('.json')).sort();
const attackFiles  = fs.readdirSync(attackDir).filter(f => f.toLowerCase().endsWith('.json')).sort();

// systemId → largest shots-per-threat value in its Pk table row (one engagement's worth of rounds).
const maxShots = {};
for (const [sys, row] of Object.entries(pkTable.cells)) maxShots[sys] = Math.max(0, ...Object.values(row).map(c => c.shots || 0));

/**
 * Runs one stage over every laydown × attack combination and compares the
 * engines per attack: leakers per threat type, interceptors used per system.
 * Pinned: one run of each engine with rng fixed at OLD_RNG. Not pinned:
 * both engines run with mulberry32(0 … SEEDS-1) and their means are compared.
 *
 * @param {boolean} pinned  true for stage 1, false for stage 2
 * @param {number} tol  allowed absolute difference (interceptor tolerance is
 *   at least the system's largest shots per threat)
 * @returns {{checks: number, failures: number, fixedChecks: number, fixedFailures: number}}
 *   counts; fixed* count only fixed-Pk systems in the pinned stage, which
 *   must match within 0.5
 *
 * Prints one PASS/FAIL line per combination, with the values outside tolerance.
 */
function runStage(pinned, tol) {
  let checks = 0, failures = 0, fixedChecks = 0, fixedFailures = 0;
  const pinnedRng = () => parseFloat(OLD_RNG);
  for (const lf of laydownFiles) {
    const laydown = ingestLaydown(JSON.parse(fs.readFileSync(path.join(laydownDir, lf), 'utf8')));
    for (const af of attackFiles) {
      const attackFile = JSON.parse(fs.readFileSync(path.join(attackDir, af), 'utf8'));
      const label = `${lf.replace(/\.json$/, '')} × ${af.replace(/\.json$/, '')}`;

      const nSeeds = pinned ? 1 : SEEDS;
      // sums[i] accumulates attack i over all seeds; dividing by nSeeds gives the mean.
      const sums = [];
      for (let s = 0; s < nSeeds; s++) {
        const r = runCombo('old', laydown, attackFile, pinned ? pinnedRng : mulberry32(s));
        r.forEach((a, i) => {
          sums[i] = sums[i] || { targetId: a.targetId, leakers: {}, used: {} };
          for (const [k, v] of Object.entries(a.leakers)) sums[i].leakers[k] = (sums[i].leakers[k] || 0) + v;
          for (const [k, v] of Object.entries(a.used))    sums[i].used[k]    = (sums[i].used[k]    || 0) + v;
        });
      }
      const oldMean = sums.map(a => ({ targetId: a.targetId,
        leakers: Object.fromEntries(Object.entries(a.leakers).map(([k, v]) => [k, v / nSeeds])),
        used:    Object.fromEntries(Object.entries(a.used).map(([k, v]) => [k, v / nSeeds])) }));

      // New engine: pinned once, or averaged over the same seeds (its only
      // random element is a shot roll such as THAAD's).
      const nSums = [];
      for (let s = 0; s < nSeeds; s++) {
        const r = runCombo('new', laydown, attackFile, pinned ? pinnedRng : mulberry32(s));
        r.forEach((a, i) => {
          nSums[i] = nSums[i] || { targetId: a.targetId, leakers: {}, used: {} };
          for (const [k, v] of Object.entries(a.leakers)) nSums[i].leakers[k] = (nSums[i].leakers[k] || 0) + v;
          for (const [k, v] of Object.entries(a.used))    nSums[i].used[k]    = (nSums[i].used[k]    || 0) + v;
        });
      }
      const neu = nSums.map(a => ({ targetId: a.targetId,
        leakers: Object.fromEntries(Object.entries(a.leakers).map(([k, v]) => [k, v / nSeeds])),
        used:    Object.fromEntries(Object.entries(a.used).map(([k, v]) => [k, v / nSeeds])) }));

      // Compare attack by attack; a key missing on one side counts as 0.
      const problems = [];
      neu.forEach((a, i) => {
        const o = oldMean[i];
        for (const t of new Set([...Object.keys(a.leakers), ...Object.keys(o.leakers)])) {
          checks++;
          const d = (a.leakers[t] || 0) - (o.leakers[t] || 0);
          if (Math.abs(d) > tol) { failures++; problems.push(`attack ${i + 1} ${a.targetId} ${t}: leakers new ${(a.leakers[t] || 0).toFixed(2)} vs old ${(o.leakers[t] || 0).toFixed(2)}`); }
        }
        for (const sys of new Set([...Object.keys(a.used), ...Object.keys(o.used)])) {
          checks++;
          const d = (a.used[sys] || 0) - (o.used[sys] || 0);
          // Interceptor tolerance is at least one engagement's worth of rounds
          // for the system (a Phalanx burst is 150 rounds), so a late layer
          // that fires in some seeds and not others is judged in engagements.
          const sysTol = Math.max(tol, maxShots[sys] || 0);
          if (Math.abs(d) > sysTol) { failures++; problems.push(`attack ${i + 1} ${a.targetId} ${sys}: interceptors new ${(a.used[sys] || 0).toFixed(1)} vs old ${(o.used[sys] || 0).toFixed(2)}`); }
          if (pinned && FIXED.has(sys)) { fixedChecks++; if (Math.abs(d) > 0.5) fixedFailures++; }
        }
      });
      console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${label}${problems.length ? '\n      ' + problems.join('\n      ') : ''}`);
    }
  }
  return { checks, failures, fixedChecks, fixedFailures };
}

// Script body: run both stages, then exit 0 (all pass) or 1.
console.log(`\n[parity] stage 1 — both engines pinned to the medium tier, tolerance ±${TOL_PINNED}`);
const s1 = runStage(true, TOL_PINNED);
console.log(`[parity] stage 1: ${s1.checks} comparisons, ${s1.failures} outside ±${TOL_PINNED}; fixed-Pk systems ${s1.fixedChecks} compared, ${s1.fixedFailures} not exact`);

console.log(`\n[parity] stage 2 — both engines averaged over ${SEEDS} seeds (legacy: tier + shot rolls; new: shot rolls only), tolerance ±${TOL_MEAN}`);
const s2 = runStage(false, TOL_MEAN);
console.log(`[parity] stage 2: ${s2.checks} comparisons, ${s2.failures} outside ±${TOL_MEAN}`);

const ok = s1.failures === 0 && s1.fixedFailures === 0 && s2.failures === 0;
console.log(`\n[parity] ${ok ? 'PASS' : 'FAIL'} (old ref ${OLD_REF})`);
process.exit(ok ? 0 : 1);
