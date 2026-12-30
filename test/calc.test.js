// Spuštění: node test/calc.test.js
const assert = require('assert');
const { parseNum, fillHours, fmtDur, roiDays, waitFor } = require('../cozmo-plus.user.js');

// parseNum: české tečky jako oddělovač tisíců
assert.strictEqual(parseNum(' 38.587.723 '), 38587723);
assert.strictEqual(parseNum('0'), 0);
assert.ok(Number.isNaN(parseNum('—')));

// parseAmt: zkrácená čísla z lišty flotil (Aurora, 6. 12. 2026: „1,9B“ se četlo jako 19)
{
  const { parseAmt } = require('../cozmo-plus.user.js');
  assert.strictEqual(parseAmt('1,9B'), 1.9e9);
  assert.strictEqual(parseAmt('691M'), 691e6);
  assert.strictEqual(parseAmt(' 38,8K '), 38800);
  assert.strictEqual(parseAmt('2T'), 2e12);
  assert.strictEqual(parseAmt('38.587.723'), 38587723);
  assert.deepStrictEqual(['1.9B', '38.8K', '1,234T', '1.234T', '38,587,723'].map(parseAmt), [1.9e9, 38800, 1234e12, 1234e12, 38587723]); // hráč si ve hře volí 1.234,5 nebo 1,234.5
  assert.strictEqual(parseAmt('168549'), 168549);
  assert.ok(Number.isNaN(parseAmt('—')));
}

// fillHours: skutečná čísla z Impéria (Aurora, 12. 11. 2026)
assert.strictEqual(fillHours(38587723, 10240000, 833366), 0);           // Homelab přeplněný
assert.ok(Math.abs(fillHours(1010894, 2560000, 241471) - 6.415) < 0.01); // kolonie [8:449:11]
assert.strictEqual(fillHours(100000, 160000, 0), Infinity);             // bez těžby
assert.strictEqual(fillHours(5, 0, 10), Infinity);                       // chybějící sklad

// fmtDur
assert.strictEqual(fmtDur(0), 'PLNÝ');
assert.strictEqual(fmtDur(Infinity), '—');
assert.strictEqual(fmtDur(0.5), '30 m');
assert.strictEqual(fmtDur(6.415), '6 h 25 m');
assert.strictEqual(fmtDur(47.99), '2 d 0 h');
assert.strictEqual(fmtDur(1.999), '2 h 00 m');
assert.strictEqual(fmtDur(50), '2 d 2 h');
assert.ok(!/60 m/.test(fmtDur(47.999)), 'nesmí vypsat 60 minut');

// roiDays: důl na kov 28→29 z buildingsData (zisk 552035 − 484545 = 67490/h)
const d = roiDays({ metal: 4090689, crystal: 1022672, deuterium: 0 }, 67490, 'metal');
assert.ok(Math.abs(d - (4090689 + 1022672 * 1.5) / 67490 / 24) < 1e-9);
assert.ok(d > 3 && d < 4);
// krystal: kov se přepočte poměrem 2/3
assert.ok(Math.abs(roiDays({ metal: 300, crystal: 0, deuterium: 0 }, 200, 'crystal') - 1 / 24) < 1e-9);
assert.strictEqual(roiDays({ metal: 1 }, 0, 'metal'), Infinity);

// waitFor
const fill = { metal: { rate: 100, cap: 10000 }, crystal: { rate: 0, cap: 10000 }, deuterium: { rate: 50, cap: 100 } };
let w = waitFor({ metal: 500, crystal: 0, deuterium: 0 }, { metal: 1000, crystal: 0, deuterium: 0 }, fill);
assert.deepStrictEqual(w.missing, {});
assert.strictEqual(w.hours, 0);
w = waitFor({ metal: 1300, crystal: 0, deuterium: 0 }, { metal: 1000, crystal: 0, deuterium: 0 }, fill);
assert.strictEqual(w.missing.metal, 300);
assert.strictEqual(w.hours, 3);
w = waitFor({ metal: 0, crystal: 5, deuterium: 0 }, { metal: 0, crystal: 0, deuterium: 0 }, fill);
assert.strictEqual(w.hours, Infinity);
assert.strictEqual(w.reason, 'žádná těžba');
w = waitFor({ metal: 0, crystal: 0, deuterium: 500 }, { metal: 0, crystal: 0, deuterium: 0 }, fill);
assert.strictEqual(w.reason, 'malý sklad');

// levelCost: hodnoty z Kalkulačky nákladů hry (2026-11-12)
const { levelCost, rangeCost, rangeSeconds, msu } = require('../cozmo-plus.user.js');
assert.deepStrictEqual(levelCost('metal_mine', 29), { metal: 4090689, crystal: 1022672, deuterium: 0 });
assert.deepStrictEqual(levelCost('crystal_mine', 29), { metal: 5454252, crystal: 2045344, deuterium: 0 });
assert.deepStrictEqual(levelCost('deuterium_synthesizer', 11), { metal: 10379, crystal: 3459, deuterium: 0 });
assert.deepStrictEqual(levelCost('solar_plant', 2), { metal: 112, crystal: 45, deuterium: 0 });
assert.deepStrictEqual(levelCost('robotics_factory', 29), { metal: 107374182400, crystal: 32212254720, deuterium: 53687091200 });
assert.deepStrictEqual(levelCost('sensor_disruptor', 2), { metal: 625000, crystal: 1250000, deuterium: 625000 });
// Maják mimozemšťanů: úroveň 17 ze stránky Výzkum (2026-11-30)
assert.deepStrictEqual(levelCost('alien_beacon', 17), { metal: 131072000, crystal: 393216000, deuterium: 131072000 });
assert.strictEqual(levelCost('neznama', 3), null);
assert.strictEqual(levelCost('metal_mine', 0), null);

// rangeCost: 28 → 29 = jedna úroveň = kotva ze hry
const anchor = { metal: 4090689, crystal: 1022672, deuterium: 0 };
assert.deepStrictEqual(rangeCost('metal_mine', 28, 29, anchor), anchor);
// 28 → 30 = L29 + L30
const l30 = levelCost('metal_mine', 30);
assert.deepStrictEqual(rangeCost('metal_mine', 28, 30, anchor), { metal: 4090689 + l30.metal, crystal: 1022672 + l30.crystal, deuterium: 0 });
// sleva planety 10 % se přenese na další úrovně
const cheap = rangeCost('metal_mine', 28, 30, { metal: 4090689 * 0.9, crystal: 1022672 * 0.9, deuterium: 0 });
assert.ok(Math.abs(cheap.metal - (4090689 + l30.metal) * 0.9) < 2);
assert.strictEqual(rangeCost('metal_mine', 28, 28, anchor), null);

// rangeSeconds: 1 úroveň = přesně čas hry, 2 úrovně = t + t·f
assert.strictEqual(rangeSeconds('metal_mine', 476, 1), 476);
assert.strictEqual(rangeSeconds('metal_mine', 476, 2), 476 + 714);
assert.strictEqual(rangeSeconds('neznama', 100, 3), 300);

// msu
assert.strictEqual(msu({ metal: 1000, crystal: 1000, deuterium: 1000 }), 5500);

// výzkumy z kalkulačky hry (2026-11-12)
assert.deepStrictEqual(levelCost('energy_technology', 20), { metal: 0, crystal: 419430400, deuterium: 209715200 });
assert.deepStrictEqual(levelCost('expedition_technology', 11), { metal: 9975770, crystal: 13301026, deuterium: 8313141 });
assert.deepStrictEqual(levelCost('expedition_technology', 20), { metal: 14743109761, crystal: 19657479681, deuterium: 12285924801 });
assert.deepStrictEqual(levelCost('interplanetary_resource_optimization', 11), { metal: 24576000, crystal: 12288000, deuterium: 6144000 });
assert.deepStrictEqual(levelCost('ship_death_star', 20), { metal: 2621440000, crystal: 1730150400, deuterium: 891289600 });
assert.strictEqual(rangeSeconds('ship_cruiser', 10, 2), 30);
// energetická technologie 9 → 10 ze hry = kotva
assert.deepStrictEqual(rangeCost('energy_technology', 9, 10, { metal: 0, crystal: 409600, deuterium: 204800 }), { metal: 0, crystal: 409600, deuterium: 204800 });

// fmtDur pod minutu v sekundách
assert.strictEqual(fmtDur(10 / 3600), '10 s');
assert.strictEqual(fmtDur(59.5 / 3600), '60 s');

// projectStock (seznam planet)
const { projectStock } = require('../cozmo-plus.user.js');
assert.strictEqual(projectStock(1000, 100, 10000, 2), 1200);          // roste podle produkce
assert.strictEqual(projectStock(9900, 100, 10000, 5), 10000);        // nepřeteče sklad
assert.strictEqual(projectStock(38587723, 833366, 10240000, 3), 38587723); // přeplněný zůstane
assert.strictEqual(projectStock(500, 0, 10000, 9), 500);             // bez těžby
assert.strictEqual(projectStock(500, 100, 10000, -1), 500);          // hodiny šly pozpátku: nic
assert.ok(Number.isNaN(projectStock(undefined, 1, 1, 1)));

// srvMs
const { srvMs, parseClock } = require('../cozmo-plus.user.js');
assert.strictEqual(srvMs('2026-11-12 18:51:35'), Date.UTC(2026, 10, 12, 18, 51, 35));
assert.ok(Number.isNaN(srvMs('12.11 18:51')));

// parseClock
assert.strictEqual(parseClock('0:09:41'), 581);
assert.strictEqual(parseClock('7:12:00'), 25920);
assert.strictEqual(parseClock('1:02:03:04'), 93784);
assert.strictEqual(parseClock('1d 2h 3m 4s'), 93784);
assert.strictEqual(parseClock('10m 26s'), 626);
assert.strictEqual(parseClock('1d 02:03:04'), 93784);
assert.ok(Number.isNaN(parseClock('—')));

// fmtLeft + parseCountdowns (časovače planet)
const { fmtLeft, parseCountdowns } = require('../cozmo-plus.user.js');
assert.strictEqual(fmtLeft(252), '4:12');
assert.strictEqual(fmtLeft(4060), '1:07:40');
assert.strictEqual(fmtLeft(2 * 86400 + 3 * 3600 + 4 * 60 + 5), '2d 3:04:05');
assert.strictEqual(fmtLeft(-5), '0:00');
const src = `makeCountdown(\n    "2026-11-12T19:51:27+00:00",\n    "2026-11-12T19:35:36+00:00",\n    'overview-building-countdown',\n    'overview-building-progress'\n);\nmakeCountdown("2026-11-12T20:15:50+00:00", "2026-11-12T19:46:17+00:00", 'overview-research-countdown', 'x');\noverviewTextCountdown('overview-forfeit-countdown');`;
assert.deepStrictEqual(parseCountdowns(src), { building: Date.parse('2026-11-12T19:51:27Z'), research: Date.parse('2026-11-12T20:15:50Z') });
assert.deepStrictEqual(parseCountdowns('nic'), {});

// N6: vlastní kurz
const { setRatio, RATIO } = require('../cozmo-plus.user.js');
assert.strictEqual(setRatio({ metal: 0, crystal: 1, deuterium: 1 }), false); // nula neprojde
assert.strictEqual(setRatio({ metal: '3', crystal: 1, deuterium: 1 }), false); // text neprojde
assert.strictEqual(setRatio({ metal: 1000, crystal: 1, deuterium: 1 }), false); // nad 100 neprojde
assert.deepStrictEqual(RATIO, { metal: 3, crystal: 2, deuterium: 1 });
assert.strictEqual(setRatio({ metal: 2, crystal: 1, deuterium: 1 }), true);
assert.strictEqual(msu({ metal: 100, crystal: 100, deuterium: 100 }), 500);
assert.ok(Math.abs(roiDays({ metal: 0, crystal: 240, deuterium: 0 }, 20, 'metal') - 1) < 1e-9); // 240 kr = 480 kov / 20 / 24
setRatio({ metal: 3, crystal: 2, deuterium: 1 });
assert.strictEqual(msu({ metal: 1000, crystal: 1000, deuterium: 1000 }), 5500);

// atkChipState – štítek skryté buňky útoků
{
  const { atkChipState } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(atkChipState([[100, 300], [200]], 150), { n: 2, at: 200 });
  assert.deepStrictEqual(atkChipState([[100], [200]], 250), { n: 0, at: 0 });
  assert.deepStrictEqual(atkChipState([], 0), { n: 0, at: 0 });
}
// atkEpoch – vracející se flotila ze STARŠÍHO útoku na stejný cíl nesmí schovat nabídku recyklátorů (chyba 1.28.0)
{
  const { atkEpoch } = require('../cozmo-plus.user.js');
  const T = '5:432:2';
  const isRec = (f) => !f.atk && /trosek/i.test(f.mission);
  const row = (id, atk, back, mission) => ({ id, to: T, atk, back, mission: mission || (atk ? 'Útok' : 'Sběr trosek') });
  // starý útok A a starý sběr R se vracejí, nové vlny W1 a W2 letí
  const rows = [row('A', true, true), row('R', false, true), row('W1', true, false), row('W2', true, false)];
  const ep = atkEpoch({}, rows, new Set([T]), isRec);
  assert.deepStrictEqual(ep, { [T]: ['W1', 'W2'] }, 'staré A a R nepatří k nové sadě');
  // W1 dopadla a vrací se, W2 letí, recyklátor Q letí → W1 i Q patří k sadě
  const rows2 = [row('A', true, true), row('W1', true, true), row('W2', true, false), row('Q', false, false)];
  assert.deepStrictEqual(atkEpoch(ep, rows2, new Set([T]), isRec), { [T]: ['W1', 'W2', 'Q'] });
  // na cíl už žádný útok neletí → cíl zapomene
  assert.deepStrictEqual(atkEpoch(ep, rows2, new Set(), isRec), {});
  // W1 jsme nikdy neviděli letět tam (hra zavřená do dopadu) → nepatří k sadě, nabídka se raději ukáže
  assert.deepStrictEqual(atkEpoch({}, rows2, new Set([T]), isRec), { [T]: ['W2', 'Q'] });
  // poškozená uložená data a řádek bez id
  assert.deepStrictEqual(atkEpoch({ [T]: 'x' }, [row('', true, false)], new Set([T]), isRec), { [T]: [] });
}
// afterSpy – vracející se útok, který dopadl PŘED špionáží, už je ve špionáži započtený (chyba 1.28.0, [4:90:8])
{
  const { afterSpy } = require('../cozmo-plus.user.js');
  const imp = { old: 1000, new: 3000 };
  const spyT = 2000;
  assert.strictEqual(afterSpy({ id: 'old', back: true }, imp, spyT), false, 'dopadl před špionáží');
  assert.strictEqual(afterSpy({ id: 'new', back: true }, imp, spyT), true, 'dopadl po špionáži');
  assert.strictEqual(afterSpy({ id: 'x', back: true }, imp, spyT), false, 'dopad neznám = starý útok');
  assert.strictEqual(afterSpy({ id: 'old', back: false }, imp, spyT), true, 'letící vlna platí vždy');
  assert.strictEqual(afterSpy({ id: 'old', back: true }, imp, NaN), true, 'bez špionáže beru vše jako dřív');
  // starý útok, který doplněk neviděl letět tam: dopad = návrat − doba letu (est)
  assert.strictEqual(afterSpy({ id: 'x', back: true }, imp, spyT, () => 2500), true, 'odhad dopadu po špionáži');
  assert.strictEqual(afterSpy({ id: 'x', back: true }, imp, spyT, () => 1500), false, 'odhad dopadu před špionáží');
  assert.strictEqual(afterSpy({ id: 'old', back: true }, imp, spyT, () => 9999), false, 'zapamatovaný dopad má přednost');
  assert.strictEqual(afterSpy({ id: 'r', back: true }, { r: -3000 }, spyT, () => 9999), false, 'odvolaný útok nic nevzal');
  assert.strictEqual(afterSpy({ id: 'r', back: true }, { r: -3000 }, NaN), false, 'odvolaný útok ani bez špionáže');
  // odvolaný útok až po druhém čtení; jedno neúplné čtení lišty ho neoznačí
  const { recalled, ratioOk } = require('../cozmo-plus.user.js');
  const seen = new Map(), bk = { id: 'r', back: true }, go = { id: 'r', back: false };
  assert.strictEqual(recalled(seen, bk, 100000, 1000), 'ask');
  assert.strictEqual(recalled(seen, bk, 100000, 2000), '', 'moc brzy');
  assert.strictEqual(recalled(seen, go, 100000, 2500), '', 'letí tam: zapomenout');
  assert.strictEqual(recalled(seen, bk, 100000, 4000), 'ask', 'počítá se znovu');
  assert.strictEqual(recalled(seen, bk, 100000, 6500), 'yes');
  assert.strictEqual(recalled(new Map(), bk, 4000, 6500), '', 'už dopadl, normální návrat');
  assert.strictEqual(recalled(new Map(), bk, undefined, 6500), '', 'dopad neznám');
  assert.ok(ratioOk({ metal: 3, crystal: 2, deuterium: 1 }));
  assert.ok(!ratioOk({ metal: 300, crystal: 2, deuterium: 1 }) && !ratioOk({ metal: '3', crystal: 2, deuterium: 1 }) && !ratioOk(null), 'kurz mimo rozsah');
  // 1.40.0: útok, který už je doma, z lišty zmizel, ale kořist vzal
  const { homeHits, pirOld } = require('../cozmo-plus.user.js');
  const rec = { hit: { b: [3000, 50], a: [2500, null], early: [1500, 9], bar: [2600, 9], fly: [9000, 9], x: 'rozbité' } };
  assert.deepStrictEqual(homeHits(rec, 2000, new Set(['bar']), 4000).map((x) => x[0]), ['a', 'b'], 'jen dopadlé po špionáži, mimo lištu, podle času');
  assert.deepStrictEqual(homeHits(undefined, 2000, new Set(), 4000), []);
  // pirát starý 10 min v 12:00 se usadil v 11:50: zpráva z 11:00 je o jiném, z 11:55 o něm
  const h = 3600000, m = 60000;
  assert.strictEqual(pirOld(11 * h, 12 * h, 10), true);
  assert.strictEqual(pirOld(11 * h + 55 * m, 12 * h, 10), false);
  assert.strictEqual(pirOld(11 * h + 49 * m, 12 * h, 10), false, 'zaokrouhlené minuty nevadí');
  assert.strictEqual(pirOld(11 * h, null, null), false, 'věk neznám');
  // backImpact: [1:333:16] → [1:333:10] = 1000 + 5·6 = 1030; nejpomalejší loď určí dobu letu (k = 5, 100 %)
  const { backImpact, flightSec } = require('../cozmo-plus.user.js');
  const f0 = { back: true, at: 10000000, from: '1:333:16', to: '1:333:10', shipN: { small_cargo: 5, large_cargo: 2 } };
  assert.strictEqual(backImpact(f0, { small_cargo: 10000, large_cargo: 7500 }, 5), 10000000 - flightSec(1030, 7500, 5) * 1000);
  assert.ok(isNaN(backImpact(f0, { small_cargo: 10000 }, 5)), 'rychlost některé lodi neznám');
  assert.ok(isNaN(backImpact({ ...f0, shipN: {} }, { small_cargo: 1 }, 5)), 'lodě neznám');
  // [4:90:8] 5,95M, kořist 62,5 %: letí 455 MT (unese vše) nebo jen 200 MT (zbytek zůstane dalším vlnám)
  const { lootWaves } = require('../cozmo-plus.user.js');
  const u = { small_cargo: 8300, large_cargo: 41500, pathfinder: 10000 };
  const full = lootWaves(5950000, 0.625, u, 3, [455 * 8300]);
  assert.ok(Math.abs(full[0].loot - 3718750) < 1 && full[0].over < 1, '455 MT unese celou 1. vlnu');
  assert.ok(Math.abs(full[1].loot - 0.625 * (5950000 - 3718750)) < 1, '2. vlna z toho, co zbylo');
  const part = lootWaves(5950000, 0.625, u, 3, [200 * 8300]);
  assert.ok(Math.abs(part[0].loot - 1660000) < 1 && Math.abs(part[0].over - (3718750 - 1660000)) < 1, '200 MT: chybí zbytek');
  assert.ok(Math.abs(part[1].loot - 0.625 * (5950000 - 1660000)) < 1 && part[1].loot > full[1].loot, '2. vlna je větší');
}
// lootWaves – skutečná špionáž [8:450:6] z 21. 11. 2026, vlna 1 = tlačítko Kořist ve hře
const { lootWaves } = require('../cozmo-plus.user.js');
const U = { small_cargo: 9080, large_cargo: 45400, pathfinder: 16480 };
const lw = lootWaves(718043363, 0.725, U, 10);
assert.strictEqual(lw.length, 10);
assert.deepStrictEqual(lw[0].need, { small_cargo: 57333, large_cargo: 11467, pathfinder: 31589 });
assert.strictEqual(lw[1].need.large_cargo, 3154);
assert.strictEqual(lw[2].need.large_cargo, 868);
assert.strictEqual(lw[9].need.large_cargo, 1);
assert.ok(Math.abs(lw.reduce((s, w) => s + w.loot, 0) - 718043363 * (1 - Math.pow(0.275, 10))) < 1);
assert.deepStrictEqual(lootWaves(0, 0.5, U), []);
assert.deepStrictEqual(lootWaves(1000, 0, U), []);
assert.deepStrictEqual(lootWaves(NaN, 0.5, U), []);
assert.ok(Number.isNaN(lootWaves(1000, 0.5, { large_cargo: 0 }, 1)[0].need.large_cargo));

// vlny, které už letí: vezmou nejvýš svou nosnost, zbytek zůstane dalším vlnám
const lc = lootWaves(1000, 0.5, { large_cargo: 100 }, 3, [200]);
assert.strictEqual(lc.length, 3);
assert.strictEqual(lc[0].sent, true);
assert.strictEqual(lc[0].loot, 200); // chtěla 500, unese 200
assert.strictEqual(lc[0].over, 300);
assert.strictEqual(lc[1].sent, false);
assert.strictEqual(lc[1].loot, 400); // 50 % z 800
assert.strictEqual(lc[1].need.large_cargo, 4);
assert.strictEqual(lootWaves(1000, 0.5, U, 2, [null])[0].loot, 500); // nosnost neznám = bez limitu
assert.strictEqual(lootWaves(1000, 0.5, U, 2, [9999])[0].over, 0); // nosnost stačí
assert.strictEqual(lootWaves(1000, 0.5, U, 1, [100, 100]).length, 2); // letících vln víc než n
const { fleetCap } = require('../cozmo-plus.user.js');
assert.strictEqual(fleetCap({ small_cargo: 59250 }, { small_cargo: 9080 }), 537990000);
assert.strictEqual(fleetCap({ small_cargo: 2, cruiser: 1 }, { small_cargo: 9080, cruiser: 1318 }), 19478);
assert.strictEqual(fleetCap({ cruiser: 1 }, { small_cargo: 9080 }), null); // neznámá loď
assert.strictEqual(fleetCap({}, { small_cargo: 9080 }), null);

// svoz na planetu: nejdřív zdroj, který pokryje nejvíc; nikdy víc, než chybí nebo než zdroj má
const { haulPlan } = require('../cozmo-plus.user.js');
const hp = haulPlan({ metal: 100, crystal: 50, deuterium: 0 }, [
  { id: 'a', avail: { metal: 30, crystal: 50, deuterium: 9 } },
  { id: 'b', avail: { metal: 200, crystal: 0, deuterium: 0 } },
  { id: 'c', avail: { metal: 0, crystal: 0, deuterium: 0 } },
], 3);
assert.deepStrictEqual(hp.picks.map((x) => x.id), ['b', 'a']);
assert.deepStrictEqual(hp.picks[0].take, { metal: 100, crystal: 0, deuterium: 0 });
assert.deepStrictEqual(hp.picks[1].take, { metal: 0, crystal: 50, deuterium: 0 });
assert.deepStrictEqual(hp.left, { metal: 0, crystal: 0, deuterium: 0 });
const hp2 = haulPlan({ metal: 100, crystal: 0, deuterium: 0 }, [{ id: 'a', avail: { metal: 40, crystal: 0, deuterium: 0 } }, { id: 'b', avail: { metal: 30, crystal: 0, deuterium: 0 } }], 1);
assert.strictEqual(hp2.picks.length, 1); // strop počtu zdrojů
assert.strictEqual(hp2.left.metal, 60);
assert.deepStrictEqual(haulPlan({ metal: 0, crystal: 0, deuterium: 0 }, [{ id: 'a', avail: { metal: 9, crystal: 9, deuterium: 9 } }]).picks, []);
assert.deepStrictEqual(haulPlan({ metal: 5, crystal: 0, deuterium: 0 }, []).left, { metal: 5, crystal: 0, deuterium: 0 });

// úroveň budovy z buňky Impéria
const { parseLevel } = require('../cozmo-plus.user.js');
assert.strictEqual(parseLevel('35'), 35);
assert.strictEqual(parseLevel('  35 \n  +1 '), 36);
assert.strictEqual(parseLevel('0'), 0);
assert.ok(Number.isNaN(parseLevel('—')));
assert.ok(Number.isNaN(parseLevel(null)));

// statistiky: zprávy expedic a sběru (texty ze hry 21. 11. 2026)
const { parseExpedition, parseHarvest, emptyDay, fixDay, addStat, sumDays, dayTotal, shiftDay } = require('../cozmo-plus.user.js');
// Zpráva hry jako strom ikon: za každou .resource-icon / .ship-icon je číslo. Hra nulovou surovinu vynechá a jazyk i oddělovač tisíců si hráč volí.
const ico = (cls, n, tip) => ({ cls: cls.split(' '), getAttribute: () => tip || null, classList: cls.split(' '), nextElementSibling: { textContent: n } });
const boxOf = (list, more) => ({ querySelector: (q) => list.find((x) => q.slice(1).split('.').every((c) => x.cls.includes(c))) || null, querySelectorAll: (q) => (q === '.p-3' ? more || [] : list.filter((x) => x.cls.includes(q.slice(1)))) });
const R3 = (m, c, d) => [['metal', m], ['crystal', c], ['deuterium', d]].filter((x) => x[1]).map((x) => ico('resource-icon ' + x[0], x[1]));
const harvest = (got, left = []) => boxOf([], [boxOf([ico('ship-icon recycler', '10.000')]), boxOf(got), boxOf(left)]);
const ex1 = parseExpedition('Expedice našla lodě na [8:252:16]', boxOf([ico('ship-icon small_cargo', '16.196', 'Malá nákladní'), ico('ship-icon large_cargo', '5.398', 'Velká nákladní'), ico('ship-icon espionage_probe', '53.989', 'Špionážní sonda')]));
assert.strictEqual(ex1.o, 'ships');
assert.deepStrictEqual(ex1.ships, { 'Malá nákladní': 16196, 'Velká nákladní': 5398, 'Špionážní sonda': 53989 });
assert.strictEqual(ex1.sv, 16196 * 4000 + 5398 * 12000 + 53989 * 1000);
assert.strictEqual(ex1.metal, 0);
const ex2 = parseExpedition('Expedice našla suroviny na [8:252:16]', boxOf(R3('519.231.825')));
assert.strictEqual(ex2.o, 'res');
assert.strictEqual(ex2.metal, 519231825);
assert.strictEqual(parseExpedition('Expedition found resources', boxOf(R3(0, '519,231,825'))).crystal, 519231825, 'jiný jazyk a čárky v číslech');
const dmEx = parseExpedition('Expedice našla Temnou hmotu na [8:252:16]', boxOf([ico('resource-icon dark-matter', '1.811 Temná hmota')]));
assert.deepStrictEqual([dmEx.o, dmEx.dm], ['dm', 1811]);
const boss = parseExpedition('Velitel nalezen na [8:252:16]', boxOf([ico('ship-icon recycler', ' Velitel Recyklátor Max. potenciál: úroveň 10 ', 'Recyklátor')]));
assert.deepStrictEqual([boss.o, boss.ships, boss.sv], ['other', {}, 0], 'velitel není nalezená loď');
assert.strictEqual(parseExpedition('Expediční zpráva z [2:77:16]', boxOf([]), true).o, 'nothing');
assert.strictEqual(parseExpedition('Mimozemské znalosti objeveny', boxOf([])).o, 'tech');
assert.strictEqual(parseExpedition('Expedice narazila na piráty', boxOf([])).o, 'other');
assert.deepStrictEqual(parseHarvest(harvest(R3('248.292.850', '106.106.000', '234.000'))), { metal: 248292850, crystal: 106106000, deuterium: 234000 });
assert.deepStrictEqual(parseHarvest(harvest(R3('248.292.850', '106.106.000'), R3('5', '6', '7'))), { metal: 248292850, crystal: 106106000, deuterium: 0 }, 'trosky bez deuteria; zbývající trosky se nepočítají');
assert.deepStrictEqual(parseHarvest(harvest(R3('248,292,850', '106,106,000', '234,000'))), { metal: 248292850, crystal: 106106000, deuterium: 234000 }, 'čárky v číslech');
assert.strictEqual(parseHarvest(harvest([], R3('5', '6'))), null, 'nic nesesbíráno');
assert.strictEqual(parseHarvest(boxOf([])), null);
const day = emptyDay();
addStat(day, 'e', ex1); addStat(day, 'e', ex2);
addStat(day, 'r', { metal: 100, crystal: 50, deuterium: 10, loss: 20 });
addStat(day, 'f', { deuterium: 4 });
assert.strictEqual(day.e.n, 2);
assert.deepStrictEqual(day.e.o, { ships: 1, res: 1 });
const tot = dayTotal(day);
assert.strictEqual(tot.metal, 519231925);
assert.strictEqual(tot.deuterium, 6); // 10 − 4 spotřeba
assert.strictEqual(tot.n, 3);
const two = sumDays([day, fixDay(JSON.parse(JSON.stringify(day)))]);
assert.strictEqual(two.e.ships['Malá nákladní'], 32392);
assert.strictEqual(two.f.deuterium, 8);
assert.deepStrictEqual(fixDay(null), emptyDay());
assert.deepStrictEqual(fixDay({ e: { n: 'x', metal: 5 } }).e.n, 0); // špatný typ → výchozí hodnota
assert.strictEqual(shiftDay('2026-11-01', -1), '2026-10-31');
assert.strictEqual(shiftDay('2026-12-31', 1), '2027-01-01');

// piráti: životnost z Wiki a odlet podle věku ve zprávě
const { pirateEnd, parseLife, PIRATE_LIFE } = require('../cozmo-plus.user.js');
assert.deepStrictEqual(parseLife('1h 34m - 1h 50m'), [94, 110]);
assert.deepStrictEqual(parseLife('3h - 3h 16m'), [180, 196]);
assert.strictEqual(parseLife('—'), null);
assert.strictEqual(parseLife('2h - 1h'), null);
const pe = pirateEnd(srvMs('2026-11-21 13:31:28'), 58, PIRATE_LIFE.drobny); // [8:450:6], (t), věk 58m
assert.strictEqual(new Date(pe[0]).toISOString().slice(11, 19), '14:07:28');
assert.strictEqual(new Date(pe[1]).toISOString().slice(11, 19), '14:23:28');

// czDateTime
const { czDateTime } = require('../cozmo-plus.user.js');
assert.strictEqual(czDateTime('2026-11-12 19:09:22'), '12. 11. 2026 19:09:22');
assert.strictEqual(czDateTime('2026-01-05 00:00:00'), '5. 1. 2026 00:00:00');
assert.strictEqual(czDateTime('12.11 18:51:35'), '12.11 18:51:35');

// hasAcs (1.11.1): „ACS“ z tlačítka „Vytvořit svaz“ není svaz (lišta flotil 21. 11. 2026, každý útok má to tlačítko)
{
  const { hasAcs } = require('../cozmo-plus.user.js');
  const btn = '\n                    ACS\n                ';
  assert.strictEqual(hasAcs('\n Útok\n ' + btn + '\n [8:449:10] 1,6K [8:432:7]', btn), false);
  assert.strictEqual(hasAcs('Útok ACS [8:449:10] 95,5K [8:432:7]', ''), true);
  assert.strictEqual(hasAcs('Útok [8:449:10]', ''), false);
  assert.strictEqual(hasAcs('', undefined), false);
  // dvě tlačítka: mobilní (jen ikona, prázdný text) a počítačové („ACS“)
  assert.strictEqual(hasAcs('\n Útok\n ' + btn + '\n [8:449:10]', ['\n  \n', btn]), false);
}

// Podíl trosek, načasování recyklátorů a nejvýnosnější pirát (1.62.0)
{
  const { debPct, recWhen, raidPlan, parseApi, battleDebris, debrisRec, flightSec, cgDist } = require('../cozmo-plus.user.js');
  const t = Date.UTC(2026, 11, 26, 23, 50), pir = (n, pct, at = t) => ({ pir: { n, lim: 60, pct, t: at } }), pct = (...x) => debPct(...x).pct;
  assert.strictEqual(pct({}, '', '1:2:3', t), 70);
  assert.strictEqual(pct(pir(32, 70), 'pir', 'x', t), 70);
  // skutečné zprávy z 26. 12. 2026 23:53–23:58: 68, 66, 64, 62, 60 %
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((h) => pct(pir(59, 70), 'pir', 'x', t, 0, h)), [70, 68, 66, 64, 62, 60]);
  assert.deepStrictEqual([0, 1, 40].map((h) => pct(pir(62, 64), 'pir', 'x', t, 0, h)), [64, 62, 20], 'za limitem, nejmíň 20 %');
  assert.strictEqual(pct(pir(62, 69), 'pir', 'x', t, 5), 64, 'stránka ukazuje i Bojovou analýzu, tu přičítá výpočet trosek');
  assert.strictEqual(pct(pir(62, 64), 'pir', 'x', t + 11 * 60000), 70, 'po půlnoci UTC zase plné trosky');
  assert.strictEqual(pct(pir(62, 64), '', 'x', t), 70, 'limit platí jen pro piráty');
  assert.strictEqual(pct(pir(62, 64), 'post', 'x', t), 70, 'základna má vždy plnou míru');
  // Piráti dnes: hra počítá při dopadu a každého piráta jednou. Smyšlená stránka: 65/60, příští za 58 %.
  {
    const { pirHits } = require('../cozmo-plus.user.js'), T = Date.UTC(2026, 5, 10, 22, 15, 0), m = 6e4, o = { pir: { n: 65, lim: 60, pct: 58, t: T } };
    const imp = [['1:1:1', T - 3 * m], ['1:1:1', T + m], ['1:2:2', T - m], ['1:2:2', T + 5], ['1:3:3', T + 12e3], ['1:4:4', T + 3 * m], ['1:5:5', T + 5 * m], ['1:6:6', T + 7 * m], ['1:7:7', T + 110 * m]];
    const at = (now, c) => pirHits(imp, T, now, c), p = (now, c) => { const h = at(now, c); return pct(o, 'pir', c, now, 0, h.hits, h.rep); };
    assert.deepStrictEqual([at(T).landed, at(T).all], [0, 4], 'letící se nepočítají, dokud nedopadnou; druhá vlna a dopad po půlnoci vůbec');
    assert.strictEqual(pct(o, 'pir', '', T, 0, at(T).landed), 58, 'stejně jako stránka Piráti');
    assert.strictEqual(at(T + 13e3).landed, 1);
    assert.strictEqual(pct(o, 'pir', '', T + 13e3, 0, at(T + 13e3).landed), 56);
    assert.deepStrictEqual(['1:3:3', '1:4:4', '1:5:5'].map((c) => p(T, c)), [58, 56, 54], 'procenta podle pořadí dopadu');
    assert.deepStrictEqual([p(T, '1:2:2'), p(T, '1:1:1')], [60, 58], 'druhá vlna se nepočítá, platí míra posledního započítaného');
    assert.deepStrictEqual(pirHits([['1:1:1', T - 23 * 60 * m], ['1:1:1', T + m], ['', T], ['x', NaN]], T, T, '1:1:1'), { landed: 0, all: 1, hits: 0, rep: false }, 'včerejší zásah se nepočítá');
    const { pirReal } = require('../cozmo-plus.user.js'), at0 = T - 10 * m;
    const spy = { '2:1:1': { king: true, fleet: 5, def: 0, at: at0 }, '2:2:2': { fleet: 0, def: 0, at: at0 }, '2:3:3': { fleet: 9, def: 0, at: at0 }, '2:4:4': { fleet: 0, def: 0, at: T - 3 * 864e5 }, '2:5:5': { fleet: 0, def: 0, at: T + m }, '2:6:6': { fleet: null, def: null, at: at0 } };
    const all = ['2:1:1', '2:2:2', '2:3:3', '2:4:4', '2:5:5', '2:6:6', '2:7:7', '2:8:8'].map((c) => [c, T]);
    assert.deepStrictEqual(pirReal(all, [['2:7:7', T - 400], ['2:8:8', T - 60 * m]], spy).map(([c]) => c), ['2:3:3', '2:4:4', '2:5:5', '2:6:6', '2:8:8'], 'krále a zničeného piráta (špionáž nebo zpráva s troskami 0) hra nepočítá');
  }
  const map = { map: { '4:100:16': [7, t], '4:74:16': [0, t] } };
  assert.deepStrictEqual(['4:100:16', '4:74:16', '1:1:16'].map((c) => pct(map, 'ali', c, t)), [77, 70, 70]);
  const ev = { ev: [[t - 1000, t + 36e5, 90]] };
  assert.deepStrictEqual([pct(ev, '', 'x', t), pct(ev, '', 'x', t + 36e5), pct({ ...ev, ...map }, 'ali', '4:100:16', t), pct({ ...ev, ...pir(62, 64, t - 5 * 36e5) }, 'pir', 'x', t)], [90, 70, 97, 84], 'událost platí jen ve svém čase');
  [{ pir: null }, { pir: { n: 'x' } }, { map: 5 }, { ev: 'x' }, { ev: [null, [1]] }, { pir: { n: 1e9, lim: 0, pct: 1e9, t } }].forEach((o) => ['', 'pir', 'ali'].forEach((k) => { const p = pct(o, k, 'x', t); assert.ok(p >= 20 && p <= 100, 'vadná data: ' + p); }));

  // pomalý útok: recyklátory až po něm; rychlý útok: recyklátory můžou letět první. Vždy dorazí po bitvě.
  const now = 1e9;
  assert.deepStrictEqual(recWhen({ atk: 4000, rec: 1000, now }), { k: 'after', sec: 3010 });
  assert.deepStrictEqual(recWhen({ atk: 600, rec: 1000, now }), { k: 'first', sec: 390 });
  assert.deepStrictEqual(recWhen({ atk: 600, rec: 1000, now, flyRec: now + 900000 }), { k: 'atkBy', at: now + 290000, recAt: now + 900000 });
  assert.strictEqual(recWhen({ atk: 600, rec: 1000, now, flyRec: now + 600000 }).k, 'late');
  assert.strictEqual(recWhen({ atk: 600, rec: 1000, now, flyAtk: now + 2e6 }).at, now + 2e6 - 1e6 + 10000);
  assert.strictEqual(recWhen({ atk: 600, rec: 1000, now, flyAtk: now + 5000 }).at, now, 'pozdě = hned');
  assert.deepStrictEqual([1, -1].map((x) => recWhen({ now, flyAtk: now + 5000, flyRec: now + 5000 + x }).k), ['ok', 'early']);
  assert.ok([{ atk: 0, rec: 5 }, { atk: 5, rec: 0 }, { atk: 0, rec: 0, flyAtk: now + 1 }].every((x) => recWhen({ now, ...x }) === null), 'neznámá rychlost = nic netvrdit');

  // žebříček: nejbližší planeta, ze které to jde vyhrát; loď podle zisku za hodinu, ne podle nejmenších ztrát
  const tech = { weapons: 20, shield: 20, armour: 20, hyperspace: 10, commanders: {}, ship_research: {} }, speeds = { battleship: 60000, death_star: 1364, recycler: 18000 };
  const x = { def: { light_fighter: 200000, small_cargo: 30000 }, techD: {}, loot: 1e8, to: [1, 10, 5], tech, speeds, fk: 3, gal: 4, f: 0.7, rate: 70, k: 10,
    mine: [{ id: 'daleko', c: [2, 10, 5], ships: { battleship: 500000, death_star: 1000 } }, { id: 'blizko', c: [1, 12, 5], ships: { battleship: 500000, death_star: 1000, reaper: 9 } }, { id: 'slaba', c: [1, 11, 5], ships: { battleship: 1 } }] };
  const b = raidPlan(x);
  assert.strictEqual(b.from.id, 'blizko');
  assert.deepStrictEqual([b.type, Object.keys(b.fleet)], ['battleship', ['battleship']], 'Hvězda smrti má menší ztráty, ale letí šestkrát déle');
  assert.strictEqual(b.sec, flightSec(cgDist([1, 12, 5], [1, 10, 5], 4), 60000, 3));
  const slow = flightSec(cgDist([1, 12, 5], [1, 10, 5], 4), 18000, 3);
  assert.ok(Math.abs(b.perH - b.profit / (2 * slow / 3600)) < 1, 'hodinu určují pomalejší recyklátory');
  assert.ok(b.rec > 0 && b.profit > 0 && b.profit < x.loot + b.debris);
  assert.ok(Math.abs(raidPlan({ ...x, deb: 1e9 }).debris - b.debris - 1e9) < 1, 'trosky, které tam už leží, se přičtou');
  assert.ok(raidPlan({ ...x, rate: 20 }).profit < b.profit, 'méně trosek = menší zisk');
  assert.strictEqual(raidPlan({ ...x, mine: [x.mine[2]] }), null, 'nejde vyhrát');
  assert.strictEqual(raidPlan({ ...x, mine: [] }), null);

  const tiny = 'coords;1:2:3|1;30|7;300';
  assert.strictEqual(parseApi(tiny), null);
  assert.strictEqual(debrisRec({ pir: true, fleet: 1000 }, {}, 0, null, 0.2).debris, 200);
  const big = 'coords;1:2:3|7;5000|209;5';
  assert.ok(Math.abs(battleDebris(big, { battleship: 900 }, tech, 0.35) * 2 - battleDebris(big, { battleship: 900 }, tech)) < 1);
}

// Výpočet boje (1.16.0): vlastnosti jednotek podle vzorců z Wiki, ověřeno proti „Vylepšeno“ v detailu lodi 22. 11. 2026
{
  const { cgResearch, cgStats, cgBattle, cgBest, simDebris, recCap } = require('../cozmo-plus.user.js');
  // recyklátory: nosnost podle karty ve Flotile, trosky podle pravidel hry
  assert.strictEqual(recCap({ hyperspace: 23, recycler_commander: 36, ship_research: { recycler: 19 } }), 98831);
  assert.ok([undefined, {}, { ship_research: [] }, { hyperspace: -5, recycler_commander: 'x' }].every((t) => recCap(t) === 20000), 'bez výzkumů základní nosnost');
  {
    const r = { att: { cruiser: { lost: 10 } }, def: { battleship: { lost: 10 }, rocket_launcher: { lost: 100 }, small_shield_dome: { lost: 1 }, neznama: { lost: 5 } } };
    const deb = (...a) => Math.round(simDebris(r, ...a)), cost = (k) => { const u = require('../cozmo-plus.user.js').CG_U[k]; return u[4] + u[5] + u[6]; };
    const ships = 10 * (cost('cruiser') + cost('battleship')), rl = 100 * cost('rocket_launcher'), dome = cost('small_shield_dome');
    assert.strictEqual(deb({}, {}, 70), Math.round(0.7 * ships + 0.3 * (rl * 0.5 + dome)), 'polovina obrany se obnoví, kupole ne');
    assert.strictEqual(deb({}, {}, 100), Math.round(ships + 0.3 * (rl * 0.5 + dome)), '100 % z lodí');
    assert.strictEqual(deb({}, {}, 70, true), Math.round(0.7 * ships + 0.3 * (rl + dome)), 'obrana pirátů se neobnoví');
    assert.strictEqual(deb({ combat_analysis: 5 }, { defense_rebuild: 5, governor_defense_rebuild: 20 }, 70), Math.round(0.75 * ships + 0.35 * (rl * 0.34 + dome)), 'Bojová analýza a obnova obrany');
    assert.strictEqual(deb({ combat_analysis: 5 }, {}, 100), Math.round(ships + 0.35 * (rl * 0.5 + dome)), 'z lodí nejvýš 100 %');
  }
  // výzkum lodi: bloky po 5 úrovních
  assert.strictEqual(+cgResearch(10).toFixed(4), 0.075);
  assert.strictEqual(+cgResearch(11).toFixed(4), 0.09);
  assert.strictEqual(+cgResearch(21).toFixed(4), 0.275);
  for (let i = 1, sum = 0; i <= 200; i++) { sum += 0.005 * Math.ceil(i / 5); assert.ok(Math.abs(cgResearch(i) - sum) < 1e-9, 'výzkum lodi ' + i); }
  assert.ok([1e12, Infinity].every((x) => cgResearch(x) === cgResearch(1e6)) && [NaN, -5].every((x) => cgResearch(x) === 0), 'nesmyslná úroveň nezasekne kartu (dřív smyčka po úrovních)');
  const tech = { weapons: 15, shield: 15, armour: 16, laser: 19, ion: 15, plasma: 12, commanders: {}, ship_research: { battleship: 11, death_star: 10, light_fighter: 10 } };
  const r = (x) => Math.round(x);
  const bs = cgStats('battleship', tech);
  assert.deepStrictEqual([r(bs.a), r(bs.s), r(bs.h)], [4000, 545, 170040]);
  const ds = cgStats('death_star', tech);
  assert.deepStrictEqual([r(ds.a), r(ds.h)], [200000, 13975000]);
  assert.strictEqual(r(cgStats('light_fighter', tech).a), 196);
  // velitel +1 % za úroveň ke všem třem
  const cmd = cgStats('battleship', { ...tech, commanders: { battleship: 30 } });
  assert.strictEqual(r(cmd.a), 5200);
  // minimální ráže: lehké stíhačky Hvězdě smrti neublíží
  const none = cgBattle({ light_fighter: 1000000 }, { death_star: 1 }, {}, {});
  assert.strictEqual(none.def.death_star.lost, 0);
  // jasná převaha vyhraje, slabší prohraje
  const win = cgBattle({ battleship: 1000 }, { rocket_launcher: 100 }, tech, {});
  assert.strictEqual(win.winner, 'A');
  assert.ok(win.lossA.total < win.lossD.total);
  const lose = cgBattle({ light_fighter: 10 }, { plasma_turret: 50 }, {}, {});
  assert.strictEqual(lose.winner, 'D');
  // štítové kupole kryjí ostatní obranu
  const noDome = cgBattle({ cruiser: 200 }, { rocket_launcher: 500 }, {}, {});
  const dome = cgBattle({ cruiser: 200 }, { rocket_launcher: 500, small_shield_dome: 1 }, {}, {});
  assert.ok(dome.def.rocket_launcher.lost <= noDome.def.rocket_launcher.lost);
  // kupole zastaví střely slabší než 1 % svého štítu: stíhačky (50) pod velkou kupolí (160) obranu neohrozí, křižníky (400) ano
  const big = { rocket_launcher: 500, large_shield_dome: 1 };
  const weak = cgBattle({ light_fighter: 1e6 }, big, {}, {}, 10);
  assert.strictEqual(weak.def.rocket_launcher.lost, 0);
  assert.strictEqual(weak.winner, 'draw');
  assert.strictEqual(cgBattle({ cruiser: 1e4 }, big, {}, {}, 10).winner, 'A');
  assert.ok(!cgBest({ light_fighter: 1e6, cruiser: 1e4 }, big, {}, {}).some((p) => p.type === 'light_fighter'), 'stíhačky pod kupolí nedoporučit');
  // lodě na planetě kupole nekryjí
  assert.strictEqual(cgBattle({ light_fighter: 1e6 }, { small_cargo: 1000, large_shield_dome: 1 }, {}, {}, 10).def.small_cargo.left, 0);
  // 40 skutečných bitev po kolech (jen u autora: obsahují jeho flotilu a obranu, na GitHub nejdou)
  for (const bojeF of ['boje-skutecne.json', 'boje-2026-12-27.json'].map((f) => require('path').join(__dirname, '../navrhy', f))) {
    if (!require('fs').existsSync(bojeF)) continue;
    const boje = JSON.parse(require('fs').readFileSync(bojeF, 'utf8'));
    for (const [i, b] of boje.entries()) {
      const n0 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v[0]]));
      const [at, de] = b.P[0];
      const r = cgBattle(n0(at), n0(de), b.ta, b.td, 10);
      const live = (o) => Object.values(o).some((v) => v[1] > 0);
      assert.strictEqual(r.winner, live(de) ? (live(at) ? 'draw' : 'D') : 'A', 'vítěz bitvy ' + i);
      assert.strictEqual(r.rounds, Math.max(1, b.P.length - 1), 'počet kol bitvy ' + i);
      [[at, r.att], [de, r.def]].forEach(([g, m]) => Object.entries(g).forEach(([k, [x, y]]) => {
        if (k in m && !/dome/.test(k)) assert.ok(Math.abs(m[k].lost - (x - y)) <= 3 + 0.015 * (x - y), 'bitva ' + i + ' ' + k + ': hra ' + (x - y) + ', výpočet ' + m[k].lost);
      }));
    }
  }
  // svaz ACS: rozdělená flotila se stejnými technologiemi = jedna flotila; slabší technologie = větší ztráty jen u toho hráče
  {
    const ta = { weapons: 15, shield: 15, armour: 15, plasma: 10, commanders: {}, ship_research: {} }, td2 = { weapons: 18, shield: 18, armour: 18 }, en = { battleship: 4000, reaper: 3000 };
    const solo = cgBattle({ destroyer: 20000 }, en, ta, td2, 10), duo = cgBattle([{ fleet: { destroyer: 15000 }, tech: ta }, { fleet: { destroyer: 5000 }, tech: ta }], en, null, td2, 10);
    assert.strictEqual(duo.winner, 'A');
    assert.ok(Math.abs(solo.att.destroyer.lost - duo.att.destroyer.lost) <= 2 && duo.att.destroyer.n0 === 20000 && solo.att.destroyer.lost > 20);
    assert.ok(Math.abs(duo.perA[0].total / duo.perA[1].total - 3) < 0.1 && duo.perA[0].total + duo.perA[1].total === duo.lossA.total);
    const weakAlly = cgBattle([{ fleet: { destroyer: 15000 }, tech: ta }, { fleet: { destroyer: 5000 }, tech: { ...ta, shield: 5, armour: 5 } }], [{ fleet: en, tech: td2 }], null, null, 10);
    assert.ok(weakAlly.perA[1].total > 1.2 * duo.perA[1].total && weakAlly.perA[0].total < 1.1 * duo.perA[0].total);
    const ally = [{ fleet: { destroyer: 5000 }, tech: ta }], alone = cgBest({ destroyer: 20000 }, en, ta, td2, 10, () => 0, 'few', true)[0], helped = cgBest({ destroyer: 20000 }, en, ta, td2, 10, () => 0, 'few', true, ally)[0];
    assert.ok(helped.fleet.destroyer < alone.fleet.destroyer, 'se spojencem stačí míň mých lodí');
    assert.strictEqual(helped.res.perA.length, 2);
  }
  const acsF = require('path').join(__dirname, '../navrhy/boj-acs.json'); // skutečný svaz, jen u autora
  if (require('fs').existsSync(acsF)) {
    const c = JSON.parse(require('fs').readFileSync(acsF, 'utf8')), r = cgBattle(c.att, c.def, null, c.td, 10);
    assert.deepStrictEqual([r.winner, r.rounds], ['A', c.rounds]);
    c.lost.forEach((n, i) => assert.ok(Math.abs(r.perA[i].total / n - 1) < 0.01, 'svaz, hráč ' + i + ': ' + r.perA[i].total));
  }
  // k = 10 (40 skutečných bitev); změní se, jen když aspoň 5 záznamů ukáže, že nesedí
  const { cgFitK } = require('../cozmo-plus.user.js');
  assert.strictEqual(cgFitK([]).k, 10);
  { // malé bitvy a chytré zaměřování se do učení neberou, i kdyby seděly špatně
    const bad = { a: { battleship: 5000 }, df: { cruiser: 9000 }, ta: { weapons: 5 }, td: {}, gl: 9e9, gd: 1e6 };
    assert.strictEqual(cgFitK(Array(6).fill({ ...bad, ta: { weapons: 5, smart_targeting: 'battleship' } })).n, 0);
    assert.strictEqual(cgFitK(Array(6).fill({ ...bad, df: { cruiser: 40 } })).n, 0);
    assert.strictEqual(cgFitK(Array(6).fill(bad)).n, 6);
  }
  { // mix: ztráty nejvýš o 5 % (nebo 0,1 % ztrát nepřítele) nad nejmenšími, které hledání našlo; „nejlevnější“ nesmí narazit na strop bitev
    const { cgBest, cgMix } = require('../cozmo-plus.user.js');
    const av = { light_fighter: 1500000, cruiser: 400000, battleship: 2800000, battlecruiser: 2400000, bomber: 76000, destroyer: 2000000, reaper: 2700000, pathfinder: 250000 };
    const t = { weapons: 20, shield: 20, armour: 20 }, wave = { light_fighter: 3400000, heavy_fighter: 2200000, cruiser: 1100000, battleship: 870000, battlecruiser: 390000, bomber: 245000, destroyer: 265000, reaper: 103000 };
    const go = (mode, foe) => { const p = cgBest(av, foe, t, t, 10, () => 0, mode, true); return [p[0], cgMix(av, foe, t, t, 10, () => 0, mode, p.map((x) => x.fleet), true)]; };
    const [one, mix] = go('loss', wave); // 0,615; se sečteným pásmem 0,632
    assert.ok(mix.res.lossA.msu < 0.62 * one.res.lossA.msu, 'proti pestré vlně mix výrazně sníží ztráty');
{ // „1× Bitevní křižník“ navíc při stejných ztrátách
      const a2 = { cruiser: 10422, battleship: 14160, battlecruiser: 6569, destroyer: 18538, reaper: 13116, pathfinder: 12618 }, d2 = { small_cargo: 3583, light_fighter: 4800, cruiser: 1300, destroyer: 5769, rocket_launcher: 180 };
      const f = cgMix(a2, d2, t, t, 10, () => 0, 'loss', cgBest(a2, d2, t, t, 10, () => 0, 'loss', true).map((x) => x.fleet), true).fleet;
      assert.ok(Object.values(f).every((n) => n > 10), 'v mixu nezůstane jedna zbytečná loď: ' + JSON.stringify(f));
    }
    const wall = { rocket_launcher: 500000, light_laser: 500000, heavy_laser: 200000, ion_cannon: 100000, gauss_cannon: 50000, plasma_turret: 30000 };
    assert.ok(go('cheap', wall)[1].evals < 4000, 'hledání nešlape na místě (dřív 5 237 bitev, jinde až strop 20 000)');
  }
  // 10 simulací ze hry (22. 11. 2026): lodě, obrana, kupole, rychlopalba, malá bitva, mix s malými skupinami
  // (cíl = náhodná jednotka, ne skupina). Vítěz musí sedět vždy, ztráty útočníka (kde jsou aspoň 1 % bitvy) nejvýš ±5 %.
  const hra = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'sim-hra.json'), 'utf8')).list;
  assert.strictEqual(hra.length, 10);
  for (const c of hra) {
    const r = cgBattle(c.a, c.df, c.ta, c.td, 10);
    assert.strictEqual(r.winner === 'A', c.w >= 50, 'vítěz nesedí: ' + JSON.stringify(c.a));
    if (c.gl > 0.01 * (c.gl + c.gd)) assert.ok(Math.abs(r.lossA.total / c.gl - 1) <= 0.05, 'ztráty ' + JSON.stringify(c.a) + ': ' + r.lossA.total + ' vs hra ' + c.gl);
  }
  const fitHra = cgFitK(hra);
  assert.ok(fitHra.k >= 9 && fitHra.k <= 11 && fitHra.err <= 5, 'učení: ' + JSON.stringify(fitHra));
  const mkRec = (a, df) => { const r = cgBattle(a, df, tech, {}, 9); return { a, df, ta: tech, td: {}, gl: r.lossA.total, gd: r.lossD.total }; };
  const r9 = [mkRec({ battleship: 3000 }, { light_fighter: 200000, rocket_launcher: 5000 }), mkRec({ cruiser: 20000 }, { heavy_fighter: 30000, heavy_laser: 2000 })];
  assert.strictEqual(cgFitK(r9).k, 10, 'pár záznamů k neposune');
  assert.strictEqual(cgFitK([...hra, { ...r9[0], gl: r9[0].gl * 40 }]).k, 10, 'jedna divná simulace k neposune');
  const fit = cgFitK([...r9, ...r9, ...r9]);
  assert.ok(Math.abs(fit.k - 9) <= 1, 'k ' + fit.k);
  assert.strictEqual(fit.n, 6);
  // hledání: plán pro každý typ, který vyhraje, seřazený podle ztrát + paliva; nákladní lodě ne
  const avail = { battleship: 5000, light_fighter: 100000, reaper: 2000, small_cargo: 9000 };
  const target = { rocket_launcher: 2000, heavy_laser: 300, gauss_cannon: 50 };
  const best = cgBest(avail, target, tech, {});
  assert.ok(best.length >= 1);
  assert.ok(best.every((b) => b.res.winner === 'A' && !b.fleet.small_cargo));
  // priorita: nejmenší ztráty (tolerance 5 %), pak palivo
  const minLoss = Math.min(...best.map((b) => b.res.lossA.msu));
  assert.ok(best[0].res.lossA.msu <= minLoss * 1.05 + Math.max(...best.map((b) => b.res.lossD.msu)) * 0.001, 'první plán nemá nejmenší ztráty');
  assert.ok(best.every((b, i) => i < 2 || best[i - 1].res.lossA.msu <= b.res.lossA.msu));
  assert.ok(best.some((b) => b.type === 'light_fighter'), 'chybí plán jen se stíhačkami');
  // palivo: s drahým palivem vybere menší flotilu (nebo stejnou), nikdy větší
  const { cgFuel } = require('../cozmo-plus.user.js');
  const cheap = cgBest(avail, target, tech, {}).find((b) => b.type === 'light_fighter');
  const dear = cgBest(avail, target, tech, {}, 14, (f) => cgFuel(f, 20000) * 50).find((b) => b.type === 'light_fighter');
  assert.ok(dear.fleet.light_fighter <= cheap.fleet.light_fighter, dear.fleet.light_fighter + ' > ' + cheap.fleet.light_fighter);
  assert.ok(dear.fuel > 0 && dear.score === dear.res.lossA.msu + dear.fuel);
  // cíle: „nejméně lodí“ dá nejvýš tolik lodí a „nejmenší ztráty“ nejvýš takové ztráty jako ostatní cíle
  const byMode = (m) => cgBest(avail, target, tech, {}, 14, () => 0, m).find((b) => b.type === 'light_fighter');
  const [mLoss, mCheap, mFew] = ['loss', 'cheap', 'few'].map(byMode);
  assert.ok(mFew.fleet.light_fighter <= mCheap.fleet.light_fighter && mFew.fleet.light_fighter <= mLoss.fleet.light_fighter);
  assert.ok(mLoss.res.lossA.msu <= mCheap.res.lossA.msu && mLoss.res.lossA.msu <= mFew.res.lossA.msu);
  assert.ok(mLoss.fleet.light_fighter > mFew.fleet.light_fighter, 'nejmenší ztráty mají poslat víc lodí než nejmenší flotila');
  // 1 destruktor: lehkých stíhaček stačí víc než 20 a ne celá flotila
  const one = cgBest({ light_fighter: 662156 }, { destroyer: 1 }, tech, { weapons: 13, shield: 13, armour: 12 })[0];
  assert.ok(one.fleet.light_fighter > 20 && one.fleet.light_fighter < 5000, 'stíhaček ' + one.fleet.light_fighter);
}

// Data jednotek pro výpočet boje = data hry ze stránky Porovnat (22. 11. 2026): všech 26 jednotek, zbraň, základ, cena, rychlopalba
{
  const { CG_U, CG_RF } = require('../cozmo-plus.user.js');
  const hra = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'unit-hra.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(CG_U).sort(), Object.keys(hra).sort());
  for (const [k, g] of Object.entries(hra)) {
    const u = CG_U[k];
    if (g.w) assert.strictEqual(u[0], g.w, k + ' zbraň');
    assert.deepStrictEqual([u[1], u[2], u[3]], g.b, k + ' útok/štít/trup');
    assert.deepStrictEqual([u[4], u[5], u[6]], g.c, k + ' cena');
    assert.deepStrictEqual(CG_RF[k] || {}, Array.isArray(g.rf) ? {} : g.rf, k + ' rychlopalba');
  }
}

// Nejefektivnější mix (1.17.1): vyhraje, nikdy horší než nejlepší plán cgBest (cíl ztráty), u smíšeného obránce lepší
{
  const { cgBest, cgMix, CG_U } = require('../cozmo-plus.user.js');
  const hra = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'sim-hra.json'), 'utf8')).list;
  const ta = hra[0].ta;
  const td = hra[0].td;
  const avail = { battleship: 53362, cruiser: 23330, heavy_fighter: 79026, light_fighter: 662156, reaper: 77624, pathfinder: 2990, small_cargo: 9000 };
  const def = { light_fighter: 300000, heavy_fighter: 40000, rocket_launcher: 20000, heavy_laser: 3000, gauss_cannon: 800, plasma_turret: 100, large_shield_dome: 1 };
  const plans = cgBest(avail, def, ta, td, 10);
  assert.ok(cgBest({ pathfinder: 2990 }, { light_fighter: 500 }, ta, td, 10).some((p) => p.type === 'pathfinder'), 'Pathfinder chybí mezi bojovými loděmi');
  const mix = cgMix(avail, def, ta, td, 10, () => 0, 'loss', plans.map((p) => p.fleet));
  assert.strictEqual(mix.res.winner, 'A');
  assert.ok(!mix.fleet.small_cargo, 'nákladní lodě v mixu');
  assert.ok(Object.entries(mix.fleet).every(([t, n]) => n > 0 && n <= avail[t] && CG_U[t]), 'počty mimo dostupné lodě');
  const bestLoss = Math.min(...plans.map((p) => p.res.lossA.msu));
  // reálný model (cíl = náhodná jednotka): mix u smíšeného obránce o něco lepší, nikdy horší
  assert.ok(mix.res.lossA.msu < bestLoss, 'mix ' + mix.res.lossA.msu + ' vs nejlepší ' + bestLoss);
  assert.ok(Object.keys(mix.fleet).length >= 2, 'mix má jen jeden typ');
  assert.ok(mix.evals <= 4001);
  // všechny cíle: mix není horší než nejlepší plán v hlavní veličině
  const cnt = (f) => Object.values(f).reduce((x, n) => x + n, 0);
  for (const [m, v] of [['loss', (x) => x.res.lossA.msu], ['cheap', (x) => x.score], ['few', (x) => cnt(x.fleet)]]) {
    const pl = cgBest(avail, def, ta, td, 10, () => 0, m);
    const mx = cgMix(avail, def, ta, td, 10, () => 0, m, pl.map((p) => p.fleet));
    assert.ok(v(mx) <= Math.min(...pl.map(v)) + 1e-6, m + ': mix ' + v(mx) + ' horší než ' + Math.min(...pl.map(v)));
  }
  // nic k dispozici → null
  assert.strictEqual(cgMix({ small_cargo: 5 }, def, ta, td), null);
}

// FS bez fronty (1.17.0): skutečná výzkumná fronta 22. 11. 2026 (8 čekajících položek z 8:449:10)
{
  const { queueNeed, queueAt, fsCargo } = require('../cozmo-plus.user.js');
  assert.strictEqual(queueAt('Zahájeno z planety Alfa [1:2:3]', null), 'Alfa [1:2:3]');
  assert.strictEqual(queueAt(null, '<span>Kov</span><span>1.000</span><span>Planeta</span><span class="v">A &amp; B [2:3:4]</span>'), 'A & B [2:3:4]');
  assert.strictEqual(queueAt(null, '<span>Kov</span>'), '');
  const at = '8:449:10';
  const items = [['astrophysics', 13], ['ship_reaper', 12], ['ship_destroyer', 12], ['ship_death_star', 11], ['ship_death_star', 12], ['ship_battlecruiser', 12], ['ship_battleship', 12], ['ship_recycler', 12]].map(([type, lvl]) => ({ type, lvl, at }));
  // cena další úrovně za frontou ze stránky hry (měřítko 1 = vzorec sedí)
  const next = { astrophysics: { level: 14, cost: { metal: 163840000, crystal: 327680000, deuterium: 163840000 } } };
  const need = queueNeed(items, next)[at];
  assert.deepStrictEqual(need, { metal: 148480000, crystal: 207769600, deuterium: 104550400, n: 8, miss: 0 });
  // měřítko: když hra ukáže dražší další úroveň (např. +10 %), dražší je i čekající úroveň
  const dear = queueNeed([{ type: 'astrophysics', lvl: 13, at }], { astrophysics: { level: 14, cost: { metal: 180224000, crystal: 360448000, deuterium: 180224000 } } })[at];
  assert.strictEqual(dear.metal, Math.round(require('../cozmo-plus.user.js').levelCost('astrophysics', 13).metal * 1.1));
  // neznámý typ: nepočítá se do surovin, ale je vidět jako „neumím spočítat“
  const unk = queueNeed([{ type: 'xyz', lvl: 3, at }, { at }], {})[at];
  assert.deepStrictEqual(unk, { metal: 0, crystal: 0, deuterium: 0, n: 0, miss: 2 });
  // náklad: deuterium → krystal → kov, fronta zůstane na planetě
  const avail = { metal: 5870361229, crystal: 2486816994, deuterium: 400000000 };
  const keep = { metal: 148480000, crystal: 207769600, deuterium: 104550400 };
  assert.deepStrictEqual(fsCargo(avail, keep, 1e12), { deuterium: 295449600, crystal: 2279047394, metal: 5721881229 });
  // malé lodě: nejdřív deuterium, pak krystal, kov už se nevejde
  assert.deepStrictEqual(fsCargo(avail, keep, 500000000), { deuterium: 295449600, crystal: 204550400, metal: 0 });
  // fronta větší než zásoba: 0, nikdy záporně
  assert.deepStrictEqual(fsCargo({ metal: 10, crystal: 0, deuterium: 5 }, { metal: 50, crystal: 1, deuterium: 9 }, 100), { deuterium: 0, crystal: 0, metal: 0 });
}

// Palivo (1.16.0): čísla hry ve Flotile 22. 11. 2026, z 8:449:10, rychlost 100 % (50 % u jednoho)
{
  const { cgDist, cgFuel } = require('../cozmo-plus.user.js');
  assert.strictEqual(cgDist([5, 449, 10], [5, 438, 13]), 3745);
  assert.strictEqual(cgDist([5, 449, 10], [5, 449, 14]), 1020);
  assert.strictEqual(cgDist([5, 449, 10], [4, 449, 10]), 20000);
  assert.strictEqual(cgDist([5, 449, 10], [5, 449, 10]), 5);
  // galaxie do kruhu (aurora 5 galaxií): 5 → 1 je 1 skok; skutečný let [5:449:10] → [1:321:16] trval 1559 s
  assert.strictEqual(cgDist([5, 449, 10], [1, 321, 16], 5), 20000);
  assert.strictEqual(cgDist([5, 449, 10], [2, 321, 16], 5), 40000);
  assert.strictEqual(cgDist([5, 449, 10], [1, 321, 16]), 80000, 'bez počtu galaxií jako dřív');
  const near = (x, game, pct) => assert.ok(Math.abs(x - game) / game <= pct / 100, x + ' vs hra ' + game);
  near(cgFuel({ battleship: 1000 }, 3745), 148977, 0.5);
  near(cgFuel({ reaper: 1000 }, 3745), 327748, 0.5);
  near(cgFuel({ light_fighter: 1000 }, 3745), 6058, 2);
  near(cgFuel({ light_fighter: 1000 }, 1020), 1651, 2);
  near(cgFuel({ light_fighter: 1000 }, 20000), 32349, 2);
  near(cgFuel({ light_fighter: 1000 }, 3745, undefined, 50), 3409, 2);
}

// Těžba asteroidů (1.13.0): skutečné texty zpráv 21. 11. 2026
{
  const { parseAsteroid, emptyDay: ed, fixDay: fd, addStat: as, dayTotal: dt } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(parseAsteroid(boxOf(R3('730.647.732'))), { metal: 730647732, crystal: 0, deuterium: 0 });
  assert.deepStrictEqual(parseAsteroid(boxOf(R3(0, '498,835,940'))), { metal: 0, crystal: 498835940, deuterium: 0 }, 'čárky v číslech');
  assert.strictEqual(parseAsteroid(boxOf([])), null);
  // starý den bez těžby se doplní nulami; těžba se počítá do součtu dne
  assert.deepStrictEqual(fd({ e: { n: 1 } }).a, { n: 0, metal: 0, crystal: 0, deuterium: 0 });
  const d = as(ed(), 'a', { metal: 100, crystal: 50, deuterium: 0 });
  assert.deepStrictEqual([d.a.n, dt(d).metal, dt(d).crystal, dt(d).n], [1, 100, 50, 1]);
}

// Odpočet vlny (1.12.0): druh vlny a cíl dopadu
{
  const { waveKind, waveDefGap, waveAim, waveWindow } = require('../cozmo-plus.user.js');
  // jen MT/VT = sběrná, Sběr trosek = recyklátory, jinak ničivá (hráč 21. 11. 2026)
  assert.strictEqual(waveKind({ large_cargo: 1600 }, 'attack'), 'sb');
  assert.strictEqual(waveKind({ small_cargo: 5, large_cargo: 2, cruiser: 0 }, 'attack'), 'sb');
  assert.strictEqual(waveKind({ large_cargo: 1, pathfinder: 1 }, 'attack'), 'ni');
  assert.strictEqual(waveKind({ battleship: 10 }, 'attack'), 'ni');
  assert.strictEqual(waveKind({ recycler: 45000 }, 'harvest'), 're');
  assert.strictEqual(waveKind({ recycler: 5 }, 'Sběr trosek'), 're');
  const s = 1000;
  const ni = { kind: 'ni', at: 100 * s }, sb1 = { kind: 'sb', at: 103 * s }, sb2 = { kind: 'sb', at: 106 * s }, re = { kind: 're', at: 109 * s };
  // sběrná za ničivou: +3 s po poslední vlně
  assert.strictEqual(waveDefGap('sb', [ni]), 3);
  let a = waveAim('sb', [ni], 3, null);
  assert.deepStrictEqual([a.at, a.n, a.before], [103 * s, 1, false]);
  assert.deepStrictEqual(waveWindow(a), [103 * s, 104 * s]);
  // ničivá odeslaná po sběrných: −3 s před první sběrnou
  assert.strictEqual(waveDefGap('ni', [sb2, sb1]), -3);
  a = waveAim('ni', [sb2, sb1], -3, null);
  assert.deepStrictEqual([a.at, a.ref, a.n, a.before], [100 * s, sb1, 1, true]);
  assert.deepStrictEqual(waveWindow(a), [99 * s, 100 * s]);
  // ničivá bez sběrných: po poslední vlně
  assert.strictEqual(waveDefGap('ni', [ni]), 3);
  assert.strictEqual(waveAim('ni', [ni], 3, null).at, 103 * s);
  // recyklátory: po posledním útoku, letící recyklátory se nepočítají
  a = waveAim('re', [ni, sb1, re], 3, null);
  assert.deepStrictEqual([a.at, a.ref], [106 * s, sb1]);
  assert.strictEqual(waveAim('re', [re], 3, null), null);
  // „Přesně“ = stejná sekunda
  assert.deepStrictEqual(waveWindow(waveAim('sb', [ni], 0, null)), [100 * s, 101 * s]);
  // ručně zadaný čas: reference = poslední vlna před ním
  a = waveAim('sb', [ni, sb1], 3, 105 * s);
  assert.deepStrictEqual([a.at, a.ref, a.n], [105 * s, sb1, 2]);
  assert.strictEqual(waveAim('sb', [], 3, null), null);
}

// recPlan: recyklátory musí dorazit až po bitvě (+10 s), upozornění 2 min předem
{
  const { recPlan, flightSec, debrisRec } = require('../cozmo-plus.user.js');
  const at = 10000000;
  const send = at - 1063000 + 10000;
  const pl = (now) => recPlan(at, now, 1063, 2);
  assert.strictEqual(pl(0).sendAt, send);
  assert.strictEqual(pl(0).remindAt, send - 120000);
  assert.strictEqual(pl(send - 120001).state, 'wait');
  assert.strictEqual(pl(send - 120000).state, 'prep');
  assert.strictEqual(pl(send - 1).state, 'prep');
  assert.strictEqual(pl(send).state, 'send');
  assert.strictEqual(pl(at - 1).state, 'send');
  assert.strictEqual(pl(at).state, 'after');
  assert.ok(send + 1063000 > at); // odesláno v sendAt → dorazí 10 s po bitvě, ne před ní
  // flightSec proti hře (Aurora 22. 11. 2026, 100 %): [vzdálenost, rychlost, sekundy ve hře]
  [[1045, 18785, 525], [4315, 18785, 1063], [7355, 18785, 1388], [20000, 18785, 2287], [4315, 1364, 3940], [1045, 1364, 1940]]
    .forEach(([d, v, s]) => assert.ok(Math.abs(flightSec(d, v) - s) <= 1, d + '/' + v + ': ' + flightSec(d, v) + ' ≠ ' + s));
  // debrisRec: pirát i základna = trosky ze zprávy + flotila × 70 %; hráč = jen trosky ze zprávy; bez nosnosti nic
  assert.deepStrictEqual(debrisRec({ deb: 100000, pir: true, fleet: 3000000 }, { recycler: 48392 }), { debris: 2200000, n: 46 });
  assert.deepStrictEqual(debrisRec({ deb: 100000, pir: false, post: true, fleet: 3000000 }, { recycler: 48392 }), { debris: 2200000, n: 46 }, 'základna jako pirát');
  assert.deepStrictEqual(debrisRec({ deb: 100000, pir: false, fleet: 3000000 }, { recycler: 48392 }), { debris: 100000, n: 3 });
  assert.deepStrictEqual(debrisRec(undefined, { recycler: 48392 }), { debris: 0, n: 0 });
  assert.strictEqual(debrisRec({ deb: 5000 }, {}).n, 0);
}

// Jistá výhra: s „sure“ musí plán vyhrát i s palbou × 0,8, a proto potřebuje víc lodí než výhra v průměru.
// Obránce jako v simulaci hry 22. 11. 2026 (316 HS: 40 % výher, 60 % remíz).
{
  const { cgBest, cgBattle, cgMix } = require('../cozmo-plus.user.js');
  const def = { small_cargo: 606267, espionage_probe: 264766, light_fighter: 1537803, heavy_fighter: 166362 };
  const tech = { weapons: 20, shield: 20, armour: 20 };
  const avail = { death_star: 5000 };
  const avg = cgBest(avail, def, tech, tech)[0];
  const sure = cgBest(avail, def, tech, tech, undefined, undefined, 'loss', true)[0];
  assert.ok(avg && sure, 'oba plány existují');
  assert.ok(sure.fleet.death_star > avg.fleet.death_star, 'jistá výhra potřebuje víc HS: ' + sure.fleet.death_star + ' vs ' + avg.fleet.death_star);
  assert.strictEqual(cgBattle(sure.fleet, def, tech, tech, 10, 0.8).winner, 'A', 'jistý plán vyhraje i se slabší palbou');
  assert.notStrictEqual(cgBattle(avg.fleet, def, tech, tech, 10, 0.8).winner, 'A', 'průměrný plán se slabší palbou nevyhraje');
  const mx = cgMix(avail, def, tech, tech, undefined, undefined, 'loss', [sure.fleet], true);
  assert.ok(mx && cgBattle(mx.fleet, def, tech, tech, 10, 0.8).winner === 'A', 'mix s jistotou vyhraje i se slabší palbou');
}

// Hlídka útoků (1.22.0)
// Trosky i z vlastních ztrát (1.60.0)
{
  const { parseApi, battleDebris, debrisRec, cgBattle } = require('../cozmo-plus.user.js');
  const api = 'coords;1:2:3|9;1000|13;50|209;10|210;9|211;8|212;3|713;5';
  const tech = { weapons: 12, shield: 12, armour: 12 };
  assert.deepStrictEqual(parseApi(api), { fleet: { cruiser: 1000, destroyer: 50 }, tech: { commanders: {}, ship_research: { destroyer: 5 }, weapons: 10, shield: 9, armour: 8 } });
  assert.strictEqual(parseApi('coords;1:2:3|9;1000'), null, 'bez technologií pirátů nehádat');
  assert.strictEqual(parseApi(api + '|18;5'), null, 'neznámá loď');
  assert.strictEqual(parseApi(api + '|602;13'), null, 'chytré zaměřování');
  assert.strictEqual(parseApi(undefined), null);
  const p = parseApi(api), r = cgBattle({ battleship: 900 }, p.fleet, tech, p.tech, 10);
  assert.ok(r.winner === 'A' && r.lossA.total > 0, 'vyhraju, ale se ztrátami');
  const all = 0.7 * (r.lossA.total + r.lossD.total);
  assert.ok(Math.abs(battleDebris(api, { battleship: 900 }, tech) - all) < 1);
  const spy = { post: true, fleet: r.lossD.total, deb: 1000, api };
  const a = debrisRec(spy, { recycler: 20000 }), b = debrisRec(spy, { recycler: 20000 }, 0, { fleet: { battleship: 900 }, tech });
  assert.ok(b.sure && !a.sure && b.n > a.n && b.n === Math.ceil((all + 1000) / 20000), 'recyklátory i na moje ztráty');
  const bad = [{ fleet: { battleship: 900 }, tech: {} }, { fleet: {}, tech }, { fleet: { nova_lod: 5 }, tech }, { fleet: { battleship: 900 }, tech: { ...tech, smart_targeting: 'cruiser' } }, null];
  bad.forEach((me) => assert.deepStrictEqual(debrisRec(spy, { recycler: 20000 }, 0, me), a, 'bez dat zůstane nejmenší odhad'));
  assert.deepStrictEqual(debrisRec({ deb: 5, pir: false, fleet: 9, api }, {}, 0, { fleet: { battleship: 900 }, tech }), { debris: 5, n: 0 }, 'hráče nepočítá');
  assert.ok(battleDebris(api, { light_fighter: 5 }, tech) < 0.7 * r.lossD.total, 'po prohře nejsou trosky z celé flotily pirátů');
}
// Kontrola základen (1.59.0): tři řádky lišty na jednu flotilu
{
  const { outposts, sideFleets, ownNext } = require('../cozmo-plus.user.js');
  const mine = new Set(['1:1:1']), f = (id, at, x) => ({ id, from: '1:1:1', to: '1:2:3', mission: 'Základna', post: true, stay: false, back: false, atk: false, n: 10, at, ...x });
  const three = (id, at) => [f(id, at), f(id, 900, { stay: true }), f(id, 950, { back: true })];
  const fly = outposts(three('a', 100));
  assert.deepStrictEqual(fly.map((x) => [x.at, x.atk]), [[100, true], [950, true]], 'letí: konec držení se neukáže jako další útok');
  assert.deepStrictEqual(sideFleets(fly, mine, 50).map((x) => [x.mission, x.leg, x.grp, x.at]), [['Základna', 'dopad', 'atk', 100]]);
  const held = outposts([...three('a', 100).slice(1), ...three('b', 300)]);
  assert.deepStrictEqual(held.filter((x) => x.atk && !x.back).length, 0, 'posila na drženou základnu není útok');
  assert.deepStrictEqual(sideFleets(held, mine, 200).map((x) => [x.leg, x.at]).sort((x, y) => x[1] - y[1]), [['dopad', 300], ['drží do', 900]]);
  assert.strictEqual(ownNext(outposts(three('a', 100).slice(1)), mine, 200).at, 950, 'konec držení není přílet');
  const other = [{ id: 'z', atk: true, at: 5 }];
  assert.strictEqual(outposts(other)[0], other[0], 'jiné mise beze změny');
}
const { incomingAttacks, newAttacks, watchCfg, discordBody, DISCORD_RE, TONES } = require('../cozmo-plus.user.js');
{
  const mine = new Set(['8:449:10', '8:449:9']);
  const rows = [
    { id: '1', atk: true, back: false, mission: 'Útok', from: '4:321:7', to: '8:449:10', at: 2e6, n: 50 }, // cizí útok
    { id: '2', atk: true, back: false, mission: 'Útok', from: '8:449:10', to: '8:468:4', at: 2e6 }, // můj útok
    { id: '3', atk: true, back: true, mission: 'Útok', from: '4:321:7', to: '8:449:10', at: 2e6 }, // návrat
    { id: '4', atk: false, back: false, mission: 'Transport', from: '4:321:7', to: '8:449:9', at: 2e6 }, // cizí transport
    { id: '5', atk: false, back: false, mission: 'Útok ACS', from: '4:1:1', to: '8:449:9', at: 3e6 }, // cizí ACS bez ikony
    { id: '6', atk: true, back: false, mission: 'Útok', from: '8:449:9', to: '8:449:10', at: 2e6 }, // mezi mými planetami
  ];
  const inc = incomingAttacks(rows, mine);
  assert.deepStrictEqual(inc.map((f) => f.id), ['1', '5']);
  // invaze mimozemšťanů: odkud bez souřadnic, mise bez slova Útok; návrat se nehlásí
  const al = { id: '7', alien: true, atk: false, back: false, mission: 'Invaze', from: '', to: '8:449:9', at: 4e6 };
  assert.deepStrictEqual(incomingAttacks([al, { ...al, id: '8', back: true }], mine).map((f) => f.id), ['7']);
  assert.ok(discordBody([al], 'atlas', 3e6, {}).embeds[0].description.includes('mimozemšťané'));
  let r = newAttacks(inc, {}, 1e6);
  assert.deepStrictEqual(r.fresh.map((f) => f.id), ['1', '5'], 'první načtení ohlásí oba');
  const seen = JSON.parse(JSON.stringify(r.seen));
  r = newAttacks(inc, seen, 1e6 + 60000);
  assert.strictEqual(r.fresh.length, 0, 'po obnovení se znovu nehlásí');
  assert.strictEqual(r.open.length, 2, 'okno zůstane, dokud ho nezavřeš');
  seen['1'].ack = true;
  r = newAttacks(inc, seen, 1e6 + 60000);
  assert.deepStrictEqual(r.open.map((f) => f.id), ['5']);
  r = newAttacks(inc, seen, 2e6 + 61000);
  assert.deepStrictEqual(r.open.map((f) => f.id), ['5'], 'dopadlý útok zmizí z okna');
  assert.ok(r.seen['1'], 'záznam drží hodinu po dopadu');
  assert.deepStrictEqual(newAttacks(inc, {}, 2e6 + 61000).fresh.map((f) => f.id), ['5'], 'dopadlý útok se nehlásí ani poprvé');
  r = newAttacks([], seen, 2e6 + 3600001);
  assert.ok(!r.seen['1'] && r.seen['5'], 'starý záznam se smaže');
  r = newAttacks([{ ...inc[0], at: 5e6 }, inc[1]], { 1: 'x', __proto__: { 5: { at: 3e6 } } }, 1e6);
  assert.strictEqual(r.fresh.length, 2, 'poškozený seen nevadí');
  assert.strictEqual(newAttacks(inc, null, 1e6).fresh.length, 2);
  const noId = { atk: true, back: false, mission: 'Útok', from: '3:1:1', to: '8:449:9', at: 4e6 };
  r = newAttacks(incomingAttacks([noId], mine), {}, 1e6);
  assert.strictEqual(newAttacks(incomingAttacks([noId], mine), JSON.parse(JSON.stringify(r.seen)), 1e6).fresh.length, 0, 'řádek bez id má stálý klíč');
}
{
  const DEF = { sound: true, tone: 'siren', vol: 60, hook: '', retExp: true, retAtk: false };
  assert.deepStrictEqual(watchCfg({}), DEF, 'výchozí nastavení');
  assert.deepStrictEqual(watchCfg({ refresh: true, idleMin: 2 }), DEF, 'staré obnovení stránky se zahodí (1.30.3)');
  assert.deepStrictEqual(watchCfg(null), DEF);
  assert.deepStrictEqual(watchCfg({ refresh: 'ano', idleMin: 1, sound: false, tone: '__proto__', vol: 150, hook: 'https://evil.example/api/webhooks/1/x' }), { ...DEF, sound: false });
  assert.strictEqual(watchCfg({ vol: 0 }).vol, 0, 'ticho je platná hlasitost');
  assert.strictEqual(watchCfg({ vol: null }).vol, 60);
  assert.strictEqual(watchCfg({ vol: '30' }).vol, 60);
  assert.strictEqual(watchCfg({ tone: 'bell' }).tone, 'bell');
  assert.strictEqual(watchCfg({ tone: 'toString' }).tone, 'siren');
  Object.entries(TONES).forEach(([k, [name, notes]]) => {
    assert.ok(name && notes.length, k);
    notes.forEach((n) => assert.ok(n.length === 5 && n[1] > 0 && n[3] > 0 && ['sine', 'square', 'sawtooth', 'triangle'].includes(n[4]), k + ' ' + n));
  });
  const H = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_-0123';
  assert.deepStrictEqual(watchCfg({ hook: H }), { ...DEF, hook: H });
  assert.ok(DISCORD_RE.test(H.replace('discord.com', 'canary.discord.com')));
  ['?wait=true', '/x', ' '].forEach((s) => assert.ok(!DISCORD_RE.test(H + s), 'webhook s příponou ' + s));
  assert.ok(!DISCORD_RE.test(H.replace('discord.com', 'discord.com.evil.cz')));
  assert.ok(!DISCORD_RE.test(H.replace('https', 'http')));
  assert.ok(!DISCORD_RE.test(H.replace('discord.com', 'evil.cz/discord.com')));
  const b = discordBody([incomingAttacks([{ id: '1', atk: true, mission: 'Útok', from: '4:321:7', to: '8:449:10', at: 2e6, n: 1500 }], new Set(['8:449:10']))[0]], 'aurora', 2e6 - 12 * 60000, { '8:449:10': 'Fa*ble [x] @everyone' });
  const d = b.embeds[0].description;
  assert.deepStrictEqual(b.allowed_mentions, { parse: [] }, 'nikoho neoznačí');
  ['[8:449:10]', '[4:321:7]', 'za 12 min', 'Fable x @everyone'].forEach((s) => assert.ok(d.includes(s), d + ' obsahuje ' + s));
  assert.ok(/lodí 1\s?500/.test(d), d);
  assert.ok(b.embeds[0].title.includes('aurora'));
  assert.ok(discordBody(new Array(15).fill(inc => inc).map((_, i) => ({ from: '1:1:1', to: '2:2:2', at: 1e6 + i })), 'aurora', 1e6, {}).embeds[0].description.split('\n').length === 10, 'nejvýš 10 řádků');
}

// Horní lišta (1.23.0)
const { ownNext } = require('../cozmo-plus.user.js');
{
  assert.strictEqual(require('../cozmo-plus.user.js').refreshHold, undefined, 'obnovení stránky je pryč (1.30.3)');
  const mine = new Set(['1:1:1', '1:1:2']);
  const rows = [
    { id: 'a', from: '9:9:9', to: '1:1:1', at: 500, back: false, atk: true }, // cizí útok
    { id: 'b', from: '9:9:9', to: '1:1:2', at: 400, back: false, mission: 'Špionáž' }, // cizí sonda
    { id: 'c', from: '1:1:1', to: '5:5:5', at: 900, back: false }, // můj let ven
    { id: 'd', from: '5:5:5', to: '1:1:1', at: 700, back: true }, // můj návrat
    { id: 'e', from: '1:1:1', to: '1:1:2', at: 300, back: false }, // přesun mezi mými planetami
    { id: 'f', from: '1:1:1', to: '5:5:5', at: 50, back: false }, // už doletěl
  ];
  assert.strictEqual(ownNext(rows, mine, 100).id, 'e', 'nejbližší můj let');
  assert.strictEqual(ownNext(rows.filter((f) => f.id !== 'e'), mine, 100).id, 'd', 'cizí lety na moje planety se nepočítají');
  assert.strictEqual(ownNext(rows, mine, 800).id, 'c', 'proběhlé lety se přeskočí');
  assert.strictEqual(ownNext([], mine, 0), null);
  assert.strictEqual(ownNext([null, rows[0], rows[1]], mine, 0), null, 'jen cizí lety = nic');
}

// Aktualizace z GitHubu (1.23.0)
const { metaVersion, verNewer } = require('../cozmo-plus.user.js');
{
  const own = require('fs').readFileSync(require('path').join(__dirname, '..', 'cozmo-plus.user.js'), 'utf8');
  assert.match(metaVersion(own), /^\d+\.\d+\.\d+$/, 'verze z vlastní hlavičky (CRLF i LF)');
  assert.strictEqual(metaVersion('// ==UserScript==\n// @version      2.0.10\n'), '2.0.10');
  assert.strictEqual(metaVersion('<html>404: Not Found</html>'), '', 'chybová stránka nemá verzi');
  assert.strictEqual(metaVersion('// @version 1.2.3-beta'), '', 'jen tvar X.Y.Z');
  assert.strictEqual(verNewer('1.23.0', '1.24.0'), true);
  assert.strictEqual(verNewer('1.23.0', '1.23.1'), true);
  assert.strictEqual(verNewer('1.9.0', '1.10.0'), true, 'čísla, ne text');
  assert.strictEqual(verNewer('1.23.0', '1.23.0'), false);
  assert.strictEqual(verNewer('1.23.0', '1.22.9'), false, 'starší verze není nová');
  assert.strictEqual(verNewer('2.0.0', '1.99.99'), false);
  assert.strictEqual(verNewer('', '9.9.9'), false, 'neznámá vlastní verze = nic nehlásit');
  assert.strictEqual(verNewer('1.23.0', 'x'), false);
  assert.deepStrictEqual([['1.23.2', '1.23.2.1'], ['1.23.2.1', '1.23.2'], ['1.23.2.1', '1.23.2.2'], ['1.23.2.1', '1.23.3']].map(([a, b]) => verNewer(a, b)), [true, false, true, true], 'zkušební verze je mezi dvěma vydanými');
}

// PvE Atlas (1.23.1): čísla hry ve Flotile 5. 12. 2026, Atlas (flotila ×3), z 4:83:6
{
  const { flightSec, learnK, FLEET_K, cgFuel, hmsSec, fmtDur, lootWaves, debrisRec } = require('../cozmo-plus.user.js');
  // doba letu: [vzdálenost, rychlost lodi, rychlost %, sekundy ve hře]
  [[3365, 16150, 100, 1688], [13815, 16150, 100, 3416], [3365, 10800, 100, 2063], [13815, 10800, 100, 4176], [13815, 16150, 50, 6828]]
    .forEach(([d, v, p, s]) => assert.strictEqual(flightSec(d, v, 3, p), s, d + '/' + v + '/' + p));
  assert.strictEqual(FLEET_K.atlas, 3);
  assert.strictEqual(FLEET_K.aurora, 5);
  assert.strictEqual(learnK(3365, 16150, 100, 1688), 3);
  assert.strictEqual(learnK(13815, 16150, 50, 6828), 3);
  assert.strictEqual(learnK(4315, 18785, 100, 1063), 5, 'Aurora');
  assert.strictEqual(learnK(3365, 160000000, 100, 21), 0, 'krátký let se neučí');
  // palivo smíšené flotily: rychlejší loď letí rychlostí nejpomalejší; hra přičte 1. Atlas má F = 1.
  const sp = { large_cargo: 16150, prospector: 10800, espionage_probe: 160000000 };
  [[3365, { large_cargo: 1 }, 20], [3365, { prospector: 1 }, 193], [3365, { large_cargo: 1, prospector: 1 }, 209],
    [3365, { large_cargo: 13, prospector: 1 }, 400], [3365, { large_cargo: 13, espionage_probe: 5 }, 251], [3365, { large_cargo: 1, espionage_probe: 5 }, 21],
    [3365, { espionage_probe: 5 }, 3], [13815, { large_cargo: 1, prospector: 1 }, 856], [13815, { large_cargo: 13, prospector: 1 }, 1638],
    [13815, { large_cargo: 13, espionage_probe: 5, prospector: 1 }, 1640]]
    .forEach(([d, fl, s]) => assert.strictEqual(cgFuel(fl, d, 1, 100, sp), s, d + ' ' + JSON.stringify(fl)));
  assert.strictEqual(cgFuel({ large_cargo: 13 }, 13815, 1, 50, sp), 578, 'rychlost 50 %');
  assert.strictEqual(cgFuel({ large_cargo: 1, prospector: 1 }, 3365, 1), 213, 'bez rychlostí lodí jako dřív (každá svou rychlostí)');
  assert.strictEqual(cgFuel({}, 3365, 1, 100, sp), 0, 'bez lodí bez paliva');
  // čas „Celkem“ ze hry
  assert.strictEqual(hmsSec('Celkem: 00:01:12'), 72);
  assert.strictEqual(hmsSec('1d 02:03:04'), 93784);
  assert.strictEqual(hmsSec(''), 0);
  // krátké časy: minuty i sekundy do 10 minut
  assert.strictEqual(fmtDur(72 / 3600), '1 m 12 s');
  assert.strictEqual(fmtDur(120 / 3600), '2 m');
  assert.strictEqual(fmtDur(599 / 3600), '9 m 59 s');
  assert.strictEqual(fmtDur(600 / 3600), '10 m');
  // lodě navíc: přičtou se k počtu lodí (kořist pirátské zprávy v Atlasu 185 163, hra radí 7 VT)
  assert.strictEqual(lootWaves(185163, 1, { large_cargo: 30250 }, 1, [])[0].need.large_cargo, 7);
  assert.strictEqual(lootWaves(185163, 1, { large_cargo: 30250 }, 1, [], 20)[0].need.large_cargo, 8);
  assert.strictEqual(lootWaves(185163, 1, { large_cargo: 30250 }, 1, [], 20)[0].loot, 185163, 'kořist se nemění');
  assert.strictEqual(debrisRec({ deb: 100000 }, { recycler: 20000 }).n, 5);
  assert.strictEqual(debrisRec({ deb: 100000 }, { recycler: 20000 }, 10).n, 6);
}

// Cíl „Nejmenší ztráty + nejméně lodí“ (1.24.0): v pásmu nejmenších ztrát (+5 %) vyhraje flotila s nejméně loďmi
{
  const { cgBest, cgMix, cgFuel } = require('../cozmo-plus.user.js');
  const hra = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'sim-hra.json'), 'utf8')).list;
  const ta = hra[0].ta;
  const td = hra[0].td;
  const cnt = (f) => Object.values(f).reduce((x, n) => x + n, 0);
  const avail = { battleship: 5000, light_fighter: 200000, cruiser: 20000, heavy_fighter: 30000, reaper: 2000 };
  // malá nákladní: bez ztrát vyhraje 10 těžkých stíhaček (nejmenší palivo) i 2 Reapery; staré pravidlo vybralo 10 stíhaček
  const cases = [[avail, { small_cargo: 100 }], [avail, { light_fighter: 500 }], [avail, { rocket_launcher: 50 }], [avail, { light_fighter: 2000, rocket_launcher: 500 }]];
  let differs = 0;
  for (const [avail, def] of cases) {
    const fuel = (f) => cgFuel(f, 20000) * 3;
    const plans = cgBest(avail, def, ta, td, 10, fuel, 'loss');
    const minL = Math.min(...plans.map((p) => p.res.lossA.msu));
    const tol = Math.max(minL * 0.05, Math.max(...plans.map((p) => p.res.lossD.msu)) * 0.001);
    const band = plans.filter((p) => p.res.lossA.msu <= minL + tol);
    assert.strictEqual(cnt(plans[0].fleet), Math.min(...band.map((p) => cnt(p.fleet))), 'v pásmu ztrát není nejméně lodí: ' + JSON.stringify(band.map((p) => [p.type, cnt(p.fleet), Math.round(p.res.lossA.msu)])));
    if (band.length > 1 && new Set(band.map((p) => cnt(p.fleet))).size > 1) differs++;
    // mix: ztráty nejvýš jako nejlepší plán, lodí nejvýš jako plán se stejnými ztrátami (nikdy víc lodí za stejné ztráty)
    const mx = cgMix(avail, def, ta, td, 10, fuel, 'loss', plans.map((p) => p.fleet));
    assert.ok(mx.res.lossA.msu <= minL + 1e-6, 'mix horší ve ztrátách');
    const same = plans.filter((p) => p.res.lossA.msu <= mx.res.lossA.msu + 1e-6);
    if (same.length) assert.ok(cnt(mx.fleet) <= Math.min(...same.map((p) => cnt(p.fleet))), 'mix má víc lodí než plán se stejnými ztrátami');
  }
  assert.ok(differs >= 1, 'žádný případ nemá v pásmu ztrát flotily s různým počtem lodí – test nic neověřuje');
}

// Rádce růstu: zapnutí jen výslovnou značkou true, vzhled jen A nebo B
{
  const { radceCfg } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(radceCfg({}), { on: false, view: 'A', style: [] });
  assert.deepStrictEqual(radceCfg({ radce: { on: true, view: 'B', style: ['expedice', 'utocim', 'x'] } }), { on: true, view: 'B', style: ['utocim', 'expedice'] });
  assert.deepStrictEqual(radceCfg({ radce: { on: 'ano', view: 'X', style: 'constructor' } }), { on: false, view: 'A', style: [] });
  assert.strictEqual(radceCfg({ radce: [] }).on, false);
  assert.deepStrictEqual(radceCfg(null), { on: false, view: 'A', style: [] });
}

// Rádce růstu: vzorce úrovní (poměry a hodnoty z hry, MainVersum 6. 12.) a čtení záznamu planety
{
  const { radceProd, radceEnergy, radceSolar, radceCap, radcePlanet } = require('../cozmo-plus.user.js');
  assert.ok(Math.abs(radceProd('metal_mine', 24) / radceProd('metal_mine', 23) - 283672 / 247138) < 0.001);
  assert.ok(Math.abs(radceProd('crystal_mine', 21) / radceProd('crystal_mine', 20) - 124324 / 107639) < 0.001);
  assert.strictEqual(Math.round(radceEnergy('metal_mine', 23)), 2060);
  assert.strictEqual(Math.round(radceEnergy('metal_mine', 24)), 2364);
  assert.strictEqual(Math.round(radceEnergy('crystal_mine', 20)), 1346);
  assert.strictEqual(Math.round(radceEnergy('deuterium_synthesizer', 15)), 1254);
  assert.strictEqual(radceCap(0), 160000);
  assert.strictEqual(radceCap(4), 2560000);
  assert.strictEqual(radceProd('metal_mine', 0), 0);
  assert.ok(Math.abs(radceSolar(10, 5) - 20 * 10 * Math.pow(1.1, 10) * 1.1) < 1e-9);
  assert.ok(Math.abs(radceSolar(10) - 20 * 10 * Math.pow(1.1, 10)) < 1e-9);
  // cena z Budov patří k next_level (s frontou hotová + 2); starý záznam bez nl = hotová + 1
  const rpq = radcePlanet({ t: 1, lv: { metal_mine: 24, crystal_mine: 3 }, rows: { metal_mine: { cost: { metal: 9 }, nl: 26 }, crystal_mine: { cost: { metal: 9 } } } });
  assert.deepStrictEqual([rpq.rows.metal_mine.L, rpq.rows.crystal_mine.L], [26, 4]);
  assert.strictEqual(radcePlanet([]), null);
  assert.strictEqual(radcePlanet(null), null);
  assert.strictEqual(radcePlanet({ lv: 'x' }), null);
  assert.strictEqual(radcePlanet({ lv: [] }), null);
  // čísla jako text, chybějící části -> prázdné objekty / 0
  const p = radcePlanet({ id: '7', pn: 'Atlas', t: '1000', lv: { metal_mine: '24' }, stock: { metal: '5' }, busy: '99', energy: '-3',
    rows: { metal_mine: { cost: { metal: '10', crystal: '5' }, sec: '60', prod: '200' } },
    fill: { metal: { rate: '300', cap: '160000' }, crystal: { rate: '50' } } });
  assert.strictEqual(p.id, '7');
  assert.strictEqual(p.name, 'Atlas');
  assert.strictEqual(p.t, 1000);
  assert.strictEqual(p.lv.metal_mine, 24);
  assert.strictEqual(p.stock.metal, 5);
  assert.strictEqual(p.stock.crystal, 0);
  assert.strictEqual(p.busyUntil, 99);
  assert.strictEqual(p.energy, -3);
  assert.ok(Math.abs(p.bonus.metal - 300 / radceProd('metal_mine', 24)) < 1e-9); // násobek vzorce, ne poměr k produkci řádku
  assert.strictEqual(p.bonus.crystal, 1);
  assert.strictEqual(p.bonusOk.metal, true);
  assert.strictEqual(p.bonusOk.crystal, false); // důl na krystal úroveň 0: násobek neznámý
  // MainVersum 6. 12.: Důl na kov 23, production 247 138 (vzorec 6 178 = rychlost ×40), RESOURCE_FILL.metal.rate 343 892
  const mv = radcePlanet({ id: 'M', lv: { metal_mine: 23 }, rows: { metal_mine: { cost: {}, prod: 247138 } }, fill: { metal: { rate: 343892 } } });
  assert.ok(Math.abs(mv.bonus.metal - 343892 / radceProd('metal_mine', 23)) < 1e-9);
  assert.ok(mv.bonus.metal > 55 && mv.bonus.metal < 56, String(mv.bonus.metal));
  // bez příjmu z lišty: násobek z produkce řádku hry (patří k dokončené úrovni)
  const mv2 = radcePlanet({ id: 'M', lv: { metal_mine: 23 }, rows: { metal_mine: { cost: {}, prod: 247138 } } });
  assert.ok(Math.abs(mv2.bonus.metal - 40) < 0.01, String(mv2.bonus.metal));
  assert.strictEqual(mv2.bonusOk.metal, true);
  assert.strictEqual(p.rate.metal, 300);
  assert.strictEqual(p.cap.metal, 160000);
  assert.strictEqual(p.cap.crystal, 0);
  assert.strictEqual(p.rows.metal_mine.sec, 60);
  assert.strictEqual(p.rows.metal_mine.cost.metal, 10);
  assert.strictEqual(p.rows.metal_mine.cost.deuterium, 0);
  // čerstvá kolonie bez dat: žádné NaN
  const c = radcePlanet({ id: 'x', lv: {} });
  assert.deepStrictEqual(c.rows, {});
  assert.deepStrictEqual(c.bonus, { metal: 1, crystal: 1, deuterium: 1 });
  assert.deepStrictEqual(c.stock, { metal: 0, crystal: 0, deuterium: 0 });
  assert.strictEqual(c.busyUntil, 0);
  assert.strictEqual(c.energy, 0);
  // úkol 4: co planeta staví, jména budov a úroveň, ke které patří cena řádku
  assert.strictEqual(c.busyType, '');
  assert.deepStrictEqual(c.names, {});
  assert.strictEqual(p.rows.metal_mine.L, 25);
  const pb = radcePlanet({ id: 'y', lv: {}, busyType: 'nanite_factory', names: { nanite_factory: 'Továrna nanitů' } });
  assert.strictEqual(pb.busyType, 'nanite_factory');
  assert.strictEqual(pb.names.nanite_factory, 'Továrna nanitů');
  assert.strictEqual(radcePlanet({ id: 'z', lv: {}, busyType: 5, names: [] }).busyType, '');
}
// Rádce růstu, úkol 3: parsery stránek (Akademie, Úroveň velitele, Energie)
{
  const { parseAcademy, parseMissions, parseEnergy } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(parseAcademy('Akademie Body dovedností: 10 / 22 Resetovat vše'), { free: 10, total: 22 });
  assert.strictEqual(parseAcademy('nic'), null);
  assert.strictEqual(parseAcademy(null), null);
  assert.strictEqual(parseEnergy('Planeta Energie: 970 Kov'), 970);
  assert.strictEqual(parseEnergy('Energie: -1 250'), -1250);
  assert.ok(Number.isNaN(parseEnergy('bez energie')));
  // text karet misí 18–33 z Atlasu, 6. 12. 2026 (ikony nahrazené značkami [metal], [bi-xxx] …)
  const LEVELING = "[bi-check-lg] 18 Galaktická expanze [bi-check-circle-fill] Dokončeno [bi-mortarboard] +1 bod Akademie [metal] +100K [crystal] +100K [deuterium] +100K [bi-check-lg] 19 Adept akademie [bi-check-circle-fill] Dokončeno [bi-mortarboard] +1 bod Akademie [undefined] +25K [bi-check-lg] 20 Planetární obrana [bi-check-circle-fill] Dokončeno [bi-mortarboard] +1 bod Akademie [crystal] +100K [bi-check-lg] 21 Regionální moc [bi-check-circle-fill] Dokončeno [bi-mortarboard] +1 bod Akademie [metal] +250K [crystal] +200K [deuterium] +150K [bi-check-lg] 22 Logistický milník [bi-check-circle-fill] Dokončeno [bi-mortarboard] +1 bod Akademie 30× Velká nákladní 23 Hyperprostorový průkopník Hyperprostorový pohon otevírá přesun flotil na velké vzdálenosti a odemyká Pathfindera — rychlého průzkumníka, který zvyšuje odměny expedic. Od teď je zařazujte do každé expediční flotily. Dokončete VŠECHNY úkoly [bi-check-lg] Hyperprostorová technologie úroveň 4 4 / 4 [bi-check-lg] Hyperprostorový pohon úroveň 3 3 / 3 [bi-check-lg] 5× Pathfinder 5 / 5 Odměna [bi-mortarboard] +1 bod Akademie [crystal] +64K [bi-gift-fill] Získat odměnu [bi-lock-fill] 24 Mistrovství nanitů [bi-lock-fill] Uzamčeno Robotická továrna úroveň 10 APočítačová technologie úroveň 10 ATovárna nanitů úroveň 1 [bi-mortarboard] +1 bod Akademie +1 Továrna nanitů [bi-lock-fill] 25 Obchodní jednání [bi-lock-fill] Uzamčeno Proveď 1 směn(u) surovin NEBOSešrotuj lodě nebo obranu 1 krát [bi-mortarboard] +1 bod Akademie [undefined] +5K [bi-lock-fill] 26 Průmyslové impérium [bi-lock-fill] Uzamčeno Vlastnit 5 planet ADosáhnout 25K celkových bodů v žebříčku [bi-mortarboard] +1 bod Akademie [metal] +3M NEBO [crystal] +2M NEBO [deuterium] +1M [bi-lock-fill] 27 Bojová flotila [bi-lock-fill] Uzamčeno Impulzní pohon úroveň 4 AHyperprostorový pohon úroveň 5 ALaserová technologie úroveň 12 A15× Křižník A8× Bitevní loď A5× Bitevní křižník [bi-mortarboard] +1 bod Akademie 90× Křižník NEBO 45× Bitevní loď NEBO 30× Bitevní křižník [bi-lock-fill] 28 První velení [bi-lock-fill] Uzamčeno Získat 2M surovin v boji NEBODokončit 50 expedic [bi-mortarboard] +1 bod Akademie [bi-bookmark-star] Velitel Pathfinder [bi-lock-fill] 29 Mistrovství výzkumu [bi-lock-fill] Uzamčeno Hyperprostorová technologie úroveň 8 AMezi­planetární výzkumná síť úroveň 4 ACelkem úrovní Výzkumná laboratoř napříč koloniemi: 50 ADosáhnout 7,5K výzkumných bodů v žebříčku [bi-mortarboard] +1 bod Akademie [metal] +1M [crystal] +3M [deuterium] +2M [bi-lock-fill] 30 Ekonomická nadvláda [bi-lock-fill] Uzamčeno Vlastnit 8 planet AEnergetická technologie úroveň 10 AMezi­planetární optimalizace surovin úroveň 7 [bi-mortarboard] +1 bod Akademie +1 Mezi­planetární optimalizace surovin [bi-lock-fill] 31 Imperiální váha [bi-lock-fill] Uzamčeno Dosáhnout 100K celkových bodů v žebříčku [bi-mortarboard] +1 bod Akademie [metal] +2M [crystal] +2M [deuterium] +2M [bi-lock-fill] 32 Pevnostní svět [bi-lock-fill] Uzamčeno Plazmová technologie úroveň 7 A20× Gauss kanón A5× Plazmová věž A1× Velká štítová kupole [bi-mortarboard] +1 bod Akademie 40× Gauss kanón NEBO 15× Plazmová věž [bi-lock-fill] 33 Velení posádky [bi-lock-fill] Uzamčeno 200× Těžký laser A200× Iontový kanón [bi-mortarboard] +1 bod Akademie [bi-person-fill-gear] Guvernér (potenciál nejméně 25)";
  const m = parseMissions(LEVELING);
  assert.strictEqual(m.claim.n, 23);
  assert.ok(m.claim.text.includes('64K'), m.claim.text);
  assert.deepStrictEqual(m.next.map((x) => x.n).slice(0, 3), [24, 25, 26]);
  assert.ok(!m.next.some((x) => x.n <= 23), 'hotové a vyzvedávaná mise nejsou v next');
  const m26 = m.next.find((x) => x.n === 26);
  assert.strictEqual(m26.need.planets, 5);
  assert.strictEqual(m26.need.points, 25000);
  assert.strictEqual(m26.reward.metal, 3000000); // 3M kovu = 2M krystalu = 1M deuteria v MSU, remíza = první
  assert.strictEqual(m26.reward.crystal, 0);
  // úrovně z podmínek
  const m24 = m.next.find((x) => x.n === 24);
  assert.deepStrictEqual(m24.need.levels, { 'Robotická továrna': 10, 'Počítačová technologie': 10, 'Továrna nanitů': 1 });
  assert.deepStrictEqual(m.next.find((x) => x.n === 30).need.levels['Energetická technologie'], 10);
  assert.strictEqual(m.next.find((x) => x.n === 30).need.planets, 8);
  // [undefined] = neznámá surovina: nic; mise bez surovin má nulovou odměnu
  assert.deepStrictEqual(m.next.find((x) => x.n === 25).reward, { metal: 0, crystal: 0, deuterium: 0 });
  assert.strictEqual(m.next.find((x) => x.n === 27).reward.metal, 0);
  // desetinná čárka a více surovin v jedné odměně; největší MSU z NEBO
  const mx = parseMissions('[bi-lock-fill] 40 Test [bi-lock-fill] Uzamčeno Dosáhnout 7,5K celkových bodů v žebříčku [bi-mortarboard] +1 bod Akademie [metal] +1M [crystal] +1M NEBO [deuterium] +9M');
  assert.strictEqual(mx.next[0].need.points, 7500);
  assert.deepStrictEqual(mx.next[0].reward, { metal: 0, crystal: 0, deuterium: 9000000 });
  assert.deepStrictEqual(parseMissions(''), { claim: null, next: [] });
  assert.deepStrictEqual(parseMissions(null), { claim: null, next: [] });
}
// Rádce růstu, úkol 4: akce a jejich hodnota
{
  const { radceActions, radcePlanet, radceProd, radceSolar, levelCost, msu } = require('../cozmo-plus.user.js');
  const sum = (...cs) => cs.reduce((a, c) => ({ metal: a.metal + c.metal, crystal: a.crystal + c.crystal, deuterium: a.deuterium + c.deuterium }), { metal: 0, crystal: 0, deuterium: 0 });
  const close = (a, b) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));
  const LV = { metal_mine: 23, crystal_mine: 22, deuterium_synthesizer: 20, solar_plant: 25, research_lab: 8, metal_storage: 10, crystal_storage: 10, deuterium_tank: 10 };
  const FILL = { metal: { rate: 1000, cap: 1e9 }, crystal: { rate: 600, cap: 1e9 }, deuterium: { rate: 300, cap: 1e9 } };
  const pl = (o) => radcePlanet(Object.assign({ id: 'A', pn: 'Atlas', lv: LV, energy: 5000, fill: FILL, stock: {} }, o));
  const R = (o) => Object.assign({
    energy_technology: { level: 7, cost: levelCost('energy_technology', 8), req: {}, sec: 100, busy: 0, name: 'Energetická technologie' },
    interplanetary_resource_optimization: { level: 0, cost: levelCost('interplanetary_resource_optimization', 1), req: { lab_level: 10, energy_technology: 8 }, sec: 360, busy: 0 },
    astrophysics: { level: 3, cost: levelCost('astrophysics', 4), req: {}, sec: 4800, busy: 0 },
    plasma_technology: { level: 0, cost: levelCost('plasma_technology', 1), req: {}, sec: 60, busy: 0 },
  }, o);
  const acts = (p, acc) => radceActions(p, Object.assign({ research: R(), planets: 4, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } }, acc));
  const find = (list, kind, type) => list.find((a) => a.kind === kind && a.type === type);

  // důl na kov 23 -> 24, násobek = příjem / vzorec (1000 / prod(23)): zisk = rozdíl vzorce × násobek, návratnost = MSU ceny / zisk
  const a0 = acts(pl({}));
  const m = find(a0, 'b', 'metal_mine');
  assert.strictEqual(m.L, 24);
  assert.strictEqual(m.pid, 'A');
  assert.ok(close(m.gain, (radceProd('metal_mine', 24) - radceProd('metal_mine', 23)) * 1000 / radceProd('metal_mine', 23)));
  assert.deepStrictEqual(m.cost, levelCost('metal_mine', 24));
  assert.ok(close(m.roiH, msu(m.cost) / m.gain));
  assert.ok(close(m.pts, (m.cost.metal + m.cost.crystal + m.cost.deuterium) / 1000));
  assert.ok(m.why.length > 0);
  // bonus planety násobí zisk; cena a doba řádku hry se přenesou i na další úrovně (sleva 10 %, doba ×1,5)
  const row = { cost: { metal: Math.round(levelCost('metal_mine', 24).metal * 0.9), crystal: Math.round(levelCost('metal_mine', 24).crystal * 0.9), deuterium: 0 }, sec: 600, prod: 1000 };
  const pr = pl({ rows: { metal_mine: row }, fill: Object.assign({}, FILL, { metal: { rate: 1500, cap: 1e9 } }) });
  const mb = find(acts(pr), 'b', 'metal_mine');
  assert.ok(close(mb.gain, (radceProd('metal_mine', 24) - radceProd('metal_mine', 23)) * 1500 / radceProd('metal_mine', 23)));
  assert.deepStrictEqual(mb.cost, row.cost);
  assert.strictEqual(mb.sec, 600);
  pr.lv.metal_mine = 24; // simulace postavila úroveň 24
  const mc = find(acts(pr), 'b', 'metal_mine');
  assert.strictEqual(mc.L, 25);
  assert.strictEqual(mc.cost.metal, Math.round(levelCost('metal_mine', 25).metal * row.cost.metal / levelCost('metal_mine', 24).metal));
  assert.ok(close(mc.sec, 900));

  // energie 100, důl přidá 304 spotřeby -> balík s elektrárnou (cena i doba součtem)
  const pe = pl({ energy: 100 });
  const me = find(acts(pe), 'b', 'metal_mine');
  assert.ok(/elektrárna 26/.test(me.why), me.why);
  assert.deepStrictEqual(me.cost, sum(levelCost('metal_mine', 24), levelCost('solar_plant', 26)));
  assert.ok(me.cost.metal > levelCost('metal_mine', 24).metal);
  assert.deepStrictEqual(me.chain, [{ type: 'solar_plant', L: 26 }]);
  assert.ok(close(me.gain, m.gain)); // elektrárna sama nic netěží
  assert.ok(!/elektrárna/.test(m.why)); // s dost energií bez elektrárny

  // Meziplanetární optimalizace: Energetická 7, laboratoř 8 -> jedna akce s cenou Energetické 8 a laboratoře 9 a 10
  const o = find(a0, 'r', 'interplanetary_resource_optimization');
  assert.ok(o);
  assert.strictEqual(o.L, 1);
  assert.deepStrictEqual(o.cost, sum(levelCost('interplanetary_resource_optimization', 1), levelCost('energy_technology', 8), levelCost('research_lab', 9), levelCost('research_lab', 10)));
  assert.deepStrictEqual(o.chain, [{ type: 'research_lab', L: 10 }, { type: 'energy_technology', L: 8 }]);
  assert.ok(close(o.gain, msu({ metal: 1000, crystal: 600, deuterium: 300 }) * 0.01));
  // splněné podmínky: jen cena výzkumu; úroveň 3 -> 4 = +4 %
  const o2 = find(acts(pl({ lv: Object.assign({}, LV, { research_lab: 12 }) }), { research: R({ energy_technology: { level: 9, cost: levelCost('energy_technology', 10), sec: 1 }, interplanetary_resource_optimization: { level: 3, cost: levelCost('interplanetary_resource_optimization', 4), req: { lab_level: 10, energy_technology: 8 }, sec: 1 } }) }), 'r', 'interplanetary_resource_optimization');
  assert.deepStrictEqual(o2.cost, levelCost('interplanetary_resource_optimization', 4));
  assert.ok(close(o2.gain, msu({ metal: 1000, crystal: 600, deuterium: 300 }) * 0.04));

  // odměna „+1 Továrna nanitů“ a planeta Továrnu nanitů staví -> varování; když nestaví, bez varování
  const busyN = pl({ busyType: 'nanite_factory', names: { nanite_factory: 'Továrna nanitů' } });
  const cl = find(acts(busyN, { mission: { claim: { n: 23, text: '+1 Továrna nanitů' }, next: [] } }), 'claim', '');
  assert.ok(cl && cl.warn, 'claim má warn');
  assert.strictEqual(cl.roiH, 0);
  assert.deepStrictEqual(cl.cost, { metal: 0, crystal: 0, deuterium: 0 });
  const cl2 = find(acts(pl({ names: { nanite_factory: 'Továrna nanitů' } }), { mission: { claim: { n: 23, text: '+1 Továrna nanitů' }, next: [] } }), 'claim', '');
  assert.ok(cl2 && !cl2.warn);
  // výzkum, který běží; jméno se skrytým dělením (U+00AD) a další odměna před ním
  const rBusy = R({ interplanetary_resource_optimization: { level: 0, cost: levelCost('interplanetary_resource_optimization', 1), req: {}, sec: 1, busy: 5, name: 'Mezi­planetární optimalizace surovin' } });
  const cl3 = find(acts(pl({}), { research: rBusy, mission: { claim: { n: 30, text: '+1 bod Akademie +1 Mezi­planetární optimalizace surovin' }, next: [] } }), 'claim', '');
  assert.ok(cl3 && cl3.warn);
  assert.ok(!find(a0, 'claim', ''));

  // Plazmová technologie nikdy
  assert.ok(!a0.some((a) => a.type === 'plasma_technology'));
  assert.ok(!acts(pe).some((a) => a.type === 'plasma_technology'));

  // Akademie: volné body -> připomínka
  assert.ok(find(acts(pl({}), { academy: { free: 10 } }), 'acad', ''));
  assert.ok(!find(acts(pl({}), { academy: { free: 0 } }), 'acad', ''));

  // Energetická technologie 7 -> 8: +2 % výstupu elektrárny; zisk jen když důl čeká na energii
  assert.ok(close(radceSolar(25, 8) - radceSolar(25, 7), 0.02 * radceSolar(25)));
  const et = find(acts(pe), 'r', 'energy_technology');
  assert.strictEqual(et.L, 8);
  assert.ok(et.gain > 0);
  assert.ok(Number.isFinite(et.roiH));
  // simulace zvedne úroveň výzkumu: cena a doba se dál přepočítají od úrovně záznamu (refL)
  const rUp = R({ energy_technology: { level: 8, refL: 8, cost: levelCost('energy_technology', 8), req: {}, sec: 100 }, astrophysics: { level: 4, refL: 4, cost: levelCost('astrophysics', 4), req: {}, sec: 4800 } });
  const up = acts(pe, { research: rUp });
  const et9 = find(up, 'r', 'energy_technology');
  assert.strictEqual(et9.L, 9);
  assert.deepStrictEqual(et9.cost, levelCost('energy_technology', 9));
  assert.ok(close(et9.sec, 200));
  const as5 = find(up, 'col', 'astrophysics');
  assert.deepStrictEqual(as5.cost, levelCost('astrophysics', 5));
  assert.ok(close(as5.sec, 9600));
  const et0 = find(a0, 'r', 'energy_technology');
  assert.strictEqual(et0.gain, 0);
  assert.strictEqual(et0.roiH, Infinity);

  // sklad: zásoba + příjem za hodinu přeteče strop -> sklad s roiH 0
  const ps = pl({ fill: Object.assign({}, FILL, { metal: { rate: 200, cap: 1000 } }), stock: { metal: 900 } });
  const st = find(acts(ps), 'b', 'metal_storage');
  assert.ok(st && /sklad se plní/.test(st.why));
  assert.strictEqual(st.roiH, 0);
  assert.strictEqual(st.L, 11);
  assert.ok(!find(a0, 'b', 'metal_storage'));
  // sklad dojde až po stavbě, která běží 10 h
  const ps2 = pl({ busy: 36e6, fill: Object.assign({}, FILL, { metal: { rate: 2e5, cap: 1e7 } }), stock: { metal: 8.5e6 } });
  assert.ok(!find(acts(ps2), 'b', 'metal_storage'));
  assert.ok(find(acts(ps2, { now: 1 }), 'b', 'metal_storage'));

  // Astrofyzika -> kolonie s příjmem nejmenší planety; plný počet planet -> nic
  const small = pl({ id: 'B', lv: { research_lab: 1 }, fill: { metal: { rate: 100 }, crystal: { rate: 50 }, deuterium: { rate: 0 } } });
  const home = pl({});
  const col = find(acts(home, { all: [home, small] }), 'col', 'astrophysics');
  assert.ok(col);
  assert.strictEqual(col.L, 4);
  assert.deepStrictEqual(col.cost, levelCost('astrophysics', 4));
  assert.strictEqual(col.sec, 4800);
  assert.ok(close(col.gain, msu({ metal: 100, crystal: 50 })));
  assert.ok(!find(acts(home, { planets: 9, maxPlanets: 9 }), 'col', 'astrophysics'));
  // výzkum, mise a Akademie dává jen domovská planeta (nejvyšší laboratoř); jiná planeta jen budovy
  const other = acts(small, { all: [home, small], academy: { free: 3 }, mission: { claim: { n: 1, text: '' }, next: [] } });
  assert.ok(other.every((a) => a.kind === 'b'));
  assert.ok(find(other, 'b', 'metal_mine'));
  // skutečná čísla MainVersum: zisk dolu 23 -> 24 = přírůstek vzorce × celkový násobek (rychlost vesmíru ×40 a bonus planety)
  const real = radcePlanet({ id: 'M', lv: LV, energy: 5000, rows: { metal_mine: { cost: levelCost('metal_mine', 24), prod: 247138, sec: 600 } }, fill: Object.assign({}, FILL, { metal: { rate: 343892, cap: 1e9 } }) });
  const mr = find(acts(real), 'b', 'metal_mine');
  assert.ok(close(mr.gain, (radceProd('metal_mine', 24) - radceProd('metal_mine', 23)) * 343892 / radceProd('metal_mine', 23)));
  assert.ok(mr.gain > 49000 && mr.gain < 51000, String(mr.gain)); // ≈ 343 892 × 0,1478
  // čerstvá kolonie bez řádků: žádné NaN
  const fresh = acts(radcePlanet({ id: 'N', lv: {} }));
  for (const a of fresh) for (const k of ['gain', 'pts', 'sec']) assert.ok(Number.isFinite(a[k]), a.type + ' ' + k);
}
// Rádce: rozestup dolů 38 / 36 / 34 a ostatní budovy
{
  const { radceActions, radcePlanet, levelCost, msu } = require('../cozmo-plus.user.js');
  const BIG = { metal: 1e12, crystal: 1e12, deuterium: 1e12 }, F = { rate: 1e6, cap: 1e13 };
  const MINES = ['metal_mine', 'crystal_mine', 'deuterium_synthesizer'];
  const pl = (lv, o) => radcePlanet(Object.assign({ id: 'A', lv: Object.assign({ solar_plant: 40, metal_storage: 15, crystal_storage: 15, deuterium_tank: 15 }, lv), energy: 1e9, fill: { metal: F, crystal: F, deuterium: F }, stock: BIG }, o));
  const acts = (p, acc) => radceActions(p, Object.assign({ research: {} }, acc)).filter((a) => a.kind === 'b');
  const mine = (m, c, d) => { const x = acts(pl({ metal_mine: m, crystal_mine: c, deuterium_synthesizer: d })).filter((a) => MINES.includes(a.type)); assert.strictEqual(x.length, 1); return x[0].type + ' ' + x[0].L; };
  assert.strictEqual(mine(38, 35, 34), 'crystal_mine 36');
  assert.strictEqual(mine(38, 36, 33), 'deuterium_synthesizer 34');
  assert.strictEqual(mine(38, 36, 34), 'metal_mine 39', 'rozestup sedí: první jde kov');
  assert.strictEqual(mine(39, 36, 34), 'crystal_mine 37');
  assert.strictEqual(mine(39, 37, 34), 'deuterium_synthesizer 35');
  assert.strictEqual(mine(40, 38, 20), 'deuterium_synthesizer 21', 'nejvíc pozadu');

  const M = { metal_mine: 39, crystal_mine: 37, deuterium_synthesizer: 35 }; // další důl = kov 40
  const FULL = { nanite_factory: 30, robotics_factory: 30, shipyard: 30, research_lab: 30, sensor_phalanx: 30, sensor_disruptor: 5, jump_gate: 4 };
  const extra = (lv, o, acc) => acts(pl(Object.assign({}, M, FULL, lv), o), acc).find((a) => !MINES.includes(a.type));
  const mineRoi = acts(pl(Object.assign({}, M, FULL)))[0].roiH;
  assert.ok(!extra({}), 'drahé budovy a budovy na maximu se neradí');
  for (const [t, L] of [['nanite_factory', 7], ['robotics_factory', 12], ['shipyard', 10], ['research_lab', 14], ['sensor_phalanx', 3], ['sensor_disruptor', 1], ['jump_gate', 1]]) {
    const a = extra({ [t]: L });
    assert.ok(a && a.type === t && a.L === L + 1, t);
    assert.ok(a.roiH < mineRoi && a.roiH > mineRoi * 0.99, 'levná budova jde těsně před důl');
    assert.strictEqual(a.gain, 0, 'nic netěží, zisk neslibuje');
    assert.ok(msu(a.cost) <= msu(levelCost('metal_mine', 40)));
  }
  // z levných ta s nejvíc body; bez surovin na planetě se na ni nečeká
  assert.strictEqual(extra({ nanite_factory: 7, sensor_phalanx: 3, research_lab: 14 }).type, 'nanite_factory');
  assert.ok(!extra({ nanite_factory: 7 }, { stock: { metal: 1e12, crystal: 1e12, deuterium: 0 } }));
  // první nanity až po robotice 10 a počítačové technologii 10
  const R = (L) => ({ research: { computer_technology: { level: L, cost: levelCost('computer_technology', L + 1) } } });
  assert.ok(!extra({ nanite_factory: 0 }, {}, R(9)));
  assert.strictEqual(extra({ nanite_factory: 0 }, {}, R(10)).type, 'nanite_factory');
  assert.ok(!extra({ nanite_factory: 0, robotics_factory: 9, sensor_phalanx: 30 }, {}, R(10)).type.includes('nanite'));
  // laboratoř jiné planety nepřeroste domov výzkumu
  const home = pl(Object.assign({}, M, FULL, { research_lab: 15 }), { id: 'H' }), col = (L) => pl(Object.assign({}, M, FULL, { research_lab: L }));
  assert.ok(!acts(col(14), { all: [home, col(14)] }).some((a) => a.type === 'research_lab'));
  assert.ok(acts(col(13), { all: [home, col(13)] }).some((a) => a.type === 'research_lab' && a.L === 14));
  // sklad menší než cena dalšího dolu
  const st = acts(pl(Object.assign({}, M, FULL), { stock: {}, fill: { metal: { rate: 1, cap: 1e8 }, crystal: F, deuterium: F } })).find((a) => a.type === 'metal_storage');
  assert.ok(st && /nevejde/.test(st.why));
}
// Rádce růstu, úkol 5: simulace 7 dní
{
  const { radceSim, radcePlanet, levelCost, radceProd } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6;
  const close = (a, b) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));
  const LV = { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12, research_lab: 3, metal_storage: 3, crystal_storage: 3, deuterium_tank: 3 };
  const FILL = { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 1e8 }, deuterium: { rate: 800, cap: 1e8 } };
  const ZERO = { metal: { rate: 0, cap: 1e8 }, crystal: { rate: 0, cap: 1e8 }, deuterium: { rate: 0, cap: 1e8 } };
  const RICH = { metal: 1e7, crystal: 1e7, deuterium: 1e7 };
  const pl = (o) => radcePlanet(Object.assign({ id: 'A', pn: 'Atlas', lv: LV, energy: 2000, stock: {}, fill: FILL }, o));
  const low = (id, o) => pl(Object.assign({ id, lv: Object.assign({}, LV, { research_lab: 1 }) }, o));
  const R = () => ({
    energy_technology: { level: 7, cost: levelCost('energy_technology', 8), req: {}, sec: 100, busy: 0, name: 'Energetická technologie' },
    interplanetary_resource_optimization: { level: 0, cost: levelCost('interplanetary_resource_optimization', 1), req: { lab_level: 10, energy_technology: 8 }, sec: 360, busy: 0 },
    astrophysics: { level: 2, cost: levelCost('astrophysics', 3), req: {}, sec: 4800, busy: 0 },
  });
  const sim = (o, acc) => radceSim(Object.assign({ now: NOW, cargo: [], loot: { metal: 0, crystal: 0, deuterium: 0 }, points: 1000,
    acc: Object.assign({ research: {}, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } }, acc) }, o), { hours: 168, stepH: 1 });
  const first = (r, pid, kinds) => r.steps.find((s) => s.pid === pid && (!kinds || kinds.includes(s.act.kind)));

  // náklad za 3 h na planetu bez příjmu: první krok té planety až po příletu
  const st1 = { planets: [pl({ stock: RICH }), low('B', { fill: ZERO })], cargo: [{ pid: 'B', at: NOW + 3 * HR, res: RICH }] };
  const snap = JSON.stringify(st1);
  const r1 = sim(st1);
  assert.strictEqual(JSON.stringify(st1), snap, 'simulace nemění vstup');
  assert.ok(first(r1, 'B'), 'B má krok po příletu nákladu');
  assert.ok(first(r1, 'B').t >= NOW + 3 * HR, 'B staví dřív, než náklad přiletí');
  assert.ok(first(r1, 'A').t === NOW);

  // kořist ze Statistik jen po návratu poslední známé flotily (žádné dvojí počítání)
  const loot = { metal: 240000, crystal: 240000, deuterium: 240000 }; // 10 000 / h
  const homeZero = () => pl({ fill: ZERO });
  const rl0 = sim({ planets: [homeZero(), low('B')], loot });
  assert.strictEqual(first(rl0, 'A').t, NOW + HR, 'bez nákladu kořist hned od první hodiny');
  const rl1 = sim({ planets: [homeZero(), low('B')], loot, cargo: [{ pid: 'B', at: NOW + 5 * HR, res: { metal: 1, crystal: 0, deuterium: 0 } }] });
  assert.ok(first(rl1, 'A').t >= NOW + 6 * HR, 'kořist započtena před návratem poslední flotily: ' + (first(rl1, 'A').t - NOW) / HR);

  // křivka: 8 bodů (den 0–7), body neklesají, nic není NaN
  for (const r of [r1, rl0, rl1]) {
    assert.strictEqual(r.curve.length, 8);
    assert.strictEqual(r.curve[0].t, NOW);
    assert.strictEqual(r.curve[7].t, NOW + 168 * HR);
    r.curve.forEach((c, i) => { assert.ok(Number.isFinite(c.pts) && Number.isFinite(c.inc), JSON.stringify(c)); if (i) assert.ok(c.pts >= r.curve[i - 1].pts); });
  }
  assert.strictEqual(r1.curve[0].pts, 1000);

  // Astrofyzika -> po výzkumu a letu nová planeta, která má kroky
  const ra = sim({ planets: [pl({ stock: RICH })] }, { research: { astrophysics: { level: 0, cost: levelCost('astrophysics', 1), req: {}, sec: 3600, busy: 0 } } });
  const as = ra.steps.find((s) => s.act.kind === 'col' && s.act.type === 'astrophysics');
  assert.ok(as, 'astrofyzika v plánu');
  const newSteps = ra.steps.filter((s) => s.pid !== 'A');
  assert.ok(newSteps.length > 0, 'nová planeta má kroky');
  assert.ok(newSteps[0].t >= as.t + 3 * HR, 'nová planeta až po výzkumu (1 h) a letu (2 h)');
  for (const s of ra.steps) for (const k of ['sec', 'pts', 'roiH']) assert.ok(Number.isFinite(s.act[k]), s.act.type + ' ' + k);
  for (const c of ra.curve) assert.ok(Number.isFinite(c.pts) && Number.isFinite(c.inc));

  // výkon: 3 planety, 168 h, výzkumy
  const t0 = Date.now();
  const rp = sim({ planets: [pl({ stock: RICH }), low('B'), low('C')] }, { research: R(), maxPlanets: 3 });
  const ms = Date.now() - t0;
  assert.ok(ms < 200, 'simulace trvala ' + ms + ' ms');
  assert.ok(rp.steps.length > 0);

  // mise 26: 5 planet a 25 000 bodů -> +3M kovu na domovskou planetu v kroku splnění, dřív ne
  const m26 = { n: 26, need: { planets: 5, points: 25000 }, reward: { metal: 3e6, crystal: 0, deuterium: 0 } };
  const home26 = () => pl({ fill: ZERO, stock: { metal: 0, crystal: 1e6, deuterium: 1e6 } });
  const st26 = (points) => ({ planets: [home26(), low('B', { stock: RICH }), low('C'), low('D')], points });
  const acc26 = { research: { astrophysics: { level: 4, cost: levelCost('astrophysics', 5), req: {}, sec: 1e6, busy: 0 } }, mission: { claim: null, next: [m26] } };
  const rm = sim(st26(24999.99), acc26); // body splní první nákup B v hodině 0, planety až přílet kolonie v hodině 2
  const mis = rm.steps.filter((s) => s.act.kind === 'mis');
  assert.strictEqual(mis.length, 1);
  assert.strictEqual(rm.steps.find((s) => s.act.kind === 'kol').t, NOW, 'volný slot (Astrofyzika 4 = 5 planet) -> kolonizace hned');
  assert.strictEqual(mis[0].t, NOW + 2 * HR, 'odměna v kroku, kdy přiletí 5. planeta');
  assert.strictEqual(mis[0].pid, 'A');
  assert.strictEqual(first(rm, 'A', ['b', 'r']).t, NOW + 2 * HR, 'domov staví až z odměny');
  const rm0 = sim(st26(0), acc26);
  assert.ok(!rm0.steps.some((s) => s.act.kind === 'mis'), 'bez bodů žádná odměna');
  assert.ok(!first(rm0, 'A', ['b', 'r']), 'bez odměny domov nemá kov');
  // úrovně z podmínek: jméno se skrytým dělením se najde; neznámé jméno -> mise se nesimuluje
  const mLv = { n: 40, need: { levels: { 'Důl na kov': 11 } }, reward: { metal: 0, crystal: 0, deuterium: 5e6 } };
  const mBad = { n: 41, need: { levels: { 'Neznámá věc': 1 } }, reward: { metal: 1e6, crystal: 0, deuterium: 0 } };
  const rlv = sim({ planets: [pl({ stock: RICH, names: { metal_mine: 'Důl\u00AD na kov' } })] }, { mission: { claim: null, next: [mLv, mBad] } });
  const mm = rlv.steps.filter((s) => s.act.kind === 'mis');
  assert.deepStrictEqual(mm.map((s) => s.act.L), [40]);
  const mine11 = rlv.steps.find((s) => s.act.type === 'metal_mine' && s.act.L === 11);
  assert.ok(mine11 && mm[0].t >= mine11.t + mine11.act.sec * 1000, 'odměna až po dostavění dolu');

  // výzkum platí jen domov (nejvyšší laboratoř); bohatá planeta s nízkou laboratoří na něj nesahá
  const rr = sim({ planets: [pl({ fill: ZERO }), low('B', { stock: RICH })] }, { research: R() });
  assert.ok(!rr.steps.some((s) => s.act.kind === 'r' || s.act.kind === 'col'), 'výzkum zaplacen z jiné planety');
  assert.ok(rr.steps.some((s) => s.pid === 'B'));
  const rr2 = sim({ planets: [pl({ fill: ZERO }), low('B', { stock: RICH })], cargo: [{ pid: 'A', at: NOW + 5 * HR, res: RICH }] }, { research: R() });
  const rs = rr2.steps.filter((s) => s.act.kind === 'r' || s.act.kind === 'col');
  assert.ok(rs.length > 0 && rs.every((s) => s.pid === 'A'));
  assert.ok(rs[0].t >= NOW + 5 * HR);

  // doba bez řádku hry: k = doba · (1 + roboti) · 2^nanity / (kov + krystal), medián ze známých řádků
  const rowA = { metal_mine: { cost: { metal: 1000, crystal: 250, deuterium: 0 }, sec: 2500, prod: 0 } };
  const fresh = radcePlanet({ id: 'N', lv: { robotics_factory: 1 }, stock: RICH });
  const rk = sim({ planets: [pl({ lv: Object.assign({}, LV, { robotics_factory: 4 }), rows: rowA, fill: ZERO }), fresh] });
  const fn = first(rk, 'N');
  assert.ok(fn);
  assert.ok(Math.abs(fn.act.sec - 10 * (fn.act.cost.metal + fn.act.cost.crystal) / 2) < 1e-6, 'odhad doby ' + fn.act.sec);
  const rk0 = sim({ planets: [pl({ fill: ZERO }), radcePlanet({ id: 'N', lv: {}, stock: RICH })] });
  assert.strictEqual(first(rk0, 'N').act.sec, 3600, 'bez řádků nikde -> 3600 s');

  // sklad brzdí jen těžbu: kov 10 000/h do stropu 1000 stačí jen na stavby do 1000; náklad nad strop zůstane a planeta staví
  const capM = { metal: { rate: 10000, cap: 1000 }, crystal: { rate: 0, cap: 1e8 }, deuterium: { rate: 0, cap: 1e8 } };
  assert.ok(sim({ planets: [pl({ fill: capM, stock: { crystal: 1e7, deuterium: 1e7 } })] }).steps.every((s) => s.act.cost.metal <= 1000), 'těžba přeplnila sklad');
  const rc = sim({ planets: [pl({ fill: Object.assign({}, capM, { metal: { rate: 0, cap: 1000 } }) })], cargo: [{ pid: 'A', at: NOW, res: RICH }] });
  assert.ok(rc.steps.length > 0 && rc.steps[0].t === NOW, 'náklad nad strop skladu propadl');
  // nová kolonie dostane medián násobku ostatních planet (tady jediné), ne 1
  const mulA = pl({ stock: RICH, lv: Object.assign({}, LV, { metal_mine: 23 }), fill: Object.assign({}, FILL, { metal: { rate: 343892, cap: 1e8 } }) });
  const rcol = sim({ planets: [mulA] }, { research: { astrophysics: { level: 0, cost: levelCost('astrophysics', 1), req: {}, sec: 3600, busy: 0 } } });
  const cm = rcol.steps.find((s) => s.pid !== 'A' && s.act.type === 'metal_mine' && s.act.L === 1);
  assert.ok(cm, 'kolonie staví důl na kov 1');
  assert.ok(close(cm.act.gain, radceProd('metal_mine', 1) * mulA.bonus.metal), 'násobek kolonie ' + cm.act.gain / radceProd('metal_mine', 1));
  for (const c of rcol.curve) assert.ok(Number.isFinite(c.pts) && Number.isFinite(c.inc));
  // rozběhnutá stavba do 1,5 h: planeta čeká, pak úroveň +1 (další důl je 12)
  const rb = sim({ planets: [pl({ stock: RICH, busy: NOW + 1.5 * HR, busyType: 'metal_mine' })] });
  assert.strictEqual(first(rb, 'A').t, NOW + 2 * HR);
  assert.strictEqual(rb.steps.find((s) => s.act.type === 'metal_mine').act.L, 12);
}

// Stará nosnost lodí (Atlas 6. 12. 2026): uloženo VT 30 250 / MT 6 050 / PF 10 000, hra po výzkumu počítá 36 500 / 7 300 / 12 500.
// Zprávy o špionáži nesou počty lodí od hry → stará nosnost se pozná a opraví dolní mezí (loot / n).
{
  const { spyUnits } = require('../cozmo-plus.user.js');
  const spy = [
    { loot: 1152283 * 0.5, n: { large_cargo: 16, small_cargo: 79, pathfinder: 47 } },
    { loot: 976128 * 0.5, n: { large_cargo: 14, small_cargo: 67, pathfinder: 40 } },
    { loot: 104543 * 0.5, n: { large_cargo: 2, small_cargo: 8, pathfinder: 5 } },
    { loot: 394543 * 0.5, n: { large_cargo: 6, small_cargo: 28, pathfinder: 16 } },
  ];
  const fix = spyUnits({ large_cargo: 30250, small_cargo: 6050, pathfinder: 10000 }, spy);
  for (const k of ['large_cargo', 'small_cargo', 'pathfinder']) {
    assert.ok(fix[k] > 0, 'oprava ' + k);
    spy.forEach((s) => assert.strictEqual(Math.ceil(s.loot / fix[k]), s.n[k], k + ' sedí na hru'));
  }
  // přesná nosnost ze Flotily se nepřepisuje
  assert.deepStrictEqual(spyUnits({ large_cargo: 36500, small_cargo: 7300, pathfinder: 12500 }, spy), {});
  // zpráva bez počtů nebo s nesmyslem nic nemění
  assert.deepStrictEqual(spyUnits({ large_cargo: 30250 }, [{ loot: NaN, n: {} }, { loot: 1000, n: { large_cargo: 0 } }]), {});
  // rozporná data (nejde najít jednu nosnost) → žádný odhad
  assert.deepStrictEqual(spyUnits({ large_cargo: 1000 }, [{ loot: 100000, n: { large_cargo: 2 } }, { loot: 100000, n: { large_cargo: 5 } }]), {});
}

// Rádce růstu, úkol 6: „Teď“ a stav dat
{
  const { radceNow, radcePlanet, levelCost } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6, MIN = 6e4;
  const LV = { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12, research_lab: 3, metal_storage: 3, crystal_storage: 3, deuterium_tank: 3 };
  const FILL = { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 1e8 }, deuterium: { rate: 800, cap: 1e8 } };
  const RICH = { metal: 1e7, crystal: 1e7, deuterium: 1e7 };
  const pl = (o) => radcePlanet(Object.assign({ id: 'A', pn: 'Atlas', t: NOW - HR, lv: LV, energy: 2000, stock: RICH, fill: FILL }, o));
  const low = (id, o) => pl(Object.assign({ id, pn: 'Ves ' + id, lv: Object.assign({}, LV, { research_lab: 1 }) }, o));
  const st = (o) => Object.assign({ now: NOW, planets: [pl()], missing: [], cargo: [], acc: { research: {}, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } } }, o);
  const snap = (x) => JSON.stringify(x);

  // bohatá planeta: akce hned, bez čekání
  const s0 = st();
  const k0 = snap(s0);
  const n0 = radceNow(s0);
  assert.strictEqual(snap(s0), k0, 'vstup se nemění');
  assert.strictEqual(n0.items.length, 1);
  assert.ok(n0.items[0].act && n0.items[0].waitMin === undefined && !n0.items[0].stale && !n0.items[0].busy);
  assert.strictEqual(snap(radceNow(s0)), snap(n0), 'deterministické');

  // chybějící záznam a starý záznam (> 24 h) = stale, bez akce, todo
  const n1 = radceNow(st({ planets: [pl(), low('B', { t: NOW - 25 * HR })], missing: [{ id: 'C', name: 'Cizí' }] }));
  assert.strictEqual(n1.items.length, 3);
  assert.ok(n1.items[1].stale && !n1.items[1].act && n1.items[1].pid === 'B');
  assert.ok(n1.items[2].stale && !n1.items[2].act && n1.items[2].pid === 'C');
  assert.ok(n1.todo.includes('Otevři Impérium') && n1.todo.includes('Otevři Budovy planety Cizí') && n1.items[2].miss && !n1.items[1].miss, JSON.stringify(n1.todo));
  assert.ok(!n1.items[0].stale, 'čerstvá planeta není stale');
  assert.ok(!radceNow(st({ planets: [pl({ t: NOW - 24 * HR })] })).items[0].stale, 'přesně 24 h ještě není stale');

  // zaneprázdněná planeta: busy, until, bez akce
  const n2 = radceNow(st({ planets: [pl({ busy: NOW + 2 * HR })] }));
  assert.ok(n2.items[0].busy && !n2.items[0].act && n2.items[0].until === NOW + 2 * HR);
  assert.ok(!radceNow(st({ planets: [pl({ busy: NOW - 1 })] })).items[0].busy, 'dokončená stavba není busy');

  // nevyzvednutá odměna = první položka, claim na domově
  const acc3 = { research: {}, maxPlanets: 9, mission: { claim: { n: 4, text: 'Odměna' }, next: [] }, academy: { free: 0 } };
  const n3 = radceNow(st({ planets: [low('B'), pl()], acc: acc3 }));
  assert.strictEqual(n3.items.length, 3);
  assert.strictEqual(n3.items[0].act.kind, 'claim');
  assert.strictEqual(n3.items[0].pid, 'A', 'claim patří domovu (nejvyšší laboratoř)');
  assert.strictEqual(n3.items[1].pid, 'B');

  // Akademie: todo
  const n4 = radceNow(st({ acc: { research: {}, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 7 } } }));
  assert.ok(n4.todo.includes('Rozdej 7 bodů v Akademii'), JSON.stringify(n4.todo));
  assert.strictEqual(n4.items.length, 1);

  // nedostatek surovin: waitMin z příjmu; cargo v budoucnu zkrátí, staré cargo se ignoruje
  const poor = (o) => pl(Object.assign({ stock: { metal: 0, crystal: 0, deuterium: 0 } }, o));
  const a0 = radceNow(st({ planets: [poor()] })).items[0];
  assert.ok(a0.act && a0.waitMin > 0 && Number.isFinite(a0.waitMin), JSON.stringify(a0.waitMin));
  const cost = a0.act.cost, RATE = { metal: 3000, crystal: 1500, deuterium: 800 };
  const exp = Math.max(...['metal', 'crystal', 'deuterium'].map((r) => cost[r] / RATE[r])) * 60;
  assert.ok(Math.abs(a0.waitMin - exp) <= 1, a0.waitMin + ' vs ' + exp);
  const big = { metal: 1e9, crystal: 1e9, deuterium: 1e9 };
  const a1 = radceNow(st({ planets: [poor()], cargo: [{ pid: 'A', at: NOW + 10 * MIN, res: big }] })).items[0];
  assert.ok(Math.abs(a1.waitMin - 10) <= 1, "cargo zkrátí čekání: " + a1.waitMin);
  const a2 = radceNow(st({ planets: [poor()], cargo: [{ pid: 'A', at: NOW - 5 * MIN, res: big }] })).items[0];
  assert.ok(Math.abs(a2.waitMin - a0.waitMin) < 1e-9, 'doletělý náklad se ignoruje');
  const a3 = radceNow(st({ planets: [poor()], cargo: [{ pid: 'B', at: NOW + MIN, res: big }] })).items[0];
  assert.ok(Math.abs(a3.waitMin - a0.waitMin) < 1e-9, 'náklad cizí planety se nepočítá');

  // nikdy nezaplatitelné do 7 dní: Infinity a vysvětlení
  const a4 = radceNow(st({ planets: [poor({ fill: { metal: { rate: 0, cap: 1e8 }, crystal: { rate: 0, cap: 1e8 }, deuterium: { rate: 0, cap: 1e8 } } })] })).items[0];
  assert.strictEqual(a4.waitMin, Infinity);
  assert.ok(/7 dn/.test(a4.why), a4.why);

  // výzkum jen při volné frontě; obsazená fronta výzkum vyřadí
  const R = () => ({ astrophysics: { level: 2, cost: levelCost('astrophysics', 3), req: {}, sec: 4800, busy: 0 } });
  const accR = (busy) => { const r = R(); r.astrophysics.busy = busy; return { research: r, planets: 4, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } }; };
  const rb = radceNow(st({ planets: [pl({ lv: Object.assign({}, LV, { metal_mine: 1, crystal_mine: 1, deuterium_synthesizer: 1 }) })], acc: accR(NOW + HR) })).items[0];
  assert.ok(rb.act && rb.act.kind !== 'r' && rb.act.kind !== 'col', 'výzkum při obsazené frontě: ' + (rb.act && rb.act.kind));

  // zvolená akce domova, když fronta výzkumu je volná: výzkum je nabídnut (1), jen domovem (2)
  const weak = Object.assign({}, LV, { metal_mine: 40, crystal_mine: 40, deuterium_synthesizer: 40 }); // doly nestojí za to, výzkum vyhraje
  const R2 = () => ({ astrophysics: { level: 2, cost: { metal: 1, crystal: 1, deuterium: 1 }, req: {}, sec: 60, busy: 0 } });
  const accF = (mission) => ({ research: R2(), planets: 4, maxPlanets: 9, mission: mission || { claim: null, next: [] }, academy: { free: 0 } });
  const isR = (it) => it.act && (it.act.kind === 'r' || it.act.kind === 'col');
  const rh = radceNow(st({ planets: [pl({ lv: weak }), low('B', { lv: Object.assign({}, weak, { research_lab: 1 }) })], acc: accF() }));
  assert.ok(isR(rh.items[0]), 'domov dostane výzkum: ' + (rh.items[0].act && rh.items[0].act.kind));
  assert.ok(rh.items.filter((it) => it.pid === 'B').every((it) => !isR(it)), 'nedomovská planeta výzkum nedostane');

  // stale domov: odměna mise zůstane první, pid = domov, výzkum nikde
  const sh = radceNow(st({ planets: [low('B', { lv: Object.assign({}, weak, { research_lab: 1 }) }), pl({ lv: weak, t: NOW - 30 * HR })], acc: accF({ claim: { n: 4, text: 'Odměna' }, next: [] }) }));
  assert.strictEqual(sh.items[0].act.kind, 'claim');
  assert.strictEqual(sh.items[0].pid, 'A');
  assert.ok(sh.items.every((it) => !isR(it)), 'stale domov: výzkum nikde');
  assert.ok(sh.items.some((it) => it.pid === 'A' && it.stale) && sh.todo.includes('Otevři Impérium'));

  // domov zaneprázdněný budovou smí zadat výzkum (busy + act r/col), laboratoří ne; budovu mu nenabízíme
  const bh = radceNow(st({ planets: [pl({ lv: weak, busy: NOW + HR, busyType: 'metal_mine' })], acc: accF() })).items[0];
  assert.ok(bh.busy && bh.until === NOW + HR && isR(bh), 'busy domov: výzkum');
  const lh = radceNow(st({ planets: [pl({ lv: weak, busy: NOW + HR, busyType: 'research_lab' })], acc: accF() })).items[0];
  assert.ok(lh.busy && !lh.act, 'laboratoř zaneprázdněná: bez akce');
  // plny sklad: krystal na stropu (0 volneho mista), vyroba stojí -> bez nakladu Infinity
  const FF = { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 10 }, deuterium: { rate: 800, cap: 1e8 } };
  const af = radceNow(st({ planets: [pl({ stock: { metal: 1e8, crystal: 10, deuterium: 1e8 }, fill: FF })] })).items[0];
  assert.ok(af.act.cost.crystal > 10, 'test předpokládá cenu krystalu nad stropem');
  assert.strictEqual(af.waitMin, Infinity, 'plný sklad blokuje výrobu');

  // naklad ve vice usecich: prvni nestaci, druhy ano (kov mame, krystal a deuterium jen z nakladu)
  const mkP = (stock) => poor({ stock, fill: { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 0, cap: 1e8 }, deuterium: { rate: 0, cap: 1e8 } } });
  const base = radceNow(st({ planets: [mkP({ metal: 0, crystal: 0, deuterium: 0 })] })).items[0].act.cost;
  assert.ok(base.crystal >= 2);
  const half = { metal: 0, crystal: Math.ceil(base.crystal / 2), deuterium: Math.ceil(base.deuterium / 2) };
  const own = { metal: base.metal, crystal: 0, deuterium: 0 };
  const s6 = radceNow(st({ planets: [mkP(own)], cargo: [{ pid: 'A', at: NOW + 10 * MIN, res: half }, { pid: 'A', at: NOW + 20 * MIN, res: half }] })).items[0];
  assert.strictEqual(s6.waitMin, 20, 'druhý náklad dorovná cenu: ' + s6.waitMin);

  // kolo 2 (1): zaneprázdněný domov nedostane výzkum s řetězem přes budovu (laboratoř); bez zaneprázdnění ho dostane
  const iroOnly = () => ({ energy_technology: { level: 7, cost: levelCost('energy_technology', 8), req: {}, sec: 100, busy: 0 }, interplanetary_resource_optimization: { level: 0, cost: { metal: 1, crystal: 1, deuterium: 1 }, req: { lab_level: 10, energy_technology: 8 }, sec: 360, busy: 0 } });
  const accI = { research: iroOnly(), planets: 4, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } };
  const ctl1 = radceNow(st({ planets: [pl({ lv: weak })], acc: accI })).items[0];
  assert.ok(ctl1.act && ctl1.act.type === 'interplanetary_resource_optimization' && ctl1.act.chain.some((c) => c.type === 'research_lab'), 'kontrola: bez zaneprázdnění je nabídnuta Optimalizace s laboratoří: ' + JSON.stringify(ctl1.act && ctl1.act.chain));
  const bi = radceNow(st({ planets: [pl({ lv: weak, busy: NOW + HR, busyType: 'metal_mine' })], acc: accI })).items[0];
  assert.ok(bi.busy && !(bi.act && (bi.act.chain || []).some((c) => c.type === 'research_lab')), 'řetěz s laboratoří zabírá i stavbu: ' + (bi.act && bi.act.type));

  // (2) zaneprázdněná nedomovská planeta výzkum nedostane, i když je fronta volná
  const nb = radceNow(st({ planets: [pl({ lv: weak }), low('B', { lv: Object.assign({}, weak, { research_lab: 1 }), busy: NOW + HR, busyType: 'metal_mine' })], acc: accF() }));
  const nbB = nb.items.filter((it) => it.pid === 'B');
  assert.ok(nbB.length === 1 && nbB[0].busy && !nbB[0].act, 'busy nedomov bez akce');

  // (3) zaneprázdněný domov nikdy nedostane budovu, i když by měla nejlepší návratnost
  const accB = { research: { astrophysics: { level: 2, cost: levelCost('astrophysics', 3), req: {}, sec: 4800, busy: 0 } }, planets: 4, maxPlanets: 9, mission: { claim: null, next: [] }, academy: { free: 0 } };
  const ctl3 = radceNow(st({ acc: accB })).items[0];
  assert.strictEqual(ctl3.act.kind, 'b', 'kontrola: volný domov staví budovu');
  const b3 = radceNow(st({ planets: [pl({ busy: NOW + HR, busyType: 'solar_plant' })], acc: accB })).items[0];
  assert.ok(b3.busy && (!b3.act || b3.act.kind !== 'b'), 'busy domov: žádná budova');

  // (4) zaneprázdněný domov při obsazené frontě výzkumu: bez akce
  const accQ = accF(); accQ.research.astrophysics.busy = NOW + HR;
  const q4 = radceNow(st({ planets: [pl({ lv: weak, busy: NOW + HR, busyType: 'metal_mine' })], acc: accQ })).items[0];
  assert.ok(q4.busy && !q4.act, 'busy domov + busy výzkum: bez akce');

  // (5) cap 0 = strop ze skladu (radceCap), ne neomezeně: cena krystalu nad stropem skladu úrovně 0 (160 000)
  const bigRows = {}; for (const t of ['metal_mine', 'crystal_mine', 'deuterium_synthesizer']) bigRows[t] = { cost: { metal: 100, crystal: 1e6, deuterium: 0 }, sec: 10, prod: 0 };
  const lv0 = Object.assign({}, LV, { metal_storage: 0, crystal_storage: 0, deuterium_tank: 0 });
  const c0 = radceNow(st({ planets: [pl({ lv: lv0, rows: bigRows, stock: { metal: 1e7, crystal: 0, deuterium: 1e7 }, fill: { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 0 }, deuterium: { rate: 800, cap: 1e8 } } })] })).items[0];
  assert.ok(c0.act && c0.act.cost.crystal > 160000, 'test předpokládá cenu krystalu nad stropem: ' + (c0.act && JSON.stringify(c0.act.cost)));
  assert.strictEqual(c0.waitMin, Infinity, 'cap 0 -> strop skladu úrovně 0, výroba cenu nezaplatí');

  // (6) stale domov: odměna mise si drží warn
  const wn = radceNow(st({ planets: [pl({ lv: weak, t: NOW - 30 * HR, busy: NOW + HR, busyType: 'metal_mine', names: { metal_mine: 'Důl na kov' } })], acc: accF({ claim: { n: 4, text: 'Získáš +1 Důl na kov' }, next: [] }) }));
  assert.strictEqual(wn.items[0].act.kind, 'claim');
  assert.ok(wn.items[0].act.warn, 'claim zachovává warn');
}

// Rádce růstu: planety vynechané hráčem (1.58.0)
{
  const { radceStateOf, radceNow, radceSim } = require('../cozmo-plus.user.js');
  const NOW = 1.8e12, res = { metal: 1e7, crystal: 1e7, deuterium: 1e7 };
  const rec = (pn, lab) => ({ t: NOW, pn, lv: { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12, research_lab: lab },
    fill: { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 1e8 }, deuterium: { rate: 800, cap: 1e8 } }, stock: res });
  const known = [{ id: '3', name: 'C', coord: '1:2:5' }, { id: '1', name: 'A', coord: '1:2:3' }, { id: '2', name: 'B', coord: '1:2:4' }, { id: '4', name: 'D', coord: '1:2:6' }];
  const st = (skip) => radceStateOf({ b: { 1: rec('A', 50), 2: rec('B', 60), 3: rec('C', 1) }, known, skip, r: { t: NOW, list: { energy_technology: { level: 1, cost: { metal: 0, crystal: 800, deuterium: 400 }, sec: 60 } } } }, NOW);
  const ids = (s) => [...new Set(radceNow(s).items.map((i) => String(i.pid)))].sort().join();
  assert.strictEqual(ids(st(null)), '1,2,3,4');
  const s = st({ 1: 1, 4: 1, 99: 1 });
  assert.strictEqual(ids(s), '2,3', 'vynechaná planeta ani výzva otevřít její Budovy');
  assert.ok(!radceNow(s).todo.some((t) => /planety D/.test(t)));
  assert.deepStrictEqual(s.every.map((p) => [p.id, p.skip]), [['3', false], ['1', true], ['2', false], ['4', true]], 'seznam k odkliknutí v pořadí hry');
  assert.ok(radceSim(s).steps.length && radceSim(s).steps.every((x) => ['2', '3'].includes(String(x.pid))), 'ani plán na 7 dní');
  assert.strictEqual(s.acc.planets, 4, 'účet má dál 4 planety');
  const labs = (skip) => radceStateOf({ b: { 1: rec('A', 60), 2: rec('B', 60), 3: rec('C', 60), 4: rec('D', 60) }, known, skip }, NOW).acc.q;
  assert.deepStrictEqual([labs({ 1: 1 }), labs({ 1: 1, 2: 1, 3: 1 })], [2, 2], '240 úrovní laboratoří = dál 2 fronty výzkumu');
  assert.deepStrictEqual(st({}), st(null));
  const none = st({ 1: 1, 2: 1, 3: 1, 4: 1 });
  assert.deepStrictEqual([radceNow(none).items, radceNow(none).todo[0], radceSim(none).steps], [[], 'Vynechal jsi všechny planety', []]);
  ['x', [1], 5].forEach((bad) => assert.strictEqual(ids(st(bad)), '1,2,3,4', 'vadný záznam = nic nevynechat'));
}

// Rádce růstu, úkol 7: state z uložených záznamů (radceStateOf)
{
  const { radceStateOf, radceNow, radceSim } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6;
  const LV = { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12, research_lab: 3 };
  const FILL = { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 1e8 }, deuterium: { rate: 800, cap: 1e8 } };
  const rec = (o) => Object.assign({ t: NOW - HR, pn: 'Atlas [1:2:3]', lv: LV, rows: {}, fill: FILL, stock: { metal: '1000', crystal: 0, deuterium: 0 }, busy: 0, busyType: '', names: {} }, o);
  const known = [{ id: '1', name: 'Atlas', coord: '1:2:3' }, { id: '2', name: 'Beta', coord: '1:2:4' }];
  const s = radceStateOf({
    b: { 1: rec(), 9: rec({ pn: 'Opuštěná' }) }, e: { t: NOW, 1: { energy: '500' } },
    r: { t: NOW, list: { astrophysics: { level: '2', cost: { metal: '4000' }, sec: 60 }, bad: 'x' } }, m: null, a: { t: NOW, free: '3', total: 22 },
    c: [{ to: '1:2:3', at: NOW + HR, res: { metal: '5000', crystal: 'x' } }, { to: '1:2:3', at: NOW, res: { metal: 1 } }, { to: '9:9:9', at: NOW + HR, res: {} }, null, 'x'],
    known, days: { '2026-12-05': { r: { n: 1, metal: 3000, crystal: 0, deuterium: 0, loss: 0 } }, '2026-12-06': { r: { n: 1, metal: 9e9 } } }, today: '2026-12-06',
  }, NOW);
  assert.deepStrictEqual(s.planets.map((p) => p.id), ['1'], 'planeta mimo seznam účtu vypadne');
  assert.strictEqual(s.planets[0].energy, 500, 'energie z Impéria');
  assert.strictEqual(s.planets[0].stock.metal, 4001, 'zásoba dopočtená do teď (1 h × 3000) + náklad přistálý teď (1), text -> číslo');
  assert.deepStrictEqual(s.cargo, [{ pid: '1', at: NOW + HR, res: { metal: 5000, crystal: 0, deuterium: 0 } }], 'náklad: at <= now pryč, cizí souřadnice pryč, text -> číslo');
  assert.deepStrictEqual(s.missing, [{ id: '2', name: 'Beta' }], 'planeta bez záznamu Budov -> missing');
  assert.deepStrictEqual(Object.keys(s.acc.research), ['astrophysics']);
  assert.strictEqual(s.acc.research.astrophysics.level, 2);
  assert.strictEqual(s.acc.research.astrophysics.cost.metal, 4000);
  assert.strictEqual(s.acc.academy.free, 3);
  assert.strictEqual(s.acc.all, s.planets, 'acc.all = všechny planety');
  assert.strictEqual(s.loot.metal, 3000, 'kořist: průměr dnů se záznamem, dnešek se nepočítá');
  assert.ok(s.hints.includes('Otevři Úroveň velitele (mise)') && !s.hints.includes('Otevři Impérium (energie planet)'), JSON.stringify(s.hints));
  // všechny mise hotové (Aurora 50/50): záznam bez misí s done → žádná výzva „Otevři Úroveň velitele“
  const sd = radceStateOf({ b: { 1: rec() }, known: known.slice(0, 1), m: { t: NOW, claim: null, next: [], done: true } }, NOW);
  assert.ok(!sd.hints.includes('Otevři Úroveň velitele (mise)'), JSON.stringify(sd.hints));
  const n = radceNow(s);
  assert.ok(n.items[0].act && n.todo.includes('Otevři Budovy planety Beta'), JSON.stringify(n.todo));
  assert.ok(Array.isArray(radceSim(s).steps));

  // stavba ze záznamu skončila: stará data, planeta je stale (nic se nehádá)
  const sb = radceStateOf({ b: { 1: rec({ busy: NOW - 1, busyType: 'metal_mine' }) }, known: known.slice(0, 1) }, NOW);
  assert.ok(radceNow(sb).items[0].stale, 'dokončená stavba ze záznamu = stale');
  assert.ok(!radceNow(radceStateOf({ b: { 1: rec({ busy: NOW + HR, busyType: 'metal_mine' }) } }, NOW)).items[0].stale, 'běžící stavba není stale');

  // hodiny počítače jdou o 10 min pozadu za hrou: t záznamu je z počítače, výsledek se nesmí změnit
  const MIN = 6e4, age = 24 * HR - 5 * MIN; // čerstvé ještě 5 min; bez převodu hodin by vyšlo 24 h 05 min = stale
  const base = radceStateOf({ b: { 1: rec({ t: NOW - age }) }, known: known.slice(0, 1), dev: NOW }, NOW);
  const lag = radceStateOf({ b: { 1: rec({ t: NOW - age - 10 * MIN }) }, known: known.slice(0, 1), dev: NOW - 10 * MIN }, NOW);
  assert.deepStrictEqual(lag.planets[0].stock, base.planets[0].stock, 'zásoba stejná při posunutých hodinách');
  assert.strictEqual(lag.planets[0].t, base.planets[0].t, 't převedené na hodiny hry');
  assert.ok(!radceNow(base).items[0].stale && !radceNow(lag).items[0].stale, 'posun hodin neudělá z čerstvých dat stará');
  const ahead = radceStateOf({ b: { 1: rec({ t: NOW - 25 * HR + 10 * MIN }) }, known: known.slice(0, 1), dev: NOW + 10 * MIN }, NOW);
  assert.ok(radceNow(ahead).items[0].stale, 'hodiny napřed: 25 h stará data zůstanou stará');

  // měsíc má souřadnice planety: náklad patří planetě (první odkaz seznamu, bez seznamu záznam s doly)
  const cg = [{ to: '1:2:3', at: NOW + HR, res: { metal: 1 } }];
  assert.strictEqual(radceStateOf({ b: { 1: rec() }, c: cg, known: [{ id: '1', name: 'Atlas', coord: '1:2:3' }, { id: '5', name: 'Měsíc', coord: '1:2:3' }] }, NOW).cargo[0].pid, '1');
  assert.strictEqual(radceStateOf({ b: { 4: rec({ pn: 'Měsíc [1:2:3]', lv: { lunar_base: 1 } }), 7: rec() }, c: cg }, NOW).cargo[0].pid, '7', 'bez seznamu: záznam s doly');

  // poškozené úložiště nevyhodí
  const bad = [undefined, null, [], 'x', 5, { b: [], e: [], r: { list: [] }, m: [], a: [], c: {}, known: 'x', days: [], today: '2026-13-45' },
    { b: { 1: { lv: 'x' }, 2: [], 3: null, 4: rec({ fill: [], stock: 'x', rows: [] }) }, r: { list: { energy_technology: { level: 'x', cost: 'y', req: [] } } }, m: { claim: [], next: [null, { need: [], reward: 'x' }] }, c: [{}, { at: 'NaN' }, { to: 5, at: NOW + 1 }] }];
  for (const b of bad) assert.doesNotThrow(() => { const z = radceStateOf(b, NOW); radceNow(z); radceSim(z); }, JSON.stringify(b));
}

// Rádce: přistálý náklad a novější zásoba z horní lišty (pirát se vrátil, planeta už má na stavbu)
{
  const { radceStateOf, radceCargoMerge } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6, MIN = 6e4;
  const FILL = { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 0, cap: 1e8 }, deuterium: { rate: 0, cap: 1e8 } };
  const rec = (o) => Object.assign({ t: NOW - HR, pn: 'Atlas [1:2:3]', lv: { metal_mine: 10 }, rows: {}, fill: FILL, stock: { metal: 1000, crystal: 0, deuterium: 0 }, busy: 0, busyType: '', names: {} }, o);
  const known = [{ id: '1', name: 'Atlas', coord: '1:2:3' }];
  const st = (o) => radceStateOf(Object.assign({ b: { 1: rec() }, known }, o), NOW);
  const land = (at, metal) => ({ from: '1:2:3', to: '5:5:5', at, res: { metal } });

  // náklad přistál po záznamu: přičte se, na cestě už není
  let s = st({ c: [land(NOW - 30 * MIN, 50000)] });
  assert.strictEqual(s.planets[0].stock.metal, 54000, '1000 + 1 h × 3000 + 50000');
  assert.deepStrictEqual(s.cargo, [], 'přistálý náklad není na cestě');
  // přistál před záznamem: záznam ho už obsahuje
  assert.strictEqual(st({ c: [land(NOW - 2 * HR, 50000)] }).planets[0].stock.metal, 4000);
  // sklad: po přistání nad strop výroba stojí (0 → 1500 za 30 min, +9000 = 10500 > strop 10000)
  const capped = rec({ fill: { metal: { rate: 3000, cap: 10000 }, crystal: FILL.crystal, deuterium: FILL.deuterium }, stock: { metal: 0, crystal: 0, deuterium: 0 } });
  assert.strictEqual(st({ b: { 1: capped }, c: [land(NOW - 30 * MIN, 9000)] }).planets[0].stock.metal, 10500);

  // novější zásoba z horní lišty (cgplus:planets:) vyhraje; náklad přistálý před ní už je v ní
  const pl = { 1: { t: NOW - 10 * MIN, s: { metal: 70000, crystal: 5, deuterium: 6 }, r: {}, c: {} } };
  s = st({ pl, c: [land(NOW - 30 * MIN, 50000)] });
  assert.deepStrictEqual(s.planets[0].stock, { metal: 70500, crystal: 5, deuterium: 6 }, 'lišta + 10 min × 3000');
  assert.strictEqual(s.planets[0].t, NOW - HR, 'čas záznamu (úrovně) se nemění: stará data zůstanou stará');
  // starší lišta než záznam: nic
  assert.strictEqual(st({ pl: { 1: { t: NOW - 2 * HR, s: { metal: 9, crystal: 0, deuterium: 0 } } } }).planets[0].stock.metal, 4000);
  // vadná lišta: nic, nevyhodí
  for (const bad of ['x', [], { 1: 'x' }, { 1: { t: 'x', s: { metal: 5 } } }, { 1: { t: NOW, s: { metal: -5, crystal: 0, deuterium: 0 } } }, { 1: { t: NOW + HR, s: { metal: 5, crystal: 0, deuterium: 0 } } }])
    assert.strictEqual(st({ pl: bad }).planets[0].stock.metal, 4000, JSON.stringify(bad));

  // záznam nákladu: přistálý drží 24 h, bez dvojího započtení (lišta ho chvíli ukazuje i po přistání)
  const a = land(NOW - MIN, 100), b = land(NOW + HR, 200), oldL = land(NOW - 25 * HR, 300);
  assert.deepStrictEqual(radceCargoMerge([a, oldL, b], [a, land(NOW + 2 * HR, 400)], NOW), [a, land(NOW + 2 * HR, 400)], 'a jen jednou, starý pryč, b už lišta nemá');
  assert.deepStrictEqual(radceCargoMerge([a], [], NOW), [a], 'přistálý zůstane, i když ho lišta už nemá');
  assert.deepStrictEqual(radceCargoMerge('x', [b], NOW), [b]);
  assert.deepStrictEqual(radceCargoMerge([null, 5, { at: 'x' }], [], NOW), []);
}

// Rádce, vzhled B: časová osa front (bloky, mezery s důvodem, využití)
{
  const { radceLanes, radceStateOf, radceNow, radceSim } = require('../cozmo-plus.user.js');
  const NOW = Date.parse('2026-12-06T10:00:00Z'), HR = 3.6e6;
  const P = (o) => Object.assign({ id: '1', name: 'Atlas [1:2:3]', t: NOW, lv: { metal_mine: 10 }, busyUntil: 0, busyType: '' }, o);
  const R0 = { energy_technology: { level: 1, busy: 0 } };
  const S = (planets, research, missing) => ({ now: NOW, planets, missing: missing || [], acc: { research: research === undefined ? R0 : research } });
  const sumW = (L) => L.blocks.concat(L.gaps).reduce((s, x) => s + x.w, 0);
  const ok = (lz) => { for (const L of lz.lanes) { assert.ok(sumW(L) <= 100 + 1e-9, 'součet šířek ≤ 100: ' + JSON.stringify(L)); for (const x of L.blocks.concat(L.gaps)) assert.ok(x.l >= 0 && x.l <= 100 && x.w > 0 && Number.isFinite(x.w), JSON.stringify(x)); } };

  // nic neběží, žádný plán: 0 %, obě fronty stojí celé okno
  let lz = radceLanes(S([P()]), { steps: [], curve: [] }, [], 24);
  ok(lz);
  assert.strictEqual(lz.useNow, 0); assert.strictEqual(lz.usePlan, 0);
  assert.deepStrictEqual(lz.lanes.map((L) => [L.kind, L.gaps.length, L.gaps[0].w, L.gaps[0].why]), [['b', 1, 100, 'nic výhodného'], ['r', 1, 100, 'nic výhodného']]);
  // planeta má akci, jen na ni čeká: důvod „čeká na suroviny“
  lz = radceLanes(S([P()]), { steps: [] }, [{ pid: '1', act: { kind: 'b' }, waitMin: 90 }], 24);
  assert.strictEqual(lz.lanes[0].gaps[0].why, 'čeká na suroviny');

  // běžící stavba i výzkum přes celé okno: 100 % teď i s plánem
  lz = radceLanes(S([P({ busyUntil: NOW + 30 * HR, busyType: 'metal_mine' })], { energy_technology: { level: 1, busy: NOW + 25 * HR } }), { steps: [] }, [], 24);
  ok(lz);
  assert.strictEqual(lz.useNow, 100); assert.strictEqual(lz.usePlan, 100);
  assert.deepStrictEqual(lz.lanes[0].blocks.map((b) => [b.l, b.w, b.run, b.act.type, b.act.L]), [[0, 100, true, 'metal_mine', 11]]);
  assert.strictEqual(lz.lanes[1].blocks[0].act.L, 2);

  // krok plánu za 3 h na 2 h: mezera před ním čeká na suroviny, za ním nic výhodného; běží 0 %, s plánem 1/12 stavby
  const st3 = { t: NOW + 3 * HR, pid: '1', act: { kind: 'b', type: 'metal_mine', L: 11, sec: 2 * 3600 } };
  lz = radceLanes(S([P()], {}), { steps: [st3] }, [], 24);
  ok(lz);
  const b0 = lz.lanes[0];
  assert.deepStrictEqual(b0.gaps.map((g) => g.why), ['čeká na suroviny', 'nic výhodného']);
  assert.ok(Math.abs(b0.blocks[0].l - 12.5) < 1e-9 && Math.abs(b0.blocks[0].w - 100 / 12) < 1e-9, JSON.stringify(b0.blocks));
  assert.strictEqual(lz.lanes[1].stale, true, 'bez dat výzkumu: řádek „Otevři Výzkum“');
  assert.ok(Math.abs(lz.usePlan - 100 / 12) < 1e-9 && lz.useNow === 0, 'stale řádek se do využití nepočítá: ' + lz.usePlan);

  // mezera kratší než hodinový krok simulace se nekreslí
  lz = radceLanes(S([P({ busyUntil: NOW + 0.5 * HR, busyType: 'metal_mine' })]), { steps: [{ t: NOW + HR, pid: '1', act: { kind: 'b', type: 'crystal_mine', L: 1, sec: 3600 } }] }, [], 24);
  assert.deepStrictEqual(lz.lanes[0].blocks.length, 2);
  assert.ok(lz.lanes[0].gaps.every((g) => g.l >= 100 * 2 / 24 - 1e-9), 'žádná mezera mezi 0,5 h a 1 h');

  // krátké stavby (začátek hry): skrytá mezera se do využití nepočítá. Běží 20 min + 9 staveb po 5 min v hodinových krocích.
  const MIN = 6e4, short5 = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => ({ t: NOW + k * HR, pid: '1', act: { kind: 'b', type: 'metal_mine', L: 11, sec: 300 } }));
  lz = radceLanes(S([P({ busyUntil: NOW + 20 * MIN, busyType: 'metal_mine' })]), { steps: short5 }, [], 24);
  ok(lz);
  assert.ok(Math.abs(lz.usePlan - (20 + 45) / (2 * 1440) * 100) < 1e-9, 'skutečná doba front (2 řádky): ' + lz.usePlan);
  assert.ok(Math.abs(lz.useNow - 20 / (2 * 1440) * 100) < 1e-9, 'teď: ' + lz.useNow);
  assert.strictEqual(lz.lanes[0].blocks.length, 10);
  assert.deepStrictEqual(lz.lanes[0].gaps.map((g) => g.why), ['nic výhodného'], 'mezery pod 1 h se nekreslí, zbytek dne ano');
  // skutečné mezery 0,9 h mezi hodinovými bloky: nekreslí se, ale využití je pod 100 % (13 h z 24 h)
  const gap09 = [...Array(13).keys()].map((k) => ({ t: NOW + k * 1.9 * HR, pid: '1', act: { kind: 'b', type: 'metal_mine', L: 11, sec: 3600 } }));
  lz = radceLanes(S([P()], {}), { steps: gap09 }, [], 24);
  ok(lz);
  assert.ok(Math.abs(lz.usePlan - 13 / 24 * 100) < 1e-9 && lz.usePlan < 100, 'mezery 0,9 h: ' + lz.usePlan);
  assert.strictEqual(lz.lanes[0].gaps.length, 0, 'mezery 0,9 h a poslední 0,2 h se nekreslí');

  // důvod u řádku výzkumu: čeká jen na výzkum ('r' nebo Astrofyzika 'col'), ne na stavbu planety
  const why = (it) => radceLanes(S([P()]), { steps: [] }, [it], 24).lanes.map((L) => L.gaps[0].why);
  assert.deepStrictEqual(why({ pid: '1', act: { kind: 'col', type: 'astrophysics' }, waitMin: 30 }), ['čeká na suroviny', 'čeká na suroviny']);
  assert.deepStrictEqual(why({ pid: '1', act: { kind: 'r', type: 'energy_technology' }, waitMin: 30 }), ['čeká na suroviny', 'čeká na suroviny']);
  assert.deepStrictEqual(why({ pid: '1', act: { kind: 'b', type: 'metal_mine' }, waitMin: 30 }), ['čeká na suroviny', 'nic výhodného']);
  assert.deepStrictEqual(why({ pid: '1', act: { kind: 'col', type: 'astrophysics' }, waitMin: 0 }), ['nic výhodného', 'nic výhodného'], 'hned zaplatitelná akce nečeká');
  // let kolonizační lodi ('kol' ze simulace) není fronta stavby ani výzkumu
  lz = radceLanes(S([P()]), { steps: [{ t: NOW, pid: '1', act: { kind: 'kol', type: 'colony', L: 0, sec: 7200 } }] }, [], 24);
  assert.deepStrictEqual(lz.lanes.map((L) => L.blocks.length), [0, 0]);

  // výzkum s laboratoří v řetězu drží i stavbu planety
  const ch = { t: NOW, pid: '1', act: { kind: 'r', type: 'interplanetary_resource_optimization', L: 1, sec: 3600, chain: [{ type: 'research_lab', L: 9 }] } };
  lz = radceLanes(S([P()]), { steps: [ch] }, [], 24);
  assert.strictEqual(lz.lanes[0].blocks.length, 1); assert.strictEqual(lz.lanes[1].blocks.length, 1);

  // vadné časy (NaN, záporná nebo textová délka, NaN konec stavby) se vynechají
  const badSteps = [{ t: NaN, pid: '1', act: { kind: 'b', sec: 3600 } }, { t: NOW, pid: '1', act: { kind: 'b', sec: -5 } }, { t: NOW, pid: '1', act: { kind: 'b', sec: 'x' } }, null, { t: NOW }];
  lz = radceLanes(S([P({ busyUntil: NaN })]), { steps: badSteps, curve: [{ pts: NaN }] }, [null], 24);
  ok(lz);
  assert.strictEqual(lz.lanes[0].blocks.length, 0); assert.strictEqual(lz.pts, 0);

  // stará a chybějící planeta: jen „Otevři Budovy“, žádné hádané bloky
  lz = radceLanes(S([P({ t: NOW - 25 * HR })], R0, [{ id: '2', name: 'Beta' }]), { steps: [Object.assign({}, st3)] }, [], 24);
  assert.deepStrictEqual(lz.lanes.map((L) => [L.id, !!L.stale, L.blocks.length, L.gaps[0].why]), [['1', true, 0, 'otevři Budovy'], ['2', true, 0, 'otevři Budovy'], ['r', false, 0, 'nic výhodného']]);

  // body za okno z křivky simulace
  const cv = [0, 5, 9, 12, 14, 15, 16, 17].map((pts) => ({ pts }));
  assert.strictEqual(radceLanes(S([P()]), { steps: [], curve: cv }, [], 24).pts, 5);
  assert.strictEqual(radceLanes(S([P()]), { steps: [], curve: cv }, [], 168).pts, 17);

  // skutečná simulace: invarianty platí, plán využití nesníží
  const z = radceStateOf({ b: { 1: { t: NOW, pn: 'Atlas [1:2:3]', lv: { metal_mine: 10, crystal_mine: 8, deuterium_synthesizer: 5, solar_plant: 12 },
    fill: { metal: { rate: 3000, cap: 1e8 }, crystal: { rate: 1500, cap: 1e8 }, deuterium: { rate: 800, cap: 1e8 } }, stock: { metal: 1e7, crystal: 1e7, deuterium: 1e7 }, busy: NOW + 2 * HR, busyType: 'metal_mine' } } }, NOW);
  const sm = radceSim(z);
  for (const h of [24, 168]) {
    lz = radceLanes(z, sm, radceNow(z).items, h);
    ok(lz);
    assert.ok(lz.usePlan >= lz.useNow && lz.useNow > 0 && lz.lanes[0].blocks.length > 1, h + ': ' + JSON.stringify([lz.useNow, lz.usePlan, lz.lanes[0].blocks.length]));
  }
  for (const b of [undefined, null, {}, { planets: 'x', acc: [] }]) assert.doesNotThrow(() => radceLanes(b, b, b, b));
}

// Rádce růstu: opravy po závěrečné prověrce (náklad, kolonie, výzkum, měsíc, nosnost, časovače, vadné úložiště, výběr „Teď“)
{
  const { radceStateOf, radceNow, radceSim, radceLanes, radceActions, radcePick, radcePlanet, levelCost, spyUnits } = require('../cozmo-plus.user.js');
  const NOW = Date.parse('2026-12-06T10:00:00Z'), HR = 3.6e6;
  const LV = { metal_mine: 23, crystal_mine: 20, deuterium_synthesizer: 15, solar_plant: 25, research_lab: 8, metal_storage: 5, crystal_storage: 5, deuterium_tank: 5, robotics_factory: 10 };
  const rowsFor = () => {
    const r = {};
    for (const t of Object.keys(LV)) r[t] = { cost: levelCost(t, LV[t] + 1), sec: 600 + LV[t] * 60, prod: 0 };
    return r;
  };
  const rec = (i, o) => Object.assign({ t: NOW - HR, pn: 'P' + i + ' [1:2:' + i + ']', lv: Object.assign({}, LV, { research_lab: i === 1 ? 8 : 2 }), rows: rowsFor(),
    fill: { metal: { rate: 340000, cap: 5e6 }, crystal: { rate: 180000, cap: 5e6 }, deuterium: { rate: 90000, cap: 5e6 } }, stock: { metal: 1e6, crystal: 5e5, deuterium: 2e5 }, busy: 0, busyType: '', names: {} }, o);
  const research = () => ({ energy_technology: { level: 7, cost: levelCost('energy_technology', 8), sec: 3000 },
    interplanetary_resource_optimization: { level: 0, cost: levelCost('interplanetary_resource_optimization', 1), req: { lab_level: 10, energy_technology: 8 }, sec: 360 },
    astrophysics: { level: 4, cost: levelCost('astrophysics', 5), sec: 4800 } });
  const known5 = [1, 2, 3, 4, 5].map((i) => ({ id: String(i), name: 'P' + i, coord: '1:2:' + i }));
  const b5 = {}; for (const i of [1, 2, 3, 4, 5]) b5[i] = rec(i);
  const e5 = { t: NOW }; for (const i of [1, 2, 3, 4, 5]) e5[i] = { energy: 900 };
  const src = (o) => Object.assign({ b: b5, e: e5, r: { t: NOW, list: research() }, m: null, a: { free: 0, total: 22 }, c: [], known: known5, dev: NOW }, o);

  // I1: vracející se flotila nese domov ve from (to = cíl: pirát, expedice 16); starý záznam jen s to platí dál; cizí souřadnice se zahodí
  const cg = radceStateOf(src({ c: [{ from: '1:2:3', to: '5:100:16', at: NOW + HR, res: { metal: 1000 } }, { to: '1:2:4', at: NOW + 2 * HR, res: { crystal: 5 } },
    { from: '9:9:9', to: '5:5:5', at: NOW + HR, res: { metal: 1 } }] }), NOW).cargo;
  assert.deepStrictEqual(cg.map((c) => [c.pid, c.res.metal, c.res.crystal]), [['3', 1000, 0], ['4', 0, 5]], 'náklad domů: ' + JSON.stringify(cg));

  // I2: účet má 5 planet, záznam jen 2; Astrofyzika 4 = 5 slotů → žádná kolonie hned; mise na 5 planet se nesplní „letem“ fantomů
  {
    const s = radceStateOf(src({ b: { 1: b5[1], 2: b5[2] }, m: { claim: null, next: [{ n: 7, need: { planets: 5 }, reward: { metal: 1e6 } }] } }), NOW);
    assert.strictEqual(s.acc.planets, 5);
    const sim = radceSim(s), kol = sim.steps.filter((x) => x.act.kind === 'kol'), col = sim.steps.filter((x) => x.act.kind === 'col');
    assert.ok(!kol.some((x) => x.t === NOW), 'fantomová kolonie hned: ' + kol.map((x) => (x.t - NOW) / HR));
    assert.ok(kol.length <= col.length && kol.every((x) => x.t > col[0].t), 'kolonie jen po Astrofyzice: ' + JSON.stringify([kol.length, col.length]));
    assert.ok(!sim.steps.some((x) => x.act.kind === 'mis'), 'mise na 5 planet je splněná už teď (nepřečtená podmínka), ne za 2 h');
  }

  // I3: výzkum ze záznamu doběhl před hodinou → úroveň +1, nenabízí znovu tutéž úroveň
  {
    const r = research(); r.astrophysics.busy = NOW - HR;
    const s = radceStateOf(src({ r: { t: NOW - 3 * HR, list: r } }), NOW);
    assert.deepStrictEqual([s.acc.research.astrophysics.level, s.acc.research.astrophysics.busy, s.acc.research.astrophysics.refL], [5, 0, 5]);
    const acts = radceActions(s.planets[0], Object.assign({}, s.acc, { now: NOW })).filter((a) => a.type === 'astrophysics');
    assert.deepStrictEqual(acts.map((a) => a.L), [6], 'Astrofyzika 5 už je hotová');
    // cena z kotvy refL 5 (záznam), přepočtená na úroveň 6
    assert.strictEqual(acts[0].cost.metal, Math.round(levelCost('astrophysics', 6).metal * r.astrophysics.cost.metal / levelCost('astrophysics', 5).metal));
  }

  // I4: měsíc (Budovy bez Dolu na kov) není planeta rádce: bez záznamu i bez rady na doly; měsíc bez záznamu pod planetou nechybí
  {
    const moon = { t: NOW - HR, pn: 'Měsíc [1:2:1]', lv: { lunar_base: 2, robotics_factory: 1 }, rows: { lunar_base: { cost: { metal: 20000, crystal: 40000, deuterium: 20000 }, sec: 600 } },
      fill: {}, stock: { metal: 1e5, crystal: 1e5, deuterium: 1e5 }, busy: 0, busyType: '' };
    const known6 = known5.concat([{ id: '9', name: 'Měsíc', coord: '1:2:1' }]);
    let s = radceStateOf(src({ b: Object.assign({}, b5, { 9: moon }), known: known6 }), NOW);
    assert.ok(!s.planets.some((p) => p.id === '9') && !s.missing.some((m) => m.id === '9'), 'měsíc se záznamem');
    assert.strictEqual(s.acc.planets, 5);
    assert.ok(!radceNow(s).items.some((x) => x.pid === '9'), 'měsíc nemá krok Teď');
    s = radceStateOf(src({ known: known6 }), NOW);
    assert.deepStrictEqual(s.missing, [], 'měsíc bez záznamu (stejné souřadnice jako planeta nad ním) nechybí');
    assert.strictEqual(s.acc.planets, 5);
    // radceActions: budova, kterou stránka planety nemá, se neradí; prázdné rows (nová kolonie) = všechny doly
    const p = radcePlanet(rec(1, { id: '1', rows: { metal_mine: rowsFor().metal_mine, solar_plant: rowsFor().solar_plant } }));
    const types = (q) => radceActions(q, { now: NOW }).filter((a) => a.kind === 'b').map((a) => a.type);
    assert.deepStrictEqual(types(p), ['metal_mine']);
    assert.deepStrictEqual(types(Object.assign({}, p, { rows: {} })), ['deuterium_synthesizer', 'research_lab']);
  }

  // I5: bez uložené nosnosti nic nehádat; desetinná kořist (hra počítá z celé) a nižší „oprava“ uloženou nosnost nepřepíšou
  assert.deepStrictEqual(spyUnits({}, [{ loot: 5000, n: { large_cargo: 1, small_cargo: 1, pathfinder: 1 } }]), {});
  assert.deepStrictEqual(spyUnits({}, [{ loot: 576141.5, n: { large_cargo: 16 } }]), {});
  assert.deepStrictEqual(spyUnits({ large_cargo: 36500 }, [{ loot: 73000.4, n: { large_cargo: 2 } }]), {});
  assert.deepStrictEqual(spyUnits({ large_cargo: 50000 }, [{ loot: 100000, n: { large_cargo: 3 } }]), {}, 'nosnost se nesnižuje');
  assert.deepStrictEqual(spyUnits({ large_cargo: 30250 }, [{ loot: 33000, n: { large_cargo: 1 } }]), { large_cargo: 33000 });

  // M1: stavba zadaná bez nového načtení Budov: konec z časovačů (cgplus:timers:)
  {
    const tmOf = (end) => ({ 1: { building: end, ship: 0, defense: 0, t: NOW } });
    let s = radceStateOf(src({ tm: tmOf(NOW + 2 * HR) }), NOW);
    assert.strictEqual(s.planets[0].busyUntil, NOW + 2 * HR);
    assert.ok(radceNow(s).items.find((x) => x.pid === '1').busy, 'planeta staví podle časovačů');
    s = radceStateOf(src({ tm: tmOf(NOW - HR / 2) }), NOW); // po záznamu se něco postavilo a doběhlo: úrovně jsou staré
    assert.ok(radceNow(s).items.find((x) => x.pid === '1').stale);
    s = radceStateOf(src({ tm: tmOf(NOW - 2 * HR) }), NOW); // časovač starší než záznam: nic
    assert.deepStrictEqual([s.planets[0].busyUntil, s.planets[0].t], [0, NOW - HR]);
  }

  // M2: vadné úložiště: obří úrovně a podmínky nezamrznou ani nespadnou
  const hostile = {
    'Astrofyzika 1e6': { r: { t: NOW, list: { astrophysics: { level: 1e6, cost: {}, sec: 1 } } } },
    'doly 1e9': { b: { 1: rec(1, { lv: { metal_mine: 1e9, solar_plant: 1e9, research_lab: 1e9 } }) } },
    'podmínka laboratoř 1e7': { r: { t: NOW, list: { interplanetary_resource_optimization: { level: 0, cost: { metal: 1 }, req: { lab_level: 1e7 }, sec: 1 } } } },
    'podmínka ship_x': { r: { t: NOW, list: { ship_x: { level: 1, cost: { metal: 1 }, sec: 1 }, interplanetary_resource_optimization: { level: 0, cost: { metal: 1 }, req: { ship_x: 3 }, sec: 1 } } } },
  };
  for (const [name, o] of Object.entries(hostile)) {
    const t0 = Date.now();
    assert.doesNotThrow(() => { const s = radceStateOf(src(o), NOW); const sim = radceSim(s); radceLanes(s, sim, radceNow(s).items, 168); }, name);
    assert.ok(Date.now() - t0 < 200, name + ': ' + (Date.now() - t0) + ' ms');
  }
  {
    const s = radceStateOf(src(hostile['podmínka laboratoř 1e7']), NOW);
    assert.ok(!radceActions(s.planets[0], Object.assign({}, s.acc, { now: NOW })).some((a) => a.type === 'interplanetary_resource_optimization'), 'nesmyslný řetěz se neradí');
  }

  // M3: hlavní krok „Teď“ = nejkratší návratnost z hned proveditelných; odměna mise vždy první; jinak nejkratší čekání
  const it = (pid, kind, roiH, o) => Object.assign({ pid, act: { kind, roiH } }, o);
  assert.strictEqual(radcePick([it('1', 'b', 50), it('2', 'b', 10), it('3', 'r', 30)]).pid, '2');
  assert.strictEqual(radcePick([it('1', 'b', 50), it('2', 'b', 10), it('5', 'claim', 0)]).pid, '5');
  assert.strictEqual(radcePick([{ pid: '1', act: { kind: 'b', roiH: 50, pts: 900 } }, { pid: '2', act: { kind: 'b', roiH: 10, pts: 3 } }]).pid, '1', 'nejvíc bodů');
  assert.strictEqual(radcePick([it('1', 'b', 50), it('2', 'b', 1, { waitMin: 30 })]).pid, '1', 'čekající nepředběhne hotový');
  assert.strictEqual(radcePick([it('1', 'b', 5, { waitMin: 90 }), it('2', 'b', 9, { waitMin: 20 }), it('3', 'b', 1, { waitMin: Infinity })]).pid, '2');
  assert.strictEqual(radcePick([{ pid: '1', act: { kind: 'claim', roiH: 0, warn: 'x' } }, { pid: '2', stale: true }]), null);
}

// Rádce růstu, vzhled B (Osa): řádky z radceNow().items, logaritmická osa teď … 7 dní (Aurora: stavba minuty, čekání dny)
{
  const { radceAxis, radceAxisX, radceFromEmpire, radceResearchFromEmpire } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, b = (L) => ({ kind: 'b', type: 'metal_mine', L, cost: {}, roiH: 10 });
  const ax = radceAxis({ now: NOW, acc: { research: { astrophysics: { level: 18, busy: NOW + 90 * 6e4 }, energy_technology: { level: 3, busy: 0 } } } }, [
    { pid: 'W', name: 'Gemini [5:449:9]', act: b(51), waitMin: 3137 },
    { pid: 'O', name: 'Trans-08', stale: true },
    { pid: 'G', name: 'Fable', act: b(43) },
    { pid: 'S', name: 'Trans-11', act: b(31), waitMin: 4 },
    { pid: 'B', name: 'Astra', busy: true, until: NOW + 125 * 6e4 },
    { pid: 'N', name: 'Sol', act: b(46), waitMin: Infinity, why: 'Suroviny nestačí ani do 7 dnů' },
    { pid: 'X', name: 'Opus' },
    { pid: 'G', name: 'Fable', act: { kind: 'claim', roiH: 0 } },
    null, 'x',
  ]);
  assert.deepStrictEqual(ax.rows.map((r) => r.pid + ':' + r.kind), ['G:go', 'G:go', 'S:soon', 'B:busy', 'W:wait', 'N:none', 'X:none', 'O:old'], 'pořadí: hned (odměna první), podle času, nic, stará data');
  assert.strictEqual(ax.rows[0].act.kind, 'claim', 'odměna mise první');
  assert.strictEqual(ax.ready, 1, 'odměna mise ani dvojí řádek planety se nepočítá dvakrát');
  assert.strictEqual(ax.nextMin, 4, 'další krok za 4 min');
  assert.strictEqual(ax.rows.find((r) => r.kind === 'busy').min, 125);
  assert.strictEqual(ax.rows.find((r) => r.pid === 'N').why, 'Suroviny nestačí ani do 7 dnů');
  assert.deepStrictEqual(ax.research, [{ kind: 'run', type: 'astrophysics', L: 19, end: NOW + 90 * 6e4, min: 90 }]);
  for (const r of ax.rows) assert.ok(Number.isFinite(r.min) && r.min >= 0, r.pid + ' min');
  const e = radceAxis(null, null);
  assert.deepStrictEqual([e.rows, e.ready, e.nextMin, e.research], [[], 0, null, [{ kind: 'free' }]], 'bez dat nic nevyhodí');
  assert.strictEqual(radceAxisX(0), 0);
  assert.strictEqual(radceAxisX(-5), 0);
  assert.strictEqual(radceAxisX(NaN), 0);
  assert.strictEqual(radceAxisX(7 * 1440), 100);
  assert.strictEqual(radceAxisX(1e9), 100, 'za koncem osy = okraj');
  assert.ok(radceAxisX(4) > 10 && radceAxisX(60) < radceAxisX(1440), 'minuty jsou vidět, osa roste');

  // Impérium obnoví záznam planety: úrovně, suroviny, fronta; ceny a doby z Budov přepočítané na nové úrovně
  const g = (L) => L * Math.pow(1.1, L);
  const old = { t: 1, pn: 'Astra [1:317:9]', names: { metal_mine: 'Důl na kov' }, busy: 0, busyType: '',
    lv: { metal_mine: 43, robotics_factory: 20, nanite_factory: 10, metal_storage: 14, solar_plant: 0 },
    fill: { metal: { rate: 1, cap: 2 }, crystal: { rate: 1, cap: 2 }, deuterium: { rate: 1, cap: 2 } }, stock: { metal: 5, crystal: 5, deuterium: 5 },
    rows: {
      metal_mine: { cost: { metal: 1000, crystal: 250, deuterium: 0 }, sec: 100, prod: 500, next: 600, en: 50, nextEn: 60 },
      robotics_factory: { cost: { metal: 400, crystal: 120, deuterium: 200 }, sec: 80, prod: 0, next: 0, en: 0, nextEn: 0 },
      metal_storage: { cost: { metal: 800, crystal: 400, deuterium: 0 }, sec: 60, prod: 0, next: 0, en: 0, nextEn: 0 },
      solar_plant: { cost: { metal: 75, crystal: 30, deuterium: 0 }, sec: 10, prod: 0, next: 22, en: 0, nextEn: 0 },
    } };
  const emp = { lv: { metal_mine: 44, robotics_factory: 21, nanite_factory: 10, metal_storage: 14, solar_plant: 2 },
    fill: { metal: { rate: 900, cap: 9e6 }, crystal: { rate: 300, cap: 9e6 }, deuterium: { rate: 100, cap: 9e6 } }, stock: { metal: 7e5, crystal: 2e5, deuterium: 1e5 }, busy: 5e12, busyType: 'metal_mine' };
  const fe = radceFromEmpire(old, emp, 777);
  const mm = fe.rows.metal_mine, sp = 21 / 22;
  // důl je hotový na 44 a staví 45: další volná úroveň je 46 (jako next_level v Budovách), záznam měl cenu pro 44
  assert.deepStrictEqual([mm.cost, mm.nl], [{ metal: 2250, crystal: 563, deuterium: 0 }, 46], 'důl o 2 úrovně dál: cena ×1,5²');
  assert.strictEqual(mm.sec, Math.round(100 * 2.25 * sp), 'doba: ×1,5² a rychlejší robotika');
  assert.ok(Math.abs(mm.prod - 500 * g(44) / g(43)) < 1e-6 && Math.abs(mm.next - 600 * g(46) / g(44)) < 1e-6, 'produkce L·1,1^L');
  assert.ok(Math.abs(mm.en - 50 * g(44) / g(43)) < 1e-6 && Math.abs(mm.nextEn - 60 * g(46) / g(44)) < 1e-6, 'energie L·1,1^L');
  // záznam z Budov se 2 elektrárnami ve frontě (hotová 20, cena pro 23); Impérium: hotová 22, nic nestaví → cena se nemění
  const q = radceFromEmpire(Object.assign({}, old, { lv: Object.assign({}, old.lv, { solar_plant: 20 }), rows: { solar_plant: Object.assign({}, old.rows.solar_plant, { nl: 23 }) } }), { lv: { solar_plant: 22, robotics_factory: 20, nanite_factory: 10 } }, 1);
  assert.deepStrictEqual([q.rows.solar_plant.cost, q.rows.solar_plant.nl], [old.rows.solar_plant.cost, 23], 'fronta v Budovách: cena patří k next_level');
  assert.deepStrictEqual(fe.rows.robotics_factory.cost, { metal: 800, crystal: 240, deuterium: 400 }, 'továrna ×2');
  assert.deepStrictEqual(fe.rows.metal_storage.cost, old.rows.metal_storage.cost, 'beze změny úrovně stejná cena');
  assert.strictEqual(fe.rows.metal_storage.sec, Math.round(60 * sp), 'doba i bez změny úrovně podle robotiky');
  assert.deepStrictEqual(fe.rows.solar_plant.cost, { metal: 169, crystal: 68, deuterium: 0 }, 'elektrárna z 0 na 2: ×1,5²');
  assert.ok(Math.abs(fe.rows.solar_plant.prod - 22 * g(2) / g(1)) < 1e-6 && Math.abs(fe.rows.solar_plant.next - 22 * g(3) / g(1)) < 1e-6, 'z úrovně 0: produkce z „next“');
  assert.deepStrictEqual([fe.t, fe.lv.metal_mine, fe.stock, fe.fill, fe.busy, fe.busyType, fe.pn, fe.names], [777, 44, emp.stock, emp.fill, 5e12, 'metal_mine', old.pn, old.names]);
  assert.strictEqual(old.rows.metal_mine.cost.metal, 1000, 'původní záznam se nemění');
  assert.deepStrictEqual([radceFromEmpire(old, Object.assign({}, emp, { busy: 0 }), 1).busy, radceFromEmpire(old, Object.assign({}, emp, { busy: 0 }), 1).busyType], [0, ''], 'nic nestaví');
  assert.strictEqual(radceFromEmpire(null, emp, 1), null, 'bez záznamu z Budov nic');
  assert.strictEqual(radceFromEmpire({ t: 1 }, emp, 1), null, 'záznam bez cen nic');
  const fz = radceFromEmpire(old, { lv: { metal_mine: 'x', robotics_factory: -3 } }, 2);
  assert.deepStrictEqual([fz.lv.metal_mine, fz.rows.metal_mine.cost.metal, fz.stock, fz.fill], [43, 1000, old.stock, old.fill], 'nesmysl z Impéria = stará hodnota');
  for (const r of Object.values(fz.rows)) assert.ok([r.sec, r.prod, r.next, r.en, r.nextEn].every(Number.isFinite), 'žádné NaN');
  // Impérium obnoví výzkum: úrovně a fronta; cena, kotva refL a podmínky zůstanou ze stránky Výzkum
  const ro = { t: 1, list: {
    astrophysics: { level: 17, refL: 18, cost: { metal: 4000, crystal: 8000, deuterium: 4000 }, req: { research_lab: 3 }, sec: 99, busy: 5, name: 'Astrofyzika' },
    ion_technology: { level: 6, refL: 7, cost: { metal: 1000, crystal: 300, deuterium: 100 }, req: {}, sec: 50, busy: 0, name: 'Iontová technologie' },
    laser_technology: { level: 3, refL: 4, cost: { metal: 10, crystal: 5, deuterium: 0 }, req: {}, sec: 5, busy: 0, name: 'Laser' } } };
  const rf = radceResearchFromEmpire(ro, { lv: { astrophysics: 18, ion_technology: 6, energy_technology: 9, laser_technology: 'x' }, busy: { ion_technology: 9e12 } }, 555);
  assert.strictEqual(rf.t, 555);
  assert.deepStrictEqual(rf.list.astrophysics, Object.assign({}, ro.list.astrophysics, { level: 18, busy: 0 }), 'nová úroveň, fronta prázdná, cena a refL beze změny');
  assert.deepStrictEqual([rf.list.ion_technology.level, rf.list.ion_technology.busy], [6, 9e12], 've frontě: konec první položky');
  assert.strictEqual(rf.list.laser_technology, ro.list.laser_technology, 'nesmysl z Impéria = starý záznam');
  assert.ok(!('energy_technology' in rf.list), 'výzkum bez záznamu ze stránky Výzkum nepřidá (chybí cena a podmínky)');
  assert.strictEqual(ro.list.astrophysics.level, 17, 'původní záznam se nemění');
  assert.strictEqual(radceResearchFromEmpire(null, { lv: { astrophysics: 1 } }, 1), null);
  assert.strictEqual(radceResearchFromEmpire({ t: 1 }, { lv: {} }, 1), null);

  // stará data → Impérium, chybějící záznam → Budovy (osa B to rozliší podle miss)
  assert.deepStrictEqual(radceAxis({ now: NOW }, [{ pid: 'M', name: 'M', stale: true, miss: true }, { pid: 'O', name: 'O', stale: true }]).rows.map((r) => [r.pid, r.miss]), [['M', true], ['O', false]]);
}

// layoutMerge: uložené rozvržení Flotily + bloky na stránce (2026-12-07)
{
  const { layoutMerge } = require('../cozmo-plus.user.js');
  const defs = [{ id: 'cil', lock: true }, { id: 'speed', lock: true }, { id: 'brief', half: true, lock: true }, { id: 'res', half: true, lock: true }, { id: 'wave' }, { id: 'send', lock: true }];
  // bez záznamu = výchozí hry
  assert.deepStrictEqual(layoutMerge(null, defs), { order: ['cil', 'speed', 'brief', 'res', 'wave', 'send'], half: ['brief', 'res'], hidden: [] });
  // uložené pořadí platí, neznámé id pryč, nový blok na konec, duplicity jednou
  assert.deepStrictEqual(layoutMerge({ order: ['speed', 'send', 'xx', 'speed', 'brief'], half: ['speed', 'brief', 'xx'], hidden: ['wave', 'xx'] }, defs),
    { order: ['speed', 'send', 'brief', 'cil', 'res', 'wave'], half: ['speed', 'brief'], hidden: ['wave'] });
  // zamčený blok nejde skrýt ani přes ruční zápis
  assert.deepStrictEqual(layoutMerge({ hidden: ['send', 'cil', 'wave'] }, defs).hidden, ['wave']);
  // chybějící blok (odpočet vypnutý) se z výsledku vynechá
  assert.deepStrictEqual(layoutMerge({ order: ['wave', 'send'] }, defs.filter((d) => d.id !== 'wave')).order, ['send', 'cil', 'speed', 'brief', 'res']);
  // vadné vstupy = výchozí, bez výjimky
  for (const bad of ['x', 5, [], { order: 'cil', half: {}, hidden: 3 }, { order: [null, 7, {}] }]) assert.deepStrictEqual(layoutMerge(bad, defs).order, ['cil', 'speed', 'brief', 'res', 'wave', 'send']);
  // half: pole v záznamu přebije výchozí (i prázdné = vše celá šířka)
  assert.deepStrictEqual(layoutMerge({ half: [] }, defs).half, []);
}

// layoutReorder: přetažení mění jen bloky na stránce, chybějící drží své místo (2026-12-07)
{
  const { layoutReorder } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(layoutReorder(['cil', 'wave', 'speed', 'send'], ['send', 'cil', 'speed']), ['send', 'wave', 'cil', 'speed']);
  assert.deepStrictEqual(layoutReorder(['a', 'b'], ['a', 'b']), ['a', 'b']);
  assert.deepStrictEqual(layoutReorder(['a', 'b', 'c'], []), ['a', 'b', 'c']);
}

// Řazení tabulek klikem na záhlaví (špionáž, archiv)
{
  const { sortRows } = require('../cozmo-plus.user.js');
  const rows = [{ n: 'Žák', v: 5 }, { n: 'adam', v: NaN }, { n: 'Čeněk', v: 20 }, { n: '', v: 5 }, { n: 'Bára', v: 1 }];
  const by = (k, d) => sortRows(rows, (r) => r[k], d).map((r) => r.n);
  assert.deepStrictEqual(by('v', -1), ['Čeněk', 'Žák', '', 'Bára', 'adam']); // od největšího, NaN dole, shodné v původním pořadí
  assert.deepStrictEqual(by('v', 1), ['Bára', 'Žák', '', 'Čeněk', 'adam']);  // od nejmenšího, NaN pořád dole
  assert.deepStrictEqual(by('n', 1), ['adam', 'Bára', 'Čeněk', 'Žák', '']);   // česká abeceda, prázdné dole
  assert.deepStrictEqual(by('n', -1), ['Žák', 'Čeněk', 'Bára', 'adam', '']);
  assert.notStrictEqual(sortRows(rows, (r) => r.v, 1), rows); // původní pole se nemění
  assert.strictEqual(rows[0].n, 'Žák');
}

// Archiv bojových zpráv: skutečné zprávy z Aurory (8. 12. 2026)
{
  const { archClean, archSummary, archNet, archMatch, archTotals } = require('../cozmo-plus.user.js');
  const own = ['5:449:10'];
  // můj útok na piráta Zephyr Sea-Ripper
  const atk = archSummary({ id: '11466676', uni: 'aurora', title: 'Bojová zpráva z [5:432:12]', time: '2026-12-07 09:46:00', own,
    sides: [{ name: 'Loki', coords: '5:449:10', loss: 127775000 }, { name: 'Zephyr Sea-Ripper', coords: '5:432:12', loss: 17871751000 }],
    kor: [2707260263, 1384825557, 1088882912], tro: [7570628000, 3722957550, 406106350], saved: 1, html: '<div>x</div>' });
  assert.strictEqual(atk.key, 'aurora:11466676');
  assert.strictEqual(atk.side, 'a');
  assert.strictEqual(atk.opp, 'Zephyr Sea-Ripper');
  assert.strictEqual(atk.coords, '5:432:12');
  assert.strictEqual(atk.myLoss, 127775000);
  assert.strictEqual(atk.theirLoss, 17871751000);
  assert.strictEqual(archNet(atk), 2707260263 + 1384825557 + 1088882912 - 127775000);
  // Mimozemšťané útočí na mou planetu: obrana, soupeř bez souřadnic
  const def = archSummary({ id: '11645020', uni: 'aurora', title: 'Mimozemšťané zaútočili na tvou planetu u [5:449:10]', time: '2026-12-08 15:09:59', own,
    sides: [{ name: 'Mimozemšťané', coords: '', loss: 872072332000 }, { name: 'Loki', coords: '5:449:10', loss: 108575138000 }],
    kor: [0, 0, 0], tro: [346922611100, 220051489450, 46733354850] });
  assert.strictEqual(def.side, 'd');
  assert.strictEqual(def.opp, 'Mimozemšťané');
  assert.strictEqual(def.myLoss, 108575138000);
  assert.strictEqual(archNet(def), -108575138000);
  // obrana, kde soupeř odvezl kořist: ztráta = ztráty lodí + kořist
  assert.strictEqual(archNet({ side: 'd', loot: [10, 20, 30], myLoss: 5 }), -65);
  // filtr a součty
  assert.ok(archMatch(atk, { q: 'zephyr', side: 'all' }));
  assert.ok(archMatch(atk, { q: '5:432', side: 'a' }));
  assert.ok(!archMatch(atk, { q: '', side: 'd' }));
  assert.ok(archMatch(def, { q: ' MIMOZEM ', side: 'd' }));
  assert.deepStrictEqual(archTotals([atk, def]), { n: 2, loot: 2707260263 + 1384825557 + 1088882912, theirLoss: 17871751000 + 872072332000, myLoss: 127775000 + 108575138000 });
  // soubor je cizí vstup: špatné id, vesmír, typy a čísla se nepustí dál
  assert.strictEqual(archClean(null), null);
  const { archDelId } = require('../cozmo-plus.user.js'); // 1.47.0: koš hry → číslo zprávy
  assert.strictEqual(archDelId('https://cozmogame.com/atlas/notifications/13427968', 'DELETE'), '13427968');
  assert.strictEqual(archDelId('https://cozmogame.com/atlas/notifications/13427968', 'PATCH'), '', 'jiná akce se zprávou není mazání');
  assert.strictEqual(archDelId('https://cozmogame.com/atlas/notifications/13427968', undefined), '');
  assert.strictEqual(archDelId('https://cozmogame.com/atlas/notifications/category', 'DELETE'), '');
  assert.strictEqual(archDelId('https://cozmogame.com/atlas/notifications/5/favorite', 'DELETE'), '', 'hvězdička není koš');
  assert.strictEqual(archDelId(null, 'DELETE'), '');
  assert.strictEqual(archClean({ id: '../x', uni: 'aurora' }), null);
  assert.strictEqual(archClean({ id: '1', uni: 'Aurora/../' }), null);
  assert.strictEqual(archClean({ id: 1, uni: 'aurora' }), null); // id musí být text
  const bad = archClean({ id: '5', uni: 'aurora', html: { x: 1 }, loot: ['1e3', -5, 'x'], myLoss: Infinity, side: 'evil', time: '<b>', coords: '1:2:3<' });
  assert.deepStrictEqual([bad.html, bad.loot, bad.myLoss, bad.side, bad.time, bad.coords], ['', [1000, 0, 0], 0, 'd', '', '']);
  assert.strictEqual(archClean({ id: '5', uni: 'aurora', html: 'a'.repeat(600000) }).html.length, 500000);
  // špionáž: strana s, neznámá flotila/obrana zůstane null („?“), kořist se nepočítá do součtu ani čistého zisku
  const spy = archClean({ id: '7', uni: 'aurora', side: 's', opp: 'Iron Sailor', coords: '5:432:2', time: '2026-12-11 10:00:00', loot: [455e6, 0, 0], fleet: NaN, def: 0 });
  assert.deepStrictEqual([spy.side, spy.fleet, spy.def], ['s', null, 0]);
  assert.ok(Number.isNaN(archNet(spy)));
  assert.strictEqual(archTotals([spy]).loot, 0);
  assert.ok(archMatch(spy, { q: 'iron', side: 's' }) && !archMatch(spy, { q: '', side: 'a' }));
  assert.strictEqual(archClean({ id: '8', uni: 'aurora', fleet: '5' }).fleet, null); // text není číslo flotily
  // pole projde regexem jako text („1:2:3“) – musí se zahodit, jinak tabulka spadne na split/slice
  const arr = archClean({ id: '6', uni: 'aurora', coords: ['1:2:3'], time: ['2026-12-01 10:00:00'], myLoss: [5], loot: [[7], 1e308, '2'] });
  assert.deepStrictEqual([arr.coords, arr.time, arr.myLoss, arr.loot], ['', '', 0, [0, 1e18, 2]]);
}

// Návrat flotil (1.31.0)
{
  const { retKind, retDue } = require('../cozmo-plus.user.js');
  const exp = { id: '7', back: true, mission: 'Expedice', from: '4:83:6', to: '4:134:16', at: 1000 };
  const atk = { id: '8', back: true, atk: true, mission: 'Útok', from: '4:83:6', to: '4:93:10', at: 1000 };
  const out = { ...exp, back: false };
  const rec = { id: '9', back: true, mission: 'Sběr trosek', from: '4:83:6', to: '4:93:10', at: 1000 };
  assert.deepStrictEqual([exp, atk, out, rec, null].map(retKind), ['exp', 'atk', '', '', '']);
  const def = watchCfg({});
  assert.deepStrictEqual([def.retExp, def.retAtk], [true, false], 'výchozí: expedice ano, útoky ne');
  assert.deepStrictEqual([watchCfg({ retExp: 'ne', retAtk: 1 }).retExp, watchCfg({ retAtk: 1 }).retAtk], [true, false], 'jen true/false');
  const all = [exp, atk, out, rec];
  let r = retDue(all, { exp: true, atk: false }, {}, 999);
  assert.strictEqual(r.due.length, 0, 'před návratem nic');
  r = retDue(all, { exp: true, atk: false }, {}, 1000);
  assert.deepStrictEqual(r.due, [exp], 'jen expedice, útok vypnutý');
  assert.strictEqual(retDue(all, { exp: true, atk: false }, r.seen, 2000).due.length, 0, 'jednou, i v jiné kartě');
  assert.deepStrictEqual(retDue(all, { exp: true, atk: true }, {}, 1000).due, [exp, atk], 'útok, když je zapnutý');
  assert.strictEqual(retDue(all, { exp: true, atk: true }, {}, 1000 + 11 * 60000).due.length, 0, 'starší než 10 min už ne');
  assert.deepStrictEqual(Object.keys(retDue([], { exp: true }, { 'x@1': 1 }, 2 * 86400000).seen), [], 'starý záznam se smaže');
  assert.strictEqual(retDue([{ ...exp, at: 2000 }], { exp: true }, r.seen, 2000).due.length, 1, 'stejná flotila s jiným návratem je nový návrat');
}

// Max u budov a výzkumu (1.37.0)
{
  const { maxLevel, rangeCost } = require('../cozmo-plus.user.js');
  const c = { metal: 60, crystal: 15, deuterium: 0 }; // důl na kov, úroveň 1
  const three = rangeCost('metal_mine', 0, 3, c);
  assert.strictEqual(maxLevel('metal_mine', 0, c, three), 3, 'přesně na 3 úrovně');
  assert.strictEqual(maxLevel('metal_mine', 0, c, { ...three, metal: three.metal - 1 }), 2, 'o 1 kov méně = o úroveň níž');
  assert.strictEqual(maxLevel('metal_mine', 0, c, { metal: 59, crystal: 1e9 }), 0, 'nestačí ani na další');
  assert.strictEqual(maxLevel('metal_mine', 0, c, {}), 0, 'suroviny neznám');
  // Max odečítá čekající frontu planety: stavby i výzkum zahájený odtud, cizí planety ne
  const { queueHold, afterHold } = require('../cozmo-plus.user.js');
  const fq = { 7: { building: { metal: three.metal, crystal: 0, deuterium: 0, n: 1, miss: 0 }, tb: 5, research: { metal: 1, crystal: 2, deuterium: 3, n: 2, miss: 1 }, tr: 9 }, 8: { building: { metal: 1e9, n: 4 }, tb: 1 } };
  const h7 = queueHold(fq, 7);
  assert.deepStrictEqual([h7.keep, h7.n, h7.miss, h7.unknown, h7.ages], [{ metal: three.metal + 1, crystal: 2, deuterium: 3 }, 3, 1, [], [5, 9]]);
  assert.strictEqual(maxLevel('metal_mine', 0, c, afterHold({ metal: 2 * three.metal + 1, crystal: 1e9, deuterium: 0 }, h7.keep)), 3, 'zbytek stačí přesně na 3 úrovně');
  assert.strictEqual(maxLevel('metal_mine', 0, c, afterHold({ metal: 10, crystal: 10 }, h7.keep)), 0, 'fronta si vezme všechno');
  assert.deepStrictEqual(queueHold(fq, 8).unknown, [], 'výzkum je jeden pro účet: planeta v něm nic nemá');
  assert.deepStrictEqual(queueHold(fq, 9).unknown, ['Budovy']);
  assert.deepStrictEqual(queueHold({}, '').unknown, ['Budovy', 'Výzkum']);
  // řádek „volné“: neznámá fronta se přizná, prázdná je vidět, stará prázdná je jen přibližně
  const { freeMark } = require('../cozmo-plus.user.js'), z = { n: 0 }, m = 6e4;
  assert.strictEqual(freeMark(queueHold({}, 7), m), '?', 'notebook nebo telefon frontu ještě nečetl');
  assert.strictEqual(freeMark(queueHold({ 7: { research: z, tr: m } }, 7), m), '?', 'Budovy neznám');
  assert.strictEqual(freeMark(queueHold({ 7: { building: z, tb: m, research: z, tr: m } }, 7), 2 * m), '', 'nic nečeká');
  assert.strictEqual(freeMark(queueHold({ 7: { building: z, tb: m, research: z, tr: m } }, 7), 12 * m), '≈', 'prázdná, ale čtená před 11 min');
  assert.strictEqual(freeMark(queueHold({ 7: { building: { n: 2 }, tb: m, eb: 60 * m, research: z, tr: m } }, 7), 30 * m), '', 'čeká se do konce běžící stavby');
  assert.strictEqual(freeMark(queueHold({ 7: { building: { n: 2 }, tb: m, eb: 60 * m } }, 7), 2 * m), '≈', 'Výzkum neznám');
  assert.strictEqual(freeMark(queueHold({ 7: { building: { n: 0, miss: 1 }, tb: m, research: z, tr: m } }, 7), 2 * m), '?', 'čeká něco, co neumím spočítat');
  assert.strictEqual(waitFor({ metal: 100 }, { metal: -50 }, { metal: { cap: 120, rate: 10 } }, { metal: 50 }).hours, Infinity, 'cena a fronta se do skladu nevejdou');
  assert.strictEqual(waitFor({ metal: 60 }, { metal: -50 }, { metal: { cap: 120, rate: 10 } }, { metal: 50 }).hours, 11);
  // 1.46.0: volné suroviny, do kdy platí přečtená fronta, Max v Loděnici
  const { unitMax, unitsFor } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual(afterHold({ metal: 10, crystal: 10 }, { metal: 30, crystal: 30, deuterium: 5 }, { metal: 1, crystal: 0 }), { metal: -20, crystal: 0, deuterium: 0 }, 'záporně jen to, co kupuju');
  assert.strictEqual(h7.until, 5 + 6e5, 'konec běžící položky neznám: 10 minut od čtení');
  assert.strictEqual(queueHold({ 7: { building: { n: 1 }, tb: 5, eb: 900, research: { n: 2 }, tr: 9, er: 700 } }, 7).until, 700, 'nejbližší konec');
  assert.strictEqual(queueHold({ 7: { building: { n: 0 }, tb: 5, eb: 0, research: { n: 0 }, tr: 9 } }, 7).until, Infinity, 'nic nečeká: není co zestárnout');
  assert.strictEqual(unitsFor({ metal: 10, crystal: 0, deuterium: 3 }, { metal: 95, crystal: -5, deuterium: 30 }), 9);
  assert.strictEqual(unitsFor({ metal: 10 }, { metal: -5 }), 0, 'fronta si vezme všechno');
  assert.strictEqual(unitMax(1, 500, 300), 300, 'Max nechá suroviny pro frontu');
  assert.strictEqual(unitMax(300, 500, 300), 1, 'druhý klik vrátí 1 jako hra');
  assert.strictEqual(unitMax(500, 1, 300), 300, 'ručně napsané maximum hry: hra dá 1, my Max bez fronty');
  assert.strictEqual(unitMax(1, 200, 300), 200, 'strop hry platí');
  assert.strictEqual(unitMax(200, 1, 300), 1);
  assert.strictEqual(unitMax(1, 500, 0), 1, 'nic volného: zůstane 1');
  assert.strictEqual(maxLevel('jump_gate', 2, { metal: 1, crystal: 1, deuterium: 1 }, { metal: 1e15, crystal: 1e15, deuterium: 1e15 }, 4), 4, 'strop budovy');
  assert.strictEqual(maxLevel('neznama_budova', 5, { metal: 10, crystal: 0, deuterium: 0 }, { metal: 1e9 }), 6, 'neznámý vzorec: jen další úroveň');
  assert.strictEqual(maxLevel('metal_mine', 0, { metal: 0, crystal: 0, deuterium: 0 }, {}), 99, 'nulová cena se nezacyklí');
}

// Šipky u pole Úroveň (1.39.0)
{
  const { levelStep } = require('../cozmo-plus.user.js');
  assert.strictEqual(levelStep('41', 1, 40, 0), 42, 'výš');
  assert.strictEqual(levelStep('42', -1, 40, 0), 41, 'níž');
  assert.strictEqual(levelStep('41', -1, 40, 0), 41, 'níž než další úroveň nejde');
  assert.strictEqual(levelStep('4', 1, 3, 4), 4, 'strop budovy');
  assert.strictEqual(levelStep('', 1, 40, 0), 42, 'prázdné pole = další úroveň');
  assert.strictEqual(levelStep('500', 1, 40, 0), 140, 'nejvýš 100 úrovní, víc detail nepočítá');
}

// Boční panely (1.31.0)
{
  const { sideCfg: sideFull, sideMove, sideSpan, sideFleets, sideExp, sideQueues, sidePirates } = require('../cozmo-plus.user.js');
  const sideCfg = (o) => { const { l, r, v } = sideFull(o); return { l, r, v }; };
  // 1.37.0: zmenšené widgety, filtry, sbalené štítky a útoky, které už kartu otevřely
  const mem = (o) => { const { min, f, fold, atk } = sideFull(o); return { min, f, fold, atk }; };
  const none = { min: [], f: { fl: '', ps: '', q: '' }, fold: [], atk: {} };
  assert.deepStrictEqual(mem({}), none, 'poprvé je všechno velké');
  assert.deepStrictEqual(mem({ l: ['exp'], r: ['utok'], v: 3 }), none, 'rozvržení z 1.36: nic se samo nezmenší');
  assert.deepStrictEqual(mem({ min: 'exp', f: [], fold: {}, atk: [1] }), none, 'rozbitá data nevadí');
  const good = { l: ['exp'], r: ['utok'], v: 3, min: ['exp', 'xss', 'exp'], f: { fl: 'atk', ps: 'fly', q: 'zzz', x: 1 }, fold: ['a', 5], atk: { k: { at: 1 } } };
  assert.deepStrictEqual(mem(good), { min: ['exp'], f: { fl: 'atk', ps: 'fly', q: '' }, fold: ['a'], atk: { k: { at: 1 } } });
  assert.deepStrictEqual(sideFull(JSON.parse(JSON.stringify(sideFull(good)))), sideFull(good), 'uložit a načíst nic neztratí');
  {
    const c = sideFull({ l: ['utok', 'radce', 'exp'], r: ['pirati'], v: 5, min: ['radce', 'pirati'] });
    const mv = (...a) => { const x = sideMove(c, ...a); return [x.l.join(), x.r.join(), x.min.join()]; };
    assert.deepStrictEqual(mv('utok', 'l', 3, false), ['radce,exp,utok', 'pirati', 'radce,pirati'], 'dolů v jednom sloupci');
    assert.deepStrictEqual(mv('exp', 'l', 0, false), ['exp,utok,radce', 'pirati', 'radce,pirati'], 'nahoru');
    assert.deepStrictEqual(mv('exp', 'r', 0, true), ['utok,radce', 'exp,pirati', 'radce,pirati,exp'], 'na druhou stranu jako ikona');
    assert.deepStrictEqual(mv('pirati', 'l', 1, false), ['utok,pirati,radce,exp', '', 'radce'], 'ikona se přetažením mezi karty otevře');
    assert.deepStrictEqual(mv('utok', 'l', 0, false)[0], 'utok,radce,exp', 'na stejné místo');
    assert.deepStrictEqual(mv('radce', '', 0, false), ['utok,exp', 'pirati', 'pirati'], 'schovat');
    assert.deepStrictEqual([c.l.join(), c.min.join()], ['utok,radce,exp', 'radce,pirati'], 'původní rozvržení se nemění');
  }
  assert.deepStrictEqual([1, 1800000, 1800001, 5 * 3600000, 50 * 3600000].map((x) => sideSpan(x) / 3600000), [0.5, 0.5, 1, 8, 72], 'osa: nejbližší hezký čas');
  assert.deepStrictEqual(sideCfg({}), { l: ['utok', 'radce', 'flotily', 'exp'], r: ['fronty', 'mapy', 'lode', 'pirati', 'stitky'], v: 5 }, 'výchozí rozvržení');
  assert.deepStrictEqual(sideCfg({ l: ['exp'], r: ['radce'] }), { l: ['utok', 'exp'], r: ['mapy', 'lode', 'radce', 'stitky'], v: 5 }, 'rozvržení z 1.31: nové bloky se ukážou');
  assert.deepStrictEqual(sideCfg({ l: ['exp'], r: [], v: 5 }), { l: ['exp'], r: [], v: 5 }, 'schovaný blok zůstane schovaný');
  assert.deepStrictEqual(sideCfg({ l: ['exp'], r: ['fronty', 'pirati'], v: 3 }).r, ['fronty', 'mapy', 'lode', 'pirati'], 'rozvržení z 1.62: Hvězdné mapy přibudou nad piráty');
  assert.deepStrictEqual(sideCfg({ l: ['mapy'], r: ['fronty', 'pirati'], v: 4 }), { l: ['mapy'], r: ['lode', 'fronty', 'pirati'], v: 5 }, 'rozvržení z 1.66: Zničené a vyrobené se ukážou');
  {
    const { sideTags, tagClean } = require('../cozmo-plus.user.js');
    const st = tagClean({ tags: [{ id: 'a', n: 'Farma', c: '#22c55e' }, { id: 'b', n: 'Nic', c: '#f85149' }], planet: { '4:79:10': { t: ['a'], o: 'x Iron', n: 'Haven' }, '4:79:4': { t: ['a'], o: '12', n: 'Kolonie' } }, player: { 7: { t: ['a'], n: 'Fotr' } } });
    assert.deepStrictEqual(sideTags(st).map((g) => [g.t.id, g.rows]), [['a', [{ c: '4:79:4', n: 'Kolonie', who: '' }, { c: '4:79:10', n: 'Haven', who: 'Iron' }, { c: '', n: 'Fotr', who: '' }]]]);
  }
  assert.deepStrictEqual(sideCfg({ l: ['exp'], r: ['utok'], v: 2 }).r, ['mapy', 'lode', 'utok', 'stitky'], 'útoky jdou dát vpravo');
  assert.deepStrictEqual(sideCfg(null).r, ['fronty', 'mapy', 'lode', 'pirati', 'stitky']);
  const { sideSize, sideDock } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual([['', '', 375], ['', '', 1023], ['', '', 1024], ['mini', '', 900], ['', 'full', 800], ['', '', NaN]].map((x) => sideDock(...x)), [true, true, false, false, false, false], 'lišta dole jen na úzké obrazovce bez místa vedle hry');
  assert.deepStrictEqual([356, 262, 261, 164, 150, 149, 79, 34, 33, 0, NaN].map((x) => sideSize(x).m), ['full', 'full', 'small', 'small', 'small', 'mini', 'mini', 'mini', '', '', ''], 'velikost panelu podle místa');
  for (let x = 34; x < 600; x++) assert.ok(sideSize(x).w > 0 && sideSize(x).w <= x - 4, 'panel se vejde vedle hry: ' + x);
  assert.deepStrictEqual(sideCfg({ l: ['exp', 'xss', 'exp', '__proto__'], r: ['exp', 'pirati'], v: 2 }), { l: ['exp'], r: ['mapy', 'lode', 'pirati', 'stitky'], v: 5 }, 'jen známé bloky, každý jednou');
  assert.deepStrictEqual(sideCfg({ l: [], r: [], v: 2 }), { l: [], r: [], v: 5 }, 'všechno schované zůstane schované');
  const mine = new Set(['4:83:6']);
  const rows = [
    { id: '1', from: '4:83:6', to: '4:80:13', at: 500, back: false, mission: 'Útok', atk: true },
    { id: '1', from: '4:83:6', to: '4:80:13', at: 900, back: true, mission: 'Útok', atk: true },
    { id: '2', from: '4:83:6', to: '4:93:10', at: 600, back: false, mission: 'Útok · Vytvořit svaz', atk: true },
    { id: '3', from: '4:83:6', to: '4:134:16', at: 300, back: true, mission: 'Expedice' },
    { id: '5', from: '4:83:6', to: '4:80:13', at: 700, back: true, mission: 'Útok', atk: true },
    { id: '4', from: '4:83:6', to: '4:134:16', at: 50, back: false, mission: 'Expedice' },
    { id: '4', from: '4:83:6', to: '4:134:16', at: 400, back: true, mission: 'Expedice' },
    { id: '9', from: '9:9:9', to: '4:83:6', at: 200, back: false, mission: 'Útok', atk: true },
  ];
  const g = sideFleets(rows, mine, 100);
  assert.deepStrictEqual(g.map((x) => [x.mission, x.leg, x.n, x.at]), [['Útok', 'dopad', 2, 500], ['Útok', 'návrat', 1, 700], ['Expedice', 'zpět', 2, 300]], 'cizí útok ne, každá flotila jednou, dopad a návrat zvlášť');
  assert.deepStrictEqual(g[0].tos, ['4:80:13', '4:93:10']);
  assert.deepStrictEqual(g.map((x) => x.grp), ['atk', 'atk', 'exp'], 'skupiny pro filtr');
  assert.strictEqual(sideFleets([{ id: '1', from: '4:83:6', to: '4:1:1', at: 9, n: 5 }, { id: '2', from: '4:83:6', to: '4:1:2', at: 8, n: 7 }, { id: '3', from: '4:83:6', to: '4:1:2', at: 8, n: NaN }], mine, 1)[0].ships, 12, 'lodě celkem');
  assert.deepStrictEqual(sideFleets([{ id: '1', from: '4:83:6', to: '4:93:10', at: 9, back: false, mission: 'Sběr trosek' }, { id: '2', from: '4:83:6', to: '4:85:16', at: 5, back: false, mission: 'Těžba asteroidů' }, { id: '3', from: '4:83:6', to: '4:93:10', at: 7, back: true, mission: 'Sběr trosek' }], mine, 1).map((x) => x.mission + ' ' + x.leg), ['Sběr trosek dopad', 'Sběr trosek návrat', 'Těžba asteroidů tam']);
  assert.deepStrictEqual(sideExp(rows, 100), { n: 2, first: 300 });
  assert.deepStrictEqual(sideExp([], 0), { n: 0, first: 0 });
  // asteroidy: jedna flotila má v liště řádek tam i zpět = 1; expedice se nepočítá
  assert.deepStrictEqual(sideExp([{ id: 'a', at: 200, mission: 'Těžba asteroidů' }, { id: 'a', at: 400, back: true, mission: 'Těžba asteroidů' }, { id: 'b', at: 500, mission: 'Expedice' }], 100, /asteroid/i), { n: 1, first: 400 });
  const q = sideQueues([{ id: 'a', icon: true }, { id: 'b', icon: false }, { id: 'c', icon: true }, { id: 'd', icon: true }, { id: 'e', icon: false }],
    { a: { building: 5000 }, b: { building: 9000, ship: 4000 }, c: { building: 3000 }, d: { building: 1500 } }, 2000);
  assert.deepStrictEqual(q.map((p) => p.id + p.kind + p.at), ['bstop0', 'estop0', 'crun3000', 'arun5000', 'drun0'], 'ikonka hry rozhoduje; zrušená stavba stojí, uplynulý konec = neznám');
  assert.deepStrictEqual([q[0].ship, 'icon' in q[0]], [4000, false]);
  const db = {
    '1:1:1': { t: 'a', res: 1e6, rate: 0.5, pir: true },
    '1:1:2': { t: 'a', res: 4e6, rate: 0.5, pir: true },
    '1:1:3': { t: 'a', res: 9e6, rate: 0.5, pir: false },
    '1:1:4': { t: 'b', res: 9e6, rate: 0.5, pir: true },
    '1:1:5': { t: 'a', res: 2e6, rate: 0.5, pir: true },
  };
  const info = (c) => (c === '1:1:2' ? { from: 0, to: 2000 } : c === '1:1:5' ? { from: 0, to: 900 } : null);
  const ms = (t) => (t === 'a' ? 500 : 1000 - 7 * 3600000);
  const p = sidePirates(db, 1000, new Set(['1:1:1']), info, ms);
  assert.deepStrictEqual(p.map((x) => [x.c, x.loot, x.fly]), [['1:1:2', 2e6, false], ['1:1:1', 5e5, true]], 'hráč ne, zmizelý ne, stará špionáž bez odletu ne');
  assert.deepStrictEqual(sidePirates(db, 1000, new Set(), info, ms, (c) => (c === '1:1:2' ? { n: 3, loot: 1e5 } : null)).map((x) => [x.c, x.loot, x.wave]), [['1:1:1', 5e5, 1], ['1:1:2', 1e5, 3]], 'po útoku kořist další vlny');
  // 1.39.0: jen piráti, kteří mají zprávu a v Galaxii ještě jsou; kdo už mohl zmizet, jde za jisté
  {
    const { spyMarkDel } = require('../cozmo-plus.user.js');
    const d = { a: 10, b: 20, c: 30, d: 40, e: 50 };
    const mk = () => Object.fromEntries(Object.entries(d).map(([c, t]) => [c, { t, res: 100 - t, rate: 1, pir: true }]));
    const id = (t) => t, dels = (db) => Object.keys(db).filter((c) => db[c].del).join('');
    const M = (s) => new Map([...s].map((c) => [c, new Set([d[c]])]));
    const page = { all: M('bce'), lo: 20, hi: Infinity };
    const x = mk();
    assert.strictEqual(spyMarkDel(x, page, M('bce'), id), true);
    assert.strictEqual(dels(x), 'd', 'chybí mezi zprávami; starší než stránka (a) nevím');
    spyMarkDel(x, page, M('ce'), id);
    assert.strictEqual(dels(x), 'bd', 'nejstarší na stránce smazaná nebo v archivu');
    spyMarkDel(x, page, M('bce'), id);
    assert.strictEqual(dels(x), 'd', 'vrácená z archivu je zpět');
    const y = mk();
    spyMarkDel(y, { all: M('ab'), lo: -Infinity, hi: 20 }, M('b'), id);
    assert.strictEqual(dels(y), 'a', 'strana 2 nesahá na novější zprávy');
    const w = mk();
    spyMarkDel(w, page, new Map([['b', new Set([5])], ['c', new Set([30])], ['e', new Set([50])]]), id);
    assert.strictEqual(dels(w), 'bd', 'na pozici zbyla jen jiná (starší) zpráva');
    const n = mk(); n.e.t = 60;
    spyMarkDel(n, { ...page, hi: 55 }, M('bc'), id);
    assert.strictEqual(dels(n), 'd', 'novější zprávu z jiné karty stránka nezná');
    const z = mk(); z.a.del = true; z.b.dead = true;
    const inf = (c) => ({ c: { from: 50, to: 900 }, d: { from: 500, to: 900 }, e: { from: 500, to: 900 } }[c] || { from: 500, to: 900 });
    assert.deepStrictEqual(sidePirates(z, 100, new Set(), inf, id).map((p) => p.c + p.maybe), ['dfalse', 'efalse', 'ctrue'], 'smazaný a prázdná pozice ne, nejistý poslední');
  }
}

// Historie: sebrané trosky, palivo a zničené lodě (1.48.0)
{
  const { histClean, histPack, histRaids, harvClean, harvPack, shipsClean, rebuildLeft, dayNo } = require('../cozmo-plus.user.js');
  const T = new Date(2026, 11, 19, 10, 24, 48).getTime(), now = T + 36e5, D = 864e5;
  const A = { id: '1', t: T, c: '4:50:11', who: 'Warlord', res: [100, 0, 0], loss: 30, deb: 70, player: false, ships: { destroyer: 247 }, fuel: 7, from: '4:20:6', pct: 80 };
  const B = { id: '2', t: T + 108000, c: '4:50:11', who: 'Warlord', res: [50, 0, 0], loss: 0, deb: 0, player: false, ships: {}, fuel: 2, from: '4:20:6', pct: 100 };
  const old = { id: '3', t: T - 5 * 36e5, c: '4:50:11', who: 'Warlord', res: [10, 0, 0], loss: 1, deb: 0, player: false };
  const back = histClean(JSON.parse(JSON.stringify(histPack([A, B, old]))), now);
  assert.deepStrictEqual(back, [B, A, old], 'uložení a načtení, starý záznam beze změny');
  const harv = [{ id: '9', t: T + 171000, c: '4:50:11', n: 55, res: [40, 20, 5], fuel: 0 }, { id: '8', t: T - 6 * 36e5, c: '4:50:11', n: 1, res: [999, 0, 0], fuel: 4 }, { id: '7', t: T + 2 * D, c: '4:50:11', n: 1, res: [999, 0, 0] }, { id: '6', t: T + 9, c: '4:1:1', n: 1, res: [999, 0, 0] }];
  assert.deepStrictEqual(harvClean(JSON.parse(JSON.stringify(harvPack(harv.slice(0, 2)))), now), harv.slice(0, 2));
  const g = histRaids(back, harv, (a, b, n) => (a === '4:20:6' && b === '4:50:11' ? n : NaN));
  assert.deepStrictEqual(g.map((r) => [r.waves.length, r.loot, r.reap, r.fuel, r.net, r.old, r.ships]), [[2, 150, 65, 64, 150 + 65 - 30 - 64, 0, { destroyer: 247 }], [1, 10, 0, 0, 9, 1, {}]], 'sběr jen k nájezdu, po kterém přišel (do 24 h)');
  // cizí vstup
  assert.deepStrictEqual(shipsClean(JSON.parse('{"destroyer":3,"__proto__":5,"toString":1,"reaper":-1,"cruiser":1.5,"battleship":"9","<b>":1}')), { destroyer: 3 });
  assert.deepStrictEqual(harvClean({ 1: [T, '<b>', 1], 2: 'x', a: [T, '1:1:1'], 3: ['1', '1:1:1'], 4: [T, '1:1:1', -1, 'x', null, 7] }, now), [{ id: '4', t: T, c: '1:1:1', n: 0, res: [0, 0, 7], fuel: 0 }]);
  assert.deepStrictEqual(histClean({ 5: [T, '1:1:1', 'A', 0, 0, 0, 0, 0, 0, { x: 1 }, -4, '<b>'] }, now)[0].ships, {});
  // přesné palivo z odeslané flotily
  const { sentFind } = require('../cozmo-plus.user.js');
  const exact = histRaids(back, [{ ...harv[0], fuel: 11 }], () => NaN)[0];
  assert.deepStrictEqual([exact.fuel, exact.est, exact.waves.map((w) => w.pct)], [7 + 2 + 11, false, [80, 100]]);
  assert.strictEqual(g[0].est, true, 'recyklátory odhadem');
  const sent = [[T + 500, '4:50:11', 'battleship:2,destroyer:5', 77, 80], [T + 4000, '4:50:11', 'large_cargo:9', 5, 100], [T + 9000, '4:50:11', 'large_cargo:9', 6, 60], 'x', [T, '4:50:11', 'recycler:1', -1, 80]];
  assert.strictEqual(sentFind(sent, '4:50:11', T, { destroyer: 5, battleship: 2 })[3], 77);
  assert.strictEqual(sentFind(sent, '4:50:11', T + 8000, { large_cargo: 9 })[4], 60, 'nejbližší přílet');
  [['4:1:1', T, { large_cargo: 9 }], ['4:50:11', T + 2e5, { large_cargo: 9 }], ['4:50:11', T, { large_cargo: 8 }], ['4:50:11', T, { recycler: 1 }]].forEach((a) => assert.strictEqual(sentFind(sent, ...a), null));
  assert.strictEqual(sentFind(undefined, '4:1:1', T, {}), null);
  // co ještě postavit
  const { rebuildTake, rebuildPlus, lostList } = require('../cozmo-plus.user.js');
  const Y = { ...A, id: '4', t: T - D, ships: { destroyer: 100, reaper: 2 } }, all = [B, A, old, Y], open = rebuildLeft(all, {});
  assert.deepStrictEqual(open.map((r) => [r.id, r.left]), [['1', { destroyer: 247 }], ['4', { destroyer: 100, reaper: 2 }]], 'jen boje se ztrátou');
  const one = rebuildTake(rebuildTake({}, all, 'destroyer', 150, dayNo(Y.t)), all, 'destroyer', 50, dayNo(T));
  const dT = 'd' + dayNo(T), dY = 'd' + dayNo(Y.t);
  assert.deepStrictEqual(one, { 4: { destroyer: 100 }, 1: { destroyer: 50 }, [dY]: { destroyer: 50 } }, 'jen vybraný den, zbytek objednávky jiný den neodškrtne, ale zapíše se jako navíc');
  assert.deepStrictEqual(lostList(rebuildLeft(all, one)), [['destroyer', 347, 197, 0], ['reaper', 2, 2, 0]]);
  // víc dnů najednou (1.57.0): od nejstaršího boje, den mimo výběr zůstane
  const Z = { ...Y, id: '6', t: T - 2 * D, ships: { destroyer: 10 } }, three = [...all, Z];
  assert.deepStrictEqual(rebuildTake({}, three, 'destroyer', 150, dayNo(Y.t), dayNo(T)), { 4: { destroyer: 100 }, 1: { destroyer: 50 } });
  assert.deepStrictEqual(rebuildTake({}, three, 'destroyer', 357, dayNo(Z.t), dayNo(T)), { 6: { destroyer: 10 }, 4: { destroyer: 100 }, 1: { destroyer: 247 } });
  const full = rebuildTake(one, all, 'destroyer', 9999, dayNo(T));
  assert.deepStrictEqual(full, { 4: { destroyer: 100 }, 1: { destroyer: 247 }, [dY]: { destroyer: 50 }, [dT]: { destroyer: 9999 - 197 } }, 'víc kusů než ztrát = navíc ten den');
  assert.deepStrictEqual(lostList(rebuildLeft(all, full), rebuildPlus(full, () => true)), [['destroyer', 347, 0, 50 + 9802], ['reaper', 2, 2, 0]]);
  { // výroba minus ztráty (1.66.0) = navíc − zbývá
    const L = [{ ...A, id: '7', ships: { destroyer: 1000 } }], day = dayNo(T), net = (list, reb, inDay = (d) => d === day) => { const [, , left, plus] = lostList(rebuildLeft(list, reb), rebuildPlus(reb, inDay))[0]; return [left, plus - left]; };
    const buy = (reb, list, n, d = day) => JSON.parse(JSON.stringify(rebuildTake(reb, list, 'destroyer', n, d)));
    assert.deepStrictEqual(net(L, buy({}, L, 1100)), [0, 100], 'ztráta 1000, výroba 1100');
    assert.deepStrictEqual(net(L, buy({}, L, 600)), [400, -400]);
    assert.deepStrictEqual(net(L, buy(buy({}, L, 600), L, 500)), [0, 100], 'na dvakrát');
    assert.deepStrictEqual(net(L, buy({}, [], 1100)), [1000, 100], 'objednáno ráno, ztráta až potom');
    assert.deepStrictEqual(net(L, buy(buy({}, L, 1100), L, 30, day - 1), (d) => d >= day - 6 && d <= day), [0, 130], 'týden sečte i den beze ztrát');
    assert.deepStrictEqual(buy({ ['d' + (day - 92)]: { destroyer: 5 }, ['d' + (day - 90)]: { destroyer: 6 }, dx: { destroyer: 7 }, [dT]: { x: 1, destroyer: -4 } }, [], 1), { ['d' + (day - 90)]: { destroyer: 6 }, [dT]: { destroyer: 1 } }, 'staré dny a cizí tvary pryč');
    [null, undefined, 'x', { [dT]: 'x' }, { d1: null }].forEach((bad) => assert.deepStrictEqual(rebuildPlus(bad, () => true), {}));
  }
  assert.deepStrictEqual(rebuildLeft([...all, { ...A, id: '5', ships: { destroyer: 3 } }], full).pop().left, { destroyer: 3 }, 'zpráva přečtená později');
  assert.deepStrictEqual(rebuildTake({ 99: { reaper: 1 }, destroyer: [T, 3] }, all, 'reaper', 2, dayNo(T)), { [dT]: { reaper: 2 } }, 'cizí a staré klíče pryč');
  [null, undefined, 'x', { 1: 'x' }].forEach((bad) => assert.deepStrictEqual(rebuildLeft([A], bad)[0].left, { destroyer: 247 }));
  { // celková výroba (1.67.0): den objednávky, lodě a obrana, bilance proti zničeným
    const { madeAdd, madeBal } = require('../cozmo-plus.user.js'), D = 20000;
    const m = [['destroyer', 600], ['destroyer', 500], ['reaper', 25], ['small_cargo', 300], ['rocket_launcher', 500]].reduce((a, [k, n]) => JSON.parse(JSON.stringify(madeAdd(a, k, n, D))), {});
    assert.deepStrictEqual(m, { ['d' + D]: { destroyer: 1100, reaper: 25, small_cargo: 300, rocket_launcher: 500 } });
    const two = madeAdd(m, 'reaper', 5, D + 1);
    assert.deepStrictEqual([rebuildPlus(two, (d) => d === D).reaper, rebuildPlus(two, (d) => d > D), rebuildPlus(two, () => true).reaper], [25, { reaper: 5 }, 30], 'den, další den a součet');
    assert.deepStrictEqual(madeBal({ destroyer: 1000, reaper: 40 }, m[ 'd' + D]), { ships: [['destroyer', 1000, 1100], ['small_cargo', 0, 300], ['reaper', 40, 25]], def: [['rocket_launcher', 500]], lost: 1040, made: 1425, defs: 500 }, 'i lodě, o které nepřišel; obrana zvlášť');
    assert.deepStrictEqual(madeBal({}, {}), { ships: [], def: [], lost: 0, made: 0, defs: 0 });
    assert.deepStrictEqual(madeAdd({ ['d' + (D - 92)]: { reaper: 1 }, x: { reaper: 1 }, ['d' + (D - 91)]: { reaper: 2, zlo: 3, destroyer: -1 } }, 'reaper', 1, D), { ['d' + (D - 91)]: { reaper: 2 }, ['d' + D]: { reaper: 1 } }, 'staré dny a cizí klíče pryč');
    [null, undefined, 'x', { d1: 'x' }].forEach((bad) => assert.deepStrictEqual(madeAdd(bad, 'zlo', 5, 1), { d1: {} }));
  }
  // hodnota lodí jako ve zprávě (19. 12.: 859 recyklátorů + 1 Hvězda smrti), obrana a neznámé klíče nic
  const { shipsCost, dayTotal, fixDay } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual([shipsCost({ recycler: 859, death_star: 1, xss: 5 }), shipsCost(null)], [25462000, 0]);
  const dt = [dayTotal(fixDay(undefined)), dayTotal(fixDay(undefined), { loss: 500 })];
  assert.deepStrictEqual([dt[0].loss, dt[1].loss, dt[0].msu - dt[1].msu], [0, 500, 500], 'ztráta v obraně snižuje Celkem');
  // svaz ACS: vymyšlený boj podle pravidel „Rozdělení po boji“ ve hře (já 20 000 a spojenec 5 000 Hvězd smrti, všechny trosky jsem sebral já)
  const { acsAlly } = require('../cozmo-plus.user.js');
  const pool = [50e9, 40e9, 10e9], want = [39.8e9, 31.84e9, 7.96e9];
  const acsR = { ...A, id: '9', c: '4:60:16', who: 'Mimozemšťané', res: [0, 0, 0], loss: 1000e7, deb: 1, ships: { death_star: 1000 }, fuel: 0, acs: [20000, 25000, { death_star: 300 }, 'A-123456-ABCDEF0123'] };
  const acsK = histClean(JSON.parse(JSON.stringify(histPack([acsR]))), now);
  assert.deepStrictEqual(acsK, [acsR]);
  const solo = { ...A, id: '10', c: '4:60:16', who: 'Mimozemšťané', t: T + 6e4, res: [10, 0, 0], loss: 0, deb: 0, ships: {}, fuel: 0 };
  const [g2, g1] = histRaids([...acsK, solo], [{ id: '1', t: T + 12e4, c: '4:60:16', n: 1, res: pool, fuel: 5 }]);
  assert.deepStrictEqual([g1.ally, g1.net], [pool.map((p, i) => p - want[i]), want[0] + want[1] + want[2] - 1000e7 - 5], 'nárok přesně jako hra');
  assert.deepStrictEqual([g2.net, g2.ally], [10, [0, 0, 0]], 'vlastní vlna se nedělí a sběr patří boji s troskami');
  assert.deepStrictEqual(acsAlly([50, 0, 10], [60, 5, 0], [40, 5, 0], 1, 2), [20, 0, 5], 'málo surovin: ztráty poměrně');
  assert.strictEqual(histClean({ 1: [T, '1:1:1', 'A', 0, 0, 0, 0, 0, 0, {}, 0, '', 0, [5, 2, 'x']] }, now)[0].acs, undefined);
  // Rozdělení po boji s přidaným hráčem
  const { splitPlan, splitClean } = require('../cozmo-plus.user.js');
  const P = [{ name: 'B', loss: [1500e6, 1200e6, 300e6], hold: [0, 0, 0], due: pool.map((p, i) => p - want[i] - (p - want[i] + want[i] === p ? 0 : 1)) }, { name: 'Já', loss: [5e9, 4e9, 1e9], hold: pool, due: want }];
  const s0 = splitPlan(P, []);
  assert(s0.due.every((d, n) => d.every((x, i) => Math.abs(x - P[n].due[i]) <= 1)), 'bez přidaných stejně jako hra');
  assert.deepStrictEqual(s0.moves.map((m) => [m.from, m.to]), [[1, 0]]);
  const s1 = splitPlan(P, [['C', null]]), profit = pool.map((p, i) => p - P[0].loss[i] - P[1].loss[i]);
  assert.deepStrictEqual(s1.share.map((x) => Math.round(x * 1e4)), [1333, 5333, 3333], 'rovný díl = třetina zisku');
  assert(s1.due[2].every((x, i) => Math.abs(x - profit[i] / 3) <= 1) && s1.due.every((d, n) => n > 1 || d.every((x, i) => x >= P[n].loss[i])), 'ztráty se vrátí celé');
  [0, 1, 2].forEach((i) => assert(Math.abs(s1.due.reduce((a, d) => a + d[i], 0) - pool[i]) <= 3, 'nic se neztratí'));
  assert.deepStrictEqual(s1.moves.map((m) => [m.from, m.to]), [[1, 2], [1, 0]]);
  s1.moves.forEach((m) => assert.deepStrictEqual(m.res, s1.due[m.to], 'spojenec dostane přesně svůj nárok'));
  assert.deepStrictEqual(splitPlan(P, [['C', 10]]).share.map((x) => Math.round(x * 1e3)), [180, 720, 100]);
  assert.deepStrictEqual(splitPlan(P, [['C', 100], ['D', 100]]).share, [0, 0, 0.5, 0.5], 'přes 100 % se zmenší');
  const poor = splitPlan([{ loss: [100, 0, 0], hold: [30, 0, 0], due: [10, 0, 0] }, { loss: [200, 0, 0], hold: [0, 0, 0], due: [20, 0, 0] }], [['C', null]]);
  assert.deepStrictEqual(poor.due, [[10, 0, 0], [20, 0, 0], [0, 0, 0]], 'bez zisku není co dát');
  // víc sběračů (vymyšlený boj): každý skončí na svém nároku a převodů je co nejmíň (každý je let)
  const M = [['A', [3e9, 2e9, 5e8], [30e9, 24e9, 6e9], [26e9, 20.5e9, 5.15e9]], ['B', [1e9, 1e9, 2e8], [0, 0, 0], [14.8e9, 12.1e9, 2.99e9]], ['C', [0, 0, 0], [20e9, 16e9, 4e9], [9.2e9, 7.4e9, 1.86e9]]].map(([name, loss, hold, due]) => ({ name, loss, hold, due }));
  const mm = splitPlan(M, [['D', null]]);
  assert.deepStrictEqual(mm.moves.map((m) => [m.from, m.to]), [[2, 3], [0, 1], [2, 1]]);
  mm.due.forEach((d, n) => d.forEach((x, i) => {
    const end = (M[n] ? M[n].hold[i] : 0) + mm.moves.reduce((a, m) => a + (m.to === n ? m.res[i] : 0) - (m.from === n ? m.res[i] : 0), 0);
    assert(Math.abs(end - x) <= 4, 'po převodech má každý svůj nárok');
  }));
  const kk = 'A-123456-ABCDEF0123', cl = splitClean({ [kk]: { p: [['C', 10], ['D', 'x'], 5], s: 0.5, t: 1 }, 'xss"': { p: [] }, '': {} });
  assert.deepStrictEqual(cl, { [kk]: { p: [['C', 10], ['D', null]], s: 0.5, t: 1 } });
  const half = histRaids([acsR], [{ id: '1', t: T + 12e4, c: '4:60:16', n: 1, res: pool, fuel: 0 }], () => 0, cl)[0];
  assert(Math.abs(half.net - (profit[0] + profit[1] + profit[2]) / 2) <= 3 && half.part === 0.5, 'Historie bere podíl ze stránky');
  // útok na mě: ztracené lodě ano, zisk z nájezdů ne
  const def = { ...A, id: '8', c: '4:20:6', who: 'Mimozemšťané', res: [0, 0, 0], deb: 0, player: false, def: true, ships: { recycler: 859 }, fuel: 0, from: '', pct: 0 };
  const kept = histClean(JSON.parse(JSON.stringify(histPack([def]))), now);
  assert.deepStrictEqual(kept, [def]);
  assert.deepStrictEqual([histRaids(kept), lostList(rebuildLeft(kept, {}))], [[], [['recycler', 859, 859, 0]]]);
}

// Historie nájezdů (1.45.0)
{
  const { histClean, histPack, histRaids, dayNo } = require('../cozmo-plus.user.js');
  const T = new Date(2026, 11, 16, 23, 22, 34).getTime(), now = T + 36e5;
  const mk = (id, t, c, who, loot, loss = 0, player = false) => ({ id: String(id), t, c, who, res: [loot, 0, 0], loss, deb: 5, player });
  const list = [mk(4, T + 70000, '4:71:12', 'Cursed Outlaw', 300), mk(1, T, '4:71:12', 'Cursed Outlaw', 1500, 125), mk(2, T + 29000, '4:98:9', 'Cursed Enforcer', 1200),
    mk(5, T - 2 * 36e5, '4:71:12', 'Cursed Outlaw', 10, 50), mk(6, T, '4:1:1', 'Hráč', 999, 0, true)];
  assert.deepStrictEqual(histClean(JSON.parse(JSON.stringify(histPack(list))), now).map((r) => r.id).sort(), ['1', '2', '4', '5', '6'], 'uložení a načtení');
  assert.deepStrictEqual(histClean(histPack(list), now).find((r) => r.id === '1'), list[1]);
  const g = histRaids(histClean(histPack(list), now));
  assert.deepStrictEqual(g.map((r) => [r.c, r.waves.length, r.loot, r.net, r.deb]), [['4:98:9', 1, 1200, 1200, 5], ['4:71:12', 2, 1800, 1675, 10], ['4:71:12', 1, 10, -40, 5]], 'vlny do hodiny = jeden nájezd, propletené cíle zvlášť, hráč ne');
  assert.strictEqual(histRaids([mk(1, T, '1:1:1', 'A', 1), mk(2, T + 1000, '1:1:1', 'B', 1)]).length, 2, 'jiný pirát na stejném místě');
  const mid = new Date(2026, 11, 16, 23, 59, 50).getTime();
  assert.deepStrictEqual(histRaids([mk(1, mid, '1:1:1', 'A', 1), mk(2, mid + 20000, '1:1:1', 'A', 1)]).map((r) => [r.day, r.waves.length]), [[dayNo(mid), 2]], 'přes půlnoc patří ke dni první vlny');
  assert.strictEqual(dayNo(new Date(2026, 9, 26, 12).getTime()) - dayNo(new Date(2026, 9, 24, 12).getTime()), 2, 'změna času');
  // cizí vstup
  const bad = { x: [T, '1:1:1', 'A', 1], 7: 'a', 8: [T, '<b>', 'A'], 9: ['1', '1:1:1', 'A'], 10: [T, '1:1:1', 5], 11: [NaN, '1:1:1', 'A'], 12: [T - 91 * 864e5, '1:1:1', 'A'], 13: [T, '1:1:1', 'A', -5, 'x', null, Infinity] };
  assert.deepStrictEqual(histClean(bad, now), [{ id: '13', t: T, c: '1:1:1', who: 'A', res: [0, 0, 0], loss: 0, deb: 0, player: false }]);
  [null, undefined, 'a', [], 5].forEach((v) => assert.deepStrictEqual(histClean(v, now), []));
  assert.strictEqual(histClean(Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [i + 1, [T - i * 1000, '1:1:1', 'A', 1, 1, 1, 0, 0]])), now).length, 2000, 'strop 2000, nejnovější zůstanou');
}

// Sken falangy (1.32.0)
{
  const { scanMine, scanColor } = require('../cozmo-plus.user.js');
  assert.strictEqual(scanColor('#FF00AA'), '#ff00aa');
  [undefined, null, 'red', '#fff', '#12345g', 'red;}body{display:none', { a: 1 }].forEach((v) => assert.strictEqual(scanColor(v), '#2dd4bf', 'neplatná barva = výchozí'));
  const mine = new Set(['4:83:6', '1:99:10']);
  assert.strictEqual(scanMine(['4:83:6'], mine), true, 'můj útok');
  assert.strictEqual(scanMine(['4:83:7'], mine), false, 'cizí útok');
  assert.strictEqual(scanMine(['4:83:6', '1:99:10'], mine), true, 'svaz jen z mých planet');
  assert.strictEqual(scanMine(['4:83:6', '4:83:7'], mine), false, 'svaz s cizím členem');
  assert.strictEqual(scanMine([''], mine), false, 'neznámý start');
  assert.strictEqual(scanMine([], mine), false);
}

// Štítky v Galaxii (1.35.0)
{
  const { tagClean, tagImport, tagPlanet, tagToggle, tagInk, TAG_DEF } = require('../cozmo-plus.user.js');
  [undefined, null, [], 'x', 5].forEach((v) => assert.deepStrictEqual(tagClean(v), { tags: TAG_DEF, planet: {}, player: {} }, 'první spuštění = 3 výchozí štítky'));
  assert.deepStrictEqual(tagClean({ tags: [] }).tags, [], 'smazané štítky se nevrátí');
  const bad = tagClean({
    tags: [{ id: 'a', n: ' cíl ', c: '#FF0000' }, { id: 'a', n: 'dvojník', c: '#00ff00' }, { id: 'b', n: 'x', c: 'red;}body{' }, { id: '__proto__', n: 'x' }, { id: ['a'], n: 'x' }, { id: 'c', n: '' }, null],
    planet: { '1:99:6': { t: ['a', 'a', 'neznámý'], o: '8990', n: '2M6' }, 'x"><b>': { t: ['a'] }, '1:1:1': { t: 'a' }, '1:1:2': { t: ['zzz'] }, '1:1:3': null },
    player: { 8990: { t: ['a', 'b'], n: { x: 1 } }, abc: { t: ['a'] } },
  });
  assert.deepStrictEqual(bad, { tags: [{ id: 'a', n: 'cíl', c: '#ff0000' }, { id: 'b', n: 'x', c: '#79c0ff' }], planet: { '1:99:6': { t: ['a'], o: '8990', n: '2M6' } }, player: { 8990: { t: ['a', 'b'], n: '' } } }, 'vadná záloha');
  // převod starých štítků: text poznámky zůstane, samotný štítek poznámku nedrží, opakování nic nezmění
  const notes = { 1: { text: 'pozor, velká flotila', tag: 'pozor', n: 'Audi' }, 2: { text: '', tag: 'farma', n: 'GOJO' }, 3: { text: 'jen text', tag: '', n: 'C' } };
  const m = tagImport({}, notes);
  assert.strictEqual(m.moved, 2);
  assert.deepStrictEqual(m.store.player, { 1: { t: ['pozor'], n: 'Audi' }, 2: { t: ['farma'], n: 'GOJO' } });
  assert.deepStrictEqual(m.notes, { 1: { text: 'pozor, velká flotila', n: 'Audi' }, 3: notes[3] });
  assert.strictEqual(notes[1].tag, 'pozor', 'vstup se nemění');
  assert.strictEqual(tagImport(m.store, m.notes).moved, 0, 'podruhé už nic');
  // obnova staré zálohy, když hráč štítek mezitím smazal: štítek se vrátí a vlastní štítky zůstanou
  const r = tagImport({ tags: [{ id: 't1', n: 'můj', c: '#79c0ff' }], player: { 2: { t: ['t1'], n: 'GOJO' } } }, notes);
  assert.deepStrictEqual(r.store.player[2].t, ['t1', 'farma']);
  assert.deepStrictEqual(r.store.tags.map((t) => t.id), ['t1', 'pozor', 'farma']);
  // planeta a hráč jsou zvlášť; nový majitel planety starý štítek nedostane
  const s = tagClean({});
  tagToggle(s, 'planet', '1:99:6', 'farma', { o: '8990', n: '2M6' });
  tagToggle(s, 'planet', '1:99:6', 'pozor', { o: '8990', n: '2M6' });
  assert.deepStrictEqual(tagPlanet(s, '1:99:6', '8990'), ['farma', 'pozor'], 'víc štítků');
  assert.deepStrictEqual(tagPlanet(s, '1:99:6', '7716'), [], 'jiný majitel');
  assert.deepStrictEqual(tagPlanet(s, '1:99:11', '8990'), [], 'jiná planeta téhož hráče');
  assert.deepStrictEqual(s.player, {}, 'hráč zůstal bez štítku');
  tagToggle(s, 'planet', '1:99:6', 'sledovat', { o: '7716', n: 'N' });
  assert.deepStrictEqual(s.planet['1:99:6'], { t: ['sledovat'], o: '7716', n: 'N' }, 'nový majitel začíná od nuly');
  tagToggle(s, 'player', '8990', 'farma', { n: 'X' });
  tagToggle(s, 'player', '8990', 'farma', { n: 'X' });
  assert.deepStrictEqual(s.player, {}, 'druhý klik štítek sundá');
  assert.strictEqual(tagInk('#000080'), '#ffffff');
  assert.strictEqual(tagInk('#7ee787'), '#0d1117');
}

// Piráti v Galaxii: nejbližší planeta a doba letu
{
  const { nearFly, flyShip, flightSec, cgDist } = require('../cozmo-plus.user.js');
  const mine = [{ c: '4:83:6', n: 'A' }, { c: '4:199:9', n: 'B' }, { c: '1:99:10', n: 'C' }, { c: '', n: 'vadná' }];
  assert.deepStrictEqual(nearFly('4:74:1', mine, 19000, 3, 4), { c: '4:83:6', n: 'A', sec: flightSec(2700 + 95 * 9, 19000, 3) });
  assert.strictEqual(nearFly('4:190:1', mine, 19000, 3, 4).n, 'B');
  assert.strictEqual(nearFly('4:83:8', mine, 19000, 3, 4).sec, flightSec(1010, 19000, 3), 'stejný systém');
  assert.strictEqual(nearFly('2:1:1', mine, 19000, 3, 4).sec, flightSec(cgDist([1, 99, 10], [2, 1, 1], 4), 19000, 3), 'jiná galaxie');
  [['', mine, 19000], ['4:74:1', [], 19000], ['4:74:1', mine, 0], ['4:74:1', mine, NaN], [':1', mine, 19000]].forEach(([t, m, v]) => assert.strictEqual(nearFly(t, m, v, 3, 4), null));
  assert.strictEqual(flyShip('large_cargo'), 'large_cargo');
  const { pirColors, pirClick, spyLeft, spyMin } = require('../cozmo-plus.user.js');
  const T = 1e12, M = 60e3;
  assert.deepStrictEqual([0, 29 * M, 30 * M, 31 * M, -5 * M].map((d) => spyLeft({ '4:74:1': T }, '4:74:1', T + d, 30)), [30 * M, M, 0, 0, 0], 'sondy jednou za 30 minut');
  assert.deepStrictEqual([spyLeft({}, '4:74:1', T, 30), spyLeft({ a: 'x' }, 'a', T, 30), spyLeft({ a: T }, 'a', T, 0), spyLeft({ a: T }, 'a', T + 9 * M, 10)], [0, 0, 0, M]);
  assert.deepStrictEqual([undefined, '15', 7, 0, 15].map(spyMin), [30, 30, 30, 0, 15]);
  assert.deepStrictEqual(['spy', 'attack', 'none', undefined, 'harvest', {}].map(pirClick), ['spy', 'attack', 'none', 'spy', 'spy', 'spy']);
  [undefined, null, 'x', { big: 'red;}', tiny: 5 }].forEach((v) => assert.deepStrictEqual(pirColors(v), { big: '#ffa64d', tiny: '#6fb3d2' }));
  assert.deepStrictEqual(pirColors({ big: '#FF0000' }), { big: '#ff0000', tiny: '#6fb3d2' });
  [undefined, '', 'solar_satellite', 'constructor', { a: 1 }].forEach((v) => assert.strictEqual(flyShip(v), 'recycler'));
}

// Nastavení: hledání a každá funkce má svůj vypínač
{
  const { setFind } = require('../cozmo-plus.user.js');
  const src = require('fs').readFileSync(require('path').join(__dirname, '../cozmo-plus.user.js'), 'utf8');
  const a = src.indexOf('const SET_SECTIONS = ['), SEC = new Function('return ' + src.slice(a + 'const SET_SECTIONS = '.length, src.indexOf('\n  ];', a) + 4))();
  const keys = SEC.flatMap((s) => s.s.flatMap((p) => p[1].map((f) => f[0])));
  assert.strictEqual(new Set(keys).size, keys.length, 'každá volba jen jednou');
  const used = [...src.matchAll(/isOn\('([a-z_]+)'\)/g), ...src.matchAll(/\boff\.(tb_[a-z]+) === true/g)].map((m) => m[1]);
  assert.ok(used.length > 30);
  used.forEach((k) => assert.ok(keys.includes(k), 'v Nastavení chybí vypínač: ' + k));
  assert.deepStrictEqual(setFind(SEC, 'PIRAT klik').flatMap((s) => s.f.map((f) => f[0])), ['pir']);
  assert.ok(setFind(SEC, 'zvuk').some((s) => s.f.some((f) => f[0] === '@snd')));
  assert.deepStrictEqual(setFind(SEC, 'xyzq'), []);
}

// Atlas, recyklátor 32 199 z [4:83:6]: doby letu, které spočítala hra (16. 12. 2026)
[['4:73:4', 1246], ['4:83:9', 659], ['4:480:4', 2292], ['1:83:4', 2911], ['2:83:4', 4116]].forEach(([c, s]) =>
  assert.strictEqual(require('../cozmo-plus.user.js').nearFly(c, [{ c: '4:83:6', n: 'A' }], 32199, 3, 4).sec, s, 'let na ' + c));

// systém v Galaxii: odkaz v tabulce, jinak adresa stránky, jinak pole nahoře
{
  const { sysOf } = require('../cozmo-plus.user.js');
  const link = '/atlas/fleet?mission=attack&galaxy=4&system=79&position=3', pole = '?galaxy=1&system=2';
  assert.strictEqual(sysOf(link, '?galaxy=2&system=385', pole), '4:79', 'odkaz má přednost před adresou');
  assert.strictEqual(sysOf(undefined, '?galaxy=2&system=385&position=10', pole), '2:385', 'systém bez odkazů');
  assert.strictEqual(sysOf(undefined, '', pole), '1:2');
  assert.strictEqual(sysOf(undefined, '?galaxy=2', '?galaxy=undefined&system=undefined'), '');
}

// Rádce: víc front výzkumu (další fronta za každých 200 úrovní laboratoří)
{
  const { radceNow, radceSim, radceAxis, radceStateOf, radceResearchFromEmpire, radcePlanet, levelCost } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6, M = { metal: 1e12, crystal: 1e12, deuterium: 1e12 }, F = { rate: 1e6, cap: 1e13 };
  // labs = součet laboratoří; doly a sklady bez cen řádků, výzkum jen astrofyzika a energie
  const ps = (labs) => Array.from({ length: 20 }, (_, i) => radcePlanet({ id: 'p' + i, pn: 'P' + i, t: NOW, energy: 1e6, stock: M, fill: { metal: F, crystal: F, deuterium: F },
    lv: { metal_mine: 45, crystal_mine: 43, deuterium_synthesizer: 41, solar_plant: 45, research_lab: labs / 20 + (i ? 0 : 1) } }));
  const iro = (o) => Object.assign({ level: 3, cost: levelCost('interplanetary_resource_optimization', 4), req: { lab_level: 1 }, sec: 3600, busy: 0, name: 'Optimalizace' }, o);
  const ast = (o) => Object.assign({ level: 18, cost: levelCost('astrophysics', 19), req: {}, sec: 3600, busy: 0, name: 'Astrofyzika' }, o);
  const st = (labs, research, acc) => ({ now: NOW, planets: ps(labs), missing: [], cargo: [], acc: Object.assign({ research, planets: 20, maxPlanets: 30, mission: { claim: null, next: [] }, academy: { free: 0 } }, acc) });
  const isR = (a) => !!a && (a.kind === 'r' || a.kind === 'col');
  const now0 = (labs, acc) => radceNow(st(labs, { astrophysics: ast({ busy: NOW + 5 * HR, to: 19 }), interplanetary_resource_optimization: iro() }, acc)).items[0].act;
  assert.ok(!isR(now0(180)), '1 fronta a běží: výzkum neradit');
  assert.strictEqual(now0(280).type, 'interplanetary_resource_optimization', '2 fronty, běží 1: radí do druhé, ne výzkum, který už běží');
  assert.ok(!isR(now0(280, { lanes: [NOW + HR, NOW + 2 * HR] })), '2 fronty, běží 2');
  assert.ok(isR(now0(480, { lanes: [NOW + HR, NOW + 2 * HR] })), '3 fronty, běží 2');
  assert.ok(isR(now0(180, { q: 2 })), 'počet front ze stránky Výzkum platí, i když laboratoře neznáme všechny');
  // domov: vedle stavby i výzkum do volné fronty; obsazené fronty = jen stavba; suroviny na oba nestačí = jen jeden krok
  const home2 = (acc, stock) => { const s = st(280, { astrophysics: ast(), interplanetary_resource_optimization: iro() }, acc); if (stock) s.planets[0].stock = stock; return radceNow(s).items.filter((it) => it.pid === 'p0').map((it) => (isR(it.act) ? 'r' : 'b')).sort().join(''); };
  assert.strictEqual(home2({}), 'br');
  const free2 = (acc) => radceNow(st(280, { astrophysics: ast({ busy: NOW + HR }) }, acc)).todo.some((t) => /volnou frontu výzkumu/.test(t));
  assert.deepStrictEqual([free2({}), free2({ lanes: [NOW + HR, NOW + HR] })], [true, false], 'připomene volnou frontu, i když není co radit');
  assert.strictEqual(home2({ lanes: [NOW + HR, NOW + HR] }), 'b');
  assert.strictEqual(home2({}, levelCost('interplanetary_resource_optimization', 4)).length, 1, 'suroviny přesně na výzkum');
  // osa: jeden řádek na frontu
  const ax = (labs, acc) => radceAxis(st(labs, { astrophysics: ast({ busy: NOW + 5 * HR, to: 20 }), interplanetary_resource_optimization: iro({ busy: NOW + 2 * HR }) }, acc), []).research.map((r) => r.kind + (r.type ? ':' + r.type.slice(0, 5) + r.L + ':' + r.min : ''));
  assert.deepStrictEqual(ax(480), ['run:inter4:120', 'run:astro20:300', 'free']);
  assert.deepStrictEqual(ax(180, { lanes: [NOW + 5 * HR] }), ['run:astro20:300']);
  // simulace: nikdy víc výzkumů naráz než front, nikdy stejný výzkum dvakrát naráz
  const peak = (labs, hours) => {
    const s = radceSim(st(labs, { astrophysics: ast(), interplanetary_resource_optimization: iro(), energy_technology: { level: 5, cost: levelCost('energy_technology', 6), req: {}, sec: 3600, busy: 0 } }), { hours }).steps.filter((x) => isR(x.act));
    let max = 0;
    for (const a of s) {
      const on = s.filter((b) => b.t <= a.t && b.t + b.act.sec * 1000 > a.t);
      assert.strictEqual(new Set(on.map((b) => b.act.type)).size, on.length, 'stejný výzkum běží dvakrát naráz');
      max = Math.max(max, on.length);
    }
    return max;
  };
  assert.deepStrictEqual([peak(100, 4), peak(100, 48), peak(280, 4)], [1, 2, 2], 'souběžné výzkumy; za 48 h laboratoře přerostou 200 a přibude fronta');
  // Impérium: fronty drží ze stránky Výzkum, dokud sedí s položkami
  const T = NOW, o = { t: 1, q: 2, lanes: [T + 9 * HR, T + 4 * HR], list: { astrophysics: ast(), interplanetary_resource_optimization: iro() } };
  const emp = (ends) => radceResearchFromEmpire(o, { lv: { astrophysics: 18, interplanetary_resource_optimization: 3 }, busy: { astrophysics: T + 4 * HR, interplanetary_resource_optimization: T + 9 * HR }, to: { interplanetary_resource_optimization: 5 }, ends }, T);
  const e1 = emp([T + 2 * HR, T + 4 * HR, T + 6 * HR, T + 9 * HR]);
  assert.deepStrictEqual([e1.lanes, e1.q, e1.list.interplanetary_resource_optimization.to], [o.lanes, 2, 5]);
  assert.deepStrictEqual(emp([T + 6 * HR, T + 9 * HR]).lanes, [T + 9 * HR], 'kratší fronta doběhla');
  assert.deepStrictEqual(emp([T + 6 * HR, T + 12 * HR]).lanes, [T + 6 * HR, T + 12 * HR], 'přibyla neznámá položka: každá položka je fronta');
  assert.deepStrictEqual(emp([]).lanes, []);
  // po konci fronty platí cílová úroveň, ne +1
  const so = radceStateOf({ b: {}, known: [], r: { t: T, q: '2', lanes: [T - 1, 'x'], list: { astrophysics: ast({ busy: T - 1, to: 20 }) } } }, T);
  assert.deepStrictEqual([so.acc.research.astrophysics.level, so.acc.q], [20, 2]);
}

// Rádce: ostatní výzkumy podle stylu hry
{
  const { radceActions, radceSim, radcePlanet, levelCost } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, F = { rate: 1e6, cap: 1e13 };
  const p = (stock, lab) => radcePlanet({ id: 'A', pn: 'A', t: NOW, energy: 1e7, stock, fill: { metal: F, crystal: F, deuterium: F }, lv: { metal_mine: 45, crystal_mine: 43, deuterium_synthesizer: 41, research_lab: lab, shipyard: 5 } });
  const rs = (t, level, req) => ({ level, refL: level + 1, cost: levelCost(t, level + 1), req: req || {}, sec: 3600, busy: 0, name: 'N-' + t });
  const research = { weapons_technology: rs('weapons_technology', 21), computer_technology: rs('computer_technology', 22), expedition_technology: rs('expedition_technology', 16), impulse_drive: rs('impulse_drive', 21),
    interplanetary_research_network: rs('interplanetary_research_network', 15), looting_technology: rs('looting_technology', 11), alien_beacon: rs('alien_beacon', 5), ship_reaper: rs('ship_reaper', 16, { lab_level: 10, shipyard: 10 }), ship_bomber: rs('ship_bomber', 1, { lab_level: 10, shipyard: 5 }) };
  const RICH = { metal: 1e12, crystal: 1e12, deuterium: 1e12 };
  const sty = (s) => (s === undefined ? s : s === 'vse' ? [] : s.split('+'));
  const order = (style, stock, lab) => radceActions(p(stock || RICH, lab || 20), { research, style: sty(style) }).filter((a) => a.kind === "r" && Number.isFinite(a.roiH)).sort((a, b) => a.roiH - b.roiH).map((a) => a.type);
  assert.deepStrictEqual(order(undefined), [], 'bez stylu jen výzkumy se ziskem');
  assert.strictEqual(order('vse')[0], 'impulse_drive', 'všechno: nejvíc bodů');
  assert.strictEqual(order('stavim')[0], 'interplanetary_research_network');
  assert.deepStrictEqual(order('utocim').slice(0, 4), ['impulse_drive', 'computer_technology', 'weapons_technology', 'ship_bomber']);
  assert.deepStrictEqual(order('expedice').slice(0, 2), ['computer_technology', 'expedition_technology']);
  assert.deepStrictEqual(order('utocim+expedice').slice(0, 5), ['computer_technology', 'impulse_drive', 'expedition_technology', 'weapons_technology', 'ship_bomber'], 'dva styly: společné výzkumy první, pak přednostní z obou');
  for (const s of ['vse', 'stavim', 'utocim', 'expedice', 'utocim+expedice']) {
    assert.ok(!order(s).some((t) => ['looting_technology', 'alien_beacon', 'ship_reaper'].includes(t)), s + ': strop, invaze a chybějící loděnice se neradí');
    assert.strictEqual(new Set(order(s)).size, order(s).length, s + ': každý výzkum jednou');
  }
  assert.ok(!order('utocim', RICH, 9).includes('ship_bomber'), 'nízká laboratoř');
  assert.deepStrictEqual(order('vse', { metal: 0, crystal: 0, deuterium: 0 }), [], 'bez surovin nic');
  // drahý výzkum nesmí zdržet důl: suroviny jen na jeden z nich
  const acts = radceActions(p(RICH, 20), { research, style: [] }), mine = acts.find((a) => a.kind === 'b' && a.gain > 0);
  const tight = { metal: mine.cost.metal + 1e8, crystal: 9e9, deuterium: 9e9 };
  assert.ok(!order('vse', tight).includes('impulse_drive'), 'drahý výzkum počká na důl');
  assert.ok(acts.every((a) => a.gain > 0 || a.kind === 'b' || a.roiH < mine.roiH), 'výzkum je před dolem');
  // simulace se zapnutým stylem: body nesmí klesnout
  const st = (style) => ({ now: NOW, planets: [p(RICH, 20)], cargo: [], acc: { research, style: sty(style), planets: 1, maxPlanets: 1 } });
  assert.ok(radceSim(st('utocim')).curve[7].pts > radceSim(st()).curve[7].pts, 'volné fronty přidají body');
}

// Rádce: fronta budov (co a kolik zadat, přidat do běžící fronty, doběhlé položky)
{
  const { radceQueue, radceNow, radceAxis, radceStateOf, radceFromEmpire, radceSim, levelCost } = require('../cozmo-plus.user.js');
  const NOW = 1.7e12, HR = 3.6e6, F = { rate: 1e6, cap: 1e15 }, KK = ['metal', 'crystal', 'deuterium'];
  const LV = { metal_mine: 30, crystal_mine: 28, deuterium_synthesizer: 26, solar_plant: 30, robotics_factory: 10, shipyard: 8, research_lab: 8, nanite_factory: 5, metal_storage: 15, crystal_storage: 15, deuterium_tank: 15 };
  const raw = (o) => Object.assign({ t: NOW, pn: 'Atlas [1:2:3]', lv: LV, rows: {}, fill: { metal: F, crystal: F, deuterium: F }, stock: { metal: 1e9, crystal: 1e9, deuterium: 1e9 }, energy: 1e9, busy: 0, busyType: '', names: {} }, o);
  const state = (o, x) => radceStateOf(Object.assign({ b: { 7: raw(o) } }, x), NOW);
  const sum = (q) => q.reduce((c, e) => { KK.forEach((r) => { c[r] += e.cost[r]; }); return c; }, { metal: 0, crystal: 0, deuterium: 0 });

  // volná planeta: víc úrovní, nejvýš 10, všechno zaplatitelné, součet ceny sedí na jednotlivé úrovně
  const s0 = state(), it = radceNow(s0).items[0], q = it.queue;
  assert.ok(q.length > 1 && q.reduce((n, e) => n + e.n, 0) <= 10, JSON.stringify(q));
  assert.ok(KK.every((r) => sum(q)[r] <= 1e9), 'fronta se zaplatí z toho, co na planetě leží');
  for (const e of q) {
    assert.strictEqual(e.L - (LV[e.type] || 0), e.n, e.type);
    let m = 0; for (let L = (LV[e.type] || 0) + 1; L <= e.L; L++) m += levelCost(e.type, L).metal;
    assert.strictEqual(e.cost.metal, m, e.type + ': cena všech úrovní');
  }
  assert.strictEqual(new Set(q.map((e) => e.type)).size, q.length, 'každá budova jednou');
  assert.ok(q.some((e) => e.type === 'metal_mine'), 'důl ve frontě je');
  assert.strictEqual(s0.planets[0].lv.metal_mine, 30, 'vstup se nemění');
  assert.ok(radceAxis(s0, [it]).rows[0].queue === q && !radceAxis(s0, [it]).rows[0].add);

  // málo míst: místo dostane důl, ne vedlejší budova; bez míst nic
  const one = radceQueue(s0.planets[0], s0.acc, 1);
  assert.deepStrictEqual(one.map((e) => [e.type, e.n]), [['metal_mine', 1]]);
  assert.deepStrictEqual(radceQueue(s0.planets[0], s0.acc, 0), []);
  // chybí energie: elektrárna je první a důl je taky uvnitř
  const en = radceQueue(state({ energy: 0 }).planets[0], s0.acc, 10);
  assert.strictEqual(en[0].type, 'solar_plant');
  assert.ok(en.some((e) => e.type === 'metal_mine'));
  // suroviny na nic: žádná fronta, čeká se
  const poor = radceNow(state({ stock: { metal: 10, crystal: 10, deuterium: 10 } })).items[0];
  assert.ok(poor.waitMin > 0 && !poor.queue);

  // běžící fronta se 2 položkami: druhá ještě nezačala, její cena ze zásoby zmizí; přidat jde až 8
  const Q = [{ type: 'metal_mine', L: 31, end: NOW + HR }, { type: 'metal_mine', L: 32, end: NOW + 2 * HR }];
  const s2 = state({ busy: NOW + HR, busyType: 'metal_mine', queue: Q }), p2 = s2.planets[0];
  assert.strictEqual(p2.stock.metal, 1e9 - levelCost('metal_mine', 32).metal, 'první je zaplacená, druhá se odečte');
  assert.deepStrictEqual([p2.busyUntil, p2.busyType, p2.queue.length, p2.lv.metal_mine], [NOW + 2 * HR, 'metal_mine', 2, 30]);
  const i2 = radceNow(s2).items[0];
  assert.ok(i2.busy && i2.add && i2.queue.reduce((n, e) => n + e.n, 0) <= 8);
  assert.ok(i2.queue.every((e) => e.type !== 'metal_mine' || e.L > 32), 'neradí úroveň, která už ve frontě je');
  assert.ok(radceAxis(s2, [i2]).rows[0].add);
  // volná planeta je v pořadí před přidáním do fronty
  assert.deepStrictEqual(radceAxis(s2, [i2, Object.assign({}, it, { pid: '9' })]).rows.map((r) => r.pid), ['9', '7']);
  // plná fronta nebo fronta, kterou neznáme: jen „staví“
  const ten = Array.from({ length: 10 }, (_, i) => ({ type: 'metal_mine', L: 31 + i, end: NOW + (i + 1) * HR }));
  assert.ok(!radceNow(state({ busy: NOW + HR, busyType: 'metal_mine', queue: ten })).items[0].act);
  assert.ok(!radceNow(state({ busy: NOW + HR, busyType: 'metal_mine' })).items[0].act);

  // první položka doběhla: úroveň a příjem stoupnou, data nejsou stará; druhá zrušená (hra nestaví) se neodečte navždy
  const s3 = state({ t: NOW - 3 * HR, busy: NOW - HR, busyType: 'metal_mine', queue: [{ type: 'metal_mine', L: 31, end: NOW - HR }, { type: 'shipyard', L: 9, end: NOW + HR }] }), p3 = s3.planets[0];
  assert.deepStrictEqual([p3.lv.metal_mine, p3.lv.shipyard, p3.busyType, p3.queue.length], [31, 8, 'shipyard', 1]);
  assert.ok(p3.t > 0 && p3.rate.metal > 1e6, 'důl už těží víc');
  const s4 = state({ t: NOW - 3 * HR, busy: NOW - 2 * HR, busyType: 'metal_mine', queue: [{ type: 'metal_mine', L: 31, end: NOW - 2 * HR }, { type: 'shipyard', L: 9, end: NOW - HR }] }).planets[0];
  assert.deepStrictEqual([s4.lv.metal_mine, s4.lv.shipyard, s4.busyType, s4.busyUntil > NOW, s4.t > 0], [31, 9, '', false, true], 'celá fronta hotová');
  const off = (est) => state({ busy: NOW + HR, busyType: 'metal_mine', queue: Q, est }, { icon: { 7: false } }).planets[0];
  assert.deepStrictEqual([off(false).busyUntil, off(false).queue, off(false).t > 0, off(true).t], [0, [], true, 0], 'hra nestaví: zrušeno; s odhadem časů raději načíst znovu');
  // nesmysl z úložiště
  for (const bad of ['x', [null, 5, { type: 'a b', L: 3, end: 1 }, { type: 'shipyard', L: 'x', end: NOW }]]) assert.deepStrictEqual(state({ queue: bad }).planets[0].queue, []);

  // simulace dokončí všechny položky běžící fronty
  const g = (st) => radceSim(st, { hours: 4 }).curve.length;
  assert.ok(g(s2) >= 1);

  // Impérium: další položky stejné budovy posunou cenu za celou frontu
  const old = { t: 1, names: {}, lv: { sensor_disruptor: 2, shipyard: 5 }, rows: { sensor_disruptor: { cost: { metal: 100, crystal: 0, deuterium: 0 }, sec: 10, nl: 3 }, shipyard: { cost: { metal: 100, crystal: 0, deuterium: 0 }, sec: 10, nl: 6 } } };
  const fq = [3, 4, 5].map((L, i) => ({ type: 'sensor_disruptor', L, end: NOW + i }));
  const fe = radceFromEmpire(old, { lv: { sensor_disruptor: 2, shipyard: 5 }, busy: NOW, busyType: 'sensor_disruptor', queue: fq }, 5);
  assert.deepStrictEqual([fe.rows.sensor_disruptor.nl, fe.rows.sensor_disruptor.cost.metal, fe.rows.shipyard.nl, fe.queue, fe.est], [6, Math.round(100 * Math.pow(2.5, 3)), 6, fq, false]);
  assert.deepStrictEqual(radceFromEmpire(Object.assign({}, old, { queue: fq }), { lv: {}, busy: 0 }, 5).queue, [], 'nestaví: stará fronta zmizí');
}

console.log('OK – všechny testy výpočtů prošly');

// Hvězdné mapy (1.63.0): co udělat teď, kolik času zabere zbytek a pirátské sloty
{
  const { mapStep, mapNeed, pirSlots, debrisRec, raidPlan, parseApi } = require('../cozmo-plus.user.js');
  const m = (w, o) => ({ n: 5, kill: 2, end: 1000, t: 100, w, ...o }), live = { i: 3, st: 'live', c: '4:95:16' }, at = (w, x, o) => mapStep(m(w, o), { now: 500, ...x });
  assert.strictEqual(at(live, {}, { end: 500 }), 'end', 'mapa právě skončila');
  assert.strictEqual(at(null), 'open', 'vlnu neznám');
  assert.strictEqual(at({ i: 3, st: 'live', c: '' }), 'open', 'čekající vlna bez souřadnic');
  assert.strictEqual(at({ i: 3, st: 'ready', c: '' }, { spied: true }), 'call');
  assert.strictEqual(at(live), 'spy');
  assert.strictEqual(at(live, { spied: true }), 'atk');
  assert.strictEqual(at(live, { spied: true, atkAt: 600, hitAt: 600 }), 'fly');
  assert.strictEqual(at(live, { spied: true, atkAt: 600, hitAt: 450 }), 'fly', 'další útok po prohrané první vlně');
  assert.strictEqual(at(live, { spied: true, hitAt: 450 }), 'look', 'dopadl až po čtení stránky');
  assert.strictEqual(at(live, { spied: true, hitAt: 90 }), 'atk', 'dopad před čtením stránky už stránka zná');
  assert.strictEqual(at(live, { spied: true, hitAt: 600 }), 'atk', 'odvolaný útok');
  assert.strictEqual(mapNeed(1, 60, 0), 60000, 'poslední vlna: stačí doletět');
  assert.strictEqual(mapNeed(3, 60, 0), 5 * 60000, 'tam, zpět, tam, zpět, tam');
  assert.strictEqual(mapNeed(3, 60, 0, 30000), 30000 + 4 * 60000, 'první už letí');
  assert.strictEqual(mapNeed(3, 0, 0) + mapNeed(0, 60, 0) + mapNeed(2, NaN, 0), 0, 'bez doby letu žádný odhad');
  // připomínka trosek: útok letí → dopadne → recyklátory ji vyřídí; stará karta prohlížeče ji nesmaže
  {
    const { recDue } = require('../cozmo-plus.user.js'), c = '4:95:16', H = 3600000;
    const row = (at, o) => ({ to: c, from: '4:83:6', at, atk: false, back: false, mission: 'Sběr trosek', shipN: { recycler: 5 }, ...o }), atk = (at, o) => row(at, { atk: true, mission: 'Útok', shipN: { reaper: 9 }, ...o });
    const due = (old, rows, now) => recDue(old, rows, now, () => 5, (f) => f.at - H), d = due({}, [atk(H)], 0);
    assert.deepStrictEqual(d, { [c]: { at: H, n: 5, from: '4:83:6' } });
    assert.deepStrictEqual(due(d, [], 1), d, 'karta se starou lištou útok neruší');
    assert.deepStrictEqual(due(d, [atk(2, { back: true })], 1), {}, 'odvolaný útok');
    assert.deepStrictEqual(due(d, [atk(3 * H, { back: true })], H + 1), d, 'po dopadu se flotila vrací, trosky zůstaly');
    const now = 2 * H, done = due(d, [row(3 * H)], now);
    assert.strictEqual(done[c].done, true, 'recyklátory letí');
    assert.ok(!d[c].done, 'původní záznam se nemění, jinak by se změna neuložila');
    assert.ok(!due(d, [row(H / 2)], 0)[c].done, 'recyklátory dřív než útok nic nesebraly');
    assert.strictEqual(due(d, [row(3 * H, { back: true })], now)[c].done, true, 'recyklátory už se vracejí');
    assert.deepStrictEqual(due(d, [], H + 25 * H), {}, 'po dni zmizí');
    assert.deepStrictEqual(due({ x: null, y: { at: 'z' } }, [], 0), {}, 'rozbitá data');
    assert.deepStrictEqual(due(null, [], 0), {});
  }
  const f = (to, t, o) => ({ atk: true, to, at: t, ...o }), pir = (c) => !/:16$/.test(c);
  assert.deepStrictEqual(pirSlots([f('1:1:1', 20), f('1:1:1', 60, { back: true }), f('1:1:1', 40, { back: true }), f('1:2:2', 50, { back: true }), f('4:9:16', 30), f('1:3:3', 30, { ally: true }), f('1:4:4', 5, { back: true }), f('1:5:5', 30, { atk: false }), f('1:6:6', 30, { post: true })], pir, 10),
    { n: 2, first: ['1:2:2', 50] }, 'dvě vlny na jednoho piráta = jeden slot, drží ho do posledního návratu');
  assert.deepStrictEqual(pirSlots([], pir, 0), { n: 0, first: null });
  // vlna mapy: technologie 25, výzkum lodí i velitelé; trosky i s mými ztrátami
  const api = 'coords;4:95:16|7;1780|13;284|14;1|15;133|211;25|210;25|209;25|701;18|707;12|713;18|714;18|715;19|612;63|610;63|611;63|604;63', d = parseApi(api);
  const weak = { weapons: 25, shield: 25, armour: 25, hyperspace: 20 }, tech = { ...weak, ship_research: { battleship: 18 }, commanders: { battleship: 63 } }, spy = { ali: true, fleet: 71e6, deb: 0, api };
  assert.ok(debrisRec(spy, { recycler: 50000 }, 0, null, 0.75).n > 0, 'počet recyklátorů i bez mé flotily');
  const plan = (tech) => raidPlan({ def: d.fleet, techD: d.tech, loot: 0, to: [4, 95, 16], mine: [{ c: [4, 83, 6], ships: { battleship: 50000, recycler: 9 } }], tech, speeds: { battleship: 30000, recycler: 20000 }, fk: 3, gal: 4, f: 1, rate: 75, k: 1, extra: 0 }), x = plan(tech);
  assert.strictEqual(plan(weak), null, 'bitevník bez výzkumu a velitele neprorazí štít Hvězdy smrti (střela pod 1 % štítu)');
  assert.ok(x && x.fleet.battleship > 0 && x.fleet.battleship <= 50000 && x.rec > 0 && x.sec > 0, 'plán útoku na vlnu');
  assert.ok(debrisRec(spy, { recycler: 50000 }, 0, { fleet: x.fleet, tech }, 0.75).sure, 'trosky z téhle bitvy jdou spočítat přesně');
}
console.log('OK – hvězdné mapy: další krok, čas do konce, pirátské sloty, plán útoku na vlnu');

// Převoz zadaných surovin (1.64.0)
{
  const { parseHaul, haulShips } = require('../cozmo-plus.user.js');
  const ok = { '': 0, '0': 0, '500k': 5e5, '20M': 2e7, '1,5B': 1.5e9, '1.5b': 1.5e9, '0.125B': 1.25e8, '1.500M': 1.5e9, '2 mld': 2e9, '3 mil': 3e6, '38.587.723': 38587723, '1 000 000': 1e6, '1\u00a0000': 1000 };
  for (const [t, n] of Object.entries(ok)) assert.strictEqual(parseHaul(t), n, 'množství „' + t + '“');
  for (const t of ['abc', '-5', '5x', 'k', '1,5,3M', '1e9']) assert.ok(Number.isNaN(parseHaul(t)), '„' + t + '“ není množství');
  assert.strictEqual(haulShips(1000000000, 15000, 500, 0).need, 66667);
  assert.deepStrictEqual(haulShips(1000000000, 75000, 9000, 0), { need: 13334, n: 9000 }, 'na planetě jich tolik není');
  assert.deepStrictEqual(haulShips(100000, 100000, 5, 0), { need: 1, n: 1 }, 'přesně jedna loď');
  assert.deepStrictEqual(haulShips(100001, 100000, 5, 0), { need: 2, n: 2 });
  assert.strictEqual(haulShips(100, 1, 1e6, 10).need, 110, 'Lodě navíc bez chyby zaokrouhlení');
  assert.deepStrictEqual(haulShips(0, 15000, 10, 5), { need: 0, n: 0 });
  assert.deepStrictEqual(haulShips(5, 0, 10, 0), { need: 0, n: 0 }, 'neznámá nosnost');
}
console.log('OK – převoz: zápis množství a přesný počet lodí');

// výroba dolů po dnech a denní zisk (1.68.0)
{
  const { mineAdd, mineOf, dayFlow, flowPct, dayTotal, fixDay, msu } = require('../cozmo-plus.user.js');
  const H = 36e5, T = Date.UTC(2026, 11, 27, 20), rec = (o) => ({ t: T, s: { metal: 0, crystal: 0, deuterium: 0 }, r: { metal: 100, crystal: 50, deuterium: 10 }, c: { metal: 1e6, crystal: 1e6, deuterium: 1e6 }, ...o });
  let o = mineAdd({}, [rec()], T, 0);
  assert.deepStrictEqual(o, { at: T, from: T, days: {} }, 'první čtení jen začne měřit');
  o = mineAdd(o, [rec(), rec()], T + 6 * H, 0); // 20:00 → 02:00, přes půlnoc
  assert.deepStrictEqual(o.days, { '2026-12-27': [800, 400, 80], '2026-12-28': [400, 200, 40] }, 'rozdělí se podle dnů');
  assert.deepStrictEqual(mineAdd(o, [rec(), rec()], T + 6 * H, 0), o, 'stejný čas nic nepřičte');
  assert.deepStrictEqual(mineAdd({ at: T, from: T, days: {} }, [rec()], T + 6 * H, H).days, { '2026-12-27': [300, 150, 30], '2026-12-28': [300, 150, 30] }, 'den podle hodin serveru');
  assert.deepStrictEqual(mineAdd({ at: T, from: T, days: {} }, [rec({ c: { metal: 150, crystal: 0, deuterium: 5 } })], T + 3 * H, 0).days['2026-12-27'][0], 150, 'plný sklad dál nevyrábí');
  assert.deepStrictEqual(mineAdd({ at: T, from: T, days: {} }, [rec({ s: { metal: 2e6, crystal: 0, deuterium: 0 } })], T + H, 0).days['2026-12-27'][0], 0, 'přeplněný sklad nevyrábí ani neubírá');
  assert.strictEqual(mineAdd({ at: T + 9 * H, from: T, days: { x: [1] } }, [rec()], T, 0).from, T, 'hodiny počítače posunuté zpět: začne znovu');
  assert.deepStrictEqual(mineAdd({ at: T + 60000, from: T - 48 * H, days: { '2026-12-20': [1, 2, 3] } }, [rec()], T, 0), { at: T, from: T - 48 * H, days: { '2026-12-20': [1, 2, 3] } }, 'hodiny zpět nesmažou naměřené dny');
  assert.deepStrictEqual(mineAdd({ at: 'x', days: 5 }, [], T, 0), { at: T, from: T, days: {} }, 'poškozená data');
  const rate = { metal: 100, crystal: 50, deuterium: 10 };
  assert.deepStrictEqual(mineOf(o, rate, '2026-12-28', 0), { est: false, metal: 400, crystal: 200, deuterium: 40 }, 'změřený den');
  assert.deepStrictEqual(mineOf(o, rate, '2026-12-27', 0), { est: true, metal: 2800, crystal: 1400, deuterium: 280 }, 'den, kdy měření začalo: 20 h odhad + změřené');
  assert.strictEqual(mineOf(o, rate, '2026-12-20', 0).metal, 2400, 'dřív celý den odhad');
  const d = fixDay({ e: { n: 1, metal: 900 }, r: { n: 2, metal: 300, crystal: 200, loss: 500 }, h: { n: 1, crystal: 100 }, a: { n: 1, deuterium: 10 }, f: { n: 3, deuterium: 20 } }), ext = { loss: 70, ally: [30, 20, 10] }, m = { metal: 10, crystal: 20, deuterium: 30 }, f = dayFlow(d, ext, m);
  assert.ok(Math.abs(f.net - dayTotal(d, ext).msu - msu(m)) < 1e-9, 'čistý zisk = součet dne + doly');
  assert.strictEqual(f.loss, 570);
  assert.deepStrictEqual([flowPct(120, 100, 1), flowPct(60, 100, 0.5), flowPct(-50, -100, 1), flowPct(5, 0, 1), flowPct(5, 10, 0)], [20, 20, 50, null, null], 'změna proti minulému období');
  console.log('OK – výroba dolů po dnech a denní zisk');
}

// strany a popisky Soustavy (1.68.0): let drží stranu, rozdíl nejvýš 2, popisky se nepřekryjí a nevylezou ven
{
  const calc = require('../cozmo-plus.user.js'), F = (...ids) => ids.map((id) => ({ id })), one = calc.skySides(new Map(), F(1, 2, 3, 4, 5));
  assert.deepStrictEqual([...one.values()], [0, 1, 0, 1, 0]);
  assert.strictEqual(calc.skySides(one, F(9, 2, 4)).get(2), 1, 'let drží stranu');
  const n = [...calc.skySides(new Map([[1, 0], [3, 0], [5, 0], [7, 0], [9, 0]]), F(1, 3, 5, 7, 9)).values()];
  assert.ok(Math.abs(n.filter((s) => s).length * 2 - n.length) <= 2, 'strany se srovnají');
  const y = calc.skySpread([10, 12, 13, 95], 15, 11, 90);
  assert.ok(y.every((v, i) => v >= 11 && v <= 90 && (!i || v - y[i - 1] >= 15)), String(y));
  console.log('OK – strany a popisky letového prostoru');
}

// pohyb a letový prostor (1.65.0): odkud a jak daleko loď je, co se vejde na mapu, kdo má animace vypnuté v systému
{
  const { motMode, skyFlights, skyPick, skyPos } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual([motMode(undefined, false), motMode(undefined, true), motMode('full', true), motMode('nesmysl', true)], ['full', 'off', 'full', 'off']);
  const mine = new Set(['1:1:1', '2:2:2']), T0 = 1e12;
  const row = (id, back, at, o) => ({ id, back, at, from: '1:1:1', to: '1:9:9', mission: 'Útok', color: 'red', atk: true, cargoRes: { metal: 5, crystal: 0, deuterium: 0 }, ...o });
  // tam za 60 s, zpět za 160 s → jedna cesta trvá 100 s, takže odstartoval před 40 s
  const a = skyFlights([row('a', false, T0 + 60e3), row('a', true, T0 + 160e3)], mine, {}, T0);
  assert.strictEqual(a.list.length, 1, 'dva řádky lišty = jeden let');
  assert.strictEqual(a.list[0].s, T0 - 40e3);
  assert.deepStrictEqual(skyPos(a.list[0], T0), { st: 'out', k: 0.4, left: 60e3 });
  assert.deepStrictEqual(skyPos(a.list[0], T0 + 110e3), { st: 'back', k: 0.5, left: 50e3 }, 'po dopadu letí domů bez načtení stránky');
  assert.strictEqual(skyPos(a.list[0], T0 + 161e3).st, 'done');
  // po načtení stránky už je v liště jen návrat: doba letu z paměti, bez ní se počítá od prvního spatření
  const b = skyFlights([row('a', true, T0 + 160e3)], mine, a.seen, T0 + 110e3);
  assert.strictEqual(skyPos(b.list[0], T0 + 110e3).k, 0.5);
  const c = skyFlights([row('x', true, T0 + 100e3)], mine, {}, T0);
  assert.strictEqual(skyPos(c.list[0], T0).k, 1);
  assert.strictEqual(skyPos(skyFlights([row('x', true, T0 + 100e3)], mine, c.seen, T0 + 50e3).list[0], T0 + 50e3).k, 0.5);
  // právě odeslaná expedice s držením na místě: start nikdy není v budoucnu; doletělý řádek nespadne
  assert.ok(skyFlights([row('e', false, T0 + 100e3), row('e', true, T0 + 110e3)], mine, {}, T0).list[0].s <= T0);
  assert.strictEqual(skyPos(skyFlights([row('d', false, T0 - 5)], mine, {}, T0).list[0], T0).st, 'done');
  // paměť drží jen lety z lišty
  assert.deepStrictEqual(Object.keys(skyFlights([row('b', true, T0 + 1)], mine, a.seen, T0).seen), ['b']);
  // mapa: nepřítel první, hromadná expedice jednou s počtem, let z jiné planety a cizí let ACS ne
  const exp = [1, 2, 3].map((i) => row('m' + i, false, T0 + 30e3 + i, { to: '1:1:16', mission: 'Expedice', atk: false }));
  const foe = row('n', false, T0 + 500e3, { from: '5:5:5', to: '1:1:1' });
  const L = skyFlights([...exp, foe, row('j', false, T0 + 9e3, { from: '2:2:2' }), row('s', false, T0 + 9e3, { from: '7:7:7', ally: true }), null], mine, {}, T0).list;
  const p = skyPick(L, '1:1:1', T0, 6);
  assert.deepStrictEqual(p.list.map((f) => [f.foe, f.to, f.n]), [[true, '1:1:1', 1], [false, '1:1:16', 3]]);
  assert.strictEqual(p.away, 1);
  assert.deepStrictEqual([skyPick(L, '1:1:1', T0, 1).list.length, skyPick(L, '1:1:1', T0, 1).more], [1, 3], 'co se nevejde, se sečte');
  assert.deepStrictEqual(skyPick([], '1:1:1', T0, 6), { list: [], more: 0, away: 0 });
}
console.log('OK – letový prostor: poloha lodí, seskupení, nepřítel, režim pohybu');

// Doplněk nejedná za hráče: sám neotevírá stránky hry a neposílá na ni požadavky; na tlačítko hry klikne jen v gameBtn, po kliknutí hráče
{
  const src = require('fs').readFileSync(require('path').join(__dirname, '../cozmo-plus.user.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l));
  const find = (re) => src.filter((l) => re.test(l)).map((l) => l.trim());
  const only = (re, ok, what) => { const bad = find(re).filter((l) => !ok.some((x) => l.includes(x))); assert.deepStrictEqual(bad, [], what); };
  assert.ok(src.length > 5000);
  only(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|requestSubmit|\.submit\(|http-equiv|<iframe|'iframe'/, ['fetch(REPO_META', 'fetch(hook,'], 'požadavek jinam než na GitHub a Discord');
  only(/location\.(href|pathname|search) ?= ?[^=]|location ?= ?[^=]|location\.(assign|replace|reload)\(|history\.(back|go|forward)\(|window\.open\(/, ["location.href = '/' + UNI + '/' + hit[1]", "btn('Obnovit stránku'", 'location.reload();', 'window.open(REPO_RAW'], 'přechod na stránku bez kliknutí hráče');
  assert.strictEqual(find(/location\.reload\(/).length, 2, 'obnovení jen dvěma tlačítky hráče');
  only(/\.click\(\)/, ['gb.click();', 'a.click();', 'file.click()', "querySelector('.cgp-wx')?.click()", 'rows[i].firstElementChild.click()'], 'klik na tlačítko hry');
  assert.strictEqual(find(/\bgb\.click\(\)/).length, 1, 'jediné místo, kde klik hráče jde na tlačítko hry');
  only(/new (Mouse|Pointer|Keyboard|Input)Event|new Event\(/, [], 'napodobený vstup hráče');
  console.log('OK – doplněk nejedná za hráče: žádné přechody ani požadavky, klik jen po kliknutí hráče');
}

// Přílet surovin se připíše do počítadla hry (1.65.0). Počítadlo jako ve hře: nad stropem se výroba od načtení nepočítá.
{
  const { landRes } = require('../cozmo-plus.user.js');
  const run = (base, cap, made, add) => { const b = { metal: base }; landRes({ metal: add, crystal: 0 }, () => ({ metal: b.metal >= cap ? b.metal : Math.min(b.metal + made, cap) }), (k, d) => { b[k] = (b[k] || 0) + d; }); return b; };
  assert.deepStrictEqual(run(100, 1000, 50, 200), { metal: 300 }); // vejde se, výroba běží dál (300 + 50)
  assert.deepStrictEqual(run(5000, 1000, 50, 200), { metal: 5200 }); // sklad už byl plný
  assert.deepStrictEqual(run(900, 1000, 50, 200), { metal: 1150 }); // přelilo se: 950 + 200
  assert.deepStrictEqual(run(100, 1000, 50, 0), { metal: 100 });
  landRes({ metal: 5 }, () => ({}), () => assert.fail('bez živých zásob nic nepřipisovat'));
  console.log('OK – přílet surovin se připíše hned');
}

// Zpráva po instalaci a aktualizaci, výběr kurzoru (1.65.0)
{
  const { helloKind, curKind, NEWS } = require('../cozmo-plus.user.js'), src = require('fs').readFileSync(require('path').join(__dirname, '../cozmo-plus.user.js'), 'utf8');
  assert.strictEqual(helloKind('1.65.3', '', false), 'new');
  assert.strictEqual(helloKind('1.65.3', '0', true), 'new'); // uvítání ještě nezavřel, data už tu jsou
  assert.strictEqual(helloKind('1.65.3', '', true), 'upd'); // starší verze zprávu neměla
  assert.strictEqual(helloKind('1.65.10', '1.65.9', true), 'upd');
  assert.strictEqual(helloKind('1.65.3', '1.65.3', true), '');
  assert.strictEqual(helloKind('1.65.3', '1.66.0', true), ''); // návrat ke starší verzi
  assert.strictEqual(helloKind('', '', false), '');
  assert.strictEqual(NEWS.v, /@version\s+(\S+)/.exec(src)[1], 'nová verze: přepiš větu v NEWS');
  assert.ok(NEWS.t.length < 220 && NEWS.t.split(/[.!] /).length <= 2, 'jen jedna až dvě věty');
  assert.deepStrictEqual(['ship', 'game', 'x', null].map(curKind), ['ship', 'game', 'act', 'act']);
  console.log('OK – zpráva po instalaci a aktualizaci, výběr kurzoru');
}

// Počet položek ve frontě (1.65.0): údaj stránky má přednost, paralelní fronty = null
{
  const { queueTotal } = require('../cozmo-plus.user.js');
  assert.deepStrictEqual([['Stavební fronta', 3], ['Stavební fronta', 0], ['Fronta 2 / 10', undefined], ['Fronta 2 / 10', 3], ['Paralelní fronty Fronta 1', undefined], ['', NaN]].map((x) => queueTotal(...x)), [3, 0, 2, 3, null, null]);
  console.log('OK – počet položek ve frontě');
}

// Pohyb do všeho (1.65.0)
{
  const { valMoved, lastSec, icoKind, ICON } = require('../cozmo-plus.user.js');
  // Widgety (1.65.0): pohybem se ukáže jen skutečná změna, ne běžící odpočet
  assert.deepStrictEqual([['2', '3'], ['klid', 1e12], [1e12, 1e12 + 9000], ['1 teď', '2 teď'], ['1 stojí', '2 stojí'], ['3,1B', '2B']].map((x) => valMoved(...x)), [true, true, true, true, true, true]);
  assert.deepStrictEqual([[undefined, '3'], [null, '3'], ['3', '3'], [1e12, 1e12 + 900], ['za 12 min', 'za 11 min'], ['1,2 h', '35 min'], ['1:05:10', '0:59']].map((x) => valMoved(...x)), [false, false, false, false, false, false, false]);
  assert.deepStrictEqual(['5s', '0m 5s', '0h 0m 09s', '00:00:10', '0:01', ' 3s '].map(lastSec), [5, 5, 9, 10, 1, 3]);
  assert.deepStrictEqual(['1m 5s', '11s', '00:00:11', '01:00:05', '0s', '5', '5h', 'Arrived', '', '1:05'].map(lastSec), Array(10).fill(0));
  assert.deepStrictEqual(['bi bi-gear-fill', 'bi bi-rocket', 'bi bi-chevron-down', 'bi bi-arrow-right', 'bi bi-chevron-left', 'bi bi-bell-fill', 'ship-icon reaper', ''].map(icoKind), ['spin', 'up', 'down', 'right', 'left', 'ring', 'pop', 'pop']);
  assert.ok(['spin', 'up', 'down', 'right', 'left', 'ring', 'pop'].every((k) => ICON[k].length > 2));
  console.log('OK – pohyb do všeho: odpočty a ikony');
}
{
  const { goalCost, planSteps, planOffer, radceNow, radcePick, levelCost } = require('../cozmo-plus.user.js');
  const R = (m, c = 0, d = 0) => ({ metal: m, crystal: c, deuterium: d }), big = R(1e12, 1e12, 1e12);
  assert.deepStrictEqual(goalCost('metal_mine', 0, 2), { metal: 120, crystal: 30, deuterium: 0 });
  assert.deepStrictEqual(goalCost('metal_mine', 0, 2, { from: 0, to: 1, cost: R(24, 6) }), { metal: 60, crystal: 15, deuterium: 0 }, 'sleva planety platí i pro další úrovně');
  for (const t of ['constructor', '__proto__', 'nic', undefined]) assert.strictEqual(goalCost(t, 1, 2), null, 'neznámá budova ' + t);
  const g = (type, has, to, o) => ({ type, name: type, has, from: has, to, cost: goalCost(type, has, to), ...o }), c = (L) => levelCost('metal_mine', L);
  const P = (o) => planSteps({ stock: R(0, 0, 0), rate: R(1000, 1000, 1000), cap: big, goals: [], ...o });
  const L30 = c(30), two = { metal: L30.metal, crystal: L30.crystal, deuterium: 0 };
  let s = P({ stock: two, goals: [g('metal_mine', 29, 31)] });
  assert.deepStrictEqual(s.map((x) => [x.L, x.ms > 0]), [[30, false], [31, true]], 'cíl po úrovních: první hned, druhá až na ni bude');
  assert.ok(Math.abs(s[1].ms - c(31).metal / 1000 * 3.6e6) < 5);
  s = P({ goals: [g('metal_mine', 29, 30)], arr: [{ ms: 6e5, res: two }] });
  assert.ok(s[0].ms === 6e5 && s[0].fly, 'zaplatí to až suroviny, které letí');
  s = P({ cap: R(1000, 1000, 1000), goals: [g('metal_mine', 29, 30), g('crystal_mine', 0, 1)] });
  assert.ok(s[0].g.type === 'crystal_mine' && Number.isFinite(s[0].ms) && s[1].ms === Infinity && s[1].cap, 'malý sklad: ostatní cíle jedou dál');
  assert.ok(P({ rate: R(0, 0, 0), goals: [g('metal_mine', 29, 33)] }).length === 1 && P({}).length === 0);
  s = P({ stock: R(5000, 5000), goals: [{ q: 2, name: 'loď', cost: R(4000, 4000) }] });
  assert.strictEqual(s[0].ms, 0);
  // Rádce: cíl z plánu má přednost, po dodání surovin se nabídne hned
  const NOW = 1e12, pl = (o) => ({ id: '1', name: 'A', t: NOW, lv: { metal_mine: 29, crystal_mine: 5, solar_plant: 40, metal_storage: 20, crystal_storage: 20, deuterium_tank: 20 }, bonus: R(1, 1, 1), bonusOk: {}, stock: R(1e9, 1e9, 1e9), rate: R(1e3, 1e3, 1e3), cap: big, energy: 1e6, busyUntil: 0, rows: {}, busyType: '', names: {}, queue: [], ...o });
  const now = (steps, o) => radceNow({ now: NOW, planets: [pl(o)], acc: { research: {} }, cargo: [], plan: { 1: steps } });
  let out = now(P({ stock: two, goals: [g('metal_mine', 29, 31)] })), it = radcePick(out.items);
  assert.ok(it.plan && it.act.type === 'metal_mine' && it.act.L === 30 && !(it.waitMin > 0) && it.queue.length === 1, 'nabídne úroveň, na kterou už suroviny jsou');
  it = radcePick(now(P({ goals: [g('metal_mine', 29, 30)], arr: [{ ms: 6e5, res: two }] })).items);
  assert.ok(it.plan && it.waitMin === 10 && !it.queue, 'suroviny letí: čeká na ně, nenabízí jinou stavbu');
  assert.ok(!radcePick(now([]).items).plan, 'splněný plán: Rádce zase radí sám');
  assert.ok(!now(P({ stock: two, goals: [g('metal_mine', 29, 30)] }), { busyUntil: NOW + 1e6 }).items[0].act, 'planeta staví a frontu neznáme: nenabízí');
  assert.strictEqual(planOffer(P({ stock: R(1e9, 1e9), goals: [g('metal_mine', 1, 15)] }), '1', 10)[0].queue[0].n, 10, 'nejvýš 10 míst fronty');
  assert.deepStrictEqual(planOffer(P({ stock: R(1e9, 1e9), goals: [{ ...g('metal_mine', 1, 2), r: true }] }), '1', 10, true), [], 'výzkum jen do volné fronty');
  console.log('OK – plán: cíle po úrovních, letící suroviny, Rádce');
}

// ---- karta Dnes: sloupce týdne ----
{
  const { weekBars } = require('../cozmo-plus.user.js');
  const inside = (b) => b.every(([top, h]) => top >= 0 && h >= 6 && top + h <= 100.1);
  const up = weekBars([10, 0, 5, 20, 0, 0, 10]);
  assert.deepStrictEqual([up[3], up[0]], [[0, 100], [50, 50]]);
  assert(inside(up));
  const mix = weekBars([30, -10, 0]); // čára je ve třech čtvrtinách, ztráta visí pod ní
  assert.deepStrictEqual([mix[0], mix[1]], [[0, 75], [75, 25]]);
  assert(inside(mix));
  for (const n of [[0, 0, 0], [-5, -1, 0], [1e15, 1, -1]]) assert(inside(weekBars(n)), JSON.stringify(weekBars(n)));
  console.log('OK – karta Dnes: sloupce týdne');
}
