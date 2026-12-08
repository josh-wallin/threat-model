/**
 * engagement-models.js — How a Pk-table cell becomes an engagement
 *
 * The Pk table gives, for one defense system against one attack platform,
 * a per-shot kill probability `pk` and a shot count `shots`. A system's
 * `engagement.model` in defenses.json names one of the four models below,
 * which turns those two numbers (plus the model's parameters and the number
 * of threats in the group) into what the engine's applyEngagement() needs:
 *
 *   P               probability that one engaged threat is killed
 *   shotsPerThreat  interceptors (or rounds) the magazine loses per threat
 *
 * Pass state. Caps (a laser's kills per pass, a gun's bursts per pass, a
 * patrol's threats at full Pk) apply to one THREAT TYPE in one simulation
 * run, not to each platform group. The engine gives every deployed battery a
 * fresh `pass` object at the start of each threat type and passes it to the
 * model for every platform of that type; the model reads it in
 * probability()/shotsPerThreat() and updates it in afterEngagement().
 *
 * Every model exposes:
 *   probability(ctx)        → P, deterministic (also used by the override re-walk)
 *   shotsPerThreat(ctx)     → magazine cost per threat, deterministic
 *   resolve(ctx)            → { P, shotsPerThreat, shotsTier }; may consume ctx.rng
 *   afterEngagement(ctx, r) → updates ctx.pass from an applyEngagement() result
 *   partialProbability(ctx, shotsLeft, engagedFull)
 *                           → P for ONE more threat engaged with only `shotsLeft` rounds
 *                             (the leftover that cannot afford a full engagement)
 *
 * ctx = { pkShot, shots, params, threatType, remaining, pass, rng }
 *   pkShot     cell pk after the tier multiplier (0..1)
 *   shots      cell shots
 *   params     the system's `engagement` block (model parameters)
 *   remaining  threats of this platform still inbound at this layer
 *   pass       per-battery, per-threat-type state object (may be empty)
 *   rng        () => number in [0,1)
 *
 * Optional model flags:
 *   usesMagazine   false = the model spends no interceptors (directed_energy).
 *                  The engine then ignores `used` overrides and records no cost.
 *   usesRemaining  true = P depends on ctx.remaining. The engine calls
 *                  resolve() again for each entry with the threats that entry
 *                  faces. These models must not draw random numbers in resolve().
 *
 * Random draws: only kinetic.resolve() calls ctx.rng (one draw, and only when
 * a shotRoll exists for the threat type). The engine draws the Pk tier before
 * resolve(), so the per-entry draw order is: tier (if any), then shot roll.
 *
 * Runs in the browser (global ENGAGEMENT_MODELS) and in Node via the shim
 * at the bottom. Nothing here touches shared state outside ctx.pass.
 * index.html loads it before js/engine.js. The builder pages do not load it.
 * Users: runSimulationCore() in js/engine.js; computeAdjustedResults() (models
 * by name) and buildEngagementRow() (usesMagazine) in js/app.js;
 * tests/setup.js and scripts/parity-check.js in Node.
 */

/** Model name (defenses.json `engagement.model`) → model object. */
const ENGAGEMENT_MODELS = {

  // ── kinetic ───────────────────────────────────────────────────────────────
  // Interceptors fired at each threat, independent per-shot kills.
  // Optional params.shotRoll[threatType] = { chance, shots } replaces the
  // shot count with `shots` when a roll lands at or below `chance`
  // (THAAD: 10 percent chance of 1.5 shots against MRBM).
  kinetic: {
    usesMagazine: true,
    /**
     * Probability that `shots` independent shots kill one threat.
     *
     * @param {object} ctx  uses ctx.pkShot (0..1) and ctx.shots (may be fractional)
     * @returns {number} P = 1 − (1 − pkShot)^shots; 1 when pkShot ≥ 1; 0 when shots ≤ 0
     */
    probability({ pkShot, shots }) {
      if (pkShot >= 1) return 1;
      if (shots <= 0)  return 0;
      return 1 - Math.pow(1 - pkShot, shots);
    },
    /**
     * Magazine cost per engaged threat.
     *
     * @param {object} ctx  uses ctx.shots
     * @returns {number} ctx.shots (fractional after a THAAD-style shot roll)
     */
    shotsPerThreat({ shots }) { return shots; },
    /**
     * Resolves P and cost for one entry, after an optional shot roll.
     *
     * @param {object} ctx  see the file header
     * @returns {{ P: number, shotsPerThreat: number, shotsTier: (string|null) }}
     *          shotsTier is 'elevated' or 'standard' after a roll, else null
     */
    resolve(ctx) {
      const roll = ctx.params?.shotRoll?.[ctx.threatType];
      let shots = ctx.shots, shotsTier = null;
      if (roll) {
        // One draw from the entry's stream. `<=` means u = chance counts as elevated.
        const elevated = ctx.rng() <= roll.chance;
        shots     = elevated ? roll.shots : ctx.shots;
        shotsTier = elevated ? 'elevated' : 'standard';
      }
      const c = { ...ctx, shots };
      return { P: this.probability(c), shotsPerThreat: this.shotsPerThreat(c), shotsTier };
    },
    /** No pass state: a kinetic system has no per-pass cap. Returns nothing. */
    afterEngagement() {},
    /**
     * Kill probability of one more threat engaged with only the leftover rounds.
     *
     * @param {object} ctx        see the file header
     * @param {number} shotsLeft  leftover rounds, fewer than one full engagement
     * @returns {number} 1 − (1 − pkShot)^shotsLeft
     */
    partialProbability(ctx, shotsLeft) { return this.probability({ ...ctx, shots: shotsLeft }); }
  },

  // ── directed_energy ───────────────────────────────────────────────────────
  // Lasers, microwave, jamming. No magazine. Optional params.killCapPerPass
  // limits the expected kills against one threat type in one run; kills
  // already made in this type pass (pass.kills) reduce what is left.
  directed_energy: {
    usesRemaining: true,      // P depends on the threats left; re-resolved per entry
    usesMagazine: false,
    /**
     * Probability that one threat is killed, scaled down so that the expected
     * kills (remaining × P) do not exceed the kills left under the cap.
     *
     * @param {object} ctx  uses pkShot, params.killCapPerPass, remaining, pass.kills
     * @returns {number} pkShot without a cap; else min(pkShot × remaining, capLeft) / remaining
     */
    probability({ pkShot, params, remaining, pass }) {
      const cap = params?.killCapPerPass;
      if (cap == null || remaining <= 0) return pkShot;
      const capLeft = Math.max(0, cap - (pass?.kills || 0));
      return Math.min(pkShot * remaining, capLeft) / remaining;
    },
    /** @returns {number} 0 — no magazine; applyEngagement() then engages every threat. */
    shotsPerThreat() { return 0; },
    /**
     * Resolves P for one entry. Draws no random numbers.
     *
     * @param {object} ctx  see the file header
     * @returns {{ P: number, shotsPerThreat: 0, shotsTier: null }}
     */
    resolve(ctx) {
      return { P: this.probability(ctx), shotsPerThreat: 0, shotsTier: null };
    },
    /**
     * Adds the kills of this engagement to the pass total, which reduces the
     * cap left for the next platform of the same threat type.
     *
     * @param {object} ctx     see the file header
     * @param {object} result  an applyEngagement() or forcedResult() result
     * Returns nothing. Changes ctx.pass.kills.
     */
    afterEngagement(ctx, result) {
      if (ctx.pass) ctx.pass.kills = (ctx.pass.kills || 0) + result.killed;
    },
    /** @returns {number} 0. Never called, because shotsPerThreat is 0. */
    partialProbability() { return 0; }   // no magazine, never called
  },

  // ── gun ───────────────────────────────────────────────────────────────────
  // Close-in gun (Phalanx). Fires up to params.burstsPerPass bursts against
  // one threat type in one run; each burst spends `shots` rounds and kills
  // its target with probability pk. Expressed per threat so that
  // applyEngagement() charges bursts × shots rounds for a full pass.
  gun: {
    usesRemaining: true,      // P depends on the threats left; re-resolved per entry
    usesMagazine: true,
    /**
     * Bursts left in this pass for this entry. Can be fractional after a
     * partial burst or an override that spends part of a burst.
     *
     * @param {object} ctx  uses params.burstsPerPass (default 1) and pass.bursts
     * @returns {number} max(0, burstsPerPass − bursts fired)
     */
    _burstsLeft({ params, pass }) {
      return Math.max(0, (params?.burstsPerPass ?? 1) - (pass?.bursts || 0));
    },
    /**
     * Kill probability per threat: the gun fires one burst at each of
     * min(burstsLeft, remaining) threats, spread over all remaining threats.
     *
     * @param {object} ctx  uses pkShot, remaining and the pass state
     * @returns {number} min(burstsLeft, remaining) × pkShot / remaining; 0 with no threats
     */
    probability(ctx) {
      if (ctx.remaining <= 0) return 0;
      return Math.min(this._burstsLeft(ctx), ctx.remaining) * ctx.pkShot / ctx.remaining;
    },
    /**
     * Rounds per threat, spread the same way as probability(), so that a full
     * pass costs min(burstsLeft, remaining) × shots rounds.
     *
     * @param {object} ctx  uses shots (rounds per burst), remaining and the pass state
     * @returns {number} min(burstsLeft, remaining) × shots / remaining; 0 with no threats
     */
    shotsPerThreat(ctx) {
      if (ctx.remaining <= 0) return 0;
      return Math.min(this._burstsLeft(ctx), ctx.remaining) * ctx.shots / ctx.remaining;
    },
    /**
     * Resolves P and cost for one entry. Draws no random numbers.
     *
     * @param {object} ctx  see the file header
     * @returns {{ P: number, shotsPerThreat: number, shotsTier: null }}
     */
    resolve(ctx) {
      return { P: this.probability(ctx), shotsPerThreat: this.shotsPerThreat(ctx), shotsTier: null };
    },
    /**
     * Counts the bursts fired: rounds used / rounds per burst (can be fractional).
     *
     * @param {object} ctx     see the file header
     * @param {object} result  uses result.interceptorsUsed (includes rounds from reserve)
     * Returns nothing. Changes ctx.pass.bursts.
     */
    afterEngagement(ctx, result) {
      if (!ctx.pass || !(ctx.shots > 0)) return;
      ctx.pass.bursts = (ctx.pass.bursts || 0) + result.interceptorsUsed / ctx.shots;
    },
    // A short burst: kill probability scales with the fraction of a full burst.
    /**
     * @param {object} ctx        see the file header
     * @param {number} shotsLeft  leftover rounds
     * @returns {number} pkShot × min(1, shotsLeft / shots); 0 when shots ≤ 0
     */
    partialProbability(ctx, shotsLeft) {
      return ctx.shots > 0 ? ctx.pkShot * Math.min(1, shotsLeft / ctx.shots) : 0;
    }
  },

  // ── patrol ────────────────────────────────────────────────────────────────
  // Combat air patrol. The first params.cap threats of a type in one run are
  // engaged at the cell pk; threats beyond the cap at params.pLow. Both are
  // per shot. Threats already engaged in this type pass (pass.engaged) count
  // toward the cap. The two bands are folded into one effective P.
  patrol: {
    usesRemaining: true,      // P depends on the threats left; re-resolved per entry
    usesMagazine: true,
    /**
     * Average kill probability over the remaining threats: the first capLeft
     * threats at the full-Pk band, the rest at the pLow band.
     *
     * @param {object} ctx  uses pkShot, shots, params.cap (default no cap),
     *                      params.pLow (default 0), remaining, pass.engaged
     * @returns {number} (nHigh × pHigh + nTail × pTail) / remaining; 0 with no
     *                   threats or no shots
     */
    probability({ pkShot, shots, params, remaining, pass }) {
      if (remaining <= 0 || shots <= 0) return 0;
      const cap     = params?.cap  ?? Infinity;
      const pLow    = params?.pLow ?? 0;
      const capLeft = Math.max(0, cap - (pass?.engaged || 0));
      // Per-threat P of each band, as in the kinetic model.
      const pHigh   = pkShot >= 1 ? 1 : 1 - Math.pow(1 - pkShot, shots);
      const pTail   = pLow   >= 1 ? 1 : 1 - Math.pow(1 - pLow,   shots);
      const nHigh   = Math.min(remaining, capLeft);
      const nTail   = remaining - nHigh;
      return (nHigh * pHigh + nTail * pTail) / remaining;
    },
    /** @returns {number} ctx.shots — the same cost per threat in both bands. */
    shotsPerThreat({ shots }) { return shots; },
    /**
     * Resolves P and cost for one entry. Draws no random numbers.
     *
     * @param {object} ctx  see the file header
     * @returns {{ P: number, shotsPerThreat: number, shotsTier: null }}
     */
    resolve(ctx) {
      return { P: this.probability(ctx), shotsPerThreat: this.shotsPerThreat(ctx), shotsTier: null };
    },
    /**
     * Counts the threats engaged toward the cap (a partial engagement counts as one).
     *
     * @param {object} ctx     see the file header
     * @param {object} result  uses result.engaged
     * Returns nothing. Changes ctx.pass.engaged.
     */
    afterEngagement(ctx, result) {
      if (ctx.pass) ctx.pass.engaged = (ctx.pass.engaged || 0) + result.engaged;
    },
    // The extra threat falls in the full-Pk band or the pLow band depending on
    // how many threats this pass has engaged so far.
    /**
     * @param {object} ctx          see the file header
     * @param {number} shotsLeft    leftover rounds
     * @param {number} engagedFull  threats engaged in full by this entry in this engagement
     * @returns {number} 1 − (1 − p)^shotsLeft, with p = pkShot below the cap, else pLow
     */
    partialProbability(ctx, shotsLeft, engagedFull) {
      const cap  = ctx.params?.cap ?? Infinity;
      const done = (ctx.pass?.engaged || 0) + engagedFull;
      const p    = done < cap ? ctx.pkShot : (ctx.params?.pLow ?? 0);
      return p >= 1 ? 1 : 1 - Math.pow(1 - p, shotsLeft);
    }
  }
};

// Node.js export shim — a no-op in the browser. Node callers load the file
// with a `module` object (see tests/setup.js), so `module.exports` is set there.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ENGAGEMENT_MODELS };
}
