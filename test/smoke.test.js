// Spuštění: node test/smoke.test.js
// Spustí celý userscript s prázdnou „falešnou“ stránkou pro každou stránku hry.
// Chytí chyby při startu (překlep v názvu, proměnná použitá před definicí), které testy výpočtů nevidí.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'cozmo-plus.user.js'), 'utf8');
const pages = ['', 'empire', 'buildings', 'researches', 'researches/ships', 'shipyard', 'defense', 'galaxy', 'notifications', 'fleet', 'fleet/movements', 'combat-simulator', 'combat-splitter', 'leveling', 'academy'];

const node = () => {
  const n = {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, children: [], childNodes: [],
    append() {}, appendChild() {}, after() {}, before() {}, prepend() {}, remove() {}, replaceChildren() {},
    setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, focus() {},
    on: {}, addEventListener: (t, f) => { (n.on[t] = n.on[t] || []).push(f); },
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, matches: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }),
  };
  return n;
};

// průchody: vypnuto (bez nastavení se nesmí zapsat žádný klíč cgplus:radce:*), zapnuto s bohatou planetou,
// zapnuto s planetou bez surovin a příjmu (nic se do 7 dní nezaplatí: kapsle musí říct, že planeta stojí, ne „Fronty běží“)
// vzhled B (Fronty): planeta bez stavby = „⛔ Atlas stojí“, planeta, která staví = „✓ fronty běží“
for (const radce of [false, true, 'idle', 'B', 'Bbusy', 'Bwait']) for (const page of pages) {
  const warnings = [];
  const store = {};
  if (radce) {
    const B = /^B/.test(String(radce));
    store['cgplus:settings'] = JSON.stringify({ radce: B ? { on: true, view: 'B' } : { on: true } });
    const rich = radce !== 'idle' && radce !== 'Bwait', rate = radce !== 'idle' ? 1 : 0;
    store['cgplus:radce:b:aurora'] = JSON.stringify({ 1: { t: Date.now(), pn: 'Atlas [1:2:3]', lv: { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12 },
      fill: { metal: { rate: 3000 * rate, cap: 1e8 }, crystal: { rate: 1500 * rate, cap: 1e8 }, deuterium: { rate: 800 * rate, cap: 1e8 } },
      stock: rich ? { metal: 1e7, crystal: 1e7, deuterium: 1e7 } : { metal: 0, crystal: 0, deuterium: 0 },
      busy: radce === 'Bbusy' ? Date.now() + 3.6e6 : 0, busyType: radce === 'Bbusy' ? 'metal_mine' : '' } });
  }
  if (page === 'fleet') store['cgplus:layout:aurora'] = JSON.stringify({ fleet2: { order: ['send', 'speed'], hidden: ['send'] }, atk: { compact: true, collapsed: true } });
  // horní lišta doplňku (.cgp-tb): zapisuje, co se do ní přidá
  const tbKids = [], made = [];
  const tb = Object.assign(node(), { append: (...a) => tbKids.push(...a) });
  const doc = Object.assign(node(), {
    head: node(), body: node(), documentElement: Object.assign(node(), { clientWidth: 1000 }),
    createElement: () => { const n = node(); made.push(n); return n; }, createElementNS: () => node(), getElementById: () => null, scripts: [], activeElement: null,
  });
  // odkaz na Budovy = jsme ve hře (inGame), aby běžely i části horní lišty a seznamu planet
  doc.querySelector = (sel) => (sel === '.cgp-tb' ? tb : /buildings"\]$/.test(sel) ? node() : null);
  const win = {
    document: doc,
    location: { pathname: '/aurora' + (page ? '/' + page : ''), href: '' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: () => null, length: 0 },
    console: { warn: (...a) => warnings.push(a.map(String).join(' ')), log() {} },
    setInterval: () => 0, setTimeout: () => 0, addEventListener() {}, fetch: () => new Promise(() => {}), alert() {}, confirm: () => false, prompt() {},
    MutationObserver: function () { return { observe() {} }; },
    navigator: {}, performance, URLSearchParams, Blob: function () {}, URL: { createObjectURL: () => '', revokeObjectURL() {} }, FileReader: function () {},
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'cozmo-plus.user.js' });
  const rc = tbKids.filter((k) => /\bradce\b/.test(k.className || ''));
  // klik na kapsli vykreslí panel (A i B): bez chyby a bez undefined/null/NaN v textech, odkazech a šířkách bloků
  if (rc.length === 1) {
    const from = made.length;
    (rc[0].on.click || []).forEach((f) => f());
    assert.ok(made.length > from + 5, page + ': panel se nevykreslil');
    // vzhled B (Osa): řádek planety je odkaz na její Budovy; přepínač Týden už není (osa ukazuje 7 dní)
    if (/^B/.test(String(radce))) assert.ok(made.slice(from).some((n) => n.className === 'lb' && /^\/aurora\/buildings\?planet=1/.test(n.href)), page + ': řádek osy s odkazem');
    assert.ok(!made.slice(from).some((n) => n.className === 'cgp-rd-wk'), page + ': přepínač Týden');
    const bad = made.slice(from).map((n) => [n.textContent, n.href, n.style.left, n.style.width, n.title].filter((x) => x != null).join(' ')).filter((t) => /undefined|null|NaN/.test(t));
    assert.deepStrictEqual(bad, [], page + ': panel');
  }
  assert.deepStrictEqual(warnings, [], 'stránka "' + page + '": ' + warnings.join(' | '));
  if (!radce) assert.deepStrictEqual(Object.keys(store).filter((k) => k.startsWith('cgplus:radce:')), [], 'vypnutý rádce nic neukládá: ' + page);
  if (!radce) assert.strictEqual(rc.length, 0, 'vypnutý rádce nekreslí kapsli: ' + page);
  else {
    assert.strictEqual(rc.length, 1, 'kapsle rádce: ' + page);
    // B mluví stejně jako věta nahoře v panelu Osa („… může stavět“), ne „stojí“
    const want = radce === true ? /^▶ Teď: .+ · Atlas$/ : radce === 'Bbusy' ? /^✓ fronty běží$/ : radce === 'B' ? /^▶ Atlas může stavět$/ : radce === 'Bwait' ? /^⏳ Další stavba za .+$/ : /^⛔ Atlas stojí$/;
    assert.ok(want.test(rc[0].textContent) && !/undefined|null|NaN/.test(rc[0].textContent), page + ': ' + rc[0].textContent);
  }
}
console.log('OK – start na ' + pages.length + ' stránkách (i se zapnutým rádcem) bez chyby');
