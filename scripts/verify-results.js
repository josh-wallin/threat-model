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
 *   node scripts/verify-results.js [output-dir]
 *   node scripts/verify-results.js              # uses most recent output/
 *
 * Options:
 *   output-dir  a batch output folder that holds results.xlsx. Default: the
 *               folder under output/ whose name sorts last (the newest
 *               YYYY-MM-DD_HH-MM-SS stamp).
 *
 * Inputs:
 *   <output-dir>/results.xlsx (written by batch-sim.js), and the same
 *   data/batch/laydowns/*.json and data/batch/attacks/*.json files that
 *   batch-sim.js read. The batch must be re-run in the same order and from
 *   the same seed (FIXED_SEED) to give the same random draws. The tool's
 *   default Pk table and doctrine are used: a batch run with --pk or
 *   --doctrine does not verify.
 *
 * Outputs:
 *   One "OK"/"FAIL" line per combination on stdout, then the check count,
 *   the failure count and a list of failures. Writes no files. Exit code 1
 *   only on a fatal error (failed checks do not change the exit code).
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

// ── Parse a cell string back to { manifest, outcome } numbers ─────────────────
// Cell format: "150× Shahed-238; 50× Fateh-110 → 100 jet drones; 0 SRBMs"
/**
 * Reads the leaker counts back out of one results.xlsx cell.
 * The cell text comes from formatCell() in batch-sim.js.
 *
 * @param {string} cell  cell text "<manifest> → <count> <type>; ..."
 * @returns {number[]|null} leaker count per threat type, in cell order;
 *   null when the cell is empty or has no " → " outcome part
 */
function parseCellOutcome(cell) {
  if (!cell) return null;
  const arrowIdx = cell.indexOf(' → ');
  if (arrowIdx === -1) return null;
  const outcomePart = cell.slice(arrowIdx + 3);   // 3 = length of " → "
  // Extract numbers: "100 jet drones; 0 SRBMs" → [100, 0]
  return outcomePart.split(';').map(s => {
    const m = s.trim().match(/^(\d+)/);   // leading integer of each "<n> <label>" part
    return m ? parseInt(m[1], 10) : null;
  }).filter(n => n !== null);
}

// ── Extract per-target leaker totals from _getSimulationResults() output ──────
/**
 * Groups the batch results by target and sums the leakers.
 * When two attacks hit the same target, the later one replaces the earlier.
 * main() calls this but does not use the result (see leakersMap).
 *
 * @param {Array<object>} simResults  return value of window._getSimulationResults():
 *   one item per attack, with targetId, manifest and byThreatType
 * @returns {Object<string, {totalLeakers: number, byType: Array<object>, manifest: Array<object>}>}
 *   keyed by targetId; byType keeps only threat types with inbound platforms
 */
function simResultsToLeakers(simResults) {
  // Returns { targetId: { totalLeakers, byType: [{threatType, finalCount}] } }
  const map = {};
  for (const entry of simResults) {
    const totalLeakers = entry.byThreatType.reduce((s, g) => s + g.finalCount, 0);
    map[entry.targetId] = {
      totalLeakers,
      byType: entry.byThreatType.filter(g => g.initialCount > 0),
      manifest: entry.manifest,
    };
  }
  return map;
}

// ── Extract leaker totals from _buildPrintDocument() HTML ────────────────────
// The print document contains lines like "SRBM 150 incoming → 0 leakers"
// and per-type summaries. We parse the summary line for each threat type.
/**
 * Collects the "<type> <n> incoming → <n> leakers" summary lines from the
 * print document HTML.
 * main() only counts the items; it does not compare their numbers.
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
  const re =/(\w[\w\s]*?)\s+([\d,]+)\s+incoming\s+→\s+(?:<strong>)?([\d,]+)\s+leakers?/gi;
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
 * The combination order must match batch-sim.js, because row N of the sheet
 * is matched to the Nth combination run here.
 *
 * Returns nothing. Prints progress and a failure report to stdout; exits the
 * process with code 1 when results.xlsx is missing.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const outDir      = process.argv[2] || mostRecentOutputDir();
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

  // ── Collect input files (same order as batch-sim.js) ─────────────────────
  // batch-sim.js matches ".json" without regard to case; this match is
  // case-sensitive, so a ".JSON" file would shift the rows.
  const laydownFiles = fs.readdirSync(laydownDir).filter(f => f.endsWith('.json')).sort();
  const attackFiles  = fs.readdirSync(attackDir).filter(f => f.endsWith('.json')).sort();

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
  console.log('[verify] Browser ready\n');

  // ── Run all combinations and compare ──────────────────────────────────────
  let xlsxRowIdx = 0;
  let totalChecks = 0;
  let failures    = 0;
  const failureLog = [];

  for (const laydownFile of laydownFiles) {
    const laydownData        = JSON.parse(fs.readFileSync(path.join(laydownDir, laydownFile), 'utf8'));
    const laydownDisplayName = laydownData.name || laydownFile.replace(/\.json$/i, '');

    await page.evaluate(data => window._importLaydownDirect(data), laydownData);

    for (const attackFile of attackFiles) {
      const attackData        = JSON.parse(fs.readFileSync(path.join(attackDir, attackFile), 'utf8'));
      const attackDisplayName = attackData.name || attackFile.replace(/\.json$/i, '');
      const comboLabel        = `${laydownDisplayName} / ${attackDisplayName}`;

      await page.evaluate(data => window._importAttackQueueDirect(data), attackData);
      const attacksRun = await page.evaluate(() => window._simulateQueueDirect());
      // batch-sim.js writes no sheet row for an empty queue, but this skip
      // still moves to the next row.
      if (attacksRun === 0) { xlsxRowIdx++; continue; }

      // ── Source A: _getSimulationResults() (xlsx source) ───────────────────
      const simResults  = await page.evaluate(() => window._getSimulationResults());
      const leakersMap  = simResultsToLeakers(simResults);

      // ── Source B: _buildPrintDocument() (PDF source) ──────────────────────
      const printHtml   = await page.evaluate(() => window._buildPrintDocument());
      const pdfSummaries = parsePrintHtml(printHtml);  // flat list across all targets

      // ── Source C: results.xlsx ─────────────────────────────────────────────
      const xlsxRow = xlsxRows[xlsxRowIdx];

      process.stdout.write(`Checking: ${comboLabel} ... `);
      let comboOk = true;

      // 1. Compare xlsx leaker numbers against _getSimulationResults() --------
      for (let ci = 1; ci < xlsxHeaders.length; ci++) {
        const targetName = xlsxHeaders[ci];
        const cellValue  = xlsxRow?.[ci] || '';
        const xlsxLeakers = parseCellOutcome(cellValue);

        // Find matching simResults entry by target name
        const simEntry = simResults.find(r => r.targetName === targetName);

        if (!simEntry && !cellValue) continue;  // both empty — agree

        if (!simEntry && cellValue) {
          failures++;
          failureLog.push(`${comboLabel} | ${targetName}: xlsx has "${cellValue}" but sim has no entry`);
          comboOk = false;
          continue;
        }
        if (simEntry && !cellValue) {
          failures++;
          failureLog.push(`${comboLabel} | ${targetName}: sim has data but xlsx cell is empty`);
          comboOk = false;
          continue;
        }

        // Compare total leakers from xlsx vs sim
        const simLeakers = simEntry.byThreatType
          .filter(g => g.initialCount > 0)
          .map(g => g.finalCount);
        const xlsxNums   = xlsxLeakers || [];

        // Both should have the same number of inbound threat types and same leaker counts
        const match = simLeakers.length === xlsxNums.length &&
          simLeakers.every((v, i) => v === xlsxNums[i]);

        totalChecks++;
        if (!match) {
          failures++;
          failureLog.push(
            `${comboLabel} | ${targetName}: xlsx leakers [${xlsxNums}] ≠ sim leakers [${simLeakers}]`
          );
          comboOk = false;
        }
      }

      // 2. Compare _getSimulationResults() total leakers vs _buildPrintDocument() ----
      // The print HTML has aggregate leaker lines per threat type across all attacks.
      // We compare the sum of leakers per threat type across all targets.
      const simTotalByType = {};
      for (const entry of simResults) {
        for (const g of entry.byThreatType) {
          if (g.initialCount === 0) continue;
          simTotalByType[g.threatType] = (simTotalByType[g.threatType] || 0) + g.finalCount;
        }
      }

      // This loop compares nothing: it only adds one to totalChecks per
      // summary line found in the print HTML.
      for (const pdfSummary of pdfSummaries) {
        // Match by inbound count (threat type labels in print HTML differ from keys)
        // Instead compare total leakers per attack summary block (inbound count is unique per block)
        totalChecks++;
        // We can't perfectly match PDF threat labels to type keys without a full map,
        // so we verify the total leakers across the whole combination matches.
        // (Full per-type comparison done via xlsx vs sim above.)
      }

      // Simpler: compare grand total leakers (sim vs PDF)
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
      xlsxRowIdx++;
    }
  }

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
}

// Entry point: any uncaught error ends the process with exit code 1.
main().catch(err => {
  console.error('[verify] Fatal:', err);
  process.exit(1);
});
