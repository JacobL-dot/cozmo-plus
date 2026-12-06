// ==UserScript==
// @name         CozmoGame Plus
// @namespace    cozmo-plus
// @version      1.24.0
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
// Výjimka: Hlídka útoků (volitelná, výchozí vypnutá) obnoví stránku při nečinnosti a pošle zprávu na Discord.
// Aktualizace: při načtení stránky zjistí číslo nejnovější verze na GitHubu (ne ve hře).

(function () {
  'use strict';

  // ---------- čisté výpočty (testuje test/calc.test.js) ----------

  const parseNum = (s) => {
    const d = String(s == null ? '' : s).replace(/[^\d-]/g, '');
    return d === '' || d === '-' ? NaN : Number(d);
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
  const waitFor = (cost, live, fill) => {
    const missing = {};
    let hours = 0;
    let reason = '';
    for (const r of ['metal', 'crystal', 'deuterium']) {
      const need = (cost[r] || 0) - (live[r] || 0);
      if (need <= 0) continue;
      missing[r] = need;
      const f = fill[r] || {};
      if ((cost[r] || 0) > f.cap) { hours = Infinity; reason = 'malý sklad'; continue; }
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
  const setRatio = (r) => {
    const ok = r && ['metal', 'crystal', 'deuterium'].every((k) => typeof r[k] === 'number' && r[k] > 0 && r[k] <= 100);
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
  const cgResearch = (level) => { let s = 0; for (let i = 1; i <= level; i++) s += 0.005 * Math.ceil(i / 5); return s; };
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
  const cgBattle = (att, def, techA, techD, k = 1, ma = 1) => {
    const mk = (fleet, tech, m = 1) => Object.entries(fleet || {}).filter(([k, n]) => CG_U[k] && Number(n) > 0).map(([k, n]) => {
      const st = cgStats(k, tech);
      return { k, n0: Number(n), n: Number(n), hp: Number(n) * st.h, a: st.a * m, s: st.s, h: st.h, dome: !!CG_U[k][7], defense: CG_DEF.includes(k) };
    });
    const A = mk(att, techA, ma);
    const D = mk(def, techD);
    const live = (side) => side.filter((g) => g.n >= 0.5);
    const fire = (shooters, side) => {
      const targets = live(side);
      const others = targets.some((g) => !g.dome);
      const aimable = targets.filter((g) => !g.dome || !others); // kupole jsou cílem, jen když nezbyla jiná jednotka
      const dmg = new Map(targets.map((g) => [g, 0]));
      if (!aimable.length) return dmg;
      shooters.forEach((s) => {
        if (s.dome || s.a <= 0) return;
        const rf = CG_RF[s.k] || {};
        // cíl = náhodná jednotka (váha = počet kusů ve skupině); ověřeno 22. 11. 2026: malé skupiny palbu neodvedou
        const ws = aimable.reduce((x, t) => x + t.n, 0) || 1;
        const pAvg = aimable.reduce((x, t) => x + t.n * (rf[t.k] > 1 ? 1 - 1 / rf[t.k] : 0), 0) / ws;
        const shots = s.n / (1 - Math.min(0.97, pAvg));
        aimable.forEach((t) => { if (s.a >= 0.01 * t.s) dmg.set(t, dmg.get(t) + shots * s.a * t.n / ws); });
      });
      const domes = targets.filter((g) => g.dome);
      if (domes.length && others) {
        const aimed = targets.filter((g) => g.defense && !g.dome).reduce((x, g) => x + dmg.get(g), 0);
        const pool = domes.reduce((x, d) => x + d.n * d.s + d.hp, 0);
        const take = Math.min(aimed, pool);
        if (aimed > 0) targets.filter((g) => g.defense && !g.dome).forEach((g) => dmg.set(g, dmg.get(g) * (1 - take / aimed)));
        domes.forEach((d) => { d.absorb = take * (d.n * d.s + d.hp) / pool; });
      }
      return dmg;
    };
    let rounds = 0;
    for (let r = 1; r <= 6; r++) {
      if (!live(A).length || !live(D).length) break;
      rounds = r;
      const toD = fire(live(A), D);
      const toA = fire(live(D), A);
      [[D, toD], [A, toA]].forEach(([side, dmg]) => side.forEach((g) => {
        if (g.absorb) { g.n = Math.max(0, g.n - g.absorb / (g.s + g.h)); g.hp = g.n * g.h; g.absorb = 0; return; }
        const raw = dmg.get(g) || 0;
        if (!raw) return;
        const hull = (raw - Math.min(g.n * g.s, 0.9 * raw)) * k;
        g.hp = Math.max(0, g.hp - hull);
        g.n = g.hp / g.h;
      }));
    }
    const sum = (side) => {
      const out = {};
      const loss = { metal: 0, crystal: 0, deuterium: 0 };
      side.forEach((g) => {
        const left = g.n >= 0.5 ? Math.round(g.n) : 0;
        const lost = g.n0 - left;
        out[g.k] = { n0: g.n0, left, lost };
        const u = CG_U[g.k];
        loss.metal += lost * u[4]; loss.crystal += lost * u[5]; loss.deuterium += lost * u[6];
      });
      return { out, loss: { ...loss, total: loss.metal + loss.crystal + loss.deuterium, msu: msu(loss) } };
    };
    const a = sum(A);
    const d = sum(D);
    const aLive = live(A).length > 0;
    const dLive = live(D).length > 0;
    return { winner: aLive && !dLive ? 'A' : dLive && !aLive ? 'D' : 'draw', rounds, att: a.out, def: d.out, lossA: a.loss, lossD: d.loss };
  };
  // Násobič plošné škody: výchozí 10 = nejlepší shoda s 10 simulacemi ve hře (22. 11. 2026: lodě, obrana, kupole,
  // rychlopalba, malá bitva, mix s malými skupinami). Doplněk ho dál dopočítá ze záznamů hráčových simulací (cgFitK): hledá k, při kterém
  // sedí ztráty obou stran (logaritmická chyba s podlahou 1 % ztrát bitvy, ať malé bitvy nepřehluší velké).
  // err = medián chyby (%) přes simulace, horší strana z útočníka a obránce.
  const CG_K = 10;
  const cgFitK = (list) => {
    // nejvýš posledních 30 (záznam to tak ukládá; strop i pro data ze zálohy)
    const rec = (Array.isArray(list) ? list.slice(-30) : []).filter((c) => c && c.a && c.df && c.ta && c.gl >= 0 && c.gd >= 0 && c.gl + c.gd > 0);
    if (!rec.length) return { k: CG_K, n: 0, err: null };
    const errs = (k) => rec.map((c) => {
      const r = cgBattle(c.a, c.df, c.ta, c.td || {}, k);
      const f = 0.01 * (c.gl + c.gd);
      return [Math.log((r.lossA.total + f) / (c.gl + f)), Math.log((r.lossD.total + f) / (c.gd + f))];
    });
    const sse = (k) => errs(k).reduce((s, [x, y]) => s + x * x + y * y, 0);
    let best = [CG_K, sse(CG_K)];
    for (let k = 1; k <= 60; k += 0.5) { const e = sse(k); if (e < best[1]) best = [k, e]; }
    const per = errs(best[0]).map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))).sort((x, y) => x - y);
    return { k: best[0], n: rec.length, err: Math.round((Math.exp(per[Math.floor(per.length / 2)]) - 1) * 100) };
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
  const cgBest = (avail, def, techA, techD, k = CG_K, fuelMsu = () => 0, mode = 'loss', sure = false) => {
    const combat = SIM_COMBAT.filter((t) => Number(avail[t]) > 0);
    const plans = [];
    const cost = (f) => Object.entries(f).reduce((x, [t, n]) => x + n * (CG_U[t][4] + CG_U[t][5] + CG_U[t][6]), 0);
    const count = (f) => Object.values(f).reduce((x, n) => x + n, 0);
    const run = (fleet) => {
      const res = cgBattle(fleet, def, techA, techD, k);
      const fuel = fuelMsu(fleet);
      const ok = res.winner === 'A' && (!sure || cgBattle(fleet, def, techA, techD, k, CG_SURE).winner === 'A');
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
  // shortcut: najde velmi dobrý mix, ne zaručeně nejlepší ze všech kombinací; strop 4000 bitev (desítky ms).
  const cgMix = (avail, def, techA, techD, k = CG_K, fuelMsu = () => 0, mode = 'loss', starts = [], sure = false) => {
    const pool = SIM_COMBAT.filter((t) => Number(avail[t]) > 0);
    if (!pool.length) return null;
    const one = (t) => CG_U[t][4] + CG_U[t][5] + CG_U[t][6];
    const cost = (f) => pool.reduce((x, t) => x + (f[t] || 0) * one(t), 0);
    const count = (f) => pool.reduce((x, t) => x + (f[t] || 0), 0);
    const memo = new Map();
    let evals = 0;
    const run = (f) => {
      const key = pool.map((t) => f[t] || 0).join(',');
      if (memo.has(key)) return memo.get(key);
      if (++evals > 4000) return null;
      const fleet = Object.fromEntries(pool.filter((t) => f[t] > 0).map((t) => [t, f[t]]));
      const res = cgBattle(fleet, def, techA, techD, k);
      const fuel = fuelMsu(fleet);
      const ok = res.winner === 'A' && (!sure || cgBattle(fleet, def, techA, techD, k, CG_SURE).winner === 'A');
      const r = { fleet, res, fuel, ok, score: res.lossA.msu + fuel, cost: cost(fleet), count: count(fleet) };
      memo.set(key, r);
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
          for (const b of pool) if (a !== b) moves.push([[a, -step(a)], [b, Math.max(1, Math.round(step(a) * one(a) / one(b)))]]);
        }
        for (let again = true; again;) {
          again = false;
          for (const mv of moves) {
            const f = { ...cur.fleet };
            if (!mv.every(([t, d]) => { f[t] = (f[t] || 0) + d; return f[t] >= 0 && f[t] <= Number(avail[t]); })) continue;
            if (!pool.some((t) => f[t] > 0)) continue;
            const c = run(f);
            if (!c) return cur; // strop bitev
            if (ok(c) && obj(c) < obj(cur)) { cur = c; again = true; break; }
          }
        }
      }
      return cur;
    };
    const st = (starts || []).filter((s) => s && typeof s === 'object');
    if (!st.length) st.push(Object.fromEntries(pool.map((t) => [t, Number(avail[t])])));
    const bestOf = (list, obj) => list.filter(Boolean).sort((x, y) => obj(x) - obj(y))[0] || null;
    let r;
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
      const lim = Math.min(startVal, val(r1) * (mode === 'cheap' ? 1.1 : 1.05) + r1.res.lossD.msu * (mode === 'cheap' ? 0.002 : 0.001));
      // loss: počet lodí rozhoduje; palivo jen při shodě (fuel / (fuel + 1) < 1 nepřebije ani 1 loď)
      const o2 = mode === 'cheap' ? (x) => x.cost : (x) => x.count + x.fuel / (x.fuel + 1);
      // lokální hledání nemusí dojít k menšímu startu (krok je zlomek dostupných lodí) → vezmi i start ze stejného pásma
      r = bestOf([descend(r1.fleet, o2, (x) => win(x) && val(x) <= lim) || r1, ...st.map(run).filter((x) => x && win(x) && val(x) <= lim)], o2);
    }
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
  // k z doby letu, kterou ukáže hra (vmin = nejpomalejší vybraná loď). Krátký let je nepřesný → 0.
  const learnK = (dist, vmin, pct, t) => {
    if (!(t > 300 && vmin > 0 && dist > 0 && pct > 0)) return 0;
    const k = (3500 * Math.sqrt(10) * 100 / pct * Math.sqrt(dist / vmin) + 10) / t;
    return k > 0.5 && k < 50 ? Math.round(k * 10) / 10 : 0;
  };
  // Trosky a počet recyklátorů: trosky ze zprávy + flotila piráta × 65 % (Wiki → Piráti); u hráče jen trosky ze zprávy.
  // units.recycler = nosnost jednoho recyklátoru (ze stránky Flotila)
  const debrisRec = (spy, units, extra = 0) => {
    const debris = spy ? (spy.deb > 0 ? spy.deb : 0) + (spy.pir && spy.fleet > 0 ? spy.fleet * 0.65 : 0) : 0;
    const cap = units && units.recycler > 0 ? units.recycler : 0;
    return { debris, n: debris > 0 && cap ? Math.ceil(debris * (1 + extra / 100) / cap) : 0 };
  };
  const cgDist = (a, b) => (a[0] !== b[0] ? 20000 * Math.abs(a[0] - b[0]) : a[1] !== b[1] ? 2700 + 95 * Math.abs(a[1] - b[1]) : a[2] !== b[2] ? 1000 + 5 * Math.abs(a[2] - b[2]) : 5);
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
  // Výsledek expedice z nadpisu a textu zprávy (ověřeno na zprávách 21. 11. 2026).
  // o = druh: res (suroviny), ships (lodě), dm (temná hmota), tech (mimozemské znalosti), nothing (nic), other (vše ostatní).
  const parseExpedition = (title, body) => {
    const t = String(title || '');
    const b = String(body || '');
    const num = (re) => { const m = re.exec(b); return m ? parseNum(m[1]) || 0 : 0; };
    const out = {
      o: /lodě/i.test(t) ? 'ships' : /suroviny/i.test(t) ? 'res' : /temnou hmotu/i.test(t) ? 'dm' : /znalosti/i.test(t) ? 'tech' : /nenašla nic/i.test(b) ? 'nothing' : 'other',
      metal: num(/Kov:\s*([\d.]+)/), crystal: num(/Krystal:\s*([\d.]+)/), deuterium: num(/Deuterium:\s*([\d.]+)/),
      dm: num(/Temná hmota:\s*([\d.]+)/), sv: num(/hodnota flotily:\s*([\d.]+)/), ships: {},
    };
    const sm = /Nalezené lodě:([\s\S]*?)Celková hodnota/i.exec(b);
    if (sm) for (const x of sm[1].matchAll(/([^\d:]+?):\s*([\d.]+)/g)) {
      const k = x[1].trim();
      if (k) out.ships[k] = (out.ships[k] || 0) + (parseNum(x[2]) || 0);
    }
    return out;
  };
  // Sběr trosek: „SESBÍRÁNO: celkem kov krystal deuterium“. null = ve zprávě není.
  const parseHarvest = (text) => {
    const m = /Sesbíráno:\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(String(text || '').replace(/\s+/g, ' '));
    return m ? { metal: parseNum(m[2]) || 0, crystal: parseNum(m[3]) || 0, deuterium: parseNum(m[4]) || 0 } : null;
  };
  // Těžba asteroidu: „Vytěžená ruda: Kov: 730.647.732“ (nebo Krystal / Deuterium). null = ve zprávě není.
  const parseAsteroid = (text) => {
    const s = String(text || '').replace(/\s+/g, ' ');
    const i = s.search(/Vytěžená ruda:/i);
    if (i < 0) return null;
    const t = s.slice(i);
    const num = (re) => { const m = re.exec(t); return m ? parseNum(m[1]) || 0 : 0; };
    return { metal: num(/Kov:\s*([\d.]+)/i), crystal: num(/Krystal:\s*([\d.]+)/i), deuterium: num(/Deuterium:\s*([\d.]+)/i) };
  };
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
  const dayTotal = (d) => {
    const res = {};
    RES.forEach((k) => { res[k] = d.e[k] + d.r[k] + d.h[k] + d.a[k]; });
    res.deuterium -= d.f.deuterium;
    return { ...res, dm: d.e.dm, n: d.e.n + d.r.n + d.h.n + d.a.n, loss: d.r.loss, msu: msu(res) - d.r.loss };
  };
  const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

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
  const incomingAttacks = (rows, mine) => rows.filter((f) => f && !f.back && (f.atk || /útok|attack/i.test(f.mission || '')) && mine.has(f.to) && !mine.has(f.from));
  const atkKey = (f) => f.id || f.from + '>' + f.to + '@' + f.at;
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
    const m = Math.round(Number(c.idleMin));
    return {
      refresh: c.refresh === true,
      idleMin: m >= 2 && m <= 60 ? m : 5,
      sound: c.sound !== false,
      tone: typeof c.tone === 'string' && Object.prototype.hasOwnProperty.call(TONES, c.tone) ? c.tone : 'siren',
      vol: Number.isFinite(c.vol) && c.vol >= 0 && c.vol <= 100 ? Math.round(c.vol) : 60,
      hook: typeof c.hook === 'string' && DISCORD_RE.test(c.hook) ? c.hook : '',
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
        return 'Cíl **' + (nm ? nm + ' ' : '') + '[' + f.to + ']** · útočník [' + f.from + '] · dopad ' + new Date(f.at).toLocaleTimeString('cs-CZ') +
          ' (za ' + Math.max(0, Math.round((f.at - now) / 60000)) + ' min)' + (f.n > 0 ? ' · lodí ' + f.n.toLocaleString('cs-CZ') : '');
      }).join('\n'),
    }],
  });
  // Horní lišta (1.23.0). Proč se stránka teď neobnoví; '' = odpočet běží. busy = důvod z okna (píšeš, otevřené okno).
  const refreshHold = (cfg, page, paused, busy) => !cfg.refresh ? 'vypnuto' : /^fleet/.test(page) ? 'ne na Flotile' :
    /^combat-simulator/.test(page) ? 'ne v Simulátoru' : paused ? 'pozastaveno' : busy || '';
  // Nejbližší přílet nebo návrat MÉ flotily. Cizí lety na moje planety (útok, špionáž, transport) se nepočítají.
  const ownNext = (rows, mine, now) => rows.filter((f) => f && f.at > now && !(!f.back && mine.has(f.to) && !mine.has(f.from)))
    .sort((a, b) => a.at - b.at)[0] || null;

  // Aktualizace (1.23.0): číslo verze z hlavičky souboru a porovnání verzí (true = b je novější než a).
  const metaVersion = (txt) => { const m = /^\/\/ @version\s+(\d+\.\d+\.\d+)\s*$/m.exec(String(txt || '').slice(0, 4000)); return m ? m[1] : ''; };
  const verNewer = (a, b) => {
    const p = (v) => (/^\d+\.\d+\.\d+$/.test(String(v)) ? String(v).split('.').map(Number) : null);
    const x = p(a), y = p(b);
    if (!x || !y) return false;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] > x[i];
    return false;
  };

  const calc = { hmsSec, learnK, FLEET_K, metaVersion, verNewer, refreshHold, ownNext, incomingAttacks, newAttacks, atkKey, watchCfg, TONES, discordBody, DISCORD_RE, recPlan, flightSec, debrisRec, CG_U, CG_RF, cgMix, queueNeed, fsCargo, cgFitK, cgResearch, cgStats, cgBattle, cgBest, cgDist, cgFuel, cgFuelBase, CG_FUEL_F, parseAsteroid, waveKind, waveDefGap, waveAim, waveWindow, hasAcs, lootWaves, fleetCap, haulPlan, parseLevel, parseExpedition, parseHarvest, emptyDay, fixDay, addStat, sumDays, dayTotal, shiftDay, pirateEnd, parseLife, PIRATE_LIFE, parseNum, fillHours, fmtDur, roiDays, waitFor, levelCost, rangeCost, rangeSeconds, msu, czDateTime, projectStock, srvMs, srvStr, parseClock, fmtLeft, parseCountdowns, setRatio, RATIO };
  if (typeof module !== 'undefined' && module.exports) { module.exports = calc; return; }

  // ---------- společné ----------

  const UNI = location.pathname.split('/')[1] || '';
  const PAGE = location.pathname.split('/').slice(2).join('/');
  const fmt = (n) => Math.round(n).toLocaleString('cs-CZ');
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
    .cgp-sim-l{position:relative}.cgp-flying{border-color:rgba(63,185,80,.8)!important;background:rgba(63,185,80,.12)!important}
    .cgp-flown{border-color:rgba(88,166,255,.7)!important}.cgp-fly.cgp-fly-back{background:#58a6ff}
    .cgp-recb{border:1px solid rgba(163,113,247,.45);background:rgba(163,113,247,.08);border-radius:8px;padding:8px 10px;margin:0 0 10px;font-size:12px;color:#c9d1d9}
    .cgp-recb-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:#f0f6fc;font-weight:600;margin-bottom:4px}
    .cgp-recb-h label{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-weight:500;cursor:pointer}
    .cgp-recb-big{font-size:14px;color:#f0f6fc;font-weight:700;font-variant-numeric:tabular-nums}.cgp-recb-sub{color:#8b949e}
    .cgp-atkp-sm{color:#8b949e;font-size:11px}.cgp-atkbar-wave{opacity:.55;font-size:10px}.cgp-atkbar-go.late{color:#f85149;border-color:#f85149}
    .cgp-atkbar{margin-top:8px;background:#0d1117;border:1px solid #30363d;border-radius:6px;padding:4px 8px 6px;font-size:11px;color:#c9d1d9}
    .cgp-atkbar-h{display:flex;flex-wrap:wrap;gap:4px;align-items:center;color:#8b949e;min-height:20px}.cgp-atkbar-h b{color:#f0f6fc}
    .cgp-atkbar-h input{width:46px;padding:0 3px;background:#161b22;border:1px solid #30363d;border-radius:4px;color:#f0f6fc;font-size:11px}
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
    .cgp-atkp{position:fixed;z-index:60;width:280px;max-height:70vh;overflow:auto;background:#0d1117;border:1px solid #30363d;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.55);font-size:12px;line-height:1.45;color:#c9d1d9}
    .cgp-atkp-left{left:188px;bottom:12px}.cgp-atkp-right{right:188px;top:120px}.cgp-atkp-top{top:8px;left:50%;transform:translateX(-50%)}.cgp-atkp-bottom{bottom:8px;left:50%;transform:translateX(-50%)}
    .cgp-atkp-min .cgp-atkp-body{display:none}.cgp-atkp-min{width:auto}
    .cgp-atkp.cgp-atkp-menu{position:static;width:auto;max-height:none;margin:8px 6px 12px;box-shadow:none;font-size:11px}.cgp-atkp-menu .cgp-atkp-r,.cgp-atkp-menu .cgp-atkp-h,.cgp-atkp-menu .cgp-atkp-set{padding:5px 6px}.cgp-atkp-menu .cgp-atkp-set input{width:44px}
    .cgp-atkp-h{display:flex;align-items:center;gap:6px;padding:6px 8px;font-weight:600;color:#f0f6fc;border-bottom:1px solid #30363d}.cgp-atkp-min .cgp-atkp-h{border-bottom:0}
    .cgp-atkp-h button{background:none;border:0;color:#8b949e;cursor:pointer;padding:0 4px;font-size:13px}.cgp-atkp-h button:hover{color:#f0f6fc}
    .cgp-atkp-r{padding:6px 8px;border-bottom:1px solid #21262d}.cgp-atkp-prep{background:rgba(227,179,65,.16)}.cgp-atkp-send{background:rgba(63,185,80,.2);animation:cgp-atkp-p 1s ease-in-out infinite alternate}
    @keyframes cgp-atkp-p{to{background:rgba(63,185,80,.38)}}
    .cgp-atkp-go{color:#58a6ff;text-decoration:underline}.cgp-atkp-ok{color:#3fb950}.cgp-atkp-warn{color:#f85149;font-weight:600}
    .cgp-atkp-set{padding:6px 8px;color:#8b949e}.cgp-atkp-set input{width:52px;margin:0 2px;padding:1px 4px;background:#161b22;border:1px solid #30363d;border-radius:4px;color:#f0f6fc}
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
    .cgp-set>div{max-height:calc(100vh - 32px);overflow:auto;width:640px;border-radius:4px!important;padding:14px 16px!important}
    .cgp-set-h{display:flex;align-items:center;gap:10px}
    .cgp-set-h h2{margin:0!important;font:600 16px ui-monospace,monospace!important;letter-spacing:.3em!important;text-transform:uppercase}
    .cgp-set-ver{font:11px ui-monospace,monospace;color:var(--c-success-light,#7ee787);border:1px solid rgba(63,185,80,.5);padding:1px 6px}
    .cgp-set-x{margin-left:auto;background:transparent;border:1px solid var(--c-dark-500,#30363d);color:var(--c-dark-300,#8b949e);padding:2px 9px;cursor:pointer}
    .cgp-set-div{height:1px;background:linear-gradient(90deg,var(--c-primary,#58a6ff),transparent);margin:8px 0 12px}
    .cgp-set-pre,.cgp-set-data{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .cgp-set-cs{cursor:pointer;background:transparent}
    .cgp-set-hud{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px}
    .cgp-set-cell{display:block!important;text-align:left;cursor:pointer;width:100%;font:inherit;color:inherit;border-top:0;border-right:0;border-bottom:0}
    .cgp-set-cell[aria-expanded="true"]{outline:1px solid var(--cell-accent)}
    .cgp-set-cell small{display:block;font-size:11px;color:var(--c-dark-300,#8b949e);letter-spacing:0;text-transform:none;margin-top:2px}
    .cgp-set-exp{margin:6px 0 0;padding-left:8px;border-left:1px dashed var(--c-dark-500,#30363d)}
    .cgp-set-exp:empty{display:none}
    .cgp-set-row{display:grid;grid-template-columns:1fr auto;gap:2px 12px;align-items:center;padding:8px 10px;background:var(--c-dark-900,#0d1117);border-left:3px solid var(--acc);margin-bottom:4px}
    .cgp-set-row b{font-size:13.5px}
    .cgp-set-row span{font-size:11.5px;color:var(--c-dark-300,#8b949e);grid-column:1}
    .cgp-set-tg{grid-row:1 / span 2;grid-column:2;width:46px;height:24px;border-radius:12px;border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-700,#1c2128);position:relative;cursor:pointer;padding:0}
    .cgp-set-tg::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:var(--c-dark-400,#484f58);transition:left .15s}
    .cgp-set-tg[aria-checked="true"]{background:rgba(63,185,80,.25);border-color:rgba(63,185,80,.7)}
    .cgp-set-tg[aria-checked="true"]::after{left:25px;background:var(--c-success-light,#7ee787)}
    .cgp-set-sec{font:10.5px ui-monospace,monospace;text-transform:uppercase;letter-spacing:.12em;color:var(--c-dark-300,#8b949e);margin:14px 0 6px}
    .cgp-set-watch{margin-bottom:8px}
    .cgp-set-wctl{grid-column:1 / -1;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px}
    .cgp-set-row .cgp-set-wctl span{grid-column:auto;font-size:12px}
    .cgp-set-watch input[type=number],.cgp-set-watch input[type=password],.cgp-set-watch select{height:26px;background:var(--c-dark-800,#161b22);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:0;padding:2px 6px;font:12.5px ui-monospace,monospace}
    .cgp-set-watch input:focus-visible,.cgp-set-watch select:focus-visible{outline:2px solid var(--acc,#58a6ff);outline-offset:1px}
    .cgp-set-watch input[type=number]{width:56px;text-align:center}
    .cgp-set-watch input[type=password]{flex:1;min-width:200px}
    .cgp-set-watch input[type=range]{width:130px;accent-color:#f85149;cursor:pointer}
    .cgp-set-wvol{min-width:40px;font:12px ui-monospace,monospace;font-variant-numeric:tabular-nums}
    .cgp-set-warn{border:1px solid rgba(210,153,34,.5);background:rgba(210,153,34,.08);color:#e3b341;padding:6px 10px;font-size:12px;margin-top:2px}
    .cgp-watch-toast{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:100000;background:#2a1215;border:1px solid #f85149;color:#f0f6fc;padding:10px 40px 10px 14px;max-width:min(560px,92vw);box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:13px;display:grid;gap:3px}
    .cgp-watch-toast b{color:#ff7b72}
    .cgp-watch-mut{color:#e3b341;font-size:12px}
    .cgp-watch-x{position:absolute;top:6px;right:8px;background:none;border:0;color:#8b949e;font-size:16px;cursor:pointer;min-width:24px;min-height:24px}
    .cgp-watch-x:hover,.cgp-watch-x:focus-visible{color:#fff}
    .cgp-tb{display:flex;align-items:center;gap:6px;min-width:0}
    .cgp-tb button{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-family:inherit;font-variant-numeric:tabular-nums;color:#8b949e;background:#0d1117;border:1px solid #30363d;border-radius:999px;padding:1px 9px;min-height:22px;cursor:pointer;white-space:nowrap}
    .cgp-tb button[hidden]{display:none}
    .cgp-tb button:hover,.cgp-tb button:focus-visible{color:#e6edf3;border-color:#484f58}
    .cgp-tb .off{opacity:.55}
    .cgp-tb .soon{color:#e3b341;border-color:#6b5316}
    .cgp-tb .dc i{color:#3fb950;font-style:normal}
    .cgp-tb .upd{color:#f0883e;border-color:#9e5b1f}
    .cgp-dot.upd{background:#f0883e;box-shadow:0 0 6px #f0883e}
    .cgp-tb .atk,.cgp-tb .atk:hover{color:#fff;background:#3d1214;border-color:#f85149;animation:cgp-tb-pulse 1.2s ease-in-out infinite}
    @keyframes cgp-tb-pulse{50%{box-shadow:0 0 0 3px rgba(248,81,73,.25)}}
    @media (prefers-reduced-motion:reduce){.cgp-tb .atk{animation:none}}
    @media (max-width:1100px){.cgp-tb .snd,.cgp-tb .dc{display:none}}
    @media (max-width:860px){.cgp-tb .fl{display:none}}
    .cgp-set-ratio{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px;margin-bottom:8px}
    .cgp-set-ratio input{width:56px;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:0;padding:3px 5px;font:13px ui-monospace,monospace;text-align:center}
    .cgp-set-note{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;padding:8px 10px;border:1px solid rgba(227,179,65,.5);background:rgba(227,179,65,.07);font-size:12.5px}
    .cgp-set-note[hidden]{display:none}
    .cgp-set-act button,.cgp-btn{border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-700,#1c2128);color:var(--c-dark-100,#e6edf3);border-radius:4px;padding:3px 10px;cursor:pointer;font-size:12.5px}
    .cgp-set-act button.pri,.cgp-btn.pri{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-notes-btn{margin:0 0 8px}
    .cgp-notes>div{width:520px;max-height:calc(100vh - 32px);overflow:auto}
    .cgp-notes-bar{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .cgp-notes-q{flex:1;min-width:140px;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:4px 6px;font:inherit;font-size:13px}
    .cgp-notes-list{display:grid;gap:6px}
    .cgp-notes-row{display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-items:start;border-bottom:1px solid var(--c-dark-600,#21262d);padding:4px 0;font-size:13px}
    .cgp-notes-row>div:nth-child(2){grid-column:1}
    .cgp-notes-row>button{grid-column:2;grid-row:1 / span 2;align-self:center}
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
    .cgp-grid{display:grid;grid-template-columns:34px repeat(3,minmax(0,1fr));gap:3px;max-width:420px}
    .cgp-c{background:var(--c-dark-700,#1c2128);border-radius:3px;text-align:center;padding:1px 6px;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .cgp-h{background:transparent;color:var(--c-dark-300,#8b949e);font-size:12px}
    .cgp-ic{background:transparent;display:flex;align-items:center;justify-content:center;font-size:11px}
    .cgp-ri{width:20px;height:20px;display:inline-block}
    .cgp-cost{color:var(--c-crystal,#79c0ff)}
    .cgp-sum{color:var(--c-warning,#e3b341)}
    .cgp-facts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
    .cgp-fact{background:var(--c-dark-700,#1c2128);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:2px 8px;font-size:12.5px;white-space:nowrap}
    .cgp-note{margin-left:4px;border:0;background:transparent;cursor:pointer;font-size:12px;padding:0 2px;opacity:.55}
    .cgp-note:hover,.cgp-note.has{opacity:1}
    .cgp-pill{display:inline-block;font-size:10.5px;border:1px solid;border-radius:999px;padding:0 6px;margin-left:2px;vertical-align:middle}
    .cgp-farma{color:var(--c-success-light,#7ee787)}.cgp-pozor{color:var(--c-danger,#f85149)}.cgp-sledovat{color:var(--c-dark-matter,#a855f7)}
    .cgp-pop{position:absolute;z-index:9999;width:260px;background:var(--c-dark-800,#161b22);border:1px solid var(--c-primary,#58a6ff);border-radius:8px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);font-size:13px}
    .cgp-pop textarea,.cgp-pop select{width:100%;background:var(--c-dark-900,#0d1117);color:var(--c-dark-100,#e6edf3);border:1px solid var(--c-dark-500,#30363d);border-radius:4px;padding:4px 6px;font:inherit}
    .cgp-pop textarea{height:70px;resize:vertical;margin:6px 0}
    .cgp-pop .act{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}
    .cgp-pop button{border:1px solid var(--c-dark-500,#30363d);background:var(--c-dark-700,#1c2128);color:var(--c-dark-100,#e6edf3);border-radius:4px;padding:3px 10px;cursor:pointer}
    .cgp-pop button.pri{border-color:var(--c-primary,#58a6ff);color:var(--c-primary,#58a6ff)}
    .cgp-help{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center}
    .cgp-help>div{background:var(--c-dark-800,#161b22);border:1px solid var(--c-dark-500,#30363d);border-radius:10px;padding:18px 22px;min-width:260px;max-width:calc(100vw - 32px)}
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
    .cgp-atk-r{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--c-dark-600,#21262d);font-size:12.5px}
    .cgp-atk-r:nth-child(2){border-top:0}
    .cgp-atk-i{min-width:0;flex:1 1 260px}
    .cgp-atk-m{color:var(--c-danger,#f85149);font-weight:600}
    .cgp-atk-i .sm{font-size:11.5px}
    .cgp-atk-bs{display:flex;flex-wrap:wrap;gap:6px}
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
    .cgp-tdl td .cgp-btn{margin-left:4px}
    .cgp-tdl a.cgp-btn{text-decoration:none;display:inline-block}
    .cgp-btn.tr{background:rgba(88,166,255,.15);border-color:rgba(88,166,255,.35);color:var(--c-primary,#58a6ff);font-weight:600}
    .cgp-tdl-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0}
    .cgp-tdl-sum>div{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:6px 8px;font-size:12px}
    .cgp-tdl-sum small{display:block;font-size:10px;color:var(--c-dark-400,#484f58);text-transform:uppercase;letter-spacing:.06em;font-weight:600}
    .cgp-tdl-lab{font-size:11px;color:var(--c-dark-400,#484f58);text-transform:uppercase;letter-spacing:.06em;font-weight:600;margin:14px 0 6px}
    .cgp-tdl-tag{font-size:10px;border:1px solid rgba(88,166,255,.4);color:var(--c-primary,#58a6ff);border-radius:2px;padding:0 4px;margin-left:6px;text-transform:uppercase;letter-spacing:.05em}
    .cgp-tdl-all{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;padding:8px 10px;background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px}
    .cgp-tdl-all select{max-width:100%}
    .cgp-g.ok{border-color:rgba(63,185,80,.35);background:rgba(63,185,80,.1)}
    .cgp-tdl .cgp-g{margin-top:8px}
    .cgp-tdl tr.cgp-tdl-row{cursor:pointer}
    .cgp-tdl tr.cgp-tdl-row:hover{background:rgba(255,255,255,.03)}
    /* Do plánu na více planet (1.10.0) */
    .cgp-pa-wrap{display:inline-flex;gap:0;align-items:stretch}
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
    .cgp-wt-tab td{padding:4px 6px;border-bottom:1px solid var(--c-dark-600,#21262d);font-variant-numeric:tabular-nums}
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
    /* Simulátor (1.15.0): zapnuté „Bojové“ a běžící hledač */
    /* Statistiky (1.11.0) */
    .cgp-stc{display:block;width:calc(100% - 16px);margin:10px 8px;padding:8px;background:var(--c-dark-800,#161b22);border:1px solid var(--c-dark-500,#30363d);border-radius:6px;cursor:pointer;text-align:left;color:inherit;font:inherit}
    .cgp-stc:hover,.cgp-stc:focus-visible{border-color:var(--c-primary,#58a6ff)}
    .cgp-stc-t{text-align:center;color:var(--c-primary,#58a6ff);font-weight:700;font-size:12px;margin-bottom:6px}
    .cgp-stc-g{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
    .cgp-stc-g>span{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:3px 2px;text-align:center;font:600 11px ui-monospace,monospace;white-space:nowrap;overflow:hidden}
    .cgp-stc-g small{display:block;font:10px system-ui,sans-serif;color:var(--c-dark-400,#484f58)}
    .cgp-st-m{color:var(--c-dark-200,#c9d1d9)}.cgp-st-c{color:#79c0ff}.cgp-st-d{color:#56d364}.cgp-st-dm{color:#bc8cff}
    .cgp-st-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
    .cgp-st-bars{display:grid;gap:3px;align-items:end;height:72px;background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:6px 6px 0}
    .cgp-st-bars button{display:block;padding:0;border:0;border-radius:2px 2px 0 0;background:rgba(63,185,80,.45);cursor:pointer}
    .cgp-st-bars button.none{background:var(--c-dark-600,#21262d)}
    .cgp-st-bars button.in{background:rgba(63,185,80,.85)}
    .cgp-st-bars button.sel{background:#3fb950;box-shadow:0 0 0 1px #e3b341}
    .cgp-st-bars button:focus-visible{outline:2px solid var(--c-primary,#58a6ff)}
    .cgp-st-days{display:grid;gap:3px;font-size:9px;color:var(--c-dark-400,#484f58);text-align:center;margin:2px 0 12px}
    .cgp-st-two{display:grid;grid-template-columns:190px 1fr;gap:14px}
    @media (max-width:640px){.cgp-st-two{grid-template-columns:1fr}}
    .cgp-st-donut{width:120px;height:120px;border-radius:50%;margin:4px auto 10px;display:grid;place-items:center}
    .cgp-st-donut>b{width:82px;height:82px;border-radius:50%;background:var(--c-dark-800,#161b22);display:grid;place-content:center;text-align:center;font-size:18px;line-height:1.1}
    .cgp-st-donut small{font-size:10px;font-weight:400}
    .cgp-st-leg{display:grid;grid-template-columns:auto 1fr auto auto;gap:3px 8px;font-size:12px;align-items:center}
    .cgp-st-sw{width:9px;height:9px;border-radius:2px}
    .cgp-tdl tr.cgp-st-tot td{font-weight:700;border-top:1px solid var(--c-dark-500,#30363d)}
    .cgp-st-ships{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:4px;margin-top:4px}
    .cgp-st-ships>span{background:var(--c-dark-900,#0d1117);border:1px solid var(--c-dark-600,#21262d);border-radius:4px;padding:3px 6px;font-size:11px;display:flex;justify-content:space-between;gap:6px}
    /* okno Statistiky: širší a větší (1.13.0) */
    .cgp-stm>div{width:min(960px,calc(100vw - 32px))}
    .cgp-stm table{font-size:14px}
    .cgp-stm th,.cgp-stm td{padding:7px 10px}
    .cgp-stm th{font-size:11.5px}
    .cgp-stm .cgp-st-bars{height:94px}
    .cgp-stm .cgp-st-days{font-size:10px}
    .cgp-stm .cgp-st-two{grid-template-columns:230px 1fr;gap:22px}
    .cgp-stm .cgp-st-donut{width:150px;height:150px}
    .cgp-stm .cgp-st-donut>b{width:102px;height:102px;font-size:22px}
    .cgp-stm .cgp-st-leg{font-size:13px}
    .cgp-stm .cgp-st-ships{grid-template-columns:repeat(auto-fill,minmax(160px,1fr))}
    .cgp-stm .cgp-st-ships>span{font-size:12.5px;padding:4px 8px}
    @media (max-width:640px){.cgp-stm .cgp-st-two{grid-template-columns:1fr}}
    /* Animace A · klidné přechody (1.14.0): pohyb jen jako odpověď na akci nebo změnu dat, 0,15–0,5 s.
       Vypnuté animace ve Windows (prefers-reduced-motion) je vypnou i tady. */
    .cgp-st-bars button{transform-origin:bottom}
    @media (prefers-reduced-motion:no-preference){
      .cgp-help{animation:cgp-fade .18s ease-out both}
      .cgp-help>div{animation:cgp-in .18s ease-out both}
      .cgp-pop{animation:cgp-in .15s ease-out both}
      .cgp-st-first .cgp-st-bars button{animation:cgp-grow .45s cubic-bezier(.2,.8,.2,1) both}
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
  `;
  document.head.appendChild(css);

  // ---------- Nastavení (zapnout / vypnout, kurz N6) ----------

  const SET_KEY = 'cgplus:settings';
  const FEATURES = [
    ['empire', 'Impérium: kdy budou plné sklady'],
    ['mines', 'Impérium: nejlepší důl ze všech planet'],
    ['detail', 'Detail staveb, výzkumu, lodí a obrany'],
    ['copy', 'Kopírovat cenu klikem na mřížku'],
    ['plan', 'Plán staveb (📋 u planet)'],
    ['notes', 'Poznámky k hráčům v Galaxii'],
    ['wasd', 'WASD v Galaxii'],
    ['keys', 'Klávesové zkratky stránek'],
    ['spy', 'Tabulka špionáže'],
    ['stats', 'Statistiky: kalendář expedic, nájezdů, sběru a těžby asteroidů'],
    ['waves', 'Vlny kořisti a odlet pirátů (Zprávy), lety na cíl (Flotila)'],
    ['guard', 'Varování: útok s letem nad 6 h'],
    ['fsq', 'FS: Max bez fronty (suroviny pro čekající stavby a výzkum zůstanou)'],
    ['atkp', 'Okno Útoky a recyklátory'],
    ['atkbar', 'Lišta sledovaných útoků nad Pohyby flotil'],
    ['sim', 'Simulátor: 🧮 nejlepší flotila podle ztrát a paliva, nebo kolik lodí jednoho typu stačí'],
    ['wt_axis', 'Odpočet vlny: časová osa dopadů'],
    ['wt_table', 'Odpočet vlny: tabulka vln'],
    ['wt_ctl', 'Odpočet vlny: volby odstupu'],
    ['wt_btn', 'Odpočet vlny: odpočet v tlačítku Odeslat'],
    ['wt_beep', 'Odpočet vlny: pípání'],
    ['planets', 'Suroviny v seznamu planet'],
    ['timers', 'Odpočty v seznamu planet'],
    ['compact', 'Kompaktní seznam planet (vejde se víc planet)'],
    ['bar', 'Lišta nad seznamem planet (aktualizace, nastavení)'],
    ['cargo', 'Náklad vracejících se flotil'],
    ['clock', 'Čas serveru česky'],
    ['tb_ref', 'Horní lišta: odpočet obnovení'],
    ['tb_atk', 'Horní lišta: odpočet útoku'],
    ['tb_fleet', 'Horní lišta: nejbližší přílet flotily'],
    ['tb_snd', 'Horní lišta: zvuk'],
    ['tb_dc', 'Horní lišta: Discord'],
    ['tb_upd', 'Horní lišta: nová verze'],
  ];
  const loadSettings = () => {
    try {
      const o = JSON.parse(localStorage.getItem(SET_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  const SETTINGS = loadSettings();
  if (SETTINGS.ratio) setRatio(SETTINGS.ratio);
  const SHIP_EXTRA = Math.min(100, Math.max(0, Math.round(Number(SETTINGS.extra) || 0))); // Nastavení → Lodě navíc (%)
  const isOn = (k) => !(SETTINGS.off && SETTINGS.off[k] === true);
  const ratioText = () => RATIO.metal + ':' + RATIO.crystal + ':' + RATIO.deuterium;

  // Záloha: všechny klíče cgplus:* do jednoho JSON souboru (stáhne se do počítače).
  const BACKUP_PREFIX = /^cgplus:(settings|notes:|planets:|timers:|spyfilter|spy:|ships:|cargo:|pirt:|pirlife:|plan:|mines:|levels:|stats:|wtgap:|simcal:|fuelf:|speed:|fleetk:|simoffd?:|simsure:|simpick:|atkp:)/;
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
  const SET_GROUPS = [
    { n: 'Planety', c: '#58a6ff', w: 'seznam planet vpravo', f: [
      ['planets', 'Suroviny u planet', 'Kov · krystal · deuterium pod každou planetou, plný sklad červeně.'],
      ['timers', 'Odpočty u planet', '🏗 stavba a 🚀 loděnice u planet, 🔬 výzkum v záhlaví.'],
      ['compact', 'Kompaktní seznam', 'Menší ikonky, vejde se 13 a víc planet.'],
      ['bar', 'Lišta ⚙ ⟳ 🏗 ?', 'Nastavení, Impérium a staré časy nad planetami.']] },
    { n: 'Impérium', c: '#e3b341', w: 'stránka Impérium', f: [
      ['empire', 'Plné sklady za', 'Řádky „Kov / Krystal / Deuterium plný za“.'],
      ['mines', 'Nejlepší důl', 'Tabulka dolů ze všech planet podle návratnosti.']] },
    { n: 'Stavby', c: '#22c55e', w: 'Budovy, Výzkum, Loděnice, Obrana', f: [
      ['detail', 'Detail ceny', 'Cena, součet více úrovní, co chybí, doba, návratnost dolu.'],
      ['copy', 'Kopírovat cenu', 'Klik na mřížku ceny ji zkopíruje.'],
      ['plan', 'Plán staveb', '➕ Do plánu (i na více planet) a 📋 Plán planety se svozem surovin.']] },
    { n: 'Flotila', c: '#f85149', w: 'stránka Flotila a lišta flotil', f: [
      ['waves', 'Letící útoky a vlny', 'Buňka Letící útoky, + MT / VT / PF, ♻, co letí na cíl, vlny ve zprávách.'],
      ['guard', 'Varování 6 h', 'Upozornění, když útok letí déle než 6 hodin.'],
      ['atkp', 'Útoky a recyklátory', 'Okno na každé stránce: kdy dopadne útok a kdy poslat recyklátory, s upozorněním předem. Pozice ⇄ pod levým menu, vedle menu, vpravo, nahoře, dole. Posíláš ty.'],
      ['atkbar', 'Lišta útoků', 'Nad Pohyby flotil: sledované útoky (📌 v řádku útoku) na ose času – kdy poslat ♻ a kdy dopad. ♻ otevře Flotilu, odešleš ty.'],
      ['fsq', 'FS bez fronty', 'Pod nákladem: kolik surovin potřebuje čekající fronta a tlačítko „Max bez fronty“. Frontu čte z Budov a Výzkumu.'],
      ['sim', 'Simulátor', '🧮 Spočítat a výběr lodi dole pod loďmi útočníka: nejlepší flotila podle ztrát a paliva. Simuluješ ty.'],
      ['wt_axis', 'Odpočet: osa', 'Časová osa dopadů na cíl nad tlačítkem Odeslat.'],
      ['wt_table', 'Odpočet: tabulka', 'Pořadí vln na cíl a kam se zařadí tvoje.'],
      ['wt_ctl', 'Odpočet: volby', '−3 … +3, Přesně, ručně (sekundy nebo čas dopadu).'],
      ['wt_btn', 'Odpočet v tlačítku', 'Odeslat flotilu: šedá → oranžová → zelená „teď“. Klikáš ty.'],
      ['wt_beep', 'Odpočet: pípání', 'Pípne 3-2-1 a „teď“.'],
      ['cargo', 'Náklad domů', 'Kolik surovin se vrací v liště flotil.']] },
    { n: 'Zprávy', c: '#a371f7', w: 'Oznámení → Špionáž', f: [
      ['spy', 'Tabulka špionáže', 'Kořist, trosky, flotila, obrana, kdy pirát zmizí, ikonky akcí.'],
      ['stats', 'Statistiky', 'Karta pod menu a kalendář: expedice, nájezdy, sběr trosek, těžba asteroidů, spotřeba deuteria.']] },
    { n: 'Galaxie', c: '#58a6ff', w: 'stránka Galaxie', f: [
      ['notes', 'Poznámky k hráčům', '📝 poznámka a štítek, seznam poznámek.'],
      ['wasd', 'WASD', 'A/D systém, W/S galaxie.']] },
    { n: 'Horní lišta', c: '#e3b341', w: 'uprostřed horní lišty, vedle CG+', f: [
      ['tb_ref', '⟳ Obnovení', 'Za kolik se stránka sama obnoví. Klik pozastaví nebo spustí. Obnovení zapneš v Hlídce útoků.'],
      ['tb_atk', '⚠ Útok', 'Červený odpočet do dopadu cizího útoku na tvou planetu.'],
      ['tb_fleet', '✈ Přílet', 'Za kolik doletí nebo se vrátí tvoje nejbližší flotila. Klik ukáže lištu flotil.'],
      ['tb_snd', '🔊 Zvuk', 'Tón a hlasitost upozornění. Klik zvuk ztlumí nebo zapne.'],
      ['tb_dc', '💬 Discord', 'Zelená tečka, když je webhook nastavený.'],
      ['tb_upd', '⬆ Nová verze', 'Tlačítko, když je na GitHubu novější verze. Klik otevře instalaci v Tampermonkey.']] },
    { n: 'Obecné', c: '#8b949e', w: 'všude', f: [
      ['keys', 'Klávesové zkratky', 'B V L O F P G I, ? nápověda.'],
      ['clock', 'Čas serveru česky', 'Datum a čas v horní liště.']] },
  ];
  const PRESET_MIN = ['planets', 'timers', 'compact', 'bar', 'empire', 'spy', 'waves', 'clock'];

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
    const cs = (text, color, fn, tip) => {
      const b = el('button', 'page-callsign page-callsign-compact cgp-set-cs', text);
      b.type = 'button';
      b.style.setProperty('--page-accent', color);
      if (tip) b.title = tip;
      b.addEventListener('click', fn);
      return b;
    };

    const head = el('div', 'cgp-set-h');
    const x = el('button', 'cgp-set-x', '✕');
    x.type = 'button';
    x.setAttribute('aria-label', 'Zavřít nastavení');
    x.addEventListener('click', close);
    const ver = typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : ''; // eslint-disable-line no-undef
    head.append(el('h2', '', '⚙ CG+ Nastavení'), ...(ver ? [el('span', 'cgp-set-ver', ver)] : []), x);

    const note = el('div', 'cgp-set-note');
    note.hidden = true;
    note.setAttribute('role', 'status');
    const noteText = el('span', '', '');
    note.append(noteText, cs('⟳ Obnovit stránku', '#e3b341', () => location.reload(), 'Načte stránku znovu, aby se změny projevily'));
    const off = { ...((SETTINGS.off && typeof SETTINGS.off === 'object') ? SETTINGS.off : {}) };
    let extra = SHIP_EXTRA;
    const save = (text) => {
      try {
        localStorage.setItem(SET_KEY, JSON.stringify({ off, ratio: { metal: RATIO.metal, crystal: RATIO.crystal, deuterium: RATIO.deuterium }, extra }));
        noteText.textContent = text || 'Změna je uložená. Projeví se po obnovení stránky.';
      } catch (e) { noteText.textContent = 'Nastavení se nepodařilo uložit.'; }
      note.hidden = false;
    };
    const on = (k) => off[k] !== true;

    const pre = el('div', 'cgp-set-pre');
    const preset = (fn) => () => { FEATURES.forEach(([k]) => { if (fn(k)) delete off[k]; else off[k] = true; }); save(); draw(); };
    pre.append(
      cs('✔ Vše zapnout', '#3fb950', preset(() => true)),
      cs('◐ Jen přehledy', '#58a6ff', preset((k) => PRESET_MIN.includes(k)), 'Suroviny a odpočty planet, Impérium, špionáž, vlny, čas'),
      cs('○ Vše vypnout', '#8b949e', preset(() => false)),
    );

    const hud = el('div', 'cgp-set-hud');
    const exp = el('div', 'cgp-set-exp');
    let open = null;
    function draw(focusSel) {
      hud.replaceChildren(...SET_GROUPS.map((g, i) => {
        const n = g.f.filter(([k]) => on(k)).length;
        const c = el('button', 'page-hud-cell cgp-set-cell');
        c.type = 'button';
        c.dataset.g = String(i);
        c.style.setProperty('--cell-accent', g.c);
        c.setAttribute('aria-expanded', open === i ? 'true' : 'false');
        const val = el('div', 'page-hud-value');
        val.append(el('span', '', String(n)), el('span', 'page-hud-value-muted', ' / ' + g.f.length));
        c.append(el('div', 'page-hud-label', g.n), val, el('small', '', g.w));
        c.addEventListener('click', () => { open = open === i ? null : i; draw('.cgp-set-cell[data-g="' + i + '"]'); });
        return c;
      }));
      const g = open === null ? null : SET_GROUPS[open];
      exp.replaceChildren(...(g ? g.f.map(([k, title, desc]) => {
        const r = el('div', 'cgp-set-row');
        r.style.setProperty('--acc', g.c);
        const t = el('button', 'cgp-set-tg');
        t.type = 'button';
        t.dataset.k = k;
        t.setAttribute('role', 'switch');
        t.setAttribute('aria-checked', on(k) ? 'true' : 'false');
        t.setAttribute('aria-label', title);
        t.addEventListener('click', () => { if (on(k)) off[k] = true; else delete off[k]; save(k.startsWith('tb_') ? 'Změna je uložená a platí hned.' : ''); draw('.cgp-set-tg[data-k="' + k + '"]'); });
        r.append(el('b', '', title), el('span', '', desc), t);
        return r;
      }) : []));
      if (focusSel) box.querySelector(focusSel)?.focus();
    }

    const rat = el('div', 'cgp-set-ratio');
    rat.append(el('span', '', 'Obchodní kurz kov : krystal : deuterium'));
    const rIn = ['metal', 'crystal', 'deuterium'].map((k, i) => {
      const inp = el('input');
      inp.type = 'number';
      inp.min = '0.1';
      inp.max = '100';
      inp.step = '0.1';
      inp.value = String(RATIO[k]);
      inp.setAttribute('aria-label', ['Kov', 'Krystal', 'Deuterium'][i]);
      inp.addEventListener('change', () => {
        const r = { metal: Number(rIn[0].value), crystal: Number(rIn[1].value), deuterium: Number(rIn[2].value) };
        const old = { ...RATIO };
        if (!setRatio(r)) { setRatio(old); noteText.textContent = 'Kurz musí být tři čísla větší než 0 a nejvýš 100.'; note.hidden = false; return; }
        save('Kurz je uložený. Projeví se po obnovení stránky.');
      });
      rat.append(inp, i < 2 ? ' : ' : '');
      return inp;
    });

    const ext = el('div', 'cgp-set-ratio');
    ext.append(el('span', '', 'Lodě navíc k počtu nákladních lodí a recyklátorů'));
    const eIn = el('input');
    eIn.type = 'number';
    eIn.min = '0';
    eIn.max = '100';
    eIn.step = '5';
    eIn.value = String(extra);
    eIn.setAttribute('aria-label', 'Lodě navíc v procentech');
    eIn.addEventListener('change', () => {
      const v = Number(eIn.value);
      if (!(v >= 0 && v <= 100)) { eIn.value = String(extra); noteText.textContent = 'Lodě navíc: číslo 0 až 100.'; note.hidden = false; return; }
      extra = Math.round(v);
      save('Lodě navíc +' + extra + ' % jsou uložené. Projeví se po obnovení stránky.');
    });
    ext.append(eIn, ' %');

    const data = el('div', 'cgp-set-data');
    const file = el('input');
    file.type = 'file';
    file.accept = 'application/json,.json';
    file.hidden = true;
    file.addEventListener('change', () => {
      importData(file.files[0], (failed) => {
        noteText.textContent = failed ? failed + ' částí dat se nevešlo do úložiště prohlížeče. Zbytek je obnoven.' : 'Data jsou obnovená.';
        note.hidden = false;
      });
      file.value = ''; // stejný soubor půjde vybrat znovu
    });
    data.append(
      cs('⬇ Zálohovat', '#58a6ff', exportData, 'Stáhne soubor s poznámkami, plánem a daty planet'),
      cs('⬆ Obnovit ze zálohy', '#58a6ff', () => file.click()),
      cs('⌨ Zkratky', '#8b949e', () => { close(); showHelp(); }),
      file,
    );

    // Hlídka útoků: vlastní klíč (webhook je tajný, do zálohy nejde)
    let wc = loadWatch();
    const say = (t) => { noteText.textContent = t; note.hidden = false; };
    const wput = (patch, text) => {
      wc = watchCfg({ ...wc, ...patch });
      try { localStorage.setItem(WATCH_KEY, JSON.stringify(wc)); say(text || 'Změna je uložená a platí hned.'); } catch (e) { say('Nastavení se nepodařilo uložit.'); }
    };
    // přepínač a karta ve stylu ostatních řádků Nastavení; fn vrátí false = změnu zrušit
    const wsw = (on, label, fn) => {
      const t = el('button', 'cgp-set-tg');
      t.type = 'button';
      t.setAttribute('role', 'switch');
      t.setAttribute('aria-checked', on ? 'true' : 'false');
      t.setAttribute('aria-label', label);
      t.addEventListener('click', () => { const v = t.getAttribute('aria-checked') !== 'true'; if (fn(v) !== false) t.setAttribute('aria-checked', v ? 'true' : 'false'); });
      return t;
    };
    const wcard = (acc, title, desc, ctl, sw) => {
      const r = el('div', 'cgp-set-row');
      r.style.setProperty('--acc', acc);
      const c = el('div', 'cgp-set-wctl');
      c.append(...ctl);
      r.append(el('b', '', title), el('span', '', desc), ...[sw, c].filter(Boolean));
      return r;
    };
    const wMin = el('input');
    wMin.type = 'number';
    wMin.min = '2';
    wMin.max = '60';
    wMin.step = '1';
    wMin.value = String(wc.idleMin);
    wMin.setAttribute('aria-label', 'Minuty nečinnosti před obnovením stránky');
    wMin.addEventListener('change', () => {
      const v = Math.round(Number(wMin.value));
      if (!(v >= 2 && v <= 60)) { wMin.value = String(wc.idleMin); say('Zadej 2 až 60 minut.'); return; }
      wput({ idleMin: v });
    });
    const wTone = el('select');
    wTone.setAttribute('aria-label', 'Tón upozornění');
    Object.keys(TONES).forEach((k) => { const o = el('option', '', TONES[k][0]); o.value = k; wTone.append(o); });
    wTone.value = wc.tone;
    const blocked = (ok) => { if (!ok) say('Prohlížeč zablokoval zvuk.'); };
    wTone.addEventListener('change', () => { wput({ tone: wTone.value }, 'Tón je uložený.'); alarm(wc.tone, wc.vol).then(blocked); });
    const wVolT = el('span', 'cgp-set-wvol', wc.vol + ' %');
    const wVol = el('input');
    wVol.type = 'range';
    wVol.min = '0';
    wVol.max = '100';
    wVol.step = '5';
    wVol.value = String(wc.vol);
    wVol.setAttribute('aria-label', 'Hlasitost upozornění');
    wVol.addEventListener('input', () => { wVolT.textContent = wVol.value + ' %'; });
    wVol.addEventListener('change', () => { wput({ vol: Number(wVol.value) }, 'Hlasitost je uložená.'); alarm(wc.tone, wc.vol).then(blocked); });
    const wHook = el('input');
    wHook.type = 'password'; // adresa je tajná: kdo ji zná, může psát do tvého kanálu
    wHook.autocomplete = 'off';
    wHook.spellcheck = false;
    wHook.placeholder = 'https://discord.com/api/webhooks/…';
    wHook.value = wc.hook;
    wHook.setAttribute('aria-label', 'Adresa Discord webhooku');
    wHook.addEventListener('change', () => {
      const v = wHook.value.trim();
      if (v && !DISCORD_RE.test(v)) { say('To není adresa Discord webhooku (https://discord.com/api/webhooks/…).'); return; }
      wput({ hook: v }, v ? 'Webhook je uložený jen v tomto prohlížeči. Do zálohy nejde.' : 'Webhook je smazaný.');
    });
    const watchBox = el('div', 'cgp-set-watch');
    watchBox.append(
      wcard('#f85149', '🔊 Zvuk při útoku', 'Zazní jednou pro každý nový příchozí útok.', [
        wTone, el('span', '', '🔈'), wVol, wVolT,
        cs('▶ Zkusit', '#8b949e', () => alarm(wc.tone, wc.vol).then(blocked)),
      ], wsw(wc.sound, 'Zvuk při útoku', (v) => wput({ sound: v }))),
      wcard('#5865f2', '💬 Discord', 'Zpráva do tvého kanálu. Adresa zůstane jen v tomto prohlížeči.', [
        wHook,
        cs('Test', '#5865f2', () => {
          if (!wc.hook) { say('Nejdřív vlož webhook.'); return; }
          sendDiscord(wc.hook, { username: 'CozmoGame Plus', allowed_mentions: { parse: [] }, content: '✅ Test hlídky útoků (' + UNI + '): zprávy z CozmoGame Plus sem chodí.' })
            .then((ok) => say(ok ? 'Zkušební zpráva odešla. Podívej se do Discordu.' : 'Zprávu se nepodařilo odeslat. Zkontroluj připojení.'));
        }),
      ]),
      wcard('#e3b341', '⟳ Obnovení při nečinnosti', 'Když ve hře nic neděláš, načte stránku znovu. Ne na Flotile a v Simulátoru.', [
        el('span', '', 'po'), wMin, el('span', '', 'min klidu'),
      ], wsw(wc.refresh, 'Obnovení při nečinnosti', (v) => {
        if (v && !confirm('Pravidlo hry č. 7 zakazuje doplňky, které obnovují stránku. Zapni to jen se souhlasem podpory hry.\n\nZapnout obnovování?')) return false;
        wput({ refresh: v });
        return true;
      })),
      el('div', 'cgp-set-warn', '⚠ Obnovování stránky zakazuje pravidlo 7, pokud k němu nemáš souhlas podpory hry. Okno, zvuk a Discord poznají útok jen při načtení stránky.'),
    );

    const uTxt = el('span', '');
    const uInst = cs('⬆ Nainstalovat', '#f0883e', () => window.open(REPO_RAW, '_blank', 'noopener'));
    const uLog = el('a', '', 'Co je nového');
    uLog.href = REPO_URL + '/blob/main/CHANGELOG.md';
    uLog.target = '_blank';
    uLog.rel = 'noopener noreferrer';
    const uPaint = () => {
      const s = updState;
      uTxt.textContent = 'Tvoje verze ' + (MY_VER || '?') + (s && s.ver ? ' · na GitHubu ' + s.ver : '') + (s && s.err ? ' · kontrola selhala' : '');
      uInst.style.display = updNewer() ? '' : 'none';
    };
    uPaint();
    const updBox = el('div', 'cgp-set-watch');
    updBox.append(wcard('#f0883e', '⬆ Aktualizace', 'Při každém načtení stránky se doplněk tiše podívá na GitHub. Nová verze = oranžová tečka u CG+.', [
      uTxt,
      cs('Zkontrolovat teď', '#8b949e', () => {
        say('Kontroluji GitHub…');
        updCheck().then(() => {
          uPaint();
          say(updState.err ? 'Kontrola selhala (' + updState.err + '). Zkus to později.' : updNewer() ? 'Je nová verze ' + updState.ver + '. Klikni na Nainstalovat.' : 'Máš nejnovější verzi.');
        });
      }),
      uInst, uLog,
    ]));

    draw();
    box.append(head, el('div', 'cgp-set-div'), pre, hud, exp, el('div', 'cgp-set-sec', 'Aktualizace'), updBox, el('div', 'cgp-set-sec', 'Hlídka útoků'), watchBox, el('div', 'cgp-set-sec', 'Kurz a data'), rat, ext, data, note);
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
  const savePlanets = (o) => { try { localStorage.setItem(PL_KEY, JSON.stringify(o)); } catch (e) { /* plný úložný prostor: nic */ } };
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

  // Úrovně budov každé planety (pro „Do plánu“ na více planet). Impérium: řádek budovy má v buňce Součet „Ø“.
  const LV_KEY = 'cgplus:levels:' + UNI;
  function saveLevelsFromEmpire(allRows) {
    const ids = [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
    if (!ids.length || ids.some((x) => !x)) return;
    const all = loadObj(LV_KEY);
    allRows.forEach((r) => {
      const ic = r.querySelector('.empire-label-cell .building-icon');
      const cells = [...r.querySelectorAll('.empire-value-cell')];
      if (!ic || !/Ø/.test(cells[0]?.textContent || '')) return; // jen řádky s úrovněmi (ne fronty, ne sklady)
      const type = ic.classList[1];
      if (!/^[a-z_]+$/.test(type || '') || cells.length - 1 !== ids.length) return;
      cells.slice(1).forEach((c, i) => {
        const lv = parseLevel(c.textContent);
        if (lv >= 0) { all[ids[i]] = all[ids[i]] || {}; all[ids[i]][type] = lv; }
      });
    });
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
    setInterval(draw, 60000); // jen přepočet odhadu, žádný dotaz na server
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
        if (end > 0 && (running === null || running === future)) { const s = el('span', 'y'); cells.push([s, TM_ICON[kind], end]); row.append(s); return; }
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
    if (all._research > 0 && head && !head.matches('a')) {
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
    if (cells.length) setInterval(tick, 1000); // jen odpočet, žádný dotaz na server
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
      const pb = btn('📋', 'Plán planet: ' + (pc ? pc + ' planet má stavby v plánu' : 'prázdný') + '. Klik ukáže všechny.', openPlanOverview);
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
  }

  // Loděnice a Obrana: počet kusů z pole hry; Max nastaví hodnotu bez události input, proto i klik.
  function units(getData, selectName, hostId) {
    if (!hookDetail(getData, selectName, (u) => renderUnits(u, hostId))) return;
    document.getElementById('detail-build-quantity')?.addEventListener('input', safeRender);
    document.getElementById('detail-max-btn')?.addEventListener('click', () => setTimeout(safeRender, 0));
    // čas „Celkem“ hra přepíše až po naší události input → překreslit i po jeho změně (jinak by ukázal starý čas)
    const tot = document.getElementById('detail-total-time');
    if (tot) new MutationObserver(safeRender).observe(tot, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  }

  // 4090689 → „4,09M“ (stejné značky jako hra: K, M, B, T)
  const short = (n) => {
    const a = Math.abs(n);
    for (const [u, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
      if (a >= u) return (n / u).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }) + s;
    }
    return fmt(n);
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

  // Mřížka jako v OGL: [ikona] | cena jedné | součet | rozdíl proti zásobě. h1/h2 = [nadpis, bublina].
  function costGrid(h1, h2, one, sum, live, label) {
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
    cell('🌐', 'cgp-h', 'Rozdíl proti surovinám na planetě');
    for (const r of RES) {
      if (!(one[r] > 0) && !(sum[r] > 0)) continue;
      const ic = el('div', 'cgp-c cgp-ic');
      ic.append(el('span', 'resource-icon ' + RES_ICON[r] + ' cgp-ri'));
      ic.title = RES_CS[r];
      grid.append(ic);
      cell(short(one[r]), 'cgp-cost', fmt(one[r]));
      cell(short(sum[r]), 'cgp-sum', fmt(sum[r]));
      const diff = (live[r] || 0) - sum[r];
      cell(diff >= 0 ? '✓' : short(diff), diff >= 0 ? 'cgp-ok' : 'cgp-full', fmt(diff));
    }
    cell('MSU', 'cgp-ic cgp-mut', 'Hodnota v kovu (kurz ' + ratioText() + ')');
    cell(short(msu(one)), 'cgp-cost', fmt(msu(one)));
    cell(short(msu(sum)), 'cgp-sum', fmt(msu(sum)));
    cell('', '');
    return grid;
  }

  function factRow() {
    const facts = el('div', 'cgp-facts');
    const fact = (icon, text, cls, title) => { const f = el('span', 'cgp-fact ' + (cls || ''), icon + ' ' + text); if (title) f.title = title; facts.append(f); };
    return { facts, fact };
  }

  const detailBox = (hostId) => {
    const host = document.getElementById(hostId);
    if (!host) return null;
    let box = document.getElementById('cgp-detail');
    if (!box) { box = el('div', 'cgp-box'); box.id = 'cgp-detail'; host.appendChild(box); }
    return box;
  };

  // Loděnice / Obrana: cena 1 kusu | × počet | rozdíl; dole doba, max, náklad, kdy budou suroviny.
  function renderUnits(u, hostId) {
    if (!u || !u.cost) { const old = document.getElementById('cgp-detail'); if (old) old.hidden = true; return; }
    const box = detailBox(hostId);
    if (!box) return;
    const input = document.getElementById('detail-build-quantity');
    const raw = input ? input.value : '1';
    let qty = typeof window.parseQtyK === 'function' ? window.parseQtyK(raw) : parseNum(raw);
    if (!(qty > 0)) qty = 1;
    qty = Math.min(qty, 1e9);
    const total = {};
    for (const r of RES) total[r] = (u.cost[r] || 0) * qty;
    const live = typeof window.getLiveResources === 'function' ? window.getLiveResources() : {};
    const grid = costGrid(['1', 'Cena 1 kusu'], ['× ' + fmt(qty), 'Cena ' + fmt(qty) + ' kusů (změň počet ve hře)'], u.cost, total, live, fmt(qty) + '× ' + (u.name || u.type));
    const { facts, fact } = factRow();
    // hra od 30. 11. 2026 staví levné jednotky pod 1 s rychleji → celkovou dobu ber ze hry („Celkem“), jinak počet × 1 kus
    const tot = document.getElementById('detail-total-time');
    const gameSecs = tot && !tot.classList.contains('hidden') ? hmsSec(tot.textContent) : 0;
    const secs = gameSecs > 0 ? gameSecs : (u.build_time_seconds || 0) * qty;
    if (secs > 0) fact('⏳', fmtDur(secs / 3600), '', 'Doba stavby ' + fmt(qty) + ' kusů (bez fronty)');
    if (u.max_affordable >= 0) fact('🔢', 'max ' + fmt(u.max_affordable), 'cgp-mut', 'Kolik kusů zaplatíš teď (podle hry, při načtení stránky)');
    if (u.max) fact('🔒', 'limit ' + fmt(u.max), 'cgp-mut', 'Nejvyšší povolený počet');
    if (u.stats && u.stats.cargo > 0 && u.boosted_cargo > 0) fact('📦', short(u.boosted_cargo * qty), '', 'Náklad ' + fmt(qty) + ' kusů (' + fmt(u.boosted_cargo) + ' na kus)');
    const w = waitFor(total, live, window.RESOURCE_FILL || {});
    if (Object.keys(w.missing).length) {
      fact('⌛', isFinite(w.hours) ? 'suroviny za ' + fmtDur(w.hours) : 'nikdy (' + w.reason + ')', isFinite(w.hours) ? 'cgp-soon' : 'cgp-full', 'Kdy budeš mít suroviny na ' + fmt(qty) + ' kusů');
    }
    // N10: lodě a obrana do plánu (počet kusů z pole hry)
    if (isOn('plan')) facts.append(planButton(String(u.name || u.type), { q: qty }, total, u.type));
    box.replaceChildren(grid, facts);
    box.hidden = false;
  }

  function renderDetail(b, hostId, secsNext, busy) {
    // neznámá položka: schovat starý detail, ať „Do plánu“ neuloží něco jiného
    if (!b || !b.cost) { const old = document.getElementById('cgp-detail'); if (old) old.hidden = true; return; }
    const box = detailBox(hostId);
    if (!box) return;
    if (b.at_max_level) { box.hidden = true; return; }

    const from = b.effective_level != null ? b.effective_level : b.level;
    const next = from + 1;
    const input = document.getElementById('detail-target-level');
    let to = parseInt(input && input.value, 10);
    if (!(to >= next)) to = next;
    if (b.max_level) to = Math.min(to, b.max_level);
    to = Math.min(to, next + 99);
    let sum = rangeCost(b.type, from, to, b.cost);
    if (!sum) { sum = b.cost; to = next; } // neznámý vzorec: jen jedna úroveň
    const live = typeof window.getLiveResources === 'function' ? window.getLiveResources() : {};
    const fill = window.RESOURCE_FILL || {};

    const grid = costGrid(
      [String(next), 'Cena úrovně ' + next],
      [from + ' → ' + to, 'Součet úrovní ' + next + ' až ' + to + ' (změň pole Úroveň)'],
      b.cost, sum, live, (b.name || b.type) + ' ' + from + ' → ' + to);

    // spodní řádek: čas, energie, hotovo v, kdy bude na to
    const { facts, fact } = factRow();
    const secs = rangeSeconds(b.type, secsNext || 0, to - from);
    if (secs > 0) fact('⏳', (to - next > 0 ? '≈ ' : '') + fmtDur(secs / 3600), '', 'Doba úrovní ' + next + '–' + to);
    const eNow = b.type === 'solar_plant' ? b.energy_production : b.energy_consumption;
    const eNext = b.type === 'solar_plant' ? b.next_energy_production : b.next_energy_consumption;
    if (eNext > 0) {
      const de = b.type === 'solar_plant' ? eNext - (eNow || 0) : -(eNext - (eNow || 0));
      fact('⚡', (de > 0 ? '+' : '') + short(de), de < 0 ? 'cgp-full' : 'cgp-ok', 'Energie za úroveň ' + next);
    }
    if (busy) fact('🕒', 'po frontě', 'cgp-mut', 'Fronta není prázdná');
    else if (secs > 0) fact('🕒', doneAt(secs), '', 'Hotovo, když začneš teď (čas hry)');
    const w = waitFor(sum, live, fill);
    if (Object.keys(w.missing).length) {
      fact('⌛', isFinite(w.hours) ? 'suroviny za ' + fmtDur(w.hours) : 'nikdy (' + w.reason + ')', isFinite(w.hours) ? 'cgp-soon' : 'cgp-full', 'Kdy budeš mít suroviny na úrovně ' + next + '–' + to);
    }

    // zisk dolu: hra dává produkci bez bonusů; bonusy planety dopočítáme poměrem skutečná / základní produkce
    const res = MINE_RES[b.type];
    if (res && b.next_production > b.production && b.production > 0) {
      const mult = fill[res] && fill[res].rate > 0 ? fill[res].rate / b.production : 1;
      const gain = (b.next_production - b.production) * mult;
      const days = roiDays(b.cost, gain, res);
      fact('📈', '+' + fmt(gain) + ' ' + RES_CS[res] + '/h', 'cgp-ok', 'Zisk úrovně ' + next + ' s bonusy planety');
      fact('↺', isFinite(days) ? days.toFixed(1).replace('.', ',') + ' dne' : '—', '', 'Návratnost úrovně ' + next + ' (kurz ' + ratioText() + ')');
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
    if (isOn('plan')) facts.append(planButton(String(b.name || b.type), { from, to }, sum, b.type, costAt));
    box.replaceChildren(grid, facts);
    box.hidden = false;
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

  function bestMines() {
    const cont = document.querySelector('.empire-container');
    if (!cont) return;
    const all = loadMines();
    const list = [];
    for (const [pid, rec] of Object.entries(all)) {
      if (!rec || !Array.isArray(rec.rows) || typeof rec.t !== 'number') continue;
      rec.rows.forEach((m) => {
        if (!m || typeof m.gain !== 'number' || !m.cost || !RATIO[m.res]) return;
        list.push({ pid, pn: String(rec.pn || ''), t: rec.t, ...m, days: roiDays(m.cost, m.gain, m.res) });
      });
    }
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

  function cargoBack() {
    const btn = [...document.querySelectorAll('button')].find((x) => /toggleFleetBar/.test(x.getAttribute('onclick') || ''));
    const host = btn && btn.querySelector('span');
    if (!host) return;
    const tag = el('span', 'cgp-cargo');
    host.append(tag);
    const draw = () => {
      const sum = { metal: 0, crystal: 0, deuterium: 0 };
      document.querySelectorAll('#fleet-bar .fleet-row').forEach((r) => {
        if (!r.querySelector('img[src*="fleet-movement/left"]')) return;
        r.querySelectorAll('.fleet-movement-tooltip .resource-icon').forEach((ic) => {
          const k = RES.find((x) => ic.classList.contains(x));
          const v = parseNum(ic.parentElement?.lastElementChild?.textContent);
          if (k && v > 0) sum[k] += v;
        });
      });
      const any = RES.some((k) => sum[k] > 0);
      tag.hidden = !any;
      tag.textContent = any ? '↩ ' + RES.map((k) => short(sum[k])).join(' · ') : '';
      tag.title = any ? 'Vrací se domů: ' + RES.map((k) => fmt(sum[k]) + ' ' + RES_CS[k]).join(', ') : '';
    };
    draw();
    setInterval(draw, 15000); // jen přepočet z lišty na stránce
  }

  // ---------- N10: plán staveb ----------
  const PLAN_KEY = 'cgplus:plan:' + UNI;
  // položka je buď úrovně (from → to: budova, výzkum), nebo kusy (q: loď, obrana)
  const okItem = (x) => !!x && typeof x.name === 'string' && x.cost && typeof x.cost === 'object' &&
    ((typeof x.from === 'number' && typeof x.to === 'number') || (typeof x.q === 'number' && x.q > 0)) &&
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
    const add = el('button', 'cgp-btn', '➕ Do plánu');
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
      return { items: Array.isArray(o && o.items) ? o.items.filter(okItem) : [] };
    } catch (e) { return { items: [] }; }
  };
  const savePlan = (p) => { try { localStorage.setItem(PLAN_KEY, JSON.stringify(p)); } catch (e) { alert('Plán se nepodařilo uložit.'); } };
  const activePlanet = () => {
    const a = planetLinks().find((x) => /inset/.test(x.getAttribute('style') || ''));
    if (!a) return { id: '', label: '' };
    const name = a.querySelector('.truncate')?.textContent.trim() || '';
    const coord = (/\[\d+:\d+:\d+\]/.exec(a.textContent) || [''])[0];
    return { id: planetIdOf(a), label: (name + ' ' + coord).trim() };
  };

  // ---------- N13: Plán planety (jako Todolist v OGLight) ----------
  // 📋 u planety v seznamu → okno: stavby v plánu, co chybí, odkud poslat, Postavit.
  // Pravidlo 7: všechno jsou odkazy hry, odešle a postaví hráč. Odkaz fleet?…&mission=transport&metal=&crystal=&deuterium=
  // hra vyplní do nákladu sama a vybere VT, pak MT; buildings?highlight=typ rozbliká budovu (obojí ověřeno ve zdroji hry 21. 11. 2026).
  let redrawPlanIcons = () => {};
  const RES_SH = { metal: 'kov', crystal: 'krystal', deuterium: 'deut.' };
  const zeroRes = () => ({ metal: 0, crystal: 0, deuterium: 0 });
  const addRes = (a, b) => { RES.forEach((k) => { a[k] += (b && b[k]) || 0; }); return a; };
  const sumRes = (o) => RES.reduce((s, k) => s + (o[k] || 0), 0);
  const resText = (o) => RES.filter((k) => o[k] >= 1).map((k) => short(o[k]) + ' ' + RES_SH[k]).join(' · ') || '—';
  const PLAN_STATE = { need: 'chybí suroviny', wait: 'suroviny letí', ok: 'můžeš stavět', unk: 'suroviny planety neznám: otevři Impérium (⟳)' };
  // ship + n = předvyplněné lodě; bez nich hra sama vybere VT, pak MT
  const transportHref = (src, coord, take, ship, n) => {
    const [g, s, p] = coord.split(':');
    return '/' + UNI + '/fleet?planet=' + src + '&galaxy=' + g + '&system=' + s + '&position=' + p + '&mission=transport' +
      (ship && n > 0 ? '&ships%5B' + ship + '%5D=' + n : '') +
      RES.filter((k) => take[k] >= 1).map((k) => '&' + k + '=' + Math.floor(take[k])).join('');
  };
  const TDL_SHIP_KEY = 'cgplus:tdlship:' + UNI;

  // Stav plánu všech planet: potřeba, zásoby (odhad z Impéria a horní lišty), co na ně letí (lišta flotil), co chybí, co mohou dát
  function planState() {
    const plan = loadPlan();
    const planets = loadPlanets();
    const st = {};
    planetLinks().forEach((a) => {
      const id = planetIdOf(a);
      if (id) st[id] = { id, a, coord: coordKey(a.textContent), label: planetLabel(a), items: [], need: zeroRes(), stock: null, age: 0, inc: zeroRes(), incAt: 0 };
    });
    plan.items.forEach((x) => { const p = st[x.p]; if (p) { p.items.push(x); addRes(p.need, x.cost); } });
    Object.values(st).forEach((p) => {
      const rec = planets[p.id];
      if (!okRec(rec)) return;
      const h = (Date.now() - rec.t) / 3600000;
      p.stock = {};
      RES.forEach((k) => { p.stock[k] = Math.floor(projectStock(rec.s[k], rec.r[k], rec.c[k], h)); });
      p.age = Date.now() - rec.t;
    });
    // co už letí na planetu (transport, rozmístění): náklad z bubliny lišty flotil; vracející se flotily už vyložily
    const seen = new Set();
    document.querySelectorAll('#fleet-bar .fleet-row').forEach((r) => {
      const f = readFleetRow(r);
      if (!f || f.back || f.atk || !(f.cargo > 0) || (f.id && seen.has(f.id))) return;
      if (f.id) seen.add(f.id);
      const p = Object.values(st).find((x) => x.coord === f.to);
      if (!p) return;
      addRes(p.inc, f.cargoRes);
      p.incAt = Math.max(p.incAt, f.at);
    });
    Object.values(st).forEach((p) => {
      p.miss = zeroRes();
      p.avail = zeroRes();
      if (p.stock) RES.forEach((k) => {
        p.miss[k] = Math.max(0, Math.ceil(p.need[k] - p.stock[k] - p.inc[k]));
        p.avail[k] = Math.max(0, p.stock[k] - p.need[k]); // jiným planetám dá jen to, co nepotřebuje na svůj plán
      });
      p.state = !p.items.length ? '' : !p.stock ? 'unk' : RES.some((k) => p.miss[k] > 0) ? 'need' : RES.some((k) => p.need[k] > p.stock[k]) ? 'wait' : 'ok';
    });
    return st;
  }

  function planIcons() {
    const draw = () => {
      Object.values(planState()).forEach((p) => {
        let b = p.a.querySelector('.cgp-tdl-ic');
        if (!p.items.length) { if (b) b.remove(); return; }
        if (!b) {
          b = el('button', 'cgp-tdl-ic');
          b.type = 'button';
          b.dataset.id = p.id;
          // tlačítko je uvnitř odkazu planety: klik nesmí přepnout planetu
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openPlanetPlan(p.id); });
          p.a.classList.add('cgp-tdl-host');
          p.a.append(b);
        }
        b.className = 'cgp-tdl-ic ' + p.state;
        b.textContent = '📋' + p.items.length;
        const t = 'Plán planety ' + p.label + ': ' + p.items.length + '× stavba · ' + PLAN_STATE[p.state];
        b.title = t;
        b.setAttribute('aria-label', t);
      });
    };
    redrawPlanIcons = draw;
    draw();
    setInterval(draw, 60000); // jen přepočet odhadu, žádný dotaz na server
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

  function openPlanetPlan(id) {
    planModal('Plán planety', (box, close) => {
      // jakými loďmi posílat (MT / VT / PF): volbu si pamatuje prohlížeč
      let ship = 'large_cargo';
      try { const v = localStorage.getItem(TDL_SHIP_KEY); if (CARGO_SHIPS.includes(v)) ship = v; } catch (e) { /* výchozí VT */ }
      const draw = () => {
        const st = planState();
        const p = st[id];
        if (!p) { close(); return; }
        box.setAttribute('aria-label', 'Plán planety ' + p.label);
        const kids = [modalHead('📋 Plán planety ' + p.label, close)];
        const units = loadObj(UNITS_KEY);
        const shipsDb = loadObj(SHIPS_KEY);
        const shipN = (o) => (units[ship] > 0 && sumRes(o) >= 1 ? Math.ceil(sumRes(o) / units[ship]) : 0);
        const vt = (o) => { const n = shipN(o); return n ? fmt(n) + ' ' + CARGO_CS[ship] : '—'; };
        const have = (src) => { const r = shipsDb[src]; return okShips(r) && typeof r.n[ship] === 'number' ? r.n[ship] : -1; };
        const shipCell = (o, src) => {
          const n = shipN(o);
          const td = el('td', 'cgp-mut', vt(o));
          const h = have(src);
          if (n && h >= 0 && h < n) td.append(el('span', 'cgp-miss', ' máš ' + fmt(h)));
          return td;
        };
        if (!p.items.length) {
          kids.push(el('div', 'cgp-mut', 'Plán této planety je prázdný. Stavbu přidáš tlačítkem „➕ Do plánu“ v detailu budovy, výzkumu, lodi nebo obrany (na této planetě).'));
        } else {
          // stavby v pořadí: zásoby a to, co letí, dostanou nejdřív první stavby
          const t = el('table');
          const hr = el('tr');
          [['Stavba', 'l'], ['Kov', ''], ['Krystal', ''], ['Deut.', ''], ['Stav', ''], ['', '']].forEach(([h, c]) => hr.append(el('th', c, h)));
          t.append(hr);
          const have = p.stock ? { ...p.stock } : null;
          const coming = { ...p.inc };
          p.items.forEach((x) => {
            const tr = el('tr');
            tr.append(el('td', 'l', itemLabel(x)), ...RES.map((k) => el('td', '', x.cost[k] >= 1 ? short(x.cost[k]) : '—')));
            const act = el('td');
            let s;
            if (!have) s = el('td', 'cgp-mut', '?');
            else if (RES.every((k) => have[k] >= x.cost[k])) {
              s = el('td', 'cgp-ok', 'máš dost');
              const ty = typeof x.type === 'string' && /^[a-z_]+$/.test(x.type) ? x.type : '';
              const pg = typeof x.pg === 'string' && /^[a-z]+(\/[a-z]+)?$/.test(x.pg) ? x.pg : '';
              if (ty && pg) {
                const go = el('a', 'cgp-btn pri', '🏗 Postavit');
                go.href = '/' + UNI + '/' + pg + '?planet=' + p.id + '&highlight=' + ty;
                go.title = 'Otevře ' + itemLabel(x) + ' na ' + p.label + ' (hra ji rozbliká). Postavíš sám.';
                act.append(go);
              }
            } else if (RES.every((k) => have[k] + coming[k] >= x.cost[k])) s = el('td', 'cgp-soon', 'dorazí ' + hms(p.incAt));
            else s = el('td', 'cgp-full', 'chybí');
            if (have) RES.forEach((k) => {
              const own = Math.min(have[k], x.cost[k]);
              have[k] -= own;
              coming[k] -= Math.min(coming[k], x.cost[k] - own);
            });
            const del = el('button', 'cgp-btn', '✕');
            del.type = 'button';
            del.title = 'Odebrat z plánu';
            del.setAttribute('aria-label', 'Odebrat z plánu: ' + itemLabel(x));
            del.addEventListener('click', () => {
              const pl = loadPlan();
              pl.items = pl.items.filter((y) => y.id !== x.id);
              savePlan(pl);
              draw();
              redrawPlanIcons();
              box.querySelector('.cgp-mx')?.focus();
            });
            act.append(del);
            tr.append(s, act);
            t.append(tr);
          });
          kids.push(t);
          const sum = el('div', 'cgp-tdl-sum');
          const cell = (k, v, cls) => { const d = el('div'); d.append(el('small', '', k), el('b', cls || '', v)); return d; };
          const incOn = RES.some((k) => p.inc[k] > 0);
          sum.append(
            cell('Potřeba', resText(p.need)),
            cell(incOn ? 'Na planetě + letí' : 'Na planetě', p.stock ? resText(addRes({ ...p.stock }, p.inc)) : '?'),
            cell('Chybí', p.stock ? resText(p.miss) : '?', !p.stock ? '' : RES.some((k) => p.miss[k] > 0) ? 'cgp-full' : 'cgp-ok'),
          );
          kids.push(sum);
          if (incOn) kids.push(el('div', 'cgp-mut', 'Na cestě: ' + resText(p.inc) + ', poslední dorazí ' + hms(p.incAt) + ' (lišta flotil).'));
          if (!p.stock) kids.push(el('div', 'cgp-soon', 'Suroviny této planety neznám: otevři Impérium (⟳).'));
          else if (p.age > STALE_MS) kids.push(el('div', 'cgp-soon', 'Suroviny jsou odhad z dat před ' + fmtDur(p.age / 3600000) + '. Přesná čísla: otevři Impérium (⟳).'));
        }
        // odkud poslat: navržené zdroje (pokryjí nejvíc) + ostatní planety, které něco mají
        if (p.stock && RES.some((k) => p.miss[k] > 0)) {
          const others = Object.values(st).filter((q) => q.id !== id && q.stock);
          const hp = haulPlan(p.miss, others.map((q) => ({ id: q.id, avail: q.avail })), 3);
          const sugg = new Set(hp.picks.map((x) => x.id));
          const rows = [
            ...hp.picks.map((x) => ({ q: st[x.id], take: x.take, s: true })),
            ...others.filter((q) => !sugg.has(q.id))
              .map((q) => ({ q, take: Object.fromEntries(RES.map((k) => [k, Math.min(p.miss[k], q.avail[k])])), s: false }))
              .filter((r) => sumRes(r.take) >= 1)
              .sort((a, b) => sumRes(b.take) - sumRes(a.take))
              .slice(0, 3), // jen 3 další, ať okno není dlouhé; zbytek pokryje „Poslat vše“ z vybrané planety
          ];
          const chips = el('div', 'cgp-spy-flt');
          chips.append(el('span', 'cgp-mut', 'Poslat loďmi:'));
          CARGO_SHIPS.forEach((k) => {
            const c = el('button', 'cgp-chip' + (k === ship ? ' on' : ''), CARGO_CS[k]);
            c.type = 'button';
            c.dataset.k = k;
            c.setAttribute('aria-pressed', String(k === ship));
            c.title = units[k] > 0 ? 'Nosnost 1 lodi ' + fmt(units[k]) : 'Nosnost neznám: otevři jednou stránku Flotila';
            c.addEventListener('click', () => {
              ship = k;
              try { localStorage.setItem(TDL_SHIP_KEY, k); } catch (e) { /* jen pro toto okno */ }
              draw();
              box.querySelector('.cgp-tdl .cgp-chip[data-k="' + k + '"]')?.focus();
            });
            chips.append(c);
          });
          if (!(units[ship] > 0)) chips.append(el('span', 'cgp-soon', 'Nosnost lodí neznám (otevři Flotilu): lodě vybere hra.'));
          kids.push(chips);
          const slot = kids.length; // sem přijde „Poslat vše“ z otevřené planety (přednost), pod něj ostatní planety
          if (rows.length) {
            const t2 = el('table');
            const hr2 = el('tr');
            [['Planeta', 'l'], ['Pošle', ''], ['Lodě', ''], ['', '']].forEach(([h, c]) => hr2.append(el('th', c, h)));
            t2.append(hr2);
            rows.forEach(({ q, take, s }) => {
              const tr = el('tr');
              const n = el('td', 'l', q.label);
              if (s) n.append(el('span', 'cgp-tdl-tag', 'navrženo'));
              const a = el('a', 'cgp-btn tr', '🚚 Poslat');
              a.href = transportHref(q.id, p.coord, take, ship, shipN(take));
              a.title = 'Otevře Transport z ' + q.label + ' na ' + p.label + ': ' + resText(take) + (shipN(take) ? ', ' + vt(take) : '') + '. Odešleš sám.';
              const bt = el('td');
              bt.append(a);
              tr.append(n, el('td', '', resText(take)), shipCell(take, q.id), bt);
              t2.append(tr);
            });
            kids.push(t2);
          }
          if (sumRes(hp.left) >= 1) kids.push(el('div', 'cgp-g warn', 'Ostatní planety (bez jejich plánu) nemají dost: chybí ještě ' + resText(hp.left) + '. Počkej na produkci, nebo pošli i suroviny z jejich plánu („Poslat vše“).'));
          // Poslat vše z jedné planety: vše, co chybí, i za cenu jejího plánu
          const allBox = el('div', 'cgp-tdl-all');
          const sel = el('select', 'cgp-notes-q');
          sel.setAttribute('aria-label', 'Poslat vše, co chybí, z planety');
          const act = activePlanet().id;
          const pre = others.some((q) => q.id === act) ? act : (hp.picks[0] ? hp.picks[0].id : (others[0] ? others[0].id : ''));
          others.forEach((q) => { const o = el('option', '', q.label); o.value = q.id; o.selected = q.id === pre; sel.append(o); });
          const go = el('a', 'cgp-btn tr', '🚚 Poslat vše');
          const info = el('span', 'cgp-mut');
          const upd = () => {
            const q = st[sel.value];
            if (!q) return;
            const take = Object.fromEntries(RES.map((k) => [k, Math.min(p.miss[k], q.stock[k])]));
            go.href = transportHref(q.id, p.coord, take, ship, shipN(take));
            go.title = 'Otevře Transport z ' + q.label + ': ' + resText(take) + (shipN(take) ? ', ' + vt(take) : '') + '. Odešleš sám.';
            const own = RES.some((k) => take[k] > q.avail[k]);
            const h = have(q.id);
            info.textContent = resText(take) + ' · ' + vt(take) + (shipN(take) && h >= 0 && h < shipN(take) ? ' (máš ' + fmt(h) + ')' : '') + (own ? ' · sáhne i na suroviny pro plán ' + q.label : '');
          };
          sel.addEventListener('change', upd);
          allBox.append(el('b', '', 'Poslat vše, co chybí, z'), sel, go, info);
          kids.splice(slot, 0, allBox, el('div', 'cgp-tdl-lab', 'Nebo z jiné planety · planety si nechají suroviny na svůj plán'));
          upd();
        } else if (p.items.length && p.stock) {
          kids.push(el('div', 'cgp-g ok', 'Suroviny stačí' + (RES.some((k) => p.inc[k] > 0) ? ' (s tím, co letí)' : '') + '. U staveb s „máš dost“ klikni na 🏗 Postavit.'));
        }
        kids.push(el('div', 'cgp-mut cgp-wnote', 'Tlačítka jen otevřou formulář hry. Transport i stavbu potvrdíš ve hře ty (pravidlo 7).'));
        box.replaceChildren(...kids);
      };
      draw();
    });
  }

  // horní přehled: všechny planety s plánem
  function openPlanOverview() {
    planModal('Plán planet', (box, close) => {
      const st = planState();
      const list = Object.values(st).filter((p) => p.items.length);
      const plan = loadPlan();
      const lost = plan.items.filter((x) => !st[x.p]).length;
      const kids = [modalHead('📋 Plán planet', close)];
      if (!list.length) kids.push(el('div', 'cgp-mut', 'Plán je prázdný. Stavbu přidáš tlačítkem „➕ Do plánu“ v detailu budovy, výzkumu, lodi nebo obrany.'));
      else {
        const t = el('table');
        const hr = el('tr');
        [['Planeta', 'l'], ['Stavby', ''], ['Chybí', ''], ['Stav', '']].forEach(([h, c]) => hr.append(el('th', c, h)));
        t.append(hr);
        list.forEach((p) => {
          const tr = el('tr', 'cgp-tdl-row');
          const name = el('td', 'l');
          const b = el('button', 'cgp-btn', p.label);
          b.type = 'button';
          b.title = 'Otevřít plán planety ' + p.label;
          b.addEventListener('click', () => openPlanetPlan(p.id));
          name.append(b);
          tr.addEventListener('click', (e) => { if (e.target === tr || e.target.tagName === 'TD') openPlanetPlan(p.id); });
          tr.append(name, el('td', '', String(p.items.length)), el('td', '', p.stock ? resText(p.miss) : '?'),
            el('td', p.state === 'ok' ? 'cgp-ok' : p.state === 'wait' ? 'cgp-soon' : p.state === 'need' ? 'cgp-full' : 'cgp-mut', PLAN_STATE[p.state]));
          t.append(tr);
        });
        kids.push(t);
      }
      if (lost) kids.push(el('div', 'cgp-mut', lost + '× stavba bez známé planety (uložená starší verzí): v okně ji nevidíš.'));
      box.replaceChildren(...kids);
      box.querySelector('tr.cgp-tdl-row .cgp-btn')?.focus();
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

  // Hra přepíná záložky Oznámení (Boj, Expedice, Sběr) a stránky bez nového načtení stránky (21. 11. 2026),
  // proto seznam zpráv hlídáme a nové zprávy dočteme. Jen čtení stránky, nic se neodesílá.
  function importStats() {
    scanStats();
    let tm = 0;
    const hasItem = (n) => n.nodeType === 1 && (n.matches('.notification-item') || !!n.querySelector('.notification-item'));
    new MutationObserver((muts) => {
      if (!muts.some((m) => [...m.addedNodes].some(hasItem))) return;
      clearTimeout(tm);
      tm = setTimeout(() => run(scanStats), 300);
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
      const type = it.querySelector('[data-report-type]')?.getAttribute('data-report-type') || (it.querySelector('i.bi-recycle') ? 'harvest' : '')
        || (it.querySelector('i.bi-compass') && /^\s*Expedi/i.test(it.querySelector('.flex-1 span')?.textContent || '') ? 'expedition' : ''); // „nenašla nic“ nemá data-report-type
      let kind = '';
      let v = null;
      if (type === 'expedition') {
        kind = 'e';
        v = parseExpedition(it.querySelector('.flex-1 span')?.textContent, (it.querySelector('.whitespace-pre-line') || it).innerText);
      } else if (type === 'combat') {
        const sides = it.querySelector('.combat-report .grid.grid-cols-2')?.children || [];
        const att = sides[0]?.textContent || '';
        if (!own.some((c) => att.includes('[' + c + ']'))) { st.ids[id] = day; n++; return; } // obrana nebo cizí boj: nepočítat
        const loot = [...it.querySelectorAll('.combat-report span')].find((s) => /^Kořist/i.test(s.textContent.trim()))?.closest('.p-3');
        const val = (k) => parseNum(loot?.querySelector('.resource-icon.' + k)?.nextElementSibling?.getAttribute('data-tooltip') || '') || 0;
        kind = 'r';
        v = { metal: val('metal'), crystal: val('crystal'), deuterium: val('deuterium'), loss: parseNum(sides[0]?.querySelector('.text-lg[data-tooltip]')?.getAttribute('data-tooltip') || '') || 0 };
      } else if (type === 'harvest') {
        v = parseHarvest(it.innerText);
        if (v) kind = 'h';
      } else if (type === 'asteroid') {
        v = parseAsteroid(it.textContent);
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

  // Flotila: po úspěšném odeslání (hra ukáže #send-success a pak obnoví stránku) zapíše spotřebu deuteria
  function recordFuel() {
    if (typeof window.sendFleet !== 'function') return;
    const orig = window.sendFleet;
    window.sendFleet = async function () {
      let fuel = 0;
      try { fuel = parseNum(document.getElementById('info-fuel')?.textContent || '') || 0; } catch (e) { /* nic */ }
      const out = await orig.apply(this, arguments);
      try {
        const ok = document.getElementById('send-success');
        if (fuel > 0 && ok && !ok.classList.contains('hidden')) {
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

  // Karta pod levým menu: dnešní souhrn, klik otevře kalendář
  function statsCard() {
    const nav = document.querySelector('a[href$="/' + UNI + '/buildings"]')?.closest('nav');
    if (!nav || document.getElementById('cgp-stc')) return;
    const card = el('button', 'cgp-stc');
    card.id = 'cgp-stc';
    card.type = 'button';
    let prev = null; // hodnoty z minulého vykreslení: změněné číslo dojede na novou hodnotu a buňka krátce blikne
    const still = () => !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const countUp = (node, from, to, f) => {
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 600);
        node.textContent = f(from + (to - from) * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const draw = () => {
      const today = statToday();
      const t = dayTotal(fixDay(loadStats().days[today]));
      const cell = (v, lab, cls) => { const s = el('span', cls || '', v); s.append(el('small', '', lab)); return s; };
      const g = el('div', 'cgp-stc-g');
      const cells = [[t.metal, short, 'kov', 'cgp-st-m'], [t.crystal, short, 'krystal', 'cgp-st-c'], [t.deuterium, short, 'deut.', 'cgp-st-d'],
        [t.dm, fmt, 'TH', 'cgp-st-dm'], [t.n, (x) => String(Math.round(x)), 'zpráv', 'cgp-soon'], [t.msu, short, 'MSU', '']];
      g.append(...cells.map(([v, f, lab, cls], i) => {
        const s = cell(f(v), lab, cls);
        if (prev && prev[i] !== v && !still()) { s.classList.add('cgp-flash'); countUp(s.firstChild, prev[i], v, f); }
        return s;
      }));
      prev = cells.map((c) => c[0]);
      card.replaceChildren(el('div', 'cgp-stc-t', '📊 ' + czDay(today)), g);
      card.title = 'Statistiky dne: expedice, nájezdy, sběr trosek, těžba asteroidů, spotřeba. Klik otevře kalendář.';
      card.onclick = () => openStats(today);
    };
    nav.after(card);
    draw();
    document.addEventListener('cgp-stats', draw);
    setInterval(draw, 60000); // jen překreslení z uložených dat, žádný dotaz na server
  }

  const EXP_O = [['res', 'Suroviny', '#79c0ff'], ['ships', 'Lodě', '#3fb950'], ['nothing', 'Nic', '#484f58'], ['dm', 'Temná hmota', '#bc8cff'], ['tech', 'Výzkum', '#e3b341'], ['other', 'Jiné', '#f85149']];

  function openStats(day0) {
    planModal('Statistiky', (box, close) => {
      box.parentElement?.classList.add('cgp-stm', 'cgp-st-first'); // širší a větší okno (přání hráče 21. 11. 2026)
      setTimeout(() => box.parentElement?.classList.remove('cgp-st-first'), 700); // sloupce vyrostou jen při otevření, ne při každém kliknutí
      let sel = day0;
      let mode = 'd';
      let month = day0.slice(0, 7);
      const draw = () => {
        const st = loadStats();
        const known = Object.keys(st.days).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
        const [y, mo] = month.split('-').map(Number);
        const nDays = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        const mDays = Array.from({ length: nDays }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'));
        const list = mode === 'd' ? [sel] : mode === 'w' ? Array.from({ length: 7 }, (_, i) => shiftDay(sel, i - 6)) : mode === 'm' ? mDays : known;
        const inSet = new Set(list);
        const sum = sumDays(list.map((d) => fixDay(st.days[d])));
        const tot = dayTotal(sum);
        const kids = [modalHead('📊 Statistiky · ' + MES_NOM[mo - 1] + ' ' + y, close)];
        // období a měsíc
        const bar = el('div', 'cgp-st-bar');
        [['d', 'Den'], ['w', 'Týden'], ['m', 'Měsíc'], ['a', 'Vše']].forEach(([k, t]) => {
          const c = el('button', 'cgp-chip' + (mode === k ? ' on' : ''), t);
          c.type = 'button';
          c.setAttribute('aria-pressed', String(mode === k));
          c.addEventListener('click', () => { mode = k; draw(); box.querySelector('.cgp-st-bar .cgp-chip.on')?.focus(); });
          bar.append(c);
        });
        const nav = (dir, t) => {
          const b = el('button', 'cgp-chip', t);
          b.type = 'button';
          b.setAttribute('aria-label', dir < 0 ? 'Předchozí měsíc' : 'Další měsíc');
          b.addEventListener('click', () => {
            const d = new Date(Date.UTC(y, mo - 1 + dir, 1));
            month = d.toISOString().slice(0, 7);
            if (mode !== 'a') { mode = 'm'; sel = month + '-01'; }
            draw();
          });
          return b;
        };
        bar.append(nav(-1, '‹'), el('b', '', MES_NOM[mo - 1] + ' ' + y), nav(1, '›'));
        const label = mode === 'd' ? czDay(sel) : mode === 'w' ? czDay(list[0]) + ' – ' + czDay(sel) : mode === 'm' ? MES_NOM[mo - 1] + ' ' + y : known.length ? 'od ' + czDay(known[0]) : 'vše';
        bar.append(el('span', 'cgp-mut', label));
        kids.push(bar);
        // sloupce dnů měsíce: výška = MSU dne
        const vals = mDays.map((d) => (st.days[d] ? dayTotal(fixDay(st.days[d])).msu : 0));
        const max = Math.max(1, ...vals);
        const bars = el('div', 'cgp-st-bars');
        const days = el('div', 'cgp-st-days');
        bars.style.gridTemplateColumns = days.style.gridTemplateColumns = 'repeat(' + nDays + ',1fr)';
        mDays.forEach((d, i) => {
          const b = el('button', (vals[i] > 0 ? '' : 'none') + (d === sel && mode === 'd' ? ' sel' : inSet.has(d) && mode !== 'd' ? ' in' : ''));
          b.type = 'button';
          b.style.height = Math.max(4, Math.round(vals[i] / max * 80)) + 'px';
          b.title = czDay(d) + (st.days[d] ? ': ' + short(vals[i]) + ' MSU' : ': žádná data');
          b.setAttribute('aria-label', b.title);
          b.addEventListener('click', () => { sel = d; mode = 'd'; draw(); box.querySelector('.cgp-st-bars button.sel')?.focus(); });
          bars.append(b);
          days.append(el('span', '', (i + 1) % 5 === 0 || i === 0 ? String(i + 1) : ''));
        });
        kids.push(bars, days);
        if (!tot.n && !sum.f.n) {
          kids.push(el('div', 'cgp-mut', 'Za toto období zatím nemám data. Otevři Oznámení → Expedice, Boj, Sběr a Asteroid (i další stránky): doplněk si zprávy uloží sám. Ukládá jen zprávy z posledních ' + ST_KEEP + ' dní.'));
        } else {
          const two = el('div', 'cgp-st-two');
          // koláč výsledků expedic
          const left = el('div');
          const en = sum.e.n;
          let acc = 0;
          const stops = EXP_O.filter(([k]) => sum.e.o[k]).map(([k, , c]) => { const a = acc; acc += sum.e.o[k] / en * 100; return c + ' ' + a.toFixed(2) + '% ' + acc.toFixed(2) + '%'; });
          const donut = el('div', 'cgp-st-donut');
          donut.style.background = en ? 'conic-gradient(' + stops.join(',') + ')' : 'var(--c-dark-600,#21262d)';
          const mid = el('b', '', String(en));
          mid.append(el('br'), el('small', 'cgp-mut', 'expedic'));
          donut.append(mid);
          const leg = el('div', 'cgp-st-leg');
          EXP_O.forEach(([k, t, c]) => {
            if (!sum.e.o[k]) return;
            const sw = el('span', 'cgp-st-sw');
            sw.style.background = c;
            leg.append(sw, el('span', '', t), el('b', '', String(sum.e.o[k])), el('span', 'cgp-mut', Math.round(sum.e.o[k] / en * 100) + ' %'));
          });
          left.append(donut, leg);
          // tabulka
          const right = el('div');
          const t = el('table');
          const hr = el('tr');
          [['', 'l'], ['Zpráv', ''], ['Kov', ''], ['Krystal', ''], ['Deut.', ''], ['MSU', '']].forEach(([h, c]) => hr.append(el('th', c, h)));
          t.append(hr);
          const row = (name, n, r, m, cls) => {
            const tr = el('tr', cls || '');
            tr.append(el('td', 'l', name), el('td', '', n), ...RES.map((k) => el('td', r[k] < 0 ? 'cgp-full' : '', r[k] ? short(r[k]) : '—')), el('td', m < 0 ? 'cgp-full' : '', m ? short(m) : '—'));
            t.append(tr);
          };
          const part = (s) => ({ metal: s.metal, crystal: s.crystal, deuterium: s.deuterium });
          row('Expedice', String(sum.e.n), part(sum.e), msu(part(sum.e)));
          row('Nájezdy', String(sum.r.n), part(sum.r), msu(part(sum.r)));
          row('Sběr trosek', String(sum.h.n), part(sum.h), msu(part(sum.h)));
          row('Těžba asteroidů', String(sum.a.n), part(sum.a), msu(part(sum.a)));
          row('Spotřeba', sum.f.n ? sum.f.n + '×' : '—', { metal: 0, crystal: 0, deuterium: -sum.f.deuterium }, -msu({ deuterium: sum.f.deuterium }));
          row('Ztráty lodí', '—', { metal: 0, crystal: 0, deuterium: 0 }, -sum.r.loss);
          row('Celkem', String(tot.n), tot, tot.msu, 'cgp-st-tot');
          right.append(t);
          if (sum.e.sv > 0 || sum.e.dm > 0) {
            right.append(el('div', 'cgp-tdl-lab', 'Nalezeno na expedicích' + (sum.e.sv > 0 ? ' · lodě v hodnotě ' + short(sum.e.sv) : '')));
            const g = el('div', 'cgp-st-ships');
            Object.entries(sum.e.ships).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => { const s = el('span', '', k); s.append(el('b', '', fmt(n))); g.append(s); });
            if (sum.e.dm > 0) { const s = el('span', 'cgp-st-dm', 'Temná hmota'); s.append(el('b', '', fmt(sum.e.dm))); g.append(s); }
            right.append(g);
          }
          two.append(left, right);
          kids.push(two);
        }
        kids.push(el('div', 'cgp-mut cgp-wnote', 'Zprávy se uloží, když otevřeš Oznámení (Expedice, Boj, Sběr, Asteroid). Spotřebu zapíšu při odeslání flotily z tohoto prohlížeče. MSU podle kurzu ' + ratioText() + '. Ztráty = hodnota tvých zničených lodí v nájezdech.'));
        box.replaceChildren(...kids);
      };
      draw();
    });
  }

  // ---------- P3: Galaxie – poznámky k hráčům ----------

  const NOTE_KEY = 'cgplus:notes:' + UNI;
  const TAGS = { '': 'bez štítku', farma: 'farma', pozor: 'pozor', sledovat: 'sledovat' };
  const loadNotes = () => {
    try {
      const o = JSON.parse(localStorage.getItem(NOTE_KEY) || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  };
  const saveNotes = (o) => { try { localStorage.setItem(NOTE_KEY, JSON.stringify(o)); } catch (e) { alert('Poznámku se nepodařilo uložit.'); } };

  let redrawNotes = () => {};

  function galaxy() {
    const body = document.getElementById('galaxy-table-body');
    if (!body) return;
    const decorate = redrawNotes = () => {
      const notes = loadNotes();
      body.querySelectorAll('.galaxy-pos-row').forEach((row) => {
        const btn = row.querySelector('button[onclick^="scanPlayer("]');
        const m = btn && btn.getAttribute('onclick').match(/^scanPlayer\((\d+),/);
        const old = row.querySelector('.cgp-note');
        if (!m) { if (old) old.remove(); return; }
        const id = m[1];
        if (old && old.dataset.id === id && old.dataset.v === JSON.stringify(notes[id] || null)) return;
        if (old) old.remove();
        btn.after(noteButton(id, btn.textContent.trim(), notes[id]));
      });
    };
    if (isOn('notes')) {
      decorate();
      new MutationObserver(decorate).observe(body, { childList: true, subtree: true });
      // N5: tlačítko se seznamem všech poznámek nad tabulkou galaxie
      const listBtn = el('button', 'cgp-btn cgp-notes-btn');
      listBtn.type = 'button';
      const count = () => { listBtn.textContent = '📝 Moje poznámky (' + Object.keys(loadNotes()).length + ')'; };
      count();
      listBtn.addEventListener('click', () => openNotesList(count));
      body.parentElement.before(listBtn);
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
  function openNotesList(onChange) {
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
    [['*', 'všechny štítky'], ...Object.entries(TAGS)].forEach(([v, t]) => { const o = el('option', '', t); o.value = v; tag.append(o); });
    const list = el('div', 'cgp-notes-list');
    const prev = document.activeElement;
    const close = () => { wrap.remove(); prev && prev.focus && prev.focus(); };
    const draw = () => {
      const notes = loadNotes();
      const needle = q.value.trim().toLowerCase();
      const rows = Object.entries(notes)
        .filter(([, n]) => n && typeof n === 'object')
        .filter(([, n]) => tag.value === '*' || (n.tag || '') === tag.value)
        .filter(([id, n]) => !needle || [n.n, n.text, id].some((x) => String(x || '').toLowerCase().includes(needle)))
        .sort((a, b) => String(a[1].n || a[0]).localeCompare(String(b[1].n || b[0]), 'cs'));
      list.replaceChildren(...(rows.length ? rows.map(([id, n]) => {
        const r = el('div', 'cgp-notes-row');
        const head = el('div');
        head.append(el('b', '', n.n || 'Hráč #' + id));
        if (n.tag && TAGS[n.tag]) head.append(el('span', 'cgp-pill cgp-' + n.tag, TAGS[n.tag]));
        const del = el('button', 'cgp-btn', 'Smazat');
        del.type = 'button';
        del.setAttribute('aria-label', 'Smazat poznámku ' + (n.n || id));
        del.addEventListener('click', () => {
          if (!confirm('Smazat poznámku k hráči ' + (n.n || id) + '?')) return;
          const all = loadNotes(); delete all[id]; saveNotes(all); draw(); redrawNotes(); onChange();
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

  function noteButton(id, name, note) {
    const b = el('button', 'cgp-note' + (note ? ' has' : ''));
    b.type = 'button';
    b.dataset.id = id;
    b.dataset.v = JSON.stringify(note || null);
    b.setAttribute('aria-label', 'Poznámka k hráči ' + name);
    b.title = note && note.text ? note.text : 'Přidat poznámku';
    b.append(el('span', '', '📝'));
    if (note && TAGS[note.tag] && note.tag) b.append(el('span', 'cgp-pill cgp-' + note.tag, TAGS[note.tag]));
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); openNote(b, id, name); });
    return b;
  }

  function openNote(anchor, id, name) {
    document.querySelector('.cgp-pop')?.remove();
    const notes = loadNotes();
    const cur = notes[id] || { text: '', tag: '' };
    const pop = el('div', 'cgp-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Poznámka k hráči ' + name);
    const sel = el('select');
    for (const [v, t] of Object.entries(TAGS)) { const o = el('option', '', t); o.value = v; o.selected = v === cur.tag; sel.append(o); }
    const ta = el('textarea');
    ta.maxLength = 300;
    ta.value = typeof cur.text === 'string' ? cur.text : '';
    ta.placeholder = 'Poznámka (jen v tomto prohlížeči)';
    const save = el('button', 'pri', 'Uložit');
    const del = el('button', '', 'Smazat');
    const close = () => { pop.remove(); anchor.isConnected && anchor.focus(); };
    save.type = del.type = 'button';
    save.addEventListener('click', () => {
      const n = loadNotes();
      const text = ta.value.trim().slice(0, 300);
      if (text || sel.value) n[id] = { text, tag: TAGS[sel.value] ? sel.value : '', n: String(name).slice(0, 40) }; else delete n[id];
      saveNotes(n);
      pop.remove();
      redrawNotes();
      document.querySelector('.cgp-note[data-id="' + id + '"]')?.focus();
    });
    del.addEventListener('click', () => {
      const n = loadNotes(); delete n[id]; saveNotes(n); pop.remove();
      redrawNotes();
      document.querySelector('.cgp-note[data-id="' + id + '"]')?.focus();
    });
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save.click(); }
    });
    const act = el('div', 'act');
    act.append(del, save);
    pop.append(modalHead('📝 ' + name, close), ta, sel, act);
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.top = window.scrollY + r.bottom + 4 + 'px';
    pop.style.left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + 'px';
    ta.focus();
    setTimeout(() => document.addEventListener('click', function off(e) {
      if (!pop.isConnected) return document.removeEventListener('click', off);
      if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('click', off); }
    }), 0);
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
      lootHref: lc ? lc.getAttribute('href') : '',
      simHref: d.querySelector('a[href*="combat-simulator"]')?.getAttribute('href') || '',
      spyBtn: d.querySelector('button[onclick^="notifSendSpy("]'),
      delBtn: d.querySelector('button[data-tooltip="Smazat"]'),
      age: (d.querySelector('.col-age')?.textContent || '').trim(),
      ageDate,
      pir: !!d.querySelector('.col-player [data-tooltip="Pirátská planeta"]'),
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
    const W = isOn('waves');
    const openW = new Set(); // rozbalené vlny (souřadnice)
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

    const draw = () => {
      // „jen bez obrany“ pustí jen jistou nulu; neznámá flotila/obrana (NaN) se schová
      let list = data.filter((r) => !(flt.noDef && !(r.fleet === 0 && r.def === 0)) && !(flt.fresh && !(ageMinutes(r) <= 60)));
      list = list.slice().sort((a, b) => (isNaN(b.loot) ? -1 : b.loot) - (isNaN(a.loot) ? -1 : a.loot));
      const total = list.reduce((s, r) => s + (r.loot > 0 ? r.loot : 0), 0);

      const bar = el('div', 'cgp-spy-bar');
      const n = list.length;
      const sum = el('span', '', n + (n === 1 ? ' zpráva' : n >= 2 && n <= 4 ? ' zprávy' : ' zpráv') + ' · kořist celkem ');
      sum.append(el('b', 'cgp-soon', short(total)));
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
      bar.append(sum, chips);

      const wrap = el('div', 'cgp-spy-tw');
      const t = el('table', 'cgp-spy-t');
      const hr = el('tr');
      const sNow = srvNow();
      [...(W ? [['', 'l']] : []), ['Stáří', 'l'], ...(W ? [['Pirát zmizí', 'l']] : []), ['Hráč', 'l'], ['Souřadnice', 'l'], ['Kořist ▼', 's'], ['Trosky', ''], ['Flotila', ''], ['Obrana', ''], ['VN lodí', ''], ['Akce', '']]
        .forEach(([h, c]) => hr.append(el('th', c, h)));
      t.append(hr);
      list.forEach((r, i) => {
        const tr = el('tr', i === 0 && r.loot > 0 ? 'top' : '');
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
          b.addEventListener('click', (e) => { e.stopPropagation(); gb.click(); if (after) after(); });
          act.append(b);
          return b;
        };
        link(r.lootHref, 'cgp-a-loot', '📦', 'Kořist: otevře Flotilu s nákladními loďmi (odešleš sám)');
        const simL = link(r.simHref, 'cgp-a-y cgp-sim-l', '⚔', 'Simulovat: bojový simulátor hry');
        if (simL) simL.dataset.c = coordKey(r.coords);
        // po Špeh rozsvítíme 🗑 a dáme na něj fokus; smazat musí hráč sám (automatické smazání = makro, pravidlo 7)
        gameBtn(r.spyBtn, 'cgp-a-y', '👁', 'Špehovat: pošle sondy jako tlačítko ve zprávě', () => { r.spied = true; draw(); box.querySelector('.cgp-del[data-c="' + r.coords + '"]')?.focus(); });
        const delB = gameBtn(r.delBtn, 'cgp-a-loot cgp-del' + (r.spied ? ' cgp-hl' : ''), '🗑', r.spied ? 'Sonda letí: tuhle starou zprávu můžeš smazat' : 'Smazat zprávu (jako koš ve zprávě hry)');
        if (delB) delB.dataset.c = r.coords;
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
    setInterval(flyBadges, 15000); // jen přepočet z lišty na stránce
    draw();
    // zpráva smazaná dole (koš hry) nebo přes 🗑 nahoře zmizí z obou míst; jen zobrazení, nic se neodesílá
    new MutationObserver(() => {
      if (!data.some((r) => !r.d.isConnected)) return;
      for (let i = data.length - 1; i >= 0; i--) if (!data[i].d.isConnected) data.splice(i, 1);
      if (data.length) draw(); else box.remove();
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
  const saveObj = (k, o) => { try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) { /* plné úložiště: nic */ } };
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
  const spyRec = (r) => ({ pir: r.pir, pa: r.pa, pAt: r.pAt, king: r.king });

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
  // Piráti: kdo je Drobný (t) – data-tiny u řádku
  function savePirateTiers() {
    const db = loadObj(PIRT_KEY);
    const now = Date.now();
    document.querySelectorAll('.pirate-row').forEach((r) => {
      const c = coordKey(r.querySelector('a[href*="galaxy?galaxy="]')?.textContent || '');
      if (c && (r.dataset.tiny === '1' || r.dataset.tiny === '0')) db[c] = { tiny: r.dataset.tiny === '1', t: now };
    });
    Object.keys(db).forEach((k) => { if (!db[k] || !(now - db[k].t < 6 * 3600000)) delete db[k]; }); // pirát žije nejvýš pár hodin
    saveObj(PIRT_KEY, db);
  }
  // Kdy pirát na `c` zmizí: { tiers, from, to, per } (ms ve stejném měřítku jako srvMs) nebo null
  function pirateInfo(c, spy) {
    if (!spy || !spy.pir || typeof spy.pa !== 'number' || !(spy.pa >= 0) || typeof spy.pAt !== 'number' || isNaN(spy.pAt)) return null;
    const life = pirLife();
    const pt = loadObj(PIRT_KEY)[c];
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
    if (isNaN(now)) return hms(p.from) + '–' + hms(p.to);
    const a = (p.from - now) / 3600000, b = (p.to - now) / 3600000;
    if (b <= 0) return 'asi už zmizel';
    return (a > 0 ? 'za ' + fmtDur(a) + '–' : 'teď až za ') + fmtDur(b);
  };
  const pirCls = (p, now) => (p.to <= now ? 'cgp-full' : p.from <= now + 15 * 60000 ? 'cgp-soon' : '');
  const pirTip = (p, age) => 'Věk piráta při načtení stránky ' + fmtDur(age / 60) + '. ' + pirLabel(p) + '. Odlet (čas hry): ' + p.per.join(' · ') + '. Životnost úrovní: Wiki → Piráti.' +
    (p.tiers.length > 1 && p.tiers[0] !== 'kral' ? ' Drobného (t) pozná doplněk, když otevřeš stránku Piráti.' : '');

  // Impérium: počty MT / VT / PF na každé planetě (řádky s ikonou lodi, 1. sloupec je součet)
  function saveShipsFromEmpire(rows, vals) {
    const ids = [...document.querySelectorAll('.empire-col .empire-planet-name a[href*="planet="]')].map(planetIdOf);
    if (!ids.length || ids.some((x) => !x)) return;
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
    if (pl.id && cards) {
      const all = loadObj(SHIPS_KEY);
      all[pl.id] = { t: Date.now(), n };
      saveObj(SHIPS_KEY, all);
    }
  }

  // Zprávy → Špionáž: poslední špionáž každého cíle (pro Flotilu)
  function saveSpy(list) {
    const db = loadObj(SPYDB_KEY);
    list.forEach((r) => {
      const c = coordKey(r.coords);
      const t = srvMs(r.ageDate);
      if (!c || !(r.res >= 0) || !(r.rate > 0) || isNaN(t)) return;
      if (db[c] && srvMs(db[c].t) > t) return; // novější už máme (stejnou zprávu přepíšeme, ať má i nová pole)
      db[c] = { t: r.ageDate, res: r.res, rate: r.rate, fleet: r.fleet, def: r.def, pir: r.pir, pa: r.pa >= 0 ? r.pa : null, pAt: r.pAt >= 0 ? r.pAt : null, king: r.king, deb: r.debris > 0 ? r.debris : 0 };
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
    const sw = c ? sentWaves(c, units) : [];
    const waves = lootWaves(r.res, r.rate, { small_cargo: units.small_cargo, large_cargo: units.large_cargo, pathfinder: units.pathfinder }, 10, sw.map((w) => w.cap), SHIP_EXTRA);
    if (!waves.length || !c) {
      box.append(el('span', 'cgp-soon', 'Ve zprávě chybí suroviny nebo míra kořisti.'));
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
        const td = el('td', 'l cgp-mut cgp-wr', (s.back ? 'dopadla, veze ' : 'letí ' + shipsText(s.ships, s.names) + ', unese ') + capText(s));
        td.colSpan = 3;
        if (s.cap === null) td.title = 'Nosnost některé lodi neznám: otevři jednou stránku Flotila.';
        if (w.over >= 1) td.append(el('span', 'cgp-soon', ' · neunese ' + short(w.over) + ' → zůstane dalším vlnám'));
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
    if (pi) bar.append(el('span', pirCls(pi, sNow) || 'cgp-mut', 'Pirát ' + pirLabel(pi) + ': ' + leftText(pi, sNow) + ' (' + hms(pi.from) + '–' + hms(pi.to) + ')'));
    box.append(bar, t, el('div', 'cgp-mut cgp-wnote', 'Každá vlna vezme ' + pct(r.rate) + ' z toho, co na cíli zůstalo, nejvýš kolik unese. Vlny ✓ už letí: počítám s nosností jejich lodí. Platí pro cíl bez obrany a flotily. Produkci cíle mezi vlnami nepočítá.'));
    return box;
  }

  // Řádek lišty událostí: kam letí, kdy dopadne, jaké lodě
  const readFleetRow = (r) => {
    const links = [...r.querySelectorAll('a')].map((a) => coordKey(a.textContent)).filter(Boolean);
    const tm = r.querySelector('.global-fleet-timer[data-target]');
    if (links.length < 2 || !tm) return null;
    const at = Date.parse(tm.getAttribute('data-target'));
    if (isNaN(at)) return null;
    const ic = r.querySelector('i[data-tooltip]');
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
      const v = parseNum(sp[sp.length - 1]?.textContent || '') || 0;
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
      back: !!r.querySelector('img[src*="fleet-movement/left"]'),
      atk: !!r.querySelector('.bi-crosshair'),
      mission: (ic ? ic.getAttribute('data-tooltip') || '' : '') + (hasAcs(r.querySelector('.grid')?.textContent, [...r.querySelectorAll('[onclick*="createAcsUnion"]')].map((b) => b.textContent)) ? ' ACS' : ''),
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
    if (c) [...document.querySelectorAll('#fleet-bar .fleet-row')].map(readFleetRow).filter((f) => f && f.atk && f.to === c).forEach((f) => { const id = f.id || f.at; all.add(id); if (!f.back) go.add(id); });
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
    draw();
    setInterval(draw, 15000); // jen přepočet z lišty na stránce
  }

  // Útoky z lišty flotil na cíl `c` (letící i vracející se)
  // Lišta ukazuje letící flotilu dvakrát (cesta tam i zpět, stejné data-fleet-id): každou flotilu bereme jednou,
  // letící podle cesty tam; „back“ zůstane jen u flotil, které už dopadly a vracejí se.
  const fleetToTarget = (c) => {
    const m = new Map();
    [...document.querySelectorAll('#fleet-bar .fleet-row')].map(readFleetRow).filter((f) => f && f.atk && f.to === c).forEach((f, i) => {
      const k = f.id || 'row' + i;
      const o = m.get(k);
      if (!o || (o.back && !f.back)) m.set(k, f);
    });
    return [...m.values()];
  };
  // Každý útok je vlastní vlna (vlastní boj), i když dopadne 1 s po předchozím; spojí se jen opravdový svaz ACS (do 60 s).
  // Pozor: „ACS“ u každého útoku je jen tlačítko „Vytvořit svaz“ (hasAcs ho vynechá). Útoky 17:05:17, 17:05:22 a 17:06:03
  // na jednom cíli (21. 11. 2026) byly podle bojových zpráv tři boje, každý s vlastní kořistí; hráč potvrdil tři samostatné
  // útoky s dopadem 13m15s / 13m18s / 13m19s (ničivý + dva sběrné).
  // shortcut: opravdový svaz poznáme jen podle textu ACS mimo tlačítko; ověřit, až hráč pošle skutečný svaz.
  const sameWave = (a, b) => /ACS/.test(a.mission) && /ACS/.test(b.mission) && Math.abs(a.at - b.at) <= 60000;
  const waveCount = (list) => {
    let n = 0;
    let prev = null;
    [...list].sort((a, b) => a.at - b.at).forEach((f) => { if (!prev || !sameWave(prev, f)) n++; prev = f; });
    return n;
  };
  // Vlny na cíl `c`: nejdřív dopadlé (vracejí se), pak letící podle dopadu; ACS do 60 s = jedna vlna.
  // cap = kolik vlna vezme nejvýš: u vracející se flotily skutečný náklad, jinak nosnost lodí (null = neznám).
  const sentWaves = (c, units) => {
    const all = fleetToTarget(c);
    const out = [];
    const group = (list, back) => {
      let prev = null;
      list.sort((a, b) => a.at - b.at).forEach((f) => {
        if (!prev || !sameWave(prev, f)) out.push({ back, at: f.at, cap: 0, ids: [], ships: {}, names: {} });
        prev = f;
        const w = out[out.length - 1];
        const cap = back && f.cargo > 0 ? f.cargo : fleetCap(f.shipN, units);
        w.cap = w.cap === null || cap === null ? null : w.cap + cap;
        w.ids.push(f.id);
        for (const [k, n] of Object.entries(f.shipN)) { w.ships[k] = (w.ships[k] || 0) + n; w.names[k] = f.shipName[k]; }
      });
    };
    group(all.filter((f) => f.back), true);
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
      const rows = [...document.querySelectorAll('#fleet-bar .fleet-row')].map(readFleetRow).filter((f) => f && f.to === c);
      const out = rows.filter((f) => !f.back).sort((a, b) => a.at - b.at);
      const landed = fleetToTarget(c).filter((f) => f.back);
      const backAtk = landed.length;
      const spy = loadObj(SPYDB_KEY)[c];
      const spyOk = !!spy && spy.res >= 0 && spy.rate > 0 && !isNaN(srvMs(spy.t));
      const units = loadObj(UNITS_KEY);
      const sw = sentWaves(c, units);
      const plan = spyOk ? lootWaves(spy.res, spy.rate, {}, sw.length, sw.map((w) => w.cap)) : [];
      const atkM = /attack|acs/i.test(mission);
      if (!out.length && !spyOk && !backAtk && !atkM) { box.replaceChildren(); return; } // vlastní planeta apod.: nic neukazovat
      const pi = pirateInfo(c, spy);

      const head = el('div', 'cgp-tgt-h');
      head.append(el('b', '', out.length ? 'Na [' + c + '] už letí (' + out.length + ')' : 'Na [' + c + '] teď nic neletí'));
      const sNow = srvNow();
      head.append(spyOk
        ? el('span', 'cgp-mut', 'špionáž ' + (isNaN(sNow) ? '' : 'před ' + fmtDur(Math.max(0, sNow - srvMs(spy.t)) / 3600000) + ' · ') + short(spy.res) + ' · kořist ' + pct(spy.rate))
        : el('span', 'cgp-mut', 'Špionáž cíle neznám: pošli sondu a otevři Oznámení → Špionáž.'));
      const kids = [head];
      if (pi) kids.push(el('div', pirCls(pi, sNow) || 'cgp-mut', 'Pirát ' + pirLabel(pi) + ': ' + leftText(pi, sNow) + ' (odlet ' + hms(pi.from) + '–' + hms(pi.to) + ', čas hry)'));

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
          else if (pw && pw.over >= 1) {
            ct.className = 'cgp-soon';
            ct.title = 'Vlna ' + (wi + 1) + ' by vzala ' + short(pw.loot + pw.over) + ', lodě unesou jen ' + short(pw.loot) + '. Zbytek ' + short(pw.over) + ' zůstane dalším vlnám.';
          } else if (pw) ct.title = 'Vezme asi ' + short(pw.loot) + ' (nosnost stačí).';
          tr.append(m, el('td', 'l w', f.ships), ct, el('td', '', hms(f.at)), el('td', '', fmtLeft((f.at - nowMs) / 1000)));
          t.append(tr);
        });
        kids.push(t);
      }
      if (backAtk) kids.push(el('div', 'cgp-soon', 'Útoky, které už dopadly a vracejí se: ' + backAtk + '. Když jsou novější než špionáž, je kořist menší: pošli novou sondu.'));

      const arr = srvMs(document.getElementById('info-arrival')?.textContent || '');
      if (atkM && !isNaN(arr)) {
        const before = sw.filter((w) => w.back || w.at <= arr); // vlny, které dopadnou dřív než moje
        const my = before.length + 1;
        const me = el('div', 'cgp-tgt-me');
        const day = (ms) => Math.floor(ms / 86400000);
        const arrTxt = !isNaN(sNow) && day(arr) !== day(sNow) ? czDateTime(new Date(arr).toISOString().slice(0, 19).replace('T', ' ')) : hms(arr);
        me.append('★ Tvoje flotila dopadne ', el('b', '', arrTxt), ' → ', el('b', '', my + '. vlna'));
        if (spyOk && units.large_cargo > 0) {
          const w = lootWaves(spy.res, spy.rate, { large_cargo: units.large_cargo }, my, before.map((x) => x.cap), SHIP_EXTRA)[my - 1];
          me.append(', kořist ' + short(w.loot) + ' → potřebuješ ' + fmt(w.need.large_cargo) + ' VT.');
          const over = before.reduce((s, x, i) => s + (plan[i] ? plan[i].over : 0), 0);
          if (over >= 1) me.append(el('div', 'cgp-mut', 'Dřívější vlny neunesou ' + short(over) + ': to zůstane tobě (už je v čísle).'));
          const cap = typeof window.getCargoCapacity === 'function' ? Number(window.getCargoCapacity()) : NaN;
          const want = w.loot * (1 + SHIP_EXTRA / 100);
          if (cap > 0 && cap < want) me.append(el('div', 'cgp-miss', 'Vybrané lodě unesou ' + short(cap) + '. Chybí ' + fmt(Math.ceil((want - cap) / units.large_cargo)) + ' VT.'));
          else if (cap >= want) me.append(el('div', 'cgp-ok', 'Náklad stačí (' + short(cap) + ').'));
          const old = (arr - srvMs(spy.t)) / 60000;
          if (old > 30) me.append(el('div', 'cgp-soon', 'Špionáž bude při dopadu stará ' + fmtDur(old / 60) + '. Kořist se mohla změnit.'));
        } else if (!spyOk) {
          me.append(el('div', 'cgp-mut', 'Bez špionáže nevím, kolik lodí poslat.'));
        }
        if (pi && arr > pi.to) me.append(el('div', 'cgp-miss', 'Pirát zmizí před dopadem (nejpozději ' + hms(pi.to) + '). Útok nenajde cíl.'));
        else if (pi && arr > pi.from) me.append(el('div', 'cgp-soon', 'Pirát může zmizet před dopadem (nejdřív ' + hms(pi.from) + ').'));
        kids.push(me);
      }
      box.replaceChildren(...kids);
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
    setInterval(draw, 5000); // jen odpočet z dat na stránce, žádný dotaz na server
  }

  // Flotila → hlavička: buňka „Letící útoky“ ve stylu hry (page-hud-cell) s tlačítky + VLNA a ♻ RECYKLÁTORY.
  // Tlačítka jsou odkazy hry (fleet?…&mission=…&ships[…]=N): jen předvyplní formulář, odešle hráč (pravidlo 7).
  function fleetAttacks() {
    const grid = document.querySelector('.page-header .page-hud-grid');
    if (!grid || document.getElementById('cgp-atk')) return;
    const groups = new Map();
    [...document.querySelectorAll('#fleet-bar .fleet-row')].map(readFleetRow)
      .filter((f) => f && f.atk && !f.back)
      .forEach((f) => { if (!groups.has(f.to)) groups.set(f.to, []); groups.get(f.to).push(f); });
    if (!groups.size) return;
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
    cell.append(el('div', 'page-hud-label', 'Letící útoky (' + groups.size + ')'));
    const units = loadObj(UNITS_KEY);
    const spyDb = loadObj(SPYDB_KEY);
    const sNow = srvNow();
    const timers = [];
    [...groups.entries()].sort((a, b) => a[1][0].at - b[1][0].at).forEach(([c, list]) => {
      list.sort((a, b) => a.at - b.at);
      const first = list[0];
      const last = list[list.length - 1];
      const spy = spyDb[c];
      const spyOk = !!spy && spy.res >= 0 && spy.rate > 0;
      const planet = pid(first.from);
      const row = el('div', 'cgp-atk-r');
      const info = el('div', 'cgp-atk-i');
      const head = el('div');
      head.append(el('span', 'cgp-atk-m', '⌖ ' + (list.some((f) => /ACS/.test(f.mission)) ? 'ACS' : 'Útok')), ' ', el('b', '', '[' + c + ']'), ' · dopad ' + hms(first.at) + ' ');
      const left = el('span', 'cgp-mut');
      timers.push([left, first.at]);
      head.append(left);
      const ships = list.reduce((s, f) => s + (f.n > 0 ? f.n : 0), 0);
      head.append(' · ' + (ships > 0 ? short(ships) + ' lodí' : first.ships));
      const wn = waveCount(list);
      if (wn > 1) head.append(' · ' + wn + ' vln, poslední ' + hms(last.at));
      else if (list.length > 1) head.append(' · ACS ' + list.length + ' flotil');
      info.append(head);
      const sub = [];
      const swc = sentWaves(c, units);
      const wave = swc.length + 1;
      let need = {};
      if (spyOk && CARGO_SHIPS.every((k) => units[k] > 0)) {
        const plan = lootWaves(spy.res, spy.rate, { small_cargo: units.small_cargo, large_cargo: units.large_cargo, pathfinder: units.pathfinder }, wave, swc.map((w) => w.cap), SHIP_EXTRA);
        const w = plan[wave - 1];
        need = w.need;
        sub.push('vlna ' + wave + ': kořist ' + short(w.loot));
        plan.forEach((p, i) => { if (p.sent && p.over >= 1) sub.push('vlna ' + (i + 1) + ' unese ' + capText(swc[i]) + ', zbyde ' + short(p.over)); });
      } else sub.push('špionáž neznám');
      const pi = pirateInfo(c, spy);
      if (pi) sub.push('pirát ' + leftText(pi, sNow));
      // trosky: ty ze zprávy + odhad z flotily piráta × 65 % (Wiki → Piráti); u hráče jen trosky ze zprávy
      const rec = spyOk ? debrisRec(spy, units, SHIP_EXTRA).n : 0;
      info.append(el('div', 'cgp-mut sm', sub.join(' · ')));
      const btns = el('div', 'cgp-atk-bs');
      const stock = loadObj(SHIPS_KEY)[planet];
      const have = (k) => (okShips(stock) && typeof stock.n[k] === 'number' ? stock.n[k] : -1);
      btns.append(
        ...CARGO_SHIPS.map((k) => btn('+ ' + CARGO_CS[k], need[k] || 0, have(k), href(c, 'attack', k, need[k] || 0, planet), '#58a6ff', 'Otevře Útok na [' + c + ']' + (need[k] ? ' s ' + fmt(need[k]) + ' ' + CARGO_CS[k] + ' pro vlnu ' + wave : ' (počet lodí doplníš sám)') + '. Odešleš sám.')),
        btn('♻ Recykl.', rec, have('recycler'), href(c, 'harvest', 'recycler', rec, planet), '#a371f7', 'Otevře Sběr trosek na [' + c + ']' + (rec ? ' s ' + fmt(rec) + ' recyklátory. Odhad: trosky ze zprávy + flotila piráta × 65 %, spíš víc.' : ' (počet doplníš sám, trosky zatím neznám).') + ' Odešleš sám.'),
      );
      row.append(info, btns);
      cell.append(row);
    });
    grid.after(cell);
    const tick = () => {
      let now;
      try { now = getServerNow().getTime(); } catch (e) { now = Date.now(); } // eslint-disable-line no-undef
      timers.forEach(([node, at]) => { node.textContent = at > now ? 'za ' + fmtLeft((at - now) / 1000) : 'dopadlo'; });
    };
    tick();
    setInterval(tick, 1000); // jen odpočet z dat na stránce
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
    const save = () => { if (ctx) { saved[ctx] = gap; saveObj(WT_KEY, saved); } };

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
    bell.addEventListener('click', () => { muted = !muted; saved.mute = muted; saveObj(WT_KEY, saved); bell.classList.toggle('mute', muted); bell.setAttribute('aria-pressed', String(!muted)); });
    ctl.append(rule, ...(on.ctl ? [...chips, man] : []), ...(on.beep ? [bell] : []), l2);
    box.append(...[on.axis && track, on.table && tab, ctl].filter(Boolean));
    foot.before(box);

    const fill = el('span', 'cgp-wt-fill');
    const tSpan = el('span', 'cgp-wt-t');
    const btnState = (st, text, pct) => {
      if (!on.btn) return;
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
      [...document.querySelectorAll('#fleet-bar .fleet-row')].map(readFleetRow)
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
      const fly = c && send.offsetParent !== null && /attack|acs|harvest/i.test(mission) && Object.keys(ships).length ? flightsTo(c) : [];
      let nowMs;
      try { nowMs = getServerNow().getTime(); } catch (e) { nowMs = Date.now(); } // eslint-disable-line no-undef
      const fsec = parseClock(document.getElementById('info-flight-time')?.textContent || '');
      const arr = fsec > 0 ? nowMs + fsec * 1000 : srvMs(document.getElementById('info-arrival')?.textContent || '');
      arrNow = arr;
      const kind = waveKind(ships, mission);
      if (!fly.length || isNaN(arr)) { box.hidden = true; btnState(null); lastSec = null; return; }
      const cx = kind + (kind === 'ni' && fly.some((w) => w.kind === 'sb') ? '-pred' : '');
      if (cx !== ctx) {
        ctx = cx;
        gap = typeof saved[cx] === 'number' ? saved[cx] : waveDefGap(kind, fly);
        const own = gap < -3 || gap > 3; // ručně uložený odstup ukaž v poli „ručně“
        if (exact === null) { man.value = own ? String(gap) : ''; man.className = 'cgp-wt-man' + (own ? ' on' : ''); }
      }
      const aim = waveAim(kind, fly, gap, exact);
      if (!aim) { box.hidden = true; btnState(null); lastSec = null; return; }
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
      rule.replaceChildren(WT_CS[kind][0].toUpperCase() + WT_CS[kind].slice(1) + ': dopad ', el('b', '', how), why + (aim.why === 'exact' ? '' : ' · ' + hms(aim.at)));
      l2.textContent = 'Kdybys odeslal teď: dopad ' + rel(arr, aim.ref.at, aim.n) + '.';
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
        track.replaceChildren(...kids);
      }
      if (on.table) {
        const rows = [...sorted.map((w, i) => ({ ...w, n: i + 1 })), { kind, at: arr, ships: wtShips(ships, kind), me: true }].sort((a, b) => a.at - b.at);
        tbody.replaceChildren(...rows.map((w) => {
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
  // Dole pod loďmi útočníka: 🧮 Spočítat + výběr „⭐ Nejlepší / typ lodi“, odpověď a krátký návod.
  // Výpočet boje i paliva běží jen v prohlížeči (cgBest, cgFuel); vyplnění je jako tlačítko hry „Z planety“.
  // Simulaci (dotaz na server) spouští vždy hráč tlačítkem hry; doplněk jen přečte výsledek, který hra vykreslí (pravidlo 7).
  const FUEL_KEY = 'cgplus:fuelf:' + UNI;
  const SPEED_KEY = 'cgplus:speed:' + UNI;
  const FLEETK_KEY = 'cgplus:fleetk:' + UNI;
  const fleetK = () => Number(loadObj(FLEETK_KEY).k) || FLEET_K[UNI] || 5;
  // Rychlosti lodí z bublin karet na stránce Flotila („Rychlost 16.150“); jinde poslední uložené.
  const shipSpeeds = () => {
    const out = {};
    document.querySelectorAll('.fleet-ship-card[data-ship-type]').forEach((cd) => {
      const tpl = document.createElement('template'); // inertní: nic se nespustí ani nenačte
      tpl.innerHTML = cd.getAttribute('data-tooltip-rich') || '';
      const v = parseNum((/Rychlost\s*([\d.\s]+)/.exec(tpl.content.textContent || '') || [])[1] || '');
      if (v > 0) out[cd.dataset.shipType] = v;
    });
    if (Object.keys(out).length) saveObj(SPEED_KEY, { ...out, t: Date.now() });
    return Object.keys(out).length ? out : loadObj(SPEED_KEY);
  };
  function simButtons() {
    if (typeof window.loadFromPlanetForSlot !== 'function' || typeof window.renderResults !== 'function') return;
    const CAL_KEY = 'cgplus:simcal:' + UNI;
    const SURE_KEY = 'cgplus:simsure:' + UNI; // { off: true } = jistá výhra vypnutá (výchozí zapnutá)
    const PICK_KEY = 'cgplus:simpick:' + UNI; // { ship, mode } = poslední volba u 🧮 Spočítat
    const fit = () => cgFitK(loadObj(CAL_KEY).list);
    const OFF = { a: 'cgplus:simoff:' + UNI, d: 'cgplus:simoffd:' + UNI }; // jednotky, které výpočet nemá brát ({ typ: true })
    const isOff = (side, t) => !!loadObj(OFF[side])[t];
    const accText = () => {
      const f = fit();
      return 'Každá simulace výpočet zpřesní. ' + (f.n ? 'Teď: ' + f.n + (f.n < 5 ? ' simulace' : ' simulací') + ', odchylka asi ±' + f.err + ' %.' : 'Teď: zatím žádná simulace.');
    };
    const num = (x) => (x < 1e6 ? fmt(Math.round(x)) : short(x));
    const fleetText = (f) => Object.entries(f).filter(([, n]) => n > 0).map(([t, n]) => fmt(n) + '× ' + CG_U[t][8]).join(', ');
    const shipsOf = (slot) => { const o = {}; slot.querySelectorAll('[data-ship]').forEach((x) => { const n = parseNum(x.value) || 0; if (n > 0) o[x.dataset.ship] = n; }); return o; };
    const setFleet = (slot, fleet) => {
      slot.querySelectorAll('[data-ship]').forEach((x) => { const n = fleet[x.dataset.ship] || 0; x.value = typeof window.fmtGroupedInt === 'function' ? window.fmtGroupedInt(n) : String(n); });
      if (typeof window.refreshSpyApi === 'function') window.refreshSpyApi(slot);
    };
    const coordsOf = (text) => { const m = /(\d+):(\d+):(\d+)/.exec(text || ''); return m && +m[1] ? [+m[1], +m[2], +m[3]] : null; };
    // vzdálenost: tvoje aktivní planeta → souřadnice v API klíči obránce (coords;g:s:p); null = neznám
    const distance = () => {
      const from = coordsOf(activePlanet().label);
      const ds = document.querySelector('[data-def-slot]');
      const api = ds && [...ds.querySelectorAll('input')].find((x) => /^coords;/.test(x.value));
      const to = coordsOf(api && api.value) || (ds && coordsOf([ds.dataset.targetGalaxy, ds.dataset.targetSystem, ds.dataset.targetPosition].join(':')));
      return from && to ? cgDist(from, to) : null;
    };
    const compute = (slot) => {
      const out = slot.querySelector('.cgp-sim-out');
      const want = slot.querySelector('.cgp-sim-sel').value;
      const say = (html) => { out.replaceChildren(); const d = el('div', 'cgp-sim-ans'); d.innerHTML = html; out.append(d); };
      if (typeof window.collectInput !== 'function') return;
      const before = window.collectInput();
      if (before.attackers || before.defenders) { say('Výpočet zatím umí jen jednoho útočníka a jednoho obránce.'); return; }
      const def = { ...(before.defenderFleet || {}), ...(before.defenderDefense || {}) };
      if (!Object.keys(def).length) { say('Nejdřív vyplň obránce: vlož API klíč ze špionáže a klikni <b>Načíst</b>.'); return; }
      Object.keys(def).forEach((t) => { if (isOff('d', t)) delete def[t]; });
      if (!Object.keys(def).length) { say('U obránce máš odškrtnuté všechny jednotky.'); return; }
      window.loadFromPlanetForSlot(slot, 'attacker'); // dostupné lodě a výzkumy jako „Z planety“
      const avail = shipsOf(slot);
      SIM_COMBAT.forEach((t) => { if (isOff('a', t)) delete avail[t]; });
      const techA = window.collectInput().attackerTech || {};
      const dist = distance();
      const fl = Number(loadObj(FUEL_KEY).f);
      const f = fl > 0.2 && fl < 1.5 ? fl : CG_FUEL_F; // hodnota i ze zálohy, mimo rozsah = výchozí
      const speeds = loadObj(SPEED_KEY);
      const fuelOf = (fleet) => (dist ? cgFuel(fleet, dist, f, 100, speeds) : 0);
      const mode = slot.querySelector('.cgp-sim-mode').value;
      const fuelMsu = (fleet) => msu({ deuterium: fuelOf(fleet) });
      const sure = slot.querySelector('.cgp-sim-sure').checked;
      const plans = cgBest(avail, def, techA, before.defenderTech || {}, fit().k, fuelMsu, mode, sure);
      const p = want === 'best' ? plans[0] : want === 'mix' ? (plans.length ? cgMix(avail, def, techA, before.defenderTech || {}, fit().k, fuelMsu, mode, plans.map((x) => x.fleet), sure) : null) : plans.find((x) => x.type === want);
      const how = sure ? ' jistě (i s o 20 % slabší palbou)' : '';
      if (!p) {
        setFleet(slot, before.attackerFleet || {});
        const name = want === 'best' || want === 'mix' ? '' : CG_U[want][8];
        say(want === 'best' || want === 'mix' ? 'Podle výpočtu nevyhraje' + how + ' ani celá flotila.' : isOff('a', want) ? 'Loď ' + name + ' máš vypnutou (zaškrtávátko v tabulce lodí).' : avail[want] ? 'Ani všech ' + fmt(avail[want]) + ' lodí typu ' + name + ' nevyhraje' + how + '.' : 'Loď ' + name + ' na této planetě nemáš.');
        return;
      }
      setFleet(slot, p.fleet);
      // u mixu srovnání s nejlepší flotilou z jednoho typu lodi (stejný cíl)
      const single = want === 'mix' ? plans.find((x) => x.type !== 'all') : null;
      const cmp = single ? '<br><span class="text-dark-400">Nejlepší jeden typ (' + CG_U[single.type][8] + '): ztráty ~' + num(single.res.lossA.msu) + ' MSU · palivo ' + (dist ? '~' + num(fuelOf(single.fleet)) + ' deut.' : '?') + '</span>' : '';
      say('<b>' + fleetText(p.fleet) + '</b> stačí na ' + (sure ? 'jistou výhru (vyhraje i s o 20 % slabší palbou)' : 'výhru (v průměru – hra může skončit remízou)') + '.<br><span class="text-dark-400">Ztráty ~' + num(p.res.lossA.msu) + ' MSU · palivo ' +
        (dist ? '~' + num(fuelOf(p.fleet)) + ' deut.' : 'neznám (chybí souřadnice cíle)') + ' · kol: ' + p.res.rounds + ' · vyplněno ✓</span>' + cmp);
    };

    const clearOut = () => document.querySelectorAll('.cgp-sim-out').forEach((x) => x.replaceChildren());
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
      if (!slot || slot.querySelector('.cgp-sim-box')) return;
      if (![...slot.querySelectorAll('button')].some((x) => /loadFromPlanetForSlot/.test(x.getAttribute('onclick') || ''))) return;
      const box = el('div', 'px-3 py-2.5 border-t border-dark-600 text-sm text-dark-200 cgp-sim-box');
      const calc = el('button', 'px-3 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm font-semibold hover:bg-dark-500 transition-colors');
      calc.type = 'button';
      calc.textContent = '🧮 Spočítat';
      calc.title = 'Spočítá v prohlížeči, kolik lodí stačí na výhru s nejmenšími ztrátami a palivem. Nic neposílá.';
      calc.addEventListener('click', () => compute(slot));
      const sel = el('select', 'px-2 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm cgp-sim-sel');
      sel.setAttribute('aria-label', 'Typ lodi');
      sel.append(new Option('⭐ Nejlepší', 'best'), new Option('🧩 Nejefektivnější mix', 'mix'), ...SIM_COMBAT.map((t) => new Option(CG_U[t][8], t)));
      const mode = el('select', 'px-2 py-1.5 bg-dark-600 text-dark-200 border border-dark-500 rounded text-sm cgp-sim-mode');
      mode.setAttribute('aria-label', 'Co je nejdůležitější');
      mode.append(new Option('🛡 Nejmenší ztráty + nejméně lodí', 'loss'), new Option('💰 Nejlevnější výhra', 'cheap'), new Option('⚡ Nejméně lodí', 'few'));
      mode.title = 'Nejmenší ztráty + nejméně lodí: co nejméně zničených lodí; ze flotil se ztrátami nejvýš o 5 % vyššími ta s nejméně loďmi.\nNejlevnější výhra: nejmenší součet ztrát a paliva.\nNejméně lodí: nejmenší počet lodí, který ještě vyhraje.';
      // poslední volba typu lodi a cíle (1.24.0); neznámá hodnota (stará záloha, zmizelá loď) → výchozí
      const pick = loadObj(PICK_KEY);
      [[sel, pick.ship], [mode, pick.mode]].forEach(([x, v]) => { if (typeof v === 'string' && [...x.options].some((o) => o.value === v)) x.value = v; });
      [sel, mode].forEach((x) => x.addEventListener('change', () => {
        saveObj(PICK_KEY, { ship: sel.value, mode: mode.value });
        if (slot.querySelector('.cgp-sim-ans')) compute(slot);
      }));
      const row = el('div', 'flex items-center gap-2 flex-wrap');
      const sure = el('input', 'bg-dark-900 border border-dark-500 rounded text-accent-blue focus:ring-1 focus:ring-accent-blue cgp-sim-sure');
      sure.type = 'checkbox';
      sure.checked = loadObj(SURE_KEY).off !== true;
      sure.addEventListener('change', () => { saveObj(SURE_KEY, sure.checked ? {} : { off: true }); if (slot.querySelector('.cgp-sim-ans')) compute(slot); });
      const sureL = el('label', 'inline-flex items-center gap-1.5 cursor-pointer text-sm text-dark-200');
      sureL.title = 'Zaškrtnuto: flotila musí nepřítele zničit úplně i se smůlou v kostkách (vyhraje i s o 20 % slabší palbou). Bez zaškrtnutí stačí výhra v průměru – hra pak může skončit remízou.';
      sureL.append(sure, el('span', '', '✔ Jistá výhra'));
      row.append(calc, sel, mode, sureL);
      const out = el('div', 'cgp-sim-out');
      out.style.margin = '8px 0';
      out.setAttribute('aria-live', 'polite');
      const acc = el('div', 'text-xs text-dark-400 cgp-sim-acc', accText());
      box.append(el('div', 'font-semibold text-dark-100 mb-2', '🧮 Nejlepší flotila'), row, out, acc);
      slot.append(box);
      addClear(slot, 'data-ship', clearOut);
      addChecks(slot, 'a', clearOut);
    };
    const decorateAll = () => {
      document.querySelectorAll('[data-atk-slot]').forEach(decorate);
      document.querySelectorAll('[data-def-slot]').forEach((s) => { addClear(s, 'data-ship', clearOut); addClear(s, 'data-defense', clearOut); addChecks(s, 'd', clearOut); });
    };
    decorateAll();
    // nový útočník / obránce (svaz) nebo překreslený slot; tikání hodin (jen text) se přeskočí
    new MutationObserver((muts) => {
      if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1))) decorateAll();
    }).observe(document.body, { childList: true, subtree: true });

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
  // Klíč = id planety (měsíc má stejné souřadnice, ale vlastní suroviny). Výzkum: planeta z „Zahájeno z planety 00 [1:100:10]“.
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
    const cnt = /fronta\s*(\d+)\s*\/\s*\d+/i.exec(main.textContent || '');
    let cards;
    if (cnt) {
      // jedna fronta „Fronta 1 / 10“
      const h = [...main.querySelectorAll('h2')].find((e) => /fronta/i.test(e.textContent));
      cards = h && h.nextElementSibling ? [...h.nextElementSibling.querySelectorAll('.queue-building-card')] : [];
      // počet ve frontě = běžící + čekající; když nesedí, hra stránku změnila: nic neukládat (radši „neznám“ než nula)
      const total = Number(cnt[1]);
      if (total !== cards.length + (total > 0 ? 1 : 0)) { console.warn('[CozmoGame Plus] fronta: nesedí počet', total, cards.length); return; }
    } else {
      // paralelní fronty (23. 11. 2026, Výzkum): rámečky „FRONTA 1“, „FRONTA 2“…; běžící položka není karta,
      // čekající jsou karty .queue-building-card v mřížce rámečku
      const lanes = [...main.querySelectorAll('div')].filter((d) => /^\s*fronta\s*\d+\s*$/i.test(d.firstElementChild?.textContent || ''));
      cards = lanes.flatMap((d) => [...d.querySelectorAll('.queue-building-card')]);
      const all = main.querySelectorAll('.queue-building-card').length;
      const head = [...main.querySelectorAll('h2')].some((e) => /fronty/i.test(e.textContent));
      // karta mimo rámeček fronty nebo stránka bez nadpisu front = neznámý tvar: nic neukládat
      if (cards.length !== all || (!lanes.length && !head)) { console.warn('[CozmoGame Plus] paralelní fronty: neznámý tvar', lanes.length, cards.length, all); return; }
    }
    const items = cards.map((b) => ({
      type: [...b.querySelectorAll('[class]')].flatMap((x) => [...x.classList]).find((c) => known.has(c)),
      lvl: parseInt(b.querySelector('.queue-building-level')?.textContent, 10),
      at: kind === 'research' ? idOfLabel((/planety\s+(.+?\[\d+:\d+:\d+\])/.exec(b.getAttribute('data-tooltip') || '') || [])[1]) : here,
    }));
    const next = Object.fromEntries(data.map((d) => [d.type, { level: d.next_level, cost: d.cost }]));
    const need = queueNeed(items.map((x) => (x.type && x.lvl > 0 ? x : { at: x.at })), next);
    const all = loadObj(FSQ_KEY);
    const t = Date.now();
    const zero = { metal: 0, crystal: 0, deuterium: 0, n: 0, miss: 0 };
    if (kind === 'research') {
      // výzkum je jedna fronta pro účet: přepiš všechny planety
      for (const k of Object.keys(all)) if (all[k] && typeof all[k] === 'object') { all[k].research = zero; all[k].tr = t; }
      for (const [k, v] of Object.entries(need)) all[k] = { ...(all[k] || {}), research: v, tr: t };
      if (!all[here]) all[here] = { research: zero, tr: t };
    } else {
      all[here] = { ...(all[here] || {}), building: need[here] || zero, tb: t };
    }
    saveObj(FSQ_KEY, all);
  }

  function fsGuard() {
    const ci = document.getElementById('cargo-inputs');
    if (!ci || typeof window.setResourceValue !== 'function' || typeof window.getCargoCapacity !== 'function') return;
    const here = activePlanet().id;
    if (!here) return;
    const q = loadObj(FSQ_KEY)[here] || {};
    const keep = { metal: 0, crystal: 0, deuterium: 0 };
    let n = 0;
    let miss = 0;
    const what = [];
    const unknown = [];
    for (const [k, tk, name, page] of [['building', 'tb', 'staveb', 'Budovy'], ['research', 'tr', 'výzkumů', 'Výzkum']]) {
      const v = q[k];
      if (!v || typeof v !== 'object') { unknown.push(page); continue; }
      RES.forEach((r) => { keep[r] += Number(v[r]) || 0; });
      n += Number(v.n) || 0;
      miss += Number(v.miss) || 0;
      if (v.n > 0) what.push(v.n + ' ' + name);
    }
    if (!n && !miss && !unknown.length) return; // fronta prázdná: nic neukazovat
    const ages = [q.tb, q.tr].filter((x) => x > 0);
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
      badge.append(el('span', 'cgp-dot'), el('span', '', 'CG+' + ver));
      badge.addEventListener('click', openSettings);
      wiki.parentElement.append(badge);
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
      mine.textContent = czDateTime(text);
      holder.setAttribute('data-tooltip', 'Čas serveru · tvůj čas ' + new Date().toLocaleTimeString('cs-CZ'));
    };
    tick();
    setInterval(tick, 1000); // jen překreslení hodin, žádný dotaz na server
  }

  // ---------- N18: okno Útoky a recyklátory + lišta sledovaných útoků (každá stránka s lištou flotil) ----------
  // Jen čte lištu flotil, špionáž a stránku Flotila a hlídá čas. Recyklátory posílá hráč sám: odkaz otevře Flotilu
  // s misí Sběr trosek a vypočteným počtem. Recyklátory se plánují JEDNOU NA CÍL k první vlně: trosky vzniknou
  // v první bitvě, sběrné vlny je nepřidají; když recyklátory na cíl už letí (nebo se vracejí), nic dalšího nechce.
  const ATKP_KEY = 'cgplus:atkp:' + UNI;
  const ATKP_POS = [['menu', 'Pod levým menu'], ['left', 'Vlevo vedle menu'], ['right', 'Vpravo u planet'], ['top', 'Nahoře'], ['bottom', 'Dole']];
  function attackPanel() {
    const bar = document.getElementById('fleet-bar');
    if (!bar) return;
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    const cfg = () => {
      const o = loadObj(ATKP_KEY);
      const lead = Number(o.lead);
      return {
        pos: ATKP_POS.some(([k]) => k === o.pos) ? o.pos : 'menu',
        lead: lead >= 0 && lead <= 30 ? lead : 2,
        min: o.min === true,
        auto: o.auto !== false, // 📌 sledovat útok po odeslání ze stránky Flotila
        recV: Number(o.recV) > 0 ? Number(o.recV) : 0, // rychlost recyklátoru (ze stránky Flotila)
        seen: obj(o.seen),
        pins: obj(o.pins), // sledované útoky { fleetId: dopad }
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
      const v = parseNum((/Rychlost\s*([\d.\s]+)/.exec(tpl.content.textContent || '') || [])[1] || '');
      if (v > 0 && v !== cfg().recV) save({ recV: v });
    }
    const recHref = (from, to, n) => {
      const [g, sy, po] = to.split(':');
      const a = planetLinks().find((x) => coordKey(x.textContent) === from);
      const pid = a ? planetIdOf(a) : '';
      return '/' + UNI + '/fleet?' + (pid ? 'planet=' + pid + '&' : '') + 'galaxy=' + g + '&system=' + sy + '&position=' + po + '&mission=harvest' + (n > 0 ? '&ships%5Brecycler%5D=' + n : '');
    };
    let ac;
    const beep = () => {
      try {
        ac = ac || new AudioContext();
        [0, 0.35].forEach((d) => { const o = ac.createOscillator(); const g = ac.createGain(); o.frequency.value = 880; g.gain.value = 0.06; o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.2); });
      } catch (e) { /* prohlížeč bez zvuku */ }
    };
    const showWin = isOn('atkp');
    const showBar = isOn('atkbar');
    const pinKey = (f) => f.id || String(f.at);
    const baseTitle = document.title;
    const box = el('div', 'cgp-atkp');
    box.hidden = true;
    document.body.append(box);
    let sig = '';

    // útoky seskupené podle cíle; recyklátory k první vlně, jednou na cíl
    const plan = (c, t) => {
      const rows = [...bar.querySelectorAll('.fleet-row')].map(readFleetRow).filter(Boolean);
      const goIds = new Set(rows.filter((f) => !f.back).map((f) => f.id));
      const ids = new Set();
      const atks = rows.filter((f) => f.atk && !f.back && f.at > t - 60000)
        .filter((f) => { const id = pinKey(f); if (ids.has(id)) return false; ids.add(id); return true; })
        .sort((a, b) => a.at - b.at);
      const isRec = (f) => !f.atk && (/trosek|recycl|harvest/i.test(f.mission) || f.shipN.recycler > 0);
      const spyDb = loadObj(SPYDB_KEY);
      const units = loadObj(UNITS_KEY);
      const by = new Map();
      atks.forEach((f) => { if (!by.has(f.to)) by.set(f.to, []); by.get(f.to).push(f); });
      const groups = [...by.entries()].map(([to, waves]) => {
        const first = waves[0];
        const from = first.from;
        const sec = c.recV ? flightSec(cgDist(xyz(from), xyz(to)), c.recV, fleetK()) : 1020;
        const deb = debrisRec(spyDb[to], units, SHIP_EXTRA);
        const recsGo = rows.filter((f) => isRec(f) && !f.back && f.to === to);
        const recsBack = rows.filter((f) => isRec(f) && f.back && f.to === to && !goIds.has(f.id)); // už sbírají / vracejí se
        const hit = rows.some((f) => f.atk && f.back && f.to === to && !goIds.has(f.id)); // první vlna už dopadla
        const done = recsGo.length > 0 || recsBack.length > 0;
        const recN = recsGo.reduce((s, f) => s + (f.shipN.recycler || f.n || 0), 0);
        const p = recPlan(first.at, t, sec, c.lead);
        const state = hit ? 'after' : p.state;
        const early = !hit && recsGo.length > 0 && recsGo.every((f) => f.at < first.at); // dorazí před bitvou → prázdné
        return { to, from, waves, first, sec, exact: !!c.recV, deb, recsGo, recsBack, recN, hit, done, early, sendAt: p.sendAt, state, pinned: waves.some((f) => c.pins[pinKey(f)]) };
      }).sort((a, b) => a.first.at - b.first.at);
      return { rows, atks, groups };
    };

    const tick = () => {
      const c = cfg();
      const t = now();
      const { atks, groups } = plan(c, t);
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
      const seen = { ...c.seen };
      let changed = false;
      const wants = (g) => !g.done && !g.hit && (g.state === 'prep' || g.state === 'send') && (showWin || g.pinned);
      groups.filter(wants).forEach((g) => {
        const k = g.to + ':' + pinKey(g.first) + ':' + g.state;
        if (seen[k]) return;
        seen[k] = g.first.at;
        changed = true;
        beep();
        try {
          if (window.Notification && Notification.permission === 'granted') new Notification('♻ ' + (g.state === 'prep' ? 'Připrav recyklátory' : 'Pošli recyklátory teď'), { body: 'Cíl [' + g.to + ']' + (g.deb.n ? ' · ' + fmt(g.deb.n) + ' recyklátorů' : '') + ' · útok dopadne v ' + clock(g.first.at), tag: 'cgp-' + k });
        } catch (e) { /* bez oznámení */ }
      });
      Object.keys(seen).forEach((k) => { if (!(seen[k] > t - 3600000)) { delete seen[k]; changed = true; } }); // starší než hodina pryč
      if (changed) save({ seen });
      const title = (groups.some(wants) ? '♻ ' : '') + baseTitle;
      if (document.title !== title) document.title = title;

      box.className = 'cgp-atkp cgp-atkp-' + c.pos + (c.min ? ' cgp-atkp-min' : '');
      // „pod levým menu“ = uvnitř levého panelu za menu (panel se při přetečení posouvá); jinak plovoucí okno
      const home = (c.pos === 'menu' && document.querySelector('aside.sidebar')) || document.body;
      if (box.parentElement !== home) home.append(box);
      box.hidden = !showWin || !groups.length;
      const gsig = (g) => [g.to, g.waves.map((f) => f.at), g.state, g.done, g.early, g.recN, g.deb.n, g.sec];
      const s2 = JSON.stringify([c.pos, c.min, c.lead, groups.map(gsig), window.Notification && Notification.permission]);
      if (s2 !== sig) { sig = s2; render(c, groups); }
      box.querySelectorAll('[data-cd]').forEach((x) => { x.textContent = left(Number(x.dataset.cd) - t); });
      if (showBar) {
        const pins = { ...c.pins };
        let pch = false;
        Object.keys(pins).forEach((k) => { if (!(pins[k] > t - 3600000)) { delete pins[k]; pch = true; } }); // hodinu po dopadu pryč
        if (pch) save({ pins });
        pinButtons(c);
        drawStrip(c, groups, t, gsig);
        drawBrief(c, groups, t);
      }
    };
    const btn = (txt, title, fn) => {
      const b = el('button', '', txt);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', fn);
      return b;
    };
    const cd = (ms) => { const x = el('b', 'tabular-nums'); x.dataset.cd = String(ms); return x; };
    const line = (cls, ...parts) => { const d = el('div', cls); d.append(...parts.filter(Boolean)); return d; };
    const recInfo = (g) => 'let ' + left(g.sec * 1000) + (g.exact ? '' : ' (odhad – otevři jednou stránku Flotila)') + (g.deb.debris > 0 ? ' · trosky ~' + short(g.deb.debris) : ' · trosky neznám (chybí špionáž)');
    const doneText = (g) => (g.recsGo.length
      ? '♻ Recyklátory letí ✓ ' + (g.recN ? fmt(g.recN) + ' ks' : '') + ' · dopad ' + clock(Math.min(...g.recsGo.map((f) => f.at))) + (g.deb.n > g.recN && g.recN ? ' · odhad potřeba ' + fmt(g.deb.n) : '')
      : '♻ Recyklátory už sbíraly ✓ (vracejí se)');
    const render = (c, groups) => {
      const head = el('div', 'cgp-atkp-h');
      const hot = groups.find((g) => !g.done && !g.hit);
      head.append(el('span', '', '⚔ Útoky (' + groups.reduce((s, g) => s + g.waves.length, 0) + ')'));
      if (c.min && hot) head.append(el('span', 'cgp-atkp-mini', '♻ '), cd(hot.sendAt));
      const sp = el('span', '');
      sp.style.flex = '1';
      head.append(sp);
      if (window.Notification && Notification.permission === 'default') head.append(btn('🔔', 'Povolit oznámení prohlížeče (upozorní i v jiné kartě)', () => Notification.requestPermission().then(tick)));
      const i = ATKP_POS.findIndex(([k]) => k === c.pos);
      const nx = ATKP_POS[(i + 1) % ATKP_POS.length];
      head.append(btn('⇄', 'Přesunout okno: ' + nx[1] + ' (teď ' + ATKP_POS[i][1] + ')', () => { save({ pos: nx[0] }); tick(); }));
      head.append(btn(c.min ? '▢' : '–', c.min ? 'Rozbalit okno' : 'Sbalit okno', () => { save({ min: !c.min }); tick(); }));
      const body = el('div', 'cgp-atkp-body');
      groups.forEach((g) => {
        const r = el('div', 'cgp-atkp-r' + (g.done || g.hit ? '' : ' cgp-atkp-' + g.state));
        const ships = g.waves.reduce((s, f) => s + (f.n || 0), 0);
        r.append(line('cgp-atkp-t', el('b', '', '[' + g.to + ']'), el('span', 'text-dark-400', (g.waves.length > 1 ? ' · ' + plural(g.waves.length, 'útok', 'útoky', 'útoků') : '') + ' z [' + g.from + ']' + (ships ? ' · ' + fmt(ships) + ' lodí' : ''))));
        r.append(line('', el('span', '', '⚔ dopad ' + clock(g.first.at) + ' · za '), cd(g.first.at)));
        if (g.waves.length > 1) r.append(line('cgp-atkp-sm', el('span', '', 'další vlny: ' + g.waves.slice(1, 5).map((f) => clock(f.at)).join(', ') + (g.waves.length > 5 ? ' …' : ''))));
        if (g.done) {
          r.append(line('cgp-atkp-ok', el('span', '', doneText(g))));
          if (g.early) r.append(line('cgp-atkp-warn', el('span', '', '⚠ Recyklátory dorazí PŘED bitvou – odletí prázdné!')));
        } else {
          const txt = {
            wait: ['♻ Recyklátory pošli v ' + clock(g.sendAt) + ' · za ', g.sendAt],
            prep: ['♻ Připrav recyklátory! Odeslat za ', g.sendAt],
            send: ['♻ Pošli recyklátory TEĎ – dorazí po bitvě', 0],
            after: ['♻ Bitva proběhla – recyklátory můžeš poslat', 0],
          }[g.state];
          r.append(line('', el('span', '', txt[0]), txt[1] ? cd(txt[1]) : null));
          const a = el('a', 'cgp-atkp-go', '♻ Otevřít Flotilu · ' + (g.deb.n ? fmt(g.deb.n) + ' recyklátorů' : 'počet doplníš'));
          a.href = recHref(g.from, g.to, g.deb.n);
          a.title = 'Otevře Flotilu: cíl [' + g.to + '], Sběr trosek' + (g.deb.n ? ', ' + fmt(g.deb.n) + ' recyklátorů' : '') + ' z [' + g.from + ']. Odesíláš ty.';
          r.append(line('', a));
        }
        r.append(line('cgp-atkp-sm', el('span', '', recInfo(g))));
        body.append(r);
      });
      const set = el('div', 'cgp-atkp-set');
      set.append('Upozornit ', leadInput(c), ' min předem');
      body.append(set);
      box.replaceChildren(head, body);
    };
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
      if (!r.querySelector('.bi-crosshair') || r.querySelector('img[src*="fleet-movement/left"]')) return;
      const id = r.getAttribute('data-fleet-id');
      const col = r.querySelector('.grid > div');
      if (!id || !col) return;
      let b = r.querySelector('.cgp-pin');
      if (!b) {
        b = el('button', 'cgp-pin', '📌');
        b.type = 'button';
        b.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const f = readFleetRow(r);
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
    if (showBar) bar.before(strip);
    let ssig = '';
    const STEPS = [5, 10, 15, 30, 60, 120, 240];
    const drawStrip = (c, groups, t, gsig) => {
      const pl = groups.filter((g) => g.pinned);
      strip.hidden = !pl.length;
      if (!pl.length) return;
      const maxAt = Math.max(...pl.map((g) => Math.max(...g.waves.map((f) => f.at), ...g.recsGo.map((f) => f.at))));
      const step = STEPS.find((m) => (maxAt - t) / 60000 / m <= 7) || 480;
      const span = Math.max(4, Math.ceil((maxAt - t + 120000) / (step * 60000))) * step * 60000;
      const x = (ms) => Math.max(0, Math.min(100, ((ms - t) / span) * 100));
      const s2 = JSON.stringify([span, c.lead, pl.map(gsig)]);
      if (s2 !== ssig) { ssig = s2; renderStrip(c, pl, span, step); }
      strip.querySelectorAll('[data-x]').forEach((m) => { m.style.left = x(Number(m.dataset.x)) + '%'; });
      strip.querySelectorAll('[data-x2]').forEach((m) => { m.style.right = (100 - x(Number(m.dataset.x2))) + '%'; });
      strip.querySelectorAll('[data-cd]').forEach((m) => { m.textContent = left(Number(m.dataset.cd) - t); });
    };
    const renderStrip = (c, pl, span, step) => {
      const head = el('div', 'cgp-atkbar-h');
      head.append(el('b', '', '⚔ Sledované útoky'), el('span', '', '· osa ' + Math.round(span / 60000) + ' min · upozornit'), leadInput(c), el('span', '', 'min předem'));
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
        const end = el('div', 'cgp-atkbar-end');
        end.append(act, un);
        const ln = el('div', 'cgp-atkbar-l');
        ln.append(lb, tr, end);
        return ln;
      });
      strip.replaceChildren(head, sc, ...lanes);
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
      return /attack/.test(mission) && /^[1-9]\d*:\d+:\d+$/.test(to) && at > t && from ? { to, from, at } : null;
    };
    if (send && showBar) {
      send.before(brief);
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
      brief.hidden = !b;
      if (!b) return;
      if (document.activeElement !== bAuto) bAuto.checked = c.auto;
      const g = groups.find((x) => x.to === b.to && (x.first.at < b.at - 5000 || x.hit));
      if (g) {
        bTitle.textContent = '♻ Na [' + b.to + '] už letí útok';
        bBig.textContent = g.done ? doneText(g) : '♻ Recyklátory se plánují k 1. vlně (dopad ' + clock(g.first.at) + ')' + (g.hit ? '' : ' · poslat v ' + clock(g.sendAt));
        bSub.textContent = 'Tento útok je další vlna; recyklátory pro něj znovu posílat nemusíš.';
        return;
      }
      const sec = c.recV ? flightSec(cgDist(xyz(b.from), xyz(b.to)), c.recV, fleetK()) : 1020;
      const deb = debrisRec(loadObj(SPYDB_KEY)[b.to], loadObj(UNITS_KEY), SHIP_EXTRA);
      const sendAt = recPlan(b.at, t, sec, c.lead).sendAt;
      bTitle.textContent = '♻ Recyklátory pro tento útok';
      bBig.textContent = (deb.n ? fmt(deb.n) + ' ks' : 'počet ?') + ' · let ' + left(sec * 1000) + ' · poslat v ' + clock(sendAt);
      bSub.textContent = 'dorazí ' + clock(sendAt + sec * 1000) + ', ' + Math.round((sendAt + sec * 1000 - b.at) / 1000) + ' s po bitvě · ' + (deb.debris > 0 ? 'trosky ~' + short(deb.debris) : 'trosky neznám (chybí špionáž cíle)') + (c.recV ? '' : ' · doba letu odhadem');
    };
    tick();
    setInterval(tick, 1000); // jen přepočet času z lišty a ze stránky, nic nenačítá
  }

  // ---------- Hlídka útoků (1.22.0): okno, zvuk, Discord, obnovení při nečinnosti; horní lišta (1.23.0) ----------
  // Obnovení stránky zakazuje pravidlo 7; autor uvedl souhlas podpory hry (2. 12. 2026). Výchozí vypnuté, zapnutí s potvrzením.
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
    b.title = nv ? 'Je nová verze ' + updState.ver + '. Klik: Nastavení → Aktualizace.' : 'CozmoGame Plus je aktivní. Klik pro nastavení.';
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
    const rows = bar ? [...bar.querySelectorAll('.fleet-row')].map(readFleetRow).filter(Boolean) : [];
    const hostile = mine.size ? incomingAttacks(rows, mine) : [];
    if (bar && mine.size) {
      const SEEN = 'cgplus:watchseen:' + UNI;
      let seen = {};
      try { seen = JSON.parse(localStorage.getItem(SEEN) || '{}'); } catch (e) { /* poškozené: začneme znovu */ }
      const now = Date.now();
      const r = newAttacks(hostile, seen, now);
      const store = () => { try { localStorage.setItem(SEEN, JSON.stringify(r.seen)); } catch (e) { /* plné úložiště */ } };
      store();
      if (r.fresh.length && cfg.hook) sendDiscord(cfg.hook, discordBody(r.fresh, UNI, now, names));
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
          ...r.open.slice(0, 5).map((f) => el('div', '', (names[f.to] ? names[f.to] + ' ' : '') + '[' + f.to + '] ← [' + f.from + '] · dopad ' + new Date(f.at).toLocaleTimeString('cs-CZ') + ' (za ' + Math.max(0, Math.round((f.at - now) / 60000)) + ' min)')),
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
    // Obnovení při nečinnosti a horní lišta. Nastavení čte každou sekundu: změna v Nastavení platí hned, bez F5.
    // Ne na Flotile a v Simulátoru, ne s otevřeným oknem doplňku, ne s rozepsaným textem.
    let wc = cfg;
    let last = Date.now();
    let paused = false;
    ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach((e) => addEventListener(e, () => { last = Date.now(); }, { passive: true, capture: true }));
    const busy = () => {
      const a = document.activeElement;
      if ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value) || [...document.querySelectorAll('textarea')].some((t) => t.value.trim())) return 'čeká · píšeš';
      return document.querySelector('.cgp-help, .cgp-set') ? 'čeká · okno' : '';
    };
    const showBar = () => { if (bar) bar.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    const pill = (cls, fn) => { const b = el('button', cls); b.type = 'button'; b.hidden = true; b.addEventListener('click', fn); return b; };
    let tick = () => {};
    const pAtk = pill('atk', showBar);
    pAtk.title = 'Cizí útok na tvou planetu. Klik ukáže lištu flotil.';
    const pRef = pill('ref', () => { if (!wc.refresh) { openSettings(); return; } paused = !paused; last = Date.now(); tick(); });
    const pFl = pill('fl', showBar);
    const pSnd = pill('snd', () => {
      try { localStorage.setItem(WATCH_KEY, JSON.stringify({ ...wc, sound: !wc.sound })); } catch (e) { return; }
      tick();
    });
    pSnd.title = 'Zvuk při útoku. Klik: ztlumit nebo zapnout. Tón a hlasitost: ⚙ Nastavení → Hlídka útoků.';
    const pDc = pill('dc', openSettings);
    pDc.title = 'Discord webhook je nastavený. Klik: Nastavení.';
    pDc.append(el('i', '', '●'), el('span', '', 'Discord'));
    const pUpd = pill('upd', () => window.open(REPO_RAW, '_blank', 'noopener'));
    pUpd.title = 'Na GitHubu je nová verze. Klik otevře instalaci v Tampermonkey.';
    const tb = el('div', 'cgp-tb');
    tb.append(pAtk, pRef, pFl, pSnd, pDc, pUpd);
    const wiki = document.querySelector('a[title="Wiki"]');
    const top = wiki && wiki.parentElement && wiki.parentElement.parentElement;
    if (top && top.children.length >= 2 && !document.querySelector('.cgp-tb')) top.insertBefore(tb, top.lastElementChild);
    tick = () => {
      wc = loadWatch();
      const now = Date.now();
      const hold = refreshHold(wc, PAGE, paused, busy());
      const left = wc.idleMin * 60000 - (now - last);
      if (!hold && left <= 0) { location.replace(location.href.split('#')[0]); return; } // načtení přes GET: nikdy znovu neodešle formulář
      if (!tb.isConnected) return;
      const off = loadSettings().off || {}; // přepínače lišty platí hned
      const atk = hostile.filter((f) => f.at > now).sort((a, b) => a.at - b.at);
      pAtk.hidden = off.tb_atk === true || !atk.length;
      if (atk.length) pAtk.textContent = '⚠ Útok na ' + (names[atk[0].to] || '[' + atk[0].to + ']') + ' za ' + fmtLeft((atk[0].at - now) / 1000) + (atk.length > 1 ? ' (+' + (atk.length - 1) + ')' : '');
      pRef.hidden = off.tb_ref === true;
      pRef.textContent = '⟳ ' + (hold || fmtLeft(left / 1000));
      pRef.className = 'ref' + (hold ? ' off' : left < 30000 ? ' soon' : '');
      pRef.title = !wc.refresh ? 'Obnovení stránky je vypnuté. Klik: Nastavení.' : paused ? 'Obnovení je pozastavené. Klik: spustit.' :
        'Stránka se obnoví po ' + wc.idleMin + ' min bez myši a klávesnice. Pohyb myši odpočet vrátí na začátek. Klik: pozastavit na této stránce.';
      const nx = ownNext(rows, mine, now);
      pFl.hidden = off.tb_fleet === true || !nx;
      if (nx) {
        pFl.textContent = '✈ ' + (nx.back ? 'návrat' : 'přílet') + ' za ' + fmtLeft((nx.at - now) / 1000);
        pFl.title = 'Nejbližší ' + (nx.back ? 'návrat' : 'přílet') + ' tvé flotily: [' + nx.from + '] → [' + nx.to + ']' + (nx.mission ? ' · ' + nx.mission : '') + '. Klik ukáže lištu flotil.';
      }
      pSnd.hidden = off.tb_snd === true;
      pSnd.textContent = wc.sound ? '🔊 ' + TONES[wc.tone][0] + ' ' + wc.vol + ' %' : '🔇 Zvuk vypnutý';
      pSnd.classList.toggle('off', !wc.sound);
      pDc.hidden = off.tb_dc === true || !wc.hook;
      pUpd.hidden = off.tb_upd === true || !updNewer();
      if (!pUpd.hidden) pUpd.textContent = '⬆ Nová verze ' + updState.ver;
    };
    tick();
    setInterval(tick, 1000); // jen čte stránku a hodiny; dotaz na server je jen samotné obnovení
  }

  // ---------- start ----------

  const run = (f) => { try { f(); } catch (e) { console.warn('[CozmoGame Plus]', e); } };
  if (PAGE === 'empire') run(empire); // ukládá data planet vždy, řádky „plný za“ jen se zapnutým „empire“
  if (PAGE === 'empire' && isOn('mines')) run(bestMines);
  if (PAGE === 'buildings' && isOn('mines')) run(recordMines);
  if (PAGE === 'buildings' && isOn('detail')) run(buildings);
  if ((PAGE === 'researches' || PAGE === 'researches/ships') && isOn('detail')) run(researches);
  if (PAGE === 'shipyard' && isOn('detail')) run(() => units(() => shipsData, 'selectShip', 'ship-detail')); // eslint-disable-line no-undef
  if (PAGE === 'defense' && isOn('detail')) run(() => units(() => defensesData, 'selectDefense', 'defense-detail')); // eslint-disable-line no-undef
  if (PAGE === 'galaxy') run(galaxy);
  if (inGame) run(topbar);
  if (inGame) run(() => { paintUpd(); updCheck(); }); // tichá kontrola nové verze na GitHubu
  // kompaktní seznam: jen třída na panelu, vzhled řeší CSS (.cgp-compact)
  if (inGame && isOn('compact')) run(() => planetLinks()[0]?.closest('aside')?.classList.add('cgp-compact'));
  if (inGame && isOn('planets')) run(planets); // až po empire(), aby kreslil čerstvá data
  if (inGame && isOn('timers')) run(timers);
  if (inGame && isOn('bar')) run(planetBar); // až po empire() a timers(), ať ukazuje čerstvý stav
  if (inGame && isOn('cargo')) run(cargoBack);
  if (inGame && isOn('plan')) run(planIcons);
  try { localStorage.removeItem('cgplus:attacks:' + UNI); localStorage.removeItem('cgplus:attackscan:' + UNI); } catch (e) { /* nevadí */ } // limit 6 útoků už neplatí (1.3.0)
  if (PAGE === 'notifications' && isOn('waves')) run(() => saveSpy([...document.querySelectorAll('details.spy-row')].map(readSpyRow)));
  if (PAGE === 'notifications' && isOn('spy')) run(spyTable);
  if (PAGE === 'notifications' && isOn('stats')) run(importStats);
  if (PAGE === 'fleet' && isOn('stats')) run(recordFuel);
  if (inGame && isOn('stats')) run(statsCard); // až po importStats, ať karta ukazuje čerstvá data
  if (PAGE === 'fleet' && isOn('waves')) run(saveFleetPage);
  if (PAGE === 'pirates' && isOn('waves')) run(savePirateTiers);
  if (PAGE === 'wiki' && isOn('waves')) run(savePirateLife);
  if (PAGE === 'fleet' && isOn('waves')) run(fleetTarget);
  if (PAGE === 'combat-simulator' && isOn('sim')) run(simButtons);
  if (PAGE === 'pirates' && isOn('waves')) run(pirateFlying);
  if (inGame && (isOn('atkp') || isOn('atkbar'))) run(attackPanel);
  if (inGame) run(watch); // hlídka útoků: bez webhooku a obnovování jen okno a zvuk
  if (PAGE === 'fleet' && isOn('sim')) run(fuelLearn);
  if (PAGE === 'fleet') run(waveTimer); // části odpočtu si zapíná sám (wt_*)
  if (PAGE === 'fleet' && isOn('waves')) run(fleetAttacks);
  if (PAGE === 'fleet' && isOn('guard')) run(fleetGuard);
  if (PAGE === 'fleet' && isOn('fsq')) run(fsGuard);
  if (PAGE === 'buildings' && isOn('fsq')) run(() => scanQueue('building'));
  if ((PAGE === 'researches' || PAGE === 'researches/ships') && isOn('fsq')) run(() => scanQueue('research'));
})();
