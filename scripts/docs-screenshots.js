#!/usr/bin/env node
/**
 * docs-screenshots.js — Take the screenshots of the user guide.
 *
 * Serves the repository on a local port, drives the tool and the builder
 * pages in headless Chromium, and writes PNG files into docs/images/ (or
 * the folder given). docs/USER_GUIDE.md shows these files. Run it again
 * after a change to the user interface, then check the images.
 *
 * Usage:
 *   node scripts/docs-screenshots.js [out-dir]
 *     out-dir   folder for the PNG files (default: docs/images)
 *
 * Prerequisites: npm install && npx playwright install chromium
 *
 * The PDF page image (pdf-report.png) needs macOS: the script renders the
 * first PDF page with `qlmanage`. On other systems it writes
 * _report.pdf only and tells you to convert its first page by hand.
 *
 * The script uses the default data in data/ and a fixed random seed, so the
 * numbers in the images stay the same between runs. It starts with empty
 * browser storage, so your own saved work is not used or changed.
 */

import { chromium }      from 'playwright';
import * as http         from 'http';
import * as fs           from 'fs';
import * as path         from 'path';
import { execFileSync }  from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT  = path.resolve(process.argv[2] || path.join(ROOT, 'docs', 'images'));
fs.mkdirSync(OUT, { recursive: true });

// ── Static server ─────────────────────────────────────────────────────────────
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

/**
 * Serve the repository files over HTTP (the pages need http:, not file:).
 * "localhost" (not 127.0.0.1) is used so that the map tiles load.
 *
 * @returns {Promise<{ server: http.Server, base: string }>} the server and its base URL
 */
function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (f.endsWith('/')) f += 'index.html';
      if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }   // stay inside the repository
      fs.readFile(f, (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, 'localhost', () => resolve({ server, base: `http://localhost:${server.address().port}` }));
  });
}

const { server, base } = await startServer();
const browser = await chromium.launch();
const page    = await browser.newPage({ viewport: { width: 1440, height: 900 } });

/**
 * Write one screenshot to OUT/<name>.png.
 *
 * @param {string}      name    file name without .png
 * @param {string|null} target  CSS/Playwright selector of the element to capture,
 *                              or null for the page (viewport, or `opts.clip`)
 * @param {object}      [opts]  extra Playwright screenshot options (for example clip)
 * @returns {Promise<void>}
 */
async function shot(name, target, opts = {}) {
  await page.waitForTimeout(400);   // let transitions finish
  const file = path.join(OUT, name + '.png');
  if (target) await page.locator(target).first().screenshot({ path: file, ...opts });
  else await page.screenshot({ path: file, ...opts });
  console.log('wrote', name + '.png');
}

/**
 * Capture the top part of a tall element only.
 *
 * @param {string} name       file name without .png
 * @param {string} target     selector of the element
 * @param {number} maxHeight  height limit in pixels
 * @returns {Promise<void>}
 */
async function shotTop(name, target, maxHeight) {
  await page.waitForTimeout(400);
  const box = await page.locator(target).first().boundingBox();
  // boundingBox() is relative to the viewport; fullPage clips are relative to the page
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true,
    clip: { x: box.x, y: box.y + scrollY, width: box.width, height: Math.min(box.height, maxHeight) } });
  console.log('wrote', name + '.png');
}

/** Remove the toast message, so it does not cover the capture. Returns nothing. */
const quiet = () => page.evaluate(() => document.getElementById('toast')?.remove());

/**
 * Make the sticky page header static. An element capture scrolls the element
 * into view, and a sticky header would then cover its top. Returns nothing.
 */
const unstick = () => page.addStyleTag({ content: 'header { position: static !important; }' });

/**
 * Open the tool with empty storage (default data) and a fixed seed.
 *
 * @returns {Promise<void>}
 */
async function fresh() {
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => window._appReady === true, { timeout: 20000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window._appReady === true, { timeout: 20000 });
  await page.evaluate(() => window._setSeed(1));
}

// ── Tool: target, defenses, attack builder ───────────────────────────────────
await fresh();
await page.selectOption('#target-select', 'dubai');
await page.selectOption('#platform-select', 'shahed_136');
await page.fill('#attack-quantity', '60');
await page.click('#btn-add-platform');
await page.selectOption('#platform-select', 'fateh_110');
await page.fill('#attack-quantity', '8');
await page.click('#btn-add-platform');
await quiet();
await shot('tool-overview', null);
await unstick();
await shotTop('defense-panel', '#panel-target', 1180);
await page.click('#btn-add-defense');
await page.selectOption('#defense-system-select', { index: 3 });
await shot('add-defense-form', '#add-defense-form');
await page.click('#btn-cancel-add-defense');
await page.click('.btn-manifest-layers[data-pid="shahed_136"]');   // open the Layers editor
await page.evaluate(() => window.scrollTo(0, 0));
await shot('attack-builder', null, { clip: { x: 440, y: 120, width: 1000, height: 560 } });
await page.click('.btn-manifest-layers[data-pid="shahed_136"]');   // close it

// ── Queue: the Dubai attack, then an attack on Tel Nof ───────────────────────
await page.click('#btn-add-to-queue');
await page.selectOption('#target-select', 'tel_nof_ab');
await page.selectOption('#platform-select', 'shahed_136');
await page.fill('#attack-quantity', '40');
await page.click('#btn-add-platform');
await page.click('#btn-add-to-queue');
await quiet();
await shot('attack-queue', '#attack-queue');

// ── Run the queue and show the Dubai result ──────────────────────────────────
// Select a target that is not in the queue first (see "Known issues" in
// docs/DEVELOPER_GUIDE.md: simulateQueue() loses the selected target's view).
await page.selectOption('#target-select', 'riyadh');
await page.click('#btn-simulate-queue');
await page.waitForSelector('#modal-overlay:not(.hidden)');
await shot('queue-confirm', '#modal-dialog');
await page.locator('#modal-overlay button:has-text("Simulate All")').click();
await page.waitForTimeout(800);
await page.selectOption('#target-select', 'dubai');
await page.waitForTimeout(500);
await quiet();
await shot('results-summary', '#results-summary');
await shot('results-section', '.threat-section >> nth=1');   // the drone section
await page.locator('.threat-section >> nth=1').locator('.btn-override-eng').first().click();
await shot('override-form', '.threat-section >> nth=1');
await page.click('.btn-ov-cancel');
await shot('results-final', '#results-final');

// ── History ──────────────────────────────────────────────────────────────────
// css/style.css uses --surface and --surface-raised for this panel but does
// not define them (see "Known issues"). Define them here so that the image
// shows the intended look. Remove this line when the stylesheet is fixed.
await page.addStyleTag({ content: ':root { --surface: var(--bg-panel); --surface-raised: var(--bg-card); }' });
await page.click('#btn-history');
await page.waitForTimeout(1200);   // the panel slides in
await shot('history-dialog', null);
await page.click('#btn-history-close');

// ── CAP positions (the default laydown has the F-15I patrol at Tel Nof) ──────
await page.selectOption('#target-select', 'tel_nof_ab');
await page.waitForTimeout(500);
await quiet();
await shot('cap-strip', '#results-caps');
await shot('cap-card', '.patrol-card');
await page.selectOption('#target-select', 'riyadh');
await page.waitForTimeout(300);
await shot('caps-elsewhere', '.caps-elsewhere');

// ── PDF report: print the history report to a PDF, then render page 1 ────────
// Export PDF does the same: it fills #print-root and adds the is-printing class.
await page.evaluate(() => {
  document.getElementById('print-root').innerHTML = window._buildPrintDocument();
  document.body.classList.add('is-printing');
});
const pdfFile = path.join(OUT, '_report.pdf');
await page.pdf({ path: pdfFile, format: 'Letter', printBackground: true });
if (process.platform === 'darwin') {
  // qlmanage writes "<file>.png" (the first page) at the size given
  execFileSync('qlmanage', ['-t', '-s', '1400', '-o', OUT, pdfFile], { stdio: 'ignore' });
  fs.renameSync(pdfFile + '.png', path.join(OUT, 'pdf-report.png'));
  fs.unlinkSync(pdfFile);
  console.log('wrote pdf-report.png');
} else {
  console.log(`wrote ${pdfFile}: convert its first page to pdf-report.png by hand`);
}

// ── Outside doctrine: a ship in the Persian Gulf, doctrine without SM-6 on drones ──
await fresh();
await page.evaluate(() => {
  const doc = JSON.parse(JSON.stringify(defaultDoctrineRaw));
  doc.name = 'No SM-6 on drones';
  doc.engage.drone = doc.engage.drone.filter(id => id !== 'aegis_sm6');
  window._importDoctrineDirect(doc);
  window._importLaydownDirect({ version: '1.0', name: 'Example', defaults: { persian_gulf_place_point: [
    { id: 'pg_sm2', system: 'aegis_sm2', quantity: 1, notes: '', operator: 'United States', chips: 1 },
    { id: 'pg_sm6', system: 'aegis_sm6', quantity: 1, notes: '', operator: 'United States', chips: 1 } ] } });
  _resetSimulationHistory();
  window._importAttackQueueDirect({ version: '1.0', attacks: [
    { targetId: 'persian_gulf_place_point', platforms: [{ platformId: 'shahed_136', quantity: 100 }] } ] });
  window._simulateQueueDirect();
});
await page.selectOption('#target-select', 'persian_gulf_place_point');
await unstick();
await page.waitForTimeout(500);
await quiet();
await shot('off-doctrine-before', '.threat-section');
await shot('capability-chips', '#defense-layers .defense-card');   // the SM-6 card (dimmed drone chip)
await page.click('.btn-off-doctrine-add');
await page.waitForTimeout(500);
await quiet();
await shot('off-doctrine-after', '.threat-section');

// ── Builder pages ────────────────────────────────────────────────────────────
for (const p of ['blue', 'pk', 'doctrine']) {
  await page.goto(`${base}/${p}/`);
  await page.waitForTimeout(3500);   // let the "loaded" message fade
  await shot(`${p}-builder`, null, { clip: { x: 0, y: 0, width: 1440, height: 900 } });
}
// Blue Builder: open the Add Defense System form on the Tel Aviv card
await page.goto(`${base}/blue/`);
await page.waitForTimeout(3200);
await page.locator('[class*="card"]').filter({ hasText: 'Tel Aviv' }).first()
  .locator('button:has-text("Add Defense System")').click().catch(() => {});
await page.waitForTimeout(300);
await shot('blue-add-form', null, { clip: { x: 0, y: 0, width: 1440, height: 900 } });

// Red Builder: two attacks entered with the keyboard
await page.goto(`${base}/red/`);
await page.waitForTimeout(800);
const platformBox = n => page.locator('.rc-platform').nth(n);
const salvoBox    = n => page.locator('.rc-qty').nth(n);
await page.locator('.rc-target').nth(0).selectOption('tel_aviv');
for (const [text, qty] of [['Shahed-136', '50'], ['Khorr', '6']]) {
  await platformBox(0).fill(text);
  await platformBox(0).press('Enter');
  await salvoBox(0).fill(qty);
  await salvoBox(0).press('Enter');
}
await page.locator('.rc-target').nth(1).selectOption('dubai');
await platformBox(1).fill('Pav');
await platformBox(1).press('Enter');
await salvoBox(1).fill('12');
await salvoBox(1).press('Enter');
await platformBox(1).press('Escape');   // close the search list
await page.mouse.click(1300, 620);
await page.waitForTimeout(3000);       // let the messages fade
await shot('red-builder', null, { clip: { x: 0, y: 0, width: 1440, height: 640 } });

await browser.close();
server.close();
console.log('done');
