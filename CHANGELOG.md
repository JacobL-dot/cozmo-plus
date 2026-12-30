# Changelog – CozmoGame Plus

## 1.71.3 – 2026-12-30 --- AI jako dev. udělal chybu, nutná změna a předělání - automaticky spouštěl skripty, čímž ohrozil majitelův účet
- **NASTAVENO** podstatně větší restrikce kvůli automatizacím, které ve hře ani v doplňku nesmí být
- **Odebráno: automatické otevírání stránek.** Po odeslání flotily doplněk už nikam nepřechází a neotevírá sběr trosek, zprávy, simulátor ani Přehled. Další stránku otevřeš ty. U sběru trosek dál uvidíš, kolik recyklátorů je potřeba.
- **Statistiky: tlačítko Kopírovat obrázek.** Je nahoře v okně a dá do schránky obrázek vybraného období: čistý zisk, odkud přišel, ztráty, lodě a graf po dnech. V chatu ho pak jen vložíš. Tvoje jméno, planety ani souřadnice na něm nejsou. Když prohlížeč schránku nedovolí, obrázek se uloží jako soubor.
- **Oprava: Piráti dnes a procenta trosek sedí se stránkou Piráti.** Widget předem přičítal i útoky, které teprve letí, a piráta s druhou vlnou počítal dvakrát. Teď se číslo zvýší až při dopadu a každý pirát se počítá jednou za den. Pirátský král a už zničený pirát bez lodí se nepočítají, stejně jako ve hře. Po najetí myší uvidíš i stav, až dopadne všechno, co letí.
- **Přesnější počet recyklátorů a odhad trosek po denním limitu pirátů:** počítá se s pořadím, v jakém útoky dopadnou.

## 1.71.2 – 2026-12-29
- **Oprava: Statistiky přeskakovaly sběr trosek bez deuteria.** Kdo sbíral jen kov a krystal, neměl ve Statistikách ani v Historii nic. Chybějící sběry za posledních 14 dní se doplní, když znovu otevřeš Oznámení → Sběr a projdeš starší stránky.
- **Zprávy se čtou správně i s čárkami v číslech** (nastavení hry 1,234,567.5). Dřív chyběly sběry a z expedic a asteroidů se započítal jen začátek čísla.
- **Sběr, asteroidy, expedice a nájezdy se do Statistik počítají v každém jazyce hry,** nejen v češtině.

## 1.71.1 – 2026-12-29
- **Nový Plán s kartami budov.** Klikni na 📋 nad seznamem planet, vyber planetu a klikej na budovy jako ve hře. Každý klik přidá úroveň, − ji ubere a karta ukáže třeba 48 → 52. Další planetu přidáš tlačítkem + Planeta, odebereš ji křížkem. Dosavadní plán zůstane.
- **Jedna věta řekne, jak na tom jsi:** „Máš na všechno“, nebo co chybí. Vedle je tlačítko Poslat z planety, která pokryje nejvíc, nebo Postavit. Jinou planetu nebo lodě vybereš pod Jinak.
- **Zelená šipka na kartě** znamená, že na další úroveň máš. Klik na ni otevře stavbu ve hře s vyplněnou úrovní.
- **Plán je propojený s Rádcem růstu.** U planety s cíli Rádce nabízí tvoje cíle místo vlastního odhadu. Když suroviny letí, ukáže, za jak dlouho dorazí, a po přistání nabídne stavbu s vyplněnou úrovní. Rádce se zapíná v Nastavení.
- **Jednodušší detail stavby** v Budovách, Výzkumech, Loděnici i Obraně, na počítači i telefonu. Jedna věta řekne, jestli na to máš, nebo co chybí a kdy to bude. Tlačítko 🚚 Poslat otevře Transport z planety, která pokryje nejvíc.
- **Tabulka s cenou, volnými surovinami a MSU** je v detailu pod Podrobnostmi, spolu s popisem ze hry. Prohlížeč si pamatuje, jestli je máš otevřené.
- **Karta dneška v menu ukazuje i poslední týden.** Klik na sloupec otevře Statistiky toho dne.
- Časy v Rádci a v popisku karty jsou odhad: nepočítají dobu stavby ani vyšší výrobu z nových dolů.

## 1.70.0 – 2026-12-29
- **Graf vln už neproblikává.** Po změně rychlosti, ani když už útok nebo sběr letí. Stejně jsou opravené volné suroviny, panel letících útoků a poznámka u nákladu.
- **Statistiky v menu ukazují čistý zisk dneška** velkým číslem, i s výrobou dolů.
- **Letící útoky bez špionáže jsou na jednom řádku,** ať panel nezabírá půl stránky. U útoku na vlnu hvězdné mapy uvidíš místo „bez špionáže“ odhad trosek a počet recyklátorů.
- **Prázdný Letový prostor se sám sbalí,** když z planety nic neletí.
- **Převoz surovin:** loď se vybere hned na první klik. Když zpomalíš let a uvolní se místo pro deuterium, náklad se doplní. Co přepíšeš ručně, zůstane.
- **Recyklátory:** když letí déle než útok, doplněk píše „pošli hned po útoku“ a skutečný čas příletu. Dřív ukazoval čas, který už minul.
- **Počítání vln:** odvolaný útok se rychle přestane počítat, společný útok svazu je po dopadu pořád jedna vlna a údaj o tom, co dřívější vlny neunesou, už nepočítá stejné suroviny víckrát.
- **Výroba dolů ve Statistikách** se neztratí, když se posunou hodiny počítače.
- **Plné úložiště prohlížeče** už nespustí opakované pípání ani zprávy na Discord dokola.
- **Bezpečnější záloha a archiv.** Poškozený nebo podvržený soubor zálohy nezasekne Flotilu ani Statistiky a uložené zprávy nechávají jen odkazy do hry. I tak nahrávej jen vlastní soubory.
- **Oprava:** nadpisy v tabulce vln jsou nad správnými sloupci.

## 1.69.0 – 2026-12-28
- **Skryté útoky v horní liště.** Štítky Letící útoky a Sledované útoky jsou vedle sebe ve volném místě mezi ikonami a tvým jménem. Na telefonu jsou v jedné řadě nad surovinami.
- **Statistiky nahoře v menu.** Karta s dneškem je místo loga CozmoGame, nemusíš za ní dolů.
- **Úhlednější horní lišta.** Vlevo je název CozmoGame s odkazem do lobby, Wiki a Pravidla jsou jen ikony. Nejbližší přílet se ukáže, jen když ho nevidíš v bočním panelu, a tlačítko zvuku, jen když je zvuk vypnutý nebo na tebe letí útok. Tečka Discordu zmizela, stav najdeš v Nastavení.
- **Oprava:** když nic neletí, nezůstane nad surovinami prázdný proužek ani štítek „Letící útoky 0“.

## 1.68.0 – 2026-12-28
- **Statistiky v jednom velkém okně.** Vlevo co jsi získal (doly, nájezdy, sběr trosek, asteroidy, expedice), vpravo o co jsi přišel, uprostřed čistý zisk. Pod tím vyrobené a zničené lodě, doly a sklady všech planet a co můžeš hned postavit. Klik na řádek ukáže podrobnosti, šipka ▲▼ porovnává s předchozím stejně dlouhým obdobím.
- **Kalendář ve Statistikách.** Klikni na datum a vyber den, víc dnů tažením. Vedle Dne, Týdne a Měsíce napíšeš i vlastní počet dnů. Měsíc je teď posledních 30 dnů, kalendářní měsíc vybereš v kalendáři.
- **Výroba dolů po dnech** se začne počítat od této verze. Starší dny jsou odhad podle dnešní výroby.
- **Letový prostor má nový vzhled.** Uprostřed je tvoje planeta a kolem ní všechny její lety. Tlačítko „Zobrazit všech N“ popíše úplně všechny, najetí myší nebo klepnutí ukáže jeden. Útok na tebe je výrazně červený. Přitom zatěžuje prohlížeč méně než dřív.
- **Letící útoky a Sledované útoky na každé stránce,** i ve Zprávách a Oznámení. Oba panely jdou zmenšit nebo skrýt do štítku. Na telefonu začínají zmenšené.
- **Doplněk si volby pamatuje.** Co skryješ, zmenšíš nebo v Nastavení vypneš, zůstane i na jiné stránce a po zavření prohlížeče. Dvě otevřené karty si nastavení navzájem nepřepíšou.
- **Chyba přes celé okno.** Když hra flotilu odmítne, třeba kvůli plným slotům, vyskočí velká hláška a zůstane, dokud ji nezavřeš. Jde vypnout v Nastavení.
- **Oprava:** útok, který letí na tebe, už se neukazuje mezi tvými letícími útoky.
- **Oprava:** záloha dat nově obsahuje i vyrobené lodě.

## 1.67.0 – 2026-12-28
- **Kolik jsi za den vyrobil.** Statistiky mají novou část Lodě: graf po dnech (nahoru vyrobené, dolů zničené), zvlášť seznam zničených a vyrobených lodí, vyrobenou obranu a pod tím bilanci po typech. Platí pro den, týden, měsíc i vše.
- **Vlastní období ve Statistikách.** Přetáhni myší nebo prstem přes sloupce a uvidíš součet za vybrané dny.
- **Nový widget Zničené a vyrobené.** Posledních 7 dní v grafu a po kliknutí na den zvlášť zničené a vyrobené lodě. Zničené lodě se sem přesunuly z historie u Nejlepších pirátů.
- **Loděnice:** kalendář zničených lodí ukazuje i to, kolik lodí jsi ve vybraných dnech vyrobil a jaký je rozdíl.
- Počítá se, co objednáš v Loděnici a Obraně z tohoto prohlížeče od této verze, v den objednávky. Objednávka zrušená ve frontě se zatím neodečte.

## 1.66.0 – 2026-12-28
- **Zničené lodě: vidíš celkové ztráty a hned vedle, jestli jsi v plusu, nebo v minusu.** Ztratíš 1 000 lodí, objednáš 1 100 a uvidíš „−1 000 (+100)“. Dřív se lodě navíc nikam nezapsaly. Počítají se i lodě objednané ten den dřív, než jsi o nějaké přišel. Platí v Loděnici pro vybrané dny, v Historii i ve Statistikách (den, týden, měsíc, vše), kde je nově i součet všech ztracených lodí. Počítají se objednávky od této verze.
- **Doplněk méně zatěžuje počítač i telefon.** Když na stránce nic neděláš, přidává ke hře zhruba o polovinu méně práce než dřív. Stránky se na telefonu rozběhnou asi o pětinu až třetinu rychleji. Vzhled, animace i funkce zůstaly stejné.

## 1.65.0 – 2026-12-28
- **Hra se hýbe.** Záložky přejíždějí, okna, karty a řádky přijíždějí za sebou, čísla dojedou na svou hodnotu a okna se při zavření rozplynou. Ikona pod myší se pohne podle toho, co znázorňuje: raketa vzlétne, ozubené kolo se otočí. Posledních deset vteřin odpočtu tepe.
- **Widgety taky.** Nové číslo poskočí, nový řádek přijede a rozsvítí se, okénko vyroste z ikony, na kterou klikneš. Co se nezměnilo, stojí. Při útoku na tebe se widget zatřese a tepe červeně.
- **Letový prostor.** Pod lištou Pohyby flotil vidíš lety z otevřené planety: kam letí, kde právě jsou a kdy dorazí. Na Přehledu je otevřený, jinde ho otevřeš tlačítkem v liště.
- **Příchozí útok:** okraj obrazovky zčervená a s blížícím se dopadem sílí. Napadená planeta v seznamu bliká.
- **Flotila, Piráti a Přehled:** karta lodi se plní podle toho, kolik lodí vybereš, a dole vidíš, kolik unesou. Piráti mají v záhlaví malý radar a u napadených čáru letu. Obrázek ve frontě se staví podle toho, kolik je hotovo.
- **Kurzor Podle akce:** u šipky vidíš, jestli klik otevře útok, špionáž, sběr trosek, simulaci, nebo flotilu odešle. Na výběr je i Kometa, Stíhačka, Zaměření nebo obyčejný kurzor. Kliknutí má animaci všude.
- **Útok → recyklátory → zpátky do zpráv.** Když otevřeš útok ze zpráv (rovnou, nebo přes simulátor) a odešleš ho, otevře se Sběr trosek na stejný cíl s vyplněnými recyklátory. Po jejich odeslání se vrátíš do zpráv na stejné místo. U hvězdné mapy skončíš na Přehledu. Odesíláš vždy ty. Tlačítko „Zůstat ve Flotile“ návrat jednou vynechá, úplně ho vypneš v Nastavení CG+ → Flotila → Návrat po odeslání.
- **Kolik recyklátorů poslat, uvidíš přímo ve Flotile:** potřebný počet, kolik jich už letí, a varování, když by dorazily před bitvou. Když je pošleš jako první, vrátíš se do simulátoru, který si útok pamatuje.
- **Krátká zpráva po instalaci a po aktualizaci:** jedna až dvě věty, co doplněk umí nebo co je nového. Zavřeš ji tlačítkem Rozumím.
- **Nastavení CG+ → Lišta a panely:** Pohyb Plný, Úsporný nebo Vypnutý, Kurzor, Letový prostor a červený okraj zvlášť. Když máš pohyb omezený v systému, doplněk to respektuje.
- **Oprava: „volné“ suroviny zase počítají s celou frontou.** Hra změnila stránky Budovy a Výzkum, doplněk na nich čekající položky nenašel a ukazoval otazník nebo starý údaj. Stejný údaj používá Max v Budovách, Výzkumu, Loděnici a Obraně i „Max bez fronty“ ve Flotile.
- **Oprava: po příletu flotily se zásoby hned zvýší.** Dřív číslo nahoře zůstalo staré, dokud jsi stránku neobnovil.

## 1.64.0 – 2026-12-28
- **Flotila: ✎ Zadat suroviny.** Pod loděmi napíšeš, kolik kovu, krystalu a deuteria chceš poslat (jde i 500k, 20M nebo 1,5B), a vybereš, čím: malé a velké nákladní, recyklátory, Pathfinder nebo Prospektor. U každé lodi vidíš přesný počet. Když jeden typ nestačí, doplníš zbytek dalším. Náklad se vyplní i ve druhém kroku, odesíláš ty.
- **Stránka Piráti bez žebříčku 💰 Nejvýnosnější vyšpehovaní piráti.** Všechno potřebné je ve zprávách ze špionáže. S ním zmizelo i tlačítko „Vyřadit piráta“ v okně falangy, které patřilo jen k němu. Doba letu u pirátů a widget Nejlepší piráti zůstávají.
- **Oprava na telefonu: karta Nejlepší piráti s otevřenou Historií.** Nešla posunout prstem a klepnutí na den, útok nebo filtr nic neudělalo. Neviditelná plocha šipky pro další týden překrývala celou kartu. Stejná oprava platí i pro vyskočenou kartu v menším okně na počítači.
- **Spodní lišta na telefonu:** tlačítko ⋯ je vždy vidět vpravo, dřív ho nová ikona Hvězdné mapy vytlačila za okraj. Ikony jsou blíž u sebe. Widget, který se nevejde, otevřeš i z nabídky ⋯.

## 1.63.0 – 2026-12-27
- **Widget Hvězdné mapy v bočním panelu.** U každé otevřené mapy ukáže zbývající čas, zničené vlny a co je na řadě: přivolat, vyšpehovat, zaútočit, nebo za jak dlouho útok dopadne.
- **Recyklátory k vlnám.** Widget řekne, kolik jich poslat a kdy, aby dorazily až po bitvě. Klik otevře Flotilu s vyplněným cílem i počtem, odesíláš ty.
- **Zapomenuté trosky.** Dokud na ně po útoku nepošleš recyklátory, widget je připomíná. Jdou i skrýt.
- **Pirátské sloty a dnešní limit pirátů** ve stejném widgetu, i s časem, kdy se uvolní další slot.
- **Stránka Vlny: karta u čekající vlny.** Kolik čeho poslat na jistou výhru, odkud, doba letu, zisk a recyklátory. ⚔ Simulovat otevře simulátor a útok rovnou spočítá.
- **Stihneš mapu?** Karta porovná zbývající vlny a dobu letu s koncem mapy a včas varuje.
- **Než mapu otevřeš:** v inventáři upozorní, když máš silnější flotilu na jiné planetě. Vlny se objeví kolem té, ze které mapu otevíráš.

## 1.62.0 – 2026-12-27
- **💰 Žebříček pirátů na stránce Piráti.** Vyšpehované piráty seřadí podle čistého zisku za hodinu cesty, každého na jeden řádek. Po rozkliknutí ukáže, co poslat, kolik recyklátorů a odkud. ⚔ Simulovat otevře simulátor a útok rovnou spočítá, odesíláš ty.
- **Vyřazení piráta:** ✕ v řádku, nebo tlačítko přímo v okně falangy, když na něj letí někdo jiný. Na jeho místo se posune další, vrátíš ho přes „Skrytí“.
- **Simulátor: kolik recyklátorů poslat.** Počet se předvyplní i do Sběru trosek. Když jich na planetě máš málo, napíše, kolik chybí.
- **Simulátor: kdy recyklátory poslat.** Porovná dobu letu útoku a recyklátorů a řekne, kdy je poslat, aby dorazily až po bitvě. Počítá i s tím, co už na cíl letí.
- **Simulátor: čistý zisk.** Kořist + trosky − ztráty − palivo. Napíše i to, když flotila celou kořist neunese.
- **Procento trosek samo podle pravidel hry:** piráti po denním limitu, bonus hvězdné mapy, událost. Čísla si čte ze stránek Piráti, Hvězdné mapy → Vlny a Události, když je otevřeš. Můžeš zvolit i vlastní, od 20 do 100 %. Se stejným procentem počítají i Letící útoky a hlídání recyklátorů.
- **Simulátor si pamatuje rozdělanou práci.** Po návratu z Flotily obnoví lodě, cíl i výsledek (stejná karta, do 2 hodin).
- **Upozornění na chybějící údaje:** obránce bez technologií nebo výzkumu lodí a pirát, který už mohl zmizet.

## 1.61.0 – 2026-12-27
- **Simulátor: jedna lišta nad útočníkem a obráncem.** Vedle 🧮 Spočítat, výběru lodí a cíle jsou i tlačítka hry Simulovat bitvu, Odeslat útok a Sběr trosek. Výsledek je hned pod nimi. Klikáš vždy ty.
- **Srozumitelnější názvy.** Lodě: „Nejlepší kombinace lodí“, „Nejlepší jeden typ lodi“ nebo „Jen Reaper“ a další. Cíl: „Nejmenší ztráty“, „Nejlevnější i s palivem“, „Nejméně poslaných lodí“.
- **Nejlepší volba zkouší i kombinace lodí.** Dřív „Nejlepší“ porovnávala jen jednotlivé typy a celou flotilu, takže ztráty mohly vyjít zbytečně vysoké.
- **Změna výzkumů se přepočítá.** Když v simulátoru přepíšeš výzkum nebo velitele, výsledek se sám přepočítá a napíše, že jde o ručně změněné hodnoty. Dřív je 🧮 Spočítat vrátilo zpátky. Skutečné vrátí tlačítko Z planety.
- **Společný útok:** počítá se útočník, kterého máš právě otevřeného.
- **Rychlejší a přesnější výpočet.** Nejpomalejší případy trvaly přes sekundu, teď asi desetinu. Ve výsledku nezůstávají zbytečné lodě typu „1× Křižník“ a přesnost se neučí z malých bitev, kde rozhoduje náhoda.
- **Volné suroviny na notebooku a telefonu:** řádek „volné“ pod surovinami je vidět vždy a vejde se i na malou obrazovku. „?“ znamená, že doplněk na tomhle zařízení frontu ještě nezná: otevři Budovy a Výzkum.
- **Oprava stránky Piráti:** doba letu a velikost piráta fungují i po Načíst další, filtru a řazení. Drobné piráty doplněk pozná podle štítku (t).
- **Oprava:** nesmyslně vysoká úroveň výzkumu lodi (překlep nebo vadný API klíč) už nezasekne stránku.

## 1.60.0 – 2026-12-20
- **Recyklátory počítají i s tvými ztrátami.** U pirátů a základen doplněk spočítá bitvu předem a k troskám z pirátů přidá 70 % ceny lodí, které ztratíš. Platí pro Letící útoky, hlídání recyklátorů i okno před odesláním.
- Potřebuje k tomu špionáž s technologiemi pirátů a tvoje technologie. Ty si zapíše, když otevřeš Simulátor. Když něco chybí, ukáže dál nejmenší počet („aspoň“).

## 1.59.0 – 2026-12-20
- **Základny (událost Kontrola základen).** Doplněk pozná misi Základna. Let na základnu ukáže jako útok: v Letících útocích, v odpočtu vlny, v bočním widgetu a v hlídání recyklátorů.
- **Základna nemá kořist, jen trosky.** Místo nákladních lodí doplněk ukáže, kolik trosek zbude a kolik recyklátorů poslat. Počítá to ze špionáže základny.
- Flotila, která na základně stojí, má v bočním widgetu „drží do“ s časem konce. Další flotila na tvou základnu je posila, ne útok.
- **Oprava: trosky z pirátů jsou 70 %, ne 65 %.** Doplněk proto radil o 7 % méně recyklátorů, než bylo potřeba.

## 1.58.0 – 2026-12-19
- **Rádce: vynechat planetu.** V okně rádce rozklikni „Počítám všechny planety“ a klikni na planetu, kterou nechceš. Rádce ji přestane radit v okně, v horní liště i ve widgetu a nepočítá s ní ani v plánu na 7 dní. Dalším klikem ji vrátíš.
- Vynechané planety si doplněk pamatuje pro každý server zvlášť. Jsou i v záloze.

## 1.57.0 – 2026-12-19
- **Loděnice: víc dnů najednou.** V kalendáři 📅 přejeď myší se stisknutým tlačítkem přes dny, třeba přes poslední 3. Pod kalendářem se sečtou zničené lodě ze všech vybraných dnů. Klik na loď vyplní součet, Postavit klikáš ty.
- Když při tažení najedeš na ‹ nebo ›, kalendář otočí měsíc a výběr pokračuje. Z klávesnice: Shift + Enter na druhém dni (myší Shift + klik).
- Po objednávce se lodě odečtou od nejstaršího vybraného dne a výběr dnů zůstane.

## 1.56.0 – 2026-12-19
- **Rychlost:** start doplňku na stránce je zhruba 2 až 3× rychlejší (Flotila ze 112–153 ms na 37–56 ms, Budovy ze 130–231 ms na 48–98 ms). Měřeno ve hře s rádcem zapnutým.
- **Rádce počítá plán na 7 dní, až když otevřeš okno.** Dřív ho počítal při každém načtení stránky a pak každou minutu. Kapsle nahoře a boční widget teď sdílí jeden výpočet.
- **Méně práce v klidu:** lištu flotil doplněk rozebírá jen při změně. Horní kapsle, widgety a odpočet vln zapisují do stránky jen to, co se změnilo.
- **Víc karet naráz:** když jiná karta uloží nová data, boční panely se překreslí jednou, ne za každý údaj zvlášť.

## 1.55.0 – 2026-12-19
- **Rádce: celá fronta budov.** Rádce teď u každé planety řekne, co všechno zadat po sobě a na jakou úroveň, třeba „Loděnice na 16 (3 úrovně), Důl na kov 51“. Vejde se do 10 míst ve frontě a počítá jen se surovinami, které na planetě leží teď.
- **Rádce: přidat do běžící fronty.** Když planeta staví, ale ve frontě je místo a suroviny stačí, rádce poradí, co přidat. Frontu zná z Impéria a z Budov.
- **Widget Rádce: jeden klik.** Klik na řádek otevře rovnou planetu a budovu a vyplní úroveň. Ve hře už jen klikneš na Vylepšit. Planeta, na které právě jsi, je první.
- **Rádce: fronta s víc budovami.** Když doběhne první budova z fronty, rádce počítá dál a nechce hned nové načtení.

## 1.54.0 – 2026-12-19
- **Rádce: ⟳ Načíst stavy planet.** Jeden klik otevře Impérium, doplněk přečte stavy všech planet a rádce se sám znovu otevře s čerstvými daty. Tlačítko je nahoře v okně rádce a ve widgetu Rádce.
- **Rádce: doly drží rozestup 2 úrovně.** Když máš kov 38, rádce chce krystal 36 a deuterium 34. Radí vždy důl, který je nejvíc pozadu.
- **Rádce: všechny budovy.** Nově radí i Továrnu nanitů, Robotickou továrnu, Loděnici, Laboratoř, Falangu, Rušič a Skokovou bránu. Jen když jsou proti dalšímu dolu levné a planeta na ně má suroviny. Z levných vybere tu s nejvíc body. Sklad radí i tehdy, když se do něj nevejde cena dalšího dolu.
- **Rádce: „Teď“ je krok s nejvíc body** ze všech, které můžeš zadat hned.
- **Rádce: všechny fronty výzkumu.** Za každých 200 úrovní laboratoří na všech planetách máš jednu frontu navíc. Rádce teď počítá s každou z nich, poradí do volné a neporadí výzkum, který už běží. Hlavní planeta pak ukáže dva kroky: stavbu a výzkum. Okno s osou ukazuje každou frontu zvlášť.
- **Rádce: všechny výzkumy a styl hry.** Do volné fronty teď radí i ostatní výzkumy, také výzkum lodí. V okně rádce vybereš, jak hraješ: Všechno, Stavím, Útočím, Expedice. Můžeš zapnout i víc voleb najednou. Rádce podle toho dá přednost vhodným výzkumům, ostatní přijdou na řadu po nich. Drahý výzkum počká, aby nezdržel další důl. Maják mimozemšťanů neradí, protože přitahuje invaze.
- **Rádce: oprava ceny výzkumu ve frontě.** Když výzkum čekal ve frontě, rádce počítal další úroveň dvakrát dražší.

## 1.53.0 – 2026-12-19
- **Simulátor umí společný útok (ACS):** 🧮 Spočítat funguje i s více útočníky a obránci. Každý hráč má svoje technologie. Doplněk spočítá tvoji flotilu k flotilám spojenců a ukáže ztráty zvlášť.
- **Ověřeno na 101 skutečných bitvách:** vítěz i počet kol sedí, ztráty se většinou liší jen o pár kusů. Sedí i jeden společný útok Hvězdami smrti.
- **Kalendář u Postavit zničené:** v Loděnici je vlevo od tlačítka 📅. Vybereš den a vidíš lodě, které jsi ten den ztratil. Klik na loď vyplní počet. Výchozí je dnešek, ne posledních 24 hodin.
- **Samo se odečítá:** když dáš Postavit, počet se odečte od zničených lodí vybraného dne. Platí to i pro počet, který napíšeš ručně.

## 1.50.0 – 2026-12-19
- **Rozdělit přímo ze zprávy z boje:** v Oznámení → Boj má každá zpráva odkaz „Rozdělit“. Otevře Rozdělení po boji s tímto útokem, kód nekopíruješ. U útoku ACS je odkaz fialový.
- **Přidat hráče do Rozdělení po boji:** pod tabulkou hráčů je tlačítko „+ Přidat hráče“. Nový hráč má nulové ztráty a dostane podíl ze zisku. Nejdřív rovný díl, procenta můžeš přepsat. Nároky a převody se hned přepočítají.
- **Bez kopírování kódu:** v Historii (widget Nejlepší piráti) má útok ACS odkaz „Rozdělit po boji“. Stejný odkaz je ve Statistikách. Otevře stránku hry s vyplněným bojem, trosky bojujících si hra najde sama.
- **Historie a Statistiky** berou tvůj podíl podle toho, co na té stránce nastavíš (přidaný hráč, rovným dílem, odškrtnutý hráč).
- **Míň převodů:** když trosky sbíralo víc hráčů a ty někoho přidáš, doplněk najde co nejmíň převodů. Každý převod je jeden let.

## 1.49.0 – 2026-12-19
- **Společný útok (ACS) v Historii a Statistikách:** doplněk počítá jen tvoje ztráty a tvůj podíl. Dělí stejně jako „Rozdělení po boji“ ve hře: nejdřív se každému vrátí ztráty, zbytek se dělí podle hodnoty flotily.
- **Zničené lodě z ACS** jsou v seznamu Zničené lodě a v tlačítku Postavit zničené. Verze 1.48.0 je vynechala.
- **Kolik patří spojencům:** v detailu útoku uvidíš svůj podíl v % a kolik kovu, krystalu a deuteria patří spojencům. Ve Statistikách je nový řádek Spojencům (ACS).
- Počítám jen trosky, které jsi sebral ty. Když je sebral spojenec, použij Rozdělení po boji ve hře.

## 1.48.0 – 2026-12-19
- **Přesnější zisk v Historii (widget Nejlepší piráti):** zisk = kořist + sebrané trosky − moje ztráty − palivo. Trosky se přičtou k útoku, po kterém je recyklátory sebraly. Doplněk je vezme, když otevřeš Oznámení → Sběr.
- **Přesné palivo:** když pošleš flotilu ze stránky Flotila, doplněk si uloží palivo i rychlost, které jsi zvolil (třeba 80 %). Až přijde zpráva, přiřadí je k útoku nebo sběru. Starší lety a lety z jiného prohlížeče mají u paliva „odhad“ pro 100 % rychlosti.
- **Zničené lodě za den:** pod vybraným dnem vidíš, kolik lodí jsi ztratil, po typech. Klik na loď otevře Loděnici a vyplní počet.
- **Tlačítko „Postavit zničené“ v Loděnici:** u lodě, o kterou jsi v bojích za posledních 24 hodin přišel, vyplní počet ztracených kusů. Co takto objednáš, to se odečte a v seznamech se ztráta přesune do závorky: „Destruktor 0 (−788)“. Postavit klikáš vždy ty.
- **Ztracené lodě ve Statistikách:** pro den, týden, měsíc i celé období vidíš seznam lodí, o které jsi přišel, a kolik jich bylo. Ztráty jsou červeně. Počítají se i lodě zničené při útoku na tebe, třeba od mimozemšťanů. Odečtou se i v řádcích Ztráty lodí a Celkem a v denní kartě pod menu. Zničenou obranu nepočítám, hra ji po boji obnoví.
- **Společný útok (ACS):** doplněk ho pozná i v Pohybech flotil. Widget Moje flotily, karta Útoky a Letící útoky ukazují dopad a tvoje lodě. Dřív doplněk viděl jen tvůj návrat.
- **Okno „⚔ Útoky“ pod levým menu je pryč.** Letící útoky s tlačítky MT, VT, PF a ♻ ve Flotile zůstaly. Upozornění na recyklátory dostaneš jen u útoku s 📌.
- **Starší útoky:** palivo a lodě doplním, když znovu otevřeš Oznámení → Boj a zpráva tam ještě je.
- **Detail po objednávce:** v Budovách, Výzkumu, Loděnici a Obraně zůstane detail doplňku vidět i po obnovení stránky hrou.

## 1.47.0 – 2026-12-17
- **Koš smaže zprávu i z archivu:** když smažeš zprávu košem v Oznámeních, zmizí i její kopie v 📁 Archivu. Když hra smaže starou zprávu sama, kopie v archivu zůstane. Zůstane i po tlačítku hry „Smazat vše“.
- **Smazat vše v archivu:** nové červené tlačítko v 📁 Archivu. Se zapnutým filtrem nebo hledáním smaže jen zobrazené zprávy. Nejdřív se zeptá.

## 1.46.0 – 2026-12-17
- **Volné suroviny v horní liště:** pod kovem, krystalem a deuteriem vidíš, kolik zbývá bez fronty budov a výzkumu. Když suroviny na frontu nestačí, je tam červeně „chybí“. S prázdnou frontou se lišta nezmění. Vypneš to v Nastavení → Volné suroviny.
- **Detail v Budovách, Výzkumu, Loděnici a Obraně:** nové sloupce Volné (kolik smíš utratit) a Zbude (kolik zůstane po nákupu). Nahradily sloupec 🌐.
- **Max v Loděnici a Obraně:** nechá suroviny pro to, co čeká ve frontě budov a výzkumu. Chceš-li utratit všechno, napiš počet ručně.
- **Stará fronta:** když mezitím mohla začít další položka nebo frontu neznám celou, je u čísla ≈. Otevři Budovy a Výzkum a číslo se opraví.

## 1.45.0 – 2026-12-17
- **Historie ve widgetu Nejlepší piráti:** pod živými piráty vidíš zisk za každý den jako sloupec. Klik na den ukáže, kdy jsi na koho letěl a kolik jsi získal. Vlny na jednoho piráta jsou v jednom řádku, po kliknutí uvidíš kov, krystal, deuterium, ztráty, trosky a každou vlnu. Šipkami jdeš o 7 dní zpět.
- **Odkud data jsou:** doplněk si tvoje útoky uloží, když otevřeš Oznámení → Boj. Drží 90 dní, i když zprávu smažeš. Historie je i v záloze dat.

## 1.44.0 – 2026-12-17
- **Max počítá i s frontou (Budovy, Výzkum):** co na planetě čeká ve frontě, to Max odečte. Hra za to totiž vezme suroviny až při startu. Číslo Max tak říká, co si můžeš opravdu přidat. V Budovách nenabídne víc úrovní, než kolik je volných míst ve frontě.
- **Nový údaj 📋 pod cenou:** kolik položek ve frontě čeká. Po najetí myší uvidíš, kolik si vezmou surovin. Čas „suroviny za“ s nimi počítá taky.

## 1.43.0 – 2026-12-17
- **Asteroidy ve widgetu Expedice a sloty:** nový řádek Asteroidy ukazuje počet letících těžebních flotil / maximum. Maximum si doplněk vezme, když jednou otevřeš stránku Asteroidy.

## 1.42.0 – 2026-12-17
Dodělané zbylé body z kontroly.
- **Odvolaný útok:** doplněk ho označí, až ho v liště flotil uvidí dvakrát po sobě. Jedno neúplné načtení lišty už nepokazí počet vln ani kořist.
- **Obchodní kurz:** poškozený nebo příliš velký uložený kurz doplněk nevezme a použije platný.
- **Widget Nejlepší piráti:** méně práce při překreslení, když máš hodně útoků.

## 1.41.0 – 2026-12-17
Bojový simulátor: výpočet 🧮 je zkontrolovaný proti 40 skutečným bitvám ze zpráv. Vítěz i počet kol sedí ve všech, ztráty každé lodi do 1,5 % (nebo do 3 kusů).
- **Štítové kupole:** slabé lodě (stíhačky, nákladní) se přes štít stojící velké kupole na obranu nedostanou. Výpočet to teď ví. Dřív mohl doporučit stíhačky tam, kde nic nezmůžou.
- **Lepší mix:** 🧩 Nejefektivnější mix zkouší víc kombinací, i vynechat celý typ lodi. Ztráty vyjdou stejné nebo menší.
- **Přesnost se nerozhodí:** jedna divná simulace už výpočet neposune.
- **Varování:** výsledek napíše, když jde o malou bitvu (hodně dělá náhoda), když někdo používá Chytré zaměřování nebo když má obránce jednotku, kterou výpočet nezná.

## 1.40.0 – 2026-12-17
Kontrola celého doplňku: čísla, která byla stará nebo neseděla, jsou opravená.
- **Piráti po útoku:** doplněk si pamatuje útoky, které dopadly po špionáži, i když už je flotila doma. Widget i plán vln pak ukazují kořist další vlny, ne celou ze zprávy. Odvolaný útok se nepočítá.
- **Jiný pirát na stejném místě:** když pirát zmizí a přijde nový, stará zpráva už se k němu nepřiřadí. Uvidíš „už zmizel“.
- **Widget Nejlepší piráti:** v čísle jsou jen jistí piráti, nejisté píše zvlášť.
- **Fronty planet:** jestli planeta staví, bere z ikonky hry. Už neříká „stojí“ u planety, která staví, ani naopak.
- **Plán surovin:** hotové stavby a výzkumy už nepočítá do potřeby a označí je ✓. U starých dat napíše, jak jsou staré.
- **Prázdný cíl:** špionáž s nulou surovin už neschová Letící útoky ve Flotile.
- **Simulátor:** když máš u obránce něco odškrtnuté, výsledek to červeně napíše. Přesnost ukazuje až od 5 simulací.
- **Časy:** u widgetů vidíš svůj čas i čas hry.
- **Špionáž:** součet kořisti počítá každý cíl jednou, bez archivu a bez zmizelých pirátů.
- **Nejlepší doly, Domů přivezou, Expedice, štítky:** vypadly už postavené doly a cizí planety, přistálé flotily se nepočítají, maximum expedic není menší než počet letících a u štítku planety bez původního majitele je „už tam není“.
- **Záloha:** obnovení už nepřepíše čerstvá data ze hry starými.
- **Rychlost:** stránka Flotila má při čekání asi poloviční zátěž od doplňku. Ostatní stránky jsou o trochu rychlejší.

## 1.39.0 – 2026-12-17
- **Šipky u úrovně (Budovy, Výzkum):** vlevo od čísla úrovně je šipka níž, vpravo šipka výš. Cena, čas a součet se hned přepočítají. Níž než na další úroveň to nejde. Tlačítko Max zůstává vedle. Vylepšit klikáš ty.
- **Oprava widgetu Nejlepší piráti:** ukazoval i piráty, kteří už zmizeli. Teď ukáže jen ty, jejichž zprávu máš v Oznámení → Špionáž. Smazaná nebo archivovaná zpráva z widgetu zmizí (stačí mít stránku Špionáž otevřenou). Zmizí i pirát, jehož pozici uvidíš v Galaxii prázdnou.
- **Piráti podle stáří:** kdo už podle svého věku mohl zmizet, je dole a má napsáno „možná už zmizel“. Nové řazení „stáří“ dá nahoru nejčerstvější špionáž.

## 1.38.0 – 2026-12-16
- **Doplněk na telefonu:** widgety jsou v liště dole. U každé ikony vidíš živé číslo. Klepnutím na ikonu vyjede karta zdola, tahem do strany přejdeš na další widget a tahem hlavičky dolů kartu zavřeš. Při útoku ikona zčervená a ukazuje odpočet. Widgety přidáš nebo schováš tlačítkem ⋯ na konci lišty.
- **Špionáž na telefonu:** každá zpráva je karta s velkými tlačítky Kořist, Simulovat, Sondy, archiv a koš. Nahoře je pruh řazení. Nic není za okrajem.
- **Koš u zpráv (telefon i počítač):** v tabulce Špionáž je 🗑 zase vedle 📁. U ostatních zpráv z letů je koš hry červený a větší. Zprávu smaže jen tvůj klik. Rychlý dvojklik nesmaže další zprávu a nepošle druhé sondy. Archivovaná zpráva v archivu zůstane.
- **Nastavení na telefonu** je přes celou obrazovku a části mají názvy. Přepínače a tlačítka jsou větší.
- **Další drobnosti na telefonu:** záložka Archiv se vejde do řádku, ve zprávách jsou větší tlačítka a v simulátoru větší zaškrtávátka.

## 1.37.0 – 2026-12-16
- **Widgety jdou zmenšit na ikonu:** čárka v hlavičce widgetu (nebo dvojklik na hlavičku) ho zmenší. Ikona dál ukazuje živé číslo, třeba odpočet, „2 stojí“ nebo „12/12“. Když na ni najedeš myší, uvidíš náhled; klik widget vrátí. Ikony stojí hned vedle hry. Dole zmenšíš nebo rozbalíš všechny najednou.
- **Přesun bez úprav:** widget i ikonu rovnou přetáhni myší, i na druhou stranu. Menu ⋯ v hlavičce umí totéž z klávesnice a widget schová; „+ Přidat widget“ ho vrátí. Tlačítko ✎ Upravit už není potřeba.
- **Klik na řádek ukáže podrobnosti** a odkazy (třeba Útok ve Flotile, Galaxie, Budovy). Odkaz je teď až tam, ne na celém řádku.
- **Nové ovládání uvnitř:** flotily mají časovou osu a filtr (útoky, sběry, expedice), piráty seřadíš podle kořisti, doby letu nebo toho, kdy zmizí, fronty umí ukázat jen stojící planety a štítky jde sbalit. Doplněk si to pamatuje.
- **Nový útok kartu otevře:** když na tebe někdo zaútočí, zmenšený widget Útoky na mě se jednou sám otevře. Když ho pak zmenšíš, zůstane malý a červený s odpočtem.
- **Tlačítko Max u budov a výzkumu:** vedle pole Úroveň ukazuje nejvyšší úroveň, na kterou ti stačí suroviny na planetě (třeba „Max 52“). Klik ji vyplní a pod tím vidíš cenu a dobu. Vylepšit klikáš ty.
- **Malé okno:** ikona otevře jen svůj widget, ne celý panel. Widget schováš nebo přidáš tlačítkem ⋯ pod ikonami.
- **Oprava:** když jsi měl hru ve dvou kartách, jedna mohla přepsat rozvržení panelů z druhé.

## 1.36.0 – 2026-12-16
- **Doba letu na stránce Piráti:** vedle vzdálenosti je ✈ čas, za jak dlouho tam doletíš z nejbližší své planety. Počítá se podle stejné lodi jako v Galaxii; změníš ji v Nastavení → Galaxie a piráti.
- **Oprava doby letu:** systémy jsou ve hře do kruhu (ze systému 480 do 83 je to 102 systémů, ne 397). Doplněk to nevěděl a u vzdálených cílů ukazoval moc dlouhý let. Opravené je to všude, kde počítá let nebo palivo.

## 1.35.1 – 2026-12-16
- **Oprava štítků:** v systému, kde na nikoho nejde útočit, chyběla v menu štítků část „Jen planeta“. Teď tam je všude.

## 1.35.0 – 2026-12-16
- **Vlastní štítky v Galaxii:** klikni na ikonu štítku vpravo v řádku. Nahoře označíš jen tu planetu, pod tím všechny planety hráče. Jedna planeta i hráč můžou mít víc štítků, řádek se obarví podle prvního. Fungují i u pirátů. Řádky tabulky zůstanou stejně velké.
- **Piráti barvou:** velcí piráti jsou oranžoví, drobní „(t)“ modří. U každého je ✈ doba letu z tvé nejbližší planety. Počítá se podle recyklátoru; jinou loď i obě barvy vybereš v Nastavení → Galaxie a piráti.
- **Klik na planetu:** v Galaxii stačí kliknout na obrázek planety a pošleš sondy, stejně jako tlačítkem 👁. V Nastavení → Galaxie a piráti to změníš na útok (otevře Flotilu, odešleš ty) nebo vypneš.
- **Sondy jen jednou:** na stejnou planetu pustí Galaxie sondy jednou za 30 minut. Dobu změníš v Nastavení (10, 15, 30, 60 minut nebo bez omezení). Druhý klik na planetu i na 👁 se zastaví a ikona zešedne. Když hra odeslání odmítne, můžeš kliknout hned znovu.
- **🏷 Moje štítky:** nad tabulkou Galaxie přidáš, přejmenuješ, přebarvíš nebo smažeš štítek. U každého vidíš, kde všude je; klik na souřadnice tě tam přenese, ✕ štítek sundá.
- **Štítky v bočním panelu:** nový blok 🏷 Moje štítky vedle hry (i na Přehledu) ukáže označené planety podle štítku. Klik tě přenese do Galaxie. Blok přesuneš nebo schováš přes ✎ Upravit.
- **Přehlednější Nastavení:** vlevo je menu s osmi částmi, vpravo jen jedna z nich. Nahoře je hledání (třeba „pirát“ nebo „zvuk“, i bez háčků). Barvy a další volby jsou hned pod funkcí, ke které patří. Dole vidíš, jestli změna platí hned, nebo až po obnovení stránky.
- **Archiv zpráv** teď taky reaguje na „Zapnout vše“ a „Vypnout vše“.
- **Planeta změnila majitele:** štítek planety se novému majiteli neukáže.
- **Staré štítky a poznámky zůstanou:** farma, pozor a sledovat se převedou samy na všechny planety hráče. Poznámku teď píšeš ve stejném menu a uloží se sama. Štítky jsou i v záloze.

## 1.34.0 – 2026-12-16
- **Boční panely se přizpůsobí oknu:** na velkém okně jsou celé, na menším úzké a na malém zbudou ikony. Klik na ikonu otevře panel přes hru, ✕ nebo Esc ho zavře. Ikona ⚠ ukazuje odpočet do útoku.
- **Oprava panelu:** dlouhý řádek panel roztáhl a vpravo uřízl časy a počty lodí. Teď se zkrátí jen souřadnice.
- **Menší zátěž počítače:** lišta flotil se čte jednou místo mnohokrát, karty na pozadí nekreslí odpočty a blikání upozornění po chvíli přestane (červená barva zůstane). Siréna, oznámení a Discord běží na pozadí dál.
- **Aktualizace:** ⬆ Nainstalovat už nevezme starou kopii souboru z paměti prohlížeče.

## 1.33.0 – 2026-12-16
- **⚠ Útoky na mě:** nový blok v bočním panelu. U každého útoku na tvou planetu (hráč, pirát i mimozemšťané) ukazuje, za jak dlouho dopadne, přesný čas dopadu a počet lodí. Čas je tvůj i herní, protože hra má jiné hodiny. Blok je nahoře vlevo; doprava ho dáš přes ✎ Upravit.
- **🚀 Moje letící flotily:** útoky a sběry jsou zvlášť na dopad a návrat, expedice a ostatní na tam a zpět. Každá flotila se počítá jednou, podle toho, kde právě je.

## 1.32.0 – 2026-12-16
- **Sken falangy (Galaxie i Piráti):** útoky z tvých planet jsou teď tyrkysové. Jinou barvu vybereš v Nastavení → Galaxie → Sken falangy, platí hned. Útoky ostatních hráčů zůstanou červené. U spojeného útoku (svazu) se obarví jen tvoje flotily; celý řádek jen tehdy, když jsou všechny tvoje. Vypneš to tamtéž.
- **Oprava Nastavení:** když jsi Nastavení zavřel a bez obnovení stránky znovu otevřel, další změna vrátila tu předchozí. Teď zůstanou obě.

## 1.31.0 – 2026-12-13
- **Boční panely:** prázdné místo vlevo a vpravo vedle hry teď ukazuje bloky: 🧭 Rádce (které planety můžou stavět), 🚀 moje letící flotily podle mise, 🛰 expedice a volné sloty, 🏗 fronty planet (které stojí) a ☠ nejlepší piráti ze špionáže. Hra zůstane stejně široká.
- **✎ Upravit přímo v panelu:** pod panelem klikni na ✎ Upravit. Bloky přetáhneš úchytem ⠿ nebo šipkami ▲ ▶ ◀, ✕ blok schová a „+ Přidat blok“ ho vrátí. Rozvržení se uloží hned. Celé panely vypneš v Nastavení → Obecné.
- **Jen na širokém monitoru:** když vedle hry není dost místa, panel se neukáže.
- **🧭 Upozornění na návrat expedic:** když se expedice vrátí domů, doplněk ukáže dole zakulacenou kapsli, zahraje tón Gong a pošle oznámení prohlížeče. Víc expedic najednou = jedno upozornění. Zapnuté od začátku.
- **Kapsle nezmizí sama:** zůstane, dokud neklikneš na ✕ nebo stránku nenačtete znovu. Gong se opakuje každých 10 s, dokud do stránky neklikneš nebo nezmáčkneš klávesu (nejvýš 30 minut).
- **Volitelně i návrat útoků:** v Nastavení → Hlídka útoků → Návrat flotil zaškrtni „i návrat mých útoků“.
- **🔔 Povolit oznámení:** nové tlačítko tamtéž. Oznámení pak přijde i do jiné karty nebo okna.
- **Kdy to funguje:** jen s otevřenou kartou hry. Flotilu poslanou z jiné karty doplněk uvidí, až tuhle kartu načteš znovu. Na Discord návraty nejdou.

## 1.30.3 – 2026-12-13
- **Automatické obnovení stránky je pryč:** doplněk už stránku nikdy sám nenačte znovu. Z Nastavení → Hlídka útoků zmizelo „Obnovení při nečinnosti“ a z horní lišty odpočet ⟳. Pokud jsi ho měl zapnuté, vypne se samo.
- **Hlídka útoků dál funguje:** okno, zvuk, Discord a ⚠ v liště poznají útok, když stránku načteš ty.

## 1.30.2 – 2026-12-12
- **Hlídka útoků vidí invazi mimozemšťanů:** vlny mimozemšťanů letí z mateřské lodi bez souřadnic. Doplněk je dřív nebral jako útok a nic neohlásil. Teď ukáže okno, pustí zvuk, pošle Discord a v liště ukáže ⚠ Útok, stejně jako u jiného útoku. Útočník je označený 👽 mimozemšťané.
- **Oznámení prohlížeče při útoku:** když máš povolená oznámení (🔔), přijde i oznámení do jiné karty nebo okna.

## 1.30.1 – 2026-12-11
- **Archivovaná špionáž zmizí:** po kliku na 📁 zpráva zmizí z tabulky kořisti i ze seznamu zpráv hry pod ní. Hra zprávu dál má, doplněk ji jen nezobrazí.
- **Čip „📁 N v archivu“:** nahoře u filtrů. Klik ukáže archivované zprávy zpět šedě, druhý klik je zase schová.

## 1.30.0 – 2026-12-11
- **📁 Archiv špionážních zpráv:** v tabulce kořisti ve Špionáži je místo koše 🗑 tlačítko 📁. Klik zprávu uloží do archivu, druhý klik ji vyjme. Smazat zprávu jde dál košem ve zprávě hry.
- **Filtr Špionáž v archivu:** v 📁 Archivu je nový filtr „Špionáž“ s vlastními sloupci: datum, hráč a souřadnice, možná kořist, trosky, flotila a obrana. Nahoře součty: počet, možná kořist celkem, cíle bez flotily a obrany, trosky celkem. Klik na řádek ukáže celou zprávu. Řadit jde klikem na záhlaví.
- **Kopie zprávy bez tlačítek hry:** v archivu nejsou tlačítka jako Špehovat nebo Kopírovat API, protože by v kopii nefungovala. Odkazy Simulovat, Útok a Sběr trosek zůstaly.

## 1.29.0 – 2026-12-11
- **📁 Archiv bojových zpráv:** hra staré zprávy maže. U každé bojové zprávy je teď tlačítko „📁 Archivovat“. Doplněk si zprávu uloží do tvého prohlížeče a zůstane tam, i když ji hra smaže. Druhý klik ji z archivu vyjme.
- **Deník archivu:** v řádku záložek Boj, Expedice… je „📁 Archiv“. Ukáže tabulku uložených zpráv: datum, útok nebo obrana, soupeř, kořist, zničeno, moje ztráty a čistý zisk. Nahoře součty, hledání podle jména nebo souřadnic a filtr Útok / Obrana. Klik na řádek ukáže celou zprávu i s koly boje.
- **Řazení klikem na záhlaví:** v deníku archivu i v tabulce špionáže. Klik na sloupec (Kořist, Flotila, Obrana, Hráč, Souřadnice…) seřadí od největšího, další klik od nejmenšího. Šipka ▼ ▲ ukazuje směr. Tabulka špionáže si řazení pamatuje. Dřív řadila jen podle kořisti a záhlaví nešlo kliknout.
- **Archiv do souboru:** „⇩ Uložit archiv do souboru“ a „⇧ Nahrát archiv ze souboru“. Archiv je větší než běžná záloha, proto má vlastní soubor. Nahraná zpráva se před zobrazením očistí, takže cizí soubor nespustí žádný kód.
- **Doplněk hře nic neposílá:** archiv jen čte stránku a ukládá do prohlížeče. Vypnout ho jde v Nastavení → Zprávy.

## 1.28.1 – 2026-12-07
- **♻ Nabídka recyklátorů se znovu ukáže:** když útočíš na cíl, kam už dřív letěl tvůj útok nebo sběr trosek, panel útoků dál radí poslat recyklátory. Dřív ho zmátla flotila, která se ze staršího útoku ještě vracela, a nabídka zmizela.
- **Vlny pirátů počítají jen útoky po špionáži:** útok, který dopadl před špionáží, už je ve špionáži započtený. Dřív se ukázal jako vlna 1 a tvoje letící flotila byla až vlna 3. Teď je letící flotila vlna 1 a další řádky se počítají podle lodí, které opravdu letí. Když pošleš méně lodí, zbytek se přičte dalším vlnám. U starších útoků doplněk dopad spočítá z času návratu a doby letu.
- **Galaxie jsou do kruhu:** z galaxie 5 do galaxie 1 je to jeden skok. Odhad doby letu (recyklátory, palivo) teď mezi galaxiemi sedí.

## 1.28.0 – 2026-12-07
- **✎ Vlastní rozvržení Flotily:** v obou krocích Flotily (Vyberte lodě, Cíl a mise) klikni na „✎ Rozvržení“. Bloky přesuneš úchytem ⠿ myší nebo šipkami. Blok má půl nebo celou šířku, dva poloviční bloky stojí vedle sebe. Rychlost a „Odeslat flotilu“ tak dáš nahoru a nemusíš se posouvat dolů.
- **Rozvržení se ukládá hned:** platí pro všechny planety a zůstane i po F5. „Výchozí rozvržení“ vrátí podobu hry. Skrýt jde jen Nosnost, API, ACS svaz, Doba obrany a Odpočet vlny. Odeslat a ostatní důležité bloky skrýt nejdou.
- **Doplněk jen přesouvá prvky hry:** nic neklikne a nic neodešle. Blok, který hra zrovna skrývá (například rychlost před volbou mise), zůstane skrytý.
- **Letící útoky menší a výš:** buňka „Letící útoky“ stojí nad surovinami. „menší“ ji zkrátí na jeden řádek: počet a u každého cíle odpočet. „▴ skrýt“ ji schová do štítku „⚔ 3 · 4m 0s“ (počet cílů a nejbližší dopad). Klik na štítek ji vrátí.
- **Vypnutí:** ⚙ Nastavení → Vlastní rozvržení Flotily.

## 1.27.1 – 2026-12-06
- **🧭 Rádce růstu vidí přivezené suroviny:** když se flotila vrátí s kořistí (pirát, expedice), rádce náklad přičte k planetě. Planeta, která čekala na suroviny, hned ukáže, že může stavět.
- **Čerstvé suroviny z horní lišty:** když otevřeš planetu, rádce vezme její skutečné suroviny z horní lišty. Nemusíš kvůli tomu otevírat Impérium.

## 1.27.0 – 2026-12-06
- **🧭 Rádce růstu čte Impérium:** jedno otevření Impéria obnoví všechny planety najednou: úrovně budov, suroviny, produkci, sklady a stavební frontu. Planety už nemusíš proklikávat.
- **Budovy stačí otevřít jednou:** z nich rádce zná ceny. Pro nové úrovně je přepočítá sám. Ve hře ověřeno na 20 planetách: ceny, produkce a energie sedí přesně.
- **Výzkum z Impéria:** Impérium obnoví i úrovně všech výzkumů a celou frontu výzkumu. Stránku Výzkum stačí otevřít jednou, kvůli cenám a podmínkám. V Atlasu ověřeno: všech 35 výzkumů i fronta se 6 položkami sedí.
- **Jasnější pokyn:** stará data = „Otevři Impérium“. „Otevři Budovy“ uvidíš jen u planety, kterou rádce ještě nezná.
- **Oprava ceny u fronty:** když je v Budovách budova ve frontě, cena patří k úrovni za frontou. Rádce to teď bere v úvahu.

## 1.26.1 – 2026-12-06
- **🧭 Rádce růstu, kapsle u vzhledu B:** kapsle teď mluví stejně jako panel Osa. Ukazuje „▶ 6 planet může stavět“, a když nemůže stavět žádná planeta, „⏳ Další stavba za 6 min“. „⛔ … stojí“ ukáže jen tehdy, když planeta nemá co stavět ani do 7 dní.

## 1.26.0 – 2026-12-06
- **🧭 Rádce růstu, nový vzhled B „Osa“:** větší a čitelnější okno. Nahoře jedna věta, například „6 planet může stavět teď. Další za 6 min.“ Pod ní každá planeta na jednom řádku a tečka na ose teď → 15 min → 1 h → 6 h → 1 den → 3 dny → 7 dní. Zelená = stav teď, žlutá = brzy, modrá = čeká na suroviny, kroužek = staví. Klik na řádek otevře Budovy planety. Výzkum má fialový pruh.
- **Oprava misí:** když jsou všechny mise hotové, rádce už nehlásí „Otevři Úroveň velitele“.
- **Oprava nákladu flotil:** náklad zkrácený na K/M/B (např. 1,2M) se teď čte správně. U těžby rádce bere přesný výnos.

## 1.25.0 – 2026-12-06
- **🧭 Rádce růstu (nový, výchozí vypnutý):** radí, co stavět a zkoumat, aby účet rostl co nejrychleji. Zapneš ho v ⚙ Nastavení → Rádce růstu. V horní liště je pak kapsle s krokem „Teď“, například „▶ Teď: Sklad kovu 1 · Kolonie“. Klik otevře plán na 7 dní.
- **Dva vzhledy:** A = seznam kroků po dnech s křivkou bodů. B = fronty staveb a výzkumu na časové ose (24 h nebo týden), červeně čas, kdy planeta stojí, a proč.
- **Každá planeta zvlášť:** rádce hlídá planety, které nic nestaví, suroviny, které leží ve skladu, a planety se starými daty („Otevři Budovy planety X“). Počítá i náklad z flotil na cestě domů, nevyzvednuté odměny misí a novou kolonii po Astrofyzice.
- **Jen radí:** každý krok je odkaz na stránku hry. Klikáš ty (pravidlo 7). Data čte jen ze stránek, které otevřeš.
- **Oprava kořisti ve Špionáži:** vlny kořisti počítaly se starou nosností lodí (třeba po výzkumu). Nosnost se teď opraví jen nahoru a jen podle počtů lodí od hry. Bez nosnosti z Flotily nic nehádá.

## 1.24.0 – 2026-12-06
- **Simulátor: „🛡 Nejmenší ztráty + nejméně lodí“:** výpočet nejdřív najde nejmenší ztráty. Z flotil se ztrátami nejvýš o 5 % vyššími pak vybere tu s nejméně loďmi (dřív s nejmenším palivem). Proti 100 malým nákladním lodím teď radí 2 Reapery místo 10 těžkých stíhaček. Platí pro „⭐ Nejlepší“ i „🧩 Nejefektivnější mix“.
- **Simulátor si pamatuje poslední volbu** typu lodi i cíle u 🧮 Spočítat, pro každý vesmír zvlášť. Volba je i v záloze.

## 1.23.1 – 2026-12-05
- **Doba letu podle vesmíru:** doplněk zná rychlost flotily každého vesmíru (Atlas ×3, Aurora ×5 …) a sám si ji ověří ze stránky Flotila. V Atlasu radil poslat recyklátory pozdě, protože počítal let o 40 % kratší.
- **Palivo jako ve hře:** ve smíšené flotile letí rychlejší lodě pomaleji a spotřebují méně deuteria. Doplněk to teď počítá stejně jako hra, i s 1 deuteriem navíc.
- **Doba stavby v Loděnici a Obraně:** celkovou dobu bere ze hry. Levné jednotky hra staví rychleji, než je počet × čas 1 kusu.
- **Krátké časy přesně:** do 10 minut ukazuje minuty i sekundy, například „1 m 12 s“.
- **Lodě navíc:** ⚙ Nastavení → Kurz a data → „Lodě navíc“. Zadáš třeba 10 % a doplněk přidá 10 % k počtu nákladních lodí a recyklátorů, které radí poslat.

## 1.23.0 – 2026-12-03
- **Horní lišta:** uprostřed horní lišty jsou malé kapsle. ⟳ ukazuje, za kolik se stránka obnoví. Klik obnovení na této stránce pozastaví nebo spustí. ⚠ je červený odpočet do dopadu cizího útoku. ✈ je přílet nebo návrat tvé nejbližší flotily. 🔊 klikem zvuk ztlumíš nebo zapneš. 💬 Discord svítí, když je webhook nastavený.
- **Každou kapsli můžeš vypnout:** ⚙ Nastavení → Horní lišta. Změna platí hned.
- **Aktualizace z GitHubu:** doplněk je na GitHubu. Při každém načtení stránky tiše zjistí, jestli je nová verze. Nová verze = oranžová tečka u CG+ a tlačítko ⬆ v horní liště. Klik otevře instalaci v Tampermonkey. Tampermonkey nové verze hlídá i sám.
- **Hlídka útoků platí hned:** zapnutí obnovení, tón, hlasitost i webhook platí bez F5. Obnovení navíc čeká, když je otevřené okno Nastavení.

## 1.22.0 – 2026-12-03
- **Hlídka útoků (⚙ Nastavení → Hlídka útoků):** když na tvou planetu letí cizí útok, doplněk ukáže červené okno nahoře, rozbliká název záložky a pustí zvuk. Okno zůstane i po obnovení stránky, dokud ho nezavřeš ✕. Každý útok ohlásí jen jednou.
- **Zvuk:** 5 tónů (Siréna, Poplach, Pípání, Gong, Zvon) a posuvník hlasitosti. ▶ Zkusit tón přehraje.
- **Discord:** vlož adresu webhooku a doplněk pošle zprávu o útoku (cíl, útočník, čas dopadu, počet lodí). Tlačítko Test pošle zkušební zprávu. Adresa zůstane jen v tvém prohlížeči a do zálohy nejde. Zpráva nikoho neoznačí (@everyone).
- **Obnovení při nečinnosti (výchozí vypnuté):** když ve hře X minut (2–60) nic neděláš, doplněk načte stránku znovu, aby viděl nové útoky. Ne na Flotile a v Simulátoru a ne s rozepsaným textem. Pravidlo 7 obnovování zakazuje; zapni ho jen se souhlasem podpory hry.

## 1.21.0 – 2026-11-30
- **Nový výzkum Maják mimozemšťanů:** doplněk zná jeho cenu (z 29. 11.). Když je ve frontě, FS bez fronty ho započítá a nepíše „neumím spočítat“.
- **☕ Buy me a coffee:** nové žluté tlačítko v liště nad seznamem planet. Otevře stránku podpory autora v nové kartě. Je to jen odkaz, do hry se nic cizího nenačítá.

## 1.20.1 – 2026-11-23
- **Oprava FS bez fronty:** hra má u Výzkumu nově paralelní fronty (FRONTA 1, FRONTA 2…). Doplněk je nečetl a pod nákladem ukazoval staré suroviny. Teď čte obě podoby (jednu frontu i paralelní fronty) u Výzkumu i Budov.

## 1.20.0 – 2026-11-22
- **Simulátor: zaškrtávátko „✔ Jistá výhra“** (výchozí zapnuté) vedle 🧮 Spočítat. Flotila musí nepřítele zničit úplně i se smůlou v kostkách: vyhraje i s o 20 % slabší palbou. Dřív výpočet hledal výhru jen v průměru, takže hra mohla skončit remízou (316 Hvězd smrti: 40 % výher, 60 % remíz) a sběrná vlna pak narazila na přeživší lodě.

## 1.19.0 – 2026-11-22
- **Recyklátory se počítají samy, pro každý cíl zvlášť:**
  - doba letu z rychlosti recyklátoru a vzdálenosti cíle (stejně jako hra, ±1 s); ruční pole „Let recyklátorů“ zmizelo,
  - počet z trosek (špionáž + flotila piráta × 65 %) a nosnosti recyklátoru; ♻ otevře Flotilu s tímto počtem, ne se všemi.
- **Jednou na cíl:** více útoků na stejný cíl je na jednom řádku (počet vln, dopady). Recyklátory se plánují k první vlně. Když už letí nebo sbíraly, ukáže ✓ a celkový počet a znovu poslat nechce; upozornění zazní jednou na cíl.
- **Flotila → Mise:** nad „Odeslat flotilu“ je ♻ plán pro chystaný útok (počet, doba letu, kdy poslat) a přepínač „📌 Sledovat po odeslání“. Po tvém kliknutí na Odeslat se útok sám objeví na liště. U další vlny na stejný cíl napíše, že recyklátory se plánují k první.

## 1.18.0 – 2026-11-22
- **Nová lišta „Sledované útoky“ nad Pohyby flotil:**
  - 📌 v řádku útoku (vedle ACS) přidá útok na lištu, × ho odebere,
  - každý útok má vlastní řádek na společné ose času: ♻ = kdy poslat recyklátory, ⚔ = dopad, zelený úsek = kdy můžou letět, aby dorazily po bitvě, modrá čára = teď,
  - tlačítko ♻ otevře Flotilu s předvyplněným cílem, misí Sběr trosek a recyklátory – klikneš jen na Odeslat,
  - recyklátory, které už letí, ukáže fialově; když dorazí před další vlnou na stejný cíl, ukáže je u ní červeně a nabídne poslat další.
- **Nové okno „Útoky a recyklátory“ na každé stránce hry:**
  - u každého tvého útoku: cíl, čas dopadu a odpočet,
  - kdy poslat recyklátory, aby dorazily až po bitvě (dopad − doba letu + 10 s),
  - upozornění předem (výchozí 2 min): okno zežloutne, pípne a v názvu karty se objeví ♻; v čase odeslání zezelená „Pošli recyklátory TEĎ“,
  - když recyklátory už letí, ukáže ✓; když dorazí před touto vlnou (posbírají jen předchozí), upozorní a nabídne poslat další,
  - odkaz „♻ Otevřít Flotilu“ předvyplní cíl, misi Sběr trosek a recyklátory. Odesíláš ty.
  - Doba letu recyklátorů (min:s) a předstih se nastavují v okně. Výchozí místo je pod levým menu. Pozice ⇄: pod levým menu, vedle menu, vpravo u planet, nahoře, dole. Okno jde sbalit.
  - 🔔 v okně povolí oznámení prohlížeče (upozorní i v jiné kartě).

## 1.17.4 – 2026-11-22
- **Simulátor: zaškrtávátko vlevo u každé lodi** (útočník i obránce) **a u obrany obránce.** Odškrtnutou jednotku výpočet 🧮 Spočítat nepoužije. Nastavení si pamatuje, zvlášť pro útočníka a obránce. Nebojové lodě útočníka (nákladní, sondy…) výpočet nepoužívá nikdy, jejich zaškrtávátko je vypnuté.
- **Simulátor: červený křížek i pod obranou obránce** – vyčistí všechnu obranu najednou.

## 1.17.3 – 2026-11-22
- **Cíl, na který už letíš – tabulka špionáže (tlačítko ⚔) i stránka Piráti (tlačítko Útok):**
  - zelené číslo = kolik tvých útoků na cíl právě letí,
  - modré ↩N = útoky už zasáhly a vracejí se (na piráta jsi už letěl).
  - Počítá jen misi Útok (bez sběru trosek a sond). Údaj je z lišty flotil, obnovuje se každých 15 s (jen čtení stránky).

## 1.17.2 – 2026-11-22
- **Simulátor: červený křížek pod lodí** u útočníka i obránce – jedním klikem vyčistí všechny lodě nad ním (obrana obránce zůstane).

## 1.17.1 – 2026-11-22
- **Simulátor: přesnější výpočet boje.** Zkouška ve hře ukázala, že každá loď míří na náhodnou nepřátelskou **loď** (skupina dostane palbu podle počtu kusů), ne na náhodnou skupinu, jak píše Wiki. Výpočet teď sedí na všech 10 simulací ze hry: ztráty typicky ±1 % (dřív ±10–20 %).
- **🧩 Nejefektivnější mix** (nová volba ve výběru lodi): kombinace více typů lodí proti složení nepřítele. Ukáže i srovnání s nejlepší flotilou z jednoho typu. Nikdy nevyjde hůř; proti smíšenému obránci ušetří typicky 5–25 %.
- **Pathfinder** se počítá mezi bojové lodě (návrhy i výběr lodi).
- **⚡ Nejméně lodí** teď opravdu hledá nejmenší počet lodí (dřív nejlevnější flotilu).

## 1.17.0 – 2026-11-22
- **FS bez surovin fronty (Flotila → náklad):** pod nákladem upozornění, kolik surovin ještě potřebují čekající stavby a výzkum na této planetě, a tlačítko **» Max bez fronty**. Naloží jako „Max Vše“ (deuterium, krystal, kov), ale suroviny pro frontu nechá na planetě. Odesíláš ty.
  - Hra platí položku fronty až při jejím startu, proto by „Max Vše“ odvezl i suroviny pro čekající stavby.
  - Frontu doplněk přečte, když otevřeš **Budovy** (stavby planety) a **Výzkum** (výzkum podle planety, ze které byl zahájen). U upozornění je stáří údaje; když frontu nezná, napíše, kterou stránku otevřít.
  - Ceny úrovní sedí přesně na ceny hry (ověřeno u 24 výzkumů).
- Zapnout / vypnout: Nastavení → Flotila → FS bez fronty.

## 1.16.0 – 2026-11-22
- **Simulátor: 🧮 Nejlepší flotila** (dole pod loďmi útočníka, ve stylu hry):
  - **🧮 Spočítat** + výběr lodi: „⭐ Nejlepší“ nebo jeden typ (např. „Lehká stíhačka“ = kolik stíhaček stačí na výhru). Lodě se rovnou vyplní.
  - Výběr cíle: **🛡 Nejmenší ztráty** (výchozí; při skoro stejných ztrátách menší palivo), **💰 Nejlevnější výhra** (ztráty + palivo), **⚡ Nejméně lodí**.
  - Odpověď: lodě, tvoje ztráty, palivo a počet kol.
  - Výpočet běží jen v prohlížeči: síla lodí z tvých výzkumů (zbraně, štíty, pancíř, laser / iont / plazma, výzkum lodí, velitelé) – sedí přesně na hodnoty hry u všech 26 lodí a obran.
  - Výpočet boje ověřen na 8 simulacích ve hře (lodě, obrana, kupole, rychlopalba, malá bitva): vítěz sedí 8 z 8, ztráty typicky ±9 %. Učí se z každé tvé simulace; přesnost ukazuje řádek pod odpovědí.
  - **Palivo:** podle vzdálenosti od tvé planety k souřadnicím v API klíči obránce (rychlost 100 %). Když ve Flotile zvolíš lodě a cíl, doplněk z čísla hry palivo zpřesní.
- **Odstraněno:** tlačítka 25 / 50 / 75 %, Bojové a 🎯 Min. ztráty (nahrazuje je 🧮).
- Pravidlo 7: každou simulaci (dotaz na server) spouštíš ty. Doplněk jen počítá v prohlížeči a čte výsledky, které hra ukáže.
- Záloha v Nastavení nově obsahuje i naučená data simulátoru a paliva.

## 1.15.1 – 2026-11-22
- **Simulátor: méně práce na pozadí.** Doplněk hlídá stránku simulátoru jen při změně jejích částí (nový útočník), ne při každém tiknutí hodin. Funkce se nemění.

## 1.15.0 – 2026-11-22
- **Simulátor: nová tlačítka u útočníka** (řádek pod „Načíst / Z planety“, ve stylu hry; vzhled stránky se nemění):
  - **25 % / 50 % / 75 %** vyplní danou část lodí planety (jako „Z planety“, i s technologiemi).
  - **Bojové** (přepínač): nákladní lodě, PF a prospektory budou 0.
  - **🎯 Min. ztráty**: hledač nejmenších ztrát, kde útočník vyhraje aspoň v 99 % simulací. Vyplní pokus, ty klikneš „Simulovat“, doplněk přečte výsledek a vyplní další pokus. Stav je v textu tlačítka („Pokus 3 · 50 %“, „Nejlepší 64 %“), všechny pokusy v bublině tlačítka. Asi 8 pokusů.
- Pravidlo 7: každou simulaci (dotaz na server) spouštíš ty. Když lodě ve formuláři změníš ručně, hledání se zastaví.
- Zapnout / vypnout: Nastavení → Flotila → Simulátor.

## 1.14.0 – 2026-11-21
- **Animace (návrh A · klidné přechody):** pohyb jen jako odpověď na akci nebo změnu dat, 0,15–0,5 s.
  - Okna (Statistiky, Plán, Nastavení, Nápověda) a nabídky se otevřou jemným zesílením a zvětšením.
  - Okno Statistiky: sloupce dnů vyrostou a koláč se zesílí při otevření (ne při každém kliknutí).
  - Karta 📊: změněné číslo dojede z původní hodnoty na novou a buňka krátce blikne modře.
  - Přepínače, volby (Den / Týden …) a tlačítko odpočtu „Odeslat flotilu“ mění barvu plynule; výplň odpočtu jede plynule.
  - Rozbalené vlny ve špionáži a varování na Flotile se jemně objeví.
- Když máš ve Windows vypnuté animace, doplněk je vypne taky.

## 1.13.0 – 2026-11-21
- **Statistiky: těžba asteroidů.** Doplněk čte i zprávy Oznámení → Asteroid („Vytěžená ruda: Kov / Krystal / Deuterium“). V okně Statistiky je nový řádek „Těžba asteroidů“ a těžba se počítá do součtu dne, karty 📊 a sloupců měsíce.
- **Okno Statistiky je širší a větší:** šířka až 960 bodů, větší písmo tabulky, vyšší sloupce dnů, větší koláč expedic.

## 1.12.1 – 2026-11-21
- **Oprava: Statistiky nesbíraly zprávy.** Hra přepíná záložky Oznámení (Boj, Expedice, Sběr) i stránky bez nového načtení stránky, ale doplněk četl zprávy jen při načtení. Teď seznam zpráv hlídá a nové zprávy dočte po každém přepnutí. Karta 📊 v menu se hned překreslí.

## 1.12.0 – 2026-11-21
- **Odpočet další vlny (Flotila, krok Mise):** nad tlačítky „Zpět / Odeslat flotilu“ je časová osa dopadů na cíl, tabulka vln a volby odstupu. Tlačítko „Odeslat flotilu“ ukazuje odpočet: šedá „za 8 s“ → oranžová s výplní „za 3/2/1 s“ → zelená „teď“ → červená „pozdě“. Pípne 3-2-1 a „teď“.
- Druh vlny: jen MT a VT = sběrná, mise Sběr trosek = recyklátory, cokoli jiného = ničivá. Platí pro letící flotily i pro lodě vybrané ve formuláři.
- Odkud se měří odstup: ničivá od první sběrné, která už letí (výchozí −3 s); recyklátory od posledního útoku (+3 s); sběrná od poslední vlny (+3 s). Pořadí odeslání je jedno.
- Volby −3, −2, −1, Přesně, +1, +2, +3 a pole „ručně“: sekundy (−5, 7) nebo přesný čas dopadu (20:23:30). Zvolený odstup si doplněk pamatuje pro každý druh vlny (stránka se po odeslání obnoví).
- Osa se přiblíží na okolí cíle (±20 s), aby šlo trefit sekundu.
- Nastavení → Flotila: osa, tabulka, volby, odpočet v tlačítku a pípání jde vypnout každé zvlášť.
- Pravidlo 7: doplněk jen ukazuje čas a pípne. Na „Odeslat flotilu“ klikáš vždy ty.

## 1.11.1 – 2026-11-21
- **Oprava: druhá vlna se nepočítala.** Hra ukazuje u každého útoku tlačítko „ACS“ (Vytvořit svaz). Doplněk to bral jako svaz a spojil všechny útoky s dopadem do 60 s do jedné vlny. Teď je svaz jen opravdový svaz; každý útok je vlastní vlna.
- Každý útok je vlastní vlna i při dopadu 1 s po předchozím (např. ničivý útok + dva sběrné). Pravidlo „±2 s = jedna vlna“ je zrušené.
- Statistiky: zprávy expedic „nenašla nic“ se teď počítají (dřív chyběly v počtu expedic).

## 1.11.0 – 2026-11-21
- **Statistiky (jako v OGLight):** v levém menu je karta 📊 s dnešními výsledky (kov, krystal, deuterium, Temná hmota, počet zpráv, MSU). Klik otevře okno se statistikami.
- Okno: Den / Týden / Měsíc / Vše, sloupce dnů v měsíci (klik = den), koláč výsledků expedic, tabulka Expedice / Nájezdy / Sběr trosek / Spotřeba / Ztráty lodí / Celkem a lodě nalezené na expedicích s jejich hodnotou.
- Data se berou z Oznámení. Když otevřeš Expedice, Boj nebo Sběr (i další stránky), doplněk nové zprávy sám zapíše. Každou zprávu jen jednou, jen z posledních 14 dnů.
- Nájezdy = jen boje, kde útočíš ty. Obrana a cizí boje se nepočítají. Neúspěšný sběr (žádné trosky) se nepočítá.
- Spotřeba deuteria se zapíše po úspěšném odeslání flotily z tohoto prohlížeče.
- Zapnout / vypnout: Nastavení → Zprávy → Statistiky. Data jsou i v záloze.

## 1.10.0 – 2026-11-21
- **Do plánu na více planet:** vedle „➕ Do plánu“ je ▾. Otevře seznam planet se zaškrtávátky, ✓ Všechny / Žádná, cenu pro každou planetu a součet. „➕ Přidat na N“ přidá stavbu na vybrané planety.
- U budov dostane každá planeta stejný počet úrovní navíc od své úrovně (např. ve hře 23 → 24, planeta 01: 14 → 15). Cena se počítá pro každou planetu zvlášť. U lodí a obrany stejný počet kusů. Výzkum je společný pro účet, proto ▾ nemá.
- Úrovně budov všech planet doplněk čte z Impéria (a otevřené planety z Budov). Planeta bez známé úrovně je zašedlá s radou „otevři Impérium“.
- Stejnou stavbu na stejné planetě nepřidá dvakrát. Plán pojme až 200 staveb.
- **Okno Plán planety:** nahoře „Poslat vše, co chybí“ z planety, na které právě jsi; pod tím „Nebo z jiné planety“.
- **Odebrán panel „Plán staveb“ na Přehledu.** Plán je u 📋 planet a v liště nahoře.

## 1.9.0 – 2026-11-21
- **Plán planety (jako Todolist v OGLight):** u planety se stavbou v plánu je v seznamu vpravo 📋 s počtem. Barva: červená = chybí suroviny, oranžová = suroviny letí, zelená = můžeš stavět.
- Klik na 📋 otevře okno planety: stavby, cena, stav (máš dost / dorazí / chybí), součty Potřeba · Na planetě · Chybí.
- **Odkud poslat:** doplněk navrhne planety, které chybějící suroviny pokryjí. Planeta dá jen to, co nepotřebuje na svůj plán. 🚚 Poslat otevře Transport hry s předvyplněným nákladem, hra vybere VT a MT.
- **Výběr lodí MT · VT · PF:** v okně zvolíš, čím posílat. Doplněk spočítá počet lodí podle nosnosti (s výzkumy) a předvyplní ho. Když jich na planetě tolik nemáš, ukáže červeně „máš X“. Volbu si prohlížeč pamatuje.
- **Poslat vše:** vybereš planetu a jedním odkazem pošleš z ní vše, co chybí (i za cenu jejího plánu, okno na to upozorní).
- **🏗 Postavit:** u stavby, na kterou máš suroviny, otevře Budovy (Výzkum, Loděnici, Obranu) na té planetě a hra stavbu rozbliká. Funguje pro stavby přidané od 1.9.0.
- Co už na planetu letí (transport, rozmístění), doplněk čte z lišty flotil a počítá s tím.
- 📋 v liště nad planetami ukáže všechny planety s plánem.
- Vše jsou odkazy hry: transport i stavbu potvrdíš ty (pravidlo 7).

## 1.8.1 – 2026-11-21
- **Oprava:** flotily svazu ACS jsou zase jedna vlna, i když dopadají v různý čas (do 60 s od sebe). Hra je bere jako jeden boj. Jejich nosnost se sčítá.
- Samostatné útoky bez ACS jsou jedna vlna jen při dopadu ve stejnou sekundu (±2 s).

## 1.8.0 – 2026-11-21
- **Vlny počítají s nosností lodí, které už letí.** Každá letící vlna vezme nejvýš tolik, kolik její lodě unesou (i bojové lodě). Co neunese, zůstane na cíli a přičte se k dalším vlnám. Podle toho se mění počty MT / VT / PF.
- **Zprávy → vlny:** u vlny ✓ jsou její lodě a „unese X“. Když neunese všechno, oranžově „neunese X → zůstane dalším vlnám“. Dole je součet dalších 3 vln, které ještě neletí.
- **Flotila → Na cíl už letí:** nový sloupec „Unese“. Oranžový, když vlna neunese všechno (bublina ukáže kolik). U tvé flotily věta „Dřívější vlny neunesou X: to zůstane tobě“.
- **Flotila → Letící útoky:** další vlna i tlačítka + MT / VT / PF počítají s nosností letících vln.
- Doplněk si na stránce Flotila uloží nosnost všech lodí, nejen nákladních.
- **Oprava:** jedna vlna = flotily, které dopadnou ve stejnou sekundu (±2 s). Dřív spojil flotily ACS až do 60 s, ale ty bojují zvlášť.

## 1.7.0 – 2026-11-21
- **Vzhled jako ve hře:** karty, tlačítka, čipy, varování a okna mají barvy, rámečky a rohy hry. Okna Klávesové zkratky, Moje poznámky a poznámka hráče mají hlavičku s modrým nadpisem a ✕ jako okno Svaz ACS.
- **Zprávy → Špionáž:** tabulka se vejde bez posuvníku. Písmo a ikonky se zmenší nebo zvětší podle šířky okna. Dlouhé jméno hráče a čas „Pirát zmizí“ se zalomí na dva řádky.
- Po 👁 Špeh se rozsvítí 🗑 u téže zprávy a dostane fokus. Smazat musíš sám (dvě akce jedním klikem by bylo makro, pravidlo 7).
- Zpráva smazaná dole (koš hry) nebo nahoře (🗑) zmizí z obou míst.

## 1.6.0 – 2026-11-21
- **Nové Nastavení ve stylu CozmoGame:** buňky podle místa ve hře (Planety, Impérium, Stavby, Flotila, Zprávy, Galaxie, Obecné) s počtem zapnutých pomůcek, např. „Flotila 2 / 3“. Klik na buňku ukáže pomůcky s přepínači a jednou větou, co dělají.
- Předvolby jedním klikem: **✔ Vše zapnout · ◐ Jen přehledy · ○ Vše vypnout**.
- Bez tlačítka Uložit: změna se uloží hned, lišta nabídne **⟳ Obnovit stránku**.
- Kurz, záloha, obnova a zkratky jsou dole v části „Kurz a data“.

## 1.5.5 – 2026-11-21
- **Flotila → Letící útoky:** tlačítka **+ MT · + VT · + PF · ♻ Recykl.**, pod každým menším písmem počet lodí. Červeně „máš X“, když jich na planetě tolik není.
- **Zprávy → Špionáž:** klik na celý řádek rozbalí vlny (šipka už není potřeba).
- Ve vlnách je u poslaných vln **„1 ✓“** (podle lišty flotil: letící i vracející se útoky).
- Akce jsou ikonky s popiskem hry po najetí myší: 📦 Kořist · ⚔ Simulovat · 👁 Špehovat · 🗑 **Smazat zprávu** (nové, klikne na koš hry).
- **Oprava:** flotily ACS, které dopadnou spolu, jsou jedna vlna (dřív každá flotila zvlášť). Letící flotilu ukazuje lišta dvakrát (tam i zpět), teď se počítá jednou.

## 1.5.0 – 2026-11-21
- **Flotila → hlavička: buňka „Letící útoky“** ve stylu hry (pod Sloty / Expedice / Asteroidy / Piráti). Jeden řádek na cíl: ACS / Útok, čas dopadu, odpočet, počet lodí, počet vln.
- **+ VLNA:** otevře Útok na stejný cíl ze stejné planety s počtem VT pro další vlnu (ze špionáže).
- **♻ RECYKLÁTORY:** otevře Sběr trosek na stejný cíl. Počet je odhad: trosky ze zprávy + flotila piráta × 65 % (Wiki → Piráti). U hráče jen trosky ze zprávy.
- Tlačítka jen předvyplní formulář hry, odešleš sám (pravidlo 7).
- U piráta řádek ukáže i to, kdy zmizí.

## 1.4.2 – 2026-11-21
- **Flotila:** přehled „Na cíl už letí“ je teď v pravém sloupci pod „Náklad“ (Suroviny k převozu). Ukazuje mise, lodě, čas dopadu a kolik zbývá.
- Útok ve svazu má u mise označení „ACS“.

## 1.4.1 – 2026-11-21
- **Hra přidala do Impéria sekci Fronty** (náš návrh). Doplněk z ní teď bere konce stavby, loděnice, obrany a výzkumu **všech planet najednou**. Stačí otevřít Impérium (⟳), proklikávat Přehledy už není potřeba.
- 🏗 v liště nad planetami teď otevře Impérium. Číslo dál ukazuje, kolik planet má staré časy.
- **Oprava:** nová sekce posunula řádky Impéria a doplněk přestal ukládat suroviny a lodě planet a ukazovat „plný za“. Řádky teď hledá podle ikonky kovu.
- **Oprava:** hra změnila ikonku loděnice v seznamu planet (`bi-rocket-fill`), takže odpočet 🚀 zmizel. Doplněk teď pozná obě varianty.

## 1.4.0 – 2026-11-21
- **Zprávy → Špionáž: vlny kořisti.** Šipka ▸ u cíle rozbalí vlny 1–10: kořist a počet MT, VT a PF. Vlna 1 sedí na kus s tlačítkem „Kořist“ ve hře.
- Výběr planety „Posílám z“: ukáže, kolik lodí na ní máš, a červeně „chybí X“. Dole je součet vln 1–3.
- Klik na počet otevře Flotilu s cílem a loděmi (stejný odkaz jako tlačítko „Kořist“ ve hře). Odešleš sám.
- **Nový sloupec „Pirát zmizí“:** podle věku piráta ve zprávě a životnosti úrovně z Wiki → Piráti. Drobného (t) pozná doplněk ze stránky Piráti.
- **Flotila: co už na cíl letí.** Pod souřadnicemi je seznam letících flotil s časem dopadu. U útoku ukáže, kolikátá vlna bude tvoje, kolik VT potřebuješ a jestli vybrané lodě kořist unesou.
- Flotila varuje, když pirát zmizí nebo může zmizet před dopadem.
- Lodě planet doplněk čte z Impéria a Flotily, nosnost lodí z Flotily. Vše jen čte ze stránky (pravidlo 7).

## 1.3.0 – 2026-11-20
- **Odebrán limit 6 útoků za 24 h.** Pravidlo ve hře už neplatí. Zmizel sloupec „24 h“ v tabulce špionáže a červené a oranžové varování o bashingu na stránce Flotila.
- Doplněk už neukládá bojové zprávy. Stará uložená data útoků smaže při prvním spuštění.
- Zůstává varování „Let trvá nad 6 h“ u útoku.

## 1.2.0 – 2026-11-20
- **Lišta nad seznamem planet:** ⚙ Nastavení · ⟳ Impérium · 🏗 další Přehled · ? zkratky.
- **⟳** otevře Impérium a uloží suroviny všech planet. „!“ = některá data jsou starší než 1 h nebo chybí.
- **🏗** s oranžovým číslem = kolik planet má staré časy staveb. Klik otevře Přehled další z nich; po pár klicích je vše aktuální.
- Planety se starými časy mají v seznamu oranžový proužek vlevo.
- Vše jsou obyčejné odkazy hry: doplněk nic nenačítá sám (pravidlo 7).

## 1.1.0 – 2026-11-20
- **Kompaktní seznam planet:** menší ikonka a písmo, planeta zabere asi 58 px místo ~100–130 px. Vejde se 13 planet.
- V kompaktním seznamu se neukazuje „🏗 ?“ a „🏗 nic“; že se staví, ukazuje ikonka hry. Odpočty zůstávají.
- Zapnuto automaticky, vypnout jde v Nastavení („Kompaktní seznam planet“).

## 1.0.1 – 2026-11-14
- **Plán staveb i pro Loděnici a Obranu:** v detailu lodi nebo obrany je „➕ Do plánu“. Uloží počet kusů z pole hry (např. „500× Velká nákladní“) s cenou. Na Přehledu se ukáže spolu s budovami a výzkumy.

## 1.0.0 – 2026-11-12
- **Nastavení** (klik na odznak CG+): každou pomůcku jde vypnout, vlastní obchodní kurz, záloha a obnova dat do souboru.
- **Nejlepší důl:** v Impériu tabulka dolů ze všech planet podle návratnosti.
- **Seznam poznámek:** v Galaxii tlačítko „Moje poznámky“ s hledáním a mazáním.
- **Plán staveb:** „➕ Do plánu“ v detailu, plán na Přehledu s cenou a odhadem, kdy na to budeš mít.
- **Kopírovat cenu:** klik na mřížku ceny.
- **Náklad v letu:** lišta flotil ukazuje suroviny, které se vracejí domů.
- **Ochrana účtu je přísnější:** započítá i útoky, jejichž flotila se vrací, když jsi ještě neotevřel bojové zprávy. Upozorní, když jsou bojové zprávy staré nebo je nešlo přečíst. Vlastní útoky pozná podle přesného jména.
- **Opravy:** odpočty planet se řídí i živými ikonkami hry; filtr „jen bez obrany“ schová zprávy s neznámou obranou; varování na stránce Flotila se ukáže hned i u předvyplněného cíle; odolnější načítání poškozených dat.

## 0.9.0 – 2026-11-12
- Seznam planet: odpočty jako v OGL. 🏗 stavba a 🚀 loděnice u každé planety, 🔬 výzkum v záhlaví seznamu (je společný pro účet).
- Přesné konce bere z Přehledu planety. Když hra ukazuje, že něco běží, ale Přehled té planety jsi ještě neotevřel, je tam „?“.
- Po konci odpočtu se ukáže zelené „hotovo“. „🏗 nic“ = stavba neběží.

## 0.8.0 – 2026-11-12
- Galaxie: klávesy WASD jako v OGL. A/D = předchozí/další systém, W/S = další/předchozí galaxie. Používá stejné funkce jako šipky hry.
- Nápověda „?“ ukazuje i WASD.

## 0.7.0 – 2026-11-12
- Ochrana účtu (pravidlo č. 3): doplněk si pamatuje tvoje útoky z Oznámení → Boj a útoky na cestě z lišty flotil.
- Flotila: při misi Útok červený rámeček, když má cíl 6 a víc útoků za 24 h (s časem, kdy je další útok v pořádku), a oranžový, když tento útok bude 6. a poslední.
- Flotila: oranžový rámeček, když útok letí déle než 6 h.
- Tabulka špionáže: nový sloupec „24 h“ (např. 11/6 červeně).
- Jen upozorňuje, nic neblokuje a nic neodesílá.

## 0.6.0 – 2026-11-12
- Seznam planet vpravo: pod každou planetou kov · krystal · deuterium. Plný sklad červeně.
- Data z Impéria (všechny planety) a z horní lišty (otevřená planeta). Mezi tím odhad podle produkce, sklad nepřeteče. Přepočet každou minutu.
- Bublina: přesná čísla, velikost skladu, kdy bude plný a stáří dat.

## 0.5.0 – 2026-11-12
- Výzkum a Výzkum lodí: stejný detail jako u budov (cena úrovně, součet „od → do“ podle pole Úroveň, rozdíl, MSU, doba, hotovo v).
- Ceny výzkumů změřené v Kalkulačce nákladů: ×2 za úroveň, Expediční technologie ×2,25.
- Loděnice a Obrana: cena 1 kusu | × počet | rozdíl. Počet bere z pole hry i z tlačítka Max. Dole doba, max kusů, náklad (u lodí) a kdy budou suroviny.
- Doba pod 1 minutu se ukazuje v sekundách.

## 0.4.0 – 2026-11-12
- Oznámení → Špionáž: tabulka jako v OGL nad seznamem hry. Kořist (suroviny × míra kořisti), trosky, flotila, obrana, počet velkých nákladních lodí.
- Řazení od největší kořisti, nejlepší řádek zeleně, součet kořisti nahoře.
- Filtry „jen bez obrany“ a „skrýt starší než 1 h“ si pamatuje prohlížeč.
- Akce Kořist / Sim / Špeh jsou tlačítka a odkazy hry; klik na řádek otevře celou zprávu.

## 0.3.0 – 2026-11-12
- Horní lišta: zelený odznak „CG+ 0.3.0“ = doplněk běží. Klik otevře klávesové zkratky.
- Čas serveru v českém tvaru „12. 11. 2026 19:09:22“. Bublina ukazuje i čas tvého počítače.

## 0.2.0 – 2026-11-12
- Budovy: detail ve stylu OGL. Mřížka cena další úrovně | součet „od → do“ | rozdíl proti zásobě, řádky kov / krystal / deuterium / MSU.
- Součet „od → do“ se řídí polem Úroveň ve hře. Vzorec cen je změřený v Kalkulačce nákladů (shoda na jednotku).
- Spodní řádek: doba stavby (u více úrovní odhad), energie, hotovo v (čas hry), kdy budou suroviny.
- Zisk dolu nově s bonusy planety (+116 076 kovu/h místo 67 490), návratnost podle toho.

## 0.1.0 – 2026-11-12
- Impérium: nové řádky „Kov / Krystal / Deuterium plný za“ pro každou planetu.
- Budovy: v detailu dolu zisk za hodinu (bez bonusů) a návratnost (kurz 3:2:1); u každé budovy co chybí a kdy to bude.
- Galaxie: poznámka a štítek (farma / pozor / sledovat) u každého hráče, uloženo jen v prohlížeči.
- Zkratky: B, V, L, O, F, P, G, I pro stránky, `?` nápověda. Q/E a šipky zůstávají hře.
- Doplněk jen čte otevřenou stránku. Nic neodesílá, nestahuje ani neobnovuje (pravidlo hry č. 7).
