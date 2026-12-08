/**
 * pk.js — Pk Table Builder page controller
 *
 * Shows one matrix: attack platforms as rows (grouped by threat type in the
 * default doctrine's processing order), defense systems as columns (grouped
 * by tier). Every cell holds the per-shot probability of kill `pk` and the
 * `shots` fired per threat for that system × platform pairing. The page
 * starts from data/pk-table.json, lets the user edit cells and the three
 * tier multipliers, and exports a file that the tool's "Import Pk Table"
 * button accepts.
 *
 * Cell semantics (see data/schemas/pk-table.schema.json):
 *   pk = 0            the system cannot engage that platform
 *   shots             interceptors per threat (kinetic, patrol), rounds per
 *                     burst (gun), ignored for directed-energy systems
 *
 * State is held in memory and mirrored to localStorage under its own key so
 * an accidental reload doesn't lose work. Nothing here touches app.js state.
 *
 * Runs on: pk/index.html (the Pk Builder page). Load order on that page:
 *   engine.js → catalog.js → ui.js → builder-common.js → pk.js
 *
 * Inputs:
 *   - data/defenses.json and data/attacks.json, read by loadCatalogs()
 *     (builder-common.js). They fill DEFENSE_CATALOG (the columns) and
 *     PLATFORM_CATALOG (the rows).
 *   - data/pk-table.json: the shipped default Pk table.
 *   - data/doctrine.json: the default doctrine. The page uses it only to sort
 *     the rows by threat type and to shade the pairings that it does not use.
 *   - A Pk table file that the user selects with "Import Pk Table…".
 *   - localStorage key 'threatmodel_pk_builder_v1': the saved draft
 *     { name, table }. The main tool never reads this key.
 * Outputs:
 *   - A downloaded file "<slug>_pk_table.json" ("⬇ Export Pk Table").
 *   - The saved draft in localStorage, written after every edit.
 * DOM areas: the name field (#pk-name), the header buttons, the tier inputs
 *   (#tier-low, #tier-medium, #tier-high), the matrix (#pk-table-wrap), the
 *   summary badge (#pk-summary), the hidden file input (#import-pk-input) and
 *   the shared modal (#modal-overlay).
 * Globals used: DEFENSE_CATALOG, PLATFORM_CATALOG, THREAT_TYPE_LABELS,
 *   TIER_COLORS, TIER_LABELS (catalog.js); THREAT_TYPES, normalizePkTable,
 *   normalizeDoctrine (engine.js); showModal, _resolveModal, showToast (ui.js);
 *   loadCatalogs, systemShortLabel, saveBuilderState, loadBuilderState,
 *   readJSONFile, downloadJSON, slugify, escapeHtml (builder-common.js).
 * Globals defined: pkTable, pkName, doctrineForShading, and the automation
 *   hooks window._pkState, window._pkBuildExport, window._pkApplyData and
 *   window._pkReady (used by scripts/e2e-check.js).
 */

const PK_STORAGE_KEY_BUILDER = 'threatmodel_pk_builder_v1';
const PK_DEFAULT_NAME        = 'Custom Pk Table';   // used when the name field is left blank

let pkTable  = null;   // { version, name, tiers:{low,medium,high}, cells:{ [systemId]: { [platformId]: {pk, shots} } } }
let pkName   = '';
let doctrineForShading = null;   // normalized default doctrine, used only to shade unused pairings

// ─────────────────────────────────────────────────────────────────────────────
// State helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Saves the current draft (name and table) to localStorage.
 *
 * Returns nothing. Writes the key PK_STORAGE_KEY_BUILDER. A storage error is
 * ignored (saveBuilderState catches it).
 */
function persistPk() {
  saveBuilderState(PK_STORAGE_KEY_BUILDER, { name: pkName, table: pkTable });
}

/**
 * Loads the saved draft from localStorage into pkName and pkTable.
 * The table is normalized against the current catalogs, so a system or
 * platform that left the catalog is dropped and a new one gets pk 0.
 * Normalization warnings go to the console.
 *
 * @returns {boolean} true if a saved draft existed, false if not
 */
function restorePk() {
  const s = loadBuilderState(PK_STORAGE_KEY_BUILDER);
  if (!s || !s.table || typeof s.table !== 'object') return false;
  pkName  = typeof s.name === 'string' ? s.name : '';
  const { table, warnings } = normalizePkTable(s.table, DEFENSE_CATALOG, PLATFORM_CATALOG);
  pkTable = table;
  if (warnings.length) console.warn('[pk] restorePk warnings:', warnings);
  return true;
}

/**
 * Gives the defense systems in column order: tier ascending, then name.
 * renderAll() relies on this order to group the columns by tier.
 *
 * @returns {object[]} DEFENSE_CATALOG entries
 */
function systemColumns() {
  return Object.values(DEFENSE_CATALOG).sort((a, b) => (a.tier - b.tier) || a.name.localeCompare(b.name));
}

/**
 * Gives the attack platforms in row order: grouped by threat type in the
 * default doctrine's processing order, then in catalog order.
 * If the doctrine did not load, the order of THREAT_TYPES is used.
 *
 * @returns {object[]} copies of PLATFORM_CATALOG entries, each with an added
 *   `_i` (its index in the catalog)
 */
function platformRows() {
  const order = doctrineForShading?.typeOrder?.length ? doctrineForShading.typeOrder : THREAT_TYPES;
  const rank  = Object.fromEntries(order.map((t, i) => [t, i]));
  // A type that is not in the order sorts last (rank 99). `_i` keeps the
  // catalog order inside one type.
  return Object.values(PLATFORM_CATALOG)
    .map((p, i) => ({ ...p, _i: i }))
    .sort((a, b) => ((rank[a.type] ?? 99) - (rank[b.type] ?? 99)) || (a._i - b._i));
}

/**
 * Gives the draft cell for one system × platform pairing.
 *
 * @param {string} systemId    DEFENSE_CATALOG id
 * @param {string} platformId  PLATFORM_CATALOG id
 * @returns {{pk:number, shots:number}} the stored cell, or a new
 *   { pk: 0, shots: 0 } if the cell is missing
 */
function cellOf(systemId, platformId) {
  return pkTable.cells[systemId]?.[platformId] || { pk: 0, shots: 0 };
}

/**
 * Changes fields of one draft cell. Creates the system's row if it is missing.
 *
 * @param {string} systemId    DEFENSE_CATALOG id
 * @param {string} platformId  PLATFORM_CATALOG id
 * @param {{pk?:number, shots?:number}} patch  fields to replace
 *
 * Returns nothing. Mutates pkTable.cells. The caller saves and re-renders.
 */
function setCell(systemId, platformId, patch) {
  const row = pkTable.cells[systemId] || (pkTable.cells[systemId] = {});
  row[platformId] = { ...cellOf(systemId, platformId), ...patch };
}

/**
 * Tells if the default doctrine uses this pairing: the system is in the
 * doctrine's engage list for the platform's threat type.
 * The page uses the result only to shade cells.
 *
 * @param {string} systemId  DEFENSE_CATALOG id
 * @param {object} platform  PLATFORM_CATALOG entry (needs `type`)
 * @returns {boolean} true if the doctrine uses the pairing, or if the
 *   doctrine did not load
 */
function pairingUsed(systemId, platform) {
  if (!doctrineForShading) return true;
  return (doctrineForShading.engage?.[platform.type] || []).includes(systemId);
}

/**
 * Counts the cells in the draft, and the cells with pk > 0 (the system can
 * engage the platform).
 *
 * @returns {{n:number, total:number}} n = cells with pk > 0, total = all cells
 */
function countEngageable() {
  let n = 0, total = 0;
  for (const row of Object.values(pkTable.cells)) for (const c of Object.values(row)) { total++; if (c.pk > 0) n++; }
  return { n, total };
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendering
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Builds the full matrix from pkTable and puts it in #pk-table-wrap.
 * Header: one row of tier groups and one row of systems. Body: one group row
 * per threat type, then one row per platform with one editable cell per system.
 *
 * Returns nothing. Replaces the content of #pk-table-wrap and updates the
 * summary badge.
 */
function renderAll() {
  const wrap = document.getElementById('pk-table-wrap');
  const systems   = systemColumns();
  const platforms = platformRows();

  const table = document.createElement('table');
  table.className = 'pk-table';

  // ── Header: tier group row + system row ──────────────────────────────────
  const thead = document.createElement('thead');
  const tierRow = document.createElement('tr');
  tierRow.className = 'pk-tier-row';
  tierRow.innerHTML = '<th class="pk-corner" rowspan="2">Platform</th>';
  // systemColumns() sorts by tier, so the systems of one tier are adjacent.
  // Each run of equal tiers becomes one header cell that spans the run.
  let i = 0;
  while (i < systems.length) {
    const tier = systems[i].tier;
    let span = 0;
    while (i + span < systems.length && systems[i + span].tier === tier) span++;
    const th = document.createElement('th');
    th.className = 'pk-tier-head';
    th.colSpan = span;
    th.style.setProperty('--tier-color', TIER_COLORS[tier] || '#888');
    th.textContent = `${TIER_LABELS[tier] || 'Tier ' + tier}`;
    tierRow.appendChild(th);
    i += span;
  }
  thead.appendChild(tierRow);

  const sysRow = document.createElement('tr');
  sysRow.className = 'pk-sys-row';
  for (const sys of systems) {
    const th = document.createElement('th');
    th.className = 'pk-sys-head';
    th.style.setProperty('--tier-color', TIER_COLORS[sys.tier] || '#888');
    th.title = `${sys.name} — model: ${sys.engagement?.model || 'kinetic'}`;
    th.innerHTML = `<span class="pk-sys-name">${escapeHtml(systemShortLabel(sys))}</span><span class="pk-sys-model">${escapeHtml(sys.engagement?.model || 'kinetic')}</span>`;
    sysRow.appendChild(th);
  }
  thead.appendChild(sysRow);
  table.appendChild(thead);

  // ── Body: one group row per threat type, one row per platform ────────────
  const tbody = document.createElement('tbody');
  let lastType = null;
  for (const plat of platforms) {
    if (plat.type !== lastType) {
      const gr = document.createElement('tr');
      gr.className = `pk-group-row threat-row-${plat.type}`;
      // The group row spans the platform column plus every system column.
      gr.innerHTML = `<th colspan="${systems.length + 1}">${escapeHtml(THREAT_TYPE_LABELS[plat.type] || plat.type)}</th>`;
      tbody.appendChild(gr);
      lastType = plat.type;
    }
    const tr = document.createElement('tr');
    tr.className = 'pk-row';
    tr.dataset.platform = plat.id;
    const rowHead = document.createElement('th');
    rowHead.className = 'pk-row-head';
    rowHead.innerHTML = `<span class="pk-plat-name">${escapeHtml(plat.name)}</span>`;
    tr.appendChild(rowHead);
    for (const sys of systems) tr.appendChild(buildCell(sys, plat));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  wrap.innerHTML = '';
  wrap.appendChild(table);
  updateSummary();
}

/**
 * Builds one editable cell: a pk input above a shots input, with its event
 * handlers. For a directed-energy system the shots input is disabled and the
 * stored shots value is always 0.
 * Keys: Enter commits the value and moves to the same input one row down;
 * Escape restores the stored value. Focus selects the input text.
 *
 * @param {object} sys   DEFENSE_CATALOG entry (the column)
 * @param {object} plat  PLATFORM_CATALOG entry (the row)
 * @returns {HTMLTableCellElement} the new <td>
 */
function buildCell(sys, plat) {
  const td   = document.createElement('td');
  const cell = cellOf(sys.id, plat.id);
  const isDE = (sys.engagement?.model || 'kinetic') === 'directed_energy';
  td.className = 'pk-cell';
  td.dataset.system = sys.id;
  td.dataset.platform = plat.id;
  td.innerHTML = `
    <input type="number" class="pk-in" min="0" max="1" step="0.01" value="${cell.pk}" title="${escapeHtml(sys.name)} vs ${escapeHtml(plat.name)}: per-shot pk" aria-label="pk">
    <input type="number" class="shots-in" min="0" step="0.5" value="${cell.shots}" title="${isDE ? 'Directed energy: no interceptors' : 'shots per threat'}" aria-label="shots" ${isDE ? 'disabled' : ''}>`;
  applyCellClasses(td, sys, plat, cell);

  const pkIn    = td.querySelector('.pk-in');
  const shotsIn = td.querySelector('.shots-in');

  // Reads both inputs, cleans the values, writes them to the draft and saves.
  // Runs on the 'change' event of either input and on Enter.
  const commit = () => {
    let pk = parseFloat(pkIn.value);
    let shots = isDE ? 0 : parseFloat(shotsIn.value);
    if (!Number.isFinite(pk)) pk = 0;
    if (!Number.isFinite(shots)) shots = 0;
    // pk: rounded to 4 decimals, clamped to [0, 1].
    // shots: rounded to 2 decimals (half shots are allowed), at least 0.
    pk    = Math.min(1, Math.max(0, Math.round(pk * 10000) / 10000));
    shots = Math.max(0, Math.round(shots * 100) / 100);
    pkIn.value = pk; if (!isDE) shotsIn.value = shots;
    setCell(sys.id, plat.id, { pk, shots });
    applyCellClasses(td, sys, plat, { pk, shots });
    persistPk();
    updateSummary();
  };
  pkIn.addEventListener('change', commit);
  shotsIn.addEventListener('change', commit);
  // Enter commits and moves down a row in the same column; Escape reverts.
  for (const input of [pkIn, shotsIn]) {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  { e.preventDefault(); commit(); focusNeighbour(td, input.classList.contains('pk-in') ? '.pk-in' : '.shots-in', 1); }
      if (e.key === 'Escape') { const c = cellOf(sys.id, plat.id); pkIn.value = c.pk; shotsIn.value = c.shots; input.blur(); }
    });
    input.addEventListener('focus', () => input.select());
  }
  return td;
}

/**
 * Sets the shading classes of one cell: 'pk-zero' when pk is not above 0
 * (cannot engage), and 'pk-unused' when the default doctrine does not use
 * the pairing.
 *
 * @param {HTMLTableCellElement} td  the cell
 * @param {object} sys   DEFENSE_CATALOG entry
 * @param {object} plat  PLATFORM_CATALOG entry
 * @param {{pk:number, shots:number}} cell  the values to show
 *
 * Returns nothing. Changes only the classes of `td`.
 */
function applyCellClasses(td, sys, plat, cell) {
  td.classList.toggle('pk-zero',   !(cell.pk > 0));
  td.classList.toggle('pk-unused', !pairingUsed(sys.id, plat));
}

/**
 * Moves focus to the same input (pk or shots) in the same column, `delta`
 * platform rows away. Threat-type group rows are skipped. Does nothing at the
 * first or last row.
 *
 * @param {HTMLTableCellElement} td  the cell that has focus now
 * @param {string} selector  '.pk-in' or '.shots-in'
 * @param {number} delta     +1 for the next row down, -1 for the row up
 *
 * Returns nothing.
 */
function focusNeighbour(td, selector, delta) {
  const tr   = td.parentElement;
  const idx  = [...tr.children].indexOf(td);   // column index; the row header is index 0
  let next = tr;
  // Step row by row until a platform row ('pk-row'), so group rows are skipped.
  do { next = delta > 0 ? next.nextElementSibling : next.previousElementSibling; }
  while (next && !next.classList.contains('pk-row'));
  next?.children[idx]?.querySelector(selector)?.focus();
}

/**
 * Writes "N of M pairings engage" to the summary badge.
 *
 * Returns nothing. Updates #pk-summary.
 */
function updateSummary() {
  const { n, total } = countEngageable();
  document.getElementById('pk-summary').textContent = `${n} of ${total} pairings engage`;
}

/**
 * Copies the three tier multipliers from pkTable into the tier inputs.
 *
 * Returns nothing. Updates #tier-low, #tier-medium and #tier-high.
 */
function renderTiers() {
  document.getElementById('tier-low').value    = pkTable.tiers.low;
  document.getElementById('tier-medium').value = pkTable.tiers.medium;
  document.getElementById('tier-high').value   = pkTable.tiers.high;
}

// ─────────────────────────────────────────────────────────────────────────────
// Import / defaults / clear
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Adopt a Pk-table file object. Unknown ids are dropped and missing cells
 * become pk 0 (normalizePkTable). Returns the warnings. Does NOT touch pkName.
 * Replaces pkTable. Does not save and does not re-render: the caller does that.
 *
 * @param {object} data  parsed Pk table file { version, name, tiers, cells }
 * @returns {string[]} normalization warnings
 * @throws {Error} if `data.cells` is missing or is not a plain object
 */
function applyPkData(data) {
  if (!data || typeof data.cells !== 'object' || Array.isArray(data.cells)) {
    throw new Error('file must contain a "cells" object');
  }
  const { table, warnings } = normalizePkTable(data, DEFENSE_CATALOG, PLATFORM_CATALOG);
  pkTable = table;
  return warnings;
}

/**
 * Asks the user to confirm before the draft is replaced. Does not ask when
 * no cell has pk > 0 and every tier multiplier is 1 (nothing to lose).
 * The name is not checked: Load Default Table keeps it, and Import changes
 * it only when the file has a name.
 *
 * @param {string} actionLabel  action name for the modal title, e.g. 'Import Pk Table'
 * @returns {Promise<boolean>} true to continue, false if the user cancels
 */
async function confirmReplaceIfNeeded(actionLabel) {
  const { n } = countEngageable();
  const tiersChanged = Object.values(pkTable.tiers).some(v => v !== 1);
  if (n === 0 && !tiersChanged) return true;
  return showModal({
    title:   `${actionLabel}?`,
    message: `This will replace every cell and the tier multipliers in the current draft (${n} engageable pairings). Continue?`,
    buttons: [
      { label: 'Continue', value: true,  style: 'danger'    },
      { label: 'Cancel',   value: false, style: 'secondary' }
    ]
  });
}

/**
 * Fetch data/pk-table.json into the draft. Returns warnings, or null on failure.
 * On failure it shows an error toast and the draft does not change.
 * Does not save, does not re-render and does not change pkName.
 *
 * @returns {Promise<string[]|null>} normalization warnings, or null on failure
 */
async function fetchDefaultsIntoDraft() {
  let data;
  try { data = await fetch('data/pk-table.json').then(r => r.json()); }
  catch (err) { showToast('Could not load data/pk-table.json: ' + err.message, true); return null; }
  try { return applyPkData(data); }
  catch (err) { showToast('Load failed — ' + err.message, true); return null; }
}

/**
 * Click handler of "Load Default Table": replaces the draft with
 * data/pk-table.json after a confirmation.
 *
 * Returns nothing (Promise<void>). Saves the draft, re-renders the tier
 * inputs and the matrix, and shows a toast. The table name does not change.
 */
async function loadDefaultTable() {
  if (!await confirmReplaceIfNeeded('Load Default Table')) return;
  const warnings = await fetchDefaultsIntoDraft();
  if (warnings === null) return;
  persistPk();
  renderTiers();
  renderAll();
  finishPkToast('Default Pk table loaded', warnings, '[pk] loadDefaultTable');
}

/**
 * Replaces the draft with a Pk table file that the user selected with
 * "Import Pk Table…". Asks for confirmation first.
 *
 * @param {File} file  the selected .json file
 *
 * Returns nothing (Promise<void>). On success it saves the draft, re-renders
 * and shows a toast. If the file has a non-empty `name`, that name replaces
 * the table name. On a read or format error it shows an error toast and the
 * draft does not change.
 */
async function importPkFile(file) {
  if (!await confirmReplaceIfNeeded('Import Pk Table')) return;
  let data;
  try { data = await readJSONFile(file); }
  catch (err) { showToast('Import failed — ' + err.message, true); return; }
  let warnings;
  try { warnings = applyPkData(data); }
  catch (err) { showToast('Import failed — ' + err.message, true); return; }
  if (typeof data.name === 'string' && data.name.trim()) {
    pkName = data.name.trim();
    document.getElementById('pk-name').value = pkName;
  }
  persistPk();
  renderTiers();
  renderAll();
  finishPkToast('Pk table imported', warnings, '[pk] importPkFile');
}

/**
 * Shows the result toast after a load or import: "<prefix> — N of M pairings
 * engage." plus a warning count. The toast is red when there are warnings.
 *
 * @param {string}   prefix    first part of the message
 * @param {string[]} warnings  normalization warnings (logged to the console)
 * @param {string}   logTag    tag for the console.warn line
 *
 * Returns nothing.
 */
function finishPkToast(prefix, warnings, logTag) {
  const { n, total } = countEngageable();
  let msg = `${prefix} — ${n} of ${total} pairings engage.`;
  if (warnings.length) {
    msg += ` ${warnings.length} warning${warnings.length !== 1 ? 's' : ''} (see console).`;
    console.warn(`${logTag} warnings:`, warnings);
  }
  showToast(msg, warnings.length > 0);
}

/**
 * Click handler of "Clear All": after a confirmation, sets every cell to
 * pk 0 / 0 shots. The tier multipliers and the name do not change.
 *
 * Returns nothing (Promise<void>). Mutates pkTable.cells in place, saves the
 * draft, re-renders the matrix and shows a toast.
 */
async function clearAll() {
  const { n } = countEngageable();
  if (n === 0) { showToast('Nothing to clear.'); return; }
  const ok = await showModal({
    title:   'Clear All?',
    message: `Set every cell to pk 0 / 0 shots (no system engages anything)?`,
    buttons: [
      { label: 'Clear',  value: true,  style: 'danger'    },
      { label: 'Cancel', value: false, style: 'secondary' }
    ]
  });
  if (!ok) return;
  for (const row of Object.values(pkTable.cells)) for (const k of Object.keys(row)) row[k] = { pk: 0, shots: 0 };
  persistPk();
  renderAll();
  showToast('Draft cleared.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the file object: dense cells in catalog order, tiers, name.
 * "Dense" means every catalog system × platform pair has a cell, so the tool
 * gives no "missing cell" warnings on import.
 *
 * @param {string} name  table name to write into the file
 * @returns {{version:string, name:string, tiers:object, cells:object}} the
 *   Pk table file object (data/schemas/pk-table.schema.json)
 */
function buildPkExport(name) {
  const cells = {};
  for (const sys of Object.values(DEFENSE_CATALOG)) {
    cells[sys.id] = {};
    for (const plat of Object.values(PLATFORM_CATALOG)) {
      const c = cellOf(sys.id, plat.id);
      cells[sys.id][plat.id] = { pk: c.pk, shots: c.shots };
    }
  }
  return { version: '1.0', name, tiers: { ...pkTable.tiers }, cells };
}

/**
 * Click handler of "⬇ Export Pk Table": downloads the draft as
 * "<slug>_pk_table.json". The name comes from #pk-name, or PK_DEFAULT_NAME
 * if the field is blank. Refuses (error toast) when every cell has pk 0.
 *
 * Returns nothing. Starts a browser download and shows a toast.
 */
function exportPk() {
  const input = document.getElementById('pk-name');
  const name  = (input.value || '').trim() || PK_DEFAULT_NAME;
  if (countEngageable().n === 0) {
    showToast('Every cell is 0 — set at least one pairing before exporting.', true);
    return;
  }
  const file = buildPkExport(name);
  downloadJSON(`${slugify(name) || 'pk_table'}_pk_table.json`, file);
  const { n, total } = countEngageable();
  showToast(`Exported "${name}" — ${n} of ${total} pairings engage.`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Event wiring + bootstrap
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attaches the page's event handlers: the name field, the tier inputs, the
 * four header buttons, the hidden file input, and Escape to close the modal.
 * Call it once, after the first render.
 *
 * Returns nothing.
 */
function wirePkEvents() {
  const nameInput = document.getElementById('pk-name');
  nameInput.addEventListener('input', () => { pkName = nameInput.value; persistPk(); });

  for (const key of ['low', 'medium', 'high']) {
    const el = document.getElementById(`tier-${key}`);
    el.addEventListener('change', () => {
      // A blank, non-numeric or negative value becomes 1 (no change to pk).
      // Valid values are rounded to 3 decimals.
      let v = parseFloat(el.value);
      if (!Number.isFinite(v) || v < 0) v = 1;
      v = Math.round(v * 1000) / 1000;
      el.value = v;
      pkTable.tiers[key] = v;
      persistPk();
    });
  }

  document.getElementById('btn-load-defaults').addEventListener('click', loadDefaultTable);
  document.getElementById('btn-clear-all').addEventListener('click', clearAll);
  document.getElementById('btn-export-pk').addEventListener('click', exportPk);
  document.getElementById('btn-import-pk').addEventListener('click', () => {
    document.getElementById('import-pk-input').click();
  });
  document.getElementById('import-pk-input').addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) importPkFile(file);
    e.target.value = '';   // clear it, so that selecting the same file again fires 'change'
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('modal-overlay').classList.contains('hidden')) {
      _resolveModal(false);
    }
  });
}

/**
 * Starts the page on DOMContentLoaded. Order: load the catalogs, load the
 * default doctrine for row order and shading, restore the saved draft (or
 * load data/pk-table.json on a first visit), render, then attach the events.
 * On a first visit it shows the result toast with the warning count. If the
 * defaults do not load, the error toast stays and the draft starts with every
 * cell at pk 0.
 *
 * Returns nothing (Promise<void>). Sets pkTable, pkName and
 * doctrineForShading, and defines the window._pk* automation hooks.
 */
async function initPk() {
  await loadCatalogs();

  // Default doctrine, used only to shade pairings it never uses.
  try {
    const raw = await fetch('data/doctrine.json').then(r => r.json());
    doctrineForShading = normalizeDoctrine(raw, DEFENSE_CATALOG).doctrine;
  } catch (err) {
    console.warn('[pk] could not load data/doctrine.json for shading:', err.message);
  }

  const hadDraft = restorePk();
  let defaultWarnings = null;   // first visit: warnings of data/pk-table.json, or null if it did not load
  if (!hadDraft) {
    defaultWarnings = await fetchDefaultsIntoDraft();
    if (defaultWarnings === null) pkTable = normalizePkTable({}, DEFENSE_CATALOG, PLATFORM_CATALOG).table;
    persistPk();
  }
  document.getElementById('pk-name').value = pkName;
  renderTiers();
  renderAll();
  wirePkEvents();
  // If the load failed, fetchDefaultsIntoDraft() showed an error toast. Do not replace it.
  if (defaultWarnings !== null) finishPkToast('Default Pk table loaded', defaultWarnings, '[pk] initPk');

  // Automation hooks (used by the Playwright checks in scripts/e2e-check.js)
  // _pkState(): a deep copy of { name, table }, so a test cannot mutate the draft.
  // _pkBuildExport(name): the export file object, without a download.
  // _pkApplyData(data): adopts a Pk table object, saves, re-renders, and
  //   returns the warnings. The name does not change.
  // _pkReady: true when the page is ready for a test.
  window._pkState       = () => ({ name: pkName, table: JSON.parse(JSON.stringify(pkTable)) });
  window._pkBuildExport = buildPkExport;
  window._pkApplyData   = data => { const w = applyPkData(data); persistPk(); renderTiers(); renderAll(); return w; };
  window._pkReady       = true;
}

document.addEventListener('DOMContentLoaded', initPk);
