#!/usr/bin/env node
/**
 * compare-results.js — Compare cell highlight colors between two results xlsx files.
 *
 * For every cell that is colored in either file, checks whether both files
 * agree on the color. Reports any disagreements with the column name, cell
 * value, and the two colors (indicating which file each came from).
 *
 * Runs as a Node script (no browser). It has no npm script name.
 *
 * Usage:
 *   node scripts/compare-results.js <file-a.xlsx> <file-b.xlsx>
 *
 * Options: none. Both file paths are required; the script exits with code 1
 * and prints the usage line when one is missing.
 *
 * Inputs:
 *   Two .xlsx workbooks. Only the first sheet of each is read. The sheet must
 *   have the layout of output/<stamp>/results.xlsx from batch-sim.js: row 1 is
 *   ["Combination", <target name>, ...], column A holds the combination label.
 *   batch-sim.js itself writes no fill colors, so the colors come from a
 *   person or another tool that marked the sheet (Red/Orange/Yellow/Green).
 *
 * Outputs:
 *   A table on stdout of every cell address where the two fill colors differ
 *   (address, column header, combination label, color in A → color in B,
 *   cell value). Exit code 0 when all colored cells agree. Writes no files.
 */

import XLSXModule from 'xlsx';
const XLSX = XLSXModule;
import * as path from 'path';

// Fill colors that count as "no highlight" (white or empty RGB string).
const WHITE = new Set(['FFFFFF', 'ffffff', '']);

/**
 * Gets the fill (highlight) color of one worksheet cell.
 *
 * @param {object} cell  SheetJS cell object, read with { cellStyles: true }
 * @returns {string|null} upper-case 6-digit RGB hex without "#", or null
 *   when the cell has no fill or a white fill
 */
function getRgb(cell) {
  const fg = cell?.s?.fgColor?.rgb;
  if (!fg || WHITE.has(fg)) return null;
  return fg.toUpperCase();
}

/**
 * Gives a readable name for a highlight color.
 * Known colors get a severity name (the marking scheme used on the results
 * sheet); other colors show only their hex code.
 *
 * @param {string} rgb  upper-case 6-digit RGB hex without "#"
 * @returns {string} for example "Red (Severe) [#FF0000]" or "#ABCDEF"
 */
function colorLabel(rgb) {
  const map = {
    'FF0000': 'Red (Severe)',
    'FFC000': 'Orange (Moderate)',
    'FFFF00': 'Yellow (Mild)',
    '00B050': 'Green (None)',
    '92D050': 'Green (None)',
  };
  return map[rgb] ? `${map[rgb]} [#${rgb}]` : `#${rgb}`;
}

/**
 * Reads the first sheet of a workbook and collects every highlighted cell.
 * Cells without a fill, or with a white fill, are left out.
 *
 * @param {string} filePath  path to an .xlsx file
 * @returns {Map<string, {addr: string, rowLabel: string, colName: string, value: *, rgb: string}>}
 *   key is the A1-style cell address (for example "C7"); rowLabel is the
 *   column-A text of that row, colName the row-1 header of that column
 */
function parseSheet(filePath) {
  // cellStyles: true makes SheetJS read the fill colors into cell.s.
  const wb = XLSX.readFile(filePath, { cellStyles: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const headers = rows[0]; // row 0: ["Combination", "Dubai", ...]

  // Build map: addr → { row, col, colName, value, rgb }
  const cells = new Map();
  for (const [addr, cell] of Object.entries(ws)) {
    if (addr.startsWith('!')) continue;   // sheet metadata keys ("!ref", "!cols", ...), not cells
    const rgb = getRgb(cell);
    if (!rgb) continue;
    // Decode col/row from address: column letters, then the 1-based row number
    const match = addr.match(/^([A-Z]+)(\d+)$/);
    if (!match) continue;
    const colLetters = match[1];
    const rowNum     = parseInt(match[2], 10);
    // Convert column letters to 0-based index (base 26, A = 1: "A" → 0, "Z" → 25, "AA" → 26)
    let colIdx = 0;
    for (const ch of colLetters) colIdx = colIdx * 26 + (ch.charCodeAt(0) - 64);
    colIdx -= 1; // 0-based

    const colName = headers[colIdx] || colLetters;
    const rowLabel = rows[rowNum - 1]?.[0] || `Row ${rowNum}`; // "Combination" column value

    cells.set(addr, { addr, rowLabel, colName, value: cell.v ?? '', rgb });
  }
  return cells;
}

// ── Main ──────────────────────────────────────────────────────────────────────
// Top-level script body: read both files, compare the colors cell by cell,
// print the differences.

const [,, fileA, fileB] = process.argv;
if (!fileA || !fileB) {
  console.error('Usage: node scripts/compare-results.js <file-a.xlsx> <file-b.xlsx>');
  process.exit(1);
}

console.log(`File A: ${path.basename(fileA)}`);
console.log(`File B: ${path.basename(fileB)}\n`);

const cellsA = parseSheet(fileA);
const cellsB = parseSheet(fileB);

// Union of the colored addresses: a cell colored in only one file is a disagreement.
const allAddrs = new Set([...cellsA.keys(), ...cellsB.keys()]);
const disagreements = [];

// Sort by row, then by column ("A2" before "A10", "Z5" before "AA5").
// decode_cell gives the 0-based { r, c } of an A1-style address.
const byRowCol = (x, y) => {
  const p = XLSX.utils.decode_cell(x), q = XLSX.utils.decode_cell(y);
  return p.r - q.r || p.c - q.c;
};
for (const addr of [...allAddrs].sort(byRowCol)) {
  const a = cellsA.get(addr);
  const b = cellsB.get(addr);
  const rgbA = a?.rgb ?? null;
  const rgbB = b?.rgb ?? null;

  if (rgbA === rgbB) continue; // both null (uncolored) or same color

  disagreements.push({ addr, a, b, rgbA, rgbB });
}

if (disagreements.length === 0) {
  console.log('✓ All colored cells agree between the two files.');
  process.exit(0);
}

console.log(`${disagreements.length} disagreement(s) found:\n`);
console.log(`${'Address'.padEnd(6)}  ${'Column'.padEnd(28)}  ${'Combination (Row)'.padEnd(40)}  File A  →  File B`);
console.log('─'.repeat(140));

for (const { addr, a, b, rgbA, rgbB } of disagreements) {
  const colName  = (a?.colName  || b?.colName  || '?').slice(0, 27).padEnd(28);
  const rowLabel = (a?.rowLabel || b?.rowLabel || '?').slice(0, 39).padEnd(40);
  const colorA   = rgbA ? colorLabel(rgbA) : '(uncolored)';
  const colorB   = rgbB ? colorLabel(rgbB) : '(uncolored)';
  const value    = (a?.value || b?.value || '').toString().slice(0, 80);

  console.log(`${addr.padEnd(6)}  ${colName}  ${rowLabel}  ${colorA}  →  ${colorB}`);
  console.log(`        Value: ${value}`);
  console.log();
}
