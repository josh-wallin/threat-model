/**
 * catalog.js
 * Runtime containers for defense systems and attack platforms.
 * All entries are populated at startup from data/defenses.json and
 * data/attacks.json by mergeLoadedData() in app.js — do not add
 * hardcoded entries here.
 *
 * Runs in the browser. Loaded by index.html (the tool) and by the four
 * builder pages (blue/, red/, pk/, doctrine/), after js/engine.js.
 *
 * Globals defined:
 *   DEFENSE_CATALOG     { systemId: entry } — filled by mergeLoadedData() in
 *                       js/app.js or loadCatalogs() in js/builder-common.js,
 *                       with buildDefenseCatalog() from js/engine.js
 *   PLATFORM_CATALOG    { platformId: entry } — filled the same way with
 *                       buildPlatformCatalog()
 *   TIER_COLORS         display colour for each tier (1–6)
 *   THREAT_TYPE_LABELS  display name for each threat type
 *   THREAT_TYPE_ICONS   icon text shown before a threat type label
 * The tier display names (TIER_LABELS) come from js/engine.js.
 *
 * The two catalogs are `const` objects: the loaders change their keys in
 * place and never replace the objects, so every script keeps a valid reference.
 * This file has no functions.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Defense System Catalog  (populated from data/defenses.json at runtime)
// ─────────────────────────────────────────────────────────────────────────────
// Keyed by system id (defenses.json `systems[].id`).
const DEFENSE_CATALOG = {};

// ─────────────────────────────────────────────────────────────────────────────
// Attack Platform Catalog  (populated from data/attacks.json at runtime)
// ─────────────────────────────────────────────────────────────────────────────

// Keyed by platform id (attacks.json `systems[].id`).
const PLATFORM_CATALOG = {};

// ─────────────────────────────────────────────────────────────────────────────
// UI helper constants
// ─────────────────────────────────────────────────────────────────────────────

// Tier number (1 = longest range, see inferTier() in js/engine.js) → CSS colour.
const TIER_COLORS = {
  1: '#5b8dd9',
  2: '#4fc3d4',
  3: '#4caf78',
  4: '#d4b84f',
  5: '#e07b39',
  6: '#d44f4f'
};

// Tier number → display name: TIER_LABELS is defined in js/engine.js (one
// copy for the engine and the pages), not here.

// Threat type → display name. Contains the six engine threat types (THREAT_TYPES
// in js/engine.js) and two more keys: ballistic_missile (display only) and
// hypersonic (no platform in attacks.json uses it; the engine does not process it).
const THREAT_TYPE_LABELS = {
  fpv:               'FPV Drone',
  drone:             'Drone / Loitering Munition',
  drone_jet:         'Jet-Powered Drone',
  cruise_missile:    'Cruise Missile',
  srbm:              'Short-Range Ballistic Missile (SRBM)',
  mrbm:              'Medium-Range Ballistic Missile (MRBM)',
  // Display-only collapsed label used when a system engages both srbm and mrbm
  ballistic_missile: 'Ballistic Missiles',
  hypersonic:        'Hypersonic Glide Vehicle'
};

// Threat type → icon text. All types use the same dot; the CSS class
// `threat-<type>` on the chip sets its colour.
const THREAT_TYPE_ICONS = {
  fpv:               '●',
  drone:             '●',
  drone_jet:         '●',
  cruise_missile:    '●',
  srbm:              '●',
  mrbm:              '●',
  ballistic_missile: '●',
  hypersonic:        '●'
};
