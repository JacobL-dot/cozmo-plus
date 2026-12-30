# CozmoGame Plus

Doplněk (userscript) do prohlížeče pro hru [CozmoGame](https://www.cozmogame.com). Pomůcky ve stylu OGLight, které jen **čtou otevřenou stránku**.

> **⚠ Upozornění (30. 12. 2026): správa hry zrušila schválení tohoto doplňku.**
> Doplněk teď není povolený. Když ho ve hře použiješ, riskuješ zablokování účtu, a to i s verzí, která sama neotevírá stránky. Používáš ho jen na vlastní riziko.
>
> **Notice (30 Dec 2026): the game administration has withdrawn its approval of this add-on.** It is currently not permitted. Using it in the game may get your account suspended. Use it at your own risk.

## Pravidlo hry č. 7

Hra zakazuje boty, automatické posílání flotil, stahování dat na pozadí a automatické obnovování stránek. CozmoGame Plus proto:

- stránky ani data hry sám nenačítá a nic sám neodesílá (po tvém kliknutí na 👁 nebo 🗑 pošle požadavek tlačítko hry),
- sám na nic ve hře neklikne (tlačítka „Kořist“, „Sim“, „Špeh“ v tabulce špionáže jsou odkazy a tlačítka hry, klikáš ty),
- stránku nikdy sám neobnovuje ani neotevírá, ani po odeslání flotily,
- data ukládá jen v tvém prohlížeči (`localStorage`, klíče `cgplus:*`).

Mimo hru doplněk mluví jen se dvěma místy: s GitHubem (číslo nové verze) a s Discordem (jen když vložíš webhook).

## Instalace (Opera, Chrome, Edge)

1. Nainstaluj rozšíření **Tampermonkey**.
2. Na stránce rozšíření (`opera://extensions` nebo `chrome://extensions`) zapni u Tampermonkey **Povolit uživatelské skripty**. Pokud tam ten přepínač není, zapni **Režim pro vývojáře**.
3. Otevři [cozmo-plus.user.js](https://raw.githubusercontent.com/JacobL-dot/cozmo-plus/main/cozmo-plus.user.js). Tampermonkey nabídne instalaci → **Nainstalovat**.
4. Obnov hru (F5). Vedle „Pravidla“ se objeví zelený odznak **CG+ 1.67.0**.

## Instalace na telefon (Android)

1. Nainstaluj prohlížeč **Firefox** a v něm doplněk **Tampermonkey**.
2. Otevři odkaz z kroku 3 výše a dej **Nainstalovat**.
3. Otevři hru. Widgety jsou v liště dole.

Nastavení, štítky a archiv se mezi počítačem a telefonem samy nepřenášejí. Štítky a nastavení přeneseš přes Zálohovat data a Obnovit ze zálohy.

## Aktualizace

- Při každém načtení stránky se doplněk tiše podívá na GitHub. Když je nová verze, tečka u **CG+** zoranžoví a v horní liště je tlačítko **⬆ Nová verze**.
- Klik na tlačítko (nebo ⚙ → Kurz, záloha, verze → Nainstalovat) otevře instalaci v Tampermonkey.
- Tampermonkey navíc sám kontroluje nové verze (výchozí jednou denně).

## Co umí

| Kde | Co |
|---|---|
| Horní lišta | Název CozmoGame (klik = lobby), Wiki a Pravidla jako ikony, odznak CG+ (klik = Nastavení, oranžová tečka = nová verze), čas serveru česky; uprostřed ⚠ útok, ✈ přílet flotily (když ho neukazuje boční panel), 🔊 zvuk (když je vypnutý nebo letí útok), ⬆ nová verze (každé jde vypnout) |
| Seznam planet vpravo | Lišta ⚙ ⟳ 🏗 ? (nastavení, aktualizace jedním klikem), kompaktní seznam (vejde se víc planet), kov · krystal · deuterium každé planety, odpočty 🏗 stavby a 🚀 loděnice, 🔬 výzkum v záhlaví |
| Detail stavby | Do plánu, ▾ na více planet (cena podle úrovně každé planety) |
| Seznam planet → 📋 | Plán: karty budov jako ve hře. Klik přidá úroveň, − ubere (48 → 52), zelená šipka = máš na ni. Věta, co chybí, a tlačítko Poslat (předvyplněný Transport) nebo Postavit. Cíle přebírá i Rádce růstu |
| Impérium | Kdy budou sklady plné, nejlepší důl ze všech planet |
| Budovy, Výzkum, Výzkum lodí | Věta „Máš na to“ nebo co chybí a kdy to bude, pruhy surovin, doba, hotovo v, zisk a návratnost dolu, 🚚 Poslat z jiné planety, Do plánu. Podrobnosti: cena, součet „od → do“, volné, zbude, MSU, klik = kopírovat cenu |
| Loděnice, Obrana | Totéž pro zadaný počet kusů: jestli na ně máš, doba, náklad, 🚚 Poslat, Do plánu. Podrobnosti: cena × počet, max kusů |
| Galaxie | Vlastní štítky s barvou na planetu nebo na všechny planety hráče, poznámky k hráčům, seznam štítků a poznámek, velcí a drobní piráti barvou s dobou letu z nejbližší planety, klik na planetu = špionáž nebo útok (volba v Nastavení), WASD |
| Hvězdné mapy | Stránka Vlny: karta u čekající vlny, kolik čeho poslat na jistou výhru a odkud, kolik recyklátorů a kdy, zisk a jestli mapu stihneš do konce; v inventáři upozorní, když mapu otevíráš z planety bez silné flotily; widget v bočním panelu: všechny otevřené mapy, co je na řadě, recyklátory, zapomenuté trosky, pirátské sloty a dnešní limit |
| Oznámení → Špionáž | Tabulka jako OGL: kořist, trosky, flotila, obrana, lodě, kdy pirát zmizí; šipka ▸ = vlny kořisti 1–10 (MT / VT / PF, co máš a co chybí) |
| Flotila → Sběr trosek | Kolik recyklátorů je potřeba, kolik jich už letí a jestli by nedorazily před bitvou. Vyplnit doplní počet, odesíláš ty |
| Flotila → lodě | ✎ Zadat suroviny: napíšeš, kolik čeho poslat, a vybereš, čím (nákladní, recyklátory a další) s přesným počtem. Náklad se vyplní i ve druhém kroku |
| Flotila → náklad | FS bez fronty: kolik surovin potřebují čekající stavby a výzkum, tlačítko „» Max bez fronty“ (frontu čte z Budov a Výzkumu) |
| Simulátor | Jedna lišta nad útočníkem a obráncem: 🧮 Spočítat + výběr lodí (nejlepší kombinace / jeden typ) a cíle (nejmenší ztráty / nejlevnější i s palivem / nejméně poslaných lodí), vedle Simulovat, Odeslat útok a Sběr trosek; počítá z tvých výzkumů i palivo a kolik recyklátorů poslat na trosky, počet předvyplní i do Sběru trosek; podíl trosek bere podle pravidel hry (piráti po denním limitu, bonus hvězdné mapy, událost), nebo si ho zvolíš; ukáže čistý zisk (kořist + trosky − ztráty − palivo), kdy poslat recyklátory, aby dorazily po bitvě, a co mu chybí; po návratu z Flotily (stejná karta, do 2 hodin) obnoví lodě, cíl i výsledek; simuluješ ty |
| Flotila – odeslání | Odpočet další vlny: osa dopadů, tabulka vln, odstup −3 … +3 / ručně, tlačítko Odeslat šedá → oranžová → zelená „teď“, pípání (klikáš ty) |
| Každá stránka – nad surovinami | Letící útoky: dopad, odpočet, tlačítka + VLNA a ♻ RECYKLÁTORY (předvyplní formulář). Panel i Sledované útoky jdou zmenšit nebo skrýt do štítku a volba platí všude |
| Flotila – chyba | Když hra flotilu odmítne (plné sloty), hláška vyskočí přes celé okno |
| Flotila | Co už na cíl letí a kdy dopadne, kolikátá vlna bude tvoje, jestli náklad stačí, jestli pirát nezmizí dřív; varování: útok s letem nad 6 h |
| Flotila – rozvržení | ✎ Rozvržení: bloky obou kroků přesuneš myší nebo šipkami, šířka půl / celá, skrýt méně důležité bloky (jde vypnout) |
| Lišta flotil | Kolik surovin se vrací domů; Letový prostor: otevřená planeta a kolem ní všechny její lety s odpočtem, útok na tebe červeně; když nic neletí, sám se sbalí |
| Všude | Animace: záložky, okna, karty, widgety, přechody stránek. Nastavení CG+ → Lišta a panely → Pohyb a animace: Plný / Úsporný / Vypnutý |
| Všude → kurzor | Výchozí Podle akce ukáže u šipky, co klik udělá; na výběr jsou i Kometa, Stíhačka, Zaměření a obyčejný; klik udělá vlnu i do prázdna. Výběr: Nastavení CG+ → Lišta a panely → Kurzor |
| Po instalaci a aktualizaci | Jedna až dvě věty nahoře ve stránce: co doplněk umí, nebo co je nového |
| Levé menu → 📊 | Statistiky: karta s dneškem a posledním týdnem (klik na sloupec otevře ten den) a velký přehled. Tlačítko Kopírovat obrázek dá výsledek vybraného období do schránky. Zisk podle zdroje, ztráty, čistý zisk a změna proti minulému období, graf po dnech, vyrobené a zničené lodě, doly a sklady planet, co jde postavit. Období: Den / Týden / Měsíc (30 dnů) / Vše, vlastní počet dnů, kalendář (víc dnů tažením) |
| Horní lišta → 🧭 Rádce růstu | Co stavět a zkoumat, aby účet rostl nejrychleji: krok „Teď“, plán na 7 dní, planety, které stojí. Vzhled A (seznam kroků) nebo B (osa: kdy může která planeta stavět, teď až 7 dní). Planetu, kterou nechceš počítat, v okně rádce odklikneš. Výchozí vypnuto: ⚙ Nastavení → Rádce růstu |
| Klávesy | B V L O F P G I = stránky, `?` = nápověda, WASD v Galaxii |

## Odkud se berou data

- **Suroviny planet:** Impérium (všechny planety) a horní lišta (otevřená planeta). Mezi tím odhad podle produkce.
- **Odpočty:** Impérium → Fronty (všechny planety najednou) nebo Přehled planety. Dokud ani jedno neotevřeš, je tam „?“.
- **Nejlepší důl:** Budovy každé planety.
- **Lodě planet:** Impérium (všechny planety) a Flotila (otevřená planeta). **Nosnost lodí (všech typů):** Flotila.
- **Letící vlny:** lišta flotil (lodě v bublině). Vlna vezme nejvýš tolik, kolik lodě unesou; zbytek jde dalším vlnám.
- **Špionáž pro Flotilu:** Oznámení → Špionáž. **Úroveň piráta (t):** stránka Piráti. **Životnost pirátů:** Wiki → Piráti.
- **Podíl trosek:** Piráti (dnešní počet), Hvězdné mapy → Vlny (bonus mapy), Události. **Bojové lodě planet:** Impérium, Flotila a Simulátor.
- **Hvězdné mapy:** Vlny (stav map), Oznámení → Špionáž (flotila vlny), Piráti (počet slotů a denní limit).
- **Statistiky:** Oznámení → Expedice, Boj, Sběr, Asteroid (zapíše se, když stránku otevřeš; posledních 14 dnů). Spotřeba: odeslání flotily v tomto prohlížeči. Výroba dolů: ze zásob a výroby planet, které doplněk zná z horní lišty a z Impéria.
- **Vyrobené lodě a obrana:** tvoje objednávky v Loděnici a Obraně z tohoto prohlížeče, v den objednávky (posledních 91 dní). Zrušenou objednávku neodečte.
- **Rádce růstu:** Budovy každé planety (stačí jednou, kvůli cenám), Impérium (úrovně, suroviny, produkce, sklady, fronta a energie všech planet najednou, úrovně a fronta výzkumu), Výzkum (stačí jednou), Mise, Akademie a lišta flotil (náklad na cestě domů). Data sbírá jen se zapnutým rádcem. Planeta bez dat = „Otevři Budovy“, stará data = „Otevři Impérium“.
- **Ceny více úrovní:** vzorec změřený v Kalkulačce nákladů hry (12. 11. 2026).

## Nastavení a záloha

Klik na odznak **CG+**:
- zapnout / vypnout každou pomůcku,
- obchodní kurz (výchozí 3 : 2 : 1) pro MSU a návratnost,
- **Zálohovat data** (stáhne soubor JSON) a **Obnovit ze zálohy**.

## Pro vývoj

```bash
node test/calc.test.js
node test/smoke.test.js
```

Historie změn: [CHANGELOG.md](CHANGELOG.md).
