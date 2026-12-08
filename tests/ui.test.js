/**
 * ui.test.js — showModal() and _resolveModal() from js/ui.js.
 *
 * Runs in: Vitest (`npm test`), Node environment (no browser DOM).
 * Fixtures: a small fake `document` (makeFakeDocument below) with only the
 * calls ui.js makes: getElementById() for the four modal elements and
 * createElement() for the buttons. ui.js reads `document` only when a
 * function is called, so the file loads without a DOM.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync }  from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const UI_SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'js', 'ui.js'), 'utf8');

/**
 * Makes a fake document with the modal markup that ui.js uses.
 *
 * @returns {{ document: object, overlayHidden: () => boolean, buttons: () => object[] }}
 *          the fake document, a check of the overlay's `hidden` class, and the
 *          buttons now in the footer (each has click() to run its listeners)
 */
function makeFakeDocument() {
  const hidden = new Set(['hidden']);
  let footerButtons = [];
  const elements = {
    'modal-title':   { textContent: '' },
    'modal-body':    { textContent: '', innerHTML: '' },
    'modal-footer':  {
      // Setting innerHTML (to '') clears the buttons, as in the browser.
      set innerHTML(v) { footerButtons = []; },
      appendChild(el) { footerButtons.push(el); },
      querySelector() { return footerButtons[0] || null; }
    },
    'modal-overlay': { classList: { add: c => hidden.add(c), remove: c => hidden.delete(c) } }
  };
  const document = {
    getElementById: id => elements[id] || null,
    createElement: () => {
      const listeners = [];
      return {
        className: '', textContent: '',
        addEventListener: (type, fn) => { if (type === 'click') listeners.push(fn); },
        focus() {},
        click() { for (const fn of listeners) fn(); }
      };
    }
  };
  return { document, overlayHidden: () => hidden.has('hidden'), buttons: () => footerButtons };
}

/**
 * Runs js/ui.js with the given fake document and returns its modal functions.
 * Each call gives a fresh copy of the module state (_modalResolve).
 *
 * @param {object} document  the fake document
 * @returns {{ showModal: function, _resolveModal: function }}
 */
function loadUi(document) {
  // eslint-disable-next-line no-new-func
  return new Function('document', `${UI_SOURCE}\nreturn { showModal, _resolveModal };`)(document);
}

// The two buttons every confirm dialog in the app uses.
const BUTTONS = [{ label: 'OK', value: true, style: 'primary' }, { label: 'Cancel', value: false, style: 'secondary' }];

describe('showModal', () => {

  it('resolves with the value of the clicked button and hides the overlay', async () => {
    const fake = makeFakeDocument();
    const { showModal } = loadUi(fake.document);
    const p = showModal({ title: 'T', message: 'M', buttons: BUTTONS });
    expect(fake.overlayHidden()).toBe(false);
    fake.buttons()[0].click();
    await expect(p).resolves.toBe(true);
    expect(fake.overlayHidden()).toBe(true);
  });

  it('resolves with false on Escape (_resolveModal(false))', async () => {
    const fake = makeFakeDocument();
    const { showModal, _resolveModal } = loadUi(fake.document);
    const p = showModal({ title: 'T', buttons: BUTTONS });
    _resolveModal(false);
    await expect(p).resolves.toBe(false);
  });

  it('resolves an open dialog as cancelled (false) when a second one is shown', async () => {
    const fake = makeFakeDocument();
    const { showModal } = loadUi(fake.document);
    const first  = showModal({ title: 'First',  buttons: BUTTONS });
    const second = showModal({ title: 'Second', buttons: BUTTONS });
    // Before the fix, `first` never resolved.
    await expect(first).resolves.toBe(false);
    // The second dialog stays open and works as usual.
    expect(fake.overlayHidden()).toBe(false);
    expect(fake.document.getElementById('modal-title').textContent).toBe('Second');
    fake.buttons()[0].click();
    await expect(second).resolves.toBe(true);
  });
});
