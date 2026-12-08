#!/usr/bin/env node
/**
 * verify-results.js — Cross-check results.xlsx against PDF source data.
 *
 * For every combination in the most recent output directory, re-runs the
 * simulation and compares:
 *   • _getSimulationResults()  — the data written to results.xlsx
 *   • _buildPrintDocument()    — the HTML rendered into each PDF
 *
 * Both read from the same simHistory snapshot, so any disagreement
 * indicates a bug in one of the serialisation paths.
 *
 * Also reads results.xlsx and cross-checks each cell's numbers against
 * the live simulation data for that combination.
 *
 * Runs as a Node script. It starts a static file server on 127.0.0.1:8733
 * and drives index.html in headless Chromium (Playwright) through the
 * tool's automation hooks (window._importLaydownDirect,
 * _importAttackQueueDirect, _simulateQueueDirect, _getSimulationResults,
 * _buildPrintDocument). It has no npm script name.
 *
 * Usage:
 *   node scripts/verify-results.js [output-dir] [--pk <file>] [--doctrine <file>]
 *   node scripts/verify-results.js              # uses most recent output/
 *
 * Options:
 *   output-dir         a batch output folder that holds results.xlsx. Default:
 *                      the folder under output/ whose name sorts last (the
 *                      newest YYYY-MM-DD_HH-MM-SS stamp).
 *   --pk <file>        Pk table to import before the run, as batch-sim.js
 *                      does (path relative to the current folder). Give the
 *                      same file that the batch used.
 *   --doctrine <file>  doctrine to import before the run, as batch-sim.js does.
 *
 * Inputs:
 *   <output-dir>/results.xlsx (written by batch-sim.js), and the same
 *   data/batch/laydowns/*.json and data/batch/attacks/*.json files that
 *   batch-sim.js read. The batch must be re-run in the same order and from
 *   the same seed (FIXED_SEED) to give the same random draws. Without --pk
 *   and --doctrine, the tool's default Pk table and doctrine are used, so a
 *   batch run with --pk or --doctrine verifies only with the same options.
 *   Sheet rows are found by their label ("<laydown> / <attack>"), so a
 *   combination that batch-sim.js skipped does not shift the rows.
 *
 * Outputs:
 *   One "OK"/"FAIL" line per combination on stdout, then the check count,
 *   the failure count and a list of failures. Writes no files. Exit code 0
 *   when all checks pass; 1 when a check fails or on a fatal error.
 *
 * Prerequisites: npm install && npx playwright install chromium
 */

import { chromium }  from 'playwright';
import XLSXModule    from 'xlsx';
const XLSX = XLSXModule;
import * as http     from 'http';
import * as fs       from 'fs';
import * as path     from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..');

// ── CLI arguments (same flags as batch-sim.js) ────────────────────────────────
const argv = process.argv.slice(2);
/**
 * Gets the value that follows a command-line flag.
 * @param {string} name  flag, for example "--pk"
 * @returns {string|null} the next argument, or null when the flag is absent
 */
const argOpt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const PK_FILE       = argOpt('--pk');
const DOCTRINE_FILE = argOpt('--doctrine');
// The output folder is the first argument that is not a flag or a flag value.
const VALUE_FLAGS = ['--pk', '--doctrine'];
const OUT_DIR_ARG = argv.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1])) || null;

// Separator between two attacks on the same target in one cell.
// Same text as ATTACK_SEPARATOR in batch-sim.js; keep the two in step.
const ATTACK_SEPARATOR = ' | ';

// Threat type key → label of the summary line in the print document.
// Copy of SHORT_TYPE_LABELS in _buildAttackSection() (js/app.js); keep the two in step.
const PRINT_TYPE_LABELS = {
  mrbm:           'MRBM',
  srbm:           'SRBM',
  cruise_missile: 'Cruise Missile',
  drone_jet:      'Jet Drone',
  drone:          'Drone',
  fpv:            'FPV',
};

// ── Reuse the same minimal server from batch-sim.js ───────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
};
/**
 * Starts a static HTTP server for the repository, so the page can fetch()
 * its JSON data files (file:// URLs block fetch).
 *
 * @param {string} root  absolute folder to serve ("/" serves root/index.html)
 * @param {number} [port=8733]  TCP port on 127.0.0.1 (batch-sim.js uses 8732)
 * @returns {Promise<{server: http.Server, url: string}>} the running server
 *   and its base URL; rejects when the port is in use
 */
function startServer(root, port = 8733) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      // Drop the query string and every ".." so a request cannot leave root.
      const safePath = req.url.split('?')[0].replace(/\.\./g, '');
      const filePath = path.join(root, safePath === '/' ? 'index.html' : safePath);
      if (!filePath.startsWith(root)) { res.writeHead(403); res.end(); return; }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        const mime = MIME[path.extname(filePath)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
      });
    });
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${port}` }));
    server.on('error', reject);
  });
}

// ── Locate most recent output directory ───────────────────────────────────────
/**
 * Finds the newest batch output folder.
 * Folder names are YYYY-MM-DD_HH-MM-SS stamps, so the last name in string
 * order is the newest run.
 *
 * @returns {string} absolute path of output/<newest stamp>
 * @throws {Error} when output/ has no sub-folders (or does not exist)
 */
function mostRecentOutputDir() {
  const outputRoot = path.join(ROOT, 'output');
  const dirs = fs.readdirSync(outputRoot)
    .filter(f => fs.statSync(path.join(outputRoot, f)).isDirectory())
    .sort()
    .reverse();
  if (!dirs.length) throw new Error('No output directories found.');
  return path.join(outputRoot, dirs[0]);
}

// ── Parse a cell string back to leaker numbers ────────────────────────────────
// Cell format: "150× Shahed-238; 50× Fateh-110 → 100 jet drone; 0 SRBM".
// Two or more attacks on one target: "<attack 1> | <attack 2>".
/**
 * Reads the leaker counts back out of one results.xlsx cell.
 * The cell text comes from formatCell() and buildSpreadsheet() in batch-sim.js.
 *
 * @param {string} cell  cell text: one or more "<manifest> → <count> <type>; ..."
 *   parts joined by ATTACK_SEPARATOR
 * @returns {number[][]} one item per attack on the target, in cell order:
 *   the leaker count per threat type of that attack ([] when the part has
 *   no " → " outcome); [] when the cell is empty
 */
function parseCellOutcome(cell) {
  if (!cell) return [];
  return String(cell).split(ATTACK_SEPARATOR).map(part => {
    const arrowIdx = part.indexOf(' → ');
    if (arrowIdx === -1) return [];
    const outcomePart = part.slice(arrowIdx + 3);   // 3 = length of " → "
    // Extract numbers: "100 jet drone; 0 SRBM" → [100, 0]
    return outcomePart.split(';').map(s => {
      const m = s.trim().match(/^(\d+)/);   // leading integer of each "<n> <label>" part
      return m ? parseInt(m[1], 10) : null;
    }).filter(n => n !== null);
  });
}

// ── Extract leaker totals from _buildPrintDocument() HTML ────────────────────
// The print document contains lines like "SRBM 150 incoming → 0 leakers"
// and per-type summaries. We parse the summary line for each threat type.
/**
 * Collects the "<type> <n> incoming → <n> leakers" summary lines from the
 * print document HTML. main() compares them, in order, with the threat
 * types of each attack in _getSimulationResults().
 *
 * @param {string} html  return value of window._buildPrintDocument()
 * @returns {Array<{type: string, inbound: number, leakers: number}>} one item
 *   per summary line, in document order (thousands commas removed)
 */
function parsePrintHtml(html) {
  // Match lines like: "SRBM 150 incoming → 0 leakers"  (the bold summary line)
  // The leaker count is wrapped in <strong> by _buildAttackSection().
  // Groups: 1 = type label (lazy, may hold spaces), 2 = inbound count,
  // 3 = leaker count; the opening <strong> before group 3 is optional.
  // [^→<]* skips the optional notes after "incoming": " (238 arrive)" and
  // " (+5 at layers)".
  const re =/(\w[\w\s]*?)\s+([\d,]+)\s+incoming[^→<]*→\s+(?:<strong>)?([\d,]+)\s+leakers?/gi;
  const results = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    results.push({
      type:    m[1].trim(),
      inbound: parseInt(m[2].replace(/,/g, ''), 10),
      leakers: parseInt(m[3].replace(/,/g, ''), 10),
    });
  }
  return results;
}

// ── Main ──────────────────────────────────────────────────────────────────────
/**
 * Re-runs every laydown × attack combination in the browser and compares
 * results.xlsx, _getSimulationResults() and _buildPrintDocument().
 * The combination order must match batch-sim.js, so that the random draws
 * are the same. A sheet row is found by its label "<laydown> / <attack>";
 * rows with the same label are used in sheet order. A combination that
 * batch-sim.js skips (failed import, or a queue that runs 0 attacks) is
 * skipped here too, so no row is expected for it.
 *
 * Checks for each combination:
 *   1. each sheet cell against the leakers of each attack on that target;
 *   2. the print document summary lines ("<type> <n> incoming → <n>
 *      leakers") against the threat types of each attack, in order;
 *   3. the grand total of leakers (sim against the print document).
 * At the end, a sheet row that no combination used is a failure.
 *
 * Returns nothing. Prints progress and a failure report to stdout; exits the
 * process with code 1 when results.xlsx is missing or a check fails.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const outDir      = OUT_DIR_ARG || mostRecentOutputDir();
  const xlsxPath    = path.join(outDir, 'results.xlsx');
  const laydownDir  = path.join(ROOT, 'data', 'batch', 'laydowns');
  const attackDir   = path.join(ROOT, 'data', 'batch', 'attacks');

  console.log(`[verify] Output dir: ${outDir}`);

  if (!fs.existsSync(xlsxPath)) {
    console.error(`[verify] results.xlsx not found in ${outDir}`);
    process.exit(1);
  }

  // ── Load xlsx ──────────────────────────────────────────────────────────────
  const wb         = XLSX.readFile(xlsxPath);
  const ws          = wb.Sheets[wb.SheetNames[0]];
  const sheetData   = XLSX.utils.sheet_to_json(ws, { header: 1 });
  const xlsxHeaders = sheetData[0];            // ['Combination', 'Doha', ...]
  const xlsxRows    = sheetData.slice(1);      // data rows

  console.log(`[verify] Spreadsheet: ${xlsxRows.length} rows × ${xlsxHeaders.length - 1} targets\n`);

  // Row label → indexes (into xlsxRows) of the rows with that label, in sheet order.
  const rowsByLabel = new Map();
  xlsxRows.forEach((r, i) => {
    const label = String(r?.[0] ?? '');
    if (!rowsByLabel.has(label)) rowsByLabel.set(label, []);
    rowsByLabel.get(label).push(i);
  });
  const usedRows = new Set();   // indexes of the rows matched to a combination

  // ── Collect input files (same filter and order as batch-sim.js) ──────────
  const laydownFiles = fs.readdirSync(laydownDir).filter(f => f.toLowerCase().endsWith('.json')).sort();
  const attackFiles  = fs.readdirSync(attackDir).filter(f => f.toLowerCase().endsWith('.json')).sort();

  // ── Start browser ─────────────────────────────────────────────────────────
  const { server, url } = await startServer(ROOT);
  const browser = await chromium.launch();
  const page    = await (await browser.newContext()).newPage();
  page.on('console', msg => { if (msg.type() === 'error') console.error(`[browser] ${msg.text()}`); });

  await page.goto(url);
  await page.waitForFunction(() => window._appReady === true, { timeout: 20_000 });
  // Seed once, as batch-sim.js does: each combination then gets the same
  // random draws as in the batch only if every earlier combination ran too.
  await page.evaluate(() => window._setSeed(window.FIXED_SEED));

  // Optional Pk table and doctrine, imported as batch-sim.js does (same order).
  // Each tuple: [flag for the log, file path or null, window hook to call].
  for (const [flag, file, hook] of [['--pk', PK_FILE, '_importPkTableDirect'], ['--doctrine', DOCTRINE_FILE, '_importDoctrineDirect']]) {
    if (!file) continue;
    const data = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    const res  = await page.evaluate(([h, d]) => window[h](d), [hook, data]);
    console.log(`[verify] ${flag} ${file} → "${res.name}"${res.warnings.length ? ` (${res.warnings.length} warning(s))` : ''}`);
  }
  console.log('[verify] Browser ready\n');

  // ── Run all combinations and compare ──────────────────────────────────────
  let totalChecks = 0;
  let failures    = 0;
  const failureLog = [];

  for (const laydownFile of laydownFiles) {
    const laydownData        = JSON.parse(fs.readFileSync(path.join(laydownDir, laydownFile), 'utf8'));
    const laydownDisplayName = laydownData.name || laydownFile.replace(/\.json$/i, '');

    // As in batch-sim.js: a laydown that fails to import skips all its
    // combinations (batch-sim.js writes no rows for them).
    const ldResult = await page.evaluate(data => {
      try { return window._importLaydownDirect(data); } catch (e) { return { error: e.message }; }
    }, laydownData);
    if (ldResult?.error) {
      console.log(`Skipping laydown ${laydownDisplayName}: import failed (${ldResult.error})`);
      continue;
    }

    for (const attackFile of attackFiles) {
      const attackData        = JSON.parse(fs.readFileSync(path.join(attackDir, attackFile), 'utf8'));
      const attackDisplayName = attackData.name || attackFile.replace(/\.json$/i, '');
      const comboLabel        = `${laydownDisplayName} / ${attackDisplayName}`;

      // As in batch-sim.js: a failed import or an empty queue gives no row.
      const aqResult = await page.evaluate(data => {
        try { return window._importAttackQueueDirect(data); } catch (e) { return { error: e.message }; }
      }, attackData);
      if (aqResult?.error) {
        console.log(`Skipping: ${comboLabel} (attack import failed: ${aqResult.error})`);
        continue;
      }
      const attacksRun = await page.evaluate(() => window._simulateQueueDirect());
      if (attacksRun === 0) {
        console.log(`Skipping: ${comboLabel} (0 attacks run)`);
        continue;
      }

      // ── Source A: _getSimulationResults() (xlsx source) ───────────────────
      const simResults  = await page.evaluate(() => window._getSimulationResults());

      // ── Source B: _buildPrintDocument() (PDF source) ──────────────────────
      const printHtml   = await page.evaluate(() => window._buildPrintDocument());
      const pdfSummaries = parsePrintHtml(printHtml);  // flat list across all targets

      // ── Source C: results.xlsx (the next unused row with this label) ──────
      process.stdout.write(`Checking: ${comboLabel} ... `);
      let comboOk = true;

      const rowIdx = (rowsByLabel.get(comboLabel) || []).shift();
      if (rowIdx === undefined) {
        totalChecks++;
        failures++;
        failureLog.push(`${comboLabel}: no row with this label in results.xlsx`);
        comboOk = false;
      } else {
        usedRows.add(rowIdx);
      }
      const xlsxRow = rowIdx === undefined ? null : xlsxRows[rowIdx];

      // 1. Compare xlsx leaker numbers against _getSimulationResults() --------
      for (let ci = 1; xlsxRow && ci < xlsxHeaders.length; ci++) {
        const targetName = xlsxHeaders[ci];
        const cellValue  = xlsxRow[ci] || '';
        // One item per attack on this target, in cell order.
        const xlsxParts  = parseCellOutcome(cellValue);

        // All simResults entries for this target, in attack order
        const simEntries = simResults.filter(r => r.targetName === targetName);

        if (!simEntries.length && !cellValue) continue;  // both empty — agree

        if (!simEntries.length && cellValue) {
          failures++;
          failureLog.push(`${comboLabel} | ${targetName}: xlsx has "${cellValue}" but sim has no entry`);
          comboOk = false;
          continue;
        }
        if (simEntries.length && !cellValue) {
          failures++;
          failureLog.push(`${comboLabel} | ${targetName}: sim has data but xlsx cell is empty`);
          comboOk = false;
          continue;
        }

        // Leakers per inbound threat type, one list per attack on the target
        const simParts = simEntries.map(e => e.byThreatType
          .filter(g => g.initialCount > 0)
          .map(g => g.finalCount));

        // Same number of attacks; each with the same leaker counts in the same order
        const match = simParts.length === xlsxParts.length &&
          simParts.every((p, i) => p.length === xlsxParts[i].length &&
                                   p.every((v, j) => v === xlsxParts[i][j]));

        totalChecks++;
        if (!match) {
          failures++;
          const show = parts => parts.map(p => `[${p}]`).join(' ');
          failureLog.push(
            `${comboLabel} | ${targetName}: xlsx leakers ${show(xlsxParts)} ≠ sim leakers ${show(simParts)}`
          );
          comboOk = false;
        }
      }

      // 2. Compare the print document summary lines with _getSimulationResults() ----
      // The print document has one summary line per inbound threat type of
      // each attack, in attack order: "<label> <inbound> incoming → <leakers> leakers".
      const simSummaries = simResults.flatMap(e => e.byThreatType
        .filter(g => g.initialCount > 0)
        .map(g => ({
          type:    PRINT_TYPE_LABELS[g.threatType] || g.threatType,
          inbound: g.initialCount,
          leakers: g.finalCount,
        })));
      const fmtSummary = s => s ? `${s.type} ${s.inbound} → ${s.leakers}` : '(none)';
      const nSummaries = Math.max(simSummaries.length, pdfSummaries.length);
      for (let si = 0; si < nSummaries; si++) {
        const a = simSummaries[si], b = pdfSummaries[si];
        totalChecks++;
        if (!a || !b || a.type !== b.type || a.inbound !== b.inbound || a.leakers !== b.leakers) {
          failures++;
          failureLog.push(`${comboLabel}: summary line ${si + 1} — sim ${fmtSummary(a)}, PDF ${fmtSummary(b)}`);
          comboOk = false;
        }
      }

      // 3. Compare the grand total of leakers (sim vs PDF) --------------------
      const simTotalByType = {};
      for (const entry of simResults) {
        for (const g of entry.byThreatType) {
          if (g.initialCount === 0) continue;
          simTotalByType[g.threatType] = (simTotalByType[g.threatType] || 0) + g.finalCount;
        }
      }

      const simGrandTotal  = Object.values(simTotalByType).reduce((s, v) => s + v, 0);
      // Extract "N leaked" from PDF HTML — the bold summary per threat type block
      // Only the per-type sub-summary wraps the count in <strong>; the
      // per-platform rows ("N inbound, N leaked") must not be counted twice.
      // Global match returns the whole "<strong>N leaked</strong>" strings;
      // the reduce below takes the first integer out of each.
      const pdfTotalMatch  = printHtml.match(/<strong>(\d+)\s+leaked<\/strong>/gi) || [];
      const pdfGrandTotal  = pdfTotalMatch.reduce((s, m) => {
        const n = parseInt(m.match(/\d+/)[0], 10);
        return s + n;
      }, 0);

      totalChecks++;
      if (simGrandTotal !== pdfGrandTotal) {
        failures++;
        failureLog.push(
          `${comboLabel}: grand total leakers — sim=${simGrandTotal}, PDF=${pdfGrandTotal}`
        );
        comboOk = false;
      }

      console.log(comboOk ? 'OK' : 'FAIL');
    }
  }

  // A sheet row that no combination used: the batch had a combination that
  // this run did not make (or the rows were changed by hand).
  xlsxRows.forEach((r, i) => {
    if (usedRows.has(i)) return;
    totalChecks++;
    failures++;
    failureLog.push(`results.xlsx row ${i + 2} "${r?.[0] ?? ''}": no combination with this label was run`);
  });

  // ── Cleanup ───────────────────────────────────────────────────────────────
  await browser.close();
  server.close();

  // ── Report ────────────────────────────────────────────────────────────────
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`Checks: ${totalChecks}   Failures: ${failures}`);
  if (failureLog.length > 0) {
    console.log('\nFAILURES:');
    failureLog.forEach(f => console.log(`  ✗ ${f}`));
  } else {
    console.log('\n✓ All checks passed — xlsx and PDF source data agree.');
  }
  // Exit code 1 when a check fails, so a caller (or CI) can see it.
  if (failures > 0) process.exitCode = 1;
}

// Entry point: any uncaught error ends the process with exit code 1.
main().catch(err => {
  console.error('[verify] Fatal:', err);
  process.exit(1);
});
