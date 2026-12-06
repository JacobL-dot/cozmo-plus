// Spuštění: node test/calc.test.js
const assert = require('assert');
const { parseNum, fillHours, fmtDur, roiDays, waitFor } = require('../cozmo-plus.user.js');

// parseNum: české tečky jako oddělovač tisíců
assert.strictEqual(parseNum(' 38.587.723 '), 38587723);
assert.strictEqual(parseNum('0'), 0);
assert.ok(Number.isNaN(parseNum('—')));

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
const ex1 = parseExpedition('Expedice našla lodě na [8:252:16]', 'Vaše expediční flotila objevila opuštěné lodě plující vesmírem na [8:252:16]!\nNalezené lodě: Malá nákladní: 16.196 Velká nákladní: 5.398 Špionážní sonda: 53.989\nCelková hodnota flotily: 381.909.000\nFlotila je na cestě zpět na 00 [8:449:10].');
assert.strictEqual(ex1.o, 'ships');
assert.deepStrictEqual(ex1.ships, { 'Malá nákladní': 16196, 'Velká nákladní': 5398, 'Špionážní sonda': 53989 });
assert.strictEqual(ex1.sv, 381909000);
assert.strictEqual(ex1.metal, 0);
const ex2 = parseExpedition('Expedice našla suroviny na [8:252:16]', 'Vaše expediční flotila objevila bohaté pole asteroidů na [8:252:16]!\nNalezené suroviny: Kov: 519.231.825\nFlotila je na cestě zpět na 00 [8:449:10].');
assert.strictEqual(ex2.o, 'res');
assert.strictEqual(ex2.metal, 519231825);
assert.strictEqual(parseExpedition('Expedice našla Temnou hmotu na [8:252:16]', 'Nalezená Temná hmota: 1.811 Flotila je na cestě zpět').dm, 1811);
assert.strictEqual(parseExpedition('Expediční zpráva z [2:77:16]', 'prozkoumala neznámé oblasti na [2:77:16], ale nenašla nic hodnotného.').o, 'nothing');
assert.strictEqual(parseExpedition('Mimozemské znalosti objeveny', 'Iontová technologie: Úroveň 10 → Úroveň 11').o, 'tech');
assert.strictEqual(parseExpedition('Expedice narazila na piráty', 'boj').o, 'other');
assert.deepStrictEqual(parseHarvest('RECYKLÁTORY 10.000 KAPACITA 450.800.000 SESBÍRÁNO:\n 354.632.850 248.292.850 106.106.000 234.000 ZBÝVAJÍCÍ TROSKY: 0'), { metal: 248292850, crystal: 106106000, deuterium: 234000 });
assert.strictEqual(parseHarvest('nic'), null);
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

// Výpočet boje (1.16.0): vlastnosti jednotek podle vzorců z Wiki, ověřeno proti „Vylepšeno“ v detailu lodi 22. 11. 2026
{
  const { cgResearch, cgStats, cgBattle, cgBest } = require('../cozmo-plus.user.js');
  // výzkum lodi: bloky po 5 úrovních
  assert.strictEqual(+cgResearch(10).toFixed(4), 0.075);
  assert.strictEqual(+cgResearch(11).toFixed(4), 0.09);
  assert.strictEqual(+cgResearch(21).toFixed(4), 0.275);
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
  // samoučení: z „her“ vytvořených s k = 9 najde k blízko 9; bez záznamů výchozí 14
  const { cgFitK } = require('../cozmo-plus.user.js');
  assert.strictEqual(cgFitK([]).k, 10);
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
  const fit = cgFitK([mkRec({ battleship: 3000 }, { light_fighter: 200000, rocket_launcher: 5000 }), mkRec({ cruiser: 20000 }, { heavy_fighter: 30000, heavy_laser: 2000 })]);
  assert.ok(Math.abs(fit.k - 9) <= 1, 'k ' + fit.k);
  assert.strictEqual(fit.n, 2);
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
  const { queueNeed, fsCargo } = require('../cozmo-plus.user.js');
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
  assert.deepStrictEqual(parseAsteroid('Tvoje těžba na asteroidu na [8:451:16] skončila.Vytěžená ruda: Kov: 730.647.732 Flotila je na cestě zpět na 00 [8:449:10]. 730.647.732'),
    { metal: 730647732, crystal: 0, deuterium: 0 });
  assert.deepStrictEqual(parseAsteroid('Tvoje těžba na asteroidu na [8:434:16] skončila.\nVytěžená ruda: Krystal: 498.835.940'), { metal: 0, crystal: 498835940, deuterium: 0 });
  assert.strictEqual(parseAsteroid('Flotila je na cestě zpět.'), null);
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
  // debrisRec: pirát = trosky ze zprávy + flotila × 65 %; hráč = jen trosky ze zprávy; bez nosnosti nic
  assert.deepStrictEqual(debrisRec({ deb: 100000, pir: true, fleet: 3000000 }, { recycler: 48392 }), { debris: 2050000, n: 43 });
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
  const DEF = { refresh: false, idleMin: 5, sound: true, tone: 'siren', vol: 60, hook: '' };
  assert.deepStrictEqual(watchCfg({}), DEF, 'výchozí: obnovování vypnuté');
  assert.deepStrictEqual(watchCfg(null), DEF);
  assert.deepStrictEqual(watchCfg({ refresh: 'ano', idleMin: 1, sound: false, tone: '__proto__', vol: 150, hook: 'https://evil.example/api/webhooks/1/x' }), { ...DEF, sound: false });
  assert.strictEqual(watchCfg({ idleMin: 61 }).idleMin, 5);
  assert.strictEqual(watchCfg({ idleMin: '12' }).idleMin, 12);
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
  assert.deepStrictEqual(watchCfg({ refresh: true, idleMin: 2, hook: H }), { ...DEF, refresh: true, idleMin: 2, hook: H });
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
const { refreshHold, ownNext } = require('../cozmo-plus.user.js');
{
  const on = watchCfg({ refresh: true });
  assert.strictEqual(refreshHold(watchCfg({}), 'overview', false, ''), 'vypnuto', 'výchozí obnovení je vypnuté');
  assert.strictEqual(refreshHold(on, 'fleet', false, ''), 'ne na Flotile');
  assert.strictEqual(refreshHold(on, 'fleet/dispatch', false, ''), 'ne na Flotile');
  assert.strictEqual(refreshHold(on, 'combat-simulator', false, ''), 'ne v Simulátoru');
  assert.strictEqual(refreshHold(on, 'overview', true, ''), 'pozastaveno');
  assert.strictEqual(refreshHold(on, 'overview', false, 'čeká · píšeš'), 'čeká · píšeš');
  assert.strictEqual(refreshHold(on, 'overview', false, ''), '', 'bez důvodu odpočet běží');
  assert.strictEqual(refreshHold(on, 'galaxy', false, ''), '');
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

console.log('OK – všechny testy výpočtů prošly');
