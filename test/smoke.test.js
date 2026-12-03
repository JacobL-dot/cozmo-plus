// Spuštění: node test/smoke.test.js
// Spustí celý userscript s prázdnou „falešnou“ stránkou pro každou stránku hry.
// Chytí chyby při startu (překlep v názvu, proměnná použitá před definicí), které testy výpočtů nevidí.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'cozmo-plus.user.js'), 'utf8');
const pages = ['', 'empire', 'buildings', 'researches', 'researches/ships', 'shipyard', 'defense', 'galaxy', 'notifications', 'fleet', 'fleet/movements', 'combat-simulator'];

const node = () => {
  const n = {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, children: [], childNodes: [],
    append() {}, appendChild() {}, after() {}, before() {}, prepend() {}, remove() {}, replaceChildren() {},
    setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, addEventListener() {}, focus() {},
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, matches: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }),
  };
  return n;
};

for (const page of pages) {
  const warnings = [];
  const store = {};
  const doc = Object.assign(node(), {
    head: node(), body: node(), documentElement: Object.assign(node(), { clientWidth: 1000 }),
    createElement: () => node(), getElementById: () => null, scripts: [], activeElement: null,
  });
  // odkaz na Budovy = jsme ve hře (inGame), aby běžely i části horní lišty a seznamu planet
  doc.querySelector = (sel) => (/buildings"\]$/.test(sel) ? node() : null);
  const win = {
    document: doc,
    location: { pathname: '/aurora' + (page ? '/' + page : ''), href: '' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: () => null, length: 0 },
    console: { warn: (...a) => warnings.push(a.map(String).join(' ')), log() {} },
    setInterval: () => 0, setTimeout: () => 0, addEventListener() {}, fetch: () => new Promise(() => {}), alert() {}, confirm: () => false, prompt() {},
    MutationObserver: function () { return { observe() {} }; },
    navigator: {}, Blob: function () {}, URL: { createObjectURL: () => '', revokeObjectURL() {} }, FileReader: function () {},
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'cozmo-plus.user.js' });
  assert.deepStrictEqual(warnings, [], 'stránka "' + page + '": ' + warnings.join(' | '));
}
console.log('OK – start na ' + pages.length + ' stránkách bez chyby');
