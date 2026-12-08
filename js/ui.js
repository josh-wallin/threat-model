/**
 * ui.js — Shared UI primitives (modal dialog + toast notification)
 *
 * Extracted from app.js so the Blue/Red builder pages can reuse the exact
 * same modal and toast behaviour. Depends only on:
 *   • #modal-overlay / #modal-title / #modal-body / #modal-footer markup
 *   • .modal-* and .toast CSS in css/style.css
 * Must be loaded before any script that calls showModal() or showToast().
 *
 * Runs in the browser. Loaded by index.html (the tool) and by the four
 * builder pages: blue/, red/, pk/ and doctrine/index.html.
 *
 * Globals defined: showModal(), _resolveModal(), showToast(), and the module
 * state _modalResolve. This file adds no ESC-key handler: each page script
 * (app.js, blue.js, red.js, pk.js, doctrine.js) adds a keydown listener that
 * calls _resolveModal(false) on Escape while the modal is open.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Modal dialog
// ─────────────────────────────────────────────────────────────────────────────

// The resolve function of the open modal's Promise, or null when no modal is
// open. Only one modal exists: a second showModal() call first resolves the
// open modal's Promise with false (as Cancel or Escape), then replaces this value.
let _modalResolve = null;

/**
 * Show a blocking in-page modal dialog.
 * "Blocking" means the overlay covers the page; the call itself returns at once.
 *
 * @param {object}   config
 * @param {string}   config.title    — Dialog heading
 * @param {string}   [config.message] — Body text (plain text; no HTML)
 * @param {string}   [config.html]   — Body HTML. When given, it is used instead of
 *                                     `message` and set with innerHTML, so the
 *                                     caller must escape any user text in it.
 * @param {Array}    [config.buttons] — Button descriptors, rendered left-to-right.
 *                                     Each: { label, value, style }
 *                                     style: 'primary' | 'secondary' | 'danger'
 *                                     Defaults to a single OK button.
 * @returns {Promise<any>}  Resolves with the `value` of the button clicked,
 *                          or false if dismissed via the ESC key, or false
 *                          when a later showModal() call replaces this dialog.
 *                          Side effects: resolves the Promise of a dialog
 *                          that is still open with false; fills #modal-title,
 *                          #modal-body and #modal-footer, and shows #modal-overlay.
 *
 * Usage:
 *   const ok = await showModal({
 *     title:   'Confirm Reset',
 *     message: 'All local changes will be lost.',
 *     buttons: [
 *       { label: 'Reset', value: true,  style: 'danger'     },
 *       { label: 'Cancel', value: false, style: 'secondary' }
 *     ]
 *   });
 *   if (ok) { ... }
 */
function showModal({ title, message, html: htmlBody, buttons = [{ label: 'OK', value: true, style: 'primary' }] }) {
  return new Promise(resolve => {
    // A dialog is still open: close its Promise as cancelled (false, the
    // value of Cancel and Escape on every page), so its caller does not wait forever.
    if (_modalResolve) _modalResolve(false);
    _modalResolve = resolve;

    document.getElementById('modal-title').textContent = title;
    const bodyEl = document.getElementById('modal-body');
    if (htmlBody !== undefined) {
      bodyEl.innerHTML = htmlBody;
    } else {
      bodyEl.textContent = message || '';
    }

    const footer = document.getElementById('modal-footer');
    footer.innerHTML = '';
    for (const btn of buttons) {
      const el     = document.createElement('button');
      el.className = `btn btn-${btn.style || 'secondary'}`;
      el.textContent = btn.label;
      el.addEventListener('click', () => _resolveModal(btn.value));
      footer.appendChild(el);
    }

    document.getElementById('modal-overlay').classList.remove('hidden');

    // Put focus on the first button so keyboard users can act immediately
    const firstBtn = footer.querySelector('.btn');
    if (firstBtn) firstBtn.focus();
  });
}

/**
 * Closes the modal and resolves its Promise with the given value.
 * Called by the modal buttons and by each page's Escape-key handler.
 *
 * @param {*} value  the value that showModal() resolves with
 * Returns nothing. Hides #modal-overlay and clears _modalResolve.
 */
function _resolveModal(value) {
  document.getElementById('modal-overlay').classList.add('hidden');
  if (_modalResolve) {
    _modalResolve(value);
    _modalResolve = null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Toast notification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Shows a short message at the bottom of the page for about 2.5 seconds.
 * A new toast replaces the one on screen.
 *
 * @param {string}  message            plain text (set with textContent)
 * @param {boolean} [isError=false]    true adds the .toast-error style (red text)
 * Returns nothing. Adds a #toast element to <body> and removes it later.
 */
function showToast(message, isError = false) {
  // Only one toast at a time: remove the previous one at once.
  const existing = document.getElementById('toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id    = 'toast';
  toast.className = `toast ${isError ? 'toast-error' : ''}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  // Add .toast-show one tick after insertion so the CSS transition runs.
  // After 2500 ms, remove the class (fade out), then the element 300 ms later.
  // A replaced toast's timers still run; they act only on the removed element.
  setTimeout(() => toast.classList.add('toast-show'), 10);
  setTimeout(() => {
    toast.classList.remove('toast-show');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}
