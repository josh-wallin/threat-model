#!/usr/bin/env node
/**
 * docs-pdf.js — Make PDF copies of the user guide and the developer guide.
 *
 * Converts docs/USER_GUIDE.md and docs/DEVELOPER_GUIDE.md to HTML, then
 * prints each one to a PDF with headless Chromium: docs/USER_GUIDE.pdf and
 * docs/DEVELOPER_GUIDE.pdf. Run it again after you change a guide, so that
 * the PDF stays the same as the Markdown file.
 *
 * Usage:
 *   node scripts/docs-pdf.js
 *
 * Prerequisites: npm install && npx playwright install chromium
 *
 * The converter supports only the Markdown that the guides use: headings,
 * paragraphs, bold, italic, inline code, links, images, nested lists,
 * tables, fenced code blocks, block quotes and horizontal rules. Links to
 * headings in the same guide work in the PDF. Links to other Markdown
 * files go to the file on GitHub.
 */

import { chromium }      from 'playwright';
import * as fs           from 'fs';
import * as os           from 'os';
import * as path         from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT     = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS     = path.join(ROOT, 'docs');
const REPO_URL = 'https://github.com/josh-wallin/threat-model/blob/main/';
const GUIDES   = ['USER_GUIDE.md', 'DEVELOPER_GUIDE.md'];

// ── Markdown → HTML ───────────────────────────────────────────────────────────

/**
 * Escape the HTML special characters of a text.
 *
 * @param {string} s  text
 * @returns {string} the text, safe to put in HTML
 */
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The anchor id GitHub gives a heading: lower case, punctuation removed,
 * spaces changed to hyphens. "1.8 Move a CAP" → "18-move-a-cap".
 *
 * @param {string} text  heading text (Markdown)
 * @returns {string} anchor id
 */
function slug(text) {
  return text.trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-');
}

/**
 * The target of a link in the PDF. A link to a heading stays as it is. A
 * relative link to a Markdown file (or a file in the repository) goes to
 * GitHub; other relative links (images) stay relative to docs/.
 *
 * @param {string} href  link target as written in the guide
 * @returns {string} link target for the PDF
 */
function linkTarget(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [file, anchor] = href.split('#');
  if (/\.md$/i.test(file)) {
    const repoPath = path.relative(ROOT, path.join(DOCS, file)).split(path.sep).join('/');
    return REPO_URL + repoPath + (anchor ? '#' + anchor : '');
  }
  return href;
}

/**
 * Convert inline Markdown (in one block) to HTML.
 *
 * @param {string} text  Markdown text
 * @returns {string} HTML
 */
function inline(text) {
  // Code spans first, so that their content is not changed by the later
  // rules. Each one is kept aside and put back at the end (\u0000n\u0000).
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, c) => { codes.push(`<code>${esc(c)}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${src}" alt="${alt}">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => `<a href="${linkTarget(href.replace(/&amp;/g, '&'))}">${t}</a>`);
  s = s.replace(/&lt;(https?:\/\/[^&\s]+)&gt;/g, (_, url) => `<a href="${url}">${url}</a>`);   // <https://…>
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

/**
 * Convert Markdown blocks to HTML. Calls itself for the content of list
 * items and block quotes.
 *
 * @param {string[]} lines  Markdown lines
 * @returns {string} HTML
 */
function blocks(lines) {
  let html = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Fenced code block
    if (/^\s*```/.test(line)) {
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;   // the closing fence
      html += `<pre><code>${esc(body.join('\n'))}</code></pre>\n`;
      continue;
    }
    // Heading
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      html += `<h${level} id="${slug(h[2])}">${inline(h[2])}</h${level}>\n`;
      i++;
      continue;
    }
    // Horizontal rule
    if (/^-{3,}\s*$/.test(line)) { html += '<hr>\n'; i++; continue; }
    // Table: a row of cells, then a separator row (| --- | --- |)
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      html += '<table><thead><tr>' + cells(line).map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        html += '<tr>' + cells(lines[i]).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>';
        i++;
      }
      html += '</tbody></table>\n';
      continue;
    }
    // Block quote
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      html += `<blockquote>${blocks(body)}</blockquote>\n`;
      continue;
    }
    // List: items at this indent; deeper-indented lines belong to the item before
    const li = LIST_ITEM.exec(line);
    if (li) {
      const indent  = li[1].length;
      const ordered = /\d/.test(li[2]);
      const items   = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        if (m && m[1].length === indent) { items.push([m[3]]); i++; continue; }
        // A blank line, or a line indented deeper than the marker, continues the item
        if (!lines[i].trim() || (lines[i].match(/^\s*/)[0].length > indent && items.length)) {
          // Stop at a blank line that is followed by text at this indent or less (end of list)
          if (!lines[i].trim()) {
            let j = i + 1;
            while (j < lines.length && !lines[j].trim()) j++;
            const next = lines[j];
            const nm = next !== undefined && LIST_ITEM.exec(next);
            if (next === undefined || (next.match(/^\s*/)[0].length <= indent && !(nm && nm[1].length === indent))) break;
          }
          items[items.length - 1].push(lines[i]);
          i++;
          continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      html += `<${tag}>` + items.map(([first, ...rest]) => {
        // Content lines are indented under the marker: remove the common indent
        const width = Math.min(...rest.filter(l => l.trim()).map(l => l.match(/^\s*/)[0].length), Infinity);
        const body  = rest.map(l => l.slice(Number.isFinite(width) ? width : 0));
        const inner = blocks([first, ...body]);
        // A one-paragraph item needs no <p> (tighter lists)
        return `<li>${/^<p>[^]*<\/p>\n$/.test(inner) && inner.indexOf('<p>', 1) < 0 ? inner.slice(3, -5) : inner}</li>`;
      }).join('') + `</${tag}>\n`;
      continue;
    }
    // Paragraph: lines up to a blank line or the start of another block
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*>|-{3,}\s*$)/.test(lines[i])
           && !(para.length && LIST_ITEM.test(lines[i])) && !/^\s*\|/.test(lines[i])) {
      para.push(lines[i++].trim());
    }
    if (!para.length) { para.push(lines[i++].trim()); }   // safety: always move on
    html += `<p>${inline(para.join(' '))}</p>\n`;
  }
  return html;
}

// ── Page style for print ──────────────────────────────────────────────────────
const CSS = `
  @page { size: Letter; margin: 18mm 16mm 20mm; }
  body { font: 10.5pt/1.5 -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #1f2328; }
  h1 { font-size: 22pt; margin: 0 0 6pt; }
  h2 { font-size: 15pt; margin: 20pt 0 6pt; padding-bottom: 3pt; border-bottom: 1px solid #d0d7de; break-after: avoid; }
  h3 { font-size: 12pt; margin: 14pt 0 4pt; break-after: avoid; }
  h4 { font-size: 11pt; margin: 10pt 0 4pt; break-after: avoid; }
  h2 + *, h3 + *, h4 + * { break-before: avoid; }
  p:has(+ pre), p:has(+ table), p:has(+ ul), p:has(+ ol) { break-after: avoid; }   /* keep a lead-in with its block */
  p, li { orphans: 3; widows: 3; }
  a { color: #0969da; text-decoration: none; }
  code { font: 9pt "SF Mono", Menlo, Consolas, monospace; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
  pre { background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 4px; padding: 8px 10px; white-space: pre-wrap; break-inside: avoid; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 9.5pt; }
  th, td { border: 1px solid #d0d7de; padding: 4px 7px; text-align: left; vertical-align: top; }
  th { background: #f6f8fa; }
  tr { break-inside: avoid; }
  img { max-width: 100%; max-height: 220mm; display: block; margin: 6pt 0; border: 1px solid #d0d7de; break-inside: avoid; }
  blockquote { margin: 8pt 0; padding: 4pt 10pt; border-left: 3px solid #d29922; background: #fff8e6; }
  hr { border: 0; border-top: 1px solid #d0d7de; margin: 14pt 0; }
  ul, ol { padding-left: 20pt; }
  .meta { color: #59636e; font-size: 9pt; margin-bottom: 14pt; }
`;

/**
 * Build the HTML document of one guide.
 *
 * @param {string} file  file name in docs/ (for example USER_GUIDE.md)
 * @returns {string} complete HTML document
 */
function guideHtml(file) {
  const md    = fs.readFileSync(path.join(DOCS, file), 'utf8');
  const lines = md.split('\n');
  // The first heading is the title; the date line goes under it
  const titleIdx = lines.findIndex(l => /^#\s/.test(l));
  const title    = titleIdx >= 0 ? lines[titleIdx].replace(/^#\s+/, '') : file;
  const date     = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const body     = blocks(lines).replace(/(<h1[^>]*>.*?<\/h1>\n)/,
    `$1<div class="meta">PDF made from docs/${file} on ${date} · current version: ${REPO_URL}docs/${file}</div>\n`);
  // <base> makes the image paths (images/…) resolve from docs/
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <base href="${pathToFileURL(DOCS + path.sep).href}"><style>${CSS}</style></head><body>${body}</body></html>`;
}

// ── Print ─────────────────────────────────────────────────────────────────────
const browser = await chromium.launch();
const page    = await browser.newPage();
const tmpDir  = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-pdf-'));
for (const file of GUIDES) {
  // A file: page may load file: images; an about:blank page may not
  const htmlFile = path.join(tmpDir, file.replace(/\.md$/, '.html'));
  fs.writeFileSync(htmlFile, guideHtml(file));
  await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
  const out = path.join(DOCS, file.replace(/\.md$/, '.pdf'));
  await page.pdf({
    path: out, format: 'Letter', printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="font: 8px Helvetica, Arial, sans-serif; color: #59636e; width: 100%; padding: 0 16mm; display: flex; justify-content: space-between;">
      <span>${esc(file.replace(/\.md$/, '').replace(/_/g, ' '))}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
  });
  console.log('wrote', path.relative(ROOT, out));
}
fs.rmSync(tmpDir, { recursive: true, force: true });
await browser.close();
