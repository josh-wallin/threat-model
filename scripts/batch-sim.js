#!/usr/bin/env node
/**
 * batch-sim.js — Batch simulation runner
 *
 * Drives the Strike Assessment Tool in a headless Chromium browser, running
 * every combination of laydown × attack files found in:
 *
 *   data/batch/laydowns/   — one JSON file per defensive laydown
 *   data/batch/attacks/    — one JSON file per attack sequence
 *
 * Magazine state resets between attack files (fresh start per pairing) but
 * carries over within a single attack queue (as specified).
 *
 * Runs as a Node script. It starts a static file server on 127.0.0.1:8732,
 * opens index.html in headless Chromium (Playwright) and calls the tool's
 * automation hooks through page.evaluate(): window._setSeed,
 * _importPkTableDirect, _importDoctrineDirect, _importLaydownDirect,
 * _importAttackQueueDirect, _simulateQueueDirect, _getSimulationResults and
 * _buildPrintDocument (all in js/app.js and js/prng.js).
 *
 * Random draws: the seed is set to FIXED_SEED once, before the first
 * combination. A combination's draws therefore depend on the combinations
 * that ran before it; adding or removing an input file can change the
 * results of later combinations.
 *
 * Inputs:
 *   data/batch/laydowns/*.json  laydown files ({ version, name, defaults })
 *   data/batch/attacks/*.json   attack files ({ name, attacks: [{ targetId,
 *                               platforms: [{ platformId, quantity }] }] })
 *   Both lists are sorted by file name. Sub-folders are ignored. The "name"
 *   field gives the display name; the file stem is the fallback.
 *
 * Output directory:  output/YYYY-MM-DD_HH-MM-SS/
 * Individual PDFs:   {laydown-name}__{attack-name}.pdf
 * Title pages:       title__{laydown-name}__{attack-name}.pdf (one A4 page each;
 *                    kept in the folder after they are merged)
 * Combined PDF:      combined.pdf  (all combinations, sorted laydown → attack,
 *                    with title pages, duplex-safe odd-page breaks, bookmarks)
 * Spreadsheet:       results.xlsx  (one row per combination, one column per
 *                    attacked target: "<manifest> → <leakers per threat type>";
 *                    two or more attacks on one target are joined by " | ")
 * Raw results:       sim_data.json (_getSimulationResults() output, keyed
 *                    "{laydown-name}__{attack-name}")
 *
 * Usage:
 *   npm run batch
 *   node scripts/batch-sim.js [--pk <pk-table.json>] [--doctrine <doctrine.json>]
 *
 * Options:
 *   --pk <file>        Pk table to import before the batch (path relative to
 *                      the current folder). Default: the tool's data/pk-table.json.
 *   --doctrine <file>  doctrine to import before the batch. Default: the
 *                      tool's data/doctrine.json.
 *
 * Exit code: 0 when the run completes (failed combinations are logged and
 * skipped); 1 when an input folder is empty or on a fatal error.
 *
 * Prerequisites:
 *   npm install
 *   npx playwright install chromium
 */

import { chromium }                               from 'playwright';
import { PDFDocument, PDFName, PDFString, PDFNumber } from 'pdf-lib';
import XLSXModule                                 from 'xlsx';
const XLSX = XLSXModule;
import * as http                                  from 'http';
import * as fs                                    from 'fs';
import * as path                                  from 'path';
import { fileURLToPath }                          from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..');

// ── CLI flags ─────────────────────────────────────────────────────────────────
//   --pk <file>        Pk table JSON to load before the batch (default: data/pk-table.json via the app)
//   --doctrine <file>  doctrine JSON to load before the batch (default: data/doctrine.json via the app)
const argv   = process.argv.slice(2);
/**
 * Gets the value that follows a command-line flag.
 * @param {string} name  flag, for example "--pk"
 * @returns {string|null} the next argument, or null when the flag is absent
 */
const argOpt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const PK_FILE       = argOpt('--pk');
const DOCTRINE_FILE = argOpt('--doctrine');

// ─────────────────────────────────────────────────────────────────────────────
// Minimal static file server
// Serves the project root so the app can load its JSON data files via fetch().
// ─────────────────────────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.png':  'image/png',
  '.ico':  'image/x-icon'
};

/**
 * Starts a static HTTP server for the repository.
 *
 * @param {string} root  absolute folder to serve ("/" serves root/index.html)
 * @param {number} [port=8732]  TCP port on 127.0.0.1
 * @returns {Promise<{server: http.Server, url: string}>} the running server
 *   and its base URL; rejects when the port is in use
 */
function startServer(root, port = 8732) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      // Drop the query string and every ".." so a request cannot leave root.
      const safePath = req.url.split('?')[0].replace(/\.\./g, '');
      const filePath = path.join(root, safePath === '/' ? 'index.html' : safePath);

      if (!filePath.startsWith(root)) {
        res.writeHead(403); res.end(); return;
      }

      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404); res.end(`Not found: ${safePath}`); return;
        }
        const mime = MIME[path.extname(filePath)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
      });
    });

    server.listen(port, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
    server.on('error', reject);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Timestamp helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Formats a local date and time as a folder-safe stamp.
 *
 * @param {Date} [d=new Date()]  the time to format (local time zone)
 * @returns {string} "YYYY-MM-DD_HH-MM-SS"
 */
function timestamp(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_` +
         `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Title page HTML
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Builds a stand-alone HTML page for the title page of one combination.
 * main() loads it with page.setContent() and prints it to a one-page PDF.
 *
 * @param {string} laydownName  laydown display name (HTML-escaped here)
 * @param {string} attackName   attack strategy display name (HTML-escaped here)
 * @returns {string} complete HTML document
 */
function buildTitlePageHtml(laydownName, attackName) {
  // Escapes &, < and > for element text (the names are not used in attributes).
  const esc =s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100vh; background: #fff; }
  body {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-family: Georgia, 'Times New Roman', serif;
    color: #1a1a2e;
    position: relative;
  }
  .supertitle {
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #999;
    margin-bottom: 40px;
    font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
  }
  .rule { width: 48px; height: 3px; background: #b52b2b; margin-bottom: 40px; }
  .section-label {
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #bbb;
    margin-bottom: 8px;
    font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
  }
  .laydown {
    font-size: 30px;
    font-weight: bold;
    text-align: center;
    max-width: 460px;
    line-height: 1.25;
    margin-bottom: 36px;
  }
  .attack {
    font-size: 20px;
    color: #555;
    text-align: center;
    max-width: 460px;
    line-height: 1.4;
    font-style: italic;
  }
  .footer {
    position: absolute;
    bottom: 28px;
    font-size: 10px;
    color: #ccc;
    letter-spacing: 0.06em;
    font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
  }
</style>
</head>
<body>
  <div class="supertitle">Strike Assessment Tool &nbsp;·&nbsp; Layered Air Defense Adjudicator</div>
  <div class="rule"></div>
  <div class="section-label">Defensive Laydown</div>
  <div class="laydown">${esc(laydownName)}</div>
  <div class="section-label">Attack Strategy</div>
  <div class="attack">${esc(attackName)}</div>
  <div class="footer">Middle East &nbsp;·&nbsp; Simulation Report</div>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// PDF outline (bookmark) builder
// groups: [{ displayName, pageIndex, children: [{ displayName, pageIndex }] }]
// pageIndex is 0-based index into the combined document's page list.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Adds a two-level bookmark tree (laydown → attack) to a PDF.
 * pdf-lib has no outline API, so the outline dictionaries are written as
 * low-level PDF objects: each item links to its parent and to its
 * previous and next sibling.
 *
 * @param {PDFDocument} pdfDoc  the combined document (changed in place)
 * @param {Array<{displayName: string, pageIndex: number,
 *   children: Array<{displayName: string, pageIndex: number}>}>} groups
 *   one group per laydown, children are its attacks; pageIndex is 0-based
 *
 * Returns nothing. Sets /Outlines and /PageMode /UseOutlines on the
 * document catalog, so readers open with the bookmark panel shown.
 */
function addOutlines(pdfDoc, groups) {
  const ctx = pdfDoc.context;
  if (groups.length === 0) return;

  // Reserve object references first: siblings refer to each other, so all
  // refs must exist before any outline dictionary is assigned.
  const rootRef      = ctx.nextRef();
  const groupRefs    = groups.map(() => ctx.nextRef());
  const childRefGrid = groups.map(g => g.children.map(() => ctx.nextRef()));

  // Destination: jump to the given page, whole page fitted in the window (/Fit).
  const makeDest = pageIndex => [pdfDoc.getPage(pageIndex).ref, PDFName.of('Fit')];

  // Child (attack) outline items
  for (let gi = 0; gi < groups.length; gi++) {
    const { children } = groups[gi];
    for (let ci = 0; ci < children.length; ci++) {
      ctx.assign(childRefGrid[gi][ci], ctx.obj({
        Title:  PDFString.of(children[ci].displayName),
        Parent: groupRefs[gi],
        Dest:   makeDest(children[ci].pageIndex),
        // Spreading `false` adds no keys, so the first item has no Prev and the last no Next.
        ...(ci > 0                   && { Prev: childRefGrid[gi][ci - 1] }),
        ...(ci < children.length - 1 && { Next: childRefGrid[gi][ci + 1] }),
      }));
    }
  }

  // Group (laydown) outline items
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    ctx.assign(groupRefs[gi], ctx.obj({
      Title:  PDFString.of(g.displayName),
      Parent: rootRef,
      Dest:   makeDest(g.pageIndex),
      ...(g.children.length > 0 && {
        First: childRefGrid[gi][0],
        Last:  childRefGrid[gi][g.children.length - 1],
        Count: PDFNumber.of(-g.children.length),  // negative = collapsed by default
      }),
      ...(gi > 0                 && { Prev: groupRefs[gi - 1] }),
      ...(gi < groups.length - 1 && { Next: groupRefs[gi + 1] }),
    }));
  }

  // Outline root (Count = number of visible top-level items, the laydowns)
  ctx.assign(rootRef, ctx.obj({
    Type:  PDFName.of('Outlines'),
    First: groupRefs[0],
    Last:  groupRefs[groups.length - 1],
    Count: PDFNumber.of(groups.length),
  }));

  pdfDoc.catalog.set(PDFName.of('Outlines'), rootRef);
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Combined PDF builder
// combinations: array of combo objects in desired order (laydown → attack).
// Each combo has: laydownName, laydownDisplayName, attackName,
//                 attackDisplayName, pdfPath, titlePdfPath.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Merges every title page and report PDF into one combined.pdf with bookmarks.
 * For each combination: its title page, then its report, then a blank A4
 * page when needed so the next combination starts on a front (odd) page.
 *
 * @param {Array<object>} combinations  combo objects in laydown → attack order
 *   (fields listed above); every pdfPath and titlePdfPath must exist
 * @param {string} outDir  output folder; combined.pdf is written there
 * @returns {Promise<void>} Returns nothing. Writes outDir/combined.pdf and
 *   logs its page count.
 */
async function buildCombinedPdf(combinations, outDir) {
  const combined = await PDFDocument.create();
  let currentPage = 0;

  // Preserve insertion order (already sorted laydown → attack by the main loop)
  const laydownMap = new Map();
  for (const combo of combinations) {
    if (!laydownMap.has(combo.laydownName)) {
      laydownMap.set(combo.laydownName, {
        displayName: combo.laydownDisplayName,
        attacks:     [],
      });
    }
    laydownMap.get(combo.laydownName).attacks.push(combo);
  }

  const outlineGroups = [];

  for (const [, laydown] of laydownMap) {
    const laydownFirstPage = currentPage;
    const attackBookmarks  = [];

    for (const combo of laydown.attacks) {
      const comboFirstPage = currentPage;

      // Title page
      const titleDoc   = await PDFDocument.load(fs.readFileSync(combo.titlePdfPath));
      const titlePages = await combined.copyPages(titleDoc, titleDoc.getPageIndices());
      titlePages.forEach(p => combined.addPage(p));
      currentPage += titlePages.length;

      // Simulation report
      const contentDoc   = await PDFDocument.load(fs.readFileSync(combo.pdfPath));
      const contentPages = await combined.copyPages(contentDoc, contentDoc.getPageIndices());
      contentPages.forEach(p => combined.addPage(p));
      currentPage += contentPages.length;

      attackBookmarks.push({
        displayName: combo.attackDisplayName,
        pageIndex:   comboFirstPage,
      });

      // Pad to an even page total so the next combination always starts on
      // an odd (right-hand / front) page when printing duplex.
      // currentPage is 0-based count; page numbers are 1-based, so an odd
      // currentPage means the last page carries an odd number (front side).
      if (currentPage % 2 !== 0) {
        combined.addPage([595.28, 841.89]);  // blank A4 (210 × 297 mm in PDF points, 1 pt = 1/72 in)
        currentPage++;
      }
    }

    outlineGroups.push({
      displayName: laydown.displayName,
      pageIndex:   laydownFirstPage,
      children:    attackBookmarks,
    });
  }

  addOutlines(combined, outlineGroups);

  const combinedPath = path.join(outDir, 'combined.pdf');
  fs.writeFileSync(combinedPath, await combined.save());
  console.log(`[batch] Combined PDF → ${combinedPath}  (${combined.getPageCount()} pages)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Spreadsheet builder
//
// rows: [{
//   laydownDisplayName, attackDisplayName,
//   attacks: [{ targetId, targetName, manifest: [{platformName, count}],
//               byThreatType: [{threatType, initialCount, finalCount}] }]
// }]
// ─────────────────────────────────────────────────────────────────────────────

// Threat type key → short label used in the spreadsheet cells.
const THREAT_LABELS = {
  mrbm:         'MRBM',
  srbm:         'SRBM',
  cruise_missile:'cruise missile',
  drone_jet:    'jet drone',
  drone:        'drone',
  fpv:          'FPV',
};

// Separator between two attacks on the same target in one cell.
// verify-results.js splits the cell on the same text; keep the two in step.
const ATTACK_SEPARATOR = ' | ';

/**
 * Formats one attack as the text of one spreadsheet cell (or one part of a
 * cell, when the combination attacks the target more than once).
 * verify-results.js parses this format back; keep the two in step.
 *
 * @param {object} attackEntry  one item of _getSimulationResults():
 *   { manifest: [{platformName, count}], byThreatType: [{threatType, initialCount, finalCount}] }
 * @returns {string} "<count>× <platform>; ... → <leakers> <type label>; ..."
 *   (the outcome lists only threat types that had inbound platforms; with
 *   none, the cell holds the manifest only)
 */
function formatCell(attackEntry) {
  // Manifest: "150× Shahed-238 (Geran-3); 50× Fateh-110"
  const manifest = attackEntry.manifest
    .map(p => `${p.count}× ${p.platformName}`)
    .join('; ');

  // Outcome: only show threat types that had inbound, list leaker counts
  const outcome = attackEntry.byThreatType
    .filter(g => g.initialCount > 0)
    .map(g => {
      const label = THREAT_LABELS[g.threatType] || g.threatType;
      return `${g.finalCount} ${label}`;
    })
    .join('; ');

  return outcome ? `${manifest} → ${outcome}` : manifest;
}

/**
 * Writes results.xlsx: one row per combination, one column per attacked target.
 * Columns follow the order in which targets first appear in the results.
 * When one combination attacks the same target two or more times, the cell
 * shows all the attacks on it, in attack order, joined by ATTACK_SEPARATOR.
 *
 * @param {Array<object>} rows  { laydownDisplayName, attackDisplayName, attacks }
 *   per combination (layout above)
 * @param {string} outDir  output folder
 *
 * Returns nothing. Writes outDir/results.xlsx (sheet "Results") and logs its size.
 */
function buildSpreadsheet(rows, outDir) {
  // Collect all target locations in first-appearance order
  const targetOrder = [];
  const targetNames = {};
  for (const row of rows) {
    for (const atk of row.attacks) {
      if (!targetNames[atk.targetId]) {
        targetOrder.push(atk.targetId);
        targetNames[atk.targetId] = atk.targetName;
      }
    }
  }

  // Header row
  const header = ['Combination', ...targetOrder.map(id => targetNames[id])];
  const wsData  = [header];

  for (const row of rows) {
    // targetId → cell text of each attack on it, in attack order
    const byTarget = {};
    for (const atk of row.attacks) {
      (byTarget[atk.targetId] ||= []).push(formatCell(atk));
    }
    wsData.push([
      `${row.laydownDisplayName} / ${row.attackDisplayName}`,
      ...targetOrder.map(id => (byTarget[id] || []).join(ATTACK_SEPARATOR)),
    ]);
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  // Auto-size columns (approximate: max char length in each column, at least
  // 10; then 2 characters of padding, at most 80 characters wide)
  const colWidths = wsData.reduce((acc, r) => {
    r.forEach((cell, ci) => {
      const len = String(cell ?? '').length;
      acc[ci] = Math.max(acc[ci] ?? 10, len);
    });
    return acc;
  }, []);
  ws['!cols'] = colWidths.map(w => ({ wch: Math.min(w + 2, 80) }));

  XLSX.utils.book_append_sheet(wb, ws, 'Results');

  const xlsxPath = path.join(outDir, 'results.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  console.log(`[batch] Spreadsheet  → ${xlsxPath}  (${rows.length} rows × ${targetOrder.length} targets)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Runs the whole batch: every laydown file × every attack file, in file-name
 * order. For each combination it imports the laydown and the attack queue,
 * runs the queue, saves the results and prints the report to a PDF. Then it
 * makes the title pages, the combined PDF, the spreadsheet and sim_data.json.
 *
 * Returns nothing. Writes all output files into output/<timestamp>/ and logs
 * progress. Exits the process with code 1 when an input folder has no files.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const laydownDir = path.join(ROOT, 'data', 'batch', 'laydowns');
  const attackDir  = path.join(ROOT, 'data', 'batch', 'attacks');

  // ── Collect input files ───────────────────────────────────────────────────
  const laydownFiles = fs.readdirSync(laydownDir)
    .filter(f => f.toLowerCase().endsWith('.json'))
    .sort();

  const attackFiles = fs.readdirSync(attackDir)
    .filter(f => f.toLowerCase().endsWith('.json'))
    .sort();

  if (laydownFiles.length === 0) {
    console.error(`[batch] No laydown files found in ${laydownDir}`);
    console.error('        Add .json files matching the defaults.json schema.');
    process.exit(1);
  }
  if (attackFiles.length === 0) {
    console.error(`[batch] No attack files found in ${attackDir}`);
    console.error('        Add .json files matching the sample-attacks.json schema.');
    process.exit(1);
  }

  const total = laydownFiles.length * attackFiles.length;
  console.log(`[batch] ${laydownFiles.length} laydown(s) × ${attackFiles.length} attack(s) = ${total} combination(s)`);

  // ── Create output directory ───────────────────────────────────────────────
  const stamp  = timestamp();
  const outDir = path.join(ROOT, 'output', stamp);
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`[batch] Output → ${outDir}`);

  // ── Start local HTTP server ───────────────────────────────────────────────
  const { server, url } = await startServer(ROOT);
  console.log(`[batch] Server  → ${url}`);

  // ── Launch headless browser ───────────────────────────────────────────────
  const browser = await chromium.launch();
  const page    = await (await browser.newContext()).newPage();

  // Surface browser console errors to the terminal for visibility
  page.on('console', msg => {
    if (msg.type() === 'error') console.error(`[browser] ${msg.text()}`);
  });

  // Navigate and wait for the app to finish initialising
  await page.goto(url);
  await page.waitForFunction(() => window._appReady === true, { timeout: 20_000 });
  // Reset to the fixed seed so the full batch is reproducible from this point
  await page.evaluate(() => window._setSeed(window.FIXED_SEED));

  // Optional engagement configuration overrides (otherwise the app's defaults apply).
  // Each tuple: [flag for the log, file path or null, window hook to call].
  // The import also persists in the page's localStorage, but the browser
  // context is new on each run, so it does not carry to the next run.
  for (const [flag, file, hook] of [['--pk', PK_FILE, '_importPkTableDirect'], ['--doctrine', DOCTRINE_FILE, '_importDoctrineDirect']]) {
    if (!file) continue;
    const data = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    const res  = await page.evaluate(([h, d]) => window[h](d), [hook, data]);
    console.log(`[batch] ${flag} ${file} → "${res.name}"${res.warnings.length ? ` (${res.warnings.length} warning(s))` : ''}`);
    res.warnings.forEach(w => console.warn(`  [warn]  ${w}`));
  }
  // activePkName / activeDoctrineName are app.js globals (the names on the Pk and doctrine badges).
  const cfg = await page.evaluate(() => ({ pk: activePkName, doctrine: activeDoctrineName }));
  console.log(`[batch] Pk table "${cfg.pk}" · doctrine "${cfg.doctrine}"`);
  console.log('[batch] App ready\n');

  // ── Run all combinations ──────────────────────────────────────────────────
  let pdfCount    = 0;
  const combinations  = [];  // track successful combos in order for combined PDF
  const spreadsheetRows = []; // track simulation results for spreadsheet
  const simData = {};         // { "laydownName__attackName": [simResult, ...] }

  for (const laydownFile of laydownFiles) {
    const laydownName        = laydownFile.replace(/\.json$/i, '');
    const laydownData        = JSON.parse(fs.readFileSync(path.join(laydownDir, laydownFile), 'utf8'));
    const laydownDisplayName = laydownData.name || laydownName;

    console.log(`[laydown] ${laydownDisplayName}`);

    // Apply laydown — clears all defenses and restores them from the file.
    // An exception in the page comes back as { error } so one bad file does
    // not stop the batch.
    const ldResult = await page.evaluate((data) => {
      try {
        return window._importLaydownDirect(data);
      } catch (e) {
        return { error: e.message };
      }
    }, laydownData);

    if (ldResult?.error) {
      console.error(`  [error] Failed to import laydown "${laydownFile}": ${ldResult.error}`);
      continue;
    }
    if (ldResult?.warnings?.length) {
      ldResult.warnings.forEach(w => console.warn(`  [warn]  ${w}`));
    }
    console.log(`  Targets updated: ${ldResult?.targetsUpdated ?? '?'}`);

    for (const attackFile of attackFiles) {
      const attackName        = attackFile.replace(/\.json$/i, '');
      const attackData        = JSON.parse(fs.readFileSync(path.join(attackDir, attackFile), 'utf8'));
      const attackDisplayName = attackData.name || attackName;

      process.stdout.write(`  [attack] ${attackDisplayName} ... `);

      // Import attack queue — resets magazine and simulation history
      const aqResult = await page.evaluate((data) => {
        try {
          return window._importAttackQueueDirect(data);
        } catch (e) {
          return { error: e.message };
        }
      }, attackData);

      if (aqResult?.error) {
        console.error(`FAILED (import): ${aqResult.error}`);
        continue;
      }
      if (aqResult?.warnings?.length) {
        aqResult.warnings.forEach(w => console.warn(`\n  [warn]  ${w}`));
      }

      // Execute the queue
      const attacksRun = await page.evaluate(() => {
        return window._simulateQueueDirect();
      });

      if (attacksRun === 0) {
        console.log('0 attacks run (queue was empty after validation)');
        continue;   // no PDF and no spreadsheet row for this combination
      }

      // Capture simulation results for the spreadsheet before tearing down state
      const simResults = await page.evaluate(() => window._getSimulationResults());

      // Dismiss any lingering toast (e.g. "Changes saved to local storage.")
      // before capturing the PDF so it doesn't appear in the output.
      await page.evaluate(() => {
        const toast = document.getElementById('toast');
        if (toast) toast.remove();
      });

      // Build the print document and capture as PDF
      const printHtml = await page.evaluate(() => {
        return window._buildPrintDocument();
      });

      // The is-printing class makes the stylesheet hide the app and show only
      // #print-root, as the tool's own Print button does.
      await page.evaluate((html) => {
        document.getElementById('print-root').innerHTML = html;
        document.body.classList.add('is-printing');
      }, printHtml);

      const pdfPath = path.join(outDir, `${laydownName}__${attackName}.pdf`);
      await page.pdf({
        path:            pdfPath,
        format:          'A4',
        printBackground: true,
        margin:          { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' }
      });

      // Tear down print state
      await page.evaluate(() => {
        document.body.classList.remove('is-printing');
        document.getElementById('print-root').innerHTML = '';
      });

      pdfCount++;
      console.log(`${attacksRun} attack(s) → ${path.basename(pdfPath)}`);

      combinations.push({
        laydownName,
        laydownDisplayName,
        attackName,
        attackDisplayName,
        pdfPath,
        titlePdfPath: path.join(outDir, `title__${laydownName}__${attackName}.pdf`),
      });

      spreadsheetRows.push({
        laydownDisplayName,
        attackDisplayName,
        attacks: simResults,
      });

      simData[`${laydownName}__${attackName}`] = simResults;
    }

    console.log('');
  }

  // ── Generate title pages ──────────────────────────────────────────────────
  // This replaces the tool page with each title page, so it must run after
  // the last combination.
  if (combinations.length > 0) {
    console.log('[batch] Generating title pages...');
    for (const combo of combinations) {
      await page.setContent(
        buildTitlePageHtml(combo.laydownDisplayName, combo.attackDisplayName),
        { waitUntil: 'domcontentloaded' }
      );
      await page.pdf({
        path:            combo.titlePdfPath,
        format:          'A4',
        printBackground: true,
        margin:          { top: '0', right: '0', bottom: '0', left: '0' },
      });
      console.log(`  ${combo.laydownDisplayName} / ${combo.attackDisplayName}`);
    }
    console.log('');
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────
  await browser.close();
  server.close();

  // ── Build combined PDF ────────────────────────────────────────────────────
  if (combinations.length > 0) {
    console.log('[batch] Building combined PDF...');
    await buildCombinedPdf(combinations, outDir);
    console.log('');
  }

  // ── Build spreadsheet ─────────────────────────────────────────────────────
  if (spreadsheetRows.length > 0) {
    buildSpreadsheet(spreadsheetRows, outDir);
  }

  // ── Save simulation data (interceptors, manifests) ────────────────────────
  const simDataPath = path.join(outDir, 'sim_data.json');
  fs.writeFileSync(simDataPath, JSON.stringify(simData, null, 2));
  console.log(`[batch] Sim data    → ${simDataPath}`);

  console.log(`[batch] Done — ${pdfCount} / ${total} PDF(s) written to:\n        ${outDir}`);
}

// Entry point: any uncaught error ends the process with exit code 1.
main().catch(err => {
  console.error('[batch] Fatal error:', err);
  process.exit(1);
});
