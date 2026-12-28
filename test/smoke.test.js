// Spuštění: node test/smoke.test.js
// Spustí celý userscript s prázdnou „falešnou“ stránkou pro každou stránku hry.
// Chytí chyby při startu (překlep v názvu, proměnná použitá před definicí), které testy výpočtů nevidí.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'cozmo-plus.user.js'), 'utf8');
const pages = ['', 'empire', 'buildings', 'researches', 'researches/ships', 'shipyard', 'defense', 'galaxy', 'notifications', 'fleet', 'fleet/movements', 'combat-simulator', 'combat-splitter', 'leveling', 'academy', 'pirates', 'star-maps', 'star-maps/waves', 'star-maps/waves/5', 'star-maps/history'];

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
  let secs = 0;
  const win = {
    document: doc,
    location: { pathname: '/aurora' + (page ? '/' + page : ''), href: '' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: () => null, length: 0 },
    console: { warn: (...a) => warnings.push(a.map(String).join(' ')), log() {} },
    setInterval: (f, ms) => { if (ms === 1000) secs++; return 0; }, setTimeout: () => 0, addEventListener() {}, fetch: () => new Promise(() => {}), alert() {}, confirm: () => false, prompt() {},
    MutationObserver: function () { return { observe() {} }; },
    navigator: {}, performance, URLSearchParams, Blob: function () {}, URL: { createObjectURL: () => '', revokeObjectURL() {} }, FileReader: function () {},
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'cozmo-plus.user.js' });
  assert.ok(secs <= 1, page + ': vteřinové odpočty musí tikat naráz (every), je jich ' + secs);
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
assert.ok(!/(body|html|div|main):has\([^)]/.test(src), 'široké :has() nutí prohlížeč přepočítat celou stránku při každém tiknutí odpočtů');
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
      const n = Object.assign(node(), { content: node(), cloneNode: () => ({ innerHTML: n.innerHTML, querySelectorAll: () => [] }) }); let kids = [];
      n.append = (...a) => { a.forEach((x) => { if (x.option) { n.options.push(x); if (n.options.length === 1) n.value = x.value; } }); kids.push(...a); };
      n.options = []; n.replaceChildren = (...a) => { kids = a; }; Object.defineProperty(n, 'firstChild', { get: () => kids[0] || null });
      made.push(n); return n;
    }, createElementNS: () => node(), getElementById: (id) => ids[id] || null,
    querySelector: (q) => (/buildings"\]$|cgp-sim-on/.test(q) ? node() : q === '[data-def-slot]' ? def : q === '[data-atk-slot]' ? atk[0] : null),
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
  return { win, made, warnings, store, before, bar, bars, grid, doc, timers, wait, calc: () => { made.find((n) => n.textContent === '🧮 Spočítat').on.click[0](); wait(30); }, text: () => (bars[1].firstChild ? bars[1].firstChild.innerHTML : '') };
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
  assert.strictEqual(g.bars.length, 4, 'v liště je ovládání, výsledek, kdy poslat recyklátory a přesnost');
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
      lastAttackerRecyclers: 0, PLAYER_TECH: tech, PLAYER_COMMANDERS: [], PLAYER_SHIP_RESEARCH: [], // hráč bez velitelů: hra pošle prázdné pole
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
  // recyklátory a % trosek: vyšší procento = víc recyklátorů, počet dostane i tlačítko hry „Sběr trosek“
  const rec = () => Number(/([\d.\s\u00a0]+)× Recyklátor/.exec(p.g.text())[1].replace(/\D/g, '')), deb = p.g.made.find((n) => n.options && n.options.some((o) => o.value === '95'));
  assert.strictEqual(deb.value, 'auto');
  assert.ok(/při 70 % z lodí/.test(p.g.text()) && /💰 (Zisk|Prodělek)|chybí souřadnice/.test(p.g.text()), 'bez dalších údajů platí 70 %');
  const at70 = rec();
  assert.ok(at70 > 0 && p.g.win.lastAttackerRecyclers === at70, 'počet i pro tlačítko Sběr trosek: ' + at70 + ' / ' + p.g.win.lastAttackerRecyclers);
  deb.value = '100'; deb.on.change[0](); p.g.wait(30);
  assert.ok(Math.abs(rec() / at70 - 100 / 70) < 0.02 && /při 100 %/.test(p.g.text()), '100 % trosek: ' + rec() + ' proti ' + at70);
  assert.strictEqual(JSON.parse(p.g.store['cgplus:simpick:aurora']).deb, '100', 'volba se pamatuje');
  p.type(25); p.lv.value = '10'; // tlačítko hry „Z planety“
  p.g.grid.on.click[0]({ target: { closest: () => ({ getAttribute: () => 'loadFromPlanetForSlot(x)' }) } });
  assert.strictEqual(p.g.text(), '', 'starý výsledek zmizí');
  assert.strictEqual(p.g.win.lastAttackerRecyclers, 0, 'a s ním i počet recyklátorů');
  p.g.calc();
  assert.strictEqual(p.losses(), res[1], 'po „Z planety“ platí zase skutečné výzkumy');
  assert.deepStrictEqual(p.g.warnings, []);
}
// Málo recyklátorů na planetě, Bojová analýza a otevření ze žebříčku pirátů
{
  const open = (over, ca = 0) => {
    const ship = simInput('battleship', 0), tech = { ...techOf(10), combat_analysis: ca };
    return simPage([simSlot(false, [ship], true)], simSlot(false, [simInput('light_fighter', 20000)], false), {
      lastAttackerRecyclers: 0, PLAYER_TECH: tech, PLAYER_COMMANDERS: [], PLAYER_SHIP_RESEARCH: [], loadFromPlanetForSlot: () => { ship.value = '50000'; },
      collectInput: () => ({ attackerFleet: { battleship: Number(ship.value) }, attackerTech: tech, defenderFleet: { light_fighter: 20000 }, defenderDefense: {}, defenderTech: techOf(10) }), ...over,
    });
  };
  const rec = (g) => Number(/([\d.\s\u00a0]+)× Recyklátor/.exec(g.text())[1].replace(/\D/g, ''));
  const few = open({ PLANET_SHIPS: { recycler: 1 } }); few.calc();
  assert.ok(rec(few) > 1 && few.win.lastAttackerRecyclers === 1 && /máš jen 1 recyklátorů, chybí/.test(few.text()), 'tlačítko dostane jen to, co na planetě je: ' + few.text());
  const none = open({ PLANET_SHIPS: { recycler: 0 } }); none.calc();
  assert.ok(rec(none) === rec(few) && none.win.lastAttackerRecyclers === 0, 'potřebný počet zůstane vidět i bez recyklátorů');
  const g = open({}, 5); g.calc();
  const auto = rec(g), deb = g.made.find((n) => n.options && n.options.some((o) => o.value === '95'));
  assert.ok(/při 75 % z lodí/.test(g.text()) && deb.options[0].text === 'Auto (75 %)', 'procento i s Bojovou analýzou jako ve hře');
  deb.value = '75'; deb.on.change[0](); g.wait(30);
  assert.strictEqual(rec(g), auto, 'ručně zvolených 75 % je konečné číslo, analýza se nepřičte podruhé');
  const urls = [], l = open({ location: { pathname: '/aurora/combat-simulator', href: '', search: '?planet=1', hash: '#cgp-lod=battleship' }, history: { state: null, replaceState: (a, b, u) => urls.push(u) } });
  assert.deepStrictEqual(urls, ['/aurora/combat-simulator?planet=1'], 'značka z adresy zmizí, návrat zpět pak obnoví rozdělanou práci');
  assert.ok(!('cgplus:simpick:aurora' in l.store), 'uložená volba hráče se nezmění');
  [few, none, g, l].forEach((x) => assert.deepStrictEqual(x.warnings, []));
}
// Odchod do Flotily a zpět: formulář, cíl, výsledek i počet recyklátorů se vrátí. Jiný cíl, jiný den nebo prázdný formulář ne.
{
  const session = {}, tech = techOf(10);
  const open = (search = '') => {
    const ship = simInput('battleship', 0), foe = simInput('light_fighter', 0), lv = Object.assign(node(), { value: '10', matches: () => true }), ev = {}, got = [];
    const def = simSlot(false, [foe], false);
    const g = simPage([simSlot(false, [ship], true, [lv])], def, {
      lastAttackerRecyclers: 0, PLAYER_TECH: tech, PLAYER_COMMANDERS: [], PLAYER_SHIP_RESEARCH: [], SHARED_SIM: null, location: { pathname: '/aurora/combat-simulator', href: '', search },
      sessionStorage: { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } },
      addEventListener: (t, f) => { ev[t] = f; }, loadFromPlanetForSlot: () => { ship.value = '50000'; lv.value = '10'; },
      collectInput: () => ({ attackerFleet: Number(ship.value) ? { battleship: Number(ship.value) } : {}, attackerTech: techOf(Number(lv.value)), defenderFleet: Number(foe.value) ? { light_fighter: Number(foe.value) } : {}, defenderDefense: {}, defenderTech: techOf(10) }),
      restoreSimInput: (i) => { got.push(i); ship.value = String(i.attackerFleet.battleship); foe.value = String(i.defenderFleet.light_fighter); lv.value = String(i.attackerTech.weapons); },
    });
    return { g, ship, foe, lv, def, got, leave: () => ev.pagehide() };
  };
  const a = open('?def_api=x&planet=1');
  assert.strictEqual(a.got.length, 0, 'poprvé není co vracet');
  a.foe.value = '20000'; Object.assign(a.def.dataset, { targetGalaxy: '4', targetSystem: '72', targetPosition: '3' });
  a.lv.value = '15'; a.g.doc.on.input.forEach((f) => f({ target: a.lv, type: 'input' }));
  a.g.calc(); a.leave();
  const n = a.g.win.lastAttackerRecyclers;
  assert.ok(n > 0);
  for (const q of ['', '?planet=1', '?def_api=x']) {
    const b = open(q);
    assert.deepStrictEqual([b.ship.value, b.foe.value, b.lv.value, b.g.win.lastAttackerRecyclers, b.def.dataset.targetSystem], [a.ship.value, '20000', '15', n, '72'], 'vrátí se vše: ' + q);
    assert.ok(b.g.text().includes(a.g.text()), 'i s výsledkem');
    b.g.calc();
    assert.strictEqual(b.lv.value, '15', 'ručně změněný výzkum platí i po návratu');
    assert.deepStrictEqual(b.g.warnings, []);
  }
  assert.strictEqual(open('?def_api=jiny').got.length, 0, 'jiný cíl začíná znovu');
  const key = Object.keys(session).find((k) => k.startsWith('cgp-simlast:')), old = session[key];
  session[key] = JSON.stringify({ ...JSON.parse(old), t: Date.now() - 3 * 3600000 });
  assert.strictEqual(open().got.length, 0, 'po dvou hodinách už ne');
  for (const bad of ['{', 'null', '[]', '{"t":1e99}']) { session[key] = bad; const c = open(); assert.strictEqual(c.got.length, 0); assert.deepStrictEqual(c.g.warnings, []); }
  session[key] = old; const e = open('?def_api=jiny'); e.leave();
  assert.ok(!(key in session), 'vyčištěný formulář se nepamatuje');
}
// Zvětšená klikací plocha tlačítka (::after) musí držet u tlačítka i v kartě na telefonu, jinak překryje celou kartu (1.63.1)
assert.ok(/^\s*\.cgp-wgx\{position:relative\}/m.test(src), 'cgp-wgx bez position: relative mimo boční panel');
console.log('OK – stránka Simulátor: jedna lišta, 🧮 Spočítat, výzkumy různých hráčů, přepočet po změně, recyklátory a % trosek, návrat z Flotily');
