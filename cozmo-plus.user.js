// ==UserScript==
// @name         CozmoGame Plus
// @namespace    cozmo-plus
// @version      1.71.3
// @description  Pomůcky ve stylu OGLight jen pro čtení: suroviny a odpočty planet, detail staveb, tabulka špionáže, varování před dlouhým útokem, poznámky, plán staveb.
// @match        https://www.cozmogame.com/*
// @match        https://cozmogame.com/*
// @run-at       document-idle
// @grant        none
// @homepageURL  https://github.com/JacobL-dot/cozmo-plus
// @updateURL    https://raw.githubusercontent.com/JacobL-dot/cozmo-plus/main/cozmo-plus.meta.js
// @downloadURL  https://raw.githubusercontent.com/JacobL-dot/cozmo-plus/main/cozmo-plus.user.js
// ==/UserScript==

// Pravidlo hry č. 7: doplněk nesmí klikat, posílat formuláře ani stahovat data.
// Proto tu není žádný fetch do hry ani submit. Jen čte otevřenou stránku.
// Výjimka: Hlídka útoků pošle zprávu na Discord (jen s tvým webhookem). Stránku doplněk nikdy sám neobnoví.
// Aktualizace: při načtení stránky zjistí číslo nejnovější verze na GitHubu (ne ve hře).

(function () {
  'use strict';

  // ---------- čisté výpočty (testuje test/calc.test.js) ----------

  const parseNum = (s) => {
    const d = String(s == null ? '' : s).replace(/[^\d-]/g, '');
    return d === '' || d === '-' ? NaN : Number(d);
  };
  // Zkrácené číslo hry („1,9B“, „691M“, „38,8K“) → číslo; bez zkratky jako parseNum („38.587.723“).
  const parseAmt = (s) => {
    const m = /(\d[\d\s.,]*)([KMBT])\b/.exec(String(s == null ? '' : s));
    if (!m) return parseNum(s);
    return Math.round(Number(m[1].replace(/\s|[.,](?=\d{3}(\D|$))/g, '').replace(',', '.')) * { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[2]]);
  };

  // Hodiny do plného skladu. 0 = už je plný, Infinity = neplní se.
  const fillHours = (stock, cap, rate) => {
    if (!(cap > 0)) return Infinity;
    if (stock >= cap) return 0;
    if (!(rate > 0)) return Infinity;
    return (cap - stock) / rate;
  };

  const fmtDur = (h) => {
    if (h === 0) return 'PLNÝ';
    if (!isFinite(h)) return '—';
    if (h * 3600 < 60) return Math.ceil(h * 3600) + ' s';
    if (h * 3600 < 600) { const s = Math.ceil(h * 3600); return Math.floor(s / 60) + ' m' + (s % 60 ? ' ' + (s % 60) + ' s' : ''); } // 72 s → „1 m 12 s“
    const m = Math.ceil(h * 60);
    if (m < 60) return m + ' m';
    if (m < 48 * 60) return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' m';
    return Math.floor(m / 1440) + ' d ' + Math.floor((m % 1440) / 60) + ' h';
  };

  // „00:01:12“, „1d 02:03:04“ → sekundy; nic nenalezeno → 0.
  // shortcut: jiný zápis dnů než „Nd“ hra zatím neukázala; když přibude, doplnit sem.
  const hmsSec = (s) => { const m = /(?:(\d+)\s*d\s*)?(\d+):(\d{2}):(\d{2})/.exec(String(s || '')); return m ? (Number(m[1]) || 0) * 86400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]) : 0; };

  // Obchodní kurz kov:krystal:deut. Výchozí 3:2:1, mění se v Nastavení (N6) přes setRatio.
  const RATIO = { metal: 3, crystal: 2, deuterium: 1 };
  const MINE_RES = { metal_mine: 'metal', crystal_mine: 'crystal', deuterium_synthesizer: 'deuterium' };

  // Dny, za které zisk dolu zaplatí jeho cenu (cena přepočtená na surovinu dolu).
  const roiDays = (cost, gainPerHour, res) => {
    if (!(gainPerHour > 0) || !RATIO[res]) return Infinity;
    let eq = 0;
    for (const r of ['metal', 'crystal', 'deuterium']) eq += (cost[r] || 0) * RATIO[res] / RATIO[r];
    return eq / gainPerHour / 24;
  };

  // Kolik chybí a za kolik hodin to bude. hours: 0 = máš dost, Infinity = nikdy.
  // keep = suroviny pro frontu: musí se do skladu vejít spolu s cenou
  const waitFor = (cost, live, fill, keep) => {
    const missing = {};
    let hours = 0;
    let reason = '';
    for (const r of ['metal', 'crystal', 'deuterium']) {
      const need = (cost[r] || 0) - (live[r] || 0);
      if (need <= 0) continue;
      missing[r] = need;
      const f = fill[r] || {};
      if ((cost[r] || 0) + ((keep && keep[r]) || 0) > f.cap) { hours = Infinity; reason = 'malý sklad'; continue; }
      if (!(f.rate > 0)) { hours = Infinity; reason = reason || 'žádná těžba'; continue; }
      hours = Math.max(hours, need / f.rate);
    }
    return { missing, hours, reason };
  };

  // Ceny budov: cena(L) = floor(základ × koeficient^(L−1)).
  // Změřeno v Kalkulačce nákladů hry 2026-11-12 (úrovně 1, 2, 11, 29 – shoda na jednotku).
  const COST = {
    metal_mine: [48, 12, 0, 1.5],
    crystal_mine: [64, 24, 0, 1.5],
    deuterium_synthesizer: [180, 60, 0, 1.5],
    solar_plant: [75, 30, 0, 1.5],
    metal_storage: [8000, 0, 0, 2],
    crystal_storage: [8000, 4000, 0, 2],
    deuterium_tank: [8000, 8000, 0, 2],
    robotics_factory: [400, 120, 200, 2],
    research_lab: [200, 400, 200, 2],
    shipyard: [400, 200, 100, 2],
    nanite_factory: [1000000, 500000, 100000, 2],
    sensor_disruptor: [250000, 500000, 250000, 2.5],
    sensor_phalanx: [50000, 100000, 50000, 2],
    jump_gate: [1000000, 2000000, 1000000, 2],
    // výzkumy (změřeno stejně, úrovně 1, 2, 11, 20)
    energy_technology: [0, 800, 400, 2],
    laser_technology: [200, 100, 0, 2],
    ion_technology: [1000, 300, 100, 2],
    plasma_technology: [2000, 4000, 1000, 2],
    computer_technology: [0, 400, 600, 2],
    espionage_technology: [200, 1000, 200, 2],
    hyperspace_technology: [0, 4000, 2000, 2],
    expedition_technology: [3000, 4000, 2500, 2.25],
    astrophysics: [20000, 40000, 20000, 2],
    // Maják mimozemšťanů (29. 11. 2026): úroveň 17 ve hře = 131,07M / 393,22M / 131,07M → základ × 2^(L−1)
    alien_beacon: [2000, 6000, 2000, 2],
    fuel_technology: [0, 10000, 20000, 2],
    combustion_drive: [400, 0, 600, 2],
    impulse_drive: [2000, 4000, 600, 2],
    hyperspace_drive: [10000, 20000, 6000, 2],
    armour_technology: [1000, 0, 0, 2],
    shielding_technology: [200, 600, 0, 2],
    weapons_technology: [800, 200, 0, 2],
    looting_technology: [80000, 30000, 6000, 2],
    interplanetary_research_network: [10000, 30000, 20000, 2],
    interplanetary_resource_optimization: [24000, 12000, 6000, 2],
  };
  const RES = ['metal', 'crystal', 'deuterium'];

  // Výzkum lodí (ship_small_cargo …): všechny mají stejný základ, změřeno v kalkulačce.
  const SHIP_RESEARCH = [5000, 3300, 1700, 2];

  const levelCost = (type, L) => {
    const c = COST[type] || (/^ship_/.test(type) ? SHIP_RESEARCH : null);
    if (!c || L < 1) return null;
    const p = Math.pow(c[3], L - 1);
    return { metal: Math.floor(c[0] * p), crystal: Math.floor(c[1] * p), deuterium: Math.floor(c[2] * p) };
  };

  // Součet cen úrovní from+1 … to. anchor = skutečná cena úrovně from+1 ze hry;
  // podle ní se škáluje vzorec (kdyby planeta měla slevu). null = neznámá budova.
  const rangeCost = (type, from, to, anchor) => {
    const first = levelCost(type, from + 1);
    if (!first || to <= from) return null;
    const scale = {};
    for (const r of RES) scale[r] = anchor && first[r] > 0 ? anchor[r] / first[r] : 1;
    const sum = { metal: 0, crystal: 0, deuterium: 0 };
    for (let L = from + 1; L <= to; L++) {
      const c = levelCost(type, L);
      for (const r of RES) sum[r] += Math.round(c[r] * scale[r]);
    }
    return sum;
  };

  // Nejvyšší úroveň, na kterou stačí suroviny `live` (úrovně se sčítají od from + 1). Neznámý vzorec: jen další úroveň.
  const maxLevel = (type, from, cost, live, cap) => {
    const top = Math.min(cap || Infinity, from + 99);
    let to = from;
    while (to < top) {
      const s = rangeCost(type, from, to + 1, cost) || (to === from ? cost : null);
      if (!s || RES.some((r) => (s[r] || 0) > (live[r] || 0))) break;
      to++;
    }
    return to;
  };

  // Šipky ◀ ▶ u pole „Úroveň“: o krok níž nebo výš, nejméně další úroveň, nejvýš strop budovy.
  const levelStep = (val, d, from, cap) => Math.max(from + 1, Math.min((parseInt(val, 10) || from + 1) + d, cap || Infinity, from + 100));

  // Úroveň budovy z buňky Impéria: „35“, při stavbě „35 +1“ → 36. Bez čísla → NaN.
  // shortcut: „+N“ bereme jako rozestavěné úrovně; kdyby hra ukazovala něco jiného, upravit podle buňky.
  const parseLevel = (text) => {
    const m = /(\d+)(?:\s*\+\s*(\d+))?/.exec(String(text == null ? '' : text));
    return m ? Number(m[1]) + (m[2] ? Number(m[2]) : 0) : NaN;
  };

  // Doba stavby roste stejně jako cena (shortcut: odhad, hra může zaokrouhlovat jinak).
  const rangeSeconds = (type, secondsNext, levels) => {
    const c = COST[type] || (/^ship_/.test(type) ? SHIP_RESEARCH : null);
    const f = c ? c[3] : 1;
    let s = 0;
    for (let i = 0; i < levels; i++) s += secondsNext * Math.pow(f, i);
    return s;
  };

  // MSU = hodnota v kovu podle kurzu RATIO (výchozí 3:2:1 → krystal ×1,5, deuterium ×3)
  const msu = (c) => (c.metal || 0) + (c.crystal || 0) * RATIO.metal / RATIO.crystal + (c.deuterium || 0) * RATIO.metal / RATIO.deuterium;

  // N6: kurz z nastavení. Bere jen kladná čísla do 100, jinak nechá původní.
  const ratioOk = (r) => !!r && ['metal', 'crystal', 'deuterium'].every((k) => typeof r[k] === 'number' && r[k] > 0 && r[k] <= 100);
  const setRatio = (r) => {
    const ok = ratioOk(r);
    if (ok) Object.assign(RATIO, { metal: r.metal, crystal: r.crystal, deuterium: r.deuterium });
    return ok;
  };

  // „2026-11-12 19:09:22“ → „12. 11. 2026 19:09:22“; jiný tvar nechá beze změny
  const czDateTime = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(String(s).trim());
    return m ? +m[3] + '. ' + +m[2] + '. ' + m[1] + ' ' + m[4] : s;
  };

  // Odhad zásoby po `hours` hodinách: roste podle produkce, ale nad sklad nepřeteče.
  // Když už je nad skladem (třeba po transportu), nechá ji být.
  const projectStock = (stock, rate, cap, hours) => {
    if (!(stock >= 0)) return NaN;
    if (!(cap > 0) || stock >= cap || !(rate > 0) || !(hours > 0)) return stock;
    return Math.min(cap, stock + rate * hours);
  };

  // Čas hry „2026-11-12 18:51:35“ ↔ ms. Bereme ho jako UTC jen kvůli počítání, pásmo je jedno.
  const srvMs = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(s).trim());
    return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
  };
  const srvStr = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

  // Doba letu ze hry → sekundy: „0:09:41“, „7:12:00“, „1:02:03:04“ (d:h:m:s) i „1d 2h 3m 4s“
  const parseClock = (s) => {
    const str = String(s).trim();
    if (/^\d+(:\d+){1,3}$/.test(str)) {
      const n = str.split(':').map(Number);
      const [d, h, m, sec] = [0, 0, 0, 0].concat(n).slice(-4);
      return d * 86400 + h * 3600 + m * 60 + sec;
    }
    if (/^\d+\s*d\s+\d+:\d{2}:\d{2}$/.test(str)) return hmsSec(str); // „1d 02:03:04“
    const u = { d: 86400, h: 3600, m: 60, s: 1 };
    const parts = [...str.matchAll(/(\d+)\s*([dhms])\b/g)];
    return parts.length ? parts.reduce((acc, x) => acc + Number(x[1]) * u[x[2]], 0) : NaN;
  };

  // Odpočet „4:12“, „1:07:40“, „2d 3:04:05“ (sekundy → text)
  const fmtLeft = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    if (d > 0) return d + 'd ' + h + ':' + mm + ':' + ss;
    return h > 0 ? h + ':' + mm + ':' + ss : m + ':' + ss;
  };

  // Z kódu Přehledu: makeCountdown("konec", "začátek", 'overview-building-countdown', …) → { building: ms, … }
  const parseCountdowns = (src) => {
    const out = {};
    for (const m of String(src).matchAll(/makeCountdown\(\s*"([^"]+)"\s*,\s*"[^"]*"\s*,\s*'overview-([a-z]+)-countdown'/g)) {
      const t = Date.parse(m[1]);
      if (!isNaN(t)) out[m[2]] = t;
    }
    return out;
  };

  // Vlny kořisti: každá vlna vezme `rate` z toho, co na cíli zbylo. units = nosnost 1 lodi { large_cargo: 45400, … }.
  // Vlna 1 = tlačítko „Kořist“ ve hře (ověřeno 21. 11. 2026: 718.043.363 × 72,5 % → 11.467 VT).
  // caps = nosnost vln, které už letí nebo dopadly (v pořadí dopadu). Taková vlna vezme nejvýš tolik, kolik unese;
  // co neunese, zůstane na cíli dalším vlnám. Číslo v caps chybí / null = nosnost neznám → bez limitu.
  // shortcut: produkci cíle mezi vlnami nepočítá (další vlny vyjdou spíš menší); přidat, až bude produkce ve zprávě.
  // shortcut: palivo v nákladovém prostoru nepočítá; přidat, kdyby hra palivo odečítala z nosnosti.
  // extra = lodě navíc v % (Nastavení → Lodě navíc), přičte se k počtu lodí, ne ke kořisti.
  // štítek skryté buňky útoků: počet cílů s dopadem v budoucnu a nejbližší takový dopad (groupsAts = [[at, ...] za cíl])
  const atkChipState = (groupsAts, now) => {
    const fut = groupsAts.map((l) => l.filter((a) => a > now)).filter((l) => l.length);
    return { n: fut.length, at: fut.length ? Math.min(...fut.map((l) => Math.min(...l))) : 0 };
  };
  // Vracející se útok patří do plánu vln, jen když dopadl po špionáži (since); jinak už je ve špionáži započtený.
  // imp = { id flotily: dopad } zapamatovaný, když letěla tam; neznámý dopad = starý útok. Bez špionáže (NaN) beru vše.
  // Útok, který žádná stránka neviděla letět tam (starý, jiné zařízení), dostane odhad est(f) = backImpact; NaN = starý.
  // Záporný dopad = útok odvolaný před cílem: nic nevzal.
  const afterSpy = (f, imp, since, est) => !f.back || (!(imp[f.id] < 0) && (!(since >= 0) || (imp[f.id] > 0 ? imp[f.id] : est ? est(f) : NaN) > since));
  // Odvolaný útok: vrací se, ač měl dopadnout až později. První čtení = 'ask' (lišta se mohla právě překreslovat), po 2 s 'yes'.
  const recalled = (seen, f, at, now) => {
    if (!f.back || !(at > now + 5000)) { seen.delete(f.id); return ''; }
    if (!seen.has(f.id)) { seen.set(f.id, now); return 'ask'; }
    return now - seen.get(f.id) >= 2000 ? 'yes' : '';
  };
  // Útoky po špionáži, které už jsou doma: v liště flotil nejsou, ale kořist vzaly. rec.hit = { id flotily: [dopad, nosnost] }, inBar = id v liště.
  const homeHits = (rec, since, inBar, now) => Object.entries((rec && rec.hit) || {})
    .filter(([id, h]) => Array.isArray(h) && h[0] > since && h[0] <= now && !inBar.has(id)).sort((a, b) => a[1][0] - b[1][0]);
  // Věk piráta ve zprávě patří pirátovi, který na pozici stojí teď. Usadil se až po zprávě → zpráva je o jiném, který už zmizel.
  const pirOld = (spyT, pAt, pa) => typeof pa === 'number' && typeof pAt === 'number' && spyT < pAt - pa * 60000 - 120000;
  // Dopad vracející se flotily = návrat − doba letu (tam i zpět letí stejně dlouho) podle nejpomalejší lodi.
  // shortcut: počítá s rychlostí 100 % (nejpozdější možný dopad); flotila poslaná pomaleji dopadla dřív, než vyjde.
  const backImpact = (f, speeds, k, gal = 0) => {
    const v = Object.keys(f.shipN || {}).map((s) => Number(speeds[s]));
    if (!v.length || v.some((x) => !(x > 0))) return NaN;
    const xyz = (c) => String(c).split(':').map(Number);
    return f.at - flightSec(cgDist(xyz(f.from), xyz(f.to), gal), Math.min(...v), k) * 1000;
  };
  // Id flotil (útok, recyklátor), které letěly na cíl, dokud na něj letí útok. Vracející se flotila, která tu není,
  // je ze staršího útoku a nesmí schovat nabídku recyklátorů. Cíl bez letícího útoku (active) zapomene.
  // shortcut: vlnu, kterou žádná stránka neviděla letět tam (hra zavřená do dopadu), nepozná → nabídku raději ukáže, než schová.
  const atkEpoch = (prev, rows, active, isRec) => {
    const out = {};
    active.forEach((to) => { out[to] = Array.isArray(prev[to]) ? prev[to].filter((x) => typeof x === 'string').slice(-100) : []; });
    rows.forEach((f) => {
      if (f.back || !f.id || !out[f.to] || !(f.atk || isRec(f)) || out[f.to].includes(f.id)) return;
      out[f.to].push(f.id);
    });
    return out;
  };
  const lootWaves = (res, rate, units, n, caps, extra = 0) => {
    const out = [];
    if (!(res > 0) || !(rate > 0 && rate <= 1)) return out;
    const cs = caps || [];
    let left = res;
    for (let i = 0; i < Math.max(n || 10, cs.length); i++) {
      const want = left * rate;
      const sent = i < cs.length;
      const cap = sent && typeof cs[i] === 'number' && cs[i] >= 0 ? cs[i] : null;
      const loot = cap === null ? want : Math.min(want, cap);
      left -= loot;
      const need = {};
      for (const k of Object.keys(units || {})) need[k] = units[k] > 0 ? Math.ceil(loot * (1 + extra / 100) / units[k]) : NaN;
      out.push({ loot, need, sent, cap, over: want - loot });
    }
    return out;
  };

  // Zpráva o špionáži nese počet lodí od hry (n = ceil(kořist / nosnost)). Když uložená nosnost (ze Flotily) dá jiné počty,
  // je stará (např. po Hyperprostorové technologii). Vrátí opravu { typ: nosnost } = nejmenší nosnost, která sedí na všechny zprávy;
  // {} = uložená sedí nebo z rozporných zpráv nejde poznat jedna nosnost.
  // Bez uložené nosnosti nic nehádá (nosnost dá jen Flotila) a nosnost jen zvyšuje (výzkum ji zvedá, nikdy nesnižuje).
  // Hra počítá lodě z celé kořisti (n = ceil(floor(kořist) / nosnost)), desetinná část kořisti se nepočítá.
  const spyUnits = (units, list) => {
    const fix = {};
    for (const k of ['large_cargo', 'small_cargo', 'pathfinder']) {
      if (!(units && units[k] > 0)) continue;
      const ok = (list || []).filter((s) => s && s.loot >= 1 && s.n && Number.isInteger(s.n[k]) && s.n[k] > 0);
      const F = (s) => Math.floor(s.loot);
      if (!ok.length || ok.every((s) => Math.ceil(F(s) / units[k]) === s.n[k])) continue;
      const lo = Math.ceil(Math.max(...ok.map((s) => F(s) / s.n[k])));
      const hi = Math.min(...ok.map((s) => (s.n[k] > 1 ? F(s) / (s.n[k] - 1) : Infinity)));
      if (lo < hi && lo > units[k]) fix[k] = lo;
    }
    return fix;
  };

  // Nosnost flotily = počet × nosnost 1 lodi (čísla z karet stránky Flotila, s výzkumy). Neznámý typ lodi → null.
  const fleetCap = (shipN, units) => {
    let cap = 0;
    for (const [k, n] of Object.entries(shipN || {})) {
      if (!(units && units[k] > 0)) return null;
      cap += n * units[k];
    }
    return cap > 0 ? cap : null;
  };


  // Svaz ACS v liště flotil: „ACS“ je i text tlačítka „Vytvořit svaz“ (createAcsUnion) u každého útoku (21. 11. 2026),
  // proto se texty těch tlačítek (řádek má dvě: pro mobil a pro počítač) z řádku nejdřív odeberou.
  const hasAcs = (rowText, btnTexts) => /\bACS\b/.test([].concat(btnTexts || []).reduce((s, b) => s.replace(String(b), ''), String(rowText || '')));

  // ---- FS: suroviny pro čekající frontu (1.17.0) ----
  // Položku fronty, která ještě nezačala, hra platí až při startu: do neprázdné fronty jde přidat i to, na co teď nemáš
  // (kód stránky Budovy: canUpgrade = … && (queueCount > 0 || can_afford), ověřeno 22. 11. 2026).
  // items = [{ type, lvl, at: 'g:s:p' }]; next = { type: { level, cost } } = cena další úrovně za frontou z dat stránky,
  // z ní měřítko proti vzorci (u výzkumu 1, u budov může hra cenu upravit). Vrátí { 'g:s:p': { metal, crystal, deuterium, n, miss } }.
  // Planeta čekajícího výzkumu z bubliny karty: dřív text „… z planety Alfa [1:2:3]“, od 12/2026 HTML s „<span>Alfa [1:2:3]</span>“.
  const queueAt = (tip, rich) => ((/planety\s+(.+?\[\d+:\d+:\d+\])/.exec(tip || '') || />\s*([^<>]+\[\d+:\d+:\d+\])\s*</.exec(rich || '') || [])[1] || '')
    .replace(/&(amp|lt|gt|quot|#0?39);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"' }[k] || "'")).trim();
  // Kolik je v jedné frontě položek (běžící + čekající): count = údaj stránky, jinak nadpis „Fronta 3 / 10“. null = stránka má paralelní fronty.
  const queueTotal = (text, count) => { const m = /fronta\s*(\d+)\s*\/\s*\d+/i.exec(text || ''); return Number.isInteger(count) && count >= 0 ? count : m ? Number(m[1]) : null; };
  const queueNeed = (items, next) => {
    const out = {};
    for (const it of items || []) {
      if (!it || !it.at) continue;
      const o = out[it.at] || (out[it.at] = { metal: 0, crystal: 0, deuterium: 0, n: 0, miss: 0 });
      const c = levelCost(it.type, it.lvl);
      if (!c) { o.miss++; continue; } // cenu neumím spočítat: ukáže se jako upozornění
      const n = next && next[it.type];
      const ref = n && n.cost ? levelCost(it.type, n.level) : null;
      for (const r of RES) o[r] += Math.round(c[r] * (ref && ref[r] > 0 ? (Number(n.cost[r]) || 0) / ref[r] : 1));
      o.n++;
    }
    return out;
  };
  // Co si čekající fronta planety ještě vezme (stavby + výzkum zahájený odtud). all = uložené fronty podle id planety.
  // unknown = stránky, které je potřeba otevřít, aby fronta byla známá.
  const queueHold = (all, here) => {
    const q = { ...((all && all[here]) || {}) };
    if (!q.research && Object.values(all || {}).some((o) => o && o.tr)) q.research = { n: 0 }; // výzkum je jeden pro účet a tahle planeta v něm nic nemá
    const out = { keep: { metal: 0, crystal: 0, deuterium: 0 }, n: 0, miss: 0, what: [], unknown: [], ages: [q.tb, q.tr].filter((x) => x > 0), until: Infinity };
    for (const [k, name, page, at, end] of [['building', 'stavby', 'Budovy', q.tb, q.eb], ['research', 'výzkum', 'Výzkum', q.tr, q.er]]) {
      const v = q[k];
      if (!v || typeof v !== 'object') { out.unknown.push(page); continue; }
      RES.forEach((r) => { out.keep[r] += Number(v[r]) || 0; });
      out.n += Number(v.n) || 0;
      out.miss += Number(v.miss) || 0;
      // dokdy údaj platí: když skončí běžící položka, hra spustí další a strhne suroviny; bez známého konce 10 minut od čtení
      if (v.n > 0) { out.what.push(name + ': ' + v.n); out.until = Math.min(out.until, Number(end) > 0 ? Number(end) : (Number(at) || 0) + 6e5); }
    }
    return out;
  };
  // Řádek „volné“ v horní liště: '?' = frontu neznám (tenhle prohlížeč ji ještě nečetl), '≈' = nemusí sedět, '' = sedí.
  // Prázdná fronta čtená před víc než 10 minutami je ≈: mohl jsi do ní něco přidat na jiném zařízení.
  const freeMark = (h, now) => (!h.n && (h.unknown.length || h.miss) ? '?'
    : h.miss > 0 || h.unknown.length > 0 || now > h.until || (!h.n && now - Math.min(...h.ages) > 6e5) ? '≈' : '');
  // cost = co kupuju: u těchto surovin i záporné číslo (kolik chybí už na frontu), ostatní nákup neomezí
  const afterHold = (live, keep, cost) => Object.fromEntries(RES.map((r) => {
    const v = (Number(live && live[r]) || 0) - keep[r];
    return [r, cost && cost[r] > 0 ? v : Math.max(0, v)];
  }));
  // Max v Loděnici a Obraně: prev = počet před klikem, cur = co vyplnila hra (její Max, při druhém kliku 1), free = na kolik kusů stačí volné suroviny.
  // Přepíná jako hra: Max bez fronty → 1 → Max bez fronty.
  const unitMax = (prev, cur, free) => {
    const to = Math.max(1, Math.min(cur === 1 ? prev : cur, free));
    return prev === to ? 1 : to;
  };
  const unitsFor = (cost, free) => Math.min(...RES.filter((r) => cost[r] > 0).map((r) => Math.max(0, Math.floor(free[r] / cost[r]))));
  // Náklad pro FS bez surovin fronty: pořadí jako „Max Vše“ hry (deuterium, krystal, kov), z každé suroviny jen to,
  // co zbude nad frontou. avail.deuterium = deuterium pro náklad (hra už odečetla palivo), cap = volné místo lodí.
  const fsCargo = (avail, keep, cap) => {
    let left = Math.max(0, Math.floor(Number(cap) || 0));
    const o = {};
    for (const r of ['deuterium', 'crystal', 'metal']) {
      o[r] = Math.max(0, Math.min(left, Math.floor((Number(avail && avail[r]) || 0) - (Number(keep && keep[r]) || 0))));
      left -= o[r];
    }
    return o;
  };

  // Množství surovin od hráče: „500k“, „20M“, „1,5B“, „1.5b“, „2 mld“, „38.587.723“ → číslo; prázdné = 0, nesmysl = NaN.
  // Se zkratkou je čárka i tečka desetinná, jen tečka před přesně třemi číslicemi odděluje tisíce („1.500M“ = 1500M).
  const parseHaul = (s) => {
    const t = String(s == null ? '' : s).replace(/\s/g, '').toLowerCase();
    if (!t) return 0;
    const m = /^(\d[\d.,]*)(k|tis|m|mil|b|mld|t)?\.?$/.exec(t);
    if (!m) return NaN;
    if (!m[2]) return Number(m[1].replace(/[.,]/g, ''));
    const n = Number((m[1][0] === '0' ? m[1] : m[1].replace(/\.(?=\d{3}(\D|$))/g, '')).replace(',', '.'));
    return Math.round(n * { k: 1e3, tis: 1e3, m: 1e6, mil: 1e6, b: 1e9, mld: 1e9, t: 1e12 }[m[2]]);
  };
  // Převoz: kolik lodí po `unit` unese `total`; extra = Lodě navíc v %. need = potřeba, n = kolik jich na planetě opravdu je.
  const haulShips = (total, unit, have, extra) => {
    const base = total > 0 && unit > 0 ? Math.ceil(total / unit) : 0;
    const need = Math.ceil(base * (100 + (extra > 0 ? extra : 0)) / 100);
    return { need, n: Math.min(need, Math.max(0, Math.floor(Number(have) || 0))) };
  };

  // ---- Výpočet boje (1.16.0) ----
  // Data z detailů lodí/obrany a Wiki → Rychlopalba (22. 11. 2026), podrobně navrhy/boj-data.json a navrhy/boj-pravidla.md.
  // [zbraň, útok, štít, trup, kov, krystal, deuterium, kupole, název]
  const CG_U = {
    small_cargo: ['laser', 5, 10, 4000, 2000, 2000, 0, 0, 'Malá nákladní'], large_cargo: ['laser', 5, 25, 12000, 6000, 6000, 0, 0, 'Velká nákladní'],
    colony_ship: ['ion', 0, 100, 30000, 10000, 20000, 10000, 0, 'Kolonizační loď'], recycler: ['ion', 1, 10, 16000, 10000, 6000, 2000, 0, 'Recyklátor'],
    espionage_probe: ['laser', 0, 0, 1000, 0, 1000, 0, 0, 'Špionážní sonda'], solar_satellite: ['plasma', 0, 1, 2000, 0, 2000, 500, 0, 'Solární satelit'],
    light_fighter: ['laser', 50, 10, 4000, 3000, 1000, 0, 0, 'Lehká stíhačka'], heavy_fighter: ['laser', 150, 25, 10000, 6000, 4000, 0, 0, 'Těžká stíhačka'],
    cruiser: ['ion', 400, 50, 27000, 20000, 7000, 2000, 0, 'Křižník'], battleship: ['ion', 1000, 200, 60000, 45000, 15000, 0, 0, 'Bitevní loď'],
    battlecruiser: ['laser', 700, 400, 70000, 30000, 40000, 15000, 0, 'Bitevní křižník'], bomber: ['plasma', 1000, 500, 75000, 50000, 25000, 15000, 0, 'Bombardér'],
    destroyer: ['plasma', 2000, 500, 110000, 60000, 50000, 15000, 0, 'Destruktor'], death_star: ['plasma', 50000, 50000, 5000000, 5000000, 4000000, 1000000, 0, 'Hvězda smrti'],
    reaper: ['plasma', 2000, 700, 140000, 85000, 55000, 20000, 0, 'Reaper'], pathfinder: ['ion', 200, 100, 23000, 8000, 15000, 8000, 0, 'Pathfinder'],
    prospector: ['ion', 100, 100, 30000, 15000, 6000, 3000, 0, 'Prospektor'],
    rocket_launcher: ['laser', 80, 20, 2000, 2000, 0, 0, 0, 'Raketomet'], light_laser: ['laser', 65, 16, 1600, 1500, 500, 0, 0, 'Lehký laser'],
    heavy_laser: ['laser', 330, 80, 8000, 6000, 2000, 0, 0, 'Těžký laser'], ion_cannon: ['ion', 190, 130, 6400, 5000, 3000, 0, 0, 'Iontový kanón'],
    gauss_cannon: ['ion', 1280, 320, 32000, 20000, 15000, 2000, 0, 'Gauss kanón'], plasma_turret: ['plasma', 6000, 1480, 148000, 50000, 50000, 30000, 0, 'Plazmová věž'],
    small_shield_dome: ['ion', 1, 1600, 16000, 10000, 10000, 0, 1, 'Malá štítová kupole'], large_shield_dome: ['ion', 1, 16000, 60000, 30000, 80000, 0, 1, 'Velká štítová kupole'],
    emp_shield_dome: ['ion', 1, 20000, 400000, 50000, 80000, 15000, 1, 'EMP kupole'],
  };
  const CG_DEF = ['rocket_launcher', 'light_laser', 'heavy_laser', 'ion_cannon', 'gauss_cannon', 'plasma_turret', 'small_shield_dome', 'large_shield_dome', 'emp_shield_dome'];
  const CG_DEF_SET = new Set(CG_DEF);
  const CG_RF = {
    small_cargo: { espionage_probe: 5, solar_satellite: 5 }, large_cargo: { espionage_probe: 5, solar_satellite: 5 },
    colony_ship: { espionage_probe: 5, solar_satellite: 5 }, recycler: { espionage_probe: 5, solar_satellite: 5 },
    light_fighter: { espionage_probe: 5, solar_satellite: 5, gauss_cannon: 2 }, heavy_fighter: { small_cargo: 3, espionage_probe: 5, solar_satellite: 5 },
    cruiser: { espionage_probe: 5, solar_satellite: 5, light_fighter: 6, prospector: 3, rocket_launcher: 10 },
    battleship: { espionage_probe: 5, solar_satellite: 5, pathfinder: 5, ion_cannon: 2 },
    battlecruiser: { small_cargo: 3, large_cargo: 3, espionage_probe: 5, solar_satellite: 5, heavy_fighter: 4, cruiser: 4, battleship: 7 },
    bomber: { espionage_probe: 5, solar_satellite: 5, rocket_launcher: 20, light_laser: 20, heavy_laser: 10, ion_cannon: 3, gauss_cannon: 5, plasma_turret: 5 },
    destroyer: { espionage_probe: 5, solar_satellite: 5, battlecruiser: 2, prospector: 6, light_laser: 10, heavy_laser: 4 },
    death_star: { small_cargo: 10, large_cargo: 14, colony_ship: 27, recycler: 11, espionage_probe: 30, solar_satellite: 30, light_fighter: 6, heavy_fighter: 6, cruiser: 10, battleship: 8, battlecruiser: 5, bomber: 8, reaper: 3, pathfinder: 10, rocket_launcher: 8, light_laser: 8, heavy_laser: 5, ion_cannon: 5, gauss_cannon: 3 },
    reaper: { espionage_probe: 5, solar_satellite: 5, bomber: 4, destroyer: 3 },
    pathfinder: { espionage_probe: 5, solar_satellite: 5, light_fighter: 3, heavy_fighter: 2, cruiser: 3 }, prospector: { espionage_probe: 5, solar_satellite: 5 },
    light_laser: { small_cargo: 2, light_fighter: 4, heavy_fighter: 3 }, heavy_laser: { cruiser: 4, battlecruiser: 3, pathfinder: 2 },
    ion_cannon: { bomber: 6, reaper: 3 }, gauss_cannon: { battleship: 5, destroyer: 4 }, plasma_turret: { death_star: 2, reaper: 2 },
  };
  // Výzkum lodi (štít, trup): v bloku 5 úrovní stejný přírůstek, další blok o 0,5 % víc (úr. 10 = 7,5 %, 11 = 9 %, 21 = 27,5 %).
  // Součet 0,5 % × zaokr. nahoru (úroveň / 5) přes všechny úrovně, vzorcem: smyčka by u překlepu nebo podvrženého API klíče zasekla kartu.
  const cgResearch = (level) => { const n = Math.max(0, Math.min(1e6, Math.floor(level) || 0)), q = Math.floor(n / 5); return 0.005 * (q + 1) * (2.5 * q + n % 5); };
  // Vlastnosti jednotky s výzkumy (tvar attackerTech ze simulátoru hry); sedí na „Vylepšeno“ v detailu lodi.
  const cgStats = (k, tech) => {
    const u = CG_U[k];
    if (!u) return null;
    const t = tech || {};
    const cls = { laser: 0.03, ion: 0.04, plasma: 0.05 }[u[0]];
    const cmd = 1 + (Number((t.commanders || {})[k]) || 0) / 100;
    const sr = 1 + cgResearch(Number((t.ship_research || {})[k]) || 0);
    return {
      a: u[1] * (1 + 0.1 * (Number(t.weapons) || 0)) * (1 + cls * (Number(t[u[0]]) || 0)) * cmd,
      s: u[2] * sr * (1 + 0.1 * (Number(t.shield) || 0)) * cmd,
      h: u[3] * sr * (1 + 0.1 * (Number(t.armour) || 0)) * cmd,
    };
  };
  // Skupinový model boje (Bojové Paradigma): každá jednotka střílí na náhodnou jednotku nepřítele (skupina dostane palbu podle
  // počtu kusů – Wiki píše „náhodná skupina“, ale simulace hry 22. 11. 2026 to vyvrátily), palba na skupinu se sčítá
  // a trup skupiny je společná zásoba (přebytek se přelévá na sousedy). Štít pohltí nejvýš 90 % palby, výstřel pod 1 % štítu
  // cíle nic neudělá, rychlopalba přidá výstřely (šance 1 − 1/N), kupole pohltí palbu na ostatní obranu. 6 kol, střelba současně.
  // shortcut: počítá očekávané hodnoty (bez náhody a bez výbuchů pod 70 % trupu); přesnost se ladí podle simulátoru hry.
  // k = násobič škody na trupu (plošné výbuchy a šrapnel, Wiki je popisuje jen slovně); ladí se podle simulací hráče.
  // ma = násobič palby útočníka (0,8 = o 20 % slabší; rezerva pro „jistou výhru“).
  // Víc hráčů na straně (ACS, 1.53.0): att i def může být [{ fleet, tech }], každý má vlastní technologie. Ověřeno na skutečném útoku dvou
  // hráčů s Hvězdami smrti (19. 12. 2026): ztráty po kolech sedí do 1 %. perA = ztráty útočníků po hráčích.
  // memo = Map(technologie → vlastnosti jednotek) jednoho hledání (cgBest, cgMix): tisíce bitev se stejnými technologiemi je nepočítají znovu.
  const cgBattle = (att, def, techA, techD, k = 1, ma = 1, memo = new Map()) => {
    const stats = (t, tech) => {
      let m = memo.get(tech);
      if (!m) memo.set(tech, m = {});
      return m[t] || (m[t] = cgStats(t, tech));
    };
    const mk = (x, tech, m) => {
      const side = [];
      (Array.isArray(x) ? x : [{ fleet: x, tech }]).forEach((p, i) => {
        for (const t in p.fleet || {}) {
          const n = Number(p.fleet[t]);
          if (!CG_U[t] || !(n > 0)) continue;
          const st = stats(t, p.tech);
          side.push({ k: t, n0: n, n, hp: n * st.h, a: st.a * m, s: st.s, h: st.h, dome: !!CG_U[t][7], defense: CG_DEF_SET.has(t), rf: CG_RF[t] || {}, dmg: 0, absorb: 0, p: i });
        }
      });
      return side;
    };
    const A = mk(att, techA, ma);
    const D = mk(def, techD, 1);
    const live = (side) => side.filter((g) => g.n >= 0.5);
    const fire = (shooters, targets) => {
      let others = false, domes = false, domeMin = 0, ws = 0;
      for (const g of targets) { g.dmg = 0; if (g.dome) domes = true; else others = true; }
      const aimable = domes && others ? targets.filter((g) => !g.dome) : targets; // kupole jsou cílem, jen když nezbyla jiná jednotka
      // Střela slabší než 1 % štítu stojící kupole se o ni zastaví a na ostatní obranu se nedostane (dvě skutečné bitvy
      // s kupolemi, 17. 12. 2026: stíhačky na obranu nestřílely vůbec; odchylka klesla ze 7 % a 25 % pod 1 %).
      if (domes && others) for (const g of targets) if (g.dome) domeMin = Math.max(domeMin, 0.01 * g.s);
      // cíl = náhodná jednotka (váha = počet kusů ve skupině); ověřeno 22. 11. 2026: malé skupiny palbu neodvedou
      for (const t of aimable) ws += t.n;
      for (const s of shooters) {
        if (s.dome || s.a <= 0) continue;
        let again = 0;
        for (const t of aimable) { const r = s.rf[t.k]; if (r > 1) again += t.n * (1 - 1 / r); }
        const shots = s.n / (1 - Math.min(0.97, again / ws));
        for (const t of aimable) if (s.a >= 0.01 * t.s && (!t.defense || s.a >= domeMin)) t.dmg += shots * s.a * t.n / ws;
      }
      if (domes && others) {
        let aimed = 0, pool = 0;
        for (const g of targets) { if (g.dome) pool += g.n * g.s + g.hp; else if (g.defense) aimed += g.dmg; }
        const take = Math.min(aimed, pool);
        for (const g of targets) { if (g.dome) g.absorb = take * (g.n * g.s + g.hp) / pool; else if (g.defense && aimed > 0) g.dmg *= 1 - take / aimed; }
      }
    };
    let rounds = 0;
    for (let r = 1; r <= 6; r++) {
      const a = live(A), d = live(D);
      if (!a.length || !d.length) break;
      rounds = r;
      fire(a, d);
      fire(d, a);
      for (const side of [d, a]) for (const g of side) {
        if (g.absorb) { g.n = Math.max(0, g.n - g.absorb / (g.s + g.h)); g.hp = g.n * g.h; g.absorb = 0; continue; }
        if (!g.dmg) continue;
        g.hp = Math.max(0, g.hp - (g.dmg - Math.min(g.n * g.s, 0.9 * g.dmg)) * k);
        g.n = g.hp / g.h;
      }
    }
    const sum = (side) => {
      const out = {}, per = [];
      const loss = { metal: 0, crystal: 0, deuterium: 0 };
      side.forEach((g) => {
        const left = g.n >= 0.5 ? Math.round(g.n) : 0;
        const lost = g.n0 - left;
        const o = out[g.k] = out[g.k] || { n0: 0, left: 0, lost: 0 };
        o.n0 += g.n0; o.left += left; o.lost += lost;
        const u = CG_U[g.k];
        [loss, per[g.p] = per[g.p] || { metal: 0, crystal: 0, deuterium: 0 }].forEach((l) => { l.metal += lost * u[4]; l.crystal += lost * u[5]; l.deuterium += lost * u[6]; });
      });
      const all = (l) => ({ ...l, total: l.metal + l.crystal + l.deuterium, msu: msu(l) });
      return { out, loss: all(loss), per: [...per].map((l) => all(l || { metal: 0, crystal: 0, deuterium: 0 })) };
    };
    const a = sum(A);
    const d = sum(D);
    const aLive = live(A).length > 0;
    const dLive = live(D).length > 0;
    return { winner: aLive && !dLive ? 'A' : dLive && !aLive ? 'D' : 'draw', rounds, att: a.out, def: d.out, lossA: a.loss, lossD: d.loss, perA: a.per };
  };
  // Násobič plošné škody: 10 sedí na 40 skutečných bitev (17. 12. 2026: průměrná odchylka skupin 0,2 %, s 9,5 nebo 10,5 už 3,7 %)
  // i na 10 simulací ve hře. Proto se mění, jen když aspoň 5 záznamů ukáže, že 10 nesedí (medián nad 5 %) – hra změnila pravidla;
  // jedna divná simulace ho neposune.
  // Původně: nejlepší shoda s 10 simulacemi ve hře (22. 11. 2026: lodě, obrana, kupole,
  // rychlopalba, malá bitva, mix s malými skupinami). Doplněk ho dál dopočítá ze záznamů hráčových simulací (cgFitK): hledá k, při kterém
  // sedí ztráty obou stran (logaritmická chyba s podlahou 1 % ztrát bitvy, ať malé bitvy nepřehluší velké).
  // err = medián chyby (%) přes simulace, horší strana z útočníka a obránce.
  const CG_K = 10;
  const cgFitK = (list) => {
    // nejvýš posledních 30 (záznam to tak ukládá; strop i pro data ze zálohy)
    // malá bitva (náhoda) a chytré zaměřování (výpočet ho neumí) nesedí nikdy; učit se z nich by přesný výpočet jen zkazilo
    const cnt = (f) => Object.values(f).reduce((x, n) => x + (Number(n) || 0), 0);
    const rec = (Array.isArray(list) ? list.slice(-30) : []).filter((c) => c && c.a && c.df && c.ta && c.gl >= 0 && c.gd >= 0 && c.gl + c.gd > 0
      && Math.min(cnt(c.a), cnt(c.df)) >= 100 && !c.ta.smart_targeting && !(c.td && c.td.smart_targeting));
    if (!rec.length) return { k: CG_K, n: 0, err: null };
    const errs = (k) => rec.map((c) => {
      const r = cgBattle(c.a, c.df, c.ta, c.td || {}, k);
      const f = 0.01 * (c.gl + c.gd);
      return [Math.log((r.lossA.total + f) / (c.gl + f)), Math.log((r.lossD.total + f) / (c.gd + f))];
    });
    const sse = (k) => errs(k).reduce((s, [x, y]) => s + x * x + y * y, 0);
    const med = (k) => { const per = errs(k).map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))).sort((x, y) => x - y); return (Math.exp(per[Math.floor(per.length / 2)]) - 1) * 100; };
    let best = [CG_K, sse(CG_K)];
    if (rec.length >= 5 && med(CG_K) > 5) for (let k = 1; k <= 60; k += 0.5) { const e = sse(k); if (e < best[1]) best = [k, e]; }
    return { k: best[0], n: rec.length, err: Math.round(med(best[0])) };
  };
  // Plán pro každý bojový typ zvlášť (type = klíč lodi) a pro všechny bojové dohromady (type = 'all').
  // Pro každý: nejmenší vítězná velikost (půlením) a pár větších. Cíl (mode), výchozí podle hráče 22. 11. 2026:
  //  'loss'  = nejmenší ztráty; mezi flotilami se ztrátami nejvýš o 5 % vyššími vybere nejméně lodí, pak nejmenší palivo (1.24.0, Jakub),
  //  'cheap' = nejlevnější výhra: skóre ztráty + palivo, nejlevnější flotila se skóre nejvýš o 10 % horším,
  //  'few'   = nejméně lodí (při shodě nejlevnější).
  // Vrátí všechny plány { type, label, fleet, res, fuel, score } – první je nejlepší, ostatní podle ztrát.
  // Jistá výhra (sure): výpočet je průměr, hra hází kostkou – flotila na hranici vyhraje jen asi v polovině simulací
  // (22. 11. 2026: 316 Hvězd smrti „stačí“, hra 40 % výher, 60 % remíz). Proto musí vyhrát i s palbou × CG_SURE.
  // shortcut: rezerva 20 % odhadem; když hra ukáže méně než 100 %, snížit CG_SURE.
  const CG_SURE = 0.8;
  const cgBest = (avail, def, techA, techD, k = CG_K, fuelMsu = () => 0, mode = 'loss', sure = false, allies = []) => {
    const att = (f) => (allies.length ? [{ fleet: f, tech: techA }, ...allies] : f); // allies = další útočníci svazu [{ fleet, tech }], jejich flotila se nemění
    const combat = SIM_COMBAT.filter((t) => Number(avail[t]) > 0);
    const plans = [];
    const memo = new Map();
    const cost = (f) => Object.entries(f).reduce((x, [t, n]) => x + n * (CG_U[t][4] + CG_U[t][5] + CG_U[t][6]), 0);
    const count = (f) => Object.values(f).reduce((x, n) => x + n, 0);
    const run = (fleet) => {
      const res = cgBattle(att(fleet), def, techA, techD, k, 1, memo);
      const fuel = fuelMsu(fleet);
      const ok = res.winner === 'A' && (!sure || cgBattle(att(fleet), def, techA, techD, k, CG_SURE, memo).winner === 'A');
      return { fleet, res, fuel, ok, score: res.lossA.msu + fuel };
    };
    const pick = (c) => {
      if (mode === 'few') return [...c].sort((x, y) => count(x.fleet) - count(y.fleet) || cost(x.fleet) - cost(y.fleet))[0];
      if (mode === 'cheap') {
        const best = Math.min(...c.map((x) => x.score));
        const t = Math.max(best * 0.1, Math.max(...c.map((x) => x.res.lossD.msu)) * 0.002);
        return c.filter((x) => x.score <= best + t).sort((x, y) => cost(x.fleet) - cost(y.fleet))[0];
      }
      const min = Math.min(...c.map((x) => x.res.lossA.msu));
      const tol = Math.max(min * 0.05, Math.max(...c.map((x) => x.res.lossD.msu)) * 0.001);
      return c.filter((x) => x.res.lossA.msu <= min + tol).sort((x, y) => count(x.fleet) - count(y.fleet) || x.fuel - y.fuel || cost(x.fleet) - cost(y.fleet))[0];
    };
    const search = (make, type, label) => {
      if (!run(make(1)).ok) return;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (run(make(m)).ok) hi = m; else lo = m; }
      const c = [hi, hi * 1.15, hi * 1.35, hi * 1.7, hi * 2.2, hi * 3, hi * 4.5, hi * 7, 1].filter((f) => f <= 1).map((f) => run(make(f))).filter((x) => x.ok);
      if (c.length) plans.push({ type, label, ...pick(c) });
    };
    combat.forEach((t) => search((f) => ({ [t]: Math.max(1, Math.ceil(Number(avail[t]) * f)) }), t, 'jen ' + CG_U[t][8]));
    if (combat.length > 1) search((f) => Object.fromEntries(combat.map((t) => [t, Math.ceil(Number(avail[t]) * f)])), 'all', 'všechny bojové');
    if (!plans.length) return plans;
    const top = pick(plans);
    return [top, ...plans.filter((x) => x !== top).sort((x, y) => x.res.lossA.msu - y.res.lossA.msu || x.fuel - y.fuel)];
  };

  // Nejefektivnější mix (1.17.1): kombinace více typů lodí proti složení nepřítele. Lokální hledání nad výpočtem boje:
  // ze startů (plány cgBest) zkouší přidat / ubrat kousek každého typu a vyměnit kus jednoho typu za stejně drahý kus jiného
  // (tak najde protiváhy: rychlopalbu, štít proti slabé zbrani …). Kroky se zjemňují 25 % → 0,2 % dostupných lodí.
  // Cíl jako u cgBest: 'loss' = nejdřív nejmenší ztráty, pak v pásmu +5 % co nejméně lodí a nejmenší palivo;
  // 'cheap' = ztráty + palivo, pak v pásmu +10 % nejlevnější; 'few' = nejméně lodí. Mix nikdy nevyjde hůř než nejlepší start
  // v hlavní veličině (ztráty / ztráty + palivo / počet lodí).
  // shortcut: najde velmi dobrý mix, ne zaručeně nejlepší ze všech kombinací; strop 20000 bitev (obvykle 1000–4000, desítky ms).
  const cgMix = (avail, def, techA, techD, k = CG_K, fuelMsu = () => 0, mode = 'loss', starts = [], sure = false, allies = []) => {
    const att = (f) => (allies.length ? [{ fleet: f, tech: techA }, ...allies] : f);
    const pool = SIM_COMBAT.filter((t) => Number(avail[t]) > 0);
    if (!pool.length) return null;
    const one = (t) => CG_U[t][4] + CG_U[t][5] + CG_U[t][6];
    const cost = (f) => pool.reduce((x, t) => x + (f[t] || 0) * one(t), 0);
    const count = (f) => pool.reduce((x, t) => x + (f[t] || 0), 0);
    const memo = new Map(), seen = new Map();
    let evals = 0;
    const run = (f) => {
      const key = pool.map((t) => f[t] || 0).join(',');
      if (seen.has(key)) return seen.get(key);
      if (++evals > 20000) return null;
      const fleet = Object.fromEntries(pool.filter((t) => f[t] > 0).map((t) => [t, f[t]]));
      const res = cgBattle(att(fleet), def, techA, techD, k, 1, memo);
      const fuel = fuelMsu(fleet);
      const ok = res.winner === 'A' && (!sure || cgBattle(att(fleet), def, techA, techD, k, CG_SURE, memo).winner === 'A');
      const r = { fleet, res, fuel, ok, score: res.lossA.msu + fuel, cost: cost(fleet), count: count(fleet) };
      seen.set(key, r);
      return r;
    };
    const win = (x) => x.ok;
    const descend = (start, obj, ok) => {
      let cur = run(start);
      if (!cur || !ok(cur)) return null;
      for (const frac of [0.25, 0.1, 0.04, 0.015, 0.005, 0.002]) {
        const step = (t) => Math.max(1, Math.round(Number(avail[t]) * frac));
        const moves = [];
        for (const a of pool) {
          moves.push([[a, -step(a)]], [[a, step(a)]]);
          if (frac >= 0.1) for (const part of [0, 0.07, 0.3]) moves.push([[a, (n) => Math.floor(n * part)]]); // velký skok: typ pryč nebo jen zlomek (menší kroky přes horší střed nepřejdou)
          for (const b of pool) if (a !== b) moves.push([[a, -step(a)], [b, Math.max(1, Math.round(step(a) * one(a) / one(b)))]]);
        }
        for (let again = true; again;) {
          again = false;
          for (const mv of moves) {
            for (;;) { // krok, který pomohl, hned zkusí znovu (šetří pokusy: strop je společný pro všechny starty)
              const f = { ...cur.fleet };
              if (!mv.every(([t, d]) => { const n = f[t] || 0; f[t] = typeof d === 'function' ? d(n) : n + d; return f[t] !== n && f[t] >= 0 && f[t] <= Number(avail[t]); })) break;
              if (!pool.some((t) => f[t] > 0)) break;
              const c = run(f);
              if (!c) return cur; // strop bitev
              if (!ok(c) || obj(c) >= obj(cur) * (1 - 1e-4)) break; // zlepšení pod setinu procenta za krok nestojí
              cur = c;
              again = true;
            }
          }
        }
      }
      return cur;
    };
    const st = (starts || []).filter((s) => s && typeof s === 'object').slice(0, 4); // plány jsou od nejlepšího
    // i celá flotila a celá flotila bez jednoho typu: odtud najde mixy, ke kterým se od malých plánů nedostane
    [null, ...(pool.length > 1 ? pool : [])].forEach((skip) => st.push(Object.fromEntries(pool.filter((t) => t !== skip).map((t) => [t, Number(avail[t])]))));
    const bestOf = (list, obj) => list.filter(Boolean).sort((x, y) => obj(x) - obj(y))[0] || null;
    let r, fits = win;
    if (mode === 'few') {
      const o = (x) => x.count + x.cost * 1e-12;
      r = bestOf(st.map((s) => descend(s, o, win)), o);
    } else {
      const val = mode === 'cheap' ? (x) => x.score : (x) => x.res.lossA.msu;
      const o1 = mode === 'cheap' ? val : (x) => x.res.lossA.msu + x.fuel * 1e-6;
      const r1 = bestOf(st.map((s) => descend(s, o1, win)), o1);
      if (!r1) return null;
      // pásmo pro levnější flotilu, ale nikdy horší než nejlepší start (jinak by mix prohrál s jedním typem lodi)
      const startVal = Math.min(...st.map(run).filter((x) => x && win(x)).map(val));
      const band = mode === 'cheap' ? [0.1, 0.002] : [0.05, 0.001]; // jako u cgBest: větší z obou, ne součet (dřív vyšly ztráty až o 12 % nad minimem)
      const lim = Math.min(startVal, val(r1) + Math.max(val(r1) * band[0], r1.res.lossD.msu * band[1]));
      // loss: počet lodí rozhoduje; palivo jen při shodě (fuel / (fuel + 1) < 1 nepřebije ani 1 loď)
      const o2 = mode === 'cheap' ? (x) => x.cost : (x) => x.count + x.fuel / (x.fuel + 1);
      // lokální hledání nemusí dojít k menšímu startu (krok je zlomek dostupných lodí) → vezmi i start ze stejného pásma
      fits = (x) => win(x) && val(x) <= lim;
      r = bestOf([descend(r1.fleet, o2, fits) || r1, ...st.map(run).filter((x) => x && fits(x))], o2);
    }
    // typ, bez kterého to vyjde stejně, pryč (jinak by v mixu zůstávalo „1× Křižník“)
    if (r) for (const t of pool) if (r.fleet[t] && r.count > r.fleet[t]) { const c = run({ ...r.fleet, [t]: 0 }); if (c && fits(c)) r = c; }
    return r && { type: 'mix', label: 'nejefektivnější mix', fleet: r.fleet, res: r.res, fuel: r.fuel, score: r.score, evals };
  };

  // ---- Palivo (1.16.0) ----
  // Spotřeba lodí bez výzkumů (stránka Porovnat, base.fuel). Vzorec změřený proti výpočtu hry ve Flotile 22. 11. 2026:
  // palivo = Σ počet · spotřeba · vzdálenost / 35000 · (rychlost % / 100 + 1)² · F, F = úspora z výzkumů (bitevní loď a Reaper 0,696).
  // shortcut: jedno F pro všechny lodě (stíhačka má 0,708, chyba do 2 %); F se dorovná z čísla hry ve Flotile.
  const CG_FUEL = { small_cargo: 10, large_cargo: 50, colony_ship: 1000, recycler: 300, espionage_probe: 1, light_fighter: 20, heavy_fighter: 75, cruiser: 300, battleship: 500, battlecruiser: 250, bomber: 1000, destroyer: 1000, death_star: 1, reaper: 1100, pathfinder: 300, prospector: 500 };
  const CG_FUEL_F = 0.696;
  // Vzdálenost jako ve hře: jiná galaxie 20000 na galaxii, jiný systém 2700 + 95 na systém, jiná pozice 1000 + 5 na pozici.
  // Kdy poslat recyklátory na pole trosek po útoku. Musí dorazit AŽ PO bitvě (dřív odletí prázdné):
  // odeslat nejdřív v sendAt = dopad − let + 10 s rezerva; upozornit lead minut předem.
  // at/now v ms, recSec = doba letu recyklátorů v sekundách, leadMin v minutách.
  // state: wait → prep (připrav se) → send (pošli teď) → after (bitva proběhla, poslat jde dál).
  const recPlan = (at, now, recSec, leadMin) => {
    const sendAt = at - recSec * 1000 + 10000;
    const remindAt = sendAt - leadMin * 60000;
    return { sendAt, remindAt, state: now < remindAt ? 'wait' : now < sendAt ? 'prep' : now < at ? 'send' : 'after' };
  };
  // Doba letu (s) při 100 % podle vzdálenosti (jako cgDist) a rychlosti lodi. Konstanty změřené ve hře (Aurora,
  // 22. 11. 2026): recyklátor 18 785 → 1045: 525 s, 4315: 1063 s, 7355: 1388 s, 20000: 2287 s; Hvězda smrti 1 364 →
  // 4315: 3940 s, 1045: 1940 s (odchylka ≤ 0,6 s).
  // 1.23.1: vzorec jako OGame, přesně v Aurora (flotila ×5) i Atlas (×3, i při 50 %): (3500·√10 · 100/% · √(d/v) + 10) / k, nahoru.
  const flightSec = (dist, speed, k = 5, pct = 100) => Math.ceil((3500 * Math.sqrt(10) * 100 / pct * Math.sqrt(dist / speed) + 10) / k);
  // Rychlost flotily vesmíru (lobby 5. 12. 2026). Naučená hodnota ze stránky Flotila má přednost.
  const FLEET_K = { aurora: 5, atlas: 3, draco: 6, polaris: 2, nexus: 4 };
  const CG_GAL = { aurora: 5, atlas: 4 }; // počet galaxií; na stránce Flotila ho řekne pole Galaxie (max)
  // k z doby letu, kterou ukáže hra (vmin = nejpomalejší vybraná loď). Krátký let je nepřesný → 0.
  const learnK = (dist, vmin, pct, t) => {
    if (!(t > 300 && vmin > 0 && dist > 0 && pct > 0)) return 0;
    const k = (3500 * Math.sqrt(10) * 100 / pct * Math.sqrt(dist / vmin) + 10) / t;
    return k > 0.5 && k < 50 ? Math.round(k * 10) / 10 : 0;
  };
  // Trosky a počet recyklátorů: trosky ze zprávy + flotila piráta nebo pirátů na základně × 70 %; u hráče jen trosky ze zprávy.
  // 70 % = Wiki → Piráti a bojová zpráva „Lodě 70,0%“ (Atlas, 20. 12. 2026; dřív 65 %). U základny platí vždy plná míra.
  // rate = skutečný podíl i s Bojovou analýzou (debRate): po 60 pirátech za den klesá, při události trosek roste.
  // units.recycler = nosnost jednoho recyklátoru (ze stránky Flotila)
  // me = { fleet, tech } první vlny: když jde bitva spočítat, jsou v troskách i moje ztracené lodě a vrátí se sure: true
  const debrisRec = (spy, units, extra = 0, me = null, rate = 0.7) => {
    const npc = !!spy && (spy.pir || spy.post || spy.ali);
    const b = npc && me ? battleDebris(spy.api, me.fleet, me.tech, rate) : null;
    const debris = spy ? (spy.deb > 0 ? spy.deb : 0) + (b !== null ? b : npc && spy.fleet > 0 ? spy.fleet * rate : 0) : 0;
    const cap = units && units.recycler > 0 ? units.recycler : 0;
    return { debris, n: debris > 0 && cap ? Math.ceil(debris * (1 + extra / 100) / cap) : 0, ...(b !== null ? { sure: true } : {}) };
  };
  // API klíč ze špionáže („coords;g:s:p|číslo;hodnota|…“, čísla ze simulátoru hry) → jednotky a technologie obránce.
  // null = nejde z něj počítat: chybí technologie (málo sond), neznámá loď nebo chytré zaměřování (602).
  const API_UNIT = { 1: 'small_cargo', 2: 'large_cargo', 3: 'colony_ship', 4: 'recycler', 5: 'espionage_probe', 6: 'solar_satellite', 7: 'light_fighter', 8: 'heavy_fighter', 9: 'cruiser', 10: 'battleship', 11: 'battlecruiser', 12: 'bomber', 13: 'destroyer', 14: 'death_star', 15: 'reaper', 16: 'pathfinder', 17: 'prospector',
    101: 'rocket_launcher', 102: 'light_laser', 103: 'heavy_laser', 104: 'ion_cannon', 105: 'gauss_cannon', 106: 'plasma_turret', 107: 'small_shield_dome', 108: 'large_shield_dome', 109: 'emp_shield_dome' };
  const API_TECH = { 202: 'laser', 203: 'ion', 205: 'plasma', 209: 'weapons', 210: 'shield', 211: 'armour' };
  const API_CMD = { 604: 'light_fighter', 605: 'heavy_fighter', 606: 'cruiser', 607: 'battleship', 608: 'battlecruiser', 609: 'bomber', 610: 'destroyer', 611: 'death_star', 612: 'reaper' };
  const parseApi = (api) => {
    if (typeof api !== 'string' || !/^coords;/.test(api)) return null;
    const fleet = {}, tech = { commanders: {}, ship_research: {} };
    for (const seg of api.split('|').slice(1)) {
      const [id, n] = seg.split(';').map(Number);
      if (!(id > 0) || !(n > 0)) continue;
      if (API_UNIT[id]) fleet[API_UNIT[id]] = n;
      else if (id < 200 || id === 602) return null;
      else if (API_TECH[id]) tech[API_TECH[id]] = n;
      else if (API_CMD[id]) tech.commanders[API_CMD[id]] = n;
      else if (id > 700 && API_UNIT[id - 700]) tech.ship_research[API_UNIT[id - 700]] = n;
    }
    return Object.keys(fleet).length && (tech.weapons || tech.shield || tech.armour) ? { fleet, tech } : null;
  };
  // Trosky z bitvy: 70 % ceny zničených lodí obou stran (ověřeno na 3 bitvách 20. 12. 2026). null = nejde spočítat.
  // shortcut: trosky z obrany nepočítá (30 %, část se opraví); piráti na základně obranu nemají.
  const battleDebris = (api, fleet, tech, rate = 0.7) => {
    const d = parseApi(api);
    if (!d || !fleet || !Object.keys(fleet).length || Object.keys(fleet).some((k) => !CG_U[k]) || !tech || !(tech.weapons > 0) || tech.smart_targeting) return null;
    const r = cgBattle(fleet, d.fleet, tech, d.tech, CG_K);
    const cost = (side) => Object.entries(side).reduce((s, [k, o]) => s + (CG_DEF.includes(k) ? 0 : o.lost * (CG_U[k][4] + CG_U[k][5] + CG_U[k][6])), 0);
    return rate * (cost(r.att) + cost(r.def));
  };
  // gal = počet galaxií: galaxie jsou do kruhu (z 5 do 1 je 1 skok, ověřeno doba letu 7. 12. 2026); 0 = neznám, bez kruhu.
  // Systémy taky: ze 83 do 480 je to 102 systémů, ne 397 (Atlas, výpočet hry 16. 12. 2026).
  // shortcut: 499 systémů napevno; kdyby je vesmír měl jinak, číst max z pole Systém.
  const CG_SYS = 499;
  const ring = (a, b, n) => { const d = Math.abs(a - b); return n > 0 ? Math.min(d, Math.abs(n - d)) : d; };
  const cgDist = (a, b, gal = 0) => (a[0] !== b[0] ? 20000 * ring(a[0], b[0], gal) : a[1] !== b[1] ? 2700 + 95 * ring(a[1], b[1], CG_SYS) : a[2] !== b[2] ? 1000 + 5 * Math.abs(a[2] - b[2]) : 5);
  // 1.23.1 (změna hry 1. 12. 2026): ve smíšené flotile letí rychlejší loď rychlostí nejpomalejší → faktor (% · √(vmin/v) + 1)².
  // speeds = rychlosti lodí ze stránky Flotila; když některá chybí, počítá se každá loď svou rychlostí (jako dřív).
  // Hra výsledek zaokrouhlí a přičte 1 (Atlas 5. 12. 2026: 11 flotil, všechny přesně).
  const cgFuelBase = (fleet, dist, speed = 100, speeds) => {
    const ts = Object.entries(fleet || {}).filter(([, n]) => Number(n) > 0);
    const vmin = speeds && ts.length && ts.every(([t]) => speeds[t] > 0) ? Math.min(...ts.map(([t]) => speeds[t])) : 0;
    return ts.reduce((x, [t, n]) => x + Number(n) * (CG_FUEL[t] || 0) * (speed / 100 * (vmin ? Math.sqrt(vmin / speeds[t]) : 1) + 1) ** 2, 0) * dist / 35000;
  };
  const cgFuel = (fleet, dist, f = CG_FUEL_F, speed = 100, speeds) => { const b = cgFuelBase(fleet, dist, speed, speeds); return b > 0 ? Math.round(b * f) + 1 : 0; };

  // Lodě, které počítáme jako bojové (návrhy flotily z nich).
  // Pathfinder od 1.17.1 (útok 832, rychlopalba na křižník a stíhačky; hráč 22. 11. 2026).
  const SIM_COMBAT = ['light_fighter', 'heavy_fighter', 'cruiser', 'battleship', 'battlecruiser', 'bomber', 'destroyer', 'death_star', 'reaper', 'pathfinder'];

  // ---- Odpočet vlny (1.12.0) ----
  // Simulátor (27. 12. 2026, wiki hry): trosky = zničené lodě × podíl + skutečně ztracená obrana × 30 %. Bojová analýza vedoucího
  // útočníka přidá k oběma 1 bod za úroveň. Obrana se z 50 % obnoví (Akademie +2 body za úroveň, guvernér × 0,5 % za úroveň);
  // kupole a obrana pirátů (npc) ne. r = výsledek cgBattle, rate = podíl z lodí v %.
  // shortcut: podíl z obrany je pevně 30 %; dát na výběr, až ho některý vesmír změní.
  const simDebris = (r, techA, techD, rate, npc) => {
    const lv = (t, k) => Math.max(0, Number(t && t[k]) || 0), ca = Math.min(5, lv(techA, 'combat_analysis'));
    const back = npc ? 0 : Math.min(1, (0.5 + 0.02 * Math.min(5, lv(techD, 'defense_rebuild'))) * (1 + 0.005 * lv(techD, 'governor_defense_rebuild')));
    const part = (k) => (CG_DEF_SET.has(k) ? (30 + ca) * (/dome/.test(k) ? 1 : 1 - back) : Math.min(100, rate + ca)) / 100;
    return [r.att, r.def].reduce((s, side) => s + Object.entries(side).reduce((x, [k, o]) => x + o.lost * part(k) * (CG_U[k] ? CG_U[k][4] + CG_U[k][5] + CG_U[k][6] : 0), 0), 0);
  };
  // Nosnost recyklátoru z výzkumů: Hyperprostor 5 % za úroveň × výzkum lodi (3× bonus štítu a trupu) × velitel 1 % za úroveň.
  // Ověřeno na kartě ve Flotile (98 831). Účinnost recyklátoru (Akademie, 4 %) se sčítá s velitelem: neověřeno, opatrnější varianta.
  const recCap = (t) => {
    const n = (x) => Math.max(0, Number(x) || 0), o = t || {};
    return Math.round(20000 * (1 + 0.05 * n(o.hyperspace)) * (1 + 3 * cgResearch(n((o.ship_research || {}).recycler))) * (1 + 0.04 * n(o.recycler_efficiency) + 0.01 * n(o.recycler_commander)));
  };

  // Podíl trosek z lodí v % bez Bojové analýzy (ca). Pravidla hry z 27. 12. 2026, ověřená na 149 bojových zprávách:
  // základ 70 %, při události „Bonus z trosek“ její číslo; piráti: po denním limitu (60) za každého dalšího −2 body, nejmíň 20 %,
  // nuluje se v 00:00 UTC; mimozemšťané z hvězdné mapy: základ + bonus mapy. Základny mají vždy plnou míru.
  // o = uložená čísla ze stránek { pir: { n, lim, pct, t }, map: { 'g:s:p': [bonus, t] }, ev: [[od, do, %]] }, hits = kolik dalších pirátů od té doby, rep = na tohoto už dnes útok dopadl (znovu se nepočítá)
  const debPct = (o, kind, c, now, ca = 0, hits = 0, rep = false) => {
    const ev = (Array.isArray(o.ev) ? o.ev : []).find((e) => Array.isArray(e) && e[0] <= now && now < e[1] && e[2] > 0 && e[2] <= 100);
    const base = ev ? ev[2] : 70, evT = ev ? 'událost ' + base + ' %' : '';
    if (kind === 'ali') {
      const m = o.map && o.map[c], b = Array.isArray(m) && m[0] > 0 && m[0] <= 100 ? m[0] : 0;
      return { pct: Math.min(100, base + b), why: m ? (b ? 'mapa +' + b + ' %' : evT) : 'bonus mapy neznám, otevři Hvězdné mapy → Vlny' };
    }
    if (kind !== 'pir') return { pct: base, why: evT };
    const p = o.pir, ok = !!p && [p.n, p.lim, p.pct, p.t].every((x) => typeof x === 'number' && x >= 0) && Math.floor(p.t / 864e5) === Math.floor(now / 864e5);
    if (!ok) return { pct: base, why: evT || 'dnešní počet pirátů neznám, otevři stránku Piráti' };
    const over = (h, next = 1) => Math.max(0, p.n + h + next - p.lim);
    // číslo ze stránky platí, dokud je čerstvé (událost mohla mezitím začít nebo skončit)
    const full = now - p.t < 36e5 ? p.pct - ca + 2 * over(0) : base;
    return { pct: Math.min(100, Math.max(20, full - 2 * over(hits, rep ? 0 : 1))), why: 'dnes ' + (p.n + hits) + '/' + p.lim + ' pirátů', n: p.n + hits, lim: p.lim };
  };
  // Útoky, které hra do denního limitu pirátů počítá: ne na Pirátského krále a ne na piráta bez lodí (už zničený, trosky 0; ověřeno 29. 12. 2026 na 101 zprávách).
  // imp = [cíl, dopad], nil = útoky s nulovými troskami podle zpráv, spy = { cíl: { king, fleet, def, at: kdy špionáž } }
  // shortcut: zničeného piráta bez zprávy i špionáže nepozná a počítá ho do dalšího otevření stránky Piráti nebo Zpráv.
  const pirReal = (imp, nil, spy) => imp.filter(([x, at]) => {
    const s = spy[x] || {};
    return !s.king && !(s.fleet === 0 && s.def === 0 && at > s.at && at - s.at < 864e5) && !nil.some(([y, t]) => y === x && Math.abs(t - at) < 3000);
  });
  // Kolik pirátů přibylo k číslu ze stránky Piráti (since). Hra počítá piráta jednou za den, při prvním dopadu.
  // imp = moje útoky [cíl, dopad] minulé i letící. landed = už dopadli, all = i s letícími; hits a rep patří útoku na c, který dopadne příště.
  const pirHits = (imp, since, now, c = '') => {
    const day = Math.floor(now / 864e5), first = {}, list = imp.filter(([x, at]) => x && Math.floor(at / 864e5) === day);
    list.forEach(([x, at]) => { if (!(first[x] <= at)) first[x] = at; });
    const num = (till) => Object.values(first).filter((at) => at > since && at <= till).length;
    const next = Math.min(Infinity, ...list.filter(([x, at]) => x === c && at > now).map(([, at]) => at)), rep = first[c] < next;
    return { landed: num(now), all: num(Infinity), hits: num(next) - (first[c] === next && next > since ? 1 : 0), rep };
  };
  // Kdy poslat recyklátory a kdy útok, aby recyklátory dorazily až po bitvě (rezerva 10 s jako recPlan).
  // atk, rec = doba letu v s (0 = neznám); flyAtk, flyRec = kdy na cíl dorazí to, co už letí (ms, 0 = neletí)
  const recWhen = ({ atk, rec, now, flyAtk = 0, flyRec = 0 }) => {
    const gap = 10000;
    if (flyAtk && flyRec) return { k: flyRec > flyAtk ? 'ok' : 'early', atkAt: flyAtk, recAt: flyRec };
    if (flyAtk) return rec > 0 ? { k: 'send', atkAt: flyAtk, at: Math.max(now, recPlan(flyAtk, now, rec, 0).sendAt) } : null;
    if (!(atk > 0)) return null;
    if (flyRec) { const at = flyRec - gap - atk * 1000; return at >= now ? { k: 'atkBy', at, recAt: flyRec } : { k: 'late', recAt: flyRec, atkAt: now + atk * 1000 }; }
    if (!(rec > 0)) return null;
    const d = atk + gap / 1000 - rec;
    return d > 0 ? { k: 'after', sec: d } : { k: 'first', sec: -d };
  };
  // Nejvýnosnější útok na jednoho piráta: z nejbližší planety, odkud se dá jistě vyhrát, typ lodí s největším ziskem za hodinu.
  // Zisk = kořist první vlny + trosky − ztracené lodě − palivo (i recyklátorů); hodina = cesta tam i zpět pomalejší z obou flotil.
  // x = { def, techD, loot, deb = trosky, které tam už leží, to: [g, s, p], mine: [{ c: [g, s, p], ships }], tech, speeds, fk, gal, f, rate, k, extra }
  const raidPlan = (x) => {
    const mine = x.mine.map((p) => ({ p, d: cgDist(p.c, x.to, x.gal) })).sort((a, b) => a.d - b.d);
    for (const { p, d } of mine) {
      const avail = Object.fromEntries(SIM_COMBAT.filter((t) => p.ships[t] > 0 && x.speeds[t] > 0).map((t) => [t, p.ships[t]]));
      if (!Object.keys(avail).length) continue;
      const fuel = (fleet) => cgFuel(fleet, d, x.f, 100, x.speeds), fly = (v) => flightSec(d, v, x.fk);
      const best = cgBest(avail, [{ fleet: x.def, tech: x.techD }], x.tech, {}, x.k, (fl) => msu({ deuterium: fuel(fl) }), 'cheap', true).filter((b, i, l) => b.type !== 'all' || l.length === 1).map((b) => {
        const debris = simDebris(b.res, x.tech, x.techD, x.rate, true) + (x.deb || 0), rec = Math.ceil(debris * (1 + (x.extra || 0) / 100) / recCap(x.tech));
        const sec = fly(Math.min(...Object.keys(b.fleet).map((t) => x.speeds[t]))), all = Math.max(sec, rec && x.speeds.recycler > 0 ? fly(x.speeds.recycler) : 0);
        const profit = x.loot + debris - b.res.lossA.total - fuel(b.fleet) - (rec ? fuel({ recycler: rec }) : 0);
        return { from: p, type: b.type, fleet: b.fleet, debris, rec, sec, profit, perH: profit / (2 * all / 3600) };
      }).sort((a, b) => b.perH - a.perH)[0];
      if (best) return best;
    }
    return null;
  };

  // ---- Hvězdné mapy (1.63.0) ----
  // Co udělat na mapě teď. m = { n, kill, end, t = kdy jsem ji četl, w: { i, st: 'ready' | 'live', c } }, spied = vlna je vyšpehovaná,
  // atkAt = dopad letícího útoku, hitAt = poslední známý dopad na její souřadnice (ms, 0 = není)
  const mapStep = (m, { now, spied = false, atkAt = 0, hitAt = 0 }) => {
    if (!(m.end > now)) return 'end';
    if (!m.w || (m.w.st === 'live' && !m.w.c)) return 'open';
    if (m.w.st === 'ready') return 'call';
    if (atkAt > now) return 'fly';
    if (hitAt > m.t && hitAt <= now) return 'look';
    return spied ? 'atk' : 'spy';
  };
  // Čas (ms) na zbývající vlny jednou flotilou: mezi útoky se musí vrátit domů, po posledním už ne. sec = let tam.
  const mapNeed = (left, sec, now, atkAt = 0) => (!(left > 0 && sec > 0) ? 0 : atkAt > now ? atkAt - now + 2 * (left - 1) * sec * 1000 : (2 * left - 1) * sec * 1000);
  // Pirátské sloty: kolik různých pirátů drží slot. Uvolní se, až se od piráta vrátí poslední útok (lišta má i řádek návratu).
  const pirSlots = (rows, isPir, now) => {
    const by = {};
    rows.forEach((f) => { if (f.atk && !f.ally && !f.post && f.at > now && isPir(f.to)) by[f.to] = Math.max(by[f.to] || 0, f.at); });
    const list = Object.entries(by).sort((a, b) => a[1] - b[1]);
    return { n: list.length, first: list[0] || null };
  };

  // Trosky po útocích na vlny mapy: { 'g:s:16': { at: dopad, n: recyklátorů, from, done, off } } nejdéle den po dopadu.
  // rows = moje flotily u vln; need(f) = kolik recyklátorů, est(f) = kdy byla vracející se flotila na cíli.
  // Karta se starou lištou o útoku neví: budoucí záznam ruší jen odvolaný útok (vrací se dřív, než měl dopadnout).
  const recDue = (old, rows, now, need, est) => {
    const out = {}, atk = rows.filter((f) => f.atk);
    Object.entries(old || {}).forEach(([c, d]) => { if (d && Math.abs(now - d.at) < 864e5 && !(d.at > now && atk.some((f) => f.back && f.to === c))) out[c] = { ...d }; });
    atk.filter((f) => !f.back && f.at > now).sort((a, b) => b.at - a.at).forEach((f) => { out[f.to] = { at: f.at, n: need(f) || ((old || {})[f.to] || {}).n || 0, from: f.from }; });
    rows.forEach((f) => { const d = out[f.to]; if (d && isRecRow(f) && (f.back ? est(f) : f.at) > d.at) d.done = true; });
    return out;
  };
  const isRecRow = (f) => !f.atk && (/trosek|recycl|harvest/i.test(f.mission) || f.shipN.recycler > 0);

  // Druh vlny: mise Sběr trosek = recyklátory, jen MT a VT = sběrná, cokoli jiného = ničivá (hráč 21. 11. 2026).
  const waveKind = (ships, mission) => {
    if (/harvest|sběr trosek|recykl/i.test(String(mission || ''))) return 're';
    const k = Object.keys(ships || {}).filter((x) => ships[x] > 0);
    return k.length && k.every((x) => x === 'small_cargo' || x === 'large_cargo') ? 'sb' : 'ni';
  };
  // Výchozí odstup (s): ničivá před první letící sběrnou −3, jinak +3 po poslední vlně.
  const waveDefGap = (kind, flights) => (kind === 'ni' && flights.some((w) => w.kind === 'sb') ? -3 : 3);
  // Cíl dopadu (ms). flights = [{kind, at}], gap v s (záporný = před), exact = ručně zadaný čas v ms nebo null.
  // Odstup se měří od: ničivá → první sběrná (když letí), recyklátory → poslední útok, jinak poslední vlna.
  const waveAim = (kind, flights, gap, exact) => {
    const fly = [...flights].sort((a, b) => a.at - b.at);
    if (!fly.length) return null;
    if (exact !== null && exact !== undefined && !isNaN(exact)) {
      const ref = [...fly].reverse().find((w) => w.at <= exact) || fly[0];
      return { at: exact, ref, n: fly.indexOf(ref) + 1, before: false, why: 'exact' };
    }
    const sb = kind === 'ni' ? fly.find((w) => w.kind === 'sb') : null;
    const atk = kind === 're' ? fly.filter((w) => w.kind !== 're') : fly;
    const ref = sb || atk[atk.length - 1];
    if (!ref) return null;
    return { at: ref.at + gap * 1000, ref, n: fly.indexOf(ref) + 1, before: gap < 0, why: sb ? 'first-sb' : kind === 're' ? 'last-atk' : 'last' };
  };
  // Okno dopadu 1 s: po referenční vlně (i „přesně“) [cíl, cíl + 1 s), před ní [cíl − 1 s, cíl).
  const waveWindow = (aim) => (aim.before ? [aim.at - 1000, aim.at] : [aim.at, aim.at + 1000]);

  // ---- Statistiky (1.11.0): denní součty ze zpráv ----
  // Suroviny ze zprávy podle ikon, ne podle textu: hra nulovou surovinu vynechá a jazyk i oddělovač tisíců si hráč volí.
  const icoNum = (i) => parseNum(i?.nextElementSibling?.textContent) || 0;
  const iconRes = (box) => Object.fromEntries(RES.map((k) => [k, icoNum(box?.querySelector('.resource-icon.' + k))]));
  const resOrNull = (v) => (v.metal + v.crystal + v.deuterium > 0 ? v : null);
  // Výsledek expedice; empty = nenašla nic.
  // o = druh: res (suroviny), ships (lodě), dm (temná hmota), tech (mimozemské znalosti), nothing (nic), other (vše ostatní).
  const parseExpedition = (title, it, empty) => {
    const res = iconRes(it), dm = icoNum(it.querySelector('.resource-icon.dark-matter')), ships = {}, n = {};
    it.querySelectorAll('.ship-icon').forEach((i) => {
      if (!/^\s*\d[\d.,]*\s*$/.test(i.nextElementSibling?.textContent || '')) return; // nalezený velitel má ikonu lodě taky, ale bez počtu
      const k = [...i.classList].find((c) => Object.hasOwn(CG_U, c)), name = i.getAttribute('data-tooltip') || (k && CG_U[k][8]);
      if (name) ships[name] = (ships[name] || 0) + icoNum(i);
      if (k) n[k] = (n[k] || 0) + icoNum(i);
    });
    return { o: Object.keys(ships).length ? 'ships' : resOrNull(res) ? 'res' : dm ? 'dm' : /znalosti/i.test(title || '') ? 'tech' : empty ? 'nothing' : 'other', ...res, dm, sv: shipsCost(n), ships };
  };
  // Sběr trosek: první rámeček bez lodí je „Sesbíráno“, druhý „Zbývající trosky“. null = nic nesesbíráno.
  const parseHarvest = (it) => resOrNull(iconRes([...it.querySelectorAll('.p-3')].find((b) => !b.querySelector('.ship-icon'))));
  // Těžba asteroidu: vytěžená ruda. null = ve zprávě není.
  const parseAsteroid = (it) => resOrNull(iconRes(it));
  // Den: e = expedice, r = nájezdy (moje útoky), h = sběr trosek, a = těžba asteroidů, f = spotřeba deuteria při odeslání flotil
  const emptyDay = () => ({
    e: { n: 0, metal: 0, crystal: 0, deuterium: 0, dm: 0, sv: 0, o: {}, ships: {} },
    r: { n: 0, metal: 0, crystal: 0, deuterium: 0, loss: 0 },
    h: { n: 0, metal: 0, crystal: 0, deuterium: 0 },
    a: { n: 0, metal: 0, crystal: 0, deuterium: 0 },
    f: { n: 0, deuterium: 0 },
  });
  // poškozená nebo starší data doplní na úplný tvar
  const fixDay = (d) => {
    const out = emptyDay();
    if (!d || typeof d !== 'object') return out;
    for (const k of Object.keys(out)) if (d[k] && typeof d[k] === 'object') {
      for (const f of Object.keys(out[k])) if (typeof d[k][f] === typeof out[k][f] && d[k][f] !== null) out[k][f] = d[k][f];
    }
    return out;
  };
  const addStat = (day, kind, v) => {
    const s = day[kind];
    s.n++;
    for (const k of ['metal', 'crystal', 'deuterium', 'dm', 'sv', 'loss']) if (k in s && v[k] > 0) s[k] += v[k];
    if (kind === 'e') {
      s.o[v.o] = (s.o[v.o] || 0) + 1;
      for (const [k, n] of Object.entries(v.ships || {})) s.ships[k] = (s.ships[k] || 0) + n;
    }
    return day;
  };
  const sumDays = (list) => {
    const out = emptyDay();
    list.forEach((d) => {
      for (const kind of Object.keys(out)) {
        const s = out[kind];
        for (const k of Object.keys(s)) {
          if (typeof s[k] === 'number') s[k] += d[kind][k] || 0;
          else for (const [x, n] of Object.entries(d[kind][k] || {})) s[k][x] = (s[k][x] || 0) + n;
        }
      }
    });
    return out;
  };
  // Součet dne: suroviny (deuterium po spotřebě), ztráty a MSU = suroviny − ztráty (hodnota ztracených lodí jako MSU).
  // loss = hodnota lodí ztracených při útocích na mě, ally = co z útoků ACS patří spojencům (obojí z historie bojů; denní záznam to nemá).
  const dayTotal = (d, { loss = 0, ally = [0, 0, 0] } = {}) => {
    const res = {};
    RES.forEach((k, i) => { res[k] = d.e[k] + d.r[k] + d.h[k] + d.a[k] - ally[i]; });
    res.deuterium -= d.f.deuterium;
    return { ...res, dm: d.e.dm, n: d.e.n + d.r.n + d.h.n + d.a.n, loss: d.r.loss + loss, msu: msu(res) - d.r.loss - loss };
  };
  const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

  // Výroba dolů po dnech (1.68.0): o = { at: dopočítáno do, from: měří se od, days: { den serveru: [kov, krystal, deuterium] } }.
  // Dopočítá čas od minula podle uložených zásob a výroby planet; plný sklad nevyrábí. off = hodiny serveru minus hodiny počítače.
  const mineAdd = (old, recs, now, off) => {
    const keep = old && old.days && typeof old.days === 'object'; // naměřené dny zůstanou, i když se hodiny počítače posunuly zpět
    const ok = keep && old.at <= now && now - old.at < 400 * 864e5 && old.from <= now;
    const days = keep ? { ...old.days } : {};
    for (let a = ok ? old.at : now; a < now;) {
      const b = Math.min(now, (Math.floor((a + off) / 864e5) + 1) * 864e5 - off), d = srvStr(a + off).slice(0, 10), h = (t, r) => Math.max(0, t - r.t) / 36e5;
      const was = Array.isArray(days[d]) ? days[d] : [0, 0, 0];
      days[d] = ['metal', 'crystal', 'deuterium'].map((k, i) => Math.round((was[i] || 0) + recs.reduce((s, r) => s + projectStock(r.s[k], r.r[k], r.c[k], h(b, r)) - projectStock(r.s[k], r.r[k], r.c[k], h(a, r)), 0)));
      a = b;
    }
    return { at: now, from: keep && old.from <= now ? old.from : now, days };
  };
  // Výroba jednoho dne { metal, crystal, deuterium, est }. Co se ještě neměřilo, je odhad podle dnešní výroby za hodinu (est = true).
  const mineOf = (o, rate, day, off) => {
    const a = Date.parse(day + 'T00:00:00Z') - off, h = Math.max(0, Math.min(a + 864e5, o.from) - a) / 36e5, v = (o.days && o.days[day]) || [0, 0, 0], out = { est: h > 0 };
    ['metal', 'crystal', 'deuterium'].forEach((k, i) => { out[k] = (v[i] || 0) + Math.max(0, rate[k] || 0) * h; });
    return out;
  };
  // Výroba všech planet za hodinu { metal, crystal, deuterium }
  const rateSum = (pls) => Object.fromEntries(RES.map((k) => [k, pls.reduce((a, p) => a + Math.max(0, p.rec.r[k]), 0)]));
  // Den v MSU podle toho, odkud přišel zisk a kam odešel; net = součet dne z dayTotal + doly
  const dayFlow = (d, { loss = 0, ally = [0, 0, 0] } = {}, mine = {}) => {
    const f = { m: msu(mine), r: msu(d.r), h: msu(d.h), a: msu(d.a), e: msu(d.e), loss: d.r.loss + loss, f: msu({ deuterium: d.f.deuterium }), ally: msu({ metal: ally[0], crystal: ally[1], deuterium: ally[2] }) };
    f.inc = f.m + f.r + f.h + f.a + f.e;
    f.cost = f.loss + f.f + f.ally;
    f.net = f.inc - f.cost;
    return f;
  };
  // Sloupce týdne v kartě: [odshora %, výška %]. Zisk roste nad společnou čáru, ztráta pod ni, den bez dat je jen čárka.
  const weekBars = (nets) => {
    const dn = Math.max(0, ...nets.map((v) => -v)), up = Math.max(0, ...nets) || (dn ? 0 : 1), all = up + dn, r = (x) => Math.round(x * 10) / 10;
    return nets.map((v) => { const h = Math.max(6, Math.abs(v) / all * 100), zero = up / all * 100; return [r(Math.min(100 - h, Math.max(0, v < 0 ? zero : zero - h))), r(h)]; });
  };
  // Změna proti předchozímu stejně dlouhému období v %. part = jaká část období už uběhla (dnešek ještě neskončil). null = není s čím porovnat.
  const flowPct = (now, was, part) => (was && part > 0 ? Math.round((now / part - was) / Math.abs(was) * 100) : null);

  // Svoz na planetu: miss = co chybí {metal, crystal, deuterium}; sources = [{ id, avail }] (avail = co planeta může dát).
  // Bere nejdřív zdroj, který pokryje nejvíc, pak další (nejvýš max zdrojů). Vrátí { picks: [{ id, take }], left }.
  const haulPlan = (miss, sources, max) => {
    const left = {};
    RES.forEach((k) => { left[k] = Math.max(0, miss[k] || 0); });
    const pool = (sources || []).slice();
    const picks = [];
    while (picks.length < (max || 3) && RES.some((k) => left[k] >= 1)) {
      let best = null;
      let bestSum = 0;
      for (const s of pool) {
        const sum = RES.reduce((a, k) => a + Math.min(left[k], Math.max(0, (s.avail && s.avail[k]) || 0)), 0);
        if (sum > bestSum) { best = s; bestSum = sum; }
      }
      if (!best || bestSum < 1) break;
      const take = {};
      RES.forEach((k) => { take[k] = Math.min(left[k], Math.max(0, best.avail[k] || 0)); left[k] -= take[k]; });
      picks.push({ id: best.id, take });
      pool.splice(pool.indexOf(best), 1);
    }
    return { picks, left };
  };

  // Piráti: životnost úrovní v minutách (Wiki → Piráti, vesmír Aurora, 21. 11. 2026). Čerstvé hodnoty doplněk čte z Wiki, když ji otevřeš.
  const PIRATE_LIFE = { drobny: [94, 110], maly: [103, 119], stredni: [117, 133], tezky: [136, 152], legendarni: [180, 196], kral: [166, 178] };
  // V čase atMs ukazovala stránka věk ageMin → pirát se usadil v atMs − věk a zmizí po životnosti [od, do] (ms).
  // Věk ve zprávě je živý (při načtení stránky), ne k času zprávy: ověřeno 21. 11. 2026 (59m ve 14:04:15, 63m ve 14:08).
  const pirateEnd = (atMs, ageMin, life) => {
    const settled = atMs - ageMin * 60000;
    return [settled + life[0] * 60000, settled + life[1] * 60000];
  };
  // Text z Wiki „1h 34m - 1h 50m“ → [94, 110] (minuty)
  const parseLife = (s) => {
    const p = String(s).split(/\s+[-–]\s+/).map((x) => parseClock(x) / 60);
    return p.length === 2 && p.every((x) => x > 0) && p[0] <= p[1] ? p : null;
  };

  // Hlídka útoků (1.22.0): cizí útok = útok, který letí na moji planetu z cizí planety.
  // Invaze mimozemšťanů (Wiki → Invaze mimozemšťanů): vlny letí z mateřské lodi, odkud často bez souřadnic (from = '').
  const ALIEN_RE = /mimozem|alien|invaz/i;
  const incomingAttacks = (rows, mine) => rows.filter((f) => f && !f.back && (f.alien || f.atk || /útok|attack/i.test(f.mission || '')) && mine.has(f.to) && !mine.has(f.from));
  // ----- pohyb a letový prostor -----
  const curKind = (v) => (['comet', 'ship', 'aim', 'act', 'game'].includes(v) ? v : 'act');
  // Zbývá v odpočtu nejvýš deset vteřin? „5s“, „0m 5s“, „00:00:05“ → 5, jinak 0
  const lastSec = (t) => { const m = /^(?:0+h )?(?:0+m )?(\d{1,2})s$|^(?:0+:)+(\d{1,2})$/.exec(String(t).trim()), n = m ? Number(m[1] || m[2]) : 0; return n <= 10 ? n : 0; };
  // Pohyb ikony při najetí myší podle toho, co znázorňuje (třídy Bootstrap Icons)
  const icoKind = (c) => (/gear|arrow-(repeat|clockwise|counter)|compass|sliders|radar|planet-icon/.test(c) ? 'spin' : /rocket|send|airplane|-up(\b|-)|upload/.test(c) ? 'up' : /-down|download/.test(c) ? 'down'
    : /-right|box-arrow/.test(c) ? 'right' : /-left/.test(c) ? 'left' : /bell|trash|exclamation|fire|lightning/.test(c) ? 'ring' : 'pop');
  const ICON = {
    spin: [{ rotate: '0deg' }, { rotate: '70deg' }, { rotate: '0deg' }], up: [{ translate: '0 0' }, { translate: '0 -4px' }, { translate: '0 0' }], down: [{ translate: '0 0' }, { translate: '0 4px' }, { translate: '0 0' }],
    right: [{ translate: '0 0' }, { translate: '4px 0' }, { translate: '0 0' }], left: [{ translate: '0 0' }, { translate: '-4px 0' }, { translate: '0 0' }],
    ring: [{ rotate: '0deg' }, { rotate: '14deg' }, { rotate: '-11deg' }, { rotate: '6deg' }, { rotate: '0deg' }], pop: [{ scale: 1 }, { scale: 1.18 }, { scale: 1 }],
  };
  // Má se nová hodnota ve widgetu ukázat pohybem? Číslo = konec odpočtu (ms): jen skok na jiný let. „za 12 min“ → „za 11 min“ běží samo.
  const RUNS = /\d\s*(d|h|min|m|s)\b|\d:\d/;
  const valMoved = (was, now) => was != null && was !== now && (typeof was === 'number' && typeof now === 'number' ? Math.abs(was - now) > 5000 : !(RUNS.test(was) && RUNS.test(now)));
  // Zpráva po instalaci / aktualizaci (1.65.0): 'new' | 'upd' | ''. seen = naposledy zavřená verze ('0' = uvítání ještě nezavřel),
  // had = doplněk už tu má data, takže nejde o novou instalaci.
  const helloKind = (ver, seen, had) => (!ver || seen === ver ? '' : seen === '0' || (!seen && !had) ? 'new' : !seen || verNewer(seen, ver) ? 'upd' : '');
  // Jedna až dvě věty o tom, co je nového. Test hlídá, že se při vydání nové verze přepsaly.
  const NEWS = { v: '1.71.3', t: 'Po odeslání flotily doplněk už sám neotevírá další stránku. Statistiky zkopíruješ jako obrázek a Piráti dnes sedí s hrou.' };
  const motMode = (v, reduced) => (['full', 'eco', 'off'].includes(v) ? v : reduced ? 'off' : 'full');
  // Lety z lišty jako úseky { s = start, go = dopad, back = návrat }. Start lišta nezná: tam a zpět je stejná doba, takže start = dopad − (návrat − dopad).
  // Kdo má jen jeden řádek (vracející se flotila, nepřítel), bere uloženou dobu, jinak čas, kdy ho doplněk viděl poprvé.
  // shortcut: u expedice je v době i držení na místě, start vyjde dřív a loď je na mapě o kus dál; přesně až s délkou držení.
  // Přílet surovin připíše do počítadla hry (adjustResource); hra sama by ho ukázala až po novém načtení stránky (1.65.0).
  // Hra nad stropem skladu zahodí výrobu od načtení stránky, proto se rozdíl po připsání dorovná.
  const landRes = (res, live, adjust) => ['metal', 'crystal', 'deuterium'].forEach((k) => {
    const v = res[k], was = live()[k];
    if (!(v > 0) || !(was >= 0)) return;
    adjust(k, v);
    const miss = was + v - live()[k];
    if (miss > 1) adjust(k, miss);
  });
  const skyFlights = (rows, mine, seen, now) => {
    const foe = new Set(incomingAttacks(rows, mine)), m = new Map(), keep = {};
    rows.forEach((f) => {
      if (!f || !(f.at > 0) || f.ally || (!foe.has(f) && !mine.has(f.from))) return;
      const id = atkKey(f), o = m.get(id) || { id, from: f.from, to: f.to, foe: foe.has(f), go: 0, back: 0, res: null };
      if (!f.back || !o.c) Object.assign(o, { c: f.color, t: f.mission });
      if (f.back) { o.back = f.at; o.res = f.cargoRes || null; } else { o.go = f.at; o.stay = !!f.stay; }
      m.set(id, o);
    });
    m.forEach((o, id) => {
      const p = Object.prototype.hasOwnProperty.call(seen, id) ? seen[id] : null, end = o.go || o.back;
      const d = o.go && o.back > o.go ? o.back - o.go : (p && p.d) || 0;
      o.s = Math.min(now, end, d ? end - d : (p && p.s) || now);
      keep[id] = d ? { s: o.s, d } : { s: o.s };
    });
    return { list: [...m.values()], seen: keep };
  };
  // Kde let je: st out/back/done, k = 0 doma až 1 u cíle, left = ms do další události
  const skyPos = (f, now) => {
    const part = (a, b) => (b > a ? Math.min(1, Math.max(0, (now - a) / (b - a))) : 1);
    if (f.go && now < f.go) return { st: 'out', k: f.stay ? 1 : part(f.s, f.go), left: f.go - now };
    if (f.back && now < f.back) return { st: 'back', k: 1 - part(f.go || f.s, f.back), left: f.back - now };
    return { st: 'done', k: f.back ? 0 : 1, left: 0 };
  };
  // Co se vejde na mapu planety home: nejdřív nepřítel, pak podle nejbližší události. Stejné lety (hromadná expedice) jsou jeden s počtem n.
  const skyPick = (list, home, now, max) => {
    const live = list.map((f) => ({ ...f, p: skyPos(f, now) })).filter((f) => f.p.st !== 'done');
    const here = [];
    live.filter((f) => (f.foe ? f.to : f.from) === home).sort((a, b) => b.foe - a.foe || a.p.left - b.p.left).forEach((f) => {
      const g = !f.foe && here.find((x) => !x.foe && x.to === f.to && x.t === f.t && x.p.st === f.p.st && Math.abs(x.p.left - f.p.left) <= 2000);
      if (g) g.n++; else here.push({ ...f, n: 1 });
    });
    const sum = (a) => a.reduce((x, f) => x + f.n, 0);
    return { list: here.slice(0, max), more: sum(here.slice(max)), away: live.length - sum(here) };
  };
  // Strany mapy (0 vlevo, 1 vpravo): kdo už na mapě je, zůstane, nový jde tam, kde je míň letů. Rozdíl nad 2 se srovná.
  const skySides = (was, list) => {
    const side = new Map(), n = [0, 0], add = (id, s) => { side.set(id, s); n[s]++; };
    list.forEach((f) => { if (was.has(f.id)) add(f.id, was.get(f.id)); });
    list.forEach((f) => { if (!side.has(f.id)) add(f.id, n[0] > n[1] ? 1 : 0); });
    for (let i = list.length - 1; i >= 0 && Math.abs(n[0] - n[1]) > 2; i--) {
      const s = n[0] > n[1] ? 0 : 1;
      if (side.get(list[i].id) === s) { n[s]--; add(list[i].id, 1 - s); }
    }
    return side;
  };
  // Popisky pod sebou: seřazené výšky ys posune tak, aby se nepřekrývaly (krok gap) a zůstaly mezi lo a hi
  const skySpread = (ys, gap, lo, hi) => {
    const out = [];
    ys.forEach((y, i) => out.push(Math.max(y, i ? out[i - 1] + gap : lo)));
    return out.map((y, i) => Math.min(y, hi - (out.length - 1 - i) * gap));
  };
  const MY_TIME = new Date().getTimezoneOffset() ? ' tvého času' : ''; // hra ukazuje UTC
  const atkKey = (f) => f.id || f.from + '>' + f.to + '@' + f.at;
  const atkFrom = (f) => (f.alien ? '👽 mimozemšťané' + (f.from ? ' [' + f.from + ']' : '') : '[' + f.from + ']');
  // seen = { klíč: { at, ack } }. Vrátí nové útoky (zvuk, Discord), neodkliknuté (okno) a seen bez útoků, které dopadly před víc než hodinou.
  const newAttacks = (list, seen, now) => {
    const keep = Object.create(null);
    const old = seen && typeof seen === 'object' ? seen : {};
    Object.keys(old).forEach((k) => { const s = old[k]; if (s && s.at > now - 3600000) keep[k] = { at: s.at, ack: s.ack === true }; });
    const live = list.filter((f) => f.at > now - 60000);
    const fresh = live.filter((f) => !keep[atkKey(f)]);
    live.forEach((f) => { keep[atkKey(f)] = keep[atkKey(f)] || { at: f.at, ack: false }; });
    return { fresh, open: live.filter((f) => !keep[atkKey(f)].ack), seen: keep };
  };
  // Jen opravdový webhook Discordu: doplněk nesmí posílat data jinam.
  const DISCORD_RE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,120}$/;
  // Tóny upozornění: noty [začátek s, Hz, Hz na konci (0 = stejně), délka s, tvar vlny]
  const TONES = {
    siren: ['Siréna', [0, 0.3, 0.6, 0.9, 1.2, 1.5].map((t, i) => [t, i % 2 ? 660 : 990, 0, 0.28, 'square'])],
    alarm: ['Poplach', [0, 0.5, 1].map((t) => [t, 500, 1200, 0.45, 'sawtooth'])],
    beep: ['Pípání', [0, 0.22, 0.44].map((t) => [t, 880, 0, 0.14, 'sine'])],
    chime: ['Gong', [[0, 523, 0, 0.7, 'triangle'], [0.3, 659, 0, 0.7, 'triangle'], [0.6, 784, 0, 1.1, 'triangle']]],
    bell: ['Zvon', [0, 0.9].map((t) => [t, 1320, 0, 0.85, 'sine'])],
  };
  const watchCfg = (o) => {
    const c = o && typeof o === 'object' ? o : {};
    return {
      sound: c.sound !== false,
      tone: typeof c.tone === 'string' && Object.prototype.hasOwnProperty.call(TONES, c.tone) ? c.tone : 'siren',
      vol: Number.isFinite(c.vol) && c.vol >= 0 && c.vol <= 100 ? Math.round(c.vol) : 60,
      hook: typeof c.hook === 'string' && DISCORD_RE.test(c.hook) ? c.hook : '',
      retExp: c.retExp !== false,
      retAtk: c.retAtk === true,
    };
  };
  const discordBody = (list, uni, now, names) => ({
    username: 'CozmoGame Plus',
    allowed_mentions: { parse: [] }, // jméno planety nesmí nikoho označit (@everyone)
    embeds: [{
      title: '⚠ Příchozí útok – ' + uni + (list.length > 1 ? ' (' + list.length + ')' : ''),
      color: 0xf85149,
      description: list.slice(0, 10).map((f) => {
        const nm = String((names && names[f.to]) || '').replace(/[*_~`|>\\[\]()]/g, '').slice(0, 40);
        return 'Cíl **' + (nm ? nm + ' ' : '') + '[' + f.to + ']** · útočník ' + atkFrom(f) + ' · dopad ' + new Date(f.at).toLocaleTimeString('cs-CZ') +
          ' (za ' + Math.max(0, Math.round((f.at - now) / 60000)) + ' min)' + (f.n > 0 ? ' · lodí ' + f.n.toLocaleString('cs-CZ') : '');
      }).join('\n'),
    }],
  });
  // Nejbližší přílet nebo návrat MÉ flotily. Cizí lety na moje planety (útok, špionáž, transport) se nepočítají.
  // Sken falangy (1.32.0): moje = všechny starty řádku (u svazu všech členů) jsou moje planety.
  const scanColor = (v, def = '#2dd4bf') => (/^#[0-9a-f]{6}$/i.test(v) ? String(v).toLowerCase() : def); // barva z Nastavení, jinak tyrkysová
  const scanMine = (origins, mine) => origins.length > 0 && origins.every((c) => !!c && mine.has(c));

  // ---------- Boční panely (1.31.0): čisté výpočty bloků ----------
  // Velikost panelu podle volného místa vedle hry (px): celý, úzký, jen ikony (klik panel otevře přes hru), nebo nic.
  const sideSize = (free) => (free >= 262 ? { m: 'full', w: Math.min(340, free - 32) } : free >= 150 ? { m: 'small', w: free - 16 }
    : free >= 34 ? { m: 'mini', w: Math.min(48, free - 4) } : { m: '', w: 0 });
  // Vedle hry není místo a hra sama přešla na telefonní vzhled (pod 1024 px): widgety jdou do lišty dole.
  const sideDock = (l, r, vw) => !l && !r && vw > 0 && vw < 1024;
  const SIDE_BLOCKS = ['utok', 'radce', 'flotily', 'exp', 'fronty', 'mapy', 'lode', 'pirati', 'stitky'];
  // Co si panel pamatuje navíc: min = zmenšené na ikonu, f = filtry a řazení, fold = sbalené štítky, atk = útoky, které už kartu otevřely
  const SIDE_F = { fl: ['', 'atk', 'col', 'exp'], ps: ['', 'fly', 'end', 'age'], q: ['', 'stop'] };
  const sideMem = (c) => {
    const arr = (a) => (Array.isArray(a) ? a : []), f = c.f && typeof c.f === 'object' ? c.f : {};
    return {
      min: SIDE_BLOCKS.filter((k) => arr(c.min).includes(k)),
      f: Object.fromEntries(Object.entries(SIDE_F).map(([k, v]) => [k, v.includes(f[k]) ? f[k] : ''])),
      fold: arr(c.fold).filter((x) => typeof x === 'string').slice(0, 50),
      atk: c.atk && typeof c.atk === 'object' && !Array.isArray(c.atk) ? c.atk : {},
    };
  };
  // Přesun bloku před pořadí i na straně ('' = schovat). Pořadí se počítá v seznamu před přesunem, i se zmenšenými bloky.
  const sideMove = (cfg, k, side, i, min) => {
    const out = { ...cfg, l: cfg.l.filter((x) => x !== k), r: cfg.r.filter((x) => x !== k), min: cfg.min.filter((x) => x !== k) };
    if (!side) return out;
    const was = cfg[side].indexOf(k);
    out[side].splice(was >= 0 && was < i ? i - 1 : i, 0, k);
    if (min) out.min.push(k);
    return out;
  };
  // Délka časové osy flotil: nejbližší hezký čas, do kterého se vejde poslední flotila
  const sideSpan = (ms) => [0.5, 1, 2, 4, 8, 12, 24, 48].map((h) => h * 3600000).find((x) => ms <= x) || Math.ceil(ms / 86400000) * 86400000;
  // Rozvržení { l: [...], r: [...] }: jen známé bloky, každý nejvýš jednou. Blok, který chybí v obou, je schovaný.
  const sideCfg = (o) => {
    const c = o && typeof o === 'object' ? o : {};
    if (!Array.isArray(c.l) && !Array.isArray(c.r)) return { l: ['utok', 'radce', 'flotily', 'exp'], r: ['fronty', 'mapy', 'lode', 'pirati', 'stitky'], v: 5, ...sideMem(c) };
    const seen = new Set();
    const pick = (a) => (Array.isArray(a) ? a : []).filter((k) => SIDE_BLOCKS.includes(k) && !seen.has(k) && seen.add(k));
    const out = { l: pick(c.l), r: pick(c.r), v: 5, ...sideMem(c) };
    // starší rozvržení nový blok neznalo: ukázat, ne brát jako schovaný
    if (!(c.v >= 2) && !seen.has('utok')) out.l.unshift('utok');
    if (!(c.v >= 3) && seen.size && !seen.has('stitky')) out.r.push('stitky'); // všechno schované zůstane schované
    if (!(c.v >= 4) && seen.size && !seen.has('mapy')) out.r.splice(Math.max(0, out.r.indexOf('pirati')), 0, 'mapy');
    if (!(c.v >= 5) && seen.size && !seen.has('lode')) out.r.splice(out.r.indexOf('mapy') + 1, 0, 'lode');
    return out;
  };
  // Blok Moje štítky: skupiny podle štítku, v nich planety podle souřadnic a pak hráči. Prázdné štítky vynechá.
  const sideTags = (store) => {
    const num = (k) => k.split(':').reduce((a, x) => a * 1000 + Number(x), 0);
    return store.tags.map((t) => ({ t, rows: [
      ...Object.entries(store.planet).filter(([, e]) => e.t.includes(t.id)).sort(([a, x], [b, y]) => !!x.x - !!y.x || num(a) - num(b)).map(([c, e]) => ({ c, n: e.n, who: e.o.startsWith('x ') ? e.o.slice(2) : '', ...(e.x ? { gone: true } : {}) })),
      ...Object.entries(store.player).filter(([, e]) => e.t.includes(t.id)).map(([id, e]) => ({ c: '', n: e.n || '#' + id, who: '' })),
    ] })).filter((g) => g.rows.length);
  };
  // Mise Základna (Kontrola základen, 20. 12. 2026): lišta má pro jednu flotilu tři řádky: dopad, konec držení (stay) a návrat.
  // Boj je jen při dopadu na základnu, kterou ještě nedržím; další flotila na drženou základnu je posila bez boje.
  const outposts = (rows) => {
    const go = new Set(rows.filter((f) => f.post && !f.back && !f.stay).map((f) => f.id));
    const held = new Set(rows.filter((f) => f.stay && !go.has(f.id)).map((f) => f.to));
    return rows.filter((f) => !(f.stay && go.has(f.id))).map((f) => {
      if (!f.post) return f;
      if (f.stay) return { ...f, atk: false, mission: f.mission + ' · drží do' };
      if (!f.back && held.has(f.to)) return { ...f, atk: false, mission: f.mission + ' · posila' };
      return { ...f, atk: true };
    });
  };
  // Moje letící flotily podle mise a směru: u každé flotily nejbližší událost (dopad tam, nebo návrat). mine = souřadnice mých planet.
  // Pořadí je pevné: útoky, sběry, expedice, ostatní; vždy nejdřív tam, pak zpět.
  const sideLeg = (m, back, stay) => (stay ? 'drží do' : /útok|attack|sběr|trosek|základn/i.test(m) ? (back ? 'návrat' : 'dopad') : back ? 'zpět' : 'tam');
  const sideFleets = (rows, mine, now) => {
    const next = new Map();
    rows.forEach((f, i) => {
      if (!f || !(f.at > now) || !mine.has(f.from)) return;
      const k = f.id || 'r' + i;
      if (!next.has(k) || f.at < next.get(k).at) next.set(k, f);
    });
    const ord = (m) => { const i = [/útok|attack|základn/i, /sběr|trosek/i, /expedi/i].findIndex((r) => r.test(m)); return i < 0 ? 3 : i; };
    const g = new Map();
    for (const f of next.values()) {
      const m = String(f.mission || '?').replace(/\s*·.*$/, '').trim() || '?';
      const key = m + (f.back ? '<' : f.stay ? '=' : '>');
      if (!g.has(key)) g.set(key, { mission: m, leg: sideLeg(m, f.back, f.stay), grp: ['atk', 'col', 'exp', ''][ord(m)], color: f.color || '', n: 0, ships: 0, tos: [], at: f.at, back: !!f.back });
      const x = g.get(key);
      x.n++;
      x.ships += f.n > 0 ? f.n : 0;
      if (f.to && !x.tos.includes(f.to)) x.tos.push(f.to);
      if (f.at < x.at) x.at = f.at;
    }
    return [...g.values()].sort((a, b) => ord(a.mission) - ord(b.mission) || a.mission.localeCompare(b.mission, 'cs') || a.back - b.back);
  };
  // Expedice (nebo jiná mise podle re): kolik jich letí (různá id) a kdy se první vrátí domů.
  const sideExp = (rows, now, re = /expedi/i) => {
    const ex = rows.filter((f) => f && f.at > now && re.test(f.mission || ''));
    const back = ex.filter((f) => f.back).map((f) => f.at);
    return { n: new Set(ex.map((f, i) => f.id || 'r' + i)).size, first: back.length ? Math.min(...back) : 0 };
  };
  // Fronty planet: stojí → staví (podle konce) → staví, konec neznám. Jestli staví, říká ikonka hry v seznamu planet (p.icon);
  // uložený konec (tm) jen doplní čas. Samotný uložený záznam nestačí: stavbu mezitím někdo přidal, zrušil nebo skončila.
  const sideQueues = (planets, tm, now) => {
    const ord = (p) => (p.kind === 'stop' ? 0 : p.at ? 1 : 2);
    return planets.map(({ icon, ...p }) => {
      const r = (tm && tm[p.id]) || {}, ship = r.ship > now ? r.ship : 0;
      return icon ? { ...p, kind: 'run', at: r.building > now ? r.building : 0, ship } : { ...p, kind: 'stop', at: 0, ship };
    }).sort((a, b) => ord(a) - ord(b) || a.at - b.at);
  };
  // Které špionáže pirátů už nemají zprávu (smazaná nebo v archivu). page = { all, lo, hi } ze stránky Špionáž při načtení:
  // zprávy na stránce a časy, mezi kterými stránka ukazuje všechny; shown = zprávy, které tam teď jsou. Obojí Map souřadnice → Set časů:
  // na jedné pozici může být víc zpráv a rozhoduje ta uložená. Vrátí, jestli se něco změnilo.
  const spyMarkDel = (db, page, shown, spyMs) => {
    let ch = false;
    Object.entries(db).forEach(([c, r]) => {
      const t = r && r.pir ? spyMs(r.t) : NaN;
      if (isNaN(t)) return;
      const on = (m) => !!m.get(c) && m.get(c).has(r.t);
      const del = on(shown) ? false : t <= page.hi && (t > page.lo || on(page.all)) ? true : !!r.del;
      if (del !== !!r.del) { r.del = del; ch = true; }
    });
    return ch;
  };
  // Nejlepší piráti ze špionáže podle kořisti. info(c, rec) = kdy zmizí ({ from, to }) nebo null; neznámý odlet = jen špionáž mladší než nejdelší život piráta.
  // Bez zprávy (del) nebo s prázdnou pozicí v Galaxii (dead) ne. maybe = podle věku už mohl zmizet → až za jistými.
  // next(c, rec) = { n, loot } další vlny, když tam útok už letí nebo dopadl (jinak null): kořist ze zprávy pak neplatí celá.
  const sidePirates = (db, now, flying, info, spyMs, next) => Object.entries(db || {})
    .map(([c, r]) => ({ c, r, loot: r && r.res > 0 && r.rate > 0 ? r.res * r.rate : 0, pi: r && r.pir ? info(c, r) : null, age: now - spyMs(r && r.t) }))
    .filter((x) => x.r && x.r.pir && !x.r.del && !x.r.dead && x.loot > 0 && (x.pi ? x.pi.to > now : x.age >= 0 && x.age < PIRATE_LIFE.legendarni[1] * 60000))
    .map((x) => { const w = next && next(x.c, x.r); return { c: x.c, loot: w ? w.loot : x.loot, wave: w ? w.n : 1, pi: x.pi, age: x.age, maybe: !x.pi || x.pi.from <= now, fly: flying.has(x.c) }; })
    .sort((a, b) => a.maybe - b.maybe || b.loot - a.loot);

  // Návrat mých flotil domů (1.31.0): řádek lišty „back“ má přesný čas návratu. exp = expedice, atk = můj útok, '' = nehlásit.
  const retKind = (f) => (!f || !f.back ? '' : /expedi/i.test(f.mission || '') ? 'exp' : f.atk ? 'atk' : '');
  const retKey = (f) => (f.id || f.from + '>' + f.to) + '@' + f.at;
  // Které návraty ohlásit teď: čas návratu nastal v posledních 10 min a žádná karta je ještě neohlásila (seen = { klíč: čas }).
  const retDue = (rows, opt, seen, now) => {
    const out = { due: [], seen: {} };
    Object.keys(seen || {}).forEach((k) => { if (seen[k] > now - 86400000) out.seen[k] = seen[k]; });
    rows.forEach((f) => {
      const k = retKind(f);
      if (!k || !opt[k] || !(f.at <= now && f.at > now - 600000) || out.seen[retKey(f)]) return;
      out.seen[retKey(f)] = f.at;
      out.due.push(f);
    });
    return out;
  };
  const ownNext = (rows, mine, now) => rows.filter((f) => f && f.at > now && !f.stay && !(!f.back && mine.has(f.to) && !mine.has(f.from)))
    .sort((a, b) => a.at - b.at)[0] || null;

  // Aktualizace (1.23.0): číslo verze z hlavičky souboru a porovnání verzí (true = b je novější než a).
  const metaVersion = (txt) => { const m = /^\/\/ @version\s+(\d+\.\d+\.\d+)\s*$/m.exec(String(txt || '').slice(0, 4000)); return m ? m[1] : ''; };
  const verNewer = (a, b) => {
    const p = (v) => (/^\d+\.\d+\.\d+(\.\d+)?$/.test(String(v)) ? String(v).split('.').map(Number) : null);
    const x = p(a), y = p(b);
    if (!x || !y) return false;
    for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) > (x[i] || 0); // čtvrté číslo mají zkušební verze
    return false;
  };

  // Rádce růstu: vypnutý, dokud není výslovně on === true; vzhled jen 'A' nebo 'B'
  // Styl hry pro rádce: popisek a výzkumy, které mají přednost (ostatní až po nich). Jde zapnout víc stylů, žádný = Všechno.
  const RADCE_STYLE = {
    stavim: ['Stavím', ['interplanetary_research_network', 'energy_technology', 'astrophysics', 'hyperspace_technology', 'ship_large_cargo', 'ship_small_cargo']],
    utocim: ['Útočím', ['weapons_technology', 'shielding_technology', 'armour_technology', 'looting_technology', 'computer_technology', 'hyperspace_technology', 'laser_technology', 'ion_technology', 'plasma_technology',
      'combustion_drive', 'impulse_drive', 'hyperspace_drive', 'fuel_technology', 'espionage_technology', 'ship_light_fighter', 'ship_heavy_fighter', 'ship_cruiser', 'ship_battleship', 'ship_battlecruiser', 'ship_bomber', 'ship_destroyer', 'ship_death_star', 'ship_reaper', 'ship_recycler']],
    expedice: ['Expedice', ['expedition_technology', 'astrophysics', 'computer_technology', 'hyperspace_technology', 'fuel_technology', 'ship_pathfinder', 'ship_large_cargo']],
  };
  const radceCfg = (s) => {
    const r = s && typeof s === 'object' && s.radce && typeof s.radce === 'object' && !Array.isArray(s.radce) ? s.radce : {};
    return { on: r.on === true, view: r.view === 'B' ? 'B' : 'A', style: Object.keys(RADCE_STYLE).filter((k) => Array.isArray(r.style) && r.style.includes(k)) };
  };

  // Rádce růstu: vzorce úrovní (základ bez bonusu), hodnoty ověřeny proti hře
  const RADCE_K = { metal_mine: [30, 10], crystal_mine: [20, 10], deuterium_synthesizer: [10, 20] }; // [produkce, spotřeba energie]
  const radceProd = (type, L) => (RADCE_K[type] ? RADCE_K[type][0] : 0) * L * Math.pow(1.1, L);
  // hra spotřebu zaokrouhluje nahoru (2059,49 -> 2060; 1345,4999 -> 1346)
  const radceEnergy = (type, L) => Math.ceil((RADCE_K[type] ? RADCE_K[type][1] : 0) * L * Math.pow(1.1, L) - 1e-9);
  const radceSolar = (L, energyTech = 0) => 20 * L * Math.pow(1.1, L) * (1 + 0.02 * energyTech);
  const radceCap = (L) => 160000 * Math.pow(2, L);
  // Záznam planety z uložiště -> Planet; vadný vstup = null, chybějící části = prázdné / 0
  // cena a doba úrovně L přepočtené z řádku hry pro úroveň ref.L (sleva a rychlost planety se přenesou)
  // shortcut: bez řádku cena ze vzorce a doba 0; až bude vzorec doby (roboti, nanity, rychlost vesmíru), doplnit
  const radcePrice = (t, L, ref) => {
    const c = levelCost(t, L);
    if (!c) return null;
    if (!ref || !(ref.L >= 1) || !ref.cost || !(msu(ref.cost) > 0)) return { cost: c, sec: 0 };
    const c0 = levelCost(t, ref.L), cost = {};
    for (const r of RES) cost[r] = c0[r] > 0 ? Math.round(c[r] * (Number(ref.cost[r]) || 0) / c0[r]) : c[r];
    return { cost, sec: (Number(ref.sec) || 0) * Math.pow((COST[t] || SHIP_RESEARCH)[3], L - ref.L) }; // stejný zdroj jako levelCost
  };
  // dokončená úroveň budovy: příjem, energie a sklad planety (et = úroveň Energetické technologie)
  const RADCE_STORE = { metal_storage: 'metal', crystal_storage: 'crystal', deuterium_tank: 'deuterium' };
  const radceUp = (p, t, L, et) => {
    const old = p.lv[t] || 0, res = MINE_RES[t];
    if (!(L > old)) return;
    p.lv[t] = L;
    if (res) { p.rate[res] += (radceProd(t, L) - radceProd(t, old)) * p.bonus[res]; p.energy -= radceEnergy(t, L) - radceEnergy(t, old); }
    else if (t === 'solar_plant') p.energy += radceSolar(L, et) - radceSolar(old, et);
    else if (RADCE_STORE[t]) p.cap[RADCE_STORE[t]] *= Math.pow(2, L - old);
  };

  const radcePlanet = (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!raw.lv || typeof raw.lv !== 'object' || Array.isArray(raw.lv)) return null;
    const n = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    const RES = ['metal', 'crystal', 'deuterium'];
    const MINE = { metal: 'metal_mine', crystal: 'crystal_mine', deuterium: 'deuterium_synthesizer' };
    const lv = {}; for (const k of Object.keys(raw.lv)) lv[k] = n(raw.lv[k]);
    const rows = {};
    for (const [k, r0] of Object.entries(obj(raw.rows))) {
      const r = obj(r0), c = obj(r.cost);
      // L = úroveň, ke které patří cena a doba řádku (shortcut: u rozestavěné budovy hra možná ukazuje až další úroveň; ověřit ve hře)
      rows[k] = { cost: { metal: n(c.metal), crystal: n(c.crystal), deuterium: n(c.deuterium) }, sec: n(r.sec), prod: n(r.prod), next: n(r.next), en: n(r.en), nextEn: n(r.nextEn), L: n(r.nl) > (lv[k] || 0) ? n(r.nl) : (lv[k] || 0) + 1 }; // úroveň, ke které patří cena (Budovy: next_level, i s frontou)
    }
    const fill = obj(raw.fill), stock = obj(raw.stock);
    // bonus = celkový násobek vzorce (rychlost vesmíru ×40 na MainVersum, bonus planety); bonusOk = změřený, jinak 1 a simulace doplní medián
    const out = { id: raw.id, name: raw.pn, t: n(raw.t), lv, bonus: {}, bonusOk: {}, stock: {}, rate: {}, cap: {}, energy: n(raw.energy), busyUntil: n(raw.busy), rows,
      busyType: typeof raw.busyType === 'string' ? raw.busyType : '', names: obj(raw.names),
      // celá fronta budov v pořadí: [{ type, L, end }]; prázdná = nestaví, nebo obsah fronty neznáme
      queue: (Array.isArray(raw.queue) ? raw.queue : []).map(obj).map((q) => ({ type: String(q.type), L: Math.min(60, n(q.L)), end: n(q.end) })).filter((q) => /^[a-z_]+$/.test(q.type) && q.L > 0 && q.end > 0) };
    for (const res of RES) {
      const f = obj(fill[res]), t = MINE[res], base = radceProd(t, lv[t] || 0), prod = rows[t] ? rows[t].prod : 0; // prod ze hry patří k dokončené úrovni lv
      out.rate[res] = n(f.rate); out.cap[res] = n(f.cap); out.stock[res] = n(stock[res]);
      out.bonus[res] = base > 0 ? (out.rate[res] > 0 ? out.rate[res] / base : prod > 0 ? prod / base : 1) : 1;
      out.bonusOk[res] = base > 0 && (out.rate[res] > 0 || prod > 0);
    }
    return out;
  };

  // Akademie: „Body dovedností: 10 / 22“ = volné / celkem (ověřeno ve hře 6. 12. 2026)
  const parseAcademy = (text) => {
    const m = /Body dovedností:\s*(\d+)\s*\/\s*(\d+)/.exec(String(text == null ? '' : text));
    return m ? { free: Number(m[1]), total: Number(m[2]) } : null;
  };
  // Energie planety z hlavičky sloupce Impéria: „Energie: 970“ (záporná může mít znaménko minus). Bez čísla NaN.
  const parseEnergy = (text) => {
    const m = /Energie:\s*([-−]?\s*\d[\d\s.,]*)/.exec(String(text == null ? '' : text));
    return m ? parseNum(m[1].replace('−', '-')) : NaN;
  };
  // Úroveň velitele: text karet misí s ikonami nahrazenými značkami ([metal], [bi-lock-fill] …) -> vyzvednutelná mise + další mise.
  // shortcut: jméno rozjeté mise (bez stavové ikony) = první dvě slova; hranice misí hledáme podle čísla n+1 za mezerou a s velkým písmenem,
  // kdyby hra změnila rozvržení karet, upravit regulární výrazy.
  const parseMissions = (text) => {
    const out = { claim: null, next: [] };
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ');
    const U = 'A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ';
    const first = new RegExp('\\[bi-(?:check-lg|lock-fill)\\] (\\d{1,3}) (?=[' + U + '])').exec(s);
    if (!first) return out;
    const starts = [{ n: Number(first[1]), at: first.index + first[0].length - String(first[1]).length - 1 }];
    for (;;) {
      const last = starts[starts.length - 1], n = last.n + 1;
      const re = new RegExp('(?<!úroveň) (' + n + ') (?=[' + U + '])', 'g');
      re.lastIndex = last.at + 1;
      const m = re.exec(s);
      if (!m) break;
      starts.push({ n, at: m.index + 1 });
    }
    const amount = (num, unit) => Number(num.replace(',', '.')) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[unit] || 1);
    const resOf = (str) => {
      const r = { metal: 0, crystal: 0, deuterium: 0 };
      for (const m of str.matchAll(/\[(metal|crystal|deuterium|undefined)\] \+([\d.,]+)([KMBT]?)/g)) if (m[1] !== 'undefined') r[m[1]] += amount(m[2], m[3]);
      return r;
    };
    starts.forEach((st, i) => {
      const block = s.slice(st.at, i + 1 < starts.length ? starts[i + 1].at : s.length).replace(/ ?\[bi-(?:lock-fill|check-lg)\] ?$/, '').trim();
      if (/\[bi-check-circle-fill\] Dokončeno/.test(block)) return;
      const head = /^\d+ (.*?) \[bi-(?:lock-fill|check-circle-fill)\]/.exec(block);
      const name = head ? head[1] : block.replace(/^\d+ /, '').split(' ').slice(0, 2).join(' ');
      const mort = block.indexOf('[bi-mortarboard]');
      const cond = (mort < 0 ? block : block.slice(0, mort)).replace(/^\d+ .*?Uzamčeno /, '');
      const after = mort < 0 ? '' : block.slice(mort).replace(/^\[bi-mortarboard\] [^[]*?Akademie ?/, '');
      const text2 = after.replace(/ ?\[bi-gift-fill\].*$/, '').trim();
      // alternativy odměny dělí NEBO; bere se ta s největším MSU, při shodě první
      let reward = { metal: 0, crystal: 0, deuterium: 0 };
      text2.split(/ NEBO ?/).forEach((alt, k) => { const r = resOf(alt); if (k === 0 || msu(r) > msu(reward)) reward = r; });
      if (/\[bi-gift-fill\] Získat odměnu/.test(block)) { if (!out.claim) out.claim = { n: st.n, name, text: text2 }; return; }
      const need = {};
      const pl = /Vlastnit (\d+) planet/.exec(cond), pts = /Dosáhnout ([\d.,]+)\s*([KM]?) celkových bodů/.exec(cond);
      if (pl) need.planets = Number(pl[1]);
      if (pts) need.points = amount(pts[1], pts[2]);
      const levels = {};
      for (const m of cond.matchAll(/([^[\]]*?) úroveň (\d+)/g)) levels[m[1].trim().replace(/^.* A(?=[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ])/, '').replace(/^A(?=[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ])/, '')] = Number(m[2]);
      if (Object.keys(levels).length) need.levels = levels;
      out.next.push({ n: st.n, name, need, reward, text: text2 });
    });
    return out;
  };

  // Rádce růstu: kandidátní akce planety a jejich hodnota (zisk MSU/h, návratnost h, body). Čistá funkce.
  // acc = { research, planets, maxPlanets, mission, academy, all?: Planet[] (výchozí [planet]), now?: ms (výchozí 0 = neznámý) }.
  // Výzkum, kolonie, mise a Akademie patří účtu: dává je jen domovská planeta (nejvyšší Výzkumná laboratoř z all).
  // chain = další úrovně, které akce postaví (elektrárna v balíku, podmínky Optimalizace), ať je simulace může zapsat.
  const RADCE_IRO = [0, 1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 66, 78, 91, 105, 120, 136]; // % produkce podle úrovně
  const RADCE_NAME = { metal_mine: 'Důl na kov', crystal_mine: 'Důl na krystal', deuterium_synthesizer: 'Syntetizér deuteria', solar_plant: 'Elektrárna', metal_storage: 'Sklad kovu', crystal_storage: 'Sklad krystalu', deuterium_tank: 'Nádrž deuteria', research_lab: 'Laboratoř', robotics_factory: 'Robotická továrna', nanite_factory: 'Továrna nanitů', shipyard: 'Loděnice', sensor_phalanx: 'Senzorová falanga', sensor_disruptor: 'Rušič senzorů', jump_gate: 'Skoková brána', energy_technology: 'Energetická technologie', interplanetary_resource_optimization: 'Optimalizace surovin', astrophysics: 'Astrofyzika' };
  // Rozestup dolů (přání hráče): kov 38, krystal 36, deuterium 34
  const RADCE_GAP = { metal_mine: 0, crystal_mine: 2, deuterium_synthesizer: 4 };
  // Ostatní budovy nic netěží. max a podmínky: buildingsData hry 19. 12. 2026; w = největší cena proti dalšímu dolu podle ušetřeného času:
  // nanity půlí dobu = 100 %, ostatní L/(L+1), nejméně 10 %; falanga, rušič a brána čas nešetří = 3 %
  const radceW = (L) => Math.max(0.1, 2 / (L + 1));
  const RADCE_EXTRA = {
    nanite_factory: { w: () => 1, req: { robotics_factory: 10, computer_technology: 10 }, why: 'poloviční doba stavby budov a lodí' },
    robotics_factory: { w: radceW, why: 'rychlejší stavba budov' },
    shipyard: { w: radceW, why: 'rychlejší stavba lodí a obrany' },
    research_lab: { w: radceW, why: 'rychlejší výzkum, za každých 200 úrovní všech laboratoří další fronta' },
    sensor_phalanx: { w: () => 0.03, req: { nanite_factory: 4 }, why: 'větší dosah falangy' },
    sensor_disruptor: { w: () => 0.03, max: 5, req: { nanite_factory: 2 }, why: 'ochrana proti cizí falanze' },
    jump_gate: { w: () => 0.03, max: 4, req: { emp_technology: 1 }, why: 'přesun flotil mezi planetami' },
  };
  // Ostatní výzkumy: co dělají (popisy hry 19. 12. 2026) a strop úrovně. Maják mimozemšťanů chybí schválně: přitahuje invaze, to ať rozhodne hráč.
  const RADCE_RES = {
    energy_technology: ['+2 % energie'], astrophysics: ['právo na další kolonii'], interplanetary_research_network: ['rychlejší výzkum'], computer_technology: ['+2 sloty flotily'],
    espionage_technology: ['lepší špionáž'], hyperspace_technology: ['+5 % nákladu lodí'], expedition_technology: ['lepší expedice'], fuel_technology: ['−2 % paliva', 20], emp_technology: ['rychlejší skoková brána', 5],
    combustion_drive: ['+10 % rychlosti spalovacích lodí'], impulse_drive: ['+20 % rychlosti impulzních lodí'], hyperspace_drive: ['+30 % rychlosti hyperprostorových lodí'],
    weapons_technology: ['+10 % útoku'], shielding_technology: ['+10 % štítů'], armour_technology: ['+10 % trupu'], looting_technology: ['+2,5 % kořisti', 10],
    laser_technology: ['+3 % útoku laserů'], ion_technology: ['+4 % útoku iontů'], plasma_technology: ['+5 % útoku plazmy'],
  };
  const radceActions = (planet, acc) => {
    if (!planet) return [];
    acc = acc || {};
    const R = acc.research || {}, all = Array.isArray(acc.all) && acc.all.length ? acc.all : [planet], pid = planet.id;
    const lvOf = (t) => (R[t] ? Number(R[t].level) || 0 : 0), et = lvOf('energy_technology');
    const add = (a, b) => ({ metal: a.metal + b.metal, crystal: a.crystal + b.crystal, deuterium: a.deuterium + b.deuterium });
    const zero = () => ({ metal: 0, crystal: 0, deuterium: 0 });
    const price = radcePrice;
    // refL = úroveň, ke které patří cena a doba záznamu (simulace mění level, refL ne); starý záznam bez refL = level + 1
    const rref = (t) => (R[t] ? { L: Number(R[t].refL) || lvOf(t) + 1, cost: R[t].cost, sec: R[t].sec } : null);
    const mine = (p, t) => {
      const res = MINE_RES[t], L = (p.lv[t] || 0) + 1;
      return { L, pr: price(t, L, p.rows[t]), gain: msu({ [res]: (radceProd(t, L) - radceProd(t, L - 1)) * p.bonus[res] }), dEn: radceEnergy(t, L) - radceEnergy(t, L - 1) };
    };
    const out = [];
    const act = (kind, type, L, cost, gain, sec, why, free) => {
      const a = { kind, type, L, pid, cost, gain, roiH: free ? 0 : gain > 0 ? msu(cost) / gain : Infinity, pts: (cost.metal + cost.crystal + cost.deuterium) / 1000, sec, why };
      out.push(a);
      return a;
    };

    // budova, kterou stránka Budov planety nemá (měsíc nemá doly ani sklady), se neradí; prázdné rows = nová kolonie / neznámo
    const hasRow = (t) => !Object.keys(planet.rows || {}).length || !!planet.rows[t];
    const lab = (p) => p.lv.research_lab || 0;
    const home = all.reduce((h, p) => (lab(p) > lab(h) ? p : h), all[0]);
    // jen důl, který je proti rozestupu nejvíc pozadu (při shodě kov, krystal, deuterium); když nestačí energie, balík s elektrárnou (cena i doba součtem)
    const behind = (t) => (planet.lv[t] || 0) + RADCE_GAP[t];
    const t1 = Object.keys(RADCE_GAP).filter(hasRow).sort((a, b) => behind(a) - behind(b))[0];
    let next = null;
    if (t1) {
      const t = t1, m = mine(planet, t);
      let cost = m.pr.cost, sec = m.pr.sec, why = RADCE_NAME[t] + ' ' + m.L;
      const deficit = m.dEn - planet.energy, s0 = planet.lv.solar_plant || 0;
      let s = s0;
      if (deficit > 0) {
        while (radceSolar(s, et) - radceSolar(s0, et) < deficit && s < s0 + 30) s++;
        for (let k = s0 + 1; k <= s; k++) { const q = price('solar_plant', k, planet.rows.solar_plant); cost = add(cost, q.cost); sec += q.sec; }
        why += ' + elektrárna ' + s;
      }
      const a = act('b', t, m.L, cost, m.gain, sec, why);
      if (s > s0) a.chain = [{ type: 'solar_plant', L: s }];
      next = a;
    }

    // ostatní budovy: jen levné proti dalšímu dolu a hned zaplatitelné, ať důl nezdrží; z nich ta s nejvíc body
    if (next) {
      let best = null;
      for (const [t, x] of Object.entries(RADCE_EXTRA)) {
        const L = (planet.lv[t] || 0) + 1;
        if (!hasRow(t) || L > (x.max || 60)) continue;
        if (L === 1 && Object.entries(x.req || {}).some(([k, v]) => Math.max(planet.lv[k] || 0, lvOf(k)) < v)) continue;
        if (t === 'research_lab' && home.id !== pid && L >= lab(home)) continue; // domov výzkumu = nejvyšší laboratoř, nesmí se přestěhovat
        const q = price(t, L, planet.rows[t]);
        if (msu(q.cost) > x.w(L) * msu(next.cost) || !RES.every((r) => q.cost[r] <= planet.stock[r])) continue;
        const pts = q.cost.metal + q.cost.crystal + q.cost.deuterium;
        if (!best || pts > best.pts) best = { t, L, q, pts, why: x.why };
      }
      if (best) act('b', best.t, best.L, best.q.cost, 0, best.q.sec, RADCE_NAME[best.t] + ' ' + best.L + ': ' + best.why).roiH = next.roiH * 0.999; // těsně před dolem; výhodnější výzkum ji předběhne
    }

    // sklad: přeteče dřív, než planeta dostaví, co staví (aspoň hodina = krok simulace), nebo se do něj nevejde cena dalšího dolu
    const STORE = { metal: 'metal_storage', crystal: 'crystal_storage', deuterium: 'deuterium_tank' };
    const now = Number(acc.now) || 0;
    const hrs = Math.max(1, now && planet.busyUntil > now ? (planet.busyUntil - now) / 3.6e6 : 0);
    for (const res of RES) {
      const full = planet.stock[res] + planet.rate[res] * hrs > planet.cap[res], small = next && next.cost[res] > Math.max(planet.cap[res], planet.stock[res]);
      if (!(planet.cap[res] > 0) || !(full || small) || !hasRow(STORE[res])) continue;
      const t = STORE[res], L = (planet.lv[t] || 0) + 1, q = price(t, L, planet.rows[t]);
      const a = act('b', t, L, q.cost, 0, q.sec, RADCE_NAME[t] + ' ' + L + (full ? ': sklad se plní' : ': cena dalšího dolu se do skladu nevejde'), true);
      if (!full) a.roiH = next.roiH * 0.998; // patří k dolu, výhodnější výzkum ho předběhne
    }

    if (home.id !== pid) return out;

    // Energetická technologie: +2 % elektráren. Energie má cenu jen tam, kde na ni čeká důl.
    // shortcut: jednotka energie = zisk čekajícího dolu / jeho spotřeba (nejlepší důl planety); hrubý odhad
    if (R.energy_technology) {
      const L = et + 1, q = price('energy_technology', L, rref('energy_technology'));
      let gain = 0;
      for (const p of all) {
        const s = p.lv.solar_plant || 0, dE = radceSolar(s, L) - radceSolar(s, et);
        let best = 0;
        for (const t of Object.keys(MINE_RES)) { const m = mine(p, t); if (p.energy - m.dEn < 0 && m.dEn > 0) best = Math.max(best, m.gain * Math.min(1, dE / m.dEn)); }
        gain += best;
      }
      act('r', 'energy_technology', L, q.cost, gain, q.sec, RADCE_NAME.energy_technology + ' ' + L + ': +2 % energie');
    }

    // Meziplanetární optimalizace surovin: celý řetěz podmínek jako jedna akce, zisk = přírůstek % z příjmu všech planet (odhad)
    const iro = R.interplanetary_resource_optimization;
    if (iro && lvOf('interplanetary_resource_optimization') + 1 < RADCE_IRO.length) {
      const t0 = 'interplanetary_resource_optimization', L = lvOf(t0) + 1, q = price(t0, L, rref(t0));
      const req = iro.req && typeof iro.req === 'object' && Object.keys(iro.req).length ? iro.req : { lab_level: 10, energy_technology: 8 };
      let cost = q.cost, sec = q.sec, ok = true;
      const chain = [];
      for (const [k, v] of Object.entries(req)) {
        const t = k === 'lab_level' ? 'research_lab' : k, to = Number(v);
        const from = t === 'research_lab' ? lab(planet) : lvOf(t), ref = t === 'research_lab' ? planet.rows.research_lab : rref(t);
        if (!(to - from <= 30)) { ok = false; break; } // nesmysl z úložiště (1e7, text): řetěz se neradí, smyčka nezamrzne
        for (let x = from + 1; x <= to; x++) {
          const c = price(t, x, ref);
          if (!c) { ok = false; break; }
          cost = add(cost, c.cost); sec += c.sec;
        }
        if (to > from) chain.push({ type: t, L: to });
      }
      if (ok) {
        const pct = RADCE_IRO[L] - RADCE_IRO[L - 1];
        const gain = all.reduce((s, p) => s + msu(p.rate), 0) * pct / 100;
        const why = RADCE_NAME[t0] + ' ' + L + (chain.length ? ' (+ ' + chain.map((c) => (RADCE_NAME[c.type] || c.type) + ' ' + c.L).join(', ') + ')' : '') + ': +' + pct + ' % produkce (odhad)';
        act('r', t0, L, cost, gain, sec, why).chain = chain;
      }
    }

    // Astrofyzika -> nová planeta; hodnota = příjem nejmenší planety
    if (R.astrophysics && (Number(acc.planets) || all.length) < (acc.maxPlanets > 0 ? acc.maxPlanets : Infinity)) {
      const L = lvOf('astrophysics') + 1, q = price('astrophysics', L, rref('astrophysics'));
      act('col', 'astrophysics', L, q.cost, Math.min(...all.map((p) => msu(p.rate))), q.sec, RADCE_NAME.astrophysics + ' ' + L + ' → nová planeta');
    }

    // ostatní výzkumy podle stylu hry: nejdřív ty s předností, v každé skupině s nejvíc body. Jen hned zaplatitelné, a buď zbude i na další důl, nebo jsou proti němu levné
    if (Array.isArray(acc.style)) {
      const list = [];
      for (const t of Object.keys(R)) {
        const x = RADCE_RES[t] || (/^ship_/.test(t) ? ['lepší loď'] : null), L = lvOf(t) + 1, q = x && L <= (x[1] || 60) ? price(t, L, rref(t)) : null;
        if (!q || !(msu(q.cost) > 0)) continue;
        if (Object.entries(R[t].req || {}).some(([k, v]) => (k === 'lab_level' ? lab(planet) : Math.max(lvOf(k), planet.lv[k] || 0)) < Number(v))) continue;
        const top = acc.style.filter((k) => RADCE_STYLE[k] && RADCE_STYLE[k][1].includes(t)).length; // co pomůže víc stylům, jde první
        if (!RES.every((r) => q.cost[r] <= planet.stock[r])) continue;
        if (next && !RES.every((r) => q.cost[r] + next.cost[r] <= planet.stock[r]) && msu(q.cost) > (top ? 0.5 : 0.1) * msu(next.cost)) continue;
        list.push({ t, L, q, top, why: x[0], pts: q.cost.metal + q.cost.crystal + q.cost.deuterium });
      }
      list.sort((a, b) => b.top - a.top || b.pts - a.pts).forEach((x, i) => {
        const old = out.find((a) => a.type === x.t), nm = RADCE_NAME[x.t] || R[x.t].name || x.t;
        const a = old || act('r', x.t, x.L, x.q.cost, 0, x.q.sec, nm + ' ' + x.L + ': ' + x.why);
        a.name = nm;
        a.roiH = Math.min(a.roiH, (next ? next.roiH : 1e6) * (0.9995 + i * 1e-6)); // těsně před dolem, v pořadí seznamu
      });
    }

    // nevyzvednutá odměna mise: zdarma; „+1 <budova/výzkum>“ zruší rozběhnutou stavbu stejné budovy nebo výzkum
    const cl = acc.mission && acc.mission.claim;
    if (cl) {
      const strip = (s) => String(s == null ? '' : s).replace(/\u00AD/g, '');
      const text = strip(cl.text);
      const names = Object.entries(planet.names || {}).concat(Object.entries(R).map(([t, r]) => [t, r && r.name]));
      const hit = names.find(([t, nm]) => nm && text.includes('+1 ' + strip(nm)) && (t === planet.busyType || (R[t] && R[t].busy > 0)));
      const a = act('claim', '', 0, zero(), 0, 0, 'Vyzvedni odměnu mise ' + cl.n, true);
      if (hit) a.warn = 'Odměna +1 ' + strip(hit[1]) + (R[hit[0]] ? ' zruší rozběhnutý výzkum' : ' zruší rozběhnutou stavbu') + '. Vyzvedni ji až po dokončení.';
    }

    const free = acc.academy ? Number(acc.academy.free) || 0 : 0;
    if (free > 0) act('acad', '', 0, zero(), 0, 0, 'Rozděl ' + free + ' bodů Akademie', true);
    return out;
  };

  // Rádce růstu: plán po hodinách (výchozí 7 dní). Čistá funkce, vstup nemění.
  // state = { now, planets: Planet[], acc, cargo: [{ pid, at, res }], loot: průměr za den, points }. Domov = nejvyšší Výzkumná laboratoř:
  // platí výzkum, dostává kořist ze Statistik a odměny misí. Cena a body při startu akce, úroveň až po dokončení.
  // kandidáti na stavbu / výzkum / kolonii bez rizikových, seřazení podle návratnosti (sdílí simulace i „Teď“)
  const radceRank = (list) => list.filter((a) => (a.kind === 'b' || a.kind === 'r' || a.kind === 'col') && !a.warn && Number.isFinite(a.roiH))
    .sort((a, b) => a.roiH - b.roiH || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  const RADCE_FLIGHT = 2 * 3.6e6; // let kolonizační lodi (odhad)
  // shortcut: základní příjem nové kolonie z OGame v jednotkách radceProd (× násobek planety); změřit ve hře
  const RADCE_BASE = { metal: 30, crystal: 15, deuterium: 0 };
  // Fronty výzkumu: počet = 1 + jedna za každých 200 úrovní laboratoří na všech planetách (wiki hry), nejméně kolik ukázala stránka Výzkum (q).
  const radceQueues = (planets, q) => Math.max(1, Number(q) || 0, 1 + Math.floor(planets.reduce((s, p) => s + ((p && p.lv && Number(p.lv.research_lab)) || 0), 0) / 200));
  // Konce obsazených front po now. Bez záznamu front bere konce jednotlivých výzkumů (raději obsazená fronta navíc než planá rada).
  const radceLaneEnds = (acc, now) => (Array.isArray(acc && acc.lanes) ? acc.lanes : Object.values((acc && acc.research) || {}).map((r) => r && r.busy)).map(Number).filter((e) => e > now);
  const radceSim = (state, opt) => {
    const st = state || {}, acc0 = st.acc || {}, now = Number(st.now) || 0;
    const H = 3.6e6 * ((opt && opt.stepH) || 1), ticks = Math.round(((opt && opt.hours) || 168) * 3.6e6 / H), perDay = Math.round(24 * 3.6e6 / H);
    const planets = (Array.isArray(st.planets) ? st.planets : []).filter(Boolean).map((p) => JSON.parse(JSON.stringify(p)));
    if (!planets.length) return { steps: [], curve: [] };
    const R = JSON.parse(JSON.stringify(acc0.research || {}));
    for (const r of Object.values(R)) if (r && typeof r === 'object') r.refL = Number(r.refL) || (Number(r.level) || 0) + 1; // kotva ceny se nehýbe
    const STORE = { metal: 'metal_storage', crystal: 'crystal_storage', deuterium: 'deuterium_tank' };
    for (const p of planets) for (const x of RES) if (!(p.cap[x] > 0)) p.cap[x] = radceCap(p.lv[STORE[x]] || 0);
    // planeta bez změřeného násobku (nová kolonie, chybějící data): medián ostatních planet, jinak 1
    const MUL = {};
    for (const x of RES) {
      const v = planets.filter((p) => p.bonusOk && p.bonusOk[x]).map((p) => p.bonus[x]).sort((a, b) => a - b);
      MUL[x] = v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : 1;
    }
    const fixMul = (p) => { for (const x of RES) if (!(p.bonusOk && p.bonusOk[x])) p.bonus[x] = MUL[x]; };
    planets.forEach(fixMul);
    const lvR = (t) => (R[t] ? Number(R[t].level) || 0 : 0);
    const homeOf = () => planets.reduce((h, p) => ((p.lv.research_lab || 0) > (h.lv.research_lab || 0) ? p : h), planets[0]);
    // strop skladu brzdí jen těžbu (cap = true); náklad, kořist a odměny smějí sklad přeplnit
    const add = (p, c, f, cap) => { for (const x of RES) { const v = (Number(c && c[x]) || 0) * f; if (v) p.stock[x] = cap ? Math.max(p.stock[x], Math.min(p.cap[x], p.stock[x] + v)) : p.stock[x] + v; } };

    // dokončená úroveň: příjem, energie a sklad planety; výzkum mění všechny planety
    const lvUp = (p, t, L) => radceUp(p, t, L, lvR('energy_technology'));
    const resUp = (t, L) => {
      const old = lvR(t);
      if (!(L > old)) return;
      R[t].level = L;
      if (t === 'energy_technology') for (const p of planets) { const s = p.lv.solar_plant || 0; p.energy += radceSolar(s, L) - radceSolar(s, old); }
      if (t === 'interplanetary_resource_optimization') {
        const f = (100 + (RADCE_IRO[L] || 0)) / (100 + (RADCE_IRO[old] || 0));
        for (const p of planets) for (const x of RES) p.rate[x] *= f;
      }
    };
    const up = (p, t, L) => (R[t] ? resUp(t, L) : lvUp(p, t, L));

    // rozběhnuté stavby a výzkum: úroveň +1 v čase konce
    let jobs = [], rEnds = radceLaneEnds(acc0, now);
    const runR = {}; // výzkum, který právě běží nebo čeká ve frontě: konec
    for (const p of planets) for (const q of p.queue || []) jobs.push({ end: q.end, run: () => lvUp(p, q.type, q.L) });
    for (const p of planets) if (p.busyUntil > now && p.busyType && !(p.queue || []).length) { const t = p.busyType; jobs.push({ end: p.busyUntil, run: () => lvUp(p, t, (p.lv[t] || 0) + 1) }); }
    for (const [t, r] of Object.entries(R)) if (r && Number(r.busy) > now) { runR[t] = Number(r.busy); jobs.push({ end: Number(r.busy), run: () => resUp(t, Math.max(lvR(t) + 1, Number(r.to) || 0)) }); }

    // doba bez řádku hry: k = doba · (1 + roboti) · 2^nanity / (kov + krystal), medián ze známých řádků všech planet
    const fac = (p) => (1 + (p.lv.robotics_factory || 0)) * Math.pow(2, p.lv.nanite_factory || 0);
    const ks = [];
    for (const p of planets) for (const r of Object.values(p.rows || {})) { const mc = r.cost.metal + r.cost.crystal; if (r.sec > 0 && mc > 0) ks.push(r.sec * fac(p) / mc); }
    ks.sort((a, b) => a - b);
    const kSec = ks.length ? (ks[(ks.length - 1) >> 1] + ks[ks.length >> 1]) / 2 : 0;
    const secOf = (a, p) => (a.sec > 0 ? a.sec : a.kind === 'b' && kSec ? kSec * (a.cost.metal + a.cost.crystal) / fac(p) : 3600);

    const cargo = (Array.isArray(st.cargo) ? st.cargo : []).filter((c) => c && Number.isFinite(Number(c.at))).slice().sort((a, b) => a.at - b.at);
    const lastAt = cargo.length ? Number(cargo[cargo.length - 1].at) : -Infinity;
    const loot = st.loot || {};
    let pts = Number(st.points) || 0, ci = 0, pend = 0, colN = 0;
    // planety účtu bez záznamu (acc.planets = všechny): drží slot kolonie i podmínku misí, i když je simulace nezná
    const unrec = Math.max(0, (Number(acc0.planets) || 0) - planets.length);

    // mise: jména úrovní z podmínek -> typ; co nejde ověřit, se nesimuluje
    const strip = (s) => String(s == null ? '' : s).replace(/\u00AD/g, '').trim();
    const byName = {};
    for (const p of planets) for (const [t, nm] of Object.entries(p.names || {})) if (nm) byName[strip(nm)] = t;
    for (const [t, r] of Object.entries(R)) if (r && r.name) byName[strip(r.name)] = t;
    const lvMax = (t) => (R[t] ? lvR(t) : Math.max(0, ...planets.map((p) => p.lv[t] || 0)));
    const missions = [];
    for (const m of (acc0.mission && Array.isArray(acc0.mission.next) ? acc0.mission.next : [])) {
      const need = (m && m.need) || {}, lv = Object.entries(need.levels || {}).map(([nm, L]) => [byName[strip(nm)], Number(L)]);
      if (!m || !m.reward || !(msu(m.reward) > 0) || !Object.keys(need).length || lv.some(([t]) => !t)) continue;
      const ok = () => (!need.planets || planets.length + unrec >= need.planets) && (!need.points || pts >= need.points) && lv.every(([t, L]) => lvMax(t) >= L);
      if (!ok()) missions.push({ m, ok }); // splněná už teď, a přesto ne k vyzvednutí = chybí nepřečtená podmínka
    }

    const step = (t, pid, kind, type, L, why, extra) => ({ t, pid, act: Object.assign({ kind, type, L, pid, cost: { metal: 0, crystal: 0, deuterium: 0 }, gain: 0, roiH: 0, pts: 0, sec: 0, why }, extra) });
    const newPlanet = (n) => {
      const p = radcePlanet({ id: 'kolonie-' + n, pn: 'Nová kolonie ' + n, lv: {} });
      fixMul(p);
      for (const x of RES) { p.cap[x] = radceCap(0); p.rate[x] = RADCE_BASE[x] * p.bonus[x]; }
      return p;
    };
    const maxP = acc0.maxPlanets > 0 ? acc0.maxPlanets : Infinity;
    const steps = [], curve = [];
    for (let i = 0; i <= ticks; i++) {
      const t = now + i * H;
      const done = jobs.filter((j) => j.end <= t).sort((a, b) => a.end - b.end);
      if (done.length) { jobs = jobs.filter((j) => j.end > t); for (const j of done) j.run(); }
      for (; ci < cargo.length && cargo[ci].at <= t; ci++) { const p = planets.find((q) => String(q.id) === String(cargo[ci].pid)); if (p) add(p, cargo[ci].res, 1); }
      const home = homeOf();
      for (const ms of missions) {
        if (ms.done || !ms.ok()) continue;
        ms.done = true; add(home, ms.m.reward, 1);
        steps.push(step(t, home.id, 'mis', '', ms.m.n, 'Mise ' + ms.m.n + ' splněna: odměna na ' + (home.name || 'domovskou planetu') + ' (odhad)', { gain: msu(ms.m.reward) }));
      }
      if (i % perDay === 0) curve.push({ t, pts, inc: planets.reduce((s, p) => s + msu(p.rate), 0) + (t >= lastAt ? msu(loot) / 24 : 0) });
      if (i === ticks) break;

      // volný slot planety (Astrofyzika + 1) -> kolonizace, nová planeta po letu
      // shortcut: kolonizační loď není v COST; počítá se jako hotová (hráč ji má), bez ceny
      const slots = Math.min(maxP, R.astrophysics ? lvR('astrophysics') + 1 : 0);
      while (planets.length + unrec + pend < slots) {
        const n = ++colN;
        pend++;
        steps.push(step(t, home.id, 'kol', 'colony', 0, 'Kolonizuj novou pozici (let asi 2 h, odhad)', { sec: RADCE_FLIGHT / 1000 }));
        jobs.push({ end: t + RADCE_FLIGHT, run: () => { pend--; planets.push(newPlanet(n)); } });
      }

      // volná fronta: nejlepší dostupná akce (nejmenší návratnost), kterou planeta zaplatí ze svého
      const accT = { research: R, planets: planets.length + unrec + pend, maxPlanets: maxP, all: planets, now: t, style: acc0.style };
      rEnds = rEnds.filter((e) => e > t);
      const rQ = radceQueues(planets, acc0.q);
      for (const p of planets) {
        let bFree = !(p.busyUntil > t), rFree = p === home && rEnds.length < rQ;
        if (!bFree && !rFree) continue;
        const list = radceRank(radceActions(p, accT));
        for (const a of list) {
          const isB = a.kind === 'b', useB = isB || (a.chain || []).some((c) => !R[c.type]); // řetěz s budovou (laboratoř) drží i stavbu
          if (isB ? !bFree : !rFree || (useB && !bFree) || [a].concat(a.chain || []).some((c) => runR[c.type] > t)) continue;
          if (!RES.every((x) => a.cost[x] <= p.stock[x])) continue;
          for (const x of RES) p.stock[x] -= a.cost[x];
          pts += a.pts;
          a.sec = secOf(a, p);
          const end = t + a.sec * 1000;
          steps.push({ t, pid: p.id, act: a });
          if (useB) { bFree = false; p.busyUntil = end; }
          if (!isB) { rEnds.push(end); rFree = rEnds.length < rQ; for (const c of [a].concat(a.chain || [])) runR[c.type] = end; }
          jobs.push({ end, run: () => { for (const c of a.chain || []) up(p, c.type, c.L); up(p, a.type, a.L); } });
          if (!bFree && !rFree) break;
        }
      }

      for (const p of planets) add(p, p.rate, H / 3.6e6, true);
      if (t >= lastAt) add(home, loot, H / 3.6e6 / 24);
    }
    return { steps, curve };
  };

  // Fronta budov: co zadat hned po sobě, dokud stačí suroviny a místa ve frontě. Úrovně stejné budovy = jedna položka (hra bere cílovou úroveň).
  // Hra platí položku až při startu a co udělá, když suroviny chybí, nevíme: proto se počítá jen s tím, co na planetě leží teď.
  const RADCE_QMAX = 10; // maxQueueSize stránky Budovy
  const radceQueue = (planet, acc, slots) => {
    const p = JSON.parse(JSON.stringify(planet)), et = Number((((acc || {}).research || {}).energy_technology || {}).level) || 0, list = [];
    const A = { ...acc, all: (Array.isArray((acc || {}).all) && acc.all.length ? acc.all : [planet]).map((x) => (String(x.id) === String(p.id) ? p : x)) };
    p.busyUntil = 0;
    for (let n = 0; n < slots;) {
      const acts = radceRank(radceActions(p, A)).filter((x) => x.kind === 'b'), m = acts.find((x) => x.gain > 0);
      const can = (x) => RES.every((r) => x.cost[r] <= p.stock[r]), size = (x) => (x.chain || []).concat(x).reduce((s, y) => s + y.L - (p.lv[y.type] || 0), 0);
      let a = acts[0];
      if (m && a.roiH > 0 && can(m) && n + size(m) <= slots) a = m; // místa jsou vzácná: nejdřív doly (příjem i nejvíc bodů), levné budovy doplní zbytek; plný sklad má přednost
      if (!a || !can(a)) break;
      const go = (a.chain || []).concat(a), k = size(a);
      if (!(k > 0) || n + k > slots) break;
      for (const x of go) {
        let e = list.find((y) => y.type === x.type);
        if (!e) list.push(e = { kind: 'b', pid: p.id, type: x.type, L: 0, n: 0, cost: { metal: 0, crystal: 0, deuterium: 0 }, pts: 0 });
        for (let L = (p.lv[x.type] || 0) + 1; L <= x.L; L++) {
          const c = radcePrice(x.type, L, p.rows[x.type]).cost;
          for (const r of RES) { p.stock[r] -= c[r]; e.cost[r] += c[r]; e.pts += c[r] / 1000; }
          e.n++;
        }
        e.L = x.L;
        radceUp(p, x.type, x.L, et);
      }
      n += k;
    }
    return list.sort((a, b) => (b.type === 'solar_plant') - (a.type === 'solar_plant')); // energie dřív než doly, které ji potřebují
  };

  // Plán (cíle): cena úrovní from+1 … to. ref = { from, to, cost } ze hry přenese případnou slevu planety. Neznámá budova = null.
  const goalCost = (type, from, to, ref) => {
    const a = typeof type === 'string' && (Object.hasOwn(COST, type) || /^ship_/.test(type)) ? rangeCost(type, from, to) : null;
    const b = a && ref && ref.cost ? rangeCost(type, ref.from, ref.to) : null;
    return a && (b ? Object.fromEntries(RES.map((r) => [r, b[r] > 0 ? Math.round(a[r] * ref.cost[r] / b[r]) : a[r]])) : a);
  };
  // Kdy půjde co postavit. p = { stock, rate (za hodinu), cap, arr: [{ ms, res }] co na planetu letí, goals: [{ type, has, to, from, cost } nebo { q, cost }] }.
  // Cíl se rozloží na úrovně a ze surovin planety se platí vždycky nejlevnější další krok. ms = za jak dlouho (Infinity = samo nikdy, cap = nevejde se do skladu).
  // shortcut: dobu stavby a vyšší výrobu z nových dolů nepočítá, časy jsou odhad; až bude vadit, použít radceSim
  const planSteps = (p) => {
    const H = 3.6e6, out = [], arr = (p.arr || []).slice().sort((a, b) => a.ms - b.ms);
    let t = 0, ai = 0, s = { ...p.stock };
    const next = (o) => {
      const { g } = o;
      if (g.q) return { g, L: 0, cost: g.cost, m: msu(g.cost) };
      const c = goalCost(g.type, o.L, o.L + 1, g);
      return c ? { g, L: o.L + 1, cost: c, m: msu(c) } : { g, L: g.to, cost: g.cost, m: msu(g.cost) };
    };
    const open = p.goals.map((g) => { const x = { g, L: g.has }; x.n = next(x); return x; });
    while (open.length) {
      const x = open.reduce((a, b) => (b.n.m < a.n.m ? b : a)), n = x.n; // cena dalšího kroku se počítá jen jednou
      let t1 = t, i1 = ai, s1 = { ...s }, w, cap = false, fly = false;
      const go = (ms) => { RES.forEach((k) => { s1[k] = projectStock(s1[k], p.rate[k], p.cap[k], ms / H); }); t1 += ms; };
      for (;;) {
        w = 0;
        cap = false;
        for (const k of RES) {
          const lack = n.cost[k] - s1[k];
          if (!(lack > 0)) continue;
          if (n.cost[k] > p.cap[k]) cap = true;
          w = Math.max(w, p.rate[k] > 0 && n.cost[k] <= p.cap[k] ? lack / p.rate[k] * H : Infinity);
        }
        const a = arr[i1];
        if (!(w > 0) || !a || a.ms - t1 >= w) break;
        go(Math.max(0, a.ms - t1));
        RES.forEach((k) => { s1[k] += a.res[k] || 0; });
        i1++;
        fly = true;
      }
      if (Number.isFinite(w)) {
        go(w);
        RES.forEach((k) => { s1[k] = Math.max(0, s1[k] - n.cost[k]); });
        out.push({ g: n.g, L: n.L, cost: n.cost, ms: t1, fly: fly && !(w > 0) });
        [t, ai, s] = [t1, i1, s1];
        x.L = n.L;
        if (n.g.q || n.L >= n.g.to) open.splice(open.indexOf(x), 1);
        else x.n = next(x);
      } else {
        out.push({ g: n.g, L: n.L, cost: n.cost, ms: Infinity, cap });
        open.splice(open.indexOf(x), 1); // na tenhle cíl se jen čekáním nedostane; ostatní jedou dál
      }
    }
    return out;
  };
  const planAct = (x, pid) => ({ kind: x.g.r ? 'r' : 'b', pid, type: x.g.type, name: x.g.name, pg: x.g.pg, L: x.L, cost: x.cost, pts: RES.reduce((s, r) => s + x.cost[r], 0) / 1000, gain: 0, roiH: 0, why: x.fly ? 'Cíl z plánu, suroviny letí.' : 'Cíl z plánu.' });
  // Plán pro Rádce: kroky jedné planety (jen stavby a výzkumy) → co nabídnout. Hotové suroviny = celá fronta, jinak nejbližší krok s časem.
  const planOffer = (steps, pid, slots, noRes) => {
    const act = (x) => planAct(x, pid);
    const use = steps.filter((x) => x.g.type && !x.g.q && !(x.g.r && noRes)), now = use.filter((x) => !(x.ms > 0));
    const q = [];
    for (const x of now.filter((y) => !y.g.r).slice(0, slots)) {
      const a = act(x), e = q.find((y) => y.type === a.type);
      if (!e) q.push({ ...a, n: 1 });
      else { e.n++; e.L = a.L; e.pts += a.pts; e.cost = Object.fromEntries(RES.map((r) => [r, e.cost[r] + a.cost[r]])); }
    }
    const r = now.find((x) => x.g.r), items = [];
    if (q.length) items.push({ act: q[0], queue: q, plan: true });
    if (r) items.push({ act: act(r), plan: true });
    if (!items.length && use.length) {
      const x = use.reduce((a, b) => (b.ms < a.ms ? b : a));
      items.push({ act: act(x), plan: true, waitMin: Math.ceil(x.ms / 6e4 - 1e-9), ...(x.ms === Infinity ? { why: (x.cap ? 'Do skladu se nevejde' : 'Planeta sama nevyrobí') + ', pošli suroviny' } : {}) });
    }
    return items;
  };

  // Rádce růstu: „Teď“. Co má dělat každá planeta právě teď; stará nebo chybějící data = stale (todo „Otevři Budovy“).
  // state = { now, planets: Planet[], missing?: [{ id, name }], acc, cargo: [{ pid, at, res }] }. Čistá funkce, bez Date.now().
  const RADCE_STALE = 24 * 3.6e6, RADCE_WAIT = 7 * 24 * 3.6e6;
  const RADCE_NONE = 'Vynechal jsi všechny planety';
  const radceNow = (state) => {
    const st = state || {}, now = Number(st.now) || 0, acc0 = st.acc || {};
    const planets = (Array.isArray(st.planets) ? st.planets : []).filter(Boolean);
    const cargo = (Array.isArray(st.cargo) ? st.cargo : []).filter((c) => c && Number(c.at) > now);
    const items = [], todo = [];
    if (!planets.length && (st.every || []).length && st.every.every((p) => p.skip)) todo.push(RADCE_NONE);
    // all = všechny planety (i stale), ať je domov v radceNow a radceActions tentýž
    const accT = { research: acc0.research, planets: acc0.planets, maxPlanets: acc0.maxPlanets, mission: acc0.mission, academy: acc0.academy, all: planets, now, style: acc0.style };
    const STORE = { metal: 'metal_storage', crystal: 'crystal_storage', deuterium: 'deuterium_tank' };
    const resBusy = radceLaneEnds(acc0, now).length >= radceQueues(planets, acc0.q);
    const running = (c) => { const r = (acc0.research || {})[c.type]; return !!r && Number(r.busy) > now; };
    const home = planets.length ? planets.reduce((h, p) => ((p.lv.research_lab || 0) > (h.lv.research_lab || 0) ? p : h), planets[0]) : null;

    if (home && acc0.mission && acc0.mission.claim) {
      const cl = radceActions(home, accT).find((a) => a.kind === 'claim');
      if (cl) items.push({ pid: home.id, name: home.name, act: cl });
    }
    // čas (ms od teď), kdy planeta zaplatí cenu: příjem do stropu + náklad na cestě; null = do 7 dní ne
    const waitMs = (p, cost) => {
      const RS = ['metal', 'crystal', 'deuterium'];
      const arr = cargo.filter((c) => c.pid === p.id).sort((a, b) => a.at - b.at);
      const starts = [0].concat(arr.map((c) => c.at - now));
      for (let i = 0; i < starts.length; i++) {
        const s = starts[i], end = i + 1 < starts.length ? starts[i + 1] : Infinity;
        if (s > RADCE_WAIT) break;
        let T = s;
        for (const r of RS) {
          const got = arr.filter((c) => c.at - now <= s).reduce((x, c) => x + (Number(c.res && c.res[r]) || 0), 0);
          const need = cost[r] - p.stock[r] - got;
          if (need <= 0) continue;
          const cap = p.cap[r] > 0 ? p.cap[r] : radceCap(p.lv[STORE[r]] || 0), room = Math.max(0, cap - p.stock[r]); // strop platí jen pro výrobu
          if (!(p.rate[r] > 0) || need > room) { T = Infinity; break; }
          T = Math.max(T, need / p.rate[r] * 3.6e6);
        }
        if (T < end && T <= RADCE_WAIT) return T;
      }
      return null;
    };
    for (const p of planets) {
      // záznam z Budov už je: stačí Impérium (obnoví všechny planety najednou)
      if (now - p.t > RADCE_STALE) { items.push({ pid: p.id, name: p.name, stale: true }); if (!todo.includes('Otevři Impérium')) todo.push('Otevři Impérium'); continue; }
      const busy = p.busyUntil > now, it = { pid: p.id, name: p.name };
      if (busy) { it.busy = true; it.until = p.busyUntil; }
      // fronta výzkumu je zvláštní: domov zaneprázdněný budovou (ne laboratoří) může dál zadat výzkum
      const onlyR = busy && p === home && p.busyType !== 'research_lab';
      // známá fronta s volným místem: další stavby jdou přidat i za běhu (úrovně z fronty se berou jako hotové, jejich cena už je ze zásoby pryč)
      const pend = busy ? (p.queue || []).length : 0, more = pend > 0 && pend < RADCE_QMAX;
      if (busy && !onlyR && !more) { items.push(it); continue; }
      const v = more ? JSON.parse(JSON.stringify(p)) : p, pays = (x) => ['metal', 'crystal', 'deuterium'].every((r) => x.cost[r] <= v.stock[r]);
      if (more) { v.busyUntil = 0; for (const q of p.queue) radceUp(v, q.type, q.L, Number(((acc0.research || {}).energy_technology || {}).level) || 0); }
      // cíle, které si hráč zadal v Plánu, mají přednost; na jejich suroviny se čeká a jiná stavba se nenabízí
      const mine = planOffer((st.plan || {})[p.id] || [], p.id, RADCE_QMAX - pend, resBusy || (busy && !onlyR));
      if (mine.length) {
        const ok = mine.filter((x) => !running(x.act) && (!busy || (!(x.waitMin > 0) && (more || x.act.kind === 'r'))));
        items.push(...(ok.length ? ok.map((x) => ({ ...it, ...x, ...(more && x.queue ? { add: true } : {}) })) : [it]));
        continue;
      }
      const can = radceRank(radceActions(v, accT)).filter((x) => (x.kind === 'r' || x.kind === 'col' ? (!busy || onlyR) && !resBusy && ![x].concat(x.chain || []).some(running) && !(onlyR && (x.chain || []).some((c) => !(acc0.research || {})[c.type])) : !busy || (more && pays(x)))); // řetěz s budovou (laboratoř) potřebuje i volnou stavbu, jako v simulaci
      const a = can[0];
      if (a) {
        it.act = a;
        if (!['metal', 'crystal', 'deuterium'].every((r) => a.cost[r] <= p.stock[r])) {
          const w = waitMs(p, a.cost);
          it.waitMin = w === null ? Infinity : Math.ceil(w / 6e4 - 1e-9);
          if (w === null) it.why = 'Suroviny nestačí ani do 7 dnů';
        }
      }
      items.push(it);
      // domov má i volnou frontu výzkumu: druhý krok, když suroviny stačí na oba a výzkum nepotřebuje stavbu
      const isR = (x) => x.kind === 'r' || x.kind === 'col';
      const b = a && !(it.waitMin > 0) && can.find((x) => isR(x) !== isR(a) && (x.kind === 'b' || isR(x)) && ![a, x].some((y) => (y.chain || []).some((c) => !(acc0.research || {})[c.type]))
        && ['metal', 'crystal', 'deuterium'].every((r) => a.cost[r] + x.cost[r] <= p.stock[r]));
      const second = b ? { pid: p.id, name: p.name, act: b } : null;
      if (second) items.push(second);
      const bi = [it, second].find((x) => x && x.act && x.act.kind === 'b' && !(x.waitMin > 0)), ri = [it, second].find((x) => x && x.act && isR(x.act) && !(x.waitMin > 0));
      if (bi) {
        const w = ri ? Object.assign({}, v, { stock: Object.fromEntries(['metal', 'crystal', 'deuterium'].map((r) => [r, v.stock[r] - ri.act.cost[r]])) }) : v; // suroviny na výzkum fronta nechá
        bi.queue = radceQueue(w, accT, RADCE_QMAX - pend);
        if (more) bi.add = true;
      }
    }
    for (const m of Array.isArray(st.missing) ? st.missing : []) {
      if (!m) continue;
      const mine = planOffer((st.plan || {})[m.id] || [], m.id, RADCE_QMAX, resBusy).filter((x) => !(x.waitMin > 0) && !running(x.act));
      if (mine.length) items.push(...mine.map((x) => ({ pid: m.id, name: m.name, ...x }))); // cenu cíle z plánu známe i bez Budov
      else items.push({ pid: m.id, name: m.name, stale: true, miss: true }); // bez záznamu: ceny zná jen stránka Budov
      todo.push('Otevři Budovy planety ' + m.name);
    }
    // volná fronta bez výhodného výzkumu: aspoň připomenout, výběr je na hráči
    if (home && now - home.t <= RADCE_STALE && Object.keys(acc0.research || {}).length && !resBusy && !items.some((it) => it.act && (it.act.kind === 'r' || it.act.kind === 'col'))) todo.push('Máš volnou frontu výzkumu. Vyber si výzkum');
    const free = acc0.academy ? Number(acc0.academy.free) || 0 : 0;
    if (free > 0) todo.push('Rozdej ' + free + ' bodů v Akademii');
    return { items, todo };
  };
  // Hlavní krok „Teď“ z radceNow().items: z hned proveditelných ten s nejvíc body, při shodě nejkratší návratnost (odměna mise vždy první);
  // jinak ten, na který se čeká nejkratší dobu. null = nic.
  const radceItPts = (it) => (it.queue && it.queue.length ? it.queue.reduce((s, x) => s + x.pts, 0) : Number(it.act.pts) || 0); // body kroku, u fronty celé
  const radcePick = (items) => {
    const ok = (Array.isArray(items) ? items : []).filter((it) => it && it.act && !it.act.warn);
    return ok.filter((it) => !(it.waitMin > 0)).sort((a, b) => (b.act.kind === 'claim') - (a.act.kind === 'claim') || !!b.plan - !!a.plan || radceItPts(b) - radceItPts(a) || a.act.roiH - b.act.roiH)[0] ||
      ok.filter((it) => Number.isFinite(it.waitMin)).sort((a, b) => a.waitMin - b.waitMin)[0] || null;
  };

  // Rádce růstu, vzhled B: časová osa front na `hours` od now. Čistá funkce. items = radceNow(state).items.
  // Řádek stavby na planetu + řádek výzkumu. Bloky = běžící stavba / výzkum (run) a kroky radceSim; mezera = „stojí“ s důvodem.
  // l, w jsou % okna (0–100, bez překryvu). useNow = doba běžících, usePlan = doba všech bloků (% času řádků s čerstvými daty). pts = body za okno z křivky.
  const radceLanes = (state, sim, items, hours) => {
    const st = state || {}, now = Number(st.now) || 0, win = (Number(hours) > 0 ? Number(hours) : 24) * 3.6e6, end = now + win;
    const R = st.acc && st.acc.research && typeof st.acc.research === 'object' && !Array.isArray(st.acc.research) ? st.acc.research : {};
    const steps = (sim && Array.isArray(sim.steps) ? sim.steps : []).filter((s) => s && s.act && Number.isFinite(Number(s.t)) && Number(s.act.sec) > 0);
    const its = (Array.isArray(items) ? items : []).filter(Boolean);
    const pct = (x) => Math.min(100, Math.max(0, (x - now) / win * 100));
    const lanes = [];
    let on = 0, runMs = 0, planMs = 0;
    const stale = (id, name, kind, why) => lanes.push({ id, name, kind, stale: true, blocks: [], gaps: [{ l: 0, w: 100, why }] });
    const lane = (id, name, kind, jobs, waiting) => {
      const L = { id, name, kind, blocks: [], gaps: [] };
      // mezera kratší než hodinový krok simulace se jen nekreslí; využití počítá jen skutečnou dobu bloků, ne skryté mezery
      const gap = (a, b, why) => { if (b - a < 3.6e6) return; const l = pct(a), w = pct(b) - l; if (w > 0) L.gaps.push({ l, w, why }); };
      let at = now;
      on++;
      for (const j of jobs.filter((x) => Number.isFinite(x.from) && Number.isFinite(x.to) && x.to > x.from).sort((x, y) => x.from - y.from)) {
        gap(at, j.from, 'čeká na suroviny');
        const l = pct(Math.max(j.from, at)), w = pct(j.to) - l;
        if (w > 0) { L.blocks.push({ l, w, act: j.act, run: !!j.run }); planMs += w / 100 * win; if (j.run) runMs += w / 100 * win; }
        at = Math.max(at, j.to);
      }
      gap(at, end, waiting ? 'čeká na suroviny' : 'nic výhodného');
      lanes.push(L);
    };
    const job = (s) => ({ from: Number(s.t), to: Number(s.t) + Number(s.act.sec) * 1000, act: s.act });
    for (const p of (Array.isArray(st.planets) ? st.planets : []).filter(Boolean)) {
      if (now - p.t > RADCE_STALE) { stale(p.id, p.name, 'b', 'otevři Budovy'); continue; }
      const lv = p.lv || {}, jobs = [];
      if (p.busyUntil > now) jobs.push({ from: now, to: Number(p.busyUntil), run: true, act: { kind: 'b', type: p.busyType || '', L: p.busyType ? (lv[p.busyType] || 0) + 1 : 0, pid: p.id } });
      // výzkum s budovou v řetězu (laboratoř) drží i stavbu planety, stejně jako v simulaci
      for (const s of steps) if (String(s.pid) === String(p.id) && (s.act.kind === 'b' || (s.act.kind === 'r' && (s.act.chain || []).some((c) => c && !R[c.type])))) jobs.push(job(s));
      const it = its.find((x) => String(x.pid) === String(p.id));
      lane(p.id, p.name, 'b', jobs, !!(it && it.act && it.waitMin > 0));
    }
    for (const m of Array.isArray(st.missing) ? st.missing : []) if (m) stale(m.id, m.name, 'b', 'otevři Budovy');
    // shortcut: víc front výzkumu je tu v jednom pruhu; okno rádce z pruhů bere jen body, až se budou kreslit, rozdělit
    if (!Object.keys(R).length) stale('r', 'Výzkum', 'r', 'otevři Výzkum');
    else {
      const jobs = [];
      for (const [t, r] of Object.entries(R)) if (r && Number(r.busy) > now) jobs.push({ from: now, to: Number(r.busy), run: true, act: { kind: 'r', type: t, L: (Number(r.level) || 0) + 1 } });
      // 'col' = Astrofyzika z radceActions (výzkum); 'kol' = let kolonizační lodi ze simulace, není fronta, nekreslí se
      for (const s of steps) if (s.act.kind === 'r' || s.act.kind === 'col') jobs.push(job(s));
      lane('r', 'Výzkum', 'r', jobs, its.some((x) => x.act && (x.act.kind === 'r' || x.act.kind === 'col') && x.waitMin > 0));
    }
    const cv = sim && Array.isArray(sim.curve) ? sim.curve : [], i = Math.min(Math.round(win / 864e5), cv.length - 1);
    const pts = i > 0 ? Number(cv[i] && cv[i].pts) - Number(cv[0] && cv[0].pts) : 0;
    return { lanes, useNow: on ? runMs / (on * win) * 100 : 0, usePlan: on ? planMs / (on * win) * 100 : 0, pts: Number.isFinite(pts) ? pts : 0 };
  };

  // Rádce růstu, vzhled B (Osa): kdy může každá planeta stavět, na logaritmické ose teď … 7 dní. Čistá funkce. items = radceNow(state).items.
  // Stavba v rychlém vesmíru trvá minuty, čekání na suroviny dny: lineární osa by stavby ukázala jako 0 % šířky.
  // row.kind: go (hned) | soon (do 30 min) | wait | busy (staví, volno za min) | none (nic výhodného / nestihne za 7 dní) | old (stará data).
  const RADCE_AXIS_MAX = 7 * 1440;
  const radceAxisX = (min) => (Number(min) > 0 ? Math.min(100, Math.log1p(Number(min)) / Math.log1p(RADCE_AXIS_MAX) * 100) : 0);
  const radceAxis = (state, items) => {
    const st = state || {}, now = Number(st.now) || 0, rows = [];
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || typeof it !== 'object') continue;
      const r = { pid: it.pid, name: String(it.name == null ? '' : it.name), act: it.act && typeof it.act === 'object' ? it.act : null, min: 0 };
      if (it.queue) r.queue = it.queue;
      if (it.add) r.add = true;
      if (it.plan) r.plan = true;
      const w = Number(it.waitMin);
      if (it.stale) { r.kind = 'old'; r.miss = !!it.miss; }
      else if (!r.act && it.busy) { r.kind = 'busy'; r.min = Math.max(0, Math.ceil((Number(it.until) - now) / 6e4)) || 0; }
      else if (!r.act) { r.kind = 'none'; r.why = 'Nic výhodného'; }
      else if (r.act.warn) { r.kind = 'none'; r.why = String(r.act.warn); }
      else if (!(w > 0)) r.kind = 'go';
      else if (!Number.isFinite(w)) { r.kind = 'none'; r.why = typeof it.why === 'string' ? it.why : 'Suroviny nestačí ani do 7 dnů'; }
      else { r.kind = w <= 30 ? 'soon' : 'wait'; r.min = w; }
      rows.push(r);
    }
    const ord = { go: 0, soon: 1, wait: 1, busy: 1, none: 2, old: 3 };
    rows.sort((a, b) => ord[a.kind] - ord[b.kind] || (a.act && a.act.kind === 'claim' ? -1 : 0) - (b.act && b.act.kind === 'claim' ? -1 : 0) || !!a.add - !!b.add || a.min - b.min);
    const ready = new Set(rows.filter((r) => r.kind === 'go' && r.act.kind !== 'claim').map((r) => String(r.pid))).size;
    const later = rows.filter((r) => r.min > 0).map((r) => r.min);
    // výzkum: jeden řádek na frontu, nejdřív běžící podle konce, potom volné
    const R = st.acc && st.acc.research && typeof st.acc.research === 'object' && !Array.isArray(st.acc.research) ? st.acc.research : {};
    const n = radceQueues(Array.isArray(st.planets) ? st.planets : [], st.acc && st.acc.q), left = Object.entries(R).filter(([, x]) => x && Number(x.busy) > now);
    const research = radceLaneEnds(st.acc, now).sort((a, b) => b - a).slice(0, n).reverse().map((end) => {
      const i = left.findIndex(([, x]) => Math.abs(Number(x.busy) - end) < 5000), [t, x] = i >= 0 ? left.splice(i, 1)[0] : ['', {}];
      return { kind: 'run', type: t, L: Number(x.to) || (Number(x.level) || 0) + 1, end, min: Math.ceil((end - now) / 6e4) };
    });
    while (research.length < n) research.push({ kind: 'free' });
    return { rows, ready, nextMin: later.length ? Math.min(...later) : null, research };
  };

  // Rádce růstu: Impérium obnoví záznam planety bez Budov. Impérium nemá ceny ani doby: vezmou se z posledního záznamu Budov (old)
  // a přepočítají na nové úrovně. Změřeno 6. 12. 2026 na 19 planetách Aurory: cena roste přesně ×krok za úroveň,
  // doba = (kov + krystal) / ((1 + robotika) · 2^nanity), produkce i energie úrovně L = základ · L · 1,1^L.
  // shortcut: budovy mimo tabulku mají krok ×2 (změřeno: sklady, továrny, loděnice, laboratoř, falanga, brána); jiný krok = cena vedle, doplnit do tabulky
  const RADCE_COST_F = { metal_mine: 1.5, crystal_mine: 1.5, deuterium_synthesizer: 1.5, solar_plant: 1.5, sensor_disruptor: 2.5 };
  // emp = { lv, fill, stock, busy, busyType } z Impéria; t = čas záznamu. Bez záznamu z Budov (cen) vrátí null.
  const radceFromEmpire = (old, emp, t) => {
    const o = old && typeof old === 'object' ? old : null, e = emp && typeof emp === 'object' ? emp : {};
    if (!o || !o.rows || typeof o.rows !== 'object' || !o.lv || typeof o.lv !== 'object') return null;
    const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const lv = Object.assign({}, o.lv);
    for (const [k, v] of Object.entries(e.lv && typeof e.lv === 'object' ? e.lv : {})) if (Number.isInteger(v) && v >= 0 && v <= 60) lv[k] = v;
    const g = (L) => (L > 0 ? L * Math.pow(1.1, L) : 0);
    const spd = (v) => (1 + n(v.robotics_factory)) * Math.pow(2, n(v.nanite_factory));
    const sp = spd(o.lv) / spd(lv);
    // hodnota úrovně a → b; z úrovně 0 (hodnota 0) se počítá z „další úrovně“ (úroveň 1)
    const sc = (x, a, b) => (g(a) > 0 ? n(x) * g(b) / g(a) : 0);
    const rows = {};
    const busy = n(e.busy) > 0 ? n(e.busy) : 0, bt = busy && /^[a-z_]+$/.test(e.busyType || '') ? e.busyType : '';
    const queue = busy && Array.isArray(e.queue) ? e.queue : [], top = {};
    for (const q of queue) top[q.type] = Math.max(top[q.type] || 0, n(q.L));
    for (const [k, r0] of Object.entries(o.rows)) {
      const r = r0 && typeof r0 === 'object' ? r0 : {}, c = r.cost && typeof r.cost === 'object' ? r.cost : {};
      // cena, doba a „next“ patří k úrovni nl (Budovy: next_level = hotová + 1 + počet ve frontě), produkce k hotové úrovni
      const L0 = n(o.lv[k]), L = n(lv[k]), nl0 = n(r.nl) > L0 ? n(r.nl) : L0 + 1, nl = top[k] > L ? top[k] + 1 : L + (bt === k ? 2 : 1);
      const f = Math.pow(RADCE_COST_F[k] || 2, nl - nl0);
      rows[k] = {
        cost: { metal: Math.round(n(c.metal) * f), crystal: Math.round(n(c.crystal) * f), deuterium: Math.round(n(c.deuterium) * f) },
        sec: Math.max(n(r.sec) > 0 ? 1 : 0, Math.round(n(r.sec) * f * sp)), nl,
        prod: L0 > 0 ? sc(r.prod, L0, L) : sc(r.next, nl0, L), next: sc(r.next, nl0, nl),
        en: L0 > 0 ? sc(r.en, L0, L) : sc(r.nextEn, nl0, L), nextEn: sc(r.nextEn, nl0, nl),
      };
    }
    return Object.assign({}, o, { t, lv, rows, fill: e.fill || o.fill, stock: e.stock || o.stock, busy, busyType: bt, queue, est: false });
  };

  // Rádce růstu: Impérium obnoví záznam výzkumu: úrovně a fronta. Cena (kotva refL) a podmínky zůstanou ze stránky Výzkum.
  // emp = { lv: { typ: hotová úroveň }, busy: { typ: konec poslední položky typu }, to: { typ: její úroveň }, ends: [konce všech položek] }.
  // Bez záznamu ze stránky Výzkum vrátí null.
  // shortcut: Impérium neříká, ve které frontě položka je; konce front drží ze stránky Výzkum, dokud sedí s položkami, jinak je každá položka fronta.
  // Výzkum přidaný z jiného zařízení do kratší fronty se tak pozná až po otevření stránky Výzkum.
  const radceResearchFromEmpire = (old, emp, t) => {
    const o = old && typeof old === 'object' && old.list && typeof old.list === 'object' ? old : null;
    if (!o) return null;
    const e = emp && typeof emp === 'object' ? emp : {};
    const lv = e.lv && typeof e.lv === 'object' ? e.lv : {}, busy = e.busy && typeof e.busy === 'object' ? e.busy : {};
    const list = {};
    for (const [k, v] of Object.entries(o.list)) {
      const L = lv[k];
      if (!(Number.isInteger(L) && L >= 0 && L <= 60)) { list[k] = v; continue; }
      list[k] = Object.assign({}, v, { level: L, busy: Number(busy[k]) > 0 ? Number(busy[k]) : 0 });
      delete list[k].to;
      if (list[k].busy && e.to && Number(e.to[k]) > L) list[k].to = Number(e.to[k]);
    }
    const ends = (Array.isArray(e.ends) ? e.ends : Object.values(busy)).map(Number).filter((x) => x > 0), near = (a, x) => a.some((y) => Math.abs(y - x) < 5000);
    const kept = (Array.isArray(o.lanes) ? o.lanes : []).filter((x) => near(ends, x));
    return { t, list, q: Number(o.q) || 0, lanes: kept.length && near(kept, Math.max(...ends)) ? kept : ends };
  };

  // Záznam nákladu: nový seznam z lišty + přistálý náklad ze starého záznamu (24 h), každý jednou (lišta ho chvíli ukazuje i po přistání).
  const radceCargoMerge = (old, list, now) => {
    const key = (c) => c.from + '|' + c.to + '|' + c.at, have = new Set(list.map(key));
    const keep = (Array.isArray(old) ? old : []).filter((c) => c && typeof c === 'object' && Number(c.at) <= now && Number(c.at) > now - 24 * 3.6e6 && !have.has(key(c)));
    return keep.concat(list);
  };

  // Rádce růstu: state pro radceNow / radceSim z uložených záznamů. Čistá funkce; vadná část se přeskočí, nic nevyhodí.
  // src = { b, e, r, m, a, c: obsah klíčů cgplus:radce:*, pl: cgplus:planets: (zásoba z horní lišty a Impéria), tm: cgplus:timers: (konce front planet), known: [{ id, name, coord }] planety účtu, days + today: Statistiky, dev: Date.now() }.
  // Hodiny: now, konce staveb (busy) a přílety nákladu (at) jsou hodiny hry; záznamy mají t z hodin počítače (Date.now()).
  // t se proto posune o rozdíl hodin (now − dev), ať se všude porovnává jen čas hry.
  // shortcut: body hráče doplněk nečte (points 0): křivka ukazuje přírůstek a mise s podmínkou bodů se v plánu splní později; až bude zdroj bodů, doplnit
  const radceStateOf = (src, now) => {
    const s = src || {}, RS = ['metal', 'crystal', 'deuterium'];
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
    const res = (x) => { const o = obj(x), r = {}; for (const k of RS) r[k] = Math.max(0, num(o[k])); return r; };
    const ck = (x) => { const m = /(\d+):(\d+):(\d+)/.exec(String(x == null ? '' : x)); return m ? m[1] + ':' + m[2] + ':' + m[3] : ''; };
    const STORE = { metal: 'metal_storage', crystal: 'crystal_storage', deuterium: 'deuterium_tank' };
    const known = (Array.isArray(s.known) ? s.known : []).filter((k) => k && k.id != null && String(k.id) !== '');
    const ids = new Set(known.map((k) => String(k.id)));
    const e = obj(s.e), pl = obj(s.pl), stock0 = new Map(), byCoord = {}, planets = [], hints = [];
    const shift = s.dev != null && Number.isFinite(Number(s.dev)) ? now - Number(s.dev) : 0;
    // měsíc má souřadnice své planety: vyhrává první odkaz seznamu (planeta je nad svým měsícem)
    // shortcut: seznam planet měsíc od planety nerozliší (oba bez aria-label); až bude znak měsíce, brát jen planety
    for (const k of known) if (ck(k.coord) && !byCoord[ck(k.coord)]) byCoord[ck(k.coord)] = String(k.id);
    // úrovně z úložiště 0–60: nesmysl (1e6) by jinak zahltil simulaci
    const lvl = (x) => Math.min(60, Math.max(0, num(x)));
    const lvs = (o) => { const x = {}; for (const [k, v] of Object.entries(o)) x[k] = lvl(v); return x; };
    const moons = new Set(), tm = obj(s.tm);
    for (const [id, rec] of Object.entries(obj(s.b))) {
      if (ids.size && !ids.has(id)) continue; // planeta už v seznamu účtu není
      const r = obj(rec), en = obj(e[id]), rw = obj(r.rows);
      // ⚠️ ověřit ve hře: Budovy měsíce nemají Důl na kov (jako v OGame); měsíc není planeta rádce
      if (Object.keys(rw).length && !rw.metal_mine) { moons.add(id); continue; }
      const lv = r.lv && typeof r.lv === 'object' && !Array.isArray(r.lv) ? lvs(r.lv) : null;
      const p = radcePlanet(Object.assign({}, r, { id, lv, energy: en.energy != null ? en.energy : r.energy }));
      if (!p) continue;
      const k0 = known.find((k) => String(k.id) === id);
      p.name = String(p.name || (k0 && k0.name) || '#' + id);
      if (p.t > 0) p.t += shift;
      if (p.queue.length) p.busyUntil = Math.max(p.busyUntil, p.queue[p.queue.length - 1].end);
      // zásoba: novější čtení horní lišty nebo Impéria (cgplus:planets:) vyhrává; úrovně a stáří dál ze záznamu (p.t)
      const lr = obj(pl[id]), ls = obj(lr.s), lt = num(lr.t) + shift;
      const s0 = lt > p.t && lt <= now && RS.every((x) => typeof ls[x] === 'number' && ls[x] >= 0) ? { t: lt, s: res(ls) } : { t: p.t, s: res(p.stock) };
      stock0.set(p, s0);
      p.stock = Object.assign({}, s0.s);
      // stavba zadaná bez nového načtení Budov: konec fronty z časovačů (cgplus:timers:, hodiny hry), pozdější než záznam
      const tb = num(obj(tm[id]).building);
      if (tb > p.busyUntil && tb > p.t) {
        if (!p.busyType && tb <= now) p.t = 0; // po záznamu se postavila neznámá budova: úrovně jsou staré
        p.busyUntil = tb;
      }
      // stavba ze záznamu už skončila, úrovně jsou staré: planeta potřebuje nová data z Budov, nic za ni nehádat
      // (se známou frontou víme, co se postavilo: úrovně se zvednou níž)
      if (p.busyType && p.busyUntil > 0 && p.busyUntil <= now && !p.queue.length) p.t = 0;
      // ikonka hry v seznamu planet je živá: staví, ale konec neznám → stará data; nestaví → uložená stavba je zrušená
      const ic = obj(s.icon)[id];
      if (ic === true && !(p.busyUntil > now)) p.t = 0;
      if (ic === false && p.busyUntil > now) {
        if (r.est) p.t = 0; // časy víc položek byly jen odhad: fronta mohla doběhnout dřív
        p.busyUntil = 0; p.busyType = ''; p.queue = p.queue.filter((q) => q.end <= now);
      }
      planets.push(p);
    }
    // souřadnice ze jména záznamu (bez seznamu planet): přednost má záznam s doly (měsíc doly nemá jako v OGame; ve hře neověřeno)
    const mines = (p) => ((p.lv.metal_mine || 0) + (p.lv.crystal_mine || 0) + (p.lv.deuterium_synthesizer || 0) > 0 ? 1 : 0);
    for (const p of planets.slice().sort((x, y) => mines(y) - mines(x))) if (ck(p.name) && !byCoord[ck(p.name)]) byCoord[ck(p.name)] = String(p.id);
    const have = new Set(planets.map((p) => String(p.id))), missing = [], seen = new Set();
    for (const k of known) {
      // bez záznamu a se souřadnicí planety nad ním = měsíc (⚠️ ověřit ve hře); nechybí
      const c = ck(k.coord), moon = moons.has(String(k.id)) || (c && seen.has(c));
      if (c) seen.add(c);
      if (!moon && !have.has(String(k.id)) && !missing.some((m) => m.id === String(k.id))) missing.push({ id: String(k.id), name: String(k.name || '#' + k.id) });
    }
    const cargo = [], landed = [];
    for (const c of Array.isArray(s.c) ? s.c : []) {
      // vracející se flotila: domov je ⚠️ (ověřit ve hře) from, to = cíl (pirát, expedice); starý záznam jen s to
      const at = num(c && c.at), pid = c ? byCoord[ck(c.from)] || byCoord[ck(c.to)] : '';
      if (at > now && pid) cargo.push({ pid, at, res: res(c.res) });
      else if (at > 0 && pid) landed.push({ pid, at, res: res(c.res) });
    }
    // zásoba do teď: příjem do stropu skladu; náklad přistálý po čtení zásoby se přičte (může přes strop, výroba pak stojí)
    landed.sort((a, b) => a.at - b.at);
    for (const p of planets) {
      const s0 = stock0.get(p), cap = (x) => (p.cap[x] > 0 ? p.cap[x] : radceCap(p.lv[STORE[x]] || 0));
      let t = s0.t;
      const st = Object.assign({}, s0.s);
      for (const c of landed) {
        if (c.pid !== String(p.id) || !(c.at > s0.t)) continue;
        for (const x of RS) st[x] = projectStock(st[x], p.rate[x], cap(x), Math.max(0, (c.at - t) / 3.6e6)) + c.res[x];
        t = c.at;
      }
      for (const x of RS) p.stock[x] = projectStock(st[x], p.rate[x], cap(x), Math.max(0, (now - t) / 3.6e6));
    }
    const research = {};
    for (const [t, v] of Object.entries(obj(obj(s.r).list))) {
      if (!/^[a-z_]+$/.test(t) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const r = { level: lvl(v.level), to: lvl(v.to), refL: lvl(v.refL) || lvl(v.level) + 1, cost: res(v.cost), req: obj(v.req), sec: num(v.sec), busy: num(v.busy), name: typeof v.name === 'string' ? v.name : '' };
      // výzkum ze záznamu už doběhl: úroveň +1, cena dál ze své kotvy refL
      if (r.busy > 0 && r.busy <= now) { r.level = Math.max(r.level + 1, r.to); r.busy = 0; }
      research[t] = r;
    }
    // fronta budov: hotové položky zvednou úroveň; co při čtení zásoby ještě nezačalo, ze zásoby odečti (hra platí až při startu)
    for (const p of planets) {
      const q = p.queue, t0 = stock0.get(p).t;
      if (!q.length) continue;
      q.forEach((x, i) => {
        const c = i && q[i - 1].end > t0 ? radcePrice(x.type, x.L, p.rows[x.type]) : null;
        if (c) for (const r of RS) p.stock[r] = Math.max(0, p.stock[r] - c.cost[r]);
        if (x.end <= now) radceUp(p, x.type, x.L, research.energy_technology ? research.energy_technology.level : 0);
      });
      p.queue = q.filter((x) => x.end > now);
      p.busyType = p.queue.length ? p.queue[0].type : '';
    }
    const m = obj(s.m), cl = m.claim && typeof m.claim === 'object' && !Array.isArray(m.claim) ? m.claim : null;
    const mission = {
      claim: cl ? { n: num(cl.n), name: String(cl.name || ''), text: String(cl.text || '') } : null,
      next: (Array.isArray(m.next) ? m.next : []).filter((x) => x && typeof x === 'object').map((x) => {
        const nd = obj(x.need), need = {};
        if (nd.planets != null) need.planets = num(nd.planets);
        if (nd.points != null) need.points = num(nd.points);
        if (Object.keys(obj(nd.levels)).length) { need.levels = {}; for (const [k, v] of Object.entries(nd.levels)) need.levels[k] = num(v); }
        return { n: num(x.n), name: String(x.name || ''), need, reward: res(x.reward), text: String(x.text || '') };
      }),
    };
    const a = obj(s.a);
    // kořist: průměr za den ze Statistik, poslední 3 dny před dneškem (jen dny se záznamem)
    const loot = { metal: 0, crystal: 0, deuterium: 0 }, today = String(s.today);
    if (/^\d{4}-\d{2}-\d{2}$/.test(today) && !isNaN(Date.parse(today + 'T00:00:00Z'))) {
      const days = obj(s.days), list = [1, 2, 3].map((i) => days[shiftDay(today, -i)]).filter((d) => d && typeof d === 'object' && !Array.isArray(d)).map(fixDay);
      if (list.length) { const t = dayTotal(sumDays(list)); for (const x of RS) loot[x] = Math.max(0, t[x] / list.length); }
    }
    // planety, které hráč v okně rádce vynechal (1.58.0): rádce s nimi nepočítá. Účet je ale dál má: drží místo kolonie (acc.planets) a fronty výzkumu (acc.q).
    const skip = obj(s.skip), order = (id) => { const i = known.findIndex((k) => String(k.id) === String(id)); return i < 0 ? Infinity : i; }, full = (p) => { const c = ck((known[order(p.id)] || {}).coord); return c && !ck(p.name) ? p.name + ' [' + c + ']' : p.name; }, sr = obj(s.r), use = planets.filter((p) => !skip[p.id]);
    const every = planets.concat(missing).map((p) => ({ id: String(p.id), name: full(p), skip: !!skip[p.id], i: order(p.id) })).sort((x, y) => (x.i === y.i ? 0 : x.i - y.i));
    const q = use.length < planets.length ? radceQueues(planets, sr.q) : num(sr.q);
    if (use.some((p) => !(String(p.id) in e)) || (num(e.t) > 0 && num(e.t) + shift < now - 86400000)) hints.push('Otevři Impérium (energie planet)');
    if (!Object.keys(research).length) hints.push('Otevři Výzkum');
    if (!cl && !mission.next.length && m.done !== true) hints.push('Otevři Úroveň velitele (mise)');
    if (!('free' in a)) hints.push('Otevři Akademii');
    return { now, every, planets: use, missing: missing.filter((m) => !skip[m.id]), cargo, acc: { research, style: s.style, lanes: Array.isArray(sr.lanes) ? sr.lanes.map(num) : null, q: Math.min(20, q), planets: planets.length + missing.length, mission, academy: { free: num(a.free), total: num(a.total) }, all: use },
      loot, points: 0, hints };
  };

  // Uložené rozvržení Flotily + bloky na stránce (defs v pořadí hry); vadný záznam = výchozí, zamčený blok nejde skrýt.
  const layoutMerge = (saved, defs) => {
    const s = saved && typeof saved === 'object' ? saved : {};
    const known = new Set(defs.map((d) => d.id));
    const ids = (a) => [...new Set(Array.isArray(a) ? a.filter((x) => typeof x === 'string' && known.has(x)) : [])];
    const locked = new Set(defs.filter((d) => d.lock).map((d) => d.id));
    const order = ids(s.order);
    for (const d of defs) if (!order.includes(d.id)) order.push(d.id);
    return { order, half: Array.isArray(s.half) ? ids(s.half) : defs.filter((d) => d.half).map((d) => d.id), hidden: ids(s.hidden).filter((x) => !locked.has(x)) };
  };

  // Nové pořadí bloků na stránce (dom) vepíše do uloženého pořadí; bloky, které na stránce nejsou, drží své místo.
  const layoutReorder = (order, dom) => { const on = new Set(dom); let i = 0; return order.map((id) => (on.has(id) ? dom[i++] : id)); };

  // Číslo zprávy z formuláře koše hry (DELETE …/notifications/123), jinak ''
  const archDelId = (action, method) => (/^delete$/i.test(method || '') && /\/notifications\/(\d+)\/?(?:[?#]|$)/.exec(action || '') || ['', ''])[1];

  // Archiv bojových zpráv (1.29.0). Záznam z prohlížeče nebo ze souboru → čistý tvar, nebo null.
  // Soubor je cizí vstup: bereme jen známá pole se správným typem.
  const archClean = (r) => {
    if (!r || typeof r !== 'object') return null;
    const s = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const n = (v) => (typeof v === 'number' || typeof v === 'string') && Number.isFinite(Number(v)) ? Math.min(1e18, Math.max(0, Number(v))) : 0;
    const re = (v, x) => (typeof v === 'string' && x.test(v) ? v : '');
    const n3 = (a) => [0, 1, 2].map((i) => n(Array.isArray(a) ? a[i] : 0));
    const id = s(r.id, 20), uni = s(r.uni, 30);
    if (!/^\d+$/.test(id) || !/^[a-z0-9-]+$/.test(uni)) return null;
    const html = s(r.html, 500000);
    const nk = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1e18, Math.max(0, v)) : null); // null = neznámé („?“)
    // side: a = můj útok, d = obrana, s = špionáž (loot[0] = možná kořist celkem, fleet/def = flotila a obrana cíle)
    return { key: uni + ':' + id, id, uni, title: s(r.title, 200), time: re(r.time, /^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/),
      side: r.side === 'a' || r.side === 's' ? r.side : 'd', opp: s(r.opp, 80), coords: re(r.coords, /^\d+:\d+:\d+$/),
      loot: n3(r.loot), debris: n3(r.debris), myLoss: n(r.myLoss), theirLoss: n(r.theirLoss), fleet: nk(r.fleet), def: nk(r.def), saved: n(r.saved), html };
  };
  // Souhrn ze zprávy. sides = [útočník, obránce] jako { name, coords, loss }, own = souřadnice mých planet.
  // V útoku je kořist můj zisk, v obraně ji odvezl soupeř.
  const archSummary = (o) => {
    const [a, d] = o.sides || [];
    const side = (o.own || []).includes(a && a.coords) ? 'a' : 'd';
    const them = side === 'a' ? d : a, me = side === 'a' ? a : d;
    return archClean({ id: o.id, uni: o.uni, title: o.title, time: o.time, side, opp: them && them.name, coords: them && them.coords,
      loot: o.kor, debris: o.tro, myLoss: me && me.loss, theirLoss: them && them.loss, saved: o.saved, html: o.html });
  };
  // Typ a počet kusů { destroyer: 359 }: jen známé jednotky a kladná celá čísla (úložiště i záloha jsou cizí vstup)
  const shipsClean = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, n]) => Object.hasOwn(CG_U, k) && Number.isInteger(n) && n > 0 && n < 1e12));
  const shipsAdd = (list) => list.reduce((a, x) => { Object.entries(x || {}).forEach(([k, n]) => { a[k] = (a[k] || 0) + n; }); return a; }, {});
  // Hodnota lodí jako ve zprávě z boje: kov + krystal + deuterium
  const shipsRes = (o) => Object.entries(shipsClean(o)).reduce((a, [k, n]) => a.map((x, i) => x + n * CG_U[k][4 + i]), [0, 0, 0]);
  const shipsCost = (o) => shipsRes(o).reduce((a, x) => a + x, 0);
  // Svaz ACS (1.49.0): co z pool = [kov, krystal, deut] patří spojencům. Stejně jako „Rozdělení po boji“ ve hře: každá surovina zvlášť,
  // nejdřív se všem vrátí ztráty (když nestačí, tak poměrně), zbytek se dělí podle hodnoty vyslaných flotil (val moje z all).
  const acsAlly = (pool, mine, ally, val, all) => pool.map((p, i) => {
    const lost = mine[i] + ally[i], back = lost > 0 ? Math.min(1, p / lost) : 0;
    return p - Math.floor(mine[i] * back) - (all > 0 ? Math.floor(Math.max(0, p - lost) * (val / all)) : 0);
  });
  // Co nejmíň převodů: bal = komu kolik chybí (+) nebo přebývá (−) po [kov, krystal, deut]. Každý převod je let, proto zkusí
  // všechna pořadí surovin a dva způsoby (největší největšímu / malou potřebu pokryje jeden plátce) a vezme nejkratší seznam.
  const fewMoves = (bal) => {
    let best = null;
    [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].forEach((order) => [false, true].forEach((whole) => {
      const moves = [];
      order.forEach((i) => {
        const b = bal.map((x) => x[i]), all = b.map((_, n) => n), has = (g, to) => moves.find((x) => x.from === g && x.to === to);
        const move = (g, to) => {
          const n = Math.floor(Math.min(-b[g], b[to]));
          if (n < 1) return;
          let m = has(g, to);
          if (!m) { m = { from: g, to, res: [0, 0, 0] }; moves.push(m); }
          m.res[i] += n;
          b[g] += n;
          b[to] -= n;
        };
        if (whole) {
          all.filter((n) => b[n] >= 1).sort((x, y) => b[x] - b[y]).forEach((to) => {
            const can = all.filter((g) => -b[g] >= b[to]).sort((x, y) => b[x] - b[y]), g = can.find((x) => has(x, to)) ?? can[0];
            if (g !== undefined) move(g, to);
          });
        }
        moves.slice().forEach((m) => move(m.from, m.to));
        for (;;) {
          const g = all.reduce((x, n) => (b[n] < b[x] ? n : x), 0), to = all.reduce((x, n) => (b[n] > b[x] ? n : x), 0);
          if (b[g] > -1 || b[to] < 1) break;
          move(g, to);
        }
      });
      if (!best || moves.length < best.length) best = moves;
    }));
    return best;
  };
  // Rozdělení po boji s přidanými hráči (1.50.0). players = řádky ze hry { name, loss, hold, due } po [kov, krystal, deut],
  // extras = [[jméno, % zisku; null = rovný díl]]: ztráty nemají, berou jen ze zisku a ostatním se podíl poměrně zmenší.
  // Vrátí podíly, nároky a převody. Pořadí: hráči ze hry, pak přidaní.
  const splitPlan = (players, extras) => {
    const R = [0, 1, 2], sum = (k) => R.map((i) => players.reduce((a, p) => a + p[k][i], 0));
    const pool = sum('hold'), lost = sum('loss');
    const back = players.map((p) => R.map((i) => Math.floor(p.loss[i] * (lost[i] > 0 ? Math.min(1, pool[i] / lost[i]) : 0))));
    const rest = R.map((i) => Math.max(0, pool[i] - back.reduce((a, b) => a + b[i], 0))), m = rest.indexOf(Math.max(...rest));
    const raw = players.map((p, n) => (rest[m] > 0 ? Math.max(0, (p.due[m] - back[n][m]) / rest[m]) : 0)), all = raw.reduce((a, x) => a + x, 0); // podíl ve hře je zaokrouhlený, přesný je v nároku
    const even = 1 / (raw.filter((x) => x > 1e-9).length + extras.length), want = extras.map((x) => (x[1] == null ? even : x[1] / 100)), over = Math.max(1, want.reduce((a, x) => a + x, 0));
    const add = want.map((x) => x / over), keep = 1 - add.reduce((a, x) => a + x, 0), share = [...raw.map((x) => (all > 0 ? x / all * keep : 0)), ...add];
    const due = share.map((s, n) => R.map((i) => (back[n] ? back[n][i] : 0) + Math.floor(rest[i] * s)));
    const bal = due.map((d, n) => R.map((i) => d[i] - (players[n] ? players[n].hold[i] : 0)));
    return { share, due, moves: fewMoves(bal) };
  };
  // Uložené rozdělení { kódy bojů: { p: přidaní hráči, s: můj podíl ze zisku (null = podle flotily), t: kdy } }, nejvýš 30. Záloha je cizí vstup.
  const splitKey = (codes) => codes.map(String).filter((c) => /^[A-Z]-\d{1,12}-[A-Z0-9]{4,20}$/.test(c)).sort().join(',');
  const splitClean = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => k && splitKey(k.split(',')) === k && v && typeof v === 'object').map(([k, v]) => [k, {
    p: (Array.isArray(v.p) ? v.p : []).filter(Array.isArray).slice(0, 20).map(([n, x]) => [String(n || '').slice(0, 30), typeof x === 'number' && x >= 0 && x <= 100 ? x : null]),
    s: typeof v.s === 'number' && v.s >= 0 && v.s <= 1 ? v.s : null, t: Number(v.t) || 0 }]).sort((a, b) => b[1].t - a[1].t).slice(0, 30));
  // Historie nájezdů (1.45.0): uložené zprávy z boje { id: [čas, cíl, jméno, kov, krystal, deut, moje ztráty, trosky, 1 = hráč,
  // zničené lodě, palivo, odkud, rychlost %] }. Místo 1 je 2 = bránil jsem se (kam = moje planeta, kdo = útočník).
  // Za rychlostí může být svaz ACS [hodnota mé flotily, hodnota všech, lodě ztracené spojenci, kód boje]; kořist a trosky jsou pak celého svazu.
  // Lodě, palivo, odkud a rychlost od 1.48.0; starší záznam je nemá = nevím. Rychlost 0 = palivo je odhad.
  // Úložiště i záloha jsou cizí vstup: projde jen známý tvar. Drží 90 dní a nejvýš 2000 zpráv.
  const histClean = (o, now) => Object.entries(o && typeof o === 'object' ? o : {}).map(([id, r]) => {
    if (!/^\d{1,20}$/.test(id) || !Array.isArray(r)) return null;
    const [t, c, who] = r, n = r.slice(3, 8).map((x) => (typeof x === 'number' && x >= 0 && x < 1e18 ? x : 0));
    if (typeof t !== 'number' || !(t > now - 90 * 864e5 && t < now + 864e5) || typeof c !== 'string' || !/^\d+:\d+:\d+$/.test(c) || typeof who !== 'string') return null;
    return { id, t, c, who: who.slice(0, 60), res: [0, 1, 2].map((i) => n[i] || 0), loss: n[3] || 0, deb: n[4] || 0, player: r[8] === 1, ...(r[8] === 2 ? { def: true } : {}),
      ...(r[9] && typeof r[9] === 'object' ? { ships: shipsClean(r[9]), fuel: r[10] > 0 && r[10] < 1e15 ? Number(r[10]) : 0, from: /^\d+:\d+:\d+$/.test(r[11]) ? String(r[11]) : '', pct: r[12] > 0 && r[12] <= 100 ? Number(r[12]) : 0,
        ...(Array.isArray(r[13]) && r[13][0] > 0 && r[13][1] >= r[13][0] && r[13][1] < 1e18 ? { acs: [Number(r[13][0]), Number(r[13][1]), shipsClean(r[13][2]), typeof r[13][3] === 'string' ? splitKey([r[13][3]]) : ''] } : {}) } : {}) };
  }).filter(Boolean).sort((a, b) => b.t - a.t).slice(0, 2000);
  const histPack = (list) => Object.fromEntries(list.map((r) => [r.id, [r.t, r.c, r.who, ...r.res, r.loss, r.deb, ...(r.ships ? [r.player ? 1 : r.def ? 2 : 0, r.ships, r.fuel, r.from, r.pct, ...(r.acs ? [r.acs] : [])] : r.player ? [1] : [])]]));
  // Sběry trosek pro historii (1.48.0): { id: [čas, kde, recyklátorů, kov, krystal, deut, přesné palivo; 0 = neznám] }
  const harvClean = (o, now) => Object.entries(o && typeof o === 'object' ? o : {}).map(([id, r]) => {
    if (!/^\d{1,20}$/.test(id) || !Array.isArray(r) || typeof r[0] !== 'number' || !(r[0] > now - 90 * 864e5 && r[0] < now + 864e5) || typeof r[1] !== 'string' || !/^\d+:\d+:\d+$/.test(r[1])) return null;
    const n = [2, 3, 4, 5, 6].map((i) => (typeof r[i] === 'number' && r[i] >= 0 && r[i] < 1e18 ? r[i] : 0));
    return { id, t: r[0], c: r[1], n: n[0], res: n.slice(1, 4), fuel: n[4] };
  }).filter(Boolean).sort((a, b) => b.t - a.t).slice(0, 2000);
  const harvPack = (list) => Object.fromEntries(list.map((r) => [r.id, [r.t, r.c, r.n, ...r.res, r.fuel]]));
  // Odeslané flotily (1.48.0): [[přílet, kam, lodě, palivo, rychlost %]]. Ke zprávě patří let na stejné místo se stejnými loděmi, přílet do 90 s.
  const sentSig = (ships) => Object.entries(ships || {}).filter(([, n]) => Number(n) > 0).map(([k, n]) => k + ':' + Number(n)).sort().join(',');
  const sentFind = (list, c, t, ships) => {
    const sig = sentSig(ships), off = (x) => Math.abs(x[0] - t);
    return (Array.isArray(list) ? list : []).filter((x) => Array.isArray(x) && x[1] === c && x[2] === sig && off(x) <= 9e4 && x[3] > 0 && x[3] < 1e15 && x[4] > 0 && x[4] <= 100).sort((a, b) => off(a) - off(b))[0] || null;
  };
  // Boje, ve kterých jsem přišel o lodě: ke každému left = { typ: kolik ještě nemám objednáno }.
  // reb = { číslo zprávy: { typ: kusů } } = co už sis objednal. 'd20815' = objednáno ten den navíc, nad zničené (1.66.0).
  const rebuildLeft = (list, reb) => list.filter((r) => r.ships && Object.keys(r.ships).length).map((r) => {
    const done = shipsClean(reb && reb[r.id]);
    return { ...r, left: shipsClean(Object.fromEntries(Object.entries(r.ships).map(([k, n]) => [k, n - (done[k] || 0)]))) };
  });
  // Objednávka qty kusů typu k: odškrtne je v bojích vybraných dnů (day až to), od nejstaršího. Jiné dny nechá být (1.53.0).
  // Co je nad zničené, zapíše k poslednímu vybranému dni. Vrátí nové reb. Boje, které už v historii nejsou, a dny starší než 91 dní zahodí.
  const rebuildTake = (reb, list, k, qty, day, to = day) => {
    const recs = rebuildLeft(list, reb).filter((r) => dayNo(r.t) >= day && dayNo(r.t) <= to).sort((x, y) => x.t - y.t);
    const days = Object.keys(reb || {}).filter((x) => /^d\d{1,6}$/.test(x) && Math.abs(x.slice(1) - to) <= 91);
    const out = Object.fromEntries([...list.map((r) => r.id), ...days].map((id) => [id, shipsClean(reb && reb[id])]).filter(([, o]) => Object.keys(o).length));
    recs.forEach((r) => {
      const n = Math.min(qty, r.left[k] || 0);
      if (n > 0) out[r.id] = shipsAdd([out[r.id], { [k]: n }]);
      qty -= n;
    });
    if (qty > 0) out['d' + to] = shipsAdd([out['d' + to], shipsClean({ [k]: qty })]);
    return out;
  };
  // Lodě objednané navíc ve dnech, které projdou přes inDay(číslo dne)
  const rebuildPlus = (reb, inDay) => shipsAdd(Object.entries(reb || {}).filter(([x]) => /^d\d{1,6}$/.test(x) && inDay(Number(x.slice(1)))).map(([, o]) => shipsClean(o)));
  // Celková výroba po dnech { d20815: { destroyer: 1100, rocket_launcher: 500 } }: den podle hodin hráče, kdy lodě nebo obranu objednal.
  // Drží 91 dní jako ztráty. Součet za vybrané dny dá rebuildPlus.
  const madeAdd = (made, k, qty, day) => {
    const out = Object.fromEntries(Object.entries(made || {}).filter(([x]) => /^d\d{1,6}$/.test(x) && Math.abs(x.slice(1) - day) <= 91).map(([x, o]) => [x, shipsClean(o)]));
    out['d' + day] = shipsAdd([out['d' + day], shipsClean({ [k]: qty })]);
    return out;
  };
  // Bilance z { typ: kusů }: ships = [[typ, zničeno, vyrobeno]] od největšího pohybu, def = [[typ, vyrobeno]] (zničenou obranu hra obnoví)
  const madeBal = (lost, made) => {
    const all = [...new Set([...Object.keys(lost), ...Object.keys(made)])].map((k) => [k, lost[k] || 0, made[k] || 0]).sort((a, b) => b[1] + b[2] - a[1] - a[2]);
    const ships = all.filter(([k]) => !CG_DEF_SET.has(k)), sum = (l, i) => l.reduce((a, s) => a + s[i], 0), def = all.filter(([k, , n]) => CG_DEF_SET.has(k) && n).map(([k, , n]) => [k, n]);
    return { ships, def, lost: sum(ships, 1), made: sum(ships, 2), defs: sum(def, 1) };
  };
  // Seznam ztracených lodí [[typ, ztraceno, zbývá, objednáno navíc]] od nejpočetnější
  const lostList = (recs, plus = {}) => {
    const left = shipsAdd(recs.map((r) => r.left));
    return Object.entries(shipsAdd(recs.map((r) => r.ships))).sort((x, y) => y[1] - x[1]).map(([k, n]) => [k, n, left[k] || 0, plus[k] || 0]);
  };
  // Číslo dne podle hodin hráče (dny od 1. 1. 1970): týden zpět = -7, i při změně letního času
  const dayNo = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
  // Vlny na stejného piráta do hodiny po sobě = jeden nájezd. Patří ke dni první vlny. Nejnovější nájezd první.
  // Sběr trosek patří k poslednímu nájezdu na stejné místo, nejvýš 24 hodin po něm. recFuel(odkud, kam, kusů) = palivo recyklátorů.
  // split = uložené rozdělení po boji (splitClean): můj podíl, když ho hráč na stránce hry změnil
  const histRaids = (list, harv = [], recFuel = () => 0, split = {}) => {
    const last = {}, out = [], at = {};
    list.filter((r) => !r.player && !r.def).sort((a, b) => a.t - b.t).forEach((r) => {
      const k = r.c + '|' + r.who + (r.acs ? '|acs' : ''), loot = r.res[0] + r.res[1] + r.res[2];
      let g = last[k];
      if (!g || r.t - g.end > 36e5) { g = last[k] = { id: r.id, c: r.c, who: r.who, t: r.t, day: dayNo(r.t), res: [0, 0, 0], loss: 0, deb: 0, got: [0, 0, 0], fuel: 0, est: false, old: 0, ships: {}, waves: [] }; out.push(g); (at[r.c] = at[r.c] || []).push(g); }
      g.end = r.t;
      g.res = g.res.map((x, i) => x + r.res[i]);
      g.loss += r.loss;
      g.deb += r.deb;
      if (r.ships) { g.est = g.est || !r.pct; g.fuel += r.fuel; g.from = r.from; g.ships = shipsAdd([g.ships, r.ships]); } else g.old++;
      if (r.acs) g.acs = g.acs ? [g.acs[0] + r.acs[0], g.acs[1] + r.acs[1], shipsAdd([g.acs[2], r.acs[2]]), splitKey([...g.acs[3].split(','), r.acs[3]])] : r.acs;
      g.waves.push({ t: r.t, loot, pct: r.pct || 0 });
    });
    harv.forEach((h) => {
      const near = (at[h.c] || []).filter((x) => x.t <= h.t && h.t - x.end < 864e5), g = near.filter((x) => x.deb > 0).pop() || near.pop(); // sběrná vlna bez trosek sběr nevezme
      if (!g) return;
      g.got = g.got.map((x, i) => x + h.res[i]);
      if (h.fuel) g.fuel += h.fuel;
      else if (g.from) { g.est = true; g.fuel += recFuel(g.from, h.c, h.n); }
    });
    const sum = (a) => a[0] + a[1] + a[2];
    return out.map((g) => {
      const part = g.acs ? split[g.acs[3]]?.s ?? g.acs[0] / g.acs[1] : 1;
      const ally = g.acs ? acsAlly(g.res.map((x, i) => x + g.got[i]), shipsRes(g.ships), shipsRes(g.acs[2]), part, 1) : [0, 0, 0];
      return { ...g, ally, part, loot: sum(g.res), reap: sum(g.got), net: sum(g.res) + sum(g.got) - sum(ally) - g.loss - g.fuel };
    }).reverse();
  };
  // Řazení tabulek klikem na záhlaví: dir 1 = od nejmenšího (A–Z), -1 = od největšího (Z–A).
  // Neznámá hodnota (NaN, prázdný text) je vždy dole. Stejné hodnoty drží původní pořadí.
  const sortRows = (list, key, dir) => {
    const none = (v) => v == null || v === '' || (typeof v === 'number' && isNaN(v));
    return list.map((r, i) => [r, key(r), i]).sort((x, y) => {
      const na = none(x[1]), nb = none(y[1]);
      if (na || nb) return na === nb ? x[2] - y[2] : na ? 1 : -1;
      const c = typeof x[1] === 'string' ? x[1].localeCompare(y[1], 'cs') : x[1] - y[1];
      return c * dir || x[2] - y[2];
    }).map((x) => x[0]);
  };
  const archNet = (r) => { const l = r.loot[0] + r.loot[1] + r.loot[2]; return r.side === 's' ? NaN : r.side === 'a' ? l - r.myLoss : -(l + r.myLoss); };
  const archMatch = (r, f) => (!f.side || f.side === 'all' || r.side === f.side)
    && (!f.q || (r.opp + ' [' + r.coords + '] ' + r.title).toLowerCase().includes(String(f.q).trim().toLowerCase()));
  const archTotals = (list) => list.reduce((t, r) => ({ n: t.n + 1, loot: t.loot + (r.side === 'a' ? r.loot[0] + r.loot[1] + r.loot[2] : 0), theirLoss: t.theirLoss + r.theirLoss, myLoss: t.myLoss + r.myLoss }), { n: 0, loot: 0, theirLoss: 0, myLoss: 0 });

  // Štítky v Galaxii (1.35.0). Uložená data i záloha jsou cizí vstup: projde jen známý tvar.
  // tags = [{ id, n: název, c: barva }], planet = { 'g:s:p': { t: [id], o: majitel, n: název } }, player = { id hráče: { t: [id], n: jméno } }
  const TAG_DEF = [{ id: 'farma', n: 'farma', c: '#7ee787' }, { id: 'pozor', n: 'pozor', c: '#ff7b72' }, { id: 'sledovat', n: 'sledovat', c: '#c297ff' }];
  const TAG_COLORS = ['#79c0ff', '#f0a35e', '#39d0d8', '#ff9bd2', '#e3b341', '#7ee787', '#ff7b72', '#c297ff'];
  const tagClean = (o) => {
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const s = obj(o), seen = new Set();
    const tags = (Array.isArray(s.tags) ? s.tags : TAG_DEF).map(obj)
      .filter((t) => typeof t.id === 'string' && /^[a-z0-9]{1,20}$/.test(t.id) && str(t.n, 20) && !seen.has(t.id) && seen.add(t.id))
      .map((t) => ({ id: t.id, n: str(t.n, 20), c: /^#[0-9a-f]{6}$/i.test(t.c) ? String(t.c).toLowerCase() : TAG_COLORS[0] }));
    const pick = (src, re, row) => {
      const out = {};
      for (const [k, v] of Object.entries(obj(src))) {
        const t = re.test(k) && Array.isArray(obj(v).t) ? [...new Set(v.t.filter((id) => seen.has(id)))] : [];
        if (t.length) out[k] = { t, ...row(v) };
      }
      return out;
    };
    return { tags, planet: pick(s.planet, /^\d+:\d+:\d+$/, (v) => ({ o: str(v.o, 60), n: str(v.n, 40), ...(v.x === true ? { x: true } : {}) })), player: pick(s.player, /^\d+$/, (v) => ({ n: str(v.n, 40) })) };
  };
  // Štítky z doby do 1.34 (jeden na hráče, uložený v poznámce) přejdou sem. Poznámka si nechá jen text.
  const tagImport = (store, notes) => {
    const s = tagClean(store), left = {};
    let moved = 0;
    for (const [id, n] of Object.entries(notes || {})) {
      const def = n && typeof n === 'object' && /^\d+$/.test(id) && TAG_DEF.find((t) => t.id === n.tag);
      if (!def) { left[id] = n; continue; }
      moved++;
      if (!s.tags.some((t) => t.id === def.id)) s.tags.push({ ...def });
      const p = s.player[id] = s.player[id] || { t: [], n: typeof n.n === 'string' ? n.n.slice(0, 40) : '' };
      if (!p.t.includes(def.id)) p.t.push(def.id);
      if (n.text) { left[id] = { ...n }; delete left[id].tag; }
    }
    return { store: s, notes: left, moved };
  };
  // Štítek planety platí jen pro toho, komu patřila: po zmizení piráta nebo osídlení jiným hráčem se neukáže.
  // první adresa, ve které je galaxie i systém → 'g:s', jinak ''
  const sysOf = (...urls) => {
    for (const u of urls) {
      const q = new URLSearchParams(String(u || '').split('?')[1] || ''), g = q.get('galaxy'), s = q.get('system');
      if (/^\d+$/.test(g) && /^\d+$/.test(s)) return g + ':' + s;
    }
    return '';
  };
  const tagPlanet = (store, coord, owner) => { const p = store.planet[coord]; return p && p.o === owner ? p.t : []; };
  const tagToggle = (store, kind, key, id, meta) => {
    const cur = kind === 'planet' ? tagPlanet(store, key, meta.o) : (store.player[key] || { t: [] }).t;
    const t = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    if (t.length) store[kind][key] = { t, ...meta }; else delete store[kind][key];
    return store;
  };
  // čitelný text na plné barvě štítku (barvu volí hráč)
  const tagInk = (c) => { const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return v[0] * 0.299 + v[1] * 0.587 + v[2] * 0.114 > 120 ? '#0d1117' : '#ffffff'; };

  // Doba letu na piráta v Galaxii: loď z Nastavení, výchozí recyklátor.
  const FLY_SHIPS = ['recycler', 'small_cargo', 'large_cargo', 'light_fighter', 'heavy_fighter', 'cruiser', 'battleship', 'battlecruiser', 'bomber', 'destroyer', 'reaper', 'pathfinder', 'death_star', 'espionage_probe'];
  const PIR_COLORS = { big: '#ffa64d', tiny: '#6fb3d2' }; // výchozí barvy velkých a drobných pirátů
  const pirColors = (v) => ({ big: scanColor(v && v.big, PIR_COLORS.big), tiny: scanColor(v && v.tiny, PIR_COLORS.tiny) });
  const pirClick = (v) => (['spy', 'attack', 'none'].includes(v) ? v : 'spy'); // co udělá klik na planetu v Galaxii
  // Sondy na stejnou planetu jen jednou za X minut (Nastavení, 0 = vypnuto): kolik ms zbývá (0 = volno)
  const SPY_MINS = [0, 10, 15, 30, 60];
  const spyMin = (v) => (SPY_MINS.includes(v) ? v : 30);
  const spyLeft = (sent, coord, now, min) => { const lock = min * 60e3, left = Number(sent[coord]) + lock - now; return left > 0 && left <= lock ? left : 0; };
  const flyShip = (v) => (FLY_SHIPS.includes(v) ? v : 'recycler');
  // nejbližší z mých planet { c: 'g:s:p', n } a doba letu odtud (s, rychlost 100 %); null = neznám cíl, planety nebo rychlost
  const nearFly = (to, mine, speed, k, gal) => {
    const xyz = (c) => { const m = /^(\d+):(\d+):(\d+)$/.exec(String(c)); return m && m.slice(1).map(Number); };
    const t = xyz(to);
    if (!t || !(speed > 0)) return null;
    const best = mine.filter((p) => xyz(p.c)).map((p) => ({ ...p, d: cgDist(xyz(p.c), t, gal) })).sort((a, b) => a.d - b.d)[0];
    return best ? { c: best.c, n: best.n, sec: flightSec(best.d, speed, k) } : null;
  };

  // Hledání v Nastavení: bez diakritiky, v názvu, popisu a slovech navíc. Vrátí jen části, kde něco je.
  const setFind = (sections, q) => {
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const words = norm(q).split(/\s+/).filter(Boolean);
    return sections.map((s) => ({ n: s.n, f: s.s.flatMap((p) => p[1]).filter((f) => words.every((w) => norm(s.n + ' ' + f.slice(1).join(' ')).includes(w))) })).filter((s) => s.f.length);
  };

  const calc = { goalCost, planSteps, planOffer, weekBars, madeAdd, madeBal, rebuildPlus, queueTotal, valMoved, lastSec, icoKind, ICON, curKind, helloKind, NEWS, landRes, queueAt, motMode, skyFlights, skyPick, skyPos, skySides, skySpread, mineAdd, mineOf, dayFlow, flowPct, parseHaul, haulShips, recDue, mapStep, mapNeed, pirSlots, pirReal, pirHits, debPct, recWhen, raidPlan, simDebris, recCap, archDelId, splitPlan, splitKey, splitClean, acsAlly, shipsCost, shipsClean, shipsAdd, harvClean, harvPack, sentSig, sentFind, rebuildLeft, rebuildTake, lostList, histClean, histPack, histRaids, dayNo, queueHold, freeMark, afterHold, unitMax, unitsFor, recalled, ratioOk, levelStep, spyMarkDel, homeHits, pirOld, maxLevel, sideDock, sideMove, sideSpan, sysOf, setFind, sideTags, spyLeft, spyMin, pirClick, pirColors, FLY_SHIPS, flyShip, nearFly, tagClean, tagImport, tagPlanet, tagToggle, tagInk, TAG_DEF, TAG_COLORS, sideSize, sortRows, archClean,archSummary, archNet, archMatch, archTotals, layoutMerge, layoutReorder,spyUnits, radceStateOf, radceCargoMerge, radceNow, radcePick, radceLanes, radceAxis, radceAxisX, radceFromEmpire, radceResearchFromEmpire, radceSim, radceQueue, radceActions, radceProd, radceEnergy, radceSolar, radceCap, radcePlanet, parseAcademy, parseEnergy, parseMissions, radceCfg, hmsSec, learnK, FLEET_K, metaVersion, verNewer, ownNext, retKind, retDue, scanMine, scanColor, sideCfg, sideFleets, sideExp, sideQueues, sidePirates, outposts, parseApi, battleDebris, incomingAttacks, newAttacks, atkKey, watchCfg, TONES, discordBody, DISCORD_RE, recPlan, flightSec, debrisRec, CG_U, CG_RF, cgMix, queueNeed, fsCargo, cgFitK, cgResearch, cgStats, cgBattle, cgBest, cgDist, cgFuel, cgFuelBase, CG_FUEL_F, parseAsteroid, waveKind, waveDefGap, waveAim, waveWindow, hasAcs, atkChipState, atkEpoch, afterSpy, backImpact, lootWaves, fleetCap, haulPlan, parseLevel, parseExpedition, parseHarvest, emptyDay, fixDay, addStat, sumDays, dayTotal, shiftDay, pirateEnd, parseLife, PIRATE_LIFE, parseNum, parseAmt, fillHours, fmtDur, roiDays, waitFor, levelCost, rangeCost, rangeSeconds, msu, czDateTime, projectStock, srvMs, srvStr, parseClock, fmtLeft, parseCountdowns, setRatio, RATIO };
  if (typeof module !== 'undefined' && module.exports) { module.exports = calc; return; }

  // ---------- společné ----------

  const UNI = location.pathname.split('/')[1] || '';
  const PAGE = location.pathname.split('/').slice(2).join('/');
  // jeden formátovač pro celou stránku: toLocaleString si ho pro každé číslo zakládá znovu (300 čísel = 10 ms)
  const NUM0 = new Intl.NumberFormat('cs-CZ'), NUM2 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 });
  const fmt = (n) => NUM0.format(Math.round(n));
  const RES_CS = { metal: 'kovu', crystal: 'krystalu', deuterium: 'deuteria' };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // hlavička okna jako ve hře (okno Svaz ACS): modrý nadpis a ✕
  const modalHead = (title, close) => {
    const h = el('div', 'cgp-mh');
    const x = el('button', 'cgp-mx', '✕');
    x.type = 'button';
    x.setAttribute('aria-label', 'Zavřít');
    x.addEventListener('click', close);
    h.append(el('b', '', title), x);
    return h;
  };

  const css = el('style');
  css.textContent = `
    .cgp-new{background:rgba(88,166,255,.06)}
    .cgp-full{color:var(--c-danger,#f85149);font-weight:600}
    .cgp-soon{color:var(--c-warning,#e3b341)}
    .cgp-ok{color:var(--c-success-light,#7ee787)}
    .cgp-mut{color:var(--c-dark-300,#8b949e)}
    .cgp-box{margin-top:10px;padding:8px 10px;border:1px dashed rgba(88,166,255,.45);border-radius:6px;font-size:13px;line-height:1.5}
    .cgp-badge{display:inline-flex;align-items:center;gap:6px;background:rgba(126,231,135,.08);border:1px solid rgba(126,231,135,.35);color:var(--c-success-light,#7ee787);border-radius:999px;padding:1px 9px;font-size:12px;cursor:pointer}
    .cgp-badge:hover{background:rgba(126,231,135,.16)}
    .cgp-dot{width:7px;height:7px;border-radius:50%;background:var(--c-success-light,#7ee787);box-shadow:0 0 6px var(--c-success-light,#7ee787)}
    .cgp-spy{border:1px dashed rgba(88,166,255,.45);border-radius:8px;background:rgba(88,166,255,.03);padding:10px;margin:0 0 12px}
    .cgp-spy-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:8px;font-size:12.5px}
    .cgp-spy-flt{display:flex;gap:6px;flex-wrap:wrap}
    .cgp-chip{border:1px solid var(--c-dark-500,#30363d);background:transparent;color:var(--c-dark-200,#c9d1d9);border-radius:999px;padding:1px 10px;font-size:12px;cursor:pointer}
    .cgp-chip.on{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-spy-tw{overflow-x:auto;position:relative}
    .cgp-spy-t{width:100%;border-collapse:collapse;font-size:12.5px;min-width:560px}
    .cgp-spy-t th,.cgp-spy-t td{padding:5px 4px;text-align:right;border-bottom:1px solid var(--c-dark-600,#21262d);white-space:nowrap}
    .cgp-spy-t th{color:var(--c-dark-300,#8b949e);font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
    .cgp-spy-t th.s{color:var(--c-warning,#e3b341)}
    .cgp-sort{background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;letter-spacing:inherit;text-transform:inherit;cursor:pointer;white-space:nowrap}
    .cgp-sort:hover{color:var(--c-dark-100,#e6edf3)}
    .cgp-sort:focus-visible{outline:2px solid #58a6ff;outline-offset:2px;border-radius:2px}
    .cgp-spy-t .l{text-align:left}
    .cgp-spy-t tr:not(:first-child){cursor:pointer}
    .cgp-spy-t tr:not(:first-child):hover{background:rgba(255,255,255,.03)}
    .cgp-spy-t tr.top{background:rgba(126,231,135,.07)}
    .cgp-in{font-size:11px;font-weight:700}
    .cgp-co{color:var(--c-primary,#58a6ff)}
    .cgp-loot{color:var(--c-warning,#e3b341);font-weight:700}
    .cgp-act a,.cgp-act button{min-width:24px;text-align:center;line-height:18px;display:inline-block;border:1px solid;border-radius:4px;padding:0 6px;margin-left:3px;font-size:11.5px;background:transparent;cursor:pointer}
    .cgp-a-loot{color:var(--c-danger,#f85149);border-color:rgba(248,81,73,.5)!important}
    .cgp-a-y{color:var(--c-warning,#e3b341);border-color:rgba(227,179,65,.5)!important}
    .cgp-sim-offrow>span:not(:has(.cgp-sim-on)){opacity:.4}
    .cgp-wc{display:flex;flex-direction:column;gap:4px;margin:0 12px 10px;padding:8px 10px;border-radius:8px;background:rgba(88,166,255,.08);font-size:13px;line-height:1.45}
    .cgp-wc>div{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline}.cgp-wc span{min-width:0}.cgp-wc a{margin-left:auto;white-space:nowrap;padding:3px 0}.cgp-wc-hint{margin:0 0 10px}
    @media (pointer:coarse){.cgp-wc a{padding:9px 0}}
    .cgp-sim-box{font-size:14px;line-height:20px}.cgp-sim-out,.cgp-sim-when,.cgp-sim-acc{flex:0 0 100%}.cgp-sim-out,.cgp-sim-when{order:1}.cgp-sim-out:empty,.cgp-sim-when:empty{display:none}.cgp-sim-acc{order:2}
    .cgp-sim-l{position:relative}.cgp-flying{border-color:rgba(63,185,80,.8)!important;background:rgba(63,185,80,.12)!important}
    .cgp-flown{border-color:rgba(88,166,255,.7)!important}.cgp-fly.cgp-fly-back{background:#58a6ff}
    .cgp-recb{border:1px solid rgba(163,113,247,.45);background:rgba(163,113,247,.08);border-radius:8px;padding:8px 10px;margin:0 0 10px;font-size:12px;color:#c9d1d9}
    .cgp-recb-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:#f0f6fc;font-weight:600;margin-bottom:4px}
    .cgp-recb-h label{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-weight:500;cursor:pointer}
    .cgp-recb-big{font-size:14px;color:#f0f6fc;font-weight:700;font-variant-numeric:tabular-nums}.cgp-recb-sub{color:#8b949e}
    .cgp-atkbar-wave{opacity:.55;font-size:10px}.cgp-atkbar-go.late{color:#f85149;border-color:#f85149}
    .cgp-atkbar{margin-top:8px;background:#0d1117;border:1px solid #30363d;border-radius:6px;padding:4px 8px 6px;font-size:11px;color:#c9d1d9}
    .cgp-atkbar-h{display:flex;flex-wrap:wrap;gap:4px;align-items:center;color:#8b949e;min-height:20px}.cgp-atkbar-h b{color:#f0f6fc}
    .cgp-atkbar-h input{width:46px;padding:0 3px;background:#161b22;border:1px solid #30363d;border-radius:4px;color:#f0f6fc;font-size:11px}
    .cgp-atkbar-cs{display:flex;flex-wrap:wrap;gap:4px 6px;padding:2px 0}.cgp-atkbar-cs .cgp-atkbar-go{padding:0 2px;border:0}.cgp-atk-chip.cgp-atk-due{background:#3fb950;border-color:#3fb950;color:#0d1117}
    .cgp-atkbar-sc{position:relative;height:13px;margin:2px 140px 0 128px;font-size:10px;color:#8b949e}.cgp-atkbar-sc span{position:absolute;transform:translateX(-50%);white-space:nowrap}
    .cgp-atkbar-l{display:grid;grid-template-columns:120px 1fr 132px;gap:8px;align-items:center;height:26px}
    .cgp-atkbar-lb{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cgp-atkbar-lb b{color:#f0f6fc}
    .cgp-atkbar-tr{position:relative;height:14px;background:#21262d;border-radius:7px}
    .cgp-atkbar-win{position:absolute;top:0;bottom:0;background:rgba(63,185,80,.28);border-radius:7px}
    .cgp-atkbar-mk{position:absolute;top:50%;transform:translate(-50%,-50%);font-size:12px;line-height:1;filter:drop-shadow(0 0 2px #000)}
    .cgp-atkbar-fly{filter:drop-shadow(0 0 3px #a371f7)}.cgp-atkbar-bad{filter:drop-shadow(0 0 4px #f85149)}
    .cgp-atkbar-tip{position:absolute;top:-11px;transform:translateX(-50%);font-size:9px;color:#8b949e;pointer-events:none}
    .cgp-atkbar-now{position:absolute;left:0;top:-3px;bottom:-3px;width:2px;background:#58a6ff}
    .cgp-atkbar-end{display:flex;align-items:center;gap:4px;justify-content:flex-end}
    .cgp-atkbar-go{font-size:11px;padding:2px 6px;border-radius:5px;border:1px solid #30363d;background:#161b22;color:#58a6ff;text-decoration:none;white-space:nowrap}
    .cgp-atkbar-go.prep{border-color:#e3b341;color:#e3b341}.cgp-atkbar-go.send{background:#3fb950;border-color:#3fb950;color:#0d1117;font-weight:700;animation:cgp-atkbar-p 1s ease-in-out infinite alternate}
    @keyframes cgp-atkbar-p{to{filter:brightness(1.3)}}
    .cgp-atkbar-go.ok{color:#3fb950;border-color:transparent;background:none}
    .cgp-atkbar-x{background:none;border:0;color:#8b949e;cursor:pointer;padding:0 2px;font-size:13px}.cgp-atkbar-x:hover{color:#f85149}
    .cgp-pin{margin-left:6px;background:none;border:1px solid #30363d;border-radius:4px;padding:0 3px;font-size:10px;line-height:16px;cursor:pointer;opacity:.45;filter:grayscale(1)}.cgp-pin:hover{opacity:1;filter:none}.cgp-pin-on{opacity:1;filter:none;border-color:#e3b341}
    .cgp-fly{position:absolute;top:-7px;right:-7px;min-width:15px;height:15px;padding:0 3px;border-radius:8px;background:#3fb950;color:#0d1117;font:700 10px/15px system-ui,sans-serif;text-align:center;pointer-events:none}
    .cgp-pl{width:100%;display:grid;grid-template-columns:repeat(3,1fr);gap:2px;font-size:11px;font-variant-numeric:tabular-nums;text-align:center}
    .cgp-pl span{background:var(--c-dark-700,#1c2128);border-radius:3px;padding:0 2px;color:var(--c-dark-200,#c9d1d9);white-space:nowrap;overflow:hidden}
    .cgp-pl span.f{color:var(--c-danger,#f85149);font-weight:700}
    .cgp-guard{display:flex;flex-direction:column;gap:6px;margin:8px 0}
    .cgp-guard:empty{display:none}
    .cgp-g{border:1px dashed;border-radius:6px;padding:8px 10px;font-size:13px;line-height:1.45}
    .cgp-g b{display:block}
    .cgp-g.bad{border-color:rgba(248,81,73,.6);background:rgba(248,81,73,.08)}
    .cgp-g.bad b{color:var(--c-danger,#f85149)}
    .cgp-g.warn{border-color:rgba(227,179,65,.6);background:rgba(227,179,65,.08)}
    .cgp-g.warn b{color:var(--c-warning,#e3b341)}
    .cgp-tm{width:100%;display:flex;flex-wrap:wrap;gap:3px;font-size:11px;font-variant-numeric:tabular-nums}
    .cgp-tm span{background:var(--c-dark-700,#1c2128);border-radius:3px;padding:0 5px;white-space:nowrap}
    .cgp-tm .y{color:var(--c-warning,#e3b341)}
    .cgp-tm .ok{color:var(--c-success-light,#7ee787)}
    .cgp-tm .m,.cgp-tm .q{color:var(--c-dark-400,#484f58)}
    .cgp-tm-r{margin-left:6px;color:var(--c-warning,#e3b341);font-variant-numeric:tabular-nums;text-transform:none;letter-spacing:0}
    .cgp-tm-r.ok{color:var(--c-success-light,#7ee787)}
    .cgp-set>div{width:880px;height:min(640px,calc(100vh - 24px));padding:0!important;border-radius:10px!important;display:flex;flex-direction:column;overflow:hidden;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);font-size:14px;line-height:1.4}
    .cgp-set input,.cgp-set select,.cgp-set-bt{background:var(--c-dark-800,#161b22);color:inherit;border:1px solid var(--c-dark-500,#30363d);border-radius:6px;padding:4px 9px;font:inherit;font-size:13px;min-height:30px}
    .cgp-set-bt{cursor:pointer;white-space:nowrap}.cgp-set-bt:hover{border-color:var(--c-primary,#58a6ff)}
    .cgp-set :focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:1px}
    .cgp-set [hidden]{display:none!important}
    .cgp-set-h{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-set-h h2{margin:0 6px 0 0!important;font-size:17px!important;font-weight:600;letter-spacing:0!important;text-transform:none!important;white-space:nowrap}
    .cgp-set-h input{flex:1;min-width:0;padding:6px 10px}
    .cgp-set-mid{flex:1;display:flex;min-height:0}
    .cgp-set-nav{width:212px;flex:none;border-right:1px solid var(--c-dark-600,#21262d);padding:8px;overflow:auto;display:flex;flex-direction:column;gap:2px}
    .cgp-set-nav button{display:flex;gap:9px;align-items:center;flex:none;width:100%;text-align:left;background:none;border:0;border-radius:6px;padding:9px 10px;font:inherit;color:inherit;cursor:pointer}
    .cgp-set-nav button:hover{background:var(--c-dark-800,#161b22)}
    .cgp-set-nav button[aria-current="true"]{background:rgba(88,166,255,.18)}
    .cgp-set-nav i{font-style:normal;width:20px;text-align:center}
    .cgp-set-nav span{flex:1}
    .cgp-set-nav small{color:var(--c-dark-300,#8b949e);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .cgp-set-main{flex:1;min-width:0;overflow:auto;padding:14px 20px 24px}
    .cgp-set-main h3{font-size:18px;font-weight:600;margin:0 0 4px}
    .cgp-set-main h4{font-size:13px;font-weight:600;color:var(--c-dark-300,#8b949e);margin:18px 0 2px}
    .cgp-set-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 16px;padding:11px 0;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-set-row b{font-weight:600;grid-column:1}
    .cgp-set-row p,.cgp-set-none{margin:0;color:var(--c-dark-300,#8b949e);font-size:13px;grid-column:1}
    .cgp-set-tg{grid-column:2;grid-row:1 / span 2;align-self:center;width:42px;height:24px;border-radius:12px;border:0;background:var(--c-dark-500,#30363d);position:relative;cursor:pointer;padding:0}
    .cgp-set-tg::after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#c9d1d9;transition:left .12s}
    .cgp-set-tg[aria-checked="true"]{background:#2ea043}
    .cgp-set-tg[aria-checked="true"]::after{left:21px;background:#fff}
    .cgp-set-ctl{grid-column:1 / -1;margin-top:8px;display:grid;grid-template-columns:minmax(0,1fr);gap:6px;background:var(--c-dark-800,#161b22);border-radius:8px;padding:8px 12px}
    .cgp-set-ln{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px 12px;min-height:30px}
    .cgp-set-ln .c{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;min-width:0;max-width:100%}
    .cgp-set-ln input,.cgp-set-ln select,.cgp-set-ln .cgp-set-bt{background:var(--c-dark-900,#0d1117);max-width:100%}
    .cgp-set-ln input[type=color]{width:46px;padding:2px;cursor:pointer}
    .cgp-set-ln input[type=number]{width:64px;text-align:center}
    .cgp-set-ln input[type=password]{width:280px}
    .cgp-set-ln input[type=range]{width:130px;padding:0;accent-color:#f85149;cursor:pointer}
    .cgp-set-ln input[type=checkbox]{width:18px;min-height:18px;accent-color:#2ea043}
    .cgp-set-ln a{color:var(--c-primary,#58a6ff);font-size:13px}
    .cgp-set-pct{min-width:42px;text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
    .cgp-set-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:49px;padding:8px 16px;border-top:1px solid var(--c-dark-600,#21262d);color:var(--c-dark-300,#8b949e);font-size:13px}
    @media(max-width:640px){
      .cgp-set>div{width:100%!important;max-width:none!important;height:100dvh;max-height:none!important;margin:0!important;border:0!important;border-radius:0!important}
      .cgp-set-h{flex-wrap:wrap;padding:8px 12px;gap:8px}
      .cgp-set-h h2{flex:1}
      .cgp-set-h input{order:9;flex:1 0 100%}
      .cgp-set-mid{flex-direction:column}
      .cgp-set-nav{width:auto;flex-direction:row;overflow:auto hidden;scrollbar-width:none;border-right:0;border-bottom:1px solid var(--c-dark-600,#21262d);padding:6px 12px}
      .cgp-set-nav button{width:auto;min-height:44px;gap:6px;padding:0 12px;white-space:nowrap}
      .cgp-set-nav small{display:none}
      .cgp-set-main{padding:12px}
      .cgp-set input:not([type=checkbox],[type=range]),.cgp-set select,.cgp-set-bt{min-height:44px;font-size:16px}
      .cgp-set-h .cgp-set-bt{min-width:44px}
      .cgp-set-tg{width:52px;height:30px}
      .cgp-set-tg::after{width:24px;height:24px}
      .cgp-set-tg[aria-checked="true"]::after{left:25px}
      .cgp-set-tg::before{content:"";position:absolute;inset:-8px -6px}
      .cgp-set-ln input[type=checkbox]{width:24px;min-height:24px}
    }
    .cgp-watch-toast{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:100000;background:#2a1215;border:1px solid #f85149;color:#f0f6fc;padding:10px 40px 10px 14px;max-width:min(560px,92vw);box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:13px;display:grid;gap:3px}
    .cgp-watch-toast b{color:#ff7b72}
    .cgp-watch-mut{color:#e3b341;font-size:12px}
    .cgp-mine [style^="color:#f85149"]{color:var(--cgp-mine)!important}
    .cgp-mine>[style^="background-color:#f85149"]{background-color:var(--cgp-mine)!important}
    .cgp-mine>.phalanx-acs-header[style*="#f85149"]{background-color:color-mix(in srgb,var(--cgp-mine) 8%,transparent)!important}
    button#cgp-max{flex:none;padding-left:6px;padding-right:6px;font-variant-numeric:tabular-nums}
    button#cgp-max:disabled{opacity:.5;cursor:default}
    .cgp-lost,.cgp-wgn .cgp-lost{color:#ff7b72;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
    .cgp-lost b{color:#e6edf3;font-weight:600}
    .cgp-wgn .cgp-lost{margin-left:auto}
    .cgp-lost .cgp-pos{color:#3fb950}
    #cgp-rebw{position:relative;display:flex;gap:6px;margin:0 0 8px}#cgp-rebw[hidden],#cgp-rebp[hidden]{display:none}#info-box:has(#cgp-rebp:not([hidden])){overflow:visible;z-index:30}
    #cgp-rebd{width:40px;min-height:40px;border:1px solid #39424d;border-radius:8px;background:rgba(88,166,255,.12);font-size:16px;cursor:pointer}#cgp-rebd:hover,#cgp-rebd[aria-expanded=true]{background:#264f7d}
    #cgp-rebp{position:absolute;z-index:40;top:calc(100% + 4px);right:0;width:max(100%,250px);box-sizing:border-box;box-shadow:0 12px 32px rgba(0,0,0,.6);padding:8px;border:1px solid #39424d;border-radius:8px;background:#0d1117;font-size:13px;color:#e6edf3}:is(#cgp-rebp,#cgp-stcal) button{min-height:32px;border:1px solid transparent;border-radius:6px;background:none;color:inherit;cursor:pointer;font-variant-numeric:tabular-nums}:is(#cgp-rebp,#cgp-stcal) button:hover:not(:disabled){background:#1f2630}:is(#cgp-rebp,#cgp-stcal) button:disabled{opacity:.3;cursor:default}:is(#cgp-rebp,#cgp-stcal) button:focus-visible,#cgp-rebw>button:focus-visible{outline:2px solid #58a6ff;outline-offset:1px}
    .cgp-rebh{display:flex;justify-content:space-between;align-items:center}.cgp-rebh button{width:32px;font-size:18px}
    .cgp-rebg{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:2px;text-align:center;user-select:none;touch-action:none}.cgp-rebg small,.cgp-rebl small{color:#8b949e}#cgp-rebp .cgp-rebg .has{color:#ff7b72;font-weight:700}:is(#cgp-rebp,#cgp-stcal) .cgp-rebg [aria-pressed=true]{border-color:#58a6ff;background:rgba(88,166,255,.18)}
    .cgp-rebl{display:grid;gap:2px;margin-top:8px;padding-top:8px;border-top:1px solid #21262d}#cgp-rebp .cgp-rebl button{display:flex;justify-content:space-between;align-items:center;padding:0 8px;text-align:left}
    #cgp-reb{flex:1 1 0;min-width:0;min-height:40px;padding:6px 10px;border:1px solid #39424d;border-radius:8px;background:rgba(88,166,255,.12);color:#a5d6ff;font-size:13px;font-weight:600;cursor:pointer;font-variant-numeric:tabular-nums}
    #cgp-reb:hover:not(:disabled){background:#264f7d;color:#fff}#cgp-reb:disabled{opacity:.55;cursor:default}
    input.cgp-maxi{width:0;min-width:34px;padding-left:2px;padding-right:2px}
    .cgp-lv{container-type:inline-size;position:relative}
    .cgp-lv>label{padding-left:8px;padding-right:8px}
    @container (max-width:230px){.cgp-lv>label{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)}}
    button.cgp-lvb{flex:none;width:28px;align-self:stretch;display:flex;align-items:center;justify-content:center;border-radius:8px;color:var(--c-primary,#58a6ff);cursor:pointer}
    button.cgp-lvb[hidden]{display:none}
    button.cgp-lvb:hover{background:rgba(88,166,255,.15)}
    button.cgp-lvb:active{background:rgba(88,166,255,.3)}
    button.cgp-lvb[aria-disabled=true]{opacity:.35;cursor:default;background:none}
    @media(max-width:640px){button.cgp-lvb{width:44px;min-height:44px}}
    .cgp-side{position:fixed;z-index:40;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-content:start;max-height:calc(100vh - 160px);overflow:hidden auto;padding:2px;scrollbar-width:thin;scrollbar-color:#30363d transparent}
    .cgp-side,.cgp-wgp,.cgp-wgm,.cgp-wgg{font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI Variable","Segoe UI",system-ui,sans-serif;color:#e6edf3}
    .cgp-side[hidden]{display:none}
    .cgp-side.small{gap:8px;font-size:12px}
    .cgp-side.mini{gap:6px;overflow:visible}
    .cgp-side svg,.cgp-wgp svg,.cgp-wgm svg,.cgp-wgg svg{display:block;flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
    .cgp-side button,.cgp-wgp button,.cgp-wgm button{border:0;margin:0;background:none;color:inherit;font:inherit;cursor:pointer}
    .cgp-side :focus-visible,.cgp-wgp :focus-visible,.cgp-wgm :focus-visible{outline:2px solid #58a6ff;outline-offset:-1px}
    .cgp-wg{background:#161b22;border-radius:14px;box-shadow:0 0 0 1px rgba(240,246,252,.1),0 8px 24px rgba(0,0,0,.4);overflow:hidden;min-width:0}
    .cgp-wg.lift,.cgp-wgi.lift{opacity:.35}
    .cgp-wgh{display:flex;align-items:center;gap:8px;padding:6px 5px 6px 12px;min-height:42px;cursor:grab;user-select:none;-webkit-user-select:none}
    .cgp-wgp .cgp-wgh{padding-right:12px;cursor:default}
    .cgp-wgh h3{margin:0;font-size:13.5px;font-weight:600;color:#f0f6fc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .cgp-wgh .s{margin-left:auto;color:#9aa4af;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .cgp-wg.hot{box-shadow:0 0 0 1.5px #f85149,0 8px 24px rgba(0,0,0,.5)}
    .cgp-wg.hot .cgp-wgh{background:#3a1416;color:#ffb3ad}
    .cgp-wg.hot .cgp-wgh .s{color:#ffb3ad;font-weight:600}
    .cgp-side .cgp-wgx{display:grid;place-items:center;width:30px;height:30px;padding:0;flex:none;border-radius:8px;color:#9aa4af;transition:background-color .12s,color .12s,transform .12s}
    .cgp-wgx{position:relative}.cgp-wgx::after{content:"";position:absolute;inset:-5px 0}
    .cgp-wgx+.cgp-wgx{margin-left:-6px}
    .cgp-side .cgp-wgx:hover,.cgp-side .cgp-wgx[aria-expanded=true]{background:rgba(240,246,252,.1);color:#fff}
    .cgp-side .cgp-wgx:active,.cgp-side .cgp-wgi:active{transform:scale(.96)}
    .cgp-wgb{padding:0 10px 10px}
    .cgp-side .cgp-wgi{position:relative;display:grid;justify-items:center;align-content:center;gap:2px;width:46px;height:46px;padding:0;border-radius:12px;background:#161b22;box-shadow:0 0 0 1px rgba(240,246,252,.1);color:#c9d1d9;transition:background-color .12s,color .12s,transform .12s}
    .cgp-side.mini .cgp-wgi{width:100%}
    .cgp-side .cgp-wgi:hover,.cgp-side .cgp-wgi[aria-expanded=true]{background:#24425f;color:#fff}
    .cgp-wgi em{max-width:100%;overflow:hidden;font-style:normal;font-size:11px;line-height:1.1;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums;color:#9aa4af}
    .cgp-side.mini .cgp-wgi em{font-size:10px;letter-spacing:-.02em}
    .cgp-wgi:hover em,.cgp-wgi[aria-expanded=true] em{color:#fff}
    .cgp-wgi.warn em{color:#e3b341}
    .cgp-side .cgp-wgi.hot{background:#6b1d1f;box-shadow:0 0 0 1.5px #f85149;color:#fff}
    .cgp-wgi.hot em{color:#fff}
    .cgp-wgt{display:flex;flex-wrap:wrap;align-items:center;gap:7px;border-radius:14px}
    .cgp-side.l .cgp-wgt,.cgp-side.l .cgp-wgf{justify-content:flex-end}
    .cgp-wgt:empty{display:none}
    .cgp-wgdrag .cgp-wgt{display:flex;min-height:54px;padding:4px;box-shadow:inset 0 0 0 1.5px #39424d}
    .cgp-wgdrag .cgp-wgt.in{box-shadow:inset 0 0 0 1.5px #58a6ff;background:#13233a}
    .cgp-wgdrag .cgp-wgt::after{content:"Pusť sem: ikona";color:#9aa4af;padding:0 8px}
    .cgp-wgdrag,.cgp-wgdrag *{cursor:grabbing!important;user-select:none;-webkit-user-select:none}
    .cgp-wgl{height:3px;border-radius:3px;background:#58a6ff}
    .cgp-wgg{position:fixed;z-index:62;pointer-events:none;display:flex;gap:8px;align-items:center;padding:9px 14px;border-radius:12px;background:#24425f;font-weight:600;box-shadow:0 12px 30px rgba(0,0,0,.55)}
    .cgp-wgf{display:flex;flex-wrap:wrap;gap:4px}
    .cgp-side .cgp-wgf button,.cgp-side .cgp-wge,.cgp-wgp .cgp-wge{padding:7px 11px;border-radius:8px;color:#9aa4af;font-size:12px}
    .cgp-side .cgp-wgf button:hover,.cgp-side .cgp-wge:hover,.cgp-wgp .cgp-wge:hover{background:#21262d;color:#fff}
    .cgp-wgp{position:fixed;z-index:60}
    .cgp-wgp .cgp-wg{display:flex;flex-direction:column;max-height:inherit;box-shadow:0 0 0 1px rgba(88,166,255,.45),0 18px 44px rgba(0,0,0,.6)}
    .cgp-wgp .cgp-wgb{overflow:auto;scrollbar-width:thin;scrollbar-color:#39424d transparent}
    .cgp-wgm{position:fixed;z-index:61;padding:5px;border-radius:12px;background:#1c2128;box-shadow:0 0 0 1px rgba(240,246,252,.1),0 18px 44px rgba(0,0,0,.6)}
    .cgp-wgm button{display:flex;width:100%;align-items:center;gap:9px;padding:9px;border-radius:8px;text-align:left}
    .cgp-wgm button:hover,.cgp-wgm button:focus-visible{background:rgba(88,166,255,.2)}
    .cgp-wgm button:disabled{opacity:.4;cursor:default;background:none}
    .cgp-wgc{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}
    .cgp-side .cgp-wgc button,.cgp-wgp .cgp-wgc button{padding:4px 10px;border-radius:999px;background:rgba(240,246,252,.07);color:#9aa4af;font-size:12px}
    .cgp-side .cgp-wgc button:hover,.cgp-wgp .cgp-wgc button:hover,.cgp-side .cgp-wgc [aria-pressed=true],.cgp-wgp .cgp-wgc [aria-pressed=true]{color:#fff}
    .cgp-side .cgp-wgc [aria-pressed=true],.cgp-wgp .cgp-wgc [aria-pressed=true]{background:#264f7d}
    .cgp-wgr+.cgp-wgr{border-top:1px solid rgba(240,246,252,.07)}
    .cgp-side .cgp-wgn,.cgp-wgp .cgp-wgn{display:flex;width:100%;min-width:0;align-items:baseline;gap:8px;padding:6px 4px;border-radius:7px;text-align:left}
    .cgp-side button.cgp-wgn:hover,.cgp-wgp button.cgp-wgn:hover,.cgp-wgr.hl>.cgp-wgn{background:rgba(88,166,255,.13)}
    .cgp-side a.cgp-wgn,.cgp-wgp a.cgp-wgn{color:inherit;text-decoration:none}
    .cgp-side a.cgp-wgn:hover,.cgp-wgp a.cgp-wgn:hover,.cgp-side a.cgp-wgn:focus-visible,.cgp-wgp a.cgp-wgn:focus-visible{background:rgba(88,166,255,.13)}
    .cgp-wl .cgp-wgn{flex-wrap:wrap}.cgp-wgr+.cgp-wgq{margin-top:7px}
    .cgp-wl .cgp-wgn .m{order:3;flex:1 0 100%;box-sizing:border-box;padding-left:16px;white-space:normal}
    .cgp-wgn .d{width:8px;height:8px;border-radius:50%;flex:none;align-self:center}
    .cgp-wgn .n{white-space:nowrap}
    .cgp-wgn .m{color:#9aa4af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .cgp-wgn .t{margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums}
    .cgp-wgd{display:grid;grid-template-rows:0fr;transition:grid-template-rows .18s cubic-bezier(.2,.8,.2,1)}
    .cgp-wgr.on .cgp-wgd{grid-template-rows:1fr}
    .cgp-wgd>div{overflow:hidden;visibility:hidden;opacity:0;transition:visibility .18s,opacity .18s}
    .cgp-wgr.on .cgp-wgd>div{visibility:visible;opacity:1}
    .cgp-wgd dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;margin:0;padding:2px 4px 6px 20px}
    .cgp-wgd dl:empty{display:none}
    .cgp-wgd dt{color:#9aa4af;font-weight:400}
    .cgp-wgd dd{margin:0;text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
    .cgp-wgd .a{display:flex;flex-wrap:wrap;gap:6px;padding:0 4px 8px 20px}
    .cgp-wgd .a:empty{display:none}
    .cgp-wgd .a a{padding:5px 10px;border-radius:7px;background:rgba(88,166,255,.16);color:#a5d6ff;text-decoration:none}
    .cgp-wgd .a a:hover{background:#264f7d;color:#fff}
    .cgp-side .cgp-wgd .a button,.cgp-wgp .cgp-wgd .a button{padding:5px 10px;border-radius:7px;background:rgba(240,246,252,.07);color:#c9d1d9}
    .cgp-wgv{display:flex;gap:3px;padding:0 4px 5px}.cgp-wgv i{flex:1;height:6px;border-radius:3px;background:rgba(240,246,252,.12)}.cgp-wgv .k{background:#3fb950}.cgp-wgv .n{background:#e3b341}
    .cgp-wga{position:relative;height:38px;margin:2px 8px 6px}
    .cgp-wga::before{content:"";position:absolute;left:0;right:0;top:11px;border-top:2px solid #39424d}
    .cgp-side .cgp-wga button,.cgp-wgp .cgp-wga button{position:absolute;top:4px;width:16px;height:16px;margin-left:-8px;padding:0;border:3px solid #161b22;border-radius:50%;transition:transform .12s}
    .cgp-wga button:hover,.cgp-wga button.hl{transform:scale(1.35);z-index:1}
    .cgp-wga span{position:absolute;top:22px;left:0;font-size:11px;color:#9aa4af;white-space:nowrap}
    .cgp-wga span:nth-of-type(2){left:50%;transform:translateX(-50%)}
    .cgp-wga span:nth-of-type(3){left:auto;right:0}
    .cgp-wgq{display:grid;grid-template-columns:1fr auto;gap:4px;padding:0 4px 9px}
    .cgp-wgq b{font-weight:600;font-variant-numeric:tabular-nums}
    .cgp-wgq div{grid-column:1/-1;height:6px;border-radius:6px;background:rgba(240,246,252,.08);overflow:hidden}
    .cgp-wgq i{display:block;height:100%;border-radius:6px}
    .cgp-side .cgp-wgs,.cgp-wgp .cgp-wgs{display:flex;width:100%;align-items:center;gap:6px;padding:7px 4px;border-radius:7px;text-align:left}
    .cgp-wgs svg{transition:transform .15s}
    .cgp-wgs[aria-expanded=true] svg{transform:rotate(90deg)}
    .cgp-wgs small{margin-left:auto;font-size:12px;color:#9aa4af}
    .cgp-wgn .cgp-pos{color:#3fb950}.cgp-wgn .cgp-neg{color:#ff7b72}
    .cgp-hn{display:flex;align-items:center;justify-content:space-between;color:#9aa4af;font-size:12px;font-variant-numeric:tabular-nums}
    .cgp-hn .prev svg{transform:rotate(180deg)}
    .cgp-hn [aria-disabled=true]{opacity:.35;cursor:default}
    .cgp-hb{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:2px;margin-bottom:4px}
    .cgp-side .cgp-hb button,.cgp-wgp .cgp-hb button{display:grid;grid-template-rows:44px 10px auto;justify-items:center;padding:6px 0 4px;border-radius:8px;color:#9aa4af;font-size:12px}
    .cgp-side .cgp-hb button:hover,.cgp-wgp .cgp-hb button:hover{background:rgba(88,166,255,.13);color:#fff}
    .cgp-side .cgp-hb [aria-pressed=true],.cgp-wgp .cgp-hb [aria-pressed=true]{background:#264f7d;color:#fff}
    .cgp-side .cgp-lb button,.cgp-wgp .cgp-lb button{grid-template-rows:30px 30px auto}
    .cgp-hb i{display:block;width:16px;border-radius:3px 3px 0 0;background:#3fb950;grid-row:1;align-self:end}
    .cgp-hb i.neg{grid-row:2;align-self:start;border-radius:0 0 3px 3px;background:#ff7b72}
    .cgp-hb i.nic{height:2px;border-radius:1px;background:#8b949e}
    .cgp-hb span{grid-row:3}
    .cgp-side.small .cgp-wgh{gap:6px;padding-left:9px}
    .cgp-side.small .cgp-wgh>svg{display:none}
    .cgp-side.small .cgp-wgh h3{font-size:12.5px}
    .cgp-side.small .cgp-wg:not(.hot) .cgp-wgh .s{display:none}
    .cgp-side.small .cgp-wgh h3+.s+.cgp-wgx{margin-left:auto}
    .cgp-side.small .cgp-wgb{padding:0 6px 8px}
    .cgp-side.small .cgp-wgn{gap:5px}
    .cgp-side.small .cgp-wgr:not(.cgp-hr) .cgp-wgn .m{display:none}
    .cgp-side.small .cgp-wgr.cgp-wl:not(.cgp-hr) .cgp-wgn .m{display:block;padding-left:0}
    .cgp-side.small .cgp-wgn .n{white-space:normal;min-width:0}
    .cgp-side.small .cgp-hr .cgp-wgn .n{flex:none}
    .cgp-side.small .cgp-wgd dl,.cgp-side.small .cgp-wgd .a{padding-left:6px}
    @media (prefers-reduced-motion:reduce){.cgp-wgd,.cgp-wgd>div,.cgp-wgx,.cgp-wgi,.cgp-wga button,.cgp-wgs svg{transition:none!important}}
    /* telefon: lišta s widgety dole, karta vyjede nad ní; žluté tlačítko menu hry zůstane vlevo volné */
    .cgp-dock:not([hidden]){display:flex;left:0;right:0;bottom:0;z-index:45;height:64px;max-height:none;gap:2px;align-items:center;padding:0 0 0 64px;overflow:auto hidden;overscroll-behavior-x:contain;scrollbar-width:none;background:#0e1319;box-shadow:0 -1px 0 rgba(240,246,252,.12)}
    .cgp-side.cgp-dock .cgp-wgi{flex:1 0 auto;width:auto;min-width:44px;height:54px;gap:4px;padding:0 2px;background:none;box-shadow:none}
    .cgp-side.cgp-dock .cgp-wgi:not(.hot):not([aria-expanded=true]):hover{background:none}
    .cgp-side.cgp-dock .cgp-wgi[data-k^="ed:"]{position:sticky;right:0;z-index:1;flex:none;border-radius:0;background:#0e1319;box-shadow:-1px 0 0 rgba(240,246,252,.12)}
    .cgp-side.cgp-dock .cgp-wgi[aria-expanded=true]{background:#24425f}
    .cgp-side.cgp-dock .cgp-wgi.hot{order:-1;background:#6b1d1f}
    .cgp-side.cgp-dock .cgp-wgi em{font-size:12px;letter-spacing:0}
    .cgp-docked main{padding-bottom:80px!important}
    .cgp-docked #sidebar-menu-btn{bottom:8px;opacity:1;transform:none;pointer-events:auto}
    .cgp-docked .cgp-ret{bottom:76px}
    .cgp-dock.off{display:none!important}
    .cgp-sheeton{overflow:hidden}
    .cgp-wgp.sheet{inset:0 0 64px;display:flex;align-items:flex-end;background:rgba(1,4,9,.6)}
    .cgp-wgp.sheet .cgp-wg{width:100%;max-width:640px;margin:0 auto;max-height:min(520px,100%);border-radius:20px 20px 0 0;box-shadow:0 -1px 0 rgba(240,246,252,.14)}
    .cgp-wgp.sheet .cgp-wgh{position:relative;flex:none;min-height:60px;padding:12px 8px 4px 18px;touch-action:none}
    .cgp-wgp.sheet .cgp-wgh::before{content:"";position:absolute;top:7px;left:50%;width:40px;height:4px;margin-left:-20px;border-radius:2px;background:#484f58}
    .cgp-wgp.sheet .cgp-wgh h3{font-size:17px}
    .cgp-wgp.sheet .cgp-wgh .s{font-size:14px}
    .cgp-wgp.sheet .cgp-wgx{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;color:#9aa4af}
    .cgp-wgp.sheet .cgp-wgb{padding:0 14px 16px;font-size:14.5px;overscroll-behavior:contain}
    .cgp-wgp.sheet .cgp-wgn,.cgp-wgp.sheet .cgp-wgs{min-height:44px;align-items:center}
    .cgp-wgp.sheet .cgp-wgc{gap:8px}
    .cgp-wgp.sheet .cgp-wgc button{min-height:40px;padding:0 14px;font-size:14px}
    .cgp-wgp.sheet .cgp-wgd .a a{display:flex;align-items:center;gap:6px;min-height:44px;padding:0 16px}
    .cgp-wgp.sheet .cgp-wge{min-height:44px;font-size:14px}
    .cgp-wgp.sheet .cgp-sm{font-size:13.5px}
    .cgp-docked .cgp-wgm{overflow:auto}
    .cgp-docked .cgp-wgm button{min-height:44px;font-size:14px}
    .cgp-sp{display:inline-block;padding:0 7px;border-radius:999px;font-size:11px;background:rgba(63,185,80,.15);color:#7ee787}
    .cgp-sm{margin:0;padding:2px 4px;color:#9aa4af;font-size:12px;text-wrap:pretty}
    .cgp-ret{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:100000;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;border-radius:999px;max-width:min(680px,94vw);background:rgba(28,33,40,.88);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(48,209,88,.4);box-shadow:0 12px 32px rgba(0,0,0,.5),0 0 0 4px rgba(48,209,88,.07);color:#f5f5f7;font:13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI Variable","Segoe UI",system-ui,sans-serif;animation:cgp-ret-in .5s cubic-bezier(.2,.9,.25,1.15) both}
    .cgp-ret>i{font-style:normal;font-size:17px}
    .cgp-ret>b{font-weight:600;white-space:nowrap}
    .cgp-ret>span{color:rgba(245,245,247,.72);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .cgp-ret>span.cgp-ret-w{color:#e3b341}
    .cgp-ret-x{flex:none;width:28px;height:28px;border-radius:50%;border:0;background:rgba(255,255,255,.08);color:#ddd;font-size:12px;cursor:pointer}
    .cgp-ret-x:hover,.cgp-ret-x:focus-visible{background:rgba(255,255,255,.18);color:#fff}
    .cgp-ret.ring .cgp-ret-x{animation:cgp-ret-ring 1.6s ease-out 20}
    @keyframes cgp-ret-in{from{transform:translate(-50%,40px) scale(.9);opacity:0}to{transform:translate(-50%,0);opacity:1}}
    @keyframes cgp-ret-ring{from{box-shadow:0 0 0 0 rgba(48,209,88,.65)}to{box-shadow:0 0 0 10px rgba(48,209,88,0)}}
    @media (prefers-reduced-motion:reduce){.cgp-ret,.cgp-ret.ring .cgp-ret-x{animation:none}}
    .cgp-watch-x{position:absolute;top:6px;right:8px;background:none;border:0;color:#8b949e;font-size:16px;cursor:pointer;min-width:24px;min-height:24px}
    .cgp-watch-x:hover,.cgp-watch-x:focus-visible{color:#fff}
    #cgp-name{font-weight:600;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#e6edf3;white-space:nowrap}#cgp-name:hover,#cgp-name:focus-visible{color:#79c0ff}.cgp-top>a{position:relative}.cgp-top>a::after{content:"";position:absolute;inset:-9px -5px}.cgp-top>a>i+span{display:none}
    @media(max-width:640px){.cgp-top{gap:9px!important}#cgp-name{font-size:12px;letter-spacing:.04em}.cgp-ver,.cgp-atkon>:last-child>:last-child{display:none}}@media(max-width:359px){#cgp-name span{display:none}}
    .cgp-tb{display:flex;align-items:center;gap:6px;min-width:0}
    .cgp-tb button{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-family:inherit;font-variant-numeric:tabular-nums;color:#8b949e;background:#0d1117;border:1px solid #30363d;border-radius:999px;padding:1px 9px;min-height:22px;cursor:pointer;white-space:nowrap}
    .cgp-tb button[hidden]{display:none}
    .cgp-tb button:hover,.cgp-tb button:focus-visible{color:#e6edf3;border-color:#484f58}
    .cgp-tb .off{opacity:.55}
    .cgp-tb .soon{color:#e3b341;border-color:#6b5316}
    .cgp-tb .upd{color:#f0883e;border-color:#9e5b1f}
    .cgp-dot.upd{background:#f0883e;box-shadow:0 0 6px #f0883e}
    .cgp-tb .atk,.cgp-tb .atk:hover{color:#fff;background:#3d1214;border-color:#f85149;animation:cgp-tb-pulse 1.2s ease-in-out 10}
    @keyframes cgp-tb-pulse{50%{box-shadow:0 0 0 3px rgba(248,81,73,.25)}}
    @media (prefers-reduced-motion:reduce){.cgp-tb .atk{animation:none}}
    @media (max-width:1100px){.cgp-tb .snd{display:none}}
    @media (max-width:860px){.cgp-tb .fl{display:none}}
    .cgp-tb .radce{display:inline-block;max-width:340px;overflow:hidden;text-overflow:ellipsis}
    .cgp-tb .radce.go{color:#7ee787;border-color:rgba(63,185,80,.55);background:rgba(63,185,80,.14);font-weight:600}
    .cgp-radce>div{width:min(700px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow:auto;position:relative}
    .cgp-rd-al{border:1px solid rgba(248,81,73,.45);background:rgba(248,81,73,.08);border-radius:6px;padding:8px 10px;margin-bottom:12px;color:#ffa198;font-size:13px}
    .cgp-rd-al b{color:#ff7b72}
    .cgp-rd-now{display:block;border:1px solid rgba(63,185,80,.5);background:rgba(63,185,80,.08);border-radius:6px;padding:10px 12px;margin-bottom:12px;color:inherit;text-decoration:none}
    a.cgp-rd-now:hover,a.cgp-rd-now:focus-visible{background:rgba(63,185,80,.16)}
    .cgp-rd-now b{display:block;color:#7ee787;font-size:14px}
    .cgp-rd-now span{display:block;color:var(--c-dark-300,#8b949e);font-size:12px}
    .cgp-rd-now .w{color:#e3b341}
    .cgp-rd-day{color:var(--c-dark-400,#484f58);font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin:10px 0 4px}
    .cgp-rd-s{display:grid;grid-template-columns:22px 1fr auto auto;gap:10px;align-items:center;padding:5px 6px;border-radius:4px;color:var(--c-dark-100,#e6edf3);text-decoration:none;font-size:13px}
    .cgp-rd-s:nth-child(odd){background:rgba(255,255,255,.02)}
    a.cgp-rd-s:hover,a.cgp-rd-s:focus-visible{background:rgba(88,166,255,.1)}
    .cgp-rd-s .n{font:700 11px ui-monospace,monospace;color:var(--c-dark-400,#484f58);text-align:right}
    .cgp-rd-s small{color:var(--c-dark-300,#8b949e);margin-left:6px}
    .cgp-rd-s .w{color:#e3b341}
    .cgp-rd-m{font:11px ui-monospace,monospace;color:var(--c-dark-300,#8b949e);white-space:nowrap;max-width:200px;overflow:hidden;text-overflow:ellipsis}
    .cgp-rd-s>span:nth-child(2){min-width:0;overflow-wrap:anywhere}
    .cgp-rd-s small.cgp-rd-warn{display:block;margin:2px 0 0;color:#e3b341;white-space:normal}
    .cgp-rd-p{color:#e3b341}
    .cgp-rd-f{display:flex;align-items:center;flex-wrap:wrap;gap:12px;border-top:1px solid var(--c-dark-600,#21262d);margin-top:10px;padding-top:10px;color:var(--c-dark-300,#8b949e);font-size:12px}
    .cgp-rd-f b{color:#e3b341}
    .cgp-rd-todo{margin:10px 0 0;padding-left:18px;font-size:12.5px}
    .cgp-tb .radce.warn{color:#ff7b72;border-color:rgba(248,81,73,.55);background:rgba(248,81,73,.12)}
    .cgp-radce.b>div{width:min(980px,calc(100vw - 32px));font-size:15px}
    .cgp-radce>div:focus{outline:none}
    .cgp-radce .cgp-mh a{margin-left:auto;text-decoration:none;white-space:nowrap}
    .cgp-radce.b .cgp-mh b{font-size:18px}
    .cgp-rd-sum{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 24px;margin:4px 0 16px;color:var(--c-dark-300,#8b949e)}
    .cgp-rd-sum b{font-size:20px;font-weight:600;color:var(--c-dark-100,#e6edf3)}
    .cgp-rd-sum em{font-style:normal;color:#3fb950}
    .cgp-rd-sum i{font-style:normal;font-weight:600;color:#e3b341}
    .cgp-rd-xs,.cgp-rd-xl{display:grid;grid-template-columns:170px minmax(0,1fr);gap:0 14px;align-items:center}
    .cgp-rd-xs{color:var(--c-dark-300,#8b949e);font-size:13px;margin-bottom:4px}
    .cgp-rd-tk{position:relative;height:18px;margin:0 8px}
    .cgp-rd-tk span{position:absolute;transform:translateX(-50%);white-space:nowrap}
    .cgp-rd-tk span:first-child{transform:none}
    .cgp-rd-tk span:last-child{transform:translateX(-100%)}
    .cgp-rd-xl{min-height:34px;border-top:1px solid #1a2330}
    .cgp-rd-xn{font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--c-dark-100,#e6edf3)}
    .cgp-rd-xn small{color:#5b6776;margin-left:6px;font-size:13px}
    .cgp-rd-xt{position:relative;height:34px;overflow:hidden;min-width:0}
    .cgp-rd-xt .in{position:absolute;top:0;bottom:0;left:8px;right:8px}
    .cgp-rd-xt .g{position:absolute;top:0;bottom:0;width:1px;background:#1d2733}
    .cgp-rd-xt .ln{position:absolute;top:50%;left:0;height:0;border-top:2px dotted #34445a}
    .cgp-rd-xt .dt{position:absolute;top:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#6e9fd8;box-sizing:border-box}
    .cgp-rd-xt .rb{position:absolute;top:9px;bottom:9px;left:0;border-radius:4px;background:rgba(163,113,247,.25);border:1px solid #a371f7;box-sizing:border-box}
    .cgp-rd-xt .lb{position:absolute;top:50%;transform:translateY(-50%);white-space:nowrap;font-size:14px;color:var(--c-dark-100,#e6edf3);text-decoration:none;border-radius:4px}
    .cgp-rd-xt .lb b{font-weight:600}
    .cgp-rd-xt .lb span{color:var(--c-dark-300,#8b949e);margin-left:8px}
    .cgp-rd-xt .lb b+span{margin-left:8px}
    .cgp-rd-xt .lb span:first-child{margin-left:0}
    .cgp-rd-xt a.lb:hover span,.cgp-rd-xt a.lb:focus-visible span{color:var(--c-dark-100,#e6edf3);text-decoration:underline}
    .cgp-rd-xt a.lb:focus-visible{outline:2px solid #e3b341;outline-offset:2px}
    .cgp-rd-xl.go .dt{background:#3fb950}
    .cgp-rd-xl.go .lb b{color:#3fb950}
    .cgp-rd-xl.soon .dt{background:#e3b341}
    .cgp-rd-xl.soon .lb b{color:#e3b341}
    .cgp-rd-xl.busy .dt{background:#111821;border:2px solid #6e9fd8}
    .cgp-rd-xl.rs .dt{background:#a371f7}
    .cgp-rd-xl.rs .lb b{color:#d2b8ff}
    .cgp-rd-xl.old .lb span{color:#d2883b}
    .cgp-radce.b .cgp-rd-f{font-size:13.5px;margin-top:14px}
    .cgp-radce.b .cgp-rd-todo{font-size:14px}
    .cgp-rd-st{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:12px;font-size:13px;color:#9aa4af}
    .cgp-rd-st .cgp-btn[aria-pressed=true]{background:rgba(56,139,253,.18);border-color:rgba(88,166,255,.7);color:#a5d0ff;font-weight:600}
    .cgp-rd-pl{margin-bottom:12px;font-size:13px;color:#9aa4af}.cgp-rd-pl summary{cursor:pointer;padding:3px 0}.cgp-rd-pl summary:hover{color:#e6edf3}.cgp-rd-pl .cgp-rd-st{margin:6px 0 0}
    .cgp-rd-pl .cgp-btn[aria-pressed=false]{background:none;border-style:dashed;color:#8b949e;text-decoration:line-through}
    @media(max-width:640px){.cgp-rd-st .cgp-btn{min-height:40px}.cgp-rd-pl summary{padding:10px 0}}
    @media (max-width:820px){.cgp-rd-xs,.cgp-rd-xl{grid-template-columns:110px minmax(0,1fr)}.cgp-rd-tk span:nth-child(6){display:none}}
    .cgp-set-act button,.cgp-btn{border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-700,#1c2128);color:var(--c-dark-100,#e6edf3);border-radius:4px;padding:3px 10px;cursor:pointer;font-size:12.5px}
    .cgp-set-act button.pri,.cgp-btn.pri{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-notes-btn{margin:0 6px 8px 0}
    .cgp-notes>div{width:520px;max-height:calc(100vh - 32px);overflow:auto}
    .cgp-notes-bar{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .cgp-notes-q{flex:1;min-width:140px;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:4px 6px;font:inherit;font-size:13px}
    .cgp-notes-list{display:grid;gap:6px}
    .cgp-notes-row{display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-items:start;border-bottom:1px solid var(--c-dark-600,#21262d);padding:4px 0;font-size:13px}
    .cgp-notes-row>div:nth-child(2){grid-column:1}
    .cgp-notes-row>button{grid-column:2;grid-row:1 / span 2;align-self:center}
    .cgp-haul{margin-top:10px;display:grid;gap:8px}
    .cgp-haul[hidden]{display:none}
    .cgp-haul input,.cgp-haul button{scroll-margin-bottom:90px}
    .cgp-haul-f{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px}
    .cgp-haul-i{display:flex;align-items:center;gap:8px;min-width:0;background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:4px 4px 4px 8px}
    .cgp-haul-i:focus-within{border-color:var(--c-primary,#58a6ff)}
    .cgp-haul-i input{flex:1;min-width:0;background:transparent;border:0;outline:0;text-align:right;font-size:14px;font-weight:600;color:var(--c-dark-100,#e6edf3);font-variant-numeric:tabular-nums}
    .cgp-haul-i input[aria-invalid="true"]{color:var(--c-danger-light,#ff7b72)}
    .cgp-haul-i button{flex:none;min-width:32px;min-height:32px;border-radius:4px;border:1px solid rgba(63,185,80,.3);background:rgba(63,185,80,.1);color:var(--c-success-light,#7ee787);cursor:pointer}
    .cgp-haul-c{font-variant-numeric:tabular-nums}
    .cgp-haul-c.on{border-color:var(--c-success-light,#7ee787);background:rgba(63,185,80,.15);color:var(--c-success-light,#7ee787)}
    .cgp-haul-c small{color:var(--c-warning,#d29922);font-weight:400}
    .cgp-haul-m,.cgp-haul-n{font-size:12px}
    .cgp-haul-n:not(:empty){margin-top:6px}
    .cgp-haul-m .cgp-miss,.cgp-haul-n .cgp-miss{font-size:12px}
    @media (max-width:640px){.cgp-haul-f{grid-template-columns:1fr}.cgp-haul-i input{font-size:16px}.cgp-haul-i button{min-width:44px;min-height:40px}.cgp-haul-b,.cgp-haul-c{min-height:40px}}
    .cgp-cargo{font-size:11.5px;font-weight:600;color:var(--c-success-light,#7ee787);font-variant-numeric:tabular-nums;white-space:nowrap}
    .cgp-mines{margin-top:14px}
    .cgp-copy{cursor:copy}
    .cgp-copy[data-copied]::after{content:"Zkopírováno";grid-column:1 / -1;font-size:11.5px;color:var(--c-success-light,#7ee787)}
    .cgp-plan{border:1px dashed rgba(88,166,255,.45);border-radius:8px;background:rgba(88,166,255,.03);padding:8px 10px;margin:10px 0;font-size:13px}
    .cgp-plan-head{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;margin-bottom:4px}
    .cgp-plan-row{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,2fr) minmax(0,1.3fr) auto auto;gap:8px;align-items:center;border-top:1px solid var(--c-dark-600,#21262d);padding:4px 0}
    .cgp-plan-row>*{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    @media(max-width:640px){.cgp-plan-row{grid-template-columns:1fr auto}.cgp-plan-row>span:first-child{grid-column:1 / -1}}
    /* kompaktní seznam planet: menší ikonka, menší písmo, odkaz jako mřížka [ikonka | jméno a souřadnice] + naše řádky pod tím */
    .cgp-compact a[data-planet-switch]:not([aria-label]){display:grid!important;grid-template-columns:22px minmax(0,1fr);column-gap:6px!important;row-gap:2px!important;padding:4px 8px!important;align-items:center}
    .cgp-compact a[data-planet-switch]:not([aria-label])>div:first-child{width:22px!important;height:22px!important;min-width:22px!important;box-shadow:none!important}
    .cgp-compact a[data-planet-switch]:not([aria-label])>div:nth-child(2){min-width:0;line-height:1.2}
    .cgp-compact a[data-planet-switch]:not([aria-label])>div:nth-child(2)>div:first-child{font-size:12.5px!important;margin:0!important}
    .cgp-compact a[data-planet-switch]:not([aria-label])>div:nth-child(2)>div:nth-child(2){font-size:10.5px!important}
    .cgp-compact a[data-planet-switch]:not([aria-label]) i{font-size:11px}
    .cgp-compact .cgp-pl,.cgp-compact .cgp-tm{grid-column:1 / -1}
    .cgp-compact .cgp-pl{font-size:10.5px}
    .cgp-compact .cgp-tm{font-size:10.5px}
    .cgp-bar{display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-bar>a,.cgp-bar>button{flex:1;display:flex;align-items:center;justify-content:center;height:24px;background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;color:var(--c-dark-200,#c9d1d9);font-size:13px;position:relative;cursor:pointer;text-decoration:none;padding:0}
    .cgp-bar>a:hover,.cgp-bar>button:hover,.cgp-bar>a:focus-visible,.cgp-bar>button:focus-visible{border-color:var(--c-primary,#58a6ff)}
    .cgp-bar>a.cgp-bmc{background:#FFDD00;border-color:#FFDD00;color:#000}.cgp-bar>a.cgp-bmc:hover,.cgp-bar>a.cgp-bmc:focus-visible{border-color:#fff}
    .cgp-cnt{position:absolute;top:-5px;right:-4px;min-width:14px;height:14px;border-radius:7px;background:var(--c-warning,#e3b341);color:#000;font-size:9px;font-weight:700;line-height:14px;padding:0 3px;text-align:center}
    .cgp-stale{background-image:linear-gradient(to right,var(--c-warning,#e3b341) 0 2px,transparent 2px)!important}
    .cgp-grid{display:grid;grid-template-columns:34px repeat(4,minmax(0,1fr));gap:3px;max-width:480px}
    /* řádek „volné“ pod surovinou v horní liště: nesmí přetéct, hra podle přetečení zkracuje svoje číslo */
    .cgp-free{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:15px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--c-success-light,#7ee787)}
    .cgp-free.no{color:var(--c-danger,#f85149);font-weight:600}
    .cgp-free i{font-style:normal;color:var(--c-dark-300,#8b949e)}
    .cgp-c{background:var(--c-dark-700,#1c2128);border-radius:3px;text-align:center;padding:1px 6px;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .cgp-h{background:transparent;color:var(--c-dark-300,#8b949e);font-size:12px}
    .cgp-ic{background:transparent;display:flex;align-items:center;justify-content:center;font-size:11px}
    .cgp-ri{width:20px;height:20px;display:inline-block}
    .cgp-cost{color:var(--c-crystal,#79c0ff)}
    .cgp-sum{color:var(--c-warning,#e3b341)}
    .cgp-facts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
    .cgp-fact{background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 8px;font-size:12.5px;white-space:nowrap}
    .cgp-tag{display:inline-block;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle;border:1px solid color-mix(in srgb,var(--c) 55%,transparent);background:color-mix(in srgb,var(--c) 16%,transparent);color:color-mix(in srgb,var(--c) 70%,#fff);border-radius:4px;padding:0 6px;font-size:11px;line-height:16px}
    /* štítky jen ve volném místě vlevo od tlačítek akcí: řádek ani sloupce hry se nesmí zvětšit, pilulky se raději zkrátí */
    .cgp-tags{flex:1 1 0;min-width:0;display:flex;justify-content:flex-end;align-items:center;gap:3px;overflow:hidden;height:20px}
    .cgp-tags .cgp-tag{flex:0 1 auto;min-width:12px}
    .cgp-tags .cgp-tag.all{background:transparent}
    .cgp-pir-big{background-color:color-mix(in srgb,var(--cgp-pb) 9%,transparent)}
    .cgp-pir-big .cgp-skull{background:var(--cgp-pb);color:var(--cgp-pbi)!important;border-radius:4px;padding:2px}
    .cgp-pir-big .cgp-skull+span{color:color-mix(in srgb,var(--cgp-pb) 80%,#fff)!important;font-weight:600}
    .cgp-pir-tiny .cgp-skull,.cgp-pir-tiny .cgp-skull+span{color:var(--cgp-pt)!important}
    .cgp-ptime{flex:none;font-size:12px;line-height:20px;white-space:nowrap;color:var(--c-dark-200,#c9d1d9);font-variant-numeric:tabular-nums}
    @media(max-width:767px){.galaxy-pos-row .cgp-ptime{display:none}}
    .pirate-row .cgp-ptime{font-size:inherit;line-height:inherit;min-width:76px;text-align:right}
    .cgp-pclick{position:relative}
    .cgp-pclick::after{content:'';position:absolute;left:var(--cgp-dx);top:50%;width:26px;height:26px;margin-top:-13px;border-radius:50%}
    .cgp-spied{opacity:.35;cursor:not-allowed!important}
    .cgp-pclick:hover::after{box-shadow:0 0 0 2px currentColor}
    .cgp-trow{box-shadow:inset 3px 0 0 var(--c);background-image:linear-gradient(90deg,color-mix(in srgb,var(--c) 13%,transparent),transparent 60%)}
    .cgp-tadd{flex:none;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:1px solid transparent;border-radius:4px;color:var(--c-dark-300,#8b949e);cursor:pointer;position:relative}
    .cgp-tadd:hover,.cgp-tadd[aria-expanded=true]{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-pop.cgp-tpop{width:min(320px,calc(100vw - 16px))}
    .cgp-tpop h4{margin:0 0 6px;font-size:12.5px;font-weight:600;color:var(--c-dark-100,#e6edf3);overflow-wrap:anywhere}
    .cgp-tpop .set{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
    .cgp-tpop button.cgp-tag{min-height:28px;padding:0 10px;font-size:12.5px;max-width:200px;background:transparent;border-color:color-mix(in srgb,var(--c) 55%,transparent);color:color-mix(in srgb,var(--c) 70%,#fff)}
    .cgp-tpop button.cgp-tag:hover{border-color:var(--c);background:color-mix(in srgb,var(--c) 22%,transparent)}
    .cgp-tpop button.cgp-tag[aria-pressed=true]{background:var(--c);color:var(--ink);font-weight:600}
    .cgp-tpop textarea{height:48px;margin:0 0 10px}
    .cgp-tl{border-bottom:1px solid var(--c-dark-600,#21262d);padding:8px 0;font-size:13px}
    .cgp-tl-h{display:flex;gap:8px;align-items:center}
    .cgp-tl-h input[type=color]{flex:none;width:30px;height:30px;padding:2px;background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;cursor:pointer}
    .cgp-tl-w{display:flex;flex-wrap:wrap;gap:4px 12px;margin:6px 0 0 38px;max-height:140px;overflow:auto}
    .cgp-tl-w a{color:var(--c-primary,#58a6ff);text-decoration:underline;text-underline-offset:2px}
    .cgp-tl-w button{background:transparent;border:0;color:var(--c-dark-300,#8b949e);cursor:pointer;padding:0 5px;min-height:24px}
    .cgp-tl-w button:hover{color:var(--c-danger,#f85149)}
    .cgp-pill{display:inline-block;font-size:10.5px;border:1px solid;border-radius:999px;padding:0 6px;margin-left:2px;vertical-align:middle}
    .cgp-pop{position:absolute;z-index:9999;width:260px;background:var(--c-dark-800,#161b22);border:1px solid var(--c-primary,#58a6ff);border-radius:8px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:13px}
    .cgp-pop textarea,.cgp-pop select{width:100%;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:4px 6px;font:inherit}
    .cgp-pop textarea{height:70px;resize:vertical;margin:6px 0}
    .cgp-pop .act{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}
    .cgp-pop button{border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-700,#1c2128);color:var(--c-dark-100,#e6edf3);border-radius:4px;padding:3px 10px;cursor:pointer}
    .cgp-pop button.pri{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-help{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center}
    .cgp-help>div{background:var(--c-dark-800,#161b22);border:1px solid var(--c-dark-500,#30363d);border-radius:10px;padding:18px 22px;min-width:260px;max-width:calc(100vw - 32px)}
    .cgp-err{background:radial-gradient(circle,rgba(120,16,20,.72),rgba(8,4,8,.95) 75%);cursor:pointer}
    .cgp-help.cgp-err>div{display:flex;flex-direction:column;align-items:center;gap:14px;width:min(680px,calc(100vw - 32px));padding:36px 24px 30px;text-align:center;background:#1a0d10;border:2px solid #f85149;border-radius:16px;box-shadow:0 0 90px rgba(248,81,73,.45);outline:none}
    .cgp-err i{font-size:56px;line-height:1;color:#f85149}
    .cgp-help.cgp-err h2{margin:0;font-size:14px;color:#ffb4ae}
    .cgp-err p{margin:0;font-size:clamp(22px,5vw,32px);line-height:1.25;font-weight:700;color:#fff;text-wrap:balance;overflow-wrap:anywhere}
    .cgp-err button{min-width:180px;min-height:48px;margin-top:8px;border:0;border-radius:10px;background:#f85149;color:#160305;font-size:16px;font-weight:700;cursor:pointer}
    .cgp-err button:hover{background:#ff7b72}.cgp-err button:focus-visible{outline:3px solid #fff;outline-offset:3px}
    .cgp-help h2{margin:0 0 10px;font-size:15px;letter-spacing:.08em;text-transform:uppercase}
    .cgp-help dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0;font-size:13px}
    .cgp-waves{padding:6px 2px 8px;font-size:12.5px}
    .cgp-wbar{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;margin-bottom:6px}
    .cgp-wbar select{background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 4px;font:inherit;max-width:240px}
    .cgp-wt{border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:12.5px;width:100%;min-width:0}
    .cgp-wt th,.cgp-wt td{padding:3px 6px;text-align:right;white-space:nowrap;border-bottom:0;border-top:1px solid var(--c-dark-600,#21262d);vertical-align:top}
    .cgp-wt th{color:var(--c-dark-300,#8b949e);font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:.05em;border-top:0}
    .cgp-wt .l{text-align:left}
    .cgp-wt td.w{white-space:normal}
    .cgp-wt tr{cursor:default!important;background:transparent!important}
    .cgp-wtot td{border-top:1px solid var(--c-dark-500,#30363d);color:var(--c-dark-200,#c9d1d9)}
    .cgp-miss{display:block;font-size:10.5px;color:var(--c-danger,#f85149);font-weight:600}
    .cgp-wnote{font-size:11.5px;margin-top:6px;white-space:normal}
    .cgp-wx{background:transparent;border:0;color:var(--c-primary,#58a6ff);cursor:pointer;padding:0 4px;font-size:13px}
    .cgp-spy-t tr.cgp-wrow,.cgp-spy-t tr.cgp-wrow:hover{cursor:default;background:rgba(88,166,255,.04)}
    .cgp-spy-t tr.cgp-wrow>td{white-space:normal;text-align:left}
    .cgp-tgt{border:1px dashed rgba(88,166,255,.45);border-radius:8px;background:rgba(88,166,255,.03);padding:8px 10px;margin:10px 0;font-size:13px;overflow-x:auto;position:relative}
    .cgp-tgt:empty{display:none}
    .cgp-tgt-h{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 10px;margin-bottom:4px}
    .cgp-tgt-me{margin-top:8px;border:1px solid rgba(88,166,255,.35);background:rgba(88,166,255,.08);border-radius:5px;padding:6px 8px}
    .cgp-tgt-me b{color:var(--c-primary,#58a6ff)}
    .cgp-atk{margin-top:8px}
    .cgp-atk-h{display:flex;align-items:center;gap:8px}.cgp-atk-tg{margin-left:auto;background:none;border:0;color:#8b949e;cursor:pointer;font-size:11px;padding:0 4px}.cgp-atk-tg~.cgp-atk-tg{margin-left:0}.cgp-atk-tg:hover{color:#f0f6fc}
    .cgp-atks{display:flex;gap:6px;min-width:0}main .cgp-atks{flex-wrap:wrap}main .cgp-atks:has(>:not([hidden])){margin-bottom:8px}
    .cgp-atk-chip{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#161b22;border:1px solid #f85149;border-radius:12px;color:#f85149;cursor:pointer;font-size:12px;font-weight:600;padding:2px 10px;font-variant-numeric:tabular-nums}
    .cgp-atk-chip b{font-weight:inherit}#cgp-atk+*{margin-top:8px}@media(max-width:1023px){.cgp-atk-tg{min-height:36px;padding:0 10px}.cgp-atk-chip{min-height:36px;border-radius:18px;padding:2px 14px}}
    .cgp-atk[hidden],.cgp-atk-chip[hidden]{display:none}.cgp-atk-cl{display:none}.cgp-atk.cgp-atk-min:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px}.cgp-atk-min .cgp-atk-r{display:none}.cgp-atk-min .cgp-atk-cl{display:contents}.cgp-atk-min .page-hud-label{flex:1 0 100%;margin:0}
    .cgp-atk-c{white-space:nowrap;font-size:11.5px;border:1px solid rgba(248,81,73,.55);border-radius:10px;padding:1px 8px;font-variant-numeric:tabular-nums}
    .cgp-atk-r{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--c-dark-600,#21262d);font-size:12.5px}
    .cgp-atk-cl+.cgp-atk-r{border-top:0}
    .cgp-atk-i{min-width:0;flex:1 1 260px}
    .cgp-atk-m{color:var(--c-danger,#f85149);font-weight:600}
    .cgp-atk-i .sm{font-size:11.5px}
    .cgp-atk-bs{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
    .cgp-atk-s{color:var(--c-primary,#58a6ff);text-decoration:none;white-space:nowrap;padding:2px 6px;border-radius:4px}.cgp-atk-s:hover{background:rgba(88,166,255,.14)}.cgp-atk-s:focus-visible{outline:2px solid var(--c-primary,#58a6ff)}
    @media(max-width:1023px){.cgp-atk-s{display:inline-flex;align-items:center;min-height:36px;padding:0 12px;border:1px solid rgba(88,166,255,.35)}}
    .cgp-atk-b{text-decoration:none;white-space:nowrap;display:inline-flex!important;flex-direction:column;align-items:center;line-height:1.25}
    .cgp-atk-b small{font-size:10px;letter-spacing:0;text-transform:none;opacity:.9;font-variant-numeric:tabular-nums}
    .cgp-atk-b small.cgp-atk-miss{color:var(--c-danger,#f85149);opacity:1}
    .cgp-k{display:inline-block;min-width:20px;text-align:center;border:1px solid var(--c-dark-400,#484f58);border-bottom-width:2px;border-radius:4px;padding:0 5px;font:12px ui-monospace,monospace}
    /* ---- nativní vzhled hry (1.7.0): karty jako „Lodě na …“, okna jako „Svaz ACS“, tlačítka jako „Vše“ / „Další“ ---- */
    .cgp-spy,.cgp-plan,.cgp-box{background:var(--c-dark-800,#161b22);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;overflow:hidden}
    .cgp-spy,.cgp-plan{padding:0}
    .cgp-box{padding:10px 14px}
    .cgp-spy-bar,.cgp-plan-head{margin:0;padding:9px 14px;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-spy-tw{padding:0 8px 6px}
    .cgp-plan{padding-bottom:4px}
    .cgp-plan-row{padding:6px 14px}
    .cgp-chip,.cgp-btn,.cgp-pop button{border-radius:4px;background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);color:var(--c-dark-200,#c9d1d9);padding:3px 9px;font-size:12px;cursor:pointer}
    .cgp-chip:hover,.cgp-btn:hover,.cgp-pop button:hover{border-color:var(--c-dark-400,#484f58)}
    .cgp-chip.on{background:rgba(88,166,255,.2);border-color:rgba(88,166,255,.4);color:var(--c-primary,#58a6ff)}
    .cgp-btn.pri,.cgp-pop button.pri{background:rgba(63,185,80,.2);border-color:rgba(63,185,80,.3);color:var(--c-success,#3fb950);font-weight:600}
    .cgp-fact,.cgp-c{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px}
    .cgp-c.cgp-h,.cgp-c.cgp-ic{background:transparent;border-color:transparent;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--c-dark-400,#484f58);font-weight:600}
    .cgp-g{border:1px solid;border-radius:4px;padding:8px 12px;font-size:12.5px}
    .cgp-g.bad{border-color:rgba(248,81,73,.35);background:rgba(248,81,73,.1)}
    .cgp-g.warn{border-color:rgba(227,179,65,.35);background:rgba(227,179,65,.1)}
    .cgp-tgt{background:transparent;border:0;border-radius:0;padding:0;margin:16px 0 0}
    .cgp-tgt-h>b{font-size:12px;color:var(--c-dark-400,#484f58);text-transform:uppercase;letter-spacing:.06em;font-weight:600}
    .cgp-tgt .cgp-wt td{background:var(--c-dark-900,#0d1117);border-top:0;border-bottom:4px solid var(--c-dark-800,#161b22)}
    .cgp-tgt-me{border-radius:4px;border-color:var(--c-dark-600,#21262d);background:var(--c-dark-900,#0d1117)}
    .cgp-waves{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:8px 10px;margin:4px 0}
    .cgp-wbar select,.cgp-notes-q,.cgp-pop textarea,.cgp-pop select{background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);border-radius:6px;color:var(--c-dark-200,#c9d1d9);padding:5px 8px}
    .cgp-help>div{border-radius:8px;padding:0 16px 16px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
    .cgp-mh{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:0 -16px 14px;padding:12px 16px;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-mh b{font-size:13px;color:var(--c-primary,#58a6ff)}
    .cgp-mx{background:transparent!important;border:0!important;color:var(--c-dark-400,#484f58)!important;cursor:pointer;font-size:14px;padding:0 2px!important}
    .cgp-mx:hover{color:var(--c-dark-200,#c9d1d9)!important}
    .cgp-pop{border-color:var(--c-dark-500,#30363d);padding:0 12px 12px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
    .cgp-pop .cgp-mh{margin:0 -12px 10px;padding:10px 12px}
    .cgp-bar>a,.cgp-bar>button{border-radius:0;font-family:ui-monospace,monospace}
    .cgp-pill{border-radius:2px;font-family:ui-monospace,monospace;text-transform:uppercase;letter-spacing:.04em}
    .cgp-hl{box-shadow:0 0 0 2px rgba(248,81,73,.75)!important;background:rgba(248,81,73,.15)!important}
    /* tabulka špionáže se vejde bez posuvníku: písmo a ikonky rostou a klesají se šířkou (container query) */
    .cgp-spy-tw{container-type:inline-size}
    .cgp-spy-t{min-width:0;font-size:clamp(9.5px,1.65cqi,13px)}
    .cgp-spy-t th{font-size:clamp(8.5px,1.35cqi,11px);letter-spacing:clamp(0px,.08cqi,.06em)}
    .cgp-spy-t th,.cgp-spy-t td{padding:5px clamp(2px,.5cqi,5px)}
    .cgp-spy-t .cgp-wr{white-space:normal;min-width:9ch}
    .cgp-act a,.cgp-act button{min-width:0;padding:0 clamp(2px,.6cqi,6px);margin-left:clamp(1px,.3cqi,3px);font-size:clamp(9px,1.45cqi,12px);line-height:1.5}
    /* koš u zpráv hry: stejné tlačítko, jen je vidět a jde trefit */
    .notification-item form>button:has(>.bi-trash3),.spy-row .col-delete button:has(>.bi-trash3){color:#ff7b72!important;padding:4px 7px!important;border-radius:5px;background:rgba(248,81,73,.1)}
    .notification-item form>button:has(>.bi-trash3):hover,.spy-row .col-delete button:has(>.bi-trash3):hover{background:rgba(248,81,73,.28)}
    .cgp-act .cgp-del{color:#ff7b72}
    .cgp-arch-tx{margin:0 1px}
    /* špionáž v úzkém sloupci: řádek = karta, záhlaví = pruh řazení */
    @container (max-width:640px){
      .cgp-spy-t{display:block}
      .cgp-spy-t{font-size:14px}
      .cgp-spy-t>tr:first-child{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:8px 0}
      .cgp-spy-t>tr:first-child th{flex:none;padding:0;border:0;font-size:13px;letter-spacing:0;text-transform:none}
      .cgp-spy-t>tr:first-child th:not([aria-sort]){display:none}
      .cgp-spy-t .cgp-sort{min-height:40px;padding:0 13px;border-radius:99px;background:rgba(240,246,252,.07);font-size:13px}
      .cgp-spy-t .s .cgp-sort{background:rgba(227,179,65,.16)}
      .cgp-spy-t>tr:not(:first-child):not(.cgp-wrow){display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:0 6px;align-items:center;margin-bottom:8px;padding:10px;border-radius:10px;background:rgba(240,246,252,.045)}
      .cgp-spy-t>tr.top{box-shadow:inset 0 0 0 1px rgba(126,231,135,.4)}
      .cgp-spy-t>tr:not(.cgp-wrow)>td[data-k]{border:0;padding:0;text-align:left}
      .cgp-spy-t td[data-k=player]{grid-area:1/1/2/8;font-size:16px;font-weight:600;overflow-wrap:anywhere}
      .cgp-spy-t>tr:not(.cgp-wrow)>td[data-k=loot]{grid-area:1/8/2/12;text-align:right;font-size:19px}
      .cgp-spy-t>tr:not(.cgp-wrow)>td[data-k=ex]{grid-area:1/12/2/13;text-align:right}
      .cgp-spy-t td[data-k=coords]{grid-area:2/1/3/5}
      .cgp-spy-t td[data-k=coords] a{display:inline-flex;align-items:center;min-height:40px}
      .cgp-spy-t td[data-k=age]{grid-area:2/5/3/8;font-size:13px}
      .cgp-spy-t td[data-k=gone]{grid-area:2/8/3/13;font-size:13px}
      .cgp-spy-t td:is([data-k=debris],[data-k=fleet],[data-k=def],[data-k=lc]){grid-row:3;font-variant-numeric:tabular-nums}
      .cgp-spy-t td[data-k=debris]{grid-column:1/4}.cgp-spy-t td[data-k=fleet]{grid-column:4/7}.cgp-spy-t td[data-k=def]{grid-column:7/10}.cgp-spy-t td[data-k=lc]{grid-column:10/13}
      .cgp-spy-t td:is([data-k=age],[data-k=gone],[data-k=debris],[data-k=fleet],[data-k=def],[data-k=lc])::before{content:attr(data-l);display:block;color:#9aa4af;font-size:12px;font-weight:400}
      .cgp-spy-t>tr:not(.cgp-wrow)>td[data-k=act]{grid-area:4/1/5/13;display:flex;gap:6px;padding-top:10px}
      .cgp-spy-t td[data-k=act]>*{flex:1 1 auto;display:flex;align-items:center;justify-content:center;min-width:40px;min-height:44px;margin:0;padding:0 6px;border-color:transparent!important;border-radius:9px;background:#262d36;color:#e6edf3;font-size:16px}
      .cgp-spy-t td[data-k=act]>[data-m]{flex-grow:2;font-size:0}
      .cgp-spy-t td[data-k=act]>[data-m]::before{content:attr(data-m);font-size:13.5px;font-weight:600}
      .cgp-spy-t td[data-k=act]>[data-m=Kořist]{background:#4a3b12;color:#f2cc60}
      .cgp-spy-t td[data-k=act]>.cgp-del{background:rgba(248,81,73,.16)}
      .cgp-spy-t .cgp-wx{width:30px;min-height:44px}
      .cgp-spy-t .cgp-wrow,.cgp-spy-t .cgp-wrow>td{display:block;padding:0;border:0}
      .cgp-spy-t .cgp-wrow{margin:-4px 0 10px}
      .cgp-waves{overflow-x:auto}
      .cgp-waves .cgp-wt th,.cgp-waves .cgp-wt td{padding:3px 2px;vertical-align:middle}
      .cgp-waves .cgp-wt td.l{white-space:normal}
      .cgp-waves .cgp-wt a,.cgp-waves .cgp-wt button{display:inline-block;padding:9px 0}
    }
    @media(max-width:1023px){
      .cgp-arch-tx{display:none}
      .cgp-arch-tab{position:relative;padding-left:0!important;padding-right:0!important;font-size:15px!important}
      .cgp-arch-tab .cgp-arch-n{position:absolute;top:1px;right:1px;min-width:0;padding:0 3px;font-size:10px}
    }
    @media(max-width:640px){
      .cgp-spy-tw{padding:0 8px 2px}
      .cgp-spy-bar .cgp-chip{min-height:40px;padding:0 12px;font-size:13px}
      .cgp-badge{position:relative}
      .cgp-badge::after{content:"";position:absolute;inset:-11px -4px}
      .notification-item>div:first-child{flex-wrap:wrap;row-gap:2px}
      .notification-item>div:first-child>.flex-1{flex:1 0 calc(100% - 32px)}
      .notification-item>div:first-child>span.tabular-nums{flex:1 0 100%;font-size:12px}
      .notification-item>div:first-child>form{margin-left:auto}
      .cgp-arch-chip,.cgp-arch-act,.cgp-arch-x,.cgp-arch-tools input[type=search]{min-height:40px;min-width:40px;font-size:13px}
      .notification-item>div:first-child>button,.notification-item>div:first-child>form>button,.spy-row .col-delete button:has(>.bi-trash3){min-width:40px;min-height:40px;justify-content:center}
      .notification-item>div:first-child>button i,.notification-item>div:first-child>form>button i{font-size:16px}
      .cgp-recw{flex-wrap:wrap}
      main .cgp-btn{min-height:40px}
      .cgp-mx{min-width:40px;min-height:40px}
      .cgp-tadd::after{content:"";position:absolute;inset:-4px -8px -4px -2px}
      .cgp-sim-on~div .w-28{width:6rem}
      .cgp-recb{order:-1;flex:1 0 100%}
      .cgp-sim-on,.cgp-sim-sure{width:24px!important;height:24px!important}
      .cgp-sim-clr{min-width:44px;min-height:44px}
      .cgp-sim-row,.cgp-sim-f{width:100%}.cgp-sim-f>span{flex:0 0 48px}.cgp-sim-f>select{flex:1;min-width:0}.cgp-sim-row>button,.cgp-sim-f>select{min-height:40px}.cgp-sim-row>button{flex:1}
    }
    /* Plán planety (1.9.0): 📋 u planety a okno jako Todolist v OGLight */
    .cgp-tdl-host{position:relative}
    .cgp-tdl-ic{position:absolute;left:2px;top:4px;z-index:2;font-size:9.5px;line-height:13px;padding:0 3px;border-radius:3px;border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-800,#161b22);color:var(--c-dark-200,#c9d1d9);cursor:pointer;font-family:ui-monospace,monospace}
    .cgp-tdl-ic.need{border-color:rgba(248,81,73,.7)}
    .cgp-tdl-ic.wait{border-color:rgba(227,179,65,.7)}
    .cgp-tdl-ic.ok{border-color:rgba(63,185,80,.7);color:var(--c-success,#3fb950)}
    .cgp-tdl-ic:hover,.cgp-tdl-ic:focus-visible{border-color:var(--c-primary,#58a6ff)}
    .cgp-tdl>div{width:min(700px,calc(100vw - 32px));max-height:calc(100vh - 40px);overflow:auto}
    .cgp-tdl table{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}
    .cgp-tdl th,.cgp-tdl td{padding:5px 6px;text-align:right;border-bottom:1px solid var(--c-dark-600,#21262d);white-space:nowrap}
    .cgp-tdl th{font-size:10.5px;color:var(--c-dark-400,#484f58);text-transform:uppercase;letter-spacing:.06em;font-weight:600}
    .cgp-tdl .l{text-align:left;white-space:normal}
    .cgp-tdl a.cgp-btn{text-decoration:none;display:inline-block}
    .cgp-btn.tr{background:rgba(88,166,255,.15);border-color:rgba(88,166,255,.35);color:var(--c-primary,#58a6ff);font-weight:600}
    .cgp-tdl-lab{font-size:11px;color:var(--c-dark-400,#484f58);text-transform:uppercase;letter-spacing:.06em;font-weight:600;margin:14px 0 6px}
    .cgp-g.ok{border-color:rgba(63,185,80,.35);background:rgba(63,185,80,.1)}
    .cgp-tdl .cgp-g{margin-top:8px}
    /* Plán: karty budov jako na stránce Budovy (1.71.1) */
    .cgp-tdl.cgp-goal>div{width:min(860px,calc(100vw - 24px));border-radius:4px;font-variant-numeric:tabular-nums}
    .cgp-goal .cgp-mh{border:0;margin-bottom:0}
    .cgp-goal .cgp-mh>b{font:800 20.8px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:3.3px;text-transform:uppercase;color:var(--c-dark-100,#e6edf3)}
    .cgp-goal .cgp-mx{min-width:40px;min-height:40px}
    .cgp-goal-b{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
    .cgp-goal-pls{display:flex;flex-wrap:wrap;gap:8px}
    .cgp-goal-p{display:flex;min-height:46px;background:rgba(28,31,38,.6);border:1px solid rgba(48,54,61,.55);border-left:3px solid var(--c-dark-500,#30363d);border-radius:2px}
    .cgp-goal-p button{border:0;background:none;color:var(--c-dark-100,#e6edf3);font:inherit;cursor:pointer;padding:4px 12px 5px 10px;min-width:92px;text-align:left}
    .cgp-goal-p i{display:block;font-size:9.5px;line-height:15px;font-weight:700;letter-spacing:1px;font-style:normal;text-transform:uppercase;color:var(--c-dark-300,#8b949e)}
    .cgp-goal-p b{font-size:15px;line-height:20px}
    .cgp-goal-p button.ok b{color:#7ee787}
    .cgp-goal-p:hover{border-color:#484f58}
    .cgp-goal-p.on{border-left-color:var(--c-primary,#58a6ff);background:rgba(88,166,255,.1)}
    .cgp-goal-p button.rm{min-width:40px;padding:0;text-align:center;color:var(--c-dark-300,#8b949e)}
    .cgp-goal-p button.rm:hover{color:#ff7b72}
    .cgp-goal-cs{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:40px;padding:0 13px;font:700 11px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:1.1px;text-transform:uppercase;text-decoration:none;color:#f59e0b;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.45);border-radius:2px;cursor:pointer}
    .cgp-goal-cs:hover{background:rgba(245,158,11,.16)}
    .cgp-goal-cs.go{color:#7ee787;background:rgba(63,185,80,.1);border-color:rgba(63,185,80,.5)}
    .cgp-goal-cs.go:hover{background:rgba(63,185,80,.18)}
    .cgp-goal-lk{min-height:40px;min-width:40px;border:0;background:none;padding:0 8px;font:inherit;font-size:13px;color:var(--c-dark-300,#8b949e);cursor:pointer}
    .cgp-goal-lk:hover{color:var(--c-dark-100,#e6edf3)}
    .cgp-goal-now{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;min-height:40px}
    .cgp-goal-now b{font-weight:500;color:var(--c-dark-200,#c9d1d9)}
    .cgp-goal-now b.ok{font-weight:600;color:var(--c-success,#3fb950)}
    .cgp-goal-now small{display:block;font-size:12px}
    .cgp-goal-do{display:flex;flex-wrap:wrap;gap:8px}
    .cgp-goal-gr{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}
    .cgp-goal-k{position:relative;aspect-ratio:1}
    .cgp-goal-k>button:first-child{position:absolute;inset:0;width:100%;padding:0;overflow:hidden;font:inherit;border:2px solid var(--c-dark-500,#30363d);border-radius:4px;background:var(--c-dark-900,#0d1117);cursor:pointer;touch-action:manipulation}
    .cgp-goal-k .building-icon{position:absolute;inset:0;width:100%;height:100%;filter:brightness(.36) saturate(.7);transition:filter .15s}
    .cgp-goal-k>button:hover .building-icon{filter:brightness(.75)}
    .cgp-goal-k.on .building-icon{filter:none}
    .cgp-goal-k .nm{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);padding:5px 2px;font-size:11.2px;line-height:1.25;font-weight:600;color:var(--c-dark-200,#c9d1d9);background:rgba(28,33,40,.8)}
    .cgp-goal-k .lv{position:absolute;right:4px;bottom:4px;padding:1px 5px;border-radius:3px;font-size:12px;font-weight:700;white-space:nowrap;color:var(--c-dark-300,#8b949e);background:rgba(0,0,0,.95)}
    .cgp-goal-k.on>button:first-child{border-color:var(--c-warning,#e3b341)}
    .cgp-goal-k.on .lv{font-size:13px;color:var(--c-warning,#e3b341)}
    .cgp-goal-k.fly>button:first-child{border-color:var(--c-primary,#58a6ff)}
    .cgp-goal-k.ok>button:first-child{border-color:var(--c-success,#3fb950)}
    .cgp-goal-k.done>button:first-child{border-color:var(--c-dark-500,#30363d)}
    .cgp-goal-k.ok .lv,.cgp-goal-k.done .lv{color:#7ee787}
    .cgp-goal-k .dn,.cgp-goal-k .up{position:absolute;top:0;width:40px;height:40px;border:0;padding:0;background:none;font:700 16px/24px system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer;color:#fff;isolation:isolate;box-sizing:border-box}
    .cgp-goal-k .dn{left:0;padding:0 12px 8px 4px}
    .cgp-goal-k .up{right:0;padding:4px 4px 12px 12px}
    .cgp-goal-k .dn::before,.cgp-goal-k .up::before{content:"";position:absolute;inset:4px 12px 12px 4px;z-index:-1;border-radius:3px;background:rgba(0,0,0,.85)}
    .cgp-goal-k .dn:hover::before{background:#484f58}
    .cgp-goal-k .up::before{inset:4px 4px 12px 12px;background:#2f7d3b}
    .cgp-goal-k .up:hover::before{background:#3d9a4c}
    .cgp-goal-sec{margin-bottom:8px;padding-bottom:6px;font-size:12px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--c-dark-300,#8b949e);border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-goal .cgp-chip{min-height:32px;box-sizing:border-box}
    .cgp-goal-haul{display:grid;gap:8px;padding:10px;font-size:13px;border:1px solid var(--c-dark-500,#30363d);border-radius:2px}
    .cgp-goal-hr{display:grid;grid-template-columns:minmax(120px,220px) 1fr auto;gap:8px;align-items:center}
    .cgp-goal-hr small,.cgp-goal-xr small{display:block}
    .cgp-goal-hr select{min-width:0;width:100%}
    .cgp-goal-st{display:inline-flex;border:1px solid var(--c-dark-500,#30363d);border-radius:3px;overflow:hidden}
    .cgp-goal-st button{width:40px;min-height:40px;border:0;background:none;color:var(--c-dark-100,#e6edf3);font-size:17px;line-height:1;cursor:pointer}
    .cgp-goal-st button:hover{background:var(--c-dark-600,#21262d)}
    .cgp-goal-st input{width:72px;border:0;background:none;color:var(--c-warning,#e3b341);text-align:center;font:inherit;font-size:14px;font-weight:700;appearance:textfield;-moz-appearance:textfield}
    .cgp-goal-st input::-webkit-inner-spin-button{appearance:none;margin:0}
    .cgp-goal button:focus-visible,.cgp-goal input:focus-visible,.cgp-goal a:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:-2px}
    .cgp-goal-xr{display:grid;grid-template-columns:1fr auto minmax(110px,auto) auto;gap:10px;align-items:center;padding:5px 0;border-bottom:1px solid var(--c-dark-600,#21262d);font-size:13px}
    .cgp-goal-w{color:var(--c-dark-300,#8b949e)}
    .cgp-goal-w.ok{color:var(--c-success,#3fb950)}
    .cgp-goal-f{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;font-size:12px}
    .cgp-goal-u{position:sticky;bottom:0;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:8px 12px;font-size:13px;background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);border-radius:2px}
    .cgp-goal-u[hidden]{display:none}
    @media(max-width:640px){
      .cgp-goal .cgp-chip{min-height:42px;min-width:42px}
      .cgp-goal-xr .cgp-btn{min-width:42px;min-height:42px}
      .cgp-goal-gr{grid-template-columns:repeat(3,minmax(0,1fr))}
      .cgp-goal-k{aspect-ratio:1.15}
      .cgp-goal-k .nm{padding:3px 2px}
      .cgp-goal-now{flex-direction:column;align-items:stretch}
      .cgp-goal-do .cgp-goal-cs{flex:1 1 auto;min-height:44px}
      .cgp-goal-st input,.cgp-goal select{font-size:16px;min-height:40px}
      .cgp-goal-hr{grid-template-columns:1fr auto}
      .cgp-goal-hr>:first-child{grid-column:1/-1}
      .cgp-goal-xr{grid-template-columns:minmax(0,1fr) auto}
    }
    /* Do plánu na více planet (1.10.0) */
    .cgp-pa-wrap{display:inline-flex;gap:0;align-items:stretch}
    .cgp-dt{container-type:inline-size}
    .cgp-dt>.grid{grid-template:"i n" auto "b b" auto "a a" auto/56px minmax(0,1fr);gap:10px 12px}
    .cgp-dt>.grid>:nth-child(1){grid-area:i}.cgp-dt>.grid>:nth-child(2){grid-area:n}.cgp-dt>.grid>:nth-child(3){grid-area:a}.cgp-dt>.grid>#cgp-detail{grid-area:b}
    @container (min-width:600px){.cgp-dt>.grid{grid-template:"i n a" auto "i b a" 1fr/112px minmax(0,1fr) 230px;gap:4px 20px;align-items:start}}
    .cgp-dt>.grid>:nth-child(2)>:nth-child(n+2),.cgp-dt:not(.cgp-dt-o)>:is(#detail-description,#detail-more-info),.cgp-dt-s .bring-missing-btn{display:none}
    .cgp-dt-h{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:8px;margin-bottom:8px;font-size:15px;font-weight:600;line-height:1.35}.cgp-dt-h:not([class*=" "]){color:var(--c-dark-300,#8b949e)}
    .cgp-dt-h small{font-size:13px;font-weight:400;color:var(--c-dark-300,#8b949e);white-space:nowrap}
    .cgp-dt-r{display:grid;grid-template-columns:18px minmax(0,1fr) 62px 98px;gap:10px;align-items:center;height:26px;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .cgp-dt-r .resource-icon{width:18px;height:18px}.cgp-dt-r>:nth-child(n+3){text-align:right}.cgp-dt-r b{font-weight:600;color:var(--c-dark-100,#e6edf3)}.cgp-dt-r>:last-child,.cgp-dt-i{color:var(--c-dark-300,#8b949e)}
    .cgp-dt-b{height:3px;border-radius:2px;background:var(--c-dark-600,#21262d);overflow:hidden}.cgp-dt-b i{display:block;height:100%;border-radius:2px;background:var(--c-dark-300,#8b949e)}
    .cgp-dt-r.no>:last-child{color:var(--c-warning,#e3b341)}.cgp-dt-r.no i{background:var(--c-warning,#e3b341)}
    .cgp-dt-i{margin-top:6px;font-size:13px;line-height:1.5}.cgp-dt-i>span{white-space:nowrap}.cgp-dt-i>span+span::before{content:" · ";white-space:normal}
    .cgp-dt #cgp-dt-a{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.cgp-dt #cgp-dt-a>span{display:flex;flex:1 1 auto}.cgp-dt #cgp-dt-a>span:empty{display:none}
    .cgp-dt #cgp-dt-a .cgp-btn{display:flex;align-items:center;justify-content:center;min-height:36px;background:none;font-size:13px;white-space:nowrap;text-decoration:none}.cgp-dt #cgp-dt-a .cgp-btn:hover{border-color:var(--c-primary,#58a6ff)}
    .cgp-dt #cgp-dt-a .cgp-pa-wrap{display:flex;flex:1}.cgp-dt #cgp-dt-a>span:first-child>.cgp-btn,.cgp-dt #cgp-dt-a .cgp-btn:first-child{flex:1}.cgp-dt #cgp-dt-a .cgp-btn+.cgp-btn{min-width:36px}
    #cgp-dt-m{margin-top:6px}#cgp-dt-m summary{display:inline-block;padding:8px 0;font-size:13px;color:var(--c-dark-300,#8b949e);cursor:pointer}#cgp-dt-m summary:hover{color:var(--c-dark-100,#e6edf3)}#cgp-dt-m summary::before{content:"▸ "}#cgp-dt-m[open] summary::before{content:"▾ "}#cgp-dt-m .cgp-c:is(.cgp-cost,.cgp-sum,.cgp-ok){color:inherit}#cgp-dt-m .cgp-c:is(.cgp-h,.cgp-ic){color:var(--c-dark-300,#8b949e)}#cgp-dt-m .cgp-c:not(.cgp-h,.cgp-ic),#cgp-dt-m .cgp-fact{background:none;border-color:transparent}#cgp-dt-m .cgp-fact{padding:0;margin-right:10px}
    @media(max-width:640px){.cgp-dt #cgp-dt-a .cgp-btn{min-height:44px}.cgp-dt #cgp-dt-a .cgp-btn+.cgp-btn{min-width:44px}#cgp-dt-m summary{padding:12px 0}}
    .cgp-pa-wrap>.cgp-btn:first-child{border-top-right-radius:0;border-bottom-right-radius:0}
    .cgp-pa-wrap>.cgp-btn+.cgp-btn{border-top-left-radius:0;border-bottom-left-radius:0;border-left:0;padding:3px 7px}
    .cgp-pop.cgp-pa{width:min(380px,calc(100vw - 16px))}
    .cgp-pa-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
    .cgp-pa-list{max-height:280px;overflow:auto;display:grid;gap:1px;margin:0 -4px 8px;padding:0 4px}
    .cgp-pa-row{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;font-size:12px;padding:3px 4px;border-radius:3px;cursor:pointer}
    .cgp-pa-row:hover{background:rgba(255,255,255,.04)}
    .cgp-pa-row.off{opacity:.5;cursor:default}
    .cgp-pa-row small{color:var(--c-dark-400,#484f58);font-variant-numeric:tabular-nums}
    .cgp-pa-sum{font-size:12px;color:var(--c-dark-300,#8b949e);margin-bottom:8px;font-variant-numeric:tabular-nums}
    /* Odpočet vlny u tlačítka Odeslat (1.12.0); jen barvy, které hra už používá, bez záře a blikání */
    .cgp-wt{padding:10px 12px;border-top:1px solid var(--c-dark-600,#21262d);font-size:12px}
    .cgp-wt-track{position:relative;height:92px;background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;overflow:hidden}
    .cgp-wt-axis{position:absolute;left:0;right:0;bottom:0;height:18px;border-top:1px solid var(--c-dark-600,#21262d)}
    .cgp-wt-tick{position:absolute;bottom:2px;transform:translateX(-50%);font-size:10px;color:var(--c-dark-400,#484f58);font-variant-numeric:tabular-nums}
    .cgp-wt-zone{position:absolute;top:0;bottom:18px;background:rgba(63,185,80,.12);border-left:1px dashed rgba(63,185,80,.55);border-right:1px dashed rgba(63,185,80,.55)}
    .cgp-wt-zone i{position:absolute;bottom:3px;left:4px;font-style:normal;font-size:10px;color:#7ee787;white-space:nowrap}
    .cgp-wt-wv{position:absolute;top:6px;bottom:18px;width:2px}
    .cgp-wt-wv b{position:absolute;top:0;left:5px;white-space:nowrap;font-size:11px;font-weight:600;color:var(--c-dark-100,#e6edf3)}
    .cgp-wt-wv small{position:absolute;top:14px;left:5px;white-space:nowrap;font-size:10px;color:var(--c-dark-300,#8b949e)}
    .cgp-wt-wv.lo b{top:32px}.cgp-wt-wv.lo small{top:46px}
    .cgp-wt-wv.r b,.cgp-wt-wv.r small{left:auto;right:5px}
    .cgp-wt-wv.ni{background:#f85149}.cgp-wt-wv.sb{background:#e3b341}.cgp-wt-wv.re{background:#7ee787}
    .cgp-wt-me{position:absolute;top:0;bottom:18px;width:0;border-left:2px solid var(--c-primary,#58a6ff)}
    .cgp-wt-me b{position:absolute;bottom:2px;left:4px;white-space:nowrap;font-size:11px;color:var(--c-primary,#58a6ff);font-variant-numeric:tabular-nums}
    .cgp-wt-me.r b{left:auto;right:4px}
    .cgp-wt-me.in{border-color:#7ee787}.cgp-wt-me.in b{color:#7ee787}
    .cgp-wt-me.late{border-color:#f85149}.cgp-wt-me.late b{color:#f85149}
    .cgp-wt-edge{position:absolute;left:6px;bottom:22px;font-size:11px;color:var(--c-primary,#58a6ff)}
    .cgp-wt-edge.r{left:auto;right:6px}
    .cgp-wt-tab{width:100%;border-collapse:collapse;margin-top:8px}
    .cgp-wt-tab th{color:var(--c-dark-400,#484f58);font-weight:600;text-align:left;padding:3px 6px;border-bottom:1px solid var(--c-dark-600,#21262d)}
    .cgp-wt-tab td{padding:4px 6px;text-align:left;border-bottom:1px solid var(--c-dark-600,#21262d);font-variant-numeric:tabular-nums}
    .cgp-wt-tab tr.me td{color:var(--c-primary,#58a6ff)}
    .cgp-wt-tab tr.me.in td{color:#7ee787}
    .cgp-wt-k{display:inline-block;font-size:11px;font-weight:600;border-radius:3px;padding:0 6px;border:1px solid}
    .cgp-wt-k.ni{color:#f85149;border-color:rgba(248,81,73,.35)}.cgp-wt-k.sb{color:#e3b341;border-color:rgba(227,179,65,.35)}.cgp-wt-k.re{color:#7ee787;border-color:rgba(63,185,80,.3)}
    .cgp-wt-ctl{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:10px;color:var(--c-dark-300,#8b949e)}
    .cgp-wt-rule{margin-right:6px}.cgp-wt-rule b{color:var(--c-dark-200,#c9d1d9);font-weight:600}
    .cgp-wt-ctl button{background:transparent;color:var(--c-dark-300,#8b949e);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 8px;font:600 12px inherit;font-family:inherit;cursor:pointer}
    .cgp-wt-ctl button[aria-pressed="true"]{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-wt-ctl button.mute{opacity:.45}
    .cgp-wt-man{width:84px;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 6px;font:12px inherit;font-family:inherit;font-variant-numeric:tabular-nums}
    .cgp-wt-man.on{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}.cgp-wt-man.err{border-color:#f85149}
    .cgp-wt-l2{margin-left:auto;font-variant-numeric:tabular-nums}
    #btn-send.cgp-wt-on{position:relative;overflow:hidden;min-width:230px}
    #btn-send.cgp-wt-on > *{position:relative}
    #btn-send .cgp-wt-fill{position:absolute;inset:0 auto 0 0;width:0;background:rgba(227,179,65,.18);pointer-events:none}
    #btn-send .cgp-wt-t{font-variant-numeric:tabular-nums;margin-left:4px}
    #btn-send.cgp-wt-wait{background:transparent;border-color:var(--c-dark-500,#30363d);color:var(--c-dark-300,#8b949e)}
    #btn-send.cgp-wt-ready{background:rgba(227,179,65,.08);border-color:rgba(227,179,65,.4);color:#e3b341}
    #btn-send.cgp-wt-now{background:rgba(63,185,80,.38);border-color:rgba(63,185,80,.6);color:#7ee787}
    #btn-send.cgp-wt-late{background:rgba(248,81,73,.08);border-color:rgba(248,81,73,.35);color:#f85149}
    /* Vlastní rozvržení Flotily (mřížka bloků hry, režim úprav) */
    .cgp-lay{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:8px}
    .cgp-lay>.cgp-lay-w{grid-column:1/-1}
    .cgp-lay>*{min-width:0;margin-top:0!important}
    .cgp-lay:not(.cgp-lay-edit)>.cgp-lay-off,.cgp-lay:not(.cgp-lay-edit)>.cgp-lay-ghost{display:none!important}
    .cgp-lay-edit>*{outline:1px dashed rgba(210,168,255,.55);outline-offset:3px}
    .cgp-lay-edit>.hidden,.cgp-lay-edit>[hidden]{display:block!important}
    .cgp-lay-edit>.cgp-lay-ghost>:not(.cgp-lay-bar),.cgp-lay-edit>.cgp-lay-off>:not(.cgp-lay-bar){opacity:.35}
    .cgp-lay-edit>.cgp-lay-ghost>:not(.cgp-lay-bar){display:none!important}.cgp-lay-edit>.cgp-lay-ghost{font-size:0!important}
    @media (max-width:1023px){.cgp-lay{grid-template-columns:1fr}}
    .cgp-lay-edit>*{flex-wrap:wrap}
    .cgp-lay-edit>.cgp-lay-drag{opacity:.75;outline:2px solid rgba(210,168,255,.9)}
    .cgp-lay-gate{margin:0!important;padding:0!important;border:0!important;height:0!important;min-height:0!important;overflow:hidden!important}
    .cgp-lay-tools{float:right;margin-left:auto;display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
    .cgp-lay-tools button,.cgp-lay-bar button{background:var(--c-dark-900,#0d1117);color:var(--c-dark-300,#8b949e);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 8px;font:600 12px inherit;font-family:inherit;text-transform:none;letter-spacing:0;cursor:pointer}
    .cgp-lay-tools button[aria-pressed="true"]{background:rgba(210,168,255,.15);border-color:rgba(210,168,255,.55);color:#d2a8ff}
    .cgp-lay-tools button:focus-visible,.cgp-lay-bar button:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:1px}
    .cgp-lay-bar{width:100%;flex:none;grid-column:1/-1;box-sizing:border-box;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 6px;font-size:12px;color:#d2a8ff}
    .cgp-lay-bar>b{flex:1;font-weight:600}
    .cgp-lay-bar .cgp-lay-grip{width:26px;height:24px;padding:0;display:grid;place-items:center;font-size:15px;color:#d2a8ff;border-color:rgba(210,168,255,.5);cursor:grab;touch-action:none}
    .cgp-lay-note{display:none;color:var(--c-dark-300,#8b949e);font-weight:400}
    .cgp-lay-ghost>.cgp-lay-bar>.cgp-lay-note{display:inline}
    /* Simulátor (1.15.0): zapnuté „Bojové“ a běžící hledač */
    /* Statistiky (1.11.0) */
    .cgp-stc{box-sizing:border-box;container-type:inline-size;flex:none;width:calc(100% - 12px);margin:6px;padding:8px;background:var(--c-dark-800,#161b22);border:1px solid var(--c-dark-500,#30363d);border-radius:6px;cursor:pointer}
    .cgp-stc:hover{border-color:var(--c-dark-400,#484f58)}
    .cgp-stc button{padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}.cgp-stc button:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:2px;border-radius:3px}
    .cgp-stc .cgp-stc-o{position:relative;display:block;width:100%;text-align:left}
    .cgp-stc-t{white-space:nowrap;color:var(--c-dark-300,#8b949e);font-size:12px;line-height:18px}
    .cgp-stc-n{font-size:22px;line-height:28px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}.cgp-stc-n.cgp-pos{color:#3fd068}.cgp-stc-n.cgp-neg{color:#ff7b72}.cgp-stc-n small{position:absolute;top:0;right:0;font-size:12px;line-height:18px;font-weight:400;color:var(--c-dark-300,#8b949e)}
    .cgp-stc-w{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin:6px 0 8px}
    .cgp-stc-w span{position:relative;display:block;height:30px}.cgp-stc-w i{position:absolute;left:0;right:0;border-radius:2px;background:var(--c-dark-500,#30363d)}
    .cgp-stc-w button:hover i{background:var(--c-dark-300,#8b949e)}.cgp-stc-w .neg i{background:#8c4843}.cgp-stc-w .on i{background:#3fd068}.cgp-stc-w .on.neg i{background:#ff7b72}
    .cgp-stc-w small{display:block;margin-top:2px;font-size:11px;line-height:14px;text-align:center;color:var(--c-dark-300,#8b949e)}.cgp-stc-w .on small{color:var(--c-dark-100,#e6edf3);font-weight:600}
    .cgp-stc-g{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 4px}
    .cgp-stc-g>span{font-size:12.5px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
    .cgp-stc-g small{display:block;font-size:11px;font-weight:400;line-height:14px;color:var(--c-dark-300,#8b949e)}
    @container (max-width:200px){.cgp-stc-g{column-gap:2px}.cgp-stc-g>span{font-size:11px;letter-spacing:-.5px}.cgp-stc-g small{font-size:10.5px}} /* malý notebook: menu má 159 px */
    .cgp-st-m{color:var(--c-dark-200,#c9d1d9)}.cgp-st-c{color:#79c0ff}.cgp-st-d{color:#56d364}.cgp-st-dm{color:#bc8cff}
    .cgp-st-bar{position:relative;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:16px}
    .cgp-st-pic{margin-left:auto;min-height:34px;padding:0 13px;font-size:13px}
    .cgp-st-seg{display:flex;gap:4px}.cgp-st-seg .cgp-chip{min-height:36px;padding:0 13px}
    .cgp-st-cnt,.cgp-st-nav{display:flex;align-items:center;border:1px solid var(--c-dark-500,#30363d);border-radius:6px;background:var(--c-dark-700,#1c2128);color:var(--c-dark-200,#c9d1d9);font-size:13px}
    .cgp-st-cnt.on{border-color:rgba(88,166,255,.5);background:rgba(88,166,255,.2)}
    .cgp-st-cnt button,.cgp-st-nav>button{min-width:34px;min-height:34px;border:0;border-radius:5px;background:none;color:inherit;font-size:16px;cursor:pointer}
    .cgp-st-cnt button:hover,.cgp-st-nav>button:hover:not(:disabled){background:rgba(255,255,255,.08)}.cgp-st-nav>button:disabled{opacity:.3;cursor:default}
    .cgp-st-cnt input{width:42px;height:28px;box-sizing:border-box;margin-right:6px;padding:0;text-align:center;border:1px solid var(--c-dark-500,#30363d);border-radius:5px;background:var(--c-dark-900,#0d1117);color:inherit;font-weight:600;font-size:14px;appearance:textfield;-moz-appearance:textfield}
    .cgp-st-cnt input::-webkit-inner-spin-button{display:none}
    .cgp-st-nav{position:relative;margin-left:auto}.cgp-st-nav .cgp-st-when{padding:0 10px;font-size:13px;font-variant-numeric:tabular-nums;color:#a5d6ff}.cgp-st-when::before{content:"📅";margin-right:7px}.cgp-st-when[aria-expanded=true]{background:#264f7d!important}
    .cgp-stm button:focus-visible,.cgp-stm input:focus-visible,.cgp-st-note summary:focus-visible{outline:2px solid #58a6ff;outline-offset:1px}
    #cgp-stcal{position:absolute;z-index:5;top:calc(100% + 6px);right:0;width:296px;box-sizing:border-box;padding:10px;border:1px solid #39424d;border-radius:8px;background:#0d1117;box-shadow:0 12px 32px rgba(0,0,0,.6);font-size:13px;color:#e6edf3}#cgp-stcal[hidden]{display:none}
    #cgp-stcal .cgp-rebg button{min-height:36px}#cgp-stcal .cgp-rebg .cgp-pos{color:#56d364}#cgp-stcal .cgp-rebg .cgp-neg{color:#ff7b72}
    .cgp-stm .cgp-pos{color:#3fd068}.cgp-stm .cgp-neg{color:#ff7b72}
    .cgp-st-main{display:grid;grid-template-columns:minmax(0,1fr) 216px minmax(0,1fr);gap:26px;align-items:start}
    .cgp-stm h3{display:flex;align-items:baseline;gap:8px;margin:0 0 6px;font-size:15px;font-weight:600;color:var(--c-dark-100,#e6edf3)}.cgp-stm h3 b{margin-left:auto;font-variant-numeric:tabular-nums}
    .cgp-stm .cgp-st-row{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(24px,1fr) 66px 58px 10px;gap:8px;align-items:center;width:100%;min-height:36px;padding:0;border:0;border-top:1px solid var(--c-dark-600,#21262d);background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer;font-variant-numeric:tabular-nums}
    .cgp-st-row::after{content:"›";color:var(--c-dark-300,#8b949e)}.cgp-st-row[aria-expanded=true]::after{content:"⌄"}.cgp-st-row:hover{background:rgba(255,255,255,.04)!important}
    .cgp-st-row .n{display:flex;align-items:center;gap:8px}.cgp-st-row .b i{display:block;height:11px;border-radius:3px}.cgp-st-row>b{text-align:right}
    .cgp-stm .cgp-st-ch{min-width:58px;text-align:right;font-size:12px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}.cgp-stm h3 .cgp-st-ch{margin-right:18px}
    .cgp-st-det{display:grid;gap:3px;padding:4px 18px 12px 17px;font-size:13px;color:var(--c-dark-300,#8b949e);font-variant-numeric:tabular-nums}.cgp-st-det>div:not([class]){display:flex;justify-content:space-between;gap:12px}.cgp-st-det b{color:var(--c-dark-200,#c9d1d9);font-weight:600}
    .cgp-st-avg{display:flex;justify-content:space-between;padding:8px 84px 0 0;border-top:1px solid var(--c-dark-600,#21262d);font-size:14px;color:var(--c-dark-300,#8b949e);font-variant-numeric:tabular-nums}
    .cgp-st-donut{width:210px;height:210px;border-radius:50%;margin:4px auto;display:grid;place-items:center}
    .cgp-st-donut>div{width:184px;height:184px;border-radius:50%;background:var(--c-dark-800,#161b22);display:grid;place-content:center;justify-items:center;text-align:center;gap:2px}.cgp-st-donut b{font-size:29px;line-height:1.15;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.cgp-st-donut small{font-size:12px;max-width:140px}.cgp-st-donut small:not(.cgp-st-ch){color:var(--c-dark-300,#8b949e)}.cgp-stm .cgp-st-donut .cgp-st-ch{text-align:center}
    .cgp-st-flow{display:grid;gap:3px;margin-top:18px}.cgp-st-flow button{display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;min-width:0;padding:0;border:0;border-radius:3px;background:none;cursor:pointer}.cgp-st-flow button:hover{background:rgba(88,166,255,.1)}.cgp-st-flow button.in{background:rgba(88,166,255,.16)}.cgp-st-flow button.dr{background:rgba(88,166,255,.34)}
    .cgp-st-flow span{display:flex;flex-direction:column;padding:0 12%}.cgp-st-flow .u{justify-content:flex-end;gap:1px;border-bottom:1px solid #46556b;box-sizing:border-box;transform-origin:bottom}.cgp-st-flow .d{padding-top:1px;transform-origin:top}.cgp-st-flow i{display:block;flex-shrink:1;min-height:1px}.cgp-st-flow .u i:first-child{border-radius:3px 3px 0 0}.cgp-st-flow .d i{border-radius:0 0 3px 3px}
    .cgp-st-lg{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0 0 6px;font-size:12px;color:var(--c-dark-300,#8b949e)}.cgp-st-lg>span{display:flex;align-items:center;gap:7px}
    .cgp-st-lb{display:grid;gap:3px;height:82px;margin:4px 0 8px}
    .cgp-st-lb button{display:grid;grid-template-rows:40px 40px;min-width:0;padding:0;border:0;border-radius:2px;background:linear-gradient(#30363d,#30363d) 0 50%/100% 1px no-repeat;cursor:pointer}
    .cgp-st-lb i{display:block;border-radius:2px 2px 0 0;background:#3fb950;align-self:end;transform-origin:bottom}
    .cgp-st-lb i.neg{border-radius:0 0 2px 2px;background:#ff7b72;align-self:start;transform-origin:top}
    .cgp-st-lb button:hover,.cgp-st-lb button.in{background-color:rgba(88,166,255,.14)}
    .cgp-st-lb button.dr{background-color:rgba(88,166,255,.32)}
    .cgp-st-flow,.cgp-st-lb{touch-action:pan-y;user-select:none;-webkit-user-select:none}
    .cgp-st-days{display:grid;gap:3px;height:18px;font-size:11px;color:var(--c-dark-300,#8b949e);margin:2px 0 6px}.cgp-st-days span{display:flex;justify-content:center;min-width:0;white-space:nowrap}.cgp-st-days span:last-child{justify-content:flex-end}
    .cgp-st-tri{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 24px;margin-top:12px;padding-top:16px;border-top:1px solid var(--c-dark-600,#21262d)}.cgp-st-tri table+table{margin-top:14px}.cgp-st-tri small{display:block;font-size:11.5px}.cgp-st-tri>section>div{font-size:12.5px}.cgp-st-tri .cgp-lost{white-space:normal}.cgp-st-tri .cgp-lost>*{white-space:nowrap}
    .cgp-st-note{margin-top:16px;font-size:12px;color:var(--c-dark-300,#8b949e)}.cgp-st-note summary{cursor:pointer;min-height:28px}.cgp-st-note p{margin:4px 0 0;max-width:90ch;line-height:1.5}
    .cgp-st-leg{display:grid;grid-template-columns:auto 1fr auto auto;gap:3px 8px;font-size:12px;align-items:center;margin-top:6px}
    .cgp-st-sw{width:9px;height:9px;border-radius:2px;flex:none}
    .cgp-tdl tr.cgp-st-tot td{font-weight:700;border-top:1px solid var(--c-dark-500,#30363d)}
    .cgp-st-acs{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}.cgp-st-acs a{text-decoration:none}
    .cgp-spl-l{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border:1px solid transparent;border-radius:5px;color:#8b949e;font-size:.7rem;white-space:nowrap;flex-shrink:0;text-decoration:none}.cgp-spl-l:hover,.cgp-spl-l.acs{color:#d2a8ff;border-color:rgba(163,113,247,.45)}.cgp-spl-l.acs{background:rgba(163,113,247,.15)}.cgp-spl-l:focus-visible{outline:2px solid #58a6ff;outline-offset:1px}
    @media(max-width:640px){.cgp-spl-l{min-height:32px}.cgp-spl-l span{display:none}}
    .cgp-spl-n{display:flex;gap:6px;align-items:center}.cgp-spl-n .cs-input{height:2rem;min-width:0}.cgp-spl-n button{min-width:32px;height:32px;color:#8b949e;font-size:16px}.cgp-spl-n button:hover{color:#f85149}
    .cgp-spl-p .cs-input{height:2rem;padding:0 4px;text-align:right;min-width:56px}.cgp-spl-a{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:8px}
    .cgp-st-ships{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:4px;margin-top:4px}
    .cgp-st-ships>span{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:3px 6px;font-size:11px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 6px}
    /* okno Statistiky (1.13.0, Váhy 1.68.0) */
    .cgp-stm>div{width:min(1120px,calc(100vw - 32px))}
    .cgp-stm table{font-size:13px}
    .cgp-stm th,.cgp-stm td{padding:6px 0 6px 8px}.cgp-stm th:first-child,.cgp-stm td:first-child{padding-left:0}
    .cgp-stm th{font-size:11.5px;text-transform:none;letter-spacing:0;color:var(--c-dark-300,#8b949e);white-space:normal}
    .cgp-stm .cgp-st-ships{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
    @media (max-width:1000px){.cgp-st-main{grid-template-columns:repeat(2,minmax(0,1fr))}.cgp-st-donut{grid-column:1/-1;grid-row:1}.cgp-st-tri{grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 24px}}
    @media (max-width:640px){.cgp-stm>div{width:100%;max-width:none;height:100dvh;max-height:none;border-radius:0}.cgp-st-main,.cgp-st-tri{grid-template-columns:minmax(0,1fr);gap:18px}.cgp-stm .cgp-st-row{min-height:44px;grid-template-columns:minmax(0,2.4fr) minmax(24px,1fr) 66px 58px 10px}.cgp-stm td{padding-top:9px;padding-bottom:9px}
      .cgp-stm .cgp-st-pic{min-height:40px}.cgp-st-seg{flex:1}.cgp-st-seg .cgp-chip{flex:1;padding:0 4px;min-height:40px}.cgp-st-cnt button{min-width:30px;min-height:40px}.cgp-st-cnt input{width:34px}.cgp-st-nav{flex:1 0 100%;justify-content:space-between}.cgp-st-nav>button{min-width:44px;min-height:42px}.cgp-st-nav .cgp-st-when{flex:1}
      #cgp-stcal{left:0;right:0;width:auto}#cgp-stcal .cgp-rebg button{min-height:42px}#cgp-stcal .cgp-rebh button{width:44px;min-height:42px}.cgp-st-flow,.cgp-st-lb,.cgp-st-days{gap:1px}.cgp-st-note summary{min-height:40px}}
    /* Animace A · klidné přechody (1.14.0): pohyb jen jako odpověď na akci nebo změnu dat, 0,15–0,5 s.
       Vypnuté animace ve Windows (prefers-reduced-motion) je vypnou i tady. */
    @media (prefers-reduced-motion:no-preference){
      .cgp-help{animation:cgp-fade .18s ease-out both}
      .cgp-help>div{animation:cgp-in .18s ease-out both}
      .cgp-pop{animation:cgp-in .15s ease-out both}
      .cgp-st-first .cgp-st-flow span{animation:cgp-grow .45s cubic-bezier(.2,.8,.2,1) both}
      .cgp-st-first .cgp-st-lb i{animation:cgp-grow .45s cubic-bezier(.2,.8,.2,1) both}
      .cgp-st-first .cgp-st-donut{animation:cgp-fade .4s ease-out both}
      .cgp-set-tg{transition:background-color .15s,border-color .15s}
      .cgp-chip{transition:background-color .15s,border-color .15s,color .15s}
      #btn-send.cgp-wt-on{transition:background-color .2s,border-color .2s,color .2s}
      #btn-send .cgp-wt-fill{transition:width .2s linear}
      tr.cgp-wrow,tr.cgp-wtot{animation:cgp-fade .2s ease-out both}
      .cgp-guard .cgp-g{animation:cgp-in .2s ease-out both}
      .cgp-flash{animation:cgp-flash .6s ease-out}
    }
    @keyframes cgp-fade{from{opacity:0}to{opacity:1}}
    @keyframes cgp-in{from{opacity:0;transform:scale(.98)}to{opacity:1;transform:none}}
    @keyframes cgp-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
    @keyframes cgp-flash{0%{background-color:rgba(88,166,255,.32)}}
    /* Pohyb všude (1.65.0). html[data-cgpm] = full | eco | off; pohyb prvků hry dělá Web Animations API, tady jsou jen vlastní prvky. */
    html[data-cgpm="off"] body [class*="cgp-"],html[data-cgpm="off"] body [class*="cgp-"] *,html[data-cgpm="off"] body [class*="cgp-"]::before,html[data-cgpm="off"] body [class*="cgp-"]::after{animation:none!important;transition:none!important}
    .cgp-fx{position:fixed!important;left:0;top:0;margin:0!important;z-index:100001;pointer-events:none;will-change:transform}
    .cgp-ping{width:40px;height:40px;border-radius:50%;box-shadow:inset 0 0 0 2px currentColor}
    .cgp-cu{width:8px;height:8px;border-radius:50%;opacity:0}
    .cgp-cr,.cgp-cb{opacity:0}
    .cgp-cr{width:34px;height:34px}
    .cgp-cr::before{content:'';position:absolute;inset:0;border-radius:50%;border:2px solid transparent;border-top-color:#58a6ff;border-bottom-color:#58a6ff}
    html[data-cgpm="full"] .cgp-cr.on::before{animation:cgp-spin 2.4s linear infinite}
    .cgp-cr.on,.cgp-cb.on{opacity:1}
    .cgp-cb{transition:transform .16s ease-out,width .16s ease-out,height .16s ease-out,opacity .12s}
    .cgp-cb b{position:absolute;width:10px;height:10px;border:2px solid #58a6ff}
    .cgp-cb b:nth-child(1){left:0;top:0;border-right:0;border-bottom:0}
    .cgp-cb b:nth-child(2){right:0;top:0;border-left:0;border-bottom:0}
    .cgp-cb b:nth-child(3){left:0;bottom:0;border-right:0;border-top:0}
    .cgp-cb b:nth-child(4){right:0;bottom:0;border-left:0;border-top:0}
    .cgp-back a{color:var(--c-primary,#58a6ff);text-decoration:underline}
    .cgp-hello{margin:0 0 12px}
    .cgp-hello span{flex:1 1 100%;text-wrap:pretty}
    .cgp-met{position:fixed;left:0;top:0;width:130px;height:2px;z-index:-1;pointer-events:none;opacity:0;transform-origin:0 0;border-radius:2px;background:linear-gradient(90deg,transparent,#a5d6ff)}
    .cgp-gl{border-radius:6px;transform-origin:0 0;background:currentColor;opacity:.22}
    .cgp-ld{position:fixed;left:0;top:0;width:100%;height:2px;z-index:100001;pointer-events:none;transform-origin:0 0;background:var(--c-primary,#58a6ff);box-shadow:0 0 10px var(--c-primary,#58a6ff)}
    main.cgp-lv{opacity:.55;transition:opacity .3s .1s}
    .cgp-rb{position:relative}
    .cgp-plus{position:absolute;right:4px;top:50%;margin-top:-10px;padding:0 6px;border-radius:999px;background:#0d1117;border:1px solid currentColor;font:600 12px/18px ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;opacity:0;pointer-events:none;z-index:2}
    .cgp-al{position:fixed;inset:0;z-index:9998;pointer-events:none;opacity:var(--a,.3);transition:opacity 1s linear}
    .cgp-al::before{content:'';position:absolute;inset:0;box-shadow:inset 0 0 min(70px,8vw) min(6px,.6vw) rgba(248,81,73,.75),inset 0 0 0 2px rgba(248,81,73,.9)}
    .cgp-al[hidden]{display:none}
    aside a.cgp-hot{position:relative}
    aside a.cgp-hot::after{content:'';position:absolute;inset:0;border:1px solid #f85149;pointer-events:none}
    .cgp-skyb{position:relative;display:flex;align-items:center;justify-content:center;flex:none;width:40px;border-right:1px solid var(--c-dark-500,#30363d);color:inherit;cursor:pointer}
    .cgp-skyb:hover,.cgp-skyb[aria-expanded="true"]{color:var(--c-primary,#58a6ff)}
    .cgp-skyb:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:-2px}
    @media (min-width:1024px){.cgp-skyb{width:52px}}
    @media (max-width:639px){#fleet-bar .cgp-skyb+button>:last-child{align-self:flex-start}#fleet-bar .cgp-skyb+button .cgp-cargo{margin-right:-90px;font-size:11px}} /* čas nahoře vedle misí, suroviny pod ním přes celou šířku */
    .cgp-skyb-0{opacity:.5}.cgp-skyb-0:hover,.cgp-skyb-0[aria-expanded="true"]{opacity:1}
    .cgp-sky-n{display:none;font-weight:400;font-size:12.5px;color:var(--c-dark-300,#8b949e);white-space:nowrap}@media(min-width:1280px){.cgp-sky-n:not([hidden]){display:inline}}
    .cgp-sky{border-top:1px solid var(--c-dark-500,#30363d);background:#070a11}
    .cgp-sky[hidden]{display:none}
    .cgp-sky-m{position:relative;overflow:hidden;transition:height .38s cubic-bezier(.2,.8,.2,1)}
    .cgp-sky canvas{position:absolute;left:0;top:0;width:100%;display:block}
    .cgp-sky .planet-icon{position:absolute;left:50%;top:var(--y,50%);width:var(--d,88px);height:var(--d,88px);margin:calc(var(--d,88px)/-2) 0 0 calc(var(--d,88px)/-2);border-radius:50%;pointer-events:none;box-shadow:0 0 5px rgba(var(--g),.75),0 0 26px rgba(var(--g),.42),0 0 70px rgba(var(--g),.3)}
    .cgp-sky .planet-icon::after{content:'';position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 64% 32%,transparent 48%,rgba(3,5,12,.5) 100%);box-shadow:inset -2px 2px 6px rgba(var(--g),.8)}
    .cgp-sky p{position:absolute;left:92px;right:12px;top:50%;margin:0;transform:translateY(-50%);font-size:13px;line-height:1.4;color:var(--c-dark-300,#8b949e)}
    .cgp-sky-0 canvas{display:none}.cgp-sky-0 .planet-icon{left:47px}
    .cgp-sky-f{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;min-height:36px;padding:0 6px 0 14px;border-top:1px solid rgba(110,130,160,.16);background:#0a0e16;font-size:12px;color:#9aa4af}
    .cgp-sky-f[hidden]{display:none}
    .cgp-sky-f i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px}
    .cgp-sky-f b{color:#e6edf3;font-weight:600;font-variant-numeric:tabular-nums}
    .cgp-sky-f button{margin-left:auto;border:0;background:none;min-height:36px;padding:0 8px;color:#7cb8ff;font-weight:600;font-size:12.5px;cursor:pointer;border-radius:4px}
    .cgp-sky-f button:hover{color:#b4d8ff}.cgp-sky-f button:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:-2px}.cgp-sky-f button[hidden]{display:none}
    @media(max-width:639px){.cgp-sky-f{gap:0 10px;padding-top:6px}.cgp-sky-f button{min-height:40px}}
    .cgp-bl{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:inherit}
    .cgp-bl::before{content:'';position:absolute;inset:0;transform-origin:0 0;transform:scaleY(calc(1 - var(--k,0)));background:rgba(5,8,15,.74)}
    .cgp-bl::after{content:'';position:absolute;inset:0;transform:translateY(calc((1 - var(--k,0))*100%));box-shadow:0 0 10px 2px rgba(227,179,65,.55);border-top:1.5px solid var(--c-warning,#e3b341)}
    .cgp-moon{position:absolute;inset:-7px;border-radius:50%;border:1px solid rgba(88,166,255,.18);pointer-events:none}
    .cgp-moon::after{content:'';position:absolute;left:50%;top:-3px;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:var(--c-primary,#58a6ff);box-shadow:0 0 8px var(--c-primary,#58a6ff)}
    .cgp-back{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:8px;padding:8px 12px;border:1px solid var(--c-dark-500,#30363d);border-radius:4px;background:rgba(88,166,255,.07);font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
    .cgp-back[hidden],.cgp-back [hidden],.cgp-back .w:empty{display:none}
    .cgp-back .w{color:var(--c-accent-yellow,#e3b341)}
    .cgp-back button{min-height:32px;padding:4px 10px;border:1px solid var(--c-dark-500,#30363d);border-radius:4px;color:var(--c-primary,#58a6ff);cursor:pointer}
    .cgp-back button:hover{border-color:currentColor}
    .cgp-back button:focus-visible{outline:2px solid var(--c-primary,#58a6ff);outline-offset:2px}
    @media (max-width:639px){.cgp-back button{min-height:40px}}
    .cgp-fk{position:absolute;inset:0;overflow:hidden;pointer-events:none;opacity:min(1,var(--k,0)*1000)}
    .cgp-fk::before{content:'';position:absolute;inset:0;transform-origin:bottom;transform:scaleY(var(--k,0));background:linear-gradient(0deg,rgba(126,231,135,.42),rgba(126,231,135,.16))}
    .cgp-fk::after{content:'';position:absolute;inset:0;transform:translateY(calc((1 - var(--k,0))*100%));border-top:2px solid var(--c-success-light,#7ee787);box-shadow:0 0 12px 1px rgba(126,231,135,.6)}
    .cgp-cap{grid-column:1/-1;display:flex;align-items:center;gap:10px;font-size:12.5px;color:var(--c-dark-300,#8b949e);font-variant-numeric:tabular-nums}
    .cgp-cap>i{flex:1;height:4px;border-radius:2px;overflow:hidden;background:var(--c-dark-700,#1c2128)}
    .cgp-cap>i::after{content:'';display:block;height:100%;border-radius:2px;background:var(--c-success-light,#7ee787);transform-origin:0 0;transform:scaleX(var(--k,0))}
    .cgp-pm{position:relative;overflow:hidden}
    .cgp-trk{position:absolute;left:0;right:0;bottom:0;height:2px;pointer-events:none;color:#f85149}
    .cgp-trk::before{content:'';position:absolute;inset:0;background:currentColor;opacity:.75;transform-origin:0 0;transform:scaleX(var(--k,0))}
    .cgp-trk>i{position:absolute;inset:0;transform:translateX(calc(var(--k,0)*100%))}
    .cgp-trk>i::after{content:'';position:absolute;left:-7px;top:-2px;width:6px;height:6px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
    .cgp-eye{position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;border:2px solid var(--c-warning,#e3b341);clip-path:inset(calc(100% - var(--k,0)*100%) 0 0 0)}
    .cgp-rad{position:absolute;right:14px;top:10px;width:92px;height:92px;border-radius:50%;pointer-events:none;overflow:hidden;background:repeating-radial-gradient(circle,transparent 0 14px,rgba(248,81,73,.2) 14px 15px),rgba(248,81,73,.05);box-shadow:inset 0 0 0 1px rgba(248,81,73,.4)}
    .cgp-rad>u{position:absolute;width:5px;height:5px;margin:-2.5px;border-radius:50%;background:#f85149}
    .cgp-rad>u.t{width:3px;height:3px;margin:-1.5px;opacity:.65}
    .cgp-rad>u.h{background:#fff;box-shadow:0 0 0 3px rgba(248,81,73,.6)}
    .cgp-rad>i{position:absolute;inset:0;border-radius:50%;opacity:0;background:conic-gradient(from 270deg,transparent 0 70%,rgba(248,81,73,.55))}
    @media (max-width:639px){.cgp-rad{display:none}}
    @media (min-width:640px){.cgp-radh .page-header-flavor{padding-right:112px}}
    html[data-cgpm="full"] .cgp-moon{animation:cgp-spin 18s linear infinite}
    html[data-cgpm="full"] .cgp-al::before{animation:cgp-al 1.8s ease-in-out infinite}
    /* widgety (1.65.0): poplach tepe, karta pod myší se rozsvítí, tažený widget se zvedne */
    .cgp-wg.hot{position:relative}
    html[data-cgpm="full"] :is(.cgp-wg,.cgp-wgi).hot::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 18px 2px rgba(248,81,73,.6);opacity:0;pointer-events:none;animation:cgp-wg-hot 2s ease-in-out var(--cgp-h,0s) infinite}
    @keyframes cgp-wg-hot{50%{opacity:1}}
    .cgp-side .cgp-wg{transition:box-shadow .2s}
    @media (hover:hover){.cgp-side .cgp-wg:not(.hot):hover{box-shadow:0 0 0 1px rgba(88,166,255,.45),0 10px 28px rgba(0,0,0,.5)}}
    .cgp-wgg{animation:cgp-in .16s ease-out both}
    html[data-cgpm="full"] aside a.cgp-hot::after{animation:cgp-al 1.2s ease-in-out infinite}
    html[data-cgpm="full"] .construction-progress{position:relative;overflow:hidden}
    html[data-cgpm="full"] .construction-progress::after{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,transparent 40%,rgba(255,255,255,.4) 50%,transparent 60%);animation:cgp-sheen 2.6s ease-in-out infinite}
    html:not([data-cgpm="off"]) .cgp-fk::before,html:not([data-cgpm="off"]) .cgp-fk::after,html:not([data-cgpm="off"]) .cgp-cap>i::after,html:not([data-cgpm="off"]) .cgp-eye{transition:transform .22s cubic-bezier(.2,.8,.2,1),clip-path 1s linear}
    html[data-cgpm="full"] .cgp-trk::before,html[data-cgpm="full"] .cgp-trk>i{transition:transform 1s linear}
    html[data-cgpm="full"] .cgp-bl::before,html[data-cgpm="full"] .cgp-bl::after{transition:transform 1s linear}
    @media (hover:hover){html[data-cgpm="full"] .nav-link i{transition:translate .16s ease-out}html[data-cgpm="full"] .nav-link:hover i{translate:3px 0}}
    @keyframes cgp-spin{to{transform:rotate(1turn)}}
    @keyframes cgp-al{50%{opacity:.35}}
    @keyframes cgp-sheen{0%{transform:translateX(-60%)}100%{transform:translateX(60%)}}
  `;
  document.head.appendChild(css);

  // ---------- Nastavení (zapnout / vypnout, kurz N6) ----------

  const SET_KEY = 'cgplus:settings';
  const loadSettings = () => {
    try {
      const o = JSON.parse(localStorage.getItem(SET_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  const SETTINGS = loadSettings();
  if (SETTINGS.ratio) setRatio(SETTINGS.ratio);
  const shipExtra = (s) => Math.min(100, Math.max(0, Math.round(Number(s.extra) || 0)));
  const SHIP_EXTRA = shipExtra(SETTINGS); // Nastavení → Lodě navíc (%)
  const isOn = (k) => !(SETTINGS.off && SETTINGS.off[k] === true);
  // Pohyb: 'full' | 'eco' | 'off'. Kdo má animace vypnuté v systému, začne bez nich; vlastní volba má přednost.
  const REDUCED = !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let MOT = motMode(SETTINGS.mot, REDUCED), CUR = curKind(SETTINGS.kurzor);
  const HELLO_KEY = 'cgplus:hello';
  const HAD_DATA = (() => { try { return Object.keys(localStorage).some((k) => /^cgp(lus)?:/.test(k)); } catch (e) { return true; } })(); // dřív, než doplněk něco uloží
  const still = () => MOT === 'off';
  const RADCE_ON = radceCfg(SETTINGS).on; // Rádce růstu: výchozí vypnuto, výslovná značka
  const ratioText = () => RATIO.metal + ':' + RATIO.crystal + ':' + RATIO.deuterium;

  // Záloha: všechny klíče cgplus:* do jednoho JSON souboru (stáhne se do počítače).
  // Momentky hry (suroviny, odpočty, špionáž, lodě, úrovně) v záloze nejsou: po obnově by přepsaly čerstvá data starými. Znovu se přečtou samy.
  const BACKUP_PREFIX = /^cgplus:(settings|notes:|spyfilter|cargo:|pirlife:|plan:|mines:|stats:|hist:|hsb:|reb:|made:|mday:|sent:|split:|wtgap:|simcal:|fuelf:|speed:|fleetk:|simoffd?:|simsure:|simpick:|atkp:|layout:|tags:|radce:skip:|side$)/;
  function exportData() {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!BACKUP_PREFIX.test(k)) continue;
      try { data[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* poškozený klíč vynecháme */ }
    }
    const blob = new Blob([JSON.stringify({ app: 'cozmogame-plus', saved: new Date().toISOString(), data }, null, 1)], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cozmogame-plus-zaloha-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.append(a);
    a.click(); // klik na vlastní odkaz = uložení souboru, se hrou nic nedělá
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // Obnova ze zálohy: jen naše klíče, jen objekty, nejvýš 2 MB. Cizí obsah se zahodí.
  function importData(file, done) {
    if (!file || file.size > 2 * 1024 * 1024) { alert('Soubor je moc velký nebo chybí.'); return; }
    const rd = new FileReader();
    rd.onload = () => {
      let o;
      try { o = JSON.parse(String(rd.result)); } catch (e) { alert('Soubor není platná záloha.'); return; }
      if (!o || o.app !== 'cozmogame-plus' || !o.data || typeof o.data !== 'object' || Array.isArray(o.data)) { alert('Soubor není záloha CozmoGame Plus.'); return; }
      const keys = Object.keys(o.data).filter((k) => BACKUP_PREFIX.test(k) && o.data[k] && typeof o.data[k] === 'object' && !Array.isArray(o.data[k]));
      if (!keys.length) { alert('V záloze nejsou žádná data.'); return; }
      if (!confirm('Obnovit ' + keys.length + ' částí dat ze zálohy? Současná data se v nich přepíšou.')) return;
      let failed = 0;
      keys.forEach((k) => { try { localStorage.setItem(k, JSON.stringify(o.data[k])); } catch (e) { failed++; } });
      done(failed);
    };
    rd.readAsText(file);
  }

  // Nastavení – varianta B (21. 11. 2026): buňky podle místa ve hře, předvolby, změna se uloží hned.
  // Nastavení: části v menu vlevo, v nich skupiny [nadpis, [[klíč, název, popis, slova pro hledání]]].
  // Klíč s @ je karta s vlastním obsahem (bez vypínače funkce).
  const SET_SECTIONS = [
    { i: '🌌', n: 'Galaxie a piráti', s: [['', [
      ['pir', 'Piráti', 'Velcí a drobní (t) piráti mají každý svou barvu. V Galaxii i na stránce Piráti je ✈ doba letu z tvé nejbližší planety.', 'klik na planetu špionáž útok sondy znovu loď recyklátor'],
      ['notes', 'Štítky a poznámky', 'Vlastní štítky s barvou: na jednu planetu, nebo na všechny planety hráče. K hráči i poznámka.'],
      ['scan', 'Sken falangy', 'Galaxie i Piráti: útoky z tvých planet mají barvu, kterou vybereš. Cizí zůstanou červené.'],
      ['wasd', 'WASD', 'A/D systém, W/S galaxie.', 'klávesy']]]] },
    { i: '🚀', n: 'Flotila', s: [
      ['Posílání', [
        ['waves', 'Letící útoky a vlny', 'Panel Letící útoky na každé stránce (jde zmenšit nebo skrýt a pamatuje si to), + MT / VT / PF, ♻, co letí na cíl, vlny ve zprávách.'],
        ['guard', 'Varování 6 h', 'Upozornění, když útok letí déle než 6 hodin.'],
        ['fleeterr', 'Chyba přes celé okno', 'Když hra flotilu odmítne, třeba kvůli plným slotům, hláška vyskočí přes celé okno. Hra ji ukazuje jen 4 vteřiny dole pod formulářem.', 'limit slotů odeslání'],
        ['fsq', 'FS bez fronty', 'Pod nákladem: kolik surovin potřebuje čekající fronta a tlačítko „Max bez fronty“. Frontu čte z Budov a Výzkumu.'],
        ['haul', 'Převoz zadaných surovin', 'Flotila, pod loděmi: ✎ Zadat suroviny. Napíšeš, kolik čeho poslat, a vybereš, čím: nákladní, recyklátory a další s přesným počtem.', 'náklad recyklátor transport'],
        ['back', 'Recyklátory u sběru', 'Flotila, mise Sběr trosek: kolik recyklátorů je potřeba, kolik jich už letí a jestli by nedorazily před bitvou. Vyplnit doplní počet, odesíláš ty.', 'recyklátory trosky sběr'],
        ['sim', 'Simulátor', 'Jedna lišta nad útočníkem a obráncem: 🧮 Spočítat, výběr lodí a cíle, Simulovat a Odeslat útok. Ukáže zisk, počet recyklátorů a kdy je poslat. Simuluješ ty.'],
        ['split', 'Rozdělení po boji', 'Simulátory → Rozdělení po boji: tlačítko „+ Přidat hráče“ pro člověka, který nebojoval, ale má dostat podíl ze zisku. Ve zprávách z boje odkaz „Rozdělit“.', 'ACS svaz aliance spojenec'],
        ['layout', 'Rozvržení Flotily', 'Flotila: ✎ Rozvržení přeskládá bloky do dvou sloupců. Jen přesouvá prvky hry, nic neklikne.']]],
      ['Sledování flotil', [
        ['atkbar', 'Lišta útoků', 'Nad Pohyby flotil: sledované útoky (📌 v řádku útoku) na ose času – kdy poslat ♻ a kdy dopad. ♻ otevře Flotilu, odešleš ty. Jde zmenšit nebo skrýt a pamatuje si to.'],
        ['cargo', 'Náklad domů', 'Kolik surovin se vrací v liště flotil.']]],
      ['Odpočet vlny', [
        ['wt_axis', 'Osa', 'Časová osa dopadů na cíl nad tlačítkem Odeslat.', 'odpočet'],
        ['wt_table', 'Tabulka', 'Pořadí vln na cíl a kam se zařadí tvoje.', 'odpočet'],
        ['wt_ctl', 'Volby odstupu', '−3 … +3, Přesně, ručně (sekundy nebo čas dopadu).', 'odpočet'],
        ['wt_btn', 'Odpočet v tlačítku', 'Odeslat flotilu: šedá → oranžová → zelená „teď“. Klikáš ty.'],
        ['wt_beep', 'Pípání', 'Pípne 3-2-1 a „teď“.', 'odpočet zvuk']]]] },
    { i: '🔔', n: 'Upozornění', s: [['', [
      ['@snd', 'Zvuk při útoku', 'Zazní jednou pro každý nový příchozí útok, když se stránka načte. Doplněk stránku sám neobnovuje.', 'tón hlasitost siréna hlídka útoků'],
      ['@dc', 'Discord', 'Zpráva o útoku do tvého kanálu. Adresa zůstane jen v tomto prohlížeči.', 'webhook hlídka útoků'],
      ['@ret', 'Návrat flotil', 'Okno, tón Gong a oznámení prohlížeče, když se expedice vrátí domů. Jen s otevřenou kartou hry.', 'oznámení expedice']]]] },
    { i: '🪐', n: 'Seznam planet', s: [['', [
      ['planets', 'Suroviny u planet', 'Kov · krystal · deuterium pod každou planetou, plný sklad červeně.'],
      ['timers', 'Odpočty u planet', '🏗 stavba a 🚀 loděnice u planet, 🔬 výzkum v záhlaví.'],
      ['compact', 'Kompaktní seznam', 'Menší ikonky, vejde se 13 a víc planet.'],
      ['bar', 'Lišta ⚙ ⟳ 🏗 ?', 'Nastavení, Impérium a staré časy nad planetami.']]]] },
    { i: '🏗', n: 'Stavby a Impérium', s: [
      ['Budovy, Výzkum, Loděnice, Obrana', [
        ['detail', 'Detail stavby', 'Jestli na to máš, co chybí a kdy to bude, doba, návratnost dolu a 🚚 Poslat z jiné planety. Cena po úrovních je v Podrobnostech. U budov a výzkumu tlačítko Max. Max všude nechá suroviny pro frontu.'],
        ['copy', 'Kopírovat cenu', 'Klik na mřížku ceny ji zkopíruje.'],
        ['plan', 'Plán staveb', '📋 Cílové úrovně na vybraných planetách, co chybí a odkud to poslat. ➕ Do plánu v detailu stavby.']]],
      ['Impérium', [
        ['empire', 'Plné sklady za', 'Řádky „Kov / Krystal / Deuterium plný za“.'],
        ['mines', 'Nejlepší důl', 'Tabulka dolů ze všech planet podle návratnosti.']]],
      ['Rádce', [['@rad', 'Rádce růstu', 'Radí, co stavět a zkoumat. Jen čte stránky, nic za tebe neklikne.', 'vzhled navigátor fronty']]]] },
    { i: '✉', n: 'Zprávy', s: [['', [
      ['spy', 'Tabulka špionáže', 'Kořist, trosky, flotila, obrana, kdy pirát zmizí, ikonky akcí.'],
      ['arch', 'Archiv zpráv', '📁 v tabulce špionáže (místo koše) a u bojové zprávy ji uloží do prohlížeče. Kopie zůstane, i když hra starou zprávu smaže. Když ji smažeš košem ty, zmizí i kopie. 📁 Archiv vedle záložek Boj, Expedice: tabulka, hledání, celá zpráva, smazat vše.'],
      ['maps', 'Hvězdné mapy', 'Stránka Vlny: u čekající vlny kolik čeho poslat, odkud, kolik recyklátorů a kdy, a jestli mapu stihneš. V inventáři upozorní, když mapu otevíráš z planety bez bojových lodí.', 'mimozemšťané vlny recyklátory'],
      ['stats', 'Statistiky', 'Karta nahoře v menu (místo loga) a velký přehled: zisk a ztráty, doly, sklady, vyrobené a zničené lodě, co můžeš postavit. Kalendář s výběrem dnů. Tlačítko Kopírovat obrázek dá výsledek období do schránky, v chatu ho jen vložíš.']]]] },
    { i: '▭', n: 'Lišta a panely', s: [
      ['Pohyb a animace', [
        ['@mot', 'Animace', 'Plný = všechno. Úsporný = krátké přechody bez létajících prvků a pulzování, šetří baterii. Vypnutý = bez animací, mapa letů jen každou sekundu ukáže novou polohu.', 'pohyb přechody efekty baterie'],
        ['@cur', 'Kurzor', 'Podle akce: u šipky vidíš, co klik udělá (útok, špionáž, sběr, simulace, odeslání). Kometa: stopa za šipkou. Stíhačka: malá loď s motory. Zaměření: zaměřovač, který chytí tlačítko do rámečku. Obyčejný: kurzor tvého počítače beze změny. Stopa a animace kliknutí jsou jen v Plném pohybu.', 'myš šipka ukazatel kometa stíhačka zaměřovač klik'],
        ['sky', 'Letový prostor', 'Pod Pohyby flotil: tvoje planeta a kolem ní všechny její lety v reálném čase. Tlačítko pod mapou popíše všechny, najetí nebo klepnutí ukáže jeden. Když z planety nic neletí, sám se sbalí. Otevřeš a zavřeš ho ikonou vedle Zpráv, zvlášť na Přehledu a na ostatních stránkách.', 'lety radar'],
        ['glow', 'Červený okraj při útoku', 'Když na tebe někdo letí, okraj stránky svítí červeně, čím blíž je dopad, tím víc. Napadená planeta v seznamu bliká.', 'poplach hlídka']]],
      ['Horní lišta vedle CG+', [
        ['tb_atk', '⚠ Útok', 'Červený odpočet do dopadu cizího útoku na tvou planetu.'],
        ['tb_fleet', '✈ Přílet', 'Za kolik doletí nebo se vrátí tvoje nejbližší flotila. Ukáže se, jen když to nevidíš v bočním panelu Moje flotily.'],
        ['tb_snd', '🔊 Tlačítko zvuku', 'Ukáže se, když je zvuk vypnutý nebo na tebe letí útok. Klik ho ztlumí nebo zapne.'],
        ['tb_upd', '⬆ Nová verze', 'Tlačítko, když je na GitHubu novější verze. Klik otevře instalaci v Tampermonkey.']]],
      ['Na všech stránkách', [
        ['side', 'Boční panely', 'Vlevo a vpravo vedle hry: útoky na tebe, rádce, letící flotily, expedice a sloty, fronty planet, hvězdné mapy s recyklátory a pirátskými sloty, zničené a vyrobené lodě, piráti s historií útoků, štítky. Čárka v hlavičce zmenší widget na ikonu, menu ⋯ ho přesune nebo schová.'],
        ['free', 'Volné suroviny', 'Horní lišta: pod kovem, krystalem a deuteriem je, kolik zbývá bez fronty budov a výzkumu. Frontu čte, když otevřeš Budovy a Výzkum, na každém zařízení zvlášť. „?“ = tady ji ještě nezná.', 'rezervace zbytek'],
        ['keys', 'Klávesové zkratky', 'B V L O F P G I, ? nápověda.'],
        ['clock', 'Čas serveru česky', 'Datum a čas v horní liště.']]]] },
    { i: '⚙', n: 'Kurz, záloha, verze', s: [['', [
      ['@rat', 'Obchodní kurz', 'Kov : krystal : deuterium.', 'poměr'],
      ['@ext', 'Lodě navíc', 'Přičtou se k počtu nákladních lodí a recyklátorů.', 'procenta rezerva'],
      ['@bak', 'Záloha', 'Soubor se štítky, poznámkami, plánem, nastavením a daty planet.', 'obnovit export import'],
      ['@upd', 'Verze doplňku', 'Při každém načtení stránky se doplněk tiše podívá na GitHub. Nová verze = oranžová tečka u CG+.', 'aktualizace nainstalovat'],
      ['@all', 'Všechny funkce najednou', 'Jen přehledy = suroviny a odpočty planet, Impérium, špionáž, vlny, čas.', 'zapnout vypnout']]]] },
  ];
  const PRESET_MIN = ['planets', 'timers', 'compact', 'bar', 'empire', 'spy', 'waves', 'clock'];
  let setSec = 0; // naposledy otevřená část (do načtení stránky)

  function openSettings() {
    if (document.querySelector('.cgp-set')) return;
    const wrap = el('div', 'cgp-help cgp-set');
    const box = el('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Nastavení CozmoGame Plus');
    box.tabIndex = -1;
    const prev = document.activeElement;
    const close = () => { wrap.remove(); prev && prev.focus && prev.focus(); };
    const btn = (text, fn, tip) => {
      const b = el('button', 'cgp-set-bt', text);
      b.type = 'button';
      if (tip) b.title = tip;
      b.addEventListener('click', fn);
      return b;
    };

    // patička: co se uložilo; tlačítko jen když změna čeká na nové načtení stránky
    const status = el('span', '', 'Změny se ukládají samy.');
    status.setAttribute('role', 'status');
    const reload = btn('Obnovit stránku', () => location.reload(), 'Načte stránku znovu, aby se změny projevily');
    reload.hidden = true;
    const say = (t) => { status.textContent = t; if (/po obnovení/.test(t)) reload.hidden = false; };
    const foot = el('div', 'cgp-set-foot');
    foot.append(status, reload);

    const cur = loadSettings(); // uložený stav, ne stav z načtení stránky: jinak by druhé otevření přepsalo předchozí změnu
    const off = { ...((cur.off && typeof cur.off === 'object') ? cur.off : {}) };
    let extra = shipExtra(cur);
    let scan = scanColor(cur.scan), fly = flyShip(cur.fly), mot = motMode(cur.mot, REDUCED), pir = pirColors(cur.pir), pclick = pirClick(cur.pclick), smin = spyMin(cur.spyMin), kur = cur.kurzor;
    const rc = radceCfg(cur);
    const rs = ratioOk(cur.ratio) ? cur.ratio : RATIO;
    let rat = { metal: rs.metal, crystal: rs.crystal, deuterium: rs.deuterium }; // uložený kurz, ne kurz z načtení této karty
    const save = (text) => {
      try {
        localStorage.setItem(SET_KEY, JSON.stringify({ off, ratio: rat, extra, radce: rc, scan, fly, pir, pclick, spyMin: smin, kurzor: kur, ...(mot !== motMode(cur.mot, REDUCED) || cur.mot ? { mot } : {}) }));
        say(text || 'Uloženo. Projeví se po obnovení stránky.');
      } catch (e) { say('Nastavení se nepodařilo uložit.'); }
    };
    const on = (k) => off[k] !== true;
    const NOW = 'Uloženo. Platí hned.';

    // Hlídka útoků: vlastní klíč (webhook je tajný, do zálohy nejde)
    let wc = loadWatch();
    const wput = (patch, text) => {
      wc = watchCfg({ ...wc, ...patch });
      try { localStorage.setItem(WATCH_KEY, JSON.stringify(wc)); say(text || NOW); } catch (e) { say('Nastavení se nepodařilo uložit.'); }
    };
    const tryTone = () => alarm(wc.tone, wc.vol).then((ok) => { if (!ok) say('Prohlížeč zablokoval zvuk.'); });

    // prvky řádků: popisek vlevo, ovládání vpravo
    const line = (label, ...ctl) => { const l = el(ctl.length === 1 && /^(INPUT|SELECT)$/.test(ctl[0].tagName) ? 'label' : 'div', 'cgp-set-ln'), c = el('span', 'c'); c.append(...ctl); l.append(el('span', '', label), c); return l; };
    const input = (type, value, fn, attrs) => { const i = el('input'); i.type = type; i.value = String(value); Object.entries(attrs || {}).forEach(([k, v]) => i.setAttribute(k, v)); i.addEventListener('change', () => fn(i)); return i; };
    const select = (opts, value, fn) => {
      const s = el('select');
      opts.forEach(([v, t]) => { const o = el('option', '', t); o.value = String(v); s.append(o); });
      s.value = String(value);
      s.addEventListener('change', () => fn(s.value));
      return s;
    };
    const sw = (k, label, val, fn) => {
      const t = el('button', 'cgp-set-tg');
      t.type = 'button';
      t.dataset.k = k;
      t.setAttribute('role', 'switch');
      t.setAttribute('aria-checked', val ? 'true' : 'false');
      t.setAttribute('aria-label', label);
      t.addEventListener('click', () => fn(!val));
      return t;
    };

    // ovládání pod řádkem: klíč → prvky
    const CTL = {
      pir: () => [
        ...[['big', 'Velcí piráti'], ['tiny', 'Drobní piráti (t)']].map(([t, name]) => line(name, input('color', pir[t], (i) => { pir = pirColors({ ...pir, [t]: i.value }); save(NOW); redrawPirates(); }))),
        line('Klik na planetu', select([['spy', 'Špionáž (hned pošle sondy)'], ['attack', 'Útok (otevře Flotilu)'], ['none', 'Nic']], pclick, (v) => { pclick = pirClick(v); save(NOW); redrawPirates(); })),
        line('Sondy na stejnou planetu znovu za', select(SPY_MINS.map((m) => [m, m ? m + ' minut' : 'bez omezení']), smin, (v) => { smin = spyMin(Number(v)); save(NOW); redrawPirates(); })),
        line('Doba letu podle lodi', select(FLY_SHIPS.map((s) => [s, CG_U[s][8]]), fly, (v) => { fly = flyShip(v); save(NOW); redrawPirates(); })),
      ],
      scan: () => [line('Moje útoky', input('color', scan, (i) => { scan = scanColor(i.value); document.documentElement.style.setProperty('--cgp-mine', scan); save(NOW); }))],
      '@snd': () => {
        const pct = el('span', 'cgp-set-pct', wc.vol + ' %');
        const vol = input('range', wc.vol, (i) => { wput({ vol: Number(i.value) }, 'Hlasitost je uložená.'); tryTone(); }, { min: 0, max: 100, step: 5, 'aria-label': 'Hlasitost upozornění' });
        vol.value = String(wc.vol); // až po nastavení kroku
        vol.addEventListener('input', () => { pct.textContent = vol.value + ' %'; });
        return [
          line('Tón', select(Object.keys(TONES).map((k) => [k, TONES[k][0]]), wc.tone, (v) => { wput({ tone: v }, 'Tón je uložený.'); tryTone(); })),
          line('Hlasitost', vol, pct, btn('▶ Zkusit', tryTone)),
        ];
      },
      '@dc': () => {
        const hook = input('password', wc.hook, () => { // adresa je tajná: kdo ji zná, může psát do tvého kanálu
          const v = hook.value.trim();
          if (v && !DISCORD_RE.test(v)) { say('To není adresa Discord webhooku (https://discord.com/api/webhooks/…).'); return; }
          wput({ hook: v }, v ? 'Webhook je uložený jen v tomto prohlížeči. Do zálohy nejde.' : 'Webhook je smazaný.');
        }, { autocomplete: 'off', spellcheck: 'false', placeholder: 'https://discord.com/api/webhooks/…', 'aria-label': 'Adresa Discord webhooku' });
        return [line('Webhook', hook, btn('Test', () => {
          if (!wc.hook) { say('Nejdřív vlož webhook.'); return; }
          sendDiscord(wc.hook, { username: 'CozmoGame Plus', allowed_mentions: { parse: [] }, content: '✅ Test hlídky útoků (' + UNI + '): zprávy z CozmoGame Plus sem chodí.' })
            .then((ok) => say(ok ? 'Zkušební zpráva odešla. Podívej se do Discordu.' : 'Zprávu se nepodařilo odeslat. Zkontroluj připojení.'));
        }))];
      },
      '@ret': () => {
        const c = input('checkbox', 'on', () => wput({ retAtk: c.checked }));
        c.checked = wc.retAtk;
        return [line('I návrat mých útoků', c), line('Oznámení i v jiné kartě nebo okně', btn('🔔 Povolit oznámení', () => {
          if (!window.Notification) { say('Tento prohlížeč oznámení neumí.'); return; }
          Notification.requestPermission().then((p) => say(p === 'granted' ? 'Oznámení prohlížeče jsou povolená.' : 'Prohlížeč oznámení nepovolil. Povol je u zámku vedle adresy stránky.'));
        }))];
      },
      '@rad': () => [line('Vzhled', select([['A', 'A Navigátor'], ['B', 'B Fronty']], rc.view, (v) => { rc.view = v === 'B' ? 'B' : 'A'; save('Vzhled rádce je uložený. Projeví se po obnovení stránky.'); }))],
      '@mot': () => [line('Pohyb', select([['full', 'Plný'], ['eco', 'Úsporný'], ['off', 'Vypnutý']], mot, (v) => { mot = v; setMotion(v); save(NOW); }))],
      '@cur': () => [line('Kurzor myši', select([['act', 'Podle akce'], ['comet', 'Kometa'], ['ship', 'Stíhačka'], ['aim', 'Zaměření'], ['game', 'Obyčejný']], curKind(kur), (v) => { kur = v; setCursor(v); save(NOW); }))],
      '@rat': () => {
        const ins = [['metal', 'Kov'], ['crystal', 'Krystal'], ['deuterium', 'Deuterium']].map(([k, name]) => input('number', rat[k], () => {
          const old = { ...RATIO }, want = { metal: Number(ins[0].value), crystal: Number(ins[1].value), deuterium: Number(ins[2].value) };
          const ok = setRatio(want);
          setRatio(old); // na této stránce platí starý kurz až do obnovení, ať se čísla nemíchají
          if (ok) rat = want; else { say('Kurz musí být tři čísla větší než 0 a nejvýš 100.'); return; }
          save('Kurz je uložený. Projeví se po obnovení stránky.');
        }, { min: 0.1, max: 100, step: 0.1, 'aria-label': name }));
        return [line('Kov : krystal : deuterium', ins[0], ' : ', ins[1], ' : ', ins[2])];
      },
      '@ext': () => [line('Navíc v %', input('number', extra, (i) => {
        const v = Number(i.value);
        if (i.value === '' || !(v >= 0 && v <= 100)) { i.value = String(extra); say('Lodě navíc: číslo 0 až 100.'); return; }
        extra = Math.round(v);
        save('Lodě navíc +' + extra + ' % jsou uložené. Projeví se po obnovení stránky.');
      }, { min: 0, max: 100, step: 5 }))],
      '@bak': () => {
        const file = input('file', '', () => {
          importData(file.files[0], (failed) => say(failed ? failed + ' částí dat se nevešlo do úložiště prohlížeče. Zbytek je obnoven. Projeví se po obnovení stránky.' : 'Data jsou obnovená. Projeví se po obnovení stránky.'));
          file.value = ''; // stejný soubor půjde vybrat znovu
        }, { accept: 'application/json,.json' });
        file.hidden = true;
        return [line('Soubor se zálohou', btn('⬇ Zálohovat', exportData), btn('⬆ Obnovit ze zálohy', () => file.click()), file)];
      },
      '@upd': () => {
        const txt = el('span'), inst = btn('⬆ Nainstalovat', () => window.open(REPO_RAW + '?v=' + updState.ver, '_blank', 'noopener'));
        const log = el('a', '', 'Co je nového');
        log.href = REPO_URL + '/blob/main/CHANGELOG.md';
        log.target = '_blank';
        log.rel = 'noopener noreferrer';
        const paint = () => {
          const s = updState;
          txt.textContent = 'Tvoje verze ' + (MY_VER || '?') + (s && s.ver ? ' · na GitHubu ' + s.ver : '') + (s && s.err ? ' · kontrola selhala' : '');
          inst.hidden = !updNewer();
        };
        paint();
        const l = line('', inst, btn('Zkontrolovat teď', () => {
          say('Kontroluji GitHub…');
          updCheck().then(() => {
            paint();
            say(updState.err ? 'Kontrola selhala (' + updState.err + '). Zkus to později.' : updNewer() ? 'Je nová verze ' + updState.ver + '. Klikni na Nainstalovat.' : 'Máš nejnovější verzi.');
          });
        }), log);
        l.firstChild.append(txt);
        return [l];
      },
      '@all': () => {
        const set = (fn) => () => { SET_SECTIONS.flatMap((s) => s.s.flatMap((p) => p[1])).forEach(([k]) => { if (k[0] === '@') return; if (fn(k)) delete off[k]; else off[k] = true; }); save(); counts(); };
        return [line('Přepnout naráz', btn('Zapnout vše', set(() => true)), btn('Jen přehledy', set((k) => PRESET_MIN.includes(k))), btn('Vypnout vše', set(() => false)))];
      },
    };
    // vypínače karet, které nejsou v „off“
    const SW = {
      '@snd': [() => wc.sound, (v) => wput({ sound: v })],
      '@ret': [() => wc.retExp, (v) => wput({ retExp: v })],
      '@rad': [() => rc.on, (v) => { rc.on = v; save('Rádce je ' + (v ? 'zapnutý' : 'vypnutý') + '. Projeví se po obnovení stránky.'); }],
    };

    const row = (item) => {
      const [k, title, desc] = item, own = SW[k], val = own ? own[0]() : on(k);
      const r = el('div', 'cgp-set-row');
      r.append(el('b', '', title), el('p', '', desc));
      if (own || k[0] !== '@') {
        r.append(sw(k, title, val, (v) => {
          if (own) own[1](v);
          else { if (v) delete off[k]; else off[k] = true; save(k.startsWith('tb_') ? NOW : ''); }
          const n = row(item);
          r.replaceWith(n);
          n.querySelector('.cgp-set-tg').focus();
          counts();
        }));
      }
      if (CTL[k] && (val || k[0] === '@')) { const c = el('div', 'cgp-set-ctl'); c.append(...CTL[k]()); r.append(c); }
      return r;
    };

    const nav = el('nav', 'cgp-set-nav');
    nav.setAttribute('aria-label', 'Části nastavení');
    const main = el('div', 'cgp-set-main');
    const find = input('search', '', () => {}, { placeholder: 'Hledat, třeba pirát nebo zvuk', 'aria-label': 'Hledat v nastavení' });
    const tabs = SET_SECTIONS.map((s, i) => {
      const b = el('button');
      b.type = 'button';
      b.title = s.n;
      b.append(el('i', '', s.i), el('span', '', s.n), el('small'));
      b.addEventListener('click', () => { setSec = i; find.value = ''; draw(); });
      return b;
    });
    nav.append(...tabs);
    const counts = () => tabs.forEach((b, i) => {
      const f = SET_SECTIONS[i].s.flatMap((p) => p[1]).filter(([k]) => k[0] !== '@' || SW[k]);
      const n = f.filter(([k]) => (SW[k] ? SW[k][0]() : on(k))).length;
      b.lastChild.textContent = f.length ? n + ' z ' + f.length : updNewer() ? '⬆' : '';
    });
    const draw = () => {
      const q = find.value.trim(), s = SET_SECTIONS[setSec];
      tabs.forEach((b, i) => b.setAttribute('aria-current', !q && i === setSec ? 'true' : 'false'));
      const groups = q ? setFind(SET_SECTIONS, q).map((x) => [x.n, x.f]) : s.s;
      main.replaceChildren(...(q ? [] : [el('h3', '', s.n)]), ...groups.flatMap(([n, f]) => [...(n ? [el('h4', '', n)] : []), ...f.map(row)]));
      if (!groups.length) main.append(el('p', 'cgp-set-none', 'Nic jsem nenašel. Zkus jiné slovo, třeba „pirát“ nebo „zvuk“.'));
      main.scrollTop = 0;
      counts();
    };
    find.addEventListener('input', draw);

    const x = btn('✕', close);
    x.setAttribute('aria-label', 'Zavřít nastavení');
    const head = el('div', 'cgp-set-h');
    head.append(el('h2', '', 'Nastavení CG+'), find, btn('⌨', () => { close(); showHelp(); }, 'Klávesové zkratky'), x);
    const mid = el('div', 'cgp-set-mid');
    mid.append(nav, main);
    draw();
    box.append(head, mid, foot);
    wrap.append(box);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(wrap);
    box.focus();
  }

  // ---------- P1: Impérium – kdy budou sklady plné ----------

  function empire() {
    const allRows = [...document.querySelectorAll('.empire-data-row')];
    // Nad surovinami je od 21. 11. 2026 sekce Fronty: řádky počítáme od prvního řádku s ikonou kovu.
    const base = allRows.findIndex((r) => r.querySelector('.empire-label-cell .resource-icon.metal'));
    if (base < 0) return;
    if (isOn('timers')) run(() => saveTimersFromEmpire(allRows.slice(0, base)));
    const rows = allRows.slice(base);
    // shortcut: řádky od kovu bereme podle pořadí (0–2 zásoba, 3–5 za hodinu, 9–11 sklad); kdyby hra pořadí změnila, upravit indexy.
    // Pojistka: řádky 0–5 musí mít ikony kov/krystal/deut ve správném pořadí, jinak nic nekreslíme.
    const ICONS = ['metal', 'crystal', 'deuterium'];
    const iconOk = (r, i) => !!(r && r.querySelector('.empire-label-cell .resource-icon.' + ICONS[i % 3]));
    if (rows.length < 12 || ![0, 1, 2, 3, 4, 5].every((i) => iconOk(rows[i], i))) return;
    const vals = (row) => [...row.querySelectorAll('.empire-value-cell')].map((c) => parseNum(c.textContent));
    savePlanetsFromEmpire(rows, vals);
    if (RADCE_ON) run(() => recordRadceFromEmpire(allRows, base, rows, vals));
    if (RADCE_ON) run(() => recordRadceResearchFromEmpire(allRows, base));
    if (isOn('plan')) run(() => saveLevelsFromEmpire(allRows));
    if (isOn('waves')) run(() => saveShipsFromEmpire(rows, vals));
    if (!isOn('empire')) return;
    const names = ['Kov', 'Krystal', 'Deuterium'];
    let after = rows[11];
    for (let i = 0; i < 3; i++) {
      const stock = vals(rows[i]), rate = vals(rows[3 + i]), cap = vals(rows[9 + i]);
      const row = rows[9 + i].cloneNode(true);
      row.classList.add('cgp-new');
      const label = row.querySelector('.empire-label-cell span[title], .empire-label-cell span:last-child');
      if (label) { label.textContent = names[i] + ' plný za'; label.title = names[i] + ' plný za (od načtení stránky)'; }
      const cells = [...row.querySelectorAll('.empire-value-cell')];
      const hours = cells.map((_, c) => fillHours(stock[c], cap[c], rate[c]));
      cells.forEach((cell, c) => {
        // první buňka je Součet: ukáže nejbližší plnou planetu
        const h = c === 0 ? Math.min(...hours.slice(1)) : hours[c];
        const span = el('span', 'text-xs tabular-nums ' + (h === 0 ? 'cgp-full' : h < 6 ? 'cgp-soon' : isFinite(h) ? 'cgp-ok' : 'cgp-mut'), fmtDur(h));
        cell.replaceChildren(span);
      });
      after.after(row);
      after = row;
    }
  }

  // ---------- N8: seznam planet vpravo – suroviny každé planety ----------
  // Data: Impérium (všechny planety) + horní lišta (otevřená planeta). Čas je jen z tohoto počítače.

  const PL_KEY = 'cgplus:planets:' + UNI;
  const loadPlanets = () => {
    try {
      const o = JSON.parse(localStorage.getItem(PL_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  const savePlanets = (o) => { run(mineTick); try { localStorage.setItem(PL_KEY, JSON.stringify(o)); } catch (e) { /* plný úložný prostor: nic */ } };
  const planetIdOf = (a) => { const m = /[?&]planet=(\d+)/.exec(a.getAttribute('href') || ''); return m ? m[1] : null; };
  const okRec = (r) => !!r && typeof r.t === 'number' && ['s', 'r', 'c'].every((p) => r[p] && typeof r[p] === 'object') &&
    RES.every((k) => typeof r.s[k] === 'number' && typeof r.r[k] === 'number' && typeof r.c[k] === 'number');

  function savePlanetsFromEmpire(rows, vals) {
    const ids = [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
    const s = [0, 1, 2].map((i) => vals(rows[i]).slice(1));
    const r = [3, 4, 5].map((i) => vals(rows[i]).slice(1));
    const c = [9, 10, 11].map((i) => vals(rows[i]).slice(1));
    if (!ids.length || ids.some((x) => !x) || s[0].length !== ids.length) return; // nesedí sloupce: nic neukládat
    const all = loadPlanets();
    const t = Date.now();
    ids.forEach((id, i) => {
      const pick = (arr) => ({ metal: arr[0][i], crystal: arr[1][i], deuterium: arr[2][i] });
      const rec = { t, s: pick(s), r: pick(r), c: pick(c) };
      if (okRec(rec)) all[id] = rec;
    });
    savePlanets(all);
  }

  // Výroba dolů po dnech pro Statistiky (1.68.0). Před každým zápisem čerstvých zásob dopočítá čas od minula podle těch starých.
  const MD_KEY = 'cgplus:mday:' + UNI;
  const srvOff = () => { const n = srvNow(); return isNaN(n) ? 0 : n - Date.now(); };
  const myRecs = () => { const all = loadPlanets(), ids = planetLinks().map(planetIdOf); return Object.keys(all).filter((id) => okRec(all[id]) && (!ids.length || ids.includes(id))).map((id) => [id, all[id]]); }; // opuštěná planeta už nevyrábí
  const mineTick = () => { if (isOn('stats')) saveObj(MD_KEY, mineAdd(loadObj(MD_KEY), myRecs().map((r) => r[1]), Date.now(), srvOff())); };
  // Moje planety s výrobou v pořadí ze seznamu hry: { id, name, rec, now: zásoba teď }
  const statPlanets = () => {
    const names = Object.fromEntries(planetLinks().map((a) => [planetIdOf(a), planetLabel(a)])), pn = loadMines();
    const links = planetLinks().map(planetIdOf), at = (id) => links.indexOf(id);
    return myRecs().filter(([, r]) => RES.some((k) => r.r[k] > 0)).sort((x, y) => at(x[0]) - at(y[0]))
      .map(([id, rec]) => ({ id, rec, name: names[id] || (pn[id] && String(pn[id].pn || '')) || 'Planeta', now: Object.fromEntries(RES.map((k) => [k, projectStock(rec.s[k], rec.r[k], rec.c[k], (Date.now() - rec.t) / 36e5)])) }));
  };

  // Úrovně budov každé planety (pro „Do plánu“ na více planet). Impérium: řádek budovy má v buňce Součet „Ø“.
  const LV_KEY = 'cgplus:levels:' + UNI;
  // { id planety: { typ budovy: hotová úroveň } } (rozestavěná úroveň v buňce není, ověřeno 6. 12. 2026)
  const empireLevels = (allRows, ids) => {
    const out = {};
    allRows.forEach((r) => {
      const ic = r.querySelector('.empire-label-cell .building-icon');
      const cells = [...r.querySelectorAll('.empire-value-cell')];
      if (!ic || !/Ø/.test(cells[0]?.textContent || '')) return; // jen řádky s úrovněmi (ne fronty, ne sklady)
      const type = ic.classList[1];
      if (!/^[a-z_]+$/.test(type || '') || cells.length - 1 !== ids.length) return;
      cells.slice(1).forEach((c, i) => {
        const lv = parseLevel(c.textContent);
        if (lv >= 0) { out[ids[i]] = out[ids[i]] || {}; out[ids[i]][type] = lv; }
      });
    });
    return out;
  };
  const empireIds = () => [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
  function saveLevelsFromEmpire(allRows) {
    const ids = empireIds();
    if (!ids.length || ids.some((x) => !x)) return;
    const all = loadObj(LV_KEY);
    // Impérium ukazuje hotovou úroveň, Budovy i tu ve frontě: kde se staví, vyšší číslo z Budov nechat
    const run = new Set(planetLinks().filter((a) => a.querySelector(ICON_BUILD)).map(planetIdOf));
    for (const [id, l] of Object.entries(empireLevels(allRows, ids))) {
      const old = all[id] || {};
      all[id] = { ...old, ...l };
      if (run.has(id)) Object.keys(l).forEach((k) => { if (old[k] > l[k]) all[id][k] = old[k]; });
    }
    all._t = Date.now();
    try { localStorage.setItem(LV_KEY, JSON.stringify(all)); } catch (e) { /* plný úložný prostor */ }
  }

  const planetLinks = () => [...document.querySelectorAll('aside a[data-planet-switch][href*="planet="]')].filter((a) => !a.getAttribute('aria-label'));

  function planets() {
    const links = planetLinks();
    if (!links.length) return;
    // otevřená planeta = ta se svislou čarou vlevo (styl hry), živá data z horní lišty
    const active = links.find((a) => /inset/.test(a.getAttribute('style') || ''));
    const live = typeof window.getLiveResources === 'function' ? window.getLiveResources() : null;
    const fill = window.RESOURCE_FILL;
    if (active && live && fill && planetIdOf(active)) {
      const all = loadPlanets();
      const rec = {
        t: Date.now(),
        s: { metal: live.metal, crystal: live.crystal, deuterium: live.deuterium },
        r: { metal: fill.metal?.rate, crystal: fill.crystal?.rate, deuterium: fill.deuterium?.rate },
        c: { metal: fill.metal?.cap, crystal: fill.crystal?.cap, deuterium: fill.deuterium?.cap },
      };
      if (okRec(rec)) { all[planetIdOf(active)] = rec; savePlanets(all); }
    }
    const NAMES = { metal: 'Kov', crystal: 'Krystal', deuterium: 'Deuterium' };
    const draw = () => {
      const all = loadPlanets();
      planetLinks().forEach((a) => {
        const rec = all[planetIdOf(a)];
        let row = a.querySelector('.cgp-pl');
        if (!okRec(rec)) { if (row) row.remove(); return; }
        if (!row) { row = el('div', 'cgp-pl'); a.append(row); }
        const hours = (Date.now() - rec.t) / 3600000;
        const tip = [];
        const cells = RES.map((k) => {
          const v = projectStock(rec.s[k], rec.r[k], rec.c[k], hours);
          const full = v >= rec.c[k];
          const fh = fillHours(v, rec.c[k], rec.r[k]);
          tip.push(NAMES[k] + ' ' + fmt(v) + ' / sklad ' + fmt(rec.c[k]) + (full ? ' · PLNÝ' : isFinite(fh) ? ' · plný za ' + fmtDur(fh) : ''));
          return el('span', full ? 'f' : '', typeof window.fmt === 'function' ? window.fmt(v) : short(v));
        });
        const ago = Math.round(hours * 60);
        tip.push(ago < 1 ? 'Data: teď' : 'Data před ' + (ago < 60 ? ago + ' min' : fmtDur(hours)) + ' (odhad podle produkce)');
        row.title = tip.join('\n');
        row.replaceChildren(...cells);
      });
    };
    draw();
    every(60000, draw); // jen přepočet odhadu, žádný dotaz na server
  }

  // ---------- N3: časovače planet (odpočty v seznamu vpravo) ----------
  // Konce front bere z Impéria → Fronty (všechny planety najednou) a z Přehledu planety.
  // Výzkum je společný pro účet, proto je v záhlaví seznamu, ne u planety.

  const TM_KEY = 'cgplus:timers:' + UNI;
  // klíče podle id v Přehledu: overview-building-countdown, overview-ship-countdown (ověřeno 12. 11. 2026)
  const TM_ICON = { building: '🏗', ship: '🚀', defense: '🛡' };
  // ikonky hry v seznamu planet: bi-building / bi-rocket, od 21. 11. 2026 i varianty „-fill“
  const ICON_BUILD = '[class*="bi-building"]';
  const ICON_SHIPS = '[class*="bi-rocket"]';
  const loadTimers = () => {
    try {
      const o = JSON.parse(localStorage.getItem(TM_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  // „teď“ podle hodin hry (konce jsou přesné časy serveru); bez nich hodiny počítače
  // Odpočet, který se jen kreslí: karta na pozadí stojí a po návratu se hned dorovná. Zvuky, oznámení a ukládání dat potřebují bg = běží i na pozadí.
  // Stejné intervaly tikají naráz: stránka se překreslí jednou za vteřinu, ne pro každou část zvlášť.
  const ticks = {};
  const every = (ms, fn, bg = false) => {
    if (!ticks[ms]) { ticks[ms] = []; setInterval(() => ticks[ms].forEach(([f, always]) => { if (always || !document.hidden) run(f); }), ms); }
    ticks[ms].push([fn, bg]);
    if (!bg) document.addEventListener('visibilitychange', () => { if (!document.hidden) run(fn); });
  };
  // zápis stejné hodnoty by prohlížeč nutil stránku zbytečně přepočítat
  const put = (n, p, v) => { if (n[p] !== v) n[p] = v; };
  // Obsah, který se kreslí pořád dokola: přepíše jen to, co se liší. Nové prvky by blikaly (motionBase je po kliknutí nechá přijet) a zrušily by výběr textu.
  const patch = (box, kids) => {
    kids.forEach((n, i) => {
      const o = box.childNodes[i];
      if (!o) box.append(n);
      else if (o.nodeName !== n.nodeName) o.replaceWith(n);
      else if (n.nodeType === 3) put(o, 'data', n.data);
      else {
        n.getAttributeNames().forEach((a) => { if (o.getAttribute(a) !== n.getAttribute(a)) o.setAttribute(a, n.getAttribute(a)); });
        o.getAttributeNames().forEach((a) => { if (!n.hasAttribute(a)) o.removeAttribute(a); });
        patch(o, [...n.childNodes]);
      }
    });
    while (box.childNodes.length > kids.length) box.lastChild.remove();
  };
  const NARROW = window.matchMedia ? matchMedia('(max-width:640px)') : {}; // innerWidth by vynutil přepočet rozvržení
  const nowAbs = () => { try { return getServerNow().getTime(); } catch (e) { return Date.now(); } }; // eslint-disable-line no-undef

  // Impérium → Fronty: konec běžící položky stavby, loděnice a obrany u každé planety, výzkum pro účet.
  // Buňka: .empire-queue-countdown[data-target = ms], „Nečinný“ = nic neběží (ověřeno 21. 11. 2026).
  function saveTimersFromEmpire(qrows) {
    const ids = [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
    if (!ids.length || ids.some((x) => !x)) return;
    const find = (sel) => qrows.find((r) => r.querySelector('.empire-label-cell ' + sel));
    const kinds = { building: find('.building-icon.robotics_factory'), ship: find('.building-icon.shipyard'), defense: find('.defense-icon') };
    if (Object.values(kinds).some((r) => !r)) return;
    const endOf = (c) => { const v = Number(c?.querySelector('.empire-queue-countdown')?.getAttribute('data-target')); return v > 0 ? v : 0; };
    const cols = {};
    for (const k of Object.keys(kinds)) {
      const cells = [...kinds[k].querySelectorAll('.empire-value-cell')].slice(1); // 1. buňka je Součet
      if (cells.length !== ids.length) return; // nesedí sloupce: nic neukládat
      cols[k] = cells.map(endOf);
    }
    const all = loadTimers();
    const t = Date.now();
    ids.forEach((id, i) => { all[id] = { building: cols.building[i], ship: cols.ship[i], defense: cols.defense[i], t }; });
    const res = find('.building-icon.research_lab');
    if (res) all._research = Math.max(0, ...[...res.querySelectorAll('.empire-queue-countdown')].map((c) => Number(c.getAttribute('data-target')) || 0));
    try { localStorage.setItem(TM_KEY, JSON.stringify(all)); } catch (e) { /* nic */ }
  }

  function timers() {
    const links = planetLinks();
    if (!links.length) return;
    const all = loadTimers();
    if (PAGE === '') {
      const active = links.find((a) => /inset/.test(a.getAttribute('style') || ''));
      const q = parseCountdowns([...document.scripts].map((s) => s.textContent).join('\n'));
      const id = active && planetIdOf(active);
      if (id) {
        const { research, ...own } = q;
        // Přehled ukazuje všechny fronty planety: co v něm není, to neběží (0 = nic)
        all[id] = { building: own.building || 0, ship: own.ship || 0, defense: own.defense || 0, t: Date.now() };
        all._research = research || 0; // výzkum je společný: Přehled kterékoli planety ho ukazuje celý
        try { localStorage.setItem(TM_KEY, JSON.stringify(all)); } catch (e) { /* nic */ }
      }
    }
    // řádky s odpočty (texty se pak jen přepisují každou sekundu)
    const cells = [];
    links.forEach((a) => {
      const rec = all[planetIdOf(a)];
      const gameBuild = !!a.querySelector(ICON_BUILD);
      const gameShips = !!a.querySelector(ICON_SHIPS);
      const row = el('div', 'cgp-tm');
      // running = ikonka hry u planety (živý stav); null = hra pro tuto frontu ikonku nemá
      const now = nowAbs();
      const add = (kind, end, running) => {
        const future = end > now;
        // uložený konec platí jen, když s ním souhlasí ikonka hry (jinak stavbu mezitím někdo přidal nebo zrušil)
        // „hotovo“ jen hodinu: potom už nejspíš běží nebo skončilo něco jiného
        if (end > now - STALE_MS && end > 0 && (running === null || running === future)) { const s = el('span', 'y'); cells.push([s, TM_ICON[kind], end]); row.append(s); return; }
        // v kompaktním seznamu „?“ a „nic“ vynecháme: to, že něco běží, ukazuje ikonka hry
        if (isOn('compact')) return;
        if (running) { const s = el('span', 'q', TM_ICON[kind] + ' ?'); s.title = 'Běží, přesný čas uvidím po otevření Impéria (⟳) nebo Přehledu této planety'; row.append(s); return; }
        if (rec && kind === 'building') { const s = el('span', 'm', TM_ICON[kind] + ' nic'); s.title = 'Stavba neběží'; row.append(s); }
      };
      add('building', rec && rec.building, gameBuild);
      add('ship', rec && rec.ship, gameShips);
      add('defense', rec && rec.defense, null);
      a.querySelector('.cgp-tm')?.remove();
      if (row.childNodes.length) a.append(row);
    });
    const head = document.querySelector('aside a[data-planet-switch]')?.parentElement?.firstElementChild;
    if (all._research > nowAbs() - STALE_MS && head && !head.matches('a')) {
      const r = el('span', 'cgp-tm-r');
      head.append(r);
      cells.push([r, '🔬', all._research]);
    }
    const tick = () => {
      const now = nowAbs();
      for (const [node, icon, end] of cells) {
        const left = (end - now) / 1000;
        node.textContent = icon + ' ' + (left > 0 ? fmtLeft(left) : 'hotovo');
        node.className = left > 0 ? (node.className.includes('cgp-tm-r') ? 'cgp-tm-r' : 'y') : (node.className.includes('cgp-tm-r') ? 'cgp-tm-r ok' : 'ok');
        node.title = (left > 0 ? 'Konec ' : 'Skončilo ') + czDateTime(window.fmtTime ? window.fmtTime(new Date(end), 'datetime') : new Date(end).toLocaleString('cs-CZ'));
      }
    };
    tick();
    if (cells.length) every(1000, tick); // jen odpočet, žádný dotaz na server
  }

  // ---------- Lišta nad seznamem planet: ⚙ ⟳ 🏗 ? ----------
  // Pravidlo 7: nic se nenačítá samo. ⟳ a 🏗 jsou obyčejné odkazy hry – každá aktualizace je jeden klik uživatele.

  const STALE_MS = 3600000; // časy staveb starší než 1 h = staré

  // Planeta má staré časy, když: Přehled jsem neviděl, je starší než 1 h, nebo hra hlásí stavbu, ale čas neznám / už uplynul.
  const timersStale = (a, rec, now) => {
    if (!rec || typeof rec.t !== 'number' || Date.now() - rec.t > STALE_MS) return true;
    if (a.querySelector(ICON_BUILD) && !(rec.building > now)) return true;
    if (a.querySelector(ICON_SHIPS) && !(rec.ship > now)) return true;
    return false;
  };

  function planetBar() {
    const links = planetLinks();
    const aside = links[0]?.closest('aside');
    const head = aside?.firstElementChild;
    if (!head || head.matches('a') || document.getElementById('cgp-bar')) return;
    const bar = el('div', 'cgp-bar');
    bar.id = 'cgp-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'CozmoGame Plus');
    const btn = (text, label, fn) => { const b = el('button', '', text); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.addEventListener('click', fn); bar.append(b); return b; };
    const link = (text, label, href) => { const a = el('a', '', text); a.href = href; a.title = label; a.setAttribute('aria-label', label); bar.append(a); return a; };

    btn('⚙', 'Nastavení CozmoGame Plus', openSettings);

    // ⟳ = otevřít Impérium (suroviny všech planet). V bublině stáří nejstarších dat.
    const planets = loadPlanets();
    const ages = links.map((a) => planets[planetIdOf(a)]).map((r) => (okRec(r) ? Date.now() - r.t : Infinity));
    const oldest = ages.length ? Math.max(...ages) : Infinity;
    const resLabel = 'Suroviny, lodě a fronty všech planet: otevře Impérium. ' + (isFinite(oldest) ? 'Nejstarší data před ' + (oldest < 60000 ? 'chvílí' : fmtDur(oldest / 3600000)) + '.' : 'Některé planety ještě nemají data.');
    const res = link('⟳', resLabel, '/' + UNI + '/empire');
    if (!isFinite(oldest) || oldest > STALE_MS) res.append(el('span', 'cgp-cnt', '!'));

    // 🏗 = staré časy staveb; klik otevře Impérium, které má fronty všech planet najednou
    const timers = loadTimers();
    const now = nowAbs();
    const stale = links.filter((a) => timersStale(a, timers[planetIdOf(a)], now));
    links.forEach((a) => a.classList.toggle('cgp-stale', stale.includes(a)));
    const names = stale.map((a) => a.querySelector('.truncate')?.textContent.trim() || '?');
    const tmLabel = stale.length ? 'Časy staveb: ' + stale.length + ' planet má stará data (' + names.join(', ') + '). Klik otevře Impérium a časy všech planet se aktualizují.' : 'Časy staveb všech planet jsou aktuální.';
    const tm = link('🏗', tmLabel, '/' + UNI + '/empire');
    if (stale.length) tm.append(el('span', 'cgp-cnt', String(stale.length)));

    if (isOn('plan')) {
      const pc = new Set(loadPlan().items.map((x) => x.p)).size;
      const pb = btn('📋', 'Plán planet: ' + (pc ? pc + ' planet má stavby v plánu' : 'prázdný') + '. Klik otevře cíle.', () => openGoals());
      if (pc) pb.append(el('span', 'cgp-cnt', String(pc)));
    }
    btn('?', 'Klávesové zkratky', showHelp);
    // podpora autora: jen odkaz, bez cizího skriptu a obrázku (nic se nenačítá do stránky hry)
    const bmc = link('☕', 'Buy me a coffee – podpoř autora CozmoGame Plus (otevře se v nové kartě)', 'https://www.buymeacoffee.com/JacobL');
    bmc.target = '_blank';
    bmc.rel = 'noopener noreferrer';
    bmc.classList.add('cgp-bmc');
    head.after(bar);
  }

  // ---------- P2: Budovy – zisk, návratnost, co chybí ----------

  let selected = null;
  let renderSel = null;
  const safeRender = () => { try { if (renderSel) renderSel(selected); } catch (e) { console.warn('[CozmoGame Plus]', e); } };

  // Obalí funkci hry selectX(type): po jejím doběhnutí nakreslíme svůj detail.
  // getData = () => buildingsData apod. (proměnné hry nejsou na window, jen v globálním rozsahu)
  function hookDetail(getData, selectName, render) {
    let data;
    try { data = getData(); } catch (e) { return null; }
    if (!Array.isArray(data) || typeof window[selectName] !== 'function') return null;
    const byType = Object.fromEntries(data.map((b) => [b.type, b]));
    const orig = window[selectName];
    window[selectName] = function (type) {
      const out = orig.apply(this, arguments);
      selected = byType[type];
      safeRender();
      return out;
    };
    renderSel = render;
    // po objednávce hra stránku obnoví a vybere stejnou kartu dřív, než doplněk naběhne
    const on = document.querySelector('.custom-grid-item.selected[data-type]');
    if (on && byType[on.dataset.type]) { selected = byType[on.dataset.type]; setTimeout(safeRender, 0); }
    return data;
  }

  // Pole „Úroveň“ ve hře = cílová úroveň; sloupec „od → do“ se podle něj přepočítá.
  const watchTarget = () => document.getElementById('detail-target-level')?.addEventListener('input', safeRender);

  function buildings() {
    let busy = false;
    const data = hookDetail(() => buildingsData, 'selectBuilding', (b) => renderDetail(b, 'building-detail', b && b.construction_time_seconds, busy)); // eslint-disable-line no-undef
    if (!data) return;
    busy = data.some((b) => b.is_upgrading || b.queued_count > 0);
    watchTarget();
    const pid = activePlanet().id;
    if (pid) {
      const all = loadObj(LV_KEY);
      all[pid] = all[pid] || {};
      data.forEach((b) => { const lv = b.effective_level != null ? b.effective_level : b.level; if (typeof lv === 'number' && /^[a-z_]+$/.test(b.type || '')) all[pid][b.type] = lv; });
      try { localStorage.setItem(LV_KEY, JSON.stringify(all)); } catch (e) { /* nic */ }
    }
  }

  function researches() {
    let busy = false;
    const data = hookDetail(() => researchesData, 'selectResearch', (b) => renderDetail(b, 'research-detail', b && b.research_time_seconds, busy)); // eslint-disable-line no-undef
    if (!data) return;
    busy = data.some((b) => b.is_researching || b.queued_count > 0);
    watchTarget();
    const all = loadObj(LV_KEY); // úrovně výzkumů (_r): plán podle nich pozná, co je hotové
    all._r = { ...(all._r || {}) };
    data.forEach((b) => { const lv = b.effective_level != null ? b.effective_level : b.level; if (typeof lv === 'number' && /^[a-z_]+$/.test(b.type || '')) all._r[b.type] = lv; });
    saveObj(LV_KEY, all);
  }

  // Loděnice a Obrana: počet kusů z pole hry; Max nastaví hodnotu bez události input, proto i klik.
  function units(getData, selectName, hostId) {
    if (!hookDetail(getData, selectName, (u) => renderUnits(u, hostId))) return;
    document.getElementById('detail-build-quantity')?.addEventListener('input', safeRender);
    const max = document.getElementById('detail-max-btn'), input = document.getElementById('detail-build-quantity');
    if (max && input) {
      const qty = () => (typeof window.parseQtyK === 'function' ? window.parseQtyK(input.value) : parseNum(input.value));
      let prev = 1;
      max.parentElement.addEventListener('click', (e) => { if (max.contains(e.target)) prev = qty(); }, true); // dřív než hra
      // po tvém kliku na Max hry: co čeká ve frontě, nech na planetě (jen číslo v poli, stavbu zadáváš ty)
      max.addEventListener('click', () => setTimeout(() => {
        const h = holdNow(), cost = selected && selected.cost, cur = qty();
        if (h.n && cur > 0 && cost && RES.some((r) => cost[r] > 0)) {
          const to = unitMax(prev, cur, unitsFor(cost, afterHold(liveRes(), h.keep)));
          if (to !== cur) {
            input.value = typeof window.fmtFull === 'function' ? window.fmtFull(to) : String(to);
            if (typeof input.oninput === 'function') input.oninput(); // souhrn hry (Celkem) ať sedí s číslem
          }
        }
        safeRender();
      }, 0));
    }
    // čas „Celkem“ hra přepíše až po naší události input → překreslit i po jeho změně (jinak by ukázal starý čas)
    const tot = document.getElementById('detail-total-time');
    if (tot) new MutationObserver(safeRender).observe(tot, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    // Objednal jsi lodě nebo obranu (i s počtem napsaným ručně): zapiš výrobu dne a lodě odečti od zničených ve vybraných dnech.
    // Bubliny = až po potvrzení hry (zrušené má defaultPrevented).
    // shortcut: objednávku zrušenou ve frontě neodečte, tvar zrušení lodí ve hře zatím neznám; doplnit, až ho uvidím
    document.addEventListener('submit', (e) => {
      if (e.defaultPrevented || e.target.id !== 'detail-build-form' || !selected || !input) return;
      const qty = typeof window.parseQtyK === 'function' ? window.parseQtyK(input.value) : parseNum(input.value);
      if (!(qty > 0) || unitsFor(selected.cost, liveRes()) < qty) return; // bez surovin hra nic nepostaví
      saveObj(MADE_KEY, madeAdd(loadObj(MADE_KEY), selected.type, qty, dayNo(histNow())));
      if (hostId === 'ship-detail') {
        saveObj(REB_KEY, rebuildTake(loadObj(REB_KEY), loadHist(), selected.type, qty, ...rebRange()));
        try { if (rebDays) sessionStorage.setItem('cgp-rebday', rebDays.join(':')); } catch (x) { /* bez úložiště: po objednávce zase dnešek */ } // hra stránku po objednávce načte znovu, výběr má zůstat
      }
      redrawSide();
      safeRender();
    });
    if (hostId !== 'ship-detail') return;
    // Odkaz z widgetu Zničené a vyrobené: #cgp-lod=destroyer:359:20806 (typ, počet, den) otevře detail lodě a vyplní počet. Postavit klikáš ty.
    const fromLink = () => {
      const m = /^#cgp-lod=([a-z_]+):(\d{1,9}):(\d{1,6})$/.exec(location.hash);
      if (!m) return;
      history.replaceState(history.state, '', location.pathname + location.search); // po F5 nebo objednávce už nevyplňovat
      rebOpen(m[1], Number(m[2]), [Number(m[3]), Number(m[3])]);
    };
    rebOpen = (type, n, days) => {
      const tile = [...document.querySelectorAll('.custom-grid-item[data-type]')].find((x) => x.dataset.type === type);
      if (!tile) return;
      rebDays = days;
      if (!tile.classList.contains('selected')) window[selectName](type); // druhé zavolání by detail zavřelo
      if (n > 0) rebuildFill(n, days); // 0 = už objednané: jen ukaž loď
      else safeRender();
    };
    addEventListener('hashchange', fromLink); // klik na odkaz, když už v Loděnici jsi
    fromLink();
  }
  // Loděnice: 📅 den + tlačítko „Postavit zničené dnes (359)“ pod počtem. Jen vyplní počet. Den vybereš v kalendáři klikem, víc dnů tažením
  // (nebo Shift + klik). Po načtení stránky je to dnešek.
  let rebDays = null; // [kde výběr začal, kde skončil], při tažení zpět je první větší; null = dnešek
  let rebDrag = null; // den (data-k), nad kterým je právě tažení; null = netáhne se
  const rebRange = () => (rebDays ? [Math.min(...rebDays), Math.max(...rebDays)] : [dayNo(histNow()), dayNo(histNow())]);
  try { const d = /^(\d{1,6}):(\d{1,6})$/.exec(sessionStorage.getItem('cgp-rebday')); if (d) rebDays = [Number(d[1]), Number(d[2])]; sessionStorage.removeItem('cgp-rebday'); } catch (e) { /* bez úložiště */ }
  let rebStart = 0; // den, kde tažení začalo
  let rebMonth = null; // první den zobrazeného měsíce (číslo dne), null = kalendář zavřený
  let rebOpen = () => {}; // otevře detail lodě a vyplní počet (nastaví Loděnice)
  let rebSeen = '';
  const rebName = (d, t = dayNo(histNow())) => { const x = new Date(d * 864e5); return d === t ? 'dnes' : d === t - 1 ? 'včera' : x.getUTCDate() + '. ' + (x.getUTCMonth() + 1) + '.'; };
  const rebCount = ([a, b]) => b - a + 1 + (b - a < 4 ? ' dny' : ' dní'); // jen pro 2 a víc dnů
  const rebFlip = (step) => { const x = new Date(rebMonth * 864e5); rebMonth = Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + step, 1) / 864e5; safeRender(); };
  const rebList = () => rebuildLeft(loadHist(), loadObj(REB_KEY));
  const rebMade = ([from, to]) => rebuildPlus(loadObj(MADE_KEY), (d) => d >= from && d <= to);
  const rebPlus = ([from, to]) => rebuildPlus(loadObj(REB_KEY), (d) => d >= from && d <= to);
  function rebuildFill(n, days) {
    const input = document.getElementById('detail-build-quantity');
    if (!input) return;
    rebDays = days;
    input.value = typeof window.fmtFull === 'function' ? window.fmtFull(n) : String(n);
    if (typeof input.oninput === 'function') input.oninput();
    safeRender();
  }
  function rebuildCal(recs, [from, to]) {
    const box = document.getElementById('cgp-rebp'), today = dayNo(histNow());
    box.hidden = rebMonth === null;
    document.getElementById('cgp-rebd').setAttribute('aria-expanded', String(!box.hidden));
    if (box.hidden) return;
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.k : '', sum = {};
    recs.forEach((r) => { const d = dayNo(r.t); sum[d] = (sum[d] || 0) + Object.values(r.ships).reduce((a, n) => a + n, 0); });
    const mk = (cls, text, k, label, fn) => { const b = el('button', cls, text); b.type = 'button'; b.dataset.k = k; if (label) { b.title = label; b.setAttribute('aria-label', label); } b.addEventListener('click', fn); return b; };
    const first = new Date(rebMonth * 864e5), y = first.getUTCFullYear(), m = first.getUTCMonth(), next = Date.UTC(y, m + 1, 1) / 864e5;
    const head = el('div', 'cgp-rebh'), grid = el('div', 'cgp-rebg'), list = el('div', 'cgp-rebl');
    const fwd = mk('', '›', 'n', 'Další měsíc', () => rebFlip(1));
    fwd.disabled = next > today;
    head.append(mk('', '‹', 'p', 'Předchozí měsíc', () => rebFlip(-1)), el('b', '', first.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric', timeZone: 'UTC' })), fwd);
    ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'].forEach((d) => grid.append(el('small', '', d)));
    for (let i = (first.getUTCDay() + 6) % 7; i > 0; i--) grid.append(el('span'));
    for (let d = rebMonth; d < next; d++) {
      const b = mk(sum[d] ? 'has' : '', String(d - rebMonth + 1), 'd' + d, rebName(d, today) + ': ' + (sum[d] ? fmt(sum[d]) + ' zničených lodí' : 'žádná zničená loď'), (e) => { rebDays = [e.shiftKey ? (rebDays || [today])[0] : d, d]; safeRender(); });
      b.disabled = d > today;
      b.setAttribute('aria-pressed', String(d >= from && d <= to));
      grid.append(b);
    }
    const gone = lostList(recs.filter((r) => dayNo(r.t) >= from && dayNo(r.t) <= to), rebPlus([from, to]));
    if (from === to) list.append(el('small', '', 'Víc dnů vybereš tažením.'));
    list.append(el('small', '', 'Zničené lodě ' + (from === to ? '' : rebName(from, today) + ' až ') + rebName(to, today) + (from === to ? '' : ', ' + rebCount([from, to])) + (gone.length ? ', celkem ' + fmt(gone.reduce((a, g) => a + g[1], 0)) + ' (klikni a vyplním počet)' : ': 0')));
    gone.forEach(([k, n, left, plus]) => { const b = mk('', CG_U[k][8] + ' ', 's' + k, '', () => { rebMonth = null; rebOpen(k, left, [from, to]); }); b.append(lostNode(n, left, plus)); list.append(b); });
    const bal = madeBal(shipsAdd(gone.map(([k, n]) => ({ [k]: n }))), rebMade([from, to]));
    if (bal.made) list.append(el('small', '', 'Vyrobeno lodí ' + fmt(bal.made) + ', rozdíl ' + signed(bal.made - bal.lost)));
    box.replaceChildren(head, grid, list);
    if (focus) [...box.querySelectorAll('[data-k]')].find((x) => x.dataset.k === focus)?.focus({ preventScroll: true });
  }
  function rebuildButton(u) {
    const max = document.getElementById('detail-max-btn');
    if (!max) return;
    let w = document.getElementById('cgp-rebw');
    if (!w) {
      w = el('div');
      w.id = 'cgp-rebw';
      const c = el('button', '', '📅'), b = el('button'), p = el('div');
      c.id = 'cgp-rebd';
      b.id = 'cgp-reb';
      p.id = 'cgp-rebp';
      c.type = b.type = 'button';
      c.title = 'Vybrat den nebo víc dnů, ze kterých chceš zničené lodě postavit';
      c.setAttribute('aria-label', c.title);
      c.setAttribute('aria-controls', p.id);
      c.addEventListener('click', () => { const x = new Date(rebRange()[1] * 864e5); rebMonth = rebMonth === null ? Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1) / 864e5 : null; safeRender(); });
      b.title = 'Vyplní, kolik těchto lodí jsi ve vybraných dnech ztratil a ještě sis je takto neobjednal. Když dáš Postavit, počet se sám odečte tady i ve widgetu Zničené a vyrobené. Postavit klikáš ty.';
      b.addEventListener('click', () => rebuildFill(Number(b.dataset.n), b.dataset.days.split(':').map(Number)));
      p.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); rebMonth = null; safeRender(); c.focus(); } });
      document.addEventListener('pointerdown', (ev) => { if (rebMonth !== null && !w.contains(ev.target)) { rebMonth = null; safeRender(); } });
      // Tažení přes dny. Kalendář se při něm překresluje, proto den pod ukazatelem hledám podle místa. Najetí na ‹ nebo › otočí měsíc.
      p.addEventListener('pointerdown', (ev) => { const k = ev.target.closest('[data-k^=d]'); if (k && ev.button === 0) { rebDrag = k.dataset.k; rebStart = Number(rebDrag.slice(1)); } });
      document.addEventListener('pointermove', (ev) => {
        if (rebDrag === null) return;
        if (!ev.buttons) { rebDrag = null; return; } // tlačítko pustil mimo okno
        const x = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('#cgp-rebp .cgp-rebg [data-k]:not(:disabled), #cgp-rebp .cgp-rebh [data-k]:not(:disabled)'), k = x ? x.dataset.k : '';
        if (k === rebDrag) return;
        rebDrag = k;
        if (k === 'p' || k === 'n') rebFlip(k === 'p' ? -1 : 1);
        else if (k) { rebDays = [rebStart, Number(k.slice(1))]; safeRender(); }
      });
      ['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, () => { rebDrag = null; }));
      w.append(c, b, p);
      max.parentElement.after(w);
    }
    w.hidden = u.meets_requirements === false;
    if (w.hidden) return;
    const days = rebRange(), recs = rebList(), mine = recs.filter((r) => dayNo(r.t) >= days[0] && dayNo(r.t) <= days[1]), n = mine.reduce((a, r) => a + (r.left[u.type] || 0), 0), b = document.getElementById('cgp-reb');
    b.disabled = !n;
    b.dataset.n = String(n);
    b.dataset.days = days.join(':');
    b.textContent = 'Postavit zničené ' + (days[0] === days[1] ? rebName(days[0]) : 'za ' + rebCount(days)) + ' (' + fmt(n) + ')';
    const seen = JSON.stringify([rebMonth, days, recs.length, lostList(mine, rebPlus(days)), rebMade(days)]); // psaní do počtu kalendář nepřekresluje
    if (seen !== rebSeen) { rebSeen = seen; rebuildCal(recs, days); }
  }

  // 4090689 → „4,09M“ (stejné značky jako hra: K, M, B, T)
  const short = (n) => {
    const a = Math.abs(n);
    for (const [u, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
      if (a >= u) return NUM2.format(n / u) + s;
    }
    return fmt(n);
  };
  // Záhlaví sloupce s řazením. s = { k, d }; klik na stejný sloupec otočí směr, jiný sloupec začne směrem def[k].
  const sortTh = (label, cls, k, s, def, redraw) => {
    const on = s.k === k;
    const th = el('th', (cls || '') + (on ? ' s' : ''));
    th.scope = 'col';
    if (!k) { th.textContent = label; return th; }
    const b = el('button', 'cgp-sort', label + (on ? (s.d < 0 ? ' ▼' : ' ▲') : ''));
    b.type = 'button';
    b.dataset.k = k;
    b.title = on ? 'Seřazeno ' + (s.d < 0 ? 'od největšího. Klik: od nejmenšího.' : 'od nejmenšího. Klik: od největšího.') : 'Seřadit podle sloupce ' + label;
    th.setAttribute('aria-sort', on ? (s.d < 0 ? 'descending' : 'ascending') : 'none');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (on) s.d = -s.d; else { s.k = k; s.d = def[k] || -1; }
      redraw();
    });
    th.append(b);
    return th;
  };

  const RES_ICON = { metal: 'metal', crystal: 'crystal', deuterium: 'deuterium' };

  // Čas dokončení v hodinách hry (server jde jinak než počítač); bez nich čas počítače.
  const doneAt = (secs) => {
    try {
      const now = getServerNow(); // eslint-disable-line no-undef
      return window.fmtTime(new Date(now.getTime() + secs * 1000), 'time');
    } catch (e) {
      return new Date(Date.now() + secs * 1000).toLocaleTimeString('cs-CZ');
    }
  };

  // Mřížka: [ikona] | cena jedné | součet | volné | zbude. h1/h2 = [nadpis, bublina], free = suroviny bez toho, co čeká ve frontě (1.46.0).
  function costGrid(h1, h2, one, sum, free, label) {
    const grid = el('div', 'cgp-grid');
    // N11: klik (nebo Enter) na mřížku zkopíruje cenu jako text, třeba pro alianci
    if (label && isOn('copy')) {
      grid.classList.add('cgp-copy');
      grid.tabIndex = 0;
      grid.setAttribute('role', 'button');
      grid.title = 'Klikni a cena se zkopíruje';
      const copy = () => {
        const txt = label + ': ' + RES.filter((r) => sum[r] > 0).map((r) => fmt(sum[r]) + ' ' + RES_CS[r]).join(' | ');
        const ok = () => { grid.dataset.copied = '1'; setTimeout(() => delete grid.dataset.copied, 1200); };
        if (navigator.clipboard) navigator.clipboard.writeText(txt).then(ok, () => prompt('Zkopíruj cenu:', txt));
        else prompt('Zkopíruj cenu:', txt);
      };
      grid.addEventListener('click', copy);
      grid.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(); } });
    }
    const cell = (text, cls, title) => { const c = el('div', 'cgp-c ' + (cls || ''), text); if (title) c.title = title; grid.append(c); };
    cell('', 'cgp-h');
    cell(h1[0], 'cgp-h', h1[1]);
    cell(h2[0], 'cgp-h', h2[1]);
    cell('Volné', 'cgp-h', 'Suroviny na planetě bez toho, co čeká ve frontě budov a výzkumu');
    cell('Zbude', 'cgp-h', 'Kolik volných surovin zůstane po tomhle nákupu');
    for (const r of RES) {
      if (!(one[r] > 0) && !(sum[r] > 0)) continue;
      const ic = el('div', 'cgp-c cgp-ic');
      ic.append(el('span', 'resource-icon ' + RES_ICON[r] + ' cgp-ri'));
      ic.title = RES_CS[r];
      grid.append(ic);
      cell(short(one[r]), 'cgp-cost', fmt(one[r]));
      cell(short(sum[r]), 'cgp-sum', fmt(sum[r]));
      const have = free[r] || 0, diff = have - sum[r];
      cell(short(have), have < 0 ? 'cgp-full' : '', fmt(have));
      cell(short(diff), diff >= 0 ? 'cgp-ok' : 'cgp-full', fmt(diff));
    }
    cell('MSU', 'cgp-ic cgp-mut', 'Hodnota v kovu (kurz ' + ratioText() + ')');
    cell(short(msu(one)), 'cgp-cost', fmt(msu(one)));
    cell(short(msu(sum)), 'cgp-sum', fmt(msu(sum)));
    cell('', 'cgp-ic');
    cell('', 'cgp-ic');
    return grid;
  }

  function factRow() {
    const facts = el('div', 'cgp-facts');
    const fact = (icon, text, cls, title) => { const f = el('span', 'cgp-fact ' + (cls || ''), icon + ' ' + text); if (title) f.title = title; facts.append(f); };
    return { facts, fact };
  }

  // Detail stavby (1.71.0): věta „mám na to?“, tenké pruhy a řádek s časem místo velké ceny hry. Tabulka, popis a odkaz hry jsou v Podrobnostech.
  // Prvky hry zůstávají na svém místě (hra do nich píše), třída cgp-dt je jen skryje. Jiná stavba stránky = nic nepřidat, zůstane detail hry.
  let dtDraw = null, dtTick = false;
  const dtParts = () => ['cgp-detail', 'cgp-dt-a', 'cgp-dt-m'].map((id) => document.getElementById(id));
  const detailOff = () => { dtDraw = null; dtParts().forEach((x) => { if (x) x.hidden = true; }); document.querySelector('.cgp-dt')?.classList.remove('cgp-dt'); };
  function detailParts(hostId) {
    const host = document.getElementById(hostId), grid = host && host.querySelector(':scope>.grid');
    if (!grid || grid.children.length < 3) return null;
    if (!document.getElementById('cgp-detail')) {
      const box = el('div'), act = el('div'), more = el('details');
      box.id = 'cgp-detail';
      act.id = 'cgp-dt-a';
      more.id = 'cgp-dt-m';
      act.append(el('span'), el('span')); // 🚚 Poslat | ➕ Do plánu
      more.append(el('summary', '', 'Podrobnosti'), el('div'));
      more.open = loadLayout().detail === 1;
      const flip = () => host.classList.toggle('cgp-dt-o', more.open);
      more.addEventListener('toggle', () => { flip(); saveLayout('detail', more.open ? 1 : 0); });
      flip();
      grid.children[2].append(act);
      grid.append(box);
      grid.after(more);
    }
    const [box, act, more] = dtParts();
    [box, act, more].forEach((x) => { x.hidden = false; });
    host.classList.add('cgp-dt');
    return { host, box, act, more };
  }
  // cost = celková cena, locked = chybí požadavky, meta() = [text, bublina, třída] do řádku pod pruhy, more = prvky do Podrobností
  function detailShow(hostId, { cost, locked, meta, more, plan }) {
    const d = detailParts(hostId);
    if (!d) return;
    dtDraw = () => {
      const hold = holdNow(), free = afterHold(liveRes(), hold.keep, cost), w = waitFor(cost, free, window.RESOURCE_FILL || {}, hold.keep), lack = RES.filter((r) => w.missing[r] > 0);
      const st = lack.length && !locked ? planState() : {}, me = st[activePlanet().id], left = zeroRes();
      lack.forEach((r) => { left[r] = Math.max(0, Math.ceil(w.missing[r] - (me ? me.inc[r] : 0))); });
      const fly = me && lack.length && !sumRes(left) ? Math.max(0, me.incAt - nowAbs()) / 3.6e6 : Infinity; // zbytek už letí
      const pick = me && sumRes(left) ? haulPlan(left, Object.values(st).filter((q) => q !== me && q.stock && q.coord !== me.coord).map((q) => ({ id: q.id, avail: q.avail })), 1).picks[0] : null;
      const head = el('div', 'cgp-dt-h' + (locked ? '' : !lack.length ? ' cgp-ok' : isFinite(Math.min(w.hours, fly)) ? ' cgp-soon' : ' cgp-full'),
        locked ? 'Nejdřív splň požadavky' : lack.length ? 'Chybí ' + lack.map((r) => short(Math.ceil(w.missing[r])) + ' ' + RES_GEN[r]).join(', ') : 'Máš na to');
      if (lack.length && !locked) head.append(' ', el('small', '', fly <= w.hours && isFinite(fly) ? 'přiletí za ' + fmtDur(fly) : isFinite(w.hours) ? 'budou za ' + fmtDur(w.hours) : 'samo nevyjde: ' + w.reason));
      const rows = RES.filter((r) => cost[r] > 0).map((r) => {
        const have = Math.max(0, free[r] || 0), row = el('div', 'cgp-dt-r' + (w.missing[r] > 0 ? ' no' : '')), ic = el('span', 'resource-icon ' + RES_ICON[r]), bar = el('span', 'cgp-dt-b'), fill = el('i'), num = el('b', '', short(cost[r]));
        const note = el('span', '', w.missing[r] > 0 ? 'máš ' + short(have) : 'zbude ' + short(have - cost[r]));
        ic.setAttribute('role', 'img');
        ic.setAttribute('aria-label', RES_SH[r]);
        ic.title = RES_SH[r];
        fill.style.width = Math.min(100, have / cost[r] * 100).toFixed(1) + '%';
        num.title = fmt(cost[r]);
        note.title = 'Volné ' + fmt(free[r] || 0) + (hold.n ? '. ' + holdText(hold) : '');
        bar.append(fill);
        row.append(ic, bar, num, note);
        return row;
      });
      const line = el('div', 'cgp-dt-i');
      line.append(...meta().map(([text, title, cls]) => { const x = el('span', cls || '', text); if (title) x.title = title; return x; }));
      patch(d.box, [head, ...rows, line]);
      const kids = [];
      if (pick) {
        const q = st[pick.id], a = el('a', 'cgp-btn', '🚚 Poslat ' + short(sumRes(pick.take)));
        a.href = transportHref(q.id, me.coord, pick.take);
        a.title = 'Otevře Transport z ' + q.label + ': ' + resText(pick.take) + '. Odešleš sám.';
        kids.push(a);
      }
      patch(d.act.firstChild, kids);
      d.host.classList.toggle('cgp-dt-s', !!pick); // hra má vlastní tlačítko „Dovézt chybějící“: dvě vedle sebe by mátla
    };
    dtDraw();
    d.more.lastChild.replaceChildren(...more);
    d.act.lastChild.replaceChildren(...(plan ? [plan] : []));
    if (!dtTick) { dtTick = true; every(10000, () => { if (dtDraw) dtDraw(); }); } // suroviny přibývají: věta ať nezůstane stará
  }

  // Loděnice / Obrana: cena 1 kusu | × počet | rozdíl; dole doba, max, náklad, kdy budou suroviny.
  function renderUnits(u, hostId) {
    if (!u || !u.cost) { detailOff(); return; }
    if (hostId === 'ship-detail') rebuildButton(u);
    const input = document.getElementById('detail-build-quantity');
    const raw = input ? input.value : '1';
    let qty = typeof window.parseQtyK === 'function' ? window.parseQtyK(raw) : parseNum(raw);
    if (!(qty > 0)) qty = 1;
    qty = Math.min(qty, 1e9);
    const total = {};
    for (const r of RES) total[r] = (u.cost[r] || 0) * qty;
    const live = liveRes(), hold = holdNow(), free = afterHold(live, hold.keep, total);
    const grid = costGrid(['1', 'Cena 1 kusu'], ['× ' + (qty > 99999 ? short(qty) : fmt(qty)), 'Cena ' + fmt(qty) + ' kusů (změň počet ve hře)'], u.cost, total, free, fmt(qty) + '× ' + (u.name || u.type));
    const { facts, fact } = factRow();
    // hra od 30. 11. 2026 staví levné jednotky pod 1 s rychleji → celkovou dobu ber ze hry („Celkem“), jinak počet × 1 kus
    const tot = document.getElementById('detail-total-time');
    const gameSecs = tot && !tot.classList.contains('hidden') ? hmsSec(tot.textContent) : 0;
    const secs = gameSecs > 0 ? gameSecs : (u.build_time_seconds || 0) * qty;
    const meta = secs > 0 ? [[fmtDur(secs / 3600), 'Doba stavby ' + fmt(qty) + ' kusů (bez fronty)']] : [];
    // u.max_affordable hry je strop jedné objednávky (100 000), Max hry ale dá až input.max: počítáme stejně jako Max
    const cap = Number(input && input.max) || Infinity, most = (res) => Math.min(cap, unitsFor(u.cost, res));
    if (isFinite(most(free))) fact('🔢', 'max ' + fmt(most(free)), 'cgp-mut', hold.n ? 'Kolik kusů zaplatíš a necháš suroviny pro frontu. Se vším, co je na planetě: ' + fmt(most(live)) : 'Kolik kusů zaplatíš teď');
    if (hold.n) fact('📋', 've frontě čeká ' + hold.n, 'cgp-mut', holdText(hold));
    if (u.max) fact('🔒', 'limit ' + fmt(u.max), 'cgp-mut', 'Nejvyšší povolený počet');
    if (u.stats && u.stats.cargo > 0 && u.boosted_cargo > 0) meta.push(['náklad ' + short(u.boosted_cargo * qty), 'Náklad ' + fmt(qty) + ' kusů (' + fmt(u.boosted_cargo) + ' na kus)']);
    // N10: lodě a obrana do plánu (počet kusů z pole hry)
    detailShow(hostId, { cost: total, locked: u.meets_requirements === false, meta: () => meta, more: [grid, facts], plan: isOn('plan') ? planButton(String(u.name || u.type), { q: qty }, total, u.type) : null });
  }

  // Max u pole „Úroveň“ (Budovy, Výzkum), stejné jako Max v Loděnici: ukáže nejvyšší úroveň za suroviny planety, klik ji vyplní. Vylepšit klikáš ty.
  // Hra bere suroviny za čekající položku až při jejím startu: co čeká ve frontě, se proto odečte (1.44.0, přání hráče).
  // Každá úroveň zabere jedno místo ve frontě (Budovy: maxQueueSize 10), víc úrovní než volných míst Max nenabídne.
  const holdNow = () => queueHold(loadObj(FSQ_KEY), activePlanet().id);
  const liveRes = () => (typeof window.getLiveResources === 'function' ? window.getLiveResources() : {});
  const liveFree = () => afterHold(liveRes(), holdNow().keep);
  const queueFree = () => {
    try { return PAGE === 'buildings' && maxQueueSize > 0 ? Math.max(0, maxQueueSize - queueCount) : Infinity; } catch (e) { return Infinity; } // eslint-disable-line no-undef
  };
  const holdText = (h) => [h.n ? 'Odečteno, co čeká ve frontě (' + h.what.join(', ') + '): kov ' + short(h.keep.metal) + ', krystal ' + short(h.keep.crystal) + ', deut ' + short(h.keep.deuterium) + '.' : '',
    h.miss ? h.miss + ' položek fronty neumím spočítat.' : '', h.unknown.length ? 'Frontu neznám celou: otevři ' + h.unknown.join(' a ') + '.' : '',
    Date.now() > h.until ? 'Frontu jsem četl před ' + fmtDur((Date.now() - Math.min(...h.ages)) / 3.6e6) + ' a další položka už mohla začít: otevři Budovy a Výzkum, ať je číslo čerstvé.' : ''].filter(Boolean).join(' ');

  // Horní lišta hry: pod množstvím řádek „volné“ = co je na planetě bez toho, co čeká ve frontě (1.46.0, přání hráče).
  // Řádek je vidět vždycky: bez něj nešlo poznat, jestli nic nečeká, nebo jestli notebook či telefon frontu nezná.
  // Podrobnosti jsou v bublině hry (šablona data-tip-tpl, hra z ní bublinu skládá každou sekundu).
  function freeBar() {
    const tpl = new Map(), full = (n) => (typeof window.fmtFull === 'function' ? window.fmtFull(n) : fmt(n));
    const fit = {}; // naposledy změřený text: měření šířky vynutí přepočet rozvržení
    addEventListener('resize', () => RES.forEach((r) => { fit[r] = ''; }));
    const draw = () => {
      const live = liveRes(), h = holdNow(), mark = freeMark(h, Date.now());
      for (const r of RES) {
        const val = document.getElementById('resource-' + r), tip = val && val.closest('[data-tip-tpl]');
        if (!val || live[r] == null) continue;
        if (tip && !tpl.has(r)) tpl.set(r, tip.getAttribute('data-tip-tpl'));
        let row = val.parentElement.querySelector('.cgp-free');
        if (!row) { row = el('span'); val.parentElement.append(row); }
        const left = live[r] - h.keep[r];
        put(row, 'className', 'cgp-free' + (left < 0 ? ' no' : ''));
        // malý notebook má na text jen 59 px, telefon 84–92 px: raději kratší text než uříznuté číslo (celé je v bublině)
        const num = mark === '?' ? '?' : short(Math.abs(left)), num1 = num.replace(/(,\d)\d+/, '$1'), ca = mark === '≈' ? '≈ ' : '', word = (left < 0 ? 'chybí ' : 'volné ') + ca, sign = ca + (left < 0 ? '−' : '');
        const key = word + num + val.textContent.length;
        if (fit[r] !== key || !row.firstChild) for (const [w, v] of [[word, num], [word, num1], [sign, num1], [sign, num.replace(/,\d+/, '')]]) {
          patch(row, [el('i', '', w), document.createTextNode(v)]);
          fit[r] = row.clientWidth ? key : ''; // skrytá lišta: změřit znovu, až bude vidět
          if (row.scrollWidth <= row.clientWidth) break;
        }
        const line = (k, v) => '<span class="tooltip-stats-label">' + k + '</span><span class="tooltip-stats-value">' + v + '</span>';
        if (tip) tip.setAttribute('data-tip-tpl', tpl.get(r) + '<div class="tooltip-title">Fronta</div>' + (mark === '?' ? '' : '<div class="tooltip-stats">' + line(h.n ? 'Čeká (' + h.what.join(', ') + ')' : 'Čeká', full(h.keep[r])) + line(left < 0 ? 'Chybí' : 'Volné', full(Math.abs(left))) + '</div>')
          + (mark ? '<div class="tooltip-stats-label">' + (mark === '?' ? 'Frontu na tomhle zařízení neznám.' : '≈ Číslo nemusí být přesné.') + '<br>Otevři ' + (h.unknown.join(' a ') || 'Budovy a Výzkum') + '.</div>' : ''));
      }
    };
    draw();
    every(5000, draw); // jen z uložených dat, žádný dotaz na server
    addEventListener('storage', (e) => { if (e.key === FSQ_KEY) draw(); }); // frontu přečetla jiná karta
  }
  let maxAgain = null;
  function maxButton(b, busy) {
    const input = document.getElementById('detail-target-level');
    if (!input) return;
    if (!maxAgain) every(10000, () => maxAgain()); // suroviny přibývají: Max ať nezůstane starý
    maxAgain = () => maxButton(b, busy);
    let x = document.getElementById('cgp-max');
    if (!x) {
      x = el('button', 'text-accent-blue font-semibold px-3 py-2 text-sm select-none whitespace-nowrap hover:text-accent-blue/80 cursor-pointer transition-colors border-l border-dark-500 rounded-r-lg');
      x.id = 'cgp-max';
      x.type = 'button';
      input.classList.remove('rounded-r-lg');
      input.classList.add('cgp-maxi'); // ať je i vedle Max vidět číslo
      input.after(x);
      input.parentElement.classList.add('cgp-lv');
      const arrow = (d, t, path) => {
        const a = el('button', 'cgp-lvb');
        a.type = 'button';
        a.title = t;
        a.setAttribute('aria-label', t);
        a.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + path + '"/></svg>';
        a.dataset.d = d;
        return a;
      };
      input.before(arrow(-1, 'O úroveň níž', 'M10 3 5 8l5 5'));
      input.after(arrow(1, 'O úroveň výš', 'm6 3 5 5-5 5'));
    }
    x.hidden = !b || !b.cost || b.at_max_level || b.meets_requirements === false;
    const arrows = input.parentElement.querySelectorAll('.cgp-lvb');
    arrows.forEach((a) => { a.hidden = x.hidden; });
    if (x.hidden) return;
    const from = b.effective_level != null ? b.effective_level : b.level;
    const free = queueFree();
    const top = () => maxLevel(b.type, from, b.cost, liveFree(), Math.min(b.max_level || Infinity, from + free));
    const to = top(), note = holdText(holdNow());
    x.disabled = to === from;
    x.textContent = to === from ? 'Max –' : 'Max ' + to;
    x.title = (!free ? 'Fronta je plná.' : to === from ? 'Na úroveň ' + (from + 1) + ' suroviny na planetě nestačí.' : 'Suroviny na planetě stačí až na úroveň ' + to + ' (+' + (to - from) + '). Klik ji vyplní.')
      + (free && to - from === free ? ' Volná místa ve frontě: ' + free + '.' : '') + (note ? ' ' + note : '');
    x.onclick = () => { input.value = String(Math.max(top(), from + 1)); safeRender(); };
    const cur = levelStep(input.value, 0, from, b.max_level);
    arrows.forEach((a) => {
      const go = () => levelStep(input.value, Number(a.dataset.d), from, b.max_level);
      a.setAttribute('aria-disabled', String(go() === cur)); // ne disabled: klávesnice by na kraji ztratila fokus
      a.onclick = () => { input.value = String(go()); safeRender(); };
    });
  }

  function renderDetail(b, hostId, secsNext, busy) {
    maxButton(b, busy);
    // neznámá položka: schovat starý detail, ať „Do plánu“ neuloží něco jiného
    if (!b || !b.cost || b.at_max_level) { detailOff(); return; }
    const from = b.effective_level != null ? b.effective_level : b.level;
    const next = from + 1;
    const input = document.getElementById('detail-target-level');
    let to = parseInt(input && input.value, 10);
    if (!(to >= next)) to = next;
    if (b.max_level) to = Math.min(to, b.max_level);
    to = Math.min(to, next + 99);
    let sum = rangeCost(b.type, from, to, b.cost);
    if (!sum) { sum = b.cost; to = next; } // neznámý vzorec: jen jedna úroveň
    const fill = window.RESOURCE_FILL || {};
    const hold = holdNow(), avail = afterHold(liveRes(), hold.keep, sum);

    const grid = costGrid(
      [String(next), 'Cena úrovně ' + next],
      [from + ' → ' + to, 'Součet úrovní ' + next + ' až ' + to + ' (změň pole Úroveň)'],
      b.cost, sum, avail, (b.name || b.type) + ' ' + from + ' → ' + to);

    // řádek pod pruhy: čas, energie, zisk dolu
    const { facts, fact } = factRow();
    const secs = rangeSeconds(b.type, secsNext || 0, to - from);
    const meta = [];
    const eNow = b.type === 'solar_plant' ? b.energy_production : b.energy_consumption;
    const eNext = b.type === 'solar_plant' ? b.next_energy_production : b.next_energy_consumption;
    if (eNext > 0) {
      const de = b.type === 'solar_plant' ? eNext - (eNow || 0) : -(eNext - (eNow || 0));
      meta.push(['⚡ ' + (de > 0 ? '+' : '') + short(de), 'Energie za úroveň ' + next]);
    }
    const time = () => (secs > 0 ? [[(to - next > 0 ? '≈ ' : '') + fmtDur(secs / 3600), 'Doba úrovní ' + next + '–' + to], busy ? ['začne po frontě', 'Fronta není prázdná'] : ['hotovo v ' + doneAt(secs), 'Když začneš teď (čas hry)']] : []);
    if (hold.n) fact('📋', 've frontě čeká ' + hold.n, 'cgp-mut', holdText(hold));

    // zisk dolu: hra dává produkci bez bonusů; bonusy planety dopočítáme poměrem skutečná / základní produkce
    const res = MINE_RES[b.type];
    if (res && b.next_production > b.production && b.production > 0) {
      const mult = fill[res] && fill[res].rate > 0 ? fill[res].rate / b.production : 1;
      const gain = (b.next_production - b.production) * mult;
      const days = roiDays(b.cost, gain, res);
      meta.push(['+' + short(gain) + ' ' + RES_CS[res] + '/h', 'Zisk úrovně ' + next + ' s bonusy planety: ' + fmt(gain)]);
      if (isFinite(days)) meta.push(['zaplatí se za ' + days.toFixed(1).replace('.', ',') + ' dne', 'Návratnost úrovně ' + next + ' (kurz ' + ratioText() + ')']);
    }

    // N10: přidat do plánu staveb (Přehled)
    // cena pro jinou planetu: vzorec škálovaný stejně jako skutečná cena hry na této planetě (sleva apod.)
    const lc = levelCost(b.type, from + 1);
    const costAt = PAGE === 'buildings' && lc ? (f, t) => {
      const first = levelCost(b.type, f + 1);
      if (!first) return null;
      const anchor = {};
      RES.forEach((r) => { anchor[r] = lc[r] > 0 && b.cost[r] >= 0 ? first[r] * (b.cost[r] / lc[r]) : first[r]; });
      return rangeCost(b.type, f, t, anchor);
    } : null;
    detailShow(hostId, { cost: sum, locked: b.meets_requirements === false, meta: () => [...time(), ...meta], more: [grid, facts], plan: isOn('plan') ? planButton(String(b.name || b.type), { from, to }, sum, b.type, costAt) : null });
  }

  // ---------- N4: nejlepší důl ze všech planet ----------
  // Budovy každé planety uloží své doly (zisk s bonusy planety, cena); Impérium je seřadí podle návratnosti.

  const MINES_KEY = 'cgplus:mines:' + UNI;
  const loadMines = () => {
    try {
      const o = JSON.parse(localStorage.getItem(MINES_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };

  function recordMines() {
    let data;
    try { data = buildingsData; } catch (e) { return; } // eslint-disable-line no-undef
    const fill = window.RESOURCE_FILL;
    const pl = activePlanet();
    if (!Array.isArray(data) || !fill || !pl.id) return;
    const rows = [];
    data.forEach((b) => {
      const res = MINE_RES[b.type];
      if (!res || !b.cost || b.at_max_level || !(b.production > 0) || !(b.next_production > b.production)) return;
      const mult = fill[res] && fill[res].rate > 0 ? fill[res].rate / b.production : 1;
      const from = b.effective_level != null ? b.effective_level : b.level;
      rows.push({ type: b.type, name: String(b.name || b.type), from, res, gain: (b.next_production - b.production) * mult, cost: { metal: b.cost.metal || 0, crystal: b.cost.crystal || 0, deuterium: b.cost.deuterium || 0 } });
    });
    const all = loadMines();
    all[pl.id] = { t: Date.now(), pn: pl.label, rows };
    try { localStorage.setItem(MINES_KEY, JSON.stringify(all)); } catch (e) { /* nic */ }
  }

  const mineList = (ids = planetLinks().map(planetIdOf)) => {
    const all = loadMines(), list = [], lv = loadObj(LV_KEY);
    const names = Object.fromEntries(planetLinks().map((a) => [planetIdOf(a), planetLabel(a)]));
    for (const [pid, rec] of Object.entries(all)) {
      if (!rec || !Array.isArray(rec.rows) || typeof rec.t !== 'number') continue;
      if (ids.length && !ids.includes(pid)) continue; // planeta už není tvoje
      rec.rows.forEach((m) => {
        if (!m || typeof m.gain !== 'number' || !m.cost || !RATIO[m.res]) return;
        if (lv[pid] && lv[pid][m.type] > m.from) return; // důl je už vyšší (nebo se staví): cena i zisk jsou staré
        list.push({ pid, pn: names[pid] || String(rec.pn || ''), t: rec.t, ...m, days: roiDays(m.cost, m.gain, m.res) });
      });
    }
    return list;
  };
  function bestMines() {
    const cont = document.querySelector('.empire-container');
    if (!cont) return;
    const list = mineList(empireIds());
    const box = el('div', 'cgp-spy cgp-mines');
    const head = el('div', 'cgp-spy-bar');
    head.append(el('b', '', 'Nejlepší doly (návratnost, kurz ' + ratioText() + ')'), el('span', 'cgp-mut', 'Data z Budov každé planety. Otevři Budovy planety, ať je tu.'));
    box.append(head);
    if (list.length) {
      list.sort((a, b) => a.days - b.days);
      const wrap = el('div', 'cgp-spy-tw');
      const t = el('table', 'cgp-spy-t');
      const hr = el('tr');
      [['Planeta', 'l'], ['Důl', 'l'], ['Úroveň', ''], ['Zisk / h', ''], ['Cena (MSU)', ''], ['Návratnost', 's'], ['Data', '']].forEach(([h, c]) => hr.append(el('th', c, h)));
      t.append(hr);
      list.slice(0, 15).forEach((m, i) => {
        const tr = el('tr', i === 0 ? 'top' : '');
        const ago = (Date.now() - m.t) / 3600000;
        [[m.pn || '#' + m.pid, 'l'], [m.name, 'l'], [m.from + ' → ' + (m.from + 1), ''], ['+' + fmt(m.gain) + ' ' + RES_CS[m.res], 'cgp-ok'], [short(msu(m.cost)), ''],
          [isFinite(m.days) ? m.days.toFixed(1).replace('.', ',') + ' dne' : '—', 'cgp-loot'], [ago < 1 ? 'teď' : 'před ' + fmtDur(ago), 'cgp-mut']]
          .forEach(([v, c]) => tr.append(el('td', c, v)));
        t.append(tr);
      });
      wrap.append(t);
      box.append(wrap);
    }
    (cont.closest('.empire-scroll') || cont).after(box);
  }

  // ---------- N9: náklad vracejících se flotil ----------
  // Sečte suroviny z bublin řádků lišty, které letí domů (šipka doleva), a ukáže je v záhlaví lišty.

  // řádky lišty flotil, které letí domů (čtečka readFleetRow je níž; volá se až po startu)
  const backRows = () => fleetRows().filter((f) => f && f.back);
  // Náklad, který letí na moje planety: transport a rozmístění na cíl, kořist s vracející se flotilou. Každá flotila jednou (lišta ukazuje let tam i zpět).
  const cargoRows = () => {
    const own = new Set(planetLinks().map((a) => coordKey(a.textContent))), seen = new Set();
    return fleetRows().slice().sort((a, b) => !!a.back - !!b.back).filter((f) => {
      if (f.ally || !(f.cargo > 0) || (f.id && seen.has(f.id)) || (!f.back && (f.atk || !own.has(f.to)))) return false;
      if (f.id) seen.add(f.id);
      return true;
    });
  };

  function cargoBack() {
    const btn = [...document.querySelectorAll('button')].find((x) => /toggleFleetBar/.test(x.getAttribute('onclick') || ''));
    const host = btn && btn.querySelector('span');
    if (!host) return;
    const tag = el('span', 'cgp-cargo');
    host.append(tag);
    const draw = () => {
      const sum = { metal: 0, crystal: 0, deuterium: 0 };
      const now = nowAbs(); // řádek v liště zůstane chvíli i po přistání
      backRows().filter((f) => f.at > now).forEach((f) => RES.forEach((k) => { sum[k] += f.cargoRes[k]; }));
      const any = RES.some((k) => sum[k] > 0);
      tag.hidden = !any;
      tag.textContent = any ? '↩ ' + RES.map((k) => short(sum[k])).join(' · ') : '';
      tag.title = any ? 'Flotily přivezou domů: ' + RES.map((k) => fmt(sum[k]) + ' ' + RES_CS[k]).join(', ') : '';
    };
    draw();
    every(15000, draw); // jen přepočet z lišty na stránce
  }

  // ---------- Rádce růstu: sběr dat ze stránek ----------
  // Jen čtení stránky (pravidlo 7). Volá se jen se zapnutým rádcem; klíče cgplus:radce:* nejsou v zálohách, dají se znovu sebrat (kromě radce:skip = vynechané planety, volba hráče).
  const RADCE_KEY = (p) => 'cgplus:radce:' + p + ':' + UNI;
  const pageText = (cont) => (cont && cont.textContent ? cont.textContent : '').replace(/\s+/g, ' ');

  // Budovy planety: ceny, produkce, energie, doby, úrovně + sklady a zásoba z horní lišty.
  function recordRadceBuildings() {
    let data;
    try { data = buildingsData; } catch (e) { return; } // eslint-disable-line no-undef
    const pl = activePlanet();
    if (!Array.isArray(data) || !pl.id) return;
    const fillIn = window.RESOURCE_FILL || {};
    const live = typeof window.getLiveResources === 'function' ? window.getLiveResources() : null;
    const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const lv = {}, rows = {}, names = {};
    let busyType = '';
    data.forEach((b) => {
      if (!b || !/^[a-z_]+$/.test(b.type || '')) return;
      // shortcut: úroveň = level (hotová); rozestavěnou úroveň rádce bere z busy, ne z lv
      lv[b.type] = num(b.level);
      if (typeof b.name === 'string') names[b.type] = b.name; // pro odměny misí „+1 <jméno>“
      const c = b.cost || {};
      rows[b.type] = { cost: { metal: num(c.metal), crystal: num(c.crystal), deuterium: num(c.deuterium) }, sec: num(b.construction_time_seconds), nl: num(b.next_level), prod: num(b.production), next: num(b.next_production), en: num(b.energy_consumption), nextEn: num(b.next_energy_consumption) };
      if (b.is_upgrading) busyType = b.type;
    });
    const fill = {};
    RES.forEach((k) => { fill[k] = { rate: num(fillIn[k] && fillIn[k].rate), cap: num(fillIn[k] && fillIn[k].cap) }; });
    const stock = {};
    RES.forEach((k) => { stock[k] = live ? num(live[k]) : 0; });
    // konec stavby: čas z Impéria (cgplus:timers:), jinak odhad podle doby stavby; 0 = nic nestaví
    let busy = 0;
    if (busyType) {
      const tEnd = Number((loadTimers()[pl.id] || {}).building) || 0;
      busy = tEnd > nowAbs() ? tEnd : 0;
    }
    // celá fronta: hotová úroveň + 1 až effective_level (úroveň i s frontou). Doba řádku patří k next_level, starší úrovně jsou kratší.
    // shortcut: pořadí různých budov ve frontě a vliv robotů nečteme, časy dalších položek jsou odhad (est); přesné má Impérium
    const queue = [];
    data.slice().sort((a, b) => ((b && b.type) === busyType) - ((a && a.type) === busyType)).forEach((b) => {
      const r = b && rows[b.type];
      if (!r) return;
      for (let L = lv[b.type] + 1; L <= num(b.effective_level) && queue.length < RADCE_QMAX; L++) queue.push({ type: b.type, L, sec: r.sec * Math.pow(RADCE_COST_F[b.type] || 2, L - (r.nl || L)) });
    });
    if (busyType && !busy) busy = nowAbs() + (queue.length ? queue[0].sec : rows[busyType].sec) * 1000;
    let end = busy;
    queue.forEach((q, i) => { end = i || !busy ? (end || nowAbs()) + q.sec * 1000 : busy; q.end = end; delete q.sec; });
    const all = loadObj(RADCE_KEY('b'));
    all[pl.id] = { t: Date.now(), pn: pl.label, lv, rows, fill, stock, busy, busyType, names, queue, est: queue.length > 1 };
    saveObj(RADCE_KEY('b'), all);
  }

  // Impérium: energie každé planety z hlavičky sloupce („Energie: 970“); sloupce se k planetám berou stejně jako jinde (podle odkazu planety).
  function recordRadceEnergy() {
    const out = { t: Date.now() };
    let n = 0;
    document.querySelectorAll('.empire-col').forEach((col) => {
      const a = col.querySelector('.empire-planet-name a[href*="planet="]');
      const id = a ? planetIdOf(a) : null;
      const e = parseEnergy(col.textContent);
      if (id && Number.isFinite(e)) { out[id] = { energy: e }; n++; }
    });
    if (n) saveObj(RADCE_KEY('e'), out);
  }

  // Impérium: položky fronty z bubliny u odpočtu: [{ type ('' = neznámé jméno), L, end }]. Časy v bublině jsou text v hodinách serveru:
  // konec položky = odpočet první položky + rozdíl časů v bublině.
  const radceNorm = (s) => String(s || '').replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  function empQueue(cd, byName) {
    const end0 = Number(cd && cd.getAttribute('data-target')) || 0, out = [];
    if (!(end0 > 0)) return out;
    // DOMParser: obsah bubliny se jen čte, nic z něj se nespustí ani nenačte
    const tip = cd.closest('[data-tooltip-rich]'), doc = tip ? new DOMParser().parseFromString(tip.getAttribute('data-tooltip-rich') || '', 'text/html') : null;
    const sp = doc ? [...doc.querySelectorAll('div[style*="grid"] > span')] : [];
    const ts = (s) => { const m = /(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN; };
    let t0 = NaN;
    for (let i = 0; i + 1 < sp.length; i += 2) {
      const t = ts(sp[i + 1].textContent);
      if (Number.isNaN(t0)) t0 = t;
      if (!Number.isFinite(t - t0)) continue;
      out.push({ type: byName[radceNorm(sp[i].firstChild ? sp[i].firstChild.textContent : '')] || '', L: parseInt((/(\d+)\s*$/.exec(sp[i].textContent) || [])[1], 10) || 0, end: end0 + (t - t0) });
    }
    return out;
  }

  // Impérium: obnoví záznam každé planety, která už má záznam z Budov (ceny). Úrovně, zásoba, příjem, sklady a stavební fronta.
  // rows = řádky od kovu (0–2 zásoba, 3–5 za hodinu, 9–11 sklad, jako v empire()), řádky před base = Fronty.
  function recordRadceFromEmpire(allRows, base, rows, vals) {
    const ids = empireIds();
    if (!ids.length || ids.some((x) => !x)) return;
    const col = (i) => vals(rows[i]).slice(1);
    const s = [0, 1, 2].map(col), r = [3, 4, 5].map(col), c = [9, 10, 11].map(col);
    const q = allRows.slice(0, base).find((x) => x.querySelector('.empire-label-cell .building-icon.robotics_factory'));
    const qc = q ? [...q.querySelectorAll('.empire-value-cell')].slice(1) : [];
    // nesedí sloupce nebo chybí Fronty: nic neukládat (planeta by vypadala volná)
    if ([...s, ...r, ...c, qc].some((a) => a.length !== ids.length)) return;
    const lvs = empireLevels(allRows, ids), all = loadObj(RADCE_KEY('b')), t = Date.now();
    ids.forEach((id, i) => {
      const fill = {}, stock = {};
      RES.forEach((k, j) => { fill[k] = { rate: r[j][i], cap: c[j][i] }; stock[k] = s[j][i]; });
      const cd = qc[i].querySelector('.empire-queue-countdown'), ic = cd && cd.parentElement.querySelector('.building-icon');
      const names = Object.fromEntries(Object.entries((all[id] && all[id].names) || {}).map(([k, nm]) => [radceNorm(nm), k])), queue = empQueue(cd, names);
      const rec = radceFromEmpire(all[id], { lv: lvs[id], fill, stock, busy: Number(cd && cd.getAttribute('data-target')) || 0, busyType: ic ? ic.classList[1] : '',
        queue: queue.every((q) => q.type && q.L > 0) ? queue : [] }, t); // neznámá položka: raději žádná fronta než půlka
      if (rec) all[id] = rec;
    });
    saveObj(RADCE_KEY('b'), all);
  }

  // Impérium: úrovně výzkumů (buňka Součet) a fronta výzkumu (bublina u odpočtu: názvy, úrovně a časy konce položek).
  function recordRadceResearchFromEmpire(allRows, base) {
    const lv = {}, byName = {}, norm = radceNorm;
    allRows.forEach((r) => {
      const ic = r.querySelector('.empire-label-cell .research-icon'), c = r.querySelector('.empire-value-cell'), k = ic && ic.classList[1];
      if (!k || !/^[a-z_]+$/.test(k) || !c) return;
      const L = parseLevel(c.textContent);
      if (L >= 0) lv[k] = L;
      byName[norm(r.querySelector('.empire-label-cell [data-tooltip]')?.getAttribute('data-tooltip'))] = k;
    });
    const q = allRows.slice(0, base).find((x) => x.querySelector('.empire-label-cell .building-icon.research_lab'));
    if (!Object.keys(lv).length || !q) return; // bez fronty nevíme, co běží: nic neukládat
    const busy = {}, to = {}, ends = [], cd = q.querySelector('.empire-queue-countdown'), end0 = Number(cd && cd.getAttribute('data-target')) || 0;
    if (end0 > 0) {
      for (const q of empQueue(cd, byName)) {
        ends.push(q.end);
        if (q.type) { busy[q.type] = q.end; to[q.type] = q.L; } // víc úrovní stejného výzkumu: platí poslední
      }
      const k0 = cd.parentElement.querySelector('.research-icon')?.classList[1]; // bez bubliny aspoň první položka podle ikonky
      if (k0 && !busy[k0]) busy[k0] = end0;
      if (!ends.length) ends.push(end0);
    }
    const rec = radceResearchFromEmpire(loadObj(RADCE_KEY('r')), { lv, busy, to, ends }, Date.now());
    if (rec) saveObj(RADCE_KEY('r'), rec);
  }

  // Výzkum: stav všech výzkumů účtu. Stránky Výzkum a Lodě mají každá jinou část, proto se záznamy slučují.
  function recordRadceResearch() {
    let src;
    try { src = typeof researchesByType !== 'undefined' ? researchesByType : null; } catch (e) { return; } // eslint-disable-line no-undef
    if (!src || typeof src !== 'object') return;
    const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const old = loadObj(RADCE_KEY('r'));
    const list = old.list && typeof old.list === 'object' ? old.list : {};
    const endAll = Number(loadTimers()._research) || 0;
    // fronty hry: konec poslední položky každé běžící fronty a počet front; bez nich platí konce výzkumů
    let lns = null, q = 0;
    try { lns = lanesData.map((l) => ({ i: l.index, end: Date.parse(l.lastFinishesAt) })).filter((l) => l.end > 0); } catch (e) { /* stránka bez front */ } // eslint-disable-line no-undef
    try { q = num(laneCounts.length); } catch (e) { /* stránka bez front */ } // eslint-disable-line no-undef
    (Array.isArray(src) ? src : Object.values(src)).forEach((r) => {
      if (!r || !/^[a-z_]+$/.test(r.type || '')) return;
      const c = r.cost || {};
      const sec = num(r.research_time_seconds), nx = Math.max(num(r.level) + 1, num(r.next_level)), ln = lns && lns.find((l) => l.i === r.lane);
      list[r.type] = {
        level: num(r.level), to: r.is_researching ? nx - 1 : 0, refL: nx, // cena ve hře patří k next_level, i když je výzkum ve frontě
        eff: num(r.effective_level != null ? r.effective_level : r.level),
        cost: { metal: num(c.metal), crystal: num(c.crystal), deuterium: num(c.deuterium) },
        req: r.requirements && typeof r.requirements === 'object' ? r.requirements : {}, sec,
        busy: r.is_researching ? (ln ? ln.end : endAll > nowAbs() ? endAll : nowAbs() + sec * 1000) : 0,
        name: typeof r.name === 'string' ? r.name : '',
      };
    });
    saveObj(RADCE_KEY('r'), { t: Date.now(), list, q: q || num(old.q), lanes: lns ? lns.map((l) => l.end) : Object.values(list).map((r) => num(r && r.busy)).filter((x) => x > nowAbs()) });
  }

  // Úroveň velitele: ikony nahradíme značkami ([metal], [bi-lock-fill]), ať je z textu poznat surovina i stav karty.
  function recordRadceMissions() {
    const root = document.querySelector('main');
    if (!root || !root.cloneNode) return;
    const cl = root.cloneNode(true);
    cl.querySelectorAll('.resource-icon').forEach((ic) => {
      const k = [...ic.classList].find((x) => RES.includes(x)) || 'undefined';
      ic.replaceWith(' [' + k + '] ');
    });
    cl.querySelectorAll('i.bi').forEach((ic) => {
      const k = [...ic.classList].find((x) => /^bi-/.test(x));
      ic.replaceWith(k ? ' [' + k + '] ' : ' ');
    });
    const m = parseMissions(pageText(cl));
    const done = /Všechny mise dokončeny/i.test(pageText(cl)); // 50/50: žádná další mise, nic k vyzvednutí
    if (!m.claim && !m.next.length && !done) return; // nic nepoznáno (jiné rozvržení): starý záznam nepřepisovat
    saveObj(RADCE_KEY('m'), { t: Date.now(), claim: m.claim, next: m.next, done: done && !m.claim && !m.next.length });
  }

  function recordRadceAcademy() {
    const a = parseAcademy(pageText(document.querySelector('main')));
    if (a) saveObj(RADCE_KEY('a'), { t: Date.now(), ...a });
  }

  // Náklad flotil, které letí domů: kam a kdy přiletí a co vezou (jen s nákladem).
  // U vracejícího se řádku je to = cíl (pirát, expedice; jako v attackStatus), domov je from (⚠️ ověřit ve hře); radceStateOf zkusí obě.
  function recordRadceCargo() {
    if (!document.getElementById('fleet-bar')) return; // bez lišty nevíme nic: starý záznam nechat
    // transport: patří cíli, proto bez from; u návratu je domov from
    const list = cargoRows().map((f) => ({ from: f.back ? f.from : '', to: f.to, at: f.at, res: { ...f.cargoRes } }));
    let old = null;
    try { old = JSON.parse(localStorage.getItem(RADCE_KEY('c')) || 'null'); } catch (e) { /* vadný záznam: bez přistálého nákladu */ }
    try { localStorage.setItem(RADCE_KEY('c'), JSON.stringify(radceCargoMerge(old, list, nowAbs()))); } catch (e) { /* nic */ }
  }

  // ---------- Rádce růstu: stav a vzhled A (Navigátor) ----------
  // Jeden stav pro oba vzhledy. Planety účtu = seznam planet vpravo, bez něj id z Impéria.
  function radceState(now) {
    let known = planetLinks().map((a) => ({ id: planetIdOf(a), name: (a.querySelector('.truncate')?.textContent || '').trim(), coord: coordKey(a.textContent) })).filter((p) => p.id);
    if (!known.length) known = Object.keys(loadPlanets()).map((id) => ({ id, name: '', coord: '' }));
    const raw = (k) => { try { return JSON.parse(localStorage.getItem(RADCE_KEY(k)) || 'null'); } catch (e) { return null; } };
    const st = radceStateOf({ b: raw('b'), e: raw('e'), r: raw('r'), m: raw('m'), a: raw('a'), c: raw('c'), skip: raw('skip'), pl: loadPlanets(), tm: loadTimers(), known, days: loadStats().days, today: statToday(), dev: Date.now(), style: radceCfg(SETTINGS).style,
      icon: Object.fromEntries(planetLinks().map((a) => [planetIdOf(a), !!a.querySelector(ICON_BUILD)])) }, now);
    const ids = new Set(st.planets.concat(st.missing).map((p) => String(p.id))); // vynechané planety ne
    st.plan = isOn('plan') ? Object.fromEntries(Object.values(planState()).filter((p) => p.steps.length && ids.has(p.id)).map((p) => [p.id, p.steps])) : {};
    return st;
  }
  let radceAgain = () => {}; // změna plánu: přepočítat i rádce
  // Kapsle, okno i boční widget chtějí totéž: spočítat jednou, výsledek platí 15 s.
  let radceMemo = null;
  const radceCalc = (fresh) => {
    const now = nowAbs();
    if (fresh || !radceMemo || !(now - radceMemo.now < 15000)) {
      const st = radceState(now);
      radceDup = radceDupOf(st.every);
      radceMemo = { now, st, out: radceNow(st) };
    }
    return radceMemo;
  };
  const radceLabel = (a) => {
    if (!a) return '';
    const L = a.L > 0 ? ' ' + a.L : '';
    if (a.kind === 'b' || a.kind === 'r' || a.kind === 'col') return (RADCE_NAME[a.type] || a.name || (typeof a.type === 'string' && a.type) || 'Stavba') + L;
    if (a.kind === 'mis') return 'Mise' + L + ' splněna';
    if (a.kind === 'kol') return 'Kolonizace nové planety';
    return typeof a.why === 'string' && a.why ? a.why : 'Krok plánu';
  };
  // celý krok: u fronty všechny budovy s cílovou úrovní, „Loděnice na 16 (3 úrovně), Důl na kov 51“
  const radceWhat = (it) => (it.plan ? '📋 ' : '') + (it.queue && it.queue.length ? it.queue.map((x) => (x.n > 1 ? radceLabel(x).replace(/ (\d+)$/, ' na $1') + ' (' + plural(x.n, 'úroveň', 'úrovně', 'úrovní') + ')' : radceLabel(x))).join(', ') : radceLabel(it.act));
  const radceFirst = (it) => (it.queue && it.queue[0]) || it.act;
  // jen odkaz na stránku hry (pravidlo 7); highlight budovu ve hře rovnou otevře, #cgp-lv vyplní její cílovou úroveň (radceFill)
  const radceHref = (a) => {
    const pid = /^\d+$/.test(String(a.pid)) ? String(a.pid) : '';
    const q = pid ? '?planet=' + pid + (/^[a-z_]+$/.test(a.type || '') ? '&highlight=' + a.type : '') : '';
    if (a.kind === 'b') return pid ? '/' + UNI + '/buildings' + q + (q.includes('&') && a.L > 0 ? '#cgp-lv=' + a.type + ':' + a.L : '') : '';
    if (a.kind === 'e') return '/' + UNI + '/empire#cgp-radce'; // Impérium načte stavy planet a rádce se tam sám otevře
    if (a.kind === 'r' || a.kind === 'col') return '/' + UNI + '/' + (a.pg || 'researches') + q;
    if (a.kind === 'claim' || a.kind === 'mis') return '/' + UNI + '/leveling';
    if (a.kind === 'acad') return '/' + UNI + '/academy';
    if (a.kind === 'kol') return '/' + UNI + '/galaxy';
    return '';
  };
  // Budovy z odkazu rádce: otevře budovu a vyplní cílovou úroveň. Vylepšit klikáš ty (pravidlo 7).
  function radceFill() {
    const go = () => {
      const m = /^#cgp-lv=([a-z_]+):(\d{1,2})$/.exec(location.hash);
      if (!m) return;
      history.replaceState(history.state, '', location.pathname + location.search); // po F5 nebo zadání už nevyplňovat
      const tile = [...document.querySelectorAll('.custom-grid-item[data-type]')].find((x) => x.dataset.type === m[1]), input = document.getElementById('detail-target-level');
      if (!tile || !input || typeof window.selectBuilding !== 'function') return;
      if (!tile.classList.contains('selected')) window.selectBuilding(m[1]); // druhé zavolání by detail zavřelo
      if (Number(m[2]) >= (Number(input.min) || 1)) { input.value = m[2]; safeRender(); } // nižší = už je ve frontě
    };
    addEventListener('hashchange', go); // klik na odkaz, když už na Budovách jsi
    go();
  }
  // Jeden klik: Impérium (stavy všech planet) a zpátky do rádce s čerstvými daty
  const radceLoad = (cls) => {
    const a = el('a', cls, '⟳ Načíst stavy planet');
    a.href = radceHref({ kind: 'e' });
    a.title = 'Otevře Impérium, přečte stavy všech planet a rádce se znovu otevře';
    a.setAttribute('data-k', 'load');
    a.addEventListener('click', (e) => {
      if (PAGE !== 'empire' || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); // na Impériu by se změnilo jen #, stránka by se nenačetla
      history.replaceState(history.state, '', '#cgp-radce');
      location.reload();
    });
    return a;
  };
  const radceWait = (min) => (Number.isFinite(min) ? 'za ' + (min < 60 ? min + ' min' : fmtDur(min / 60)) : 'nestihneš za 7 dní');
  const radcePts = (p) => '+' + (p < 1 ? '<1' : fmt(p)) + ' b.';
  // Více planet stejného jména (např. „Kolonie“) se rozliší souřadnicí.
  let radceDup = new Set();
  const radceShort = (name) => {
    const s = String(name || ''), b = s.replace(/\s*\[\d+:\d+:\d+\]\s*$/, '');
    return radceDup.has(b) ? s.replace(/\s*\[(\d+:\d+:\d+)\]\s*$/, ' $1') : b;
  };
  const radceDupOf = (planets) => {
    const seen = new Set(), dup = new Set();
    for (const p of planets) { const b = String(p.name || '').replace(/\s*\[\d+:\d+:\d+\]\s*$/, ''); (seen.has(b) ? dup : seen).add(b); }
    return dup;
  };

  function radceUi() {
    const B = radceCfg(SETTINGS).view === 'B'; // vzhled B (Fronty): stejná kapsle, stav i přepočet; jiný text a panel
    const tb = document.querySelector('.cgp-tb');
    if (!tb) return;
    const cap = el('button', 'radce');
    cap.type = 'button';
    cap.setAttribute('aria-haspopup', 'dialog');
    const fl = tb.querySelector('.fl');
    if (fl) fl.before(cap); else tb.append(cap);
    let st = null, out = { items: [], todo: [] }, sim = null, wrap = null, box = null;
    const pick = () => radcePick(out.items);
    // planety s čerstvými daty a z nich ty, kde nic nestaví (stejné pro kapsli i panel)
    const idleOf = (now) => {
      const fresh = st.planets.filter((p) => now - p.t <= RADCE_STALE);
      return { fresh, idle: fresh.filter((p) => !(p.busyUntil > now)) };
    };
    const planetN = (n) => (n === 1 ? '1 planeta může' : n < 5 ? n + ' planety můžou' : n + ' planet může');
    const stoji = (idle) => '⛔ ' + (idle.length === 1 ? radceShort(idle[0].name) + ' stojí' : idle.length + (idle.length < 5 ? ' planety stojí' : ' planet stojí'));
    const paintCap = () => {
      if (B) {
        // stejná věta jako nahoře v panelu Osa: kolik planet může stavět teď, jinak kdy další
        const { fresh, idle } = idleOf(nowAbs()), ax = radceAxis(st, out.items);
        const go = ax.rows.filter((r) => r.kind === 'go' && r.act.kind !== 'claim');
        const next = ax.rows.filter((r) => r.kind === 'soon' || r.kind === 'wait').map((r) => r.min);
        cap.className = 'radce ' + (ax.ready ? 'go' : next.length ? 'soon' : idle.length ? 'warn' : fresh.length ? 'go' : 'soon');
        cap.textContent = ax.ready ? '▶ ' + (ax.ready === 1 ? radceShort(go[0].name) + ' může' : planetN(ax.ready)) + ' stavět'
          : next.length ? '⏳ Další stavba ' + radceWait(Math.min(...next))
            : idle.length ? stoji(idle) : fresh.length ? '✓ fronty běží' : '▶ ' + (out.todo[0] || 'Rádce: otevři Budovy planety');
        cap.title = 'Rádce růstu: kdy může která planeta stavět (odhad). Klik otevře osu.';
        return;
      }
      const it = pick(), { idle } = idleOf(nowAbs());
      const ready = !!it && !(it.waitMin > 0);
      cap.className = 'radce ' + (ready ? 'go' : 'soon');
      cap.textContent = it ? '▶ ' + (ready ? 'Teď' : radceWait(it.waitMin).replace(/^z/, 'Z')) + ': ' + (it.plan ? '📋 ' : '') + radceLabel(radceFirst(it)) + ' · ' + radceShort(it.name)
        : idle.length ? stoji(idle)
          : out.todo.length ? '▶ ' + out.todo[0] : !st.planets.length ? '▶ Rádce: otevři Budovy planety' : '▶ Fronty běží';
      cap.title = 'Rádce růstu: co dělat teď (odhad). Klik otevře plán na 7 dní.';
    };
    const close = () => { if (wrap) wrap.remove(); wrap = null; cap.focus(); };
    const row = (k, href, n, label, sub, mono, pts, warn) => {
      const r = el(href ? 'a' : 'div', 'cgp-rd-s');
      if (href) { r.href = href; r.setAttribute('data-k', k); }
      const w = el('span', warn ? 'w' : '', label);
      if (sub) w.append(el('small', '', sub));
      if (warn) w.append(el('small', 'cgp-rd-warn', String(warn))); // dlouhé varování se zalomí pod název, ne do úzkého sloupce
      const m = el('span', 'cgp-rd-m', mono);
      if (mono) m.title = mono;
      r.append(el('span', 'n', n), w, m, el('span', 'cgp-rd-m cgp-rd-p', pts));
      return r;
    };
    // „odhad“ + stáří dat a seznam „Otevři …“: stejné pro oba vzhledy
    const dataAge = (now, fresh) => (fresh.length ? 'data před ' + fmtDur((now - Math.min(...fresh.map((p) => p.t))) / 3.6e6) : 'bez dat');
    const todoList = () => {
      const todo = out.todo.concat(st.hints).filter((t) => typeof t === 'string');
      if (!todo.length) return null;
      const ul = el('ul', 'cgp-rd-todo');
      ul.append(...todo.map((t) => el('li', '', t)));
      return ul;
    };
    const radceHead = (title) => {
      const h = modalHead(title, close), x = h.querySelector('.cgp-mx');
      if (x) { x.setAttribute('data-k', 'x'); x.before(radceLoad('cgp-btn tr')); }
      return h;
    };
    // volba stylu hry: podle ní se řadí výzkum; uloží se a hned přepočítá
    const styleRow = () => {
      const r = el('div', 'cgp-rd-st'), cur = radceCfg(SETTINGS).style;
      r.setAttribute('role', 'group');
      r.setAttribute('aria-label', 'Styl hry: podle něj rádce řadí výzkum');
      r.append(el('span', '', 'Hraju (můžeš i víc):'), ...[['', ['Všechno']], ...Object.entries(RADCE_STYLE)].map(([k, [nm]]) => {
        const b = el('button', 'cgp-btn', nm);
        b.type = 'button';
        b.setAttribute('data-k', 'st' + k);
        b.setAttribute('aria-pressed', String(k ? cur.includes(k) : !cur.length));
        b.addEventListener('click', () => run(() => {
          const s = loadSettings(); // uložený stav, ať se nepřepíše změna z Nastavení
          const old = radceCfg(s).style, style = !k ? [] : old.includes(k) ? old.filter((x) => x !== k) : [...old, k];
          s.radce = { ...radceCfg(s), style };
          SETTINGS.radce = { ...radceCfg(SETTINGS), style };
          saveObj(SET_KEY, s);
          compute();
        }));
        return b;
      }));
      return r;
    };
    // které planety rádce počítá (1.58.0): klik planetu vynechá nebo vrátí, uloží se a hned přepočítá
    let plOpen = false; // rozbalený seznam má zůstat i po překreslení
    const planetRow = () => {
      const all = st.every, off = all.filter((p) => p.skip);
      if (all.length < 2) return null;
      const d = el('details', 'cgp-rd-pl'), r = el('div', 'cgp-rd-st');
      const sm = el('summary', '', off.length ? 'Počítám ' + (all.length - off.length) + ' z ' + all.length + ' planet. Vynechané: ' + off.map((p) => radceShort(p.name)).join(', ') : 'Počítám všechny planety (' + all.length + '). Vynechat některou');
      sm.setAttribute('data-k', 'pl');
      d.open = plOpen;
      d.addEventListener('toggle', () => { plOpen = d.open; });
      r.setAttribute('role', 'group');
      r.setAttribute('aria-label', 'Planety, se kterými rádce počítá');
      r.append(...all.map((p) => {
        const b = el('button', 'cgp-btn', (p.skip ? '' : '✓ ') + radceShort(p.name));
        b.type = 'button';
        b.title = p.skip ? 'Vynechaná. Klik: zase počítat.' : 'Počítá se. Klik: vynechat.';
        b.setAttribute('data-k', 'pl' + p.id);
        b.setAttribute('aria-pressed', String(!p.skip));
        b.addEventListener('click', () => run(() => {
          const o = loadObj(RADCE_KEY('skip'));
          if (p.skip) delete o[p.id]; else o[p.id] = 1;
          saveObj(RADCE_KEY('skip'), o);
          compute();
          redrawSide();
        }));
        return b;
      }));
      d.append(sm, r);
      return d;
    };
    const partsA = (now) => {
      const kids = [radceHead('▶ Rádce růstu · plán na 7 dní'), styleRow(), planetRow()];
      // každá část a každý řádek zvlášť přes run(): vadný krok se jen vynechá, zbytek panelu se vykreslí
      const { fresh, idle } = idleOf(now);
      if (idle.length) run(() => {
        const al = el('div', 'cgp-rd-al');
        const lying = idle.reduce((s, p) => s + RES.reduce((x, k) => x + p.stock[k], 0), 0);
        al.append(el('b', '', idle.length === fresh.length ? (fresh.length > 1 ? 'Všechny planety stojí (' + fresh.length + ').' : 'Planeta stojí.') : 'Stojí: ' + idle.map((p) => radceShort(p.name)).join(', ') + '.'),
          ' Ve skladu leží ' + short(lying) + ' surovin. Suroviny ve skladu body nedávají.');
        kids.push(al);
      });
      // Teď: hlavní krok v zeleném rámečku, ostatní planety pod ním
      const main = pick();
      if (main) run(() => {
        const a = main.act, first = radceFirst(main), q = main.queue || [], many = q.length > 1 || (q[0] && q[0].n > 1), href = radceHref(first);
        const nb = el(href ? 'a' : 'div', 'cgp-rd-now');
        if (href) { nb.href = href; nb.setAttribute('data-k', 'now'); }
        const sum = many ? Object.fromEntries(RES.map((r) => [r, q.reduce((s, x) => s + x.cost[r], 0)])) : a.cost;
        const meta = [many && main.plan ? 'Cíle z plánu.' : '', msu(sum) > 0 ? (many ? 'Cena celé fronty ' : 'Cena ') + resText(sum).replace(/[.]$/, '') + '.' : '', main.waitMin > 0 ? 'Suroviny budou ' + radceWait(main.waitMin) + '.' : '',
          !many && Number.isFinite(a.roiH) && a.roiH > 0 && a.gain > 0 ? 'Vrátí se za ' + fmtDur(a.roiH) + '.' : '', !many && a.gain > 0 ? 'Potom příjem +' + short(a.gain) + ' / h.' : ''].filter(Boolean).join(' ');
        nb.append(...[el('b', '', (main.waitMin > 0 ? 'Další' : main.add ? 'Přidej do fronty' : 'Teď') + ': ' + (main.plan ? '📋 ' : '') + (many ? 'fronta budov' : radceLabel(first)) + ' · ' + main.name), meta ? el('span', '', meta) : null,
          !many && typeof a.why === 'string' && a.why !== radceLabel(a) ? el('span', '', a.why) : null].filter(Boolean));
        kids.push(nb);
        if (many) q.forEach((x, i) => kids.push(row('q' + i, radceHref(x), String(i + 1), radceWhat({ queue: [x] }), '', resText(x.cost), radcePts(x.pts))));
      });
      const rest = out.items.filter((it) => it !== main);
      if (rest.length) {
        kids.push(el('div', 'cgp-rd-day', 'Planety teď'));
        rest.forEach((it, i) => run(() => {
          const k = 'p' + i;
          if (it.stale) { kids.push(it.miss ? row(k, radceHref({ kind: 'b', pid: it.pid }), '', 'Otevři Budovy planety', it.name, 'chybí data', '') : row(k, radceHref({ kind: 'e' }), '', 'Otevři Impérium', it.name, 'stará data', '')); return; }
          if (it.act) {
            const a = it.act;
            kids.push(row(k, radceHref(radceFirst(it)), '', radceWhat(it), it.name, a.warn ? 'počkej' : it.waitMin > 0 ? radceWait(it.waitMin) : it.add ? 'do fronty' : 'hned', a.pts > 0 ? radcePts(radceItPts(it)) : '', a.warn));
            return;
          }
          kids.push(row(k, radceHref({ kind: 'b', pid: it.pid }), '', it.busy ? 'Staví' : 'Nic výhodného', it.name, it.busy && it.until ? 'do ' + hms(it.until).slice(0, 5) : '', ''));
        }));
      }
      // kroky plánu po dnech (časy hry, UTC), nejvýš 5 na den
      const today = Date.parse(new Date(now).toISOString().slice(0, 10));
      const days = new Map();
      // planeta se starými daty: v plánu nic nehádáme (stejně jako „Teď“)
      const old = new Set(st.planets.filter((p) => !fresh.includes(p)).map((p) => String(p.id)));
      // planeta s cíli v Plánu: místo odhadu rádce její vlastní cíle
      const goals = Object.entries(st.plan).flatMap(([pid, xs]) => xs.filter((x) => x.g.type && !x.g.q && x.ms <= RADCE_WAIT).map((x) => ({ t: now + x.ms, pid, act: planAct(x, pid) })));
      sim.steps.filter((s) => s && !st.plan[s.pid]).concat(goals).sort((a, b) => a.t - b.t).filter((s) => !old.has(String(s.pid))).forEach((s) => run(() => { const d = Math.round((Date.parse(new Date(s.t).toISOString().slice(0, 10)) - today) / 864e5); if (!days.has(d)) days.set(d, []); days.get(d).push(s); }));
      let n = 0;
      for (const [d, list] of days) {
        kids.push(el('div', 'cgp-rd-day', d === 0 ? 'Dnes' : d === 1 ? 'Zítra' : 'Za ' + d + (d < 5 ? ' dny' : ' dní')));
        list.slice(0, 5).forEach((s) => run(() => {
          const a = s.act || {}, p = st.planets.find((q) => String(q.id) === String(s.pid));
          const sub = a.kind === 'r' || a.kind === 'col' ? 'výzkum' : p ? radceShort(p.name) : a.kind === 'b' ? 'nová kolonie' : '';
          kids.push(row('s' + (n + 1), radceHref(a), String(n + 1), radceLabel(a), sub, s.t <= now ? 'hned' : 've ' + hms(s.t).slice(0, 5), a.pts > 0 ? radcePts(a.pts) : a.kind === 'kol' ? '+příjem' : ''));
          n++;
        }));
        if (list.length > 5) kids.push(el('div', 'cgp-mut', '+ ' + (list.length - 5) + ' dalších kroků'));
      }
      if (!days.size && st.planets.length) kids.push(el('div', 'cgp-mut', 'Plán nemá další kroky (chybí data nebo suroviny).'));
      // křivka bodů na 7 dní + slovo „odhad“ a stáří dat
      const foot = el('div', 'cgp-rd-f');
      const cv = sim.curve;
      if (cv.length > 1) run(() => {
        const NS = 'http://www.w3.org/2000/svg', W = 190, H = 40;
        const lo = cv[0].pts, hi = Math.max(lo + 1, ...cv.map((c) => c.pts));
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
        svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Odhad bodů na 7 dní');
        const pl = document.createElementNS(NS, 'polyline');
        pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', '#e3b341'); pl.setAttribute('stroke-width', '2');
        pl.setAttribute('points', cv.map((c, i) => (i * (W - 1) / (cv.length - 1)).toFixed(1) + ',' + (H - 2 - (c.pts - lo) / (hi - lo) * (H - 4)).toFixed(1)).join(' '));
        svg.append(pl);
        const last = cv[cv.length - 1], txt = el('span', '', 'Odhad: ');
        txt.append(el('b', '', '+' + short(last.pts - lo) + ' bodů'), ' za 7 dní · příjem ' + short(cv[0].inc) + ' → ' + short(last.inc) + ' / h');
        foot.append(svg, txt);
      });
      if (!foot.children.length) foot.append(el('span', '', 'Odhad'));
      foot.append(el('span', '', dataAge(now, fresh)));
      kids.push(foot, todoList());
      return kids;
    };
    // vzhled B (Osa): kdy může každá planeta stavět, na logaritmické ose teď … 7 dní (radceAxis); body, výzkum a „Otevři …“ dole
    const AX_TICKS = [[0, 'teď'], [15, '15 min'], [60, '1 h'], [360, '6 h'], [1440, '1 den'], [4320, '3 dny'], [RADCE_AXIS_MAX, '7 dní']];
    const partsB = (now) => {
      const ax = radceAxis(st, out.items);
      const kids = [radceHead('Rádce růstu'), styleRow(), planetRow()];
      run(() => {
        const sum = el('div', 'cgp-rd-sum'), big = el('b');
        if (ax.ready) big.append(el('em', '', planetN(ax.ready)), ' stavět teď.');
        else big.append(st.planets.length ? 'Teď nemůže stavět žádná planeta.' : out.todo[0] === RADCE_NONE ? RADCE_NONE + '.' : 'Rádce zatím nemá data. Otevři Budovy planety.');
        if (ax.nextMin > 0) big.append(' Další ' + radceWait(ax.nextMin) + '.');
        sum.append(big);
        const pts = radceLanes(st, sim, out.items, 24).pts;
        if (pts > 0) { const p = el('span', '', 'Za 24 h asi '); p.append(el('i', '', '+' + short(pts) + ' bodů')); sum.append(p); }
        kids.push(sum);
      });
      const x = (min) => radceAxisX(min).toFixed(2) + '%';
      const tk = el('div', 'cgp-rd-tk');
      tk.append(...AX_TICKS.map(([m, t]) => { const s = el('span', '', t); s.style.left = x(m); return s; }));
      const head = el('div', 'cgp-rd-xs');
      head.append(el('div'), tk);
      kids.push(head);
      // jeden řádek: jméno + stopa s mřížkou, tečkovaná čára do teď, tečka v čase a popisek (odkaz na stránku hry, pravidlo 7)
      const lane = (cls, name, coord, min, bold, rest, href, k, bar) => {
        const ln = el('div', 'cgp-rd-xl ' + cls), nm = el('div', 'cgp-rd-xn', name);
        if (coord) nm.append(el('small', '', coord));
        const tr = el('div', 'cgp-rd-xt'), inn = el('div', 'in');
        AX_TICKS.forEach(([m]) => { const g = el('i', 'g'); g.style.left = x(m); inn.append(g); });
        const px = radceAxisX(min);
        if (bar) { const b = el('i', 'rb'); b.style.width = x(min); inn.append(b); }
        else if (min > 0) { const l = el('i', 'ln'); l.style.width = x(min); inn.append(l); }
        if (cls !== 'none' && cls !== 'old') { const d = el('i', 'dt'); d.style.left = x(min); inn.append(d); }
        const lb = el(href ? 'a' : 'span', 'lb');
        if (href) { lb.href = href; lb.setAttribute('data-k', k); }
        if (bold) lb.append(el('b', '', bold));
        if (rest) { lb.append(el('span', '', rest)); lb.title = rest; }
        // popisek vpravo od tečky; u konce osy vlevo od ní, ať nepřeteče
        if (cls === 'none' || cls === 'old') lb.style.left = '0px';
        else if (px > 55) lb.style.right = 'calc(' + (100 - px).toFixed(2) + '% + 12px)';
        else lb.style.left = 'calc(' + px.toFixed(2) + '% + 12px)';
        inn.append(lb);
        tr.append(inn);
        ln.append(nm, tr);
        return ln;
      };
      const split = (n) => { const s = String(n || ''), m = /\s*\[(\d+:\d+:\d+)\]\s*$/.exec(s); return [m ? s.slice(0, m.index) : s, m ? m[1] : '']; };
      ax.rows.forEach((r, i) => run(() => {
        const [nm, co] = split(r.name), k = 'r' + i, bHref = radceHref({ kind: 'b', pid: r.pid });
        if (r.kind === 'old') { kids.push(r.miss ? lane('old', nm, co, 0, '', 'Chybí data. Otevři jednou Budovy.', bHref, k) : lane('old', nm, co, 0, '', 'Data jsou stará. Otevři Impérium.', radceHref({ kind: 'e' }), k)); return; }
        if (r.kind === 'busy') { kids.push(lane('busy', nm, co, r.min, 'staví', 'volno ' + radceWait(r.min), bHref, k)); return; }
        if (r.kind === 'none') { kids.push(lane('none', nm, co, 0, '', r.why + (r.act ? ': ' + radceLabel(r.act) : ''), r.act ? radceHref(r.act) : bHref, k)); return; }
        kids.push(lane(r.kind, nm, co, r.min, r.kind === 'go' ? (r.add ? 'přidej' : 'teď') : radceWait(r.min), radceWhat(r), radceHref(radceFirst(r)), k));
      }));
      run(() => {
        ax.research.forEach((R, i) => {
          const nm = 'Výzkum' + (ax.research.length > 1 ? ' ' + (i + 1) : ''), names = (st.acc.research[R.type] || {}).name;
          if (R.kind === 'run') kids.push(lane('rs', nm, '', R.min, R.type ? (RADCE_NAME[R.type] || names || 'Výzkum') + ' ' + R.L : 'běží', 'hotovo ' + radceWait(R.min), radceHref({ kind: 'r' }), 'res' + i, true));
          else kids.push(lane('none', nm, '', 0, '', 'Fronta výzkumu je volná', radceHref({ kind: 'r' }), 'res' + i));
        });
      });
      const foot = el('div', 'cgp-rd-f');
      foot.append(el('span', '', 'Odhad, ' + dataAge(now, idleOf(now).fresh) + '.'));
      kids.push(foot, todoList());
      return kids;
    };
    const fill = () => {
      if (!sim) sim = st.planets.length ? radceSim(st) : { steps: [], curve: [] }; // plán na 7 dní je drahý a potřebuje ho jen otevřené okno
      const now = nowAbs(), act = document.activeElement;
      const keep = act && box.contains(act) ? act.getAttribute('data-k') : null;
      box.replaceChildren(...(B ? partsB(now) : partsA(now)).filter(Boolean));
      if (keep) (box.querySelector('[data-k="' + keep + '"]') || box).focus();
    };
    const open = () => {
      if (wrap && wrap.isConnected) return;
      wrap = el('div', 'cgp-help cgp-radce' + (B ? ' b' : ''));
      box = el('div');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', 'Rádce růstu');
      box.tabIndex = -1;
      wrap.append(box);
      wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
      wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
      document.body.append(wrap);
      run(fill);
      box.focus();
    };
    cap.addEventListener('click', () => run(open));
    const compute = () => {
      ({ st, out } = radceCalc(true));
      sim = null;
      paintCap();
      if (wrap && wrap.isConnected) fill();
    };
    // přepočet nejvýš 1× za 15 s; změna během čekání se nezahodí, spočítá se na konci
    let last = Date.now(), tm = 0;
    const later = () => {
      if (tm) return;
      tm = setTimeout(() => { tm = 0; last = Date.now(); run(compute); }, Math.max(0, last + 15000 - Date.now()));
    };
    compute();
    if (PAGE === 'empire' && location.hash === '#cgp-radce') { // přišel jsi z „Načíst stavy planet“
      history.replaceState(history.state, '', location.pathname + location.search); // po F5 už neotvírat
      run(open);
    }
    addEventListener('storage', (e) => { if (!document.hidden && e.key && /^cgplus:(timers|radce|plan):/.test(e.key)) later(); });
    radceAgain = later;
    every(60000, later); // konec stavby a odpočty bez nového načtení stránky
  }

  // ---------- N10: plán staveb ----------
  const PLAN_KEY = 'cgplus:plan:' + UNI;
  // položka je buď úrovně (from → to: budova, výzkum), nebo kusy (q: loď, obrana)
  const okItem = (x) => !!x && typeof x.name === 'string' && /^\d*$/.test(x.p == null ? '' : x.p) && x.cost && typeof x.cost === 'object' &&
    ((x.from >= 0 && x.to <= 100 && typeof x.from === 'number' && typeof x.to === 'number') || (typeof x.q === 'number' && x.q > 0)) &&
    RES.every((r) => typeof x.cost[r] === 'number');
  const itemLabel = (x) => (typeof x.q === 'number' ? fmt(x.q) + '× ' + x.name : x.name + ' ' + x.from + ' → ' + x.to);

  const PLAN_MAX = 200; // strop, ať úložiště neroste donekonečna (13 planet × víc staveb)
  const newPlanId = () => Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const resOf = (s) => ({ metal: (s && s.metal) || 0, crystal: (s && s.crystal) || 0, deuterium: (s && s.deuterium) || 0 });

  // Tlačítko „➕ Do plánu“ pro detail. what = { from, to } nebo { q }.
  // ▾ = přidat na víc planet: u budovy +stejný počet úrovní od úrovně každé planety (costAt(f, t) = cena), u lodí a obrany stejný počet kusů.
  // Výzkum je společný pro účet, proto ▾ nemá.
  function planButton(name, what, sum, type, costAt) {
    const item = { name, ...what, ...(typeof type === 'string' && /^[a-z_]+$/.test(type) ? { type, pg: PAGE } : {}) };
    const wrap = el('span', 'cgp-pa-wrap');
    const add = el('button', 'cgp-btn', 'Do plánu');
    add.type = 'button';
    add.title = 'Uloží ' + itemLabel(item) + ' do plánu této planety';
    const done = (n) => {
      add.textContent = n > 1 ? '✓ V plánu (' + n + ' planet)' : '✓ V plánu';
      add.disabled = true;
      if (more) more.disabled = true;
      redrawPlanIcons();
    };
    add.addEventListener('click', () => {
      const pl = activePlanet();
      const plan = loadPlan();
      plan.items.push({ id: newPlanId(), p: pl.id || '', pn: pl.label, ...item, cost: resOf(sum), t: Date.now() });
      plan.items = plan.items.slice(-PLAN_MAX);
      savePlan(plan);
      done(1);
    });
    wrap.append(add);
    const multi = item.type && (typeof item.q === 'number' || (typeof item.from === 'number' && typeof costAt === 'function'));
    let more = null;
    if (multi) {
      more = el('button', 'cgp-btn', '▾');
      more.type = 'button';
      more.title = 'Přidat do plánu na více planet';
      more.setAttribute('aria-label', 'Přidat ' + itemLabel(item) + ' do plánu na více planet');
      more.setAttribute('aria-haspopup', 'dialog');
      more.addEventListener('click', (e) => { e.stopPropagation(); openPlanMulti(more, item, sum, costAt, done); });
      wrap.append(more);
    }
    return wrap;
  }

  // Výběr planet pro „Do plánu“: zaškrtávátka, Všechny / Žádná, cena pro každou planetu a součet
  function openPlanMulti(anchor, item, sum, costAt, done) {
    document.querySelector('.cgp-pop')?.remove();
    const act = activePlanet();
    const lv = loadObj(LV_KEY);
    const steps = typeof item.from === 'number' ? item.to - item.from : 0;
    const rows = planetLinks().map((a) => {
      const id = planetIdOf(a);
      const label = planetLabel(a);
      if (!id) return null;
      if (typeof item.q === 'number') return { id, label, cost: resOf(sum), info: fmt(item.q) + '×' };
      const from = id === act.id ? item.from : lv[id] && typeof lv[id][item.type] === 'number' ? lv[id][item.type] : NaN;
      if (!(from >= 0)) return { id, label, off: 'úroveň neznám: otevři Impérium (⟳)' };
      const to = from + steps;
      const cost = id === act.id ? resOf(sum) : costAt(from, to);
      if (!cost) return { id, label, off: 'cenu neumím spočítat' };
      return { id, label, from, to, cost, info: from + ' → ' + to };
    }).filter(Boolean);
    const pop = el('div', 'cgp-pop cgp-pa');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Přidat do plánu na planety');
    const close = () => { pop.remove(); if (anchor.isConnected) anchor.focus(); };
    const list = el('div', 'cgp-pa-list');
    const total = el('div', 'cgp-pa-sum');
    const go = el('button', 'pri', '➕ Přidat');
    go.type = 'button';
    const boxes = [];
    rows.forEach((r) => {
      const lab = el('label', 'cgp-pa-row' + (r.off ? ' off' : ''));
      const cb = el('input');
      cb.type = 'checkbox';
      cb.disabled = !!r.off;
      cb.checked = !r.off;
      cb.addEventListener('change', () => upd());
      boxes.push([cb, r]);
      const sumTxt = r.off ? r.off : RES.filter((k) => r.cost[k] >= 1).map((k) => short(r.cost[k])).join(' · ');
      lab.append(cb, el('span', '', r.label + (r.info ? '  ' : '')), el('small', '', (r.info ? r.info + ' · ' : '') + sumTxt));
      if (r.info) lab.children[1].append(el('small', '', r.id === act.id ? ' (tato)' : ''));
      list.append(lab);
    });
    const upd = () => {
      const sel = boxes.filter(([cb]) => cb.checked).map(([, r]) => r);
      const s = zeroRes();
      sel.forEach((r) => addRes(s, r.cost));
      total.textContent = sel.length ? 'Celkem ' + resText(s) : 'Vyber aspoň jednu planetu.';
      go.textContent = '➕ Přidat na ' + sel.length;
      go.disabled = !sel.length;
    };
    const setAll = (v) => { boxes.forEach(([cb]) => { if (!cb.disabled) cb.checked = v; }); upd(); };
    const bar = el('div', 'cgp-pa-bar');
    const all = el('button', 'cgp-chip', '✓ Všechny');
    const none = el('button', 'cgp-chip', 'Žádná');
    all.type = none.type = 'button';
    all.addEventListener('click', () => setAll(true));
    none.addEventListener('click', () => setAll(false));
    bar.append(all, none);
    if (steps) bar.append(el('span', 'cgp-mut', '+' + steps + ' úr. od úrovně planety'));
    go.addEventListener('click', () => {
      const plan = loadPlan();
      let n = 0;
      boxes.filter(([cb]) => cb.checked).forEach(([, r]) => {
        const it = { ...item, ...(typeof r.from === 'number' ? { from: r.from, to: r.to } : {}) };
        // stejná stavba na stejné planetě už v plánu je: nepřidávat dvakrát
        if (plan.items.some((x) => x.p === r.id && x.name === it.name && x.from === it.from && x.to === it.to && x.q === it.q)) return;
        plan.items.push({ id: newPlanId(), p: r.id, pn: r.label, ...it, cost: resOf(r.cost), t: Date.now() });
        n++;
      });
      plan.items = plan.items.slice(-PLAN_MAX);
      savePlan(plan);
      pop.remove();
      done(n);
      anchor.closest('.cgp-pa-wrap')?.querySelector('.cgp-btn')?.focus();
    });
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    const lvAge = typeof lv._t === 'number' ? Date.now() - lv._t : Infinity;
    const note = steps && lvAge > STALE_MS ? el('div', 'cgp-soon', isFinite(lvAge) ? 'Úrovně ostatních planet jsou z Impéria před ' + fmtDur(lvAge / 3600000) + '. Pro jistotu otevři Impérium (⟳).' : 'Úrovně ostatních planet neznám: otevři jednou Impérium (⟳).') : null;
    const actRow = el('div', 'act');
    actRow.append(go);
    pop.append(modalHead('➕ ' + itemLabel(item) + ' na planety', close), bar, list, ...(note ? [note] : []), total, actRow);
    document.body.append(pop);
    upd();
    const r = anchor.getBoundingClientRect();
    pop.style.top = window.scrollY + r.bottom + 4 + 'px';
    pop.style.left = Math.max(8, Math.min(window.scrollX + r.right - pop.offsetWidth, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + 'px';
    go.focus();
    setTimeout(() => document.addEventListener('click', function off(e) {
      if (!pop.isConnected) return document.removeEventListener('click', off);
      if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('click', off); }
    }), 0);
  }
  const loadPlan = () => {
    try {
      const o = JSON.parse(localStorage.getItem(PLAN_KEY) || '{}');
      // pl = planety, které si hráč do plánu přidal
      return { items: Array.isArray(o && o.items) ? o.items.filter(okItem) : [], pl: [...new Set(Array.isArray(o && o.pl) ? o.pl.map(String).filter((x) => /^\d+$/.test(x)) : [])] };
    } catch (e) { return { items: [], pl: [] }; }
  };
  const savePlan = (p) => { try { localStorage.setItem(PLAN_KEY, JSON.stringify(p)); } catch (e) { alert('Plán se nepodařilo uložit.'); } run(redrawPlanIcons); radceMemo = null; run(radceAgain); };
  const activePlanet = () => {
    const a = planetLinks().find((x) => /inset/.test(x.getAttribute('style') || ''));
    if (!a) return { id: '', label: '' };
    const name = a.querySelector('.truncate')?.textContent.trim() || '';
    const coord = (/\[\d+:\d+:\d+\]/.exec(a.textContent) || [''])[0];
    return { id: planetIdOf(a), label: (name + ' ' + coord).trim() };
  };

  // ---------- N13: Plán (cíle) ----------
  // 📋 u planety nebo nad seznamem → okno: cílové úrovně, co postavit teď, co chybí a odkud to poslat.
  // Pravidlo 7: všechno jsou odkazy hry, odešle a postaví hráč. Odkaz fleet?…&mission=transport&metal=&crystal=&deuterium=
  // hra vyplní do nákladu sama a vybere VT, pak MT; buildings?highlight=typ rozbliká budovu (obojí ověřeno ve zdroji hry 21. 11. 2026).
  let redrawPlanIcons = () => {};
  const RES_SH = { metal: 'kov', crystal: 'krystal', deuterium: 'deut.' };
  const zeroRes = () => ({ metal: 0, crystal: 0, deuterium: 0 });
  const addRes = (a, b) => { RES.forEach((k) => { a[k] += (b && b[k]) || 0; }); return a; };
  const sumRes = (o) => RES.reduce((s, k) => s + (o[k] || 0), 0);
  const resText = (o) => RES.filter((k) => o[k] >= 1).map((k) => short(o[k]) + ' ' + RES_SH[k]).join(' · ') || '—';
  const PLAN_STATE = { need: 'chybí suroviny', wait: 'suroviny letí nebo se vyrobí', ok: 'můžeš stavět', unk: 'suroviny planety neznám: otevři Impérium (⟳)' };
  // ship + n = předvyplněné lodě; bez nich hra sama vybere VT, pak MT
  const transportHref = (src, coord, take, ship, n) => {
    const [g, s, p] = coord.split(':');
    return '/' + UNI + '/fleet?planet=' + src + '&galaxy=' + g + '&system=' + s + '&position=' + p + '&mission=transport' +
      (ship && n > 0 ? '&ships%5B' + ship + '%5D=' + n : '') +
      RES.filter((k) => take[k] >= 1).map((k) => '&' + k + '=' + Math.floor(take[k])).join('');
  };
  const TDL_SHIP_KEY = 'cgplus:tdlship:' + UNI;

  // Stav plánu všech planet: cíle (co je hotové, na co suroviny jsou a kdy budou), zásoby (odhad z Impéria a horní lišty), co na ně letí, co chybí, co mohou dát
  function planState() {
    const plan = loadPlan(), recs = loadPlanets(), lv = loadObj(LV_KEY), fsq = loadObj(FSQ_KEY), now = nowAbs(), off = now - Date.now(), st = {};
    planetLinks().forEach((a) => {
      const id = planetIdOf(a);
      if (id) st[id] = { id, a, coord: coordKey(a.textContent), label: planetLabel(a), lv: lv[id], goals: [], steps: [], need: zeroRes(), stock: null, age: 0, inc: zeroRes(), incAt: 0, arr: [] };
    });
    // víc záznamů stejné stavby (dřívější verze je uměly přidat za sebou) = jeden cíl s nejvyšší úrovní
    const by = new Map();
    plan.items.forEach((x, i) => {
      const p = st[x.p];
      if (!p) return;
      const r = /^researches/.test(x.pg || ''), unit = typeof x.q === 'number', type = typeof x.type === 'string' && /^[a-z_]+$/.test(x.type) ? x.type : '';
      const key = x.p + '|' + (type && !unit ? type : i), old = by.get(key);
      if (old) { old.ids.push(x.id); if (x.to > old.to) Object.assign(old, { to: x.to, from: x.from, cost: x.cost }); return; }
      const l = unit ? null : r ? lv._r : lv[x.p], has = l && typeof l[type] === 'number' && l[type] >= 0 ? l[type] : x.from;
      const g = { ids: [x.id], name: x.name, type, r, pg: typeof x.pg === 'string' && /^[a-z]+(\/[a-z]+)?$/.test(x.pg) ? x.pg : '', has, from: x.from, to: x.to, q: x.q, cost: x.cost };
      by.set(key, g);
      p.goals.push(g);
    });
    const home = (c) => Object.values(st).find((p) => p.coord === c);
    // co na planetu letí: transport a rozmístění, kořist vracející se flotily
    cargoRows().filter((f) => f.at > now).forEach((f) => {
      const p = f.back ? home(f.from) || home(f.to) : home(f.to);
      if (!p) return;
      addRes(p.inc, f.cargoRes);
      p.incAt = Math.max(p.incAt, f.at);
      p.arr.push({ ms: f.at - now, res: f.cargoRes });
    });
    // co přistálo po posledním čtení zásob: planetu mezitím nikdo neotevřel, ale suroviny na ní už jsou
    let landed = [];
    try { landed = JSON.parse(localStorage.getItem(RADCE_KEY('c')) || '[]'); } catch (e) { /* vadný záznam: bez přistálého nákladu */ }
    landed = (Array.isArray(landed) ? landed : []).filter((c) => c && c.at > 0 && c.at <= now && c.res).sort((a, b) => a.at - b.at);
    Object.values(st).forEach((p) => {
      const rec = recs[p.id];
      p.miss = zeroRes();
      p.avail = zeroRes();
      if (okRec(rec)) {
        const s = { ...rec.s }, hold = queueHold(fsq, p.id), grow = (to) => { RES.forEach((k) => { s[k] = projectStock(s[k], rec.r[k], rec.c[k], (to - t) / 3.6e6); }); t = to; };
        let t = rec.t + off;
        landed.forEach((c) => { if (c.at > t && (home(c.from) || home(c.to)) === p) { grow(c.at); RES.forEach((k) => { s[k] += Number(c.res[k]) || 0; }); } });
        grow(now);
        // čekající fronta si své suroviny vezme až při startu: do té doby je nepočítat jako volné
        p.stock = Object.fromEntries(RES.map((k) => [k, Math.max(0, Math.floor(s[k] - (rec.t <= hold.until ? hold.keep[k] : 0)))]));
        p.age = Date.now() - rec.t;
      }
      const live = p.goals.filter((g) => { g.done = !g.q && g.has >= g.to; return !g.done; });
      live.forEach((g) => addRes(p.need, (g.full = g.q ? g.cost : goalCost(g.type, g.has, g.to, g) || g.cost)));
      if (p.stock) {
        p.steps = planSteps({ stock: p.stock, rate: recs[p.id].r, cap: recs[p.id].c, arr: p.arr, goals: live });
        RES.forEach((k) => {
          p.miss[k] = Math.max(0, Math.ceil(p.need[k] - p.stock[k] - p.inc[k]));
          p.avail[k] = Math.max(0, p.stock[k] - p.need[k]); // jiným planetám dá jen to, co nepotřebuje na svůj plán
        });
      }
      p.goals.forEach((g) => {
        const s = p.steps.filter((x) => x.g === g), a = s[0], z = s[s.length - 1];
        g.ready = (s.filter((x) => !(x.ms > 0)).pop() || {}).L || 0;
        g.ms = z ? z.ms : 0;
        g.state = g.done ? 'done' : !a ? 'unk' : !(a.ms > 0) ? 'ok' : a.ms === Infinity ? 'cap' : a.fly ? 'fly' : 'wait';
      });
      const has = (s) => live.some((g) => g.state === s);
      p.state = !live.length ? '' : !p.stock ? 'unk' : has('ok') ? 'ok' : has('fly') || !RES.some((k) => p.miss[k] > 0) ? 'wait' : 'need';
      p.live = live;
    });
    return st;
  }

  function planIcons() {
    const draw = () => {
      Object.values(planState()).forEach((p) => {
        let b = p.a.querySelector('.cgp-tdl-ic');
        if (!p.live.length) { if (b) b.remove(); return; }
        if (!b) {
          b = el('button', 'cgp-tdl-ic');
          b.type = 'button';
          b.dataset.id = p.id;
          // tlačítko je uvnitř odkazu planety: klik nesmí přepnout planetu
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openGoals(p.id); });
          p.a.classList.add('cgp-tdl-host');
          p.a.append(b);
        }
        put(b, 'className', 'cgp-tdl-ic ' + p.state);
        put(b, 'textContent', '📋' + p.live.length);
        const t = 'Plán planety ' + p.label + ': ' + p.live.length + '× stavba · ' + PLAN_STATE[p.state];
        b.title = t;
        b.setAttribute('aria-label', t);
      });
    };
    redrawPlanIcons = draw;
    draw();
    every(60000, draw); // jen přepočet odhadu, žádný dotaz na server
  }

  // okno přes stránku (styl okna hry) s hlavičkou a ✕; Escape a klik vedle zavře
  function planModal(label, fill) {
    document.querySelector('.cgp-tdl')?.remove();
    const wrap = el('div', 'cgp-help cgp-tdl');
    const box = el('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', label);
    box.tabIndex = -1;
    const prev = document.activeElement;
    const close = () => { wrap.remove(); if (prev && prev.isConnected && prev.focus) prev.focus(); };
    wrap.append(box);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(wrap);
    fill(box, close);
    box.focus();
  }

  // Hra ukáže chybu Flotily jen na 4 vteřiny dole pod formulářem. Tady přes celé okno, dokud ji hráč nezavře (klik kamkoli, Enter, Escape).
  function fleetErrors() {
    document.querySelectorAll('#send-error, #mission-error').forEach((n) => new MutationObserver(() => {
      const text = n.textContent.trim();
      if (!text || n.classList.contains('hidden')) return;
      planModal('Hra hlásí chybu', (box, close) => {
        const ok = el('button', '', 'Rozumím'), msg = el('p', '', text);
        ok.type = 'button';
        msg.id = 'cgp-err-t';
        box.setAttribute('role', 'alertdialog');
        box.setAttribute('aria-describedby', msg.id);
        box.append(el('i', 'bi bi-exclamation-triangle-fill'), el('h2', '', 'Hra hlásí chybu'), msg, ok);
        box.parentElement.classList.add('cgp-err');
        box.parentElement.addEventListener('click', close);
      });
      document.querySelector('.cgp-err button').focus();
    }).observe(n, { childList: true, attributes: true, attributeFilter: ['class'] }));
  }

  // Okno Plán: cílové úrovně na vybraných planetách (1.71.0). Planety si hráč přidává sám, každá změna se hned uloží a jde vrátit.
  // Obsluha je jen na okně (data-a), obsah se přepisuje na místě: pole a tlačítka při překreslení nemizí.
  const GOAL_MAX = 30; // nejvýš o kolik úrovní nad současnou
  const RES_GEN = { metal: 'kovu', crystal: 'krystalu', deuterium: 'deut.' };
  const missText = (o) => RES.filter((k) => o[k] >= 1).map((k) => short(o[k]) + ' ' + RES_GEN[k]).join(' · ');
  function openGoals(focusId) {
    planModal('Plán', (box, close) => {
      box.parentElement.classList.add('cgp-goal');
      let ship = 'large_cargo', cur = focusId || '', haul = false, src = '', picking = false, back = null, msg = '';
      try { const v = localStorage.getItem(TDL_SHIP_KEY); if (CARGO_SHIPS.includes(v)) ship = v; } catch (e) { /* výchozí VT */ }
      const n = (tag, cls, attrs, ...kids) => { const e = el(tag, cls); Object.entries(attrs || {}).forEach(([k, v]) => { if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v); }); e.append(...kids.filter((k) => k !== null && k !== '')); return e; };
      const b = (cls, a, attrs, ...kids) => n('button', cls, { type: 'button', 'data-a': a, ...attrs }, ...kids);
      const goalLabel = (g, L) => (g.q ? fmt(g.q) + '× ' + g.name : g.name + ' ' + (L || g.to));
      const when = (g) => (g.state === 'done' ? '✓ hotovo' : g.state === 'ok' ? (g.q || g.ready >= g.to ? 'postav teď' : 'postav ' + g.ready + (g.ms === Infinity ? '' : ' · zbytek za ' + fmtDur(g.ms / 3.6e6)))
        : g.ms === Infinity ? 'pošli suroviny' : g.state === 'unk' ? '?' : (g.state === 'fly' ? 'dorazí za ' : 'za ') + fmtDur(g.ms / 3.6e6));
      const stepper = (val, name, attrs) => n('span', 'cgp-goal-st', {}, b('', 'dec', { ...attrs, 'aria-label': 'Ubrat: ' + name }, '−'),
        n('input', '', { type: 'number', inputmode: 'numeric', 'data-a': 'set', ...attrs, value: String(val), 'aria-label': name }), b('', 'inc', { ...attrs, 'aria-label': 'Přidat: ' + name }, '+'));
      const NAMES = loadObj(RADCE_KEY('b')); // názvy budov ze hry, když je doplněk zná
      const typeName = (t) => RADCE_NAME[t] || Object.values(NAMES).map((r) => r && r.names && r.names[t]).find((x) => typeof x === 'string') || t;
      const shown = (st, plan) => [...new Set([...plan.pl, ...Object.values(st).filter((p) => p.goals.length).map((p) => p.id), focusId])].map((id) => st[id]).filter(Boolean);
      const short1 = (p) => p.label.replace(/\s*\[.*$/, '');
      // odkaz na stavbu ve hře: otevře ji s vyplněnou úrovní, postaví hráč
      const goHref = (p, g) => (g.pg === 'buildings' ? radceHref({ kind: 'b', pid: p.id, type: g.type, L: g.ready }) : g.pg && g.type ? '/' + UNI + '/' + g.pg + '?planet=' + p.id + '&highlight=' + g.type : '');

      // výběr planety: políčko jako Fronta nebo Robotika ve hře
      const cell = (p, on) => n('span', 'cgp-goal-p' + (on ? ' on' : ''), {}, b(p.state === 'ok' ? 'ok' : '', 'pl', { 'data-p': p.id, 'aria-pressed': String(on) }, n('i', '', {}, p.label),
        n('b', '', {}, p.live.length ? plural(p.live.length, 'cíl', 'cíle', 'cílů') : p.goals.length ? '✓ hotovo' : 'bez cílů')), on ? b('rm', 'rm', { 'data-p': p.id, title: 'Odebrat planetu z plánu', 'aria-label': 'Odebrat z plánu planetu ' + p.label }, '✕') : null);

      // jedna věta o stavu planety a co s tím
      const status = (p, st) => {
        const ok = p.live.filter((g) => g.state === 'ok'), all = ok.length && ok.length === p.live.length && ok.every((g) => g.q || g.ready >= g.to), m = missText(p.miss), g = ok[0], h = g && goHref(p, g), x = m && haulInfo(p, st).hp.picks[0];
        const say = !p.goals.length ? 'Klikni na budovu, kterou chceš zvýšit.' : !p.live.length ? '✓ Všechny cíle máš' : !p.stock ? 'Suroviny planety neznám.' : all ? 'Máš na všechno' : ok.length ? 'Část můžeš stavět hned' + (m ? ' · chybí ' + m : '') : m ? 'Chybí ' + m : 'Suroviny jsou na cestě';
        const sub = p.live.length ? [sumRes(p.inc) >= 1 ? 'Letí ' + resText(p.inc) + ', poslední ' + hms(p.incAt) : '', p.stock && p.age > STALE_MS ? 'Odhad z dat před ' + fmtDur(p.age / 3.6e6) : ''].filter(Boolean).join(' · ') : '';
        return n('div', 'cgp-goal-now', {}, n('div', '', {}, n('b', all || (p.goals.length && !p.live.length) ? 'ok' : '', {}, say), sub ? n('small', 'cgp-mut', {}, sub) : null), n('div', 'cgp-goal-do', {},
          h ? n('a', 'cgp-goal-cs go', { href: h, title: 'Otevře stavbu ve hře s vyplněnou úrovní. Postavíš sám.' }, 'Postavit: ' + goalLabel(g, g.ready)) : null,
          x ? n('a', 'cgp-goal-cs', { href: haulInfo(p, st).href(x), title: 'Otevře Transport z ' + st[x.id].label + ': ' + resText(x.take) + '. Odešleš sám.' }, 'Poslat z ' + short1(st[x.id])) : null,
          m ? b(x ? 'cgp-goal-lk' : 'cgp-goal-cs', 'haul', { 'aria-expanded': String(haul) }, x ? 'Jinak' : 'Poslat') : null,
          p.live.length && !p.stock ? n('a', 'cgp-goal-cs', { href: '/' + UNI + '/empire' }, 'Otevřít Impérium') : null,
          p.goals.some((y) => y.done) ? b('cgp-goal-lk', 'clr', {}, 'Uklidit hotové') : null));
      };

      const haulInfo = (p, st) => {
        const units = loadObj(UNITS_KEY), others = Object.values(st).filter((q) => q.id !== p.id && q.stock && q.coord !== p.coord), shipN = (o) => (units[ship] > 0 && sumRes(o) >= 1 ? Math.ceil(sumRes(o) / units[ship]) : 0);
        return { units, others, shipN, hp: haulPlan(p.miss, others.map((q) => ({ id: q.id, avail: q.avail })), 3), href: (x) => transportHref(x.id, p.coord, x.take, ship, shipN(x.take)) };
      };
      // odkud poslat, co planetě chybí: navržené planety (pokryjí nejvíc) a „Poslat vše“ z jedné
      const haulBox = (p, st) => {
        const { units, others, shipN, hp, href } = haulInfo(p, st), shipsDb = loadObj(SHIPS_KEY);
        const load = (o, id) => { const c = shipN(o), r = shipsDb[id], h = okShips(r) && typeof r.n[ship] === 'number' ? r.n[ship] : -1; return !c ? '' : ' · ' + fmt(c) + ' ' + CARGO_CS[ship] + (h >= 0 && h < c ? ' (máš ' + fmt(h) + ')' : ''); };
        const line = (q, take, note, first) => n('div', 'cgp-goal-hr', {}, first, n('span', '', {}, resText(take) + load(take, q.id), n('small', 'cgp-mut', {}, [note, q.age > STALE_MS ? 'odhad z dat před ' + fmtDur(q.age / 3.6e6) : ''].filter(Boolean).join(' · '))),
          n('a', 'cgp-goal-cs', { href: href({ id: q.id, take }), title: 'Otevře Transport z ' + q.label + ' na ' + p.label + '. Odešleš sám.' }, 'Poslat'));
        const all = st[src] && others.includes(st[src]) ? st[src] : others.find((q) => q.id === activePlanet().id) || st[(hp.picks[0] || {}).id] || others[0];
        const kids = [n('b', '', {}, 'Poslat na ' + p.label + ': ' + missText(p.miss)), n('div', 'cgp-spy-flt', { role: 'group', 'aria-label': 'Čím poslat' }, ...CARGO_SHIPS.map((k) => b('cgp-chip' + (k === ship ? ' on' : ''), 'ship', { 'data-k': k, 'aria-pressed': String(k === ship) }, CARGO_CS[k])),
          units[ship] > 0 ? '' : n('span', 'cgp-soon', {}, 'Nosnost neznám (otevři Flotilu): lodě vybere hra.'))];
        hp.picks.forEach((x) => kids.push(line(st[x.id], x.take, 'zbude jí na vlastní plán', n('b', '', {}, st[x.id].label))));
        if (all) {
          const take = Object.fromEntries(RES.map((k) => [k, Math.min(p.miss[k], all.stock[k])]));
          kids.push(line(all, take, RES.some((k) => take[k] > all.avail[k]) ? 'sáhne i na suroviny pro její plán' : 'vše z jedné planety',
            n('select', 'cgp-notes-q', { 'data-a': 'src', 'aria-label': 'Poslat vše z planety' }, ...others.map((q) => n('option', '', { value: q.id, selected: q === all }, q.label)))));
        } else kids.push(n('span', 'cgp-mut', {}, 'Suroviny ostatních planet neznám: otevři Impérium (⟳).'));
        if (sumRes(hp.left) >= 1) kids.push(n('span', 'cgp-mut', {}, 'Ostatním planetám po jejich plánu nezbývá dost, chybí ještě ' + missText(hp.left) + '.'));
        return n('div', 'cgp-goal-haul', {}, ...kids);
      };

      // karty budov jako na stránce Budovy: klik přidá úroveň, − ubere, zelená šipka otevře stavbu ve hře
      const cards = (p) => (!p.lv ? n('a', 'cgp-soon', { href: '/' + UNI + '/empire' }, 'Úrovně budov neznám: otevři jednou Impérium (⟳).') : n('div', 'cgp-goal-gr', {}, ...Object.keys(COST).filter((t) => typeof p.lv[t] === 'number').map((t) => {
        const g = p.goals.find((x) => x.type === t && !x.r && !x.q), nm = typeName(t), has = p.lv[t], at = { 'data-p': p.id, 'data-t': t }, h = g && g.state === 'ok' && goHref(p, g);
        const tip = nm + ': teď ' + has + (g ? ', cíl ' + g.to + ' · ' + when(g) + (g.done ? '' : ' · ' + resText(g.full)) : '');
        return n('div', 'cgp-goal-k ' + (g ? 'on ' + g.state : ''), {}, b('', 'inc', { ...at, title: tip + '. Klik přidá úroveň.', 'aria-label': tip + '. Přidat úroveň' }, n('span', 'building-icon ' + t), n('span', 'nm', {}, nm), n('span', 'lv', {}, g && g.to > has ? has + ' → ' + g.to : String(has), g && g.done ? ' ✓' : '')),
          g ? b('dn', 'dec', { ...at, 'aria-label': 'Ubrat: ' + nm }, '−') : null, h ? n('a', 'up', { href: h, title: 'Postavit ' + goalLabel(g, g.ready) + ': otevře stavbu ve hře', 'aria-label': 'Postavit ' + goalLabel(g, g.ready) }, '↑') : null);
      })));

      // výzkumy, lodě a obrana přidané tlačítkem „➕ Do plánu“ na jejich stránce
      const rest = (p) => {
        const list = p.goals.filter((g) => g.r || g.q || !Object.hasOwn(COST, g.type) || !(p.lv && typeof p.lv[g.type] === 'number'));
        return !list.length ? null : n('div', 'cgp-goal-x', {}, n('div', 'cgp-goal-sec', {}, 'Výzkum, lodě, obrana a ostatní'), ...list.map((g) => {
          const at = { 'data-p': p.id, 'data-g': String(g.ids[0]) }, fix = !g.q && !goalCost(g.type, g.has, g.has + 1);
          return n('div', 'cgp-goal-xr', {}, n('div', '', {}, n('b', '', {}, g.name), g.q ? null : n('small', 'cgp-mut', {}, 'teď ' + g.has)), fix ? n('b', '', {}, String(g.to)) : stepper(g.q || Math.max(g.to, g.has), g.name + ', ' + p.label + (g.q ? ': počet kusů' : ': cílová úroveň'), at),
            n('small', 'cgp-goal-w ' + g.state, {}, when(g)), b('cgp-btn', 'del', { ...at, 'aria-label': 'Odebrat z plánu: ' + goalLabel(g), title: 'Odebrat z plánu' }, '✕'));
        }));
      };

      const draw = () => {
        const st = planState(), plan = loadPlan(), pls = shown(st, plan), left = Object.values(st).filter((p) => !pls.includes(p)), lost = plan.items.filter((x) => !st[x.p]).length;
        if (!pls.length) picking = true;
        const p = pls.find((x) => x.id === cur) || pls.find((x) => x.state === 'ok') || pls[0];
        cur = p ? p.id : '';
        const kids = [n('div', 'cgp-goal-pls', {}, ...pls.map((x) => cell(x, x === p)), left.length && pls.length ? b('cgp-goal-cs', 'pick', { 'aria-expanded': String(picking) }, picking ? 'Zavřít výběr' : '+ Planeta') : null),
          picking && left.length ? n('div', 'cgp-goal-pk', {}, n('div', 'cgp-goal-sec', {}, 'Vyber planetu'), n('div', 'cgp-goal-pls', {}, ...left.map((x) => n('span', 'cgp-goal-p', {}, b('', 'addp', { 'data-p': x.id }, n('i', '', {}, '[' + x.coord + ']'), n('b', '', {}, short1(x))))))) : null,
          ...(p ? [status(p, st), haul && missText(p.miss) ? haulBox(p, st) : null, cards(p), rest(p)] : []),
          lost ? n('div', 'cgp-goal-f', {}, n('span', 'cgp-mut', {}, plural(lost, 'cíl patří planetě', 'cíle patří planetě', 'cílů patří planetě') + ', kterou už nemáš.'), b('cgp-goal-lk', 'lost', {}, 'Smazat')) : null,
          n('div', 'cgp-goal-u', { role: 'status', hidden: !msg }, n('span', '', {}, msg), back ? b('cgp-goal-cs', 'undo', {}, 'Vrátit') : null)].filter(Boolean);
        patch(main, kids);
        main.querySelectorAll('input[data-a]').forEach((i) => { put(i, 'value', i.getAttribute('value')); });
        main.querySelectorAll('select').forEach((s) => { const o = s.querySelector('option[selected]'); if (o) put(s, 'value', o.value); });
      };
      // zápis změny: text = co se stalo; vrátit jde poslední změna, pokud plán mezitím nezměnila jiná karta
      const change = (text, fn, quiet) => {
        const old = JSON.stringify(loadPlan()), plan = loadPlan();
        fn(plan);
        if (plan.items.length > PLAN_MAX) { msg = 'Plán je plný (' + PLAN_MAX + ' cílů). Nejdřív něco odeber.'; back = null; draw(); return; }
        if (JSON.stringify(plan) === old) { draw(); return; }
        savePlan(plan);
        back = quiet ? null : { old, now: JSON.stringify(loadPlan()) }; // + a − jde vrátit druhým tlačítkem, lišta by jen rušila
        msg = quiet ? '' : text;
        draw();
      };
      const without = (plan, ids) => { plan.items = plan.items.filter((x) => !ids.includes(x.id)); };
      const setLevel = (plan, p, t, to) => {
        const has = p.lv[t] || 0, g = p.goals.find((x) => x.type === t && !x.r && !x.q);
        if (g) without(plan, g.ids);
        if (!plan.pl.includes(p.id)) plan.pl.push(p.id);
        const v = Math.min(has + GOAL_MAX, to), row = ((NAMES[p.id] || {}).rows || {})[t], c = row && row.cost, L = row && Number(row.nl) > 0 ? Number(row.nl) : 0;
        const ref = g || (L && c && RES.every((r) => Number(c[r]) >= 0) ? { from: L - 1, to: L, cost: resOf(c) } : null), cost = v > has && goalCost(t, has, v, ref);
        if (cost) plan.items.push({ id: newPlanId(), p: p.id, pn: p.label, name: typeName(t), from: has, to: v, type: t, pg: 'buildings', cost, t: Date.now() });
      };
      const setGoal = (plan, g, v) => plan.items.forEach((x) => {
        if (!g.ids.includes(x.id)) return;
        if (g.q) { const q = Math.max(1, Math.min(1e6, v)); x.cost = Object.fromEntries(RES.map((r) => [r, Math.round(x.cost[r] * q / x.q)])); x.q = q; return; }
        const to = Math.max(g.has + 1, Math.min(g.has + GOAL_MAX, v)), cost = goalCost(g.type, g.has, to, g);
        if (cost) Object.assign(x, { from: g.has, to, cost });
      });
      const act = (e) => {
        const t = e.target.closest('[data-a]'), a = t && t.dataset.a;
        if (!a || (e.type === 'change') !== (a === 'set' || a === 'src')) return;
        const st = planState(), p = st[t.dataset.p], g = p && t.dataset.g && p.goals.find((x) => String(x.ids[0]) === t.dataset.g), ty = t.dataset.t;
        if (t.dataset.p && !p) return draw(); // planeta mezitím zmizela ze seznamu
        if (a === 'inc' || a === 'dec' || a === 'set') {
          if (!p || (!g && !(p.lv && typeof p.lv[ty] === 'number'))) return draw();
          const cur = g ? g.q || Math.max(g.to, g.has) : Math.max(p.lv[ty], ...p.goals.filter((x) => x.type === ty && !x.r && !x.q).map((x) => x.to)), by = g && g.q ? Math.max(1, Math.pow(10, Math.floor(Math.log10(cur)) - 1)) : 1;
          const v = a === 'set' ? Math.round(Number(t.value)) : cur + (a === 'inc' ? by : -by);
          if (!Number.isFinite(v) || (a === 'set' && !t.value)) return draw();
          change('', (plan) => (g ? setGoal(plan, g, v) : setLevel(plan, p, ty, v)), true);
        }
        if (a === 'src') { src = t.value; return draw(); }
        if (a === 'ship') { ship = t.dataset.k; try { localStorage.setItem(TDL_SHIP_KEY, ship); } catch (x) { /* jen pro toto okno */ } return draw(); }
        if (a === 'haul') { haul = !haul; return draw(); }
        if (a === 'pl') { cur = p.id; haul = false; return draw(); }
        if (a === 'pick') { picking = !picking; return draw(); }
        if (a === 'addp' && p) { picking = false; haul = false; cur = p.id; change('', (plan) => { plan.pl.push(p.id); }, true); }
        if (a === 'rm' && p) focusId = '';
        if (a === 'rm' && p) change('Planeta ' + p.label + ' je z plánu pryč' + (p.goals.length ? ' i s cíli (' + p.goals.length + ').' : '.'), (plan) => { plan.pl = plan.pl.filter((x) => x !== p.id); plan.items = plan.items.filter((x) => x.p !== p.id); });
        if (a === 'del' && g) change(g.name + ' je z plánu pryč.', (plan) => without(plan, g.ids));
        if (a === 'clr') change('Hotové cíle uklizené.', (plan) => { Object.values(st).forEach((x) => { if (x.goals.length && !plan.pl.includes(x.id)) plan.pl.push(x.id); }); without(plan, Object.values(st).flatMap((x) => x.goals.filter((y) => y.done).flatMap((y) => y.ids))); });
        if (a === 'lost') change('Smazáno.', (plan) => { plan.items = plan.items.filter((x) => st[x.p]); });
        if (a === 'undo' && back) {
          const same = JSON.stringify(loadPlan()) === back.now;
          if (same) savePlan(JSON.parse(back.old));
          msg = same ? 'Vráceno.' : 'Plán se mezitím změnil v jiné kartě, vrátit už nejde.';
          back = null;
          draw();
        }
        // prvek, na který se kliklo, zmizel: fokus nesmí spadnout na stránku pod oknem
        if (!t.isConnected || !box.contains(document.activeElement)) ((ty && main.querySelector('[data-a="inc"][data-t="' + ty + '"]')) || main.querySelector('[data-a="undo"], [data-a="pick"]') || box).focus();
      };
      const main = n('div', 'cgp-goal-b');
      box.addEventListener('click', act);
      box.addEventListener('change', act);
      box.replaceChildren(modalHead('Plán', close), main);
      draw();
      // odpočty a přílety beze změny stránky; rozepsané pole nechat být
      const tm = setInterval(() => { if (!box.isConnected) clearInterval(tm); else if (!document.hidden && !(document.activeElement && document.activeElement.matches('.cgp-goal input'))) run(draw); }, 15000);
    });
  }

  // ---------- N14: Statistiky (kalendář jako OGLight) ----------
  // Zprávy Expedice, Boj a Sběr si doplněk uloží, kdykoli hráč otevře Oznámení (jen čte otevřenou stránku, pravidlo 7).
  // Každá zpráva jednou (podle data-id). Čísla zpráv držíme 14 dní; starší zprávy už nepřičítáme, ať se nic nezapočte dvakrát.
  // Spotřebu deuteria zapíše při úspěšném odeslání flotily z tohoto prohlížeče (číslo z formuláře hry).
  const ST_KEY = 'cgplus:stats:' + UNI;
  const ST_KEEP = 14;
  const MES_GEN = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
  const MES_NOM = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
  const czDay = (d) => { const [y, m, n] = d.split('-').map(Number); return n + '. ' + MES_GEN[m - 1] + ' ' + y; };
  const loadStats = () => {
    const o = loadObj(ST_KEY);
    return { days: o.days && typeof o.days === 'object' ? o.days : {}, ids: o.ids && typeof o.ids === 'object' ? o.ids : {} };
  };
  const saveStats = (s) => { try { localStorage.setItem(ST_KEY, JSON.stringify(s)); } catch (e) { /* plný úložný prostor */ } };
  // dnešek podle hodin hry (stejné hodiny jako časy ve zprávách)
  const statToday = () => { const n = srvNow(); return isNaN(n) ? new Date().toISOString().slice(0, 10) : new Date(n).toISOString().slice(0, 10); };

  // ---------- archiv bojových zpráv (1.29.0) ----------
  // 📁 u bojové zprávy uloží její kopii do IndexedDB prohlížeče (hra staré zprávy maže). Hře nic neposílá ani neklikne.
  const ARCH_MAX = 1000;
  const archDb = () => new Promise((ok, no) => {
    const q = indexedDB.open('cgplus-archiv', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('r', { keyPath: 'key' });
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  });
  // jedna transakce nad tabulkou r; fn dostane tabulku a vrátí požadavek, jehož výsledek chceme
  const archTx = (mode, fn) => archDb().then((db) => new Promise((ok, no) => {
    let tx, rq;
    try { tx = db.transaction('r', mode); rq = fn(tx.objectStore('r')); } catch (e) { db.close(); no(e); return; }
    tx.oncomplete = () => { db.close(); ok(rq && rq.result); };
    tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
  }));
  // Kopie zprávy nesmí spustit kód: pryč skripty, rámy, formuláře, on* a odkazy mimo hru (soubor archivu mohl poslat kdokoli).
  // data-tooltip-rich je HTML, které hra vloží při najetí myší, proto ho čistíme stejně.
  // Nechává jen to, co zpráva potřebuje: text, odkazy do hry, třídy vzhledu a data-* pro kola a popisky.
  // Pryč: id, for, form, name, style, obrázky (sledování), třídy pozice a třídy, na které hra věší akce.
  const ARCH_DROP = 'script,iframe,frame,frameset,object,embed,form,input,textarea,select,link,meta,style,base,noscript,template,svg,math,img,picture,source,video,audio,track,canvas,dialog';
  const ARCH_DATA = /^data-(tooltip|tooltip-rich|cr-tab|cr-panel)$/;
  const ARCH_ATTR = /^(class|href|title|colspan|rowspan|open|type|aria-[a-z-]+|role|data-[a-z-]+)$/;
  const ARCH_CLS = /^(fixed|absolute|sticky|inset-|-?z-|-?top-|-?left-|-?right-|-?bottom-|-?translate|scale-|notif|inbox|spy-|cgp-|report-|combat-splitter|loot-menu)/;
  const gameLink = (h) => { try { return new URL(h, location.href).origin === location.origin; } catch (e) { return false; } };
  const archSanitize = (html, depth = 0) => {
    const t = document.createElement('template');
    t.innerHTML = String(html || '');
    t.content.querySelectorAll(ARCH_DROP).forEach((e) => e.remove());
    // tlačítka akcí hry (Špehovat, Kopírovat API…) v kopii nepatří; zůstanou jen kola boje a lodě s popiskem
    t.content.querySelectorAll('button').forEach((b) => { if (!b.matches('.cr-tab') && !b.hasAttribute('data-tooltip-rich')) b.remove(); });
    t.content.querySelectorAll('*').forEach((e) => {
      [...e.attributes].forEach((a) => {
        const nm = a.name.toLowerCase();
        if (!ARCH_ATTR.test(nm) || (nm.startsWith('data-') && !ARCH_DATA.test(nm))
          || (nm === 'href' && !gameLink(a.value))) e.removeAttribute(a.name);
        else if (nm === 'class') e.setAttribute('class', a.value.split(/\s+/).filter((c) => c && c[0] !== '[' && !ARCH_CLS.test(c.replace(/^([\w-]+:)+/, ''))).join(' '));
        else if (nm === 'data-tooltip-rich') { if (depth < 2) e.setAttribute(a.name, archSanitize(a.value, depth + 1)); else e.removeAttribute(a.name); }
      });
      if (e.tagName === 'BUTTON') e.setAttribute('type', 'button'); // tlačítko bez formuláře nic neodešle
    });
    return t.innerHTML;
  };
  // údaje jedné zprávy ze stránky (bez kopie zprávy)
  // own = moje planety: ve svazu ACS (víc jmen na jedné straně) je strana moje flotila, jinak všichni dohromady
  const archParts = (it, own = []) => {
    const cr = it.querySelector('.combat-report');
    const side = (s) => {
      const mem = [...(s?.querySelectorAll('.whitespace-nowrap') || [])].map((m) => ({ name: (m.querySelector('.font-semibold')?.textContent || '').trim(), coords: coordKey(m.querySelector('a')?.textContent || ''),
        loss: parseNum(m.querySelector('[data-tooltip]')?.getAttribute('data-tooltip') || '') || 0 })).filter((m) => m.name && m.coords);
      const me = mem.filter((m) => own.includes(m.coords)), all = me.length ? me : mem;
      if (all.length) return { name: [...new Set(all.map((m) => m.name))].join(' + '), coords: all[0].coords, loss: all.reduce((a, m) => a + m.loss, 0) };
      const nm = s && s.querySelector('.text-sm.font-semibold');
      return { name: (nm ? nm.textContent : '').replace(/\[[\d:]+\]/, '').replace(/\s+/g, ' ').trim(), coords: coordKey(nm?.querySelector('a')?.textContent || ''),
        loss: parseNum(s?.querySelector('.text-lg[data-tooltip]')?.getAttribute('data-tooltip') || '') || 0 };
    };
    const sides = [...(cr.querySelector('.grid.grid-cols-2')?.children || [])];
    const sec = (re) => {
      const box = [...cr.querySelectorAll('span')].find((s) => re.test(s.textContent.trim()))?.closest('.p-3');
      return ['metal', 'crystal', 'deuterium'].map((k) => parseNum(box?.querySelector('.resource-icon.' + k)?.nextElementSibling?.getAttribute('data-tooltip') || '') || 0);
    };
    return { id: it.getAttribute('data-id'), title: (it.querySelector('.flex-1 span')?.textContent || '').replace(/\s+/g, ' ').trim(),
      time: [...it.querySelectorAll('span.tabular-nums')].map((x) => x.textContent.trim()).find((x) => /^\d{4}-\d{2}-\d{2} /.test(x)) || '',
      sides: [side(sides[0]), side(sides[1])], kor: sec(/^[^(]+\(\s*[\d.,]+\s*%\s*\)/), tro: sec(/\([^)]*%[^)]*%[^)]*\)/) }; // „Kořist (75%)“, „Trosky (Lodě 70% / Obrana 30%)“ v jakémkoli jazyce
  };
  // souhrn a očištěná kopie
  const archRead = (it) => {
    const cr = it.querySelector('.combat-report');
    const own = planetLinks().map((a) => coordKey(a.textContent)).filter(Boolean);
    return cr && archSummary({ ...archParts(it, own), uni: UNI, own, saved: Date.now(), html: archSanitize(cr.outerHTML) });
  };

  const archIds = new Set(); // id zpráv v archivu pro tento vesmír
  let archSpyRedraw = null; // tabulka špionáže: překreslit po změně archivu (archivované zprávy schová)
  let archOpen = false, archPanel = null, archList = [];
  const archF = { q: '', side: 'all' };
  const archSort = { k: 'time', d: -1 }; // výchozí: nejnovější nahoře
  const ARCH_KEYS = { time: (r) => r.time, side: (r) => r.side, opp: (r) => r.opp, loot: (r) => r.loot[0] + r.loot[1] + r.loot[2], theirLoss: (r) => r.theirLoss, myLoss: (r) => r.myLoss, net: archNet,
    debris: (r) => r.debris[0] + r.debris[1] + r.debris[2], fleet: (r) => (r.fleet == null ? NaN : r.fleet), def: (r) => (r.def == null ? NaN : r.def) };
  const ARCH_DEF = { side: 1, opp: 1 }; // text A–Z, čísla a datum od největšího
  const archBtnSet = (b, on) => {
    b.textContent = b.classList.contains('cgp-arch-s') ? (on ? '📁✓' : '📁') : on ? '📁 ✓ V archivu' : '📁 Archivovat'; // v tabulce špionáže jen ikonka
    b.title = on ? 'V archivu doplňku. Klik zprávu z archivu vyjme.' : 'Archivovat: kopie zůstane, i když hra starou zprávu smaže. Když ji smažeš košem ty, zmizí i kopie.';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('on', on);
  };
  const archCount = () => document.querySelectorAll('.cgp-arch-n').forEach((n) => { n.textContent = String(archIds.size); });
  // ids = jedno číslo zprávy, nebo pole čísel
  const archMark = (ids, on) => {
    [].concat(ids).forEach((id) => {
      if (on) archIds.add(id); else archIds.delete(id);
      document.querySelectorAll('.notification-item[data-id="' + CSS.escape(id) + '"] .cgp-arch, .cgp-arch-s[data-id="' + CSS.escape(id) + '"]').forEach((b) => archBtnSet(b, on));
    });
    archCount();
    if (archSpyRedraw) archSpyRedraw();
  };
  const archDel = (ids) => archTx('readwrite', (s) => { [].concat(ids).forEach((id) => s.delete(UNI + ':' + id)); }).then(() => archMark(ids, false));

  // Hráč smazal zprávu košem hry → smazat i kopii v archivu (přání uživatele 17. 12. 2026). Jen posloucháme odeslání formuláře hry.
  // Hra po úspěchu řádek sbalí (max-height 0) a odebere; když mazání selže, řádek zůstane a kopie taky.
  // „Smazat vše“ ve hře archiv nemění: čísla zpráv z dalších stránek neznáme.
  function archFollowDel(ev) {
    const f = ev.target, row = f.closest && f.closest('.spy-row, .notification-item');
    const id = row && archDelId(f.getAttribute('action'), f.querySelector('[name=_method]')?.value);
    if (!id) return;
    const end = Date.now() + 15000;
    const t = setInterval(() => {
      const done = !row.isConnected && parseFloat(row.style.maxHeight) === 0;
      if (!done && Date.now() < end) return;
      clearInterval(t);
      if (done) archDel(id).catch(() => alert('Zprávu se nepodařilo smazat z archivu.'));
    }, 100);
  }

  // klik na 📁: uložit, nebo z archivu vyjmout; read() vrátí záznam (nebo vyhodí chybu s důvodem)
  const archClick = (b, id, read) => {
    if (b.disabled) return;
    b.disabled = true;
    let job;
    try {
      if (!id) throw new Error('id');
      if (archIds.has(id)) job = archDel(id);
      else if (archIds.size >= ARCH_MAX) throw new Error('full');
      else {
        const r = read();
        job = r && r.html ? archTx('readwrite', (s) => s.put(r)).then(() => archMark(id, true)) : Promise.reject(new Error('read'));
      }
    } catch (e) { job = Promise.reject(e); }
    job.catch((e) => alert(e && e.message === 'full' ? 'Archiv je plný (' + ARCH_MAX + ' zpráv). Vyjmi staré zprávy.'
      : e && e.message === 'planets' ? 'Seznam planet vpravo ještě není načtený. Počkej chvíli a zkus to znovu.'
        : e && e.message === 'id' ? 'U této zprávy jsem nenašel její číslo, proto ji nejde archivovat.' : 'Zprávu se nepodařilo uložit do archivu.'))
      .finally(() => { b.disabled = false; });
  };
  // Špionáž: řádek tabulky kořisti → záznam archivu. Číslo zprávy bereme od hry (data-id nebo adresa koše).
  const archSpyId = (r) => {
    const m = /(\d{3,})/.exec(r.d.getAttribute('data-id') || r.d.closest('[data-id]')?.getAttribute('data-id') || r.delBtn?.getAttribute('data-url') || r.delBtn?.getAttribute('onclick') || '');
    return m ? m[1] : '';
  };
  const archSpyRead = (r) => {
    const c = r.d.cloneNode(true);
    c.open = true; // v archivu rovnou rozbalená
    return archClean({ id: archSpyId(r), uni: UNI, title: 'Špionáž ' + r.coords + ' ' + r.player, time: r.ageDate, side: 's', opp: r.player, coords: coordKey(r.coords),
      loot: [r.loot > 0 ? r.loot : 0, 0, 0], debris: [r.debris > 0 ? r.debris : 0, 0, 0], fleet: r.fleet, def: r.def, saved: Date.now(), html: archSanitize(c.outerHTML) });
  };

  function archButtons() {
    document.querySelectorAll('.notification-item[data-id]').forEach((it) => {
      if (!it.querySelector('[data-report-type="combat"]') || it.querySelector('.cgp-arch')) return;
      const id = it.getAttribute('data-id');
      const b = el('button', 'cgp-arch');
      b.type = 'button';
      archBtnSet(b, archIds.has(id));
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation(); // klik nesmí rozbalit zprávu ve hře
        archClick(b, id, () => {
          if (!planetLinks().length) throw new Error('planets'); // bez seznamu planet nepoznáme útok od obrany
          return archRead(it);
        });
      });
      const head = it.children[0], fav = head && head.querySelector('.notif-fav-btn');
      if (fav) fav.before(b); else if (head) head.append(b);
    });
  }

  // 📁 Archiv v řádku záložek Boj, Expedice…; otevře deník místo seznamu zpráv hry
  function archTabAdd() {
    const row = document.querySelector('.inbox-sub-tabs');
    if (!row || row.querySelector('.cgp-arch-tab')) return;
    const tab = el('button', 'cgp-arch-tab flex-1 min-w-0 flex items-center justify-center gap-1.5 py-2.5 px-2 text-[0.7rem] font-medium');
    tab.type = 'button';
    tab.setAttribute('aria-pressed', 'false');
    tab.append('📁', el('span', 'cgp-arch-tx', 'Archiv'), el('span', 'cgp-arch-n', String(archIds.size)));
    tab.title = 'Archiv zpráv';
    tab.setAttribute('aria-label', 'Archiv zpráv');
    tab.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); archShow(!archOpen); });
    row.append(tab);
    // záložka hry zavře archiv (hra pak ukáže svůj seznam); posluchač jen jednou, i když hra řádek překreslí
    const par = row.parentElement;
    if (!par.dataset.cgpArch) {
      par.dataset.cgpArch = '1';
      par.addEventListener('click', (ev) => { if (archOpen && ev.target.closest('a') && !ev.target.closest('.cgp-arch-panel')) archShow(false); });
    }
    if (archOpen) archShow(true);
  }
  function archShow(on) {
    archOpen = on;
    const row = document.querySelector('.inbox-sub-tabs');
    if (!row) return;
    row.querySelectorAll('.cgp-arch-tab').forEach((t) => t.setAttribute('aria-pressed', on ? 'true' : 'false'));
    let n = row.nextElementSibling;
    for (; n; n = n.nextElementSibling) if (!n.classList.contains('cgp-arch-panel')) n.classList.toggle('cgp-arch-hide', on);
    if (!on) { if (archPanel) archPanel.remove(); archPanel = null; archList = []; return; }
    if (archPanel && archPanel.isConnected) return;
    archPanel = el('div', 'cgp-arch-panel');
    row.after(archPanel);
    archPanel.append(el('div', 'cgp-arch-empty', 'Načítám archiv…'));
    archTx('readonly', (s) => s.getAll())
      .then((all) => { archList = (all || []).map(archClean).filter((r) => r && r.uni === UNI).sort((a, b) => (a.time < b.time ? 1 : -1)); archBuild(); })
      .catch(() => { if (archPanel) archPanel.replaceChildren(el('div', 'cgp-arch-empty', 'Archiv nejde otevřít. Prohlížeč asi nepovoluje úložiště stránky.')); });
  }
  const archWhen = (t) => (t ? t.slice(8, 10) + '. ' + t.slice(5, 7) + '. ' + t.slice(11, 16) : '—');
  function archBuild() {
    if (!archPanel) return;
    const sum = el('div', 'cgp-arch-sum');
    const q = el('input');
    q.type = 'search';
    q.placeholder = 'Hledat soupeře nebo [souřadnice]';
    q.setAttribute('aria-label', 'Hledat v archivu');
    q.value = archF.q;
    q.addEventListener('input', () => { archF.q = q.value; archDraw(); });
    const chips = [['all', 'Vše'], ['a', 'Útok'], ['d', 'Obrana'], ['s', 'Špionáž']].map(([k, t]) => {
      const c = el('button', 'cgp-arch-chip', t);
      c.type = 'button';
      c.dataset.k = k;
      c.addEventListener('click', () => { archF.side = k; archDraw(); });
      return c;
    });
    const exp = el('button', 'cgp-arch-act', '⇩ Uložit archiv do souboru');
    exp.type = 'button';
    exp.addEventListener('click', archExport);
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', () => { archImport(file.files[0]); file.value = ''; });
    const imp = el('button', 'cgp-arch-act', '⇧ Nahrát archiv ze souboru');
    imp.type = 'button';
    imp.addEventListener('click', () => file.click()); // klik na vlastní pole pro výběr souboru, ne na hru
    const all = el('button', 'cgp-arch-act cgp-arch-all');
    all.type = 'button';
    all.addEventListener('click', archDelShown);
    const wrap = el('div', 'cgp-arch-wrap');
    archPanel.replaceChildren(sum, el('div', 'cgp-arch-tools'), wrap);
    archPanel.children[1].append(q, ...chips, exp, imp, all, file);
    archPanel.onclick = archPanelClick;
    // Enter / mezerník jen na samotném řádku; na ✕ a odkazu ve řádku dělají svou práci
    archPanel.onkeydown = (ev) => { const tr = ev.target; if (tr.matches && tr.matches('tr.r') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); archToggle(tr); } };
    archDraw();
  }
  // smaže jen to, co je vidět: s filtrem nebo hledáním zbytek archivu zůstane
  function archDelShown() {
    const ids = archList.filter((r) => archMatch(r, archF)).map((r) => r.id);
    if (!ids.length || !confirm('Smazat z archivu ' + (ids.length < archList.length ? 'zobrazené zprávy' : 'všechny zprávy') + ' (počet: ' + ids.length + ')? Nejde to vrátit.\n\nZprávy, které hra ještě má, zůstanou v Oznámeních.')) return;
    archDel(ids).then(() => { const gone = new Set(ids); archList = archList.filter((r) => !gone.has(r.id)); archDraw(); archPanel?.querySelector('input[type=search]')?.focus(); })
      .catch(() => alert('Zprávy se nepodařilo smazat.'));
  }
  function archDraw() {
    const all = archPanel && archPanel.querySelector('.cgp-arch-all');
    if (!all) return; // zavřeno, nebo se archiv ještě načítá
    const list = sortRows(archList.filter((r) => archMatch(r, archF)), ARCH_KEYS[archSort.k], archSort.d);
    all.hidden = !list.length;
    all.textContent = '🗑 Smazat ' + (list.length < archList.length ? 'zobrazené' : 'vše') + ' (' + list.length + ')';
    const t = archTotals(list);
    archPanel.querySelectorAll('.cgp-arch-chip').forEach((c) => c.setAttribute('aria-pressed', c.dataset.k === archF.side ? 'true' : 'false'));
    const card = (label, v) => { const d = el('div'); d.append(el('small', '', label), el('b', '', v)); return d; };
    const spyMode = archF.side === 's'; // jen špionáž: vlastní sloupce a součty
    archPanel.querySelector('.cgp-arch-sum').replaceChildren(...(spyMode
      ? [card('Špionáží v archivu', fmt(t.n)), card('Možná kořist celkem', short(list.reduce((s, r) => s + ARCH_KEYS.loot(r), 0))),
        card('Bez flotily a obrany', fmt(list.filter((r) => r.fleet === 0 && r.def === 0).length)), card('Trosky celkem', short(list.reduce((s, r) => s + ARCH_KEYS.debris(r), 0)))]
      : [card('Zprávy v archivu', fmt(t.n)), card('Kořist celkem', short(t.loot)), card('Zničeno soupeři', short(t.theirLoss)), card('Moje ztráty', short(t.myLoss))]));
    const wrap = archPanel.querySelector('.cgp-arch-wrap');
    if (!list.length) {
      wrap.replaceChildren(el('div', 'cgp-arch-empty', archList.length ? 'Žádná zpráva neodpovídá. Zkus jiné hledání nebo filtr.' : 'Archiv je prázdný. Ve Špionáži klikni v tabulce kořisti na 📁, v Boji u zprávy na 📁 Archivovat.'));
      return;
    }
    const tb = el('tbody');
    list.forEach((r) => {
      const tr = el('tr', 'r');
      tr.tabIndex = 0;
      tr.dataset.id = r.id;
      tr.setAttribute('aria-expanded', 'false');
      tr.title = 'Klik nebo Enter: celá zpráva';
      const who = el('td', 'l', r.opp || '?');
      if (r.coords) {
        const [g, s, p] = r.coords.split(':');
        const a = el('a', 'cgp-arch-c', ' [' + r.coords + ']');
        a.href = '/' + UNI + '/galaxy?galaxy=' + g + '&system=' + s + '&position=' + p;
        who.append(a);
      }
      const net = archNet(r);
      const x = el('button', 'cgp-arch-x', '✕');
      x.type = 'button';
      x.title = 'Vyjmout z archivu';
      x.setAttribute('aria-label', 'Vyjmout zprávu z archivu');
      const lootT = r.loot[0] + r.loot[1] + r.loot[2], q = (v) => (v == null ? '?' : short(v));
      if (spyMode) {
        tr.append(el('td', 'l', archWhen(r.time)), who, el('td', '', short(lootT)), el('td', '', short(ARCH_KEYS.debris(r))),
          el('td', r.fleet > 0 ? 'neg' : r.fleet === 0 ? 'pos' : '', q(r.fleet)), el('td', r.def > 0 ? 'neg' : r.def === 0 ? 'pos' : '', q(r.def)), el('td'));
      } else {
        const spy = r.side === 's';
        tr.append(el('td', 'l', archWhen(r.time)), el('td', 'l', spy ? 'Špionáž' : r.side === 'a' ? 'Útok' : 'Obrana'), who,
          el('td', '', (spy && lootT ? '~' : '') + short(lootT)), el('td', '', spy ? '—' : short(r.theirLoss)), el('td', '', spy ? '—' : short(r.myLoss)),
          el('td', spy ? '' : net >= 0 ? 'pos' : 'neg', spy ? '—' : (net >= 0 ? '+' : '−') + short(Math.abs(net))), el('td'));
      }
      tr.lastChild.append(x);
      tb.append(tr);
    });
    const tbl = el('table', 'cgp-arch-t');
    const hr = el('tr');
    const resort = () => { archDraw(); archPanel && archPanel.querySelector('.cgp-sort[data-k="' + archSort.k + '"]')?.focus(); };
    (spyMode ? [['DATUM', 'l', 'time'], ['HRÁČ', 'l', 'opp'], ['KOŘIST', '', 'loot'], ['TROSKY', '', 'debris'], ['FLOTILA', '', 'fleet'], ['OBRANA', '', 'def'], ['', '']]
      : [['DATUM', 'l', 'time'], ['STRANA', 'l', 'side'], ['SOUPEŘ', 'l', 'opp'], ['KOŘIST', '', 'loot'], ['ZNIČENO', '', 'theirLoss'], ['ZTRÁTY', '', 'myLoss'], ['ČISTÝ', '', 'net'], ['', '']])
      .forEach(([h, c, k]) => hr.append(sortTh(h, c, k, archSort, ARCH_DEF, resort)));
    const th = el('thead');
    th.append(hr);
    tbl.append(th, tb);
    wrap.replaceChildren(tbl);
  }
  function archToggle(tr) {
    const nx = tr.nextElementSibling;
    if (nx && nx.classList.contains('det')) { nx.remove(); tr.setAttribute('aria-expanded', 'false'); return; }
    const r = archList.find((x) => x.id === tr.dataset.id);
    if (!r) return;
    const d = el('tr', 'det'), td = el('td'), box = el('div', 'cgp-arch-box');
    td.colSpan = tr.children.length;
    box.innerHTML = archSanitize(r.html); // znovu očistit: záznam mohl přijít ze souboru
    td.append(box);
    d.append(td);
    tr.after(d);
    tr.setAttribute('aria-expanded', 'true');
  }
  function archPanelClick(ev) {
    const tab = ev.target.closest('.cr-tab[data-cr-tab]');
    if (tab) { // kola boje: hra je přepíná skriptem, v kopii to děláme sami
      ev.stopPropagation();
      const cr = tab.closest('.combat-report'), k = tab.getAttribute('data-cr-tab');
      if (!cr) return;
      cr.querySelectorAll('.cr-tab[data-cr-tab]').forEach((b) => {
        const on = b === tab;
        ['bg-accent-blue/20', 'text-accent-blue'].forEach((c) => b.classList.toggle(c, on));
        ['text-dark-400', 'hover:text-dark-200', 'hover:bg-dark-700'].forEach((c) => b.classList.toggle(c, !on));
      });
      cr.querySelectorAll('[data-cr-panel]').forEach((p) => p.classList.toggle('hidden', p.getAttribute('data-cr-panel') !== k));
      return;
    }
    const x = ev.target.closest('.cgp-arch-x');
    if (x) {
      const tr = x.closest('tr.r'), id = tr && tr.dataset.id;
      if (!id || !confirm('Vyjmout zprávu z archivu? Když ji hra už smazala, nepůjde vrátit.')) return;
      archDel(id).then(() => { archList = archList.filter((r) => r.id !== id); archDraw(); }).catch(() => alert('Zprávu se nepodařilo vyjmout.'));
      return;
    }
    if (ev.target.closest('a, .cgp-arch-tools, tr.det')) return;
    const tr = ev.target.closest('tr.r');
    if (tr) archToggle(tr);
  }
  function archExport() {
    archTx('readonly', (s) => s.getAll()).then((all) => {
      const items = (all || []).map(archClean).filter(Boolean);
      const blob = new Blob([JSON.stringify({ app: 'cozmogame-plus-archiv', saved: new Date().toISOString(), items })], { type: 'application/json' });
      const a = el('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'cozmogame-plus-archiv-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.append(a);
      a.click(); // klik na vlastní odkaz = uložení souboru, se hrou nic nedělá
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }).catch(() => alert('Archiv se nepodařilo uložit do souboru.'));
  }
  function archImport(f) {
    if (!f || f.size > 200 * 1024 * 1024) { alert('Soubor je moc velký nebo chybí.'); return; }
    const rd = new FileReader();
    rd.onload = () => {
      let o;
      try { o = JSON.parse(String(rd.result)); } catch (e) { alert('Soubor není archiv CozmoGame Plus.'); return; }
      if (!o || o.app !== 'cozmogame-plus-archiv' || !Array.isArray(o.items)) { alert('Soubor není archiv CozmoGame Plus.'); return; }
      const items = o.items.slice(0, 5000).map(archClean).filter((r) => r && r.html);
      if (!items.length) { alert('V souboru nejsou žádné zprávy.'); return; }
      archTx('readonly', (s) => s.getAllKeys()).then((keys) => {
        const have = new Set(keys || []);
        const fresh = items.filter((r) => !have.has(r.key));
        const room = Math.max(0, ARCH_MAX - have.size);
        const put = items.filter((r) => have.has(r.key)).concat(fresh.slice(0, room));
        if (!put.length) { alert('Archiv je plný (' + ARCH_MAX + ' zpráv). Vyjmi staré zprávy.'); return null; }
        if (!confirm('Nahrát ' + put.length + ' zpráv do archivu? Zprávy se stejným číslem se přepíšou.'
          + (fresh.length > room ? ' ' + (fresh.length - room) + ' zpráv se nevejde (strop ' + ARCH_MAX + ').' : ''))) return null;
        put.forEach((r) => { r.html = archSanitize(r.html); }); // do prohlížeče jen očištěné
        return archTx('readwrite', (s) => { put.forEach((r) => s.put(r)); }).then(() => put);
      })
        .then((put) => { if (!put) return; archMark(put.filter((r) => r.uni === UNI).map((r) => r.id), true); archShow(false); archShow(true); })
        .catch(() => alert('Archiv se nepodařilo nahrát. Úložiště prohlížeče je možná plné.'));
    };
    rd.readAsText(f);
  }
  function archive() {
    if (typeof indexedDB === 'undefined') return;
    css.textContent += `
    .cgp-arch{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border:1px solid transparent;border-radius:5px;background:none;color:#8b949e;font-size:.7rem;cursor:pointer;white-space:nowrap;flex-shrink:0}
    .cgp-arch:hover{color:#aff5b4;border-color:rgba(46,160,67,.45)}
    .cgp-arch.on{color:#aff5b4;background:rgba(46,160,67,.15);border-color:rgba(46,160,67,.45)}
    .cgp-arch:focus-visible,.cgp-arch-tab:focus-visible,.cgp-arch-chip:focus-visible,.cgp-arch-act:focus-visible,.cgp-arch-x:focus-visible{outline:2px solid #58a6ff;outline-offset:1px}
    .cgp-arch-tab{color:#7ee787;background:transparent;border:0;cursor:pointer}
    .cgp-arch-tab[aria-pressed=true]{background:rgba(46,160,67,.15);color:#aff5b4}
    .cgp-arch-n{display:inline-block;min-width:18px;padding:0 5px;border-radius:9px;background:rgba(46,160,67,.25);color:#aff5b4;font-size:.65rem;text-align:center}
    .cgp-arch-hide{display:none!important}
    .cgp-arch-panel{margin-top:1rem}
    .cgp-arch-sum{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
    .cgp-arch-sum>div{background:rgba(27,33,41,.6);border:1px solid #21262d;border-radius:8px;padding:8px 12px;min-width:0}
    .cgp-arch-sum small{display:block;color:#8b949e;font-size:.65rem}
    .cgp-arch-sum b{font-size:1.05rem;font-variant-numeric:tabular-nums}
    .cgp-arch-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:10px 0}
    .cgp-arch-tools input[type=search]{background:#0d1117;border:1px solid #21262d;color:#e6edf3;border-radius:6px;padding:6px 10px;flex:1 1 200px;min-width:0;font-size:.8rem}
    .cgp-arch-chip,.cgp-arch-act{background:#11161d;border:1px solid #21262d;color:#8b949e;border-radius:14px;padding:4px 11px;font-size:.7rem;cursor:pointer}
    .cgp-arch-chip[aria-pressed=true]{color:#e6edf3;border-color:#58a6ff;background:rgba(88,166,255,.12)}
    .cgp-arch-act{border-radius:6px}
    .cgp-arch-all{color:#ff7b72;border-color:rgba(248,81,73,.4)}
    .cgp-arch-all:hover{background:rgba(248,81,73,.15)}
    .cgp-arch-all[hidden]{display:none}
    .cgp-arch-wrap{overflow-x:auto;position:relative}
    .cgp-arch-t{width:100%;border-collapse:collapse;font-size:.75rem;font-variant-numeric:tabular-nums}
    .cgp-arch-t th{text-align:right;color:#8b949e;font-weight:500;font-size:.65rem;padding:6px 8px;border-bottom:1px solid #21262d;white-space:nowrap}
    .cgp-arch-t td{text-align:right;padding:7px 8px;border-bottom:1px solid #21262d;white-space:nowrap}
    .cgp-arch-t .l{text-align:left}
    .cgp-arch-t th.s{color:#e3b341}
    .cgp-arch-t tr.r{cursor:pointer}
    .cgp-arch-t tr.r:hover>td{background:rgba(88,166,255,.05)}
    .cgp-arch-t tr.r:focus-visible{outline:2px solid #58a6ff;outline-offset:-2px}
    .cgp-arch-t .pos{color:#3fb950}.cgp-arch-t .neg{color:#f85149}
    .cgp-arch-c{color:#58a6ff}
    .cgp-arch-t tr.det>td{text-align:left;white-space:normal;background:#0b0f15;padding:8px}
    .cgp-arch-box{contain:paint;position:relative}
    .cgp-arch-gone{display:none!important}
    .cgp-spy-t tr.cgp-arch-row td{opacity:.45}
    .cgp-arch-x{background:none;border:1px solid #21262d;color:#8b949e;border-radius:5px;padding:0 6px;cursor:pointer}
    .cgp-arch-x:hover{color:#f85149;border-color:#f85149}
    .cgp-arch-empty{color:#8b949e;padding:24px;text-align:center;border:1px dashed #21262d;border-radius:8px}
    @media(max-width:640px){.cgp-arch-sum{grid-template-columns:repeat(2,minmax(0,1fr))}}`;
    const go = () => { archButtons(); archTabAdd(); };
    document.addEventListener('submit', archFollowDel, true); // dřív než hra, ta událost zastaví
    archTx('readonly', (s) => s.getAllKeys())
      .then((keys) => (keys || []).forEach((k) => { if (String(k).startsWith(UNI + ':')) archIds.add(String(k).slice(UNI.length + 1)); }))
      .catch((e) => console.warn('[CozmoGame Plus] archiv', e))
      .finally(() => {
        if (archSpyRedraw) archSpyRedraw(); // tabulka špionáže vznikla dřív, než se archiv načetl
        run(go);
        let tm = 0;
        new MutationObserver((muts) => {
          if (!muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && !n.closest('.cgp-arch-panel') && (n.matches('.notification-item, .inbox-sub-tabs') || !!n.querySelector('.notification-item, .inbox-sub-tabs'))))) return;
          clearTimeout(tm);
          tm = setTimeout(() => run(go), 300);
        }).observe(document.body, { childList: true, subtree: true });
      });
  }

  // Hra přepíná záložky Oznámení (Boj, Expedice, Sběr) a stránky bez nového načtení stránky (21. 11. 2026),
  // proto seznam zpráv hlídáme a nové zprávy dočteme. Jen čtení stránky, nic se neodesílá.
  // Historie nájezdů pro widget Nejlepší piráti: každý můj útok ze zpráv Boj jednou (podle čísla zprávy). Vlastní seznam, statistika drží jen denní součty.
  const HIST_KEY = 'cgplus:hist:' + UNI;
  const HARV_KEY = 'cgplus:hsb:' + UNI;
  const REB_KEY = 'cgplus:reb:' + UNI;
  const MADE_KEY = 'cgplus:made:' + UNI;
  const SENT_KEY = 'cgplus:sent:' + UNI;
  const histNow = () => { const now = srvNow(); return isNaN(now) ? Date.now() : now; };
  // Až 2000 zpráv: stejný text se minutu znovu nerozebírá. Záznamy jsou společné, volající je smí jen číst.
  let histMemo = null;
  const loadHist = () => {
    const raw = localStorage.getItem(HIST_KEY) || '', t = performance.now();
    if (!histMemo || histMemo.raw !== raw || t - histMemo.t > 60000) histMemo = { raw, t, list: histClean(loadObj(HIST_KEY), histNow()) };
    return histMemo.list.slice();
  };
  const SPLIT_KEY = 'cgplus:split:' + UNI;
  const loadSplit = () => splitClean(loadObj(SPLIT_KEY));
  // Stránka hry „Rozdělení po boji“ s vyplněným kódem: trosky bojujících si najde sama
  const splitHref = (codes) => '/' + UNI + '/combat-splitter?c=' + codes;
  // { den serveru: { loss, ally, acs: nájezdy svazu } } pro dayTotal a Statistiky
  const dayExtra = () => {
    const o = {}, list = loadHist(), at = (t) => { const d = srvStr(t).slice(0, 10); return o[d] = o[d] || { loss: 0, ally: [0, 0, 0], acs: [] }; };
    list.forEach((r) => { if (r.def) at(r.t).loss += r.loss; });
    if (list.some((r) => r.acs)) histRaids(list, loadHarv(), () => 0, loadSplit()).forEach((g) => { if (g.acs) { const x = at(g.t); x.acs.push(g); x.ally = x.ally.map((n, i) => n + g.ally[i]); } });
    return o;
  };
  const loadHarv = () => harvClean(loadObj(HARV_KEY), histNow());
  // Odhad paliva při 100 % rychlosti pro lety, které neodešly z tohoto prohlížeče. Zpráva rychlost neříká: pomalejší let stál méně.
  const histFuel = (fleet, from, to, f = fuelF(), speeds = loadObj(SPEED_KEY)) => (from && to ? cgFuel(fleet, cgDist(from.split(':').map(Number), to.split(':').map(Number), galN()), f, 100, speeds) : 0);
  // Moje flotila z tabulky „Konečné“ ve zprávě z boje: { start, lost } po typech. null = tabulku neznám.
  const archFleet = (it, own) => {
    const cr = it.querySelector('.combat-report'), p = cr.querySelector('[data-cr-panel="final"]') || cr, start = {}, lost = {};
    const isMine = (d) => own.includes(coordKey(d.closest('.p-3')?.querySelector('a')?.textContent || '')), all = [...p.querySelectorAll('.cr-details')], mine = all.filter(isMine);
    if (!mine.length) return null;
    const read = (list, start, lost) => list.forEach((d) => d.querySelectorAll('.ship-icon').forEach((i) => {
      const k = [...i.classList].find((c) => Object.hasOwn(CG_U, c)), td = i.closest('.grid')?.children;
      if (!k || !td || td.length < 4) return;
      const a = parseNum(td[1].textContent) || 0, z = parseNum(td[3].textContent) || 0;
      start[k] = (start[k] || 0) + a;
      if (a > z) lost[k] = (lost[k] || 0) + a - z;
    }));
    read(mine, start, lost);
    if (!Object.keys(start).length) return null;
    // svaz ACS: ostatní útočníci vedle mé flotily
    const isAtt = (d) => /^\s*(Útočník|Attacker)/i.test(d.closest('.p-3')?.textContent || ''), allies = isAtt(mine[0]) ? all.filter((d) => !isMine(d) && isAtt(d)) : [], s2 = {}, l2 = {};
    read(allies, s2, l2);
    const val = shipsCost(start);
    return { start, lost, ...(Object.keys(s2).length ? { acs: [val, val + shipsCost(s2), l2, splitKey([it.querySelector('.combat-splitter-code-btn')?.getAttribute('data-code') || ''])] } : {}) };
  };
  // Ztracené lodě: „−1000“ = kolik jich bylo zničeno celkem. Jakmile z nich něco objednáš, v závorce je
  // výroba minus ztráty: objednáno 400 = „−1000 (−600)“, objednáno 1100 = „−1000 (+100)“.
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const lostNode = (n, left, plus) => {
    const s = el('span', 'cgp-lost', '−' + fmt(n)), net = plus - left, made = n + net;
    if (made > 0) s.append(' ', el(net ? 'span' : 'b', net > 0 ? 'cgp-pos' : '', '(' + (net > 0 ? '+' : net ? '−' : '') + fmt(Math.abs(net)) + ')'));
    s.title = 'Zničeno ' + fmt(n) + ', objednáno ' + fmt(made);
    return s;
  };
  function scanHarv() {
    const list = loadHarv(), have = new Set(list.map((r) => r.id)), sent = loadObj(SENT_KEY).list, add = [];
    document.querySelectorAll('.notification-item[data-id]').forEach((it) => {
      const id = it.getAttribute('data-id');
      if (have.has(id) || !it.querySelector('i.bi-recycle')) return;
      const text = it.textContent.replace(/\s+/g, ' '), v = parseHarvest(it), c = coordKey(/\[\d+:\d+:\d+\]/.exec(text)?.[0] || ''), t = srvMs(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.exec(text)?.[0] || '');
      if (!v || !c || isNaN(t) || t < Date.now() - 89 * 864e5) return;
      const n = icoNum(it.querySelector('.ship-icon.recycler')), fl = sentFind(sent, c, t, { recycler: n });
      add.push({ id, t, c, n, res: [v.metal, v.crystal, v.deuterium], fuel: fl ? fl[3] : 0 });
    });
    if (!add.length) return;
    saveObj(HARV_KEY, harvPack(harvClean(harvPack([...list, ...add]), histNow())));
    redrawSide();
    document.dispatchEvent(new CustomEvent('cgp-stats')); // denní karta: podíl spojenců na troskách
  }
  function scanHist() {
    const items = [...document.querySelectorAll('.notification-item[data-id]')].filter((it) => it.querySelector('.combat-report'));
    const own = planetLinks().map((a) => coordKey(a.textContent)).filter(Boolean);
    if (!items.length || !own.length) return; // bez seznamu planet nevím, čí je útok: příště
    // zprávu bez lodí (uložila ji verze před 1.48.0) přečti znovu
    const list = loadHist(), have = new Map(list.map((r) => [r.id, !!r.ships && !(r.acs && !r.acs[3])])), spy = loadObj(SPYDB_KEY), sent = loadObj(SENT_KEY).list, add = [];
    items.forEach((it) => {
      if (have.get(it.getAttribute('data-id'))) return;
      const f = archFleet(it, own);
      if (!f && have.has(it.getAttribute('data-id'))) return;
      const p = archParts(it, own), r = archSummary({ ...p, uni: UNI, own }), t = r ? srvMs(r.time) : NaN, from = p.sides[0].coords; // v mém útoku jsem strana 0
      if (!r || isNaN(t) || t < Date.now() - 89 * 864e5) return; // starší by histClean hned zahodil
      if (r.side === 'd') { // někdo (třeba mimozemšťané) útočil na mě: jen lodě (zničenou obranu hra po boji obnoví), do zisku z nájezdů nepatří
        const home = p.sides[1].coords;
        if (f && own.includes(home)) add.push({ id: r.id, t, c: home, who: r.opp, res: [0, 0, 0], loss: shipsCost(f.lost), deb: 0, def: true, ships: f.lost, fuel: 0, from: '', pct: 0 });
        return;
      }
      if (!r.coords) return;
      const fl = f && sentFind(sent, r.coords, t, f.start); // přesné palivo, když jsi let poslal z tohoto prohlížeče
      // zpráva z boje neříká, jestli je cíl pirát: hráče poznám jen podle mé špionáže, jinak ho beru jako piráta
      add.push({ id: r.id, t, c: r.coords, who: r.opp, res: r.loot, loss: r.myLoss, deb: r.debris[0] + r.debris[1] + r.debris[2], player: !!spy[r.coords] && spy[r.coords].pir === false && !spy[r.coords].post,
        ...(f ? { ships: f.lost, fuel: fl ? fl[3] : histFuel(f.start, from, r.coords), from, pct: fl ? fl[4] : 0, ...(f.acs ? { acs: f.acs } : {}) } : {}) });
    });
    if (!add.length) return;
    saveObj(HIST_KEY, histPack(histClean(histPack([...list, ...add]), histNow())));
    redrawSide();
    document.dispatchEvent(new CustomEvent('cgp-stats')); // denní karta: ztráty v obraně
  }

  function importStats() {
    const scan = () => { if (isOn('stats')) run(scanStats); if (isOn('side') || isOn('detail')) { run(scanHist); run(scanHarv); } };
    scan();
    let tm = 0;
    const hasItem = (n) => n.nodeType === 1 && !n.closest('.cgp-arch-panel') && (n.matches('.notification-item') || !!n.querySelector('.notification-item'));
    new MutationObserver((muts) => {
      if (!muts.some((m) => [...m.addedNodes].some(hasItem))) return;
      clearTimeout(tm);
      tm = setTimeout(scan, 300);
    }).observe(document.body, { childList: true, subtree: true });
  }
  function scanStats() {
    const items = [...document.querySelectorAll('.notification-item[data-id]')];
    if (!items.length) return;
    const st = loadStats();
    const minDay = shiftDay(statToday(), -ST_KEEP);
    const own = planetLinks().map((a) => coordKey(a.textContent)).filter(Boolean);
    let n = 0;
    items.forEach((it) => {
      const id = it.getAttribute('data-id');
      if (!id || st.ids[id]) return;
      const time = [...it.querySelectorAll('span.tabular-nums')].map((x) => x.textContent.trim()).find((x) => /^\d{4}-\d{2}-\d{2} /.test(x)) || '';
      const day = time.slice(0, 10);
      if (!day || day < minDay) return;
      const title = it.querySelector('.flex-1 span')?.textContent || '', rep = it.querySelector('[data-report-type]')?.getAttribute('data-report-type');
      const empty = !rep && !it.querySelector('.whitespace-pre-line')?.nextElementSibling; // expedice bez nálezu: jen text, žádný rámeček a žádný data-report-type
      const type = rep || (it.querySelector('i.bi-recycle') ? 'harvest' : it.querySelector('i.bi-compass') && (empty || /^\s*Expedi/i.test(title)) ? 'expedition' : '');
      let kind = '';
      let v = null;
      if (type === 'expedition') {
        kind = 'e';
        v = parseExpedition(title, it, document.documentElement.lang === 'cs' ? /nenašla nic/i.test(it.textContent) : empty); // shortcut: v jiném jazyce spadne návrat zkratkou mezi „nic“, dokud neznáme jeho text
      } else if (type === 'combat') {
        if (!own.length) return; // seznam planet ještě není: nevím, čí je útok; spočítat příště
        const sides = it.querySelector('.combat-report .grid.grid-cols-2')?.children || [];
        const att = sides[0]?.textContent || '';
        if (!own.some((c) => att.includes('[' + c + ']'))) { st.ids[id] = day; n++; return; } // obrana nebo cizí boj: nepočítat
        const p = archParts(it, own);
        kind = 'r';
        v = { metal: p.kor[0], crystal: p.kor[1], deuterium: p.kor[2], loss: p.sides[0].loss };
      } else if (type === 'harvest') {
        v = parseHarvest(it);
        if (v) kind = 'h';
      } else if (type === 'asteroid') {
        v = parseAsteroid(it);
        if (v) kind = 'a';
      }
      if (!kind) return;
      st.days[day] = fixDay(st.days[day]);
      addStat(st.days[day], kind, v);
      st.ids[id] = day;
      n++;
    });
    for (const [id, d] of Object.entries(st.ids)) if (!(d >= minDay)) delete st.ids[id];
    if (n) { saveStats(st); document.dispatchEvent(new CustomEvent('cgp-stats')); } // karta v menu se hned překreslí
  }

  // Oznámení → Boj: vedle kopírování kódu (hra) odkaz, který otevře rozdělení toho útoku (1.50.0)
  function splitLinks() {
    const own = planetLinks().map((a) => coordKey(a.textContent)).filter(Boolean);
    const go = () => document.querySelectorAll('.notification-item .combat-splitter-code-btn[data-code]').forEach((b) => {
      const code = splitKey([b.dataset.code]);
      if (!code || b.nextElementSibling?.classList.contains('cgp-spl-l')) return;
      const it = b.closest('.notification-item'), acs = !!it.querySelector('.combat-report') && !!archFleet(it, own)?.acs, a = el('a', 'cgp-spl-l' + (acs ? ' acs' : ''));
      a.href = splitHref(code);
      a.title = 'Otevřít Rozdělení po boji pro tento útok';
      a.setAttribute('aria-label', a.title);
      a.append(el('i', 'bi bi-box-arrow-up-right'), el('span', '', acs ? 'Rozdělit ACS' : 'Rozdělit'));
      b.after(a);
    });
    go();
    new MutationObserver((muts) => { if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches('.notification-item') || n.querySelector('.combat-splitter-code-btn'))))) go(); })
      .observe(document.querySelector('main') || document.body, { childList: true, subtree: true }); // další zprávy hra donačítá
  }

  // ---------- Rozdělení po boji (1.50.0): přidaný hráč bez flotily ----------
  // Hra po každé změně nakreslí #cs-players a #cs-transfers znovu. Přečteme její čísla a s přidanými hráči přepíšeme podíly, nároky a převody.
  function splitter() {
    const box = document.getElementById('cs-players'), trans = document.getElementById('cs-transfers');
    if (!box || !trans) return;
    const me = /\bME = (\d+)/.exec([...document.scripts].map((s) => (/cs-players/.test(s.textContent) ? s.textContent : '')).join(''))?.[1] || '';
    const nums = (c) => { const m = (c?.querySelector('[data-tooltip]')?.getAttribute('data-tooltip') || '').split('\n').map((x) => parseNum(x.replace(/^.*:/, '')) || 0); return [0, 1, 2].map((i) => m[i] || 0); };
    const tip = (r) => ['Kov', 'Krystal', 'Deuterium'].map((n, i) => n + ': ' + fmt(r[i])).join('\n'), tot = (r) => r[0] + r[1] + r[2];
    const pct = (s) => (s * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 });
    let key = '', base = [], orig = [], cols = 0, rec = { p: [], s: null }, rows = [], first = true;
    const save = () => { const o = loadSplit(); if (rec.p.length || rec.s != null) o[key] = { ...rec, t: Date.now() }; else delete o[key]; saveObj(SPLIT_KEY, splitClean(o)); };
    const plan = () => splitPlan(base, rec.p);
    const num = (r) => { const s = el('span', '', short(tot(r))); s.setAttribute('data-tooltip', tip(r)); return s; };
    const draw = () => {
      const table = box.querySelector('.cs-table'), r = plan(), n = base.length, names = [...base.map((b) => b.name), ...rec.p.map((x) => x[0].trim() || 'Přidaný hráč')];
      if (!table || !n) return;
      base.forEach((b, i) => {
        const on = rec.p.length > 0;
        b.row.children[1].textContent = on ? pct(r.share[i]) + '%' : b.pct;
        b.row.lastElementChild.replaceChildren(on ? num(r.due[i]) : b.node);
      });
      rows.forEach((x, i) => {
        if (x.row.parentElement !== table) table.append(x.row);
        x.pct.placeholder = pct(r.share[n + i]) + ' %';
        x.due.replaceChildren(num(r.due[n + i]));
      });
      if (!rec.p.length) { trans.replaceChildren(...orig); return; }
      trans.replaceChildren(...r.moves.map((m) => {
        const mine = m.from < n && base[m.from].id === me, l = el('div', 'cs-line' + (mine ? ' has-send' : '')), who = el('span', 'cs-who'), am = el('span', 'cs-amounts');
        who.append(el('b', '', names[m.from]), el('i', 'bi bi-arrow-right cs-arrow'), el('b', '', names[m.to]));
        RES.forEach((k, i) => {
          if (!m.res[i]) return;
          const b = el('button', 'cs-res cs-res-' + k + ' cs-copy'); // kopírování obslouží hra podle data-cs-copy
          b.type = 'button';
          b.dataset.csCopy = String(m.res[i]);
          b.dataset.csRes = k;
          b.setAttribute('data-tooltip', tip(m.res).split('\n')[i]);
          b.append(el('span', 'resource-icon ' + k + ' w-4 h-4'), short(m.res[i]));
          am.append(b);
        });
        l.append(who, am);
        if (mine) {
          const a = el('a', 'cs-send');
          a.href = '/' + UNI + '/fleet?' + RES.map((k, i) => (m.res[i] ? k + '=' + m.res[i] : '')).filter(Boolean).join('&');
          a.append(el('i', 'bi bi-truck'), 'Odeslat');
          l.append(a);
        }
        return l;
      }));
    };
    // můj podíl pro Historii a Statistiky: jen když hráč něco změnil (první vykreslení stránky je výchozí stav)
    const keep = () => {
      const i = base.findIndex((b) => b.id === me);
      if (i < 0 || !key) return;
      const s = plan().share[i], mode = document.querySelector('[data-cs-method].is-active')?.dataset.csMethod;
      rec.s = !rec.p.length && mode === 'fleet' && !box.querySelector('[data-cs-player]:not(:checked)') ? null : s;
      save();
    };
    const build = () => {
      rows.forEach((x) => x.row.remove());
      rows = rec.p.map((x) => {
        const row = el('div', 'cs-trow'), n = el('div', 'cs-cell cs-cell-name cgp-spl-n'), p = el('div', 'cs-cell cs-cell-share cgp-spl-p'), due = el('div', 'cs-cell');
        const name = el('input', 'cs-input'), part = el('input', 'cs-input'), del = el('button', '', '×');
        Object.assign(name, { type: 'text', maxLength: 30, placeholder: 'Jméno hráče', value: x[0] });
        name.setAttribute('aria-label', 'Jméno přidaného hráče');
        name.addEventListener('input', () => { x[0] = name.value; save(); draw(); });
        Object.assign(part, { type: 'number', min: '0', max: '100', step: 'any', value: x[1] == null ? '' : String(x[1]), title: 'Kolik % zisku dostane. Prázdné = rovný díl.' });
        part.setAttribute('aria-label', 'Podíl ze zisku v procentech, prázdné = rovný díl');
        part.addEventListener('input', () => { const v = Number(part.value); x[1] = part.value !== '' && v >= 0 && v <= 100 ? v : null; keep(); draw(); });
        del.type = 'button';
        del.title = 'Odebrat hráče';
        del.setAttribute('aria-label', 'Odebrat hráče');
        del.addEventListener('click', () => { rec.p = rec.p.filter((y) => y !== x); build(); keep(); draw(); add.focus(); });
        n.append(del, name);
        p.append(part);
        row.append(n, p, ...Array.from({ length: cols - 3 }, () => el('div', 'cs-cell', '0')), due);
        [...row.children].forEach((c, i) => { const l = base[0].row.children[i].getAttribute('data-label'); if (l) c.setAttribute('data-label', l); }); // popisky na telefonu
        return { row, name, pct: part, due };
      });
    };
    const bar = el('div', 'cgp-spl-a'), add = el('button', 'cs-btn', '+ Přidat hráče');
    add.type = 'button';
    add.addEventListener('click', () => { rec.p.push(['', null]); build(); keep(); draw(); rows[rows.length - 1].name.focus(); });
    bar.append(add, el('span', 'cs-hint', 'Pro hráče, který nebojoval. Nejdřív se všem vrátí ztráty, podíl v % je až ze zbytku. Procenta můžeš přepsat, prázdné = rovný díl. Přidaného hráče vidíš jen ty, odkaz pro ostatní ho neobsahuje.'));
    const read = () => {
      const list = [...box.querySelectorAll('.cs-trow:not(.cs-thead)')].filter((r) => r.querySelector('[data-cs-player]'));
      if (!list.length) { bar.remove(); return; }
      cols = list[0].children.length;
      base = list.map((r) => { const c = r.children, e = c[cols - 1]; return { row: r, id: r.querySelector('[data-cs-player]').dataset.csPlayer, name: c[0].textContent.trim(), pct: c[1].textContent, loss: nums(c[2]), hold: nums(c[cols - 2]), due: nums(e), node: e.firstElementChild }; });
      orig = [...trans.childNodes];
      const k = splitKey((new URLSearchParams(location.search).get('c') || '').split(','));
      if (k !== key) { key = k; rec = loadSplit()[k] || { p: [], s: null }; build(); first = true; }
      if (!bar.isConnected) box.after(bar);
      draw();
      if (!first) keep();
      first = false;
    };
    new MutationObserver(read).observe(box, { childList: true }); // vlastní řádky přidáváme až do tabulky uvnitř, takže se nespustí sám
    read();
  }

  // Flotila: po úspěšném odeslání (hra ukáže #send-success a pak obnoví stránku) zapíše spotřebu deuteria
  function recordFuel() {
    if (typeof window.sendFleet !== 'function') return;
    const orig = window.sendFleet;
    window.sendFleet = async function () {
      let fuel = 0, flight = null;
      try {
        fuel = parseNum(document.getElementById('info-fuel')?.textContent || '') || 0;
        const at = ['galaxy', 'system', 'position'].map((k) => parseInt(document.getElementById('target-' + k).value, 10) || 1).join(':');
        flight = { at, sig: sentSig(window.getSelectedShips()), pct: window.getSelectedSpeed(), sec: parseClock(document.getElementById('info-flight-time')?.textContent || '') };
      } catch (e) { /* nic */ }
      const out = await orig.apply(this, arguments);
      try {
        const ok = document.getElementById('send-success');
        if (fuel > 0 && ok && !ok.classList.contains('hidden')) {
          if (flight && flight.sec > 0) { // pro Historii: až přijde zpráva, palivo se k ní přiřadí
            const now = histNow(), old = loadObj(SENT_KEY).list;
            saveObj(SENT_KEY, { list: [...(Array.isArray(old) ? old : []).filter((x) => Array.isArray(x) && x[0] > now - 30 * 864e5), [now + flight.sec * 1000, flight.at, flight.sig, fuel, flight.pct]].slice(-1000) });
          }
          if (!isOn('stats')) return out;
          const st = loadStats();
          const day = statToday();
          st.days[day] = fixDay(st.days[day]);
          addStat(st.days[day], 'f', { deuterium: fuel });
          saveStats(st);
        }
      } catch (e) { console.warn('[CozmoGame Plus]', e); }
      return out;
    };
  }

  // Karta nahoře v levém menu místo loga hry: dnešní souhrn, klik otevře velký přehled.
  function statsCard() {
    const nav = document.querySelector('a[href$="/' + UNI + '/buildings"]')?.closest('nav');
    if (!nav || document.getElementById('cgp-stc')) return;
    const card = el('div', 'cgp-stc'), main = el('button', 'cgp-stc-o'), week = el('div', 'cgp-stc-w'), g = el('div', 'cgp-stc-g');
    card.id = 'cgp-stc';
    main.type = 'button';
    main.title = 'Velké číslo je čistý zisk dneška v MSU i s výrobou dolů. Dole expedice, nájezdy, sběr trosek, těžba asteroidů a spotřeba bez dolů. Klik otevře velký přehled, klik na sloupec ten den.';
    card.append(main, week, g);
    card.addEventListener('click', (ev) => { const d = ev.target.closest('[data-d]'); openStats(statToday(), d ? d.dataset.d : ''); });
    let prev = null, was = null; // hodnoty z minulého vykreslení: změněné číslo dojede na novou hodnotu a buňka krátce blikne
    const countUp = (node, from, to, f) => {
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 600);
        node.textContent = f(from + (to - from) * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const dm = (d) => Number(d.slice(8)) + '. ' + Number(d.slice(5, 7)) + '.';
    const draw = () => {
      const today = statToday(), st = loadStats(), dl = dayExtra(), t = dayTotal(fixDay(st.days[today]), dl[today]), off = srvOff();
      // výsledek dne = Čistý zisk z okna Statistiky (i s doly); doly se jen dopočítají, nic se neukládá
      const mines = mineAdd(loadObj(MD_KEY), myRecs().map((r) => r[1]), Date.now(), off), rate = rateSum(statPlanets()), first = statKnown(st, dl, mines, today)[0] || today;
      const days = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6)), nets = days.map((d) => (d < first ? 0 : dayFlow(fixDay(st.days[d]), dl[d], mineOf(mines, rate, d, off)).net)), net = nets[6];
      const sg = (v) => (v < 0 ? '−' : v > 0 ? '+' : '') + short(Math.abs(v)), sum = el('div', 'cgp-stc-n' + (net < 0 ? ' cgp-neg' : net > 0 ? ' cgp-pos' : ''), sg(net));
      if (was !== null && was !== net && !still()) countUp(sum.firstChild, was, net, sg);
      was = net;
      sum.append(el('small', '', net < 0 ? 'v mínusu' : net > 0 ? 'v plusu' : 'zatím nic'));
      main.replaceChildren(el('div', 'cgp-stc-t', 'Dnes ' + dm(today)), sum);
      patch(week, weekBars(nets).map(([top, h], i) => {
        const d = days[i], x = el('button', (i === 6 ? 'on' : '') + (nets[i] < 0 ? ' neg' : '')), bar = el('span'), fill = el('i');
        x.type = 'button';
        x.dataset.d = d;
        x.title = dm(d) + ' ' + sg(nets[i]);
        x.setAttribute('aria-label', 'Statistiky ' + dm(d) + ', ' + sg(nets[i]));
        fill.style.cssText = 'top:' + top + '%;height:' + h + '%';
        bar.append(fill);
        x.append(bar, el('small', '', ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'][new Date(d + 'T00:00:00Z').getUTCDay()]));
        return x;
      }));
      const cells = [[t.metal, short, 'kov', 'cgp-st-m'], [t.crystal, short, 'krystal', 'cgp-st-c'], [t.deuterium, short, 'deut.', 'cgp-st-d'],
        [t.dm, fmt, 'TH', ''], [t.n, (x) => String(Math.round(x)), 'zpráv', ''], [t.msu, short, 'bez dolů', '']];
      g.replaceChildren(...cells.map(([v, f, lab, cls], i) => {
        const s = el('span', cls, f(v));
        s.append(el('small', '', lab));
        if (prev && prev[i] !== v && !still()) { s.classList.add('cgp-flash'); countUp(s.firstChild, prev[i], v, f); }
        return s;
      }));
      prev = cells.map((c) => c[0]);
    };
    nav.before(card);
    if (document.getElementById('cgp-name')) nav.parentElement.querySelector(':scope>a[href*="/lobby"]')?.remove(); // lobby už má název v horní liště
    draw();
    document.addEventListener('cgp-stats', draw);
    every(60000, draw); // jen překreslení z uložených dat, žádný dotaz na server
  }

  const EXP_O = [['res', 'Suroviny', '#79c0ff'], ['ships', 'Lodě', '#3fb950'], ['nothing', 'Nic', '#484f58'], ['dm', 'Temná hmota', '#bc8cff'], ['tech', 'Výzkum', '#e3b341'], ['other', 'Jiné', '#f85149']];

  // Okno Statistiky (1.68.0): vlevo co jsem získal, vpravo o co jsem přišel, uprostřed kolik zbylo; pod tím lodě, doly a co jde postavit.
  // Období: Den / Týden / Měsíc (30 dnů) / Vše / vlastní počet dnů, kalendář jako v Loděnici, tažení přes sloupce grafu.
  const ST_SRC = [['m', 'Doly', '#338ced'], ['r', 'Nájezdy', '#e76624'], ['h', 'Sběr trosek', '#00a888'], ['a', 'Asteroidy', '#d28e05'], ['e', 'Expedice', '#e24d8b']];
  const ST_COST = [['loss', 'Zničené lodě'], ['f', 'Spotřeba deuteria'], ['ally', 'Spojencům (ACS)']];
  const ST_MAX = 90; // zničené lodě po typech si doplněk pamatuje 90 dnů
  const dayCount = (n) => n + (n === 1 ? ' den' : n < 5 ? ' dny' : ' dnů');
  // Obrázek Statistik pro kamarády: kreslí se na plátno, takže je stejný z počítače i z telefonu. Bez jména, planet a souřadnic.
  const ST_PIC = { m: 'building-icon metal_mine', r: 'ship-icon reaper', h: 'ship-icon recycler', a: 'ship-icon prospector', e: 'ship-icon pathfinder', loss: 'ship-icon battleship', f: 'building-icon deuterium_synthesizer', ally: 'ship-icon battlecruiser' };
  // Kde je obrázek v listu obrázků hry, řekne její vlastní styl; když se nenačte, zůstane tmavé pole
  async function gamePic(cls) {
    const x = el('span', cls);
    x.style.cssText = 'position:absolute;visibility:hidden';
    document.body.append(x);
    const { backgroundImage, backgroundSize, backgroundPosition } = getComputedStyle(x);
    x.remove();
    const url = (/url\("?([^")]+)/.exec(backgroundImage) || [])[1], [nx, ny] = backgroundSize.split(' ').map((v) => (/%$/.test(v) ? parseFloat(v) / 100 : 1)), [px, py] = backgroundPosition.split(' ').map((v) => parseFloat(v) / 100);
    if (!url) return null;
    const im = new Image();
    im.crossOrigin = 'anonymous'; // obrázek z cizí adresy by jinak zakázal uložení plátna
    // ne decode(): čeká na překreslení a na vytížené stránce trvalo přes 4 s
    if (!(await new Promise((ok) => { im.onload = () => ok(true); im.onerror = () => ok(false); im.src = url; }))) return null;
    const w = im.naturalWidth / (nx || 1), h = im.naturalHeight / (ny || nx || 1);
    return { im, w, h, x: px * (im.naturalWidth - w), y: py * (im.naturalHeight - h) };
  }
  // d = { sub, big, good, notes: [řádky], cards: [[klíč ST_PIC, název, hodnota, dobré]], bars: [[datum, číslo]] } → PNG
  async function statsPic(d) {
    const W = 1200, H = 760, L = 56, cv = el('canvas'), c = cv.getContext('2d'), sans = 'px "Instrument Sans",system-ui,sans-serif', pics = {};
    await Promise.all(Object.entries(ST_PIC).map(async ([k, cls]) => { pics[k] = await gamePic(cls); }));
    cv.width = W;
    cv.height = H;
    const box = (col, x, y, w, h) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
    const pic = (k, x, y, w, h) => { const p = pics[k]; if (!p) return; const r = Math.max(w / p.w, h / p.h), sw = w / r, sh = h / r; c.globalAlpha = 0.85; c.drawImage(p.im, p.x + (p.w - sw) / 2, p.y + (p.h - sh) / 2, sw, sh, x, y, w, h); c.globalAlpha = 1; };
    // text se zmenší, aby se vešel do šířky max
    const txt = (t, x, y, weight, size, col, max, align = 'left') => { do c.font = weight + ' ' + size + sans; while (c.measureText(t).width > max && --size > 10); c.fillStyle = col; c.textAlign = align; c.fillText(t, x, y); };
    const fade = (x0, y0, x1, y1, ...area) => { const g = c.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(13,17,23,0)'); g.addColorStop(1, '#0d1117'); box(g, ...area); };
    box('#0d1117', 0, 0, W, H);
    pic(d.good ? 'r' : 'loss', W - 520, 0, 520, 400);
    fade(W, 0, W - 520, 0, W - 521, 0, 521, 401);
    fade(0, 160, 0, 390, W - 521, 0, 521, 401);
    box(d.good ? '#3fb950' : '#f85149', 0, 0, 8, H);
    c.font = '800 30px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
    c.fillStyle = '#e6edf3';
    c.letterSpacing = '5px'; // starší prohlížeč ho přeskočí
    c.fillText('ČISTÝ ZISK', L, 80);
    c.letterSpacing = '0px';
    txt(d.sub, L, 118, 500, 24, '#a8b3bf', 620);
    txt(d.big, L - 4, 236, 700, 116, d.good ? '#7ee787' : '#ff7b72', 700);
    d.notes.forEach((t, i) => txt(t, L, 284 + i * 36, 500, 26, '#c9d1d9', 760));
    const n = d.cards.length, w = (W - 2 * L - 14 * (n - 1)) / n, h = d.bars.length ? 200 : 300, y = 350;
    d.cards.forEach(([k, t, v, good], i) => {
      const x = L + i * (w + 14);
      box('#161b22', x, y, w, h);
      pic(k, x, y, w, h);
      box('rgba(13,17,23,.84)', x, y, w, 38);
      box('rgba(0,0,0,.86)', x, y + h - 48, w, 48);
      txt(t, x + w / 2, y + 26, 600, 20, '#e6edf3', w - 14, 'center');
      txt(v, x + w / 2, y + h - 15, 700, 27, good ? '#7ee787' : '#ff7b72', w - 14, 'center');
      c.lineWidth = 3;
      c.strokeStyle = good ? 'rgba(63,185,80,.8)' : 'rgba(248,81,73,.75)';
      c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    });
    if (d.bars.length) {
      const up = Math.max(0, ...d.bars.map((b) => b[1])), dn = Math.max(0, ...d.bars.map((b) => -b[1])), k = 74 / Math.max(1, up + dn), bw = (W - 2 * L) / d.bars.length, zero = 582 + up * k, every = Math.ceil(d.bars.length / 10);
      d.bars.forEach(([t, v], i) => {
        const bh = v ? Math.max(2, Math.abs(v) * k) : 0, x = L + (i + 0.5) * bw, wide = Math.min(64, bw * 0.75);
        box(v < 0 ? '#e5534b' : '#3fb950', x - wide / 2, v < 0 ? zero : zero - bh, wide, bh);
        if ((d.bars.length - 1 - i) % every === 0) txt(t, Math.min(x, W - L - 26), 681, 500, 17, '#8b949e', 110, 'center');
      });
      box('#30363d', L, zero, W - 2 * L, 1);
    }
    box('#21262d', L, 694, W - 2 * L, 1);
    txt('CozmoGame Plus', W - L, 728, 600, 22, '#8b949e', 400, 'right');
    return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('prázdný obrázek'))), 'image/png'));
  }
  // Dny, o kterých něco vím (zprávy, doly, vyrobené a zničené lodě), od nejstaršího
  const statKnown = (st, dl, mines, today) => [...new Set([...Object.keys(st.days), ...Object.keys(dl), ...Object.keys(mines.days || {}), ...loadHist().filter((r) => r.ships).map((r) => srvStr(r.t).slice(0, 10)), ...Object.keys(loadObj(MADE_KEY)).filter((d) => /^d\d{1,6}$/.test(d)).map((d) => srvStr(d.slice(1) * 864e5).slice(0, 10))])].filter((d) => /^20[2-9]\d-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) && d <= today).sort();
  // day = rovnou otevřít tenhle den (klik na sloupec v kartě)
  function openStats(today, day) {
    planModal('Statistiky', (box, close) => {
      const wrap = box.parentElement, off = srvOff(), nEl = (tag, cls, ...kids) => { const x = el(tag, cls); x.append(...kids); return x; };
      wrap.classList.add('cgp-stm', 'cgp-st-first');
      setTimeout(() => wrap.classList.remove('cgp-st-first'), 700); // sloupce vyrostou jen při otevření, ne při každém kliknutí
      mineTick();
      const st = loadStats(), dl = dayExtra(), mines = loadObj(MD_KEY), pls = statPlanets(), rate = rateSum(pls);
      const known = statKnown(st, dl, mines, today), first = known[0] || today;
      const memo = {}, flow = (d) => memo[d] || (memo[d] = d < first || d > today ? dayFlow(emptyDay()) : dayFlow(fixDay(st.days[d]), dl[d], mineOf(mines, rate, d, off)));
      const total = (list) => list.reduce((a, d) => { const f = flow(d); for (const k of Object.keys(f)) a[k] = (a[k] || 0) + f[k]; return a; }, dayFlow(emptyDay()));
      const span = (a, b) => { const n = Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1; return Array.from({ length: n }, (_, i) => shiftDay(a, i)); };
      const sh = (v, sg) => (v < 0 ? '−' : sg && v > 0 ? '+' : '') + short(Math.abs(v)), dm = (d) => Number(d.slice(8)) + '. ' + Number(d.slice(5, 7)) + '.', tone = (n) => (n < 0 ? 'cgp-neg' : 'cgp-pos');
      const btn = (cls, text, label, fn) => { const b = el('button', cls, text); b.type = 'button'; if (label) { b.title = label; b.setAttribute('aria-label', label); } b.addEventListener('click', fn); return b; };

      const mem = loadLayout().stats || {};
      let len = !day && Number.isInteger(mem.n) && mem.n > 0 && mem.n <= ST_MAX ? mem.n : 1, all = !day && mem.all === true, end = day || today, open = '';
      let win = ['', '', 0]; // dny v grafu; výběr uvnitř je neposune, aby další klik nemířil na jiný den
      let cal = null; // měsíc „RRRR-MM“ v otevřeném kalendáři, null = zavřený
      let drg = null; // tažení v kalendáři: { a: kde začalo, b: kde je, k: nad čím je, on: už se táhne }
      const range = () => (all ? [first, today] : [shiftDay(end, 1 - len), end]);
      const setLen = (n) => { all = n === 'all'; if (!all) len = Math.min(ST_MAX, Math.max(1, Math.round(n) || 1)); saveLayout('stats', { n: len, all }); show(); };
      const setRange = (a, b) => { all = false; end = b; len = span(a, b).length; show(); };
      const pick = (d, ev) => { if (ev.shiftKey) setRange(...[range()[0], d].sort()); else setRange(d, d); };

      // ---- horní lišta: postaví se jednou, aby se pole nevyměnilo pod rukama
      const segs = [[1, 'Den'], [7, 'Týden'], [30, 'Měsíc'], ['all', 'Vše']].map(([n, t]) => [n, btn('cgp-chip', t, '', () => setLen(n))]);
      const num = el('input');
      Object.assign(num, { type: 'number', min: 1, max: ST_MAX, inputMode: 'numeric' });
      num.setAttribute('aria-label', 'Kolik dnů sečíst');
      num.addEventListener('input', () => { if (num.value) setLen(Number(num.value)); });
      num.addEventListener('focus', () => num.select());
      num.addEventListener('blur', () => { num.value = range2n(); });
      const range2n = () => span(...range()).length;
      const step = (n) => () => setLen(range2n() + n), cnt = nEl('span', 'cgp-st-cnt', btn('', '−', 'O den méně', step(-1)), num, el('span', '', 'dnů'), btn('', '+', 'O den více', step(1)));
      const move = (dir) => () => { end = shiftDay(end, dir * len); if (end > today) end = today; show(); };
      const back = btn('', '‹', 'Předchozí období', move(-1)), fwd = btn('', '›', 'Další období', move(1));
      const when = btn('cgp-st-when', '', '', () => { cal = cal === null ? range()[1].slice(0, 7) : null; calDraw(); });
      when.title = 'Vybrat dny v kalendáři';
      when.setAttribute('aria-controls', 'cgp-stcal');
      const pop = el('div'), nav = nEl('span', 'cgp-st-nav', back, when, fwd, pop), body = el('div');
      pop.id = 'cgp-stcal';
      let fleet = { made: 0, lost: 0 }; // lodě za vybrané období, pro obrázek
      const picData = () => {
        const [a, b] = range(), list = span(a, b), sum = total(list);
        return {
          sub: (a === b ? dm(b) : dm(a) + ' až ' + dm(b)) + ' ' + b.slice(0, 4), big: sh(sum.net, 1), good: sum.net >= 0,
          notes: ['Získáno ' + sh(sum.inc) + ', ztráty a spotřeba ' + sh(sum.cost), ...(fleet.made || fleet.lost ? ['Lodě: vyrobeno ' + fmt(fleet.made) + ', zničeno ' + fmt(fleet.lost)] : [])],
          cards: [...ST_SRC.map(([k, t]) => [k, t, sh(sum[k], 1), true]), ...ST_COST.map(([k, t]) => [k, { f: 'Spotřeba', ally: 'Spojencům' }[k] || t, sh(-sum[k]), !sum[k]])],
          bars: list.length > 1 ? list.map((d) => [dm(d), flow(d).net]) : [],
        };
      };
      // schránka chce zápis přímo při kliknutí, proto dostane slib obrázku; když ji prohlížeč nedovolí, obrázek se stáhne
      const pic = btn('cgp-chip cgp-st-pic', '⧉ Kopírovat obrázek', 'Zkopírovat obrázek vybraného období, v chatu ho pak vlož', async () => {
        const blob = statsPic(picData()), say = (t) => { pic.textContent = t; clearTimeout(pic.t); pic.t = setTimeout(() => { pic.textContent = '⧉ Kopírovat obrázek'; }, 2500); };
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          say('✓ Zkopírováno');
        } catch (e) {
          try {
            const a = el('a');
            a.href = URL.createObjectURL(await blob);
            a.download = 'cozmogame-statistiky-' + range()[1] + '.png';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 10000);
            say('✓ Uloženo jako soubor');
          } catch (e2) { say('Obrázek se nepovedl'); }
        }
      });
      pic.removeAttribute('aria-label'); // čte se text tlačítka, i „Zkopírováno“
      pic.setAttribute('aria-live', 'polite');
      const top = modalHead('📊 Statistiky', close);
      top.lastChild.before(pic);
      box.append(top, nEl('div', 'cgp-st-bar', nEl('span', 'cgp-st-seg', ...segs.map((s) => s[1])), cnt, nav), body);

      // ---- kalendář: klik = den, tažení nebo Shift + klik = víc dnů, najetí na ‹ nebo › při tažení otočí měsíc
      const calClose = () => { cal = null; drg = null; calDraw(); };
      const flip = (n) => { const [y, m] = cal.split('-').map(Number); cal = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); calDraw(); };
      const calDraw = () => {
        pop.hidden = cal === null;
        when.setAttribute('aria-expanded', String(!pop.hidden));
        if (pop.hidden) { pop.replaceChildren(); return; }
        const focus = pop.contains(document.activeElement) ? document.activeElement.dataset.k : '', [y, m] = cal.split('-').map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const [a, b] = drg && drg.on ? [drg.a, drg.b].sort() : range(), sum = total(span(a, b)), grid = el('div', 'cgp-rebg');
        const key = (x, k) => { x.dataset.k = k; return x; }, next = key(btn('', '›', 'Další měsíc', () => flip(1)), 'n');
        next.disabled = cal >= today.slice(0, 7);
        ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'].forEach((d) => grid.append(el('small', '', d)));
        for (let i = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; i > 0; i--) grid.append(el('span'));
        for (let i = 1; i <= n; i++) {
          const d = cal + '-' + String(i).padStart(2, '0'), has = d >= first && d <= today, x = key(btn(has ? tone(flow(d).net) : '', String(i), czDay(d) + (has ? ': čistý zisk ' + sh(flow(d).net, 1) : ': žádná data'), (ev) => pick(d, ev)), d);
          x.dataset.d = d;
          x.disabled = d > today;
          x.setAttribute('aria-pressed', String(d >= a && d <= b));
          grid.append(x);
        }
        pop.replaceChildren(
          nEl('div', 'cgp-rebh', key(btn('', '‹', 'Předchozí měsíc', () => flip(-1)), 'p'), el('b', '', MES_NOM[m - 1] + ' ' + y), next), grid,
          nEl('div', 'cgp-rebl', el('small', '', 'Víc dnů vybereš tažením.'), nEl('span', '', (a === b ? dm(a) : dm(a) + ' až ' + dm(b)) + ' · ' + dayCount(span(a, b).length) + ' · ', el('b', tone(sum.net), sh(sum.net, 1)))));
        if (focus) [...pop.querySelectorAll('[data-k]')].find((x) => x.dataset.k === focus)?.focus({ preventScroll: true });
      };
      pop.addEventListener('pointerdown', (ev) => { const d = ev.button === 0 && ev.target.closest('[data-d]')?.dataset.d; drg = d ? { a: d, b: d, k: d, on: false } : null; });
      pop.addEventListener('pointermove', (ev) => {
        if (!drg || !ev.buttons) return;
        const x = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('#cgp-stcal button:not(:disabled)'), k = x ? x.dataset.k : '';
        if (k === drg.k) return;
        drg.k = k;
        drg.on = true;
        pop.setPointerCapture(ev.pointerId); // až při tažení, jinak by obyčejný klik nedošel na den
        if (k === 'p' || k === 'n') { flip(k === 'p' ? -1 : 1); return; }
        if (k) { drg.b = k; calDraw(); }
      });
      pop.addEventListener('pointerup', () => { const g = drg; drg = null; if (g && g.on) setRange(...[g.a, g.b].sort()); });
      pop.addEventListener('pointercancel', () => { drg = null; calDraw(); });
      box.addEventListener('pointerdown', (ev) => { if (cal !== null && !pop.contains(ev.target) && !when.contains(ev.target)) calClose(); });
      box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && cal !== null) { ev.preventDefault(); ev.stopPropagation(); calClose(); when.focus(); } });

      // ---- sloupce po dnech (příjmy a ztráty, lodě): klik = den, tažení = víc dnů
      const columns = (cls, days, cell) => {
        const g = el('div', cls), [a, b] = range();
        g.style.gridTemplateColumns = 'repeat(' + days.length + ',minmax(0,1fr))';
        if (days.length > 45) g.style.gap = '0';
        days.forEach((d) => {
          const x = btn(d >= a && d <= b ? 'in' : '', '', cell.title(d), (ev) => { pick(d, ev); body.querySelector('.' + cls + ' [data-d="' + d + '"]')?.focus({ preventScroll: true }); });
          x.dataset.d = d;
          x.append(...cell.draw(d));
          g.append(x);
        });
        let from = '', to = '';
        g.addEventListener('pointerdown', (ev) => { from = to = (ev.button === 0 && ev.target.closest('[data-d]')?.dataset.d) || ''; });
        g.addEventListener('pointermove', (ev) => {
          const d = from && ev.buttons && document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.cgp-stm [data-d]')?.dataset.d;
          if (!d || d === to) return;
          to = d;
          g.setPointerCapture(ev.pointerId);
          const [x, y] = [from, to].sort();
          g.querySelectorAll('[data-d]').forEach((e) => e.classList.toggle('dr', e.dataset.d >= x && e.dataset.d <= y));
        });
        g.addEventListener('pointerup', () => { if (from && from !== to) setRange(...[from, to].sort()); from = ''; });
        g.addEventListener('pointercancel', () => { from = ''; g.querySelectorAll('.dr').forEach((e) => e.classList.remove('dr')); });
        return g;
      };
      const dates = (days) => {
        const g = el('div', 'cgp-st-days'), every = Math.ceil(days.length / (NARROW.matches ? 5 : 10));
        g.style.gridTemplateColumns = 'repeat(' + days.length + ',minmax(0,1fr))';
        if (days.length > 45) g.style.gap = '0';
        days.forEach((d, i) => g.append(el('span', '', (days.length - 1 - i) % every === 0 && i > 1 ? dm(d) : '')));
        return g;
      };
      const table = (head, rows) => {
        const t = el('table'), line = (cls, tag, c) => t.append(nEl('tr', cls, ...c.map((v, i) => { const [x, k = ''] = Array.isArray(v) ? v : [v]; return nEl(tag, (i ? '' : 'l ') + k, x); })));
        line('', 'th', head);
        rows.forEach((r) => line(r.cls || '', 'td', r.c || r));
        return t;
      };

      const show = () => {
        const [a, b] = range(), list = span(a, b), sum = total(list), focus = body.contains(document.activeElement) ? document.activeElement.dataset.k : '';
        segs.forEach(([n, x]) => { const on = n === 'all' ? all : !all && len === n; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
        cnt.classList.toggle('on', !all && ![1, 7, 30].includes(len));
        if (document.activeElement !== num || Number(num.value) !== len) num.value = list.length;
        when.textContent = (a === b ? dm(b) : dm(a) + ' až ' + dm(b)) + ' ' + b.slice(0, 4);
        back.disabled = all || a <= first;
        fwd.disabled = all || end >= today;
        calDraw();

        // předchozí stejně dlouhé období; dnešek ještě neskončil, proto se srovnává jen uběhlá část
        const avgN = list.filter((d) => d >= first).length; // dny bez dat by průměr srazily
        const pa = shiftDay(a, -list.length), pb = shiftDay(a, -1), was = !all && pa >= first ? total(span(pa, pb)) : null;
        const left = b === today ? 1 - (((Date.now() + off) % 864e5) / 864e5) : 0, part = (list.length - left) / list.length;
        const change = (k, bad) => {
          const p = was && list.length - left >= 0.25 ? flowPct(sum[k], was[k], part) : null;
          if (p === null) return el('small', 'cgp-st-ch');
          const x = el('small', 'cgp-st-ch ' + (Math.abs(p) < 3 ? 'cgp-mut' : (p > 0) !== !!bad ? 'cgp-pos' : 'cgp-neg'), (p > 0 ? '▲ ' : p < 0 ? '▼ ' : '') + (Math.abs(p) > 999 ? '999+' : Math.abs(p)) + ' %');
          x.title = 'Předtím ' + sh(was[k]) + ' (' + (pa === pb ? dm(pa) : dm(pa) + ' až ' + dm(pb)) + ')' + (left ? '. Dnešek ještě neskončil, srovnávám stejně dlouhý čas.' : '');
          return x;
        };
        const day = sumDays(list.map((d) => fixDay(st.days[d]))), ext = list.reduce((o, d) => (dl[d] ? { loss: o.loss + dl[d].loss, ally: o.ally.map((n, i) => n + dl[d].ally[i]), acs: o.acs.concat(dl[d].acs) } : o), { loss: 0, ally: [0, 0, 0], acs: [] });
        const acs = ext.acs.filter((g) => g.acs[3]).sort((x, y) => y.t - x.t);

        // ---- řádky zisku a ztrát, klik rozbalí podrobnosti
        const top = Math.max(1, ...ST_SRC.map((s) => sum[s[0]]), ...ST_COST.map((s) => sum[s[0]]));
        const res3 = (r) => RES.map((k, i) => [['Kov', 'Krystal', 'Deuterium'][i], sh(r[k])]);
        const detail = (k) => {
          const rows = [], more = [];
          if (k === 'm') {
            const v = list.filter((d) => d >= first).map((d) => mineOf(mines, rate, d, off)), est = v.some((x) => x.est);
            rows.push(...res3(Object.fromEntries(RES.map((r) => [r, v.reduce((s, x) => s + x[r], 0)]))));
            if (est) more.push(el('div', 'cgp-mut', 'Výrobu po dnech si pamatuju od ' + dm(srvStr(mines.from + off).slice(0, 10)) + ' ' + srvStr(mines.from + off).slice(11, 16) + '. Co bylo dřív, je odhad podle dnešní výroby.'));
          } else if (k === 'loss') rows.push(['Při mých útocích', sh(day.r.loss)], ['Při útocích na mě', sh(ext.loss)]);
          else if (k === 'f') rows.push(['Deuterium', sh(day.f.deuterium)], ['Odeslaných letů', fmt(day.f.n)]);
          else if (k === 'ally') rows.push(...res3({ metal: ext.ally[0], crystal: ext.ally[1], deuterium: ext.ally[2] }));
          else rows.push(['Zpráv', fmt(day[k].n)], ...res3(day[k]));
          if (avgN > 1) rows.push(['Průměr za den', sh(sum[k] / avgN)]);
          if (was) rows.push(['Předtím (' + (pa === pb ? dm(pa) : dm(pa) + ' až ' + dm(pb)) + ')', sh(was[k])]);
          if (k === 'e' && day.e.n) {
            more.push(nEl('div', 'cgp-st-leg', ...EXP_O.filter((o) => day.e.o[o[0]]).flatMap(([o, t, c]) => { const sw = el('span', 'cgp-st-sw'); sw.style.background = c; return [sw, el('span', '', t), el('b', '', String(day.e.o[o])), el('span', 'cgp-mut', Math.round(day.e.o[o] / day.e.n * 100) + ' %')]; })));
            const found = Object.entries(day.e.ships).sort((x, y) => y[1] - x[1]);
            if (day.e.dm > 0) found.push(['Temná hmota', day.e.dm]);
            if (found.length) more.push(el('div', 'cgp-tdl-lab', 'Nalezeno' + (day.e.sv > 0 ? ' · lodě v hodnotě ' + short(day.e.sv) : '')), nEl('div', 'cgp-st-ships', ...found.map(([t, n]) => nEl('span', '', t, el('b', '', fmt(n))))));
          }
          if (k === 'ally' && acs.length) more.push(el('div', 'cgp-tdl-lab', 'Rozdělit po boji (ACS)'), nEl('div', 'cgp-st-acs', ...acs.map((r) => { const x = el('a', 'cgp-chip', '[' + r.c + '] ' + dm(srvStr(r.t).slice(0, 10)) + ' ' + srvStr(r.t).slice(11, 16)); x.href = splitHref(r.acs[3]); return x; })));
          return nEl('div', 'cgp-st-det', ...rows.map(([t, v]) => nEl('div', '', t, el('b', '', v))), ...more);
        };
        const row = (k, name, color, bad) => {
          const i = el('i'), sw = el('span', 'cgp-st-sw'), v = sum[k], r = btn('cgp-st-row', '', '', () => { open = open === k ? '' : k; show(); });
          i.style.cssText = 'width:' + Math.max(v > 0 ? 1 : 0, v / top * 100) + '%;background:' + color;
          sw.style.background = color;
          r.dataset.k = k;
          r.setAttribute('aria-expanded', String(open === k));
          r.append(nEl('span', 'n', sw, name), nEl('span', 'b', i), el('b', bad && v > 0 ? 'cgp-neg' : '', sh(bad ? -v : v)), change(k, bad));
          return open === k ? [r, detail(k)] : [r];
        };
        const head = (t, k, bad) => nEl('h3', '', t, el('b', bad && sum[k] > 0 ? 'cgp-neg' : '', sh(bad ? -sum[k] : sum[k])), change(k, bad));
        const share = sum.inc > 0 ? Math.max(0, Math.min(1, sum.net / sum.inc)) : 0, ring = el('div', 'cgp-st-donut'), any = sum.inc > 0 || sum.cost > 0;
        ring.style.background = any ? 'conic-gradient(#3fd068 0 ' + (share * 100).toFixed(2) + '%,#b9434a ' + (share * 100).toFixed(2) + '% 100%)' : 'var(--c-dark-600,#21262d)';
        ring.append(nEl('div', '', el('small', '', 'Čistý zisk'), el('b', tone(sum.net), sh(sum.net, 1)), change('net'), el('small', '', !any ? 'žádná data' : sum.net >= 0 ? 'zbylo ' + Math.round(share * 100) + ' % z příjmu' : 'ztráty jsou větší než příjem')));
        const main = nEl('div', 'cgp-st-main',
          nEl('section', '', head('Získal jsi', 'inc'), ...ST_SRC.flatMap(([k, t, c]) => row(k, t, c))),
          ring,
          nEl('section', '', head('Přišel jsi o', 'cost', 1), ...ST_COST.flatMap(([k, t]) => row(k, t, '#b9434a', 1)), ...(avgN > 1 ? [nEl('div', 'cgp-st-avg', 'Průměr za den', el('b', tone(sum.net), sh(sum.net / avgN, 1)))] : [])));

        // ---- graf: nahoru příjmy podle zdroje, dolů ztráty a spotřeba, stejné měřítko
        const wide = Math.min(ST_MAX, Math.max(30, list.length));
        if (a < win[0] || b > win[1] || wide !== win[2]) win = [shiftDay(b, 1 - wide), b, wide];
        const days = span(win[0], win[1]), fl = days.map(flow), up = Math.max(1, ...fl.map((f) => f.inc)), H = 150, k1 = (H - 4) / (up + Math.max(0, ...fl.map((f) => f.cost)));
        const chart = columns('cgp-st-flow', days, {
          title: (d) => { const f = flow(d); return d < first ? czDay(d) + ': žádná data' : czDay(d) + ': čistý zisk ' + sh(f.net, 1) + '\n' + ST_SRC.map(([k, t]) => t + ' ' + sh(f[k])).join('\n') + '\nZtráty a spotřeba ' + sh(-f.cost); },
          draw: (d) => {
            const f = flow(d), u = el('span', 'u'), n = el('span', 'd'), bar = (v, c) => { const i = el('i'); i.style.cssText = 'height:' + (v * k1).toFixed(1) + 'px;background:' + c; return i; };
            u.style.height = (up * k1).toFixed(1) + 'px';
            u.append(...[...ST_SRC].reverse().filter((s) => f[s[0]] > 0).map((s) => bar(f[s[0]], s[2])));
            if (f.cost > 0) n.append(bar(f.cost, '#b9434a'));
            return [u, n];
          },
        });
        chart.style.height = H + 'px';
        const legend = nEl('div', 'cgp-st-lg', ...[...ST_SRC, ['', 'Ztráty a spotřeba', '#b9434a']].map(([, t, c]) => { const sw = el('span', 'cgp-st-sw'); sw.style.background = c; return nEl('span', '', sw, t); }));

        // ---- lodě: vyrobené a zničené po dnech a po typech
        // shortcut: objednávky patří ke dni podle hodin hráče, boje ke dni serveru; vadí jen kolem půlnoci
        const inP = (d) => d >= a && d <= b, dOf = (r) => srvStr(r.t).slice(0, 10), dNo = (n) => srvStr(n * 864e5).slice(0, 10), of = (o) => rebuildPlus(o, (n) => inP(dNo(n)));
        const recs = rebuildLeft(loadHist(), loadObj(REB_KEY)), made = loadObj(MADE_KEY), lostBy = {}, bal1 = {};
        recs.forEach((r) => { (lostBy[dOf(r)] = lostBy[dOf(r)] || []).push(r.ships); });
        days.forEach((d) => { bal1[d] = madeBal(shipsAdd(lostBy[d] || []), rebuildPlus(made, (n) => dNo(n) === d)); });
        const big = Math.max(1, ...days.flatMap((d) => [bal1[d].lost, bal1[d].made])), px = (n) => (n ? Math.max(3, Math.round(n / big * 40)) : 0) + 'px';
        const ships = columns('cgp-st-lb', days, {
          title: (d) => czDay(d) + ': vyrobeno ' + fmt(bal1[d].made) + ', zničeno ' + fmt(bal1[d].lost) + ' lodí',
          draw: (d) => { const x = el('i'), y = el('i', 'neg'); x.style.height = px(bal1[d].made); y.style.height = px(bal1[d].lost); return [x, y]; },
        });
        const gone = lostList(recs.filter((r) => inP(dOf(r))), of(loadObj(REB_KEY))), byType = Object.fromEntries(gone.map((g) => [g[0], g])), bal = madeBal(shipsAdd(gone.map(([k, n]) => ({ [k]: n }))), of(made));
        fleet = bal;
        // v závorce výroba minus ztráty i s objednávkami z dřívějších verzí; ukaž ji, jen když se liší od sloupce Rozdíl
        const lostCell = ([k, l, m]) => { const g = byType[k]; return !l ? '0' : g && g[3] - g[2] !== m - l ? lostNode(g[1], g[2], g[3]) : '−' + fmt(l); };
        const diff = (n) => [signed(n), n ? tone(n) : ''];
        const lode = nEl('section', '', nEl('h3', '', 'Lodě', el('b', bal.made - bal.lost ? tone(bal.made - bal.lost) : '', signed(bal.made - bal.lost))), el('div', 'cgp-mut', 'Nahoru vyrobené, dolů zničené'), ships,
          bal.ships.length ? table(['Loď', 'Zničeno', 'Vyrobeno', 'Rozdíl'], [...bal.ships.map((s) => [CG_U[s[0]][8], lostCell(s), fmt(s[2]), diff(s[2] - s[1])]), { cls: 'cgp-st-tot', c: ['Celkem', bal.lost ? '−' + fmt(bal.lost) : '0', fmt(bal.made), diff(bal.made - bal.lost)] }]) : el('div', 'cgp-mut', 'Žádná zničená ani objednaná loď.'),
          ...(bal.def.length ? [table(['Obrana', 'Vyrobeno'], [...bal.def.map(([k, n]) => [CG_U[k][8], fmt(n)]), { cls: 'cgp-st-tot', c: ['Celkem', fmt(bal.defs)] }])] : []));

        // ---- doly a sklady: stav teď, na období nezáleží
        const now = Date.now(), full = pls.filter((p) => RES.some((r) => p.now[r] >= p.rec.c[r] && p.rec.r[r] > 0)).length, lv = loadObj(LV_KEY), tm = loadTimers();
        const doly = nEl('section', '', nEl('h3', '', 'Doly a sklady', el('b', '', sh(msu(rate) * 24) + ' za den')), ...(full ? [el('div', 'cgp-neg', 'Plný sklad: ' + full + (full === 1 ? ' planeta' : full < 5 ? ' planety' : ' planet') + ', přicházíš o výrobu')] : []),
          pls.length ? table(['Planeta', 'Doly', 'Za den', 'Sklad plný'], pls.map((p) => {
            const L = lv[p.id] || {}, h = RES.map((r) => [fillHours(p.now[r], p.rec.c[r], p.rec.r[r]), r]).filter((x) => p.rec.r[x[1]] > 0).sort((x, y) => x[0] - y[0])[0] || [Infinity, ''], busy = Number((tm[p.id] || {}).building) - nowAbs();
            const name = nEl('span', '', p.name, ...(busy > 0 ? [el('small', 'cgp-mut', 'staví ještě ' + fmtDur(busy / 36e5))] : [])), fill = nEl('span', '', h[0] ? (isFinite(h[0]) ? 'za ' + fmtDur(h[0]) : '—') : 'plný', ...(h[1] ? [el('small', 'cgp-mut', { metal: 'kov', crystal: 'krystal', deuterium: 'deuterium' }[h[1]])] : []));
            fill.title = 'Zásoby uložené ' + ago(p.rec.t) + ', dál odhad podle výroby';
            return [name, Object.keys(MINE_RES).map((t) => L[t] ?? '–').join(' / '), sh(msu(p.rec.r) * 24), [fill, h[0] === 0 ? 'cgp-neg' : h[0] < 6 ? 'cgp-soon' : '']];
          })) : el('div', 'cgp-mut', 'Otevři Impérium, ať znám výrobu a sklady všech planet.'));

        // ---- co jde postavit: doly podle návratnosti (cena proti zásobě té planety) a lodě ze všech zásob dohromady
        const next = mineList().filter((m) => isFinite(m.days)).sort((x, y) => x.days - y.days).map((m) => {
          const p = pls.find((x) => x.id === m.pid);
          if (!p) return { m, t: '–', c: '' };
          const h = Math.max(...RES.map((r) => (m.cost[r] <= p.now[r] ? 0 : m.cost[r] > p.rec.c[r] || !(p.rec.r[r] > 0) ? Infinity : (m.cost[r] - p.now[r]) / p.rec.r[r])));
          return { m, h, t: h === 0 ? 'máš' : isFinite(h) ? 'za ' + fmtDur(h) : 'malý sklad', c: h === 0 ? 'cgp-pos' : 'cgp-mut' };
        }), have = next.filter((x) => x.h === 0).length, stock = RES.map((r) => pls.reduce((s, p) => s + p.now[r], 0));
        const can = ['large_cargo', 'recycler', 'battleship', 'battlecruiser', 'bomber', 'destroyer', 'reaper', 'death_star'].map((k) => [CG_U[k][8], Math.floor(Math.min(...stock.map((s, i) => (CG_U[k][4 + i] ? s / CG_U[k][4 + i] : Infinity))))]);
        const build = nEl('section', '', nEl('h3', '', 'Co můžeš postavit', ...(have ? [el('b', 'cgp-pos', have + (have === 1 ? ' důl' : have < 5 ? ' doly' : ' dolů') + ' hned')] : [])),
          next.length ? table(['Důl', 'Vrátí se za', 'Suroviny'], next.slice(0, 6).map(({ m, t, c }) => [nEl('span', '', m.name + ' ' + (m.from + 1), el('small', 'cgp-mut', m.pn || '#' + m.pid)), m.days.toFixed(1).replace('.', ',') + ' dne', [t, c]])) : el('div', 'cgp-mut', 'Otevři Budovy svých planet, ať znám ceny dolů.'),
          ...(pls.length ? [table(['Loď ze všech zásob dohromady', 'Kusů'], can.map(([t, n]) => [t, fmt(n)]))] : []));

        const note = nEl('details', 'cgp-st-note', el('summary', '', 'Odkud čísla jsou'), el('p', '', 'Hodnoty jsou v MSU podle kurzu ' + ratioText() + '. Zprávy se uloží, když otevřeš Oznámení (Expedice, Boj, Sběr, Asteroid), nejvýš ' + ST_KEEP + ' dnů zpět. Spotřebu zapíšu při odeslání flotily z tohoto prohlížeče. Výrobu dolů počítám z produkce planet a plný sklad nevyrábí. Ztráty = hodnota tvých zničených lodí v nájezdech i při útocích na tebe; zničenou obranu nepočítám, hra ji po boji obnoví. Vyrobené = co objednáš v Loděnici a Obraně z tohoto prohlížeče, zapsané v den objednávky; objednávku zrušenou ve frontě neodečtu. Závorka u zničených lodí = výroba minus ztráty i s objednávkami z doby, než se vyrobené lodě začaly zapisovat.'));
        note.open = !!body.querySelector('.cgp-st-note')?.open;
        body.replaceChildren(...(known.length ? [] : [el('div', 'cgp-mut', 'Zatím nemám data. Otevři Oznámení → Expedice, Boj, Sběr a Asteroid (i další stránky): doplněk si zprávy uloží sám.')]), main, chart, dates(days), legend, nEl('div', 'cgp-st-tri', lode, doly, build), note);
        if (focus) [...body.querySelectorAll('[data-k]')].find((x) => x.dataset.k === focus)?.focus({ preventScroll: true });
      };
      show();
    });
  }

  // ---------- Sken falangy (1.32.0): moje útoky vlastní barvou ----------
  // Hra kreslí řádky po kliku hráče na sken; tady jen přidáme třídu, barvu mění CSS a jen u červených (útočných) prvků.
  function scanColors() {
    const list = document.getElementById('phalanx-fleets');
    if (!list) return;
    const color = () => document.documentElement.style.setProperty('--cgp-mine', scanColor(loadSettings().scan));
    color();
    addEventListener('storage', (e) => { if (e.key === SET_KEY) color(); }); // změna v jiné kartě platí hned i tady
    const paint = () => {
      const mine = new Set(planetLinks().map((a) => coordKey(a.textContent)).filter(Boolean));
      const from = (r) => coordKey(r.querySelector('.phalanx-coord-link')?.textContent); // první souřadnice = start
      list.querySelectorAll('.phalanx-fleet-row').forEach((row) => {
        // svaz: hlavička má jen cíl, starty jsou u členů; cizí člen svazu zůstane červený
        const mem = row.matches('.phalanx-acs-group') ? [...row.querySelectorAll('.phalanx-acs-member')] : [row];
        mem.forEach((m) => m.classList.toggle('cgp-mine', scanMine([from(m)], mine)));
        row.classList.toggle('cgp-mine', scanMine(mem.map(from), mine));
      });
    };
    new MutationObserver(paint).observe(list, { childList: true });
    paint();
  }

  // ---------- P3: Galaxie – štítky a poznámky ----------

  const NOTE_KEY = 'cgplus:notes:' + UNI;
  const loadNotes = () => {
    try {
      const o = JSON.parse(localStorage.getItem(NOTE_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  const saveNotes = (o) => { try { localStorage.setItem(NOTE_KEY, JSON.stringify(o)); } catch (e) { alert('Poznámku se nepodařilo uložit.'); } };

  const TAG_KEY = 'cgplus:tags:' + UNI;
  const loadTags = () => { try { return tagClean(JSON.parse(localStorage.getItem(TAG_KEY) || '{}')); } catch (e) { return tagClean({}); } };
  const saveTags = (o) => { try { localStorage.setItem(TAG_KEY, JSON.stringify(o)); redrawSide(); return true; } catch (e) { alert('Štítky se nepodařilo uložit.'); return false; } };
  const tagsOf = (store, ids) => (ids || []).map((id) => store.tags.find((t) => t.id === id)).filter(Boolean);
  const tagPill = (t, tag) => { const s = el(tag || 'span', 'cgp-tag', t.n); s.title = t.n; s.style.setProperty('--c', t.c); s.style.setProperty('--ink', tagInk(t.c)); return s; };

  let redrawNotes = () => {}, redrawPirates = () => {}, redrawSide = () => {};
  // Systém čteme z odkazů v tabulce. Kde žádné nejsou (samí hráči, na které nejde útočit), platí adresa stránky, jinak pole nahoře.
  // Adresa se mění dřív než řádky, proto si každý řádek souřadnice zapamatuje hned po načtení (cgpWho).
  const tableSys = (body) => {
    const def = (id) => document.getElementById(id)?.defaultValue;
    return sysOf(body.querySelector('a[href*="galaxy="][href*="system="]')?.getAttribute('href'), location.search, '?galaxy=' + def('galaxy-input') + '&system=' + def('system-input'));
  };

  // ✈ doba letu na `to` z nejbližší mé planety lodí z Nastavení (Galaxie i stránka Piráti)
  const flyNear = () => {
    const ship = flyShip(loadSettings().fly), speed = Number(loadObj(SPEED_KEY)[ship]) || 0;
    const mine = planetLinks().map((a) => ({ c: coordKey(a.textContent), n: a.querySelector('.truncate')?.textContent.trim() || '' }));
    return Object.assign((to) => nearFly(to, mine, speed, fleetK(), galN()), { ship, speed });
  };
  const flyTime = (to, near = flyNear()) => {
    const { ship, speed } = near, f = near(to);
    const t = el('span', 'cgp-ptime', f ? '✈ ' + fmtDur(f.sec / 3600) : speed ? '' : '✈ ?');
    t.title = f ? CG_U[ship][8] + ' z ' + f.n + ' [' + f.c + '], rychlost 100 %. Loď změníš v Nastavení → Galaxie a piráti.' : 'Neznám rychlost lodi ' + CG_U[ship][8] + '. Otevři jednou stránku Flotila.';
    return t;
  };
  // Stránka Piráti: filtr, řazení a „Načíst další“ mění řádky bez nového načtení stránky (hra 26. 12. 2026) → fn znovu
  const onPirateList = (fn) => {
    fn();
    const list = document.getElementById('pirate-list'); // bez pirátů v dosahu není
    if (list) new MutationObserver(fn).observe(list, { childList: true });
  };
  // Moje bojové lodě na planetách pro raidPlan; need = co doplněk ještě neví. Vyřazené lodě ze simulátoru se neposílají.
  const raidMine = () => {
    const war = loadObj(WAR_KEY), speeds = loadObj(SPEED_KEY), off = loadObj('cgplus:simoff:' + UNI);
    const mine = planetLinks().map((a) => ({ id: planetIdOf(a), key: coordKey(a.textContent), n: a.querySelector('.truncate')?.textContent.trim() || '' })).filter((p) => p.id && p.key && war[p.id])
      .map((p) => ({ ...p, c: p.key.split(':').map(Number), ships: Object.fromEntries(Object.entries(war[p.id].n || {}).filter(([t, n]) => n > 0 && !off[t])), t: war[p.id].t }));
    return { mine, need: !(loadObj(TECH_KEY).weapons >= 0) ? 'Neznám tvoje výzkumy. Otevři jednou Simulátor boje.' : !mine.length ? 'Neznám tvoje lodě. Otevři jednou Impérium.'
      : !SIM_COMBAT.some((t) => speeds[t] > 0) ? 'Neznám rychlost lodí. Otevři jednou Flotilu na planetě, kde máš bojové lodě.' : '' };
  };
  const raidOn = (c, d, mine, loot, deb, k = cgFitK(loadObj(CAL_KEY).list).k) => raidPlan({ def: d.fleet, techD: d.tech, loot, deb: deb > 0 ? deb : 0, to: c.split(':').map(Number), mine, tech: loadObj(TECH_KEY), speeds: loadObj(SPEED_KEY), fk: fleetK(), gal: galN(), f: fuelF(), rate: debRate(c).pct, k, extra: SHIP_EXTRA });
  const simHref = (planet, api, type) => '/' + UNI + '/combat-simulator?' + (planet ? 'planet=' + planet + '&' : '') + 'def_api=' + encodeURIComponent(api) + '&atk_self=1#cgp-lod=' + (type === 'all' ? 'best' : type);
  // Stránka Piráti: doba letu vedle „10 systémů“
  function pirateTimes() {
    redrawPirates = () => { const near = flyNear(); document.querySelectorAll('.pirate-row').forEach((row) => {
      const c = coordKey(row.querySelector('a[href*="galaxy?galaxy="]')?.textContent || '');
      row.querySelectorAll('.cgp-ptime').forEach((x) => x.remove());
      if (!c) return;
      const t = flyTime(c, near);
      if (t.textContent) row.querySelectorAll('[class*="bi-reception-"]').forEach((i) => i.nextElementSibling?.after(t.cloneNode(true)));
    }); };
    onPirateList(redrawPirates);
    addEventListener('storage', (e) => { if (e.key === SET_KEY) redrawPirates(); }); // změna v jiné kartě
  }

  // Piráti: velký a drobný „(t)“ mají každý svou barvu, před tlačítky je doba letu z nejbližší mé planety.
  function pirateRows(body) {
    const draw = () => {
      const set = loadSettings(), pc = pirColors(set.pir), css = document.documentElement.style;
      css.setProperty('--cgp-pb', pc.big); css.setProperty('--cgp-pbi', tagInk(pc.big)); css.setProperty('--cgp-pt', pc.tiny);
      const sys = tableSys(body), ship = flyShip(set.fly);
      body.querySelectorAll('.galaxy-pos-row').forEach((row) => {
        const whoCell = row.children[4], actCell = row.children[5], skull = whoCell && whoCell.querySelector('span[data-tooltip] > svg')?.parentElement;
        if (!skull || !actCell || row.querySelector('button[onclick^="scanPlayer("]') || !row.querySelector('a[href*="mission=attack"]')) return;
        const to = sys && sys + ':' + row.dataset.position;
        if (row.cgpFly === ship + to) return;
        row.cgpFly = ship + to;
        const tiny = /\(t\)\s*$/.test(whoCell.textContent);
        skull.classList.add('cgp-skull');
        row.classList.add(tiny ? 'cgp-pir-tiny' : 'cgp-pir-big');
        row.querySelector('.cgp-ptime')?.remove();
        const t = flyTime(to);
        if (t.textContent) (actCell.querySelector('.cgp-tags') ? actCell.querySelector('.cgp-tags').after(t) : actCell.prepend(t));
      });
      place(set);
    };
    // Klik na planetu: klikací plocha vlastního tlačítka hry (👁 nebo ⚔) sahá i na obrázek planety. Doplněk nic nespouští,
    // klikne hráč a obslouží to hra; jeden klik = jedna akce (pravidlo 7).
    const place = (set) => {
      const want = { spy: '.spy-btn', attack: 'a[href*="mission=attack"]' }[pirClick(set.pclick)];
      const now = want ? [...body.querySelectorAll('.galaxy-pos-row')].map((row) => [row.querySelector(want), row.querySelector('.planet-icon')]).filter((x) => x[0] && x[1]) : [];
      body.querySelectorAll('.cgp-pclick').forEach((b) => { if (!now.some((x) => x[0] === b)) b.classList.remove('cgp-pclick'); });
      now.map(([b, p]) => [b, Math.round(p.getBoundingClientRect().left - b.getBoundingClientRect().left - b.clientLeft - 1)])
        .forEach(([b, dx]) => { b.style.setProperty('--cgp-dx', dx + 'px'); b.classList.add('cgp-pclick'); });
    };
    // Druhý klik na sondy: 30 minut ho doplněk zastaví (👁 i planeta). Nic neposílá, jen nepustí klik do hry.
    const SPIED = 'cgplus:spied:' + UNI;
    const spyCoord = (b) => { const m = /\((\d+),\s*(\d+),\s*(\d+)/.exec(b.getAttribute('onclick') || ''); return m ? m.slice(1).join(':') : ''; };
    const hm = (t) => new Date(t).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
    let spyTimer;
    const setSpied = (c, t) => {
      const o = loadObj(SPIED), now = Date.now(), min = spyMin(loadSettings().spyMin);
      Object.keys(o).forEach((k) => { if (!spyLeft(o, k, now, min)) delete o[k]; });
      if (t) o[c] = t; else delete o[c];
      saveObj(SPIED, o);
    };
    const spies = () => {
      const now = Date.now(), btns = [...body.querySelectorAll('.spy-btn')];
      btns.forEach((b) => { // hra skončila: ✓ = odesláno, jinak chyba a zámek pryč
        if (!b.cgpSent || b.disabled) return;
        b.cgpSent = false;
        if (!b.querySelector('.bi-check-lg')) setSpied(spyCoord(b), 0);
      });
      const o = loadObj(SPIED), min = spyMin(loadSettings().spyMin);
      let next = 0;
      btns.forEach((b) => {
        const left = b.cgpSent ? 0 : spyLeft(o, spyCoord(b), now, min);
        if (left) next = next ? Math.min(next, left) : left;
        b.classList.toggle('cgp-spied', !!left);
        if (left && b.cgpTip === undefined) b.cgpTip = b.getAttribute('data-tooltip') || '';
        if (left) b.setAttribute('data-tooltip', 'Sondy odeslané v ' + hm(now + left - min * 60e3) + '. Znovu od ' + hm(now + left) + '.');
        if (!left && b.cgpTip !== undefined) { b.setAttribute('data-tooltip', b.cgpTip); b.cgpTip = undefined; }
      });
      clearTimeout(spyTimer);
      if (next) spyTimer = setTimeout(spies, next + 500);
    };
    body.addEventListener('click', (e) => {
      const b = e.target.closest('.spy-btn'), c = b && spyCoord(b);
      if (!c) return;
      const left = spyLeft(loadObj(SPIED), c, Date.now(), spyMin(loadSettings().spyMin));
      if (left) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (typeof window.toast === 'function') window.toast('Sondy na [' + c + '] už letěly. Znovu za ' + fmtDur(left / 3600e3) + '.', 'error');
        return;
      }
      setSpied(c, Date.now());
      b.cgpSent = true;
      setTimeout(spies, 0); // hra klik hned odmítla (např. žádné sondy)
    }, true);
    redrawPirates = () => { draw(); spies(); };
    redrawPirates();
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => place(loadSettings())).observe(body);
    new MutationObserver(redrawPirates).observe(body, { childList: true, subtree: true });
    addEventListener('storage', (e) => { if (e.key === SET_KEY || e.key === SPIED) redrawPirates(); }); // změna v jiné kartě
  }

  function galaxy() {
    const body = document.getElementById('galaxy-table-body');
    if (!body) return;
    if (isOn('pir')) pirateRows(body);
    if (isOn('waves')) pirateGone(body);
    if (isOn('notes')) {
      const old = tagImport(loadTags(), loadNotes());
      if (old.moved && saveTags(old.store)) saveNotes(old.notes);
      const tagBtn = el('button', 'cgp-btn cgp-notes-btn'), listBtn = el('button', 'cgp-btn cgp-notes-btn');
      tagBtn.type = listBtn.type = 'button';
      const decorate = redrawNotes = () => {
        const notes = loadNotes(), store = loadTags();
        tagBtn.textContent = '🏷 Moje štítky (' + store.tags.length + ')';
        listBtn.textContent = '📝 Moje poznámky (' + Object.keys(notes).length + ')';
        const sys = tableSys(body);
        let moved = false;
        const sure = !!body.querySelector('a[href*="galaxy="][href*="system="]'); // systém čteme z tabulky, ne z adresy stránky
        body.querySelectorAll('.galaxy-pos-row').forEach((row) => {
          const tagged = sys && store.planet[sys + ':' + row.dataset.position];
          if (sure && tagged && !row.querySelector('.planet-icon') && !tagged.x) moved = tagged.x = true; // prázdná pozice: widget to řekne
          const [, , , nameCell, whoCell, actCell] = row.children;
          if (!actCell || !row.querySelector('.planet-icon')) return; // prázdná pozice
          if (!row.cgpWho) { // jednou, než do buněk přidáme štítky
            const scan = row.querySelector('button[onclick^="scanPlayer("]');
            const id = scan && (scan.getAttribute('onclick').match(/^scanPlayer\((\d+),/) || [])[1];
            const who = (scan || whoCell).textContent.replace(/\s+/g, ' ').trim().replace(/^\[[^\]]*\]\s*/, '');
            row.cgpWho = { id: id || '', who, owner: id || 'x ' + who, name: nameCell.textContent.replace(/\s+/g, ' ').trim(), coord: sys && sys + ':' + row.dataset.position };
            if (!row.cgpWho.id && !row.cgpWho.coord) return;
            const add = el('button', 'cgp-tadd');
            add.type = 'button';
            add.title = 'Štítky';
            add.setAttribute('aria-label', 'Štítky: ' + row.cgpWho.name + ', ' + who);
            add.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 2.5h5.2L14 9.3 9.3 14 2.5 7.2z" stroke-linejoin="round"/><circle cx="5.3" cy="5.3" r=".9" fill="currentColor"/></svg>';
            add.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); openTags(add, row.cgpWho); });
            actCell.prepend(el('span', 'cgp-tags'));
            actCell.append(add);
          }
          const box = actCell.querySelector('.cgp-tags');
          if (!box) return; // řádek bez hráče i souřadnic štítky nemá
          const w = row.cgpWho, note = notes[w.id] && notes[w.id].text;
          if (tagged && w.coord === sys + ':' + row.dataset.position && !!tagged.x !== (tagged.o !== w.owner)) { tagged.x = tagged.o !== w.owner; moved = true; } // jiný majitel
          const mine = w.coord ? tagsOf(store, tagPlanet(store, w.coord, w.owner)) : [], all = tagsOf(store, (store.player[w.id] || {}).t);
          const sig = JSON.stringify([mine, all, note]);
          if (row.cgpSig === sig) return;
          row.cgpSig = sig;
          const pill = (t, where) => { const x = tagPill(t); x.title = t.n + ' – ' + where; return x; };
          const pills = [...mine.map((t) => pill(t, 'jen tato planeta')), ...all.map((t) => { const x = pill(t, 'všechny planety: ' + w.who); x.classList.add('all'); return x; })];
          if (typeof note === 'string' && note) { const n = el('span', 'cgp-tnote', '📝'); n.title = note; pills.push(n); }
          box.replaceChildren(...pills);
          const first = mine[0] || all[0];
          row.classList.toggle('cgp-trow', !!first);
          if (first) row.style.setProperty('--c', first.c);
        });
        if (moved) { saveObj(TAG_KEY, store); redrawSide(); }
      };
      decorate();
      new MutationObserver(decorate).observe(body, { childList: true, subtree: true });
      addEventListener('storage', (e) => { if (e.key === TAG_KEY || e.key === NOTE_KEY) decorate(); }); // změna v jiné kartě
      tagBtn.addEventListener('click', () => openTagList());
      listBtn.addEventListener('click', openNotesList);
      body.parentElement.before(tagBtn, listBtn);
    }

    if (!isOn('wasd')) return;
    // WASD jako v OGL: stejné funkce, jaké hra volá pro šipky (A/D systém, W/S galaxie).
    const WASD = { w: ['adjustGalaxy', 1], s: ['adjustGalaxy', -1], a: ['adjustSystem', -1], d: ['adjustSystem', 1] };
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[aria-modal="true"]:not(.hidden), .cgp-pop')) return;
      // písmeno podle rozložení, jinak fyzická klávesa (česká/ruská klávesnice)
      const k = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : ({ KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd' })[e.code];
      const hit = WASD[k];
      if (!hit || typeof window[hit[0]] !== 'function') return;
      e.preventDefault();
      window[hit[0]](hit[1]);
    });
  }

  // N5: všechny poznámky na jednom místě, hledání podle textu a štítku, mazání.
  function openNotesList() {
    if (document.querySelector('.cgp-notes')) return;
    const wrap = el('div', 'cgp-help cgp-notes');
    const box = el('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Moje poznámky');
    box.tabIndex = -1;
    const q = el('input', 'cgp-notes-q');
    q.type = 'search';
    q.placeholder = 'Hledat jméno nebo text';
    q.setAttribute('aria-label', 'Hledat v poznámkách');
    const tag = el('select', 'cgp-notes-q');
    tag.setAttribute('aria-label', 'Štítek');
    [['*', 'všechny štítky'], ...loadTags().tags.map((t) => [t.id, t.n])].forEach(([v, t]) => { const o = el('option', '', t); o.value = v; tag.append(o); });
    const list = el('div', 'cgp-notes-list');
    const prev = document.activeElement;
    const close = () => { wrap.remove(); prev && prev.focus && prev.focus(); };
    const draw = () => {
      const notes = loadNotes(), store = loadTags();
      const ids = (id) => (store.player[id] || { t: [] }).t;
      const needle = q.value.trim().toLowerCase();
      const rows = Object.entries(notes)
        .filter(([, n]) => n && typeof n === 'object')
        .filter(([id]) => tag.value === '*' || ids(id).includes(tag.value))
        .filter(([id, n]) => !needle || [n.n, n.text, id].some((x) => String(x || '').toLowerCase().includes(needle)))
        .sort((a, b) => String(a[1].n || a[0]).localeCompare(String(b[1].n || b[0]), 'cs'));
      list.replaceChildren(...(rows.length ? rows.map(([id, n]) => {
        const r = el('div', 'cgp-notes-row');
        const head = el('div');
        head.append(el('b', '', n.n || 'Hráč #' + id), ...tagsOf(store, ids(id)).flatMap((t) => [' ', tagPill(t)]));
        const del = el('button', 'cgp-btn', 'Smazat');
        del.type = 'button';
        del.setAttribute('aria-label', 'Smazat poznámku ' + (n.n || id));
        del.addEventListener('click', () => {
          if (!confirm('Smazat poznámku k hráči ' + (n.n || id) + '?')) return;
          const all = loadNotes(); delete all[id]; saveNotes(all); draw(); redrawNotes();
        });
        r.append(head, el('div', 'cgp-mut', typeof n.text === 'string' ? n.text : ''), del);
        return r;
      }) : [el('div', 'cgp-mut', 'Žádné poznámky.')]));
    };
    q.addEventListener('input', draw);
    tag.addEventListener('change', draw);
    const bar = el('div', 'cgp-notes-bar');
    bar.append(q, tag);
    box.append(modalHead('📝 Moje poznámky', close), bar, list);
    wrap.append(box);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(wrap);
    draw();
    q.focus();
  }

  // Moje štítky: název, barva, kde všude jsou (souřadnice = odkaz do Galaxie), sundání a smazání.
  function openTagList(fresh) {
    if (document.querySelector('.cgp-notes')) return;
    const wrap = el('div', 'cgp-help cgp-notes');
    const box = el('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Moje štítky');
    const list = el('div');
    const prev = document.activeElement;
    const close = () => { wrap.remove(); prev && prev.focus && prev.focus(); };
    const change = (fn) => { const s = loadTags(); fn(s); saveTags(s); redrawNotes(); };
    const drop = (s, kind, k, id) => { const e = s[kind][k]; if (!e) return; e.t = e.t.filter((x) => x !== id); if (!e.t.length) delete s[kind][k]; };
    const draw = () => {
      const s = loadTags();
      list.replaceChildren(...s.tags.map((t) => {
        const r = el('div', 'cgp-tl'), h = el('div', 'cgp-tl-h'), c = el('input'), n = el('input', 'cgp-notes-q'), del = el('button', 'cgp-btn', 'Smazat');
        c.type = 'color'; c.value = t.c; c.setAttribute('aria-label', 'Barva štítku ' + t.n);
        c.addEventListener('input', () => change((x) => { const q = x.tags.find((y) => y.id === t.id); if (q) q.c = c.value; }));
        n.type = 'text'; n.value = t.n; n.maxLength = 20; n.setAttribute('aria-label', 'Název štítku');
        n.addEventListener('input', () => { if (n.value.trim()) change((x) => { const q = x.tags.find((y) => y.id === t.id); if (q) q.n = n.value.trim(); }); });
        n.addEventListener('blur', () => { if (!n.value.trim()) n.value = (loadTags().tags.find((y) => y.id === t.id) || t).n; }); // prázdný název nejde
        const at = ['planet', 'player'].flatMap((kind) => Object.entries(s[kind]).filter(([, e]) => e.t.includes(t.id)).map(([k, e]) => [kind, k, e]));
        del.type = 'button';
        del.setAttribute('aria-label', 'Smazat štítek ' + t.n);
        del.addEventListener('click', () => {
          if (at.length && !confirm('Smazat štítek „' + n.value + '“? Zmizí z ' + at.length + ' míst.')) return;
          change((x) => { x.tags = x.tags.filter((y) => y.id !== t.id); ['planet', 'player'].forEach((kind) => Object.keys(x[kind]).forEach((k) => drop(x, kind, k, t.id))); });
          draw(); add.focus();
        });
        h.append(c, n, del);
        const where = el('div', 'cgp-tl-w cgp-mut');
        at.forEach(([kind, k, e]) => {
          const i = el('span');
          if (kind === 'planet') {
            const a = el('a', '', '[' + k + ']'), [g, y, p] = k.split(':');
            a.href = '/' + UNI + '/galaxy?galaxy=' + g + '&system=' + y + '&position=' + p;
            i.append(a, ' ' + e.n);
          } else i.append('hráč ' + (e.n || '#' + k));
          const x = el('button', '', '✕');
          x.type = 'button';
          x.title = 'Sundat štítek';
          x.setAttribute('aria-label', 'Sundat štítek ' + t.n + ': ' + (kind === 'planet' ? k : e.n || k));
          x.addEventListener('click', () => { change((s2) => drop(s2, kind, k, t.id)); draw(); add.focus(); });
          i.append(x);
          where.append(i);
        });
        if (!at.length) where.textContent = 'Zatím nikde.';
        r.append(h, where);
        return r;
      }));
      if (!s.tags.length) list.append(el('div', 'cgp-mut', 'Nemáš žádný štítek. Přidej první.'));
    };
    const add = el('button', 'cgp-btn pri', '+ Nový štítek');
    add.type = 'button';
    add.style.marginTop = '12px';
    const addNew = () => {
      change((s) => s.tags.push({ id: 't' + Date.now().toString(36), n: 'nový štítek', c: TAG_COLORS.find((c) => !s.tags.some((t) => t.c === c)) || TAG_COLORS[s.tags.length % TAG_COLORS.length] }));
      draw();
      const i = [...list.querySelectorAll('input[type=text]')].pop();
      if (i) { i.focus(); i.select(); }
    };
    add.addEventListener('click', addNew);
    box.append(modalHead('🏷 Moje štítky', close), list, add);
    wrap.append(box);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(wrap);
    draw();
    if (fresh) addNew(); else add.focus();
  }

  // Menu u planety: nahoře štítky jen této planety, pod nimi štítky všech planet hráče a poznámka. Vše se uloží hned.
  function openTags(anchor, w) {
    document.querySelector('.cgp-pop')?.remove();
    const pop = el('div', 'cgp-pop cgp-tpop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Štítky: ' + w.name);
    const off = (e) => { if (pop.isConnected && pop.contains(e.target)) return; gone(); };
    const gone = () => { pop.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', off); };
    const close = () => { gone(); anchor.isConnected && anchor.focus(); };
    const part = (title, kind, key, meta) => {
      const set = el('div', 'set'), on = (s) => (kind === 'planet' ? tagPlanet(s, key, meta.o) : (s.player[key] || { t: [] }).t);
      const s0 = loadTags();
      s0.tags.forEach((t) => {
        const b = tagPill(t, 'button');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(on(s0).includes(t.id)));
        b.addEventListener('click', () => { const s = tagToggle(loadTags(), kind, key, t.id, meta); saveTags(s); b.setAttribute('aria-pressed', String(on(s).includes(t.id))); redrawNotes(); });
        set.append(b);
      });
      if (!s0.tags.length) set.append(el('span', 'cgp-mut', 'Nemáš žádný štítek.'));
      pop.append(el('h4', '', title), set);
    };
    pop.append(modalHead('🏷 Štítky', close));
    if (w.coord) part('Jen planeta ' + w.name + ' [' + w.coord + ']', 'planet', w.coord, { o: w.owner, n: w.name.slice(0, 40) });
    if (w.id) {
      part('Všechny planety: ' + w.who, 'player', w.id, { n: w.who.slice(0, 40) });
      const ta = el('textarea'), cur = loadNotes()[w.id];
      ta.maxLength = 300;
      ta.value = cur && typeof cur.text === 'string' ? cur.text : '';
      ta.placeholder = 'Poznámka k hráči (nemusíš vyplnit)';
      ta.setAttribute('aria-label', 'Poznámka k hráči ' + w.who);
      ta.addEventListener('input', () => {
        const n = loadNotes(), text = ta.value.trim().slice(0, 300);
        if (text) n[w.id] = { text, n: w.who.slice(0, 40) }; else delete n[w.id];
        saveNotes(n);
        redrawNotes();
      });
      pop.append(ta);
    }
    const add = el('button', '', '+ Nový štítek');
    add.type = 'button';
    add.addEventListener('click', (e) => { e.stopPropagation(); close(); openTagList(true); });
    pop.append(add);
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(pop);
    anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect(), up = r.bottom + pop.offsetHeight + 12 > innerHeight && r.top > pop.offsetHeight + 12;
    pop.style.top = scrollY + (up ? r.top - pop.offsetHeight - 4 : r.bottom + 4) + 'px';
    pop.style.left = Math.max(8, scrollX + Math.min(r.right, document.documentElement.clientWidth - 8) - pop.offsetWidth) + 'px';
    (pop.querySelector('.set button') || add).focus({ preventScroll: true });
    setTimeout(() => { if (pop.isConnected) document.addEventListener('click', off); }, 0);
  }

  // ---------- P4: klávesové zkratky (jen přechod na stránku) ----------
  // Hra už používá Q/E (planety) a šipky (Galaxie), proto je nebereme.

  const KEYS = [
    ['b', 'buildings', 'Budovy'],
    ['v', 'researches', 'Výzkum'],
    ['l', 'shipyard', 'Loděnice'],
    ['o', 'defense', 'Obrana'],
    ['f', 'fleet', 'Flotila'],
    ['p', 'fleet/movements', 'Pohyby flotil'],
    ['g', 'galaxy', 'Galaxie'],
    ['i', 'empire', 'Impérium'],
  ];

  function showHelp() {
    if (document.querySelector('.cgp-help')) return;
    const wrap = el('div', 'cgp-help');
    const box = el('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Klávesové zkratky');
    box.tabIndex = -1;
    const dl = el('dl');
    const add = (k, t) => { const dt = el('dt'); k.split(' ').forEach((x) => dt.append(el('span', 'cgp-k', x), ' ')); dl.append(dt, el('dd', '', t)); };
    KEYS.forEach(([k, , t]) => add(k.toUpperCase(), t));
    add('Q E', 'Předchozí / další planeta (hra)');
    add('A D', 'Galaxie: předchozí / další systém');
    add('W S', 'Galaxie: další / předchozí galaxie');
    add('?', 'Tato nápověda');
    const prev = document.activeElement;
    const close = () => { wrap.remove(); prev && prev.focus && prev.focus(); };
    box.append(modalHead('⌨ Klávesové zkratky', close), dl);
    wrap.append(box);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); close(); } });
    document.body.append(wrap);
    box.focus();
  }

  // jen uvnitř hry (ne na přihlášení nebo v lobby): menu musí mít odkaz na Budovy tohoto vesmíru
  const inGame = !!UNI && !!document.querySelector('a[href$="/' + UNI + '/buildings"]');

  if (inGame && isOn('keys')) document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.querySelector('[aria-modal="true"]:not(.hidden)')) return;
    if (e.key === '?') { e.preventDefault(); showHelp(); return; }
    const hit = KEYS.find(([k]) => k === e.key.toLowerCase());
    if (!hit || !UNI) return;
    e.preventDefault();
    location.href = '/' + UNI + '/' + hit[1];
  });

  // ---------- Oznámení → Špionáž: tabulka jako v OGL ----------

  const SPY_KEY = 'cgplus:spyfilter';

  // Přečte jednu zprávu ze seznamu hry (vše je už ve stránce, nic se nestahuje).
  function readSpyRow(d) {
    const tip = (sel) => d.querySelector(sel)?.getAttribute('data-tooltip') || '';
    const res = parseNum(tip('.col-resources'));
    const rateM = /([\d]+(?:[.,]\d+)?)\s*%/.exec(tip('.loot-menu-btn'));
    const rate = rateM ? parseFloat(rateM[1].replace(',', '.')) / 100 : NaN;
    const lc = d.querySelector('.loot-menu a[href*="large_cargo"]');
    const lcM = lc && /large_cargo%5D=(\d+)/.exec(lc.getAttribute('href'));
    const debrisHead = [...d.querySelectorAll('.uppercase')].find((e) => /^Trosky/.test(e.textContent.trim()));
    const ageDate = tip('.col-age');
    const coordA = d.querySelector('.col-coords a');
    const inact = d.querySelector('.col-player span[data-tooltip]');
    return {
      d,
      player: (d.querySelector('.col-player .truncate')?.textContent || '').trim(),
      inact: inact ? inact.textContent.trim() : '',
      inactColor: inact ? inact.style.color : '',
      coords: coordA ? coordA.textContent.trim() : '',
      coordsHref: coordA ? coordA.getAttribute('href') : '',
      fleet: parseNum(tip('.col-fleet')),
      def: parseNum(tip('.col-defense')),
      res,
      rate,
      loot: res * rate,
      debris: debrisHead ? parseNum(debrisHead.querySelector('[data-tooltip]')?.getAttribute('data-tooltip')) : 0,
      lcCount: lcM ? Number(lcM[1]) : NaN,
      // počty lodí od hry (menu „Kořist“): podle nich se pozná stará nosnost (spyUnits)
      cnt: Object.fromEntries(['large_cargo', 'small_cargo', 'pathfinder'].map((k) => {
        const m = new RegExp(k + '%5D=(\\d+)').exec(d.querySelector('.loot-menu a[href*="' + k + '"]')?.getAttribute('href') || '');
        return [k, m ? Number(m[1]) : NaN];
      })),
      lootHref: lc ? lc.getAttribute('href') : '',
      simHref: d.querySelector('a[href*="combat-simulator"]')?.getAttribute('href') || '',
      spyBtn: d.querySelector('button[onclick^="notifSendSpy("]'),
      delBtn: d.querySelector('button[data-tooltip="Smazat"]'),
      age: (d.querySelector('.col-age')?.textContent || '').trim(),
      ageDate,
      pir: !!d.querySelector('.col-player [data-tooltip="Pirátská planeta"]'),
      ali: !!d.querySelector('.col-player .bi-radioactive'), // vlna hvězdné mapy
      post: !!d.querySelector('.col-player .bi-flag-fill'), // základna: nemá suroviny, a tedy ani míru kořisti
      api: /[?&]def_api=([^&#]+)/.exec(d.querySelector('a[href*="combat-simulator"]')?.getAttribute('href') || '')?.[1] || '',
      pa: pirAge(d),
      pAt: srvNow(), // věk platí k tomuto okamžiku
      king: /Pirátský král|\bKrál [IVX]+\b/.test(d.textContent || ''),
    };
  }

  function spyTable() {
    const header = document.querySelector('.spy-col-header');
    const rows = [...document.querySelectorAll('details.spy-row')];
    if (!header || !rows.length || document.getElementById('cgp-spy')) return;
    const data = rows.map(readSpyRow);
    // stará nosnost (po výzkumu, Flotila neotevřená): opravit podle počtů lodí od hry, Flotila ji pak přepíše přesnou
    const fixU = spyUnits(loadObj(UNITS_KEY), data.map((r) => ({ loot: r.loot, n: r.cnt })));
    if (Object.keys(fixU).length) saveObj(UNITS_KEY, { ...loadObj(UNITS_KEY), ...fixU });
    const W = isOn('waves');
    const openW = new Set(); // rozbalené vlny (souřadnice)
    let busyTill = 0;
    const st = {}; // st.from = planeta, ze které posílám
    let flt;
    try { flt = JSON.parse(localStorage.getItem(SPY_KEY) || '{}') || {}; } catch (e) { flt = {}; }

    const box = el('div', 'cgp-spy');
    box.id = 'cgp-spy';
    header.before(box);

    const serverNow = () => { try { return getServerNow().getTime(); } catch (e) { return Date.now(); } }; // eslint-disable-line no-undef
    // data-tooltip stáří je čas hry „2026-11-12 18:30:22“; stejně tak getServerNow → porovnáme přes fmtTime
    const ageMinutes = (r) => {
      try {
        const now = window.fmtTime(new Date(serverNow()), 'datetime');
        const p = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN; };
        return (p(now) - p(r.ageDate)) / 60000;
      } catch (e) { return NaN; }
    };
    // řazení klikem na záhlaví; volba se pamatuje s ostatními filtry (výchozí: kořist od největší)
    const SPY_KEYS = {
      age: ageMinutes, player: (r) => r.player, loot: (r) => r.loot, debris: (r) => (r.debris > 0 ? r.debris : 0),
      fleet: (r) => r.fleet, def: (r) => r.def, lc: (r) => r.lcCount,
      coords: (r) => { const m = /(\d+):(\d+):(\d+)/.exec(r.coords); return m ? m[1] * 1e6 + m[2] * 1e3 + Number(m[3]) : NaN; },
    };
    const SPY_DEF = { age: 1, player: 1, coords: 1 }; // nejnovější, A–Z a od galaxie 1 nahoře; čísla od největšího
    const sst = flt.sort && SPY_KEYS[flt.sort.k] && (flt.sort.d === 1 || flt.sort.d === -1) ? { k: flt.sort.k, d: flt.sort.d } : { k: 'loot', d: -1 };
    const spySorted = () => {
      flt.sort = { k: sst.k, d: sst.d };
      try { localStorage.setItem(SPY_KEY, JSON.stringify(flt)); } catch (e) { /* jen pro toto okno */ }
      draw();
      box.querySelector('.cgp-sort[data-k="' + sst.k + '"]')?.focus();
    };

    const draw = () => {
      // „jen bez obrany“ pustí jen jistou nulu; neznámá flotila/obrana (NaN) se schová
      // archivovaná zpráva zmizí z tabulky i ze seznamu hry; čip „📁 N v archivu“ je ukáže zpět šedě (přání uživatele 11. 12. 2026)
      const inArch = (r) => isOn('arch') && archIds.has(archSpyId(r));
      const nArch = data.filter(inArch).length;
      if (!nArch) flt.showArch = false;
      data.forEach((r) => r.d.classList.toggle('cgp-arch-gone', inArch(r) && !flt.showArch));
      spySeen(data.filter((r) => !inArch(r)));
      let list = data.filter((r) => (flt.showArch || !inArch(r)) && !(flt.noDef && !(r.fleet === 0 && r.def === 0)) && !(flt.fresh && !(ageMinutes(r) <= 60)));
      list = sortRows(list, SPY_KEYS[sst.k], sst.d);
      // součet a zelený řádek: z každého cíle jen nejnovější zpráva, bez archivu, bez pirátů, kteří už zmizeli, a bez cílů, kam už útok letí nebo dopadl
      const newest = {};
      data.forEach((r) => { const c = coordKey(r.coords); if (!newest[c] || r.ageDate > newest[c].ageDate) newest[c] = r; });
      const taken = (c) => { const st = attackStatus(c), k = peekObj(SPYDB_KEY)[c]; return st.go + st.back > 0 || !!(k && k.t === newest[c].ageDate && k.hit && Object.keys(k.hit).length); };
      const valid = list.filter((r) => newest[coordKey(r.coords)] === r && !inArch(r) && r.loot > 0 && !(W && (taken(coordKey(r.coords)) || (pirateInfo(coordKey(r.coords), spyRec(r)) || {}).gone)));
      const best = valid.reduce((m, r) => (r.loot > (m ? m.loot : 0) ? r : m), null);
      const total = valid.reduce((s, r) => s + r.loot, 0);

      const bar = el('div', 'cgp-spy-bar');
      const n = list.length;
      const sum = el('span', '', n + (n === 1 ? ' zpráva' : n >= 2 && n <= 4 ? ' zprávy' : ' zpráv') + ' · kořist celkem ');
      sum.append(el('b', 'cgp-soon', short(total)));
      sum.title = 'Každý cíl jednou, podle nejnovější zprávy. Bez archivu, bez zmizelých pirátů a bez cílů, na které už útočíš.';
      const chips = el('span', 'cgp-spy-flt');
      const chip = (key, text) => {
        const c = el('button', 'cgp-chip' + (flt[key] ? ' on' : ''), text);
        c.type = 'button';
        c.setAttribute('aria-pressed', flt[key] ? 'true' : 'false');
        c.addEventListener('click', () => {
          flt[key] = !flt[key];
          try { localStorage.setItem(SPY_KEY, JSON.stringify(flt)); } catch (e) { /* jen pro toto okno */ }
          draw();
          box.querySelector('.cgp-chip[data-k="' + key + '"]')?.focus();
        });
        c.dataset.k = key;
        chips.append(c);
      };
      chip('noDef', 'jen bez obrany');
      chip('fresh', 'skrýt starší než 1 h');
      if (nArch) chip('showArch', '📁 ' + nArch + ' v archivu');
      bar.append(sum, chips);

      const wrap = el('div', 'cgp-spy-tw');
      const t = el('table', 'cgp-spy-t');
      const hr = el('tr');
      const sNow = srvNow();
      const cols = [...(W ? [['', 'l', '', 'ex']] : []), ['Stáří', 'l', 'age', 'age'], ...(W ? [['Pirát zmizí', 'l', '', 'gone']] : []), ['Hráč', 'l', 'player', 'player'], ['Souřadnice', 'l', 'coords', 'coords'], ['Kořist', '', 'loot', 'loot'], ['Trosky', '', 'debris', 'debris'], ['Flotila', '', 'fleet', 'fleet'], ['Obrana', '', 'def', 'def'], ['VN lodí', '', 'lc', 'lc'], ['Akce', '', '', 'act']];
      cols.forEach(([h, c, k]) => hr.append(sortTh(h, c, k, sst, SPY_DEF, spySorted)));
      t.append(hr);
      list.forEach((r) => {
        const tr = el('tr', r === best ? 'top' : inArch(r) ? 'cgp-arch-row' : '');
        tr.title = W && coordKey(r.coords) ? 'Klikni pro vlny kořisti (celá zpráva je níž v seznamu hry)' : 'Klikni pro celou zprávu';
        const td = (text, cls, title) => { const c = el('td', cls || '', text); if (title) c.title = title; tr.append(c); return c; };
        if (W) {
          const cell = td('', 'l');
          if (coordKey(r.coords)) {
            const open = openW.has(r.coords);
            const ex = el('button', 'cgp-wx', open ? '▾' : '▸');
            ex.type = 'button';
            ex.dataset.c = r.coords;
            ex.title = 'Vlny kořisti: kolik MT / VT / PF poslat';
            ex.setAttribute('aria-expanded', open ? 'true' : 'false');
            ex.addEventListener('click', (e) => {
              e.stopPropagation();
              if (open) openW.delete(r.coords); else openW.add(r.coords);
              draw();
              box.querySelector('.cgp-wx[data-c="' + r.coords + '"]')?.focus();
            });
            cell.append(ex);
          }
        }
        td(r.age, 'l cgp-mut', czDateTime(r.ageDate));
        if (W) {
          const pi = pirateInfo(coordKey(r.coords), spyRec(r));
          if (pi && pi.gone) tr.style.opacity = '.55';
          td(pi ? leftText(pi, sNow) : '—', (pi ? pirCls(pi, sNow) : 'cgp-mut') + ' cgp-wr', pi ? pirTip(pi, r.pa) : '');
        }
        const p = td(r.player, 'l cgp-wr');
        if (r.inact) { const s = el('span', 'cgp-in', ' ' + r.inact); s.style.color = r.inactColor; p.append(s); }
        const co = td('', 'l');
        const a = el('a', 'cgp-co', r.coords);
        a.href = r.coordsHref;
        a.addEventListener('click', (e) => e.stopPropagation());
        co.append(a);
        td(isNaN(r.loot) ? '—' : short(r.loot), 'cgp-loot', isNaN(r.loot) ? '' : fmt(r.loot) + ' (míra kořisti ' + (r.rate * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' %)');
        td(r.debris > 0 ? short(r.debris) : '—', r.debris > 0 ? '' : 'cgp-mut', r.debris > 0 ? fmt(r.debris) : '');
        td(isNaN(r.fleet) ? '?' : short(r.fleet), r.fleet > 0 ? 'cgp-full' : 'cgp-ok');
        td(isNaN(r.def) ? '?' : short(r.def), r.def > 0 ? 'cgp-full' : 'cgp-ok');
        td(isNaN(r.lcCount) ? '—' : fmt(r.lcCount));
        const act = td('', 'cgp-act');
        // ikonky s popiskem ve stylu hry (data-tooltip) – přání uživatele 21. 11. 2026
        const tipIt = (n, tipText) => { n.setAttribute('data-tooltip', tipText); n.setAttribute('aria-label', tipText); };
        const link = (href, cls, text, tipText) => {
          if (!href) return null;
          const l = el('a', cls, text);
          l.href = href;
          tipIt(l, tipText);
          l.addEventListener('click', (e) => e.stopPropagation());
          act.append(l);
          return l;
        };
        const gameBtn = (gb, cls, text, tipText, after) => {
          if (!gb) return null;
          const b = el('button', cls, text);
          b.type = 'button';
          tipIt(b, tipText);
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            if (Date.now() < busyTill) return; // dvojité klepnutí nesmí poslat druhé sondy ani smazat další zprávu
            busyTill = Date.now() + 700;
            gb.click();
            if (after) after();
          });
          act.append(b);
          return b;
        };
        const word = (n, t) => { if (n) n.dataset.m = t; return n; }; // na telefonu slovo místo ikony
        word(link(r.lootHref, 'cgp-a-loot', '📦', 'Kořist: otevře Flotilu s nákladními loďmi (odešleš sám)'), 'Kořist');
        const simL = word(link(r.simHref, 'cgp-a-y cgp-sim-l', '⚔', 'Simulovat: bojový simulátor hry'), 'Simulovat');
        if (simL) simL.dataset.c = coordKey(r.coords);
        // po Špeh rozsvítíme 🗑 a dáme na něj fokus; smazat musí hráč sám (automatické smazání = makro, pravidlo 7)
        word(gameBtn(r.spyBtn, 'cgp-a-y', '👁', 'Špehovat: pošle sondy jako tlačítko ve zprávě', () => { r.spied = true; draw(); box.querySelector('.cgp-del[data-c="' + r.coords + '"]')?.focus(); }), 'Sondy');
        if (isOn('arch')) { // 📁 archiv i 🗑 koš (přání uživatele 16. 12. 2026)
          const id = archSpyId(r);
          const b = el('button', 'cgp-a-loot cgp-arch-s');
          b.type = 'button';
          if (id) b.dataset.id = id;
          archBtnSet(b, archIds.has(id));
          b.setAttribute('aria-label', 'Archivovat špionážní zprávu');
          b.addEventListener('click', (e) => { e.stopPropagation(); refocus = [...box.querySelectorAll('.cgp-arch-s')].indexOf(b); archClick(b, id, () => archSpyRead(r)); });
          act.append(b);
        }
        const delB = gameBtn(r.delBtn, 'cgp-a-loot cgp-del' + (r.spied ? ' cgp-hl' : ''), '🗑', r.spied ? 'Sonda letí: tuhle starou zprávu můžeš smazat' : 'Smazat zprávu (jako koš ve zprávě hry)' + (inArch(r) ? ', zmizí i z archivu' : ''));
        if (delB) delB.dataset.c = r.coords;
        // na telefonu je řádek karta: CSS pozná buňku podle data-k a popisek vezme z data-l
        [...tr.children].forEach((c, i) => { c.dataset.k = cols[i][3]; c.dataset.l = cols[i][0]; });
        // klik na řádek = rozbalit vlny (přání uživatele 21. 11. 2026); bez vln otevře zprávu hry
        tr.addEventListener('click', () => { if (W && coordKey(r.coords)) { tr.querySelector('.cgp-wx')?.click(); return; } r.d.open = true; r.d.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        t.append(tr);
        if (W && openW.has(r.coords)) {
          const dr = el('tr', 'cgp-wrow');
          const dc = el('td');
          dc.colSpan = hr.children.length;
          dc.append(wavesBox(r, st, () => draw()));
          dr.append(dc);
          t.append(dr);
        }
      });
      wrap.append(t);
      box.replaceChildren(bar, wrap);
      flyBadges();
    };
    // zelené číslo na ⚔ = kolik mých útoků právě letí na cíl (z lišty flotil; bez návratů, recyklátorů a sond)
    const flyBadges = () => box.querySelectorAll('.cgp-sim-l').forEach((a) => {
      const t = flyBadge(a, a.dataset.c);
      a.setAttribute('data-tooltip', 'Simulovat: bojový simulátor hry' + (t ? ' · ' + t : ''));
    });
    every(15000, flyBadges); // jen přepočet z lišty na stránce
    // po 📁 řádek zmizí; fokus dostane 📁 na stejném místě (další zpráva), jinak čip archivu
    let refocus = -1;
    archSpyRedraw = () => {
      if (!box.isConnected) return;
      draw();
      if (refocus < 0) return;
      const bs = box.querySelectorAll('.cgp-arch-s');
      (bs[Math.min(refocus, bs.length - 1)] || box.querySelector('.cgp-chip[data-k="showArch"]'))?.focus();
      refocus = -1;
    };
    draw();
    // zpráva smazaná dole (koš hry) nebo přes 🗑 nahoře zmizí z obou míst; jen zobrazení, nic se neodesílá
    new MutationObserver(() => {
      if (!data.some((r) => !r.d.isConnected)) return;
      busyTill = Math.max(busyTill, Date.now() + 400); // pod prst se posunula jiná zpráva
      for (let i = data.length - 1; i >= 0; i--) if (!data[i].d.isConnected) data.splice(i, 1);
      if (data.length) draw(); else { if (box.isConnected) spySeen([]); box.remove(); }
    }).observe(header.parentElement || document.body, { childList: true, subtree: true });
  }

  // ---------- N12: vlny kořisti (Zprávy) a lety na cíl (Flotila) ----------
  // Data: lodě planet z Impéria a Flotily, nosnost 1 lodi z karet na Flotile, špionáž ze Zpráv. Vše jen čtené ze stránky.

  const CARGO_SHIPS = ['small_cargo', 'large_cargo', 'pathfinder'];
  const CARGO_CS = { small_cargo: 'MT', large_cargo: 'VT', pathfinder: 'PF' };
  const SHIPS_KEY = 'cgplus:ships:' + UNI;
  const UNITS_KEY = 'cgplus:cargo:' + UNI;
  const SPYDB_KEY = 'cgplus:spy:' + UNI;
  const loadObj = (k) => {
    try { const o = JSON.parse(localStorage.getItem(k) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
  };
  // Jen pro čtení v častých odpočtech: stejný text v úložišti se znovu nerozebírá.
  const peeked = {};
  const peekObj = (k) => {
    const p = peeked[k], t = performance.now();
    if (p && t - p.t < 500) return p.o; // jeden tik se ptá i stokrát a číst stovky kB z úložiště není zadarmo
    const raw = localStorage.getItem(k) || '';
    peeked[k] = p && p.raw === raw ? { raw, o: p.o, t } : { raw, o: loadObj(k), t };
    return peeked[k].o;
  };
  const saveObj = (k, o) => { delete peeked[k]; try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) { /* plné úložiště: nic */ } };
  const LAYOUT_KEY = 'cgplus:layout:' + UNI; // { fleet1, fleet2, atk }: vlastní rozvržení Flotily
  const loadLayout = () => loadObj(LAYOUT_KEY);
  const saveLayout = (part, value) => { const all = loadLayout(); all[part] = value; saveObj(LAYOUT_KEY, all); };
  // Zmenšený / skrytý panel útoků: jedna volba pro všechny stránky, platí i po zavření prohlížeče. Než si hráč vybere, je na telefonu zmenšený.
  const panelView = (part) => { const s = loadLayout()[part]; return { compact: s && typeof s.compact === 'boolean' ? s.compact : !!NARROW.matches, collapsed: !!s && s.collapsed === true }; };
  // Volbu změnila jiná karta, nebo se hráč vrátil tlačítkem Zpět na stránku z paměti prohlížeče
  const onStored = (key, fn) => {
    addEventListener('storage', (e) => { if (e.key === key) run(fn); });
    addEventListener('pageshow', (e) => { if (e.persisted) run(fn); });
  };
  const panelTgl = (txt, tip, fn) => { const b = el('button', 'cgp-atk-tg', txt); b.type = 'button'; b.title = tip; b.addEventListener('click', fn); return b; };
  const okShips = (r) => !!r && typeof r.t === 'number' && !!r.n && CARGO_SHIPS.every((k) => typeof r.n[k] === 'number' && r.n[k] >= 0);
  const coordKey = (s) => { const m = /(\d+):(\d+):(\d+)/.exec(String(s)); return m ? m[1] + ':' + m[2] + ':' + m[3] : ''; };
  const planetLabel = (a) => ((a.querySelector('.truncate')?.textContent.trim() || '') + ' ' + ((/\[\d+:\d+:\d+\]/.exec(a.textContent) || [''])[0])).trim();
  const pct = (r) => (r * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' %';
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'teď' : 'před ' + fmtDur(m / 60); };
  const srvNow = () => { try { return srvMs(window.fmtTime(getServerNow(), 'datetime')); } catch (e) { return NaN; } }; // eslint-disable-line no-undef
  // časy hry jsou v UTC (bublina lišty flotil = data-target +00:00, ověřeno 21. 11. 2026), proto stačí ISO výřez
  const hms = (ms) => new Date(ms).toISOString().slice(11, 19);

  // ---- piráti: věk ze zprávy, úroveň ze stránky Piráti, životnost z Wiki ----
  const PIRT_KEY = 'cgplus:pirt:' + UNI;
  const LIFE_KEY = 'cgplus:pirlife:' + UNI;
  const TIERS = ['drobny', 'maly', 'stredni', 'tezky', 'legendarni', 'kral'];
  const TIER_CS = { drobny: 'Drobný (t)', maly: 'Malý', stredni: 'Střední', tezky: 'Těžký', legendarni: 'Legendární', kral: 'Král' };
  const TIER_BY_NAME = { 'Drobný': 'drobny', 'Malý': 'maly', 'Střední': 'stredni', 'Těžký': 'tezky', 'Legendární': 'legendarni', 'Král': 'kral' };
  const pirLife = () => {
    const o = loadObj(LIFE_KEY);
    const out = { ...PIRATE_LIFE };
    TIERS.forEach((k) => { if (Array.isArray(o[k]) && o[k].length === 2 && o[k].every((x) => typeof x === 'number' && x > 0)) out[k] = o[k]; });
    return out;
  };
  // Věk piráta ve zprávě („59m“, „1h 55m“) v minutách
  function pirAge(d) {
    const lab = [...d.querySelectorAll('div')].find((e) => e.children.length === 0 && /^\s*Věk piráta\s*$/i.test(e.textContent));
    const s = parseClock(lab?.parentElement?.querySelector('.tabular-nums')?.textContent || '');
    return s >= 0 ? s / 60 : NaN;
  }
  const spyRec = (r) => ({ t: r.ageDate, pir: r.pir, pa: r.pa, pAt: r.pAt, king: r.king });

  // Wiki → Piráti: tabulka „Životnost podle úrovně“
  function savePirateLife() {
    const out = {};
    document.querySelectorAll('main tr').forEach((tr) => {
      const c = [...tr.querySelectorAll('td')].map((td) => td.textContent.trim());
      const k = TIER_BY_NAME[c[0]];
      const v = c.length >= 2 ? parseLife(c[1]) : null;
      if (k && v) out[k] = v;
    });
    if (Object.keys(out).length) saveObj(LIFE_KEY, { ...out, t: Date.now() });
  }
  // Piráti: kdo je Drobný – štítek „(t)“ za jménem (data-tiny už v řádku není, ověřeno ve hře 27. 12. 2026)
  function savePirateTiers() {
    const db = loadObj(PIRT_KEY);
    const now = srvNow() || Date.now();
    document.querySelectorAll('.pirate-row').forEach((r) => {
      const c = coordKey(r.querySelector('a[href*="galaxy?galaxy="]')?.textContent || '');
      if (c) db[c] = { tiny: [...r.querySelectorAll('span')].some((x) => x.textContent.trim() === '(t)'), t: now };
    });
    Object.keys(db).forEach((k) => { if (!db[k] || !(now - db[k].t < 6 * 3600000)) delete db[k]; }); // pirát žije nejvýš pár hodin
    saveObj(PIRT_KEY, db);
  }
  // Kdy pirát na `c` zmizí: { tiers, from, to, per } (ms ve stejném měřítku jako srvMs) nebo null. gone = pirát ze zprávy tam už není.
  // Moje bojové technologie: zapíše je stránka Simulátor (simButtons). Flotila f musí být první vlna bez ACS, jinak null.
  const TECH_KEY = 'cgplus:mytech:' + UNI;
  const meIn = (f, c) => (f && f.atk && !f.back && !/ACS/.test(f.mission) && !attackStatus(c).back ? { fleet: f.shipN, tech: loadObj(TECH_KEY) } : null);
  // Základna: není co uloupit, výdělek jsou jen trosky z pirátů (aspoň = bez trosek z mých ztrát, ty předem neznám)
  // Podíl trosek: hra ho píše na stránkách Piráti, Hvězdné mapy → Vlny a Události. Jen čtení otevřené stránky.
  const DEB_KEY = 'cgplus:deb:' + UNI;
  const WAR_KEY = 'cgplus:war:' + UNI; // { id planety: { t, n: { typ: počet } } } bojové lodě a recyklátory z Impéria, Flotily a Simulátoru
  const CAL_KEY = 'cgplus:simcal:' + UNI;
  const saveWar = (list) => {
    const all = loadObj(WAR_KEY), t = Date.now();
    list.forEach(([id, get]) => { if (id) all[id] = { t, n: Object.fromEntries([...SIM_COMBAT, 'recycler'].map((k) => [k, Number(get(k)) || 0]).filter(([, n]) => n > 0)) }; });
    saveObj(WAR_KEY, all);
  };
  const PIRMAX_KEY = 'cgplus:pirmax:' + UNI; // kolik pirátských slotů mám (stránka Piráti)
  const MAPS_KEY = 'cgplus:maps:' + UNI; // { id: { n, kill, end, t, pct, sec, w: { i, boss, st, c, since } } } otevřené hvězdné mapy
  const ALI_KEY = 'cgplus:ali:' + UNI; // { 'g:s:16': { ali, t, fleet, deb, api } } špionáž mimozemských vln
  const RDUE_KEY = 'cgplus:recdue:' + UNI; // { 'g:s:16': { at: dopad útoku, n: recyklátorů, from, done, off } } trosky po vlnách mapy
  // co na cíl letí: atk = první dopad, rec = poslední recyklátory (ms, 0 = nic), recN = kolik jich dorazí až po bitvě
  const flyTo = (c, now) => {
    const go = fleetRows().filter((f) => c && f.to === c && !f.back && !f.ally && f.at > now), atk = go.filter((f) => f.atk).sort((a, b) => a.at - b.at), rec = go.filter(isRecRow);
    return { atk: atk.length ? atk[0].at : 0, first: atk[0] || null, rec: rec.reduce((x, f) => Math.max(x, f.at), 0), recN: rec.reduce((x, f) => x + (!atk.length || f.at > atk[0].at ? f.shipN.recycler || 0 : 0), 0) };
  };
  const harvHref = (planet, to, n) => {
    const [g, s, p] = to.split(':');
    return '/' + UNI + '/fleet?' + (planet ? 'planet=' + planet + '&' : '') + 'galaxy=' + g + '&system=' + s + '&position=' + p + '&mission=harvest' + (n > 0 ? '&ships%5Brecycler%5D=' + n : '');
  };
  const planetAt = (c) => { const a = planetLinks().find((x) => coordKey(x.textContent) === c); return a ? planetIdOf(a) : ''; };
  // Jedna věta, kdy poslat recyklátory a kdy útok (Simulátor i karta vlny). w = recWhen, atk a rec = doba letu v s
  const durText = (s) => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = Math.floor(s % 60); return [h ? h + ' h' : '', h || m ? m + ' min' : '', h ? '' : x + ' s'].filter(Boolean).join(' '); };
  const recWhenText = (w, atk, rec, now) => {
    const both = ' (útok letí ' + durText(atk) + ', recyklátory ' + durText(rec) + ')';
    return {
      ok: () => '✓ Útok dopadne v ' + hms(w.atkAt) + ', recyklátory dorazí v ' + hms(w.recAt) + ', po bitvě.',
      early: () => '⚠ Recyklátory dorazí v ' + hms(w.recAt) + ', dřív než útok (' + hms(w.atkAt) + '). Vrátí se prázdné, pošli další.',
      send: () => '⏱ Útok dopadne v ' + hms(w.atkAt) + '. ' + (w.at > now ? 'Recyklátory pošli nejdřív v ' + hms(w.at) + ', za ' + durText((w.at - now) / 1000) + '.' : 'Recyklátory už můžeš poslat.'),
      atkBy: () => '⏱ Recyklátory už letí, dorazí v ' + hms(w.recAt) + '. Útok odešli nejpozději v ' + hms(w.at) + ', zbývá ' + durText((w.at - now) / 1000) + '.',
      late: () => '⚠ Recyklátory dorazí v ' + hms(w.recAt) + ', ale útok by dopadl až v ' + hms(w.atkAt) + '. Trosky by nestihly, pošli je potom znovu.',
      after: () => '⏱ Recyklátory pošli nejdřív ' + durText(Math.ceil(w.sec)) + ' po útoku' + both + '. Dřív by dorazily před bitvou a vrátily se prázdné.',
      first: () => (w.sec < 30 ? '⏱ Recyklátory pošli hned po útoku' + both + '.' : '⏱ Recyklátory můžeš poslat i jako první, útok pak odešli do ' + durText(w.sec) + both + '.'),
    }[w.k]();
  };
  // Špionáž vlny platí, jen když je mladší než vlna: na stejných souřadnicích mohla dřív stát jiná.
  const aliSpy = (c) => {
    const a = c && peekObj(ALI_KEY)[c], since = Math.max(0, ...Object.values(peekObj(MAPS_KEY)).map((x) => (x && x.end > nowAbs() && x.w && x.w.c === c && x.w.since) || 0));
    return a && a.api && srvMs(a.t) - (srvNow() || nowAbs()) + nowAbs() > since ? a : null;
  };
  function saveAli(list) {
    const now = srvNow() || nowAbs(), db = Object.fromEntries(Object.entries(loadObj(ALI_KEY)).filter(([, e]) => e && now - srvMs(e.t) < 3 * 864e5));
    list.forEach((r) => {
      const c = coordKey(r.coords), t = srvMs(r.ageDate);
      if (!c || !r.ali || !r.api || isNaN(t) || (db[c] && srvMs(db[c].t) >= t)) return;
      db[c] = { ali: true, t: r.ageDate, fleet: r.fleet, deb: r.debris > 0 ? r.debris : 0, api: apiText(r.api) };
    });
    saveObj(ALI_KEY, db);
  }
  // Stránky Hvězdné mapy (Inventář a Vlny): stav otevřených map. Vlny vypisují všechny otevřené, Inventář může být filtrovaný.
  const openMapId = (main) => (/\/star-maps\/waves\/(\d+)\//.exec([...(main ? main.querySelectorAll('form[action*="/star-maps/waves/"]') : [])].map((f) => f.getAttribute('action')).join(' ')) || /^star-maps\/waves\/(\d+)/.exec(PAGE) || /waves\/(\d+)/.exec(main?.querySelector('a.sm-maptile.is-on')?.getAttribute('href') || '') || [])[1] || '';
  function saveMaps() {
    const main = document.querySelector('main'), now = nowAbs(), was = loadObj(MAPS_KEY), out = {};
    if (!main) return;
    const take = (id, box) => {
      const m = /(\d+)\s*\/\s*(\d+)/.exec(box ? box.textContent : ''), end = Date.parse(box?.querySelector('[data-ends-at]')?.getAttribute('data-ends-at')), old = was[id] || {};
      if (id && m && end > now && +m[1] < +m[2]) out[id] = { ...old, kill: +m[1], n: +m[2], end, ...(old.kill === +m[1] ? {} : { w: null }) };
    };
    if (PAGE === 'star-maps') {
      Object.entries(was).forEach(([id, m]) => { if (m && m.end > now) out[id] = m; });
      main.querySelectorAll('.smc-active[data-smc-card]').forEach((x) => take(x.getAttribute('data-smc-card'), x));
    } else {
      main.querySelectorAll('a.sm-maptile').forEach((x) => take((/waves\/(\d+)/.exec(x.getAttribute('href')) || [])[1], x));
      const id = openMapId(main), hud = main.querySelector('.page-hud-grid');
      if (id && !out[id]) take(id, hud);
      const m = out[id], rows = [...main.querySelectorAll('.sm-wave')], i = rows.findIndex((x) => !x.matches('.sm-wave-killed, .sm-wave-locked')), x = rows[i];
      if (m && x) {
        const c = coordKey(x.querySelector('.sm-wave-sub')?.textContent || ''), old = (was[id] || {}).w, boss = i === rows.length - 1, st = x.matches('.sm-wave-ready') ? 'ready' : 'live';
        const opened = srvMs((/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.exec(hud?.querySelector('[data-tooltip]')?.getAttribute('data-tooltip') || '') || [''])[0] + ':00') - (srvNow() || now) + now;
        const pct = /(\d+)\s*%\s*\/\s*(\d+)\s*%/.exec(hud?.textContent || '');
        // since = kdy tu vlna ještě nestála: starší špionáž stejných souřadnic patří jiné vlně
        const since = old && old.i === i + 1 && old.st === 'live' && old.c === c ? old.since : was[id] && was[id].t ? was[id].t : opened || 0;
        Object.assign(m, { t: now, pct: pct ? Number(pct[boss ? 2 : 1]) : 0, w: { i: i + 1, boss, st, c, since } });
      }
    }
    saveObj(MAPS_KEY, out);
  }
  // Trosky po vlně mapy může sebrat kdokoli: připomínka v widgetu, dokud na ně nepošlu recyklátory nebo ji nezavřu (nejdéle den).
  const recNeed = (f) => debrisRec(aliSpy(f.to), loadObj(UNITS_KEY), SHIP_EXTRA, meIn(f, f.to), debRate(f.to).full).n;
  function noteRec() {
    const o = loadObj(RDUE_KEY), out = recDue(o, fleetRows().filter((f) => !f.ally && /:16$/.test(f.to || '')), nowAbs(), recNeed, estImpact());
    if (JSON.stringify(o) !== JSON.stringify(out)) saveObj(RDUE_KEY, out);
  }
  function saveDebPirates() {
    const sl = [...document.querySelectorAll('.page-hud-cell')].map((x) => /Pirátské sloty\s*\d+\s*\/\s*(\d+)/.exec(x.textContent)).find(Boolean);
    if (sl) try { localStorage.setItem(PIRMAX_KEY, sl[1]); } catch (e) { /* plné úložiště */ }
    const m = [...document.querySelectorAll('.page-hud-value')].map((x) => /^(\d+)\s*\/\s*(\d+)\s*-\s*(\d+(?:[.,]\d+)?)\s*%$/.exec(x.textContent.trim())).find(Boolean); // „32/60 - 70%“
    if (m) saveObj(DEB_KEY, { ...loadObj(DEB_KEY), pir: { n: Number(m[1]), lim: Number(m[2]), pct: parseFloat(m[3].replace(',', '.')), t: nowAbs() } });
    noteImpacts(); // co teď letí na cíl, dopadne až po tomto čísle
  }
  // otevřená mapa: „Podíl trosek +7 %“ platí pro její vlny. Zničené vynechat: stejné souřadnice může mít čekající vlna jiné mapy.
  function saveDebMap() {
    const main = document.querySelector('main'), o = loadObj(DEB_KEY), now = nowAbs(), map = {};
    if (!main) return;
    const m = [...main.querySelectorAll('span')].map((x) => /^Podíl trosek\s*\+\s*(\d+(?:[.,]\d+)?)\s*%$/.exec(x.textContent.trim())).find(Boolean);
    Object.entries(o.map || {}).forEach(([c, v]) => { if (Array.isArray(v) && v[1] > now - 3 * 864e5) map[c] = v; });
    main.querySelectorAll('a[href*="galaxy?galaxy="]').forEach((a) => { const c = coordKey(a.textContent); if (/:16$/.test(c) && !a.closest('#fleet-bar, .sm-wave-killed')) map[c] = [m ? parseFloat(m[1].replace(',', '.')) : 0, now]; });
    saveObj(DEB_KEY, { ...o, map });
  }
  function saveDebEvents() {
    const ev = [...document.querySelectorAll('.ue-row')].map((r) => {
      const m = /Bonus z trosek[^%]*?(\d+)\s*%/.exec(r.textContent), d = r.textContent.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/g) || [];
      return m && d.length >= 2 ? [srvMs(d[0] + ':00'), srvMs(d[1] + ':00'), Number(m[1])] : null;
    }).filter((e) => e && e[1] > nowAbs());
    saveObj(DEB_KEY, { ...loadObj(DEB_KEY), ev });
  }
  const targetKind = (c) => { const sp = peekObj(SPYDB_KEY)[c]; return sp && sp.post ? 'post' : (sp ? sp.pir : peekObj(PIRT_KEY)[c]) ? 'pir' : /:16$/.test(c) ? 'ali' : ''; };
  // Podíl trosek pro cíl c: { pct bez Bojové analýzy, why, full = skutečný podíl 0–1 i s ní }. Volá se často, proto platí 5 s.
  // shortcut: útok z jiného zařízení neznáme, dokud není v liště nebo ve zprávách; přesné číslo dá další otevření stránky Piráti.
  const pirTarget = (x) => !!x && !/:16$/.test(x) && !((peekObj(SPYDB_KEY)[x] || {}).pir === false); // neznámý cíl ber jako piráta
  let debMemo = { t: 0 };
  const debRate = (c) => {
    if (!(Date.now() - debMemo.t < 5000)) {
      const o = loadObj(DEB_KEY), now = nowAbs(), since = o.pir ? o.pir.t : 0, imp = [], nil = [], spy = {}, est = estImpact(), rows = fleetRows().filter((f) => f.atk && !f.ally && !f.post), go = new Set(rows.filter((f) => !f.back).map((f) => f.id));
      noteImpacts();
      const known = loadObj(IMP_KEY), zone = Math.round((histNow() - now) / 9e5) * 9e5; // časy ve zprávách jsou v časovém pásmu hráče
      loadHist().forEach((h) => { if (!h.player && !h.def) (h.deb > 0 ? imp : nil).push([h.c, h.t - zone]); });
      Object.entries(loadObj(SPYDB_KEY)).forEach(([x, r]) => {
        if (!r || r.post) return;
        spy[x] = { king: r.king, fleet: r.fleet, def: r.def, at: srvMs(r.t) };
        Object.values(r.hit || {}).forEach((h) => { if (Array.isArray(h)) imp.push([x, h[0]]); }); // útoky, které už jsou doma
      });
      // letící flotila má v liště i zpáteční řádek; záporný dopad = odvolaný útok. Vracející se bez zápisu dopadla před since (stránka Piráti zapisuje vše,
      // co letí tam); odhad podle rychlosti lodí je u zpomaleného letu pozdě.
      rows.forEach((f) => {
        const at = !f.back ? f.at : go.has(f.id) ? 0 : known[f.id] || Math.min(est(f) || since, since);
        if (at > 0) imp.push([f.to, at]);
      });
      debMemo = { t: Date.now(), o, now, since, imp: pirReal(imp.filter(([x]) => pirTarget(x)), nil, spy), ca: Math.min(5, Math.max(0, Number(loadObj(TECH_KEY).combat_analysis) || 0)), by: {} };
    }
    const m = debMemo;
    if (!m.by[c]) { const h = pirHits(m.imp, m.since, m.now, c), d = debPct(m.o, targetKind(c), c, nowAbs(), m.ca, h.hits, h.rep); m.by[c] = { ...d, full: Math.min(100, d.pct + m.ca) / 100 }; }
    return m.by[c];
  };
  // dnešní počet pirátů a podíl trosek pro dalšího, stejně jako stránka Piráti; then = až dopadne, co letí. Bez dat ze stránky chybí n.
  const pirDay = () => {
    debRate('');
    const m = debMemo, h = pirHits(m.imp, m.since, m.now), of = (n) => { const d = debPct(m.o, 'pir', '', nowAbs(), m.ca, n); return { ...d, pct: Math.min(100, d.pct + m.ca) }; };
    return { ...of(h.landed), then: h.all > h.landed ? of(h.all) : null };
  };

  // Stránka Vlny: karta u čekající vlny. Počítá jen s jistou výhrou: o vlně rozhoduje první útok. Posílá, přivolává i špehuje hráč.
  function waveCard() {
    const main = document.querySelector('main'), id = openMapId(main), m = loadObj(MAPS_KEY)[id];
    const at = main && [...main.querySelectorAll('.sm-wave')].find((x) => !x.matches('.sm-wave-killed, .sm-wave-locked'));
    if (!m || !m.w || !at) return;
    const c = m.w.st === 'live' ? m.w.c : '', spy = aliSpy(c), d = spy ? parseApi(spy.api) : null, my = raidMine(), x = d && !my.need ? raidOn(c, d, my.mine, 0, spy.deb) : null;
    if (x && m.sec !== x.sec) { m.sec = x.sec; saveObj(MAPS_KEY, { ...loadObj(MAPS_KEY), [id]: m }); }
    const box = el('div', 'cgp-wc text-dark-200'), when = el('span'), time = el('span'), left = m.n - m.kill, speeds = loadObj(SPEED_KEY);
    let go = null, sig = ''; // go = můj první útok na tuhle vlnu, platí i chvíli po dopadu
    const names = (o) => Object.entries(o).filter(([t, n]) => CG_U[t] && n > 0).map(([t, n]) => fmt(n) + '× ' + CG_U[t][8]).join(', ');
    const link = (text, href, tip) => { const a = el('a', 'text-accent-blue', text); a.href = href; a.title = tip; return a; };
    const line = (...kids) => { const l = el('div'); l.append(...kids.filter(Boolean)); return l; };
    const build = (f) => {
      const out = [], p = go ? my.mine.find((q) => q.key === go.from) : x && x.from, name = p ? p.n || '[' + p.key + ']' : go ? '[' + go.from + ']' : '';
      if (go) out.push(line(el('b', 'text-dark-100', f.first ? '⚔ Útok letí' : '⚔ Útok dopadl v ' + hms(go.at)), el('span', '', f.first ? names(go.shipN) + ' z ' + name : 'Načti stránku znovu, ať vidíš, jak dopadl.')));
      else if (!c) out.push(line(el('span', '', 'Přivolej ' + (m.w.boss ? 'Vládce' : 'vlnu') + ', pošli na ni sondy a otevři Oznámení → Špionáž. Pak tu uvidíš, kolik čeho poslat.')));
      else if (!spy) out.push(line(el('span', '', '👁 Pošli na [' + c + '] sondy a otevři Oznámení → Špionáž. Pak tu uvidíš, kolik čeho poslat.'), link('Oznámení', '/' + UNI + '/notifications?category=espionage', 'Otevře zprávy ze špionáže')));
      else if (!d) out.push(line(el('span', 'text-accent-yellow', 'Zpráva ze špionáže nemá technologie mimozemšťanů. Pošli víc sond.')));
      else if (my.need) out.push(line(el('span', '', my.need)));
      else if (!x) out.push(line(el('span', 'text-accent-yellow', '⚠ Na jistou výhru teď nestačí lodě ze žádné tvé planety (stav ' + ago(Math.min(...my.mine.map((p) => p.t))) + ').'), link('⚔ Simulovat', simHref(activePlanet().id, spy.api, 'all'), 'Otevře simulátor a zkusí najít nejlepší kombinaci lodí')));
      else out.push(line(el('b', 'text-dark-100', names(x.fleet)), el('span', '', 'z ' + name + ' · let ' + durText(x.sec) + ' · zisk ~' + short(x.profit) + ' při ' + Math.round(debRate(c).full * 100) + ' % trosek'),
        link('⚔ Simulovat', simHref(p.id, spy.api, x.type), 'Otevře simulátor a rovnou spočítá tenhle útok. Odesíláš ty.')));
      if (go || x) {
        const n = go ? recNeed(go) : x.rec, have = p ? p.ships.recycler || 0 : Infinity, miss = n - f.recN - have; // neznámá planeta: nevarovat
        out.push(line(el('b', 'text-dark-100', '♻ ' + (n ? fmt(n) + '× ' : '') + 'Recyklátor'), when, n && f.recN >= n ? null : link('Sběr trosek', harvHref(go ? planetAt(go.from) : p.id, c, n - f.recN), 'Otevře Flotilu s vyplněným cílem a počtem recyklátorů. Odesíláš ty.')));
        if (miss > 0) out.push(line(el('span', 'text-accent-yellow', '⚠ Na planetě ' + name + ' máš jen ' + fmt(have) + ' recyklátorů, chybí ' + fmt(miss) + ' (stav ' + ago(p.t) + ').')));
      }
      if (m.sec > 0) out.push(line(time));
      box.replaceChildren(...out);
    };
    const tick = () => { // tlačítka se mění, jen když něco odletí nebo dopadne; jinak se přepisuje jen text, ať klik nezmizí pod rukou
      const now = nowAbs(), f = flyTo(c, now);
      if (f.first || (go && go.at > now)) go = f.first; // zmizel z lišty před dopadem = odvolaný
      const s = [f.atk, f.rec, f.recN, !!go].join();
      if (s !== sig) { sig = s; build(f); }
      if (go && !f.first) put(when, 'textContent', f.rec ? 'dorazí v ' + hms(f.rec) : 'můžeš poslat hned');
      else if (go || x) {
        const from = go ? go.from.split(':').map(Number) : x.from.c, rec = speeds.recycler > 0 ? flightSec(cgDist(from, c.split(':').map(Number), galN()), speeds.recycler, fleetK()) : 0;
        const sec = x ? x.sec : 0, w = recWhen({ atk: sec, rec, now, flyAtk: f.atk, flyRec: f.rec }), t = w ? recWhenText(w, sec, rec, now) : 'Dobu letu recyklátorů neznám, otevři jednou Flotilu.';
        put(when, 'textContent', t); put(when, 'className', t[0] === '⚠' ? 'text-accent-red' : t[0] === '✓' ? 'text-accent-green' : '');
      }
      const need = mapNeed(left, m.sec, now, f.atk), rest = m.end - now;
      if (need) {
        put(time, 'textContent', (need > rest ? '⚠ Nestihneš' : need > rest * 0.8 ? '⚠ Bude to těsné' : '✓ Stihneš') + ': na ' + plural(left, 'vlnu', 'vlny', 'vln') + ' jednou flotilou potřebuješ asi ' + fmtDur(need / 36e5) + ', mapa skončí za ' + fmtDur(Math.max(0, rest) / 36e5) + '.');
        put(time, 'className', need > rest * 0.8 ? 'text-accent-yellow' : 'text-accent-green');
        put(time, 'title', 'Odhad: stejná flotila letí tam i zpět mezi vlnami, let trvá jako k téhle vlně. Další vlny můžou být blíž i dál.');
      }
    };
    at.after(box);
    tick();
    every(5000, tick); // jen přepočet z lišty flotil na stránce
  }
  // Inventář map: vlny se objeví do 25 systémů od otevřené planety. Upozorní, když na ní bojové lodě nejsou.
  function mapOpenHint() {
    const grid = document.querySelector('.smc-grid');
    if (!grid || !grid.querySelector('.smc-passive .smc-open:not([disabled])')) return;
    const war = loadObj(WAR_KEY), me = activePlanet(), all = planetLinks().map((a) => {
      const n = (war[planetIdOf(a)] || {}).n || {};
      return { a, id: planetIdOf(a), name: a.querySelector('.truncate')?.textContent.trim() || '[' + coordKey(a.textContent) + ']', v: shipsCost(Object.fromEntries(SIM_COMBAT.filter((t) => n[t] > 0).map((t) => [t, n[t]]))), rec: n.recycler || 0 };
    }), best = all.slice().sort((a, b) => b.v - a.v)[0], here = all.find((p) => p.id === me.id);
    if (!best || !(best.v > 0) || !here) return;
    const bad = here.v < best.v / 2, box = el('div', 'cgp-wc cgp-wc-hint'), l = el('div');
    l.append(el('span', bad ? 'text-accent-yellow' : 'text-accent-green', bad ? '⚠ Vlny se objeví kolem otevřené planety ' + here.name + ', ale nejvíc bojových lodí máš na ' + best.name + '. Než mapu otevřeš, přepni se tam.'
      : '✓ Vlny se objeví kolem ' + here.name + ', kde máš nejsilnější flotilu a ' + fmt(here.rec) + ' recyklátorů.'));
    if (bad) { const a = el('a', 'text-accent-blue', 'Přepnout na ' + best.name); a.href = best.a.getAttribute('href'); l.append(a); }
    box.title = 'Neplatí pro mapy s vlastností Vlny ve vašich soustavách: ty si místo vyberou samy.';
    box.append(l);
    grid.before(box);
  }

  // Kolik surovin vezme na cíli další vlna (po těch, které už letí nebo dopadly)
  const lootLeft = (c, sp) => { const sw = sentWaves(c, loadObj(UNITS_KEY), srvMs(sp.t)); return (lootWaves(sp.res, sp.rate, {}, sw.length + 1, sw.map((w) => w.cap)).find((w) => !w.sent) || { loot: 0 }).loot; };
  const postText = (spy, units, me, c) => { const d = debrisRec(spy, units, SHIP_EXTRA, me, debRate(c).full); return (spy.ali ? 'vlna mapy' : 'základna: kořist 0') + (d.debris > 0 ? ' · trosky ' + (d.sure ? 's tvými ztrátami' : 'aspoň') + ' ~' + short(d.debris) + (d.n ? ' → ' + fmt(d.n) + ' recyklátorů' : '') : ''); };
  const PIR_GONE = { gone: true, tiers: [], from: 0, to: 0, per: [] };
  const GONE_TXT = 'Pirát z této zprávy už na pozici není. Pošli novou sondu.';
  function pirateInfo(c, spy) {
    const kept = spy && spy.pir ? peekObj(SPYDB_KEY)[c] : null;
    if (spy && spy.pir && (spy.dead || (kept && kept.dead && kept.t === spy.t) || pirOld(srvMs(spy.t), spy.pAt, spy.pa))) return PIR_GONE;
    if (!spy || !spy.pir || typeof spy.pa !== 'number' || !(spy.pa >= 0) || typeof spy.pAt !== 'number' || isNaN(spy.pAt)) return null;
    const life = pirLife();
    const pt0 = peekObj(PIRT_KEY)[c];
    const pt = pt0 && pt0.t >= spy.pAt - spy.pa * 60000 - 300000 ? pt0 : null; // úroveň po předchozím pirátovi na stejné pozici neplatí
    const tiers = spy.king ? ['kral'] : pt && pt.tiny ? ['drobny'] : pt ? ['maly', 'stredni', 'tezky', 'legendarni'] : ['drobny', 'maly', 'stredni', 'tezky', 'legendarni'];
    const ends = tiers.map((k) => pirateEnd(spy.pAt, spy.pa, life[k]));
    return {
      tiers,
      from: Math.min(...ends.map((e) => e[0])),
      to: Math.max(...ends.map((e) => e[1])),
      per: tiers.map((k, i) => TIER_CS[k] + ' ' + hms(ends[i][0]) + '–' + hms(ends[i][1])),
    };
  }
  const pirLabel = (p) => (p.tiers.length === 1 ? TIER_CS[p.tiers[0]] : 'úroveň neznám');
  const leftText = (p, now) => {
    if (p.gone) return 'už zmizel';
    if (isNaN(now)) return hms(p.from) + '–' + hms(p.to);
    const a = (p.from - now) / 3600000, b = (p.to - now) / 3600000;
    if (b <= 0) return 'asi už zmizel';
    return (a > 0 ? 'za ' + fmtDur(a) + '–' : 'teď až za ') + fmtDur(b);
  };
  const pirCls = (p, now) => (p.to <= now ? 'cgp-full' : p.from <= now + 15 * 60000 ? 'cgp-soon' : '');
  const pirTip = (p, age) => (p.gone ? GONE_TXT : 'Věk piráta při načtení stránky ' + fmtDur(age / 60) + '. ' + pirLabel(p) + '. Odlet (čas hry): ' + p.per.join(' · ') + '. Životnost úrovní: Wiki → Piráti.' +
    (p.tiers.length > 1 && p.tiers[0] !== 'kral' ? ' Drobného (t) pozná doplněk, když otevřeš stránku Piráti.' : ''));

  // Impérium: počty MT / VT / PF na každé planetě (řádky s ikonou lodi, 1. sloupec je součet)
  function saveShipsFromEmpire(rows, vals) {
    const ids = [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
    if (!ids.length || ids.some((x) => !x)) return;
    const war = {};
    [...SIM_COMBAT, 'recycler'].forEach((k) => { const row = rows.find((r) => r.querySelector('.ship-icon.' + k + '.empire-label-icon')), v = row ? vals(row).slice(1) : []; if (v.length === ids.length) war[k] = v; });
    if (Object.keys(war).length) saveWar(ids.map((id, i) => [id, (k) => war[k] && war[k][i]]));
    const per = {};
    for (const k of CARGO_SHIPS) {
      const row = rows.find((r) => r.querySelector('.ship-icon.' + k + '.empire-label-icon'));
      const v = row ? vals(row).slice(1) : [];
      if (v.length !== ids.length) return; // nesedí sloupce: nic neukládat
      per[k] = v;
    }
    const rr = rows.find((r) => r.querySelector('.ship-icon.recycler.empire-label-icon'));
    const rv = rr ? vals(rr).slice(1) : [];
    const all = loadObj(SHIPS_KEY);
    const t = Date.now();
    ids.forEach((id, i) => {
      const rec = { t, n: {} };
      CARGO_SHIPS.forEach((k) => { rec.n[k] = per[k][i]; });
      if (rv.length === ids.length && rv[i] >= 0) rec.n.recycler = rv[i];
      if (okShips(rec)) all[id] = rec;
    });
    saveObj(SHIPS_KEY, all);
  }

  // Flotila: nosnost 1 lodi (s výzkumy) a lodě otevřené planety
  function saveFleetPage() {
    const units = {};
    const n = {};
    let cards = 0;
    for (const k of CARGO_SHIPS) {
      const card = document.querySelector('.fleet-ship-card[data-ship-type="' + k + '"]');
      if (card) cards++;
      const u = Number(card?.dataset.cargoUnit);
      const m = Number(card?.dataset.max);
      if (u > 0) units[k] = u;
      n[k] = m >= 0 ? m : 0; // karta chybí = loď na planetě není
    }
    const rm = Number(document.querySelector('.fleet-ship-card[data-ship-type="recycler"]')?.dataset.max);
    n.recycler = rm >= 0 ? rm : 0;
    // nosnost všech lodí (i bojových): z ní doplněk počítá, kolik unese flotila, která už letí
    document.querySelectorAll('.fleet-ship-card[data-ship-type]').forEach((cd) => {
      const u = Number(cd.dataset.cargoUnit);
      if (u > 0) units[cd.dataset.shipType] = u;
    });
    if (Object.keys(units).length) saveObj(UNITS_KEY, { ...loadObj(UNITS_KEY), ...units, t: Date.now() });
    const pl = activePlanet();
    // i planeta bez nákladních lodí (cards je nepočítá)
    if (pl.id && document.querySelector('.fleet-ship-card[data-ship-type]')) saveWar([[pl.id, (k) => document.querySelector('.fleet-ship-card[data-ship-type="' + k + '"]')?.dataset.max]]);
    if (pl.id && cards) {
      const all = loadObj(SHIPS_KEY);
      all[pl.id] = { t: Date.now(), n };
      saveObj(SHIPS_KEY, all);
    }
  }

  // Zprávy → Špionáž: co na stránce není (smazané, v archivu), nemá být ani ve widgetu Nejlepší piráti
  let spyPage = null;
  function spySeen(rows) {
    const q = new URLSearchParams(location.search), no = Number(q.get('page')) || 1;
    if (!isOn('waves') || ![null, 'fleet.spy'].includes(q.get('category'))) return;
    const at = (list) => {
      const m = new Map();
      list.forEach((r) => { const c = coordKey(r.coords); if (!m.has(c)) m.set(c, new Set()); m.get(c).add(r.ageDate); });
      return m;
    };
    if (!spyPage) {
      const ts = rows.map((r) => srvMs(r.ageDate)).filter((t) => !isNaN(t));
      const more = [...document.querySelectorAll('a[href*="page="]')].some((a) => Number((/[?&]page=(\d+)/.exec(a.getAttribute('href')) || [])[1]) > no);
      if (!ts.length && (more || no > 1 || !q.get('category'))) return;
      spyPage = { all: at(rows), lo: more ? Math.min(...ts) : -Infinity, hi: no > 1 ? Math.max(...ts) : srvNow() || Infinity }; // novější zprávu mohla uložit jiná karta
    }
    const db = loadObj(SPYDB_KEY);
    if (spyMarkDel(db, spyPage, at(rows), srvMs)) saveObj(SPYDB_KEY, db);
  }
  // Galaxie: prázdná pozice = vyšpehovaný pirát už tam není
  function pirateGone(body) {
    const look = () => {
      const sys = tableSys(body), db = loadObj(SPYDB_KEY);
      let ch = false;
      if (sys) body.querySelectorAll('.galaxy-pos-row').forEach((row) => {
        const r = db[sys + ':' + row.dataset.position];
        if (r && r.pir && !r.dead && !row.querySelector('.planet-icon')) { r.dead = true; ch = true; }
      });
      if (ch) saveObj(SPYDB_KEY, db);
    };
    look();
    new MutationObserver(look).observe(body, { childList: true });
  }

  // Zprávy → Špionáž: poslední špionáž každého cíle (pro Flotilu)
  const apiText = (x) => { try { return decodeURIComponent(x).slice(0, 600); } catch (e) { return ''; } };
  function saveSpy(list) {
    const db = loadObj(SPYDB_KEY);
    list.forEach((r) => {
      const c = coordKey(r.coords);
      const t = srvMs(r.ageDate);
      if (!c || !(r.res >= 0) || !(r.rate > 0 || r.post) || isNaN(t)) return;
      if (db[c] && srvMs(db[c].t) > t) return; // novější už máme (stejnou zprávu přepíšeme, ať má i nová pole)
      const old = db[c] && db[c].t === r.ageDate ? db[c] : {}; // stejná zpráva: nechat, co o ní víme navíc
      const age = r.pa >= 0 && r.pAt >= 0 ? { pa: r.pa, pAt: r.pAt } : { pa: old.pa >= 0 && old.pa !== null ? old.pa : null, pAt: old.pAt || null };
      if (pirOld(t, age.pAt, age.pa)) old.dead = true; // na pozici už stojí jiný pirát
      db[c] = { t: r.ageDate, res: r.res, rate: r.rate, fleet: r.fleet, def: r.def, pir: r.pir || !!old.pir, ...(r.post ? { post: true } : {}), ...((r.pir || r.post) && r.api ? { api: apiText(r.api) } : {}), ...age, king: r.king, deb: r.debris > 0 ? r.debris : 0, ...(old.dead ? { dead: true } : {}), ...(old.del ? { del: true } : {}), ...(old.hit ? { hit: old.hit } : {}) };
    });
    const keys = Object.keys(db).filter((k) => db[k] && typeof db[k].t === 'string' && !isNaN(srvMs(db[k].t)))
      .sort((a, b) => srvMs(db[b].t) - srvMs(db[a].t));
    const out = {};
    keys.slice(0, 300).forEach((k) => { out[k] = db[k]; }); // strop, ať úložiště neroste
    saveObj(SPYDB_KEY, out);
  }

  // Odkaz stejného tvaru jako tlačítko „Kořist“ ve hře: hra předvyplní cíl a lodě, odešle hráč.
  const lootHref = (c, k, n, planet) => {
    const [g, s, p] = c.split(':');
    return '/' + UNI + '/fleet?' + (planet ? 'planet=' + planet + '&' : '') + 'galaxy=' + g + '&system=' + s + '&position=' + p + '&mission=attack&ships%5B' + k + '%5D=' + n;
  };

  // Rozbalené vlny pod řádkem tabulky špionáže
  function wavesBox(r, st, redraw) {
    const box = el('div', 'cgp-waves');
    const c = coordKey(r.coords);
    const units = loadObj(UNITS_KEY);
    if (!CARGO_SHIPS.every((k) => units[k] > 0)) {
      box.append(el('span', 'cgp-soon', 'Nosnost lodí zatím neznám. Otevři jednou stránku Flotila.'));
      return box;
    }
    const sw = c ? sentWaves(c, units, srvMs(r.ageDate)) : [];
    const waves = lootWaves(r.res, r.rate, { small_cargo: units.small_cargo, large_cargo: units.large_cargo, pathfinder: units.pathfinder }, 10, sw.map((w) => w.cap), SHIP_EXTRA);
    if (!waves.length || !c) {
      box.append(el('span', 'cgp-soon', r.res === 0 ? 'Podle zprávy je cíl prázdný.' : 'Ve zprávě chybí suroviny nebo míra kořisti.'));
      return box;
    }
    const ships = loadObj(SHIPS_KEY);
    const pls = planetLinks().map((a) => ({ id: planetIdOf(a), label: planetLabel(a) })).filter((p) => p.id);
    if (!st.from) st.from = activePlanet().id || (pls[0] && pls[0].id) || '';
    const rec = okShips(ships[st.from]) ? ships[st.from] : null;

    const bar = el('div', 'cgp-wbar');
    const sent = sw.length;
    const lab = el('label', '', 'Posílám z: ');
    const sel = el('select', 'cgp-wsel');
    sel.dataset.c = r.coords;
    pls.forEach((p) => {
      const o = el('option', '', p.label + (okShips(ships[p.id]) ? '' : ' (lodě neznám)'));
      o.value = p.id;
      o.selected = p.id === st.from;
      sel.append(o);
    });
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', () => {
      st.from = sel.value;
      redraw();
      document.querySelector('.cgp-wsel[data-c="' + r.coords + '"]')?.focus();
    });
    lab.append(sel);
    bar.append(lab, rec
      ? el('span', 'cgp-mut', 'Máš: ' + CARGO_SHIPS.map((k) => CARGO_CS[k] + ' ' + fmt(rec.n[k])).join(' · ') + ' (' + ago(rec.t) + ')' + (SHIP_EXTRA ? ' · počty lodí +' + SHIP_EXTRA + ' % navíc' : ''))
      : el('span', 'cgp-soon', 'Lodě této planety neznám: otevři Impérium nebo Flotilu.'));

    const miss = (td, need, k) => { if (rec && need > rec.n[k]) td.append(el('span', 'cgp-miss', 'chybí ' + fmt(need - rec.n[k]))); };
    const t = el('table', 'cgp-wt');
    const hr = el('tr');
    ['Vlna', 'Kořist', 'MT', 'VT', 'PF'].forEach((h, i) => hr.append(el('th', i ? '' : 'l', h)));
    t.append(hr);
    waves.forEach((w, i) => {
      const tr = el('tr');
      const wc = el('td', 'l' + (i < sent ? ' cgp-ok' : ''), String(i + 1) + (i < sent ? ' ✓' : ''));
      if (i < sent) wc.title = 'Vlna už letí nebo dopadla (lišta flotil)';
      tr.append(wc, el('td', '', short(w.loot)));
      if (w.sent) {
        // vlna už letí: ukážeme její lodě a kolik unese; co neunese, zůstalo v dalších vlnách
        const s = sw[i];
        const td = el('td', 'l cgp-mut cgp-wr', (s.home ? 'dopadla, už je doma, vzala nejvýš ' : s.back ? 'dopadla, veze ' : 'letí ' + shipsText(s.ships, s.names) + ', unese ') + capText(s));
        td.colSpan = 3;
        if (s.cap === null) td.title = 'Nosnost některé lodi neznám: otevři jednou stránku Flotila.';
        if (w.over >= 1000) td.append(el('span', 'cgp-soon', ' · neunese ' + short(w.over) + ' → zůstane dalším vlnám'));
        tr.append(td);
        t.append(tr);
        return;
      }
      CARGO_SHIPS.forEach((k) => {
        const td = el('td');
        const a = el('a', 'cgp-co', fmt(w.need[k]));
        a.href = lootHref(c, k, w.need[k], st.from); // ?planet= přepne planetu jako seznam planet hry
        a.title = 'Otevře Flotilu s ' + fmt(w.need[k]) + ' ' + CARGO_CS[k] + ' na ' + r.coords + ' (odešleš sám)';
        a.addEventListener('click', (e) => e.stopPropagation());
        td.append(a);
        miss(td, w.need[k], k);
        tr.append(td);
      });
      t.append(tr);
    });
    const first3 = waves.filter((w) => !w.sent).slice(0, 3);
    const tot = el('tr', 'cgp-wtot');
    tot.append(el('td', 'l', sent ? 'Další 3 vlny dohromady' : 'Vlny 1–3 dohromady'), el('td', '', short(first3.reduce((s, w) => s + w.loot, 0))));
    CARGO_SHIPS.forEach((k) => {
      const n = first3.reduce((s, w) => s + w.need[k], 0);
      const td = el('td', '', fmt(n));
      miss(td, n, k);
      tot.append(td);
    });
    t.append(tot);
    const pi = pirateInfo(c, spyRec(r));
    const sNow = srvNow();
    if (pi && pi.gone) bar.append(el('span', 'cgp-full', GONE_TXT));
    else if (pi) bar.append(el('span', pirCls(pi, sNow) || 'cgp-mut', 'Pirát ' + pirLabel(pi) + ': ' + leftText(pi, sNow) + ' (' + hms(pi.from) + '–' + hms(pi.to) + ')'));
    box.append(bar, t, el('div', 'cgp-mut cgp-wnote', 'Každá vlna vezme ' + pct(r.rate) + ' z toho, co na cíli zůstalo, nejvýš kolik unese. Vlny ✓ už letí: počítám s nosností jejich lodí. Platí pro cíl bez obrany a flotily. Produkci cíle mezi vlnami nepočítá.'));
    return box;
  }

  // Řádek lišty událostí: kam letí, kdy dopadne, jaké lodě
  // Lištu čte hodně míst, některá pro každý cíl zvlášť (Piráti: 25 cílů × 38 řádků = 30 ms). Nejvýš jednou za 1,5 s se podívá,
  // jestli má lišta jiné řádky nebo časy; beze změny platí minulé rozebrání (nejdéle 15 s).
  // Výsledek je společný: volající ho smí jen číst.
  let fleetMemo = null;
  const fleetRows = () => {
    const t = performance.now();
    if (fleetMemo && t - fleetMemo.t <= 1500) return fleetMemo.rows;
    const els = [...document.querySelectorAll('#fleet-bar .fleet-row')], ends = els.map((r) => r.querySelector('[data-target]')?.getAttribute('data-target')), m = fleetMemo;
    const same = m && t - m.full < 15000 && els.length === m.els.length && els.every((r, i) => r === m.els[i] && ends[i] === m.ends[i]);
    fleetMemo = { t, els, ends, full: same ? m.full : t, rows: same ? m.rows : outposts(els.flatMap((r) => readFleet(r)).filter(Boolean)) };
    return fleetMemo.rows;
  };
  // Svaz ACS (ověřeno 19. 12. 2026): hlavička má čas dopadu a součet lodí všech hráčů, pod ní je v #acs-sub-… řádek každé flotily bez času.
  // Čtou se jen flotily: čas a misi mají z hlavičky, ally = letí ji jiný hráč. Zpáteční řádek mé flotily je zvlášť jako u jiného útoku.
  const ATK_IC = '.bi-crosshair, .bi-people-fill[data-tooltip="Útok"], .bi-people-fill[data-tooltip="Attack"]'; // lidičky = hlavička svazu
  const readFleet = (r) => {
    if (r.parentElement.id.startsWith('acs-sub-')) return []; // už přečtené s hlavičkou
    const sub = document.getElementById((/acs-sub-\d+/.exec(r.getAttribute('onclick') || '') || [''])[0]);
    const rows = sub ? [...sub.querySelectorAll('.fleet-row')].map((x) => readFleetRow(x, r)).filter(Boolean) : [];
    if (!rows.length) return [readFleetRow(r, r)];
    const own = new Set(planetLinks().map((a) => coordKey(a.textContent)));
    return rows.map((f) => ({ ...f, ally: !own.has(f.from) }));
  };
  const readFleetRow = (r, head) => {
    const links = [...r.querySelectorAll('a')].map((a) => coordKey(a.textContent)).filter(Boolean);
    const tm = head.querySelector('.global-fleet-timer[data-target]');
    const ic = head.querySelector('i[data-tooltip]');
    // mimozemšťané: barva mise alien_attack (#d946ef) nebo název mise; cíl je poslední souřadnice v řádku
    const alien = ALIEN_RE.test((ic?.getAttribute('data-tooltip') || '') + ' ' + (head.querySelector('.grid > div:first-child')?.textContent || '')) ||
      /d946ef|217,\s*70,\s*239/i.test(head.querySelector('.grid > div:first-child')?.getAttribute('style') || '');
    if (alien && links.length === 1) links.unshift('');
    if (links.length < 2 || !tm) return null;
    const at = Date.parse(tm.getAttribute('data-target'));
    if (isNaN(at)) return null;
    const back = !!r.querySelector('img[src*="fleet-movement/left"]');
    const post = !!head.querySelector('i.bi-flag-fill') || /^(Základna|Outpost)\b/.test(ic?.getAttribute('data-tooltip') || '');
    const tip = r.querySelector('.fleet-movement-tooltip');
    const ships = tip ? [...tip.querySelectorAll('.ship-icon')].map((s) => {
      const sp = s.parentElement ? s.parentElement.querySelectorAll('span') : [];
      return ((sp[sp.length - 1]?.textContent || '').trim() + ' ' + (sp[1]?.textContent || '').trim()).trim();
    }).filter(Boolean).join(' · ') : '';
    const shipN = {};
    const shipName = {};
    if (tip) tip.querySelectorAll('.ship-icon').forEach((s) => {
      const k = s.classList[1]; // <span class="ship-icon small_cargo w-5 h-5 rounded">
      const sp = s.parentElement ? s.parentElement.querySelectorAll('span') : [];
      const n = parseNum(sp[sp.length - 1]?.textContent || '');
      if (k && n > 0) { shipN[k] = (shipN[k] || 0) + n; shipName[k] = (sp[1]?.textContent || '').trim(); }
    });
    let cargo = 0; // náklad v bublině (u vracející se flotily = co opravdu vzala)
    const cargoRes = { metal: 0, crystal: 0, deuterium: 0 };
    if (tip) tip.querySelectorAll('.resource-icon').forEach((s) => {
      const sp = s.parentElement ? s.parentElement.querySelectorAll('span') : [];
      // těžba asteroidů: text roste během letu, data-yield = celý výnos, který přiveze; jinak zkrácený text („1,9B“)
      const y = Number(s.parentElement?.getAttribute('data-yield'));
      const v = y > 0 ? y : parseAmt(sp[sp.length - 1]?.textContent || '') || 0;
      cargo += v;
      const k = RES.find((r) => s.classList.contains(r)); // <span class="resource-icon metal …">
      if (k) cargoRes[k] += v;
    });
    return {
      shipN,
      shipName,
      cargo,
      cargoRes,
      to: links[1],
      from: links[0],
      id: r.getAttribute('data-fleet-id') || '',
      n: parseNum(r.querySelector('div.tabular-nums[data-tooltip]')?.getAttribute('data-tooltip') || ''), // počet lodí (ne název planety „00“)
      back,
      // stay = flotila na základně stojí; letící tam má ve tlačítku návratu „elapsed“, držící „full“
      ...(post ? { post, stay: !back && r.querySelector('[data-recall-mode]')?.getAttribute('data-recall-mode') === 'full' } : {}),
      atk: !!head.querySelector(ATK_IC),
      alien,
      mission: (ic ? ic.getAttribute('data-tooltip') || '' : '') + (hasAcs(head.querySelector('.grid')?.textContent, [...head.querySelectorAll('[onclick*="createAcsUnion"]')].map((b) => b.textContent)) ? ' ACS' : ''),
      color: ic?.parentElement?.style.color || '',
      ships,
      at,
    };
  };

  // Moje útoky na cíl `c` z lišty flotil (mise Útok; bez sběru trosek a sond). Lišta ukazuje letící flotilu dvakrát (tam i zpět,
  // stejné data-fleet-id), vracející se jen jednou: go = ještě letí na cíl, back = už zasáhly a vrací se (ověřeno 22. 11. 2026).
  const attackStatus = (c) => {
    const go = new Set();
    const all = new Set();
    if (c) fleetRows().filter((f) => f && f.atk && !f.ally && f.to === c).forEach((f) => { const id = f.id || f.at; all.add(id); if (!f.back) go.add(id); });
    return { go: go.size, back: [...all].filter((id) => !go.has(id)).length };
  };
  const flyingAttacks = (c) => attackStatus(c).go;
  const plural = (n, a, b, c) => n + ' ' + (n === 1 ? a : n < 5 ? b : c);
  // Odznak na tlačítku: zelené číslo = letí, modré ↩ = už zasaženo a vrací se. Vrátí popis pro bublinu ('' = nic).
  const flyBadge = (a, c) => {
    const st = attackStatus(c);
    let b = a.querySelector('.cgp-fly');
    a.classList.toggle('cgp-flying', st.go > 0);
    a.classList.toggle('cgp-flown', !st.go && st.back > 0);
    if (!st.go && !st.back) { if (b) b.remove(); return ''; }
    if (!b) { b = el('span', 'cgp-fly'); a.append(b); }
    b.classList.toggle('cgp-fly-back', !st.go);
    b.textContent = st.go ? String(st.go) : '↩' + st.back;
    return [st.go ? 'na cíl letí ' + plural(st.go, 'útok', 'útoky', 'útoků') : '', st.back ? 'už zasáhl' + (st.back === 1 ? ' 1 útok, vrací se' : 'y ' + st.back + ' útoky, vrací se') : ''].filter(Boolean).join(' · ');
  };

  // Piráti: na tlačítku Útok u každého piráta odznak, jestli už na něj letíš nebo se odtud vracíš (jen čtení lišty)
  function pirateFlying() {
    const draw = () => document.querySelectorAll('main a[href*="mission=attack"]').forEach((a) => {
      const u = new URL(a.href, location.href);
      const c = [u.searchParams.get('galaxy'), u.searchParams.get('system'), u.searchParams.get('position')].join(':');
      if (!/^\d+:\d+:\d+$/.test(c)) return;
      a.style.position = 'relative';
      if (!a.dataset.cgpTip) a.dataset.cgpTip = a.getAttribute('data-tooltip') || 'Útok';
      const t = flyBadge(a, c);
      a.setAttribute('data-tooltip', a.dataset.cgpTip + (t ? ' · ' + t : ''));
    });
    onPirateList(draw);
    every(15000, draw); // jen přepočet z lišty na stránce
  }

  // Útoky z lišty flotil na cíl `c` (letící i vracející se)
  // Lišta ukazuje letící flotilu dvakrát (cesta tam i zpět, stejné data-fleet-id): každou flotilu bereme jednou,
  // letící podle cesty tam; „back“ zůstane jen u flotil, které už dopadly a vracejí se.
  const fleetToTarget = (c) => {
    const m = new Map();
    fleetRows().filter((f) => f && f.atk && f.to === c).forEach((f, i) => {
      const k = f.id || 'row' + i;
      const o = m.get(k);
      if (!o || (o.back && !f.back)) m.set(k, f);
    });
    return [...m.values()];
  };
  // Dopad každého mého útoku, dokud letí tam ({ id: dopad }); vracející se řádek už dopad nemá (afterSpy). Den po dopadu pryč.
  const IMP_KEY = 'cgplus:fimp:' + UNI;
  // Útok po špionáži si pamatuje i záznam cíle (hit): až se flotila vrátí domů, z lišty zmizí, ale kořist už je pryč.
  let noted = null;
  // { id: kdy poprvé } = útok, který má v liště jen zpáteční řádek, ač ještě nedopadl. Odvolaný je, až to potvrdí druhé čtení.
  const backOnly = new Map();
  const noteImpacts = () => {
    const rows = fleetRows();
    if (noted === rows && !backOnly.size) return; // stejné čtení lišty už je zapsané (odvolaný útok čeká na druhé čtení)
    noted = rows;
    const o = loadObj(IMP_KEY), db = loadObj(SPYDB_KEY), units = loadObj(UNITS_KEY), now = nowAbs();
    const go = new Set(rows.filter((f) => !f.back).map((f) => f.id));
    let ch = false, hit = false;
    rows.forEach((f) => {
      if (!f.atk || !f.id || (f.back && go.has(f.id))) return; // zpáteční řádek flotily, která teprve letí tam
      if (!f.back && o[f.id] !== f.at) { o[f.id] = f.at; ch = true; }
      const rc = recalled(backOnly, f, o[f.id], now); // vrací se před dopadem = odvolaný útok
      if (rc === 'yes') { o[f.id] = -o[f.id]; ch = true; } else if (rc === 'ask') setTimeout(() => run(noteImpacts), 2500);
      const r = db[f.to], at = o[f.id], old = r && r.hit && r.hit[f.id];
      if (at < 0 && old) { delete r.hit[f.id]; hit = true; }
      if (!r || !(at > srvMs(r.t))) return;
      const cap = f.back && f.cargo > 0 ? f.cargo : fleetCap(f.shipN, units);
      if (!old || old[0] !== at || old[1] !== cap) { r.hit = { ...r.hit, [f.id]: [at, cap] }; hit = true; }
    });
    backOnly.forEach((x, id) => { if (!rows.some((f) => f.id === id)) backOnly.delete(id); });
    Object.keys(o).forEach((k) => { if (!(Math.abs(o[k]) > Date.now() - 86400000)) { delete o[k]; ch = true; } });
    if (ch) saveObj(IMP_KEY, o);
    if (hit) saveObj(SPYDB_KEY, db);
  };
  // Každý útok je vlastní vlna (vlastní boj), i když dopadne 1 s po předchozím; spojí se jen opravdový svaz ACS (do 60 s).
  // Pozor: „ACS“ u každého útoku je jen tlačítko „Vytvořit svaz“ (hasAcs ho vynechá). Útoky 17:05:17, 17:05:22 a 17:06:03
  // na jednom cíli (21. 11. 2026) byly podle bojových zpráv tři boje, každý s vlastní kořistí; hráč potvrdil tři samostatné
  // útoky s dopadem 13m15s / 13m18s / 13m19s (ničivý + dva sběrné).
  const sameWave = (a, b) => /ACS/.test(a.mission) && /ACS/.test(b.mission) && Math.abs(a.at - b.at) <= 60000;
  const waveCount = (list) => {
    let n = 0;
    let prev = null;
    [...list].sort((a, b) => a.at - b.at).forEach((f) => { if (!prev || !sameWave(prev, f)) n++; prev = f; });
    return n;
  };
  // Vlny na cíl `c`: nejdřív dopadlé (vracejí se), pak letící podle dopadu; ACS do 60 s = jedna vlna.
  // cap = kolik vlna vezme nejvýš: u vracející se flotily skutečný náklad, jinak nosnost lodí (null = neznám).
  // spyT = čas špionáže (ms UTC): vracející se útok, který dopadl před ní, se nepočítá (afterSpy).
  const estImpact = () => { const sp = loadObj(SPEED_KEY); const k = fleetK(); const g = galN(); return (f) => backImpact(f, sp, k, g); };
  // pre = { imp, est } připravené jednou pro víc cílů (widget Piráti); volající před tím zavolal noteImpacts
  const sentWaves = (c, units, spyT, pre) => {
    if (!pre) noteImpacts();
    const { imp, est } = pre || { imp: loadObj(IMP_KEY), est: estImpact() }, bar = fleetToTarget(c);
    const all = bar.filter((f) => afterSpy(f, imp, spyT, est));
    const out = homeHits(peekObj(SPYDB_KEY)[c], spyT, new Set(bar.map((f) => f.id)), nowAbs())
      .map(([id, [at, cap]]) => ({ back: true, home: true, at, cap: typeof cap === 'number' ? cap : null, ids: [id], ships: {}, names: {} }));
    const group = (list, back) => {
      let prev = null;
      // vracející se: spojit podle dopadu, svaz se z cíle vrací každý jindy
      const hit = (f) => (back && imp[f.id] > 0 ? { mission: f.mission, at: imp[f.id] } : f);
      list.sort((a, b) => hit(a).at - hit(b).at).forEach((f) => {
        if (!prev || !sameWave(hit(prev), hit(f))) out.push({ back, at: f.at, cap: 0, ids: [], ships: {}, names: {} });
        prev = f;
        const w = out[out.length - 1];
        const cap = back && f.cargo > 0 ? f.cargo : fleetCap(f.shipN, units);
        w.cap = w.cap === null || cap === null ? null : w.cap + cap;
        w.ids.push(f.id);
        for (const [k, n] of Object.entries(f.shipN)) { w.ships[k] = (w.ships[k] || 0) + n; w.names[k] = f.shipName[k]; }
      });
    };
    group(all.filter((f) => f.back), true);
    const hitAt = (w) => (w.home ? w.at : imp[w.ids[0]] || 0);
    out.sort((a, b) => hitAt(a) - hitAt(b));
    group(all.filter((f) => !f.back), false);
    return out;
  };
  const shipsText = (ships, names) => Object.entries(ships).map(([k, n]) => fmt(n) + ' ' + (CARGO_CS[k] || (names && names[k]) || k)).join(' + ') || '?';
  const capText = (w) => (w.cap === null ? '?' : short(w.cap));

  // Flotila: co už na cíl letí a kdy dopadne + kolikátá vlna bude moje
  function fleetTarget() {
    const g = document.getElementById('target-galaxy');
    // pod „Náklad“ ve sloupci Suroviny k převozu (přání uživatele 21. 11. 2026); jinak pod souřadnice
    const col = document.getElementById('cargo-not-available')?.parentElement;
    const host = g && (g.closest('.grid') || document.getElementById('mission-buttons'));
    if (!col && !host) return;
    const box = el('div', 'cgp-tgt');
    box.setAttribute('aria-live', 'polite');
    if (col) col.append(box); else host.after(box);
    let mission = '';
    const draw = () => {
      if (!mission) { try { mission = String(selectedMission || ''); } catch (e) { /* hra proměnnou nemá */ } } // eslint-disable-line no-undef
      const parts = ['target-galaxy', 'target-system', 'target-position'].map((id) => document.getElementById(id)?.value);
      const c = parts.every((x) => /^\d+$/.test(x || '')) ? parts.join(':') : '';
      if (!c) { box.replaceChildren(); return; }
      let nowMs;
      try { nowMs = getServerNow().getTime(); } catch (e) { nowMs = Date.now(); } // eslint-disable-line no-undef
      const rows = fleetRows().filter((f) => f && f.to === c);
      const out = rows.filter((f) => !f.back).sort((a, b) => a.at - b.at);
      const spy = aliSpy(c) || loadObj(SPYDB_KEY)[c];
      const spyOk = !!spy && spy.res > 0 && spy.rate > 0 && spy.rate <= 1 && !isNaN(srvMs(spy.t)); // res 0 = prázdný cíl, vlny nejdou spočítat
      const imp = loadObj(IMP_KEY);
      const backAtk = fleetToTarget(c).filter((f) => f.back && afterSpy(f, imp, spyOk ? srvMs(spy.t) : NaN, estImpact())).length;
      const units = loadObj(UNITS_KEY);
      const sw = sentWaves(c, units, spyOk ? srvMs(spy.t) : NaN);
      const plan = spyOk ? lootWaves(spy.res, spy.rate, {}, sw.length, sw.map((w) => w.cap)) : [];
      const atkM = /attack|acs/i.test(mission);
      const post = !!spy && !!spy.post;
      if (!out.length && !spyOk && !backAtk && !atkM && !post) { box.replaceChildren(); return; } // vlastní planeta apod.: nic neukazovat
      const pi = pirateInfo(c, spy);

      const head = el('div', 'cgp-tgt-h');
      const fly = out.filter((f) => !f.stay).length; // flotila, která základnu drží, už neletí
      head.append(el('b', '', fly ? 'Na [' + c + '] už letí (' + fly + ')' : out.length ? 'Základnu [' + c + '] držíš' : 'Na [' + c + '] teď nic neletí'));
      const sNow = srvNow();
      head.append(spyOk
        ? el('span', 'cgp-mut', 'špionáž ' + (isNaN(sNow) ? '' : 'před ' + fmtDur(Math.max(0, sNow - srvMs(spy.t)) / 3600000) + ' · ') + short(spy.res) + ' · kořist ' + pct(spy.rate))
        : el('span', 'cgp-mut', post || (spy && spy.ali) ? postText(spy, units, meIn(out[0], c), c) : spy && spy.res === 0 ? 'Podle špionáže je cíl prázdný.' : 'Špionáž cíle neznám: pošli sondu a otevři Oznámení → Špionáž.'));
      const kids = [head];
      if (pi && pi.gone) kids.push(el('div', 'cgp-full', GONE_TXT));
      else if (pi) kids.push(el('div', pirCls(pi, sNow) || 'cgp-mut', 'Pirát ' + pirLabel(pi) + ': ' + leftText(pi, sNow) + ' (odlet ' + hms(pi.from) + '–' + hms(pi.to) + ', čas hry)'));

      if (out.length) {
        const t = el('table', 'cgp-wt');
        const hr = el('tr');
        [['Mise', 'l'], ['Lodě', 'l'], ['Unese', ''], ['Dopad', ''], ['Za', '']].forEach(([h, cl]) => hr.append(el('th', cl, h)));
        t.append(hr);
        out.forEach((f) => {
          const wi = f.atk ? sw.findIndex((w) => !w.back && w.ids.includes(f.id)) : -1;
          const tr = el('tr');
          const m = el('td', 'l', f.mission + (wi >= 0 ? ' · vlna ' + (wi + 1) : ''));
          if (f.color) m.style.color = f.color;
          const cap = fleetCap(f.shipN, units);
          const ct = el('td', '', cap === null ? '?' : short(cap));
          const pw = wi >= 0 ? plan[wi] : null;
          if (cap === null) ct.title = 'Nosnost některé lodi neznám: otevři jednou stránku Flotila.';
          else if (pw && pw.over >= 1000) {
            ct.className = 'cgp-soon';
            ct.title = 'Vlna ' + (wi + 1) + ' by vzala ' + short(pw.loot + pw.over) + ', lodě unesou jen ' + short(pw.loot) + '. Zbytek ' + short(pw.over) + ' zůstane dalším vlnám.';
          } else if (pw) ct.title = 'Vezme asi ' + short(pw.loot) + ' (nosnost stačí).';
          tr.append(m, el('td', 'l w', f.ships), ct, el('td', '', hms(f.at)), el('td', '', fmtLeft((f.at - nowMs) / 1000)));
          t.append(tr);
        });
        kids.push(t);
      }
      if (backAtk && !post) kids.push(el('div', 'cgp-soon', spyOk ? 'Útoky, které dopadly po špionáži a vracejí se: ' + backAtk + '. Kořist je menší, plán vln počítá s tím, co vezou.' : 'Útoky, které už dopadly a vracejí se: ' + backAtk + '. Když jsou novější než špionáž, je kořist menší: pošli novou sondu.'));

      const arr = srvMs(document.getElementById('info-arrival')?.textContent || '');
      if (atkM && !post && !isNaN(arr)) {
        const before = sw.filter((w) => w.back || w.at <= arr); // vlny, které dopadnou dřív než moje
        const my = before.length + 1;
        const me = el('div', 'cgp-tgt-me');
        const day = (ms) => Math.floor(ms / 86400000);
        const arrTxt = !isNaN(sNow) && day(arr) !== day(sNow) ? czDateTime(new Date(arr).toISOString().slice(0, 19).replace('T', ' ')) : hms(arr);
        me.append('★ Tvoje flotila dopadne ', el('b', '', arrTxt), ' → ', el('b', '', my + '. vlna'));
        if (spyOk && units.large_cargo > 0) {
          const w = lootWaves(spy.res, spy.rate, { large_cargo: units.large_cargo }, my, before.map((x) => x.cap), SHIP_EXTRA)[my - 1];
          me.append(', kořist ' + short(w.loot) + ' → potřebuješ ' + fmt(w.need.large_cargo) + ' VT.');
          const over = w.loot / spy.rate - spy.res * (1 - spy.rate) ** before.length; // o kolik víc na cíli zbyde, než kdyby lodě stačily
          if (over >= 1000) me.append(el('div', 'cgp-mut', 'Dřívější vlny neunesou ' + short(over) + ': to zůstane na cíli (kořist výš s tím počítá).'));
          const cap = typeof window.getCargoCapacity === 'function' ? Number(window.getCargoCapacity()) : NaN;
          const want = w.loot * (1 + SHIP_EXTRA / 100);
          if (cap > 0 && cap < want) me.append(el('div', 'cgp-miss', 'Vybrané lodě unesou ' + short(cap) + '. Chybí ' + fmt(Math.ceil((want - cap) / units.large_cargo)) + ' VT.'));
          else if (cap >= want) me.append(el('div', 'cgp-ok', 'Náklad stačí (' + short(cap) + ').'));
          const old = (arr - srvMs(spy.t)) / 60000;
          if (old > 30) me.append(el('div', 'cgp-soon', 'Špionáž bude při dopadu stará ' + fmtDur(old / 60) + '. Kořist se mohla změnit.'));
        } else if (!spyOk && !(spy && spy.ali)) {
          me.append(el('div', 'cgp-mut', spy && spy.res === 0 ? 'Cíl byl při špionáži prázdný: není co vzít.' : 'Bez špionáže nevím, kolik lodí poslat.'));
        }
        if (pi && !pi.gone && arr > pi.to) me.append(el('div', 'cgp-miss', 'Pirát zmizí před dopadem (nejpozději ' + hms(pi.to) + '). Útok nenajde cíl.'));
        else if (pi && !pi.gone && arr > pi.from) me.append(el('div', 'cgp-soon', 'Pirát může zmizet před dopadem (nejdřív ' + hms(pi.from) + ').'));
        kids.push(me);
      }
      patch(box, kids);
    };
    if (typeof window.selectMission === 'function') {
      const orig = window.selectMission;
      window.selectMission = function (key) {
        const res = orig.apply(this, arguments);
        mission = String(key || '');
        try { draw(); } catch (e) { console.warn('[CozmoGame Plus]', e); }
        return res;
      };
    }
    ['target-galaxy', 'target-system', 'target-position'].forEach((id) => document.getElementById(id)?.addEventListener('input', draw));
    const ar = document.getElementById('info-arrival');
    if (ar) new MutationObserver(draw).observe(ar, { childList: true, characterData: true, subtree: true });
    draw();
    every(5000, draw); // jen odpočet z dat na stránce, žádný dotaz na server
  }

  // Štítky skrytých panelů útoků vedle sebe: na počítači ve volném místě horní lišty (mezi ikonami a jménem), na telefonu nad surovinami
  let atkBox = null;
  const atkDock = () => {
    if (atkBox) return atkBox;
    atkBox = el('div', 'cgp-atks');
    const bar = document.querySelector('a[href$="/notes"]')?.parentElement.parentElement, wide = matchMedia('(min-width:1024px)');
    const place = () => {
      const under = document.querySelector('.resource-box')?.parentElement || document.getElementById('fleet-bar');
      if (wide.matches && bar?.children.length >= 2 && !bar.closest('main')) bar.lastElementChild.before(atkBox); else if (under) under.before(atkBox);
    };
    place();
    wide.addEventListener('change', () => { atkBox.remove(); place(); });
    return atkBox;
  };

  // Každá stránka, nad surovinami: buňka „Letící útoky“ ve stylu hry (page-hud-cell) s tlačítky + VLNA a ♻ RECYKLÁTORY.
  // Tlačítka jsou odkazy hry (fleet?…&mission=…&ships[…]=N): jen předvyplní formulář, odešle hráč (pravidlo 7).
  function fleetAttacks() {
    const resGrid = document.querySelector('.resource-box')?.parentElement, grid = PAGE === 'fleet' && !isOn('layout') ? document.querySelector('.page-header .page-hud-grid') : null;
    if ((!resGrid && !grid) || document.getElementById('cgp-atk')) return;
    const nowMs = () => { try { return getServerNow().getTime(); } catch (e) { return Date.now(); } }; // eslint-disable-line no-undef
    const home = new Set(planetLinks().map((l) => coordKey(l.textContent)));
    const flying = () => fleetRows().filter((f) => f && f.atk && !f.back && !home.has(f.to) && f.at > nowMs() - 6e4); // bez útoků na mě; minutu po dopadu zmizí
    const pid = (coord) => { const a = planetLinks().find((x) => planetLabel(x).endsWith('[' + coord + ']')); return a ? planetIdOf(a) : ''; };
    const href = (c, mission, ship, n, planet) => {
      const [g, s, p] = c.split(':');
      return '/' + UNI + '/fleet?' + (planet ? 'planet=' + planet + '&' : '') + 'galaxy=' + g + '&system=' + s + '&position=' + p + '&mission=' + mission + (n > 0 ? '&ships%5B' + ship + '%5D=' + n : '');
    };
    // tlačítko: nahoře název, pod ním menším písmem počet lodí (červeně, když jich na planetě tolik nemáš)
    const btn = (text, count, have, url, color, tip) => {
      const a = el('a', 'page-callsign page-callsign-compact cgp-atk-b');
      const miss = count > 0 && have >= 0 && count > have;
      a.append(el('span', '', text), el('small', miss ? 'cgp-atk-miss' : '', count > 0 ? fmt(count) + (miss ? ' · máš ' + fmt(have) : '') : '—'));
      a.href = url;
      a.style.setProperty('--page-accent', color);
      a.title = tip;
      return a;
    };
    const cell = el('div', 'page-hud-cell cgp-atk');
    cell.id = 'cgp-atk';
    cell.style.setProperty('--cell-accent', '#f85149');
    const chip = el('button', 'cgp-atk-chip');
    chip.type = 'button';
    chip.title = 'Ukázat Letící útoky';
    let view = panelView('atk'), timers = [], allAts = [], sig = null; // null: první tick kreslí vždy, i bez útoků
    const set = (o) => { view = { ...view, ...o }; saveLayout('atk', view); draw(); tick(); (view.collapsed ? chip : cell.querySelector('.cgp-atk-tg')).focus(); };
    chip.addEventListener('click', () => set({ collapsed: false }));
    const draw = () => {
    const groups = new Map();
    flying().forEach((f) => { if (!groups.has(f.to)) groups.set(f.to, []); groups.get(f.to).push(f); });
    allAts = [...groups.values()].map((l) => l.map((f) => f.at));
    timers = [];
    cell.hidden = view.collapsed || !groups.size;
    chip.hidden = !view.collapsed || !groups.size;
    cell.classList.toggle('cgp-atk-min', view.compact);
    if (cell.hidden) { cell.replaceChildren(); return; } // skrytý panel nic nepočítá
    const lbl = el('div', 'page-hud-label cgp-atk-h', 'Letící útoky (' + groups.size + ')');
    lbl.append(panelTgl(view.compact ? 'větší' : 'menší', view.compact ? 'Ukázat podrobnosti a tlačítka' : 'Zmenšit na jeden řádek', () => set({ compact: !view.compact })), panelTgl('▴ skrýt', 'Skrýt na všech stránkách, zůstane jen štítek', () => set({ collapsed: true })));
    const focus = cell.contains(document.activeElement) ? document.activeElement.href : '';
    cell.replaceChildren(lbl);
    const units = loadObj(UNITS_KEY);
    const spyDb = loadObj(SPYDB_KEY);
    const sNow = srvNow();
    const cl = el('div', 'cgp-atk-cl'); // kompaktní řádek: čip „souřadnice odpočet“ za každý cíl
    cell.append(cl);
    [...groups.entries()].sort((a, b) => a[1][0].at - b[1][0].at).forEach(([c, list]) => {
      list.sort((a, b) => a.at - b.at);
      const first = list[0];
      const last = list[list.length - 1];
      const spy = aliSpy(c) || spyDb[c], ali = !!spy && !!spy.ali;
      const spyOk = !!spy && spy.res > 0 && spy.rate > 0 && spy.rate <= 1;
      const planet = pid(first.from);
      const row = el('div', 'cgp-atk-r');
      const info = el('div', 'cgp-atk-i');
      const head = el('div');
      head.append(el('span', 'cgp-atk-m', '⌖ ' + (list.some((f) => /ACS/.test(f.mission)) ? 'ACS' : first.post ? 'Základna' : 'Útok')), ' ', el('b', '', '[' + c + ']'), ' · dopad ' + hms(first.at) + ' ');
      const left = el('span', 'cgp-mut');
      timers.push([left, first.at]);
      head.append(left);
      const cc = el('span', 'cgp-atk-c', '[' + c + '] ');
      const ct = el('span', 'cgp-mut');
      timers.push([ct, first.at]);
      cc.append(ct);
      cl.append(cc);
      const ships = list.reduce((s, f) => s + (f.n > 0 ? f.n : 0), 0);
      head.append(' · ' + (ships > 0 ? short(ships) + ' lodí' : first.ships));
      const wn = waveCount(list);
      if (wn > 1) head.append(' · ' + wn + ' vln, poslední ' + hms(last.at));
      else if (list.length > 1) head.append(' · ACS ' + list.length + ' flotil');
      info.append(head);
      const sub = [];
      const swc = sentWaves(c, units, spyOk ? srvMs(spy.t) : NaN);
      const wave = swc.length + 1;
      let need = {};
      if (spyOk && CARGO_SHIPS.every((k) => units[k] > 0)) {
        const plan = lootWaves(spy.res, spy.rate, { small_cargo: units.small_cargo, large_cargo: units.large_cargo, pathfinder: units.pathfinder }, wave, swc.map((w) => w.cap), SHIP_EXTRA);
        const w = plan[wave - 1];
        need = w.need;
        sub.push('vlna ' + wave + ': kořist ' + short(w.loot));
        plan.forEach((p, i) => { if (p.sent && p.over >= 1000) sub.push('vlna ' + (i + 1) + ' unese ' + capText(swc[i]) + ', zbyde ' + short(p.over)); });
      } else sub.push(first.post ? (spy && spy.post ? postText(spy, units, meIn(first, c), c) : 'základna nemá kořist, trosky neznám (chybí špionáž)') : ali ? postText(spy, units, meIn(first, c), c) : spy && spy.res === 0 ? 'podle špionáže je cíl prázdný' : spyOk ? 'nosnost lodí neznám' : 'bez špionáže');
      const pi = pirateInfo(c, spy);
      if (pi) sub.push('pirát ' + leftText(pi, sNow));
      // trosky: ty ze zprávy + odhad z flotily piráta × 70 %; u hráče jen trosky ze zprávy
      const recD = spyOk || ali || (spy && spy.post) ? debrisRec(spy, units, SHIP_EXTRA, meIn(first, c), debRate(c).full) : { n: 0 };
      const rec = recD.n;
      const btns = el('div', 'cgp-atk-bs');
      // počet lodí neznám ani u jednoho tlačítka: všechno na jeden řádek a místo velkých tlačítek jen odkazy
      if (!rec && !CARGO_SHIPS.some((k) => need[k] > 0)) {
        btns.append(el('span', 'cgp-mut', sub.join(' · ')));
        const link = (text, url, tip) => { const a = el('a', 'cgp-atk-s', text); a.href = url; a.title = tip; return a; };
        if (!first.post) btns.append(link('+ další vlna', href(c, 'attack', '', 0, planet), 'Otevře Útok na [' + c + '], počet lodí doplníš sám. Po špionáži tu bude spočítaný. Odešleš sám.'));
        btns.append(link('♻ sběr', href(c, 'harvest', '', 0, planet), 'Otevře Sběr trosek na [' + c + '], počet recyklátorů doplníš sám. Odešleš sám.'));
        row.append(info, btns);
        cell.append(row);
        return;
      }
      info.append(el('div', 'cgp-mut sm', sub.join(' · ')));
      const stock = loadObj(SHIPS_KEY)[planet];
      const have = (k) => (okShips(stock) && typeof stock.n[k] === 'number' ? stock.n[k] : -1);
      btns.append(
        ...(first.post || ali ? [] : CARGO_SHIPS).map((k) => btn('+ ' + CARGO_CS[k], need[k] || 0, have(k), href(c, 'attack', k, need[k] || 0, planet), '#58a6ff', 'Otevře Útok na [' + c + ']' + (need[k] ? ' s ' + fmt(need[k]) + ' ' + CARGO_CS[k] + ' pro vlnu ' + wave : ' (počet lodí doplníš sám)') + '. Odešleš sám.')),
        btn('♻ Recykl.', rec, have('recycler'), href(c, 'harvest', 'recycler', rec, planet), '#a371f7', 'Otevře Sběr trosek na [' + c + ']' + (rec ? ' s ' + fmt(rec) + ' recyklátory. Odhad: trosky ze zprávy + flotila pirátů × 70 %. ' + (recD.sure ? 'Tvoje ztráty jsou započítané podle výpočtu boje.' : 'Tvoje zničené lodě trosky ještě zvýší.' + (loadObj(TECH_KEY).weapons > 0 ? '' : ' Otevři jednou Simulátor, doplněk si zapíše tvoje technologie a ztráty započítá.')) : ' (počet doplníš sám, trosky zatím neznám).') + ' Odešleš sám.'),
      );
      row.append(info, btns);
      cell.append(row);
    });
    if (focus) [...cell.querySelectorAll('a')].find((a) => a.href === focus)?.focus();
    };
    if (grid) grid.after(cell); else resGrid.before(cell);
    atkDock().prepend(chip); // vždy před Sledovanými, i pro Tab
    onStored(LAYOUT_KEY, () => { view = panelView('atk'); draw(); tick(); });
    const tick = () => {
      const now = nowMs(), s = flying().map((f) => f.id + '@' + f.at).join();
      if (s !== sig) { sig = s; draw(); } // nový útok, dopad nebo odvolání
      timers.forEach(([node, at]) => { node.textContent = at > now ? 'za ' + fmtLeft((at - now) / 1000) : 'dopadlo'; });
      if (!chip.hidden) { const cs = atkChipState(allAts, now); put(chip, 'textContent', '⚔ Letící útoky ' + cs.n + ' · ' + (cs.n ? fmtLeft((cs.at - now) / 1000) : 'dopadlo')); }
    };
    tick();
    every(1000, tick); // jen odpočet z dat na stránce
  }

  // ---------- N15: odpočet další vlny u tlačítka Odeslat (1.12.0) ----------
  // Jen ukazuje čas a pípne. Na „Odeslat flotilu“ klikne vždy hráč (pravidlo 7): doplněk tlačítko nikdy nestiskne
  // a nic neposílá na server. Odstup si pamatuje pro každý druh vlny, protože se stránka po odeslání obnoví.
  const WT_KEY = 'cgplus:wtgap:' + UNI;
  const WT_CS = { ni: 'ničivá', sb: 'sběrná', re: 'recyklátory' };
  const wtShips = (shipN, kind, n) => {
    if (kind === 'sb') return shipsText(shipN);
    if (kind === 're') return fmt(shipN.recycler || 0) + ' recykl.';
    const sum = n || Object.values(shipN).reduce((s, x) => s + x, 0);
    return short(sum) + ' lodí';
  };
  function waveTimer() {
    const send = document.getElementById('btn-send');
    const foot = send && send.parentElement;
    const on = { axis: isOn('wt_axis'), table: isOn('wt_table'), ctl: isOn('wt_ctl'), btn: isOn('wt_btn'), beep: isOn('wt_beep') };
    if (!foot || !Object.values(on).some(Boolean)) return;
    const saved = loadObj(WT_KEY);
    let gap = 3, exact = null, ctx = null, lastSec = null, muted = saved.mute === true, ac = null, arrNow = NaN;
    const keep = (k, v) => { saved[k] = v; saveObj(WT_KEY, { ...loadObj(WT_KEY), [k]: v }); }; // druhá otevřená Flotila mohla mezitím uložit svoje
    const save = () => { if (ctx) keep(ctx, gap); };

    const box = el('div', 'cgp-wt');
    box.hidden = true;
    box.setAttribute('aria-label', 'Odpočet další vlny');
    const track = el('div', 'cgp-wt-track');
    const tab = el('table', 'cgp-wt-tab');
    const thead = el('thead');
    const thr = el('tr');
    ['Vlna', 'Druh', 'Lodě', 'Dopad'].forEach((t) => thr.append(el('th', '', t)));
    thead.append(thr);
    const tbody = el('tbody');
    tab.append(thead, tbody);
    const ctl = el('div', 'cgp-wt-ctl');
    const rule = el('span', 'cgp-wt-rule');
    const l2 = el('span', 'cgp-wt-l2');
    const man = el('input', 'cgp-wt-man');
    const chips = [-3, -2, -1, 0, 1, 2, 3].map((v) => {
      const b = el('button', '', v === 0 ? 'Přesně' : (v > 0 ? '+' : '−') + Math.abs(v));
      b.type = 'button';
      b.title = v === 0 ? 'Dopad ve stejné sekundě jako vlna' : Math.abs(v) + ' s ' + (v > 0 ? 'po vlně' : 'před vlnou');
      b.addEventListener('click', () => { gap = v; exact = null; man.value = ''; man.className = 'cgp-wt-man'; save(); tick(); });
      b.dataset.v = String(v);
      return b;
    });
    man.placeholder = 'ručně';
    man.title = 'Sekundy (např. −5 nebo 7) nebo přesný čas dopadu (např. 20:23:30)';
    man.setAttribute('aria-label', 'Odstup ručně: sekundy nebo čas dopadu');
    man.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.preventDefault(); }); // Enter nesmí odeslat formulář
    man.addEventListener('input', () => {
      const v = man.value.trim().replace('−', '-');
      const tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v);
      const sm = /^([+-]?)(\d{1,3})$/.exec(v);
      if (!v) { man.className = 'cgp-wt-man'; exact = null; if (gap < -3 || gap > 3) { gap = 3; save(); } tick(); return; }
      if ((!tm && !sm) || (tm && (+tm[1] > 23 || +tm[2] > 59 || +(tm[3] || 0) > 59))) { man.className = 'cgp-wt-man err'; return; }
      man.className = 'cgp-wt-man on';
      if (sm) { gap = sm[1] === '-' ? -Number(sm[2]) : Number(sm[2]); exact = null; save(); } else {
        // čas hry je UTC (viz hms); den vezmeme z dopadu „teď“, čas dřív o víc než 12 h = zítra
        const base = isNaN(arrNow) ? Date.now() : arrNow;
        const d = new Date(base);
        let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +tm[1], +tm[2], +(tm[3] || 0));
        if (t < base - 12 * 3600000) t += 86400000;
        exact = t;
      }
      tick();
    });
    const bell = el('button', muted ? 'mute' : '', '🔔');
    bell.type = 'button';
    bell.title = 'Pípání 3-2-1 a „teď“ (zapnout / vypnout)';
    bell.setAttribute('aria-pressed', String(!muted));
    bell.addEventListener('click', () => { muted = !muted; keep('mute', muted); bell.classList.toggle('mute', muted); bell.setAttribute('aria-pressed', String(!muted)); });
    ctl.append(rule, ...(on.ctl ? [...chips, man] : []), ...(on.beep ? [bell] : []), l2);
    box.append(...[on.axis && track, on.table && tab, ctl].filter(Boolean));
    foot.before(box);

    const fill = el('span', 'cgp-wt-fill');
    const tSpan = el('span', 'cgp-wt-t');
    let btnWas = '';
    const btnState = (st, text, pct) => {
      if (!on.btn || (!st && !btnWas)) return; // v klidu nezapisovat (běží 5× za sekundu)
      btnWas = st;
      send.classList.remove('cgp-wt-wait', 'cgp-wt-ready', 'cgp-wt-now', 'cgp-wt-late');
      if (!st) { send.classList.remove('cgp-wt-on'); fill.remove(); tSpan.remove(); return; }
      send.classList.add('cgp-wt-on', 'cgp-wt-' + st);
      if (fill.parentNode !== send) send.prepend(fill);
      if (tSpan.parentNode !== send) send.append(tSpan);
      tSpan.textContent = text;
      fill.style.width = pct + '%';
    };
    const beep = (f, ms) => {
      try {
        ac = ac || new AudioContext();
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.frequency.value = f;
        g.gain.value = 0.06;
        o.connect(g).connect(ac.destination);
        o.start();
        o.stop(ac.currentTime + ms / 1000);
      } catch (e) { /* prohlížeč bez zvuku */ }
    };
    // Lety na cíl `c` z lišty flotil: útoky a Sběr trosek, každá flotila jednou, jen ty, které ještě nedopadly
    const flightsTo = (c) => {
      const m = new Map();
      fleetRows()
        .filter((f) => f && f.to === c && (f.atk || /sběr trosek|harvest/i.test(f.mission)))
        .forEach((f, i) => { const k = f.id || 'r' + i; const o = m.get(k); if (!o || (o.back && !f.back)) m.set(k, f); });
      return [...m.values()].filter((f) => !f.back).map((f) => {
        const kind = f.atk ? waveKind(f.shipN, 'attack') : 're';
        return { kind, at: f.at, ships: wtShips(f.shipN, kind, f.n) };
      });
    };
    const rel = (arr, ref, n) => {
      const d = (arr - ref) / 1000;
      return Math.abs(d).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' s ' + (d >= 0 ? 'po vlně ' : 'před vlnou ') + n;
    };

    function tick() {
      let mission = '';
      try { mission = String(selectedMission || ''); } catch (e) { /* hra proměnnou nemá */ } // eslint-disable-line no-undef
      const parts = ['target-galaxy', 'target-system', 'target-position'].map((id) => document.getElementById(id)?.value);
      const c = parts.every((x) => /^\d+$/.test(x || '')) ? parts.join(':') : '';
      const ships = {};
      document.querySelectorAll('input[id^="ship-"]').forEach((i) => { const n = parseNum(i.value) || 0; if (n > 0) ships[i.id.slice(5)] = n; });
      // offsetParent nutí prohlížeč přepočítat stránku, proto až nakonec (běží 5× za sekundu)
      const fly = c && /attack|acs|harvest|outpost/i.test(mission) && Object.keys(ships).length && send.offsetParent !== null ? flightsTo(c) : [];
      let nowMs;
      try { nowMs = getServerNow().getTime(); } catch (e) { nowMs = Date.now(); } // eslint-disable-line no-undef
      const ft = document.getElementById('info-flight-time')?.textContent || '', fsec = /\ds\s*$/.test(ft) ? parseClock(ft) : 0; // bez vteřin by dopad vyšel až o minutu vedle
      const arr = fsec > 0 ? nowMs + fsec * 1000 : srvMs(document.getElementById('info-arrival')?.textContent || '');
      arrNow = arr;
      const kind = waveKind(ships, mission);
      if (!fly.length || isNaN(arr)) { put(box, 'hidden', true); btnState(null); lastSec = null; return; }
      const cx = kind + (kind === 'ni' && fly.some((w) => w.kind === 'sb') ? '-pred' : '');
      if (cx !== ctx) {
        ctx = cx;
        gap = typeof saved[cx] === 'number' && Math.abs(saved[cx]) <= 999 ? saved[cx] : waveDefGap(kind, fly); // meze ručního pole; nesmysl ze zálohy by zasekl osu
        const own = gap < -3 || gap > 3; // ručně uložený odstup ukaž v poli „ručně“
        if (exact === null) { man.value = own ? String(gap) : ''; man.className = 'cgp-wt-man' + (own ? ' on' : ''); }
      }
      const aim = waveAim(kind, fly, gap, exact);
      if (!aim) { put(box, 'hidden', true); btnState(null); lastSec = null; return; }
      box.hidden = false;
      const [w0, w1] = waveWindow(aim);
      const inWin = arr >= w0 && arr < w1;
      const late = arr >= w1;
      const left = (w0 - arr) / 1000;
      const sec = Math.ceil(left);
      if (on.beep && !muted && sec !== lastSec) {
        if (sec >= 1 && sec <= 3) beep(660, 80);
        else if (sec === 0 && inWin) beep(990, 220);
      }
      lastSec = sec;

      const how = aim.why === 'exact' ? 'přesně v ' + hms(aim.at) : gap === 0 ? 've stejné sekundě jako vlna ' + aim.n : Math.abs(gap) + ' s ' + (gap > 0 ? 'po vlně ' : 'před vlnou ') + aim.n;
      const why = { 'first-sb': ' (první sběrná)', 'last-atk': ' (poslední útok)', last: ' (poslední vlna)', exact: '' }[aim.why];
      const r = el('span');
      r.append(WT_CS[kind][0].toUpperCase() + WT_CS[kind].slice(1) + ': dopad ', el('b', '', how), why + (aim.why === 'exact' ? '' : ' · ' + hms(aim.at)));
      patch(rule, [...r.childNodes]);
      put(l2, 'textContent', 'Kdybys odeslal teď: dopad ' + rel(arr, aim.ref.at, aim.n) + '.');
      chips.forEach((b) => b.setAttribute('aria-pressed', String(exact === null && Number(b.dataset.v) === gap && !man.value)));

      const sorted = [...fly].sort((a, b) => a.at - b.at);
      if (on.axis) {
        // osa jen kolem cíle (vlny do 20 s od něj + referenční vlna), aby šlo trefit sekundu
        const near = sorted.filter((w) => Math.abs(w.at - aim.at) <= 20000).map((w) => w.at);
        const lo = Math.min(aim.at, aim.ref.at, ...near) - 4000;
        const hi = Math.max(aim.at, aim.ref.at, ...near) + 6000;
        const X = (t) => ((t - lo) / (hi - lo) * 100) + '%';
        const step = hi - lo > 120000 ? 30000 : hi - lo > 40000 ? 10000 : 2000;
        const ax = el('div', 'cgp-wt-axis');
        for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) { const s = el('span', 'cgp-wt-tick', hms(t).slice(3)); s.style.left = X(t); ax.append(s); }
        const z = el('div', 'cgp-wt-zone');
        z.style.left = X(w0);
        z.style.width = 'calc(' + X(w1) + ' - ' + X(w0) + ')';
        z.append(el('i', '', aim.why === 'exact' ? hms(aim.at).slice(3) : gap === 0 ? 'přesně' : (gap > 0 ? '+' : '−') + Math.abs(gap) + ' s'));
        const kids = [ax, z];
        sorted.forEach((w, i) => {
          if (w.at < lo || w.at > hi) return;
          const d = el('div', 'cgp-wt-wv ' + w.kind + (i % 2 ? ' lo' : '') + ((w.at - lo) / (hi - lo) > 0.8 ? ' r' : ''));
          d.style.left = X(w.at);
          d.append(el('b', '', (i + 1) + ' ' + WT_CS[w.kind]), el('small', '', w.ships));
          kids.push(d);
        });
        if (arr < lo) kids.push(el('span', 'cgp-wt-edge', '◀ ty: dopad ' + hms(arr) + ', ještě ' + Math.ceil((lo - arr) / 1000) + ' s mimo osu'));
        else if (arr <= hi) {
          const me = el('div', 'cgp-wt-me' + (inWin ? ' in' : late ? ' late' : '') + ((arr - lo) / (hi - lo) > 0.8 ? ' r' : ''));
          me.style.left = X(arr);
          me.append(el('b', '', '★ ty ' + hms(arr)));
          kids.push(me);
        } else kids.push(el('span', 'cgp-wt-edge r', 'ty: dopad ' + hms(arr) + ', za koncem osy ▶'));
        patch(track, kids);
      }
      if (on.table) {
        const rows = [...sorted.map((w, i) => ({ ...w, n: i + 1 })), { kind, at: arr, ships: wtShips(ships, kind), me: true }].sort((a, b) => a.at - b.at);
        patch(tbody, rows.map((w) => {
          const tr = el('tr', w.me ? 'me' + (inWin ? ' in' : '') : '');
          const td = el('td');
          td.append(el('span', 'cgp-wt-k ' + w.kind, WT_CS[w.kind]));
          tr.append(el('td', '', w.me ? '★ ty (kdybys odeslal teď)' : w.n + '.'), td, el('td', '', w.ships), el('td', '', hms(w.at)));
          return tr;
        }));
      }
      const pct = !inWin && !late && left <= 3 ? Math.round((3 - left) / 3 * 100) : 0;
      btnState(inWin ? 'now' : late ? 'late' : left <= 3 ? 'ready' : 'wait',
        inWin ? '· teď' : late ? '· pozdě o ' + Math.max(1, Math.ceil((arr - w1) / 1000)) + ' s' : '· za ' + sec + ' s', pct);
    }
    tick();
    setInterval(tick, 200); // jen hodiny a data na stránce, žádný dotaz na server
  }

  // ---------- N16: Simulátor – 🧮 Spočítat a výběr lodi (1.16.0) ----------
  // Jedna lišta nad oběma panely: 🧮 Spočítat + výběr lodí a cíle, vedle toho tlačítka hry (Simulovat, Odeslat útok, Sběr trosek).
  // Výpočet boje i paliva běží jen v prohlížeči (cgBest, cgFuel); vyplnění je jako tlačítko hry „Z planety“.
  // Simulaci (dotaz na server) spouští vždy hráč tlačítkem hry; doplněk jen přečte výsledek, který hra vykreslí (pravidlo 7).
  const FUEL_KEY = 'cgplus:fuelf:' + UNI;
  const fuelF = () => { const f = Number(loadObj(FUEL_KEY).f); return f > 0.2 && f < 1.5 ? f : CG_FUEL_F; }; // hodnota i ze zálohy, mimo rozsah = výchozí
  const SPEED_KEY = 'cgplus:speed:' + UNI;
  const FLEETK_KEY = 'cgplus:fleetk:' + UNI;
  const fleetK = () => { const k = Number(loadObj(FLEETK_KEY).k); return k > 0.5 && k < 50 ? k : FLEET_K[UNI] || 5; }; // stejné meze jako learnK
  const galN = () => Number((document.getElementById('target-galaxy') || document.getElementById('galaxy-input'))?.max) || CG_GAL[UNI] || 0;
  // Rychlosti lodí z bublin karet na stránce Flotila („Rychlost 16.150“); jinde poslední uložené.
  const shipSpeeds = () => {
    const out = {};
    document.querySelectorAll('.fleet-ship-card[data-ship-type]').forEach((cd) => {
      const tpl = document.createElement('template'); // inertní: nic se nespustí ani nenačte
      tpl.innerHTML = cd.getAttribute('data-tooltip-rich') || '';
      const v = parseNum((/Rychlost\s*([\d.,\s]+)/.exec(tpl.content.textContent || '') || [])[1] || '');
      if (v > 0) out[cd.dataset.shipType] = v;
    });
    if (Object.keys(out).length) saveObj(SPEED_KEY, { ...loadObj(SPEED_KEY), ...out, t: Date.now() });
    return Object.keys(out).length ? out : loadObj(SPEED_KEY);
  };
  function simButtons() {
    if (typeof window.loadFromPlanetForSlot !== 'function' || typeof window.renderResults !== 'function') return;
    try { // tvoje technologie, které si hra píše do stránky pro tlačítko „Z planety“
      saveObj(TECH_KEY, { ...PLAYER_TECH, commanders: PLAYER_COMMANDERS, ship_research: PLAYER_SHIP_RESEARCH }); // eslint-disable-line no-undef
      saveWar([[activePlanet().id, (k) => PLANET_SHIPS[k]]]); // eslint-disable-line no-undef
    } catch (e) { /* hra proměnné nemá: trosky zůstanou „aspoň“ */ }
    const SURE_KEY = 'cgplus:simsure:' + UNI; // { off: true } = jistá výhra vypnutá (výchozí zapnutá)
    const PICK_KEY = 'cgplus:simpick:' + UNI; // { ship, mode } = poslední volba u 🧮 Spočítat
    const fit = () => cgFitK(loadObj(CAL_KEY).list);
    const OFF = { a: 'cgplus:simoff:' + UNI, d: 'cgplus:simoffd:' + UNI }; // jednotky, které výpočet nemá brát ({ typ: true })
    const isOff = (side, t) => !!loadObj(OFF[side])[t];
    const accText = () => {
      const f = fit();
      return 'Každou tvou simulaci porovnám s výpočtem. ' + (f.n ? 'Teď: ' + f.n + (f.n < 5 ? ' simulace' : ' simulací') + (f.n < 5 ? '. Na odhad přesnosti je to málo.' : ', odchylka na nich asi ±' + f.err + ' %.') : 'Teď: zatím žádná simulace.');
    };
    const num = (x) => (x < 1e6 ? fmt(Math.round(x)) : short(x));
    const fleetText = (f) => Object.entries(f).filter(([, n]) => n > 0).map(([t, n]) => fmt(n) + '× ' + CG_U[t][8]).join(', ');
    const shipsOf = (slot) => { const o = {}; slot.querySelectorAll('[data-ship]').forEach((x) => { const n = parseNum(x.value) || 0; if (n > 0) o[x.dataset.ship] = n; }); return o; };
    const setFleet = (slot, fleet) => {
      slot.querySelectorAll('[data-ship]').forEach((x) => { const n = fleet[x.dataset.ship] || 0; x.value = typeof window.fmtGroupedInt === 'function' ? window.fmtGroupedInt(n) : String(n); });
      if (typeof window.refreshSpyApi === 'function') window.refreshSpyApi(slot);
    };
    const coordsOf = (text) => { const m = /(\d+):(\d+):(\d+)/.exec(text || ''); return m && +m[1] ? [+m[1], +m[2], +m[3]] : null; };
    // souřadnice obránce z jeho API klíče (coords;g:s:p); null = neznám
    const target = () => {
      const ds = document.querySelector('[data-def-slot]');
      const api = ds && [...ds.querySelectorAll('input')].find((x) => /^coords;/.test(x.value));
      return coordsOf(api && api.value) || (ds && coordsOf([ds.dataset.targetGalaxy, ds.dataset.targetSystem, ds.dataset.targetPosition].join(':'))) || null;
    };
    // vzdálenost z tvojí aktivní planety; null = neznám
    const distance = () => {
      const from = coordsOf(activePlanet().label), to = target();
      return from && to ? cgDist(from, to, galN()) : null;
    };
    const LEVELS = '[data-field],[data-ship-research],[data-commander],[data-recycler-commander]'; // výzkumy a velitelé ve formuláři hry
    let ui = null; // ovládání v liště: { sel, mode, deb, sure, out }
    // počet recyklátorů pro tlačítko hry „Sběr trosek“ (hra ho jinak zná až po simulaci); nic neposílá
    const recHere = () => { try { return Number(PLANET_SHIPS.recycler) || 0; } catch (e) { return Infinity; } }; // hra proměnnou nemá: počet na planetě neznám // eslint-disable-line no-undef
    // ui.rec = kolik je potřeba (řídí ⏱), tlačítko Sběr trosek dostane nejvýš to, co na planetě je
    const setRecyclers = (n) => { ui.rec = n; try { lastAttackerRecyclers = Math.min(n, recHere()); } catch (e) { /* hra proměnnou nemá: počet zůstane jen v textu */ } }; // eslint-disable-line no-undef
    const compute = () => {
      // svaz ACS: počítá se útočník, kterého máš právě otevřeného (ostatní hra skrývá)
      const slots = [...document.querySelectorAll('[data-atk-slot]')], slot = slots.find((x) => !x.classList.contains('hidden')) || slots[0];
      if (!slot) return;
      const { out } = ui, want = ui.sel.value;
      setRecyclers(0); // starý počet k nové flotile nepatří
      let warn = ''; // odškrtnutý obránce zůstává odškrtnutý i pro další cíl: výsledek to musí říct
      const say = (html) => { out.replaceChildren(); const d = el('div', 'cgp-sim-ans'); d.innerHTML = warn + (slots.length > 1 ? '<b>Útočník ' + (slots.indexOf(slot) + 1) + ':</b> ' : '') + html; out.append(d); };
      if (typeof window.collectInput !== 'function') return;
      const before = window.collectInput();
      // svaz ACS: každý slot je jeden hráč. První útočník jsi ty, flotily ostatních se nemění.
      const me = slots.indexOf(slot), units = (...l) => shipsAdd(l.map((o) => Object.fromEntries(Object.entries(o || {}).map(([t, n]) => [t, Number(n) || 0]))));
      const defs = before.defenders ? before.defenders.map((p) => ({ fleet: units(p.fleet, p.defense), tech: p.tech || {} })) : [{ fleet: units(before.defenderFleet, before.defenderDefense), tech: before.defenderTech || {} }];
      const allies = (before.attackers || []).filter((p, i) => i !== me).map((p) => ({ fleet: units(p.fleet), tech: p.tech || {} })).filter((p) => Object.values(p.fleet).some((n) => n > 0));
      const def = units(...defs.map((p) => p.fleet)), was = shipsOf(slot);
      if (!Object.keys(def).length) { say('Nejdřív vyplň obránce: vlož API klíč ze špionáže a klikni <b>Načíst</b>.'); return; }
      const left = Object.keys(def).filter((t) => isOff('d', t));
      left.forEach((t) => { delete def[t]; defs.forEach((p) => { delete p.fleet[t]; }); });
      if (left.length) warn = '<b class="text-accent-red">⚠ Bez těchto jednotek obránce (máš je odškrtnuté): ' + left.map((t) => (CG_U[t] ? CG_U[t][8] : 'neznámá jednotka')).join(', ') + '.</b><br>';
      const alien = Object.keys(def).filter((t) => !CG_U[t]);
      if (alien.length) warn += '<b class="text-accent-red">⚠ Obránce má jednotky, které výpočet nezná. Výsledek ber jako odhad.</b><br>';
      if (!Object.keys(def).length) { say('U obránce máš odškrtnuté všechny jednotky.'); return; }
      if (me > 0 && !Object.keys(was).length) { say('U spojence nejdřív vyplň, kolik lodí má. Spočítám, kolik jich stačí poslat.'); return; }
      let edited = false;
      if (me <= 0) { // dostupné lodě a výzkumy přihlášeného hráče jako „Z planety“; spojenec má svoje
        const mine = [...slot.querySelectorAll(LEVELS)].filter((x) => x.value !== '' && x.value === x.cgpTyped); // co hráč přepsal ručně, platí
        window.loadFromPlanetForSlot(slot, 'attacker');
        mine.forEach((x) => { if (x.value !== x.cgpTyped) { edited = true; x.value = x.cgpTyped; } });
      }
      const avail = shipsOf(slot);
      SIM_COMBAT.forEach((t) => { if (isOff('a', t)) delete avail[t]; });
      const now = window.collectInput(), techA = (now.attackers ? (now.attackers[me] || {}).tech : now.attackerTech) || {};
      if (edited) warn += '<span class="text-accent-yellow">Počítám s výzkumy, které máš ručně změněné. Svoje skutečné vrátíš tlačítkem Z planety.</span><br>';
      // moje úroveň 0 je skutečná (začátečník), u spojence jde nejspíš o nevyplněné pole
      if ([...(me > 0 ? [techA] : []), ...allies.map((p) => p.tech)].some((t) => !(Number(t.weapons) > 0))) warn += '<b class="text-accent-red">⚠ Některý spojenec má Technologii zbraní 0. Vyplň jeho technologie, jinak výsledek nesedí.</b><br>';
      if ([techA, ...allies.map((p) => p.tech), ...defs.map((p) => p.tech)].some((t) => t.smart_targeting)) warn += '<b class="text-accent-red">⚠ Chytré zaměřování výpočet neumí. Výsledek ověř tlačítkem Simulovat.</b><br>';
      const dist = me > 0 ? null : distance(); // odkud letí spojenec, nevím
      const f = fuelF(), fNote = loadObj(FUEL_KEY).f ? '' : ' (odhad, zpřesní se výběrem lodí a cíle ve Flotile)'; // výchozí úspora paliva nemusí odpovídat výzkumům hráče
      const speeds = loadObj(SPEED_KEY);
      const fuelOf = (fleet) => (dist ? cgFuel(fleet, dist, f, 100, speeds) : 0);
      const mode = ui.mode.value;
      const fuelMsu = (fleet) => msu({ deuterium: fuelOf(fleet) });
      const sure = ui.sure.checked;
      const plans = cgBest(avail, defs, techA, {}, fit().k, fuelMsu, mode, sure, allies);
      const single = plans.find((x) => x.type !== 'all');
      const p = want === 'best' ? (plans.length ? cgMix(avail, defs, techA, {}, fit().k, fuelMsu, mode, plans.map((x) => x.fleet), sure, allies) || plans[0] : null) : want === 'one' ? single : plans.find((x) => x.type === want);
      const how = sure ? ' jistě (i s o 20 % slabší palbou)' : '';
      if (!p) {
        setFleet(slot, was);
        const name = CG_U[want] ? CG_U[want][8] : '';
        say(want === 'best' ? 'Podle výpočtu nevyhraje' + how + ' ani celá flotila.' : want === 'one' ? 'Žádný typ lodi sám nevyhraje' + how + '.' : isOff('a', want) ? 'Loď ' + name + ' máš vypnutou (zaškrtávátko v tabulce lodí).' : avail[want] ? 'Ani všech ' + fmt(avail[want]) + ' lodí typu ' + name + ' nevyhraje' + how + '.' : 'Loď ' + name + ' na této planetě nemáš.');
        return;
      }
      setFleet(slot, p.fleet);
      // výpočet je průměr: u pár kusů rozhoduje náhoda (velké bitvy sedí na procento)
      const cnt = (o) => Object.values(o).reduce((s, n) => s + Number(n), 0);
      // recyklátory posíláš ty: u otevřeného spojence platí tvoje uložené technologie
      const lead = before.attackers ? (now.attackers[0] || {}).tech : techA, owner = defs.find((d) => Object.keys(d.fleet).some((t) => CG_DEF_SET.has(t))) || defs[0];
      const c = (target() || []).join(':'), kind = targetKind(c), sp = loadObj(SPYDB_KEY)[c];
      // rate = konečné procento, jaké píše hra (i s Bojovou analýzou, kterou si simDebris přičte samo); lying = trosky, které tam podle špionáže už leží
      const auto = debRate(c), byHand = ui.deb.value !== 'auto', ca = Math.min(5, Math.max(0, Number(lead && lead.combat_analysis) || 0)), rate = byHand ? Number(ui.deb.value) : Math.min(100, auto.pct + ca);
      const lying = sp && sp.deb > 0 ? sp.deb : 0, debris = simDebris(p.res, lead, owner.tech, rate - ca, kind === 'pir') + lying;
      autoText(Math.min(100, auto.pct + ca));
      const rec = Math.ceil(debris * (1 + SHIP_EXTRA / 100) / recCap(me > 0 ? loadObj(TECH_KEY) : techA));
      const have = recHere(), sent = fleetRows().reduce((x, f) => x + (!f.back && !f.ally && !f.atk && f.to === c ? f.shipN.recycler || 0 : 0), 0); // sent = už letí na cíl
      setRecyclers(rec);
      // co ve špionáži chybí: bez toho vyjde obránce slabší, než je
      if (kind !== 'pir') {
        const has = (o) => Object.values(o || {}).some((n) => Number(n) > 0);
        if (defs.some((d) => !['weapons', 'shield', 'armour'].some((k) => Number(d.tech[k]) > 0))) warn += '<b class="text-accent-red">⚠ Obránce nemá vyplněné technologie, počítám s nulou.</b> Drobní piráti je opravdu nemají, u ostatních pošli víc sond.<br>';
        else if (defs.some((d) => !has(d.tech.ship_research))) warn += '<span class="text-accent-yellow">Výzkum lodí obránce neznám, počítám s nulou. Pokud nějaký má, bude silnější.</span><br>';
      }
      const gone = sp && pirateInfo(c, sp);
      if (gone && gone.gone) warn += '<b class="text-accent-red">⚠ ' + GONE_TXT + '</b><br>';
      // zisk jen pro samostatný útok: podíl ve svazu záleží na dohodě
      let gain = '';
      if (me <= 0 && !allies.length && dist) {
        const units = loadObj(UNITS_KEY), loot = kind === 'ali' || kind === 'post' ? 0 : sp && sp.res >= 0 && sp.rate > 0 ? lootLeft(c, sp) : null, fuel = fuelOf(p.fleet) + (rec ? fuelOf({ recycler: rec }) : 0);
        const sum = (loot || 0) + debris - p.res.lossA.total - fuel, cap = fleetCap(p.fleet, units), rest = loot > 0 && cap !== null && units.large_cargo > 0 ? loot - cap : 0;
        gain = '<br>💰 ' + (sum < 0 ? 'Prodělek <b class="text-accent-red">~' : 'Zisk <b class="text-accent-green">~') + num(Math.abs(sum)) + '</b><span class="text-dark-200"> = ' + (loot === null ? '' : 'kořist ' + num(loot) + ' + ') + 'trosky ' + num(debris) + ' − ztráty ' + num(p.res.lossA.total) + ' − palivo ' + num(fuel) +
          (loot === null ? ' · bez kořisti, cíl nemám z Oznámení → Špionáž' : loot > 0 ? ' · špionáž ' + ago(srvMs(sp.t) + Date.now() - srvNow()) : '') + '</span>' +
          (rest > 0 ? '<br><span class="text-accent-yellow">Tahle flotila unese jen ' + num(cap) + '. Na celou kořist přidej ' + fmt(Math.ceil(rest / units.large_cargo)) + '× Velká nákladní.</span>' : '');
      }
      ui.at = Date.now();
      if (Math.min([p, ...allies].reduce((s, x) => s + cnt(x.fleet), 0), cnt(def)) < 100) warn += '<span class="text-accent-yellow">Malá bitva: hodně dělá náhoda. Ověř ji tlačítkem Simulovat.</span><br>';
      // u kombinace lodí srovnání s nejlepší flotilou z jednoho typu (stejný cíl)
      const cmp = single && Object.keys(p.fleet).length > 1 ? '<br><span class="text-dark-300">Jen jeden typ (' + CG_U[single.type][8] + '): ztráty ~' + num(single.res.lossA.msu) + ' MSU · palivo ' + (dist ? '~' + num(fuelOf(single.fleet)) + ' deut.' : '?') + '</span>' : '';
      say('<b>' + fleetText(p.fleet) + '</b> stačí na ' + (sure ? 'jistou výhru (vyhraje i s o 20 % slabší palbou)' : 'výhru (v průměru – hra může skončit remízou)') + (allies.length ? ' i s flotilou spojenců' : '') + '.<br><span class="text-dark-200">Ztráty ~' + num(p.res.perA[0].msu) + ' MSU' + (allies.length ? ' · spojenci ~' + num(p.res.lossA.msu - p.res.perA[0].msu) + ' MSU' : '') + ' · palivo ' +
        (dist ? '~' + num(fuelOf(p.fleet)) + ' deut.' + fNote : 'neznám (chybí souřadnice cíle)') + ' · kol: ' + p.res.rounds + ' · vyplněno ✓</span><br>♻ <b>' + fmt(rec) + '× Recyklátor</b> na všechny trosky' + (SHIP_EXTRA ? ' (i s rezervou ' + SHIP_EXTRA + ' %)' : '') + '<span class="text-dark-200"> · trosky ~' + num(debris) + ' při ' + rate + ' % z lodí' + (byHand ? ' (zvoleno ručně)' : auto.why ? ' (' + auto.why + ')' : '') + (lying ? ', z toho ' + num(lying) + ' tam podle špionáže už leží' : '') + '</span>' +
        (rec > have + sent ? '<br><b class="text-accent-red">⚠ Na planetě máš jen ' + fmt(have) + ' recyklátorů' + (sent ? ' a ' + fmt(sent) + ' už letí' : '') + ', chybí ' + fmt(rec - have - sent) + '.</b>' : '') + gain + cmp);
      tickWhen();
    };

    const autoText = (pct) => { ui.deb.options[0].text = 'Auto (' + pct + ' %)'; };
    // ⏱ kdy poslat recyklátory a kdy útok; počítá se znovu každých 5 s, takže platí i po návratu z Flotily
    const whenText = () => {
      const to = target(), dist = distance(), slots = document.querySelectorAll('[data-atk-slot]');
      if (!ui.at || !ui.out.firstChild || !ui.rec || !to || !dist || slots.length > 1) return '';
      const c = to.join(':'), now = nowAbs(), v = loadObj(SPEED_KEY), k = fleetK(), sp = Object.keys(shipsOf(slots[0])).map((t) => v[t]);
      const f = flyTo(c, now), atk = sp.length && sp.every((x) => x > 0) ? flightSec(dist, Math.min(...sp), k) : 0, rec = v.recycler > 0 ? flightSec(dist, v.recycler, k) : 0;
      const w = recWhen({ atk, rec, now, flyAtk: f.atk, flyRec: f.rec });
      return w ? recWhenText(w, atk, rec, now) : '⏱ Dobu letu neznám. Otevři jednou stránku Flotila na planetě, odkud útočíš.';
    };
    const tickWhen = () => { if (!ui) return; const t = whenText(); put(ui.when, 'textContent', t); put(ui.when, 'className', 'cgp-sim-when ' + (t[0] === '⚠' ? 'text-accent-red' : t[0] === '✓' ? 'text-accent-green' : 'text-dark-200')); };

    const clearOut = () => { document.querySelectorAll('.cgp-sim-out').forEach((x) => { if (x.firstChild) setRecyclers(0); x.replaceChildren(); }); tickWhen(); };
    // červený křížek pod seznamem lodí nebo obrany: vyčistí všechna čísla v něm (útočník i obránce; jako křížky u řádků, jen najednou)
    const addClear = (slot, attr, after) => {
      const list = slot.querySelector('[' + attr + ']')?.closest('[class~="space-y-1.5"]');
      if (!list || slot.querySelector('.cgp-sim-clr[data-for="' + attr + '"]')) return;
      const what = attr === 'data-defense' ? 'Vyčistit všechnu obranu' : 'Vyčistit všechny lodě';
      const clr = el('button', 'text-accent-red hover:text-red-300 transition-colors cgp-sim-clr');
      clr.type = 'button';
      clr.dataset.for = attr;
      clr.title = what;
      clr.setAttribute('aria-label', what);
      clr.append(el('i', 'bi bi-x-lg'));
      clr.addEventListener('click', () => {
        slot.querySelectorAll('[' + attr + ']').forEach((x) => { x.value = '0'; });
        if (typeof window.refreshSpyApi === 'function') window.refreshSpyApi(slot);
        if (after) after();
      });
      const line = el('div', 'flex justify-end');
      line.style.marginTop = '6px';
      line.append(clr);
      list.after(line);
    };
    // zaškrtávátko vlevo u každé lodi (u obránce i u obrany): odškrtnutou jednotku výpočet 🧮 nepoužije.
    // Pamatuje si to zvlášť pro útočníka (a) a obránce (d). Nebojové lodě útočníka výpočet nepoužívá nikdy (zaškrtávátko je vypnuté).
    const rowOf = (x) => x.closest('[class~="space-y-1.5"] > div');
    const addChecks = (slot, side, after) => slot.querySelectorAll(side === 'a' ? '[data-ship]' : '[data-ship],[data-defense]').forEach((x) => {
      const t = x.dataset.ship || x.dataset.defense;
      const row = rowOf(x);
      if (!row || row.querySelector('.cgp-sim-on')) return;
      // stejné třídy jako zaškrtávátka hry (Nastavení)
      const cb = el('input', 'bg-dark-900 border border-dark-500 rounded text-accent-blue focus:ring-1 focus:ring-accent-blue flex-shrink-0 cursor-pointer cgp-sim-on');
      cb.type = 'checkbox';
      cb.dataset.t = t;
      cb.dataset.side = side;
      const name = row.querySelector('.truncate')?.textContent.trim() || t;
      const fights = side === 'd' || SIM_COMBAT.includes(t);
      cb.checked = fights && !isOff(side, t);
      cb.disabled = !fights;
      cb.title = fights ? 'Počítat ve výpočtu 🧮 Spočítat' : 'Výpočet tuto loď nepoužívá (není bojová)';
      cb.setAttribute('aria-label', 'Počítat ' + name + ' ve výpočtu');
      row.classList.toggle('cgp-sim-offrow', !cb.checked);
      cb.addEventListener('change', () => {
        const o = loadObj(OFF[side]);
        if (cb.checked) delete o[t]; else o[t] = true;
        saveObj(OFF[side], o);
        document.querySelectorAll('.cgp-sim-on[data-side="' + side + '"][data-t="' + t + '"]').forEach((y) => { y.checked = cb.checked; rowOf(y).classList.toggle('cgp-sim-offrow', !cb.checked); });
        if (after) after();
      });
      row.prepend(cb); // před ikonu, ne do ní: klik na ikonu hry vyplní plný počet lodí z planety
    });
    const decorate = (slot) => {
      if (![...slot.querySelectorAll('button')].some((x) => /loadFromPlanetForSlot/.test(x.getAttribute('onclick') || ''))) return;
      addClear(slot, 'data-ship', clearOut);
      addChecks(slot, 'a', clearOut);
    };
    const addBar = () => {
      const grid = document.getElementById('attacker-slots')?.parentElement?.parentElement;
      if (!grid) return;
      // lišta hry zespodu (Simulovat, Odeslat útok, Sběr trosek) se přesune celá i se svými tlačítky; kdyby ji hra změnila, vznikne vlastní
      const own = document.getElementById('btn-simulate')?.parentElement?.parentElement;
      const bar = own && !own.contains(grid) ? own : el('div', 'mt-3 lg:mt-4 border border-dark-500 rounded bg-dark-800 px-3 py-3 flex flex-wrap items-center justify-between gap-3');
      bar.classList.add('cgp-sim-box');
      grid.before(bar);
      const calc = el('button', 'px-3 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm font-semibold hover:bg-dark-500 transition-colors');
      calc.type = 'button';
      calc.textContent = '🧮 Spočítat';
      calc.style.wordSpacing = '4px';
      calc.title = 'Spočítá v prohlížeči, kolik lodí stačí na výhru s nejmenšími ztrátami a palivem. Nic neposílá.';
      let timer = 0;
      const go = (wait = 30) => { // „Počítám“ se stihne vykreslit dřív, než výpočet na chvíli zabere stránku
        clearTimeout(timer);
        out.replaceChildren(el('div', 'cgp-sim-ans', 'Počítám…'));
        ui.at = 0; // čas hotového výsledku; 0 = není co si pamatovat
        tickWhen();
        timer = setTimeout(() => {
          try { compute(); } catch (e) { console.warn('[CozmoGame Plus]', e); out.replaceChildren(el('div', 'cgp-sim-ans', 'Výpočet se nepovedl. Zkus stránku načíst znovu.')); }
        }, wait);
      };
      calc.addEventListener('click', () => go());
      // změna výzkumu nebo velitele (útočník i obránce): hotový výsledek už neplatí, přepočítat, až hráč dopíše
      // na document, ne na panely: hra tam nejdřív zkrátí číslo na maximum pole a platí až to zkrácené
      ['input', 'change'].forEach((type) => document.addEventListener(type, (ev) => {
        const f = ev.target;
        if (!grid.contains(f) || !f.matches(LEVELS)) return;
        const v = f.value || (type === 'change' ? '0' : ''); // opuštěné prázdné pole: hra do něj hned doplní 0
        if (type === 'change' && v === f.cgpTyped) return;
        f.cgpTyped = v;
        if (out.firstChild && v !== '') go(500);
      }));
      // Načíst a Z planety přepíšou výzkumy i lodě najednou: starý výsledek pryč
      grid.addEventListener('click', (ev) => { if (/load(SpyApi|FromPlanet)ForSlot/.test(ev.target.closest('button')?.getAttribute('onclick') || '')) { clearTimeout(timer); clearOut(); } });
      const sel = el('select', 'px-2 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm cgp-sim-sel');
      sel.append(new Option('Nejlepší kombinace lodí', 'best'), new Option('Nejlepší jeden typ lodi', 'one'), ...SIM_COMBAT.map((t) => new Option('Jen ' + CG_U[t][8], t)));
      sel.title = 'Nejlepší kombinace lodí: vyzkouší i víc typů najednou.\nNejlepší jeden typ lodi: vybere ho za tebe.\nJen …: spočítá, kolik lodí toho typu stačí.';
      const mode = el('select', 'px-2 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm cgp-sim-mode');
      mode.append(new Option('Nejmenší ztráty', 'loss'), new Option('Nejlevnější i s palivem', 'cheap'), new Option('Nejméně poslaných lodí', 'few'));
      mode.title = 'Nejmenší ztráty: co nejméně zničených lodí; ze flotil se ztrátami nejvýš o 5 % vyššími ta s nejméně loďmi.\nNejlevnější i s palivem: nejmenší součet ztrát a paliva.\nNejméně poslaných lodí: nejmenší počet lodí, který ještě vyhraje.';
      const deb = el('select', 'px-2 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm cgp-sim-deb');
      deb.append(new Option('Auto', 'auto'));
      for (let i = 20; i <= 100; i += 5) deb.append(new Option(i + ' %', String(i)));
      deb.title = 'Kolik procent ceny zničených lodí spadne do trosek.\nAuto: podle pravidel hry. Běžně 70 %, piráti po denním limitu méně, mimozemšťané podle hvězdné mapy, při události víc.\nČísla si čte ze stránek Piráti, Hvězdné mapy → Vlny a Události, když je otevřeš. Zničená obrana se počítá zvlášť (30 %).';
      // poslední volba typu lodi a cíle (1.24.0); neznámá hodnota (stará záloha, dřívější „mix“, zmizelá loď) → výchozí
      const pick = loadObj(PICK_KEY);
      deb.value = 'auto';
      [[sel, pick.ship], [mode, pick.mode], [deb, pick.deb]].forEach(([x, v]) => { if (typeof v === 'string' && [...x.options].some((o) => o.value === v)) x.value = v; });
      [sel, mode, deb].forEach((x) => x.addEventListener('change', () => {
        saveObj(PICK_KEY, { ship: sel.value, mode: mode.value, deb: deb.value });
        if (out.firstChild) go();
      }));
      const row = el('div', 'flex items-center gap-2 flex-wrap cgp-sim-row');
      const sure = el('input', 'bg-dark-900 border border-dark-500 rounded text-accent-blue focus:ring-1 focus:ring-accent-blue cgp-sim-sure');
      sure.type = 'checkbox';
      sure.checked = loadObj(SURE_KEY).off !== true;
      sure.addEventListener('change', () => { saveObj(SURE_KEY, sure.checked ? {} : { off: true }); if (out.firstChild) go(); });
      const sureL = el('label', 'inline-flex items-center gap-1.5 cursor-pointer text-sm text-dark-200');
      sureL.title = 'Zaškrtnuto: flotila musí nepřítele zničit úplně i se smůlou v kostkách (vyhraje i s o 20 % slabší palbou). Bez zaškrtnutí stačí výhra v průměru – hra pak může skončit remízou.';
      sureL.append(sure, el('span', '', 'Jistá výhra'));
      const field = (text, x) => { const l = el('label', 'inline-flex items-center gap-1.5 text-sm text-dark-300 cgp-sim-f'); l.append(el('span', '', text), x); return l; };
      row.append(calc, field('Lodě:', sel), field('Cíl:', mode), field('Trosky:', deb), sureL);
      const out = el('div', 'cgp-sim-out');
      out.setAttribute('aria-live', 'polite');
      const when = el('div', 'cgp-sim-when');
      ui = { sel, mode, deb, sure, out, when };
      autoText(Math.round(debRate((target() || []).join(':')).full * 1000) / 10);
      every(5000, tickWhen); // jen přepočet z lišty flotil na stránce
      bar.prepend(row);
      bar.append(out, when, el('div', 'text-xs text-dark-300 cgp-sim-acc', accText()));
      // z Hvězdných map: stejná loď a cíl (největší zisk = nejmenší ztráty + palivo), hned spočítat; uloženou volbu to nemění
      const lod = (/^#cgp-lod=([a-z_]+)$/.exec(location.hash || '') || [])[1];
      if (lod && [...sel.options].some((o) => o.value === lod)) { sel.value = lod; mode.value = 'cheap'; deb.value = 'auto'; sure.checked = true; ui.link = true; history.replaceState(history.state, '', location.pathname + location.search); go(); }
    };
    const decorateAll = () => {
      document.querySelectorAll('[data-atk-slot]').forEach(decorate);
      document.querySelectorAll('[data-def-slot]').forEach((s) => { addClear(s, 'data-ship', clearOut); addClear(s, 'data-defense', clearOut); addChecks(s, 'd', clearOut); });
    };
    decorateAll();
    if (document.querySelector('.cgp-sim-on[data-side="a"]')) addBar();
    // Paměť karty: Sběr trosek i Odeslat útok otevřou Flotilu v téže kartě a formulář by zmizel. Při odchodu se uloží, po návratu
    // vrátí (i svaz), takže po recyklátorech jde hned poslat útok. Jen sessionStorage: nic neposílá a platí jen pro tuhle kartu.
    const LAST_KEY = 'cgp-simlast:' + UNI, LAST_MAX = 2 * 3600000;
    const query = () => { const q = new URLSearchParams(location.search); q.delete('planet'); return q.toString(); };
    window.addEventListener('pagehide', () => {
      try {
        const input = ui && window.collectInput(), all = input && (input.attackers ? [...input.attackers, ...input.defenders] : [{ fleet: input.attackerFleet }, { fleet: input.defenderFleet, defense: input.defenderDefense }]);
        const full = (p) => Object.keys({ ...p.fleet, ...p.defense }).length > 0;
        if (!all || !all.some(full)) { sessionStorage.removeItem(LAST_KEY); return; }
        const ds = document.querySelector('[data-def-slot]').dataset;
        const ans = ui.at && ui.out.firstChild ? ui.out.firstChild.cloneNode(true) : null;
        if (ans) ans.querySelectorAll('.cgp-sim-back').forEach((x) => x.remove());
        const typed = [...document.querySelector('[data-atk-slot]').querySelectorAll(LEVELS)].map((x) => x.value === x.cgpTyped); // ručně změněné výzkumy platí i po návratu
        sessionStorage.setItem(LAST_KEY, JSON.stringify({ t: ui.at || Date.now(), q: query(), planet: activePlanet().id, input, target: [ds.targetGalaxy, ds.targetSystem, ds.targetPosition], rec: ui.rec, typed, html: ans ? ans.innerHTML : '' }));
      } catch (e) { /* bez úložiště se po návratu vyplňuje znovu */ }
    });
    const restore = () => {
      let m = null;
      try { m = JSON.parse(sessionStorage.getItem(LAST_KEY)); } catch (e) { /* poškozená paměť = žádná */ }
      // jiný cíl v adrese, jiná planeta nebo starší než 2 hodiny: neobnovovat
      if (!ui || ui.link || !m || !m.input || !(Date.now() - m.t < LAST_MAX) || (query() && query() !== m.q) || m.planet !== activePlanet().id || typeof window.restoreSimInput !== 'function') return;
      if (typeof SHARED_SIM !== 'undefined' && SHARED_SIM) return; // otevřená sdílená simulace má přednost // eslint-disable-line no-undef
      window.restoreSimInput(m.input);
      if (Array.isArray(m.typed)) document.querySelector('[data-atk-slot]').querySelectorAll(LEVELS).forEach((x, i) => { if (m.typed[i] === true) x.cgpTyped = x.value; });
      const slot = document.querySelector('[data-def-slot]');
      if (Array.isArray(m.target) && m.target.every((x) => /^\d+$/.test(x))) [slot.dataset.targetGalaxy, slot.dataset.targetSystem, slot.dataset.targetPosition] = m.target;
      if (typeof window.refreshSpyApi === 'function') window.refreshSpyApi(slot);
      decorateAll();
      if (!m.html) return;
      const d = el('div', 'cgp-sim-ans');
      d.innerHTML = archSanitize(m.html);
      d.prepend(el('div', 'text-xs text-dark-300 cgp-sim-back', '↩ Obnoveno, spočítáno ' + ago(m.t)));
      ui.out.replaceChildren(d);
      ui.at = m.t;
      setRecyclers(Number(m.rec) > 0 ? Math.ceil(Number(m.rec)) : 0);
      tickWhen();
    };
    try { restore(); } catch (e) { console.warn('[CozmoGame Plus]', e); }
    // nový útočník / obránce (svaz) nebo překreslený slot; tikání hodin (jen text) se přeskočí
    const slotObs = new MutationObserver((muts) => {
      if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1))) decorateAll();
    });
    ['attacker-slots', 'defender-slots'].map((id) => document.getElementById(id)).filter(Boolean).forEach((x) => slotObs.observe(x, { childList: true, subtree: true }));

    const orig = window.renderResults;
    window.renderResults = function (d) {
      const res = orig.apply(this, arguments);
      try { // výsledek hry uloží pro samoučení výpočtu (jen čtení formuláře a výsledku)
        if (d && !(d.perAttacker && d.perAttacker.length) && typeof window.collectInput === 'function') {
          const inp = window.collectInput();
          const df = { ...(inp.defenderFleet || {}), ...(inp.defenderDefense || {}) };
          const p = cgBattle(inp.attackerFleet, df, inp.attackerTech, inp.defenderTech, fit().k);
          const sumL = (l) => (Number(l && l.metal) || 0) + (Number(l && l.crystal) || 0) + (Number(l && l.deuterium) || 0);
          const cal = loadObj(CAL_KEY);
          const list = Array.isArray(cal.list) ? cal.list : [];
          list.push({ t: Date.now(), pw: p.winner, pl: p.lossA.total, pd: p.lossD.total, w: Number(d.attackerWinRate) || 0, gl: sumL(d.attackerTotalLoss), gd: sumL(d.defenderTotalLoss), a: inp.attackerFleet, df, ta: inp.attackerTech, td: inp.defenderTech });
          saveObj(CAL_KEY, { list: list.slice(-30) });
          document.querySelectorAll('.cgp-sim-acc').forEach((x) => { x.textContent = accText(); });
        }
      } catch (e) { console.warn('[CozmoGame Plus]', e); }
      return res;
    };
  }

  // Flotila: když hra spočítá palivo (po tvém výběru lodí a cíle), doplněk z čísla hry dorovná úsporu paliva pro simulátor.
  // Jen čte odpověď, kterou si hra sama vyžádala a vykreslila (pravidlo 7).
  function fuelLearn() {
    const orig = window.updateBriefingUI;
    if (typeof orig !== 'function' || typeof window.getSelectedShips !== 'function') return;
    window.updateBriefingUI = function (data) {
      const res = orig.apply(this, arguments);
      try {
        const sp = typeof window.getSelectedSpeed === 'function' ? window.getSelectedSpeed() : 100;
        const sel = window.getSelectedShips() || {};
        const speeds = shipSpeeds();
        const dist = Number(data && data.distance) || 0;
        const base = cgFuelBase(sel, dist, sp, speeds);
        const f = ((Number(data && data.fuel) || 0) - 1) / base; // hra přičítá 1
        if (base > 50 && f > 0.2 && f < 1.5) saveObj(FUEL_KEY, { f: Math.round(f * 1000) / 1000, t: Date.now() });
        const vs = Object.keys(sel).filter((t) => sel[t] > 0).map((t) => speeds[t]);
        const k = vs.length && vs.every((v) => v > 0) ? learnK(dist, Math.min(...vs), sp, Number(data && data.flight_time)) : 0;
        if (k) saveObj(FLEETK_KEY, { k, t: Date.now() });
      } catch (e) { console.warn('[CozmoGame Plus]', e); }
      return res;
    };
  }

  // ---------- N17: FS bez surovin fronty (1.17.0) ----------
  // Budovy a Výzkum: při otevření stránky si doplněk přečte čekající položky fronty a spočítá jejich cenu (jen čtení).
  // Flotila: pod nákladem upozornění a tlačítko „Max bez fronty“ – vyplní náklad jako „Max Vše“, ale suroviny pro frontu
  // nechá na planetě. Odesíláš ty (pravidlo 7: jen vyplnění formuláře).
  // Klíč = id planety (měsíc má stejné souřadnice, ale vlastní suroviny). Výzkum: planeta z „Zahájeno z planety Alfa [1:2:3]“.
  const FSQ_KEY = 'cgplus:fsq:' + UNI;
  const linkLabel = (a) => ((a.querySelector('.truncate')?.textContent.trim() || '') + ' ' + ((/\[\d+:\d+:\d+\]/.exec(a.textContent) || [''])[0])).trim();
  const idOfLabel = (label) => { const a = label && planetLinks().find((x) => linkLabel(x) === label); return a ? planetIdOf(a) : ''; };
  function scanQueue(kind) {
    const data = kind === 'research'
      ? (typeof researchesData !== 'undefined' ? researchesData : null) // eslint-disable-line no-undef
      : (typeof buildingsData !== 'undefined' ? buildingsData : null); // eslint-disable-line no-undef
    if (!Array.isArray(data)) return;
    const here = activePlanet().id;
    const main = document.querySelector('main');
    if (!here || !main) return;
    const known = new Set(data.map((d) => d.type));
    let count;
    if (kind === 'building') try { count = queueCount; } catch (e) { /* starší stránka: počet z nadpisu */ } // eslint-disable-line no-undef
    const total = queueTotal(main.textContent, count);
    let cards, end = 0; // end = kdy skončí běžící položka, za kterou něco čeká (čas počítače)
    const endOf = (root) => {
      const c = [...root.querySelectorAll('[id*="countdown"]')].find((e) => !/total|banner/.test(e.id));
      const s = c ? hmsSec(c.textContent) : 0;
      return s > 0 ? Date.now() + s * 1000 : 0;
    };
    if (total !== null) {
      // jedna fronta „Fronta 1 / 10“; karty kdekoli na stránce, nadpis hra přesouvá (28. 12. 2026 do vlastního rámečku)
      cards = [...main.querySelectorAll('.queue-building-card')];
      // počet ve frontě = běžící + čekající; když nesedí, hra stránku změnila: nic neukládat (radši „neznám“ než nula)
      if (total !== cards.length + (total > 0 ? 1 : 0)) { console.warn('[CozmoGame Plus] fronta: nesedí počet', total, cards.length); return; }
      if (cards.length) end = endOf(main);
    } else {
      // paralelní fronty (23. 11. 2026, Výzkum): rámečky „FRONTA 1“, „FRONTA 2“…; běžící položka není karta,
      // čekající jsou karty .queue-building-card v mřížce rámečku
      const lanes = [...main.querySelectorAll('div')].filter((d) => /^\s*fronta\s*\d+\s*$/i.test(d.firstElementChild?.textContent || ''))
        .map((d) => d.closest('.border') || d).filter((d, i, a) => a.indexOf(d) === i); // od 12/2026 je nadpis v rámečku o úroveň hlouběji
      cards = lanes.flatMap((d) => [...d.querySelectorAll('.queue-building-card')]);
      const all = main.querySelectorAll('.queue-building-card').length;
      const head = [...main.querySelectorAll('h2')].some((e) => /fronty/i.test(e.textContent));
      // karta mimo rámeček fronty nebo stránka bez nadpisu front = neznámý tvar: nic neukládat
      if (cards.length !== all || (!lanes.length && !head)) { console.warn('[CozmoGame Plus] paralelní fronty: neznámý tvar', lanes.length, cards.length, all); return; }
      const ends = lanes.filter((d) => d.querySelector('.queue-building-card')).map(endOf);
      if (ends.length) end = Math.min(...ends); // neznámý konec (0) u jedné fronty = konec neznám
    }
    const items = cards.map((b) => ({
      type: [...b.querySelectorAll('[class]')].flatMap((x) => [...x.classList]).find((c) => known.has(c)),
      lvl: parseInt(b.querySelector('.queue-building-level')?.textContent, 10),
      at: kind === 'research' ? idOfLabel(queueAt(b.getAttribute('data-tooltip'), b.getAttribute('data-tooltip-rich'))) : here,
    }));
    // čekající výzkum bez poznané planety: nic neukládat, jinak by „volné“ tvrdilo, že nic nečeká
    if (items.some((x) => !x.at)) { console.warn('[CozmoGame Plus] fronta: neznámá planeta položky'); return; }
    const next = Object.fromEntries(data.map((d) => [d.type, { level: d.next_level, cost: d.cost }]));
    const need = queueNeed(items.map((x) => (x.type && x.lvl > 0 ? x : { at: x.at })), next);
    const all = loadObj(FSQ_KEY);
    const t = Date.now();
    const zero = { metal: 0, crystal: 0, deuterium: 0, n: 0, miss: 0 };
    if (kind === 'research') {
      // výzkum je jedna fronta pro účet: přepiš všechny planety
      for (const k of Object.keys(all)) if (all[k] && typeof all[k] === 'object') { all[k].research = zero; all[k].tr = t; all[k].er = end; }
      for (const [k, v] of Object.entries(need)) all[k] = { ...(all[k] || {}), research: v, tr: t, er: end };
      if (!all[here]) all[here] = { research: zero, tr: t };
    } else {
      all[here] = { ...(all[here] || {}), building: need[here] || zero, tb: t, eb: end };
    }
    saveObj(FSQ_KEY, all);
  }

  // Přehled: „Fronta je prázdná“ u staveb (ikona bi-inbox) = na planetě nic nečeká, i když Budovy na tomhle zařízení ještě nikdo neotevřel
  function scanOverview() {
    const here = activePlanet().id;
    if (!here || !document.querySelector('main h2 .bi-building')?.closest('h2').nextElementSibling?.querySelector('.bi-inbox')) return;
    const all = loadObj(FSQ_KEY);
    all[here] = { ...(all[here] || {}), building: { metal: 0, crystal: 0, deuterium: 0, n: 0, miss: 0 }, tb: Date.now(), eb: 0 };
    saveObj(FSQ_KEY, all);
  }

  function fsGuard() {
    const ci = document.getElementById('cargo-inputs');
    if (!ci || typeof window.setResourceValue !== 'function' || typeof window.getCargoCapacity !== 'function') return;
    const here = activePlanet().id;
    if (!here) return;
    const { keep, n, miss, what, unknown, ages } = queueHold(loadObj(FSQ_KEY), here);
    if (!n && !miss && !unknown.length) return; // fronta prázdná: nic neukazovat
    const age = ages.length ? Math.round((Date.now() - Math.min(...ages)) / 60000) : null;
    const row = el('div', 'bg-dark-900 rounded p-2 border border-accent-yellow/40 text-sm cgp-fsq');
    row.style.marginTop = '4px';
    row.setAttribute('aria-live', 'polite');
    const txt = el('div', 'text-dark-200');
    if (n) {
      txt.append(el('span', 'text-accent-yellow font-semibold', '⚠ Fronta potřebuje (' + what.join(', ') + '): '),
        el('span', '', 'kov ' + short(keep.metal) + ' · krystal ' + short(keep.crystal) + ' · deut ' + short(keep.deuterium)));
    } else txt.append(el('span', 'text-dark-400', 'Fronta: nic nečeká.'));
    const notes = [];
    if (age !== null) notes.push('načteno před ' + (age < 1 ? 'chvílí' : age < 120 ? age + ' min' : Math.round(age / 60) + ' h'));
    if (unknown.length) notes.push('neznám frontu: otevři ' + unknown.join(' a '));
    if (miss) notes.push(miss + ' položek neumím spočítat');
    if (notes.length) txt.append(el('div', 'text-xs text-dark-400', notes.join(' · ')));
    const btn = el('button', 'px-2 py-1 text-xs font-semibold rounded bg-accent-yellow/10 border border-accent-yellow/30 text-accent-yellow hover:bg-accent-yellow/20 transition-colors');
    btn.type = 'button';
    btn.textContent = '» Max bez fronty';
    btn.title = 'Naloží jako „Max Vše“, ale suroviny pro čekající stavby a výzkum nechá na planetě. Odesíláš ty.';
    btn.addEventListener('click', () => {
      const av = (id) => Number(document.getElementById(id)?.dataset.available) || 0;
      const deut = typeof window.getDeuteriumAvailableForCargo === 'function' ? window.getDeuteriumAvailableForCargo() : av('carry-deuterium');
      const o = fsCargo({ metal: av('carry-metal'), crystal: av('carry-crystal'), deuterium: deut }, keep, window.getCargoCapacity());
      RES.forEach((r) => window.setResourceValue('carry-' + r, o[r]));
      if (typeof window.updateCargoRemaining === 'function') window.updateCargoRemaining();
    });
    const wrap = el('div', 'flex items-center gap-2 flex-wrap');
    txt.style.flex = '1 1 220px';
    wrap.append(txt, btn);
    row.append(wrap);
    ci.after(row);
  }

  // ---------- Převoz zadaných surovin (1.64.0) ----------
  // Flotila, krok 1: v řádku „Pro převoz všech surovin“ tlačítko, pod ním kov / krystal / deuterium a lodě na výběr s přesným počtem.
  // Klik vyplní počet lodí, v kroku 2 se vyplní i náklad. Jen předvyplnění formuláře, odesílá hráč (pravidlo 7).
  // Stav vybraných lodí se čte z polí hry, aby seděl i po „Vymazat“ nebo ruční úpravě.
  const HAUL_SHIPS = ['small_cargo', 'large_cargo', 'recycler', 'pathfinder', 'prospector'];
  function haul() {
    const step1 = document.getElementById('step-1');
    if (!step1 || typeof window.updateShipCardState !== 'function' || typeof window.parseQtyK !== 'function' || typeof window.fmtFull !== 'function') return;
    const inp = (k) => document.getElementById('ship-' + k);
    const ships = HAUL_SHIPS.map((k) => {
      const card = step1.querySelector('.fleet-ship-card[data-ship-type="' + k + '"]'), i = inp(k);
      return card && i && !i.disabled ? { k, unit: Number(card.dataset.cargoUnit) || 0, have: Number(i.dataset.max) || 0, name: card.querySelector('.custom-grid-name')?.textContent.trim() || k } : null;
    }).filter((s) => s && s.unit > 0 && s.have > 0);
    if (!ships.length) return;
    const avail = (r) => Number(document.getElementById('carry-' + r)?.dataset.available) || 0;
    const want = { metal: 0, crystal: 0, deuterium: 0 };
    const total = () => RES.reduce((a, r) => a + want[r], 0);
    let picks = []; // vybrané typy v pořadí kliknutí
    let dirty = false; // zadání se změnilo, krok 2 má náklad vyplnit znovu
    let auto = ''; // co do nákladu naposledy vyplnil doplněk
    const cnt = (k) => window.parseQtyK(inp(k).value);
    const set = (k, n) => { inp(k).value = window.fmtFull(n); window.updateShipCardState(k); };
    const restFor = (list) => list.reduce((left, k) => Math.max(0, left - cnt(k) * ships.find((s) => s.k === k).unit), total());

    const row = step1.querySelector('[onclick^="fillCargoForHaul"]')?.parentElement;
    const gameBtn = row?.querySelector('button');
    const chipCls = 'inline-flex items-center gap-2 px-2.5 py-1.5 rounded border bg-dark-800/80 text-xs font-semibold transition-colors border-dark-600 text-dark-100 hover:border-accent-blue/60 cursor-pointer';
    const open = el('button', (gameBtn ? gameBtn.className : chipCls) + ' cgp-haul-b', '✎ Zadat suroviny');
    open.type = 'button';
    open.title = 'Napiš, kolik čeho chceš poslat, a vyber lodě. Počet spočítám přesně.';
    open.setAttribute('aria-expanded', 'false');
    const box = el('div', 'cgp-haul');
    box.id = 'cgp-haul';
    box.hidden = true;
    open.setAttribute('aria-controls', box.id);
    const chips = el('div', 'flex flex-wrap items-center gap-2');
    chips.addEventListener('mousedown', (e) => e.preventDefault()); // pole nesmí ztratit fokus: překreslilo by lodě pod kurzorem a klik by se ztratil
    const msg = el('div', 'cgp-haul-m');
    msg.setAttribute('aria-live', 'polite');

    const fields = el('div', 'cgp-haul-f');
    const bad = new Set(), over = new Set();
    const ins = {};
    const read = (r) => {
      const v = parseHaul(ins[r].value), a = avail(r);
      bad.delete(r); over.delete(r);
      if (Number.isNaN(v)) bad.add(r); else if (v > a) over.add(r);
      ins[r].setAttribute('aria-invalid', String(bad.has(r)));
      want[r] = Math.min(v || 0, a);
      dirty = true;
      refill();
    };
    RES.forEach((r) => {
      const f = el('div', 'cgp-haul-i');
      const i = el('input');
      i.type = 'text';
      i.autocomplete = 'off';
      i.placeholder = '0';
      i.setAttribute('aria-label', 'Kolik ' + RES_CS[r] + ' poslat');
      i.addEventListener('input', () => read(r));
      i.addEventListener('blur', () => { if (!bad.has(r)) { i.value = want[r] ? window.fmtFull(want[r]) : ''; over.delete(r); draw(); } });
      ins[r] = i;
      const max = el('button', '', '»');
      max.type = 'button';
      max.title = 'Všechno: ' + fmt(avail(r)) + ' ' + RES_CS[r];
      max.setAttribute('aria-label', max.title);
      max.addEventListener('click', () => { i.value = window.fmtFull(avail(r)); read(r); });
      f.append(el('span', 'resource-icon ' + r + ' w-5 h-5 rounded flex-none'), i, max);
      fields.append(f);
    });

    // vybrané lodě znovu podle zadání, v pořadí kliknutí
    function refill() {
      const was = picks;
      picks = [];
      was.forEach((k) => {
        const s = ships.find((x) => x.k === k), n = haulShips(restFor(picks), s.unit, s.have, SHIP_EXTRA).n;
        set(k, n);
        if (n > 0) picks.push(k);
      });
      if (!picks.length && was.length) picks = was.slice(0, 1); // při přepisování čísla (prázdné pole) výběr lodi nezmizí
      draw();
    }
    // Klik: vybraná loď se odebere; když vybrané unesou vše, nová je nahradí; jinak doplní zbytek.
    const pick = (k) => {
      dirty = true;
      if (picks.includes(k)) { set(k, 0); picks = picks.filter((x) => x !== k); refill(); return; }
      if (!restFor(picks)) { picks.forEach((x) => set(x, 0)); picks = []; }
      picks.push(k);
      refill();
    };
    const draw = () => {
      const t = total(), rest = restFor(picks), foc = chips.contains(document.activeElement) ? document.activeElement.dataset.k : '';
      chips.replaceChildren(...(t ? ships : []).map((s) => {
        const on = picks.includes(s.k);
        const q = haulShips(rest || t, s.unit, s.have, SHIP_EXTRA);
        const b = el('button', chipCls + ' cgp-haul-c' + (on ? ' on' : ''));
        b.type = 'button';
        b.dataset.k = s.k;
        b.setAttribute('aria-pressed', String(on));
        const n = on ? cnt(s.k) : q.need;
        b.append(el('span', 'ship-icon ' + s.k + ' w-5 h-5 flex-none'), el('span', on ? '' : 'text-accent-blue', (on ? '✓ ' : '') + fmt(n)), el('span', '', s.name));
        if (!on && q.need > s.have) b.append(el('small', '', 'máš ' + fmt(s.have)));
        b.title = 'Nosnost 1 lodi ' + fmt(s.unit) + ' · na planetě ' + fmt(s.have);
        b.addEventListener('click', () => pick(s.k));
        return b;
      }));
      if (foc) chips.querySelector('[data-k="' + foc + '"]')?.focus();
      const out = [];
      if (bad.size) out.push(['cgp-miss', 'Nerozumím množství ' + [...bad].map((r) => RES_CS[r]).join(', ') + '. Napiš třeba 500k, 20M nebo 1,5B.']);
      over.forEach((r) => out.push(['cgp-soon', RES_CS[r][0].toUpperCase() + RES_CS[r].slice(1) + ' je na planetě jen ' + fmt(avail(r)) + '.']));
      if (!t) { if (!bad.size) out.push(['cgp-mut', 'Napiš, kolik čeho poslat, třeba 500k, 20M nebo 1,5B. Pak vybereš lodě.']); }
      else if (!picks.length) out.push(['cgp-mut', 'Celkem ' + fmt(t) + '. Klikni, čím to poslat.']);
      else if (rest) out.push(['cgp-soon', 'Zbývá ' + fmt(rest) + ': doplň další lodí.']);
      else out.push(['cgp-ok', '✓ Unese vše (' + fmt(t) + '). Suroviny se vyplní i v dalším kroku, odesíláš ty.']);
      msg.replaceChildren(...out.map(([c, x]) => el('div', c, x)));
    };

    open.addEventListener('click', () => {
      box.hidden = !box.hidden;
      open.setAttribute('aria-expanded', String(!box.hidden));
      if (box.hidden) return;
      draw();
      ins.metal.focus({ preventScroll: true });
      if (box.getBoundingClientRect().bottom > window.innerHeight - 200) open.scrollIntoView({ block: 'center' }); // místo i pro lodě, dole je lišta widgetů
    });
    box.append(fields, chips, msg);
    if (row) { row.append(open); row.after(box); } else {
      // planeta bez malých i velkých nákladních: řádek hry chybí
      const own = el('div', 'p-2 lg:p-3 border-t border-dark-600 bg-dark-900/40');
      own.append(open, box);
      const btns = document.getElementById('btn-step1-next')?.parentElement;
      if (!btns) return;
      btns.before(own);
    }
    // ruční změna počtu lodí, „Vymazat“, šablona: až ji hra zapíše, srovnat výběr
    const sync = (ev) => {
      if (box.contains(ev.target) || !picks.length) return;
      setTimeout(() => { if (!total()) return; picks = picks.filter((k) => cnt(k) > 0); draw(); }, 0);
    };
    ['click', 'input', 'change'].forEach((e) => step1.addEventListener(e, sync));

    // krok 2: vyplnit náklad, jakmile hráč vybere misi, která ho dovolí
    const ci = document.getElementById('cargo-inputs');
    if (!ci || typeof window.selectMission !== 'function' || typeof window.setResourceValue !== 'function' || typeof window.getCargoCapacity !== 'function') return;
    const note = el('div', 'cgp-haul-n');
    note.setAttribute('aria-live', 'polite');
    ci.after(note);
    const deutFree = () => (typeof window.getDeuteriumAvailableForCargo === 'function' ? window.getDeuteriumAvailableForCargo() : avail('deuterium'));
    const carry = () => {
      const kids = [];
      try { fill(kids); } finally { patch(note, kids); }
    };
    const fill = (kids) => {
      const cap = Number(window.getCargoCapacity()) || 0;
      if (ci.classList.contains('hidden') || !(cap > 0) || !total() || !picks.some((k) => cnt(k) > 0)) return;
      const cur = RES.reduce((a, r) => a + window.parseQtyK(document.getElementById('carry-' + r).value), 0);
      const fly = Math.max(0, deutFree());
      const now3 = () => RES.map((r) => window.parseQtyK(document.getElementById('carry-' + r).value)).join();
      if (dirty || !cur || now3() === auto) { // auto = vyplnil to doplněk; ruční úpravu nechat
        const o = fsCargo({ ...want, deuterium: Math.min(want.deuterium, fly) }, null, cap);
        if (now3() !== RES.map((r) => o[r]).join()) RES.forEach((r) => window.setResourceValue('carry-' + r, o[r]));
        if (typeof window.updateCargoRemaining === 'function') window.updateCargoRemaining();
        try { pendingCarry = null; } catch (e) { /* hra proměnnou nemá */ } // eslint-disable-line no-undef
        dirty = false;
        auto = now3();
      }
      const load = total() - Math.max(0, want.deuterium - fly);
      if (want.deuterium > fly) kids.push(el('div', 'cgp-soon', 'Deuteria naložíš nejvýš ' + fmt(fly) + ', zbytek spotřebuje let.'));
      if (load > cap) {
        const s = ships.find((x) => x.k === picks[picks.length - 1]);
        kids.push(el('div', 'cgp-miss', 'Vybrané lodě unesou jen ' + fmt(cap) + '. Vrať se a přidej ' + fmt(Math.ceil((load - cap) / s.unit)) + '× ' + s.name + '.'));
      }
    };
    const safe = () => { try { carry(); } catch (e) { console.warn('[CozmoGame Plus]', e); } };
    const orig = window.selectMission;
    window.selectMission = function () {
      const res = orig.apply(this, arguments);
      safe();
      return res;
    };
    const fuel = document.getElementById('info-fuel'); // jiný cíl nebo rychlost = jiné palivo
    if (fuel) new MutationObserver(safe).observe(fuel, { childList: true, characterData: true, subtree: true });
  }

  // ---------- Vlastní rozvržení Flotily ----------

  // Bloky panelu kroku do mřížky .cgp-lay. Přesouvá jen skutečné uzly hry (žádné kopie, klikání ani události za hráče).
  // defs: [{id, name, half?, lock?, gate?, find}] v pořadí hry; gate = prvek, jehož třída `hidden` blok schovává.
  function layoutGrid(panel, part, head, defs) {
    const def = new Map(defs.map((d) => [d.id, d]));
    let st = layoutMerge(loadLayout()[part], defs);
    const tiles = new Map(); // uzel bloku -> id
    const byId = new Map(); // id -> uzel bloku
    const moved = []; // [uzel, značka] pro návrat na místo hry
    const grid = el('div', 'cgp-lay');
    const ok = (n) => n instanceof Element && n !== panel && panel.contains(n) && !n.contains(head) && !head.contains(n) && !n.contains(grid)
      && ![...tiles.keys()].some((t) => t.contains(n) || n.contains(t));
    const take = (d) => {
      const n = d.find();
      if (!ok(n)) return null;
      const mark = document.createComment('cgp-lay:' + d.id);
      n.before(mark);
      moved.push([n, mark]);
      tiles.set(n, d.id);
      byId.set(d.id, n);
      return n;
    };
    const ghost = () => {
      for (const [n, id] of tiles) {
        const g = def.get(id).gate;
        n.classList.toggle('cgp-lay-ghost', !!(g && g.classList.contains('hidden')) || n.classList.contains('hidden') || n.hidden);
      }
    };
    const bars = new Map(); // uzel bloku -> {bar, half, hide}
    const sync = () => {
      for (const [n, id] of tiles) {
        const half = st.half.includes(id);
        const off = st.hidden.includes(id);
        n.classList.toggle('cgp-lay-h', half);
        n.classList.toggle('cgp-lay-w', !half);
        n.classList.toggle('cgp-lay-off', off);
        const b = bars.get(n);
        if (b) {
          b.half.textContent = half ? '↔ celá' : '↔ půl';
          b.half.title = half ? 'Přes celou šířku' : 'Na polovinu šířky';
          if (b.hide) b.hide.textContent = off ? 'ukázat' : 'skrýt';
        }
      }
      ghost();
    };
    const order = () => [...grid.children].filter((n) => tiles.has(n));
    const save = () => saveLayout(part, { order: st.order, half: st.half, hidden: st.hidden });
    // před první blok, který v uloženém pořadí následuje a už v mřížce stojí; jinak na konec
    const place = (n, id) => grid.insertBefore(n, st.order.slice(st.order.indexOf(id) + 1).map((x) => byId.get(x)).find((x) => x && x.parentNode === grid) || null);

    try {
      head.after(grid);
      for (const d of defs) take(d);
      for (const id of st.order) if (byId.has(id)) place(byId.get(id), id);
      // vyprázdněný obal (u kroku 2 #mission-details) před mřížku s nulovou výškou: posun hry na něj skončí na začátku mřížky
      for (const g of new Set(defs.map((d) => d.gate).filter(Boolean))) {
        if (!panel.contains(g) || g.contains(grid) || g.textContent.trim() || g.querySelector('input,select,textarea,button,img,svg,canvas,table')) continue;
        const mark = document.createComment('cgp-lay:gate');
        g.before(mark);
        moved.push([g, mark]);
        g.classList.add('cgp-lay-gate');
        grid.before(g);
      }
      sync();
    } catch (e) {
      for (const [n, mark] of moved) { if (mark.parentNode) mark.replaceWith(n); n.classList.remove('cgp-lay-w', 'cgp-lay-h', 'cgp-lay-off', 'cgp-lay-ghost', 'cgp-lay-gate'); }
      grid.remove();
      console.warn('[CozmoGame Plus]', e);
      return;
    }

    // hra schovává a ukazuje bloky třídou hidden: obnovují se jen třídy, nic se nepřesouvá
    const seen = new MutationObserver(ghost);
    const watchAttr = (n) => seen.observe(n, { attributes: true, attributeFilter: ['class', 'hidden'] });
    defs.forEach((d) => { if (d.gate) watchAttr(d.gate); });
    tiles.forEach((id, n) => watchAttr(n));

    // režim úprav
    let editing = false;
    const addBar = (n) => {
      const d = def.get(tiles.get(n));
      const btn = (text, act) => { const b = el('button', '', text); b.type = 'button'; if (act) b.dataset.act = act; return b; };
      const grip = btn('⠿');
      grip.className = 'cgp-lay-grip';
      grip.setAttribute('aria-label', 'Přesunout ' + d.name + ' (šipky)');
      grip.title = 'Táhni myší, nebo šipkami o jedno místo';
      const half = btn('', 'half');
      const hide = d.lock ? null : btn('', 'hide');
      const bar = el('div', 'cgp-lay-bar');
      bar.append(grip, el('b', '', d.name), el('span', 'cgp-lay-note', 'hra ho teď skrývá'), half, ...(hide ? [hide] : []));
      n.prepend(bar);
      bars.set(n, { bar, half, hide });
    };
    const tools = el('span', 'cgp-lay-tools');
    const bReset = el('button', '', 'Výchozí rozvržení');
    bReset.type = 'button';
    bReset.hidden = true;
    bReset.title = 'Vrátí pořadí a šířky bloků jako ve hře';
    const editText = () => (NARROW.matches ? '✎' : '✎ Rozvržení'); // na telefonu by se zalomilo na dva řádky
    const bEdit = el('button', '', editText());
    bEdit.setAttribute('aria-label', 'Rozvržení');
    bEdit.type = 'button';
    bEdit.setAttribute('aria-pressed', 'false');
    bEdit.title = 'Přeskládat bloky (jen přesouvá prvky hry)';
    tools.append(bReset, bEdit);
    head.append(tools);
    bEdit.addEventListener('click', () => {
      editing = !editing;
      grid.classList.toggle('cgp-lay-edit', editing);
      bEdit.textContent = editing ? '✓ Hotovo' : editText();
      bEdit.setAttribute('aria-label', editing ? 'Hotovo' : 'Rozvržení');
      bEdit.setAttribute('aria-pressed', String(editing));
      bReset.hidden = !editing;
      if (editing) tiles.forEach((id, n) => addBar(n));
      else { bars.forEach((b) => b.bar.remove()); bars.clear(); }
      sync();
    });
    bReset.addEventListener('click', () => {
      saveLayout(part, {});
      st = layoutMerge({}, defs);
      for (const id of st.order) if (byId.has(id)) grid.append(byId.get(id));
      sync();
    });
    const reorder = () => { st.order = layoutReorder(st.order, order().map((n) => tiles.get(n))); save(); };
    grid.addEventListener('click', (e) => {
      const b = editing && e.target.closest('.cgp-lay-bar button[data-act]');
      if (!b) return;
      const id = tiles.get(b.closest('.cgp-lay-bar').parentElement);
      if (!id) return;
      const key = b.dataset.act === 'half' ? 'half' : 'hidden';
      if (key === 'hidden' && def.get(id).lock) return;
      st[key] = st[key].includes(id) ? st[key].filter((x) => x !== id) : [...st[key], id];
      save();
      sync();
    });

    // tažení za ⠿: blok se vymění s blokem pod kurzorem (lastT brání kmitání), posluchače na window jen během tažení
    const tileOf = (n) => { while (n && n.parentElement !== grid) n = n.parentElement; return n && tiles.has(n) ? n : null; };
    let drag = null;
    let lastT = null;
    const move = (e) => {
      const t = tileOf(document.elementFromPoint(e.clientX, e.clientY));
      if (!t || t === drag) { lastT = null; return; }
      if (t === lastT) return;
      lastT = t;
      const k = [...grid.children];
      if (k.indexOf(drag) < k.indexOf(t)) t.after(drag); else t.before(drag);
    };
    const drop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      drag.classList.remove('cgp-lay-drag');
      drag = null;
      reorder();
    };
    grid.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const t = editing && !drag && e.target.closest('.cgp-lay-grip') && tileOf(e.target);
      if (!t) return;
      e.preventDefault();
      drag = t;
      lastT = null;
      t.classList.add('cgp-lay-drag');
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', drop);
      window.addEventListener('pointercancel', drop);
    });
    grid.addEventListener('keydown', (e) => {
      const g = editing && e.target.closest('.cgp-lay-grip');
      const t = g && tileOf(g);
      if (!t) return;
      const k = order();
      const i = k.indexOf(t);
      if (/^Arrow(Up|Left)$/.test(e.key)) { if (i > 0) k[i - 1].before(t); } else if (/^Arrow(Down|Right)$/.test(e.key)) { if (i < k.length - 1) k[i + 1].after(t); } else return;
      e.preventDefault();
      g.focus(); // přesun uzlu bere fokus
      reorder();
    });

    // CG+ blok, který vznikne později (např. odpočet vlny) přímo v panelu nebo v mřížce, se zařadí podle uloženého pořadí
    const late = new MutationObserver(() => {
      const add = defs.filter((d) => !byId.has(d.id) && ok(d.find()));
      if (!add.length) return;
      late.disconnect(); // vlastní přesuny nesmí spustit další kolo
      try {
        for (const d of add) {
          const n = take(d);
          if (!n) continue;
          place(n, d.id);
          watchAttr(n);
          if (editing) addBar(n);
        }
        sync();
      } catch (e) { console.warn('[CozmoGame Plus]', e); }
      lookLate();
    });
    const lookLate = () => { late.observe(panel, { childList: true }); late.observe(grid, { childList: true }); };
    lookLate();
  }

  // Flotila: krok 2 „Cíl a mise“ do mřížky bloků
  function fleetLayout() {
    const guard = (f) => { try { f(); } catch (e) { console.warn('[CozmoGame Plus]', e); } }; // chyba jednoho kroku nesmí zastavit druhý
    guard(fleetLayout1);
    guard(fleetLayout2);
  }

  // Flotila: krok 1 „Vyberte lodě“ do mřížky bloků
  function fleetLayout1() {
    const byId = (x) => document.getElementById(x);
    const step1 = byId('step-1');
    const panel = step1 && step1.querySelector(':scope > div');
    if (!panel || !panel.firstElementChild) return;
    const topUnder = (n) => {
      while (n && n.parentElement !== panel) n = n.parentElement;
      return n || null;
    };
    const ships = () => topUnder(byId('ship-small_cargo'));
    layoutGrid(panel, 'fleet1', panel.firstElementChild, [
      { id: 'ships', name: 'Lodě', lock: true, find: ships },
      { id: 'cap', name: 'Nosnost', find: () => {
        const s = ships(); // nosnost nesmí splynout s blokem lodí
        return [...panel.children].find((c) => c !== s && c !== panel.firstElementChild && c.querySelector('button .ship-icon')) || null;
      } },
      { id: 'api', name: 'API', find: () => topUnder(document.querySelector('[onclick^="copyFleetApiKey"]')) },
      { id: 'btns', name: 'Tlačítka', lock: true, find: () => topUnder(byId('btn-step1-next')) },
    ]);
  }

  // Flotila: krok 2 „Cíl a mise“ do mřížky bloků
  function fleetLayout2() {
    const byId = (x) => document.getElementById(x);
    const step2 = byId('step-2');
    const panel = step2 && step2.querySelector(':scope > div');
    if (!panel || !panel.firstElementChild) return;
    // dítě společného předka prvků a a b, které obsahuje a (sloupce Briefing / Suroviny)
    const branch = (a, b) => {
      const x = byId(a);
      const y = byId(b);
      if (!x || !y) return null;
      let n = x;
      while (n.parentElement && !n.parentElement.contains(y)) n = n.parentElement;
      return n.parentElement ? n : null;
    };
    const cil = () => {
      const b = byId('planet-shortcut');
      let n = byId('target-galaxy')?.closest('.grid');
      while (n && !n.contains(b)) n = n.parentElement?.closest('.grid');
      return n || null;
    };
    const gate = byId('mission-details');
    layoutGrid(panel, 'fleet2', panel.firstElementChild, [
      { id: 'cil', name: 'Cíl', lock: true, find: cil },
      { id: 'mise', name: 'Typ mise', lock: true, find: () => byId('mission-buttons')?.parentElement || null },
      { id: 'acs', name: 'ACS svaz', gate, find: () => byId('acs-union-section') },
      { id: 'hold', name: 'Doba obrany', gate, find: () => byId('hold-duration-section') },
      { id: 'speed', name: 'Rychlost flotily', lock: true, gate, find: () => byId('speed-value')?.parentElement || null },
      { id: 'brief', name: 'Briefing', half: true, lock: true, gate, find: () => branch('info-arrival', 'carry-metal') },
      { id: 'res', name: 'Suroviny k převozu', half: true, lock: true, gate, find: () => branch('carry-metal', 'info-arrival') },
      { id: 'wave', name: 'Odpočet vlny', find: () => document.querySelector('#step-2 div.cgp-wt') }, // div = box odpočtu; table.cgp-wt jsou tabulky fleetTarget
      { id: 'send', name: 'Odeslat', lock: true, find: () => byId('btn-send')?.parentElement || null },
    ]);
  }

  // ---------- N2: varování při útoku s letem nad 6 h ----------

  // Flotila: varování pod tlačítky misí, jen když hrozí problém.
  function fleetGuard() {
    const btns = document.getElementById('mission-buttons');
    if (!btns || typeof window.selectMission !== 'function') return;
    let mission = '';
    const box = el('div', 'cgp-guard');
    box.setAttribute('role', 'status');
    btns.after(box);
    const update = () => {
      if (!mission) { try { mission = String(selectedMission || ''); } catch (e) { /* hra proměnnou nemá */ } } // eslint-disable-line no-undef
      const msgs = [];
      const secs = parseClock(document.getElementById('info-flight-time')?.textContent || '');
      if (/attack|acs/i.test(mission) && secs > 6 * 3600) {
        msgs.push(['warn', 'Let trvá ' + fmtDur(secs / 3600), 'Útok nad 6 h na aktivního hráče může hra brát jako zdržování (pravidlo č. 3). U neaktivního hráče (I) to nevadí.']);
      }
      box.replaceChildren(...msgs.map(([cls, head, text]) => {
        const d = el('div', 'cgp-g ' + cls);
        d.append(el('b', '', head), el('span', '', text));
        return d;
      }));
    };
    const orig = window.selectMission;
    window.selectMission = function (key) {
      const out = orig.apply(this, arguments);
      mission = String(key || '');
      try { update(); } catch (e) { console.warn('[CozmoGame Plus]', e); }
      return out;
    };
    ['target-galaxy', 'target-system', 'target-position'].forEach((id) => document.getElementById(id)?.addEventListener('input', update));
    const ft = document.getElementById('info-flight-time');
    if (ft) new MutationObserver(update).observe(ft, { childList: true, characterData: true, subtree: true });
    update(); // cíl a mise mohou být předvyplněné z odkazu (bez události input)
  }

  // ---------- horní lišta: odznak „aktivní“ + čas serveru česky ----------

  function topbar() {
    const wiki = document.querySelector('a[title="Wiki"]');
    if (wiki && !document.getElementById('cgp-badge')) {
      const ver = typeof GM_info !== 'undefined' && GM_info.script ? ' ' + GM_info.script.version : ''; // eslint-disable-line no-undef
      const badge = el('button', 'cgp-badge');
      badge.id = 'cgp-badge';
      badge.type = 'button';
      badge.title = 'CozmoGame Plus je aktivní. Klikni pro nastavení.';
      badge.append(el('span', 'cgp-dot'), el('span', '', 'CG+'), el('span', 'cgp-ver', ver.trim()));
      badge.addEventListener('click', openSettings);
      wiki.parentElement.append(badge);
      // Vlevo název hry s odkazem do lobby (bere adresu z loga v menu), Wiki a Pravidla jen jako ikony
      const lobby = document.querySelector('aside a[href*="/lobby"]');
      if (lobby) {
        const name = el('a', '', 'Cozmo');
        name.append(el('span', '', 'Game'));
        name.setAttribute('aria-label', 'CozmoGame, lobby');
        name.id = 'cgp-name';
        name.href = lobby.href;
        name.title = 'Lobby CozmoGame';
        wiki.parentElement.prepend(name);
      }
      wiki.parentElement.classList.add('cgp-top');
      // Nastavení změněné v jiné kartě: otevřené okno se načte znovu, jinak by dalším kliknutím vrátilo starý stav
      onStored(SET_KEY, () => { const s = document.querySelector('.cgp-set'); if (s) { s.remove(); openSettings(); } });
    }
    if (!isOn('clock')) return;
    // Hra přepisuje #server-time každou sekundu, proto ho schováme a vedle ukážeme vlastní.
    // Čas bereme z hodin hry (stejné pásmo jako časy flotil), jen ho přeformátujeme.
    const st = document.getElementById('server-time');
    if (!st || typeof window.fmtTime !== 'function') return;
    const mine = el('span', 'tabular-nums');
    mine.id = 'cgp-server-time';
    st.style.display = 'none';
    st.after(mine);
    const holder = st.parentElement;
    const tick = () => {
      let text;
      try { text = window.fmtTime(getServerNow(), 'datetime'); } catch (e) { text = st.textContent; } // eslint-disable-line no-undef
      mine.textContent = NARROW.matches ? text.slice(11) || text : czDateTime(text); // na telefonu by datum zalomilo lištu
      holder.setAttribute('data-tooltip', 'Čas serveru · tvůj čas ' + new Date().toLocaleTimeString('cs-CZ'));
    };
    tick();
    every(1000, tick); // jen překreslení hodin, žádný dotaz na server
  }

  // ---------- N18: lišta sledovaných útoků (každá stránka s lištou flotil) ----------
  // Jen čte lištu flotil, špionáž a stránku Flotila a hlídá čas. Recyklátory posílá hráč sám: odkaz otevře Flotilu
  // s misí Sběr trosek a vypočteným počtem. Recyklátory se plánují JEDNOU NA CÍL k první vlně: trosky vzniknou
  // v první bitvě, sběrné vlny je nepřidají; když recyklátory na cíl už letí (nebo se vracejí), nic dalšího nechce.
  const ATKP_KEY = 'cgplus:atkp:' + UNI;
  function attackPanel() {
    const bar = document.getElementById('fleet-bar');
    if (!bar) return;
    const rung = {}; // ohlášeno na téhle stránce: při plném úložišti by se pípání opakovalo každou vteřinu
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    const cfg = () => {
      const o = loadObj(ATKP_KEY);
      const lead = Number(o.lead);
      return {
        lead: lead >= 0 && lead <= 30 ? lead : 2,
        auto: o.auto !== false, // 📌 sledovat útok po odeslání ze stránky Flotila
        recV: Number(o.recV) > 0 ? Number(o.recV) : 0, // rychlost recyklátoru (ze stránky Flotila)
        seen: obj(o.seen),
        pins: obj(o.pins), // sledované útoky { fleetId: dopad }
        ep: obj(o.ep), // { cíl: [id flotil této sady útoků] } – viz atkEpoch
        pend: Array.isArray(o.pend) ? o.pend.filter((p) => p && typeof p.to === 'string' && p.at > 0 && p.t > 0) : [], // odeslané, čekají na řádek v liště
      };
    };
    const save = (patch) => saveObj(ATKP_KEY, { ...loadObj(ATKP_KEY), ...patch });
    const now = () => { try { return getServerNow().getTime(); } catch (e) { return Date.now(); } }; // eslint-disable-line no-undef
    const clock = (ms) => { try { return window.fmtTime(new Date(ms), 'time'); } catch (e) { return new Date(ms).toLocaleTimeString('cs-CZ'); } };
    const left = (ms) => {
      const sec = Math.max(0, Math.round(ms / 1000));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec % 60).padStart(2, '0');
    };
    const xyz = (k) => k.split(':').map(Number);
    // stránka Flotila: rychlost recyklátoru z bubliny karty („Rychlost 18.785“)
    if (PAGE === 'fleet') {
      const tip = document.querySelector('.fleet-ship-card[data-ship-type="recycler"]')?.getAttribute('data-tooltip-rich') || '';
      const tpl = document.createElement('template'); // inertní: nic se nespustí ani nenačte
      tpl.innerHTML = tip;
      const v = parseNum((/Rychlost\s*([\d.,\s]+)/.exec(tpl.content.textContent || '') || [])[1] || '');
      if (v > 0 && v !== cfg().recV) save({ recV: v });
    }
    const recHref = (from, to, n) => harvHref(planetAt(from), to, n);
    let ac;
    const beep = () => {
      try {
        ac = ac || new AudioContext();
        [0, 0.35].forEach((d) => { const o = ac.createOscillator(); const g = ac.createGain(); o.frequency.value = 880; g.gain.value = 0.06; o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.2); });
      } catch (e) { /* prohlížeč bez zvuku */ }
    };
    const pinKey = (f) => f.id || String(f.at);
    const baseTitle = document.title;

    // útoky seskupené podle cíle; recyklátory k první vlně, jednou na cíl
    const plan = (c, t) => {
      const rows = fleetRows();
      const goIds = new Set(rows.filter((f) => !f.back).map((f) => f.id));
      const ids = new Set();
      const atks = rows.filter((f) => f.atk && !f.ally && !f.back && f.at > t - 60000)
        .filter((f) => { const id = pinKey(f); if (ids.has(id)) return false; ids.add(id); return true; })
        .sort((a, b) => a.at - b.at);
      const isRec = (f) => !f.atk && (/trosek|recycl|harvest/i.test(f.mission) || f.shipN.recycler > 0);
      const ep = atkEpoch(c.ep, rows, new Set(atks.map((f) => f.to)), isRec);
      const spyDb = peekObj(SPYDB_KEY);
      const units = peekObj(UNITS_KEY);
      const by = new Map();
      atks.forEach((f) => { if (!by.has(f.to)) by.set(f.to, []); by.get(f.to).push(f); });
      const groups = [...by.entries()].map(([to, waves]) => {
        const first = waves[0];
        const from = first.from;
        const sec = c.recV ? flightSec(cgDist(xyz(from), xyz(to), galN()), c.recV, fleetK()) : 1020;
        const deb = debrisRec(aliSpy(to) || spyDb[to], units, SHIP_EXTRA, meIn(first, to), debRate(to).full);
        const recsGo = rows.filter((f) => isRec(f) && !f.back && f.to === to);
        const mine = new Set(ep[to]); // vracející se flotila ze staršího útoku na stejný cíl se nepočítá
        const recsBack = rows.filter((f) => isRec(f) && f.back && f.to === to && !goIds.has(f.id) && mine.has(f.id)); // už sbírají / vracejí se
        const hit = rows.some((f) => f.atk && f.back && f.to === to && !goIds.has(f.id) && mine.has(f.id)); // první vlna už dopadla
        const done = recsGo.length > 0 || recsBack.length > 0;
        const recN = recsGo.reduce((s, f) => s + (f.shipN.recycler || f.n || 0), 0);
        const p = recPlan(first.at, t, sec, c.lead);
        const state = hit ? 'after' : p.state;
        const early = !hit && recsGo.length > 0 && recsGo.every((f) => f.at < first.at); // dorazí před bitvou → prázdné
        return { to, from, waves, first, sec, exact: !!c.recV, deb, recsGo, recsBack, recN, hit, done, early, sendAt: p.sendAt, state, pinned: waves.some((f) => c.pins[pinKey(f)]) };
      }).sort((a, b) => a.first.at - b.first.at);
      return { rows, atks, groups, ep };
    };

    const tick = () => {
      const c = cfg();
      const t = now();
      const { atks, groups, ep } = plan(c, t);
      if (JSON.stringify(ep) !== JSON.stringify(c.ep)) save({ ep });
      // odeslané ze stránky Flotila → sledovat, jakmile se objeví v liště (stejný cíl, dopad ±5 s)
      if (c.pend.length) {
        const pins = { ...c.pins };
        let used = false;
        const rest = c.pend.filter((p) => {
          const f = atks.find((x) => x.to === p.to && Math.abs(x.at - p.at) <= 5000);
          if (f) { pins[pinKey(f)] = f.at; used = true; return false; }
          return p.t > t - 900000;
        });
        if (used || rest.length !== c.pend.length) { save({ pins, pend: rest }); c.pins = pins; c.pend = rest; groups.forEach((g) => { g.pinned = g.waves.some((f) => pins[pinKey(f)]); }); }
      }
      // upozornění: jednou na cíl a stav (pípnutí + oznámení prohlížeče, když je povolené)
      const seen = { ...c.seen, ...rung };
      let changed = false;
      const wants = (g) => !g.done && !g.hit && (g.state === 'prep' || g.state === 'send') && g.pinned;
      groups.filter(wants).forEach((g) => {
        const k = g.to + ':' + pinKey(g.first) + ':' + g.state;
        if (seen[k]) return;
        seen[k] = rung[k] = g.first.at;
        changed = true;
        beep();
        try {
          if (window.Notification && Notification.permission === 'granted') new Notification('♻ ' + (g.state === 'prep' ? 'Připrav recyklátory' : 'Pošli recyklátory teď'), { body: 'Cíl [' + g.to + ']' + (g.deb.n ? ' · ' + fmt(g.deb.n) + ' recyklátorů' : '') + ' · útok dopadne v ' + clock(g.first.at), tag: 'cgp-' + k });
        } catch (e) { /* bez oznámení */ }
      });
      Object.keys(seen).forEach((k) => { if (!(seen[k] > t - 3600000)) { delete seen[k]; delete rung[k]; changed = true; } }); // starší než hodina pryč
      if (changed) save({ seen });
      const title = (groups.some(wants) ? '♻ ' : '') + baseTitle;
      if (document.title !== title) document.title = title;

      const gsig = (g) => [g.to, g.waves.map((f) => f.at), g.state, g.done, g.early, g.recN, g.deb.n, g.sec];
      const pins = { ...c.pins };
      let pch = false;
      Object.keys(pins).forEach((k) => { if (!(pins[k] > t - 3600000)) { delete pins[k]; pch = true; } }); // hodinu po dopadu pryč
      if (pch) save({ pins });
      pinButtons(c);
      drawStrip(c, groups, t, gsig);
      drawBrief(c, groups, t);
    };
    const cd = (ms) => { const x = el('b', 'tabular-nums'); x.dataset.cd = String(ms); return x; };
    const recInfo = (g) => 'let ' + left(g.sec * 1000) + (g.exact ? '' : ' (odhad – otevři jednou stránku Flotila)') + (g.deb.debris > 0 ? ' · trosky ~' + short(g.deb.debris) : ' · trosky neznám (chybí špionáž)');
    const doneText = (g) => (g.recsGo.length
      ? '♻ Recyklátory letí ✓ ' + (g.recN ? fmt(g.recN) + ' ks' : '') + ' · dopad ' + clock(Math.min(...g.recsGo.map((f) => f.at))) + (g.deb.n > g.recN && g.recN ? ' · odhad potřeba ' + fmt(g.deb.n) : '')
      : '♻ Recyklátory už sbíraly ✓ (vracejí se)');
    const leadInput = (c) => {
      const i = el('input', '');
      i.type = 'number';
      i.min = '0';
      i.max = '30';
      i.value = String(c.lead);
      i.setAttribute('aria-label', 'Upozornit kolik minut předem');
      i.addEventListener('change', () => { const v = Number(i.value); if (v >= 0 && v <= 30) save({ lead: v }); tick(); });
      return i;
    };
    // 📌 v řádcích útoků v Pohybech flotil (hra řádky překresluje, proto se doplňuje při každém tiku)
    const pinButtons = (c) => bar.querySelectorAll('.fleet-row').forEach((r) => {
      if (!r.querySelector(ATK_IC) || r.querySelector('img[src*="fleet-movement/left"]')) return;
      const own = () => readFleet(r).find((f) => f && !f.ally); // ve svazu jen moje flotila; číslo hlavičky patří prvnímu hráči
      const id = r.hasAttribute('onclick') ? own()?.id : r.getAttribute('data-fleet-id');
      const col = r.querySelector('.grid > div');
      if (!id || !col) return;
      let b = r.querySelector('.cgp-pin');
      if (!b) {
        b = el('button', 'cgp-pin', '📌');
        b.type = 'button';
        b.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const f = own();
          const pins = { ...cfg().pins };
          if (pins[id]) delete pins[id]; else if (f) pins[id] = f.at;
          save({ pins });
          tick();
        });
        col.append(b);
      }
      const on = !!c.pins[id];
      const tt = on ? 'Nesledovat na liště útoků' : 'Sledovat na liště útoků (kdy poslat ♻)';
      b.classList.toggle('cgp-pin-on', on);
      if (b.title !== tt) { b.title = tt; b.setAttribute('aria-label', tt); b.setAttribute('aria-pressed', String(on)); }
    });
    // lišta nad Pohyby flotil: sledované cíle na společné ose času (teď → poslední dopad)
    const strip = el('div', 'cgp-atkbar');
    strip.hidden = true;
    bar.before(strip);
    const chip = el('button', 'cgp-atk-chip cgp-atk-chip2');
    chip.type = 'button';
    chip.title = 'Ukázat Sledované útoky';
    chip.hidden = true;
    chip.addEventListener('click', () => set({ collapsed: false }));
    atkDock().append(chip);
    let ssig = '', view = panelView('bar');
    const set = (o) => { view = { ...view, ...o }; saveLayout('bar', view); tick(); (view.collapsed ? chip : strip.querySelector('button'))?.focus(); };
    onStored(LAYOUT_KEY, () => { view = panelView('bar'); tick(); });
    const STEPS = [5, 10, 15, 30, 60, 120, 240];
    const drawStrip = (c, groups, t, gsig) => {
      const pl = groups.filter((g) => g.pinned);
      put(strip, 'hidden', !pl.length || view.collapsed);
      put(chip, 'hidden', !pl.length || !view.collapsed);
      if (!pl.length) return;
      const maxAt = Math.max(...pl.map((g) => Math.max(...g.waves.map((f) => f.at), ...g.recsGo.map((f) => f.at))));
      const step = STEPS.find((m) => (maxAt - t) / 60000 / m <= 7) || 480;
      const span = Math.max(4, Math.ceil((maxAt - t + 120000) / (step * 60000))) * step * 60000;
      const x = (ms) => Math.max(0, Math.min(100, ((ms - t) / span) * 100));
      const s2 = JSON.stringify([view, span, c.lead, pl.map(gsig)]);
      if (s2 !== ssig && !strip.querySelector('input:focus')) { ssig = s2; renderStrip(c, pl, span, step); } // rozepsané „min předem“ nepřekreslit
      strip.querySelectorAll('[data-x]').forEach((m) => { m.style.left = x(Number(m.dataset.x)) + '%'; });
      strip.querySelectorAll('[data-x2]').forEach((m) => { m.style.right = (100 - x(Number(m.dataset.x2))) + '%'; });
      [...strip.querySelectorAll('[data-cd]'), ...chip.querySelectorAll('[data-cd]')].forEach((m) => { m.textContent = left(Number(m.dataset.cd) - t); });
    };
    const renderStrip = (c, pl, span, step) => {
      if (view.collapsed) {
        const next = pl.reduce((a, g) => (g.first.at < a.first.at ? g : a)), due = pl.some((g) => !g.done && g.state === 'send');
        chip.classList.toggle('cgp-atk-due', due);
        chip.replaceChildren('⚔ Sledované útoky ' + pl.length + ' · ', next.hit ? 'dopadlo' : cd(next.first.at), due ? ' · ♻ ODESLAT' : '');
        strip.replaceChildren();
        return;
      }
      const head = el('div', 'cgp-atkbar-h');
      head.append(el('b', '', '⚔ Sledované útoky'), el('span', '', '· osa ' + Math.round(span / 60000) + ' min · upozornit'), leadInput(c), el('span', '', 'min předem'),
        panelTgl(view.compact ? 'větší' : 'menší', view.compact ? 'Ukázat časovou osu' : 'Zmenšit na štítky', () => set({ compact: !view.compact })), panelTgl('▴ skrýt', 'Skrýt na všech stránkách, zůstane jen štítek', () => set({ collapsed: true })));
      const sc = el('div', 'cgp-atkbar-sc');
      for (let m = 0; m * 60000 <= span; m += step) { const x = el('span', '', m ? '+' + m : 'teď'); x.style.left = ((m * 60000) / span) * 100 + '%'; sc.append(x); }
      const mk = (ms, txt, tip, cls) => { const m = el('span', 'cgp-atkbar-mk' + (cls ? ' ' + cls : ''), txt); m.dataset.x = String(ms); m.title = tip; return m; };
      const lanes = pl.map((g) => {
        const lb = el('div', 'cgp-atkbar-lb');
        lb.append(el('b', '', '[' + g.to + ']'), el('span', '', (g.waves.length > 1 ? ' ' + g.waves.length + '×' : '') + ' ⚔ '), cd(g.first.at));
        lb.title = plural(g.waves.length, 'útok', 'útoky', 'útoků') + ' z [' + g.from + '] · dopady ' + g.waves.map((f) => clock(f.at)).join(', ') + ' · ♻ ' + recInfo(g);
        const tr = el('div', 'cgp-atkbar-tr');
        if (!g.done && !g.hit) {
          const w = el('div', 'cgp-atkbar-win');
          w.dataset.x = String(g.sendAt);
          w.dataset.x2 = String(g.first.at);
          w.title = 'Recyklátory odeslané v tomto úseku dorazí po bitvě';
          const tp = el('span', 'cgp-atkbar-tip', clock(g.sendAt).slice(0, 5));
          tp.dataset.x = String(g.sendAt);
          tr.append(w, tp, mk(g.sendAt, '♻', 'Poslat recyklátory v ' + clock(g.sendAt) + ' (' + recInfo(g) + ')'));
        }
        g.recsGo.forEach((f) => tr.append(mk(f.at, '♻', 'Recyklátory dorazí v ' + clock(f.at) + (g.early ? ' – před bitvou, odletí prázdné!' : ''), g.early ? 'cgp-atkbar-bad' : 'cgp-atkbar-fly')));
        tr.append(el('div', 'cgp-atkbar-now'), ...g.waves.map((f, i) => mk(f.at, '⚔', (i ? 'Vlna ' + (i + 1) : 'Útok') + ' dopadne v ' + clock(f.at), i ? 'cgp-atkbar-wave' : '')));
        let act;
        if (g.done) {
          act = el('span', 'cgp-atkbar-go ' + (g.early ? 'late' : 'ok'), g.early ? '⚠ ♻ před bitvou' : g.recsGo.length ? '♻ letí ✓' + (g.recN ? ' ' + short(g.recN) : '') : '♻ sesbíráno ✓');
          act.title = doneText(g);
        } else {
          act = el('a', 'cgp-atkbar-go ' + g.state);
          act.href = recHref(g.from, g.to, g.deb.n);
          act.title = 'Otevře Flotilu: cíl [' + g.to + '], Sběr trosek' + (g.deb.n ? ', ' + fmt(g.deb.n) + ' recyklátorů' : ' (počet doplníš)') + ' z [' + g.from + ']. Odesíláš ty. ' + recInfo(g);
          if (g.state === 'wait' || g.state === 'prep') act.append(g.state === 'prep' ? '♻ připrav ' : '♻ za ', cd(g.sendAt));
          else act.append(g.state === 'send' ? '♻ ODESLAT' : '♻ Odeslat');
          if (g.deb.n) act.append(' · ' + short(g.deb.n));
        }
        const un = el('button', 'cgp-atkbar-x', '×');
        un.type = 'button';
        un.title = 'Přestat sledovat';
        un.setAttribute('aria-label', 'Přestat sledovat [' + g.to + ']');
        un.addEventListener('click', () => { const pins = { ...cfg().pins }; g.waves.forEach((f) => { delete pins[pinKey(f)]; }); save({ pins }); tick(); });
        if (view.compact) { const s = el('span', 'cgp-atk-c'); s.title = lb.title; s.append(...lb.childNodes, ' ', act); return s; }
        const end = el('div', 'cgp-atkbar-end');
        end.append(act, un);
        const ln = el('div', 'cgp-atkbar-l');
        ln.append(lb, tr, end);
        return ln;
      });
      if (view.compact) { const l = el('div', 'cgp-atkbar-cs'); l.append(...lanes); strip.replaceChildren(head, l); } else strip.replaceChildren(head, sc, ...lanes);
    };

    // stránka Flotila, krok Mise: recyklátory pro útok, který se chystáš odeslat; 📌 ho po odeslání sleduje sám
    const send = PAGE === 'fleet' ? document.getElementById('btn-send') : null;
    const brief = el('div', 'cgp-recb');
    brief.hidden = true;
    const bTitle = el('span', '', '♻ Recyklátory pro tento útok');
    const bAuto = el('input', 'bg-dark-900 border border-dark-500 rounded text-accent-blue focus:ring-1 focus:ring-accent-blue');
    bAuto.type = 'checkbox';
    bAuto.addEventListener('change', () => { save({ auto: bAuto.checked }); });
    const bLab = el('label', '');
    bLab.title = 'Po kliknutí na Odeslat se útok sám přidá na lištu sledovaných útoků.';
    bLab.append(bAuto, el('span', '', '📌 Sledovat po odeslání'));
    const bHead = el('div', 'cgp-recb-h');
    bHead.append(bTitle, bLab);
    const bBig = el('div', 'cgp-recb-big');
    const bSub = el('div', 'cgp-recb-sub');
    brief.append(bHead, bBig, bSub);
    const briefTarget = (t) => {
      let mission = '';
      try { mission = String(selectedMission || ''); } catch (e) { /* hra proměnnou nemá */ } // eslint-disable-line no-undef
      const to = ['target-galaxy', 'target-system', 'target-position'].map((id) => document.getElementById(id)?.value || '').join(':');
      const at = srvMs(document.getElementById('info-arrival')?.textContent || '');
      const from = coordKey(activePlanet().label);
      return /attack|outpost/.test(mission) && /^[1-9]\d*:\d+:\d+$/.test(to) && at > t && from ? { to, from, at, mission } : null;
    };
    if (send) {
      send.before(brief);
      send.parentElement.classList.add('cgp-recw');
      // jen si zapíše, co odesíláš; odeslání dělá hra po tvém kliknutí
      send.addEventListener('click', () => {
        const c = cfg();
        const b = briefTarget(now());
        if (c.auto && b) save({ pend: [...c.pend.filter((p) => p.t > now() - 900000), { to: b.to, at: b.at, t: now() }].slice(-30) });
      }, true);
    }
    const drawBrief = (c, groups, t) => {
      if (!send) return;
      const b = briefTarget(t);
      put(brief, 'hidden', !b);
      if (!b) return;
      if (document.activeElement !== bAuto) bAuto.checked = c.auto;
      const g = groups.find((x) => x.to === b.to && (x.first.at < b.at - 5000 || x.hit));
      if (g) {
        bTitle.textContent = '♻ Na [' + b.to + '] už letí útok';
        bBig.textContent = g.done ? doneText(g) : '♻ Recyklátory se plánují k 1. vlně (dopad ' + clock(g.first.at) + ')' + (g.hit ? '' : g.sendAt <= t ? ' · pošli je hned' : ' · poslat v ' + clock(g.sendAt));
        bSub.textContent = 'Tento útok je další vlna; recyklátory pro něj znovu posílat nemusíš.';
        return;
      }
      const sec = c.recV ? flightSec(cgDist(xyz(b.from), xyz(b.to), galN()), c.recV, fleetK()) : 1020;
      const sel = typeof window.getSelectedShips === 'function' ? window.getSelectedShips() : null; // lodě, které právě vybíráš
      const deb = debrisRec(aliSpy(b.to) || loadObj(SPYDB_KEY)[b.to], loadObj(UNITS_KEY), SHIP_EXTRA, sel && !/acs/.test(b.mission) ? { fleet: sel, tech: loadObj(TECH_KEY) } : null, debRate(b.to).full);
      const plan0 = recPlan(b.at, t, sec, c.lead).sendAt, sendAt = Math.max(t, plan0); // recyklátory letí déle než útok: čas odeslání už minul
      bTitle.textContent = '♻ Recyklátory pro tento útok';
      bBig.textContent = (deb.n ? fmt(deb.n) + ' ks' : 'počet ?') + ' · let ' + left(sec * 1000) + (plan0 <= t ? ' · pošli hned po útoku' : ' · poslat v ' + clock(sendAt));
      bSub.textContent = 'dorazí ' + clock(sendAt + sec * 1000) + ', ' + (plan0 <= t ? left(sendAt + sec * 1000 - b.at) : Math.round((sendAt + sec * 1000 - b.at) / 1000) + ' s') + ' po bitvě · ' + (deb.debris > 0 ? 'trosky ' + (deb.sure ? 's tvými ztrátami ' : '') + '~' + short(deb.debris) : 'trosky neznám (chybí špionáž cíle)') + (c.recV ? '' : ' · doba letu odhadem');
    };
    tick();
    every(1000, tick, true); // jen přepočet času z lišty a ze stránky, nic nenačítá
  }

  // ---------- Hlídka útoků (1.22.0): okno, zvuk, Discord; horní lišta (1.23.0). Obnovení stránky odebráno (1.30.3). ----------
  // Aktualizace: malý soubor s hlavičkou (meta.js) z GitHubu. Jen číslo verze, nic se neinstaluje samo.
  const REPO_URL = 'https://github.com/JacobL-dot/cozmo-plus';
  const REPO_RAW = 'https://raw.githubusercontent.com/JacobL-dot/cozmo-plus/main/cozmo-plus.user.js';
  const REPO_META = 'https://raw.githubusercontent.com/JacobL-dot/cozmo-plus/main/cozmo-plus.meta.js';
  const UPD_KEY = 'cgplus:upd';
  const MY_VER = typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : ''; // eslint-disable-line no-undef
  let updState = (() => { try { const o = JSON.parse(localStorage.getItem(UPD_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } })();
  const updNewer = () => !!(updState && updState.ver && verNewer(MY_VER, updState.ver));
  const paintUpd = () => {
    const b = document.getElementById('cgp-badge');
    if (!b) return;
    const nv = updNewer();
    b.querySelector('.cgp-dot')?.classList.toggle('upd', nv);
    b.title = nv ? 'Je nová verze ' + updState.ver + '. Klik: Nastavení → Kurz, záloha, verze.' : 'CozmoGame Plus je aktivní. Klik pro nastavení.';
  };
  const updCheck = () => fetch(REPO_META + '?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))))
    .then((t) => {
      const v = metaVersion(t);
      if (!v) throw new Error('soubor bez verze');
      updState = { ver: v, at: Date.now() };
      try { localStorage.setItem(UPD_KEY, JSON.stringify(updState)); } catch (e) { /* plné úložiště */ }
    })
    .catch((e) => { updState = { ...updState, err: String((e && e.message) || e).slice(0, 80) }; })
    .then(paintUpd);
  const WATCH_KEY = 'cgplus:watch';
  const loadWatch = () => { try { return watchCfg(JSON.parse(localStorage.getItem(WATCH_KEY) || '{}')); } catch (e) { return watchCfg({}); } };
  const sendDiscord = (hook, body) => {
    if (!DISCORD_RE.test(hook)) return Promise.resolve(false);
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify(body));
    // jen zpráva do Discordu, hra o ní neví; odpověď v režimu no-cors nevidíme
    return fetch(hook, { method: 'POST', mode: 'no-cors', body: fd, credentials: 'omit', referrerPolicy: 'no-referrer' }).then(() => true, () => false);
  };
  let alarmAc;
  // Siréna 3× dvojtón. true = prohlížeč zvuk pustil; zablokovaný zvuk zazní po prvním kliknutí do stránky.
  const alarm = (tone, vol) => new Promise((done) => {
    try {
      alarmAc = alarmAc || new AudioContext();
      const ac = alarmAc;
      const play = () => {
        const t0 = ac.currentTime + 0.02;
        const v = Math.pow(Math.max(0, Math.min(100, vol)) / 100, 2) * 0.3; // druhá mocnina: posuvník zní rovnoměrně
        (TONES[tone] || TONES.siren)[1].forEach(([s, f, f2, d, w]) => {
          const o = ac.createOscillator();
          const g = ac.createGain();
          o.type = w;
          o.frequency.setValueAtTime(f, t0 + s);
          if (f2) o.frequency.linearRampToValueAtTime(f2, t0 + s + d);
          g.gain.setValueAtTime(Math.max(0.0001, v * (w === 'square' || w === 'sawtooth' ? 0.35 : 1)), t0 + s); // ostré vlny jsou hlasitější
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d); // dozvuk bez lupnutí
          o.connect(g).connect(ac.destination);
          o.start(t0 + s);
          o.stop(t0 + s + d + 0.02);
        });
        done(true);
      };
      if (ac.state === 'running') { play(); return; }
      ac.resume().then(play, () => done(false));
      setTimeout(() => { if (ac.state !== 'running') done(false); }, 400);
    } catch (e) { done(false); }
  });

  function watch() {
    const cfg = loadWatch();
    const bar = document.getElementById('fleet-bar');
    const mine = new Set();
    const names = {};
    planetLinks().forEach((a) => {
      const c = coordKey(a.textContent);
      if (!c) return;
      mine.add(c);
      if (!names[c]) names[c] = (a.querySelector('div:nth-child(2) > div:first-child')?.textContent || '').trim();
    });
    const rows = bar ? fleetRows() : [];
    const hostile = mine.size ? incomingAttacks(rows, mine) : [];
    if (bar && mine.size) {
      const SEEN = 'cgplus:watchseen:' + UNI;
      let seen = {};
      try { seen = JSON.parse(localStorage.getItem(SEEN) || '{}'); } catch (e) { /* poškozené: začneme znovu */ }
      const now = Date.now();
      const r = newAttacks(hostile, { ...seen, ...ses(SEEN) }, now);
      // plné úložiště: aspoň do zavření karty, jinak by siréna a Discord hlásily stejný útok při každém načtení
      const store = () => { try { localStorage.setItem(SEEN, JSON.stringify(r.seen)); ses(SEEN, null); } catch (e) { ses(SEEN, r.seen); } };
      store();
      if (r.fresh.length && cfg.hook) sendDiscord(cfg.hook, discordBody(r.fresh, UNI, now, names));
      // oznámení prohlížeče: dorazí i do jiné karty (povolení dává 🔔 v hlídce recyklátorů)
      if (r.fresh.length && window.Notification && Notification.permission === 'granted') {
        const f0 = r.fresh[0];
        new Notification('⚠ ' + (f0.alien ? 'Invaze mimozemšťanů' : 'Příchozí útok') + (r.fresh.length > 1 ? ' (' + r.fresh.length + ')' : ''), { body: (names[f0.to] ? names[f0.to] + ' ' : '') + '[' + f0.to + '] · dopad ' + new Date(f0.at).toLocaleTimeString('cs-CZ'), tag: 'cgp-atk-' + atkKey(f0) });
      }
      if (r.open.length) {
        const box = el('div', 'cgp-watch-toast');
        box.setAttribute('role', 'alert');
        const x = el('button', 'cgp-watch-x', '✕');
        x.type = 'button';
        x.setAttribute('aria-label', 'Beru na vědomí, zavřít upozornění');
        const snd = el('div', 'cgp-watch-mut');
        snd.hidden = true;
        box.append(
          el('b', '', '⚠ Příchozí útok' + (r.open.length > 1 ? 'y: ' + r.open.length : '')),
          ...r.open.slice(0, 5).map((f) => el('div', '', (names[f.to] ? names[f.to] + ' ' : '') + '[' + f.to + '] ← ' + atkFrom(f) + ' · dopad ' + new Date(f.at).toLocaleTimeString('cs-CZ') + MY_TIME + ' (za ' + Math.max(0, Math.round((f.at - now) / 60000)) + ' min)')),
          snd, x,
        );
        document.body.append(box);
        const base = document.title;
        const mark = '⚠ ' + r.open.length + '× útok · ' + base;
        let lit = true;
        document.title = mark;
        const iv = setInterval(() => { lit = !lit; document.title = lit ? mark : base; }, 1000);
        const still = () => { clearInterval(iv); document.title = base; };
        addEventListener('pointerdown', still, { once: true, capture: true });
        addEventListener('keydown', still, { once: true, capture: true });
        x.addEventListener('click', () => { still(); r.open.forEach((f) => { r.seen[atkKey(f)].ack = true; }); store(); box.remove(); });
        if (r.fresh.length && cfg.sound) alarm(cfg.tone, cfg.vol).then((ok) => { if (!ok) { snd.textContent = '🔇 Prohlížeč zablokoval zvuk. Zazní po kliknutí do stránky.'; snd.hidden = false; } });
      }
    }
    // Horní lišta. Nastavení čte každou sekundu: změna v Nastavení platí hned, bez F5.
    let wc = cfg;
    // Návrat flotil (1.31.0): řádky lišty z načtení stránky. Ohlášené návraty v localStorage, ať je druhá karta neohlásí znovu.
    // shortcut: flotilu poslanou po načtení (jiná karta) nevidí; až po dalším načtení stránky.
    const RET_KEY = 'cgplus:retseen:' + UNI;
    const rets = rows.filter((f) => retKind(f) && f.at > Date.now() - 600000);
    const retDone = new Set();
    let retStop = () => {};
    const retShow = (list) => {
      const n = (k) => list.filter((f) => retKind(f) === k).length;
      const head = '🧭 Doma: ' + [['expedice', n('exp')], ['útok', n('atk')]].filter((x) => x[1]).map((x) => x[0] + (x[1] > 1 ? ' ×' + x[1] : '')).join(', ');
      const home = [...new Set(list.map((f) => (names[f.from] ? names[f.from] + ' ' : '') + '[' + f.from + ']'))].join(', ');
      retStop();
      document.querySelector('.cgp-ret')?.remove();
      // kapsle dole (vybraná varianta C): zůstane do ✕ nebo načtení stránky; tón se opakuje, dokud nic neuděláš
      const box = el('div', 'cgp-ret ring');
      box.setAttribute('role', 'status');
      const x = el('button', 'cgp-ret-x', '✕');
      x.type = 'button';
      x.setAttribute('aria-label', 'Zavřít oznámení o návratu');
      const snd = el('span', 'cgp-ret-w');
      snd.hidden = true;
      box.append(el('i', '', '🧭'), el('b', '', head.replace('🧭 ', '')), el('span', '', home + ' · ' + new Date(list[0].at).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })), snd, x);
      document.body.append(box);
      const ring = () => alarm('chime', wc.vol).then((ok) => { if (!ok) { snd.textContent = '🔇 zvuk po kliknutí'; snd.hidden = false; } });
      const t0 = Date.now();
      const iv = wc.sound ? setInterval(() => { if (Date.now() - t0 > 1800000) retStop(); else ring(); }, 10000) : 0; // shortcut: nejvýš 30 min, ať tón nehraje celou noc
      const quiet = () => retStop();
      retStop = () => { clearInterval(iv); box.classList.remove('ring'); removeEventListener('pointerdown', quiet, true); removeEventListener('keydown', quiet, true); retStop = () => {}; };
      addEventListener('pointerdown', quiet, true);
      addEventListener('keydown', quiet, true);
      x.addEventListener('click', () => { retStop(); box.remove(); });
      if (wc.sound) ring();
      if (window.Notification && Notification.permission === 'granted') new Notification(head, { body: home, tag: 'cgp-ret-' + list[0].at });
    };
    const retCheck = (now) => {
      const opt = { exp: wc.retExp, atk: wc.retAtk };
      if (!rets.some((f) => f.at <= now && opt[retKind(f)] && !retDone.has(retKey(f)))) return;
      let seen = {};
      try { seen = JSON.parse(localStorage.getItem(RET_KEY) || '{}'); } catch (e) { /* poškozené: začneme znovu */ }
      const r = retDue(rets, opt, seen, now);
      rets.forEach((f) => { if (f.at <= now) retDone.add(retKey(f)); });
      try { localStorage.setItem(RET_KEY, JSON.stringify(r.seen)); } catch (e) { /* plné úložiště */ }
      if (r.due.length) retShow(r.due);
    };
    const showBar = () => { if (bar) bar.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    const pill = (cls, fn) => { const b = el('button', cls); b.type = 'button'; b.hidden = true; b.addEventListener('click', fn); return b; };
    let tick = () => {};
    const pAtk = pill('atk', showBar);
    pAtk.title = 'Cizí útok na tvou planetu. Klik ukáže lištu flotil.';
    const pFl = pill('fl', showBar);
    const pSnd = pill('snd', () => {
      try { localStorage.setItem(WATCH_KEY, JSON.stringify({ ...wc, sound: !wc.sound })); } catch (e) { return; }
      tick();
    });
    pSnd.title = 'Zvuk při útoku. Klik: ztlumit nebo zapnout. Tón a hlasitost: ⚙ Nastavení → Upozornění.';
    const pUpd = pill('upd', () => window.open(REPO_RAW + '?v=' + updState.ver, '_blank', 'noopener'));
    pUpd.title = 'Na GitHubu je nová verze. Klik otevře instalaci v Tampermonkey.';
    const tb = el('div', 'cgp-tb');
    tb.append(pAtk, pFl, pSnd, pUpd);
    const wiki = document.querySelector('a[title="Wiki"]');
    const top = wiki && wiki.parentElement && wiki.parentElement.parentElement;
    if (top && top.children.length >= 2 && !document.querySelector('.cgp-tb')) top.insertBefore(tb, top.lastElementChild);
    tick = () => {
      wc = loadWatch();
      const now = Date.now();
      retCheck(now);
      if (!tb.isConnected) return;
      const off = loadSettings().off || {}; // přepínače lišty platí hned
      const atk = hostile.filter((f) => f.at > now).sort((a, b) => a.at - b.at);
      put(pAtk, 'hidden', off.tb_atk === true || !atk.length);
      top.classList.toggle('cgp-atkon', !pAtk.hidden); // telefon: útok dostane místo po hodinách
      if (atk.length) pAtk.textContent = NARROW.matches ? '⚠ ' + fmtLeft((atk[0].at - now) / 1000) : '⚠ Útok na ' + (names[atk[0].to] || '[' + atk[0].to + ']') + ' za ' + fmtLeft((atk[0].at - now) / 1000) + (atk.length > 1 ? ' (+' + (atk.length - 1) + ')' : '');
      const nx = ownNext(rows, mine, now), seen = [...document.querySelectorAll('.cgp-side [data-w="flotily"]')].some((x) => x.getClientRects().length); // odpočet už ukazuje boční panel
      put(pFl, 'hidden', off.tb_fleet === true || !nx || seen);
      if (nx) {
        pFl.textContent = '✈ ' + (nx.back ? 'návrat' : 'přílet') + ' za ' + fmtLeft((nx.at - now) / 1000);
        put(pFl, 'title', 'Nejbližší ' + (nx.back ? 'návrat' : 'přílet') + ' tvé flotily: [' + nx.from + '] → [' + nx.to + ']' + (nx.mission ? ' · ' + nx.mission : '') + '. Klik ukáže lištu flotil.');
      }
      put(pSnd, 'hidden', off.tb_snd === true || (wc.sound && !atk.length));
      put(pSnd, 'textContent', wc.sound ? '🔊 ' + TONES[wc.tone][0] + ' ' + wc.vol + ' %' : '🔇 Zvuk vypnutý');
      pSnd.classList.toggle('off', !wc.sound);
      put(pUpd, 'hidden', off.tb_upd === true || !updNewer());
      if (!pUpd.hidden) put(pUpd, 'textContent', '⬆ Nová verze ' + updState.ver);
    };
    tick();
    Promise.resolve().then(tick); // boční panely vzniknou až po liště: přepočítat dřív, než se stránka vykreslí
    every(1000, tick, true); // jen čte stránku a hodiny, nic neposílá
  }

  // ---------- Boční panely (1.31.0, nové ovládání 1.37.0): karty vedle hry, každá jde zmenšit na ikonu s živým číslem ----------
  const SIDE_KEY = 'cgplus:side';
  const EXPMAX_KEY = 'cgplus:expmax:' + UNI;
  const ASTMAX_KEY = 'cgplus:astmax:' + UNI;
  const SIDE_T = { utok: 'Útoky na mě', radce: 'Rádce, co stavět', flotily: 'Moje flotily', exp: 'Expedice a sloty', fronty: 'Fronty planet', mapy: 'Hvězdné mapy', lode: 'Zničené a vyrobené', pirati: 'Nejlepší piráti', stitky: 'Moje štítky' };
  const SIDE_SHORT = { utok: 'Útoky', radce: 'Rádce', flotily: 'Flotily', exp: 'Expedice', fronty: 'Fronty', mapy: 'Mapy', lode: 'Lodě', pirati: 'Piráti', stitky: 'Štítky' }; // úzký panel
  const SIDE_SVG = { // tahy do čtverce 18 × 18
    utok: 'M9 2l6 2.5v4.2c0 3.6-2.5 6-6 7.3-3.5-1.3-6-3.7-6-7.3V4.5zM9 6v3.5M9 12v.01',
    radce: 'M9 2a7 7 0 100 14A7 7 0 009 2zM11.800 6.200l-1.600 4-4 1.600 1.600-4z',
    flotily: 'M15.500 2.500L2.500 8l5 2.500L10 15.500zM7.500 10.500l3.500-3.500',
    exp: 'M9 6.500a2.500 2.500 0 100 5 2.500 2.500 0 000-5zM2.500 12.500c-1.500 2.500 2 2.500 6.500 0s8-6.200 6.500-7.500-3.500-.2-5 .5',
    fronty: 'M3 15.500h12M5 15.500V3h7M5 6l3-3M12 3v4M10.500 7h3v3h-3z',
    mapy: 'M9 2.500l1.900 4.200 4.600.5-3.400 3.100.9 4.500L9 12.500l-4 2.300.9-4.500-3.400-3.100 4.600-.5z',
    lode: 'M5.500 15V4M2.500 7l3-3 3 3M12.500 3v11M9.500 11l3 3 3-3',
    pirati: 'M9 2.500c-3.500 0-5.500 2.400-5.500 5.200 0 1.800.8 3 2 3.800V14h7v-2.500c1.200-.8 2-2 2-3.800 0-2.800-2-5.200-5.500-5.200zM6.800 8v.01M11.200 8v.01M9 10v1M7.800 14v1.500M10.200 14v1.500',
    stitky: 'M2.500 3h5.800l7.200 7.200-5.300 5.300L3 8.300zM6 6.200v.01',
    min: 'M4.500 9h9', more: 'M4 9v.01M9 9v.01M14 9v.01', side: 'M3 9h12M11 5l4 4-4 4', up: 'M9 14V4M5 8l4-4 4 4', down: 'M9 4v10M5 10l4 4 4-4', hide: 'M4 4l10 10M14 4L4 14', arr: 'M7 5l4 4-4 4',
  };
  const SIDE_ICO = { utok: 'bell', radce: 'compass', flotily: 'rocket', exp: 'planet-icon', fronty: 'bell', mapy: 'gear', lode: 'rocket', pirati: 'bell', stitky: 'bell', min: '-down', side: '-right', up: '-up', down: '-down', arr: '-right', hide: 'gear' }; // pohyb jako u stejné ikony hry (icoKind)
  const sideSvg = (k) => {
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    s.setAttribute('viewBox', '0 0 18 18');
    s.setAttribute('aria-hidden', 'true');
    s.dataset.i = SIDE_ICO[k] || '';
    p.setAttribute('d', SIDE_SVG[k]);
    if (k === 'more') p.style.strokeWidth = '2.6'; // jinak tečky nejsou vidět
    s.append(p);
    return s;
  };
  function sidePanels() {
    const host = document.querySelector('main')?.parentElement;
    if (!host) { document.body.classList.remove('cgp-docked'); return; }
    // Přehled ukazuje „Expedice 12 / 12“: maximum si zapamatujeme pro ostatní stránky
    const ec = document.querySelector('main a[href$="/fleet"] i.bi-compass-fill')?.closest('a');
    const em = ec && /(\d+)\s*\/\s*(\d+)/.exec(ec.textContent);
    if (em) try { localStorage.setItem(EXPMAX_KEY, em[2]); } catch (e) { /* plné úložiště */ }
    // stránka Asteroidy ukazuje „Těžební flotily 8 / 8“
    const am = PAGE === 'asteroids' && [...document.querySelectorAll('.page-hud-value')].map((x) => /^\s*\d+\s*\/\s*(\d+)\s*$/.exec(x.textContent)).find(Boolean);
    if (am) try { localStorage.setItem(ASTMAX_KEY, am[1]); } catch (e) { /* plné úložiště */ }
    let cfg = sideCfg(loadObj(SIDE_KEY));
    const L = el('div', 'cgp-side l'), R = el('div', 'cgp-side r');
    L.setAttribute('aria-label', 'Boční panel vlevo');
    R.setAttribute('aria-label', 'Boční panel vpravo');
    L.setAttribute('role', 'group');
    R.setAttribute('role', 'group');
    const D = el('div', 'cgp-side mini cgp-dock'); // telefon: lišta dole
    D.setAttribute('aria-label', 'Widgety');
    D.setAttribute('role', 'group');
    D.hidden = true;
    let docked = false, touching = false;
    document.body.append(L, R, D);
    const save = () => { try { localStorage.setItem(SIDE_KEY, JSON.stringify(cfg)); } catch (e) { /* plné úložiště */ } };
    const btn = (cls, text, label, key, fn) => {
      const b = el('button', cls, text);
      b.type = 'button';
      if (label) { b.title = label; b.setAttribute('aria-label', label); }
      if (key) b.dataset.k = key;
      b.addEventListener('click', fn);
      return b;
    };
    const live = (at, pre) => { const s = el('span', 't'); s.dataset.at = String(at); s.dataset.pre = pre || ''; return s; };
    const note = (t) => el('p', 'cgp-sm', t);
    const clock = (at) => new Date(at).toLocaleTimeString('cs-CZ');
    // hra ukazuje čas UTC; když jdou tvoje hodiny jinak, řekni obojí
    const times = (text, at) => (new Date(at).getTimezoneOffset() ? [[text + ' (tvůj čas)', clock(at)], [text + ' (čas hry)', hms(at)]] : [[text, clock(at)]]);
    const opened = {}; // rozbalené řádky: pamatují se do obnovení stránky
    // Řádek: klik ukáže podrobnosti dl [[název, hodnota]] a odkazy [[text, adresa]]. Bez nich je to jen text. S href je celý řádek odkaz do hry.
    const row = (k, dot, name, mut, t, dl = [], links = [], on = false, href = '') => {
      const r = el('div', 'cgp-wgr'), hrefs = links.filter((x) => x[1]), has = dl.length || hrefs.length;
      const set = (o) => { r.classList.toggle('on', o); b.setAttribute('aria-expanded', String(o)); };
      const b = has ? btn('cgp-wgn', null, '', 'r:' + k, () => { opened[k] = !r.classList.contains('on'); set(opened[k]); }) : el(href ? 'a' : 'div', 'cgp-wgn');
      if (href) { b.href = href; b.dataset.k = 'r:' + k; r.classList.add('cgp-wl'); }
      if (dot) { const d = el('span', 'd'); d.style.background = dot; b.append(d); }
      b.append(el('span', 'n', name));
      if (mut) { const m = el('span', 'm', mut); m.title = mut; b.append(m); }
      if (t) b.append(typeof t === 'string' ? el('span', 't', t) : t);
      r.append(b);
      if (!has) return r;
      const more = el('div', 'cgp-wgd'), box = el('div'), list = el('dl'), act = el('div', 'a');
      dl.forEach(([a, v]) => list.append(el('dt', '', a), el('dd', '', v)));
      hrefs.forEach(([text, href, node]) => { const a = el('a', '', text); if (node) a.append(' ', node); a.href = href; a.dataset.k = 'l:' + k + text; act.append(a); });
      box.append(list, act);
      more.append(box);
      r.append(more);
      set(k in opened ? opened[k] : on);
      return r;
    };
    const chips = (key, opts) => {
      const c = el('div', 'cgp-wgc');
      opts.forEach(([v, text]) => {
        const b = btn('', text, '', 'c:' + key + v, () => { cfg.f[key] = v; save(); draw(); });
        b.setAttribute('aria-pressed', String(cfg.f[key] === v));
        c.append(b);
      });
      return c;
    };
    const planets = () => { // moje planety podle souřadnic: název a odkaz na přepnutí planety
      const o = {};
      planetLinks().forEach((a) => { const c = coordKey(a.textContent); if (c && !o[c]) o[c] = { n: (a.querySelector('.truncate')?.textContent || '').trim() || '[' + c + ']', href: a.getAttribute('href') }; });
      return o;
    };
    const mineOf = () => new Set(Object.keys(planets()));
    const slots = () => { const m = /(\d+)\s*\/\s*(\d+)\s*misí/.exec(document.getElementById('fleet-bar')?.parentElement?.textContent || ''); return m && [Number(m[1]), Number(m[2])]; };
    const attacks = () => { const now = nowAbs(); return incomingAttacks(fleetRows(), mineOf()).filter((f) => f.at > now).sort((x, y) => x.at - y.at); };
    const FLEET = '/' + UNI + '/fleet', MOVES = ['Pohyby flotil', FLEET + '/movements'];
    const galHref = (c) => { const [g, s, p] = c.split(':'); return '/' + UNI + '/galaxy?galaxy=' + g + '&system=' + s + '&position=' + p; };
    // Historie nájezdů (varianta B): sloupec = zisk dne, klik ukáže nájezdy toho dne. Jen ze zpráv Boj, které hráč otevřel.
    const hist = { off: 0, day: null, all: false }; // pamatuje se do obnovení stránky
    const DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
    const gain = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + short(Math.abs(n));
    const money = (n) => el('span', 't ' + (n < 0 ? 'cgp-neg' : 'cgp-pos'), gain(n));
    const hr = (r) => { r.classList.add('cgp-hr'); return r; }; // v úzkém panelu nechá vidět čas
    const dm = (d) => { const x = new Date(d * 864e5); return x.getUTCDate() + '. ' + (x.getUTCMonth() + 1) + '.'; };
    const dayName = (d, today = dayNo(Date.now())) => (d === today ? 'Dnes' : d === today - 1 ? 'Včera' : DAYS[(d + 4) % 7] + ' ' + dm(d));
    // ‹ 22. 12. až 28. 12. ›: posun o týden. st = { off, day, all }, p = začátek klíče (jeden widget = jeden klíč)
    const weekNav = (st, p, days, back) => {
      const arrow = (cls, text, n, ok) => {
        const b = btn('cgp-wgx ' + cls, null, text, p + cls, () => { if (!ok) return; st.off += n; st.day = null; st.all = false; draw(); });
        if (!ok) b.setAttribute('aria-disabled', 'true'); // ne disabled: klávesnice by na kraji ztratila fokus
        b.append(sideSvg('arr'));
        return b;
      };
      const nav = el('div', 'cgp-hn');
      nav.append(arrow('prev', 'O 7 dní zpět', 1, back), el('span', '', dm(days[0]) + ' až ' + dm(days[6])), arrow('next', 'O 7 dní dál', -1, st.off > 0));
      return nav;
    };
    // Zničené a vyrobené: nahoru výroba, dolů ztráty, klik na den ukáže obojí zvlášť
    const lode = { off: 0, day: null };
    const lodeData = () => {
      const reb = loadObj(REB_KEY), made = loadObj(MADE_KEY), by = {};
      loadHist().forEach((r) => { const d = dayNo(r.t); (by[d] = by[d] || []).push(r); });
      return { days: [...Object.keys(by), ...Object.keys(made).map((x) => x.slice(1))].map(Number), of: (d) => {
        const gone = lostList(rebuildLeft(by[d] || [], reb), rebuildPlus(reb, (x) => x === d));
        return { gone, bal: madeBal(shipsAdd(gone.map(([k, n]) => ({ [k]: n }))), rebuildPlus(made, (x) => x === d)) };
      } };
    };
    const lodeRows = ({ days: known, of }) => {
      const end = dayNo(Date.now()) - 7 * lode.off, days = [6, 5, 4, 3, 2, 1, 0].map((i) => end - i), D7 = days.map(of), max = Math.max(1, ...D7.flatMap(({ bal }) => [bal.lost, bal.made]));
      const sel = days.includes(lode.day) ? lode.day : end, { gone, bal } = D7[days.indexOf(sel)], bars = el('div', 'cgp-hb cgp-lb'), all = (i) => gone.reduce((a, g) => a + g[i], 0);
      days.forEach((d, i) => {
        const { lost, made: n } = D7[i].bal, up = el('i', lost || n ? '' : 'nic'), dn = el('i', 'neg'), px = (v) => (v ? Math.max(3, v / max * 30) : 0) + 'px';
        const b = btn('', null, dayName(d) + ': vyrobeno ' + fmt(n) + ', zničeno ' + fmt(lost) + ' lodí', 'l:d' + (d % 7), () => { lode.day = d; draw(); });
        if (lost || n) { up.style.height = px(n); dn.style.height = px(lost); }
        b.setAttribute('aria-pressed', String(d === sel));
        b.append(up, dn, el('span', '', DAYS[(d + 4) % 7]));
        bars.append(b);
      });
      const good = (n) => el('span', 't cgp-pos', fmt(n)), diff = bal.made - bal.lost;
      return [weekNav(lode, 'l:', days, known.some((d) => d <= end - 7)), bars,
        row('', '', dayName(sel), bal.lost || bal.made ? 'rozdíl' : 'nic', bal.lost || bal.made ? el('span', 't ' + (diff > 0 ? 'cgp-pos' : diff < 0 ? 'cgp-neg' : ''), signed(diff)) : ''),
        ...(gone.length ? [row('z' + sel, '#ff7b72', 'Zničené lodě', '', lostNode(all(1), all(2), all(3)), [],
          gone.map(([k, n, left, plus]) => [CG_U[k][8], '/' + UNI + '/shipyard#cgp-lod=' + k + ':' + left + ':' + sel, lostNode(n, left, plus)]), true)] : []),
        ...(bal.made ? [row('v' + sel, '#3fb950', 'Vyrobené lodě', '', good(bal.made), bal.ships.filter((s) => s[2]).sort((a, b) => b[2] - a[2]).map(([k, , n]) => [CG_U[k][8], fmt(n)]), [], true)] : []),
        ...(bal.defs ? [row('o' + sel, '#58a6ff', 'Vyrobená obrana', '', good(bal.defs), bal.def.map(([k, n]) => [CG_U[k][8], fmt(n)]))] : []),
        note('Vyrobené = co objednáš v Loděnici a Obraně z tohoto prohlížeče, v den objednávky. Zničené beru ze zpráv Boj, které otevřeš. Klik na zničenou loď otevře Loděnici a vyplní počet.')];
    };
    const histRows = () => {
      const list = loadHist(), f = fuelF(), raids = histRaids(list, loadHarv(), (a, b, n) => histFuel({ recycler: n }, a, b, f, null), loadSplit()), shut = cfg.fold.includes('hist:pir'), today = dayNo(Date.now()), end = today - 7 * hist.off;
      const net = (l) => l.reduce((a, r) => a + r.net, 0), week = raids.filter((r) => r.day > end - 7 && r.day <= end), of = (d) => week.filter((r) => r.day === d);
      const hd = btn('cgp-wgs', null, '', 'h:fold', () => { cfg.fold = shut ? cfg.fold.filter((x) => x !== 'hist:pir') : [...cfg.fold, 'hist:pir']; save(); draw(); });
      hd.setAttribute('aria-expanded', String(!shut));
      hd.append(sideSvg('arr'), 'Historie', el('small', '', week.length ? '7 dní ' + gain(net(week)) : ''));
      if (shut) return [hd];
      if (!raids.length) return [hd, note('Zatím prázdná. Otevři Oznámení → Boj a doplněk si tvoje útoky uloží sám.')];
      const bars = el('div', 'cgp-hb'), days = [6, 5, 4, 3, 2, 1, 0].map((i) => end - i), max = Math.max(1, ...days.map((d) => Math.abs(net(of(d)))));
      const sel = days.includes(hist.day) ? hist.day : week.length ? week[0].day : end; // nevybráno: poslední den s nájezdem
      days.forEach((d) => {
        const l = of(d), n = net(l), i = el('i', !l.length ? 'nic' : n < 0 ? 'neg' : '');
        const b = btn('', null, dayName(d) + ': ' + (l.length ? 'zisk ' + gain(n) : 'žádný útok'), 'h:d' + (d % 7), () => { hist.day = d; hist.all = false; draw(); });
        if (l.length) i.style.height = (n < 0 ? Math.max(3, Math.min(10, -n / max * 44)) : Math.max(3, n / max * 44)) + 'px';
        b.setAttribute('aria-pressed', String(d === sel));
        b.append(i, el('span', '', DAYS[(d + 4) % 7]));
        bars.append(b);
      });
      const day = of(sel), shown = hist.all ? day : day.slice(0, 8), old = day.reduce((a, r) => a + r.old, 0);
      const many = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
      return [hd, weekNav(hist, 'h:', days, raids.some((r) => r.day <= end - 7)), bars,
        row('', '', dayName(sel), day.length ? plural(day.length, 'útok', 'útoky', 'útoků') : 'žádný útok', day.length ? money(net(day)) : ''),
        ...shown.map((r) => hr(row('h' + r.id, '', '[' + r.c + ']', clock(r.t).replace(/:\d+$/, '') + ', ' + (r.waves.length > 1 ? plural(r.waves.length, 'vlna', 'vlny', 'vln') + ', ' : '') + (r.acs ? 'ACS, ' : '') + r.who, money(r.net), [
          ['Pirát', r.who || '?'], ['Den', dayName(r.day)], ...times('Dopad', r.t), ['Kořist', short(r.loot)], ['Kov', short(r.res[0])], ['Krystal', short(r.res[1])], ['Deuterium', short(r.res[2])],
          ['Sebrané trosky', r.reap ? '+' + short(r.reap) : r.deb ? '0 z ' + short(r.deb) : '0'], ...(r.acs ? [['Můj podíl (ACS)', (r.part * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' %'], ['Patří spojencům', '−' + short(r.ally[0] + r.ally[1] + r.ally[2])], ...['kov', 'krystal', 'deuterium'].map((n, i) => ['Spojencům ' + n, short(r.ally[i])])] : []),
          ['Moje ztráty', '−' + short(r.loss)], [r.est ? 'Palivo (odhad)' : 'Palivo', r.old ? 'neznám' : '−' + short(r.fuel)],
          ...many(r.ships).map(([k, n]) => ['Zničeno: ' + CG_U[k][8], fmt(n)]),
          ...(r.waves.length > 1 ? r.waves.map((x, i) => [i + 1 + '. vlna, ' + clock(x.t) + (x.pct ? ', ' + x.pct + ' %' : ''), short(x.loot)]) : r.waves[0].pct ? [['Rychlost', r.waves[0].pct + ' %']] : []),
        ], [...(r.acs && r.acs[3] ? [['Rozdělit po boji', splitHref(r.acs[3])]] : []), ['Galaxie', galHref(r.c)]]))),
        ...(day.length > shown.length ? [btn('cgp-wge', 'Ukázat všech ' + day.length, '', 'h:all', () => { hist.all = true; draw(); byKey('r:h' + day[shown.length].id)?.focus({ preventScroll: true }); })] : []),
        ...(old ? [note('U starších zpráv (' + old + ') neznám palivo a lodě. Otevři Oznámení → Boj a doplním je.')] : []),
        note('Zisk = kořist + sebrané trosky − moje ztráty − palivo. U útoku ACS odečtu i to, co patří spojencům (stejně jako Rozdělení po boji ve hře). Trosky přičtu, až otevřeš Oznámení → Sběr.')];
    };
    const top = (key, n) => { const x = Number(localStorage.getItem(key)) || 0; return x && Math.max(x, n); }; // letí víc = maximum mezitím stouplo
    const bar = (text, n, of, col) => {
      const d = el('div', 'cgp-wgq'), i = el('i');
      i.style.width = (of ? Math.max(0, Math.min(100, n / of * 100)) : 0) + '%';
      i.style.background = col;
      const tr = el('div');
      tr.append(i);
      d.append(el('span', '', text), el('b', '', n + ' / ' + (of || '?')), tr);
      return d;
    };
    // Mapa v widgetu: název, proužek vln, co udělat teď a recyklátory
    const mapRows = (id, m, x, now) => {
      const row1 = (...a) => { const r = row(...a); r.classList.remove('cgp-wl'); return r; };
      const href = '/' + UNI + '/star-maps/waves/' + id, w = m.w || {}, name = w.boss ? 'Vládce' : w.i + '. vlna', c = w.c, act = '#e3b341';
      const dots = el('div', 'cgp-wgv');
      dots.setAttribute('aria-hidden', 'true');
      dots.append(...Array.from({ length: Math.min(20, m.n) }, (_, i) => el('i', i < m.kill ? 'k' : i === m.kill ? 'n' : '')));
      const step = {
        open: () => row1('w' + id, act, 'Otevři Vlny', 'ať vím, co dál', '', [], [], false, href),
        call: () => row1('w' + id, act, name + ': přivolej', m.pct ? 'odměna ' + m.pct + ' %' : '', '', [], [], false, href),
        spy: () => row1('w' + id, act, name + ': vyšpehuj', '[' + c + ']', '', [], [], false, galHref(c)),
        atk: () => row1('w' + id, act, name + ': zaútoč', 'počty na stránce Vlny', '', [], [], false, href),
        look: () => row1('w' + id, act, name + ': útok dopadl', 'otevři Vlny', '', [], [], false, href),
        fly: () => row1('w' + id, '#58a6ff', name + ': útok letí', '', live(x.f.atk), [], [], false, href),
      }[x.k]();
      const out = [row1('m' + id, '', 'Mapa ' + plural(m.n, 'vlna', 'vlny', 'vln'), m.kill + ' / ' + m.n, live(m.end), [], [], false, href), dots, step];
      if (x.k !== 'fly') return out;
      const from = x.f.first.from, v = loadObj(SPEED_KEY).recycler, n = Math.max(0, recNeed(x.f.first) - x.f.recN), xyz = (k) => k.split(':').map(Number);
      const r = recWhen({ atk: 0, rec: v > 0 ? flightSec(cgDist(xyz(from), xyz(c), galN()), v, fleetK()) : 0, now, flyAtk: x.f.atk, flyRec: x.f.rec });
      if (r && r.k === 'ok') out.push(row1('r' + id, '#a371f7', '♻ ' + fmt(x.f.recN) + ' letí', n ? 'chybí ' + fmt(n) : '', live(r.recAt)));
      else if (r && r.k === 'early') out.push(row1('r' + id, '#f85149', '♻ dorazí před bitvou', 'pošli další', '', [], [], false, harvHref(planetAt(from), c, n)));
      else out.push(row1('r' + id, '#a371f7', '♻ pošli ' + (n ? fmt(n) : 'recyklátory'), r ? '' : 'až po dopadu', r ? live(r.at) : '', [], [], false, harvHref(planetAt(from), c, n)));
      return out;
    };
    // Každý widget: num = číslo na ikoně, sum = údaj v hlavičce, cls = hot (útok) / warn, rows = obsah karty
    const W = {
      utok: () => {
        const list = attacks(), pl = planets();
        return {
          cls: list.length ? 'hot' : '',
          num: () => (list.length ? live(list[0].at) : 'klid'),
          sum: () => (list.length ? live(list[0].at, list.length > 1 ? list.length + '× · ' : '') : 'klid'),
          rows: () => (list.length ? [
            ...list.slice(0, 5).map((f) => row('a' + atkKey(f), '#f85149', pl[f.to].n, '[' + f.to + ']', live(f.at), [
              ['Kdo', atkFrom(f)], ['Lodí', f.n > 0 ? fmt(f.n) : 'neznám'], ...times('Dopad', f.at),
            ], [['Otevřít planetu', pl[f.to].href], MOVES], true)),
            ...(list.length > 5 ? [note('a další ' + (list.length - 5))] : []),
          ] : [note('Nikdo na tebe neútočí (podle načtené stránky). ' + (docked ? 'Při útoku ikona zčervená.' : 'Nový útok kartu otevře sám.'))]),
        };
      },
      radce: () => {
        if (!RADCE_ON) return { num: () => 'vyp.', rows: () => [note('Zapni Rádce růstu v ⚙ Nastavení.')] };
        const { st, out } = radceCalc();
        if (!st.planets.length) return { num: () => '?', rows: () => [note(out.todo[0] === RADCE_NONE ? RADCE_NONE + '. Vrátíš je v okně rádce.' : 'Rádce zatím nemá data. Otevři Budovy planety.')] };
        const ax = radceAxis(st, out.items);
        const C = { go: '#e3b341', soon: '#3fb950', wait: '#3fb950', busy: '#58a6ff', none: '#8b949e', old: '#8b949e' };
        const bare = (min) => radceWait(min).replace(/^za /, ''), me = String(activePlanet().id), here = (r) => r.kind === 'go' && String(r.pid) === me;
        return {
          cls: ax.ready ? 'warn' : '',
          num: () => (ax.ready ? 'teď' : ax.nextMin ? bare(ax.nextMin) : '–'),
          sum: () => (ax.ready ? ax.ready + (ax.ready === 1 ? ' planeta' : ax.ready < 5 ? ' planety' : ' planet') + ' teď' : ''),
          // otevřená planeta první: po zadání jedné budovy je další krok její fronty hned po ruce
          rows: () => [...ax.rows.slice().sort((a, b) => here(b) - here(a)).slice(0, 5).map((r) => {
            const t = r.kind === 'go' ? (r.add ? 'do fronty' : 'teď') : r.kind === 'soon' || r.kind === 'wait' ? radceWait(r.min) : r.kind === 'busy' ? 'volno za ' + bare(r.min) : r.kind === 'old' ? 'stará data' : '';
            const what = r.act ? radceWhat(r) : r.why || '';
            return row('d' + r.pid + what, C[r.kind], radceShort(r.name), what, t, [], [], false, r.act ? radceHref(radceFirst(r)) : radceHref(r.kind === 'old' && !r.miss ? { kind: 'e' } : { kind: 'b', pid: r.pid }));
          }), radceLoad('cgp-wge')],
        };
      },
      flotily: () => {
        const now = nowAbs(), all = sideFleets(fleetRows(), mineOf(), now), m = slots();
        const next = all.length ? Math.min(...all.map((x) => x.at)) : 0;
        return {
          num: () => (next ? live(next) : '0'),
          sum: () => (m ? m[0] + ' / ' + m[1] : ''),
          rows: () => {
            if (!all.length) return [note('Žádná tvoje flotila neletí.')];
            const g = all.filter((x) => !cfg.f.fl || x.grp === cfg.f.fl).slice(0, 12);
            const rows = g.map((x) => row('f' + x.mission + x.leg, x.color || '#8b949e', x.mission + ', ' + x.leg + (x.n > 1 ? ' ×' + x.n : ''),
              x.tos.slice(0, 2).map((c) => '[' + c + ']').join(', ') + (x.tos.length > 2 ? ' +' + (x.tos.length - 2) : ''), live(x.at), [
                ...times(x.n > 1 ? 'První' : 'Kdy', x.at), ...(x.ships ? [['Lodí', fmt(x.ships)]] : []),
                ...(x.tos.length > 2 ? [['Cíle', x.tos.slice(0, 8).map((c) => '[' + c + ']').join(' ') + (x.tos.length > 8 ? ' +' + (x.tos.length - 8) : '')]] : []),
              ], [MOVES]));
            const out = [chips('fl', [['', 'vše'], ['atk', 'útoky'], ['col', 'sběry'], ['exp', 'expedice']])];
            if (!g.length) return [...out, note('Teď žádná taková flotila neletí.')];
            // Osa je jen pro myš: totéž mají řádky pod ní, proto ji klávesnice a čtečka přeskočí
            const span = sideSpan(Math.max(...g.map((x) => x.at)) - now), ax = el('div', 'cgp-wga');
            ax.setAttribute('aria-hidden', 'true');
            ['teď', fmtDur(span / 7200000), fmtDur(span / 3600000)].forEach((t) => ax.append(el('span', '', t)));
            g.forEach((x, i) => {
              const b = btn('', null, '', '', () => rows[i].firstElementChild.click());
              b.tabIndex = -1;
              b.title = x.mission + ', ' + x.leg;
              b.style.left = Math.min(100, (x.at - now) / span * 100) + '%';
              b.style.background = x.color || '#8b949e';
              [b, rows[i]].forEach((e) => ['mouseenter', 'mouseleave'].forEach((ev) => e.addEventListener(ev, () => [b, rows[i]].forEach((y) => y.classList.toggle('hl', ev === 'mouseenter')))));
              ax.append(b);
            });
            return [...out, ax, ...rows];
          },
        };
      },
      exp: () => {
        const m = slots(), e = sideExp(fleetRows(), nowAbs()), max = top(EXPMAX_KEY, e.n);
        const a = sideExp(fleetRows(), nowAbs(), /asteroid/i), amax = top(ASTMAX_KEY, a.n);
        return {
          cls: max && e.n >= max ? 'warn' : '',
          num: () => e.n + '/' + (max || '?'),
          sum: () => (m ? 'volno ' + (m[1] - m[0]) : ''),
          rows: () => [
            bar('Expedice', e.n, max, max && e.n >= max ? '#e3b341' : '#58a6ff'),
            bar('Asteroidy', a.n, amax, amax && a.n >= amax ? '#e3b341' : '#58a6ff'),
            ...(m ? [bar('Flotily', m[0], m[1], '#58a6ff')] : []),
            ...(e.first ? [row('e1', '', 'První expedice doma', '', live(e.first), times('Kdy', e.first), [['Otevřít Flotilu', FLEET]])] : []),
            ...(max ? [] : [note('Maximum expedic uvidím po otevření Přehledu.')]),
            ...(amax ? [] : [note('Maximum asteroidů uvidím po otevření stránky Asteroidy.')]),
          ],
        };
      },
      fronty: () => {
        const list = sideQueues(planetLinks().map((a) => ({ id: planetIdOf(a), name: (a.querySelector('.truncate')?.textContent || '').trim() || coordKey(a.textContent), href: a.getAttribute('href'), icon: !!a.querySelector(ICON_BUILD) })).filter((p) => p.id), loadTimers(), nowAbs());
        const stop = list.filter((p) => p.kind === 'stop').length;
        return {
          cls: stop ? 'warn' : '',
          num: () => (stop ? stop + ' stojí' : list.some((p) => p.kind === 'run') ? 'běží' : '?'),
          sum: () => (stop ? stop + ' stojí' : ''),
          rows: () => {
            const g = list.filter((p) => !cfg.f.q || p.kind === 'stop').slice(0, 7);
            return [chips('q', [['', 'všechny'], ['stop', 'jen stojící']]), ...(g.length ? [] : [note(list.length ? 'Žádná planeta nestojí.' : 'Planety nevidím.')]),
              ...g.map((p) => row('q' + p.id, p.kind === 'stop' ? '#f85149' : '#3fb950', p.name,
                p.kind === 'stop' ? 'nic nestaví' : 'staví', p.kind === 'stop' ? 'stojí' : p.at ? live(p.at) : '?',
                [...(p.kind === 'run' ? (p.at ? times('Hotovo', p.at) : [['Konec neznám', 'otevři Impérium nebo Přehled planety']]) : []), ...(p.ship ? times('Loděnice', p.ship) : [])],
                [['Otevřít planetu', p.href], ['Budovy', '/' + UNI + '/buildings?planet=' + p.id]]))];
          },
        };
      },
      mapy: () => {
        const now = nowAbs(), due = loadObj(RDUE_KEY), maps = Object.entries(loadObj(MAPS_KEY)).filter(([, m]) => m && m.end > now).sort((a, b) => a[1].end - b[1].end).map(([id, m]) => {
          const c = m.w && m.w.st === 'live' ? m.w.c : '', f = flyTo(c, now);
          return [id, m, { f, k: mapStep(m, { now, spied: !!aliSpy(c), atkAt: f.atk, hitAt: (due[c] || {}).at || 0 }) }];
        });
        const lie = Object.entries(due).filter(([, d]) => d.at <= now && !d.done && !d.off), todo = maps.filter((m) => m[2].k !== 'fly').length + lie.length, fly = maps.map((m) => m[2].f.atk).filter(Boolean);
        const sl = pirSlots(fleetRows(), pirTarget, now), max = top(PIRMAX_KEY, sl.n), day = pirDay();
        return {
          cls: todo ? 'warn' : '',
          num: () => (todo ? todo + ' teď' : fly.length ? live(Math.min(...fly)) : sl.n + '/' + (max || '?')),
          sum: () => (todo ? todo + ' teď' : maps.length ? plural(maps.length, 'mapa', 'mapy', 'map') : ''),
          rows: () => [
            ...(maps.length ? maps.flatMap(([id, m, x]) => mapRows(id, m, x, now)) : [note('Žádná otevřená mapa. Až ji otevřeš, stránka Hvězdné mapy → Vlny ji sem zapíše.')]),
            ...lie.map(([c, d]) => {
              const r = row('t' + c, '#a371f7', '♻ Trosky [' + c + ']', 'po útoku ' + ago(d.at + Date.now() - now), d.n ? fmt(d.n) : '', [['Recyklátorů', d.n ? fmt(d.n) : 'neznám'], ...times('Dopad', d.at)], [['Poslat recyklátory', harvHref(planetAt(d.from), c, d.n)], ['Galaxie', galHref(c)]]);
              r.querySelector('.a').append(btn('', 'Už neukazovat', '', 'o:' + c, () => { const o = loadObj(RDUE_KEY); if (o[c]) { o[c].off = true; saveObj(RDUE_KEY, o); } draw(); }));
              return r;
            }),
            bar('Pirátské sloty', sl.n, max, max && sl.n >= max ? '#e3b341' : '#58a6ff'),
            ...(sl.first ? [row('sl', '', 'Další slot se uvolní', '', live(sl.first[1]), [['Pirát', '[' + sl.first[0] + ']'], ...times('Kdy', sl.first[1])])] : []),
            ...(day.lim ? [Object.assign(bar('Piráti dnes · trosky ' + Math.round(day.pct) + ' %', day.n, day.lim, day.n >= day.lim ? '#e3b341' : '#58a6ff'), { title: 'Trosky z dalšího piráta.' + (day.then ? ' Až dopadne, co letí: ' + day.then.n + ' / ' + day.lim + ', trosky ' + Math.round(day.then.pct) + ' %.' : '') })] : []),
            ...(max && day.lim ? [] : [note('Počet slotů a dnešní limit uvidím po otevření stránky Piráti.')]),
          ],
        };
      },
      lode: () => {
        const data = lodeData(), { bal } = data.of(dayNo(Date.now())), n = bal.made - bal.lost, s = (n > 0 ? '+' : n < 0 ? '−' : '') + short(Math.abs(n));
        return { num: () => s, sum: () => (bal.made || bal.lost ? 'dnes ' + s : ''), rows: () => lodeRows(data) };
      },
      pirati: () => {
        const now = srvNow();
        if (isNaN(now)) return { num: () => '?', rows: () => [note('Čas hry neznám.')] };
        noteImpacts();
        const atk = fleetRows().filter((f) => f.atk), fly = new Set(atk.filter((f) => !f.back && f.at > nowAbs()).map((f) => f.to)), hit = new Set(atk.map((f) => f.to)), units = loadObj(UNITS_KEY), pre = { imp: loadObj(IMP_KEY), est: estImpact() };
        // stejný výpočet jako ve Flotile: co po útocích, které letí nebo už dopadly, zbude na další vlnu
        const next = (c, r) => {
          const caps = r.hit || hit.has(c) ? sentWaves(c, units, srvMs(r.t), pre).map((w) => w.cap) : [], n = caps.length;
          return n ? { n: n + 1, loot: (lootWaves(r.res, r.rate, {}, n + 1, caps)[n] || { loot: 0 }).loot } : null;
        };
        const list = sidePirates(loadObj(SPYDB_KEY), now, fly, pirateInfo, srvMs, next), sure = list.filter((p) => !p.maybe).length;
        return {
          num: () => (sure || !list.length ? String(sure) : list.length + '?'),
          sum: () => [sure ? 'živých ' + sure : '', list.length > sure ? 'nejistých ' + (list.length - sure) : ''].filter(Boolean).join(', '),
          rows: () => {
            if (!list.length) return [note('Žádný živý pirát ve zprávách. Pošli sondy a otevři Oznámení → Špionáž.'), ...histRows()];
            const by = cfg.f.ps, ft = flyNear(), all = list.map((p) => ({ ...p, sec: ft(p.c)?.sec }));
            const val = (p) => (by === 'fly' ? p.sec : by === 'age' ? p.age : p.pi?.to) || Infinity; // co neznám, jde na konec
            if (by) all.sort((a, b) => a.maybe - b.maybe || (val(a) === val(b) ? 0 : val(a) - val(b)));
            return [chips('ps', [['', 'kořist'], ['fly', 'let'], ['end', 'zmizí'], ['age', 'stáří']]), ...all.slice(0, 5).map((p) => {
              const t = el('span', 't', by === 'fly' ? (p.sec ? fmtDur(p.sec / 3600) : '?') : by === 'end' ? (p.pi ? fmtDur((p.pi.to - now) / 3600000) : '?') : by === 'age' ? fmtDur(p.age / 3600000) : short(p.loot));
              if (p.fly) t.append(' ', el('span', 'cgp-sp', 'letí'));
              const [g, s, q] = p.c.split(':');
              return row('p' + p.c, '', '[' + p.c + ']', (p.wave > 1 ? p.wave + '. vlna, ' : '') + (p.maybe ? 'možná už zmizel' : 'zmizí ' + leftText(p.pi, now)), t,
                [[p.wave > 1 ? 'Kořist ' + p.wave + '. vlny' : 'Kořist', short(p.loot)], ['Stáří zprávy', fmtDur(p.age / 3600000)], ['Doba letu', p.sec ? fmtDur(p.sec / 3600) : 'otevři jednou Flotilu'], ['Zmizí', p.pi ? leftText(p.pi, now) : 'neznám']],
                [['Útok ve Flotile', FLEET + '?galaxy=' + g + '&system=' + s + '&position=' + q + '&mission=attack'], ['Galaxie', galHref(p.c)]]);
            }), ...histRows()];
          },
        };
      },
      stitky: () => {
        const groups = sideTags(loadTags()), all = groups.reduce((n, g) => n + g.rows.filter((x) => !x.gone).length, 0);
        return {
          num: () => String(all),
          sum: () => String(all),
          rows: () => {
            const out = groups.length ? [] : [note('Zatím nic. Označ planetu v Galaxii ikonou štítku vpravo v řádku.')];
            let left = 12; // delší seznam ukáže okno Moje štítky
            groups.forEach((g) => {
              const shut = cfg.fold.includes(g.t.id);
              const hd = btn('cgp-wgs', null, '', 't:' + g.t.id, () => { cfg.fold = shut ? cfg.fold.filter((x) => x !== g.t.id) : [...cfg.fold, g.t.id]; save(); draw(); });
              hd.setAttribute('aria-expanded', String(!shut));
              hd.append(sideSvg('arr'), tagPill(g.t), el('small', '', String(g.rows.length)));
              out.push(hd);
              if (shut) return;
              g.rows.slice(0, left).forEach((x) => out.push(x.c
                ? row('s' + g.t.id + x.c, g.t.c, '[' + x.c + ']', x.gone ? 'už tam není' : [x.n, x.who].filter(Boolean).join(', '), '', [['Planeta', x.n || 'bez názvu'], ...(x.who ? [['Hráč', x.who]] : [])], [['Galaxie', galHref(x.c)]])
                : row('', g.t.c, x.n, 'všechny planety hráče')));
              left = Math.max(0, left - g.rows.length);
            });
            out.push(btn('cgp-wge', all > 12 ? 'Všech ' + all + ' a úpravy' : 'Upravit štítky', '', 'tags', () => openTagList()));
            return out;
          },
        };
      },
    };

    let data = {}; // jeden výpočet na jedno kreslení (karta, ikona i náhled berou stejná čísla)
    const get = (k) => {
      if (!data[k]) try { data[k] = W[k](); } catch (e) { console.warn('[CozmoGame Plus]', e); data[k] = { num: () => '!', rows: () => [note('Widget se nepodařilo spočítat.')] }; }
      return data[k];
    };
    const size = { l: { m: '', w: 0 }, r: { m: '', w: 0 } };
    const mini = (side) => docked || size[side].m === 'mini';
    const sideOf = (k) => (cfg.l.includes(k) ? 'l' : 'r');
    const byKey = (key) => [...document.querySelectorAll('.cgp-side [data-k],.cgp-wgp [data-k]')].find((a) => a.dataset.k === key);

    // ----- pohyb (1.65.0): panely se staví celé znovu, hýbe se ale jen to, co je opravdu jiné -----
    const svgMove = (e, o) => { const i = e && e.querySelector('svg'); if (i && MOT === 'full') anim(i, ICON[icoKind(i.dataset.i || '')], { duration: 380, easing: 'ease-out', ...o }); };
    // okénko vyroste z tlačítka from
    const grow1 = (x, from) => {
      const a = boxOf(from), b = boxOf(x);
      x.style.transformOrigin = Math.max(0, Math.min(b.w, a.x + a.w / 2 - b.x)) + 'px ' + Math.max(0, Math.min(b.h, a.y + a.h / 2 - b.y)) + 'px';
      anim(x, [{ opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1 }], { duration: 170 });
    };
    const queue = (l, x, y) => { if (MOT === 'full') [...l].slice(0, 10).forEach((e, i) => enter(e, x, y, { delay: i * 22, duration: 200 })); };
    // zavřené okénko dohraje odchod; použít ani najít už nejde
    const bye = (x, to) => {
      x.querySelectorAll('[data-k],[data-w],[data-at]').forEach((e) => ['k', 'w', 'at'].forEach((k) => delete e.dataset[k]));
      const g = anim(x, [{}, to], { duration: 130, easing: 'ease-in', fill: 'forwards' });
      if (!g) { x.remove(); return; }
      x.inert = true;
      x.style.pointerEvents = 'none';
      g.onfinish = g.oncancel = () => x.remove();
    };
    // pruhy, sloupce, tečky na ose a vlny mapy: dojedou ze staré hodnoty na novou, poprvé od nuly
    let bars = {}, vals = ses('side') || {};
    const first = !ses('side');
    const grow2 = () => {
      const old = bars, n = {};
      bars = {};
      document.querySelectorAll('.cgp-wgq i,.cgp-hb i,.cgp-wga button,.cgp-wgv i').forEach((e) => {
        const w = e.closest('[data-w]'), q = e.matches('.cgp-wgq i'), h = e.matches('.cgp-hb i');
        if (!w) return;
        const p = w.dataset.w + (q ? 'q' : h ? 'h' : e.tagName), i = n[p] = (n[p] || 0) + 1, v = q ? parseFloat(e.style.width) : h ? parseFloat(e.style.height) || 0 : e.className || '-';
        bars[p + i] = v;
        if (!v || v === old[p + i] || i > 24) return;
        const f = q || h ? Math.min(20, (old[p + i] || 0) / v) : 0;
        e.style.transformOrigin = q ? '0 50%' : h ? (e.matches('.neg') ? '50% 0' : '50% 100%') : '50% 50%';
        anim(e, [{ scale: q ? f + ' 1' : h ? '1 ' + f : '0 0' }, { scale: '1 1' }], { duration: 480, delay: q ? 0 : i * 16, fill: 'backwards' });
      });
    };
    const each = (fn) => document.querySelectorAll('.cgp-side [data-w],.cgp-wgp [data-w]').forEach((c) => fn(c, c.dataset.w, c.matches('.cgp-wgi')));
    // kde co stojí: karta, řádky v ní (od horního okraje karty) a zapnutý filtr nebo den
    const spots = () => {
      const o = {};
      if (still()) return o;
      each((c, w, ico) => {
        const b = o[w] = boxOf(c);
        if (ico) return;
        c.querySelectorAll('.cgp-wgn[data-k]').forEach((r) => { o[w + r.dataset.k] = boxOf(r).y - b.y; });
        c.querySelectorAll('.cgp-wgc,.cgp-hb').forEach((g) => { const a = g.querySelector('[aria-pressed=true]'); if (a) o[w + g.className] = { k: a.dataset.k, b: boxOf(a) }; });
      });
      return o;
    };
    const news = () => { // čísla a poplach proti minulému kreslení i minulé stránce
      const was = vals;
      vals = {};
      each((c, w, ico) => {
        const hot = c.matches('.hot');
        vals[w + '!'] = hot ? 'hot' : '';
        if (hot && was[w + '!'] === '') { [...c.children].forEach(shake); svgMove(c, { duration: 700 }); } // rámeček stojí, okraj panelu by ho uřízl
        c.querySelectorAll('em,.cgp-wgh .s,.cgp-wgn[data-k]>.t,.cgp-wgq b').forEach((e, i) => {
          const at = e.matches('[data-at]') ? e : e.querySelector('[data-at]'), r = e.parentElement.dataset.k, k = w + (ico ? '#' : r || '=' + i), v = vals[k] = at ? Number(at.dataset.at) : e.textContent;
          if (still() || !valMoved(was[k], v)) return;
          bump(e);
          if (ico) svgMove(c);
          if (!at && typeof was[k] === 'string') rollNum(e, was[k]);
        });
      });
      ses('side', vals);
    };
    let acting = false; // přesun celých widgetů ukáže act()
    const moved = (was) => {
      news();
      grow2();
      if (still() || !Object.keys(was).length) return;
      const now = spots();
      each((c, w, ico) => {
        const a = was[w], b = now[w];
        if (!a) return;
        const d = a.y - b.y;
        if (!acting && !ico && d && a.x === b.x) anim(c, [{ translate: '0 ' + d + 'px' }, { translate: '0 0' }]);
        if (ico || a.h < 60) return; // z ikony se stala karta: přijede celá
        let n = 0;
        c.querySelectorAll('.cgp-wgn[data-k]').forEach((r) => {
          const y0 = was[w + r.dataset.k], y = now[w + r.dataset.k];
          if (y0 == null) { if (n < 10) { enter(r.parentElement, -10, 0, { delay: n * 22 }); anim(r, [{ backgroundColor: 'rgba(88,166,255,.26)' }, {}], { duration: 800, delay: n * 22 }); } n++; } else if (Math.abs(y0 - y) > 2) anim(r.parentElement, [{ translate: '0 ' + (y0 - y) + 'px' }, { translate: '0 0' }]);
        });
        c.querySelectorAll('.cgp-wgc,.cgp-hb').forEach((g) => { const p = was[w + g.className], q = g.querySelector('[aria-pressed=true]'); if (p && q && p.k !== q.dataset.k) glide(p.b, q); });
      });
    };
    // načtení stránky: poprvé panely přijedou z kraje, pak se jen postupně pohnou ikony
    const arrive = () => {
      if (MOT !== 'full') return;
      [[L, -28], [R, 28], [D, 0]].forEach(([P, x]) => [...P.querySelectorAll('[data-w]')].filter((e) => seenBox(boxOf(e))).slice(0, 10).forEach((e, i) => {
        if (first) enter(e, x, x ? 0 : 24, { delay: i * 45, duration: 340 });
        svgMove(e, { delay: (first ? 260 : 60) + i * 45 });
      }));
    };

    // ----- menu ⋯ -----
    let menu = null;
    const closeMenu = (focus) => {
      if (!menu) return;
      const m = menu;
      menu = null;
      bye(m.el, { opacity: 0, scale: 0.95 });
      m.from.setAttribute('aria-expanded', 'false');
      if (focus) m.from.focus();
    };
    // okénko u tlačítka, vždy celé v okně prohlížeče; drží se nad panelem, ať nezakrývá hru
    const near = (x, from, w, beside) => {
      document.body.append(x);
      const r = from.getBoundingClientRect(), vw = document.documentElement.clientWidth, left = r.left + r.width / 2 < vw / 2;
      const px = beside ? (left ? r.right + 8 : r.left - w - 8) : left || !from.matches('.cgp-wgi') ? r.right - w : r.left;
      x.style.width = w + 'px';
      x.style.left = Math.max(8, Math.min(px, vw - w - 8)) + 'px';
      const low = docked ? r.top - 6 : innerHeight - 8; // v telefonu nad lištou, ať nezakryje své tlačítko
      const top = Math.max(8, Math.min(beside ? r.top : r.bottom + 6, low - x.offsetHeight));
      x.style.top = top + 'px';
      x.style.maxHeight = low - top + 'px'; // rozbalený řádek se posouvá uvnitř, nevyleze z okna
    };
    const openMenu = (from, items) => {
      const again = menu && menu.from === from;
      closeMenu(again);
      if (again) return;
      closePeek();
      const m = el('div', 'cgp-wgm');
      m.setAttribute('role', 'menu');
      items.forEach(([ic, text, fn, off]) => {
        const b = btn('', null, '', '', () => { closeMenu(); fn(); });
        b.setAttribute('role', 'menuitem');
        b.disabled = !!off;
        b.append(sideSvg(ic), text);
        m.append(b);
      });
      m.addEventListener('keydown', (e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (e.key === 'Tab') closeMenu(true);
        if (!step) return;
        e.preventDefault();
        const b = [...m.querySelectorAll('button:not(:disabled)')];
        b[(b.indexOf(document.activeElement) + step + b.length) % b.length].focus();
      });
      near(m, from, Math.min(220, document.documentElement.clientWidth - 16));
      from.setAttribute('aria-expanded', 'true');
      grow1(m, from);
      queue(m.children, 0, -5);
      menu = { el: m, from };
      m.querySelector('button:not(:disabled)')?.focus();
    };

    // ----- náhled ikony: najetí myší, v malém okně klik (pin = drží, dokud ho nezavřeš) -----
    let peek = null, peekT = 0;
    const closePeek = (focus, swap) => { // swap = hned ho nahradí jiné okénko
      clearTimeout(peekT);
      if (!peek) return;
      const p = peek;
      peek = null;
      if (swap) p.el.remove();
      else {
        if (p.el.matches('.sheet')) anim(p.el.firstElementChild, [{}, { transform: 'translateY(100%)' }], { duration: 130, easing: 'ease-in', fill: 'forwards' });
        bye(p.el, p.el.matches('.sheet') ? { opacity: 0 } : { opacity: 0, scale: 0.95 });
      }
      document.body.classList.remove('cgp-sheeton');
      const i = byKey('i:' + p.k);
      if (i) { i.removeAttribute('aria-expanded'); if (focus) i.focus(); }
    };
    const showPeek = (k, pin, to) => { // to = kam prst listuje (1 / −1)
      const was = peek && peek.k, ks = dockKeys(), dir = to || Math.sign(ks.indexOf(k) - ks.indexOf(was));
      closePeek(false, true);
      const from = byKey('i:' + k);
      if (!from || menu || drag || (!pin && !from.matches(':hover'))) return;
      const x = el('div', 'cgp-wgp');
      x.append(card(k, true));
      if (docked) { // telefon: karta vyjede zdola nad lištou, klepnutí vedle ji zavře
        x.classList.add('sheet');
        x.setAttribute('role', 'dialog');
        x.setAttribute('aria-label', SIDE_T[k]);
        x.addEventListener('click', (e) => { if (e.target === x) closePeek(true); });
        document.body.append(x);
        document.body.classList.add('cgp-sheeton');
        from.scrollIntoView({ block: 'nearest', inline: 'center' }); // střed: ukáže i sousední ikonu, která se nevejde
      } else near(x, from, Math.min(300, document.documentElement.clientWidth - 16), mini(sideOf(k)));
      from.setAttribute('aria-expanded', 'true');
      peek = { el: x, k, pin };
      x.addEventListener('mouseenter', () => clearTimeout(peekT));
      x.addEventListener('mouseleave', later);
      tick();
      if (pin) x.querySelector('button,a')?.focus({ preventScroll: true });
      const body = x.querySelector('.cgp-wgb').children;
      if (docked) {
        svgMove(from);
        if (was) anim(x.firstElementChild, [{ translate: dir * 70 + 'px 0', opacity: 0.3 }, { translate: '0 0', opacity: 1 }]);
        else { anim(x, [{ opacity: 0 }, {}], { duration: 160 }); anim(x.firstElementChild, [{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 260 }); }
      } else grow1(x, from);
      queue(body, 0, 8);
      grow2();
    };
    const later = () => { clearTimeout(peekT); if (!peek || !peek.pin) peekT = setTimeout(() => closePeek(), 160); };

    // ----- změny rozvržení: ulož, překresli a přesun ukaž pohybem -----
    const act = (fn, key) => {
      closeMenu();
      closePeek();
      const els = () => [...document.querySelectorAll('.cgp-side [data-w]')], old = {};
      els().forEach((e) => { old[e.dataset.w] = { r: e.getBoundingClientRect(), i: e.matches('.cgp-wgi') }; });
      fn();
      save();
      acting = true;
      draw();
      acting = false;
      const f = key && (byKey(key) || document.querySelector('.cgp-side [data-k^="add:"],.cgp-side [data-k^="ed:"]'));
      if (f) { f.closest('[data-w]')?.scrollIntoView({ block: 'nearest' }); f.focus({ preventScroll: true }); }
      if (still()) return;
      els().forEach((e) => {
        const o = old[e.dataset.w], n = e.getBoundingClientRect(), i = e.matches('.cgp-wgi');
        if (!o) anim(e, [{ opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1 }], { duration: 260 }); // přidaný
        if (!o || !e.animate) return;
        const dx = o.r.left - n.left, dy = o.r.top - n.top, sw = o.i !== i;
        if (!dx && !dy && !sw) return;
        e.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' + (sw ? ' scale(' + (o.i ? 0.25 : 1.6) + ')' : ''), opacity: sw ? 0.2 : 1, transformOrigin: '0 0' },
          { transform: 'none', opacity: 1, transformOrigin: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
      const left = new Set(els().map((e) => e.dataset.w)); // schovaný se rozplyne na svém místě
      Object.keys(old).filter((w) => !left.has(w)).forEach((w) => { const r = old[w].r; ghost({ x: r.left, y: r.top, w: r.width, h: r.height }, '#161b22', '14px', 'scale(.9)'); });
    };
    const move = (k, side, i, min, key) => act(() => { cfg = sideMove(cfg, k, side, i, min); }, key);
    const shrink = (k) => act(() => { if (!cfg.min.includes(k)) cfg.min.push(k); }, 'i:' + k);
    const grow = (k) => act(() => { cfg.min = cfg.min.filter((x) => x !== k); }, 'm:' + k);
    const blockMenu = (k, from) => {
      const s = sideOf(k), to = s === 'l' ? 'r' : 'l', vis = cfg[s].filter((x) => !cfg.min.includes(x)), i = vis.indexOf(k);
      openMenu(from, [
        ['min', 'Zmenšit na ikonu', () => shrink(k)],
        ['side', s === 'l' ? 'Přesunout doprava' : 'Přesunout doleva', () => move(k, to, 0, false, 'o:' + k), !size[to].m],
        ['up', 'Posunout nahoru', () => move(k, s, cfg[s].indexOf(vis[i - 1]), false, 'o:' + k), i <= 0],
        ['down', 'Posunout dolů', () => move(k, s, cfg[s].indexOf(vis[i + 1]) + 1, false, 'o:' + k), i >= vis.length - 1],
        ['hide', 'Schovat widget', () => move(k, '', 0, false, 'add:' + s)],
      ]);
    };

    // ----- tažení myší za hlavičku nebo ikonu (na dotyku slouží menu ⋯, prst posouvá panel) -----
    let drag = false, dragged = false;
    const grip = (g, k, w) => g.addEventListener('pointerdown', (e) => {
      if (e.button || e.pointerType !== 'mouse' || (w !== g && e.target.closest('button'))) return;
      const line = el('div', 'cgp-wgl');
      let gh = null, hit = null;
      const mv = (ev) => {
        if (!ev.buttons) { up(ev); return; } // tlačítko myši pustil mimo okno
        if (!gh) {
          if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
          closePeek();
          closeMenu();
          drag = true;
          gh = el('div', 'cgp-wgg');
          gh.append(sideSvg(k), SIDE_T[k]);
          document.body.append(gh);
          document.body.classList.add('cgp-wgdrag');
          w.classList.add('lift');
        }
        gh.style.left = ev.clientX + 10 + 'px';
        gh.style.top = ev.clientY + 8 + 'px';
        line.remove();
        document.querySelectorAll('.cgp-wgt.in').forEach((t) => t.classList.remove('in'));
        hit = null;
        // pustit jde jen u panelu; nad hrou se nic nezmění
        const s = [['l', L], ['r', R]].find(([x, P]) => { const r = P.getBoundingClientRect(); return size[x].m && !mini(x) && ev.clientX > r.left - 60 && ev.clientX < r.right + 60; });
        if (!s) return;
        const [side, P] = s, tray = P.querySelector('.cgp-wgt');
        if (ev.clientY < tray.getBoundingClientRect().bottom + 4) { tray.classList.add('in'); hit = [side, cfg[side].length, true]; return; }
        const b = [...P.querySelectorAll('.cgp-wg')].find((c) => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        (b || P.lastElementChild).before(line);
        hit = [side, b ? cfg[side].indexOf(b.dataset.w) : cfg[side].length, false];
      };
      const up = (ev) => {
        ['pointermove', 'pointerup', 'pointercancel'].forEach((n) => removeEventListener(n, n === 'pointermove' ? mv : up));
        removeEventListener('blur', up);
        if (!gh) return;
        drag = false;
        dragged = true; // pustit ikonu nad sebou samou není klik
        setTimeout(() => { dragged = false; }, 0);
        gh.remove();
        line.remove();
        w.classList.remove('lift');
        document.body.classList.remove('cgp-wgdrag');
        document.querySelectorAll('.cgp-wgt.in').forEach((t) => t.classList.remove('in'));
        if (hit && ev.type === 'pointerup') move(k, ...hit); else draw();
      };
      addEventListener('pointermove', mv);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
      addEventListener('blur', up);
    });

    const dockKeys = () => [...cfg.l, ...cfg.r].filter((k) => k !== 'radce' || RADCE_ON); // vypnutý rádce by v liště jen zabíral místo
    // karta na telefonu: křížek, tah hlavičky dolů zavře, tah do strany přepne widget
    const swipe = (k, w, hd, b) => {
      const c = btn('cgp-wgx', null, 'Zavřít: ' + SIDE_T[k], 'close', () => closePeek(true));
      c.append(sideSvg('hide'));
      hd.append(c);
      let x = 0, y = 0;
      const start = (e) => { touching = true; x = e.touches[0].clientX; y = e.touches[0].clientY; };
      const end = (go) => (e) => { touching = false; go(e.changedTouches[0].clientX - x, e.changedTouches[0].clientY - y); };
      const stop = () => { touching = false; w.style.transform = ''; };
      hd.addEventListener('touchstart', start, { passive: true });
      hd.addEventListener('touchmove', (e) => { w.style.transform = 'translateY(' + Math.max(0, e.touches[0].clientY - y) + 'px)'; }, { passive: true });
      hd.addEventListener('touchcancel', stop);
      b.addEventListener('touchcancel', stop);
      hd.addEventListener('touchend', end((dx, dy) => { if (dy > 60 && !still()) { closePeek(true); return; } if (dy > 0) anim(w, [{}, { transform: 'none' }], { duration: 160 }); w.style.transform = ''; if (dy > 60) closePeek(true); }));
      b.addEventListener('touchstart', start, { passive: true });
      b.addEventListener('touchend', end((dx, dy) => {
        const ks = dockKeys();
        if (Math.abs(dx) < 70 || Math.abs(dy) > 40 || ks.length < 2) return;
        showPeek(ks[(ks.indexOf(k) + (dx < 0 ? 1 : -1) + ks.length) % ks.length], true, dx < 0 ? 1 : -1);
      }));
    };
    const card = (k, peeking) => {
      const d = get(k), w = el('section', 'cgp-wg' + (d.cls === 'hot' ? ' hot' : '')), hd = el('div', 'cgp-wgh'), b = el('div', 'cgp-wgb'), sum = el('span', 's');
      w.dataset.w = k;
      w.setAttribute('aria-label', SIDE_T[k]);
      hd.append(sideSvg(k), el('h3', '', (!peeking && size[sideOf(k)].m === 'small' ? SIDE_SHORT : SIDE_T)[k]), sum);
      try { sum.append(d.sum ? d.sum() : ''); b.append(...d.rows()); } catch (e) { b.replaceChildren(note('Widget se nepodařilo spočítat.')); console.warn('[CozmoGame Plus]', e); }
      w.append(hd, b);
      if (peeking) { if (docked) swipe(k, w, hd, b); return w; }
      const m = btn('cgp-wgx', null, 'Zmenšit na ikonu: ' + SIDE_T[k], 'm:' + k, () => shrink(k));
      const o = btn('cgp-wgx', null, 'Další možnosti: ' + SIDE_T[k], 'o:' + k, () => blockMenu(k, o));
      o.setAttribute('aria-haspopup', 'menu');
      o.setAttribute('aria-expanded', 'false');
      m.append(sideSvg('min'));
      o.append(sideSvg('more'));
      hd.append(m, o);
      hd.title = 'Přetáhni myší. Dvojklik zmenší na ikonu.';
      hd.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) shrink(k); });
      grip(hd, k, w);
      return w;
    };
    const icon = (k) => {
      const d = get(k), small = mini(sideOf(k)), n = el('em');
      const b = btn('cgp-wgi ' + (d.cls || ''), null, '', 'i:' + k, () => {
        if (dragged) return;
        if (!small) grow(k);
        else if (peek && peek.k === k && peek.pin) closePeek();
        else showPeek(k, true);
      });
      b.dataset.w = k;
      try { n.append(d.num()); } catch (e) { n.textContent = '!'; console.warn('[CozmoGame Plus]', e); }
      b.append(sideSvg(k), n);
      b.addEventListener('pointerenter', (e) => {
        clearTimeout(peekT);
        if (e.pointerType === 'mouse' && !docked && !(peek && (peek.pin || peek.k === k))) peekT = setTimeout(() => showPeek(k), 160);
      });
      b.addEventListener('pointerleave', later);
      if (!small) grip(b, k, b);
      return b;
    };
    const fill = (P, side) => {
      const ks = docked ? dockKeys() : cfg[side];
      if (mini(side)) {
        // telefon: ikona schovaná pod ⋯ jde otevřít i z nabídky
        const under = (k) => docked && byKey('i:' + k).getBoundingClientRect().right > ed.getBoundingClientRect().left + 10;
        const ed = btn('cgp-wgi', null, docked ? 'Další widgety, schovat nebo přidat' : 'Schovat nebo přidat widget', 'ed:' + side, () => openMenu(ed, [
          ...ks.filter(under).map((k) => [k, 'Otevřít: ' + SIDE_T[k], () => showPeek(k, true)]),
          ...ks.map((k) => ['hide', 'Schovat: ' + SIDE_T[k], () => move(k, '', 0, false, 'ed:' + side)]),
          ...SIDE_BLOCKS.filter((k) => !cfg.l.includes(k) && !cfg.r.includes(k)).map((k) => [k, 'Přidat: ' + SIDE_T[k], () => move(k, side, cfg[side].length, false, 'i:' + k)]),
        ]));
        ed.setAttribute('aria-haspopup', 'menu');
        ed.setAttribute('aria-expanded', 'false');
        ed.append(sideSvg('more'));
        P.replaceChildren(...ks.map(icon), ...(docked || ks.length || (side === 'l' && !cfg.r.length) ? [ed] : []));
        return;
      }
      const tray = el('div', 'cgp-wgt'), ft = el('div', 'cgp-wgf'), hidden = SIDE_BLOCKS.filter((k) => !cfg.l.includes(k) && !cfg.r.includes(k));
      tray.append(...ks.filter((k) => cfg.min.includes(k)).map(icon));
      const all = ks.every((k) => cfg.min.includes(k));
      if (ks.length) ft.append(btn('', all ? 'Rozbalit vše' : 'Zmenšit vše na ikony', '', 'all:' + side, () => act(() => { cfg.min = cfg.min.filter((k) => !ks.includes(k)).concat(all ? [] : ks); })));
      // přidávat jde pod panelem, který něco má; když jsou oba prázdné, zůstane tlačítko vlevo
      if (hidden.length && (ks.length || (side === 'l' && !cfg.r.length))) {
        const a = btn('', '+ Přidat widget', '', 'add:' + side, () => openMenu(a, hidden.map((k) => [k, SIDE_T[k], () => move(k, side, cfg[side].length, false, 'm:' + k)])));
        a.setAttribute('aria-haspopup', 'menu');
        a.setAttribute('aria-expanded', 'false');
        ft.append(a);
      }
      P.replaceChildren(tray, ...ks.filter((k) => !cfg.min.includes(k)).map((k) => card(k)), ft);
    };
    const tick = () => {
      const now = nowAbs(); // hodiny hry: odpočet sedí s hrou, i když jdou hodiny počítače jinak
      document.querySelectorAll('.cgp-side [data-at],.cgp-wgp [data-at]').forEach((s) => {
        const at = Number(s.dataset.at), was = s.textContent;
        put(s, 'textContent', at > now ? s.dataset.pre + fmtLeft((at - now) / 1000) : 'teď');
        if (MOT !== 'full' || at - now > 10000 || !was || was === s.textContent) return; // posledních deset vteřin tepe, konec poskočí
        if (at > now) beat(s); else bump(s.closest('em,.s') || s);
      });
    };
    const place = () => {
      const rs = [...host.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
      if (!rs.length) return;
      const left = Math.min(...rs.map((r) => r.left)), right = Math.max(...rs.map((r) => r.right));
      const vw = document.documentElement.clientWidth;
      const top = Math.min(160, Math.max(60, Math.round(Math.min(...rs.map((r) => r.top)) + scrollY)));
      size.l = sideSize(left);
      size.r = sideSize(vw - right);
      docked = sideDock(size.l.m, size.r.m, vw);
      D.hidden = !docked;
      if (!docked) D.replaceChildren(); // skryté ikony by pletly přesuny a fokus
      document.body.classList.toggle('cgp-docked', docked);
      [[L, 'l', left], [R, 'r', vw - right]].forEach(([P, side, free]) => {
        const s = size[side];
        const gap = Math.max(2, Math.min(s.m === 'full' ? 16 : 6, free - s.w - 2)); // panel i ikony stojí hned u hry
        P.hidden = !s.m;
        if (docked) P.replaceChildren(); // ikony jsou v liště dole
        P.classList.toggle('small', s.m === 'small');
        P.classList.toggle('mini', mini(side));
        const x = free - gap - s.w;
        Object.assign(P.style, { width: s.w + 'px', left: (side === 'l' ? x : vw - x - s.w) + 'px', top: top + 'px' });
      });
    };
    let lastW = innerWidth;
    const onResize = () => {
      if (docked && innerWidth === lastW) return; // na telefonu jen zajela lišta prohlížeče nebo klávesnice
      lastW = innerWidth;
      const was = size.l.m + size.r.m + docked;
      closeMenu();
      closePeek();
      place();
      if (size.l.m + size.r.m + docked !== was) draw(); // jiná velikost má jiný obsah
    };
    const draw = () => {
      if (menu || drag || touching) return; // pod rukou nic neměnit
      const a = document.activeElement, k = a && a.closest && a.closest('.cgp-side,.cgp-wgp') ? a.dataset.k : '', was = spots();
      data = {};
      [L, R, D, peek && peek.el].forEach((e) => e && e.style.setProperty('--cgp-h', -(Date.now() % 2000) + 'ms')); // poplach po překreslení plynule pokračuje; na <html> by se přepočítala celá stránka
      place();
      if (peek && peek.el.matches('.sheet') !== docked) closePeek();
      if (L.hidden && R.hidden && !docked) { closePeek(); return; } // není kam kreslit
      // nový útok kartu otevře jednou; když ji pak zmenšíš, zůstane malá
      try {
        const na = newAttacks(attacks(), cfg.atk, nowAbs());
        if (na.fresh.length && !docked) { cfg.atk = na.seen; cfg.min = cfg.min.filter((x) => x !== 'utok'); save(); }
      } catch (e) { console.warn('[CozmoGame Plus]', e); }
      if (docked) { const x = D.childElementCount ? D.scrollLeft : 0; fill(D, 'r'); if (x) D.scrollLeft = x; } else { fill(L, 'l'); fill(R, 'r'); }
      if (peek) {
        const i = byKey('i:' + peek.k), y = peek.el.querySelector('.cgp-wgb')?.scrollTop || 0;
        if (i) { peek.el.replaceChildren(card(peek.k, true)); peek.el.querySelector('.cgp-wgb').scrollTop = y; i.setAttribute('aria-expanded', 'true'); } else closePeek();
      }
      tick();
      document.querySelectorAll('.cgp-side .cgp-wgi[data-w]').forEach((i) => i.setAttribute('aria-label', SIDE_T[i.dataset.w] + ', ' + i.querySelector('em').textContent));
      if (k) byKey(k)?.focus({ preventScroll: true }); // obnova vezme fokus: vrátit
      moved(was);
    };
    draw();
    arrive();
    redrawSide = draw;
    // otevřené menu hry lištu schová. Třídou, ne přes body:has(): kvůli němu prohlížeč při každém tiknutí odpočtů přepočítával celou stránku.
    const nav = document.getElementById('sidebar'), navOpen = () => D.classList.toggle('off', nav.classList.contains('expanded'));
    if (nav) { new MutationObserver(navOpen).observe(nav, { attributes: true, attributeFilter: ['class'] }); navOpen(); }
    addEventListener('resize', onResize);
    document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (menu) closeMenu(true); else if (peek) closePeek(peek.pin); });
    document.addEventListener('pointerdown', (e) => {
      if (menu && !menu.el.contains(e.target) && !menu.from.contains(e.target)) closeMenu();
      if (peek && peek.pin && !peek.el.contains(e.target) && !e.target.closest?.('.cgp-wgi')) closePeek();
    });
    let drawT = 0;
    addEventListener('storage', (e) => {
      if (e.key === SIDE_KEY) cfg = sideCfg(loadObj(SIDE_KEY)); // rozvržení změnila jiná karta: nepřepsat ho starým
      if (e.key && /^cgplus:(timers|radce):/.test(e.key)) radceMemo = null;
      if (document.hidden || !e.key || !/^cgplus:/.test(e.key)) return;
      clearTimeout(drawT); // jiná karta po načtení zapíše víc klíčů naráz: překreslit jednou
      drawT = setTimeout(draw, 200);
    });
    // kapsle nahoře: když se ukáže (útok, nová verze…), vyskočí
    document.querySelectorAll('.cgp-tb').forEach((b) => new MutationObserver((rs) => rs.forEach((r) => { if (r.oldValue !== null && !r.target.hidden) anim(r.target, [{ opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1.12 }, { scale: 1 }], { duration: 380 }); })).observe(b, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden'] }));
    every(1000, tick); // jen odpočty z dat na stránce
    every(30000, draw); // nové výpočty z uložených dat, žádný dotaz na server
  }

  // ---------- start ----------

  // ---------- Pohyb a animace (1.65.0) ----------
  // Jen vzhled: nic neklikne a nic nenačítá. Prvky hry hýbe přes Web Animations API, takže jim nemění styly ani třídy.

  const EASE = 'cubic-bezier(.2,.8,.2,1)';
  const anim = (e, kf, o) => (still() || !e || !e.animate ? null : e.animate(kf, { duration: 220, easing: EASE, ...o }));
  // Příchod prvku. Posun se přičítá k vlastnímu transform prvku (vycentrovaná okna by jinak uskočila).
  const enter = (e, x, y, o) => {
    anim(e, [{ opacity: 0 }, {}], { fill: 'backwards', ...o });
    anim(e, [{ transform: 'translate(' + x + 'px,' + y + 'px)' }, { transform: 'none' }], { fill: 'backwards', composite: 'add', ...o });
  };
  const boxOf = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const seenBox = (b) => b.w > 0 && b.h > 0 && b.y + b.h > 0 && b.y < innerHeight && b.x + b.w > 0 && b.x < innerWidth;
  const mid = (b, s = 1) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, s });
  // Letící prvek nad stránkou (jen plný režim): z bodu a do bodu b, pak zmizí. Bez pohybu se rovnou zavolá done.
  const fly = (node, w, a, b, o, done) => {
    if (MOT !== 'full' || !document.body.animate) { if (done) done(); return; }
    node.classList.add('cgp-fx');
    node.setAttribute('aria-hidden', 'true');
    Object.assign(node.style, { width: w + 'px', height: w + 'px' });
    document.body.append(node);
    const at = (p) => 'translate(' + (p.x - w / 2) + 'px,' + (p.y - w / 2) + 'px) scale(' + p.s + ')';
    const g = anim(node, [{ transform: at(a), opacity: a.o == null ? 1 : a.o }, { opacity: 1, offset: 0.2 }, { transform: at(b), opacity: b.o == null ? 1 : b.o }], { duration: 400, fill: 'both', ...o });
    g.onfinish = g.oncancel = () => { node.remove(); if (done) done(); };
  };
  // Paměť přes načtení stránky (jen tahle karta prohlížeče): odkud přijíždí ukazatel, minulá planeta, minulá čísla
  const ses = (k, v) => {
    try {
      if (v !== undefined) { sessionStorage.setItem('cgplus:mot:' + UNI + ':' + k, JSON.stringify(v)); return v; }
      return JSON.parse(sessionStorage.getItem('cgplus:mot:' + UNI + ':' + k) || 'null');
    } catch (e) { return null; }
  };
  // ---------- Kurzor a kliknutí (1.65.0) ----------
  // Tvar kurzoru kreslí prohlížeč (cursor: url), míří tedy přesně a bez zpoždění. Pohyb jsou prvky vedle něj, jen v plném režimu.
  const CLICK = 'a[href],button,summary,select,label[for],[role="button"],[role="tab"],[onclick],.cursor-pointer,.custom-grid-item';
  // co klik udělá: [výběr, barva, značka u šipky]
  const ACTS = {
    atk: ['a[href*="mission=attack"],[onclick*="sendAttack"]', '#f85149', '<circle cx="22" cy="22" r="3.2"/><path d="M22 16v3M22 25v3M16 22h3M25 22h3"/>'],
    rec: ['a[href*="mission=harvest"],[onclick*="sendHarvest"]', '#a371f7', '<path d="M18 21a4.200 4.200 0 0 1 7.500-1.500M26 17v3h-3M26 23a4.200 4.200 0 0 1-7.500 1.500M18 27v-3h3"/>'],
    spy: ['[onclick*="SendSpy"],[onclick*="sendSpy"],[onclick*="quickSpy"],[onclick*="phalanxScan"],a[href*="mission=espionage"]', '#e3b341', '<path d="M17 22c2.500-4 7.500-4 10 0-2.500 4-7.500 4-10 0z"/><circle cx="22" cy="22" r="1"/>'],
    sim: ['a[href*="combat-simulator"],#btn-simulate', '#58a6ff', '<path d="M20 18.500l5.500 3.500-5.500 3.500z"/>'],
    go: ['#btn-send', '#3fb950', '<path d="M17.500 22l9-4-3.500 9-2-3.500z"/>'],
  };
  const actOf = (t) => (t.closest('a[href]')?.origin ?? location.origin) === location.origin && Object.values(ACTS).find((a) => t.closest(a[0]));
  const sparks = [];
  let sparkN = 0, waved = false;
  const spark = (x, y, dx, dy, s, c, ms) => {
    if (sparks.length < 24) { const n = el('i', 'cgp-fx cgp-cu'); n.setAttribute('aria-hidden', 'true'); document.body.append(n); sparks.push(n); }
    const e = sparks[sparkN++ % sparks.length], at = (a, b, k) => 'translate(' + (a - 4) + 'px,' + (b - 4) + 'px) scale(' + k + ')';
    e.style.background = c;
    anim(e, [{ transform: at(x, y, s), opacity: 0.85 }, { transform: at(x + dx, y + dy, 0.1), opacity: 0 }], { duration: ms, easing: 'ease-out' });
  };
  // Vlna v místě kliknutí, i do prázdna
  const wave = (x, y, t) => {
    if (MOT !== 'full') return;
    const a = CUR === 'act' && t && t.closest && actOf(t), c = a ? a[1] : CUR === 'ship' ? '#e3b341' : '#58a6ff', p = el('i', 'cgp-ping');
    p.style.color = c;
    fly(p, 40, { x, y, s: 0.15, o: 0.9 }, { x, y, s: a ? 1.5 : 1.1, o: 0 }, { duration: 380 });
    if (CUR === 'comet' || CUR === 'ship') for (let i = 0; i < 6; i++) spark(x, y, Math.cos(i * 1.047) * 24, Math.sin(i * 1.047) * 24, 0.6, c, 360);
  };
  const setCursor = (v) => { CUR = v; document.documentElement.dataset.cgpc = v; document.querySelectorAll('.cgp-cr,.cgp-cb').forEach((e) => e.classList.remove('on')); };
  function cursorFx() {
    if (!window.matchMedia || !matchMedia('(any-hover:hover) and (any-pointer:fine)').matches) return; // telefon kurzor nemá
    const svg = (b, x, y, f) => 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke-linejoin="round" stroke-linecap="round">' + b + '</svg>') + '") ' + x + ' ' + y + ',' + f;
    const ship = (c) => '<path d="M2 2l23 9.500-9.500 4-4 9.500z" fill="#0d1117" stroke="' + c + '" stroke-width="2"/><path d="M6 6l7.500 7.500" stroke="' + c + '" stroke-width="1.500"/>';
    const fire = '<path d="M17 17l9 9M20 15.500l7 4M15.500 20l4 7" stroke="#e3b341" stroke-width="2.500"/>';
    const arrow = '<path d="M2 2l5.500 18 3.600-7.400 7.400-3.600z" fill="#f0f6fc" stroke="#0d1117" stroke-width="1.500"/>';
    const dot = '<circle cx="16" cy="16" r="7" stroke="#0d1117" stroke-width="4"/><circle cx="16" cy="16" r="7" stroke="#58a6ff" stroke-width="1.800"/><circle cx="16" cy="16" r="2" fill="#f0f6fc" stroke="#0d1117"/>';
    const H = (k) => 'html[data-cgpc="' + k + '"]', free = ':not(:disabled,.cgp-spied,.cgp-copy,.cgp-wgh,.cgp-lay-grip)', hot = (k) => H(k) + ' :is(' + CLICK + ')' + free;
    document.head.append(el('style', '', [
      H('ship') + ',' + H('ship') + ' .cursor-default{cursor:' + svg(ship('#58a6ff'), 2, 2, 'default') + '}', hot('ship') + '{cursor:' + svg(fire + ship('#79c0ff'), 2, 2, 'pointer') + '}',
      H('aim') + ',' + H('aim') + ' .cursor-default{cursor:' + svg(dot, 16, 16, 'default') + '}', hot('aim') + '{cursor:' + svg(dot, 16, 16, 'pointer') + '}',
      H('act') + ',' + H('act') + ' .cursor-default{cursor:' + svg(arrow, 2, 2, 'default') + '}', hot('act') + '{cursor:' + svg(arrow, 2, 2, 'pointer') + '}',
      ...Object.values(ACTS).map(([q, c, g]) => H('act') + ' :is(' + q + ')' + free + '{cursor:' + svg(arrow + '<circle cx="22" cy="22" r="9" fill="#0d1117" stroke="' + c + '" stroke-width="1.800"/><g stroke="' + c + '" stroke-width="1.800">' + g + '</g>', 2, 2, 'pointer') + '}'),
    ].join('\n')));
    const ring = el('i', 'cgp-fx cgp-cr'), box = el('i', 'cgp-fx cgp-cb');
    box.append(el('b'), el('b'), el('b'), el('b'));
    [ring, box].forEach((e) => e.setAttribute('aria-hidden', 'true'));
    document.body.append(ring, box);
    let lx = 0, ly = 0, was = null;
    const mouse = (e) => e.pointerType === 'mouse' && MOT === 'full';
    document.addEventListener('pointermove', (e) => {
      if (!mouse(e)) return;
      const x = e.clientX, y = e.clientY;
      if (CUR === 'aim') { ring.style.transform = 'translate(' + (x - 17) + 'px,' + (y - 17) + 'px)'; ring.classList.add('on'); return; }
      if (CUR !== 'comet' && CUR !== 'ship') return;
      const d = Math.hypot(x - lx, y - ly);
      if (d < 9) return;
      if (d < 400) { // větší skok = myš se vrátila do okna
        const n = Math.min(3, Math.ceil(d / 14));
        for (let i = 1; i <= n; i++) {
          const px = lx + (x - lx) * i / n, py = ly + (y - ly) * i / n, j = Math.random() * 8 - 4;
          if (CUR === 'ship') spark(px + 18, py + 18, 13 + j, 13 - j, 0.8, i % 2 ? '#e3b341' : '#f0883e', 340);
          else spark(px + 2, py + 4, j, 5, 0.75, i % 2 ? '#58a6ff' : '#a5d6ff', 460);
        }
      }
      lx = x; ly = y;
    }, { passive: true });
    document.addEventListener('pointerover', (e) => {
      if (!mouse(e) || !e.target.closest) return;
      if (CUR === 'aim') {
        const t = e.target.closest(CLICK), b = t && boxOf(t), on = !!b && b.w > 0 && b.w < 460 && b.h < 150;
        if (on) { Object.assign(box.style, { width: b.w + 10 + 'px', height: b.h + 10 + 'px', transform: 'translate(' + (b.x - 5) + 'px,' + (b.y - 5) + 'px)' }); }
        box.classList.toggle('on', on);
      } else if (CUR === 'act') {
        const t = actOf(e.target);
        if (t && t !== was) { const p = el('i', 'cgp-ping'), at = { x: e.clientX + 20, y: e.clientY + 20 }; p.style.color = t[1]; fly(p, 40, { ...at, s: 0.4, o: 0.9 }, { ...at, s: 1, o: 0 }, { duration: 320 }); }
        was = t;
      }
    }, { passive: true });
    const hide = () => { ring.classList.remove('on'); box.classList.remove('on'); };
    document.documentElement.addEventListener('pointerleave', hide);
    addEventListener('scroll', () => box.classList.remove('on'), { passive: true, capture: true });
    document.addEventListener('pointerdown', (e) => {
      if (!mouse(e) || e.button) return;
      waved = true;
      wave(e.clientX, e.clientY, e.target);
      if (CUR === 'aim') anim(box, [{ scale: 1 }, { scale: 0.94 }, { scale: 1 }], { duration: 180 });
    }, true);
    setCursor(CUR);
  }

  // Krátká zpráva po instalaci a po aktualizaci (1.65.0). Hra načítá při každém kliknutí celou stránku, proto zůstává, dokud ji hráč nezavře.
  function hello() {
    let seen = '';
    try { seen = localStorage.getItem(HELLO_KEY) || ''; } catch (e) { return; }
    const kind = helloKind(MY_VER, seen, HAD_DATA), main = document.querySelector('main');
    if (!kind || !main) return;
    const keep = (v) => { try { localStorage.setItem(HELLO_KEY, v); } catch (e) { /* plné úložiště */ } };
    if (kind === 'new') keep('0');
    const box = el('div', 'cgp-back cgp-hello'), txt = el('span'), ok = el('button', '', 'Rozumím'), set = el('button', '', '⚙ Nastavení');
    ok.type = set.type = 'button';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', kind === 'new' ? 'Vítej v CozmoGame Plus' : 'CozmoGame Plus: co je nového');
    txt.textContent = kind === 'new'
      ? 'Vítej v CozmoGame Plus! Přidává do hry přehledy, výpočty a odpočty, flotily ale vždy odesíláš ty. Co nechceš, vypneš v Nastavení nahoře pod CG+.'
      : 'CozmoGame Plus je teď ve verzi ' + MY_VER + '. ' + (NEWS.v === MY_VER ? NEWS.t : '');
    const close = () => { keep(MY_VER); box.remove(); };
    ok.addEventListener('click', close);
    set.addEventListener('click', () => { close(); openSettings(); });
    box.append(txt);
    if (kind === 'upd') { const a = el('a', '', 'Všechny novinky'); a.href = REPO_URL + '/blob/main/CHANGELOG.md'; a.target = '_blank'; a.rel = 'noopener noreferrer'; box.append(a); }
    box.append(set, ok);
    main.prepend(box);
  }

  let lookEnd = 0; // do kdy motionBase sleduje, co se po kliknutí ukázalo
  const setMotion = (v) => { MOT = v; document.documentElement.dataset.cgpm = v; };

  // ---------- Pohyb do všeho (1.65.0) ----------
  // Obecná vrstva pro každou stránku: posouvání, najetí myší, zavírání oken, přesuny řádků, formuláře, odpočty a pozadí.
  const ROWS = 'main > *,main > * > *,main tbody tr,main .custom-grid-item,main [class*="-row"]:not([class*="flex-row"]),main [class*="-card"],main .border-b';
  const NOROW = '#fleet-bar,#pirate-list,.fixed,.cgp-fx,.cgp-sky,svg,script,style'; // vlastní pohyb, nebo se nehýbe
  const rowsOf = () => [...document.querySelectorAll(ROWS)].filter((e) => !e.closest(NOROW)).slice(0, 500);
  // pruhy dojedou na svou hodnotu, křivky se dokreslí
  const growBars = (root) => {
    [...root.querySelectorAll('[style*="width"][style*="%"]:not(.construction-progress-fill)')].slice(0, 40).forEach((e) => {
      const b = boxOf(e);
      if (b.h > 14 || !seenBox(b)) return;
      e.style.transformOrigin = '0 50%'; // v klíčových snímcích by animaci držel hlavní proces a posouvání by se sekalo
      anim(e, [{ scale: '0 1' }, { scale: '1 1' }], { duration: 560 });
    });
    root.querySelectorAll('svg polyline').forEach((p) => { p.setAttribute('pathLength', '1'); anim(p, [{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { duration: 800 }); });
  };
  // na místě zavřeného okna nebo widgetu se rozplyne stín
  const ghost = (b, bg, r, to) => {
    const g = el('i', 'cgp-fx');
    g.setAttribute('aria-hidden', 'true');
    Object.assign(g.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px', background: bg, borderRadius: r });
    document.body.append(g);
    const m = anim(g, [{ opacity: 0.9 }, { opacity: 0, transform: to }], { duration: 190, easing: 'ease-out', fill: 'forwards' });
    if (m) m.onfinish = m.oncancel = () => g.remove(); else g.remove();
  };
  const beat = (e) => anim(e, [{ color: '#fff', textShadow: '0 0 10px #e3b341' }, { textShadow: '0 0 0 rgba(227,179,65,0)' }], { duration: 700, easing: 'ease-out' });
  const bump = (e) => anim(e, [{ scale: 1 }, { scale: 1.3 }, { scale: 1 }], { duration: 420 });
  const shake = (e) => anim(e, [0, -6, 5, -4, 2, 0].map((x) => ({ translate: x + 'px 0' })), { duration: 320, easing: 'ease-out' });
  const flash = (e) => anim(e, [{ boxShadow: '0 0 0 0 rgba(88,166,255,.75)' }, { boxShadow: '0 0 0 7px rgba(88,166,255,0)' }], { duration: 420, easing: 'ease-out' });

  function motionAll() {
    const main = document.querySelector('main');
    if (!main) return;

    // Posouvání stránky: co se objeví poprvé, přijede. Co je vidět hned, řeší pageEnter.
    if (window.IntersectionObserver) {
      const known = new WeakSet();
      let burst = 0, burstAt = 0, y0 = 0, t0 = 0;
      const io = new IntersectionObserver((xs) => {
        // při rychlém posouvání (nad 1,2 px za ms) by příchody nikdo neviděl a telefon by zpomalily z 61 na 45 snímků
        const now = new Set(), t = performance.now(), fast = Math.abs(scrollY - y0) > 1.2 * (t - t0);
        y0 = scrollY;
        t0 = t;
        xs.forEach((x) => {
          const e = x.target, first = !known.has(e);
          known.add(e);
          if (!x.isIntersecting) return;
          io.unobserve(e);
          if (first || fast || still() || Date.now() < lookEnd || x.boundingClientRect.height > innerHeight * 1.2) return;
          for (let p = e.parentElement; p && p !== main; p = p.parentElement) if (now.has(p)) return;
          if (t - burstAt > 350) { burst = 0; burstAt = t; }
          if (++burst > 10) return;
          now.add(e);
          const o = { duration: 300, delay: Math.min(now.size - 1, 8) * 18, fill: 'backwards' }, y = x.boundingClientRect.top < innerHeight / 2 ? -14 : 14;
          anim(e, [{ opacity: 0.2 }, {}], o);
          anim(e, [{ translate: '0 ' + y + 'px' }, { translate: '0 0' }], o);
          growBars(e);
        });
      });
      const phone = !matchMedia('(any-hover:hover)').matches; // na telefonu jen bloky a karty, řádky tabulek by posouvání zpomalily
      rowsOf().filter((e) => !phone || e.matches('main > *,main > * > *,.custom-grid-item,[class*="-card"]')).forEach((e) => io.observe(e));
    }
    growBars(main);

    // Najetí myší: ikona se pohne podle významu, karta zazáří, řádek se rozsvítí
    let over = null, overRow = null;
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse' || MOT !== 'full' || !e.target.closest) return;
      const row = e.target.closest('main tr,main [class*="-row"]:not([class*="flex-row"])'), t = e.target.closest(CLICK + ',[data-tooltip-rich],.cgp-tb,.cgp-wgh');
      if (row !== overRow && row && !row.closest('.cgp-fx')) anim(row, [{ backgroundColor: 'rgba(88,166,255,.13)' }, {}], { duration: 520 });
      overRow = row;
      if (t === over) return;
      over = t;
      if (!t || t.disabled) return;
      const ic = t.matches('.bi') ? t : t.querySelector('.bi,svg,img,[class*="-icon"]');
      if (ic && boxOf(ic).w < 140) anim(ic, ICON[icoKind(ic.dataset.i ?? String(ic.className.baseVal ?? ic.className))], { duration: 380, easing: 'ease-out', ...(ic.matches('.bi') ? { pseudoElement: '::before' } : {}) });
      if (t.matches('.custom-grid-item,[class*="-card"]')) anim(t, [{}, { boxShadow: '0 0 0 1px rgba(88,166,255,.6),0 6px 22px rgba(88,166,255,.28)' }, {}], { duration: 620 });
      else if (t.tagName === 'BUTTON') anim(t, [{ translate: '0 0' }, { translate: '0 -2px' }, { translate: '0 0' }], { duration: 260 });
    }, { passive: true });

    // Zavření okna: okno zmizí hned (hra ho schová), na jeho místě se rozplyne stín
    const closing = () => {
      const w = [...document.querySelectorAll('.fixed.inset-0,[aria-modal="true"],[role="dialog"]')].map((e) => ({ e, b: boxOf(e) })).filter((x) => seenBox(x.b) && !x.e.parentElement.closest('.fixed.inset-0,[aria-modal="true"]'));
      if (!w.length) return;
      w.forEach((x) => {
        const full = x.b.w >= innerWidth * 0.95 && x.b.h >= innerHeight * 0.95, kids = [...x.e.querySelectorAll('*')].slice(0, 12);
        const card = full ? kids.find((k) => { const c = boxOf(k); return c.w > 0 && c.w < innerWidth * 0.95 && c.h > 40; }) : x.e, clear = (c) => !c || /, 0\)$|^transparent$/.test(c);
        x.bg = full ? [x.e, ...kids].filter((k) => k === x.e || boxOf(k).w >= innerWidth * 0.95).map((k) => getComputedStyle(k).backgroundColor).find((c) => !clear(c)) : '';
        if (card) { const s = getComputedStyle(card); x.card = { b: boxOf(card), bg: clear(s.backgroundColor) ? '#161b22' : s.backgroundColor, r: s.borderRadius }; }
      });
      requestAnimationFrame(() => requestAnimationFrame(() => w.forEach((x) => {
        if (x.e.isConnected && boxOf(x.e).w) return;
        if (x.bg) ghost({ x: 0, y: 0, w: innerWidth, h: innerHeight }, x.bg, '0', 'none');
        if (x.card) ghost(x.card.b, x.card.bg, x.card.r, 'translateY(10px) scale(.96)');
      })));
    };
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !still()) closing(); }, true);

    // Po kliknutí: řádky a bloky, které se posunuly (řazení, rozbalení), přejedou na nové místo a změněná pole blesknou
    addEventListener('click', (e) => {
      if (still() || !e.target.closest) return;
      closing();
      if (!e.target.closest('main')) return;
      const y0 = scrollY, at = new Map(), near = (b) => b.w > 0 && b.h > 0 && b.y < innerHeight * 1.5 && b.y + b.h > -innerHeight / 2;
      rowsOf().forEach((r) => { if (at.size < 260 && !r.contains(e.target)) { const b = boxOf(r); if (near(b)) at.set(r, b); } });
      const vals = [...document.querySelectorAll('main input:not([type=checkbox]):not([type=radio]):not([type=hidden])')].slice(0, 150).map((i) => [i, i.value]);
      const settle = (again) => {
        if (scrollY !== y0) return;
        const d = new Map();
        let n = 0, moves = 0;
        at.forEach((a, r) => {
          if (!r.isConnected) return;
          const b = boxOf(r);
          if (!b.w) return;
          let up = r.parentElement;
          while (up && !d.has(up)) up = up.parentElement;
          const p = up ? d.get(up) : [0, 0], x = a.x - b.x, y = a.y - b.y;
          d.set(r, [x, y]);
          if (Math.abs(x - p[0]) + Math.abs(y - p[1]) < 7) return; // drobný posun dělá i stisk tlačítka
          n++;
          if (moves < 24 && (seenBox(a) || seenBox(b)) && ++moves) anim(r, [{ translate: (x - p[0]) + 'px ' + (y - p[1]) + 'px' }, { translate: '0 0' }], { duration: 280 });
        });
        if (!n && again) setTimeout(settle, 140, false); // řazení, které hra dodělá o chvíli později
      };
      requestAnimationFrame(() => requestAnimationFrame(() => settle(true)));
      setTimeout(() => vals.filter(([i, v]) => i.value !== v && i !== document.activeElement && seenBox(boxOf(i))).slice(0, 30).forEach(([i]) => flash(i)), 80);
    }, true);

    // Formuláře: pole se při vstupu rozsvítí, přepínač poskočí, špatně vyplněné pole zavrtí hlavou
    document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches('input:not([type=checkbox]):not([type=radio]),select,textarea')) flash(e.target); });
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.matches || !t.matches('input[type=checkbox],input[type=radio],select')) return;
      const s = seenBox(boxOf(t)) ? t : t.closest('label') || t.nextElementSibling;
      anim(s, [{ scale: 1 }, { scale: t.tagName === 'SELECT' ? 1.03 : 1.14 }, { scale: 1 }], { duration: 240 });
    });
    document.addEventListener('invalid', (e) => shake(e.target), true);
    const toasts = document.getElementById('game-toast-container');
    if (toasts) new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((n) => {
      const ic = n.querySelector && n.querySelector('.bi');
      if (!ic) return;
      if (/bi-(x|exclamation)/.test(ic.className)) shake(ic); else anim(ic, [{ scale: 0.3 }, { scale: 1.25 }, { scale: 1 }], { duration: 420 });
    }))).observe(toasts, { childList: true });

    // Posledních deset vteřin odpočtu tepe
    let clocks = [], clocksAt = -1e9;
    every(1000, () => {
      if (MOT !== 'full') return;
      if (performance.now() - clocksAt > 9000) { clocksAt = performance.now(); clocks = [...document.querySelectorAll('.global-fleet-timer,[id*="countdown"],[class*="countdown"],[id*="timer"]')]; } // hledat v celé stránce stačí jednou za čas
      clocks.filter((e) => e.isConnected && !e.childElementCount && lastSec(e.textContent)).slice(0, 12).forEach((e) => { if (seenBox(boxOf(e))) beat(e); });
    });

    // Občas za stránkou proletí meteor (jen počítač, na telefonu není mezi panely vidět)
    if (matchMedia('(min-width:1000px) and (any-hover:hover)').matches) every(11000, () => {
      if (MOT !== 'full') return;
      const m = el('i', 'cgp-met'), x = Math.random() * innerWidth, y = Math.random() * innerHeight * 0.4, a = 'translate(' + x + 'px,' + y + 'px) rotate(155deg)';
      m.setAttribute('aria-hidden', 'true');
      document.body.append(m);
      const g = anim(m, [{ transform: a + ' translateX(0)', opacity: 0 }, { opacity: 0.8, offset: 0.25 }, { transform: a + ' translateX(520px)', opacity: 0 }], { duration: 1300, easing: 'ease-in' });
      if (g) g.onfinish = g.oncancel = () => m.remove(); else m.remove();
    });
  }

  // Záložky, přepínače a menu hry i doplňku: zvýraznění přejede ze staré na novou
  const TABS = ['.nav-link', '.game-tab', '.seg-btn', '.inbox-main-tab', '.inbox-sub-tab', '.step-tab', '.speed-btn', '.detail-lane-pill', '.ov-lane-pill', '.cgp-set-nav button', '.cgp-st-bar button', '.cgp-chip'];
  const tabOn = (e) => /(^|\s)(active|is-active|on|selected|[a-z-]+-active|(border|text)-accent-blue)(\s|$)/.test(e.className) ||
    ['aria-selected', 'aria-pressed', 'aria-current'].some((a) => /^(true|page)$/.test(e.getAttribute(a) || '')) || /accent-blue/.test(e.getAttribute('style') || '');
  const glide = (a, e) => {
    const b = boxOf(e);
    if (!a || !seenBox(a) || !seenBox(b) || (Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2)) return;
    const g = el('i', 'cgp-fx cgp-gl');
    Object.assign(g.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px', color: getComputedStyle(e).color });
    document.body.append(g);
    const m = anim(g, [{ transform: 'translate(' + (a.x - b.x) + 'px,' + (a.y - b.y) + 'px) scale(' + a.w / b.w + ',' + a.h / b.h + ')', opacity: 0.32 }, { transform: 'none', opacity: 0.28, offset: 0.75 }, { transform: 'none', opacity: 0 }], { duration: 360 });
    if (!m) { g.remove(); return; }
    m.onfinish = m.oncancel = () => g.remove();
  };

  // Klepnutí: stisk, vlnka, přejezd záložky a příchod toho, co se kliknutím ukázalo. Funguje na všech stránkách bez jejich znalosti:
  // krátce po kliknutí se sleduje, které prvky přestaly být skryté nebo přibyly.
  function motionBase() {
    const OWN = '.cgp-help,.cgp-pop,.cgp-wgp,.cgp-wgm,.cgp-watch-toast,.cgp-ret,.cgp-fx,.cgp-ld,script,style'; // mají vlastní příchod
    const IN = '#pirate-list,#fleet-bar,.cgp-fx,.cgp-side,svg';
    let any = false, dir = 0, own = false, src = null;
    // Přepnutí záložky vymění obsah a nový přijede. Vlastní widget, který se zrovna jen překreslil časovačem, ne: blikal by.
    const swap = (t) => { const w = any && !own && t.closest('[class*="cgp-"]'); return any && (!w || w.contains(src)); };
    // velký blok přijde po částech (rámeček zůstane stát, řádky a karty v něm přijedou za sebou)
    const parts = (e, n) => { const kids = [...e.children].slice(0, 40).filter((x) => seenBox(boxOf(x))); return n < 4 && kids.length && boxOf(e).h > 160 ? kids.flatMap((x) => parts(x, n + 1)) : [e]; };
    const reveal = (recs) => {
      const s = new Set(), moved = new Set(recs.flatMap((r) => [...r.removedNodes])); // přesunutý prvek není nový, jeho přejezd dělá motionAll
      recs.forEach((r) => {
        const t = r.target, was = r.oldValue;
        if (r.type === 'childList') { if (!r.removedNodes.length || swap(t)) r.addedNodes.forEach((n) => { if (n.nodeType === 1 && !moved.has(n)) s.add(n); }); return; }
        if (r.attributeName === 'open') { if (was == null && t.open && t.tagName === 'DETAILS') [...t.children].slice(1).forEach((x) => s.add(x)); return; }
        if (r.attributeName === 'hidden' ? was != null && !t.hidden : r.attributeName === 'class' ? /(^|\s)hidden(\s|$)/.test(was || '') && !t.classList.contains('hidden') : /display:\s*none/.test(was || '') && t.style.display !== 'none') s.add(t);
      });
      const out = [];
      [...s].slice(0, 200).forEach((e) => {
        if (!e.isConnected || e.matches(OWN) || e.closest(IN)) return;
        for (let p = e.parentElement; p; p = p.parentElement) if (s.has(p)) return;
        const b = boxOf(e);
        if (b.h < 12 || !seenBox(b)) return;
        if (b.w >= innerWidth * 0.95 && b.h >= innerHeight * 0.95 && getComputedStyle(e).position === 'fixed') { // okno přes celou stránku: pozadí se rozsvítí, karta přijede
          anim(e, [{ opacity: 0 }, {}], { duration: 160 });
          const card = [...e.querySelectorAll('*')].slice(0, 12).find((x) => { const c = boxOf(x); return c.w > 0 && c.w < innerWidth * 0.95 && c.h > 40; });
          if (card) anim(card, [{ transform: 'translateY(14px) scale(.97)' }, { transform: 'none' }], { composite: 'add', duration: 240 });
          return;
        }
        out.push(...parts(e, 0));
      });
      out.slice(0, 24).forEach((e, i) => enter(e, dir * 22, dir ? 0 : 8, { delay: Math.min(i, 10) * 22 }));
    };
    const mo = new MutationObserver(reveal);
    let stop = 0;
    const look = (ms, a, d) => {
      any = a; dir = d; lookEnd = Date.now() + ms;
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
      clearTimeout(stop);
      stop = setTimeout(() => mo.disconnect(), ms);
    };

    document.addEventListener('click', (e) => {
      if (still() || !e.target.closest) return;
      if (e.detail && !waved) wave(e.clientX, e.clientY, e.target); // myš už vlnu udělala při stisku
      waved = false;
      const hit = e.target.closest('button,a,summary,.custom-grid-item,[role="button"]');
      if (!hit || hit.disabled) return;
      const b = boxOf(hit);
      anim(hit, [{ scale: 1 }, { scale: 1 - Math.min(0.06, 6 / (b.w || 100)) }, { scale: 1 }], { duration: 170 });
      const sel = TABS.find((x) => e.target.closest(x)), tab = sel && e.target.closest(sel);
      src = hit;
      own = !!sel && /cgp-/.test(sel);
      if (!tab) { look(PAGE === 'galaxy' ? 1500 : 900, PAGE === 'galaxy', 0); return; }
      const all = [...(tab.closest('nav,[role="tablist"]') || tab.parentElement).querySelectorAll(sel)], old = all.find(tabOn);
      const from = old && boxOf(old), d = old && old !== tab ? Math.sign(all.indexOf(tab) - all.indexOf(old)) : 0;
      if (tab.href && !/^#/.test(tab.getAttribute('href'))) { if (from) ses('tab', { sel, x: from.x + scrollX, y: from.y + scrollY, w: from.w, h: from.h, d, t: Date.now() }); return; }
      look(1500, sel !== '.speed-btn', d); // rychlost letu nic nepřepíná, jen se přepočítají čísla
      if (old && old !== tab) requestAnimationFrame(() => requestAnimationFrame(() => { if (tabOn(tab) && !tabOn(old)) glide(from, tab); }));
    }, true);
    // Galaxie: šipky a WASD mění řádky bez kliknutí
    if (PAGE === 'galaxy') document.addEventListener('keydown', (e) => { if (!still() && Date.now() > lookEnd - 1000) look(1500, true, /^(d|w|arrowright|arrowup)$/i.test(e.key) ? 1 : /^(a|s|arrowleft|arrowdown)$/i.test(e.key) ? -1 : 0); });

    // Odchod na jinou stránku: hra ji načítá celou, tak aspoň hned ukázat, že se něco děje
    let bar = null;
    const back = () => { if (bar) bar.remove(); bar = null; document.querySelector('main')?.classList.remove('cgp-lv'); };
    const leave = () => {
      if (still() || bar) return;
      bar = el('div', 'cgp-ld');
      document.body.append(bar);
      anim(bar, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(.7)', offset: 0.25 }, { transform: 'scaleX(.95)' }], { duration: 4000, fill: 'forwards' });
      document.querySelector('main')?.classList.add('cgp-lv');
      setTimeout(back, 8000); // stránka se nezměnila (stažení, zrušený odchod)
    };
    addEventListener('click', (e) => {
      const a = !e.defaultPrevented && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.target.closest && e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.origin !== location.origin || (a.href.includes('#') && a.pathname === location.pathname && a.search === location.search)) return;
      leave();
    });
    addEventListener('submit', (e) => { if (!e.defaultPrevented) leave(); });
    addEventListener('pageshow', (e) => { if (e.persisted) back(); });
  }

  // Číslo dojede z hodnoty from na tu, která v textu je; když text mezitím změní hra, přestane
  const rollNum = (e, was) => {
    const w = document.createTreeWalker(e, 4);
    let n = w.nextNode();
    while (n && !/\d/.test(n.data)) n = w.nextNode();
    if (!n || /\d\s*[a-z:]/.test(n.data)) return; // časy (5h 20m, 12:30) nechat
    const full = n.data, re = /(\d[\d.\u00a0]*)(,\d+)?/, m = re.exec(full), num = (x) => parseFloat(x[1].replace(/[.\u00a0]/g, '') + (x[2] || '').replace(',', '.'));
    const old = was == null ? null : re.exec(was);
    if (was != null && (!old || was.replace(re, '').trim() !== full.replace(re, '').trim())) return;
    const to = num(m), from = old ? num(old) : 0, dec = m[2] ? m[2].length - 1 : 0, t0 = performance.now();
    if (from === to) return;
    let last = full;
    const step = (t) => {
      if (n.data !== last) return;
      const k = Math.min(1, Math.max(0, (t - t0) / 520)), [i, f] = (from + (to - from) * (1 - (1 - k) ** 3)).toFixed(dec).split('.');
      last = n.data = k < 1 ? full.replace(re, i.replace(/\B(?=(\d{3})+$)/g, '.') + (f ? ',' + f : '')) : full;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // Přílet surovin: ikony doletí z lišty flotil do políček a ukáže se +X. Úbytek jen jako −X.
  const resChip = (sum, land) => {
    const src = document.querySelector('#fleet-bar .bi-rocket');
    RES.forEach((k, i) => {
      const v = sum[k], box = document.getElementById('resource-' + k)?.closest('.resource-box');
      if (!v || !box || still()) return;
      const show = () => {
        box.classList.add('cgp-rb');
        const c = el('span', 'cgp-plus', (v > 0 ? '+' : '−') + short(Math.abs(v)));
        c.style.color = v > 0 ? '#7ee787' : '#f0883e';
        box.append(c);
        const g = anim(c, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none', offset: 0.08 }, { opacity: 1, transform: 'none', offset: 0.85 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 3200 });
        g.onfinish = g.oncancel = () => c.remove();
        if (v > 0) anim(box, [{ boxShadow: 'inset 0 0 0 0 rgba(126,231,135,0)' }, { boxShadow: 'inset 0 0 22px 0 rgba(126,231,135,.5)', offset: 0.2 }, { boxShadow: 'inset 0 0 0 0 rgba(126,231,135,0)' }], { duration: 900 });
      };
      const ic = box.querySelector('.resource-icon'), a = src && boxOf(src), b = ic && boxOf(ic);
      if (!land || !(v > 0) || !a || !b || !seenBox(a) || !seenBox(b)) { show(); return; }
      fly(el('i', 'resource-icon ' + k), 40, { ...mid(a, 0.3), o: 0 }, mid(b, b.w / 40), { delay: i * 70, easing: 'cubic-bezier(.4,0,.2,1)' }, show);
    });
  };

  // Lety z lišty jednou za sekundu; ostatní části si berou FLY.list a události dopad / návrat
  const FLY = { list: [], on: [] };
  function flightsLive() {
    const KEY = 'cgplus:skyt:' + UNI, mine = new Set(planetLinks().map((a) => coordKey(a.textContent))), was = new Map();
    const glow = el('div', 'cgp-al');
    glow.hidden = true;
    glow.setAttribute('aria-hidden', 'true');
    document.body.append(glow);
    let rows = null, seen = loadObj(KEY);
    const home = coordKey(planetLinks().find((a) => /inset/.test(a.getAttribute('style') || ''))?.textContent);
    // měsíc má souřadnice své planety a let je nerozliší: pak radši nepřipsat nic než cizí náklad
    const sole = planetLinks().filter((a) => coordKey(a.textContent) === home).length === 1;
    FLY.on.push((f, what) => {
      if (what !== 'home' || !sole || f.from !== home || !f.res || !RES.some((k) => f.res[k] > 0)) return;
      ses('res', null);
      FLY.landed = true;
      if (typeof window.adjustResource === 'function') landRes(f.res, liveRes, window.adjustResource);
      resChip(f.res, true);
    });
    const tick = () => {
      const now = nowAbs(), r = fleetRows();
      if (r !== rows) {
        rows = r;
        const f = skyFlights(r, mine, seen, now);
        FLY.list = f.list;
        if (r.length && JSON.stringify(f.seen) !== JSON.stringify(seen)) { seen = f.seen; saveObj(KEY, seen); }
      }
      FLY.list.forEach((f) => {
        const st = skyPos(f, now).st, { st: old, go } = was.get(f.id) || {};
        was.set(f.id, { st, go: f.go });
        // odvolaná flotila se otočí před cílem (žádný zásah) a doma je jen to, co se vracelo
        const what = old === 'out' && st !== 'out' && now >= go ? 'hit' : old === 'back' && st === 'done' ? 'home' : '';
        if (what) FLY.on.forEach((fn) => fn(f, what));
      });
      const foes = isOn('glow') ? FLY.list.filter((f) => f.foe && f.go > now) : [], hot = new Set(foes.map((f) => f.to));
      put(glow, 'hidden', !foes.length);
      if (foes.length) glow.style.setProperty('--a', (0.2 + 0.6 * Math.max(0, 1 - (Math.min(...foes.map((f) => f.go)) - now) / 18e5)).toFixed(2));
      planetLinks().forEach((a) => a.classList.toggle('cgp-hot', hot.has(coordKey(a.textContent))));
    };
    tick();
    every(1000, tick);
  }

  // Letový prostor: otevřená planeta uprostřed a kolem ní všechny její lety.
  // Dvě plátna: spodní (hvězdy, dráhy, cíle, popisky) se kreslí jednou za vteřinu, horní (jen lodě) plynule. Planeta je obrázek hry, záři dělá CSS.
  function sky() {
    const bar = document.getElementById('fleet-bar'), head = bar && bar.firstElementChild, cur = planetLinks().find((a) => /inset/.test(a.getAttribute('style') || ''));
    const home = cur ? coordKey(cur.textContent) : '';
    if (!head || !home) return;
    const KEY = 'cgplus:sky', kind = PAGE === '' ? 'home' : 'page', name = cur.querySelector('.truncate')?.textContent.trim() || home;
    const read = () => { const o = loadObj(KEY); return [typeof o[kind] === 'boolean' ? o[kind] : kind === 'home', o[kind + '+'] === true]; }; // výchozí: otevřený jen na Přehledu
    let [open, all] = read(), peek = false; // peek = prázdná mapa otevřená klikem, jen do dalšího načtení
    const air = el('span', 'cgp-sky-n', '· odsud nic neletí');
    const b = el('button', 'cgp-skyb'), box = el('div', 'cgp-sky'), map = el('div', 'cgp-sky-m'), c1 = el('canvas'), c2 = el('canvas'), orb = el('span', cur.querySelector('.planet-icon')?.className || ''), none = el('p');
    const foot = el('div', 'cgp-sky-f'), chips = el('span'), more = el('button');
    b.type = more.type = 'button';
    b.append(el('i', 'bi bi-radar'));
    b.setAttribute('aria-label', 'Letový prostor');
    b.setAttribute('data-tooltip', 'Letový prostor');
    c1.setAttribute('role', 'img');
    c2.setAttribute('aria-hidden', 'true');
    chips.style.display = 'contents';
    foot.append(chips, more);
    map.append(c1, orb, c2, none);
    box.append(map, foot);
    head.lastElementChild.before(b);
    head.after(box);
    air.hidden = true;
    document.getElementById('fleet-bar-slots')?.after(air);
    const x1 = c1.getContext && c1.getContext('2d'), x2 = x1 && c2.getContext('2d');
    if (!x1 || !x2) return;

    const FOE = '255,59,48', FONT = 'px ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif';
    let W = 0, H = 0, dpr = 1, wide = false, tone = '110,150,255', bg = null, pick = { list: [], away: 0 }, G = [], R = 44, on = false, vis = true, last = 0, moving = false, quick = 0, hot = null, sig = '', side = new Map();
    const lanes = new Map(), pings = new Map(), homes = [], tints = {}, arts = {};
    const sheet = (w, h) => { const c = el('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
    const hmsLeft = (ms) => { const x = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(x / 3600), m = Math.floor(x / 60) % 60, p = (v) => String(v).padStart(2, '0'); return (h ? h + ':' + p(m) : m) + ':' + p(x % 60); };
    // barva mise ze hry jako „r,g,b“; tmavší odstíny (návrat) zesvětlí, ať jsou na mapě čitelné
    const tint = (c) => {
      if (tints[c]) return tints[c];
      x2.fillStyle = '#58a6ff';
      x2.fillStyle = c || '#58a6ff';
      const v = /^#(..)(..)(..)$/.exec(x2.fillStyle), a = v ? v.slice(1).map((h) => parseInt(h, 16)) : [88, 166, 255], k = Math.max(1, 240 / Math.max(1, ...a));
      return (tints[c] = a.map((n) => Math.min(255, Math.round(n * k))).join());
    };
    const col = (f) => (f.foe ? FOE : tint(f.c)), A = (c, a) => 'rgba(' + c + ',' + a + ')';
    // předkreslená záře a loď: stín (shadowBlur) v každém snímku by byl drahý
    const art = (c) => {
      if (arts[c]) return arts[c];
      const glow = sheet(96, 96), ship = sheet(96, 96), g = glow.getContext('2d'), s = ship.getContext('2d'), r = g.createRadialGradient(48, 48, 0, 48, 48, 48), l = s.createLinearGradient(0, -8, 0, 8);
      r.addColorStop(0, A(c, 0.75)); r.addColorStop(0.25, A(c, 0.28)); r.addColorStop(1, A(c, 0));
      g.fillStyle = r; g.fillRect(0, 0, 96, 96);
      l.addColorStop(0, '#fff'); l.addColorStop(0.48, A(c, 1)); l.addColorStop(0.52, A(c, 0.85)); l.addColorStop(1, '#10151f');
      s.translate(48, 48); s.scale(2.6, 2.6);
      s.fillStyle = l;
      s.beginPath(); s.moveTo(13, 0); s.quadraticCurveTo(3, -2.6, -8, -8.2); s.lineTo(-4.6, -1.6); s.lineTo(-7, 0); s.lineTo(-4.6, 1.6); s.lineTo(-8, 8.2); s.quadraticCurveTo(3, 2.6, 13, 0); s.fill();
      s.strokeStyle = 'rgba(255,255,255,.7)'; s.lineWidth = 0.5;
      s.beginPath(); s.moveTo(11, 0); s.lineTo(-5, 0); s.stroke();
      return (arts[c] = { glow, ship });
    };
    const quad = (o, k) => { const m = 1 - k; return [m * m * o.a[0] + 2 * m * k * o.c[0] + k * k * o.z[0], m * m * o.a[1] + 2 * m * k * o.c[1] + k * k * o.z[1]]; };
    const ring = (x, X, Y, r) => { x.beginPath(); x.arc(X, Y, r, 0, 7); x.stroke(); };
    const nm = (f) => (f.n > 1 ? f.n + '× ' : '') + (f.foe ? 'na tebe' : f.to);
    const tm = (f, p) => (p.st === 'back' ? '↩ ' : f.stay ? '⏸ ' : '') + hmsLeft(p.left);
    const text = (x, s, X, Y, c, right, z = 12) => { x.font = '600 ' + z + FONT; x.textAlign = right ? 'right' : 'left'; x.textBaseline = 'middle'; x.fillStyle = c; x.fillText(s, X, Y); };

    // Kde má let místo: strana se drží, výška se při změně pořadí přesune plynule
    const plan = () => {
      const m = W < 520, L = pick.list, now = nowAbs(), lw = m ? 92 : W < 640 ? 150 : 168, cy = H / 2, cx = W / 2, rx = Math.max(R + 30, cx - lw), ry = cy - 22, near = new Set(L.slice(0, 6).map((f) => f.id));
      const legs = L.map((f) => (f.go || f.back) - f.s), far = Math.max(1, ...legs);
      moving = false;
      quick = 0;
      G = [];
      [0, 1].forEach((s) => {
        const sg = s ? 1 : -1, rows = L.filter((f) => side.get(f.id) === s).sort((a, z) => z.foe - a.foe || String(a.t).localeCompare(String(z.t)) || a.s - z.s);
        const mine = rows.map((f, i) => {
          const y1 = cy + ((i + 0.5) / rows.length - 0.5) * (H - 34), y0 = lanes.get(f.id), y = y0 == null || MOT !== 'full' || Math.abs(y1 - y0) < 0.5 ? y1 : y0 + (y1 - y0) * 0.2;
          if (y !== y1) moving = true;
          lanes.set(f.id, y);
          // delší let = cíl dál od planety; útok na mě přilétá od kraje
          const leg = (f.go || f.back) - f.s, e = Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2 * 0.94)), tx = cx + sg * (R + 8 + (rx - R - 8) * e * (f.foe ? 1 : 0.55 + 0.45 * Math.sqrt(leg / far))), th = Math.atan2((y - cy) * 0.9, tx - cx);
          const S = [cx + Math.cos(th) * R, cy + Math.sin(th) * R];
          quick = Math.max(quick, Math.hypot(tx - S[0], y - S[1]) / Math.max(1, leg / 1000));
          return { f, p: skyPos(f, now), rgb: col(f), a: S, z: [tx, y], c: [(S[0] + tx) / 2 - (y - cy) * 0.22 * sg, (S[1] + y) / 2 + Math.abs(tx - S[0]) * 0.1 * (y < cy ? -1 : 1)], sg, show: wide || f.foe || near.has(f.id) };
        });
        const lab = mine.filter((o) => o.show), pad = m ? 14 : 11;
        skySpread(lab.map((o) => o.z[1]), m ? 25 : 15, pad, H - pad).forEach((y, i) => { lab[i].ly = y; });
        G.push(...mine);
      });
      return { m, lw, cx, cy, rx, ry };
    };
    const base = () => {
      if (!W || !H || !pick.list.length) return;
      const x = x1, { m, lw, cx, cy, rx, ry } = plan();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.drawImage(bg, 0, 0);
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.lineWidth = 1;
      [0.4, 0.7, 1].forEach((k, i) => { x.strokeStyle = A(tone, 0.2 - i * 0.045); x.beginPath(); x.ellipse(cx, cy, R + (rx - R) * k, R * 0.5 + (ry - R * 0.5) * k, 0, 0, 7); x.stroke(); });
      G.forEach((o) => {
        const c = o.rgb, h = o.f.id === hot, out = o.p.st === 'out', [X, Y] = o.z;
        x.strokeStyle = A(c, h ? 0.9 : o.f.foe ? 0.6 : o.show ? 0.36 : 0.16);
        x.lineWidth = h || o.f.foe ? 1.6 : 1;
        x.beginPath(); x.moveTo(...o.a); x.quadraticCurveTo(...o.c, X, Y); x.stroke();
        x.globalAlpha = o.show || h ? 1 : 0.55;
        x.strokeStyle = A(c, 1); x.lineWidth = 1.4; x.fillStyle = out ? '#070a11' : A(c, 1);
        x.beginPath(); x.arc(X, Y, out ? 3.4 : 2.4, 0, 7); x.fill(); x.stroke();
        if (out) { x.lineWidth = 1; x.globalAlpha *= 0.4; ring(x, X, Y, 6.4); }
        x.globalAlpha = 1;
        if (!o.show) return;
        const y = o.ly, r = o.sg > 0, near = r ? W - lw + 2 : lw - 2;
        x.strokeStyle = 'rgba(140,160,190,.16)'; x.lineWidth = 1;
        x.beginPath(); x.moveTo(X + o.sg * 10, Y); x.lineTo(near - o.sg * 14, y); x.lineTo(near, y); x.stroke();
        const n = o.f.foe ? '#ffb4ae' : '#dbe4ee';
        if (m) { const e = r ? W - 8 : 8; text(x, nm(o.f), e, y - 6, n, r, 11); text(x, tm(o.f, o.p), e, y + 6, A(c, 1), r, 11); } else { text(x, nm(o.f), r ? W - lw + 8 : 14, y, n); text(x, tm(o.f, o.p), r ? W - 14 : lw - 8, y, A(c, 1), true); }
      });
    };
    const ship = (x, o, now, t) => {
      const p = skyPos(o.f, now), q = o.f.foe ? 1 - p.k : p.k, d = o.f.foe || p.st === 'back' ? 1 : -1, P = quad(o, q), big = o.f.foe || o.f.n > 1, sz = big ? 11 : 8.5, k = art(o.rgb);
      if (p.st === 'done') return;
      if (o.f.stay && p.st === 'out') { const w = t / 900; P[0] = o.z[0] + Math.cos(w) * 11; P[1] = o.z[1] + Math.sin(w) * 6; } // čeká na místě: krouží kolem cíle
      const u = quad(o, Math.min(1, q + 0.01)), v = quad(o, Math.max(0, q - 0.01)), an = o.f.stay && p.st === 'out' ? Math.atan2(Math.cos(t / 900) * 6, -Math.sin(t / 900) * 11) : Math.atan2(u[1] - v[1], u[0] - v[0]) + (d > 0 ? Math.PI : 0);
      x.globalCompositeOperation = 'lighter';
      if (!(o.f.stay && p.st === 'out')) {
        // ohon: jeden zužující se tvar, plamen se jemně chvěje
        const w0 = (big ? 2.7 : 1.9) * (0.93 + 0.07 * Math.sin(t / 110 + o.z[1])), l = [], r = [];
        let end = P;
        for (let i = 0; i < 8; i++) {
          const s = q + d * 0.3 * i / 7, e = Math.min(1, Math.max(0, s)), Q = quad(o, e), f = quad(o, Math.min(1, e + 0.01)), g = quad(o, Math.max(0, e - 0.01)), dx = f[0] - g[0], dy = f[1] - g[1], n = Math.hypot(dx, dy) || 1, w = w0 * (1 - i / 7);
          l.push([Q[0] - dy / n * w, Q[1] + dx / n * w]);
          r.unshift([Q[0] + dy / n * w, Q[1] - dx / n * w]);
          end = Q;
          if (s !== e) break;
        }
        if (Math.hypot(P[0] - end[0], P[1] - end[1]) > 1) {
          const g = x.createLinearGradient(...P, ...end);
          g.addColorStop(0, A(o.rgb, 0.95)); g.addColorStop(0.3, A(o.rgb, 0.42)); g.addColorStop(1, A(o.rgb, 0));
          x.fillStyle = g;
          x.beginPath(); l.concat(r).forEach((z, i) => (i ? x.lineTo(...z) : x.moveTo(...z))); x.fill();
        }
      }
      const gl = sz * (big ? 5.2 : 4);
      x.drawImage(k.glow, P[0] - gl / 2, P[1] - gl / 2, gl, gl);
      x.globalCompositeOperation = 'source-over';
      x.save(); x.translate(...P); x.rotate(an); x.drawImage(k.ship, -sz, -sz, sz * 2, sz * 2); x.restore();
      o.at = P;
    };
    const live = (t) => {
      if (!W || !H) return;
      const x = x2, now = nowAbs(), cx = W / 2, cy = H / 2;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.clearRect(0, 0, W, H);
      if (!pick.list.length) return;
      G.forEach((o) => ship(x, o, now, t));
      // zásah: záblesk, dvě vlny a jiskry
      pings.forEach((s, id) => {
        const k = (t - s) / 1100, o = G.find((g) => g.f.id === id);
        if (k >= 1) { pings.delete(id); return; }
        if (!o || k < 0) return;
        const [X, Y] = o.z, e = 1 - (1 - k) ** 3, g = 74 * (1 - k);
        x.globalCompositeOperation = 'lighter';
        x.drawImage(art(o.rgb).glow, X - g / 2, Y - g / 2, g, g);
        x.strokeStyle = A(o.rgb, 1 - k); x.lineWidth = 1.6;
        ring(x, X, Y, 4 + e * 26); ring(x, X, Y, 2 + e * 14);
        x.beginPath();
        for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.3, r = e * (15 + i * 7 % 12); x.moveTo(X + Math.cos(a) * r, Y + Math.sin(a) * r); x.lineTo(X + Math.cos(a) * (r + 5 * (1 - k)), Y + Math.sin(a) * (r + 5 * (1 - k))); }
        x.stroke();
        x.globalCompositeOperation = 'source-over';
      });
      // přistání doma: vlna kolem planety
      for (let i = homes.length - 1; i >= 0; i--) {
        const k = (t - homes[i][0]) / 1200;
        if (k >= 1) homes.splice(i, 1); else if (k >= 0) { x.strokeStyle = A(homes[i][1], 0.8 * (1 - k)); x.lineWidth = 2.2 * (1 - k) + 0.4; ring(x, cx, cy, R + 3 + (1 - (1 - k) ** 3) * 34); }
      }
      if (pick.list[0].foe) { const k = (t % 1800) / 1800; x.strokeStyle = A(FOE, 0.85 * (1 - k)); x.lineWidth = 2; ring(x, cx, cy, R + 4 + k * 26); }
      const o = hot && G.find((g) => g.f.id === hot);
      if (o) {
        const p = skyPos(o.f, now), s = nm(o.f) + ' · ' + (o.f.foe ? 'útok' : o.f.t) + ' · ' + tm(o.f, p);
        x.font = '600 12' + FONT;
        const w = x.measureText(s).width + 18, X = Math.max(6, Math.min(W - w - 6, o.z[0] - w / 2)), Y = o.z[1] > 40 ? o.z[1] - 34 : o.z[1] + 12;
        x.fillStyle = 'rgba(10,14,22,.94)'; x.strokeStyle = A(o.rgb, 0.8); x.lineWidth = 1;
        x.beginPath(); if (x.roundRect) x.roundRect(X, Y, w, 22, 6); else x.rect(X, Y, w, 22);
        x.fill(); x.stroke();
        text(x, s, X + 9, Y + 11.5, '#f0f6fc');
      }
    };
    // Lodě se většinou hnou o zlomek bodu za vteřinu: stačí 15 snímků, při zásahu, přesunu nebo rychlém letu 30. Mimo obrazovku nebo zavřený stojí.
    const loop = (t) => {
      if (box.hidden || !vis || MOT !== 'full' || !pick.list.length) { on = false; return; }
      requestAnimationFrame(loop);
      if (t - last < (moving || hot || quick > 5 || pings.size || homes.length ? 32 : 65)) return;
      last = t;
      if (moving) base();
      live(t);
    };
    const go = () => { if (MOT !== 'full') live(0); else if (!on) { on = true; requestAnimationFrame(loop); } };

    // Hvězdné pozadí v barvě planety: kreslí se jen při změně velikosti
    const space = () => {
      bg = sheet(W * dpr, H * dpr);
      const x = bg.getContext('2d'), fog = (X, Y, r, c) => { const g = x.createRadialGradient(X, Y, 0, X, Y, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); };
      x.scale(dpr, dpr);
      x.fillStyle = '#070a11'; x.fillRect(0, 0, W, H);
      fog(W / 2, H / 2, Math.max(230, W * 0.42), A(tone, 0.13)); fog(W * 0.84, H * 0.1, W * 0.36, 'rgba(40,96,170,.12)'); fog(W * 0.12, H, W * 0.34, 'rgba(96,60,170,.1)');
      let s = 11;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647; // pokaždé stejné hvězdy
      for (let i = 0; i < W * H / 1500; i++) { const a = r(), z = a > 0.96 ? 1.5 : 0.8; x.globalAlpha = 0.12 + a * a * 0.65; x.fillStyle = r() < 0.2 ? '#a9c8ff' : '#fff'; x.fillRect(r() * W, r() * H, z, z); }
    };
    const fit = (force) => {
      const w = map.clientWidth, n = pick.list.length, m = w < 520, one = [0, 1].map((s) => pick.list.filter((f) => side.get(f.id) === s).length), full = Math.max(190, Math.max(...one) * (m ? 26 : 22) + (m ? 40 : 54)), d = Math.min(2, devicePixelRatio || 1);
      if (!w) return;
      const can = full > 252, h = !n ? 72 : can && !all ? 252 : full, sum = pick.list.reduce((a, f) => a + f.n, 0);
      wide = !can || all;
      R = m ? (h > 252 ? 34 : 30) : h > 252 ? 56 : 44;
      put(more, 'hidden', !can);
      put(more, 'textContent', all ? 'Zobrazit méně' : 'Zobrazit všech ' + sum);
      if (more.getAttribute('aria-expanded') !== String(all)) more.setAttribute('aria-expanded', String(all));
      if (!force && w === W && h === H && d === dpr) return;
      [W, H, dpr] = [w, h, d];
      put(map.style, 'height', H + 'px');
      map.style.setProperty('--y', H / 2 + 'px');
      map.style.setProperty('--d', (n ? R * 2 : 46) + 'px');
      [c1, c2].forEach((c) => { c.width = W * dpr; c.height = H * dpr; c.style.height = H + 'px'; });
      space();
    };
    const refresh = (force) => {
      pick = skyPick(FLY.list, home, nowAbs(), 999);
      const L = pick.list, n = L.length, see = n ? open || peek : peek; // když nic neletí, mapa se sbalí sama a sama se zase otevře
      put(box, 'hidden', !see);
      put(air, 'hidden', n > 0);
      b.classList.toggle('cgp-skyb-0', !n);
      if (b.getAttribute('aria-expanded') !== String(see)) b.setAttribute('aria-expanded', String(see));
      const tip = 'Letový prostor' + (n ? '' : ': z této planety teď nic neletí');
      if (b.getAttribute('data-tooltip') !== tip) { b.setAttribute('data-tooltip', tip); b.setAttribute('aria-label', tip); }
      if (!see) return;
      if (!learned) learn();
      side = skySides(side, L);
      [...lanes.keys()].forEach((id) => { if (!side.has(id)) lanes.delete(id); });
      if (hot && !side.has(hot)) hot = null;
      map.classList.toggle('cgp-sky-0', !n);
      none.hidden = n > 0;
      put(foot, 'hidden', !n);
      put(none, 'textContent', n ? '' : 'Z planety ' + name + ' teď nic neletí.' + (pick.away ? ' Z ostatních planet: ' + pick.away + '.' : ''));
      const by = new Map();
      L.forEach((f) => { const k = f.foe ? 'Útok na tebe' : f.t; by.set(k, [(by.get(k) || [0])[0] + f.n, col(f)]); });
      const s = JSON.stringify([...by.entries(), pick.away]);
      if (s !== sig) {
        sig = s;
        chips.replaceChildren(...[...by.entries()].map(([t, [k, c]]) => { const e = el('span'), i = el('i'); i.style.background = A(c, 1); e.append(i, t + ' ', el('b', '', String(k))); return e; }), ...(pick.away ? [el('span', '', 'z jiných planet ' + pick.away)] : []));
      }
      const lab = 'Letový prostor planety ' + name + ': ' + L.map((f) => (f.foe ? 'útok na tebe' : (f.n > 1 ? f.n + '× ' : '') + f.t + ' ' + f.to)).join(', ');
      if (c1.getAttribute('aria-label') !== lab) c1.setAttribute('aria-label', lab);
      fit(force === true);
      if (vis) { base(); go(); }
    };
    // Záře má barvu planety: jednou ji spočítá z obrázku hry a zapamatuje si ji
    const setTone = (c) => { tone = c; map.style.setProperty('--g', c); };
    setTone(tone);
    const learn = () => {
      const id = (/\bp\d+\b/.exec(orb.className) || [''])[0], had = (loadObj(KEY).tone || {})[id], cs = getComputedStyle(orb), url = (/url\("(.+?)"\)/.exec(cs.backgroundImage) || [])[1], im = new Image();
      learned = true;
      if (/^\d+,\d+,\d+$/.test(had)) { setTone(had); return; }
      if (!id || !url) return;
      im.onload = () => {
        try {
          const [nx, ny] = cs.backgroundSize.split(' ').map((v) => Math.round(parseFloat(v) / 100)), [px, py] = cs.backgroundPosition.split(' ').map((v) => parseFloat(v) / 100), w = im.width / nx, h = im.height / ny, x = sheet(16, 16).getContext('2d'), s = [0, 0, 0];
          x.drawImage(im, Math.round(px * (nx - 1)) * w, Math.round(py * (ny - 1)) * h, w, h, 0, 0, 16, 16);
          const d = x.getImageData(0, 0, 16, 16).data;
          for (let i = 0; i < d.length; i += 4) { const k = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); [0, 1, 2].forEach((j) => { s[j] += d[i + j] * k * k; }); }
          const top = Math.max(...s);
          if (!(top > 0)) return;
          setTone(s.map((v) => Math.round(70 + v / top * 170)).join());
          const o = loadObj(KEY);
          saveObj(KEY, { ...o, tone: { ...o.tone, [id]: tone } });
          refresh(true);
        } catch (e) { /* bez barvy zůstane modrá */ }
      };
      im.src = url;
    };
    let learned = false;
    const keep = (o) => saveObj(KEY, { ...loadObj(KEY), ...o });
    // rozevření: planeta vyroste, dráhy se rozletí od ní a pak naskočí lodě
    const intro = () => {
      anim(orb, [{ transform: 'scale(.55)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520 });
      anim(c1, [{ transform: 'scale(.86)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 620 });
      anim(c2, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: 760 });
    };
    b.addEventListener('click', () => {
      if (pick.list.length) { open = box.hidden; peek = false; keep({ [kind]: open }); } else peek = !peek;
      refresh();
      if (!box.hidden) intro();
    });
    more.addEventListener('click', () => {
      all = !all;
      keep({ [kind + '+']: all });
      refresh();
      anim(c1, [{ opacity: 0.25 }, { opacity: 1 }], { duration: 380 });
      if (!all && box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' });
    });
    onStored(KEY, () => { [open, all] = read(); refresh(); });
    // najetí myší nebo klepnutí: nejbližší loď nebo cíl do 18 bodů
    const aim = (e) => {
      const d = (P) => (P ? Math.hypot(P[0] - e.offsetX, P[1] - e.offsetY) : 99), n = G.reduce((a, o) => { const v = Math.min(d(o.at), d(o.z)); return v < a[0] ? [v, o.f.id] : a; }, [18, null])[1];
      if (n !== hot) { hot = n; base(); go(); }
    };
    c2.addEventListener('pointermove', aim);
    c2.addEventListener('pointerdown', aim);
    c2.addEventListener('pointerleave', (e) => { if (hot && e.pointerType === 'mouse') { hot = null; base(); go(); } });
    if (window.ResizeObserver) new ResizeObserver(() => { if (!box.hidden && map.clientWidth !== W) refresh(); }).observe(map);
    if (window.IntersectionObserver) new IntersectionObserver((x) => { vis = x[x.length - 1].isIntersecting; if (vis) refresh(); }).observe(box);
    FLY.on.push((f, what) => {
      if (box.hidden || !vis || MOT !== 'full') return;
      if (what === 'hit' && !f.foe && f.from === home) pings.set(f.id, performance.now());
      if (f.foe ? what === 'hit' && f.to === home : what === 'home' && f.from === home) { homes.push([performance.now(), f.foe ? FOE : tone]); anim(orb, [{ transform: 'none' }, { transform: 'scale(1.05)' }, { transform: 'none' }], { duration: 520 }); }
    });
    refresh();
    every(1000, refresh);
  }

  // Fronty na Přehledu: obrázek se staví odspodu podle toho, kolik je hotovo
  function jobsLive() {
    const jobs = new Map(); // obrázek → pruh; u loděnice první pruh = kusy z celé objednávky
    document.querySelectorAll('main [id^="overview-"][id*="-progress"]').forEach((bar) => {
      const card = bar.closest('.border'), pic = card && card.querySelector('.confirm-form button > [class*="-icon"]');
      if (!pic || jobs.has(pic)) return;
      const f = el('i', 'cgp-bl');
      pic.classList.add('cgp-rb');
      pic.append(f);
      jobs.set(pic, { bar, card, f, done: false });
    });
    const orb = document.querySelector('.overview-hero .planet-icon')?.parentElement;
    if (orb) orb.append(el('i', 'cgp-moon'));
    const tick = () => jobs.forEach((j) => {
      const k = Math.min(1, (parseFloat(j.bar.style.width) || 0) / 100);
      j.f.style.setProperty('--k', k.toFixed(4));
      if (k >= 1 && !j.done) { j.done = true; anim(j.card, [{ boxShadow: '0 0 0 0 rgba(227,179,65,0)' }, { boxShadow: '0 0 30px 0 rgba(227,179,65,.6)', offset: 0.2 }, { boxShadow: '0 0 0 0 rgba(227,179,65,0)' }], { duration: 1000 }); }
    });
    tick();
    every(1000, tick);
  }

  // Flotila: karta lodi se plní podle vybraného podílu, pruh ukazuje nosnost a po odeslání lodě odletí do lišty
  function fleetMotion() {
    const cards = [...document.querySelectorAll('.fleet-ship-card[data-ship-type]')].map((e) => {
      const t = e.dataset.shipType, i = document.getElementById('ship-' + t), f = el('i', 'cgp-fk');
      e.append(f);
      return { e, t, i, f, max: Number(e.dataset.max) || 0, cap: Number(e.dataset.cargoUnit) || 0 };
    }).filter((c) => c.i);
    const grid = cards.length && cards[0].e.parentElement.parentElement;
    if (!grid) return;
    const cap = el('div', 'cgp-cap'), bar = el('i'), txt = el('span');
    cap.append(bar, txt);
    grid.append(cap);
    const all = cards.reduce((a, c) => a + c.max * c.cap, 0), val = (c) => (typeof window.parseShipValueWithK === 'function' ? window.parseShipValueWithK(c.i.value) : parseNum(c.i.value)) || 0;
    const draw = () => {
      let sum = 0;
      cards.forEach((c) => { const n = Math.min(c.max, val(c)); sum += n * c.cap; c.f.style.setProperty('--k', c.max ? n / c.max : 0); });
      bar.style.setProperty('--k', all ? sum / all : 0);
      put(txt, 'textContent', sum ? 'Vybrané lodě unesou ' + short(sum) : 'Vybrané lodě unesou 0');
    };
    const later = () => setTimeout(draw, 40); // hra doplní počty až po našem posluchači
    ['click', 'input', 'change'].forEach((t) => document.addEventListener(t, later));
    cards.forEach((c) => new MutationObserver(draw).observe(c.e, { attributes: true, attributeFilter: ['class'] })); // předvyplnění ze simulátoru a „Vše“
    draw();
    const ok = document.getElementById('send-success'), dst = document.querySelector('#fleet-bar .bi-rocket');
    if (!ok || !dst) return;
    new MutationObserver(() => {
      if (ok.classList.contains('hidden')) return;
      const a = boxOf(document.getElementById('btn-send') || ok), b = boxOf(dst), up = seenBox(b) ? mid(b, 0.2) : { x: innerWidth / 2, y: -30, s: 0.3 };
      cards.filter((c) => val(c) > 0).slice(0, 5).forEach((c, i) => fly(el('i', 'ship-icon ' + c.t), 56, { x: a.x + a.w / 2 + (i - 2) * 46, y: a.y - 10, s: 1, o: 0 }, { ...up, o: 0.4 }, { duration: 360, delay: i * 30, easing: 'cubic-bezier(.5,0,.2,1)' }));
      anim(document.getElementById('fleet-bar-slots'), [{ color: '#7ee787' }, {}], { duration: 500, delay: 100 });
    }).observe(ok, { attributes: true, attributeFilter: ['class'] });
  }

  // Piráti: radar v záhlaví, řádky přejíždějí na nové místo a po spodku řádku je vidět, jak daleko let je
  function pirateMotion() {
    const list = document.getElementById('pirate-list'), headr = document.querySelector('main .page-header');
    if (!list) return;
    const keyOf = (r) => coordKey(r.querySelector('.pr-coords')?.textContent), rowsNow = () => [...list.querySelectorAll('.pirate-row')];
    const rad = el('div', 'cgp-rad'), beam = el('i'), dots = new Map();
    rad.setAttribute('aria-hidden', 'true');
    if (headr) { headr.classList.add('cgp-radh'); headr.append(rad); }
    const sweep = () => {
      if (MOT !== 'full') return;
      anim(beam, [{ transform: 'rotate(0)', opacity: 1 }, { transform: 'rotate(360deg)', opacity: 1, offset: 0.9 }, { transform: 'rotate(400deg)', opacity: 0 }], { duration: 1400, easing: 'linear' });
      dots.forEach((u) => { const a = u.a / 400; anim(u.e, [{ opacity: 0 }, { opacity: 0, offset: Math.max(0.01, a - 0.01) }, { opacity: 1, offset: Math.min(0.98, a + 0.02) }, {}], { duration: 1400, easing: 'linear' }); });
    };
    let old = null, first = true;
    const flights = () => {
      const now = nowAbs(), by = new Map();
      FLY.list.forEach((f) => { const p = skyPos(f, now); if (!f.foe && p.st === 'out') { const k = (/spion|špion|espion/i.test(f.t || '') ? 's' : 'a') + f.to, x = by.get(k); if (!x || p.left < x.p.left) by.set(k, { p, c: f.c }); } });
      rowsNow().forEach((r) => {
        const c = keyOf(r);
        [['a', '.cgp-trk', r], ['s', '.cgp-eye', r.querySelector('.spy-btn')]].forEach(([k, cls, host]) => {
          if (!host) return;
          const f = by.get(k + c);
          let e = host.querySelector(cls);
          if (!f) { if (e) e.remove(); return; }
          if (!e) { e = el('span', cls.slice(1)); if (k === 'a') e.append(el('i')); host.append(e); host.style.position = 'relative'; }
          e.style.setProperty('--k', f.p.k.toFixed(4));
          if (k === 'a' && f.c) e.style.color = f.c;
        });
      });
    };
    const arrive = () => {
      const rows = rowsNow(), far = Math.max(1, ...rows.map((r) => parseNum(r.querySelector('.pr-dist')?.textContent || '') || 0));
      dots.clear();
      rad.replaceChildren(beam, ...rows.map((r) => {
        r.classList.add('cgp-pm');
        const u = el('u', /\(t\)/.test(r.textContent) ? 't' : ''), [g, s, p] = keyOf(r).split(':').map(Number), a = ((g * 97 + s * 0.72 + p * 5) % 360 + 360) % 360 || 0, d = 8 + 34 * (parseNum(r.querySelector('.pr-dist')?.textContent || '') || 0) / far;
        u.style.left = 46 + Math.sin(a * Math.PI / 180) * d + 'px';
        u.style.top = 46 - Math.cos(a * Math.PI / 180) * d + 'px';
        dots.set(keyOf(r), { e: u, a });
        return u;
      }));
      if (!still()) {
        const h = innerHeight;
        let n = 0;
        rows.forEach((r) => {
          const y = boxOf(r).y, o = old && old.get(keyOf(r));
          if (o != null) { if (Math.abs(o - y) > 1 && Math.min(o, y) < h && Math.max(o, y) > -60) anim(r, [{ transform: 'translateY(' + (o - y) + 'px)' }, { transform: 'none' }], { duration: 300 }); } // stejný pirát přejede na nové místo
          else if ((first || old) && y < h && y > -60) enter(r, 0, 8, { delay: Math.min(n++, 12) * 18 });
        });
      }
      if (first || old) sweep();
      first = false;
      old = null;
      flights();
    };
    document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.seg-btn,[id^="pirate-hide"],#pirate-active-range')) old = new Map(rowsNow().map((r) => [keyOf(r), boxOf(r).y])); }, true);
    list.addEventListener('pointerover', (e) => { const r = e.target.closest('.pirate-row'), k = r && keyOf(r); dots.forEach((u, c) => u.e.classList.toggle('h', c === k)); });
    list.addEventListener('pointerleave', () => dots.forEach((u) => u.e.classList.remove('h')));
    onPirateList(arrive);
    every(1000, flights);
    FLY.on.push((f, what) => {
      if (what !== 'hit') return;
      const r = rowsNow().find((x) => keyOf(x) === f.to);
      if (r) anim(r, [{ backgroundColor: f.c || '#f85149' }, {}], { duration: 900 });
    });
  }

  // Po načtení stránky: ukazatel menu přejede, planeta přeletí do záhlaví, obsah přijde po částech a čísla dojedou.
  // Obsah se schovává jen před prvním vykreslením. Když už ho prohlížeč ukázal, zůstane na místě (jinak by bliknul).
  function pageEnter() {
    const main = document.querySelector('main'), paints = performance.getEntriesByType ? performance.getEntriesByType('paint') : [];
    if (!main) return;
    const fresh = !paints.length, tab = ses('tab'), cur = activePlanet().id, was = ses('pl');
    ses('tab', null);
    ses('pl', cur);
    let dir = 0;
    if (tab && Date.now() - tab.t < 15000) {
      const now = [...document.querySelectorAll(tab.sel)].find(tabOn);
      if (now) glide({ x: tab.x - scrollX, y: tab.y - scrollY, w: tab.w, h: tab.h }, now);
      if (tab.sel !== '.nav-link') dir = tab.d;
    }
    const secs = [...main.children].slice(1).filter((e) => e.tagName !== 'SCRIPT' && seenBox(boxOf(e)));
    if (fresh) {
      secs.forEach((e, i) => { if (getComputedStyle(e).position !== 'fixed') enter(e, dir * 24, dir ? 0 : 10, { delay: Math.min(i, 8) * 35 }); });
      [...document.querySelectorAll('main .custom-grid-item')].filter((e) => seenBox(boxOf(e))).slice(0, 36).forEach((e, i) => anim(e, [{ scale: 0.92 }, { scale: 1 }], { delay: 60 + i * 12, fill: 'backwards', duration: 260 }));
    }
    if (fresh) document.querySelectorAll('main h1').forEach((e) => { if (seenBox(boxOf(e))) anim(e, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 420, fill: 'backwards' }); });
    document.querySelectorAll('main .construction-progress-fill').forEach((e) => anim(e, [{ transform: 'scaleX(0)', transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 600 }));
    // čísla v záhlaví: poprvé od nuly, pak jen když se od minula změnila
    const nums = ses('num') || {}, here = {}, before = nums[PAGE];
    document.querySelectorAll('main .page-hud-value, main .text-lg.font-bold.tabular-nums').forEach((e, i) => {
      here[i] = e.textContent.trim().slice(0, 40);
      if (still() || !seenBox(boxOf(e))) return;
      if (before && before[i] != null) rollNum(e, before[i]); else if (fresh) rollNum(e, null);
    });
    ses('num', { ...nums, [PAGE]: here });
    // planeta přeletí ze seznamu do záhlaví Přehledu
    const orb = document.querySelector('.overview-hero .planet-icon'), src = was && was !== cur && planetLinks().find((a) => planetIdOf(a) === cur)?.querySelector('.planet-icon');
    if (orb && src && MOT === 'full') {
      const a = boxOf(src), b = boxOf(orb);
      if (seenBox(a) && seenBox(b)) {
        if (fresh) anim(orb, [{ opacity: 0 }, { opacity: 0 }], { duration: 420 });
        fly(el('span', orb.className.replace(/\S*(w|h)-\S+/g, '')), Math.round(b.w), mid(a, a.w / b.w), mid(b), { duration: 420 }, () => anim(orb, [{ scale: 1.08 }, { scale: 1 }], { duration: 260 }));
      } else anim(orb, [{ scale: 0.7 }, { scale: 1 }], { duration: 320 });
    }
    // suroviny proti minulé stránce: o co přibylo víc než z výroby (přílet), nebo co se utratilo
    const live = () => { const l = liveRes(); return { pid: cur, t: nowAbs(), v: RES.map((k) => l[k] || 0) }; };
    if (!Object.keys(liveRes()).length) return; // stránka bez živých zásob: nula by se příště ukázala jako přílet
    const o = ses('res'), n = live();
    if (o && o.pid === cur && Array.isArray(o.v) && n.t >= o.t) {
      const sum = {};
      RES.forEach((k, i) => { const made = ((window.RESOURCE_FILL && window.RESOURCE_FILL[k]?.rate) || 0) * (n.t - o.t) / 36e5, d = n.v[i] - o.v[i]; const x = d > 0 ? d - made : d; if (Math.abs(x) > Math.max(1000, o.v[i] * 1e-4, made * 0.5)) sum[k] = x; });
      if (Object.keys(sum).length) resChip(sum, RES.some((k) => sum[k] > 0));
    }
    ses('res', n);
    addEventListener('pagehide', () => { if (!FLY.landed) ses('res', live()); });
  }

  // ---------- Sběr trosek: kolik recyklátorů poslat ----------
  // Po odeslání doplněk nikam nepřechází (do 1.71.2 sám otevíral další krok). Stránky otevírá jen hráč.
  // Kolik recyklátorů na cíl ještě poslat. n null = nejde spočítat
  const recFor = (c) => {
    const fly = flyTo(c, nowAbs()), spy = /:16$/.test(c) ? aliSpy(c) : loadObj(SPYDB_KEY)[c];
    let last = null;
    try { last = JSON.parse(sessionStorage.getItem('cgp-simlast:' + UNI)); } catch (e) { /* bez simulace */ }
    // počet ze simulace stejného cíle má přednost: je to číslo, které hráč viděl
    const sim = last && Array.isArray(last.target) && last.target.join(':') === c && Date.now() - last.t < 72e5 && last.rec > 0 ? Math.ceil(last.rec) : 0;
    // první vlna už dopadla: další je jen pro kořist, flotila obránce v bitvě nebude
    const hit = attackStatus(c).back > 0, rows = hit ? fleetRows().filter((f) => f.to === c && isRecRow(f) && !f.ally) : [];
    const been = rows.some((f) => f.back && f.cargo > 0 && !rows.some((x) => !x.back && x.id === f.id)); // vracejí se s troskami
    const d = debrisRec(spy, loadObj(UNITS_KEY), SHIP_EXTRA, fly.first ? meIn(fly.first, c) : null, debRate(c).full);
    // u hráče zpráva zná jen trosky, které tam už leží; co přibude z bitvy, řekne až simulace
    const npc = !!spy && !!(spy.pir || spy.post || spy.ali), all = sim || (npc || !fly.atk ? d.n : 0);
    return { n: been ? 0 : all > 0 || (npc && !d.debris) ? Math.max(0, all - fly.recN) : null, been, on: fly.recN, atk: fly.atk };
  };
  function harvestInfo() {
    const ind = document.getElementById('step-indicator'), rec = document.getElementById('ship-recycler');
    if (!ind || !rec) return;
    const at = () => ['galaxy', 'system', 'position'].map((k) => parseInt(document.getElementById('target-' + k)?.value, 10) || 0).join(':');
    const mis = () => { let m = ''; try { m = selectedMission; } catch (e) { /* hra proměnnou nemá */ } return m || new URLSearchParams(location.search).get('mission') || ''; }; // eslint-disable-line no-undef
    const box = el('div', 'cgp-back'), txt = el('span'), warn = el('span', 'w'), fill = el('button', '', 'Vyplnit');
    fill.type = 'button';
    box.setAttribute('role', 'status');
    box.append(txt, warn, fill);
    ind.before(box);
    const have = () => (typeof window.parseQtyK === 'function' ? window.parseQtyK(rec.value) : parseNum(rec.value)) || 0;
    let r = null, left = 0; // r null = teď nejde o sběr trosek
    const draw = () => {
      r = mis() === 'harvest' ? recFor(at()) : null;
      box.hidden = !r;
      if (!r) return;
      left = Number(rec.dataset.max) || 0;
      const want = Math.min(r.n || 0, left);
      put(txt, 'textContent', r.n === null ? 'Počet recyklátorů neznám, chybí špionáž nebo simulace cíle.' : r.n ? 'Potřeba ' + fmt(r.n) + ' recyklátorů' + (r.on ? ' (další ' + fmt(r.on) + ' už letí)' : '') + (r.n > left ? ', na planetě ' + fmt(left) : '') + '.' : r.been ? 'Recyklátory už tu trosky sebraly.' : r.on ? 'Recyklátorů už letí dost.' : 'Podle špionáže tu trosky nebudou.');
      fill.hidden = !want || have() === want;
      late();
    };
    // recyklátory, které doletí před bitvou, se vrátí prázdné
    const late = () => {
      const f = r && r.atk ? parseClock(document.getElementById('info-flight-time')?.textContent || '') : 0;
      const s = f > 0 ? Math.ceil((r.atk - nowAbs()) / 1000 - f) : 0;
      put(warn, 'textContent', s > 0 ? '⏱ Dorazily by před bitvou, počkej ještě ' + durText(s) + '.' : '');
    };
    fill.addEventListener('click', () => { rec.value = fmt(Math.min(r.n, left)); if (typeof window.updateShipCardState === 'function') window.updateShipCardState('recycler'); draw(); });
    let tm = 0;
    ['click', 'input', 'change'].forEach((t) => document.addEventListener(t, (e) => { if (!box.contains(e.target)) { clearTimeout(tm); tm = setTimeout(draw, 250); } }));
    setTimeout(draw, 0); // až hra vyplní lodě a cíl z odkazu
    every(1000, late);
  }

  const run = (f) => { try { f(); } catch (e) { console.warn('[CozmoGame Plus]', e); } };
  // Co platí pro celou stránku (styl pohybu, kurzor, místo pro dolní lištu), nastavit dřív, než se něco změří: jinak se styly počítají dvakrát.
  setMotion(MOT);
  run(cursorFx);
  if (inGame && isOn('side') && NARROW.matches) document.body.classList.add('cgp-docked'); // place() to hned opraví podle skutečné šířky
  if (PAGE === 'empire') run(empire); // ukládá data planet vždy, řádky „plný za“ jen se zapnutým „empire“
  if (PAGE === 'empire' && isOn('mines')) run(bestMines);
  if (PAGE === 'buildings' && isOn('mines')) run(recordMines);
  // fronta dřív než detail: Max ji odečítá
  if (PAGE === 'buildings' && (isOn('fsq') || isOn('detail') || isOn('free'))) run(() => scanQueue('building'));
  if ((PAGE === 'researches' || PAGE === 'researches/ships') && (isOn('fsq') || isOn('detail') || isOn('free'))) run(() => scanQueue('research'));
  if (PAGE === '' && inGame && (isOn('fsq') || isOn('free'))) run(scanOverview);
  if (PAGE === 'buildings' && isOn('detail')) run(buildings);
  if ((PAGE === 'researches' || PAGE === 'researches/ships') && isOn('detail')) run(researches);
  if (PAGE === 'shipyard' && isOn('detail')) run(() => units(() => shipsData, 'selectShip', 'ship-detail')); // eslint-disable-line no-undef
  if (PAGE === 'defense' && isOn('detail')) run(() => units(() => defensesData, 'selectDefense', 'defense-detail')); // eslint-disable-line no-undef
  if (PAGE === 'galaxy') run(galaxy);
  if (PAGE === 'fleet') run(shipSpeeds); // uloží rychlosti lodí pro dobu letu v Galaxii
  if (inGame && isOn('scan')) run(scanColors); // okno skenu má Galaxie i Piráti
  if (inGame) run(topbar);
  if (inGame) run(() => { paintUpd(); updCheck(); }); // tichá kontrola nové verze na GitHubu
  // kompaktní seznam: jen třída na panelu, vzhled řeší CSS (.cgp-compact)
  if (inGame && isOn('compact')) run(() => planetLinks()[0]?.closest('aside')?.classList.add('cgp-compact'));
  if (inGame && isOn('planets')) run(planets); // až po empire(), aby kreslil čerstvá data
  if (inGame && isOn('timers')) run(timers);
  if (inGame && isOn('bar')) run(planetBar); // až po empire() a timers(), ať ukazuje čerstvý stav
  if (inGame && isOn('cargo')) run(cargoBack);
  if (inGame && (RADCE_ON || isOn('plan'))) { run(recordRadceCargo); setInterval(() => run(recordRadceCargo), 15000); }
  if (inGame && isOn('plan')) run(planIcons);
  try { localStorage.removeItem('cgplus:attacks:' + UNI); localStorage.removeItem('cgplus:attackscan:' + UNI); } catch (e) { /* nevadí */ } // limit 6 útoků už neplatí (1.3.0)
  if (PAGE === 'notifications' && isOn('waves')) run(() => { const l = [...document.querySelectorAll('details.spy-row')].map(readSpyRow); saveSpy(l); spySeen(l); });
  if (PAGE === 'notifications' && (isOn('maps') || isOn('side'))) run(() => saveAli([...document.querySelectorAll('details.spy-row')].map(readSpyRow)));
  if (PAGE === 'notifications' && isOn('spy')) run(spyTable);
  if (PAGE === 'notifications' && (isOn('stats') || isOn('side'))) run(importStats);
  if (PAGE === 'notifications' && isOn('arch')) run(archive);
  if (PAGE === 'fleet' && (isOn('stats') || isOn('side'))) run(recordFuel);
  if (inGame && isOn('stats')) run(statsCard); // až po importStats, ať karta ukazuje čerstvá data
  if (PAGE === 'fleet' && isOn('waves')) run(saveFleetPage);
  if (PAGE === 'pirates') run(saveDebPirates);
  if (/^star-maps\/waves/.test(PAGE)) run(saveDebMap);
  if (/^star-maps(\/waves(\/\d+)?)?$/.test(PAGE)) run(saveMaps);
  if (/^star-maps\/waves/.test(PAGE) && isOn('maps')) run(waveCard);
  if (PAGE === 'star-maps' && isOn('maps')) run(mapOpenHint);
  if (PAGE === 'events') run(saveDebEvents);
  if (PAGE === 'pirates' && isOn('waves')) run(() => onPirateList(savePirateTiers));
  if (PAGE === 'wiki' && isOn('waves')) run(savePirateLife);
  if (PAGE === 'fleet' && isOn('waves')) run(fleetTarget);
  if (PAGE === 'combat-simulator' && isOn('sim')) run(simButtons);
  if (PAGE === 'pirates' && isOn('waves')) run(pirateFlying);
  if (PAGE === 'pirates' && isOn('pir')) run(pirateTimes);
  if (inGame) { run(noteImpacts); setInterval(() => run(noteImpacts), 20000); run(noteRec); setInterval(() => run(noteRec), 20000); } // dopady útoků pro plán vln (jen čtení lišty)
  if (inGame && isOn('atkbar')) run(attackPanel);
  if (inGame) run(watch); // hlídka útoků: bez webhooku jen okno a zvuk
  if (PAGE === 'fleet' && isOn('sim')) run(fuelLearn);
  if (PAGE === 'fleet') run(waveTimer); // části odpočtu si zapíná sám (wt_*)
  if (inGame && isOn('waves')) run(fleetAttacks);
  if (PAGE === 'fleet' && isOn('guard')) run(fleetGuard);
  if (PAGE === 'fleet' && isOn('fsq')) run(fsGuard);
  if (PAGE === 'fleet' && isOn('fleeterr')) run(fleetErrors);
  if (PAGE === 'fleet' && isOn('haul')) run(haul);
  if (PAGE === 'combat-splitter' && isOn('split')) run(splitter);
  if (PAGE === 'notifications' && isOn('split')) run(splitLinks);
  if (PAGE === 'fleet' && isOn('layout')) run(fleetLayout); // až po ostatních CG+ prvcích Flotily
  // Rádce růstu: sběr dat jen se zapnutým rádcem
  if (RADCE_ON) {
    if (PAGE === 'buildings') { run(recordRadceBuildings); run(radceFill); }
    if (PAGE === 'empire') run(recordRadceEnergy);
    if (PAGE === 'researches' || PAGE === 'researches/ships') run(recordRadceResearch);
    if (PAGE === 'leveling') run(recordRadceMissions);
    if (PAGE === 'academy') run(recordRadceAcademy);
    if (inGame) run(radceUi); // po watch() (kapsle .cgp-tb) a po sběru dat
  }
  if (inGame && isOn('free')) run(freeBar); // měří šířku textu: až když ostatní části stránku dostavěly
  if (inGame && isOn('side')) run(sidePanels); // až po sběru dat (Přehled, Impérium, špionáž)
  // Pohyb až nakonec: hýbe hotovou stránkou, nic na ní nepočítá
  if (inGame) run(hello);
  run(motionBase);
  run(motionAll);
  if (inGame) run(flightsLive);
  if (inGame && isOn('sky')) run(sky);
  if (inGame && PAGE === '') run(jobsLive);
  if (inGame && PAGE === 'fleet' && isOn('back')) run(harvestInfo);
  if (inGame && PAGE === 'fleet') run(fleetMotion);
  if (inGame && PAGE === 'pirates') run(pirateMotion);
  if (inGame) run(pageEnter);
})();
