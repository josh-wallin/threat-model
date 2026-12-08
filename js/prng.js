/**
 * prng.js — Seeded pseudo-random number generator (mulberry32)
 *
 * Replaces Math.random with a deterministic, seedable implementation so that
 * simulation results are reproducible across batch runs and browser sessions.
 * Must be loaded before any script that calls Math.random().
 *
 * Runs in the browser only (it writes to `window`). index.html loads it as its
 * first script. The builder pages (blue/, red/, pk/, doctrine/) do not load it.
 * The replacement is global: every script on the page, Leaflet included, then
 * draws from this one generator.
 *
 * Globals defined:
 *   FIXED_SEED, window.FIXED_SEED  the start seed (0)
 *   Math.random                    replaced by the mulberry32 generator
 *   window._setSeed(n)             sets the generator state
 *   window._getSeed()              returns the generator state
 *
 * window._setSeed(n) resets the generator to a known state — called by the
 * batch runner at the start of each batch to ensure consistent output.
 * js/app.js saves window._getSeed() to localStorage (key threatmodel_seed_v2)
 * and restores it with window._setSeed() on load, so a reload continues the
 * same sequence. scripts/batch-sim.js, scripts/verify-results.js and
 * scripts/e2e-check.js call window._setSeed() through the page.
 */

/** The seed the generator starts from on every page load. */
const FIXED_SEED = 0;
window.FIXED_SEED = FIXED_SEED;

/**
 * Installs the generator. The closure keeps the 32-bit state `s`, so only
 * the three functions below can read or change it.
 *
 * @param {number} seed  start state; converted to an unsigned 32-bit integer
 * Returns nothing. Replaces Math.random and defines window._setSeed and
 * window._getSeed.
 */
(function (seed) {
  let s = seed >>> 0;   // `>>> 0` makes an unsigned 32-bit integer

  /**
   * One mulberry32 step: advances the state and returns its output.
   *
   * @returns {number} uniform number in [0, 1)
   */
  Math.random = function () {
    // Add the mulberry32 increment (an odd 32-bit constant); keep 32 bits.
    s = (s + 0x6D2B79F5) >>> 0;
    // Mix the bits with xor-shifts and 32-bit multiplies (Math.imul).
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    // Divide the unsigned 32-bit result by 2^32 to get [0, 1).
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };

  /**
   * Sets the generator state. The next Math.random() call continues from it.
   *
   * @param {number} n  new state; converted to an unsigned 32-bit integer
   * Returns nothing. Changes the state of the shared generator.
   */
  window._setSeed = function (n) {
    s = (n >>> 0);
  };

  /**
   * Returns the current generator state (not the start seed). Passing it to
   * window._setSeed() later continues the sequence from this point.
   *
   * @returns {number} unsigned 32-bit state
   */
  window._getSeed = function () {
    return s;
  };

}(FIXED_SEED));
