/**
 * red.js — Attack Builder (Red Team) page controller
 *
 * Five fixed columns, one per attack. Each column has a target select and
 * the same platform / salvo / Add row as the main tool's attack builder.
 * Exports an attacks JSON file that the tool's "Import Attacks" button
 * (and scripts/batch-sim.js) accept.
 *
 * State is held in memory and mirrored to localStorage under its own key so
 * an accidental reload doesn't lose work. Nothing here touches app.js state.
 *
 * Runs in the browser on red/index.html, after engine.js, catalog.js, ui.js
 * and builder-common.js. Start: initRed() on DOMContentLoaded.
 *   Reads:   data/targets.json, defenses.json, attacks.json, presets.json
 *            (through loadCatalogs()); an attacks JSON file (Import).
 *   Writes:  an attacks JSON file (Export) —
 *            { version: '1.0', name, attacks: [{ targetId,
 *              platforms: [{ platformId, type, quantity }] }] }.
 *   Storage: localStorage 'threatmodel_red_builder_v1' = { name, attacks }.
 *   DOM:     #attack-grid (five attack columns), #attacks-name, the header
 *            buttons, the hidden #import-attacks-input, and the ui.js modal
 *            and toast.
 *   Globals: attacks, attacksName; test hooks window._redState,
 *            _redBuildExport, _redApplyData, _redReady.
 */

const RED_STORAGE_KEY   = 'threatmodel_red_builder_v1';
const RED_DEFAULT_PREFIX = 'red_attacks';  // blank name → red_attacks_YYYY-MM-DD_HHMM
const ATTACK_SLOTS    = 5;                 // number of attack columns on the page

// Same ordering the main tool uses for its manifest rows. A threat type that
// is not listed (for example hypersonic) sorts last.
const RED_THREAT_ORDER = { mrbm: 0, srbm: 1, cruise_missile: 2, drone: 3, drone_jet: 4, fpv: 5 };

let attacks     = [];   // [{ targetId: string|null, manifest: [{ platformId, count }] }] × ATTACK_SLOTS
let attacksName = '';   // text of the "Attack set name" field

// ─────────────────────────────────────────────────────────────────────────────
// State helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A new empty attack column: no target, no platforms.
 *
 * @returns {{targetId: null, manifest: Array}} the empty attack
 */
function emptyAttack() { return { targetId: null, manifest: [] }; }

/**
 * Set `attacks` to ATTACK_SLOTS new empty attacks.
 *
 * Returns nothing. Replaces the global `attacks` array.
 */
function resetAttacks() {
  attacks = Array.from({ length: ATTACK_SLOTS }, emptyAttack);
}

/**
 * Save the draft (name and the five attacks) to localStorage.
 *
 * Returns nothing. Writes RED_STORAGE_KEY.
 */
function persistRed() {
  saveBuilderState(RED_STORAGE_KEY, { name: attacksName, attacks });
}

/**
 * Load the saved draft from localStorage into `attacks` and `attacksName`.
 * Unknown targets become empty; unknown platforms and counts below 1 are
 * dropped; counts are truncated to integers.
 *
 * Returns nothing. Always leaves ATTACK_SLOTS columns, empty when no draft.
 */
function restoreRed() {
  resetAttacks();
  const s = loadBuilderState(RED_STORAGE_KEY);
  if (!s) return;
  attacksName = typeof s.name === 'string' ? s.name : '';
  if (Array.isArray(s.attacks)) {
    for (let i = 0; i < ATTACK_SLOTS; i++) {
      const a = s.attacks[i];
      if (!a) continue;
      attacks[i] = {
        targetId: (a.targetId && getBuilderTarget(a.targetId)) ? a.targetId : null,
        // `count | 0` truncates to an integer (NaN → 0, then filtered out).
        manifest: Array.isArray(a.manifest)
          ? a.manifest.filter(m => m && PLATFORM_CATALOG[m.platformId] && (m.count | 0) > 0)
                      .map(m => ({ platformId: m.platformId, count: m.count | 0 }))
          : []
      };
    }
  }
}

/**
 * Whether an attack column can be exported: it has a target and at least
 * one platform.
 *
 * @param {{targetId: string|null, manifest: Array}} a  an attack column
 * @returns {boolean} true when complete
 */
function isComplete(a) { return !!a.targetId && a.manifest.length > 0; }

/**
 * The complete attack columns, in column order.
 *
 * @returns {object[]} complete attacks
 */
function completeAttacks() { return attacks.filter(isComplete); }

/**
 * Whether any column has a target or a platform (used to ask before a
 * replace or clear).
 *
 * @returns {boolean} true when the draft is not empty
 */
function hasAnyContent() { return attacks.some(a => a.targetId || a.manifest.length > 0); }

// ─────────────────────────────────────────────────────────────────────────────
// Rendering
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Draw all five attack columns.
 *
 * Returns nothing. Replaces the contents of #attack-grid.
 */
function renderColumns() {
  const grid = document.getElementById('attack-grid');
  grid.innerHTML = '';
  for (let i = 0; i < ATTACK_SLOTS; i++) grid.appendChild(buildColumn(i));
}

/**
 * Create one attack column ("Attack N"): Clear button, Target select,
 * Platform search box, Salvo field and Add button, and the attack manifest.
 * Wires every control of the column.
 *
 * @param {number} index  column index, 0 to ATTACK_SLOTS − 1
 * @returns {HTMLElement} the new <section id="attack-col-N">
 */
function buildColumn(index) {
  const col = document.createElement('section');
  col.className     = 'attack-col';
  col.id            = `attack-col-${index}`;
  col.dataset.index = String(index);
  col.innerHTML = `
    <div class="attack-col-head">
      <h2>Attack ${index + 1}</h2>
      <button type="button" class="btn btn-danger btn-sm rc-clear">Clear</button>
    </div>

    <div class="form-group">
      <label>Target</label>
      <select class="rc-target"></select>
    </div>

    <div class="attack-builder">
      <div class="form-group">
        <label>Platform</label>
        <div class="ta-wrap"><input type="text" class="rc-platform" placeholder="Type to search platforms…"></div>
      </div>
      <div class="red-add-row">
        <div class="form-group quantity-field">
          <label>Salvo</label>
          <input type="number" class="rc-qty" min="1" placeholder="Qty" disabled>
        </div>
        <div class="form-group">
          <label>&nbsp;</label>
          <button type="button" class="btn btn-primary rc-add">Add</button>
        </div>
      </div>
    </div>

    <div class="section-header">
      <h3>Attack Manifest</h3>
      <span class="badge rc-count">0 platforms</span>
    </div>
    <div class="attack-manifest rc-manifest"></div>`;

  const targetSel     = col.querySelector('.rc-target');
  const platformInput = col.querySelector('.rc-platform');
  const qtyInput      = col.querySelector('.rc-qty');

  fillTargetSelect(targetSel);
  targetSel.value = attacks[index].targetId || '';

  // Target select: store the target ('' → null) and save the draft.
  targetSel.addEventListener('change', () => {
    attacks[index].targetId = targetSel.value || null;
    persistRed();
    updateColumnState(index);
  });

  // Platform search box. Choosing a platform seeds Salvo with its first salvo
  // size (as updateSalvoSelect() does); Enter or a click then moves focus to
  // Salvo with the text selected, so the user keys the salvo in.
  const platformTA = attachTypeAhead(platformInput, {
    items:     platformTypeAheadItems(),
    emptyText: 'No matching platforms',
    onChange:  item => {
      const platform = item ? PLATFORM_CATALOG[item.id] : null;
      qtyInput.value    = platform ? (platform.salvo_sizes?.[0] ?? 1) : '';
      qtyInput.disabled = !platform;
    },
    onEnter: () => { qtyInput.focus(); qtyInput.select(); }
  });

  // Enter in Salvo adds the platform, then the row clears for the next one.
  // addFromRow(): the "Add" button and Enter in Salvo. Shows an error toast
  // when no platform is chosen or the salvo is empty, 0 or negative.
  const addFromRow = () => {
    const platformId = platformTA.value();
    const qty        = parseInt(qtyInput.value, 10) || 0;
    if (!platformId) { showToast('Please choose a platform.', true); platformTA.focus(); return; }
    if (qty < 1)     { showToast('Please enter a quantity.', true);  return; }
    addPlatform(index, platformId, qty);
    platformTA.clear();
    platformTA.focus();
  };
  col.querySelector('.rc-add').addEventListener('click', addFromRow);
  qtyInput.addEventListener('keydown', e => { if (e.key === 'Enter') addFromRow(); });

  col.querySelector('.rc-clear').addEventListener('click', () => clearColumn(index));

  renderManifest(index, col);
  updateColumnState(index, col);
  return col;
}

/**
 * Mark a column as complete (class `has-attack`) or not.
 *
 * @param {number} index  column index
 * @param {HTMLElement} [col]  the column element (default: looked up by id;
 *   pass it while the column is not yet in the document)
 * Returns nothing.
 */
function updateColumnState(index, col = document.getElementById(`attack-col-${index}`)) {
  if (!col) return;
  col.classList.toggle('has-attack', isComplete(attacks[index]));
}

/**
 * Same row markup as app.js renderAttackManifest(), scoped to one column.
 * Rows are sorted by threat type (RED_THREAT_ORDER); each has a ✕ button
 * that removes the platform. A Total row and the count badge show the sum.
 *
 * @param {number} index  column index
 * @param {HTMLElement} [col]  the column element (default: looked up by id)
 * Returns nothing. Redraws the column's manifest and updates its state.
 */
function renderManifest(index, col = document.getElementById(`attack-col-${index}`)) {
  if (!col) return;
  const container = col.querySelector('.rc-manifest');
  const badge     = col.querySelector('.rc-count');
  const manifest  = attacks[index].manifest;
  const total     = manifest.reduce((s, e) => s + e.count, 0);

  badge.textContent = `${total} platform${total !== 1 ? 's' : ''}`;

  if (manifest.length === 0) {
    container.innerHTML = '<p class="empty-state">No platforms added</p>';
    updateColumnState(index, col);
    return;
  }

  // Sort a copy: the stored order is the order the user added platforms.
  // Array sort is stable, so platforms of one type keep that order.
  const sorted = [...manifest].sort((a, b) => {
    const ta = PLATFORM_CATALOG[a.platformId]?.type ?? '';
    const tb = PLATFORM_CATALOG[b.platformId]?.type ?? '';
    return (RED_THREAT_ORDER[ta] ?? 99) - (RED_THREAT_ORDER[tb] ?? 99);
  });

  container.innerHTML = '';
  for (const entry of sorted) {
    const platform = PLATFORM_CATALOG[entry.platformId];
    if (!platform) continue;
    const row = document.createElement('div');
    row.className = `manifest-row threat-row-${platform.type}`;
    row.innerHTML = `
      <span class="manifest-dot threat-dot-${platform.type}"></span>
      <div class="manifest-name-col">
        <span class="manifest-name">${escapeHtml(platform.name)}</span>
        <span class="manifest-type-label">${escapeHtml(THREAT_TYPE_LABELS[platform.type] || platform.type)}</span>
      </div>
      <span class="manifest-count">Qty: ${entry.count}</span>
      <button type="button" class="btn-icon btn-remove-platform" title="Remove">✕</button>`;
    row.querySelector('.btn-remove-platform').addEventListener('click', () => {
      removePlatform(index, entry.platformId);
    });
    container.appendChild(row);
  }

  const totalRow = document.createElement('div');
  totalRow.className = 'manifest-total';
  totalRow.innerHTML = `<span>Total</span><span>${total} platforms</span>`;
  container.appendChild(totalRow);

  updateColumnState(index, col);
}

// ─────────────────────────────────────────────────────────────────────────────
// Manifest CRUD — mirrors addPlatformToManifest() / removePlatformFromManifest()
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add platforms to an attack. A platform already in the manifest gets the
 * count added to its row.
 *
 * @param {number} index       column index
 * @param {string} platformId  platform id
 * @param {number} count       number of platforms (ignored when < 1)
 * Returns nothing. Saves the draft and redraws the manifest.
 */
function addPlatform(index, platformId, count) {
  if (!platformId || count < 1 || !PLATFORM_CATALOG[platformId]) return;
  const manifest = attacks[index].manifest;
  const existing = manifest.find(e => e.platformId === platformId);
  if (existing) existing.count += count;
  else manifest.push({ platformId, count });
  persistRed();
  renderManifest(index);
}

/**
 * Remove a platform row from an attack (the row's ✕ button).
 *
 * @param {number} index       column index
 * @param {string} platformId  platform id
 * Returns nothing. Saves the draft and redraws the manifest.
 */
function removePlatform(index, platformId) {
  attacks[index].manifest = attacks[index].manifest.filter(e => e.platformId !== platformId);
  persistRed();
  renderManifest(index);
}

/**
 * A column's "Clear" button: after a confirm, remove the column's target and
 * platforms. Does nothing for an empty column.
 *
 * @param {number} index  column index
 * @returns {Promise<void>}
 * Returns nothing. Saves the draft and rebuilds the column.
 */
async function clearColumn(index) {
  const a = attacks[index];
  if (!a.targetId && a.manifest.length === 0) return;
  const ok = await showModal({
    title:   `Clear Attack ${index + 1}?`,
    message: 'Remove the target and all platforms from this attack?',
    buttons: [
      { label: 'Clear',  value: true,  style: 'danger'    },
      { label: 'Cancel', value: false, style: 'secondary' }
    ]
  });
  if (!ok) return;
  attacks[index] = emptyAttack();
  persistRed();
  const col = document.getElementById(`attack-col-${index}`);
  col.replaceWith(buildColumn(index));
}

/**
 * Header "Clear All" button: after a confirm, empty all five columns.
 *
 * @returns {Promise<void>}
 * Returns nothing. Saves the draft (the name stays) and redraws the columns.
 */
async function clearAllAttacks() {
  if (!hasAnyContent()) { showToast('Nothing to clear.'); return; }
  const ok = await showModal({
    title:   'Clear All?',
    message: 'Remove the target and platforms from all five attacks?',
    buttons: [
      { label: 'Clear',  value: true,  style: 'danger'    },
      { label: 'Cancel', value: false, style: 'secondary' }
    ]
  });
  if (!ok) return;
  resetAttacks();
  persistRed();
  renderColumns();
  showToast('All attacks cleared.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Import → builder state
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert an attacks-file object ({ attacks: [{ targetId, platforms }] })
 * into the five columns. Uses the same validation as importAttackQueue().
 * Returns warnings. Does NOT touch attacksName.
 * Valid attacks fill the columns in file order; skipped attacks leave no gap.
 * Repeated platforms in one attack are summed. Only the first ATTACK_SLOTS
 * valid attacks load. The caller saves and redraws.
 *
 * @param {object} data  the parsed attacks file
 * @returns {string[]} warnings for skipped attacks and platforms
 * @throws {Error} when `data.attacks` is missing or not an array
 */
function applyAttacksData(data) {
  if (!data || !Array.isArray(data.attacks)) {
    throw new Error('file must contain an "attacks" array');
  }
  const warnings = [];
  const next     = [];

  data.attacks.forEach((attack, ai) => {
    const num = ai + 1;
    if (!attack || !attack.targetId) { warnings.push(`Attack #${num}: missing "targetId" — skipped`); return; }
    if (!getBuilderTarget(attack.targetId)) { warnings.push(`Attack #${num}: unknown targetId "${attack.targetId}" — skipped`); return; }
    if (!Array.isArray(attack.platforms) || attack.platforms.length === 0) {
      warnings.push(`Attack #${num} (${attack.targetId}): "platforms" must be a non-empty array — skipped`); return;
    }
    const manifest = [];
    for (const p of attack.platforms) {
      if (!p || !p.platformId) { warnings.push(`Attack #${num}: platform entry missing "platformId" — skipped`); continue; }
      if (!PLATFORM_CATALOG[p.platformId]) { warnings.push(`Attack #${num}: unknown platformId "${p.platformId}" — skipped`); continue; }
      const qty = parseInt(p.quantity, 10);
      if (!Number.isInteger(qty) || qty < 1) { warnings.push(`Attack #${num}: invalid quantity for "${p.platformId}" — skipped`); continue; }
      const existing = manifest.find(e => e.platformId === p.platformId);
      if (existing) existing.count += qty;
      else manifest.push({ platformId: p.platformId, count: qty });
    }
    if (manifest.length === 0) { warnings.push(`Attack #${num}: no valid platforms — skipped`); return; }
    next.push({ targetId: attack.targetId, manifest });
  });

  if (next.length > ATTACK_SLOTS) {
    warnings.push(`File contains ${next.length} attacks; only the first ${ATTACK_SLOTS} were loaded`);
  }

  resetAttacks();
  next.slice(0, ATTACK_SLOTS).forEach((a, i) => { attacks[i] = a; });
  return warnings;
}

/**
 * "Import Attacks…" file choice: after a confirm (when the draft is not
 * empty), replace the five columns with the file. A non-empty `name` in the
 * file becomes the attack set name.
 *
 * @param {File} file  the chosen attacks JSON file
 * @returns {Promise<void>}
 * Returns nothing. Saves the draft, redraws the columns and shows a toast;
 * warnings go to the console.
 */
async function importAttacksFile(file) {
  if (hasAnyContent()) {
    const ok = await showModal({
      title:   'Import Attacks?',
      message: 'This will replace the attacks currently in this draft. Continue?',
      buttons: [
        { label: 'Continue', value: true,  style: 'danger'    },
        { label: 'Cancel',   value: false, style: 'secondary' }
      ]
    });
    if (!ok) return;
  }

  let data;
  try { data = await readJSONFile(file); }
  catch (err) { showToast('Import failed — ' + err.message, true); return; }

  let warnings;
  try { warnings = applyAttacksData(data); }
  catch (err) { showToast('Import failed — ' + err.message, true); return; }

  if (typeof data.name === 'string' && data.name.trim()) {
    attacksName = data.name.trim();
    document.getElementById('attacks-name').value = attacksName;
  }
  persistRed();
  renderColumns();

  const n = completeAttacks().length;
  let msg = `Attacks imported — ${n} attack${n !== 1 ? 's' : ''} loaded.`;
  if (warnings.length) {
    msg += ` ${warnings.length} warning${warnings.length !== 1 ? 's' : ''} (see console).`;
    console.warn('[red] importAttacksFile warnings:', warnings);
  }
  showToast(msg, warnings.length > 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the attacks file object in the shape importAttackQueue() expects.
 * Only complete columns (target + ≥1 platform) are included, in column order.
 * `type` is informational (the importer validates it against the catalog).
 *
 * @param {string} name  attack set name written to the file
 * @returns {{version: string, name: string, attacks: object[]}} the attacks file object
 */
function buildAttacksExport(name) {
  return {
    version: '1.0',
    name,
    attacks: completeAttacks().map(a => ({
      targetId:  a.targetId,
      platforms: a.manifest.map(m => ({
        platformId: m.platformId,
        type:       PLATFORM_CATALOG[m.platformId]?.type,
        quantity:   m.count
      }))
    }))
  };
}

/**
 * "⬇ Export Attacks" button: download the complete columns as an attacks
 * JSON file. A blank name field gives "red_attacks_YYYY-MM-DD_HHMM" as both
 * the name and the file name; a typed name is slugified for the file name.
 *
 * Returns nothing. Starts a download and shows a toast. The toast is an
 * error toast when no column is complete (no download) or when incomplete
 * columns were skipped.
 */
function exportAttacks() {
  const input = document.getElementById('attacks-name');
  const typed = (input.value || '').trim();
  const name  = typed || timestampedName(RED_DEFAULT_PREFIX);
  const complete = completeAttacks().length;
  if (complete === 0) {
    showToast('Each attack needs a target and at least one platform before exporting.', true);
    return;
  }
  // Columns with some content but no target or no platform: not exported.
  const partial = attacks.filter(a => !isComplete(a) && (a.targetId || a.manifest.length > 0)).length;

  const file = buildAttacksExport(name);
  // A typed name gets an "_attacks" suffix unless it already ends with one
  // ("Red Attacks" → red_attacks.json); the default name already says it.
  const slug = slugify(typed) || 'attacks';
  downloadJSON(typed ? `${/(^|_)attacks$/.test(slug) ? slug : slug + '_attacks'}.json` : `${name}.json`, file);

  let msg = `Exported "${name}" — ${complete} attack${complete !== 1 ? 's' : ''}.`;
  if (partial) msg += ` ${partial} incomplete column${partial !== 1 ? 's' : ''} skipped.`;
  showToast(msg, partial > 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Event wiring + bootstrap
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attach the page-level event handlers: the Attack set name field, the
 * header buttons, the hidden file input, and Escape to close an open modal.
 *
 * Returns nothing.
 */
function wireRedEvents() {
  const nameInput = document.getElementById('attacks-name');
  nameInput.addEventListener('input', () => {
    attacksName = nameInput.value;
    persistRed();
  });

  document.getElementById('btn-clear-all').addEventListener('click', clearAllAttacks);
  document.getElementById('btn-export-attacks').addEventListener('click', exportAttacks);

  document.getElementById('btn-import-attacks').addEventListener('click', () => {
    document.getElementById('import-attacks-input').click();
  });
  document.getElementById('import-attacks-input').addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) importAttacksFile(file);
    e.target.value = '';   // reset, so choosing the same file again fires `change`
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('modal-overlay').classList.contains('hidden')) {
      _resolveModal(false);
    }
  });
}

/**
 * Page start (DOMContentLoaded): load the catalogs, restore the saved draft,
 * draw the five columns and wire the events. Unlike the Blue page, a first
 * visit starts with empty columns.
 *
 * @returns {Promise<void>}
 * Returns nothing. Sets the window._red* test hooks last; _redReady = true
 * tells the tests the page is ready.
 */
async function initRed() {
  await loadCatalogs();
  restoreRed();
  document.getElementById('attacks-name').value = attacksName;
  renderColumns();
  wireRedEvents();

  // Automation hooks (used by the Playwright tests)
  window._redState       = () => ({ name: attacksName, attacks: JSON.parse(JSON.stringify(attacks)) });
  window._redBuildExport = buildAttacksExport;
  window._redApplyData   = applyAttacksData;
  window._redReady       = true;
}

document.addEventListener('DOMContentLoaded', initRed);
