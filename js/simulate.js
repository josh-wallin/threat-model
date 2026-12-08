/**
 * simulate.js — Browser wrapper for the simulation engine
 *
 * Provides the runSimulation() interface consumed throughout app.js,
 * delegating to runSimulationCore() in engine.js with the browser's global
 * catalogs and the active engagement configuration (Pk table + doctrine)
 * that app.js keeps in activePkTable / activeDoctrine.
 *
 * All simulation logic lives in js/engine.js and js/engagement-models.js.
 *
 * Runs in the browser only. index.html loads it after engagement-models.js,
 * engine.js and catalog.js. The builder pages do not load it.
 *
 * Globals used: activePkTable and activeDoctrine (js/app.js),
 * DEFENSE_CATALOG and PLATFORM_CATALOG (js/catalog.js), ENGAGEMENT_MODELS
 * (js/engagement-models.js), runSimulationCore() (js/engine.js). These are
 * read at call time, so app.js may load or replace them after this file.
 * Globals defined: engineConfig(), runSimulation().
 */

/**
 * Builds the base engine config from the active Pk table, active doctrine,
 * global catalogs and engagement models.
 * It sets no `rng`, so the engine uses Math.random (seeded by js/prng.js).
 *
 * @returns {{ pkTable, doctrine, defenseCatalog, platformCatalog, models }}
 */
function engineConfig() {
  return {
    pkTable:         activePkTable,
    doctrine:        activeDoctrine,
    defenseCatalog:  DEFENSE_CATALOG,
    platformCatalog: PLATFORM_CATALOG,
    models:          ENGAGEMENT_MODELS
  };
}

/**
 * Run a full layered-defence simulation using the browser's global catalogs.
 *
 * @param {Array}  attackManifest         [{platformId, count}]
 * @param {Array}  defenses               defense entries
 * @param {Object} [initialMagState={}]   { defId: remainingCount }; a missing key = full magazine
 * @param {Object} [excluded={}]          { threatType: [defId] } or { threatType: { platformId|'*': [defId] } }
 * @param {Object} [extra={}]             extra engine config, merged over engineConfig(), so a key
 *                                        here wins. js/app.js passes draws, overrides, attrition,
 *                                        reserves, and doctrine (an attack's own doctrine, for
 *                                        "Engage outside doctrine"). See runSimulationCore.
 * @returns {{ totalIn, totalOut, totalAdded, totalAttrited, initialThreats, finalThreats, byThreatType }}
 *          the result of runSimulationCore()
 * @throws {Error} when no Pk table or doctrine is loaded
 */
function runSimulation(attackManifest, defenses, initialMagState = {}, excluded = {}, extra = {}) {
  if (!activePkTable || !activeDoctrine) {
    throw new Error('No Pk table or doctrine is loaded.');
  }
  return runSimulationCore(attackManifest, defenses, initialMagState, excluded, { ...engineConfig(), ...extra });
}
