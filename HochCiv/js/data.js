// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* Version der App. Sie steht im Hauptmenü und muss zur VERSION in sw.js passen –
   ein Test bindet beide aneinander, damit sie nicht auseinanderlaufen. */
const APP_VERSION = 'v116';

/* Hochzeivilization – Spieldaten
   Alle Werte aus den Originalregeln (Regelheft + Technologiebogen).
   Erratum berücksichtigt: "Kernphysik" und "Raumfahrt" existieren nicht. */

const AGES = ['Antike', 'Mittelalter', 'Industrialisierung', 'Moderne'];
const FIELDS = ['Forschung', 'Produktion', 'Militär', 'Spezial'];

// Zeitalter anhand der Kosten (Reihe im Bogen)
function ageOfCost(c) { return c <= 5 ? 0 : c <= 10 ? 1 : c <= 15 ? 2 : 3; }

// Geländeerträge: [Wissenschaft, Nahrung, Münzen]
const TERRAIN = {
  G: { key: 'G', name: 'Grasland', yield: [0, 1, 0], land: true, color: '#adba7c' },
  W: { key: 'W', name: 'Wald', yield: [0, 0, 1], land: true, color: '#708a58' },
  B: { key: 'B', name: 'Gebirge', yield: [1, 0, 1], land: true, color: '#aa967e' },
  /* Seit v99 (Anweisung des Autors: Flüsse und Inseln deutlicher, Flüsse klar anders als Meer):
     ein Flussfeld ist grünes Flusstal mit einem blauen Wasserlauf darauf (drawMap), bis v98 war
     es ein blaues Feld wie das Meer, nur dunkler. Eine Insel ist ein Eiland im Wasser: das Feld
     trägt die Meerfarbe, darauf ein Sandstrand mit Grün – `color` ist die Farbe des Strands. */
  F: { key: 'F', name: 'Fluss', yield: [0, 1, 1], land: true, color: '#a3c482' },
  M: { key: 'M', name: 'Meer', yield: [0, 0, 1], land: false, color: '#96bac6' },
  I: { key: 'I', name: 'Insel', yield: [1, 1, 1], land: true, color: '#e2d199' },
  // Vulkan: entsteht nur durch das Ereignis "Vulkanausbruch" – unpassierbar, kein Ertrag.
  V: { key: 'V', name: 'Vulkan', yield: [0, 0, 0], land: true, color: '#6b5a4c', block: true },
  /* Kein Feld: liegt außerhalb der Karte. Plättchenkarten sind nicht rechteckig – was
     nicht zur Form gehört, ist X. Wird nicht gezeichnet, ist unpassierbar, bringt nichts
     und taucht in keiner Ertragsübersicht auf. `off` unterscheidet es vom Vulkan, der
     ein echtes (nur wertloses) Feld ist. */
  X: { key: 'X', name: 'Kein Feld', yield: [0, 0, 0], land: false, color: '#cdc4a4', block: true, off: true },
};
const isOff = t => !!(t && TERRAIN[t] && TERRAIN[t].off);
/* Ertrag JE BEVÖLKERUNGSPUNKT einer Stadt: +1 Wissenschaft, -1 Nahrung, +1 Münze.
   Die Effekttexte der Technologien, die hier zuschlagen (Schrift, Universitätswesen,
   Fließband, Robotik), sagen deshalb „Je Bevölkerung" und nicht „Stadt": eine Stadt mit
   Bevölkerung 5 bekommt durch Schrift +5 Wissenschaft, nicht +1. */
const CITY_YIELD = [1, -1, 1];

/* ---------------------------------------------------------------- Technologien */
// f = Feld, c = Kosten, e = Effekttext, k = Effekt-Schlüssel für die Engine
/* `voll` (v96, Anweisung des Autors): der ganze Wirkungstext für den Regelbogen („Regeln &
   Technologien"), wo er länger ist als der Text der Kachel. Auf den Kacheln des Bogens (und in
   den Knöpfen, die eine Technologie anbieten) steht `e` ohne die Hinweise, was die Bürokratie
   mitverdoppelt – im Regelbogen steht es (techEffectFull). Englisch an dritter Stelle in
   DATA_EN.tech. */
/* Grundkosten (c) sind seit v82 die des früheren „alternativen Techtrees" (v70/v74,
   Anweisung des Autors): Mathematik 1, Astronomie 2, Philosophie 3, Schrift 4 ·
   Bewässerung 1, Landwirtschaft 5 · Chemie 11, Biologie 12, Wissenschaftliche Methode 15.
   Seit v84 (Anweisung des Autors) außerdem Stadtmauern 2, Eisenverarbeitung 4,
   Belagerungsmaschinen 5 (vorher 5, 2, 4). Seit v105 (Anweisung des Autors) getauscht bzw.
   gedreht, jeweils im selben Zeitalter: Theologie 8 und Bürokratie 10 (vorher 10, 8),
   Militärgericht 11 und Nationalismus 13 (13, 11), Stahl 7 und Burgenbau 8 (8, 7), Kunstdünger
   11, Dampfmaschine 13, Eisenbahn 14 (14, 11, 13). Seit v108 (Anweisung des Autors) wieder
   Eisenverarbeitung 2, Belagerungsmaschinen 4, Stadtmauern 5 – die Werte bis v83.
   Die alten Werte behält der alte Techtree (OLD_TECH_COSTS). Die Reihenfolge dieser
   Liste ist bewusst die alte geblieben – die Leiter im Bogen kommt aus techsIn (nach
   Kosten sortiert), und wo Code die Liste der Reihe nach durchgeht, bleibt so alles,
   wie es war. */
const TECHS = [
  // Forschung
  { k: 'schrift', n: 'Schrift', f: 0, c: 4, e: 'Bevölkerung bringt je 2 Wissenschaft' },
  { k: 'mathematik', n: 'Mathematik', f: 0, c: 1, e: 'Wald bringt 1 Wissenschaft' },
  { k: 'astronomie', n: 'Astronomie', f: 0, c: 2, e: 'Meer bringt 1 Wissenschaft' },
  { k: 'philosophie', n: 'Philosophie', f: 0, c: 3, e: '+1/6 Chance auf Techverfügbarkeit' },
  { k: 'papier', n: 'Papier', f: 0, c: 6, e: 'Grasland bringt 1 Wissenschaft' },
  { k: 'alchemie', n: 'Alchemie', f: 0, c: 8, e: '1:1 Wissenschaft → Münzen' },
  { k: 'buchdruck', n: 'Buchdruck', f: 0, c: 9, e: 'Fluss bringt 1 Wissenschaft' },
  { k: 'universitaet', n: 'Universitätswesen', f: 0, c: 10, e: 'Bevölkerung bringt je 3 Wissenschaft' },
  { k: 'wiss_methode', n: 'Wissenschaftliche Methode', f: 0, c: 15, e: 'Techkosten −2/−3/−4/−5/−10 (je Zeitalter)' },
  { k: 'chemie', n: 'Chemie', f: 0, c: 11, e: 'Gebirge bringt 2 Wissenschaft' },
  { k: 'elektrizitaet', n: 'Elektrizität', f: 0, c: 13, e: 'Wald bringt 2 Wissenschaft' },
  { k: 'biologie', n: 'Biologie', f: 0, c: 12, e: 'Grasland bringt 2 Wissenschaft' },
  { k: 'computertechnik', n: 'Computertechnik', f: 0, c: 17, e: '1:1 Münzen → Wissenschaft' },
  { k: 'gentechnik', n: 'Gentechnik', f: 0, c: 18, e: 'Je vier Wissenschaft eine Nahrung; füttert auch 1:1' },
  { k: 'raumfahrt', n: 'Raumfahrt', f: 0, c: 19, wo: true, e: 'Bei jedem Wunderbau eine Technologie gratis' },
  { k: 'ki', n: 'Künstliche Intelligenz', f: 0, c: 20, e: 'Wald bringt 3 Wissenschaft' },
  // Produktion
  { k: 'landwirtschaft', n: 'Landwirtschaft', f: 1, c: 5, e: 'Grasland bringt 2 Nahrung' },
  { k: 'fischerei', n: 'Fischerei', f: 1, c: 2, e: 'Meer bringt 1 Nahrung' },
  { k: 'rad', n: 'Rad', f: 1, c: 3, e: 'Straßen' },
  { k: 'keramik', n: 'Keramik', f: 1, c: 4, e: '1× zusätzliches Wachstum pro Stadt' },
  { k: 'bewaesserung', n: 'Bewässerung', f: 1, c: 1, e: 'Gebirge bringt 1 Nahrung' },
  { k: 'segeln', n: 'Segeln', f: 1, c: 7, e: 'Meer bringt 2 Nahrung' },
  { k: 'muehlentechnik', n: 'Mühlentechnik', f: 1, c: 8, e: 'Fluss bringt 2 Münzen' },
  { k: 'baukraene', n: 'Baukräne', f: 1, c: 9, wo: true, e: 'Weltwunder kosten 2/4/6/8/… weniger' },
  { k: 'gilden', n: 'Gilden', f: 1, c: 10, e: '1:1 Münzen → Nahrung' },
  // Dampfmaschine und Verbundwerkstoffe tauschen seit v115 (Anweisung des Autors) ihre Wirkung
  { k: 'dampfmaschine', n: 'Dampfmaschine', f: 1, c: 13, e: '1× zusätzliches, kostenloses Wachstum pro Stadt' },
  { k: 'eisenbahn', n: 'Eisenbahn', f: 1, c: 14, e: 'Eisenbahn' },
  { k: 'kunstduenger', n: 'Kunstdünger', f: 1, c: 11, e: 'Wald bringt 1 Nahrung' },
  { k: 'fliessband', n: 'Fließband', f: 1, c: 15, e: 'Bevölkerung bringt je 2 Münzen' },
  { k: 'verbundwerkstoffe', n: 'Verbundwerkstoffe', f: 1, c: 16, e: 'Keine Münzkosten für Bevölkerungswachstum; 1× zusätzliches Wachstum pro Stadt' },
  { k: 'gruene_revolution', n: 'Grüne Revolution', f: 1, c: 17, e: 'Grasland bringt 2 Nahrung, 1 Münze' },
  { k: 'containerlogistik', n: 'Containerlogistik', f: 1, c: 18, e: 'Meer bringt 2 Nahrung, 2 Münzen' },
  { k: 'robotik', n: 'Robotik', f: 1, c: 19, e: 'Bevölkerung bringt je 3 Münzen' },
  // Militär
  { k: 'taktik', n: 'Taktik', f: 2, c: 1, e: 'Flankieren von zwei beliebigen Positionen' },
  { k: 'eisenverarbeitung', n: 'Eisenverarbeitung', f: 2, c: 2, machtVerlust: 3, e: 'Machtverlust = 1/3' },
  { k: 'belagerung', n: 'Belagerungsmaschinen', f: 2, c: 4, e: '+3 Angriff gegen Städte' },
  { k: 'stadtmauern', n: 'Stadtmauern', f: 2, c: 5, e: 'Städte haben +5 Verteidigung' },
  { k: 'burgenbau', n: 'Burgenbau', f: 2, c: 8, e: 'Städte enthalten unbewegliche Armee' },
  { k: 'stahl', n: 'Stahl', f: 2, c: 7, machtPreis: 4, e: '4 Münzen = 1 Macht' },
  { k: 'militaerlogistik', n: 'Militärlogistik', f: 2, c: 6, wo: true, e: '+1 Bewegungsweite je eigenem Weltwunder' },
  { k: 'schiesspulver', n: 'Schießpulver', f: 2, c: 10, e: 'Kontrollzone' },
  { k: 'gewehre', n: 'Gewehre', f: 2, c: 11, machtVerlust: 4, e: 'Machtverlust = 1/4' },
  { k: 'panzerschiff', n: 'Panzerschiff', f: 2, c: 13, bewegung: 6, e: 'Bewegung = 6, Bewegung auf und über Meer' },
  { k: 'dynamit', n: 'Dynamit', f: 2, c: 14, e: 'Armeen haben doppelten Angriff gegen Städte' },
  { k: 'maschinengewehr', n: 'Maschinengewehr', f: 2, c: 15, e: 'Städte: +3 Verteidigung je Bevölkerung' },
  { k: 'panzer', n: 'Panzer', f: 2, c: 16, machtPreis: 3, e: '3 Münzen = 1 Macht' },
  { k: 'luftwaffe', n: 'Luftwaffe', f: 2, c: 17, bewegung: 9, e: 'Bewegung = 9, Hindernisse ignorieren' },
  { k: 'raketentechnik', n: 'Raketentechnik', f: 2, c: 19, e: 'Armeen haben einen Ring mehr Reichweite' },
  { k: 'atomwaffen', n: 'Atomwaffen', f: 2, c: 20, e: '1x pro Runde ein Feld mit Umland wählen, alle Armeen zerstören' },
  // Spezial
  { k: 'navigation', n: 'Navigation', f: 3, c: 1, e: 'Bewegung über Meer' },
  { k: 'demokratie', n: 'Demokratie', f: 3, c: 3, armeeKosten: 4, e: 'Armeekosten 4 statt 5 × Anzahl' },
  { k: 'wallfahrt', n: 'Wallfahrt', f: 3, c: 4, wo: true, e: 'Je eigenem Weltwunder +3 auf alle Erträge' },
  { k: 'sklaverei', n: 'Sklaverei', f: 3, c: 5, e: 'Stadtbevölkerung opfern → 5 Münzen · wird in der Moderne obsolet' },
  { k: 'rittertum', n: 'Rittertum', f: 3, c: 6, eroberungsVerlust: 1, e: '1 Bevölkerungsverlust beim Erobern' },
  { k: 'kundschafterei', n: 'Kundschafterei', f: 3, c: 7, e: '1 Tech/Runde kopieren (2× Kosten in Münzen)' },
  { k: 'buerokratie', n: 'Bürokratie', f: 3, c: 10, e: 'Hauptstadt produziert doppelt',
    voll: 'Hauptstadt produziert doppelt, dazu Handelsrouten, Ökologie, Gentechnik und beanspruchte Felder' },
  { k: 'kartografie', n: 'Kartografie', f: 3, c: 9, e: 'Keine Distanzkosten beim Gründen' },
  { k: 'theologie', n: 'Theologie', f: 3, c: 8, e: '>1/2 der Bevölkerung zum Sieg' },
  { k: 'nationalismus', n: 'Nationalismus', f: 3, c: 13, armeeKosten: 2, e: 'Armeekosten 2 statt 5 × Anzahl' },
  { k: 'spionage', n: 'Spionage', f: 3, c: 12, e: '1 Tech/Runde kopieren (1× Kosten in Münzen)' },
  { k: 'militaergericht', n: 'Militärgericht', f: 3, c: 11, eroberungsVerlust: 0, e: 'Kein Bevölkerungsverlust beim Erobern' },
  { k: 'kolonialismus', n: 'Kolonialismus', f: 3, c: 14, e: '3× pro Runde: ein herrenloses Feld beanspruchen; dort auch ohne Weg gründen',
    voll: '3× pro Runde: ein herrenloses Feld beanspruchen; dort auch ohne Weg gründen. Beanspruchte Felder zählen zur Hauptstadt (mit Bürokratie doppelt)' },
  { k: 'massenmedien', n: 'Massenmedien', f: 3, c: 16, e: 'Eine Münze ernährt drei Bevölkerung' },
  { k: 'un', n: 'Vereinte Nationen', f: 3, c: 17, e: '>2/5 der Bevölkerung zum Sieg' },
  { k: 'oekologie', n: 'Ökologie', f: 3, c: 18, e: '+1 auf alle Erträge je 2 Bevölkerung im ganzen Reich (abrunden)' },
  { k: 'internet', n: 'Internet', f: 3, c: 19, e: '1 Tech/Runde kopieren' },
];
TECHS.forEach(t => { t.age = ageOfCost(t.c); });

/* ----------------------------------------------------------------- Regelkonstanten
   Es gibt nur noch einen Regelsatz: die früher "experimentell v2" genannten Regeln
   sind jetzt die Hauptvariante (Singularität 100, Keramik + Theologie in der
   Techliste, Verbundwerkstoffe = kostenloses Wachstum – seit v115 die Dampfmaschine –, Sklaverei ab Moderne
   obsolet, Siegschwellen stapeln nicht, Bots forschen zweimal).
   Griechenland hat KEINEN Würfelbonus auf die Techverfügbarkeit (nur den Rabatt).
   Seit v88 (Anweisung des Autors) kostet die Singularität 120; der Marathon behält seine
   300 (MARATHON_SINGULARITY). */
const SINGULARITY_BASE = 120;
// Belagerungsmaschinen: Angriff je Armee gegen Städte (bis v87: 5). Der Techtext nennt die Zahl.
const SIEGE_BONUS = 3;
// Maschinengewehr: Verteidigung je Bevölkerung einer Stadt zusätzlich (bis v106: 2). Der Techtext nennt die Zahl.
const MG_DEFENSE = 3;
/* Hauptstadt (v115, Anweisung des Autors): die doppelte Verteidigung einer gewöhnlichen Stadt – aus
   allem, was verteidigt (Bevölkerung, Stadtmauern, Burgenbau, Armeen daneben). v108–v113 zählte nur
   die Bevölkerung doppelt (CAPITAL_DEFENSE = 1 je Bevölkerung mehr); v114 gar nichts mehr, dafür fiel
   sie erst nach drei gewonnenen Belagerungen – das ist mit v115 vollständig zurückgenommen: jede Stadt
   fällt wieder nach zwei in Folge. */
const CAPITAL_DEFENSE_FACTOR = 2;
/* Macht ohne Technologie: 5 Münzen je Macht, zu Beginn des eigenen Zugs verfällt 1/2. Billiger bzw.
   haltbarer machen sie die Technologien mit machtPreis bzw. machtVerlust in TECHS – die Zahl steht
   dort neben ihrem Text, es zählt die beste eigene. Seit v108 (Anweisung des Autors) getauscht:
   Eisenverarbeitung 1/3 und Stahl 4 Münzen (vorher 4 Münzen, 1/3), Gewehre 1/4 und Panzer 3 Münzen
   (vorher 3 Münzen, 1/4). Ebenso seit v114 Bewegung (bewegung), Armeekosten je Armee (armeeKosten)
   und Bevölkerungsverlust beim Erobern (eroberungsVerlust) mit ihren Grundwerten hier – Deutschland
   addiert sie (techZahl, js/engine.js). */
const POWER_PRICE = 5, POWER_DECAY = 2;
const MOVE_BASE = 3, ARMY_COST = 5, CONQUEST_LOSS = 2;
const KREML_SURCHARGE = 50;        // Weltwunder "Der Kreml": Singularität teurer, für alle
// Englands „Seemacht": Zuschlag je Stadt am Meer auf jeden der drei Erträge (v53: 1)
const SEA_CITY_BONUS = 1;
/* Handelsrouten (tradeRoutes): Zuschlag je angebundener Stadt auf jeden der drei Erträge – über
   Straßen bzw. gemischte Strecken, über durchgehende Eisenbahn. Seit v96 (Anweisung des Autors)
   bringt die Eisenbahn +4 statt +2. Regelbogen, Straßenknöpfe und Tutorialtexte nennen die Zahlen. */
const TRADE_ROAD_BONUS = 1;
const TRADE_RAIL_BONUS = 4;        // bis v95: 2
/* Massenmedien: eine Münze deckt so viele Bevölkerungskosten (v64: 5, v66: 3). Bleibt
   reines Füttern – gedeckt wird nie mehr, als die Bevölkerung tatsächlich isst (coverPop). */
const FEED_COIN_RATE = 3;
/* Gentechnik: so viel Wissenschaft aus dem Rundeneinkommen ergibt zu Zugbeginn eine
   Nahrung, abgerundet (v64: 2, v66: 4). Kommt zum Füttern 1:1 hinzu, ersetzt es nicht. */
const GENE_SCI_PER_FOOD = 4;
// Siegschwellen des Wirtschaftssiegs: VICTORY_THRESHOLDS weiter unten (seit v101 je Spielart)
const BOT_RESEARCH_TWICE = true;
const SLAVERY_OBSOLETE_IN_MODERN = true;
const SLAVERY_COINS = 5;     // Sklaverei: Münzen je geopferter Bevölkerung (v110: 4, v84–v109: 7, bis v83: 10)
/* Seit v97 (Anweisung des Autors):
   · Rabatte je Zeitalter – Antike, Mittelalter, Industrialisierung, Moderne und an fünfter Stelle
     die Singularität (techCost): Griechenlands Günstige Forschung 1/1/2/2/5 (bis v96 1/2/3/4/5),
     die Wissenschaftliche Methode 2/3/4/5/10 (bis v96 2/4/6/8/10). Im Marathon zählen beide
     doppelt (MARATHON_DISCOUNT_FACTOR). Der alte Techtree behält die alte Methode
     (OLD_METHOD_DISCOUNT) – sonst ginge der feste Ablauf des Tutorials nicht mehr auf.
   · Griechenlands Freie Forschung: seit v101 (Anweisung des Autors) höchstens FREE_TECH_USES-mal
     je Partie und höchstens einmal je Runde jede erforschbare Technologie, auch die Singularität,
     in jeder Spielart (v99–v100 einmal je Runde ohne Grenze je Partie; v97–v98 zweimal je Partie
     aus jedem Zeitalter, ohne die Singularität; bis v96 einmal je Runde bis zur
     Industrialisierung, im Marathon bis ins Mittelalter).
   · Kriegerkultur der Wikinger: +1 Macht je Armee, mit Burgenbau auch je Stadt (bis v96 +2).
   Dazu, ohne eigene Zahl (js/engine.js): Siedlertrecks wachsen zum Preis einer um 1 kleineren
   Stadt (growPrice), Fruchtbarkeit bringt ein bezahltes Wachstum mehr (growLimits).
   Die Texte in data/civs.json, TECHS und DATA_EN nennen dieselben Zahlen; ein Test hält sie
   zusammen. */
const GREEK_DISCOUNT = [1, 1, 2, 2, 5];
const METHOD_DISCOUNT = [2, 3, 4, 5, 10];
const FREE_TECH_USES = 2;          // Freie Forschung: Nutzungen je Partie (v101; v97–v98 auch 2)
const WARRIOR_POWER = 1;           // Kriegerkultur: Macht je Armee (mit Burgenbau je Stadt)

const TECH_BY_KEY = {};
TECHS.forEach(t => { TECH_BY_KEY[t.k] = t; });
// Die Technologien mit einer Zahl je Feld (techZahl, js/engine.js) – einmal gesucht, gefragt wird oft
const ZAHL_TECHS = {};
for (const feld of ['machtPreis', 'machtVerlust', 'bewegung', 'armeeKosten', 'eroberungsVerlust'])
  ZAHL_TECHS[feld] = TECHS.filter(t => t[feld] != null);
/* Ertragstechnologien (v88, Anweisung des Autors). Je Technologie das Ziel – eine Geländeart
   oder 'pop' (je Bevölkerungspunkt) – und ihr eigener Zuwachs [Wissenschaft, Nahrung, Münzen].
   Innerhalb eines Feldes schließt eine teurere Technologie die billigeren auf demselben Ziel
   ein: sie SETZT den Bonus auf die Summe bis zu ihr, statt ihn zu erhöhen. Mathematik gibt
   Wald +1 Wissenschaft, Elektrizität +2, Künstliche Intelligenz +3 – wer alle drei hat,
   bekommt weiter +3. Ertragsarten derselben Kette stecken mit darin (Containerlogistik: Meer
   +2 Nahrung, +1 Münze), Ketten verschiedener Felder addieren sich (Grasland: Papier aus
   der Forschung und Landwirtschaft aus der Produktion). Wer eine Kette ganz hat, steht genau
   wie bis v87, als jede Technologie nur ihren eigenen Zuwachs addierte.
   YIELD_CHAINS[Ziel] = je Feld eine Kette, nach den Grundkosten sortiert, jedes Glied mit
   der Summe bis zu sich; yieldBonus (engine.js) nimmt das höchste erforschte Glied.
   Sortiert wird nach t.c: im alten Techtree (Tutorial) und im Marathon ist die Reihenfolge
   innerhalb jeder Kette dieselbe – ein Test hält das fest.
   Die Techtexte (TECHS und DATA_EN) nennen seit v103 (Anweisung des Autors), was das Feld bzw.
   jede Bevölkerung mit dem Glied INSGESAMT bringt – Grundertrag plus Summe: „Wald bringt 2
   Wissenschaft", „Grasland bringt 2 Nahrung" (bis v102 „Wald: +2 Wissenschaft", „Grasland: +1
   Nahrung" – das las sich, als stapelten Mathematik und Elektrizität). Das trägt, weil je Ziel
   und Ertragsart genau eine Kette zuständig ist; „es gilt die beste" ist damit die ganze Regel.
   Beides rechnet ein Test nach. Seit v89 ohne den Zusatz „(inkl. …)" – die Regel steht im
   Regelbogen unter der Geländetabelle. */
const YIELD_TECHS = {
  schrift: { on: 'pop', y: [1, 0, 0] },
  universitaet: { on: 'pop', y: [1, 0, 0] },
  mathematik: { on: 'W', y: [1, 0, 0] },
  elektrizitaet: { on: 'W', y: [1, 0, 0] },
  ki: { on: 'W', y: [1, 0, 0] },
  papier: { on: 'G', y: [1, 0, 0] },
  biologie: { on: 'G', y: [1, 0, 0] },
  astronomie: { on: 'M', y: [1, 0, 0] },
  buchdruck: { on: 'F', y: [1, 0, 0] },
  chemie: { on: 'B', y: [1, 0, 0] },
  landwirtschaft: { on: 'G', y: [0, 1, 0] },
  gruene_revolution: { on: 'G', y: [0, 0, 1] },
  fischerei: { on: 'M', y: [0, 1, 0] },
  segeln: { on: 'M', y: [0, 1, 0] },
  containerlogistik: { on: 'M', y: [0, 0, 1] },
  bewaesserung: { on: 'B', y: [0, 1, 0] },
  muehlentechnik: { on: 'F', y: [0, 0, 1] },
  kunstduenger: { on: 'W', y: [0, 1, 0] },
  fliessband: { on: 'pop', y: [0, 0, 1] },
  robotik: { on: 'pop', y: [0, 0, 1] },
};
const YIELD_CHAINS = {};
{
  const ketten = {};
  for (const t of TECHS) {
    const d = YIELD_TECHS[t.k];
    if (!d) continue;
    const id = d.on + '|' + t.f;
    (ketten[id] || (ketten[id] = { on: d.on, f: t.f, techs: [] })).techs.push(t);
  }
  for (const { on, f, techs } of Object.values(ketten)) {
    const sum = [0, 0, 0];
    const chain = techs.sort((a, b) => a.c - b.c).map(t => {
      YIELD_TECHS[t.k].y.forEach((n, i) => { sum[i] += n; });
      return { k: t.k, y: sum.slice() };
    });
    chain.f = f;
    (YIELD_CHAINS[on] || (YIELD_CHAINS[on] = [])).push(chain);
  }
}
/* ---------------------------------------------------------------- Vereinfachtes Spiel (v113)
   Anweisung des Autors: ein 1 gegen 1 gegen die KI auf einer Zufallskarte aus Grasland, Meer und
   Gebirge, ohne Zivilisationsfähigkeiten, ohne Straßen und Eisenbahn, ohne Wirtschaftssieg (es
   bleiben Militär- und Forschungssieg). Forschung und Produktion sind ein Baum, Militär und Spezial
   der andere (EINFACH_BAUM: Feld des Grundspiels → Baum). Je Baum und Zeitalter jede Kostenstufe
   höchstens einmal – wo zwei zusammenfielen, hat der Autor gewählt, was bleibt, und ein paar Kosten
   verschoben (EINFACH_KOSTEN). Weg sind außerdem alles zu Wald, Fluss und Insel, Rad und Eisenbahn,
   Theologie und Vereinte Nationen (ohne Wirtschaftssieg wirkungslos) und die Weltwunder-Technologien
   (Weltwunder und Ereignisse gibt es dort nicht). Ein Spielstand trägt den Modus als S.einfach.
   Karte und Aufbau: js/einfach.js. Ändert sich hier etwas, ändern sich Regelbogen und Tests mit. */
const EINFACH_TECHS = new Set([
  // Forschung & Produktion (18)
  'bewaesserung', 'fischerei', 'astronomie', 'schrift', 'landwirtschaft',
  'papier', 'segeln', 'alchemie', 'universitaet',
  'chemie', 'biologie', 'dampfmaschine', 'wiss_methode', 'fliessband',
  'verbundwerkstoffe', 'gruene_revolution', 'containerlogistik', 'robotik',
  // Militär & Spezial (19)
  'eisenverarbeitung', 'stadtmauern', 'demokratie', 'belagerung', 'sklaverei',
  'stahl', 'burgenbau', 'kartografie', 'buerokratie',
  'gewehre', 'panzerschiff', 'nationalismus', 'dynamit', 'maschinengewehr',
  'panzer', 'luftwaffe', 'oekologie', 'raketentechnik', 'atomwaffen',
]);
// Kosten, die nur im vereinfachten Spiel anders sind – jede bleibt in ihrem Zeitalter (ein Test prüft es)
const EINFACH_KOSTEN = { astronomie: 3, wiss_methode: 14, eisenverarbeitung: 1, stadtmauern: 2, panzerschiff: 12 };
const EINFACH_BAUM = [0, 0, 1, 1];
// Die Namen der zwei Bäume – über T(), Englisch in UI_EN
const einfachFelder = () => [T('Forschung & Produktion'), T('Militär & Spezial')];
/* Der Baum einer Technologie in dieser Partie und die Namen der Felder bzw. Bäume. Ohne
   vereinfachtes Spiel (auch ohne Spielstand) genau das Feld und FIELDS wie bisher. */
const techFeld = (S, t) => S && S.einfach ? EINFACH_BAUM[t.f] : t.f;
const felderVon = S => S && S.einfach ? einfachFelder() : FIELDS;

/* Technologien mit `wo: true` gehören zur Weltwunder-Erweiterung und existieren nur in
   einer Partie mit Weltwundern. Ohne Spielstand (z. B. in Tabellen) zählt die Grundliste.
   Im vereinfachten Spiel (v113) gilt allein EINFACH_TECHS samt der Singularität – Weltwunder gibt
   es dort nicht. */
function techActive(S, t) {
  if (S && S.einfach) return EINFACH_TECHS.has(t.k) || t.k === 'singularitaet';
  return !t.wo || !!(S && S.wo);
}
function techPool(S) { return TECHS.filter(t => techActive(S, t)); }
const SINGULARITY = {
  k: 'singularitaet', n: 'Singularität', c: SINGULARITY_BASE,
  e: 'Erfordert mind. 1 Technologie der Moderne in jedem Feld. Du gewinnst das Spiel.',
};
/* Der alte Techtree (bis v81 der Standard): v82–v101 im Tutorial (Anweisung des Autors: „bis
   ich ein besseres Tutorialspiel liefere"), seit v102 (Tutorial entfernt) nur noch in
   Spielständen von vor v82. Er unterscheidet sich vom heutigen nur in den Grundkosten dieser
   achtzehn Technologien – ändert sich der Standard, behält er die alten Werte (neun seit v105;
   drei militärische von v84 bis v107, seit v108 gelten sie wieder überall) – und seit v97 im Rabatt der
   Wissenschaftlichen Methode (OLD_METHOD_DISCOUNT); die übrigen Wirkungen, Feld und Zeitalter
   sind gleich. Eine Partie trägt ihn als S.oldTree. Bis v81 hieß der Schalter andersherum
   S.altTree (der heutige Standard war zuschaltbar) – migrateState übersetzt alte
   Spielstände, eine laufende Partie behält ihren Techtree. Ein Test hält fest, dass keiner
   dieser Werte die Zeitaltergrenze überschreitet (t.age kommt aus c). */
const OLD_TECH_COSTS = {
  schrift: 1, mathematik: 2, astronomie: 3, philosophie: 4,     // Forschung, Antike
  wiss_methode: 11, chemie: 12, biologie: 15,                   // Forschung, Industrialisierung
  landwirtschaft: 1, bewaesserung: 5,                           // Produktion, Antike
  // bis v104 Standard (seit v105 getauscht bzw. gedreht)
  theologie: 10, buerokratie: 8, militaergericht: 13, nationalismus: 11, stahl: 8, burgenbau: 7,
  kunstduenger: 14, dampfmaschine: 11, eisenbahn: 13,
};
/* Seit v97 dazu die Wissenschaftliche Methode von damals (bis v96 überall) – eingeführt fürs
   Tutorial (bis v101), das mit ihr rechnete; heute für Spielstände von vor v82. */
const OLD_METHOD_DISCOUNT = [2, 4, 6, 8, 10];
/* Kolonialismus (v103, Anweisung des Autors): kostenlos, COLONY_CLAIMS herrenlose Felder je Runde
   beanspruchen – bis v102 kaufen für 3 Münzen je Feld (v72), bis v71 für 5. Kundschafterei (v72):
   2× der Grundkosten in Münzen, bis v71 3× – seit v105 einmal je Runde (COPY_WAYS, engine.js).
   Beides gilt in beiden Techtrees. Die Techtexte in
   TECHS und DATA_EN nennen dieselben Zahlen; ein Test hält beides zusammen. */
const COLONY_CLAIMS = 3;     // Kolonialismus: Felder je Runde
const SCOUTING_RATE = 2;     // Kundschafterei: × Grundkosten, in Münzen (bis v71: 3)
/* Marathon (v83, Anweisung des Autors; Karte und Draft in js/marathon.js): Karte viermal so
   groß wie die Europakarte (Originalkarte 12 × 18), Technologien je Zeitalter ×2/×3/×4/×5.
   Vergünstigungen (Griechenland, Wissenschaftliche Methode) ziehen danach ihre festen
   Beträge ab, der Kreml schlägt seine 50 auf.
   Seit v84 (Anweisung des Autors): Singularität 300 (v83: 2,5-fach, also 250), Militärsieg
   erst mit der zweiten eroberten Hauptstadt. Die Grenze von fünf Gründungen je Zug (v84–v99)
   ist seit v100 weg (Anweisung des Autors). */
/* Spielerzahl (Mehrspieler-Erweiterung): 2 bis 8 Reiche. Es gibt vier Zivilisationen – ab dem fünften Reich
   sitzen sie mehrfach am Tisch („England II", eigene Farbe). Die festen Karten und die
   Standard-Marathonkarte haben vier Startpunkte, mehr geht dort nicht; die Plättchenkarte
   hat Formen für 2–8, eigene Karten so viele, wie ihre Startpunkte hergeben. */
const MIN_PLAYERS = 2, MAX_PLAYERS = 8;
/* Farben für Doppelgänger, wenn die vier Zivilisationsfarben vergeben sind (ab fünf Reichen):
   deutlich verschieden von Blau, Rot, Grün, Violett und vom Braun der Barbaren. */
const EXTRA_COLORS = ['#c8691c', '#b39a22', '#b2477d', '#42505e'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
const MARATHON_ROWS = 24, MARATHON_COLS = 36;
const MARATHON_TECH_FACTOR = [2, 3, 4, 5];
const MARATHON_SINGULARITY = 300;
const MARATHON_CAPITALS = 2;        // eroberte Hauptstädte für den Militärsieg
/* Seit v85 (Anweisung des Autors): Griechenlands Günstige Forschung und die Wissenschaftliche
   Methode wirken doppelt. Die Freie Forschung reichte v85–v96 im Marathon nur bis ins
   Mittelalter; seit v99 gilt sie für alles Erforschbare, auch hier – seit v101 zweimal je
   Partie, höchstens einmal je Runde, wie überall. */
const MARATHON_DISCOUNT_FACTOR = 2;
/* Startausgleich (v85, Anweisung des Autors): im allerersten Zug bekommt der Zweite in der
   Zugfolge Münzen dazu, der Dritte mehr, der Vierte noch mehr – je Platz in der Zugfolge.
   Seit v98 (Anweisung des Autors) 2/4/6 statt 1/2/3, und zu zweit bekommt der Zweite 4 statt 1
   (START_BONUS_DUEL; zu dritt gilt die Reihe: 2 und 4).
   Ab fünf Reichen (Mehrspieler-Erweiterung) in derselben Reihe weiter: der Fünfte 8 … der Achte 14. */
const START_BONUS_COINS = [0, 2, 4, 6, 8, 10, 12, 14];
const START_BONUS_DUEL = 4;         // zu zweit: der Zweite (bis v97: 1)
const MARATHON_MIN_START = 4;      // Nahrung + ½ Münzen der Hauptstadt im ersten Zug, mit 2 Bevölkerung
const MARATHON_MIN_DIST = 14;      // Mindestabstand der Hauptstädte (Originalkarte: 7 auf halber Breite)
/* Grundkosten einer Technologie IN DIESER PARTIE, vor allen Vergünstigungen (Griechenland,
   Wissenschaftliche Methode). Ohne Spielstand – Tabellen, Regelbogen aus dem Menü – die
   Standardkosten. Wer irgendwo Kosten braucht, nimmt diese Funktion, nicht t.c. Gilt auch
   für die Singularität (SINGULARITY, ohne Zeitalter). */
function techBase(S, t) {
  if (S && S.einfach && EINFACH_KOSTEN[t.k] != null) return EINFACH_KOSTEN[t.k];   // v113
  const c = S && S.oldTree && OLD_TECH_COSTS[t.k] != null ? OLD_TECH_COSTS[t.k] : t.c;
  if (!(S && S.marathon)) return c;
  return t.k === 'singularitaet' ? MARATHON_SINGULARITY : c * MARATHON_TECH_FACTOR[t.age];
}
// Techs je Feld und Zeitalter, nach den Kosten der Partie sortiert (billigere zuerst).
// Das ist die Leiter im Technologiebogen; Würfe auf „die n-te Technologie" zählen ebenso.
// Im vereinfachten Spiel (v113) ist `field` einer der zwei Bäume (techFeld).
function techsIn(field, age, S) {
  return techPool(S).filter(t => techFeld(S, t) === field && t.age === age)
    .sort((a, b) => techBase(S, a) - techBase(S, b));
}

/* ---------------------------------------------------------------- Zivilisationen */
/* Jede Zivilisation hat drei wählbare Fähigkeiten: die Grundfähigkeit und die zwei
   Alternativen aus dem Zivilisationsbogen. Im Aufbau wird eine davon gewählt.
   Bots erhalten grundsätzlich KEINE Zivilisationsfähigkeit. */
/* Die Zivilisationen stehen nicht hier, sondern in js/civs.js – erzeugt aus
   data/civs.json (siehe README). Neues Reich: JSON ändern, `node tools_civs.js` laufen
   lassen. Dort steht auch ORDER, die Zugreihenfolge, und BARB_CIV. */
/* Was einer Zivilisation immer verfügbar ist, was der Würfel auch zeigt (v107, Anweisung des
   Autors): den Wikingern die Navigation. Gewürfelt wird wie für alle, danach kommt sie dazu
   (civTechAfterRoll, js/engine.js) – so gilt dasselbe, wenn das Reich erst nach dem Würfeln
   feststeht (Fähigkeitswahl der Plättchenkarte). */
const CIV_TECH = { wikinger: 'navigation' };
/* Dasselbe je Fähigkeit (v111): Roms „Via Appia" hat das Rad (Straßen) immer verfügbar. */
const ABIL_TECH = { 'rom:viaappia': 'rad' };

/* Experimentelle Zivilisationen (v111, Anweisung des Autors) – ihre Zahlen. Die Texte in
   data/civs.json und DATA_EN.abil nennen dieselben; ein Test hält sie zusammen. Die Regeln
   stehen in js/engine.js bzw. js/expansion.js (armyPower, claimMax, growPrice, armyCost,
   wonderCost, yieldBonus, foundSiteError, incomeBreakdown, beginTurn, collectIncomeNow,
   usaBonus). Atlantis (v111) ist seit v112 wieder entfernt (Anweisung des Autors). */
const LEGION_BONUS_PCT = 50;       // Rom „Legion": +50 % Macht je angrenzender eigener Armee, abgerundet
const VIA_APPIA_TRADE = 2;         // Rom „Via Appia": Handelsrouten bringen das Doppelte
const VENICE_CLAIMS = 3;           // Venedig: Felder je Runde wie mit Kolonialismus – mit ihm zusammen 6
const VENICE_GROWTH = 2;           // Venedig (v114): jede Stadt wächst so viel öfter – 2, mit Keramik 4 …
const EGYPT_WONDER_DISCOUNT = 1;   // Ägypten: Münzen weniger je erforschter Technologie, nie unter 0
const MAYA_START_COINS = 10;       // Maya: im ersten Zug zusätzlich
const USA_ACTION_COINS = 1;        // USA: nach jeder Forschung, Gründung, jedem Wachstum, Armee- und Wunderbau


/* Die feste Karte: aus dem gedruckten Bogen ausgemessen. Bis v98 stand daneben eine große
   Karte (15 × 24, im selben Stil erzeugt); sie ist seit v99 entfernt (Anweisung des Autors).
   Laufende Partien darauf spielen weiter – die Karte steckt im Spielstand. */
const MAP_ORIGINAL = {
  name: 'Originalkarte (12 × 18)',
  rows: [
    'MIMMBBWBGGWWWWWWWM',
    'MMMBBWGGWMMWWWFWWB',
    'MMMMMGGWMMGWWWWFWB',
    'MMGGMMGFGFWWWGGWWB',
    'MMGGMGFGGGWWWWGGFB',
    'MMGGMGFGGGBWWGGGFM',
    'MMMGFGBBGBBGGFGGGM',
    'MMGFGGBGGGFFFFGGGG',
    'MGGBGMGFGGGGGMMMBB',
    'MFGGMMMGGMGGGMMGGB',
    'MGGGMMMMGMMGGMIGGM',
    'MGGMMMMIMIMIMIMMGM',
  ],
  capitals: { wikinger: [1, 8], russland: [4, 15], england: [5, 3], griechenland: [9, 10] },
};

// Reihenfolge bestimmt die Vorauswahl im Aufbau (nur bei vier Reichen, v99).
const MAPS = [MAP_ORIGINAL];
const DEFAULT_MAP = MAP_ORIGINAL;

/* Kampfauslegung – beide Seiten addieren, wie vom Autor bestätigt:
   zwei Armeen an derselben Stadt greifen doppelt so stark an wie eine. */
const COMBAT = {
  attackStacks: true,    // jede angreifende Armee bringt den vollen Machtwert
  defenseStacks: true,   // jede benachbarte Verteidigerarmee ebenfalls
};

const DIFFICULTIES = [
  { k: 'siedler', n: 'Siedler', min: 6 },
  { k: 'haeuptling', n: 'Häuptling', min: 5 },
  { k: 'prinz', n: 'Prinz', min: 4 },
  { k: 'koenig', n: 'König', min: 3 },
  { k: 'david', n: 'David', min: 2 },
];
/* Stufen der KI (js/ki.js). Die KI spielt auf jeder Stufe nach denselben Regeln wie ein
   Mensch – sie bekommt weder Ressourcen geschenkt noch abgezogen. Die Stufe regelt nur,
   wie viel sie übersieht, wie gründlich sie rechnet und wie oft sie sich vergreift
   (Einzelheiten in KI_PARAMS, js/ki.js). Im Duell gemessen etwa wie die Bots Prinz,
   König und David. Reihenfolge von leicht nach schwer, wie bei DIFFICULTIES. */
const KI_LEVELS = [
  { k: 'leicht', n: 'Leicht' },
  { k: 'mittel', n: 'Mittel' },
  { k: 'schwer', n: 'Schwer' },
];
const KI_DEFAULT_LEVEL = 'mittel';

/* ---------------------------------------------------------------- Ereignisse
   Aus dem Ereignisbogen. Erster Würfel = Zeile (1–6), zweiter = Spalte.
   Hard: 1/2 → Spalte 1, 3/4 → Spalte 2, 5/6 → Spalte 3, also jede Runde ein Ereignis.
   Easy: nur 1/3/5 treffen ihre Spalte, 2/4/6 gehen ins Leere.
   Bots sind von Ereignissen nie betroffen. */
const EVENT_ROWS = [
  [
    { k: 'pest', n: 'Die Pest', e: 'Alle Städte verlieren die Hälfte ihrer Bevölkerung (aufgerundet).' },
    { k: 'erdbeben', n: 'Erdbeben', e: 'Ein zufälliges eigenes Weltwunder wird zerstört und kann nicht wieder gebaut werden.' },
    { k: 'piraterie', n: 'Piraterie', e: 'Meeresfelder bringen diese Runde keine Erträge.' },
  ],
  [
    { k: 'kriegsmuedigkeit', n: 'Kriegsmüdigkeit', e: 'Der Machtwert wird auf 0 zurückgesetzt.' },
    { k: 'sturmflut', n: 'Sturmflut', e: 'Städte an Meer oder Fluss verlieren ein Drittel ihrer Bevölkerung (aufgerundet) und können diese Runde nicht wachsen.' },
    { k: 'duerre', n: 'Dürre', e: 'Grasland bringt diese Runde keine Erträge.' },
  ],
  [
    { k: 'revolution', n: 'Revolution', e: 'Die Hauptstadt produziert diese Runde nichts, verbraucht aber trotzdem normal Nahrung.' },
    { k: 'barbaren', n: 'Barbareninvasion', e: 'Eine ausgewürfelte Stadt (nicht die Hauptstadt) wird von Barbaren mit Macht 10 oder dem doppelten eigenen Machtwert angegriffen – je nachdem, was mehr ist.' },
    { k: 'hochwasser', n: 'Hochwasser', e: 'Flüsse bringen diese Runde keine Erträge.' },
  ],
  [
    { k: 'dunkles_zeitalter', n: 'Dunkles Zeitalter', e: 'Diese Runde kann nicht geforscht werden.' },
    { k: 'vulkan', n: 'Vulkanausbruch', e: 'Ein Feld neben einer ausgewürfelten Stadt wird zum Vulkan. Die Stadt verliert drei Viertel ihrer Bevölkerung (aufgerundet) oder 3 Bevölkerung – je nachdem, was mehr ist.' },
    { k: 'waldbrand', n: 'Waldbrände', e: 'Wälder bringen diese Runde keine Erträge.' },
  ],
  [
    { k: 'buergerkrieg', n: 'Bürgerkrieg', e: 'Alle Armeen werden zerstört. Diese Runde können Armeen und Macht auch mit Nahrung bezahlt werden.' },
    { k: 'wirtschaftskrise', n: 'Wirtschaftskrise', e: 'Diese Runde werden keine Münzen produziert.' },
    { k: 'lawinen', n: 'Lawinen', e: 'Gebirge bringt diese Runde keine Erträge.' },
  ],
  [
    { k: 'hungersnot', n: 'Hungersnot', e: 'Diese Runde wird keine Nahrung produziert. Der Wechselkurs Münzen → Nahrung ist 4:1 (mit Gilden 2:1).' },
    { k: 'atomprotest', n: 'Atomwaffenproteste', e: 'Es können dauerhaft keine Atomwaffen mehr eingesetzt werden.' },
    { k: 'blockade', n: 'Handelsblockade', e: 'Inseln bringen diese Runde keine Erträge.' },
  ],
];
const EVENT_BY_KEY = {};
EVENT_ROWS.forEach((row, r) => row.forEach((e, c) => { e.row = r + 1; e.col = c + 1; EVENT_BY_KEY[e.k] = e; }));
// Gelände, das ein Ereignis lahmlegt
const EVENT_TERRAIN = { piraterie: 'M', duerre: 'G', hochwasser: 'F', waldbrand: 'W', lawinen: 'B', blockade: 'I' };
const EVENT_MODES = [
  { k: 'hard', n: 'Hart (jede Runde ein Ereignis)' },
  { k: 'easy', n: 'Leicht (etwa jede zweite Runde)' },
];

/* ---------------------------------------------------------------- Weltwunder
   Aus dem Wunderbogen. kind: 'sofort' = einmalige Wirkung beim Bau,
   'dauer' = wirkt, solange das Wunder dem Reich gehört.
   Kosten: 10/20/30/40 … für das 1./2./3./4. Wunder eines Reiches. */
const WONDERS = [
  // Stufe 1
  { k: 'mauer', n: 'Die Große Mauer', lvl: 1, kind: 'dauer', e: 'Deine Stadtverteidigung rechnet mit deiner Gesamtbevölkerung.' },
  { k: 'leuchtturm', n: 'Der Große Leuchtturm', lvl: 1, kind: 'dauer', e: 'Meeresfelder produzieren +1 aller Erträge.' },
  { k: 'pyramiden', n: 'Die Pyramiden', lvl: 1, kind: 'dauer', e: '1:1 Nahrung → Münzen.' },
  { k: 'orakel', n: 'Das Orakel', lvl: 1, kind: 'dauer', e: 'Du siehst das Ereignis der nächsten Runde vorab.' },
  { k: 'stonehenge', n: 'Stonehenge', lvl: 1, kind: 'dauer', e: 'Deine Weltwunder können nicht zerstört werden.' },
  { k: 'bibliothek', n: 'Die große Bibliothek', lvl: 1, kind: 'sofort', e: 'Erforsche sofort kostenlos eine Technologie des Mittelalters oder früher.' },
  { k: 'gaerten', n: 'Die hängenden Gärten', lvl: 1, kind: 'sofort', e: 'Alle deine Städte wachsen kostenlos um 1 Bevölkerung.' },
  { k: 'koloss', n: 'Der Koloss', lvl: 1, kind: 'sofort', e: 'Baue zwei kostenlose Armeen.' },
  { k: 'zeus', n: 'Die Zeusstatue', lvl: 1, kind: 'dauer', e: '+3 Macht (dauerhaft, geht beim Machtverlust nicht verloren).' },
  // Stufe 2
  { k: 'taj', n: 'Das Taj Mahal', lvl: 2, kind: 'sofort', e: 'Nächste Runde erhältst du doppelte Erträge.' },
  { k: 'palast', n: 'Der Apostolische Palast', lvl: 2, kind: 'dauer', e: 'Ereignisse betreffen dich nicht.' },
  { k: 'himeji', n: 'Die Burg Himeji', lvl: 2, kind: 'dauer', e: 'Reduziert die Kosten von Macht um 1.' },
  { k: 'oxford', n: 'Die Universität von Oxford', lvl: 2, kind: 'sofort', e: 'Forsche kostenlos zwei momentan verfügbare Technologien.' },
  { k: 'angkor', n: 'Angkor Wat', lvl: 2, kind: 'sofort', e: 'Die Stadt wächst sofort kostenlos um 9 Bevölkerung.' },
  { k: 'canal', n: 'Canal du Midi', lvl: 2, kind: 'sofort', e: 'Du erhältst sofort 40 Münzen.' },
  // Stufe 3
  { k: 'pentagon', n: 'Das Pentagon', lvl: 3, kind: 'sofort', e: 'Erhalte sofort 15 Macht.' },
  { k: 'kreml', n: 'Der Kreml', lvl: 3, kind: 'dauer', e: 'Die Forschungskosten für Singularität steigen für alle um 50.' },
  { k: 'freiheit', n: 'Die Freiheitsstatue', lvl: 3, kind: 'sofort', e: 'Alle deine Städte wachsen kostenlos um 3 Bevölkerung.' },
];
const WONDER_BY_KEY = {};
WONDERS.forEach(w => { WONDER_BY_KEY[w.k] = w; });
const WONDERS_IN = lvl => WONDERS.filter(w => w.lvl === lvl);
const WONDER_POOL_SIZE = 3;      // je Stufe 1 und 2 sind drei Wunder verfügbar
const WONDER_STEP = 10;          // Kosten je weiteres Wunder

/* ------------------------------------------------------- Zufallskarten
   Zufallskarten entstehen ausschließlich aus Dreiecksplättchen (js/tiles.js). Der frühere
   Rastergenerator (12 × 18 bzw. 12 × 8, gewürfeltes Gelände, feste Startpunkte) ist in v51
   ersatzlos entfallen; geblieben ist nur der Zufallsgenerator, mit dem sich eine Karte aus
   einem Startwert reproduzieren lässt. */
function mapRng(seed) {
  let s = (seed | 0) || Math.floor(Math.random() * 2 ** 31);
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

/* Siegschwellen des Wirtschaftssiegs je Spielart, als [Zähler, Nenner]: mehr als so viel der
   Weltbevölkerung, mit Theologie oder Vereinten Nationen weniger – es gilt die niedrigste, die
   ein Reich hat (victoryOption). Welche Spielart eine Partie hat, sagt victoryMode (js/engine.js).
   · duell – der Modus „1 gegen 1"
   · vier – vier Reiche, auch Marathon
   · drei – drei Reiche (und was sonst weder Duell noch vier Reiche ist)
   Die einzige Stelle dieser Zahlen (v102): Rechnung und Anzeige (Kopfzeile, Technologiebogen,
   Regeln, Protokoll, Erstes Spiel) lesen sie von hier, verglichen wird ganzzahlig (victoryMet).
   Texte und Dokumente nennen keine eigenen Brüche; test.js hält die Tabelle in genau einem
   Schnappschuss fest. Eine Regeländerung ist also: diese Zeile plus der Schnappschuss.
   `beide` (v114, Anweisung des Autors): Deutschland mit Theologie UND Vereinten Nationen. */
const VICTORY_THRESHOLDS = {
  duell: { base: [4, 5], theologie: [3, 4], un: [2, 3], beide: [3, 5] },
  vier: { base: [4, 7], theologie: [1, 2], un: [2, 5], beide: [1, 3] },
  drei: { base: [2, 3], theologie: [3, 5], un: [1, 2], beide: [3, 7] },
};

/* ---------------------------------------------------------------- Spieltipps
   Kurze Ratschläge zum Spielen, wörtlich aus der Tippsammlung des Autors. Sie stehen
   am Spielende unter dem Ergebnis – dort schaut man ohnehin hin, und dort nützt ein
   Hinweis für die nächste Partie am meisten.

   Reine Anzeigetexte, keine Regeln: nichts im Code hängt an ihrem Wortlaut oder ihrer
   Reihenfolge, und die Nummer eines Tipps hat keine Bedeutung. Englisch steht in
   `DATA_EN.tips` an derselben Stelle der Liste – wie bei AGES und FIELDS.

   Erweitern: hier eine Zeile anhängen UND eine an derselben Stelle in `DATA_EN.tips`.
   `node test.js` prüft, dass beide Listen gleich lang und ohne Doppelte sind – eine
   vergessene Übersetzung würde sonst still den deutschen Satz ins englische Spiel
   tragen. Ob ein Tipp inhaltlich noch stimmt, prüft nichts: die Namen darin sind
   Prosa, nicht Schlüssel. Wer eine Technologie umbenennt, muss hier nachsehen.       */
const TIPS = [
  'Es ist nicht immer korrekt durch Griechenlands Basisfähigkeit kostenlose Technologien sofort zu erforschen. Durch Philosophie kann ein späteres Forschen auch wertvoll sein.',
  'Griechenlands Rückschau hat einen langsamen Start, aber wird zum Ende hin immer besser.',
  'Der Schlüssel zu Griechenlands Rückschau ist es, frühestmöglich eine Technologie des Mittelalters forschen zu können.',
  'Griechenlands Freie Forschung gibt es nur zweimal je Partie und höchstens einmal je Runde. Früh genutzt bringt sie Tempo; wer eine aufhebt, kann mit ihr die Singularität umsonst erforschen, sobald in allen vier Feldern die Moderne erreicht ist – den Forschungssieg.',
  'Englands Handelsreich erlaubt hohe Flexibilität.',
  'Mit Englands Seemacht kann das Siedeln am Meer besser sein als Binnenstädte, muss es aber nicht.',
  'Englands Kolonisten haben nur einen Vorteil, solange es noch Platz zum Siedeln auf der Karte gibt. Plane dementsprechend.',
  'Die kostenlose Armee der Wikinger kann sowohl offensiv als auch defensiv den entscheidenden Vorteil bringen.',
  'Ein erfolgreicher Beutezug kann mit der entsprechenden Wikingerfähigkeit ausreichen, um einen Schneeballeffekt auszulösen.',
  'Mit Kriegerkultur brauchen die Wikinger vor allem viele Armeen. Bedenke, dass dauerhafte Macht durch Armeen auch für die Machtreduktion zählt.',
  'Mit Russlands Taiga bringt jedes Feld mindestens 1 Nahrung. Plätze zwischen Wald, Gebirge und Meer, die für andere kaum etwas taugen, ernähren Russland trotzdem – dort siedelt es ohne Konkurrenz.',
  'Die russischen Siedlertrecks erlauben es, in einer neu gegründeten Stadt sofort Sklaverei zu nutzen.',
  'Mit den russischen Siedlertrecks ist es umso wichtiger, die anfänglichen Siedlungen so zu planen, dass man in späteren Runden weiter expandieren kann.',
  'Russlands Fruchtbarkeit bringt im Allgemeinen früher größere Städte. Du solltest besonders früh nach Wachstums- und Stadttechnologien im Forschungs- und Produktionsfeld suchen.',
  'Sklaverei bringt früh viele Münzen, kostet aber langfristig Wachstum und Effizienz. Habe besser einen Plan, wie die frühen Münzen sich auszahlen.',
  'Keramik kann den Nachteil von Sklaverei gut ausgleichen.',
  'Frühe Gilden und Sklaverei sorgen für schnelles Wachstum.',
  'Du kannst in einem Zug erst die Sklaverei in allen Städten nutzen und dann die Computertechnik forschen.',
  'Wenn mehrere Gegner häufig die Sklaverei nutzen, kann ein Wirtschaftssieg oft leichter zu erreichen sein.',
  'Sei auf der Hut, wenn ein Nachbar Belagerungsmaschinen forschen kann.',
  'Ein gut ausgebautes Straßennetz kann ebenso viel Einkommen bringen wie eine andere Einkommenstechnologie.',
  'Früh Alchemie zu erforschen bringt hohe Flexibilität mit sich.',
  'Die Wissenschaftliche Methode zahlt sich idealerweise noch im selben Zug aus.',
  'Mit Computertechnik ist es viel einfacher, die nötige Forschung für die Singularität zu generieren.',
  'Gilden können einen frühen Siedlungsvorsprung generieren.',
  'Die Dampfmaschine erlaubt eine deutlich bessere Wachstumskurve.',
  'Mit Taktik wird sowohl Defensive als auch Offensive leichter.',
  'Technologien, die Macht günstiger machen, lohnen sich oft schon, wenn man zum ersten Mal Macht kauft.',
  'Wenn man früh oder regelmäßig verteidigen muss, kann eine Technologie mit weniger Machtreduktion als Wirtschaftstechnologie fungieren.',
  'Kombiniere Burgenbau und Schießpulver.',
  'Mit Schießpulver können Armeen an Schlüsselpunkten das ganze Reich sicher halten.',
  'Wenn du Dynamit erforschen kannst, könnte es ein guter Zeitpunkt sein, in die Offensive zu gehen.',
  'Raketentechnik erlaubt das Angreifen und Verteidigen mehrerer Städte gleichzeitig.',
  'Kombiniere Raketentechnik mit Schießpulver.',
  'Kombiniere Raketentechnik mit Taktik.',
  'Kombiniere Burgenbau mit Taktik.',
  'Burgenbau erlaubt es dir, mit einer Stadt und Armee zu flankieren.',
  'Atomwaffen können als defensive Gefängnisfreikarte verwendet werden.',
  'Bürokratie ist gut für die Wirtschaft.',
  'Kundschafterei ist im Allgemeinen nicht effizient, aber für Schlüsseltechnologien unbezahlbar.',
  'Kartografie kann entweder für frühen Siedlungsvorsprung oder eine späte, weit entfernte Siedlung nützlich sein.',
  'Spionage hilft extrem beim Gewinnen des Tiebreakers.',
  'Ohne Theologie oder Vereinte Nationen wird es sehr schwierig, einen Wirtschaftssieg zu gewinnen.',
];
