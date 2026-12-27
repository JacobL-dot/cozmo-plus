// Spuštění: node test/smoke.test.js
// Spustí celý userscript s prázdnou „falešnou“ stránkou pro každou stránku hry.
// Chytí chyby při startu (překlep v názvu, proměnná použitá před definicí), které testy výpočtů nevidí.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'cozmo-plus.user.js'), 'utf8');
const pages = ['', 'empire', 'buildings', 'researches', 'researches/ships', 'shipyard', 'defense', 'galaxy', 'notifications', 'fleet', 'fleet/movements', 'combat-simulator', 'combat-splitter', 'leveling', 'academy', 'pirates'];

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

// Stránka Piráti (27. 12. 2026): řádek nemá data-tiny, drobného pozná jen štítek „(t)“. Filtr, řazení a „Načíst další“
// mění řádky v #pirate-list bez nového načtení stránky: doplněk je musí dočíst (úroveň i doba letu).
{
  const times = [];
  const row = (c, tiny) => {
    const dist = Object.assign(node(), { after: () => times.push(c) }), icon = Object.assign(node(), { nextElementSibling: dist });
    return Object.assign(node(), {
      querySelector: (q) => (/galaxy\?galaxy=/.test(q) ? Object.assign(node(), { textContent: '[' + c + ']' }) : null),
      querySelectorAll: (q) => (q === 'span' ? ['Blood Witch', ...(tiny ? ['(t)'] : [])].map((t) => Object.assign(node(), { textContent: t })) : /bi-reception-/.test(q) ? [icon] : []),
    });
  };
  const rows = [row('1:1:12', true), row('1:99:4', false)], store = {}, warnings = [], seen = [], list = node();
  const doc = Object.assign(node(), {
    head: node(), body: node(), documentElement: Object.assign(node(), { clientWidth: 1000 }), scripts: [], activeElement: null,
    createElement: () => { const n = node(); n.cloneNode = () => n; return n; }, createElementNS: () => node(),
    getElementById: (id) => (id === 'pirate-list' ? list : null),
    querySelector: (q) => (/buildings"\]$/.test(q) ? node() : null), querySelectorAll: (q) => (q === '.pirate-row' ? rows : []),
  });
  const win = {
    document: doc, location: { pathname: '/aurora/pirates', href: '' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: () => null, length: 0 },
    console: { warn: (...a) => warnings.push(a.map(String).join(' ')), log() {} },
    setInterval: () => 0, setTimeout: () => 0, addEventListener() {}, fetch: () => new Promise(() => {}), alert() {}, confirm: () => false, prompt() {},
    MutationObserver: function (f) { return { observe: (el, opt) => { if (el === list) seen.push([f, opt]); } }; },
    navigator: {}, performance, URLSearchParams, Blob: function () {}, URL: { createObjectURL: () => '', revokeObjectURL() {} }, FileReader: function () {},
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'cozmo-plus.user.js' });
  const tiers = () => Object.fromEntries(Object.entries(JSON.parse(store['cgplus:pirt:aurora'] || '{}')).map(([c, r]) => [c, r.tiny]));
  assert.deepStrictEqual(tiers(), { '1:1:12': true, '1:99:4': false }, 'drobný pirát podle štítku (t)');
  assert.deepStrictEqual(times, ['1:1:12', '1:99:4'], 'doba letu po načtení');
  times.length = 0;
  rows.push(row('1:400:7', true)); // hráč klikl na „Načíst další“
  seen.forEach(([f]) => f([]));
  assert.strictEqual(tiers()['1:400:7'], true, 'úroveň piráta z „Načíst další“');
  assert.ok(times.includes('1:400:7'), 'doba letu u piráta z „Načíst další“');
  assert.ok(seen.every(([, o]) => o.childList && !o.subtree), 'jen řádky seznamu: vlastní zápis do řádku nesmí překreslení spustit znovu');
  assert.deepStrictEqual(warnings, [], 'stránka Piráti: ' + warnings.join(' | '));
}
console.log('OK – stránka Piráti: štítek (t) a „Načíst další“');

// Stránka Simulátor: atk/def = sloty hry, over = proměnné a funkce, které má stránka hry
const simPage = (atk, def, over) => {
  const made = [], warnings = [], store = {}, timers = [], before = [], bars = [];
  const grid = Object.assign(node(), { before: (b) => before.push(b), contains: () => true }), bar = node();
  Object.assign(bar, { contains: () => false, prepend: (...a) => bars.push(...a), append: (...a) => bars.push(...a) });
  const ids = { 'attacker-slots': Object.assign(node(), { parentElement: { parentElement: grid } }), 'btn-simulate': Object.assign(node(), { parentElement: { parentElement: bar } }) };
  const doc = Object.assign(node(), {
    head: node(), body: node(), documentElement: Object.assign(node(), { clientWidth: 1000 }), scripts: [], activeElement: null,
    createElement: () => {
      const n = node(); let kids = [];
      n.append = (...a) => { a.forEach((x) => { if (x.option) { n.options.push(x); if (n.options.length === 1) n.value = x.value; } }); kids.push(...a); };
      n.options = []; n.replaceChildren = (...a) => { kids = a; }; Object.defineProperty(n, 'firstChild', { get: () => kids[0] || null });
      made.push(n); return n;
    }, createElementNS: () => node(), getElementById: (id) => ids[id] || null,
    querySelector: (q) => (/buildings"\]$|cgp-sim-on/.test(q) ? node() : q === '[data-def-slot]' ? def : null),
    querySelectorAll: (q) => (q === '[data-atk-slot]' ? atk : q === '[data-def-slot]' ? [def] : q === '.cgp-sim-out' ? made.filter((n) => n === bars[1]) : []),
  });
  const win = {
    document: doc, location: { pathname: '/aurora/combat-simulator', href: '' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: () => null, length: 0 },
    console: { warn: (...a) => warnings.push(a.map(String).join(' ')), log() {} },
    setInterval: () => 0, setTimeout: (f, ms) => { timers.push([f, ms]); return timers.length; }, clearTimeout() {}, addEventListener() {}, fetch: () => new Promise(() => {}), alert() {}, confirm: () => false, prompt() {},
    MutationObserver: function () { return { observe() {} }; }, Option: function (text, value) { Object.assign(this, { text, value, option: true }); },
    navigator: {}, performance, URLSearchParams, Blob: function () {}, URL: { createObjectURL: () => '', revokeObjectURL() {} }, FileReader: function () {},
    renderResults() {}, fmtGroupedInt: String, ...over,
  };
  win.window = win;
  doc.addEventListener('input', (e) => { if (Number(e.target.value) > 50) e.target.value = '50'; }); // hra zkracuje na maximum pole
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'cozmo-plus.user.js' });
  timers.length = 0;
  const wait = (ms) => timers.splice(0).filter((x) => x[1] === ms).forEach(([f]) => f());
  return { warnings, store, before, bar, bars, grid, doc, timers, wait, calc: () => { made.find((n) => n.textContent === '🧮 Spočítat').on.click[0](); wait(30); }, text: () => (bars[1].firstChild ? bars[1].firstChild.innerHTML : '') };
};
const simInput = (k, v) => { const r = Object.assign(node(), { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }); return Object.assign(node(), { dataset: { ship: k }, value: String(v), closest: () => r }); };
const simSlot = (hidden, inputs, own, levels = []) => Object.assign(node(), {
  classList: { add() {}, remove() {}, contains: (c) => c === 'hidden' && hidden },
  querySelectorAll: (q) => (q === 'button' && own ? [Object.assign(node(), { getAttribute: () => 'loadFromPlanetForSlot(this)' })] : /data-field/.test(q) ? levels : /data-ship/.test(q) ? inputs : []),
});
const techOf = (n) => ({ weapons: n, shield: n, armour: n, commanders: {}, ship_research: {} });

// Jedna lišta nad oběma panely. Lišta hry se přesune i s tlačítky, 🧮 Spočítat vyplní lodě otevřeného útočníka.
{
  const mine = [simInput('battleship', 0), simInput('cruiser', 0)], other = [simInput('battleship', 0)], tech = techOf(10);
  const g = simPage([simSlot(true, other, true), simSlot(false, mine, true)], simSlot(false, [simInput('light_fighter', 5000)], false), {
    PLAYER_TECH: tech, PLAYER_COMMANDERS: {}, PLAYER_SHIP_RESEARCH: {}, loadFromPlanetForSlot: () => {}, // spojenec (2. útočník) má lodě vyplněné sám
    collectInput: () => ({ attackers: [{ fleet: {}, tech }, { fleet: { battleship: 9000, cruiser: 9000 }, tech }], defenders: [{ fleet: { light_fighter: 5000 }, defense: {}, tech: {} }] }),
  });
  assert.deepStrictEqual(g.before, [g.bar], 'lišta hry se přesune nad oba panely');
  assert.strictEqual(g.bars.length, 3, 'v liště je ovládání, výsledek a přesnost');
  mine.forEach((x) => { x.value = '9000'; });
  g.calc();
  assert.deepStrictEqual(g.warnings, [], 'stránka Simulátor: ' + g.warnings.join(' | '));
  const n = mine.map((x) => Number(x.value));
  assert.ok(n[0] + n[1] > 0 && n[0] + n[1] < 18000, 'vyplní otevřeného útočníka: ' + n);
  assert.strictEqual(other[0].value, '0', 'skrytého útočníka nechá být');
}

// Výzkumy: každý hráč počítá se svými, ruční změna platí a výsledek se sám přepočítá.
{
  const player = (n) => {
    const ship = simInput('battleship', 0), lv = Object.assign(node(), { value: '0', matches: (q) => /data-field/.test(q) }), tech = techOf(n);
    const g = simPage([simSlot(false, [ship], true, [lv])], simSlot(false, [simInput('light_fighter', 20000)], false), {
      PLAYER_TECH: tech, PLAYER_COMMANDERS: [], PLAYER_SHIP_RESEARCH: [], // hráč bez velitelů: hra pošle prázdné pole
      loadFromPlanetForSlot: () => { ship.value = '50000'; lv.value = String(n); },
      collectInput: () => ({ attackerFleet: { battleship: Number(ship.value) }, attackerTech: techOf(Number(lv.value)), defenderFleet: { light_fighter: 20000, battleship: 1500 }, defenderDefense: {}, defenderTech: techOf(10) }),
    });
    const losses = () => /Ztráty ~([^·]+)·/.exec(g.text())[1];
    const fire = (type) => g.doc.on[type].forEach((f) => f({ target: lv, type })), type = (v) => { lv.value = String(v); fire('input'); };
    return { g, ship, lv, losses, type, leave: () => { fire('change'); lv.value = lv.value || '0'; } };
  };
  const res = [0, 10, 25].map((n) => { const p = player(n); p.g.calc(); assert.strictEqual(p.lv.value, String(n)); assert.ok(!/⚠|ručně/.test(p.g.text()), 'úroveň ' + n + ': ' + p.g.text()); assert.strictEqual(JSON.parse(p.g.store['cgplus:mytech:aurora']).weapons, n, 'uložené technologie jsou vždy tohoto hráče'); return p.losses(); });
  assert.strictEqual(new Set(res).size, 3, 'každá úroveň výzkumu dá jiný výsledek: ' + res);
  const p = player(10);
  p.type(12);
  assert.strictEqual(p.g.timers.length, 0, 'bez hotového výsledku není co přepočítávat');
  p.g.calc();
  assert.strictEqual(p.lv.value, '12', 'ručně změněný výzkum zůstane i před prvním výpočtem');
  p.type(25); p.g.wait(500);
  assert.strictEqual(p.losses(), res[2], 'zvednutý výzkum se sám přepočítá');
  assert.ok(/ručně změněné/.test(p.g.text()), 'výsledek řekne, že nejde o skutečné výzkumy');
  p.type(0); p.g.wait(500);
  assert.strictEqual(p.losses(), res[0], 'snížený výzkum se sám přepočítá');
  p.type('');
  assert.strictEqual(p.g.timers.length, 0, 'smazané pole čeká, až hráč dopíše číslo');
  p.g.calc();
  assert.strictEqual(p.losses(), res[1], 'prázdné pole = skutečný výzkum hráče');
  p.type(''); p.leave(); p.g.wait(500);
  assert.strictEqual(p.losses(), res[0], 'smazané a opuštěné pole = 0, přepočítá se');
  p.type(99); p.leave(); p.g.wait(500);
  assert.strictEqual(p.lv.value, '50', 'číslo nad maximem: platí to, na které ho zkrátí hra');
  p.type(25); p.lv.value = '10'; // tlačítko hry „Z planety“
  p.g.grid.on.click[0]({ target: { closest: () => ({ getAttribute: () => 'loadFromPlanetForSlot(x)' }) } });
  assert.strictEqual(p.g.text(), '', 'starý výsledek zmizí');
  p.g.calc();
  assert.strictEqual(p.losses(), res[1], 'po „Z planety“ platí zase skutečné výzkumy');
  assert.deepStrictEqual(p.g.warnings, []);
}
console.log('OK – stránka Simulátor: jedna lišta, 🧮 Spočítat, výzkumy různých hráčů a přepočet po změně');
