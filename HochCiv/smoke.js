// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* Führt die echte Oberfläche in jsdom aus: Aufbau → Spielzug → Forschen →
   Kartenwechsel → Bot-Züge. Fängt Referenz- und Laufzeitfehler ab. */
const { JSDOM } = require('jsdom');
const fs = require('fs');

const dom = new JSDOM(fs.readFileSync(__dirname + '/index.html', 'utf8'), {
  runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/',
});
const { window } = dom;
// jsdom kennt kein SVG-Layout – die drei benötigten Methoden nachrüsten
const SVG = window.SVGElement.prototype;
SVG.createSVGPoint = function () {
  return { x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } };
};
SVG.getScreenCTM = function () { return { a: 1, d: 1, inverse: () => ({}) }; };
window.Element.prototype.getBoundingClientRect = () => ({ width: 800, height: 600, left: 0, top: 0 });
// … und keine Layouthöhe: die Leisten (setBarHeight, seit v103 über offsetHeight) bekommen dieselbe
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 600; } });
window.Element.prototype.setPointerCapture = () => { };
window.URL.createObjectURL = () => 'blob:x';
window.URL.revokeObjectURL = () => { };
// Derselbe Zufall in jedem Lauf (v102): Math.random des Fensters mit festem Startwert – ein roter
// Schritt ist dann bei jedem Lauf rot, nicht nur manchmal. SMOKE_SEED=… probiert einen anderen.
window.eval(`(() => { let a = ${+process.env.SMOKE_SEED || 102}; Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })()`);

const errors = [];
window.addEventListener('error', e => errors.push(e.message));
// Im Browser teilen sich <script>-Tags den globalen Gültigkeitsbereich; eval nicht.
// Deshalb alles zusammen auswerten und einen Zugriffspunkt für den Test anhängen.
// Die eine Skriptliste (v102): die <script>-Tags in index.html, in ihrer Reihenfolge
const src = [...fs.readFileSync(__dirname + '/index.html', 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1])
  .map(f => fs.readFileSync(__dirname + '/' + f, 'utf8')).join('\n');
window.eval(src + '\n;window.__get = n => eval(n); window.__set = (n, v) => eval(n + "=v");');
const G = n => window.__get(n);
const CIV_BY_KEY_TEST = k => G('CIV_BY_KEY')[k];
const CIVS_TEST = () => G('CIVS');
const SET = (n, v) => window.__set(n, v);
/* Bots stehen im Aufbau nicht mehr zur Wahl (v84), laufende Partien spielen sie weiter. Wo ein
   Schritt eine Partie mit Bots braucht, startet er sie wie ein Spielstand von früher: die
   KI-Plätze des Aufbaus werden für diesen einen Start zu Bots. */
const mitBots = (fn, diff = 'prinz', plaetze = null) => {
  const echt = G('setupConfig');
  SET('setupConfig', () => echt().map((p, i) => p.kind === 'ki' && (!plaetze || plaetze.includes(i))
    ? Object.assign({}, p, { kind: 'bot', diff }) : p));
  try { return fn(); } finally { SET('setupConfig', echt); }
};
// Züge ohne Eingabe: Bots und KI (beide laufen über das Blatt mit „Weiter“)
const AUTO = p => p.kind === 'bot' || p.kind === 'ki';
// Das Auto-Weiterschalten im Ersten Spiel (v92) läuft in der App über setTimeout. Im Test
// wird die Verzögerung auf 0 gesetzt, damit es synchron und damit prüfbar abläuft.
SET('FG_AUTO_MS', 0);
// Ebenso das Nachspielen der Kämpfe am Zugende (v90): ohne Wartezeit läuft der Zugwechsel
// wie bisher synchron durch. Der Schritt „v90" schaltet es eigens ein.
SET('COMBAT_MS', 0);
/* Züge von KI und Bots (v94): ab Werk nachgespielt, ohne Blatt. Die älteren Schritte prüfen das
   Blatt mit „Weiter" – sie laufen mit Animationen „Keine" (wie bis v93); die Schritte „v94: …"
   und „v95: …" schalten die Animationen eigens ein (ANIM_MS 0: sofort durch, sonst Szene für
   Szene). */
SET('ANIM_MS', 0);
G('prefs').anim = 'aus';

const $ = id => window.document.getElementById(id);
/* Zug beenden wie ein Mensch (v109): Bleibt etwas ungenutzt, fragt das Spiel einmal je Zug nach –
   bestätigt wird mit „Zug beenden" im Fenster. Sonst endet der Zug gleich beim ersten Tipp. */
const zugEnde = () => {
  $('a-end').onclick();
  if ($('overlay').classList.contains('show') && $('end-ok')) $('end-ok').onclick();
};
/* Ausgabe (v102): grün nur eine Zeile („smoke  185 passed"), rot jede FAIL-Zeile; der Rest nur
   mit `node smoke.js --verbose`. */
const VERBOSE = process.argv.includes('--verbose') || process.argv.includes('-v');
const say = console.log;
if (!VERBOSE) console.log = (...a) => { const z = a.join(' '); if (z.startsWith('FAIL')) say(z); };
let passed = 0;
const step = (label, fn) => {
  try { fn(); passed++; console.log('  ok  ' + label); }
  catch (e) { errors.push(label + ': ' + e.message); console.log('FAIL ' + label + ': ' + e.message); }
};

step('Menü gerendert', () => { if (!$('m-new')) throw new Error('kein Startknopf'); });
step('Aufbaubildschirm', () => { $('m-new').onclick(); if (!$('setup-list').children.length) throw new Error('leer'); });
step('Gegner einstellen: Mensch oder KI, Bots stehen nicht mehr zur Wahl (v84)', () => {
  if ($('setup-list').querySelector('[data-kind="bot"]')) throw new Error('Bot steht noch zur Wahl');
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
});
step('Kartenauswahl vorhanden', () => {
  const n = $('setup-map').options.length;
  if (n < 2) throw new Error('nur ' + n + ' Karte(n) wählbar');
  console.log('       ' + [...$('setup-map').options].map(o => o.text).join(' · '));
});
step('Stufe ist global (ein Dropdown für alle KI), keine Bot-Schwierigkeit mehr', () => {
  const sel = $('setup-kilevel');
  if (!sel || sel.options.length !== 3) throw new Error('kein globales KI-Stufen-Dropdown');
  if ($('setup-diff') || $('setup-diff-row')) throw new Error('die Bot-Schwierigkeit steht noch im Aufbau');
  if ($('setup-list').querySelector('[data-diff]')) throw new Error('noch Pro-Platz-Schwierigkeit vorhanden');
  console.log('       ' + [...sel.options].map(o => o.text).join(' · '));
});
step('Kartenmenü: feste Karten und Plättchenkarte, kein Rastergenerator mehr', () => {
  const opts = [...$('setup-map').options].map(o => o.value);
  if (!opts.includes('plaettchen')) throw new Error('keine Plättchenkarte im Kartenmenü');
  if (opts.includes('zufall')) throw new Error('die alte Rasterkarte steht noch im Menü');
  if (!opts.includes('0')) throw new Error('die Originalkarte fehlt');
  console.log('       ' + [...$('setup-map').options].map(o => o.text).join(' · '));
});
step('1-gegen-1-Modus im Aufbau', () => {
  G('setupSetMode')('duell');
  const slots = [...$('setup-list').children];
  if (slots.length !== 2) throw new Error('nicht zwei Plätze, sondern ' + slots.length);
  // Mehrspieler-Erweiterung: das Duell ist eine Partie zu zweit – die Kartenliste hängt nicht mehr an der Zahl
  // der Reiche (feste Karten, Plättchenkarte, Marathon), die Zahl der Reiche an der Karte
  const karten = [...$('setup-map').options].map(o => o.value);
  if (!['0', 'plaettchen', 'marathon'].every(k => karten.includes(k))) throw new Error('Kartenauswahl: ' + karten.join(','));
  if ($('setup-map-row').hidden || $('setup-map').disabled) throw new Error('Kartenwahl im Duell nicht bedienbar');
  if ($('setup-count').value !== '2') throw new Error('Reiche: ' + $('setup-count').value);
  const picks = slots.map(x => x.querySelector('[data-civpick]'));
  // vier Zivilisationen plus „Zufall"
  if (picks.some(p => !p) || picks[0].options.length !== 5)
    throw new Error('Zivilisationsliste hat ' + (picks[0] ? picks[0].options.length : 0) + ' Einträge');
  if ([...picks[0].options].pop().value !== 'zufall') throw new Error('kein Zufall in der Liste');
  /* Dieselbe Zivilisation zweimal: auf der Plättchenkarte wählt jeder Platz frei, auch im Duell
     (Doppelte bekommen Ziffern und eine eigene Farbe). Bis v98 löste der Aufbau die Doppelung
     im Duell trotzdem auf; seit v99 gilt die Regel der Plättchenkarte auch hier. Die feste Karte
     bleibt in der Mehrspieler-Erweiterung auch zu zweit wählbar. */
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  const vorher = [...$('setup-list').children].map(x => x.dataset.civ);
  const erster = $('setup-list').children[0].querySelector('[data-civpick]');
  erster.value = vorher[1]; erster.onchange();
  const now = [...$('setup-list').children].map(x => x.dataset.civ);
  if (now[0] !== now[1]) throw new Error('im Duell keine Doppelten: ' + now.join(','));
  const zurueck = $('setup-list').children[0].querySelector('[data-civpick]');
  zurueck.value = vorher[0]; zurueck.onchange();
  $('setup-map').value = '0'; $('setup-map').onchange();
  if (![...$('setup-list').children][1].querySelector('[data-abil]').options.length)
    throw new Error('keine Fähigkeiten im zweiten Platz');
  console.log('       ' + now.join(' gegen ') + ', Startspieler-Auswahl: ' +
    [...$('setup-start').options].map(o => o.text).join('/'));
  G('setupSetMode')('vier');
  if ($('setup-list').children.length !== 4) throw new Error('Rückschalten auf vier Reiche misslingt');
});
step('Originalkarte ist vorausgewählt', () => {
  const sel = $('setup-map');
  if ($('setup-map-row').hidden) throw new Error('Kartenzeile fehlt bei vier Reichen');
  const chosen = sel.options[sel.selectedIndex >= 0 ? sel.selectedIndex : 0].text;
  if (!/^Originalkarte/.test(chosen)) throw new Error('vorausgewählt ist: ' + chosen);
  console.log('       ' + chosen);
});
step('Kein Regelmodus-Dropdown mehr', () => {
  if ($('setup-rules')) throw new Error('das v2-Dropdown existiert noch');
});
step('v102: Ereignisse und Weltwunder stehen im Aufbau, ab Werk aus – keine Einstellungen mehr', () => {
  if ($('m-options') || $('screen-options')) throw new Error('Einstellungen gibt es noch');
  if ($('setup-events-row').hidden || $('setup-wonders-row').hidden) throw new Error('Ereignis- oder Wunderzeile fehlt im Aufbau');
  if ($('setup-events').checked || $('setup-wonders').checked) throw new Error('ab Werk angehakt');
  if ($('setup-start-row').hidden || $('setup-map-row').hidden) throw new Error('Beginnt oder Karte fehlt');
  if (window.document.querySelector('#screen-setup .hint')) throw new Error('Hinweistexte im Aufbau');
  console.log('       Ereignisse und Weltwunder im Aufbau, ab Werk aus');
});
step('Erweiterungen ankreuzbar (Ereignisse, Weltwunder)', () => {
  if (!$('setup-events') || !$('setup-wonders')) throw new Error('Checkboxen fehlen');
  if (!$('setup-evmode-row').hidden) throw new Error('Ereignisstärke wird ohne Ereignisse gezeigt');
  $('setup-events').checked = true; $('setup-events').onchange();
  if ($('setup-evmode-row').hidden) throw new Error('Ereignisstärke bleibt versteckt');
  const modes = [...$('setup-evmode').options].map(o => o.text);
  if (modes.length !== 2) throw new Error('kein Easy/Hard-Modus');
  $('setup-wonders').checked = true;
  console.log('       ' + modes.join(' · '));
});
step('Fähigkeitswahl je Zivilisation', () => {
  const sels = [...$('setup-list').querySelectorAll('[data-abil]')];
  if (sels.length !== 4) throw new Error('nur ' + sels.length + ' Fähigkeits-Dropdowns');
  // drei Fähigkeiten plus „Zufall"
  if (sels[0].options.length !== 4)
    throw new Error(sels[0].options.length + ' Einträge statt drei Fähigkeiten plus Zufall');
  if ([...sels[0].options].pop().value !== 'zufall') throw new Error('kein Zufall in der Liste');
  // Die KI hat ihre Fähigkeit wie ein Mensch – wählbar
  const kiSlot = $('setup-list').children[1];
  if (kiSlot.querySelector('[data-abil]').disabled) throw new Error('KI-Fähigkeit gesperrt');
  // v102: die Auswahl zeigt Name und Wirkung jeder Fähigkeit, die gewählte markiert
  const k0 = $('setup-list').children[0].querySelector('[data-abilpick]');
  const vorher = sels[0].value;
  k0.onclick();
  const opts = [...$('ov-body').querySelectorAll('[data-k]')];
  if (opts.length !== 4 || opts.filter(o => o.querySelector('small')).length !== 4) throw new Error('Auswahl: ' + opts.length + ' Möglichkeiten');
  if (!opts.find(o => o.dataset.k === vorher).classList.contains('on')) throw new Error('die gewählte ist nicht markiert');
  opts[1].onclick();
  if (sels[0].value !== opts[1].dataset.k || $('overlay').classList.contains('show')) throw new Error('Wahl nicht übernommen');
  if (k0.textContent !== sels[0].selectedOptions[0].text) throw new Error('Knopf zeigt nicht die Wahl: ' + k0.textContent);
  sels[0].value = vorher; sels[0].onchange();
  console.log('       ' + [...sels[0].options].map(o => o.text).join(' · '));
});
step('Spiel starten (mit Ereignissen und Weltwundern)', () => {
  // Seit v99 steht der Startspieler ab Werk auf „Zufällig“ – die folgenden Schritte brauchen den
  // Menschen (Platz 1) am Zug, also wird er hier ausdrücklich gewählt.
  $('setup-start').value = '0'; $('setup-start').onchange();
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (!S.ev || !S.wo) throw new Error('Erweiterungen nicht übernommen');
  console.log('       Ereignis Runde 1: ' + (S.event && S.event.k ? S.event.k : 'keines'));
});
step('Karte gezeichnet', () => {
  const n = $('map').querySelectorAll('[data-r]').length;
  if (n < 100) throw new Error('nur ' + n + ' Felder');
  console.log('       ' + n + ' Felder, ' + $('map').querySelectorAll('circle').length + ' Stadtkreise');
});
step('Feld antippen (Hauptstadt)', () => {
  const S = G('S'), cap = G('capitalOf')(S, S.cur);
  G('tapHex')(cap.r, cap.c);
  if (!$('sheet').classList.contains('open')) throw new Error('Aktionsblatt öffnet nicht');
  console.log('       ' + $('sheet-body').textContent.replace(/\s+/g, ' ').slice(0, 96));
});
step('Stadt wachsen lassen', () => {
  const before = G('popOf')(G('S'), G('S').cur);
  const btns = [...$('sheet-body').querySelectorAll('.opt')].filter(b => !b.disabled);
  if (btns.length) btns[0].onclick();
  console.log('       Bevölkerung ' + before + ' → ' + G('popOf')(G('S'), G('S').cur));
});
step('Freies Feld antippen', () => {
  const S = G('S'), cap = G('capitalOf')(S, S.cur);
  const spot = G('within')(cap.r, cap.c, 4).find(([r, c]) => !G('canFound')(S, S.cur, r, c));
  if (spot) { G('tapHex')(spot[0], spot[1]); console.log('       ' + $('sheet-body').textContent.replace(/\s+/g, ' ').slice(0, 80)); }
});
step('Technologiebogen', () => {
  $('a-tech').onclick();
  const n = $('ov-body').querySelectorAll('.tech').length;
  if (n < 50) throw new Error('nur ' + n + ' Technologien');
  const open = $('ov-body').querySelectorAll('[data-tech]').length;
  console.log('       ' + n + ' Technologien, davon ' + open + ' jetzt erforschbar');
  if (open) $('ov-body').querySelector('[data-tech]').onclick();
});
step('Machtblatt', () => { G('closeModal')(); $('a-power').onclick(); });
step('Protokoll (v102: im Spielmenü ☰)', () => {
  if ($('a-log') || $('a-info')) throw new Error('Welt oder Protokoll noch in der Leiste');
  $('g-menu').onclick(); $('mm-log').onclick();
  if (!/Protokoll/.test($('ov-title').textContent)) throw new Error('kein Protokoll: ' + $('ov-title').textContent);
  G('closeModal')();
});
step('Armee bauen, in der Stadt anwählen und bewegen', () => {
  const S = G('S'), pi = S.cur, cap = G('capitalOf')(S, pi);
  S.players[pi].res.coins = 60;
  const err = G('buildArmy')(S, pi, cap);
  if (err) throw new Error(err);
  const army = S.armies.filter(a => a.owner === pi).pop();
  if (army.r !== cap.r || army.c !== cap.c) throw new Error('Armee steht nicht in der Stadt');
  G('tapHex')(cap.r, cap.c);
  const b = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Armee bewegen/.test(x.textContent));
  if (!b) throw new Error('Armee auf dem Stadtfeld nicht anwählbar');
  b.onclick();
  const ziel = G('neighbors')(cap.r, cap.c).find(([r, c]) => G('canPass')(S, pi, r, c));
  G('tapHex')(ziel[0], ziel[1]);
  if (army.r === cap.r && army.c === cap.c) throw new Error('Armee hat sich nicht bewegt');
  console.log('       Armee von ' + cap.r + '/' + cap.c + ' nach ' + army.r + '/' + army.c);
});
step('Kein Knopf „Armeen" mehr (v79) – Armeen wählt man auf der Karte', () => {
  if ($('a-army')) throw new Error('der Knopf „Armeen" ist noch da');
  if (G('typeof armySheet') !== 'undefined') throw new Error('armySheet gibt es noch');
  const knoepfe = [...$('screen-game').querySelectorAll('.actionbar button')].map(b => b.textContent.trim());
  if (knoepfe.some(t => /Armee/.test(t))) throw new Error('Leiste: ' + knoepfe.join(', '));
  // eine eigene Armee auf freiem Feld: antippen → „Armee bewegen"
  const S = G('S'), pi = S.cur;
  if (AUTO(S.players[pi]) || S.over) return console.log('       kein menschlicher Zug – nur der Knopf geprüft');
  const a = S.armies.find(x => x.owner === pi && !G('cityAt')(S, x.r, x.c) && x.mp > 0);
  if (!a) return console.log('       Leiste ohne „Armeen" (' + knoepfe.length + ' Knöpfe), keine freie Armee zum Antippen');
  G('tapHex')(a.r, a.c);
  const b = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Armee bewegen/.test(x.textContent));
  if (!b || b.disabled) throw new Error('Armee auf der Karte nicht anwählbar');
  b.onclick();
  if (G('ui').army !== a) throw new Error('Armee nicht ausgewählt');
  G('ui').army = null; G('redraw')();
  console.log('       Leiste: ' + knoepfe.join(' · ') + ' · Armee auf ' + a.r + '/' + a.c + ' über die Karte gewählt');
});
step('Welt-Ansicht zeigt Ereignis und Weltwunder', () => {
  const S = G('S');
  while (AUTO(S.players[S.cur]) && !S.over && $('bot-next')) $('bot-next').onclick();
  if (S.over) return console.log('       Spiel schon entschieden – übersprungen');
  $('hud-civ').onclick();                // v102: der Reichsname (▾) öffnet die Welt
  const txt = $('ov-body').textContent.replace(/\s+/g, ' ');
  if (!/Weltwunder|Ereignis/.test(txt)) throw new Error('Welt-Ansicht ohne Inhalt');
  G('closeModal')(); $('hud-pop').onclick();   // ebenso die Bevölkerung
  if (!$('overlay').classList.contains('show')) throw new Error('Bevölkerung öffnet die Welt nicht');
  console.log('       ' + txt.slice(0, 90));
  G('closeModal')();
});
step('Weltwunder in der Stadt bauen', () => {
  const S = G('S'), pi = S.cur, cap = G('capitalOf')(S, pi);
  if (!cap || AUTO(S.players[pi])) return console.log('       kein menschlicher Zug – übersprungen');
  S.players[pi].res.coins = 200;
  G('tapHex')(cap.r, cap.c);
  const b = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Weltwunder bauen/.test(x.textContent));
  if (!b) throw new Error('kein Weltwunder-Knopf im Stadtblatt');
  if (b.disabled) throw new Error('Weltwunder-Knopf gesperrt trotz Münzen');
  b.onclick();
  const opts = [...$('sheet-body').querySelectorAll('[data-w]')].filter(x => !x.disabled);
  if (!opts.length) throw new Error('keine baubaren Wunder angeboten');
  const before = S.wonders.length;
  opts[0].onclick();
  if (S.wonders.length !== before + 1) throw new Error('Wunder nicht gebaut');
  console.log('       gebaut: ' + G('WONDER_BY_KEY')[S.wonders[before].k].n +
    ' · Marker auf der Karte: ' + $('map').querySelectorAll('rect').length);
  G('closeModal')(); G('closeSheet')();
});
step('Nahrungsfenster: Bevölkerungskosten aus Münzen bestreiten', () => {
  const S = G('S'), pi = S.cur, p = S.players[pi];
  if (AUTO(p)) return console.log('       kein menschlicher Zug – übersprungen');
  p.techs.massenmedien = true;
  // Lage von Hand stellen: Saldo −3, Bevölkerung isst 5
  p.res.coins = 12; p.res.food = 0; p.foodDeficit = 3; p.foodRaw = -3;
  p.popFood = 5; p.popCovered = 0; p.popCoveredBy = { sci: 0, coins: 0 };
  p.popSpent = { sci: 0, coins: 0 }; p.popDefPart = 0;
  $('hud-feed').onclick();
  const txt = $('sheet-body').textContent;
  if (!/Das Land produziert/.test(txt)) throw new Error('keine Produktionszeile');
  if (!/Die Bevölkerung isst/.test(txt)) throw new Error('keine Kostenzeile');
  const b = [...$('sheet-body').querySelectorAll('[data-k]')];
  if (!b.length) throw new Error('kein Deckungsknopf');
  // größten Knopf wählen: deckt alles, was die Bevölkerung isst
  b.sort((x, y) => +y.dataset.n - +x.dataset.n)[0].onclick();
  if (p.popCovered !== 5) throw new Error('nicht voll gedeckt: ' + p.popCovered);
  if (p.foodDeficit !== 0) throw new Error('Defizit nicht gedeckt');
  if (p.res.food !== 2) throw new Error('falsche Nahrung: ' + p.res.food + ' statt 2');
  // eine Münze deckt drei (v66) – fünf offene Kosten brauchen also zwei Münzen
  if (p.res.coins !== 10) throw new Error('falscher Münzabzug: ' + p.res.coins);
  // Zurücknehmen muss angeboten werden und wirken
  const zurueck = $('sheet-body').querySelector('[data-back]');
  if (!zurueck) throw new Error('kein Rücknahmeknopf');
  zurueck.onclick();
  if (p.popCovered !== 0 || p.res.coins !== 12)
    throw new Error('Rücknahme unvollständig: ' + p.popCovered + '/' + p.res.coins);
  console.log('       Land 2, isst 5 → voll gedeckt für 2 Münzen: 2 Nahrung, 10 Münzen; Rücknahme klappt');
  G('closeSheet')();
});
step('Gentechnik: Nahrung im Einkommen UND Füttern 1:1 im Blatt', () => {
  const S = G('S'), p = G('P')(S);
  if (AUTO(p)) return console.log('       kein menschlicher Zug – übersprungen');
  const hatteMM = !!p.techs.massenmedien, hatteGT = !!p.techs.gentechnik;
  /* Ereignisse für die Messung stummschalten: läuft gerade eine Hungersnot, produziert
     niemand Nahrung – dann wäre auch der Gentechnik-Posten korrekt 0 und der Vergleich
     unten schlüge grundlos an. Genau daran lag ein sporadischer Fehlschlag. */
  const stumm = S.evMuted;
  S.evMuted = true;
  const cap = G('capitalOf')(S, S.cur), popVorher = cap ? cap.pop : null;
  if (cap) cap.pop = Math.max(cap.pop, 12);   // genug Wissenschaft, damit der Posten greift
  delete p.techs.massenmedien;
  p.techs.gentechnik = true;
  const mit = G('income')(S, S.cur).food;
  delete p.techs.gentechnik;
  const basis = G('income')(S, S.cur).food, wiss = G('income')(S, S.cur).sci;
  p.techs.gentechnik = true;
  const je = G('GENE_SCI_PER_FOOD');
  if (cap) cap.pop = popVorher;
  S.evMuted = stumm;
  const ohne = mit;
  if (mit - basis !== Math.floor(wiss / je))
    throw new Error('Einkommensposten falsch: ' + (mit - basis) + ' statt ' + Math.floor(wiss / je));
  if (mit - basis < 1) throw new Error('Posten bleibt 0, die Probe sagt dann nichts');
  // und daneben steht die Wissenschaft weiter als Futterquelle im Blatt
  p.res.sci = 20; p.res.food = 0; p.foodDeficit = 0; p.foodRaw = 0;
  p.popFood = 4; p.popCovered = 0; p.popCoveredBy = { sci: 0, coins: 0 };
  p.popSpent = { sci: 0, coins: 0 }; p.popDefPart = 0;
  G('foodSheet')();
  const b = [...$('sheet-body').querySelectorAll('[data-k="sci"]')];
  if (!b.length) throw new Error('Wissenschaft wird nicht als Quelle angeboten');
  b.sort((x, y) => +y.dataset.n - +x.dataset.n)[0].onclick();
  if (p.popCovered !== 4) throw new Error('nicht voll gedeckt: ' + p.popCovered);
  if (p.res.sci !== 16) throw new Error('kein 1:1-Abzug: ' + p.res.sci + ' statt 16');
  G('closeSheet')();
  // Lage hinterlassen, wie sie war – die folgenden Schritte rechnen damit weiter
  if (hatteMM) p.techs.massenmedien = true;
  if (!hatteGT) delete p.techs.gentechnik;
  console.log('       Einkommen +' + (ohne - basis) + ' 🌾 aus ' + wiss +
    ' Wissenschaft · und 4 Kosten für 4 Wissenschaft gedeckt');
});
step('Sklaverei wird im Techbogen als obsolet markiert', () => {
  const S = G('S'), pi = S.cur;
  S.players[pi].techs.sklaverei = true; S.players[pi].techs.robotik = true;
  $('a-tech').onclick();
  const tile = [...$('ov-body').querySelectorAll('.tech')].find(t => /Sklaverei/.test(t.textContent));
  if (!tile.classList.contains('obsolete')) throw new Error('keine Obsoleszenz-Markierung');
  if (!/obsolet/.test(tile.textContent)) throw new Error('kein Hinweistext');
  console.log('       ' + tile.textContent.replace(/\s+/g, ' ').trim().slice(0, 60));
  G('closeModal')();
});
/* v105 (Anweisung des Autors): Internet, Spionage und Kundschafterei sind je eine Kopie je Runde,
   unabhängig voneinander. Eine Zeile je Technologie, rechts je offenem Weg sein Preis als Knopf;
   ein genutzter Weg verschwindet aus allen Zeilen. */
step('v105: Kopieren – je Weg eine Kopie je Runde, die Preise als Knöpfe in der Zeile', () => {
  const S = G('S'), pi = S.players.findIndex(q => q.kind === 'human'), p = S.players[pi];
  const o = (pi + 1) % S.players.length, cur = S.cur;
  const merk = { techs: Object.assign({}, p.techs), res: Object.assign({}, p.res), fremd: Object.assign({}, S.players[o].techs), copied: p.copied };
  const geld = n => G('costText')({ coins: n }, n + '🪙');
  try {
    S.cur = pi;
    ['internet', 'spionage', 'kundschafterei'].forEach(k => { p.techs[k] = true; });
    ['eisenverarbeitung', 'taktik', 'astronomie'].forEach(k => { S.players[o].techs[k] = true; delete p.techs[k]; });
    p.res = { sci: 0, food: 0, coins: 3 }; delete p.copied;   // nichts, was in Münzen einspringt
    G('redraw')(); $('a-abil').onclick();
    const preise = k => {
      const b = $('sheet-body').querySelector(`.copy-row [data-act$=":${k}"]`);
      return b ? [...b.closest('.copy-row').querySelectorAll('button')].map(x => x.textContent + (x.disabled ? ' (aus)' : '')).join(' · ') : '–';
    };
    const tippe = act => { const b = $('sheet-body').querySelector(`[data-act="${act}"]`); if (!b) throw new Error('kein Knopf ' + act); b.onclick(); };
    const stand = () => ['eisenverarbeitung', 'taktik', 'astronomie'].map(k => k + ': ' + preise(k)).join(' | ');
    const a = stand();
    if (a !== `eisenverarbeitung: gratis · ${geld(2)} · 4🪙 (aus) | taktik: gratis · ${geld(1)} · ${geld(2)} | astronomie: gratis · ${geld(2)} · 4🪙 (aus)`)
      throw new Error('drei Wege, 3 Münzen: ' + a);
    tippe('kopie:kundschafterei:taktik');                 // 2 Münzen, Kundschafterei ist verbraucht
    const b = stand();
    if (b !== 'eisenverarbeitung: gratis · 2🪙 (aus) | taktik: – | astronomie: gratis · 2🪙 (aus)') throw new Error('nach Kundschafterei: ' + b);
    tippe('kopie:internet:astronomie');                   // gratis, Internet ist verbraucht
    p.res = { sci: 0, food: 0, coins: 5 }; G('redraw')(); G('abilSheet')();
    const c = stand();
    if (c !== `eisenverarbeitung: ${geld(2)} | taktik: – | astronomie: –`) throw new Error('nach dem Internet: ' + c);
    tippe('kopie:spionage:eisenverarbeitung');
    if (!['taktik', 'astronomie', 'eisenverarbeitung'].every(k => p.techs[k]) || p.res.coins !== 3) throw new Error('Kopien oder Münzen falsch: ' + p.res.coins);
    if ($('sheet-body').querySelector('.copy-row') || !/Diese Runde schon kopiert/.test($('sheet-body').textContent)) throw new Error('nach drei Kopien noch Zeilen');
    console.log('       ' + a.replace(/\s+/g, ' ') + '  →  drei Kopien in einer Runde, danach „Diese Runde schon kopiert."');
  } finally {
    G('closeSheet')();
    p.techs = merk.techs; p.res = merk.res; S.players[o].techs = merk.fremd; p.copied = merk.copied; S.cur = cur;
    G('redraw')();
  }
});
step('Internet: Gratiskopie unter „Fähigkeiten" (v87; bis v86 im Technologiebogen)', () => {
  const S = G('S'), pi = S.cur;
  S.players[pi].techs.internet = true;
  const other = (pi + 1) % S.players.length;
  S.players[other].techs.stadtmauern = true;
  delete S.players[pi].techs.stadtmauern;
  // Im Bogen steht kein Kopieren mehr
  $('a-tech').onclick();
  if ($('ov-body').querySelector('[data-copy]') || /Technologien kopieren/.test($('ov-body').textContent))
    throw new Error('der Technologiebogen bietet noch Kopieren an');
  G('closeModal')();
  G('redraw')();
  if ($('a-abil-n').hidden || +$('a-abil-n').textContent < 1) throw new Error('keine Zahl an „Fähigkeiten" trotz Gratiskopie');
  $('a-abil').onclick();
  /* Seit v105 eine Zeile je Technologie mit ihrer Wirkung (bis v72 stand dort nur „Internet ·
     Gratiskopie"), rechts je offenem Weg der Preis als Knopf – beim Internet „gratis",
     hervorgehoben, Name des Wegs als title. */
  const frei = $('sheet-body').querySelector('[data-act="kopie:internet:stadtmauern"]');
  if (!frei) throw new Error('keine Gratiskopie für Stadtmauern');
  if (!frei.classList.contains('free')) throw new Error('Gratiskopie nicht als kostenlos hervorgehoben');
  const zeile = frei.closest('.copy-row');
  const eff = zeile.querySelector('small').childNodes[0].textContent.trim();
  const soll = G('techEffect')(G('TECH_BY_KEY').stadtmauern, S);
  if (eff !== soll) throw new Error('Gratiskopie zeigt „' + eff + '" statt der Wirkung „' + soll + '"');
  if (frei.textContent !== 'gratis' || frei.title !== 'Internet') throw new Error('Preisknopf: „' + frei.textContent + '", title ' + frei.title);
  if (zeile.querySelectorAll('button').length !== 1) throw new Error('nur Internet: ein Preisknopf je Zeile');
  if (!zeile.querySelector('.owner-mark.has')) throw new Error('nicht zu sehen, wer sie hat');
  // auf Englisch: „free" und die englische Wirkung
  G('closeSheet')(); G('switchLang')('en'); $('a-abil').onclick();
  const freiEn = $('sheet-body').querySelector('[data-act="kopie:internet:stadtmauern"]');
  const effEn = freiEn.closest('.copy-row').querySelector('small').childNodes[0].textContent.trim();
  if (effEn !== 'Cities have +5 defence' || freiEn.textContent !== 'free') throw new Error('englisch: „' + effEn + '", „' + freiEn.textContent + '"');
  G('closeSheet')(); G('switchLang')('de'); $('a-abil').onclick();
  console.log('       Zeile: „' + eff + '" · Preis „gratis" · englisch „' + effEn + '", „free"');
  $('sheet-body').querySelector('[data-act="kopie:internet:stadtmauern"]').onclick();
  if (!G('has')(S.players[pi], 'stadtmauern')) throw new Error('Kopie nicht übernommen');
  if ($('sheet-body').querySelector('[data-act^="kopie:internet:"]')) throw new Error('zweite Gratiskopie in derselben Runde');
  if (!/Diese Runde schon kopiert/.test($('sheet-body').textContent)) throw new Error('kein Hinweis, dass diese Runde kopiert ist');
  G('closeSheet')();
});
step('Sklaverei- und Kolonialismus-Buttons erscheinen', () => {
  const S = G('S'), pi = S.cur, cap = G('capitalOf')(S, pi);
  // Sklaverei ist ab der Moderne obsolet – für diesen Test die Moderne-Techs entfernen
  const modern = G('TECHS').filter(t => t.age === 3 && S.players[pi].techs[t.k]).map(t => t.k);
  modern.forEach(k => delete S.players[pi].techs[k]);
  S.players[pi].techs.sklaverei = true; S.players[pi].techs.kolonialismus = true;
  cap.pop = 3; S.players[pi].res.coins = 30;
  G('tapHex')(cap.r, cap.c);
  const acts = [...$('sheet-body').querySelectorAll('.opt')].map(b => b.textContent);
  if (!acts.some(t => /opfern/i.test(t))) throw new Error('kein Sklaverei-Button');
  // mit einer Technologie der Moderne muss der Knopf verschwinden
  S.players[pi].techs.robotik = true;
  G('tapHex')(cap.r, cap.c);
  const acts2 = [...$('sheet-body').querySelectorAll('.opt')].map(b => b.textContent);
  if (acts2.some(t => /opfern/i.test(t))) throw new Error('Sklaverei ab Moderne noch anklickbar');
  console.log('       Stadtaktionen sichtbar: ' + acts.length + ', ab Moderne ohne Opfern-Knopf');
});
step('Atomwaffen: Knopf vorhanden und wirksam', () => {
  const S = G('S');
  S.players[S.cur].techs.atomwaffen = true;
  const cap = G('capitalOf')(S, S.cur);
  const spot = G('neighbors')(cap.r, cap.c).find(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
  S.armies.push({ id: 9999, owner: (S.cur + 1) % S.players.length, r: spot[0], c: spot[1], mp: 0, born: 0 });
  // Läuft gerade das Ereignis Atomwaffenproteste, muss der Knopf gesperrt sein
  if (S.nukeBan) {
    G('tapHex')(spot[0], spot[1]);
    const locked = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Atomschlag/.test(x.textContent));
    if (!locked || !locked.disabled) throw new Error('Atomschlag trotz Atomwaffenprotesten möglich');
    console.log('       Atomwaffenproteste aktiv: Knopf korrekt gesperrt');
    S.nukeBan = false;   // für den eigentlichen Test aufheben
  }
  G('tapHex')(spot[0], spot[1]);
  const b = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Atomschlag/.test(x.textContent));
  if (!b) throw new Error('kein Atomschlag-Knopf im Aktionsblatt');
  if (b.disabled) throw new Error('Atomschlag-Knopf ohne Grund gesperrt');
  b.onclick();
  if (S.armies.some(a => a.id === 9999)) throw new Error('Armee wurde nicht zerstört');
  const again = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Atomschlag/.test(x.textContent));
  console.log('       Armee zerstört; zweiter Einsatz in derselben Runde ' +
    (again && again.disabled ? 'gesperrt' : 'NICHT gesperrt'));
});
step('Info-Sheet lässt sich schließen (Punkt 4)', () => {
  const cap = G('capitalOf')(G('S'), G('S').cur);
  G('tapHex')(cap.r, cap.c);
  if (!$('sheet').classList.contains('open')) throw new Error('Sheet öffnet nicht');
  if (!$('sheet-close')) throw new Error('kein Schließen-Knopf im Sheet');
  $('sheet-close').onclick();
  if ($('sheet').classList.contains('open')) throw new Error('Sheet lässt sich nicht schließen');
});
step('Technologiebogen zeigt, wer welche Tech hat (Punkt 2)', () => {
  const S = G('S'), pi = S.cur;
  S.players[pi].techs.schrift = true;
  S.players[(pi + 1) % S.players.length].techs.schrift = true;
  $('a-tech').onclick();
  const tile = [...$('ov-body').querySelectorAll('.tech')].find(t => /Schrift/.test(t.textContent));
  const marks = tile.querySelectorAll('.owner-mark');
  if (marks.length < 2) throw new Error('Besitzer-Marker fehlen');
  if (!tile.querySelector('.owner-mark.self')) throw new Error('eigenes Reich nicht hervorgehoben');
  console.log('       ' + marks.length + ' Reiche auf der Schrift-Kachel markiert');
  G('closeModal')();
});
step('Ertragsübersicht im Forschungsbogen (Punkt 2)', () => {
  const S = G('S'), pi = S.cur;
  G('capitalOf')(S, pi).pop = 3;
  $('a-tech').onclick();
  const panel = $('ov-body').querySelector('.yield-panel');
  if (!panel) throw new Error('keine Ertragsübersicht');
  const rows = panel.querySelectorAll('.yrow');
  if (rows.length < 2) throw new Error('Übersicht hat zu wenige Zeilen');
  if (!$('overlay').classList.contains('wide')) throw new Error('Modal nicht verbreitert');
  // die Summe muss dem Einkommen entsprechen
  const inc = G('income')(S, pi);
  console.log('       ' + rows.length + ' Zeilen · Summe ' + [inc.sci, inc.food, inc.coins].join('/'));
  G('closeModal')();
});
step('Bot-Fenster zeigt Einträge auch bei vollem Log (Bugfix)', () => {
  const S = G('S');
  for (let i = 0; i < 650; i++) G('log')(S, 'roll', 'Füller ' + i);
  if (S.log.length !== 600) throw new Error('Log nicht gekappt');
  zugEnde();                       // Bots laufen
  if (AUTO(S.players[S.cur])) {
    const lines = $('sheet-body').querySelectorAll('.logline').length;
    if (lines === 0) throw new Error('Bot-Fenster leer trotz Aktionen (der alte Bug)');
    console.log('       Bot-Fenster: ' + lines + ' Zeilen bei vollem Log');
    // die Runde zu Ende klicken
    let g = 0;
    while (AUTO(S.players[S.cur]) && !S.over && g++ < 6 && $('bot-next')) $('bot-next').onclick();
  }
});
step('Bot-Zug: nur „Weiter" führt weiter (Punkt 5)', () => {
  const S = G('S');
  zugEnde();                       // menschlichen Zug beenden → Bots laufen
  let guard = 0;
  while (AUTO(S.players[S.cur]) && !S.over && guard++ < 6) {
    if (!$('bot-next')) throw new Error('kein Weiter-Knopf im Bot-Sheet');
    if (!G('ui').botLock) throw new Error('Sheet ist während Bot-Zug nicht gesperrt');
    G('closeSheet')();                         // darf nichts bewirken
    if (!$('sheet').classList.contains('open')) throw new Error('Sheet ließ sich trotz Sperre schließen');
    $('bot-next').onclick();
  }
  if (G('ui').botLock) throw new Error('Sperre nach Bot-Runde nicht aufgehoben');
});
step('Zug beenden + Bot-Züge', () => {
  for (let i = 0; i < 8 && !G('S').over; i++) {
    zugEnde();
    let guard = 0;
    while (AUTO(G('S').players[G('S').cur]) && !G('S').over && guard++ < 6) {
      const next = $('bot-next'); if (!next) break; next.onclick();
    }
  }
  console.log('       Runde ' + G('S').round + ' · Bevölkerung ' +
    G('S').players.map((p, i) => G('popOf')(G('S'), i)).join('/') +
    (G('S').over ? ' · ' + G('S').over.how : ''));
});
step('Spielstand speicherbar', () => { JSON.parse(JSON.stringify(G('S'))); });
step('Karteneditor', () => {
  G('show')('screen-editor'); G('editorScreen')();
  window.__set('edTool', 'B'); G('edTap')(8, 8);
  if (G('editMap').rows[8][8] !== 'B') throw new Error('Gelände nicht gesetzt');
  window.__set('edTool', 'spawn:1'); G('edTap')(8, 9);
  if (G('editMap').spawns[1][1] !== 9) throw new Error('Startpunkt nicht gesetzt');
});

/* ================================================ Die sieben Designänderungen
   Frisches Spiel: die Läufe davor enden im Siegbildschirm oder bei einem Bot. */
/* Ein frisches Spiel für die folgenden Prüfungen: vier Reiche, Originalkarte, Platz 1
   Mensch. Modus und Karte werden ausdrücklich gesetzt – vorherige Schritte hinterlassen
   ihre Wahl, und mit der Plättchenkarte käme statt eines Spiels die Legephase. */
const frischesSpiel = () => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  $('setup-start').value = '0'; $('setup-start').onchange();
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (!$('screen-game').classList.contains('show')) throw new Error('kein Spielbildschirm');
  if (S.over) throw new Error('frisches Spiel ist schon entschieden');
  if (G('P')(S).kind === 'bot') throw new Error('frisches Spiel beginnt mit einem Bot');
};
step('Karte: kein Zoomen und Schieben mehr, Treffer direkt auf dem Feld', () => {
  frischesSpiel();
  if (G('typeof view') !== 'undefined') throw new Error('Ansichts-Zustand noch vorhanden');
  if (G('typeof attachGestures') !== 'undefined') throw new Error('Gestenerkennung noch vorhanden');
  const svg = $('map');
  if (!svg.getAttribute('viewBox')) throw new Error('keine viewBox – Karte wird nicht eingepasst');
  const world = svg.querySelector('#world');
  if (world && world.getAttribute('transform')) throw new Error('Weltgruppe ist verschoben/skaliert');
  // Klick auf ein Sechseck wählt genau dieses Feld – ohne Koordinatenrechnung
  const S = G('S'); const cap = G('capitalOf')(S, S.cur);
  if (!cap) throw new Error('keine Hauptstadt');
  const poly = svg.querySelector(`[data-r="${cap.r}"][data-c="${cap.c}"]`);
  if (!poly) throw new Error('Feld nicht im SVG');
  poly.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const sel = G('ui').sel;
  if (!sel || sel[0] !== cap.r || sel[1] !== cap.c) throw new Error('Klick wählt das falsche Feld');
  G('closeSheet')();
  console.log('       viewBox gesetzt, Klick trifft ' + sel.join('/'));
});
step('Aktionsleiste bleibt bedienbar, solange ein Blatt offen ist (Punkt 3)', () => {
  frischesSpiel();
  const S = G('S');
  const cap = G('capitalOf')(S, S.cur);
  G('tapHex')(cap.r, cap.c);
  if (!$('sheet').classList.contains('open')) throw new Error('Blatt öffnet nicht');
  if (window.document.body.classList.contains('blocked'))
    throw new Error('Blatt sperrt die Aktionsleiste weiterhin');
  const aus = [...$('screen-game').querySelectorAll('.actionbar button')].filter(b => b.disabled).map(b => b.id);
  if (aus.length) throw new Error('Menüpunkte gesperrt: ' + aus.join(', '));
  G('closeSheet')();
  // Das Bot-Fenster sperrt weiterhin – dort führt nur „Weiter" weiter
  G('ui').botLock = true; G('lockBar')();
  if (!window.document.body.classList.contains('blocked'))
    throw new Error('Bot-Fenster sperrt die Leiste nicht mehr');
  G('ui').botLock = false; G('lockBar')();
  console.log('       Blatt offen, alle ' + $('screen-game').querySelectorAll('.actionbar button').length + ' Menüpunkte frei');
});
step('v102: Kopfzeile – Bevölkerung als erstes Kästchen, Balken bis zur Siegschwelle', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur;
  G('redraw')();
  const mine = G('popOf')(S, pi), all = G('worldPop')(S), o = G('victoryOption')(S, S.players[pi]);
  if ($('hud-popn').textContent !== `${mine}/${all}`) throw new Error('Bevölkerung: ' + $('hud-popn').textContent);
  if (Math.abs(parseFloat($('hud-popf').style.width) - 100 * mine / all) > 0.01) throw new Error('Balken: ' + $('hud-popf').style.width);
  if (Math.abs(parseFloat($('hud-popk').style.left) - 100 * o.frac) > 0.01) throw new Error('Siegstrich: ' + $('hud-popk').style.left);
  if (!/^Runde \d+/.test($('hud-round').textContent) || /Bevölkerung/.test($('hud-round').textContent))
    throw new Error('Rundenzeile: ' + $('hud-round').textContent);
  // mit Theologie rückt der Strich nach links
  S.players[pi].techs.theologie = true; G('redraw')();
  const o2 = G('victoryOption')(S, S.players[pi]);
  if (!(o2.frac < o.frac) || Math.abs(parseFloat($('hud-popk').style.left) - 100 * o2.frac) > 0.01) throw new Error('Theologie: ' + $('hud-popk').style.left);
  delete S.players[pi].techs.theologie; G('redraw')();
  console.log('       ' + $('hud-popn').textContent + ' · Strich bei ' + o.label);
});
step('v102: fünf Kästchen ohne Beschriftung – Bevölkerung, Wissenschaft, Nahrung, Münzen, Macht', () => {
  const res = $('screen-game').querySelectorAll('.hud-res .res');
  if (res.length !== 5) throw new Error(res.length + ' statt 5 Kästchen');
  if ($('screen-game').querySelector('.hud-res u')) throw new Error('Beschriftungen stehen noch da');
  const werte = [...res].map(r => r.querySelector('b') && r.querySelector('b').id);
  const want = ['hud-popn', 'hud-sci', 'hud-food', 'hud-coins', 'hud-power'];
  if (JSON.stringify(werte) !== JSON.stringify(want)) throw new Error('falsche Reihenfolge: ' + werte.join(','));
  if ($('hud-name').querySelector('.hud-abil')) throw new Error('Fähigkeit steht noch in der Kopfzeile');
  if ($('screen-game').querySelectorAll('.actionbar .btn').length !== 5) throw new Error('nicht fünf Knöpfe in der Leiste');
});
step('Feldblatt: Feldertrag klein, gegründet wird nur noch über die Leiste (v75)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, cap = G('capitalOf')(S, pi);
  // Nahrung großzügig setzen: sonst hängt der Test davon ab, wie viel das ausgewürfelte
  // Startreich in Runde 1 gerade übrig hat – das schlug in 4 von 8 Läufen fehl.
  G('P')(S).res.food = 40;
  const gut = G('within')(cap.r, cap.c, 7).find(([r, c]) => !G('canFound')(S, pi, r, c));
  if (!gut) throw new Error('kein gründbares Feld trotz 40 Nahrung');
  G('tapHex')(gut[0], gut[1]);
  // Feldertrag steht klein in der Unterzeile, nicht als eigenes Kästchen
  const sub = $('sheet-body').querySelector('p.sub');
  if (!sub || !/Feld \d+\/\d+ · Ertrag /.test(sub.textContent))
    throw new Error('Feldertrag steht nicht klein in der Unterzeile: ' + (sub && sub.textContent));
  // Kein Gründen im Feldblatt mehr – nur ein Satz, wo es langgeht
  if ($('sheet-body').querySelector('[data-label="Stadt gründen"], [data-label="Hier gründen"]'))
    throw new Error('das Feldblatt bietet noch Gründen an');
  if ($('sheet-body').querySelectorAll('.tile-facts').length)
    throw new Error('das Feldblatt zeigt noch den Siedelertrag');
  if (!/Stadt gründen/.test($('sheet-body').textContent)) throw new Error('kein Hinweis auf die Leiste');
  G('closeSheet')();
  console.log('       Feldblatt ' + gut.join('/') + ': Ertrag klein, kein Gründen, Hinweis auf die Leiste');
});
step('Gründungsmodus: Kosten auf der Karte, Blatt mit Siedelertrag, danach wieder aus (v75)', () => {
  const S = G('S'), pi = S.cur, cap = G('capitalOf')(S, pi), p = G('P')(S);
  p.res.food = 40;
  $('a-found').onclick();
  if (G('ui').mode !== 'found') throw new Error('Modus geht nicht an');
  if (!$('a-found').classList.contains('on')) throw new Error('Knopf zeigt den Modus nicht');
  // Karte: jedes echte Feld ist genau eines – Kosten, knapp oder abgeblendet
  const marks = new Map([...$('map').querySelectorAll('[data-found]')].map(e => [e.getAttribute('data-rc'), e]));
  let ja = 0, nein = 0, falsch = [];
  S.map.rows.forEach((row, r) => [...row].forEach((t, c) => {
    if (G('isOff')(t)) return;
    const m = marks.get(r + '/' + c);
    const platz = !G('foundSiteError')(S, pi, r, c);
    if (!m) return falsch.push(r + '/' + c + ' ohne Markierung');
    const art = m.getAttribute('data-found');
    if (platz !== (art !== 'nein')) falsch.push(r + '/' + c + ' ' + art);
    if (platz) {
      ja++;
      const kosten = G('foundCost')(S, pi, r, c);
      if (m.nextSibling.textContent !== String(kosten)) falsch.push(r + '/' + c + ' Kosten ' + m.nextSibling.textContent);
      if ((art === 'knapp') !== (G('available')(S, pi, 'food') < kosten)) falsch.push(r + '/' + c + ' knapp?');
    } else nein++;
  }));
  if (falsch.length) throw new Error('Markierungen: ' + falsch.slice(0, 4).join(', '));
  // im Gründungsmodus stehen auch die Erträge auf der Karte
  if (!$('map').querySelector('[data-yield]')) throw new Error('keine Erträge im Gründungsmodus');
  // Blatt: gründbares Feld – Siedelertrag und freier Knopf
  const gut = G('within')(cap.r, cap.c, 7).find(([r, c]) => !G('canFound')(S, pi, r, c));
  G('tapHex')(gut[0], gut[1]);
  const facts = $('sheet-body').querySelectorAll('.tile-facts .fact');
  if (facts.length !== 1) throw new Error(facts.length + ' statt 1 Kästchen (Siedelertrag)');
  const g = G('settleGain')(S, pi, gut[0], gut[1]);
  const soll = (g.sci > 0 ? '+' : '') + g.sci + '🔬';
  if (!facts[0].textContent.includes(soll)) throw new Error('Siedelertrag stimmt nicht: erwartet ' + soll);
  const knopf = $('sheet-body').querySelector('[data-label="Hier gründen"]');
  if (!knopf || knopf.disabled) throw new Error('„Hier gründen" fehlt oder ist gesperrt');
  if (!knopf.textContent.includes(G('foundCost')(S, pi, gut[0], gut[1]) + '🌾')) throw new Error('Kosten fehlen am Knopf');
  // Meer und eigene Stadt: kein Siedelertrag, Knopf gesperrt mit Grund
  const meer = G('within')(cap.r, cap.c, 6).find(([r, c]) => G('terrainAt')(S, r, c) === 'M');
  for (const [r, c] of [meer, [cap.r, cap.c]].filter(Boolean)) {
    G('tapHex')(r, c);
    if ($('sheet-body').querySelectorAll('.tile-facts').length) throw new Error(r + '/' + c + ' zeigt einen Siedelertrag');
    const k = $('sheet-body').querySelector('[data-label="Hier gründen"]');
    if (!k || !k.disabled) throw new Error(r + '/' + c + ': Knopf nicht gesperrt');
  }
  // Nur die Nahrung fehlt: Ertrag steht, Knopf gesperrt mit Grund
  p.res.food = 0; p.res.coins = 0;
  G('tapHex')(gut[0], gut[1]);
  if ($('sheet-body').querySelectorAll('.tile-facts').length !== 1) throw new Error('bei knapper Nahrung kein Siedelertrag');
  const k2 = $('sheet-body').querySelector('[data-label="Hier gründen"]');
  if (!k2.disabled || !/Nahrung/.test(k2.textContent)) throw new Error('knappe Nahrung: ' + k2.textContent);
  if ($('map').querySelector(`[data-rc="${gut[0]}/${gut[1]}"][data-found]`).getAttribute('data-found') !== 'knapp')
    throw new Error('knappes Feld nicht rot markiert');
  // Gründen beendet den Modus
  p.res.food = 40;
  G('tapHex')(gut[0], gut[1]);
  $('sheet-body').querySelector('[data-label="Hier gründen"]').onclick();
  const neu = G('cityAt')(S, gut[0], gut[1]);
  if (!neu || neu.owner !== pi) throw new Error('keine Stadt gegründet');
  if (G('ui').mode === 'found' || $('map').querySelector('[data-found]')) throw new Error('Modus bleibt nach dem Gründen an');
  // An und aus über den Knopf, andere Aktionen beenden ihn
  $('a-found').onclick(); $('a-found').onclick();
  if (G('ui').mode === 'found') throw new Error('zweiter Tipp schaltet nicht aus');
  $('a-found').onclick(); $('a-tech').onclick(); G('closeModal')();
  if (G('ui').mode === 'found') throw new Error('Forschen beendet den Modus nicht');
  console.log(`       ${ja} mögliche Plätze, ${nein} abgeblendet · gegründet auf ${gut.join('/')}, Modus danach aus`);
});
step('Erträge: Chips je Feld nur noch im Gründungsmodus, kein eigener Umschalter (v87)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur;
  // Der Umschalter „Erträge" zeigte dasselbe wie der Gründungsmodus – er ist weg, samt Wahl
  if ($('a-yields')) throw new Error('Knopf „Erträge" steht noch in der Leiste');
  if (G('typeof showYields') !== 'undefined' || G('typeof toggleYields') !== 'undefined' || G('typeof viewerOf') !== 'undefined')
    throw new Error('Reste des Umschalters im Code');
  if (G('load')('hochciv.yields') !== null) throw new Error('die alte Wahl liegt noch im Speicher');
  if ($('map').querySelector('[data-yield]')) throw new Error('Chips außerhalb des Gründungsmodus');
  $('a-found').onclick();
  // je Feld genau die Erträge ≠ 0, in der Reihenfolge Wissenschaft, Nahrung, Münzen
  const ist = {};
  $('map').querySelectorAll('[data-yield]').forEach(ch => {
    const k = ch.getAttribute('data-rc');
    (ist[k] = ist[k] || []).push(+ch.getAttribute('data-yield') + ':' + ch.nextSibling.textContent);
  });
  const falsch = [];
  let felder = 0;
  S.map.rows.forEach((row, r) => [...row].forEach((t, c) => {
    if (G('isOff')(t)) return;
    const y = G('tileYieldAt')(S, pi, r, c);
    const soll = G('cityAt')(S, r, c) ? [] : [0, 1, 2].filter(i => y[i] > 0).map(i => i + ':' + y[i]);
    if ((ist[r + '/' + c] || []).join() !== soll.join()) falsch.push(r + '/' + c);
    if (soll.length) felder++;
  }));
  if (falsch.length) throw new Error('Chips falsch auf ' + falsch.slice(0, 5).join(', '));
  $('a-found').onclick();
  if ($('map').querySelector('[data-yield]')) throw new Error('Chips bleiben nach dem Gründungsmodus');
  console.log('       ' + felder + ' Felder mit Chips im Gründungsmodus, sonst keine');
});
step('Machtansicht: Ringe mit einem Teilstück je Punkt, nur solange das Machtblatt offen ist (v75/v76)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S), cap = G('capitalOf')(S, pi);
  const feind = S.players.findIndex((q, i) => i !== pi);
  // eine fremde Armee neben der eigenen Hauptstadt, zwei eigene diagonal gegenüber
  // einer zweiten fremden Armee
  S.armies = S.armies.filter(a => a.owner !== feind);
  const nb = G('neighbors')(cap.r, cap.c).filter(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
  if (nb.length < 2) throw new Error('keine zwei Nachbarfelder frei');
  S.armies.push({ id: 7001, owner: feind, r: nb[0][0], c: nb[0][1], mp: 0, born: 0 });
  // eine eigene Armee daneben: sie trägt den Machtwert zur Verteidigung bei, also muss
  // ein Machtkauf den eigenen Anteil vergrößern
  S.armies.push({ id: 7002, owner: pi, r: nb[1][0], c: nb[1][1], mp: 0, born: 0 });
  p.power = 2; p.res.coins = 40;
  if (G('P')(S).kind === 'bot') throw new Error('Mensch nicht am Zug');
  $('a-power').onclick();
  if (!G('ui').powerView) throw new Error('Machtansicht geht nicht an');
  const ring = tag => [...$('map').querySelectorAll(`[data-power="${tag}"]`)];
  const stadtRing = () => ring('stadt ' + cap.r + '/' + cap.c);
  const view = G('powerView')(S);
  const st = view.cities.find(x => x.city === cap);
  if (!st.atk.length) throw new Error('kein Angreifer an der Hauptstadt erkannt');
  const anteil = () => +stadtRing()[0].getAttribute('data-anteil');
  const soll = st.def / (st.def + st.atk.reduce((s2, a) => s2 + a.v, 0));
  if (stadtRing().length !== 1 + st.atk.length) throw new Error('Stadtring: ' + stadtRing().length + ' Teile');
  if (Math.abs(anteil() - soll) > 0.001) throw new Error('Anteil ' + anteil() + ' statt ' + soll.toFixed(3));
  // jede Stadt und jede Armee trägt einen Ring
  if (S.cities.some(c => !ring('stadt ' + c.r + '/' + c.c).length)) throw new Error('eine Stadt ohne Ring');
  if (S.armies.some(a => !ring('armee ' + a.r + '/' + a.c).length)) throw new Error('eine Armee ohne Ring');
  // v76: ein Teilstück je Punkt – so viele Trennstriche, wie der Ring Punkte hat
  const striche = tag => $('map').querySelectorAll(`[data-strich="${tag}"]`).length;
  const MAX = G('RING_MAX_PUNKTE'), falsch = [];
  const pruefe = (tag, punkte) => {
    const soll = punkte > MAX ? 0 : punkte;
    if (striche(tag) !== soll) falsch.push(`${tag}: ${striche(tag)} Striche, ${punkte} Punkte`);
  };
  const pv = () => G('powerView')(S);
  pv().cities.forEach(x => pruefe('stadt ' + x.city.r + '/' + x.city.c, x.def + x.atk.reduce((s2, a) => s2 + a.v, 0)));
  pv().armies.forEach(x => pruefe('armee ' + x.army.r + '/' + x.army.c, x.pow + x.flank.reduce((s2, f) => s2 + f.v, 0)));
  if (falsch.length) throw new Error('Teilstücke: ' + falsch.slice(0, 3).join(' · '));
  const stueckVorher = striche('stadt ' + cap.r + '/' + cap.c);
  // Macht kaufen: der eigene Anteil wächst sofort
  const a1 = anteil();
  $('sheet-body').querySelector('[data-n="5"]').onclick();
  if (!G('ui').powerView) throw new Error('nach dem Kauf ist die Ansicht weg');
  if (!(anteil() > a1)) throw new Error('eigener Anteil wächst nicht: ' + a1 + ' → ' + anteil());
  const nach = pv().cities.find(x => x.city === cap);
  const punkteNach = nach.def + nach.atk.reduce((s2, a) => s2 + a.v, 0);
  if (striche('stadt ' + cap.r + '/' + cap.c) !== (punkteNach > MAX ? 0 : punkteNach))
    throw new Error('nach dem Kauf: ' + striche('stadt ' + cap.r + '/' + cap.c) + ' Striche, ' + punkteNach + ' Punkte');
  // Das Beispiel aus der Rückmeldung: Verteidigung 1, Angriff 2 → drei Stücke, eines
  // in der Farbe des Verteidigers, zwei in der des Angreifers
  const probe = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
  G('powerRing')(probe, 0, 0, 17, 21.5, [{ v: 1, col: '#111' }, { v: 2, col: '#999' }], 'probe');
  const teile = [...probe.querySelectorAll('[data-anteil]')].map(e => [e.getAttribute('fill'), e.getAttribute('data-anteil')]);
  if (probe.querySelectorAll('[data-strich]').length !== 3) throw new Error('1 gegen 2: nicht drei Stücke');
  if (JSON.stringify(teile) !== JSON.stringify([['#111', '0.333'], ['#999', '0.667']]))
    throw new Error('1 gegen 2: ' + JSON.stringify(teile));
  // Über der Grenze keine Striche je Punkt mehr, nur die Grenzen zwischen den Reichen;
  // bei 0 Punkten ein leerer Ring
  const gross = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
  G('powerRing')(gross, 0, 0, 17, 21.5, [{ v: MAX, col: '#111' }, { v: 1, col: '#999' }], 'gross');
  if (gross.querySelectorAll('[data-strich]').length) throw new Error('über ' + MAX + ' Punkten noch Striche');
  if (gross.querySelectorAll('[data-grenze]').length !== 2) throw new Error('über ' + MAX + ' Punkten: ' + gross.querySelectorAll('[data-grenze]').length + ' Grenzen statt 2');
  const allein = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
  G('powerRing')(allein, 0, 0, 17, 21.5, [{ v: MAX + 5, col: '#111' }], 'allein');
  if (allein.querySelectorAll('[data-strich],[data-grenze]').length) throw new Error('voller Ring über ' + MAX + ': Striche');
  // unter der Grenze liegen die Reichsgrenzen auf Strichen: 1 gegen 2 → Striche bei 0°,
  // 120° (Grenze Verteidiger/Angreifer) und 240°
  const winkel = [...probe.querySelectorAll('[data-strich]')].map(e => Math.round(Math.atan2(+e.getAttribute('x2'), -e.getAttribute('y2')) * 180 / Math.PI));
  if (JSON.stringify(winkel) !== JSON.stringify([0, 120, -120])) throw new Error('1 gegen 2: Striche bei ' + winkel);
  const leer = window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
  G('powerRing')(leer, 0, 0, 17, 21.5, [{ v: 0, col: '#111' }], 'leer');
  if (leer.querySelector('[data-anteil="1"]') || !leer.querySelector('[data-anteil="0"]')) throw new Error('0 Punkte: kein leerer Ring');
  // v102: das Blatt zeigt die Entscheidung – die Legende der Ringe steht in den Regeln
  if ($('sheet-body').querySelector('.power-legend, p.sub')) throw new Error('Erklärtext im Machtblatt');
  if (+$('sheet-body').querySelector('.sheet-now').textContent.match(/\d+/)[0] !== p.power) throw new Error('Macht jetzt fehlt im Kopf');
  G('closeSheet')(); G('rulesModal')();
  if (!/Machtringe auf der Karte/.test($('ov-body').textContent) || !/ein Teilstück je Punkt/.test($('ov-body').textContent)) throw new Error('Legende fehlt in den Regeln');
  G('closeModal')(); $('a-power').onclick();
  // Schließen und Feld antippen beenden die Ansicht
  G('closeSheet')();
  if (G('ui').powerView || $('map').querySelector('[data-power]')) throw new Error('Ringe bleiben nach dem Schließen');
  $('a-power').onclick(); G('tapHex')(cap.r, cap.c);
  if ($('map').querySelector('[data-power]')) throw new Error('Ringe bleiben beim Feldblatt');
  $('a-power').onclick(); $('a-found').onclick();
  if ($('map').querySelector('[data-power]')) throw new Error('Ringe bleiben im Gründungsmodus');
  $('a-found').onclick();
  G('closeSheet')();
  console.log(`       Hauptstadt: Verteidigung ${st.def} gegen ${st.atk.map(a => a.v).join('+')} = ${stueckVorher} Stücke · ` +
    `nach +5 Macht ${punkteNach} · 1 gegen 2 = drei Stücke · Schließen, Feld, Gründungsmodus beenden die Ansicht`);
});
step('Bürgerkrieg: Armee-Knopf ist mit Nahrung + Münzen bedienbar (gemeldeter Fehler)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S), cap = G('capitalOf')(S, pi);
  // Ereignis direkt setzen (setEvent ist ein reiner Testhelfer aus test.js)
  S.ev = S.ev || { mode: 'hard' };
  S.event = { round: S.round, k: 'buergerkrieg', row: 0, col: 0 };
  if (!G('payOpts')(S, pi).foodOk) throw new Error('Bürgerkrieg ist nicht aktiv');
  const cost = G('armyCost')(S, pi);
  // Genau die gemeldete Lage: Münzen allein reichen nicht, zusammen mit Nahrung schon
  const c = Math.floor(cost / 2);
  p.res = { sci: 0, food: cost - c, coins: c };
  if (G('available')(S, pi, 'coins') >= cost)
    throw new Error('Testaufbau untauglich – die Münzen allein reichen schon');
  G('tapHex')(cap.r, cap.c);
  const knopf = [...$('sheet-body').querySelectorAll('.opt')]
    .find(b => /Armee bauen/.test(b.textContent));
  if (!knopf) throw new Error('kein Armee-Knopf im Stadtblatt');
  if (knopf.disabled)
    throw new Error('Armee-Knopf gesperrt, obwohl Nahrung + Münzen reichen');
  knopf.onclick();
  if (!G('armiesOf')(S, pi).length) throw new Error('Armee wurde nicht gebaut');
  // Macht-Blatt muss dieselbe Rechnung machen
  p.res = { sci: 0, food: G('powerPrice')(S, pi) - 1, coins: 1 };
  G('powerSheet')();
  const mk = [...$('sheet-body').querySelectorAll('[data-n]')];
  if (!mk.length) throw new Error('Macht-Blatt bietet nichts an, obwohl Nahrung mitzählt');
  G('closeSheet')();
  console.log('       ' + c + ' Münzen + ' + (cost - c) + ' Nahrung bei Kosten ' + cost + ': Knopf frei');
});
step('Nahrungsfenster geht zu Zugbeginn von selbst auf', () => {
  frischesSpiel();
  const S = G('S'), p = G('P')(S);
  p.techs.massenmedien = true;          // seit v64 die einzige Futtertechnologie
  p.res.coins = Math.max(p.res.coins, 5);
  // Ausgangslage selbst herstellen: popFood hängt am Startspieler und war in etwa
  // einem von fünfzehn Läufen 0 (dann gibt es korrekterweise nichts zu entscheiden).
  p.popFood = 3; p.popCovered = 0; p.popCoveredBy = { sci: 0, coins: 0 };
  p.popSpent = { sci: 0, coins: 0 }; p.popDefPart = 0;
  G('closeSheet')();
  if ($('sheet').classList.contains('open')) throw new Error('Blatt war schon offen');
  G('humanTurnStart')();
  if (!$('sheet').classList.contains('open'))
    throw new Error('Nahrungsfenster geht zu Zugbeginn nicht auf');
  if (!/Nahrung diese Runde/.test($('sheet-body').textContent))
    throw new Error('es ist ein anderes Blatt: ' + $('sheet-body').textContent.slice(0, 40));
  // Ist alles gedeckt, gibt es nichts zu entscheiden – dann bleibt es zu
  p.popCovered = p.popFood;
  G('closeSheet')();
  G('humanTurnStart')();
  if ($('sheet').classList.contains('open'))
    throw new Error('Fenster geht auf, obwohl nichts mehr zu entscheiden ist');
  p.popCovered = 0;
  // Ohne die Techs bleibt es ebenfalls zu
  delete p.techs.gentechnik; delete p.techs.massenmedien;
  G('closeSheet')();
  G('humanTurnStart')();
  if ($('sheet').classList.contains('open'))
    throw new Error('ohne Gentechnik/Massenmedien geht trotzdem ein Blatt auf');
  console.log('       mit Tech und offenen Kosten: geht auf · sonst: bleibt zu');
});
step('Nahrungsfenster deckt nur die echten Kosten, kein Umtausch', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  p.techs.massenmedien = true;
  // Saldo +4, Bevölkerung isst 2: es gibt kein Defizit, aber etwas zu verschieben
  p.res = { sci: 0, food: 4, coins: 50 };
  p.foodRaw = 4; p.foodDeficit = 0;
  p.popFood = 2; p.popCovered = 0; p.popCoveredBy = { sci: 0, coins: 0 };
  p.popSpent = { sci: 0, coins: 0 }; p.popDefPart = 0;
  G('foodSheet')();
  const n = [...$('sheet-body').querySelectorAll('[data-k]')].map(b => +b.dataset.n);
  if (!n.length) throw new Error('nichts angeboten, obwohl Kosten offen sind');
  // Eine Münze deckt fünf, offen sind zwei – mehr als eine Münze darf nicht angeboten werden
  if (Math.max(...n) > 1)
    throw new Error('mehr Münzen angeboten als nötig: ' + n.join(','));
  [...$('sheet-body').querySelectorAll('[data-k]')]
    .sort((x, y) => +y.dataset.n - +x.dataset.n)[0].onclick();
  if (p.res.food !== 6) throw new Error('Nahrung falsch: ' + p.res.food + ' statt 6');
  if (p.res.coins !== 49) throw new Error('Münzen falsch: ' + p.res.coins);
  // Jetzt ist alles gedeckt – kein weiterer Umtausch möglich
  if ($('sheet-body').querySelectorAll('[data-k]').length)
    throw new Error('bietet weiteren Umtausch an, obwohl die Kosten gedeckt sind');
  if (G('coverPop')(S, pi, 'coins', 10) === null)
    throw new Error('coverPop lässt über die Kosten hinaus decken');
  if (p.res.food !== 6) throw new Error('doch mehr Nahrung entstanden');
  G('closeSheet')();
  console.log('       50 Münzen, Kosten 2 → genau 1 Münze einsetzbar, Nahrung 4→6');
});
step('Oxford + Singularität zeigt den Siegbildschirm (gemeldeter Fehler)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  // Alle Voraussetzungen der Singularität erfüllen, dann Oxford auslösen
  G('techPool')(S).forEach(t => { if (t.k !== 'singularitaet') p.techs[t.k] = true; });
  delete p.techs.singularitaet;
  if (!G('singularityReady')(p)) throw new Error('Voraussetzungen nicht erfüllt');
  G('applyWonderEffect')(S, pi, G('capitalOf')(S, pi),
    G('WONDERS').find(w => w.k === 'oxford'));
  G('freePickModal')();
  const btn = [...$('ov-body').querySelectorAll('[data-free]')]
    .find(b => b.dataset.free === 'singularitaet');
  if (!btn) throw new Error('Singularität steht bei Oxford nicht zur Wahl');
  btn.onclick();
  // Seit v51 endet ein Forschungssieg am Rundenende, nicht sofort: angemeldet ja,
  // beendet nein – und die Oberfläche darf trotzdem nicht hängen.
  const S2 = G('S');
  if (S2.over) throw new Error('Forschungssieg beendet das Spiel sofort');
  if (!(S2.claims || []).some(c => c.how.startsWith('Forschungssieg')))
    throw new Error('kein Sieganspruch angemeldet');
  if (S2.endRound !== S2.round) throw new Error('Rundenende nicht vorgemerkt');
  if (!/letzte Runde/.test($('hud-round').textContent))
    throw new Error('die Kopfzeile sagt nicht, dass die Runde die letzte ist');
  // Weiterspielbar: die Aktionsleiste muss bedienbar bleiben, kein Spielende-Fenster
  if ($('a-end').disabled) throw new Error('Aktionsleiste gesperrt – hängengeblieben');
  if ($('overlay').classList.contains('show') && /gewinn/.test($('ov-title').textContent))
    throw new Error('Spielende-Fenster obwohl die Runde noch läuft');
  if ($('overlay').classList.contains('show')) G('closeModal')();
  // Runde über die Oberfläche zu Ende spielen: Zug beenden, Bot-Blätter wegklicken
  let guard = 0;
  while (!G('S').over && guard++ < 60) {
    if ($('bot-next')) { $('bot-next').onclick(); continue; }
    if ($('overlay').classList.contains('show')) { G('closeModal')(); continue; }
    if ($('a-end').disabled) throw new Error('Zugende gesperrt, Runde nicht spielbar');
    zugEnde();
    if ($('ov-title') && $('ov-title').textContent === 'Zug beenden')
      $('overlay').querySelector('.btn.primary, .btn.wide').onclick();
  }
  const S3 = G('S');
  if (!S3.over) throw new Error('das Spiel endet nicht am Rundenende');
  if (S3.over.round !== S2.round) throw new Error('es endet in der falschen Runde');
  // v102: das Ergebnis ist der Titel
  if (!/gewinnt$/.test($('ov-title').textContent)) throw new Error('falsches Fenster: ' + $('ov-title').textContent);
  if (!/Forschungssieg/.test($('ov-body').textContent)) throw new Error('Siegart fehlt');
  console.log('       angemeldet in Runde ' + S2.round + ', entschieden am Rundenende');
});
step('Konfetti beim Sieg – klein und selbsträumend', () => {
  const box = window.document.getElementById('confetti');
  if (!box) throw new Error('kein Konfetti nach dem Sieg');
  const n = box.querySelectorAll('i').length;
  if (n < 10 || n > 80) throw new Error(n + ' Schnipsel – das ist nicht mehr klein');
  const css = fs.readFileSync(__dirname + '/css/style.css', 'utf8');
  if (!/#confetti\{[^}]*pointer-events:none/.test(css))
    throw new Error('Konfetti fängt Berührungen ab – „Zurück zum Menü" wäre blockiert');
  if (!/prefers-reduced-motion[^}]*\{\s*#confetti\{display:none\}/.test(css.replace(/\s+/g, ' ').replace(/ \{/g, '{')))
    console.log('       (Hinweis: reduced-motion-Regel nicht gefunden)');
  // Doppelter Aufruf darf nicht stapeln
  G('confetti')('#123456');
  if (window.document.querySelectorAll('#confetti').length !== 1)
    throw new Error('Konfetti stapelt sich');
  window.document.getElementById('confetti').remove();
  console.log('       ' + n + ' Schnipsel, ohne Berührungsfang, kein Stapeln');
});
step('Eisenbahn ohne Rad lässt sich bauen (gemeldeter Fehler)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  p.techs.eisenbahn = true; delete p.techs.rad;      // genau die gemeldete Lage
  p.res.coins = 50;
  const cap = G('capitalOf')(S, pi);
  const feld = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c));
  if (!feld) throw new Error('kein freies Nachbarfeld');
  G('tapHex')(feld[0], feld[1]);
  const knopf = [...$('sheet-body').querySelectorAll('.opt')]
    .find(b => /Eisenbahn bauen|Straße bauen/.test(b.textContent));
  if (!knopf) throw new Error('kein Bau-Knopf im Blatt, obwohl Eisenbahn erforscht ist');
  if (knopf.disabled) throw new Error('Bau-Knopf gesperrt');
  if (!/Eisenbahn bauen/.test(knopf.textContent))
    throw new Error('bietet die Straße an, die ohne Rad gar nicht baubar ist');
  if (!/2🪙/.test(knopf.textContent))
    throw new Error('falscher Preis: ' + knopf.textContent.replace(/\s+/g, ' '));
  knopf.onclick();
  if (G('roadLevel')(S, feld[0], feld[1]) !== 2)
    throw new Error('keine Eisenbahn entstanden: Stufe ' + G('roadLevel')(S, feld[0], feld[1]));
  // Mit beiden Techs stehen auf einem leeren Feld beide Knöpfe – und zwei Schritte
  // im offenen Blatt kosten zusammen 2, nicht 3.
  const frei = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && G('roadLevel')(S, r, c) === 0);
  if (frei) {
    p.techs.rad = true;
    p.res.coins = 10;
    G('tapHex')(frei[0], frei[1]);
    const wege = () => [...$('sheet-body').querySelectorAll('.opt')]
      .filter(b => /Straße bauen|Eisenbahn bauen/.test(b.textContent));
    if (wege().length !== 2)
      throw new Error(wege().length + ' statt 2 Knöpfe bei beiden Technologien');
    const strasse = wege().find(b => /Straße bauen/.test(b.textContent));
    const bahn = wege().find(b => /Eisenbahn bauen/.test(b.textContent));
    if (!/1🪙/.test(strasse.textContent)) throw new Error('Straße kostet nicht 1');
    if (!/2🪙/.test(bahn.textContent)) throw new Error('Eisenbahn-Direktbau kostet nicht 2');
    strasse.onclick();
    if (p.res.coins !== 9) throw new Error('Straße hat nicht 1 gekostet: ' + p.res.coins);
    // Das Blatt muss sich neu gezeichnet haben – sonst steht dort noch der alte Preis
    const bahn2 = wege().find(b => /Eisenbahn bauen/.test(b.textContent));
    if (!bahn2) throw new Error('kein Ausbau-Knopf nach dem Straßenbau');
    if (!/1🪙/.test(bahn2.textContent))
      throw new Error('der Ausbau zeigt noch den alten Preis: ' + bahn2.textContent.replace(/\s+/g, ' '));
    if (wege().some(b => /Straße bauen/.test(b.textContent)))
      throw new Error('die Straße wird weiterhin angeboten, obwohl sie liegt');
    bahn2.onclick();
    if (p.res.coins !== 8)
      throw new Error('zusammen ' + (10 - p.res.coins) + ' Münzen statt 2');
    if (G('roadLevel')(S, frei[0], frei[1]) !== 2) throw new Error('keine Eisenbahn entstanden');
  }
  // Umgekehrt: nur Rad bietet die Straße an und sperrt danach
  const feld2 = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && G('roadLevel')(S, r, c) === 0);
  if (feld2) {
    delete p.techs.eisenbahn; p.techs.rad = true;
    G('tapHex')(feld2[0], feld2[1]);
    const k2 = [...$('sheet-body').querySelectorAll('.opt')]
      .find(b => /Eisenbahn bauen|Straße bauen/.test(b.textContent));
    if (!/Straße bauen/.test(k2.textContent)) throw new Error('nur Rad bietet nicht die Straße an');
    k2.onclick();
    G('tapHex')(feld2[0], feld2[1]);
    const k3 = [...$('sheet-body').querySelectorAll('.opt')]
      .find(b => /Eisenbahn bauen|Straße bauen/.test(b.textContent));
    if (!k3.disabled) throw new Error('ohne Eisenbahn ist der Ausbau trotzdem freigegeben');
  }
  // Ganz ohne die beiden Technologien gibt es keinen Knopf
  delete p.techs.rad; delete p.techs.eisenbahn;
  const feld3 = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && G('roadLevel')(S, r, c) === 0);
  if (feld3) {
    G('tapHex')(feld3[0], feld3[1]);
    if ([...$('sheet-body').querySelectorAll('.opt')]
      .some(b => /Eisenbahn bauen|Straße bauen/.test(b.textContent)))
      throw new Error('Bau-Knopf ohne jede Wegetechnologie');
  }
  G('closeSheet')();
  console.log('       nur Eisenbahn → „Eisenbahn bauen" für 2🪙, Stufe 2 gesetzt');
});
step('Wachstum: Nahrung und Münzen zählen nicht doppelt (gemeldeter Fehler)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  const cap = G('capitalOf')(S, pi);
  cap.pop = 1; cap.grown = 0; cap.freeUsed = 0; cap.born = -1;
  // Nahrungsgrenze und Ereignisse aus dem Weg räumen – geprüft wird allein, ob das
  // GELD reicht. Ein Ereignis aus einem früheren Test überlebte sonst gelegentlich
  // („Sturmflut: Diese Stadt kann diese Runde nicht wachsen").
  p.techs.gentechnik = true;
  S.event = null; S.ev = null; delete cap.noGrow;
  const blockiert = G('growBlockReason')(S, pi, cap);
  if (blockiert) throw new Error('Wachstum blockiert aus anderem Grund: ' + blockiert);
  const kosten = G('growPrice')(S, pi, cap);
  const kurs = G('rates')(S, pi).coinsToFood;
  // Die Schwelle selbst bestimmen, statt sie anzunehmen: sie hängt an Reich, Kurs
  // und Fähigkeiten. Erwartet wird kosten.coins + kosten.food * kurs.
  let noetig = null;
  for (let m = 0; m <= 20 && noetig === null; m++) {
    p.res = { sci: 0, food: 0, coins: m };
    if (G('canGrow')(S, pi, cap) === null) noetig = m;
  }
  const soll = kosten.coins + kosten.food * kurs;
  if (noetig !== soll)
    throw new Error(`Schwelle ${noetig} statt ${soll} (Kosten ${JSON.stringify(kosten)}, Kurs ${kurs})`);
  // Eine Münze unter der Schwelle: der Knopf muss gesperrt sein
  if (noetig > 0) {
    p.res = { sci: 0, food: 0, coins: noetig - 1 };
    G('closeSheet')(); G('tapHex')(cap.r, cap.c);
    const k = [...$('sheet-body').querySelectorAll('.opt')]
      .find(b => /Bevölkerungswachstum/.test(b.textContent));
    if (!k) throw new Error('kein Wachstumsknopf im Stadtblatt');
    if (!k.disabled)
      throw new Error(`Wachstum freigegeben mit ${noetig - 1} Münzen, nötig sind ${noetig}`);
  }
  // Genau auf der Schwelle: es geht, und alles wird verbraucht
  p.res = { sci: 0, food: 0, coins: noetig };
  G('closeSheet')(); G('tapHex')(cap.r, cap.c);
  const k2 = [...$('sheet-body').querySelectorAll('.opt')]
    .find(b => /Bevölkerungswachstum/.test(b.textContent));
  if (k2.disabled) throw new Error(`mit ${noetig} Münzen bleibt es gesperrt`);
  k2.onclick();
  if (cap.pop !== 2) throw new Error('Stadt ist nicht gewachsen');
  if (p.res.coins !== 0) throw new Error('falscher Abzug: ' + p.res.coins + ' statt 0');
  G('closeSheet')();
  console.log('       Kosten ' + JSON.stringify(kosten) + ' bei Kurs ' + kurs
    + ' → Schwelle ' + noetig + ' Münzen, darunter gesperrt');
});
step('Handelsrouten erscheinen in der Ertragsübersicht (neue Regel)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  p.techs.rad = true; p.techs.eisenbahn = true;
  const cap = G('capitalOf')(S, pi);
  // Nachbarfeld als zweite Stadt, direkt an der Hauptstadt – kürzestmögliche Route
  const nb = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c));
  if (!nb) throw new Error('kein Nachbarfeld für die zweite Stadt');
  S.cities.push({ id: 900, owner: pi, r: nb[0], c: nb[1], pop: 1, cap: false, grown: 0, born: 0 });
  const zeile = () => (G('incomeBreakdown')(S, pi).extra || [])
    .find(e => e.name === 'Handelsrouten');
  if (zeile()) throw new Error('Handelsroute ohne Straße');
  S.roads[G('key')(nb[0], nb[1])] = 1;
  const z1 = zeile();
  if (!z1) throw new Error('Straße erzeugt keine Handelsroute');
  if (JSON.stringify(z1.y) !== '[1,1,1]') throw new Error('falscher Bonus: ' + JSON.stringify(z1.y));
  S.roads[G('key')(nb[0], nb[1])] = 2;
  const z2 = zeile();
  if (JSON.stringify(z2.y) !== '[4,4,4]') throw new Error('Eisenbahn gibt nicht +4 (v96): ' + JSON.stringify(z2.y));
  // Und im Forschungsbogen muss die Zeile sichtbar sein
  $('a-tech').onclick();
  if (!/Handelsrouten/.test($('ov-body').textContent))
    throw new Error('Handelsrouten fehlen in der Ertragsübersicht');
  G('closeModal')();
  /* Bürokratie verdoppelt sie (v86). Seit v88 (Anweisung des Autors) sagt die Übersicht das
     nicht mehr dazu: die Zeile heißt einfach „Handelsrouten", auch auf Englisch. */
  p.techs.buerokratie = true;
  if (JSON.stringify(zeile().y) !== '[8,8,8]') throw new Error('Bürokratie verdoppelt die Handelsroute nicht: ' + JSON.stringify(zeile().y));
  const uebersicht = () => {
    $('a-tech').onclick();
    const reihen = [...$('ov-body').querySelectorAll('.yield-panel .yrow')]
      .map(r => [r.querySelector('.yname').textContent.trim(), r.querySelector('.yvals').textContent.replace(/\s+/g, ' ').trim()]);
    G('closeModal')();
    return reihen;
  };
  const de = uebersicht(), tr = de.find(([n]) => /Handelsrouten/.test(n));
  if (!tr || tr[0] !== 'Handelsrouten') throw new Error('Zeile heißt nicht schlicht „Handelsrouten": ' + de.map(r => r[0]).join(' | '));
  if ((tr[1].match(/8/g) || []).length !== 3) throw new Error('Zeile zeigt nicht dreimal +8: ' + tr[1]);
  if (de.some(([n]) => /Bürokratie/.test(n))) throw new Error('eine Zeile nennt die Bürokratie: ' + de.map(r => r[0]).join(' | '));
  G('switchLang')('en');
  try {
    G('clearMissing')();
    const en = uebersicht();
    if (!en.some(([n]) => n === 'Trade routes')) throw new Error('englisch: ' + en.map(r => r[0]).join(' | '));
    if (en.some(([n]) => /Bureaucracy/.test(n))) throw new Error('englisch nennt die Bürokratie: ' + en.map(r => r[0]).join(' | '));
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.slice(0, 3).join(' | '));
  } finally { G('switchLang')('de'); }
  delete p.techs.buerokratie;
  console.log('       Straße +1, Eisenbahn +4 (v96), mit Bürokratie +8 ohne Zusatz am Namen, Zeile im Forschungsbogen sichtbar (DE/EN)');
});
step('Techbogen zeigt, was andere Menschen erforschen könnten', () => {
  // Zwei Menschen aufsetzen: der Aufbau macht nur den ersten zum Menschen
  $('m-new').onclick();
  $('setup-list').children[1].querySelector('[data-kind="human"]').onclick();
  [2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  mitBots(() => $('setup-go').onclick());
  const S = G('S'), pi = S.cur;
  if (G('humanCount')(S) < 2) throw new Error('Testaufbau hat keine zwei Menschen');
  const andere = S.players.findIndex((p, i) => i !== pi && p.kind === 'human');
  const bot = S.players.findIndex(p => p.kind === 'bot');
  // Eine Tech, die der andere Mensch verfügbar hat, aber niemand erforscht
  const k = Object.keys(S.players[andere].avail)
    .find(x => S.players[andere].avail[x] && !S.players.some(p => p.techs[x]));
  if (!k) throw new Error('keine passende Technologie gefunden');
  const box = window.document.createElement('div');
  box.innerHTML = G('ownerMarks')(S, k, pi);
  if (!box.querySelector('.owner-mark.can'))
    throw new Error('keine „könnte erforschen"-Marke für den anderen Menschen');
  if (box.querySelectorAll('.owner-mark:not(.can)').length)
    throw new Error('gefüllte Marke, obwohl niemand die Technologie hat');
  // Hat er sie erforscht, wird daraus eine gefüllte Marke
  S.players[andere].techs[k] = true;
  box.innerHTML = G('ownerMarks')(S, k, pi);
  if (box.querySelector('.owner-mark.can'))
    throw new Error('noch als Möglichkeit markiert, obwohl er sie hat');
  if (!box.querySelectorAll('.owner-mark').length) throw new Error('gar keine Marke mehr');
  delete S.players[andere].techs[k];
  // Bots bekommen nie eine Möglichkeits-Marke – sie kennen keine Verfügbarkeiten
  if (bot >= 0) {
    S.players[bot].avail = S.players[bot].avail || {};
    S.players[bot].avail[k] = true;
    box.innerHTML = G('ownerMarks')(S, k, pi);
    const farben = [...box.querySelectorAll('.owner-mark.can')].length;
    if (farben !== 1) throw new Error(farben + ' Möglichkeits-Marken – Bots dürfen keine haben');
  }
  // Die eigene Verfügbarkeit erzeugt keine Marke (sieht man an der Kachel)
  S.players[pi].avail[k] = true;
  box.innerHTML = G('ownerMarks')(S, k, pi);
  if ([...box.querySelectorAll('.owner-mark.can')].length !== 1)
    throw new Error('das eigene Reich wurde mitmarkiert');
  console.log('       „' + k + '": eine Möglichkeits-Marke, keine für Bots oder einen selbst');
});
step('Solo gegen Bots zeigt keine Möglichkeits-Marken', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur;
  if (G('humanCount')(S) !== 1) throw new Error('Testaufbau hat nicht genau einen Menschen');
  const k = Object.keys(S.players[pi].avail).find(x => S.players[pi].avail[x]);
  const box = window.document.createElement('div');
  box.innerHTML = G('ownerMarks')(S, k, pi);
  if (box.querySelector('.owner-mark.can'))
    throw new Error('Möglichkeits-Marke im Solospiel');
  $('a-tech').onclick();
  if (/könnte/.test($('ov-body').textContent))
    throw new Error('die Legende erklärt etwas, das es hier nicht gibt');
  G('closeModal')();
});
step('Hauptmenü zeigt die Versionsnummer', () => {
  const el = $('m-version');
  if (!el) throw new Error('keine Versionszeile im Hauptmenü');
  const txt = el.textContent.trim();
  if (!/^v\d+$/.test(txt)) throw new Error('falsches Format (v102: nur die Nummer): „' + txt + '"');
  if (!txt.includes(G('APP_VERSION'))) throw new Error('zeigt nicht APP_VERSION');
  // Sie darf die Menüknöpfe nicht verdrängen
  if (!$('screen-menu').querySelector('#m-new')) throw new Error('Menüknöpfe fehlen');
  console.log('       ' + txt);
});
// v108: Solange kein Service Worker die Seite hält (erster Einbau läuft oder scheiterte), sagt das Menü es
step('Menü: „nur online", bis die App offline bereitliegt', () => {
  const h = {}, sw = { controller: null, addEventListener: (a, f) => { h[a] = f; }, register: () => Promise.resolve({ active: null }) };
  Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: sw });
  G('swStart')();
  const ver = G('APP_VERSION'), txt = () => $('m-version').textContent;
  if (txt() !== ver + ' · nur online') throw new Error('vor dem Einbau: „' + txt() + '"');
  sw.controller = {};           // Einbau fertig, der Service Worker übernimmt
  h.controllerchange();
  if (txt() !== ver) throw new Error('nach dem Einbau: „' + txt() + '"');
  delete window.navigator.serviceWorker;
  SET('swOffline', null);
});
step('Zugende ist mit Armee in der Stadt gesperrt (nicht nur bestätigungspflichtig)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  const cap = G('capitalOf')(S, pi);
  p.res.coins = 50;
  const e = G('buildArmy')(S, pi, cap);
  if (e) throw new Error('Armee ließ sich nicht bauen: ' + e);
  G('redraw')();
  const runde = S.round, dran = S.cur;
  if (!G('blockingIssues')(S, pi).length) throw new Error('keine Sperre gemeldet');
  // Zweimal versuchen – früher ließ der zweite Versuch durch
  $('a-end').onclick();
  $('a-end').onclick();
  if (G('S').round !== runde || G('S').cur !== dran)
    throw new Error('der Zug wurde trotzdem beendet');
  // Nach dem Herausziehen geht es
  const arm = G('armiesOf')(S, pi).find(a => a.r === cap.r && a.c === cap.c);
  const ziel = G('neighbors')(cap.r, cap.c).find(([r, c]) =>
    G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
  arm.mp = G('moveAllowance')(S, pi);
  G('moveArmy')(S, arm, ziel[0], ziel[1]);
  if (G('blockingIssues')(S, pi).length) throw new Error('Sperre bleibt trotz freiem Stadtfeld');
  zugEnde();
  if (G('S').round === runde && G('S').cur === dran)
    throw new Error('der Zug ließ sich danach immer noch nicht beenden');
  console.log('       zweimal blockiert, nach dem Herausziehen frei');
});
step('Hauptmenü ohne Fußzeile (Punkt 3 der Nachbesserung)', () => {
  if ($('screen-menu').querySelector('.foot')) throw new Error('Fußzeile steht noch da');
  if (/Home-Bildschirm/.test($('screen-menu').textContent))
    throw new Error('Hinweis auf den Home-Bildschirm steht noch da');
});
step('Technologiebogen unterscheidet bezahlbar von zu teuer (Punkt 4)', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S);
  // Ausgangslage selbst herstellen statt auf die ausgewürfelte Verfügbarkeit zu hoffen:
  // zwei Technologien mit unterschiedlichen Kosten freischalten und die Wissenschaft
  // exakt auf die billigere setzen. Münzen auf 0, sonst zählen sie 2:1 mit.
  const alle = Object.values(G('TECH_BY_KEY'))
    .filter(t => !p.techs[t.k])
    .sort((a, b) => G('techCost')(S, pi, a) - G('techCost')(S, pi, b));
  const billig = alle[0], teuer = alle[alle.length - 1];
  if (G('techCost')(S, pi, billig) >= G('techCost')(S, pi, teuer))
    throw new Error('keine zwei Technologien mit unterschiedlichen Kosten');
  p.avail[billig.k] = true; p.avail[teuer.k] = true;
  p.res.sci = G('techCost')(S, pi, billig);
  p.res.coins = 0; p.res.food = 0;
  G('techModal')();
  const afford = $('ov-body').querySelectorAll('.tech.avail.afford');
  const costly = $('ov-body').querySelectorAll('.tech.avail.costly');
  if (!afford.length) throw new Error('keine bezahlbare Kachel markiert');
  if (!costly.length) throw new Error('keine zu teure Kachel markiert');
  // Die Einteilung muss der Rechnung folgen, nicht dem Zufall
  const falsch = [...afford].filter(b => b.disabled).length
    + [...costly].filter(b => !b.disabled).length;
  if (falsch) throw new Error(falsch + ' Kacheln sind falsch einsortiert');
  // Keine Kachel ist beides, und nicht verfügbare bleiben außen vor
  if ($('ov-body').querySelectorAll('.tech.afford.costly').length) throw new Error('beides zugleich');
  if ($('ov-body').querySelectorAll('.tech.locked.afford, .tech.locked.costly').length)
    throw new Error('nicht verfügbare Kachel als bezahlbar/zu teuer markiert');
  // Kein zusätzlicher Text – der Unterschied ist rein grafisch
  const woerter = [...afford, ...costly].map(b => b.textContent);
  if (woerter.some(t => /zu teuer|bezahlbar|reicht nicht|leistbar/i.test(t)))
    throw new Error('die Kacheln tragen zusätzlichen Text');
  G('closeModal')();
  // Die drei Stufen müssen sich auch wirklich unterscheiden. jsdom rechnet kein CSS,
  // deshalb wird das Regelwerk selbst geprüft – und zwar genau die Eigenschaft, an der
  // v31 scheiterte: „zu teuer" darf nicht verblassen, sonst sieht es aus wie
  // „nicht verfügbar" (der rote Rand verliert mit der Deckkraft seine Aussage).
  const css = fs.readFileSync(__dirname + '/css/style.css', 'utf8');
  const regel = sel => {
    const m = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}').exec(css);
    if (!m) throw new Error('Regel fehlt: ' + sel);
    return m[1];
  };
  const opac = sel => { const m = /opacity:([\d.]+)/.exec(regel(sel)); return m ? +m[1] : 1; };
  if (opac('.tech.avail.costly') !== 1)
    throw new Error('zu teure Kacheln sind gedämpft – dann verblasst auch der rote Rand');
  if (opac('.tech.locked') > 0.4)
    throw new Error('nicht verfügbare Kacheln heben sich zu wenig ab');
  if (!/dashed/.test(regel('.tech.avail.costly')))
    throw new Error('zu teure Kacheln sind nicht gestrichelt');
  if (!/var\(--red\)/.test(regel('.tech.avail')))
    throw new Error('verfügbare Kacheln haben keinen roten Rand');
  if (/border-color/.test(regel('.tech.locked')))
    throw new Error('nicht verfügbare Kacheln färben den Rand um – dann fällt der Unterschied weg');
  console.log('       ' + afford.length + ' bezahlbar, ' + costly.length + ' zu teuer, ohne Zusatztext'
    + ' · zu teuer voll deckend, nicht verfügbar bei ' + opac('.tech.locked'));
});
step('Protokoll: Würfe hängen eingeklappt an der Aktionszeile (Punkt 6)', () => {
  const log = [
    { c: 'head', m: 'Runde 1 — England (Bot)' },
    { c: 'roll', m: '🎲 5 — Wachstum (4+)' },
    { c: 'act', m: 'England: Stadt wächst auf 2.' },
    { c: 'roll', m: '🎲 2 — Siedeln (4+)' },
    { c: 'roll', m: '🎲 6 — Siedeln (4+)' },
    { c: 'act', m: 'England: Siedler gründet Stadt.' },
    { c: 'roll', m: '🎲 1 — Armee bauen (4+)' },
  ];
  const h = G('logHtml')(log);
  const box = window.document.createElement('div'); box.innerHTML = h;
  const det = box.querySelectorAll('details.rolls');
  if (det.length !== 3) throw new Error(det.length + ' statt 3 Würfelblöcke');
  if ([...det].some(d => d.hasAttribute('open'))) throw new Error('Block ist aufgeklappt');
  // Eingeklappt sichtbar: die Aktionszeilen, nicht die Würfe
  const summaries = [...det].map(d => d.querySelector('summary').textContent.trim());
  if (!summaries[0].startsWith('England: Stadt wächst auf 2.'))
    throw new Error('erste Zusammenfassung ist nicht die Aktion: ' + summaries[0]);
  if (!summaries[1].startsWith('England: Siedler gründet Stadt.'))
    throw new Error('zwei Würfe hängen nicht an ihrer Aktion: ' + summaries[1]);
  // Der letzte Wurf hat keine Aktion – dann steht der Grund da
  if (!/Armee bauen/.test(summaries[2])) throw new Error('Fehlwurf ohne Grund: ' + summaries[2]);
  // Die Rundenüberschrift bekommt keine Würfe angehängt
  if (box.querySelector('details.rolls summary').textContent.includes('Runde 1'))
    throw new Error('Überschrift eingeklappt');
  // Ausklappen zeigt die Würfe
  if (det[1].querySelectorAll('.logline.roll').length !== 2)
    throw new Error('Würfe fehlen im aufgeklappten Block');
  if (/🎲 5/.test(summaries[0])) throw new Error('Wurf steht schon in der Zusammenfassung');
  // Und im echten Protokoll läuft es genauso
  G('logModal')();
  if (!$('ov-body').querySelector('details.rolls')) throw new Error('Protokoll klappt nichts ein');
  G('closeModal')();
  console.log('       3 Blöcke, eingeklappt sichtbar: „' + summaries[0] + '"');
});
step('Layoutklassen richten sich nach der Fenstergröße – quer nebeneinander, hochkant untereinander', () => {
  const html = window.document.documentElement;
  const w = window.innerWidth, h = window.innerHeight;
  const klassen = (iw, ih) => {
    Object.defineProperty(window, 'innerWidth', { value: iw, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: ih, configurable: true });
    G('syncLayout')();
    return ['w-side', 'w-wide', 'w-narrow'].filter(k => html.classList.contains(k)).join(' ');
  };
  try {
    const quer = klassen(1000, 500), hoch = klassen(500, 1000), ipad = klassen(820, 1180);
    if (quer !== 'w-side w-wide') throw new Error('1000 × 500: ' + quer + ' statt w-side w-wide');
    if (hoch !== 'w-narrow') throw new Error('500 × 1000: ' + hoch + ' statt w-narrow');
    if (ipad !== 'w-wide') throw new Error('iPad hochkant 820 × 1180: ' + ipad + ' statt w-wide');
    console.log('       1000 × 500 ' + quer + ' · 500 × 1000 ' + hoch + ' · 820 × 1180 ' + ipad);
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
    G('syncLayout')();
  }
});
step('Hochkant wird nichts gedreht oder gesperrt – das Spiel folgt dem Gerät (seit v112)', () => {
  const html = window.document.documentElement;
  for (const id of ['screen-menu', 'screen-setup', 'screen-editor', 'screen-game']) {
    G('show')(id);
    if (html.classList.contains('turn')) throw new Error(id + ' wird gedreht');
  }
  if (G('typeof applyTurn') !== 'undefined' || G('typeof turning') !== 'undefined') throw new Error('Drehung gibt es noch');
  console.log('       kein Bildschirm gedreht');
});
step('Blatt endet über der Aktionsleiste (Punkt 3, gemessen)', () => {
  frischesSpiel(); G('setBarHeight')();
  const v = window.document.documentElement.style.getPropertyValue('--bar-h');
  if (!v) throw new Error('--bar-h wurde nicht gesetzt');
  if (!/^\d+px$/.test(v)) throw new Error('--bar-h ist kein Pixelmaß: ' + v);
  console.log('       --bar-h = ' + v);
});
/* Vergrößert (v103): --bar-h und --hud-h sind die Höhen der Leisten im CSS. Bis v86 stand dort im
   gedrehten Hochformat ihre Breite (in Chromium 1180px), und jedes Blatt lag außerhalb des
   Bildschirms. Seit v103 misst setBarHeight die Layouthöhe (offsetHeight), die den Zoom nicht kennt.
   jsdom kennt kein Layout: die Höhen werden vorgegeben (Leiste 53, Kopf 61), das Rechteck dagegen so,
   wie der Browser es gezoomt zeigte – würde es wieder gemessen, fiele es auf. */
step('Hochkant und vergrößert: --bar-h und --hud-h messen die Leisten, nicht ihr Bild (v87, v103)', () => {
  const html = window.document.documentElement, st = html.style;
  const bar = window.document.querySelector('#screen-game .actionbar');
  const hud = window.document.querySelector('#screen-game .hud');
  const w = window.innerWidth, h = window.innerHeight;
  Object.defineProperty(bar, 'offsetHeight', { value: 53, configurable: true });
  Object.defineProperty(hud, 'offsetHeight', { value: 61, configurable: true });
  const masse = (iw, ih, rechteck) => {
    Object.defineProperty(window, 'innerWidth', { value: iw, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: ih, configurable: true });
    bar.getBoundingClientRect = () => rechteck(53); hud.getBoundingClientRect = () => rechteck(61);
    G('syncLayout')();
    return ['--bar-h', '--hud-h', '--ui'].map(v => st.getPropertyValue(v)).join(' ');
  };
  try {
    G('show')('screen-game');
    const hochkant = masse(820, 1180, x => ({ width: 820, height: x }));           // iPad hochkant
    const quer = masse(1180, 820, x => ({ width: 1180, height: x }));              // iPad quer
    const gross = masse(1920, 1080, x => ({ width: 1920, height: x * 1.41 }));     // 1080p, vergrößert
    if (hochkant !== '53px 61px 1') throw new Error('hochkant: ' + hochkant + ' statt 53px 61px 1');
    if (quer !== '53px 61px 1') throw new Error('quer: ' + quer + ' statt 53px 61px 1');
    if (gross !== '53px 61px 1.41') throw new Error('1920 × 1080: ' + gross + ' statt 53px 61px 1.41');
    console.log('       hochkant ' + hochkant + ' · quer ' + quer + ' · 1080p ' + gross);
  } finally {
    delete bar.getBoundingClientRect; delete hud.getBoundingClientRect;
    delete bar.offsetHeight; delete hud.offsetHeight;
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
    G('syncLayout')();
  }
});
/* Große Bildschirme (v103, Anweisung des Autors: Symbole auf 1080p und größer zu klein): die ganze
   Oberfläche wächst mit dem Fenster, ein Faktor (--ui). Jedes iPad bleibt bei 1, hochkant auch. */
step('v103: Maßstab großer Bildschirme – iPads 1, darüber nach der knapperen Seite', () => {
  const k = G('uiScale');
  const faelle = [[1180, 820], [1194, 834], [1366, 1024], [1024, 768], [1920, 960], [1920, 1080], [2560, 1300], [3840, 2000]];
  const ist = faelle.map(([w, h]) => k(w, h)).concat([k(1080, 1920)]);
  const soll = [1, 1, 1, 1, 1.33, 1.41, 1.81, 2.78, 1];
  if (ist.join() !== soll.join()) throw new Error('Maßstab: ' + ist.join(' · ') + ' statt ' + soll.join(' · '));
  // die Layoutklassen nach der vergrößerten Seite: 1920 × 960 ÷ 1,33 ist weiter breit und quer
  const html = window.document.documentElement, w = window.innerWidth, h = window.innerHeight;
  try {
    Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 960, configurable: true });
    G('show')('screen-menu');
    const klassen = ['w-wide', 'w-side', 'w-narrow'].filter(c => html.classList.contains(c)).join(' ');
    if (html.style.getPropertyValue('--ui') !== '1.33' || klassen !== 'w-wide w-side') throw new Error('Menü 1920 × 960: --ui ' +
      html.style.getPropertyValue('--ui') + ', Klassen ' + klassen);
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
    G('syncLayout')();
  }
  console.log('       ' + faelle.map(([w, hh], i) => `${w}×${hh} ${ist[i]}`).join(' · ') + ' · hochkant 1');
});

/* ============================================ Plättchenkarte: Startdreiecke legen */
// Was in der Legephase zu sehen war – nach dem Spielstart wird es gegengeprüft
let merkAvail = null, merkSlot = 0;
const legeHelfer = {
  rcs: () => G('slotRC')(G('placeState').plan, G('placeSeatNow')().slot),
  frei: () => G('placeOptions')(G('placeState').plan, G('placeSeatNow')(), G('placeState').o),
};
// Duell mit zwei Menschen auf der Plättchenkarte
step('Plättchenkarte: Legephase startet statt des Spiels', () => {
  $('m-new').onclick();
  G('setupSetMode')('duell');
  // beide Plätze auf Mensch
  [...$('setup-list').children].forEach(x => x.querySelector('[data-kind="human"]').onclick());
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  const vorher = G('S');
  $('setup-go').onclick();
  if (!$('screen-place').classList.contains('show')) throw new Error('Legebildschirm kommt nicht');
  if (G('S') !== vorher) throw new Error('das Spiel startet schon vor dem Legen');
  const st = G('placeState');
  if (st.queue.length !== 2) throw new Error('nicht beide Menschen in der Warteschlange');
  console.log('       ' + st.plan.name + ', Warteschlange ' + st.queue.length);
});
step('Verdeckt: sichtbar sind nur die offenen Plättchen und das eigene', () => {
  if (!$('overlay').classList.contains('show')) throw new Error('keine Übergabe-Aufforderung');
  $('pl-gate').onclick();
  const felder = $('pl-map').querySelectorAll('[data-r]').length;
  // Zu zweit (v111): 8 Dreiecke, 120 Felder (Mitte bleibt leer) – 6 offene und das eigene zu sehen,
  // das fremde Startdreieck nicht (bis v110 das Sechseck allein: 75 von 90)
  if (felder !== 105) throw new Error('sichtbar sind ' + felder + ' Felder statt 105');
  const hl = $('pl-map').querySelectorAll('[stroke-dasharray="5 4"]').length;
  const erlaubt = legeHelfer.frei().filter(Boolean).length;
  if (hl !== erlaubt) throw new Error(`${hl} Markierungen, aber ${erlaubt} erlaubte Felder`);
  if (erlaubt < 5) throw new Error('kaum ein Feld erlaubt: ' + erlaubt);
  console.log('       ' + felder + ' Felder sichtbar, ' + hl + ' erlaubte Hauptstadtfelder');
});
/* Erst würfeln, dann legen (v66): Der Technologiebogen steht schon in der Legephase
   offen, und was dort steht, muss später im Spiel genauso dastehen. */
step('Legephase: Forschungsseite ist schon zu sehen', () => {
  const st = G('placeState'), seat = G('placeSeatNow')();
  if (!st.setup || !st.setup.avail) throw new Error('nichts vorab ausgewürfelt');
  const meine = st.setup.avail[seat.idx];
  const anzahl = G('TECHS').filter(t => meine[t.k]).length;
  if (!anzahl) throw new Error('kein einziges Feld verfügbar – das kann nicht sein');
  $('pl-tech').onclick();
  if (!$('overlay').classList.contains('show')) throw new Error('Forschungsseite geht nicht auf');
  const kacheln = $('ov-body').querySelectorAll('.tech.avail');
  const wunder = st.cfg.wonders ? $('ov-body').querySelectorAll('.tech.avail').length - anzahl : 0;
  if (kacheln.length - wunder !== anzahl)
    throw new Error(kacheln.length - wunder + ' verfügbare Kacheln statt ' + anzahl);
  if ($('ov-body').querySelector('[data-tech]'))
    throw new Error('in der Legephase lässt sich geforscht werden');
  G('closeModal')();
  // merken, um es nach dem Spielstart gegenzuprüfen
  merkAvail = meine; merkSlot = seat.idx;
  console.log('       ' + anzahl + ' verfügbare Technologien vor dem Legen'
    + (st.cfg.wonders ? ', dazu die Wunderstapel' : ''));
});
step('Legephase: kein Plättchenname, dafür Fähigkeit und Ertragsübersicht', () => {
  const seat = G('placeSeatNow')();
  const note = $('pl-note');
  // 1) kein Plättchenname mehr
  const namen = G('TILE_POOL').map(t => t.n);
  const drin = namen.filter(n => note.textContent.includes(n));
  if (drin.length) throw new Error('Plättchenname in der Zeile: ' + drin.join(','));
  // 2) die Fähigkeit steht da – auch wenn sie ausgelost wurde
  const chip = note.querySelector('.pl-abil');
  const a = G('seatAbil')(seat);
  if (!a) throw new Error('keine Fähigkeit ermittelt');
  if (!chip) throw new Error('Fähigkeit fehlt in der Legephase');
  if (chip.textContent !== a.n) throw new Error('falsche Fähigkeit: ' + chip.textContent);
  if (!chip.getAttribute('title')) throw new Error('kein Wirkungstext als Titel');
  // 3) vor dem Setzen keine Ertragszeile, danach schon
  if (note.querySelector('.pl-yield')) throw new Error('Ertrag schon vor dem Setzen');
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  const mitte = G('TRI_MIDDLE').find(i => frei[i]);
  G('plTap')(rcs[mitte][0], rcs[mitte][1]);
  const y = $('pl-note').querySelector('.pl-yield');
  if (!y) throw new Error('keine Ertragsübersicht nach dem Setzen');
  if (!/🔬/.test(y.textContent) || !/🌾/.test(y.textContent) || !/🪙/.test(y.textContent))
    throw new Error('Ertragsübersicht ohne die drei Erträge: ' + y.textContent);
  // Mitte-Feld: alle sechs Nachbarn liegen auf dem eigenen Plättchen, also kein Hinweis
  if (/verdeckte/.test(y.textContent))
    throw new Error('Hinweis auf Verdecktes, obwohl das Feld mittig liegt');
  console.log('       ' + chip.textContent + ' · ' + y.textContent.replace(/\s+/g, ' '));
  // Wahl zurücknehmen: die folgenden Schritte prüfen den Zustand vor dem Setzen
  G('placeState').cell = null;
  G('drawPlace')();
  if ($('pl-note').querySelector('.pl-yield')) throw new Error('Ertragszeile bleibt stehen');
});
/* v73: Startfelder, bei denen ein anderes erlaubtes Feld (in irgendeiner Lage) von einem
   Ertrag mehr und von keinem weniger bringt, tragen einen rötlichen Rand. Geprüft wird
   Feld für Feld gegen dominatedCells, in allen drei Lagen, samt Legende und Ertragszeile. */
step('Legephase: dominierte Startfelder sind rötlich umrandet', () => {
  const st = G('placeState'), seat = G('placeSeatNow')();
  const rcs = legeHelfer.rcs(), HEX = G('HEX');
  const tab = G('placeYieldTable')(st.plan, seat, st.cfg.players[seat.idx]);
  const dom = G('dominatedCells')(tab);
  const ort = ([r, c]) => { const [x, y] = G('hexCenter')(r, c, HEX); return `translate(${x},${y})`; };
  let rotGesamt = 0, gewaehlt = false;
  for (let k = 0; k < 3; k++) {
    const o = st.o;
    const ist = [...$('pl-map').querySelectorAll('polygon[stroke="#d0402c"]')]
      .map(p => p.getAttribute('transform')).sort();
    const soll = rcs.filter((_, i) => dom[o][i]).map(ort).sort();
    if (ist.join('|') !== soll.join('|'))
      throw new Error(`Lage ${o + 1}: ${ist.length} rote Ränder, aber ${soll.length} dominierte Felder`);
    // markiert heißt nicht gesperrt: auch unter jedem roten Rand liegt die „erlaubt"-Markierung
    const erlaubt = new Set([...$('pl-map').querySelectorAll('[stroke-dasharray="5 4"]')]
      .map(p => p.getAttribute('transform')));
    if (soll.some(t => !erlaubt.has(t))) throw new Error('ein rot umrandetes Feld ist nicht erlaubt');
    const leg = $('pl-note').querySelector('.pl-dom');
    if (!!leg !== soll.length > 0) throw new Error(`Lage ${o + 1}: Legende passt nicht zu den Rändern`);
    // Ein rotes Feld lässt sich wählen; die Ertragszeile nennt genau die Zahl aus der Tabelle
    const i = dom[o].indexOf(true);
    if (i >= 0 && !gewaehlt) {
      G('plTap')(rcs[i][0], rcs[i][1]);
      if (st.cell !== i) throw new Error('rot umrandetes Feld lässt sich nicht wählen');
      const zeile = $('pl-note').querySelector('.pl-yield').textContent.replace(/\s+/g, ' ');
      if (!zeile.includes(G('fmtGain')(tab[o][i]))) throw new Error('Ertragszeile ≠ Tabelle: ' + zeile);
      if (/verdeckt/.test(zeile)) throw new Error('alter Hinweis auf verdeckte Nachbarfelder');
      st.cell = null; G('drawPlace')(); gewaehlt = true;
    }
    rotGesamt += soll.length;
    G('placeRotate')();
  }
  if (st.o !== 0) throw new Error('nach drei Drehungen nicht wieder Lage 1');
  const frei = tab.flat().filter(Boolean).length;
  console.log(`       ${rotGesamt} von ${frei} erlaubten Wahlmöglichkeiten (3 Lagen) rot umrandet`);
});
step('Drehen zeigt dasselbe Plättchen in einer anderen Lage', () => {
  const karte = () => G('tileMap')(G('placeState').plan, {
    show: [G('placeSeatNow')().slot], seat: G('placeSeatNow')(), o: G('placeState').o,
  }).rows.join('');
  const a = karte();
  G('placeRotate')();
  if (G('placeState').o !== 1) throw new Error('Lage nicht weitergeschaltet');
  const b = karte();
  if (a === b) throw new Error('Drehen ändert die Karte nicht');
  G('placeRotate')(); G('placeRotate')();
  if (G('placeState').o !== 0) throw new Error('nach drei Mal nicht wieder Lage 1');
  if (karte() !== a) throw new Error('drei Drehungen ergeben nicht die Ausgangslage');
  console.log('       drei Lagen, danach wieder die erste');
});
step('Hauptstadt nur auf erlaubten Feldern des eigenen Plättchens', () => {
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  // fremdes Feld: der Zustand darf sich nicht ändern
  G('plTap')(0, 0);
  if (G('placeState').cell != null) throw new Error('Feld außerhalb des Plättchens angenommen');
  const gesperrt = frei.indexOf(false);
  if (gesperrt >= 0) {
    G('plTap')(rcs[gesperrt][0], rcs[gesperrt][1]);
    if (G('placeState').cell != null) throw new Error('gesperrtes Feld angenommen');
  }
  const gut = frei.indexOf(true);
  G('plTap')(rcs[gut][0], rcs[gut][1]);
  if (G('placeState').cell !== gut) throw new Error('erlaubtes Feld nicht übernommen');
  console.log('       gesperrte Felder: ' + frei.filter(x => !x).length + ' von 15');
});
step('Bestätigen gibt an die zweite Person weiter', () => {
  G('placeConfirm')();
  const st = G('placeState');
  if (st.at !== 1) throw new Error('nicht weitergerückt');
  if (st.done) throw new Error('zu früh aufgedeckt');
  if (!$('overlay').classList.contains('show')) throw new Error('keine zweite Übergabe');
  $('pl-gate').onclick();
  if (st.plan.seats[0].cell == null) throw new Error('erste Wahl nicht gespeichert');
  const felder = $('pl-map').querySelectorAll('[data-r]').length;
  if (felder !== 105) throw new Error('das fremde Plättchen ist zu sehen (' + felder + ')');
});
step('Nach dem letzten Plättchen beginnt gleich das Spiel (v99: ohne Schritt „Spiel beginnen“)', () => {
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  const gut = frei.indexOf(true);
  G('plTap')(rcs[gut][0], rcs[gut][1]);
  const st = G('placeState');
  G('placeConfirm')();
  if (!st.done || !st.plan.revealed) throw new Error('nicht aufgedeckt');
  if (G('placeState') !== null) throw new Error('die Legephase steht noch – erst ein weiterer Knopf?');
  const S = G('S');
  if (!$('screen-game').classList.contains('show')) throw new Error('Spiel startet nicht');
  if (!S.duel) throw new Error('Duellregeln nicht übernommen');
  /* Die Partie muss genau die Verfügbarkeiten tragen, die in der Legephase zu sehen
     waren. Achtung zur Aussagekraft: Vorabwurf und Partie laufen auf DEMSELBEN Seed,
     also käme heute auch ohne die Übergabe (cfg.avail) dasselbe heraus – diese Probe
     schlägt erst an, wenn sich die Würfelreihenfolge vor Aufbau 3 ändert. Dass die
     Übergabe wirklich greift, prüft test.js mit einer Vorgabe, die kein Würfel ergäbe. */
  const gesehen = merkAvail;
  if (gesehen) {
    const p0 = S.players.find(p => p.slot === merkSlot);
    const jetzt = G('TECHS').filter(t => p0.avail[t.k]).map(t => t.k).sort().join(',');
    const vorher = G('TECHS').filter(t => gesehen[t.k]).map(t => t.k).sort().join(',');
    if (jetzt !== vorher)
      throw new Error('im Spiel steht etwas anderes als beim Legen:\n  ' + vorher + '\n  ' + jetzt);
  }
  if (S.cities.length !== 2) throw new Error('nicht zwei Hauptstädte');
  const [a, b] = S.cities;
  // Seit v73 eine Reihe näher erlaubt: an der Mitte bis auf 2, gemeinsam ist dann nur das
  // Loch. Ein echtes Umlandfeld teilen sich zwei Hauptstädte nie.
  const u0 = G('controlledTiles')(S, a.owner), u1 = G('controlledTiles')(S, b.owner);
  const geteilt = [...u0].filter(k => u1.has(k));
  if (geteilt.length) throw new Error('Hauptstädte teilen sich Umland: ' + geteilt.join(' '));
  if (G('hexDistance')(a.r, a.c, b.r, b.c) < 2) throw new Error('Hauptstädte zu nah beieinander');
  if ($('map').querySelectorAll('[data-r]').length !== 120)
    throw new Error('die Spielkarte zeigt nicht 120 Felder (8 Dreiecke, v111)');
  // Das Loch in der Mitte ist wirklich keines: unpassierbar, nicht antippbar
  const mitte = S.map.rows.findIndex(r => r.includes('X') && /[^X]X[^X]/.test(r));
  if (mitte < 0) throw new Error('kein Loch in der Mitte des Sechsecks');
  console.log('       ' + S.map.name + ', Hauptstadtabstand ' +
    G('hexDistance')(a.r, a.c, b.r, b.c));
});
/* v73: Eine Stadt am Rand der Plättchenkarte oder am Loch zog ihre Reichsgrenze um die
   leeren Sechsecke dahinter. Geprüft wird die gezeichnete Grenze selbst: jede Linie muss
   eine Kante zwischen dem Reich (Stadt + echte Nachbarfelder) und dem Rest sein – und
   jede solche Kante muss gezeichnet sein. */
step('Reichsgrenze am Kartenrand und am Loch: nur um echte Felder', () => {
  const S = G('S'), HEX = G('HEX');
  const echt = (r, c) => { const t = G('terrainAt')(S, r, c); return !!t && !G('isOff')(t); };
  const K = (r, c) => r + ',' + c;
  const nb = (r, c) => G('neighbors')(r, c);
  let amRand = null, amLoch = null;
  S.map.rows.forEach((row, r) => [...row].forEach((_, c) => {
    if (!echt(r, c)) return;
    const leer = nb(r, c).filter(([x, y]) => !echt(x, y));
    if (!leer.length) return;
    // am Loch: ein leerer Nachbar, der selbst ringsum echte Felder hat
    if (leer.some(([x, y]) => nb(x, y).every(([u, v]) => echt(u, v)))) amLoch = amLoch || [r, c];
    else amRand = amRand || [r, c];
  }));
  if (!amRand || !amLoch) throw new Error('kein Randfeld bzw. kein Feld am Loch gefunden');
  // Für die Probe steht nur diese eine Stadt auf der Karte – keine fremde Grenze, keine
  // Nachbarstadt, die das Umland verkleinert. Gezeichnet wird trotzdem die echte Karte.
  const pi = S.cur, col = G('civOf')(S.players[pi]).color, alt = S.cities;
  const pts = G('hexPoints')(HEX), rund = v => Math.round(v * 10) / 10;
  const linien = () => [...$('map').querySelectorAll(`line[stroke="${col}"][stroke-width="3.5"]`)]
    .map(l => rund((+l.getAttribute('x1') + +l.getAttribute('x2')) / 2) + '/' +
      rund((+l.getAttribute('y1') + +l.getAttribute('y2')) / 2)).sort();
  for (const [wo, [r, c]] of [['Rand', amRand], ['Loch', amLoch]]) {
    S.cities = [{ id: 9990, owner: pi, r, c, pop: 1, cap: true, grown: 0, born: 0 }];
    G('redraw')();
    const reich = new Set([K(r, c), ...nb(r, c).filter(([x, y]) => echt(x, y)).map(([x, y]) => K(x, y))]);
    const soll = [];
    for (const k of reich) {
      const [x, y] = k.split(',').map(Number), [cx, cy] = G('hexCenter')(x, y, HEX);
      for (let d = 0; d < 6; d++) {
        const [nx, ny] = G('neighbor')(x, y, d);
        if (reich.has(K(nx, ny))) continue;
        const p1 = pts[(d + 1) % 6], p2 = pts[(d + 2) % 6];
        soll.push(rund(cx + (p1[0] + p2[0]) / 2) + '/' + rund(cy + (p1[1] + p2[1]) / 2));
      }
    }
    const ist = linien();
    if (ist.join() !== soll.sort().join())
      throw new Error(`${wo} ${r}/${c}: ${ist.length} Grenzlinien gezeichnet, ${soll.length} erwartet`);
    console.log(`       Stadt am ${wo} (${r}/${c}): ${reich.size - 1} echte Nachbarn, ${ist.length} Grenzlinien`);
  }
  S.cities = alt; G('redraw')();
});
step('Spielende: Punktetafel und Mensch vor Bot', () => {
  // Vier Reiche, Originalkarte: Platz 1 Mensch, Plätze 2–4 Bots. Die Schritte davor
  // haben Modus und Kartenwahl verstellt, beides wird hier bewusst zurückgesetzt.
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (!S || S.over) throw new Error('kein frisches Spiel');
  S.cities.forEach(c => { c.pop = 2; });
  S.players.forEach(p => { p.techs = { rad: true, schrift: true }; });
  const mensch = S.players.findIndex(p => p.kind !== 'bot');
  const bot = S.players.findIndex(p => p.kind === 'bot');
  G('claimVictory')(S, bot, 'Forschungssieg (Singularität)');
  G('claimVictory')(S, mensch, 'Wirtschaftssieg (Test)');
  if (!/letzte Runde/.test(($('hud-round').textContent, G('redraw')(), $('hud-round').textContent)))
    throw new Error('die Kopfzeile nennt die letzte Runde nicht');
  let guard = 0;
  while (!G('S').over && guard++ < 8) G('endTurn')(S);
  if (!S.over) throw new Error('das Spiel endet nicht am Rundenende');
  if (S.over.winner !== mensch) throw new Error('der Mensch gewinnt nicht');
  G('gameOver')();
  const txt = $('ov-body').textContent;
  if (!/Punkte/.test(txt)) throw new Error('keine Punktetafel im Spielende');
  if (!/Mensch/.test(txt)) throw new Error('die Menschenregel wird nicht erklärt');
  const zeilen = $('ov-body').querySelectorAll('table tr').length;
  if (zeilen !== 3) throw new Error('Punktetafel hat ' + zeilen + ' Zeilen statt 3 (Kopf + 2)');
  console.log('       Punktetafel mit 2 Ansprüchen, Sieg an den Menschen');
  G('closeModal')();
});
step('Spielende zeigt immer einen Tipp aus der Sammlung', () => {
  G('gameOver')();
  const tip = $('ov-body').querySelector('.tip');
  if (!tip) throw new Error('kein Tipp am Spielende');
  const TIPS = G('TIPS');
  const text = tip.textContent.replace(/^\s*Tipp\s*/, '').trim();
  if (!TIPS.includes(text)) throw new Error('der Tipp stammt nicht aus TIPS: ' + text.slice(0, 50));
  // Ein Tipp je Partie, nicht je Aufruf: gameOver() kommt aus mehreren Wegen
  const nochmal = (G('gameOver')(), $('ov-body').querySelector('.tip').textContent);
  if (nochmal !== tip.textContent) throw new Error('der Tipp wechselt bei jedem Aufruf');
  console.log('       „' + text.slice(0, 52) + '…“ · bleibt über mehrere Aufrufe gleich');
  G('closeModal')();
});
step('Solo: „Nochmal spielen" startet dieselbe Aufstellung mit ausgelostem Reich', () => {
  // Ein Mensch, drei Bots, Originalkarte – wie im Schritt davor aufgesetzt
  const alt = G('S');
  const menschAlt = alt.players.find(p => p.kind === 'human');
  if (G('humanSeats')(alt).length !== 1) throw new Error('kein Solospiel');
  if (!alt.recipe) throw new Error('kein Rezept im Spielstand');
  G('gameOver')();
  if (!$('go-again')) throw new Error('kein „Nochmal spielen“-Knopf');
  if (!$('go-again').classList.contains('primary'))
    throw new Error('der Knopf ist nicht hervorgehoben');
  if (!$('go-menu')) throw new Error('kein Weg zurück ins Menü');
  // Reihenfolge: erst nochmal spielen, dann das Menü
  const knoepfe = [...$('ov-body').querySelectorAll('button')].map(b => b.id);
  if (knoepfe.indexOf('go-again') > knoepfe.indexOf('go-menu'))
    throw new Error('der Menüknopf steht vor dem Wiederholen');
  $('go-again').onclick();
  const neu = G('S');
  if (neu === alt || neu.over) throw new Error('kein frisches Spiel');
  if (!window.document.getElementById('screen-game').classList.contains('show'))
    throw new Error('das neue Spiel wird nicht gezeigt');
  const menschNeu = neu.players.find(p => p.kind === 'human');
  if (!menschNeu) throw new Error('kein Mensch im neuen Spiel');
  // Ein echtes Reich mit einer Fähigkeit, die dazu gehört
  if (menschNeu.ability === 'zufall') throw new Error('Fähigkeit nicht aufgelöst');
  if (!G('CIV_BY_KEY')[menschNeu.civ].abilities.some(a => a.k === menschNeu.ability))
    throw new Error('Fähigkeit passt nicht zum Reich: ' + menschNeu.civ + '/' + menschNeu.ability);
  if (neu.players.length !== alt.players.length) throw new Error('andere Spielerzahl');
  if (neu.map.name !== alt.map.name) throw new Error('andere Karte: ' + neu.map.name);
  if (!!neu.ev !== !!alt.ev || !!neu.wo !== !!alt.wo) throw new Error('andere Erweiterungen');
  if ($('confetti')) throw new Error('die Schnipsel des alten Spiels liegen noch');
  console.log('       ' + menschAlt.civ + ' → ' + menschNeu.civ +
    ' (' + menschNeu.ability + '), ' + neu.players.length + ' Reiche, ' + neu.map.name);
});
step('Wiederholtes „Nochmal spielen" verteilt die Reiche wirklich', () => {
  /* Der Stolperstein: auf den festen Karten sitzt jede Zivilisation genau einmal. Ein
     einfaches „Zufall" zieht deshalb nur aus dem, was frei ist – bei vier Reichen genau
     das eigene alte, man bekäme jedes Mal dasselbe. Getestet wird also nicht die Absicht,
     sondern das Ergebnis über viele Läufe. */
  const gezogen = new Set();
  for (let i = 0; i < 16; i++) {
    G('rematch')(false);
    const S = G('S');
    gezogen.add(S.players.find(p => p.kind === 'human').civ);
    const civs = S.players.map(p => p.civ);
    if (new Set(civs).size !== civs.length)
      throw new Error('zwei Reiche auf einem Startstern: ' + civs.join(','));
  }
  if (gezogen.size < 3)
    throw new Error('kaum Abwechslung, nur: ' + [...gezogen].join(' · '));
  console.log('       16 Läufe, Reiche des Menschen: ' + [...gezogen].sort().join(' · '));
});
/* Bots stehen nicht mehr zur Wahl (v84): eine Partie von früher mit Bots spielt „Nochmal"
   mit der KI – auf der Stufe, die dem Grad der Bots entspricht (König → Mittel). */
const alsBotPartie = (S, diff) => {
  S.players.forEach(p => { if (p.kind === 'ki') Object.assign(p, { kind: 'bot', diff, kiLevel: null }); });
  S.recipe.players.forEach(p => { if (p.kind !== 'human') Object.assign(p, { kind: 'bot', diff, kiLevel: null }); });
};
step('Partie mit Bots: „Nochmal spielen" mit der KI, nach einem Sieg eine Stufe schwerer', () => {
  const S = G('S');
  alsBotPartie(S, 'koenig');
  const mensch = S.players.findIndex(p => p.kind === 'human');
  // Sieg des Menschen
  G('claimVictory')(S, mensch, 'Wirtschaftssieg (Test)');
  let guard = 0;
  while (!G('S').over && guard++ < 8) G('endTurn')(S);
  if (!S.over) throw new Error('das Spiel endet nicht');
  G('gameOver')();
  // v102: die Stufe der nächsten Partie steht im Knopf – Bots König entsprechen KI Mittel, nach dem Sieg Schwer
  if (!$('go-again').textContent.endsWith(G('kiLevelName')('schwer')))
    throw new Error('der Sieg kündigt nicht die KI-Stufe Schwer an: ' + $('go-again').textContent);
  $('go-again').onclick();
  if (G('S').players.some(p => p.kind === 'bot')) throw new Error('nach „Nochmal" spielen wieder Bots');
  const nachSieg = G('S').players.find(p => p.kind === 'ki').kiLevel;
  if (nachSieg !== 'schwer') throw new Error(`nach dem Sieg ${nachSieg} statt schwer`);
  // Niederlage: dieselbe Stufe
  const T2 = G('S');
  const kiIdx = T2.players.findIndex(p => p.kind === 'ki');
  G('claimVictory')(T2, kiIdx, 'Forschungssieg (Test)');
  guard = 0;
  while (!G('S').over && guard++ < 8) G('endTurn')(T2);
  G('gameOver')();
  if (!$('go-again').textContent.endsWith(G('kiLevelName')(nachSieg)))
    throw new Error('auch die Niederlage ändert die Stufe: ' + $('go-again').textContent);
  $('go-again').onclick();
  const nachNiederlage = G('S').players.find(p => p.kind === 'ki').kiLevel;
  if (nachNiederlage !== nachSieg)
    throw new Error(`nach der Niederlage ${nachNiederlage} statt ${nachSieg}`);
  console.log(`       Bots König → Sieg → KI ${nachSieg} → Niederlage → ${nachNiederlage}`);
});
step('Bots auf David entsprechen der höchsten KI-Stufe – auch ein Sieg erhöht nicht weiter', () => {
  const S = G('S');
  alsBotPartie(S, 'david');
  const mensch = S.players.findIndex(p => p.kind === 'human');
  S.over = { winner: mensch, winners: [mensch], how: 'Probe', shared: false };
  G('gameOver')();
  const hinweis = $('go-again').textContent;
  if (!hinweis.endsWith(G('kiLevelName')('schwer'))) throw new Error('nicht die höchste Stufe im Knopf: ' + hinweis);
  $('go-again').onclick();
  const jetzt = G('S').players.find(p => p.kind === 'ki').kiLevel;
  if (jetzt !== 'schwer') throw new Error('Stufe nach David-Bots: ' + jetzt);
  console.log('       ' + hinweis);
});
step('Ein Spielstand ohne Rezept zeigt nur den Weg ins Menü', () => {
  // Spielstände aus Fassungen vor „Nochmal spielen" tragen kein Rezept – dort darf der
  // Knopf nicht erscheinen, aber der Tipp schon.
  const S = G('S');
  delete S.recipe;
  const mensch = S.players.findIndex(p => p.kind === 'human');
  S.over = { winner: mensch, winners: [mensch], how: 'Probe', shared: false };
  G('gameOver')();
  if ($('go-again')) throw new Error('Knopf ohne Rezept – womit sollte er neu starten?');
  if (!$('go-menu')) throw new Error('auch der Menüweg fehlt');
  if (!$('ov-body').querySelector('.tip')) throw new Error('der Tipp fehlt');
  console.log('       kein Wiederholen, Menü und Tipp da');
  G('closeModal')();
});
step('Zu mehreren gibt es kein „Nochmal spielen"', () => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  [...$('setup-list').children].slice(0, 2).forEach(x => x.querySelector('[data-kind="human"]').onclick());
  [...$('setup-list').children].slice(2).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (G('humanSeats')(S).length !== 2) throw new Error('kein Spiel mit zwei Menschen');
  G('claimVictory')(S, S.players.findIndex(p => p.kind === 'human'), 'Wirtschaftssieg (Test)');
  let guard = 0;
  while (!G('S').over && guard++ < 8) G('endTurn')(S);
  G('gameOver')();
  if ($('go-again')) throw new Error('bei zwei Menschen wird ein Reich ausgelost');
  if (!$('ov-body').querySelector('.tip')) throw new Error('aber der Tipp fehlt');
  console.log('       zwei Menschen: nur Menü, Tipp trotzdem da');
  G('closeModal')();
});
step('Plättchenkarte: dieselbe Zivilisation mehrfach wählbar', () => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  const slots = [...$('setup-list').children];
  const picks = slots.map(x => x.querySelector('[data-civpick]'));
  if (picks.some(p => !p)) throw new Error('bei vier Reichen fehlt die Zivilisationswahl');
  // Alle vier Plätze fest setzen: zweimal Russland, das darf hier stehenbleiben
  const setze = (i, k) => {
    const sel = [...$('setup-list').children][i].querySelector('[data-civpick]');
    sel.value = k; sel.onchange();
  };
  ['russland', 'russland', 'england', 'wikinger'].forEach((k, i) => setze(i, k));
  const civs = [...$('setup-list').children].map(x => x.dataset.civ);
  if (civs.join() !== 'russland,russland,england,wikinger')
    throw new Error('die Doppelung wurde aufgelöst: ' + civs.join(','));
  // verschiedene Fähigkeiten für die beiden
  const abil = [...$('setup-list').children].map(x => x.querySelector('[data-abil]'));
  abil[0].value = 'siedler'; abil[0].onchange();
  const cfg = G('startPlayers')();
  if (cfg[0].name !== 'Russland I' || cfg[1].name !== 'Russland II')
    throw new Error('keine Ziffern für die Doppelgänger: ' + cfg.map(p => p.name).join(','));
  if (cfg[0].color === cfg[1].color) throw new Error('beide Russlands in derselben Farbe');
  if (cfg[0].ability === cfg[1].ability) throw new Error('Fähigkeit nicht übernommen');
  // Startspielerliste: erst „Zufällig", dann die Plätze (dort steht die Zivilisation,
  // die Ziffern fallen erst beim Start – die Wahl soll ja nicht vorwegnehmen, wer wer ist)
  const startOpts = [...$('setup-start').options].map(o => o.text);
  if (startOpts[0] !== 'Zufällig') throw new Error('kein Zufall als Startspieler: ' + startOpts[0]);
  if (startOpts.length !== 5) throw new Error('Startspielerliste hat ' + startOpts.length + ' Einträge');
  console.log('       ' + cfg.map(p => (p.name || p.civ) + '/' + p.ability).join(' · '));
});
step('Feste Karte lässt keine zwei gleichen Reiche zu', () => {
  $('setup-map').value = '0'; $('setup-map').onchange();
  const civs = [...$('setup-list').children].map(x => x.dataset.civ);
  if (new Set(civs).size !== 4) throw new Error('doppelte Zivilisation auf fester Karte: ' + civs.join(','));
  const pick = [...$('setup-list').children][1].querySelector('[data-civpick]');
  if (pick) {
    pick.value = civs[0]; pick.onchange();
    const jetzt = [...$('setup-list').children].map(x => x.dataset.civ);
    if (new Set(jetzt).size !== 4) throw new Error('Kollision nicht aufgelöst: ' + jetzt.join(','));
  }
  const cfg = G('startPlayers')();
  if (cfg.some(p => p.name)) throw new Error('ohne Doppelung darf es keine Ziffern geben');
  if (cfg.some(p => p.color)) throw new Error('ohne Doppelung bleibt die eigene Farbe');
  console.log('       ' + [...$('setup-list').children].map(x => x.dataset.civ).join(' · '));
});
step('Zwei gleiche Reiche spielen auf der Plättchenkarte', () => {
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  const setze = (i, k) => {
    const sel = [...$('setup-list').children][i].querySelector('[data-civpick]');
    sel.value = k; sel.onchange();
  };
  ['wikinger', 'wikinger', 'england', 'griechenland'].forEach((k, i) => setze(i, k));
  [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  mitBots(() => $('setup-go').onclick());
  // ein Mensch: legt selbst, danach wird aufgedeckt und gestartet
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  G('plTap')(rcs[frei.indexOf(true)][0], rcs[frei.indexOf(true)][1]);
  G('placeConfirm')();            // legt – seit v99 beginnt danach gleich das Spiel
  const S = G('S');
  const wik = S.players.filter(p => p.civ === 'wikinger');
  if (wik.length !== 2) throw new Error('nicht zwei Wikingerreiche im Spiel');
  if (S.cities.length !== 4) throw new Error('nicht vier Hauptstädte');
  if (new Set(S.cities.map(c => c.r + ',' + c.c)).size !== 4)
    throw new Error('zwei Hauptstädte auf demselben Feld');
  const namen = wik.map(p => G('civOf')(p).n);
  if (namen[0] === namen[1]) throw new Error('beide heißen gleich: ' + namen.join(','));
  if (G('civOf')(wik[0]).color === G('civOf')(wik[1]).color)
    throw new Error('beide in derselben Farbe');
  if ($('map').querySelectorAll('[data-r]').length !== 210)
    throw new Error('die Karte hat nicht 210 Felder (14 Dreiecke, seit v111 zu viert)');
  console.log('       ' + S.players.map(p => G('civOf')(p).n).join(' · '));
});
step('Zufall als Zivilisation, Fähigkeit und Startspieler', () => {
  G('__set')('startWanted', null);      // ohne bewusste Wahl gilt die Vorgabe
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  const setze = (i, sel, wert) => {
    const el = [...$('setup-list').children][i].querySelector(sel);
    el.value = wert; el.onchange();
  };
  setze(0, '[data-civpick]', 'zufall');
  setze(1, '[data-civpick]', 'zufall');
  // Bei ausgelostem Reich gibt es nur noch den Zufall – „Grundfähigkeit" ist weg
  const abil0 = [...$('setup-list').children][0].querySelector('[data-abil]');
  if ([...abil0.options].map(o => o.value).join() !== 'zufall')
    throw new Error('Fähigkeitsliste bei Zufall: ' + [...abil0.options].map(o => o.value).join());
  if (!abil0.disabled) throw new Error('Fähigkeitsmenü bei Zufall nicht stillgelegt');
  setze(2, '[data-abil]', 'zufall');            // bekannte Zivilisation, Fähigkeit gelost
  // zwei Menschen ⇒ Startspieler steht auf Zufällig
  [...$('setup-list').children].slice(0, 2).forEach(x => x.querySelector('[data-kind="human"]').onclick());
  [...$('setup-list').children].slice(2).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  if ($('setup-start').value !== 'zufall')
    throw new Error('bei zwei Menschen ist Zufall nicht vorausgewählt: ' + $('setup-start').value);
  // auflösen: echte Zivilisationen und echte Fähigkeiten
  const alle = CIVS_TEST().map(c => c.k);
  for (let versuch = 0; versuch < 20; versuch++) {
    const cfg = G('startPlayers')();
    if (cfg.some(p => p.civ === 'zufall')) throw new Error('Zufall nicht aufgelöst');
    if (cfg.some(p => !alle.includes(p.civ))) throw new Error('unbekannte Zivilisation');
    if (cfg.some(p => p.ability === 'zufall')) throw new Error('Fähigkeit nicht aufgelöst');
    cfg.forEach(p => {
      if (!G('CIV_BY_KEY')[p.civ].abilities.some(a => a.k === p.ability))
        throw new Error('Fähigkeit passt nicht zur Zivilisation: ' + p.civ + '/' + p.ability);
    });
    if (new Set(cfg.map(p => G('civOf')(p).color)).size !== 4)
      throw new Error('nicht vier verschiedene Farben: ' + cfg.map(p => G('civOf')(p).color).join(','));
  }
  console.log('       aufgelöst, vier verschiedene Farben, Startspieler zufällig');
});
step('Auch bei einem Menschen steht „Zufällig“ als Startspieler (v99)', () => {
  /* Bis v98 war mit nur einem Menschen dieser vorausgewählt; seit v99 (Anweisung des Autors)
     steht immer „Zufällig“, bis jemand etwas anderes wählt – dann bleibt diese Wahl stehen. */
  [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  if ($('setup-start').value !== 'zufall')
    throw new Error('mit einem Menschen nicht „Zufällig“: ' + $('setup-start').value);
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-list').children[1].querySelector('[data-kind="ki"]').onclick();
  if ($('setup-start').value !== '0') throw new Error('die bewusste Wahl blieb nicht stehen: ' + $('setup-start').value);
  G('__set')('startWanted', null); G('refreshStart')();
});
step('Doppelte Zivilisation bekommt eine andere Zivilisationsfarbe, keine Schattierung', () => {
  const setze = (i, k) => {
    const el = [...$('setup-list').children][i].querySelector('[data-civpick]');
    el.value = k; el.onchange();
  };
  ['griechenland', 'griechenland', 'england', 'wikinger'].forEach((k, i) => setze(i, k));
  const cfg = G('startPlayers')();
  const farben = cfg.map(p => G('civOf')(p).color);
  const civFarben = CIVS_TEST().map(c => c.color);
  if (new Set(farben).size !== 4) throw new Error('Farben nicht eindeutig: ' + farben.join(','));
  if (!farben.every(f => civFarben.includes(f)))
    throw new Error('keine Zivilisationsfarbe: ' + farben.join(','));
  if (farben[0] !== CIV_BY_KEY_TEST('griechenland').color)
    throw new Error('das erste Griechenland behält sein Blau nicht');
  console.log('       ' + cfg.map(p => (p.name || p.civ) + ' ' + G('civOf')(p).color).join(' · '));
});
step('Technologiebogen: „hat sie" und „könnte sie" sind zu unterscheiden', () => {
  frischesSpiel();
  const S = G('S');
  // Ein zweiter Mensch, damit die Möglichkeit-Marken überhaupt gezeigt werden – und zwar
  // einer, der noch Bot ist (die Reihenfolge im Spiel folgt der Zugfolge, nicht dem Aufbau)
  const zweiter = S.players.findIndex(p => p.kind === 'bot');
  if (zweiter < 0) throw new Error('kein Bot zum Umstellen');
  S.players[zweiter].kind = 'human';
  S.players[zweiter].techs.rad = true;
  S.players[zweiter].avail.schrift = true;
  if (G('humanCount')(S) !== 2) throw new Error('nicht zwei Menschen im Spiel');
  G('techModal')();
  const hat = $('ov-body').querySelectorAll('.owner-mark.has');
  const kann = $('ov-body').querySelectorAll('.owner-mark.can');
  if (!hat.length) throw new Error('keine „hat sie"-Marke');
  if (!kann.length) throw new Error('keine „könnte sie"-Marke');
  // gefüllt gegen leer: die Füllfarbe unterscheidet sich
  const gefuellt = [...hat].every(m => /background:#/.test(m.getAttribute('style')));
  const leer = [...kann].every(m => !/background:#/.test(m.getAttribute('style')));
  if (!gefuellt) throw new Error('„hat sie" ist nicht ausgefüllt');
  if (!leer) throw new Error('„könnte sie" ist ausgefüllt');
  if (![...kann].every(m => m.querySelector('i'))) throw new Error('kein Fragezeichen an der Möglichkeit');
  if (!$('ov-body').querySelector('.owner-legend')) throw new Error('keine Legende mit Beispielmarken');
  console.log(`       ${hat.length} × hat, ${kann.length} × könnte, Legende vorhanden`);
  G('closeModal')();
});
step('Sprachwechsel im Menü: zwei Flaggen, Deutsch als Vorgabe', () => {
  G('show')('screen-menu');
  const flaggen = [...$('m-lang').querySelectorAll('[data-lang]')];
  if (flaggen.length !== 2) throw new Error(flaggen.length + ' Flaggen statt zwei');
  if (flaggen[0].dataset.lang !== 'de' || !flaggen[0].classList.contains('on'))
    throw new Error('Deutsch ist nicht die Vorgabe');
  const deutsch = $('m-new').textContent;
  flaggen[1].onclick();                       // auf Englisch
  if (G('LANG') !== 'en') throw new Error('Sprache nicht gewechselt');
  if ($('m-new').textContent === deutsch) throw new Error('Menütext unverändert');
  if ($('m-new').textContent !== 'New game') throw new Error('Menü: ' + $('m-new').textContent);
  if (window.document.documentElement.lang !== 'en') throw new Error('lang-Attribut nicht gesetzt');
  if (!$('m-lang').querySelector('[data-lang=en]').classList.contains('on'))
    throw new Error('die englische Flagge ist nicht hervorgehoben');
  // Spielobjekte tragen jetzt englische Namen
  if (G('TECH_BY_KEY').schrift.n !== 'Writing') throw new Error('Technologien nicht übersetzt');
  if (G('TERRAIN').G.name !== 'Grassland') throw new Error('Gelände nicht übersetzt');
  console.log('       ' + [...$('#screen-menu') ? [] : []].concat(
    [...window.document.querySelectorAll('#screen-menu .menu-actions button')]
      .map(b => b.textContent.trim())).join(' · '));
});
step('Englischer Aufbau und englische Partie', () => {
  $('m-new').onclick();
  const texte = [...window.document.querySelectorAll('#screen-setup label span')].map(e => e.textContent.trim());
  if (!texte.includes('Map')) throw new Error('Aufbau nicht übersetzt: ' + texte.join(','));
  if (![...$('setup-list').children[0].querySelectorAll('[data-kind]')].some(b => b.textContent === 'Human'))
    throw new Error('Mensch/Bot nicht übersetzt');
  $('setup-map').value = '0'; $('setup-map').onchange();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (!S || S.over) throw new Error('kein englisches Spiel gestartet');
  if (!/^Round 1/.test($('hud-round').textContent))
    throw new Error('Kopfzeile: ' + $('hud-round').textContent);
  G('techModal')();
  const kacheln = [...$('ov-body').querySelectorAll('.tech b')].map(b => b.textContent);
  if (!kacheln.includes('Writing')) throw new Error('Technologiebogen nicht übersetzt');
  const theo = [...$('ov-body').querySelectorAll('.tech')].find(b => /Theology/.test(b.textContent));
  if (theo && !/of the population/.test(theo.textContent))
    throw new Error('Wirkungstext nicht übersetzt: ' + theo.textContent);
  G('closeModal')();
  console.log('       ' + kacheln.slice(0, 6).join(' · '));
});
step('Protokoll schreibt neue Zeilen auf Englisch', () => {
  const S = G('S');
  const vorher = S.log.length;
  // seit v115 mit dem Namen der Stadt
  G('log')(S, 'act', G('T')('%s: %s wächst auf %s.', 'Test', 'Testburg', 3));
  const zeile = S.log[S.log.length - 1].m;
  if (!/Testburg grows to/.test(zeile)) throw new Error('Protokollzeile nicht englisch: ' + zeile);
  S.log.length = vorher;
  console.log('       ' + zeile);
});
step('Deutsche Reste im englischen Modus zählen (Ratsche)', () => {
  // Was noch nicht übersetzt ist, soll sichtbar bleiben statt sich zu verstecken.
  // Die Zahl darf sinken, aber nicht steigen.
  const DE = /[äöüßÄÖÜ]|\b(der|die|das|und|nicht|kein|keine|eine|einen|mit|für|von|zum|zur|auf|Stadt|Armee|Runde|Zug|Feld|Karte|Reich|Bevölkerung|Nahrung|Münzen|Wissenschaft|Macht|wird|werden|schon|noch|dein|deine)\b/;
  const rest = new Set();
  // Nur der sichtbare Bildschirm und das offene Fenster/Blatt zählen: versteckte
  // Bildschirme tragen noch den Text, mit dem sie zuletzt gezeichnet wurden – der wird
  // beim nächsten Öffnen ohnehin neu erzeugt.
  const sammle = () => {
    const orte = [...window.document.querySelectorAll('.screen.show, #overlay.show, #sheet.show')];
    orte.forEach(ort => {
      const w = window.document.createTreeWalker(ort, 4);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = (n.nodeValue || '').trim().replace(/\s+/g, ' ');
        if (t.length < 3 || !DE.test(t)) continue;
        // Versteckte Teile zählen nicht: ihr Text ist der vom letzten Zeichnen und
        // wird beim nächsten Öffnen neu erzeugt.
        if (n.parentElement && n.parentElement.closest('[hidden]')) continue;
        // Protokollzeilen, die vor dem Sprachwechsel geschrieben wurden, bleiben in der
        // Sprache von damals – das Protokoll ist ein Mitschrieb, kein Anzeigetext.
        // Neue Zeilen kommen in der neuen Sprache; geprüft wird das im Schritt davor.
        if (n.parentElement && n.parentElement.closest('.logline, .lsum, .rolls, #logbox')) continue;
        rest.add(t.slice(0, 60));
      }
    });
  };
  sammle();
  G('techModal')(); sammle(); G('closeModal')();
  $('hud-civ').onclick(); sammle(); G('closeModal')();
  G('logModal')(); sammle(); G('closeModal')(); G('closeSheet')();
  $('g-menu').onclick(); sammle(); G('closeModal')();
  G('rulesModal')(); sammle(); G('closeModal')();
  // Menü, Aufbau, Blätter, Protokoll, Regelbogen und Editor sind übersetzt.
  // Die Grenze steht knapp über 0, damit ein neuer deutscher Text sofort auffällt.
  const OBERGRENZE = 2;
  if (rest.size > OBERGRENZE)
    throw new Error(`${rest.size} deutsche Textstellen (Grenze ${OBERGRENZE}): ` +
      [...rest].slice(0, 6).join(' | '));
  console.log(`       noch deutsch: ${rest.size} Textstellen (Grenze ${OBERGRENZE}) – ` +
    'die Oberfläche ist vollständig übersetzt');
  // zurück auf Deutsch für die folgenden Schritte
  G('switchLang')('de');
  if (G('LANG') !== 'de') throw new Error('Rückschalten fehlgeschlagen');
  if ($('m-new').textContent !== 'Neues Spiel') throw new Error('Menü nicht wieder deutsch');
});
step('Ausgeloste Fähigkeit ist im Spiel ablesbar', () => {
  // Wer Zivilisation oder Fähigkeit auslosen lässt, muss im Spiel nachsehen können,
  // was dabei herausgekommen ist – vorher stand das nirgends.
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  const sel = $('setup-list').children[0].querySelector('[data-abil]');
  sel.value = 'zufall'; sel.onchange();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  const ich = S.players.findIndex(p => p.kind !== 'bot');
  const a = G('abilInfo')(S.players[ich]);
  if (!a) throw new Error('keine Fähigkeit ermittelt');
  if (a.k === 'zufall') throw new Error('Zufall nicht aufgelöst');
  // v102: nicht mehr in der Kopfzeile, sondern im Blatt „Fähigkeiten" (Name und Wirkung)
  if ($('hud-name').querySelector('.hud-abil')) throw new Error('Fähigkeit steht noch in der Kopfzeile');
  $('a-abil').onclick();
  const karte = $('sheet-body').querySelector('.abil-card');
  if (!karte || karte.querySelector('b').textContent !== a.n) throw new Error('Blatt zeigt ' + (karte && karte.textContent));
  if (!karte.querySelector('small').textContent) throw new Error('kein Wirkungstext');
  G('closeSheet')();
  // Weltblatt: alle Reiche mit Fähigkeit
  G('worldModal')();
  const rows = [...$('ov-body').querySelectorAll('.civ-row')];
  if (rows.length !== S.players.filter(p => p.kind !== 'barbar').length)
    throw new Error(rows.length + ' Zeilen im Weltblatt');
  const meine = rows.find(r => r.classList.contains('self'));
  if (!meine) throw new Error('das eigene Reich ist nicht hervorgehoben');
  if (!meine.textContent.includes(a.n)) throw new Error('Fähigkeit fehlt im Weltblatt');
  if (!rows.some(r => /keine Fähigkeit/.test(r.textContent)))
    throw new Error('bei Bots fehlt der Hinweis');
  G('closeModal')();
  // und auf Englisch. Achtung: a ist das Objekt aus CIVS, dessen n beim Sprachwechsel
  // mitwandert – der deutsche Name muss vorher als Zeichenkette festgehalten werden.
  const de = String(a.n);
  G('switchLang')('en'); G('redraw')(); $('a-abil').onclick();
  const en = $('sheet-body').querySelector('.abil-card b').textContent;
  G('closeSheet')();
  if (en === de) { G('switchLang')('de'); throw new Error('Fähigkeitsname wechselt die Sprache nicht: ' + en); }
  G('switchLang')('de'); G('redraw')();
  console.log(`       ausgelost: ${de} · englisch: ${en}`);
});
step('Drei Reiche im Aufbau: nur die Plättchenkarte, Doppelte erlaubt (v99)', () => {
  $('m-new').onclick();
  G('setupSetMode')('drei');
  // auf einer festen Karte sitzt jede Zivilisation genau einmal
  $('setup-map').value = '0'; $('setup-map').onchange();
  const slots = [...$('setup-list').children];
  if (slots.length !== 3) throw new Error('nicht drei Plätze, sondern ' + slots.length);
  // Plättchenkarte: jeder Platz wählt frei, auch dieselbe Zivilisation zweimal
  const setze = (i, k) => { const el = $('setup-list').children[i].querySelector('[data-civpick]'); el.value = k; el.onchange(); };
  ['griechenland', 'wikinger', 'russland'].forEach((k, i) => setze(i, k));
  setze(0, 'wikinger');
  const jetzt = [...$('setup-list').children].map(x => x.dataset.civ);
  if (new Set(jetzt).size !== 3) throw new Error('Kollision nicht aufgelöst: ' + jetzt.join(','));
  const karten = [...$('setup-map').options].map(o => o.text);
  if (!karten.some(k => /Plättchenkarte|Tile map/.test(k))) throw new Error('keine Plättchenkarte: ' + karten);
  // feste Karten: höchstens vier Reiche zur Wahl
  const zahlen = [...$('setup-count').options].map(o => +o.value);
  if (zahlen.join() !== '2,3,4') throw new Error('Reiche auf der Originalkarte: ' + zahlen.join(','));
  console.log('       ' + jetzt.join(' · ') + ' | ' + karten.join(' · '));
});
step('Drei Reiche spielen auf der Plättchenkarte', () => {
  [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  mitBots(() => $('setup-go').onclick());
  const st = G('placeState');
  if (st.queue.length !== 1) throw new Error('nicht genau ein Mensch in der Warteschlange');
  if (st.plan.seats.filter(x => x.cell != null).length !== 2)
    throw new Error('die Bots haben nicht schon gelegt');
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  const gut = frei.indexOf(true);
  G('plTap')(rcs[gut][0], rcs[gut][1]);
  G('placeConfirm')();          // legt, deckt auf und beginnt (v99: ohne eigenen Schritt)
  const S = G('S');
  if (S.players.length !== 3) throw new Error('nicht drei Reiche im Spiel');
  if (S.cities.length !== 3) throw new Error('nicht drei Hauptstädte');
  if (S.duel) throw new Error('Duellregeln bei drei Reichen');
  if ($('map').querySelectorAll('[data-r]').length !== 135)
    throw new Error('das große Dreieck hat nicht 135 Felder');
  console.log('       ' + S.map.name + ' · ' + S.map.rows.length + ' × ' + S.map.rows[0].length);
});
/* ============================================ Techtree (v82)
   Der frühere „alternative Techtree" ist der einzige: Mathematik 1 … Schrift 4,
   Bewässerung 1 … Landwirtschaft 5, Chemie 11, Biologie 12, Wiss. Methode 15. Keine Zeile
   mehr im Aufbau. Der alte (bis v81 Standard) lebt nur in Partien weiter, die vor v82 mit
   ihm begonnen wurden. */
// Spalten des Bogens: je Zeitalter vier (Forschung, Produktion, Militär, Spezial)
const bogenSpalte = i => [...$('ov-body').querySelectorAll('.techgrid .techcol')[i].querySelectorAll('.tech')]
  .map(b => [b.querySelector('b').textContent, b.querySelector('.c').textContent]);
const techNamen = keys => keys.map(k => G('TECH_BY_KEY')[k].n).join(', ');
// Wirkungstext der Kachel einer Technologie im offenen Bogen
const kachelText = k => {
  const n = G('TECH_BY_KEY')[k].n;
  const kachel = [...$('ov-body').querySelectorAll('.techgrid .tech')].find(b => b.querySelector('b').textContent === n);
  return kachel ? kachel.querySelector('.eff').textContent : null;
};
/* Herrenlose Felder über das Aktionsblatt beanspruchen (v103: kostenlos, COLONY_CLAIMS je Runde;
   bis v102 kaufen für 3 Münzen). Der Mensch ist am Zug und hat Kolonialismus; `n` Felder werden
   der Reihe nach angetippt. Zurück kommt je Feld, was der Knopf zeigte (Punkte offen/alle,
   gesperrt, Unterzeile), dazu die Münzen danach und wie viele Felder dem Reich gehören; danach ist
   die Ausgangslage wiederhergestellt. */
const felderBeanspruchen = n => {
  const S = G('S'), pi = S.players.findIndex(q => q.kind === 'human'), p = S.players[pi];
  S.cur = pi;                                   // der Mensch handelt, nicht ein Bot
  const cap = G('capitalOf')(S, pi);
  p.techs.kolonialismus = true; p.res.coins = 10;
  const frei = G('within')(cap.r, cap.c, 6).filter(([r, c]) => G('terrainAt')(S, r, c) && !G('isOff')(G('terrainAt')(S, r, c)) &&
    !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c) && !S.players.some((_, i) => G('controlledTiles')(S, i).has(G('key')(r, c))));
  if (frei.length < n) throw new Error('zu wenige herrenlose Felder: ' + frei.length);
  const knoepfe = frei.slice(0, n).map(([r, c]) => {
    G('closeSheet')(); G('tapHex')(r, c);
    const knopf = $('sheet-body').querySelector('.opt[data-label="Feld beanspruchen"]');
    if (!knopf) throw new Error('kein Knopf „Feld beanspruchen" im Aktionsblatt');
    const pp = knopf.querySelector('.cost .pips'), sub = knopf.querySelector('small');
    const k = { offen: pp ? pp.querySelectorAll('i.on').length : -1, alle: pp ? pp.querySelectorAll('i').length : -1,
      aus: knopf.disabled, sub: sub ? sub.textContent : '' };
    if (!knopf.disabled) knopf.onclick();
    return k;
  });
  const muenzen = p.res.coins;
  const gehoert = frei.slice(0, n).filter(([r, c]) => (S.bought[pi] || []).includes(G('key')(r, c))).length;
  G('closeSheet')();
  delete p.techs.kolonialismus; S.bought[pi] = []; delete p.claimRound; delete p.claimCount;
  return { knoepfe, muenzen, gehoert };
};
const NEU_FO = ['mathematik', 'astronomie', 'philosophie', 'schrift'];
const NEU_PR = ['bewaesserung', 'fischerei', 'rad', 'keramik', 'landwirtschaft'];
// Forschung/Industrialisierung – Spalte 8 im Bogen (Zeitalter 2 × 4 Felder + Forschung)
const NEU_FO2 = ['chemie', 'biologie', 'elektrizitaet', 'wiss_methode'];
const ALT_FO = ['schrift', 'mathematik', 'astronomie', 'philosophie'];
const ALT_PR = ['landwirtschaft', 'fischerei', 'rad', 'keramik', 'bewaesserung'];
const ALT_FO2 = ['wiss_methode', 'chemie', 'elektrizitaet', 'biologie'];
const vierReiche = () => {
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
};
// Bogen öffnen, ohne dass Münzen für Wissenschaft einspringen: dann steht auf jeder Kachel
// genau der Preis (v82 zeigt sonst, was tatsächlich abgeht – das prüft ein eigener Schritt).
const bogenMitWissenschaft = () => {
  const S = G('S'), p = S.players[S.cur], merk = Object.assign({}, p.res);
  p.res.sci = 999; $('a-tech').onclick(); p.res = merk;
};
step('Techtree (v82): keine Zeile mehr im Aufbau', () => {
  $('m-new').onclick();
  vierReiche();
  if ($('setup-alttree-row') || $('setup-alttree')) throw new Error('die Zeile „Alternativer Techtree" steht noch im Aufbau');
  if (/Techtree/i.test($('screen-setup').textContent)) throw new Error('der Aufbau nennt noch einen Techtree');
});
step('Techtree: der Bogen zeigt die Leitern nach den Kosten des (einzigen) Techtrees', () => {
  mitBots(() => $('setup-go').onclick());
  const S = G('S');
  if (S.oldTree !== false || 'altTree' in S) throw new Error('neue Partie: oldTree ' + S.oldTree + ', altTree ' + S.altTree);
  bogenMitWissenschaft();
  const fo = bogenSpalte(0), pr = bogenSpalte(1);
  if (fo.map(x => x[0]).join(', ') !== techNamen(NEU_FO)) throw new Error('Forschung/Antike: ' + fo.map(x => x.join(' ')).join(', '));
  if (pr.map(x => x[0]).join(', ') !== techNamen(NEU_PR)) throw new Error('Produktion/Antike: ' + pr.map(x => x.join(' ')).join(', '));
  // Auf der Kachel steht, was die Regelmaschine verlangt – und es steigt die Leiter hinauf
  const pi = S.cur;
  const soll = G('techsIn')(0, 0, S).map(t => String(G('techCost')(S, pi, t))).join();
  if (fo.map(x => x[1]).join() !== soll) throw new Error('Kachelkosten ' + fo.map(x => x[1]) + ' ≠ Rechnung ' + soll);
  const fo2 = bogenSpalte(8);
  if (fo2.map(x => x[0]).join(', ') !== techNamen(NEU_FO2))
    throw new Error('Forschung/Industrialisierung: ' + fo2.map(x => x.join(' ')).join(', '));
  const soll2 = NEU_FO2.map(k => String(G('techCost')(S, pi, G('TECH_BY_KEY')[k]))).join();
  if (fo2.map(x => x[1]).join() !== soll2) throw new Error('Kachelkosten ' + fo2.map(x => x[1]) + ' ≠ Rechnung ' + soll2);
  for (let s = 0; s < 16; s++) {
    const k = bogenSpalte(s).map(x => +x[1]).filter(n => !isNaN(n));
    if (k.some((n, i) => i && n < k[i - 1])) throw new Error('Spalte ' + s + ' fällt: ' + k.join(','));
  }
  const ko = kachelText('kolonialismus'), ku = kachelText('kundschafterei');
  if (ko !== '3× pro Runde: ein herrenloses Feld beanspruchen; dort auch ohne Weg gründen') throw new Error('Kolonialismus-Kachel: ' + ko);
  if (ku !== '1 Tech/Runde kopieren (2× Kosten in Münzen)') throw new Error('Kundschafterei-Kachel: ' + ku);
  G('closeModal')();
  console.log('       Forschung: ' + fo.map(x => x.join(' ')).join(', '));
  console.log('       Produktion: ' + pr.map(x => x.join(' ')).join(', '));
  console.log('       Forschung/Industrialisierung: ' + fo2.map(x => x.join(' ')).join(', '));
});
step('Kolonialismus (v103): drei Felder je Runde beanspruchen, kostenlos – die Punkte am Knopf zählen mit', () => {
  const n = G('COLONY_CLAIMS');
  const { knoepfe, muenzen, gehoert } = felderBeanspruchen(n + 1);
  const punkte = knoepfe.map(k => `${k.offen}/${k.alle}${k.aus ? ' aus' : ''}`).join(' ');
  if (punkte !== '3/3 2/3 1/3 0/3 aus') throw new Error('Punkte am Knopf: ' + punkte);
  if (knoepfe.some(k => k.sub)) throw new Error('Unterzeile am Knopf: ' + knoepfe.map(k => k.sub).join(' | '));
  if (muenzen !== 10 || gehoert !== n) throw new Error(`Münzen ${muenzen} (soll 10), dem Reich gehören ${gehoert} von ${n}`);
  console.log('       Punkte ' + punkte + ' · Münzen unverändert · ' + gehoert + ' Felder');
});
/* v104 (gemeldet vom Autor): neben einem fremden beanspruchten Feld wird nicht gegründet – die Karte
   im Gründungsmodus blendet den Platz ab, das Gründungsblatt sagt warum. */
step('v104: Gründungsmodus – kein Platz neben einem fremden Anspruch', () => {
  const S = G('S'), pi = S.players.findIndex(q => q.kind === 'human'), p = S.players[pi];
  S.cur = pi;
  const andere = S.players.findIndex((q, i) => i !== pi && !q.dead);
  const merkRes = Object.assign({}, p.res); p.res = { sci: 0, food: 99, coins: 0 };
  const cap = G('capitalOf')(S, pi), key = G('key');
  // ein freier Platz und daneben ein herrenloses Feld, das der andere beansprucht
  const plaetze = G('within')(cap.r, cap.c, 7).filter(([r, c]) => !G('foundSiteError')(S, pi, r, c));
  let platz = null, feld = null;
  for (const [r, c] of plaetze) {
    feld = G('neighbors')(r, c).find(([a, b]) => { const t = G('terrainAt')(S, a, b);
      return t && !G('isOff')(t) && !G('cityAt')(S, a, b) && !S.players.some((_, i) => G('controlledTiles')(S, i).has(key(a, b))); });
    if (feld) { platz = [r, c]; break; }
  }
  if (!platz) throw new Error('kein Platz mit herrenlosem Nachbarfeld');
  const merkB = S.bought[andere];
  S.bought[andere] = (merkB || []).concat([key(feld[0], feld[1])]);
  try {
    $('a-found').onclick();
    const mark = $('map').querySelector(`[data-rc="${platz[0]}/${platz[1]}"][data-found]`);
    if (!mark || mark.getAttribute('data-found') !== 'nein') throw new Error('Karte: ' + (mark && mark.getAttribute('data-found')) + ' statt nein');
    G('tapHex')(platz[0], platz[1]);
    const knopf = $('sheet-body').querySelector('[data-label="Hier gründen"]');
    if (!knopf || !knopf.disabled || !/Nicht auf oder direkt neben gegnerischem Gebiet/.test(knopf.textContent))
      throw new Error('Gründungsblatt: ' + (knopf ? knopf.textContent : 'kein Knopf'));
    console.log(`       Platz ${platz.join('/')} neben dem Anspruch ${feld.join('/')}: abgeblendet, „${knopf.querySelector('small').textContent}"`);
  } finally {
    G('closeSheet')(); if (G('ui').mode === 'found') $('a-found').onclick();
    S.bought[andere] = merkB || []; p.res = merkRes;
  }
});
step('Techtree: Regelbogen mit den Kosten, kein Hinweis auf einen anderen Techtree', () => {
  G('rulesModal')();
  const zeilen = [...$('ov-body').querySelectorAll('.rule-tech')]
    .map(d => [d.querySelector('b').textContent, d.querySelector('.c').textContent]);
  const K = G('TECH_BY_KEY'), reihe = zeilen.map(z => z[0]);
  const kosten = ['schrift', 'mathematik', 'landwirtschaft', 'bewaesserung']
    .map(k => (zeilen.find(z => z[0] === K[k].n) || [])[1]).join();
  if (kosten !== '4,1,5,1') throw new Error('Regelbogen zeigt ' + kosten);
  if (reihe.indexOf(K.mathematik.n) > reihe.indexOf(K.schrift.n)) throw new Error('Regelbogen: Schrift vor Mathematik');
  if (reihe.indexOf(K.bewaesserung.n) > reihe.indexOf(K.landwirtschaft.n)) throw new Error('Regelbogen: Landwirtschaft vor Bewässerung');
  const kosten2 = ['wiss_methode', 'chemie', 'biologie']
    .map(k => (zeilen.find(z => z[0] === K[k].n) || [])[1]).join();
  if (kosten2 !== '15,11,12') throw new Error('Regelbogen zeigt für Wiss. Methode/Chemie/Biologie ' + kosten2);
  const pos = NEU_FO2.map(k => reihe.indexOf(K[k].n));
  if (pos.some((x, i) => x < 0 || (i && x < pos[i - 1]))) throw new Error('Regelbogen: Industrialisierung nicht nach Kosten');
  if (/Techtree/.test($('ov-body').textContent)) throw new Error('Regelbogen nennt einen Techtree');
  G('closeModal')();
  $('hud-civ').onclick();
  if (/Techtree/.test($('ov-body').textContent)) throw new Error('Weltblatt nennt einen Techtree');
  G('closeModal')();
  if (/Techtree/.test(G('S').log[0].m)) throw new Error('Protokollkopf: ' + G('S').log[0].m);
  console.log('       Regelbogen Schrift/Mathematik/Landwirtschaft/Bewässerung: ' + kosten +
    ' · Wiss. Methode/Chemie/Biologie: ' + kosten2);
});
step('Techtree: „Nochmal spielen" – auch ein Rezept aus v70–v81 mit altTree gibt den heutigen', () => {
  const rec = G('S').recipe;
  if (!rec || 'altTree' in rec) throw new Error('das Rezept trägt noch einen Schalter');
  G('startFromRecipe')(rec);
  if (G('S').oldTree !== false) throw new Error('die neue Partie läuft im alten Techtree');
  for (const schalter of [false, true]) {
    const alt = JSON.parse(JSON.stringify(rec)); alt.altTree = schalter;       // Rezept aus v70–v81
    G('startFromRecipe')(alt);
    if (G('S').oldTree !== false) throw new Error('Rezept mit altTree ' + schalter + ': alter Techtree');
  }
});
step('Techtree: auch der Bogen in der Legephase – und die Partie danach (v101: mit den Siegschwellen des Duells)', () => {
  $('m-new').onclick();
  G('setupSetMode')('duell');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();     // seit v85 nicht mehr die einzige Duellkarte
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  $('setup-list').children[1].querySelector('[data-kind="ki"]').onclick();
  mitBots(() => $('setup-go').onclick());
  if (!$('screen-place').classList.contains('show')) throw new Error('keine Legephase');
  $('pl-tech').onclick();
  const fo = bogenSpalte(0).map(x => x[0]).join(', ');
  if (fo !== techNamen(NEU_FO)) throw new Error('Legephase: ' + fo);
  // v101: die Siegschwellen des Duells – bis v100 zeigte die Legephase hier 3/5 und 1/2
  const bogen2 = $('ov-body').textContent;
  const LD = G('victoryLabels')('duell');
  if (!bogen2.includes(`>${LD.theologie} der Bevölkerung zum Sieg`) || !bogen2.includes(`>${LD.un} der Bevölkerung zum Sieg`))
    throw new Error(`Legephase im Duell: Theologie/UN nicht ${LD.theologie} und ${LD.un}`);
  const fo2 = bogenSpalte(8).map(x => x[0]).join(', ');
  if (fo2 !== techNamen(NEU_FO2)) throw new Error('Legephase, Industrialisierung: ' + fo2);
  G('closeModal')();
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  const gut = frei.indexOf(true);
  G('plTap')(rcs[gut][0], rcs[gut][1]);
  G('placeConfirm')();            // legt – seit v99 beginnt danach gleich das Spiel
  if (!$('screen-game').classList.contains('show')) throw new Error('das Spiel beginnt nicht');
  if (G('S').oldTree !== false) throw new Error('nach dem Legen läuft die Partie im alten Techtree');
  console.log('       Legephase: ' + fo);
});
step('Alter Techtree: eine Partie von v81 läuft mit ihm weiter – Bogen, Regelbogen und Weltblatt sagen es', () => {
  $('m-new').onclick();
  vierReiche();
  $('setup-go').onclick();
  // Spielstand wie aus v81 im damaligen Standard: kein oldTree, altTree false
  const v81 = JSON.parse(JSON.stringify(G('S')));
  delete v81.oldTree; v81.altTree = false;
  G('store')('hochciv.save', v81);
  G('show')('screen-menu');
  $('m-continue').onclick();
  const S = G('S');
  if (S.oldTree !== true || 'altTree' in S) throw new Error('geladen: oldTree ' + S.oldTree + ', altTree ' + S.altTree);
  bogenMitWissenschaft();
  const fo = bogenSpalte(0).map(x => x[0]).join(', '), pr = bogenSpalte(1).map(x => x[0]).join(', ');
  const fo2 = bogenSpalte(8).map(x => x[0]).join(', ');
  G('closeModal')();
  if (fo !== techNamen(ALT_FO) || pr !== techNamen(ALT_PR) || fo2 !== techNamen(ALT_FO2))
    throw new Error('Bogen: ' + [fo, pr, fo2].join(' | '));
  G('rulesModal')();
  const regeln = $('ov-body').textContent;
  G('closeModal')();
  if (!/noch der alte Techtree/.test(regeln)) throw new Error('kein Hinweis im Regelbogen');
  $('hud-civ').onclick();
  const welt = $('ov-body').textContent;
  G('closeModal')();
  if (!/Alter Techtree · Schrift 1, Mathematik 2/.test(welt)) throw new Error('Weltblatt nennt ihn nicht');
  // auf Englisch ebenso
  G('switchLang')('en');
  $('hud-civ').onclick();
  const weltEn = $('ov-body').textContent;
  G('closeModal')();
  G('switchLang')('de');
  if (!/Old tech tree · /.test(weltEn)) throw new Error('englisches Weltblatt: ' + weltEn.slice(0, 120));
  console.log('       Forschung: ' + fo);
});

/* ============================================ Kosten am Knopf (v82)
   Ab Werk zeigen die Knöpfe, was tatsächlich abgeht: Gründen für 10 Nahrung mit 8 im
   Vorrat zeigt „8🌾 4🪙". In den Einstellungen („Kosten ohne Umtausch anzeigen") wieder
   nur der Preis. Reicht es nicht oder wird nichts umgetauscht, steht der Preis da. */
step('Kosten (v82): das Beispiel des Autors – 10 Nahrung mit 8 im Vorrat zeigt 8🌾 4🪙', () => {
  // Ohne Ereignisse (v87): Die Häkchen aus den Modulschritten stehen hier noch, und eine
  // Hungersnot der ersten Runde macht Nahrung doppelt so teuer (4 Münzen statt 2) – dann
  // schlugen dieser und der nächste Schritt grundlos an (gesehen beim Prüfen von v87,
  // „8🌾 8🪙" statt „8🌾 4🪙"; vorbestehend, die Ereignisse sind Zufall).
  $('m-new').onclick(); vierReiche();
  const mitEreignis = $('setup-events').checked;
  $('setup-events').checked = false; $('setup-events').onchange();
  $('setup-go').onclick();
  $('setup-events').checked = mitEreignis; $('setup-events').onchange();
  const S = G('S'), p = S.players[S.cur], kt = G('costText');
  if ('listPrice' in G('prefs')) throw new Error('v102: den Schalter „Kosten ohne Umtausch" gibt es nicht mehr');
  p.res = { sci: 0, food: 8, coins: 10 };
  const fall = [
    [kt({ food: 10 }, '10🌾'), '8🌾 4🪙', 'Beispiel des Autors'],
    [kt({ food: 8 }, '8🌾'), '8🌾', 'genug Nahrung: der Preis'],
    [kt({ food: 13 }, '13🌾'), '8🌾 10🪙', 'alle Münzen'],
    [kt({ food: 14 }, '14🌾'), '14🌾', 'reicht nicht: der Preis'],
    [kt({ food: 2, coins: 3 }, '2🌾 3🪙'), '2🌾 3🪙', 'Wachstum ohne Umtausch'],
  ];
  p.res = { sci: 0, food: 1, coins: 10 };
  fall.push([kt({ food: 2, coins: 3 }, '2🌾 3🪙'), '1🌾 5🪙', 'Wachstum: fehlende Nahrung in Münzen, dazu die Münzkosten']);
  p.res = { sci: 1, food: 0, coins: 10 };
  fall.push([kt({ sci: 3 }, '3'), '1🔬 4🪙', 'Forschung: fehlende Wissenschaft in Münzen']);
  const falsch = fall.filter(([ist, soll]) => ist !== soll);
  if (falsch.length) throw new Error(falsch.map(([ist, soll, was]) => `${was}: „${ist}" statt „${soll}"`).join(' · '));
  // Die Anzeige ist dieselbe Rechnung wie das Bezahlen – und lässt den Vorrat in Ruhe
  p.res = { sci: 0, food: 8, coins: 10 };
  const bez = G('costPaid')(S, S.cur, { food: 10 });
  if (JSON.stringify(p.res) !== JSON.stringify({ sci: 0, food: 8, coins: 10 })) throw new Error('die Vorschau hat bezahlt');
  G('pay')(S, S.cur, 'food', 10);
  if (p.res.food !== 8 - bez.food || p.res.coins !== 10 - bez.coins) throw new Error('Bezahlen weicht von der Anzeige ab');
  console.log('       ' + fall.map(([ist, , was]) => was.split(':')[0] + ' ' + ist).join(' · '));
});
step('Kosten: Gründungsblatt, Karte, Bogen und Stadtblatt zeigen, was abgeht', () => {
  const S = G('S'), pi = S.cur, p = S.players[pi], cap = G('capitalOf')(S, pi);
  // Ein Platz, der mehr Nahrung kostet als da ist, aber mit Münzen bezahlbar bleibt
  p.res = { sci: 0, food: 2, coins: 60 };
  const plaetze = G('within')(cap.r, cap.c, 7).filter(([r, c]) => !G('foundSiteError')(S, pi, r, c));
  const ziel = plaetze.find(([r, c]) => G('foundCost')(S, pi, r, c) > 2);
  if (!ziel) throw new Error('kein Platz, der mehr als 2 Nahrung kostet');
  const kosten = G('foundCost')(S, pi, ziel[0], ziel[1]);
  const soll = `2🌾 ${(kosten - 2) * 2}🪙`;
  $('a-found').onclick();
  // Die Karte bleibt beim Preis – sie dient dem Vergleich der Plätze
  const mark = $('map').querySelector(`[data-rc="${ziel[0]}/${ziel[1]}"][data-found]`);
  if (mark.getAttribute('data-found') !== 'ja' || mark.nextSibling.textContent !== String(kosten))
    throw new Error('Karte: ' + mark.getAttribute('data-found') + ' ' + mark.nextSibling.textContent + ' statt ja ' + kosten);
  G('tapHex')(ziel[0], ziel[1]);
  const knopf = $('sheet-body').querySelector('[data-label="Hier gründen"]');
  if (knopf.querySelector('.cost').textContent !== soll) throw new Error('Gründungsblatt: ' + knopf.querySelector('.cost').textContent + ' statt ' + soll);
  G('closeSheet')(); $('a-found').onclick();
  // Bogen: eine verfügbare Technologie, die mehr kostet als die Wissenschaft im Vorrat
  p.res = { sci: 1, food: 0, coins: 60 };
  const t = G('researchable')(S, pi).find(x => x.k !== 'singularitaet' && G('techCost')(S, pi, x) > 1);
  if (!t) throw new Error('keine passende Technologie verfügbar');
  const tk = G('techCost')(S, pi, t);
  $('a-tech').onclick();
  const kachel = [...$('ov-body').querySelectorAll('.techgrid .tech')].find(b => b.querySelector('b').textContent === t.n);
  const tsoll = `1🔬 ${(tk - 1) * 2}🪙`;
  if (kachel.querySelector('.c').textContent !== tsoll) throw new Error('Bogen: ' + kachel.querySelector('.c').textContent + ' statt ' + tsoll);
  // nicht verfügbare Kacheln behalten den Preis – dort wäre die Rechnung hypothetisch
  const gesperrt = [...$('ov-body').querySelectorAll('.techgrid .tech.locked .c')].map(x => x.textContent);
  if (!gesperrt.length || gesperrt.some(x => !/^\d+$/.test(x))) throw new Error('gesperrte Kacheln: ' + gesperrt.slice(0, 5).join(', '));
  G('closeModal')();
  // Stadtblatt: Wachstum mit zu wenig Nahrung
  p.res = { sci: 0, food: 0, coins: 60 };
  const preis = G('growPrice')(S, pi, cap);
  G('tapHex')(cap.r, cap.c);
  const wachsen = $('sheet-body').querySelector('[data-label="Bevölkerungswachstum"] .cost').textContent;
  const wsoll = preis.food ? `${preis.food * 2 + preis.coins}🪙` : `${preis.coins}🪙`;
  G('closeSheet')();
  if (!wachsen.endsWith(wsoll) || /🌾/.test(wachsen)) throw new Error('Wachsen: ' + wachsen + ' statt ' + wsoll);
  console.log(`       Gründen ${kosten}🌾 → ${soll} · ${t.n} ${tk} → ${tsoll} · Wachsen ${preis.food}🌾 ${preis.coins}🪙 → ${wachsen}`);
});

step('Karteneditor zeigt Felder außerhalb der Karte', () => {
  G('__set')('myMaps', []);
  $('m-editor').onclick();
  const felder = $('ed-map').querySelectorAll('[data-r]').length;
  const zeilen = G('__get')('editMap').rows;
  if (felder !== zeilen.length * zeilen[0].length)
    throw new Error('im Editor fehlen Felder: ' + felder);
  // ein Feld auf X setzen und wieder zurücknehmen
  G('__set')('edTool', 'X');
  G('edTap')(0, 0);
  if (G('__get')('editMap').rows[0][0] !== 'X') throw new Error('X lässt sich nicht setzen');
  if (!$('ed-map').querySelector('[data-r="0"][data-c="0"]'))
    throw new Error('ein X-Feld ist im Editor nicht mehr antippbar');
  G('__set')('edTool', 'G');
  G('edTap')(0, 0);
  if (G('__get')('editMap').rows[0][0] !== 'G') throw new Error('X lässt sich nicht zurücknehmen');
  G('show')('screen-menu');
});

/* ================================================ KI (js/ki.js, v77)
   Sitzart neben Mensch (Bots stehen seit v84 nicht mehr zur Wahl). Die KI spielt nach den Regeln für Menschen; hier
   wird die Oberfläche geprüft: Aufbau, Züge mit „Weiter", Legephase, Englisch und
   „Nochmal spielen" mit KI-Stufen. */
// 'bot' = ein Bot-Platz wie in einem Spielstand von früher: im Aufbau KI, beim Start mit
// mitBots(…, aufbauBots) zum Bot gemacht
let aufbauBots = [];
const kiAufbau = (mode, kinds, map) => {
  $('m-new').onclick();
  G('setupSetMode')(mode);
  if (map != null) { $('setup-map').value = map; $('setup-map').onchange(); }
  aufbauBots = kinds.map((k, i) => k === 'bot' ? i : -1).filter(i => i >= 0);
  kinds.forEach((k, i) => $('setup-list').children[i].querySelector(`[data-kind="${k === 'bot' ? 'ki' : k}"]`).onclick());
};
step('KI: Aufbau bietet Mensch und KI – Gegner sind ab Werk die KI', () => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  // frisch zeichnen, damit keine Wahl aus früheren Schritten stehen bleibt
  $('setup-list').innerHTML = ''; G('renderSlots')();
  const plaetze = [...$('setup-list').children];
  const arten = plaetze.map(x => [...x.querySelectorAll('[data-kind]')].map(b => b.dataset.kind).join('/'));
  if (!arten.every(a => a === 'human/ki')) throw new Error('Sitzarten: ' + arten.join(' | '));
  const an = plaetze.map(x => x.querySelector('[data-kind].on').dataset.kind);
  if (an.join(',') !== 'human,ki,ki,ki') throw new Error('Vorgabe ist ' + an.join(','));
  if ($('setup-kilevel-row').hidden) throw new Error('KI-Stufe fehlt, obwohl KI am Tisch sitzt');
  if ($('setup-kilevel').value !== G('KI_DEFAULT_LEVEL')) throw new Error('KI-Stufe ist nicht die Vorgabe');
  if (plaetze[1].querySelector('[data-abil]').disabled) throw new Error('die KI darf keine Fähigkeit wählen');
  plaetze.slice(1).forEach(x => x.querySelector('[data-kind="human"]').onclick());
  if (!$('setup-kilevel-row').hidden) throw new Error('ohne KI steht ihre Zeile noch da');
  const opt = [...$('setup-start').options].map(o => o.textContent);
  plaetze[1].querySelector('[data-kind="ki"]').onclick();
  if (![...$('setup-start').options].some(o => /\(KI\)/.test(o.textContent)))
    throw new Error('Startspieler-Liste nennt die KI nicht: ' + opt.join(','));
});
step('KI: Züge laufen über das Blatt mit „Weiter", dann ist wieder der Mensch dran', () => {
  kiAufbau('vier', ['human', 'ki', 'ki', 'ki'], '0');
  $('setup-start').value = '0'; $('setup-start').onchange();
  // Ohne Ereignisse (v83): Die Häkchen aus den Modulschritten stehen hier noch, und ein
  // Ereignis der ersten Runde lässt eine KI zu Recht untätig (gemessen: 23 von 600 ersten
  // KI-Zügen, in v82 mit denselben Startwerten genauso) – unten wird aber geprüft, dass jede
  // gehandelt hat. Der Schritt prüft den Ablauf mit „Weiter", nicht die Ereignisse.
  const mitEreignis = $('setup-events').checked;
  $('setup-events').checked = false; $('setup-events').onchange();
  $('setup-go').onclick();
  $('setup-events').checked = mitEreignis; $('setup-events').onchange();
  const S = G('S');
  if (AUTO(G('P')(S))) throw new Error('das Spiel beginnt nicht beim Menschen');
  zugEnde();
  let n = 0, titel = '';
  while (G('P')(G('S')).kind === 'ki' && !G('S').over && n++ < 6) {
    titel = $('sheet-body').querySelector('h3').textContent;
    if (!/\(KI\)/.test(titel)) throw new Error('Blatt nennt die KI nicht: ' + titel);
    if (!G('ui').botLock) throw new Error('Blatt während des KI-Zugs nicht gesperrt');
    if (!$('bot-next')) throw new Error('kein „Weiter"');
    // wie beim Bot-Zug: kein Gründungsmodus, „Fähigkeiten" zu und ohne Zahl (v87 – die
    // Erträge der KI zeigte der Umschalter bis v86 aus Sicht des Menschen; er ist weg)
    if (!$('a-abil').disabled || !$('a-abil-n').hidden) throw new Error('„Fähigkeiten" ist im KI-Zug frei');
    if (!$('a-found').disabled) throw new Error('„Stadt gründen" ist im KI-Zug frei');
    $('a-found').onclick();
    if (G('ui').mode === 'found') throw new Error('Gründungsmodus im KI-Zug');
    $('bot-next').onclick();
  }
  if (!G('S').over && G('P')(G('S')).kind !== 'human') throw new Error('nach den KI-Zügen ist nicht der Mensch dran');
  // Jede KI hat in ihrem Zug gehandelt: geforscht, ist gewachsen oder hat gegründet. (Bis v77
  // stand hier „hat geforscht" – seit die Stufe Mittel Möglichkeiten übersieht (v78), lässt
  // sie im ersten Zug auch einmal die Forschung aus. Die Partie startet mit Zufallswert.)
  const kis = S.players.map((p, i) => i).filter(i => S.players[i].kind === 'ki');
  const tat = i => Object.keys(S.players[i].techs).length + G('citiesOf')(S, i).length - 1 + G('popOf')(S, i) - G('citiesOf')(S, i).length;
  if (!kis.every(i => tat(i) > 0)) throw new Error('eine KI hat in ihrem Zug nichts getan');
  if (S.armies.some(a => S.players[a.owner].kind === 'ki' && G('cityAt')(S, a.r, a.c)))
    throw new Error('eine KI-Armee steht noch in einer Stadt');
  console.log(`       ${n} KI-Züge · ` + kis.map(i => `${G('civOf')(S.players[i]).n}: ${Object.keys(S.players[i].techs).length} Techs, ${G('citiesOf')(S, i).length} Städte, ${G('popOf')(S, i)} Bev.`).join(', '));
});
/* Gesperrter Bildschirm (v80, gemeldet): der Mensch war am Zug, das Blatt eines KI-Zugs
   aber noch gesperrt – „Weiter" ohne Wirkung, Sheet nicht zu schließen. Auslöser nicht
   nachgestellt; geprüft wird, dass keiner der Wege dorthin mehr hängen bleibt. */
const kiTisch = () => {
  kiAufbau('vier', ['human', 'ki', 'ki', 'ki'], '0');
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-go').onclick();
  return G('S');
};
step('Sperre: „Zug beenden" wirkt nicht, solange das Blatt eines KI-Zugs offen ist', () => {
  const S = kiTisch();
  zugEnde();                               // Mensch beendet, erste KI zieht
  if (!G('ui').botLock || !$('bot-next')) throw new Error('kein gesperrtes KI-Blatt');
  const cur = S.cur, laenge = S.log.length;
  G('endHumanTurn')();                                // käme es doch durch: zweiter Kampf, Zug übersprungen
  if (S.cur !== cur || S.log.length !== laenge) throw new Error('Zug beenden lief während des KI-Blatts');
  while (AUTO(G('P')(S)) && !S.over && $('bot-next')) $('bot-next').onclick();
});
step('Sperre: beginnt der Zug des Menschen, ist ein übrig gebliebenes KI-Blatt weg', () => {
  const S = kiTisch();
  zugEnde();
  // der gemeldete Zustand: Mensch am Zug, KI-Blatt noch gesperrt
  let g = 0;
  while (AUTO(G('P')(S)) && g++ < 8) G('advanceTurn')(S);
  if (!G('ui').botLock || !$('sheet').classList.contains('locked')) throw new Error('Ausgangslage nicht hergestellt');
  G('humanTurnStart')();
  if (G('ui').botLock || $('sheet').classList.contains('locked') || $('sheet').classList.contains('open'))
    throw new Error('die Sperre steht noch');
  if ($('a-end').disabled) throw new Error('„Zug beenden" bleibt gesperrt');
});
step('Sperre: dieselbe KI zieht nicht zweimal (Neuladen mitten im KI-Blatt)', () => {
  const S = kiTisch();
  zugEnde();
  const ki = S.cur;
  const vorher = JSON.stringify(S.players[ki]) + S.armies.length + S.log.length;
  const zeilen = $('sheet-body').querySelectorAll('.logline, details').length;
  // wie nach einem Neuladen: derselbe Spielstand, runBots noch einmal
  G('runBots')();
  if (G('S').cur !== ki) throw new Error('der Zug ist weitergesprungen');
  if (JSON.stringify(S.players[ki]) + S.armies.length + S.log.length !== vorher) throw new Error('die KI hat ein zweites Mal gezogen');
  if ($('sheet-body').querySelectorAll('.logline, details').length !== zeilen) throw new Error('das Blatt zeigt nicht mehr, was sie getan hat');
  while (AUTO(G('P')(S)) && !S.over && $('bot-next')) $('bot-next').onclick();
});
step('Sperre: ein Fehler im KI-Zug hält das Spiel nicht an – er steht im Protokoll', () => {
  const S = kiTisch();
  const echt = G('kiTurn');
  window.__set('kiTurn', () => { throw new Error('Testfehler'); });
  const ce = console.error; console.error = () => { };   // der absichtliche Fehler muss nicht in die Ausgabe
  try { zugEnde(); }
  finally { window.__set('kiTurn', echt); console.error = ce; }
  if (!G('ui').botLock || !$('bot-next')) throw new Error('kein KI-Blatt nach dem Fehler');
  if (!/Interner Fehler.*Testfehler/.test($('sheet-body').textContent)) throw new Error('der Fehler steht nicht im Blatt');
  const fehler = G('UI_ERRORS').splice(0);
  if (fehler.length !== 1) throw new Error('UI_ERRORS: ' + fehler.join(' | '));
  while (AUTO(G('P')(S)) && !S.over && $('bot-next')) $('bot-next').onclick();
  if (!S.over && AUTO(G('P')(S))) throw new Error('danach geht es nicht weiter');
});
step('KI: in der Legephase legt die KI selbst, gefragt wird nur der Mensch', () => {
  kiAufbau('duell', ['human', 'ki'], 'plaettchen');
  $('setup-go').onclick();
  const st = G('placeState');
  if (!st) throw new Error('keine Legephase');
  if (st.queue.length !== 1) throw new Error(`${st.queue.length} Plätze warten statt einem`);
  const ki = st.plan.seats.find(seat => st.cfg.players[seat.idx].kind === 'ki');
  if (!ki || ki.cell == null) throw new Error('die KI hat nicht gelegt');
  if (!G('placeOptions')(st.plan, ki, ki.o)[ki.cell]) throw new Error('die KI liegt auf einem verbotenen Feld');
  const seat = G('placeSeatNow')();
  const rcs = G('slotRC')(st.plan, seat.slot), ok = G('placeOptions')(st.plan, seat, st.o);
  const i = ok.indexOf(true);
  G('plTap')(rcs[i][0], rcs[i][1]);
  G('placeConfirm')();            // aufdecken und beginnen (v99: ohne eigenen Schritt)
  const S = G('S');
  if (!S || S.cities.length !== 2) throw new Error('das Spiel beginnt nicht mit zwei Hauptstädten');
  let n = 0;
  while (AUTO(G('P')(G('S'))) && !G('S').over && n++ < 3 && $('bot-next')) $('bot-next').onclick();
});
step('KI: auf Englisch heißen Sitzart, Stufe und Blatt „AI"', () => {
  G('switchLang')('en');
  G('clearMissing')();
  kiAufbau('vier', ['human', 'ki', 'ki', 'ki'], '0');
  const knoepfe = [...$('setup-list').children[1].querySelectorAll('[data-kind]')].map(b => b.textContent);
  if (!knoepfe.includes('AI')) throw new Error('Knopf nicht übersetzt: ' + knoepfe.join('/'));
  const stufen = [...$('setup-kilevel').options].map(o => o.textContent);
  if (stufen.join(',') !== 'Easy,Medium,Hard') throw new Error('Stufen: ' + stufen.join(','));
  const zeile = $('setup-kilevel-row').querySelector('span').textContent.trim();
  if (zeile !== 'AI') { G('switchLang')('de'); throw new Error('Zeile: ' + zeile); }
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-go').onclick();
  zugEnde();
  let n = 0, titel = '';
  while (AUTO(G('P')(G('S'))) && !G('S').over && n++ < 6) {
    const h = $('sheet-body').querySelector('h3').textContent;
    if (G('P')(G('S')).kind === 'ki') titel = h;
    $('bot-next').onclick();
  }
  if (!/\(AI\)/.test(titel)) throw new Error('Blatt der KI: ' + titel);
  const fehlt = G('missingStrings')().filter(k => /KI|forscht|greift|verteidigt|flankiert|kauft|baut|gründet|opfert|kopiert|wächst|Rückschau|gratis/.test(k));
  if (fehlt.length) throw new Error('unübersetzt: ' + fehlt.join(' | '));
  G('switchLang')('de');
});
step('KI: „Nochmal spielen" nach einem Sieg eine KI-Stufe schwerer', () => {
  kiAufbau('vier', ['human', 'ki', 'ki', 'ki'], '0');
  $('setup-kilevel').value = 'leicht';
  $('setup-go').onclick();
  const S = G('S');
  const mensch = S.players.findIndex(p => p.kind === 'human');
  if (S.players.find(p => p.kind === 'ki').kiLevel !== 'leicht') throw new Error('Stufe aus dem Aufbau fehlt');
  G('claimVictory')(S, mensch, 'Wirtschaftssieg (Test)');
  let guard = 0;
  while (!G('S').over && guard++ < 8) G('endTurn')(S);
  G('gameOver')();
  const text = $('go-again').textContent;
  if (!text.endsWith(G('kiLevelName')('mittel'))) throw new Error('kein Hinweis auf die nächste KI-Stufe: ' + text);
  $('go-again').onclick();
  const nachher = G('S').players.filter(p => p.kind === 'ki').map(p => p.kiLevel);
  if (!nachher.every(k => k === 'mittel')) throw new Error('nach dem Sieg: ' + nachher.join(','));
  console.log('       leicht → Sieg → ' + nachher[0]);
});

/* CIV_KEYS ist eine gemeinsame Liste, kein frisches Array je Aufruf. Der Aufbau
   schreibt an mehreren Stellen in Schlüssellisten (Doppelungen auflösen, Auslosung) –
   wer dort die gemeinsame Liste nimmt statt einer Kopie, verbiegt sie für die ganze
   Sitzung. Dieser Schritt kommt zuletzt, nachdem der Aufbau vielfach gelaufen ist. */
step('CIV_KEYS ist nach dem ganzen Durchlauf unverändert', () => {
  const ist = G('CIV_KEYS'), soll = G('CIVS').map(c => c.k);
  if (ist.join(',') !== soll.join(','))
    throw new Error('CIV_KEYS wurde verändert: ' + ist.join(',') + ' statt ' + soll.join(','));
});

/* Abgefangene Fehler im Zugablauf (sicher, v80) zählen hier mit: das Spiel läuft dann zwar
   weiter, aber ein Fehler bleibt ein Fehler. */
step('Kontrollzone: wer hineinzieht, hält an – Meldung, und das Blatt sagt warum (v80)', () => {
  const S = kiTisch(), pi = S.cur, feind = (pi + 1) % S.players.length;
  const nb = G('neighbors'), dist = G('hexDistance'), frei = (who, [r, c]) =>
    G('canStop')(S, who, r, c) && G('TERRAIN')[G('terrainAt')(S, r, c)].land;
  S.players[feind].techs.schiesspulver = true;
  // Wache W, Ziel B daneben, Start A zwei Felder von W entfernt – alles freies Land
  let lage = null;
  for (let r = 0; r < 40 && !lage; r++) for (let c = 0; c < 40 && !lage; c++) {
    if (!G('terrainAt')(S, r, c) || !frei(feind, [r, c])) continue;
    for (const B of nb(r, c)) {
      if (lage || !frei(pi, B)) continue;
      const A = nb(...B).find(x => dist(x[0], x[1], r, c) === 2 && frei(pi, x));
      if (A) lage = { W: [r, c], B, A };
    }
  }
  if (!lage) throw new Error('keine passende Lage auf der Karte');
  const a = { id: S.nextId++, owner: pi, r: lage.A[0], c: lage.A[1], mp: 3, born: 0 };
  S.armies.push(a, { id: S.nextId++, owner: feind, r: lage.W[0], c: lage.W[1], mp: 0, born: 0 });
  G('redraw')();
  G('tapHex')(...lage.A);
  const b = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Armee bewegen/.test(x.textContent));
  if (!b || b.disabled) throw new Error('Armee nicht anwählbar');
  b.onclick();
  G('tapHex')(...lage.B);
  if (a.r !== lage.B[0] || a.c !== lage.B[1]) throw new Error('Armee ist nicht ins Zielfeld gezogen');
  if (!a.halted || a.mp !== 0) throw new Error('Armee hält in der Kontrollzone nicht an');
  if (!/Kontrollzone/.test($('toast').textContent)) throw new Error('keine Meldung: ' + $('toast').textContent);
  G('tapHex')(...lage.B);
  const b2 = [...$('sheet-body').querySelectorAll('.opt')].find(x => /Armee bewegen/.test(x.textContent));
  if (!b2 || !b2.disabled || !/Kontrollzone/.test(b2.textContent)) throw new Error('Blatt: ' + (b2 ? b2.textContent : 'kein Knopf'));
  G('closeSheet')();
  console.log('       Wache ' + lage.W + ', Start ' + lage.A + ', angehalten auf ' + lage.B + ' · „' + $('toast').textContent + '"');
});
step('Regelbogen: Bewegung, Straßen, Eisenbahn und Kontrollzone (v81), auch auf Englisch', () => {
  G('rulesModal')();
  const de = $('ov-body').textContent.replace(/\s+/g, ' ');
  for (const t of ['Bewegung, Straßen und Eisenbahn', 'Kontrollzone (Schießpulver)',
    'Eisenbahn 2 Münzen, auf einer Straße 1', 'Die Luftwaffe ignoriert Kontrollzonen',
    'nur eine fremde Stadt unterbricht ihn. Mit Bürokratie zählt das doppelt.'])
    if (!de.includes(t)) throw new Error('fehlt: ' + t);
  // nach dem Absatz zur Nahrung, vor den Geländeerträgen; die Handelsrouten genau einmal
  const pos = ['Die Nahrungsproduktion', 'Bewegung, Straßen und Eisenbahn', 'Handelsrouten: jede eigene Stadt',
    'Kontrollzone (Schießpulver)', 'Geländeerträge je Feld'].map(t => de.indexOf(t));
  if (pos.some((x, i) => x < 0 || (i && x < pos[i - 1]))) throw new Error('Reihenfolge: ' + pos.join(','));
  if (de.split('Handelsrouten: jede eigene Stadt').length !== 2) throw new Error('Handelsrouten nicht genau einmal');
  G('closeModal')();
  G('switchLang')('en');
  try {
    G('clearMissing')();
    G('rulesModal')();
    const en = $('ov-body').textContent.replace(/\s+/g, ' ');
    for (const t of ['Movement, roads and railways', 'Zone of control (Gunpowder)', 'The Air force ignores zones of control',
      'only a foreign city breaks it. With Bureaucracy this counts double.'])
      if (!en.includes(t)) throw new Error('fehlt auf Englisch: ' + t);
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.slice(0, 3).join(' | '));
    G('closeModal')();
  } finally { G('switchLang')('de'); }
  console.log('       zwei Abschnitte nach der Nahrung, deutsch und englisch vollständig');
});
/* ============================================ Marathon (v83)
   Aufbau → Zufallskarte → Draft mit Karte und Starttechnologien → Spiel. */
// 'bot' steht für einen Bot-Platz wie in einem Spielstand von früher (Bots draften nicht):
// im Aufbau KI, beim Start mit mitBots zum Bot gemacht (marathonBots)
let marathonBots = [];
const marathonAufbau = kinds => {
  $('m-new').onclick();
  G('setupSetMode')('marathon');
  marathonBots = kinds.map((k, i) => k === 'bot' ? i : -1).filter(i => i >= 0);
  [...$('setup-list').children].forEach((x, i) => x.querySelector(`[data-kind="${kinds[i] === 'bot' ? 'ki' : kinds[i]}"]`).onclick());
  $('setup-start').value = '0'; $('setup-start').onchange();
};
step('Marathon (v83): im Aufbau vier Reiche, keine Karten- und Fähigkeitswahl (v102: die Regeln erklären ihn)', () => {
  marathonAufbau(['human', 'ki', 'bot', 'ki']);
  if ($('setup-list').children.length !== 4) throw new Error($('setup-list').children.length + ' Plätze');
  // Mehrspieler-Erweiterung: Marathon ist ein Eintrag der Kartenwahl – und hat genau vier Reiche
  if ($('setup-map').value !== 'marathon') throw new Error('Kartenwahl: ' + $('setup-map').value);
  if (!$('setup-count').disabled || $('setup-count').value !== '4') throw new Error('Reiche im Marathon wählbar');
  const civs = [...$('setup-list').children].map(x => x.dataset.civ);
  if (new Set(civs).size !== 4) throw new Error('Zivilisationen doppelt: ' + civs);
  if ([...$('setup-list').querySelectorAll('[data-abilpick]')].some(x => !x.hidden)) throw new Error('Fähigkeitswahl sichtbar');
  G('rulesModal')();
  if (!/Marathon/.test($('ov-body').textContent) || !/draften alle ihre Fähigkeiten/.test($('ov-body').textContent)) throw new Error('die Regeln erklären den Marathon nicht');
  G('closeModal')();
  // zurück zu „Vier Reiche": alles wieder da
  G('setupSetMode')('vier');
  if ($('setup-list').querySelector('[data-abilpick]').hidden) throw new Error('Vier Reiche: Rest vom Marathon');
});
step('Marathon: Draft – Karte, Starttechnologien, Vorrat 2n + 1, Schlange, die KI wählt selbst', () => {
  marathonAufbau(['human', 'ki', 'bot', 'ki']);
  mitBots(() => $('setup-go').onclick(), 'prinz', marathonBots);
  if (!$('screen-draft').classList.contains('show')) throw new Error('kein Draft');
  const st = G('draftState'), V = st.V, D = st.D;
  if (!V.marathon || V.map.rows.length !== 24 || V.map.rows[0].length !== 36) throw new Error('keine Marathonkarte');
  if ($('dr-map').querySelectorAll('[data-r]').length !== 24 * 36) throw new Error('Karte nicht gezeichnet');
  if ((D.pool.length + D.at) !== 7) throw new Error('Vorrat ' + (D.pool.length + D.at) + ' statt 7 (drei draftende Reiche)');
  // die Liste nennt jedes Reich mit Starttechnologien
  const reiche = $('dr-players').querySelectorAll('.dr-pl');
  if (reiche.length !== 4) throw new Error(reiche.length + ' Reiche in der Liste');
  V.players.forEach((p, i) => {
    const t = G('TECHS').find(x => p.avail[x.k]);
    if (t && !$('dr-players').textContent.includes(t.n)) throw new Error('Starttechnologie fehlt: ' + t.n);
  });
  // bis der Mensch dran ist, haben die KI gewählt; der Mensch tippt
  let guard = 0;
  while (!G('draftDone')(D) && guard++ < 20) {
    const cur = G('draftCurrent')(D);
    if (V.players[cur].kind !== 'human') throw new Error('eine KI wartet auf Eingabe');
    const b = [...$('dr-pool').querySelectorAll('[data-ab]')].find(x => !x.disabled);
    b.onclick();
  }
  if (!G('draftDone')(D)) throw new Error('Draft endet nicht');
  if ($('dr-go').hidden) throw new Error('kein „Spiel beginnen"');
  const bot = V.players.findIndex(p => p.kind === 'bot');
  if (D.picks[bot].length) throw new Error('der Bot hat gewählt');
  const gewaehlt = V.players.map((p, i) => D.picks[i].length);
  if (gewaehlt.filter(n => n === 2).length !== 3) throw new Error('Wahlen: ' + gewaehlt);
  // Der Bogen jedes Reichs zeigt die Marathonkosten – ohne Rabatt einer Fähigkeit, denn
  // während des Drafts hat noch niemand eine (auch Griechenland nicht seine Grundfähigkeit).
  const papier = G('TECH_BY_KEY').papier;
  const soll = G('techBase')(V, papier);
  if (soll !== papier.c * G('MARATHON_TECH_FACTOR')[papier.age]) throw new Error('Marathonkosten falsch berechnet');
  for (const b of $('dr-players').querySelectorAll('[data-bogen]')) {
    b.onclick();
    const k = [...$('ov-body').querySelectorAll('.tech')].find(x => x.querySelector('b').textContent === papier.n);
    const ist = k && k.querySelector('.c').textContent.trim();
    G('closeModal')();
    if (ist !== String(soll)) throw new Error(`Bogen ${G('civOf')(V.players[+b.dataset.bogen]).n}: Papier ${ist} statt ${soll}`);
  }
  // auf der Draftkarte steht noch keine Armee (Wikinger-Grundfähigkeit ist noch nicht vergeben)
  if (V.armies.length) throw new Error('Armee auf der Draftkarte');
  console.log('       ' + V.players.map((p, i) => G('civOf')(p).n + ': ' + D.picks[i].map(id => G('abilById')(id).n).join('+')).join(' · '));
});
step('Marathon: das Spiel beginnt mit genau dieser Karte und den gedrafteten Fähigkeiten', () => {
  const st = G('draftState'), V = st.V, D = st.D;
  $('dr-go').onclick();
  const S = G('S');
  if (!$('screen-game').classList.contains('show')) throw new Error('kein Spiel');
  if (!S.marathon || JSON.stringify(S.map.rows) !== JSON.stringify(V.map.rows)) throw new Error('andere Karte');
  const falsch = S.players.filter((p, i) => JSON.stringify(G('abilitiesOf')(p)) !== JSON.stringify(D.picks[i]));
  if (falsch.length) throw new Error('Fähigkeiten weichen ab');
  // Das Blatt „Fähigkeiten" des Menschen nennt beide (v102: nicht mehr die Kopfzeile)
  while (AUTO(G('P')(S)) && !S.over && $('bot-next')) $('bot-next').onclick();
  const ich = S.cur;
  const namen = G('abilInfos')(S.players[ich]).map(a => a.n);
  $('a-abil').onclick();
  const karten = [...$('sheet-body').querySelectorAll('.abil-card b')].map(b => b.textContent);
  G('closeSheet')();
  if (namen.length !== 2 || !namen.every(n => karten.includes(n))) throw new Error('Fähigkeiten: ' + karten.join(', '));
  // Regelbogen: Hinweis und umgerechnete Kosten
  G('rulesModal')();
  const regeln = $('ov-body').textContent;
  G('closeModal')();
  if (!/Marathon: Technologien kosten/.test(regeln) || !regeln.includes(String(G('techBase')(S, G('SINGULARITY'))))) throw new Error('Regelbogen ohne Marathon');
  if (!/Marathon/.test(S.log[0].m) || !S.log.some(l => /Fähigkeiten/.test(l.m))) throw new Error('Protokoll nennt Marathon oder Draft nicht');
  // Speichern und Fortsetzen behält alles
  G('saveGame')();
  G('show')('screen-menu'); $('m-continue').onclick();
  const L = G('S');
  if (!L.marathon || JSON.stringify(G('abilitiesOf')(L.players[ich])) !== JSON.stringify(D.picks[ich])) throw new Error('nach dem Fortsetzen anders');
  console.log('       ' + $('hud-name').textContent + ' · ' + S.map.name);
});
step('Marathon (v100): Gründen ohne Grenze je Zug, eroberte Hauptstädte im Weltblatt', () => {
  const S = G('S');
  if (!S.marathon) throw new Error('kein Marathon');
  while (AUTO(G('P')(S)) && !S.over && $('bot-next')) $('bot-next').onclick();
  const ich = S.cur, p = S.players[ich];
  // v84–v99 sperrte „Stadt gründen" nach fünf Gründungen in einem Zug; seit v100 gibt es keine
  // Grenze, auch nicht mit dem Zähler eines alten Spielstands
  p.foundRound = S.round; p.foundCount = 5;
  G('endFoundMode')();
  $('a-found').onclick();
  if (G('ui').mode !== 'found') throw new Error('kein Gründungsmodus');
  if (/je Zug/.test(String(G('canFound')(S, ich, 0, 0)))) throw new Error('Regel nennt eine Grenze');
  G('endFoundMode')();
  delete p.foundRound; delete p.foundCount;
  G('rulesModal')();
  if (/je Zug/.test(window.document.getElementById('ov-body').textContent.match(/Marathon ·[^.]*\./) || '')) throw new Error('die Regeln nennen noch eine Grenze');
  G('closeModal')();
  // Weltblatt: wer wie viele Hauptstädte erobert hat, wer keine mehr hat (ohne echte Eroberung
  // nachgestellt – die Regel selbst prüft test.js)
  const andere = S.players.findIndex((x, i) => i !== ich && x.kind !== 'bot');
  const kap = G('capitalOf')(S, andere);
  p.capTaken = [andere]; kap.cap = false;
  try {
    $('hud-civ').onclick();
    const txt = $('ov-body').textContent;
    G('closeModal')();
    if (!/1 von 2 Hauptstädten erobert/.test(txt)) throw new Error('Weltblatt ohne Stand: ' + txt.slice(0, 200));
    if (!/ohne Hauptstadt/.test(txt)) throw new Error('Weltblatt nennt das Reich ohne Hauptstadt nicht');
  } finally { delete p.capTaken; kap.cap = true; }
  G('redraw')();
});
step('Marathon (v85, v97, v100, v101): Regelbogen mit doppeltem Rabatt, Freie Forschung wie sonst, Startausgleich, ohne Gründungsgrenze, Siegschwellen zu viert', () => {
  const S = G('S');
  if (!S.marathon) throw new Error('kein Marathon');
  const L4 = G('victoryLabels')('vier');      // die Schwellen zu viert, aus der Tabelle (v102)
  const soll = {
    de: ['Techs 2/2/4/4/10 günstiger (je Zeitalter, im Marathon doppelt)',
      '2× pro Partie, höchstens 1× pro Runde: eine erforschbare Technologie beliebigen Zeitalters umsonst erforschen, auch die Singularität',
      `mehr als ${L4.base} der Weltbevölkerung (UN ${L4.un}, Theologie ${L4.theologie};`,
      'Techkosten −4/−6/−8/−10/−20 (je Zeitalter, im Marathon doppelt)',
      'Startausgleich: Im allerersten Zug bekommen der Zweite, Dritte und Vierte',
      'geprüft am Ende jeder Runde, wenn alle gleich oft gezogen haben',
      'Griechenlands Günstige Forschung und die Wissenschaftliche Methode ziehen doppelt ab. Militärsieg erst mit 2',
      'Städte gründen kostet nur die Hälfte (aufgerundet). Bevölkerungswachstum kostet doppelt'],
    en: ['Techs 2/2/4/4/10 cheaper (by age, doubled in marathon)',
      'Twice per game, at most once per round: research one researchable technology of any age for free, the Singularity included',
      `more than ${L4.base} of the world population (UN ${L4.un}, Theology ${L4.theologie};`,
      'Tech costs −4/−6/−8/−10/−20 (by age, doubled in marathon)',
      'Starting compensation: on their very first turn',
      'checked at the end of every round, when everyone has had the same number of turns',
      'the scientific method take off twice as much. A military victory takes 2',
      'Founding cities costs only half (rounded up). Population growth costs double'],
  };
  const lesen = () => { G('rulesModal')(); const t = $('ov-body').textContent.replace(/\s+/g, ' '); G('closeModal')(); return t; };
  const de = lesen();
  for (const t of soll.de) if (!de.includes(t)) throw new Error('fehlt: ' + t);
  if (/oder früher umsonst|reicht nur bis ins Mittelalter|2\/4\/6\/8\/10 günstiger|−4\/−8\/−12|neue Städte je Zug|günstigere der beiden|1× pro Runde eine erforschbare|mehr als 2\/3 der Weltbevölkerung|>3\/5 der Bevölkerung/.test(de)) throw new Error('alter Text im Regelbogen');
  G('switchLang')('en');
  try {
    G('clearMissing')();
    const en = lesen();
    for (const t of soll.en) if (!en.includes(t)) throw new Error('fehlt auf Englisch: ' + t);
    if (/new cities per turn|whichever of the two/.test(en)) throw new Error('alter Text im Regelbogen (englisch)');
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.slice(0, 3).join(' | '));
  } finally { G('switchLang')('de'); }
  G('redraw')();
});
step('Marathon: „Nochmal spielen" führt wieder in den Draft, mit neuer Karte', () => {
  const S = G('S'), alt = JSON.stringify(S.map.rows);
  G('startFromRecipe')(S.recipe);
  if (!$('screen-draft').classList.contains('show')) throw new Error('kein Draft');
  if (JSON.stringify(G('draftState').V.map.rows) === alt) throw new Error('dieselbe Karte');
});
step('Marathon: der Draft auf Englisch', () => {
  G('switchLang')('en');
  try {
    G('drawDraft')();
    const txt = $('screen-draft').textContent;
    if (!/Empires in turn order/.test(txt) || !/Starting technologies/.test(txt)) throw new Error('nicht übersetzt: ' + txt.slice(0, 160));
    if (/Starttechnologien|Reiche in Zugfolge|wählt Fähigkeit/.test(txt)) throw new Error('deutsche Reste');
  } finally { G('switchLang')('de'); }
  G('show')('screen-menu');
});

step('Städte zeigen ihre Bevölkerung als Zahl in der Farbe ihres Reichs, ohne Striche (v84)', () => {
  frischesSpiel();
  const S = G('S');
  S.cities[0].pop = 12;
  G('redraw')();
  const texte = [...$('map').querySelectorAll('text[data-pop]')];
  const ist = texte.map(t => t.textContent + '|' + t.getAttribute('fill')).sort();
  const soll = S.cities.map(ct => ct.pop + '|' + G('civOf')(S.players[ct.owner]).color).sort();
  if (JSON.stringify(ist) !== JSON.stringify(soll)) throw new Error('Zahlen: ' + ist.join(', ') + ' statt ' + soll.join(', '));
  const zwoelf = texte.find(t => t.textContent === '12');
  if (!zwoelf || +zwoelf.getAttribute('font-size') >= 20) throw new Error('zweistellige Zahl nicht verkleinert');
  // Reichssymbole gibt es auf der Karte nur noch bei Armeen (je zwei Texte: Umriss und Fläche)
  const syms = Object.values(G('SYM'));
  const mitSym = [...$('map').querySelectorAll('text')].filter(t => syms.includes(t.textContent)).length;
  if (mitSym !== 2 * S.armies.length) throw new Error(mitSym + ' Symbole bei ' + S.armies.length + ' Armeen');
  // die Bevölkerungsstriche (Linien der Breite 2) sind weg
  if ($('map').querySelectorAll('line[stroke-width="2"]').length) throw new Error('noch Bevölkerungsstriche');
  console.log('       ' + ist.join(' · '));
});

step('Normales Spiel (v85): Griechenland und Methode wie bisher, Startausgleich im Protokoll', () => {
  kiAufbau('vier', ['human', 'ki', 'bot', 'ki'], '0');
  $('setup-start').value = '0'; $('setup-start').onchange();
  mitBots(() => $('setup-go').onclick(), 'prinz', aufbauBots);
  const S = G('S');
  if (S.marathon || AUTO(G('P')(S))) throw new Error('kein normales Spiel beim Menschen');
  G('rulesModal')();
  const txt = $('ov-body').textContent.replace(/\s+/g, ' ');
  G('closeModal')();
  for (const t of ['Techs 1/1/2/2/5 günstiger', '2× pro Partie, höchstens 1× pro Runde: eine erforschbare Technologie beliebigen Zeitalters umsonst erforschen',
    'Techkosten −2/−3/−4/−5/−10 (je Zeitalter)',
    'Startausgleich: Im allerersten Zug bekommen der Zweite, Dritte und Vierte in der Zugfolge 2, 4 bzw. 6 Münzen dazu – zu zweit bekommt der Zweite 4.',
    'Bevölkerungswachstum kostet keine Nahrung; 1× zusätzliches Wachstum pro Stadt',
    'wachsen zum Preis einer um 1 kleineren Stadt', 'Jede eigene Armee gibt +1 Macht'])
    if (!txt.includes(t)) throw new Error('fehlt: ' + t);
  if (/im Marathon doppelt|des Mittelalters oder früher/.test(txt)) throw new Error('Marathontext im normalen Spiel');
  // der Mensch beginnt; nach einer Runde stehen die beiden KI mit ihrem Platz im Protokoll,
  // der Bot nicht
  zugEnde();
  let n = 0;
  while (AUTO(G('P')(G('S'))) && !G('S').over && n++ < 6 && $('bot-next')) $('bot-next').onclick();
  const platz = i => G('turnPosition')(S, i);
  const soll = S.players.map((p, i) => i).filter(i => S.players[i].kind === 'ki').sort((a, b) => platz(a) - platz(b))
    .map(i => G('START_BONUS_COINS')[platz(i)] === 1 ? `Startausgleich: +1 Münze (${platz(i) + 1}. in der Zugfolge).`
      : `Startausgleich: +${G('START_BONUS_COINS')[platz(i)]} Münzen (${platz(i) + 1}. in der Zugfolge).`);
  const zeilen = G('S').log.filter(l => /^Startausgleich/.test(l.m)).map(l => l.m);
  if (soll.length !== 2 || JSON.stringify(zeilen) !== JSON.stringify(soll)) throw new Error('Protokoll: ' + zeilen.join(' | ') + ' statt ' + soll.join(' | '));
  console.log('       ' + zeilen.join(' · ') + ' (Bot auf Platz ' + (platz(S.players.findIndex(p => p.kind === 'bot')) + 1) + ')');
});

/* ------------------------------------------------------------------ v87
   Wunsch des Autors: „Weiter" oben und unten im Blatt eines Bot- oder KI-Zugs; „Fähigkeiten"
   an der Stelle von „Erträge" – Zivilisationsfähigkeiten (Freie Forschung, Rückschau),
   alle Städte wachsen (kostenlos und bezahlt), in allen Städten opfern, Kopieren, und an der
   Leiste die Zahl der Arten kostenloser Aktionen. */
// Frische Partie auf der Originalkarte, Griechenland (Platz 1) als Mensch mit `abil`, drei Bots,
// ohne Ereignisse (ein Dunkles Zeitalter sperrte sonst zufällig die Freie Forschung)
const griechenSpiel = abil => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  const sel = $('setup-list').children[0].querySelector('[data-abil]');
  sel.value = abil; sel.onchange();
  $('setup-start').value = '0'; $('setup-start').onchange();
  const mitEreignis = $('setup-events').checked;
  $('setup-events').checked = false; $('setup-events').onchange();
  mitBots(() => $('setup-go').onclick());
  $('setup-events').checked = mitEreignis; $('setup-events').onchange();
  const S = G('S'), p = G('P')(S);
  if (p.civ !== 'griechenland' || p.ability !== abil || p.kind !== 'human')
    throw new Error(`am Zug: ${p.civ}/${p.ability}/${p.kind} statt Griechenland/${abil}`);
  return S;
};
const zahlAbil = () => $('a-abil-n').hidden ? 0 : +$('a-abil-n').textContent;
step('Bot- und KI-Blatt: „Weiter" oben und unten, beide führen weiter (v87)', () => {
  const S = griechenSpiel('basis');
  zugEnde();
  if (!AUTO(G('P')(S))) throw new Error('kein Bot am Zug');
  const oben = $('bot-next-top'), unten = $('bot-next');
  if (!oben || !unten) throw new Error('nicht beide Knöpfe da');
  if (oben.textContent !== unten.textContent) throw new Error('verschiedene Beschriftung: ' + oben.textContent + ' / ' + unten.textContent);
  // oben = vor dem Protokoll (neben dem Titel), unten = danach
  const alles = [...$('sheet-body').querySelectorAll('*')];
  const zeilen = [...$('sheet-body').querySelectorAll('.logline, details')];
  if (!zeilen.length) throw new Error('kein Protokoll im Blatt');
  if (!(alles.indexOf(oben) < alles.indexOf(zeilen[0]) && alles.indexOf(zeilen[zeilen.length - 1]) < alles.indexOf(unten)))
    throw new Error('die Knöpfe stehen nicht oben und unten');
  if (!$('sheet-body').querySelector('.bot-head h3') || !$('sheet-body').querySelector('.bot-head #bot-next-top'))
    throw new Error('oberer Knopf nicht neben dem Titel');
  // Im Zug des Bots ist „Fähigkeiten" zu – und zeigt keine Zahl, auch wenn ER etwas gratis
  // offen hätte (Internet mit etwas zum Kopieren)
  const bot = G('P')(S), mensch = S.players.find(q => q.kind === 'human');
  bot.techs.internet = true; mensch.techs.stadtmauern = true; delete bot.techs.stadtmauern;
  G('redraw')();
  if (!G('freeActions')(S, S.cur).length) throw new Error('Ausgangslage: der Bot hat nichts gratis offen');
  if (!$('a-abil').disabled || !$('a-abil-n').hidden) throw new Error('„Fähigkeiten" im Bot-Zug frei oder mit Zahl');
  // der obere führt weiter wie der untere – alle Bots über ihn, dann der Mensch ohne Sperre
  const vorher = S.cur;
  oben.onclick();
  if (S.cur === vorher) throw new Error('der obere Knopf führt nicht weiter');
  let n = 1;
  while (AUTO(G('P')(S)) && !S.over && n++ < 8) $('bot-next-top').onclick();
  if (!S.over && (AUTO(G('P')(S)) || G('ui').botLock || $('sheet').classList.contains('locked')))
    throw new Error('nach den Bots hängt es');
  if ($('sheet').classList.contains('open') && ($('bot-next-top') || $('bot-next')))
    throw new Error('das Blatt eines Bot-Zugs steht noch');
  console.log(`       „${unten.textContent}" oben und unten · ${n} Bot-Züge allein über den oberen Knopf`);
});
step('Fähigkeiten: in der Leiste an der Stelle von „Erträge", Zahl der Arten kostenloser Aktionen (v87)', () => {
  const ids = [...$('screen-game').querySelectorAll('.actionbar button')].map(b => b.id);
  if (ids.join() !== 'a-tech,a-found,a-power,a-abil,a-end') throw new Error('Leiste: ' + ids.join());
  const S = griechenSpiel('gratistech'), pi = S.cur, p = G('P')(S);
  if ($('a-abil').disabled) throw new Error('„Fähigkeiten" im eigenen Zug gesperrt');
  if (zahlAbil() !== 1) throw new Error('Freie Forschung offen, Zahl ' + zahlAbil());
  // Dampfmaschine (kostenloses Wachstum, in jeder Stadt – eine Art) und Internet mit etwas zum Kopieren
  p.techs.dampfmaschine = true; p.techs.internet = true;
  const o = (pi + 1) % S.players.length;
  S.players[o].techs.stadtmauern = true; delete p.techs.stadtmauern;
  G('redraw')();
  if (zahlAbil() !== 3) throw new Error('drei Arten offen, Zahl ' + zahlAbil() + ' (' + G('freeActions')(S, pi) + ')');
  p.techs.spionage = true; G('redraw')();
  if (zahlAbil() !== 3) throw new Error('bezahltes Kopieren zählt mit: ' + zahlAbil());
  // im Blatt sind genau diese drei Arten hervorgehoben
  $('a-abil').onclick();
  const arten = new Set([...$('sheet-body').querySelectorAll('button.free')].map(b => b.dataset.act.split(':')[0]));
  if ([...arten].sort().join() !== 'forschung,kopie,wachsen') throw new Error('hervorgehoben: ' + [...arten].join(','));
  if ($('sheet-body').querySelector('button.free[disabled]')) throw new Error('ein gesperrter Knopf ist als kostenlos hervorgehoben');
  // Nutzen senkt die Zahl
  $('sheet-body').querySelector('[data-act="wachsen:gratis"]').onclick();
  if (zahlAbil() !== 2) throw new Error('nach dem kostenlosen Wachsen Zahl ' + zahlAbil());
  G('closeSheet')();
  console.log('       Zahl 1 → 3 (Freie Forschung, Wachstum, Internet), Spionage zählt nicht, nach dem Wachsen 2');
});
step('Fähigkeiten: Freie Forschung und Rückschau leben hier, nicht mehr im Technologiebogen (v87)', () => {
  const S = griechenSpiel('gratistech'), pi = S.cur, p = G('P')(S);
  $('a-tech').onclick();
  if ($('ov-body').querySelector('[data-freetech], [data-backtech]') || /Freie Forschung/.test($('ov-body').textContent))
    throw new Error('der Technologiebogen bietet noch die Freie Forschung an');
  G('closeModal')();
  $('a-abil').onclick();
  const karte = $('sheet-body').querySelector('.abil-card');
  if (!karte || !/Freie Forschung/.test(karte.textContent) || !/umsonst erforschen/.test(karte.textContent))
    throw new Error('die eigene Fähigkeit steht nicht mit Wirkung da');
  const soll = G('freeTechOptions')(S, pi).map(t => t.k);
  const ist = [...$('sheet-body').querySelectorAll('[data-act^="forschung:"]')].map(b => b.dataset.act.slice(10));
  if (!soll.length || ist.join() !== soll.join()) throw new Error('zur Wahl ' + ist + ' statt ' + soll);
  // v102: der Stand als Punkte auf der Karte der Fähigkeit – gefüllt = noch offen
  const punkte = () => { const pp = $('sheet-body').querySelector('.abil-card .pips'); return pp ? [pp.querySelectorAll('i.on').length, pp.querySelectorAll('i').length] : null; };
  if (JSON.stringify(punkte()) !== '[2,2]') throw new Error('kein „2 von 2“ als Punkte: ' + JSON.stringify(punkte()));
  // seit v101 zweimal je Partie, höchstens einmal je Runde: nach der Nutzung nichts mehr in dieser
  // Runde, die Zahl fällt; in der nächsten Runde die zweite, danach keine mehr
  $('sheet-body').querySelector(`[data-act="forschung:${ist[0]}"]`).onclick();
  if (!p.techs[ist[0]]) throw new Error('nicht erforscht');
  if ($('sheet-body').querySelector('[data-act^="forschung:"]')) throw new Error('eine zweite Freie Forschung in derselben Runde');
  if (!/Diese Runde schon genutzt/.test($('sheet-body').textContent)) throw new Error('kein Hinweis „diese Runde schon genutzt“');
  if (JSON.stringify(punkte()) !== '[1,2]') throw new Error('kein „1 von 2“ als Punkte: ' + JSON.stringify(punkte()));
  if (zahlAbil()) throw new Error('Zahl bleibt nach der Freien Forschung dieser Runde');
  G('closeSheet')();
  S.round++; G('redraw')();                                // nächste Runde (nur die Zahl, kein Zugwechsel)
  if (zahlAbil() !== 1) throw new Error('in der nächsten Runde keine Zahl: ' + zahlAbil());
  $('a-abil').onclick();
  const zweite = $('sheet-body').querySelector('[data-act^="forschung:"]');
  if (!zweite) throw new Error('keine zweite Freie Forschung in der nächsten Runde');
  zweite.onclick();
  if ($('sheet-body').querySelector('[data-act^="forschung:"]') || JSON.stringify(punkte()) !== '[0,2]')
    throw new Error('nach der zweiten nicht verbraucht: ' + JSON.stringify(punkte()));
  G('closeSheet')();
  S.round++; G('redraw')();
  if (zahlAbil()) throw new Error('nach beiden Freien Forschungen noch eine Zahl');
  S.round -= 2;
  // englisch: beide Sätze übersetzt
  G('switchLang')('en');
  try {
    G('clearMissing')();
    $('a-abil').onclick();
    const lbl = $('sheet-body').querySelector('.abil-card .pips').getAttribute('aria-label');
    if (lbl !== '0 of 2 left') throw new Error('englisch: ' + lbl);
    G('closeSheet')();
    if (G('missingStrings')().length) throw new Error('ohne Übersetzung: ' + G('missingStrings')().join(' | '));
  } finally { G('switchLang')('de'); }
  // Rückschau: eine Technologie des Mittelalters erforschen – die Wahl steht unter „Fähigkeiten"
  const S2 = griechenSpiel('rueckschau'), p2 = G('P')(S2);
  if (zahlAbil()) throw new Error('Rückschau ohne Anlass gezählt');
  const mittel = G('techPool')(S2).find(t => t.age === 1);
  p2.avail[mittel.k] = true; p2.res.sci = 99;
  $('a-tech').onclick();
  $('ov-body').querySelector(`[data-tech="${mittel.k}"]`).onclick();
  if (/Rückschau/.test($('ov-body').textContent)) throw new Error('die Rückschau steht noch im Bogen');
  G('closeModal')();
  if (zahlAbil() !== 1) throw new Error('keine Zahl nach der Rückschau');
  $('a-abil').onclick();
  const rk = [...$('sheet-body').querySelectorAll('[data-act^="rueckschau:"]')];
  const rsoll = G('backPickOptions')(S2, S2.cur).map(t => t.k);
  if (!rsoll.length || rk.map(b => b.dataset.act.slice(11)).join() !== rsoll.join())
    throw new Error('Rückschau zur Wahl ' + rk.map(b => b.dataset.act) + ' statt ' + rsoll);
  if (!$('sheet-body').textContent.includes(G('FIELDS')[mittel.f])) throw new Error('Feld der Rückschau nicht genannt');
  rk[0].onclick();
  if (!p2.techs[rsoll[0]]) throw new Error('Rückschau nicht übernommen');
  if ($('sheet-body').querySelector('[data-act^="rueckschau:"]') || zahlAbil()) throw new Error('die Rückschau bleibt offen');
  G('closeSheet')();
  console.log(`       Freie Forschung: ${soll.length} zur Wahl · Rückschau nach ${mittel.n}: ${rsoll.length} zur Wahl`);
});
step('Fähigkeiten: alle Städte wachsen – kostenlos und bezahlt, am Knopf, was abgeht (v87)', () => {
  const S = griechenSpiel('basis'), pi = S.cur, p = G('P')(S);
  const cap = G('capitalOf')(S, pi);
  // zwei weitere Städte, eine davon in dieser Runde gegründet (sie wächst erst nächste Runde)
  const plaetze = G('within')(cap.r, cap.c, 7).filter(([r, c]) => !G('foundSiteError')(S, pi, r, c));
  const a = plaetze[0], b = plaetze.find(([r, c]) => G('hexDistance')(r, c, a[0], a[1]) >= 3);
  S.cities.push({ id: 8101, owner: pi, r: a[0], c: a[1], pop: 3, cap: false, grown: 0, born: 0 });
  S.cities.push({ id: 8102, owner: pi, r: b[0], c: b[1], pop: 2, cap: false, grown: 0, born: S.round });
  cap.pop = 2;
  p.techs.massenmedien = true;             // keine Nahrungsgrenze – hier geht es um die Kosten
  p.res = { sci: 0, food: 3, coins: 9 };   // Nahrung knapp: der Rest geht in Münzen
  G('redraw')();
  $('a-abil').onclick();
  if ($('sheet-body').querySelector('[data-act="wachsen:gratis"]')) throw new Error('ohne Dampfmaschine kostenlos angeboten');
  const knopf = $('sheet-body').querySelector('[data-act="wachsen:bezahlt"]');
  if (!knopf || knopf.disabled) throw new Error('„Alle Städte wachsen" fehlt oder ist gesperrt');
  // Hauptstadt 2 + Stadt 3 = 5 Nahrung und 5 Münzen; mit 3 Nahrung zahlen 4 Münzen den Rest
  const kosten = knopf.querySelector('.cost').textContent;
  if (kosten !== '3🌾 9🪙') throw new Error('Kosten am Knopf ' + kosten + ' statt 3🌾 9🪙');
  if (!/2 von 3 Städten/.test(knopf.textContent) || !/Neue Städte wachsen erst nächste Runde/.test(knopf.textContent))
    throw new Error('Unterzeile: ' + knopf.querySelector('small').textContent);
  $('sheet-body').querySelector('[data-act="wachsen:bezahlt"]').onclick();
  if (JSON.stringify(G('citiesOf')(S, pi).map(c => c.pop)) !== '[3,4,2]') throw new Error('Bevölkerung danach ' + G('citiesOf')(S, pi).map(c => c.pop));
  if (JSON.stringify(p.res) !== '{"sci":0,"food":0,"coins":0}') throw new Error('abgebucht: Rest ' + JSON.stringify(p.res));
  if (!/Gewachsen: 2 von 3 Städten/.test($('toast').textContent)) throw new Error('Meldung: ' + $('toast').textContent);
  const danach = $('sheet-body').querySelector('[data-act="wachsen:bezahlt"]');
  if (!danach.disabled || !/schon gewachsen/.test(danach.textContent)) throw new Error('danach nicht gesperrt: ' + danach.textContent);
  // Dampfmaschine: kostenlos, ohne Abzug, und die Stadt dieser Runde wieder nicht
  p.techs.dampfmaschine = true;
  G('redraw')(); $('a-abil').onclick();
  const gratis = $('sheet-body').querySelector('[data-act="wachsen:gratis"]');
  if (!gratis || gratis.disabled || gratis.querySelector('.cost').textContent !== '' || !gratis.classList.contains('free'))
    throw new Error('„Alle Städte kostenlos wachsen" fehlt oder ist falsch');
  if (!/2 von 3 Städten · Dampfmaschine/.test(gratis.textContent)) throw new Error('Unterzeile: ' + gratis.querySelector('small').textContent);
  p.res = { sci: 0, food: 5, coins: 5 };
  gratis.onclick();
  if (JSON.stringify(G('citiesOf')(S, pi).map(c => c.pop)) !== '[4,5,2]') throw new Error('kostenlos: ' + G('citiesOf')(S, pi).map(c => c.pop));
  if (JSON.stringify(p.res) !== '{"sci":0,"food":5,"coins":5}') throw new Error('kostenlos, aber abgebucht: ' + JSON.stringify(p.res));
  G('closeSheet')();
  console.log(`       bezahlt: 2 von 3 Städten, am Knopf ${kosten}, danach gesperrt · kostenlos: 2 von 3`);
});
step('Fähigkeiten: in allen Städten opfern, solange Sklaverei nicht obsolet ist (v87)', () => {
  const S = griechenSpiel('basis'), pi = S.cur, p = G('P')(S);
  const cap = G('capitalOf')(S, pi);
  const a = G('within')(cap.r, cap.c, 7).find(([r, c]) => !G('foundSiteError')(S, pi, r, c));
  S.cities.push({ id: 8201, owner: pi, r: a[0], c: a[1], pop: 1, cap: false, grown: 0, born: 0 });
  cap.pop = 3; p.res.coins = 0;
  $('a-abil').onclick();
  if ($('sheet-body').querySelector('[data-act="opfern"]')) throw new Error('ohne Sklaverei angeboten');
  p.techs.sklaverei = true; G('redraw')(); $('a-abil').onclick();
  if (zahlAbil()) throw new Error('Sklaverei zählt als kostenlose Aktion');
  const k = $('sheet-body').querySelector('[data-act="opfern"]');
  if (!k || k.disabled) throw new Error('„In allen Städten opfern" fehlt oder ist gesperrt');
  if (k.querySelector('.cost').textContent !== '+' + G('SLAVERY_COINS') + '🪙') throw new Error('Ertrag am Knopf ' + k.querySelector('.cost').textContent);
  if (!/1 von 2 Städten/.test(k.textContent) || !/letzte Bevölkerung/.test(k.textContent)) throw new Error('Unterzeile: ' + k.textContent);
  k.onclick();
  if (cap.pop !== 2 || p.res.coins !== G('SLAVERY_COINS')) throw new Error(`danach Bevölkerung ${cap.pop}, Münzen ${p.res.coins}`);
  if (!/Geopfert: 1 Bevölkerung/.test($('toast').textContent)) throw new Error('Meldung: ' + $('toast').textContent);
  const k2 = $('sheet-body').querySelector('[data-act="opfern"]');
  if (!k2.disabled || !/schon geopfert/.test(k2.textContent)) throw new Error('ein zweites Mal möglich: ' + k2.textContent);
  // obsolet: mit der ersten Technologie der Moderne verschwindet der Knopf
  p.techs.robotik = true; $('a-abil').onclick();
  if ($('sheet-body').querySelector('[data-act="opfern"]')) throw new Error('Sklaverei in der Moderne noch angeboten');
  G('closeSheet')();
  console.log('       1 von 2 Städten (+' + G('SLAVERY_COINS') + ' Münzen), danach gesperrt, ab der Moderne weg');
});
step('Fähigkeiten: auf Englisch vollständig, kostenlose Technologie aus Wundern dabei (v87)', () => {
  G('switchLang')('en');
  try {
  G('clearMissing')();
  const S = griechenSpiel('gratistech'), pi = S.cur, p = G('P')(S);
  p.techs.dampfmaschine = true; p.techs.internet = true; p.techs.kundschafterei = true;
  const o = (pi + 1) % S.players.length;
  S.players[o].techs.stadtmauern = true; delete p.techs.stadtmauern;
  G('addFreePick')(S, pi, { n: 1, maxAge: 1, why: 'Test' });
  G('redraw')();
  if (!/^Abilities/.test($('a-abil').textContent)) throw new Error('Knopf: ' + $('a-abil').textContent);
  if (zahlAbil() !== 4) throw new Error('vier Arten (mit der Wunder-Technologie), Zahl ' + zahlAbil());
  $('a-abil').onclick();
  const txt = $('sheet-body').textContent.replace(/\s+/g, ' ');
  for (const t of ['Abilities', 'Free research', 'Free technology', 'Grow all cities for free',
    'Grow all cities', 'Copy technologies'])
    if (!txt.includes(t)) throw new Error('fehlt: ' + t);
  if (/[äöüß]/.test(txt.replace(/Test/g, ''))) throw new Error('deutscher Rest: ' + txt.match(/\S*[äöüß]\S*/)[0]);
  const fehlt = G('missingStrings')();
  if (fehlt.length) throw new Error('unübersetzt: ' + fehlt.join(' | '));
  // die Wunder-Technologie lässt sich hier wählen
  const w = $('sheet-body').querySelector('[data-act^="wunder:"]');
  if (!w || !w.classList.contains('free')) throw new Error('keine kostenlose Technologie aus dem Wunder');
  w.onclick();
  if (G('freePick')(p)) throw new Error('Wunder-Technologie nicht verbraucht');
  if (zahlAbil() !== 3) throw new Error('danach drei Arten, Zahl ' + zahlAbil());
  G('closeSheet')();
  // das Blatt eines Bot-Zugs: „Continue" oben und unten
  const knopfEn = $('a-abil').childNodes[0].textContent.trim();
  zugEnde();
  if ($('bot-next-top').textContent !== 'Continue' || $('bot-next').textContent !== 'Continue') throw new Error('Bot-Blatt nicht übersetzt');
  while (AUTO(G('P')(G('S'))) && !G('S').over && $('bot-next')) $('bot-next').onclick();
  console.log('       „' + knopfEn + '" · Blatt ohne fehlende Übersetzung, Wunder-Technologie gewählt, Bot-Blatt „Continue"');
  } finally { G('switchLang')('de'); }
});

/* ======================================================= v88 (Anweisung des Autors) */
step('v88/v102: Hauptmenü ohne Untertitel, Ertragstechnologien in Bogen, Übersicht und Regelbogen', () => {
  // Hauptmenü (v102): nur der Name, zwei Knöpfe und eine Zeile mit Verweisen – kein Satz darunter
  const menu = $('screen-menu');
  if (menu.querySelector('.lede, .eyebrow')) throw new Error('Untertitel oder Zeile darüber steht noch');
  if ([...menu.querySelectorAll('.menu-links button')].map(b => b.id).join() !== 'm-rules,m-editor,m-load') throw new Error('Verweise im Menü');
  // Im Spiel (ohne Ereignisse – eine Dürre o. Ä. legte sonst Gelände still): nur KI aus der
  // Waldkette, nur Containerlogistik aus der Meereskette
  griechenSpiel('basis');
  const S = G('S'), pi = S.cur, p = G('P')(S);
  p.techs = { ki: true, containerlogistik: true, belagerung: true };
  const b = G('incomeBreakdown')(S, pi);
  const zeile = k => b.rows.find(r => r.key === k);
  const wald = zeile('W'), meer = zeile('M');
  if (!wald && !meer) throw new Error('weder Wald noch Meer im Umland');
  const tile = t => G('tileYield')(S, pi, t);
  if (JSON.stringify([tile('W'), tile('M')]) !== '[[3,0,1],[0,2,2]]')
    throw new Error('Wald/Meer: ' + JSON.stringify([tile('W'), tile('M')]));
  $('a-tech').onclick();
  const body = () => $('ov-body').textContent.replace(/\s+/g, ' ');
  const reihen = [...$('ov-body').querySelectorAll('.yield-panel .yrow')].map(r => r.textContent.replace(/\s+/g, ' '));
  if (wald && !reihen.some(r => r.includes('Wald') && r.includes('🔬' + wald.y[0]) && wald.y[0] === 3 * wald.count))
    throw new Error('Waldzeile nicht +3 je Feld: ' + reihen.join(' | '));
  // Meer: 2 Nahrung und 2 Münzen je Feld (1 Münze Grundertrag)
  if (meer && !reihen.some(r => r.includes('Meer') && r.includes('🌾' + meer.y[1]) && r.includes('🪙' + meer.y[2]) &&
    meer.y[1] === 2 * meer.count && meer.y[2] === 2 * meer.count))
    throw new Error('Meereszeile nicht 🌾2 🪙2 je Feld: ' + reihen.join(' | '));
  for (const t of ['Wald bringt 3 Wissenschaft', 'Meer bringt 2 Nahrung, 2 Münzen', 'Bevölkerung bringt je 3 Münzen', '+3 Angriff gegen Städte'])
    if (!body().includes(t)) throw new Error('Bogen: fehlt „' + t + '"');
  // seit v89 ohne „(inkl. …)" auf den Kacheln (Anweisung des Autors)
  const effs = [...$('ov-body').querySelectorAll('.tech .eff')].map(e => e.textContent);
  if (effs.some(t => /inkl\./.test(t))) throw new Error('Kachel mit „inkl.": ' + effs.find(t => /inkl\./.test(t)));
  G('closeModal')();
  // Regelbogen: der erklärende Satz, die Texte, Singularität 120 – deutsch und englisch
  const regeln = () => {
    G('rulesModal')();
    const t = body(), z = [...$('ov-body').querySelectorAll('.rule-tech')].pop();
    G('closeModal')();
    return [t, [z.querySelector('.c').textContent.trim(), z.querySelector('b').textContent.trim()]];
  };
  const [de, singDe] = regeln();
  if (!de.includes('Für dasselbe Gelände und denselben Ertrag zählt nur die beste')) throw new Error('Regelbogen: Satz fehlt');
  if (JSON.stringify(singDe) !== '["120","Singularität"]') throw new Error('Singularität: ' + singDe.join(' '));
  G('switchLang')('en');
  try {
    G('clearMissing')();
    const [en, singEn] = regeln();
    $('a-tech').onclick(); const bogenEn = body(); G('closeModal')();
    for (const t of ['only the best one counts', 'Forest yields 3 science', '+3 attack against cities'])
      if (!en.includes(t)) throw new Error('Regelbogen englisch: fehlt „' + t + '"');
    if (!bogenEn.includes('Sea yields 2 food, 2 coins') || /incl\./.test(bogenEn)) throw new Error('Bogen englisch: Containerlogistik-Text fehlt oder „incl." steht noch da');
    if (JSON.stringify(singEn) !== '["120","Singularity"]') throw new Error('Singularity englisch: ' + singEn.join(' '));
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.slice(0, 3).join(' | '));
  } finally { G('switchLang')('de'); }
  console.log('       Menü DE/EN · Wald ' + (wald ? `×${wald.count} → 🔬${wald.y[0]}` : '–') +
    ' · Meer ' + (meer ? `×${meer.count} → 🌾${meer.y[1]} 🪙${meer.y[2]}` : '–') + ' · Texte in Bogen und Regelbogen DE/EN · Singularität 120');
});

/* ======================================================= v89
   Gemeldet: „beim Öffnen von Fähigkeiten wachsen manchmal alle Städte" (nicht nachstellbar).
   Nachgestellt in Chromium: nach einer Aktion zeichnet sich das Blatt neu, der Rest rutscht
   nach oben, und ein Doppeltipp traf „Alle Städte wachsen". Jetzt zählt ein Tipp auf einen
   Knopf erst 0,4 s nach dem Öffnen/Neuzeichnen – außer auf denselben Knopf. Hier mit echten
   Klick-Ereignissen (die Erfassung am Blatt sieht nur die), die Zeit über sheetCalm.until. */
step('v89: frisch gezeigte Blätter nehmen kurz keine Tipps an – außer auf denselben Knopf', () => {
  const S = griechenSpiel('gratistech'), pi = S.cur, p = G('P')(S);
  ['dampfmaschine', 'keramik', 'spionage', 'gentechnik'].forEach(k => { p.techs[k] = true; });
  G('techPool')(S).filter(t => t.age <= 1).forEach(t => { p.avail[t.k] = true; });
  S.players.forEach((o, i) => { if (i !== pi) G('TECHS').slice(0, 40).forEach(t => { if (!p.techs[t.k]) o.techs[t.k] = true; }); });
  p.res = { sci: 20, food: 40, coins: 40 };
  G('redraw')();
  const tippe = el => {
    if (!el) throw new Error('Knopf fehlt');
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  };
  const calm = G('sheetCalm');
  const pops = () => G('citiesOf')(S, pi).map(c => c.pop).join(',');
  const knopf = sel => $('sheet-body').querySelector(sel);
  const vorher = pops();
  // 1 Öffnen und sofort „Alle Städte wachsen" – das Blatt gleitet noch herein: zählt nicht
  $('a-abil').onclick();
  tippe(knopf('[data-act="wachsen:bezahlt"]'));
  if (pops() !== vorher) throw new Error('Tipp gleich nach dem Öffnen hat gewirkt');
  // 2 Freie Forschung wählen (nach der Pause) – wirkt. Der Doppeltipp, der danach auf
  //   „Alle Städte wachsen" oder „Kopieren" fällt, nicht.
  calm.until = 0;
  const vorTech = Object.keys(p.techs).length;
  tippe(knopf('[data-act^="forschung:"]'));
  if (Object.keys(p.techs).length !== vorTech + 1) throw new Error('Freie Forschung ging nicht');
  const coins = p.res.coins;
  tippe(knopf('[data-act="wachsen:bezahlt"]'));
  tippe(knopf('[data-act^="kopie:spionage:"]'));
  if (pops() !== vorher || p.res.coins !== coins || Object.keys(p.techs).length !== vorTech + 1)
    throw new Error('Doppeltipp nach dem Neuzeichnen hat gewirkt');
  // 3 bewusst, nach der Pause: wirkt
  calm.until = 0;
  tippe(knopf('[data-act="wachsen:bezahlt"]'));
  const nachher = pops();
  if (nachher === vorher) throw new Error('bewusster Tipp auf „Alle Städte wachsen" ohne Wirkung');
  // 4 derselbe Knopf darf gleich wieder: zweimal schnell „+1 Macht"
  p.res.coins = 40;
  $('a-power').onclick(); calm.until = 0;
  const m = p.power;
  tippe(knopf('[data-n="1"]'));
  tippe(knopf('[data-n="1"]'));
  if (p.power !== m + 2) throw new Error('zweimal „+1 Macht" gab +' + (p.power - m));
  // 5 Stadtblatt: nach „Kostenlos wachsen" rückt „Bevölkerungswachstum" an seine Stelle –
  //   der Doppeltipp darauf zählt nicht
  G('closeSheet')();
  const ct = G('citiesOf')(S, pi).find(c => G('freeGrowthAvailable')(S, pi, c));
  if (!ct) throw new Error('keine Stadt mit kostenlosem Wachstum');
  G('tapHex')(ct.r, ct.c); calm.until = 0;
  const pop0 = ct.pop;
  const nachLabel = l => [...$('sheet-body').querySelectorAll('.opt')].find(b => b.dataset.label === l);
  tippe(nachLabel('Kostenlos wachsen'));
  tippe(nachLabel('Bevölkerungswachstum'));
  if (ct.pop !== pop0 + 1) throw new Error(`Stadtblatt: ${pop0} → ${ct.pop} statt +1`);
  // 6 Blatt eines Bot- oder KI-Zugs: „Weiter" wirkt sofort
  G('closeSheet')();
  zugEnde();
  if (!G('ui').botLock) throw new Error('kein Bot-Blatt nach dem Zugende');
  const wer = G('S').cur;
  tippe($('bot-next-top'));
  if (G('S').cur === wer) throw new Error('„Weiter" im Bot-Blatt wirkte nicht sofort');
  let guard = 0;
  while (G('ui').botLock && guard++ < 10) $('bot-next').onclick();
  console.log(`       Öffnen + Tipp: nichts · Freie Forschung + Doppeltipp: nur die Technologie · bewusst: ${vorher} → ${nachher} · 2× „+1 Macht": +2 · Stadtblatt: +1 · Bot-„Weiter" sofort`);
});

/* ======================================================= v90 / v91
   Kampf nachspielen (v90): am Zugende jeder Kampf einzeln, in der Reihenfolge der Regel – seit
   v91 wieder erst die Städte, dann die Flanken –, mit beiden Machtwerten auf dem Kampffeld.
   Die Bilder schaltet hier nicht der Zeitgeber weiter (die Schritte laufen synchron), sondern
   combatNext – so wie es der Zeitgeber täte. */
// Griechenland (Mensch) gegen eine Bot-Stadt: Armee daneben, von G1 (auch an der Stadt) und
// G2 (gegenüber) flankierbar. Macht 5 gegen 3, Hauptstadt mit 3 Bevölkerung: Verteidigung 3 + 3 = 6 mit
// der Armee (v108–v113 2 · 3 + 3 = 9; seit v114 wieder wie jede Stadt) – die Stadt hält (die Armee
// verteidigt mit), danach wird die Armee weggeflankt.
const kampfLage = () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  const frei = (r, c) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c);
  for (const C of S.cities.filter(c => c.owner !== pi && S.players[c.owner].kind === 'bot')) {
    for (const [er, ec] of G('neighbors')(C.r, C.c)) {
      if (!frei(er, ec)) continue;
      for (const [g1r, g1c] of G('neighbors')(er, ec)) {
        if (!frei(g1r, g1c) || G('hexDistance')(g1r, g1c, C.r, C.c) !== 1) continue;
        const g2 = G('neighbors')(er, ec).find(([r, c]) => frei(r, c) &&
          G('hexDistance')(r, c, C.r, C.c) === 2 && G('hexOpposite')(er, ec, g1r, g1c, r, c));
        if (!g2) continue;
        G('citiesOf')(S, C.owner).forEach(c => { c.pop = 1; });
        C.pop = 3;                                          // Bot-Macht = Bevölkerung = 3
        const E = { id: 981, owner: C.owner, r: er, c: ec, mp: 0, born: 0 };
        S.armies.push(E,
          { id: 982, owner: pi, r: g1r, c: g1c, mp: 0, born: 0 },
          { id: 983, owner: pi, r: g2[0], c: g2[1], mp: 0, born: 0 });
        S.players[pi].power = 5;
        G('redraw')();
        return { S, pi, C, E };
      }
    }
  }
  throw new Error('keine Kampfstellung gefunden');
};
const fightText = cls => { const el = $('map').querySelector('.' + cls); return el ? el.textContent : null; };
// Steht auf dem Feld eine Armee dieses Reichs? (gezeichnet als Symbol in seiner Farbe)
const armeeGezeichnet = (r, c, owner) => {
  const [x, y] = G('hexCenter')(r, c, G('HEX'));
  const farbe = G('civOf')(G('S').players[owner]).color;
  return [...$('map').querySelectorAll('text')].some(t =>
    +t.getAttribute('x') === x && +t.getAttribute('y') === y + 8 && t.getAttribute('fill') === farbe);
};
step('v91: am Zugende jeder Kampf einzeln – erst die Stadt, dann die Flanke, mit beiden Werten', () => {
  const { S, pi, C, E } = kampfLage();
  SET('COMBAT_MS', 1000);
  try {
    zugEnde();
    const k = G('ui').combat;
    if (!k) throw new Error('kein Nachspiel');
    if (k.kaempfe.map(f => f.art).join() !== 'stadt,flanke') throw new Error('Reihenfolge: ' + k.kaempfe.map(f => f.art).join());
    // Bild 1: die Stadt – sie hält, die Armee verteidigt mit. Gerechnet ist schon alles (auch die
    // Flanke danach), gezeichnet der Stand davor.
    if (S.armies.includes(E)) throw new Error('die Flanke ist nicht schon gerechnet');
    if (!armeeGezeichnet(E.r, E.c, E.owner)) throw new Error('Bild 1 zeigt die Armee an der Stadt nicht mehr');
    if (!window.document.body.classList.contains('blocked')) throw new Error('Leiste während des Nachspiels nicht gesperrt');
    const b1 = [fightText('fight-a'), fightText('fight-sign'), fightText('fight-d'), fightText('fight-caption')];
    // C ist die Hauptstadt des Bots: seit v115 alles doppelt – 2 · (3 Bevölkerung + Armee 3) = 12 (v113: 2 · 3 + 3 = 9)
    if (JSON.stringify(b1) !== JSON.stringify(['⚔️ 5', '≤', '🛡️ 12', 'Stadt 1/2 · hält']))
      throw new Error('Bild 1: ' + b1.join(' | '));
    if ($('map').querySelectorAll('.fight-from').length !== 1) throw new Error('Stadt: nicht genau der Angreifer markiert');
    // Die Werte verdecken weder die Figuren der Angreifer noch das Kampffeld (in jedem Bild)
    const figur = G('HEX') * 0.55;
    const kasten = cls => ['x', 'y', 'width', 'height'].map(a => +$('map').querySelector('.' + cls + '-box').getAttribute(a));
    const freiVonWerten = bild => {
      for (const p of $('map').querySelectorAll('.fight-from, .fight-field')) {
        const [hx, hy] = p.getAttribute('transform').match(/translate\(([-\d.]+),([-\d.]+)\)/).slice(1).map(Number);
        for (const cls of ['fight-a', 'fight-d']) {
          const [x, y, w, h] = kasten(cls);
          if (hx + figur > x && hx - figur < x + w && hy + figur > y && hy - figur < y + h)
            throw new Error(bild + ': ' + cls + ' verdeckt das Feld ' + p.getAttribute('class') + ' bei ' + hx + ',' + hy);
        }
      }
    };
    freiVonWerten('Bild 1');
    // Ein Neuzeichnen zwischendurch (Tutorial, …) behält das Kampfbild – und speichert nicht:
    // gekämpft ist schon, gewechselt noch nicht; nach dem Neuladen käme der Kampf ein zweites Mal
    const gespeichert = () => G('load')('hochciv.save');
    if (!gespeichert()) throw new Error('kein Spielstand gespeichert');
    G('redraw')();
    if (fightText('fight-caption') !== 'Stadt 1/2 · hält' || !armeeGezeichnet(E.r, E.c, E.owner))
      throw new Error('Neuzeichnen während des Nachspiels zeigt schon den Stand danach');
    if (gespeichert().sieges[pi + '|' + C.id] || !gespeichert().armies.some(a => a.id === E.id))
      throw new Error('während des Nachspiels gespeichert: der Kampf käme nach dem Neuladen doppelt');
    // Der Hinweis zum Überspringen liegt unten (über der gesperrten Leiste) und bleibt stehen
    const hinweis = $('toast');
    if (!hinweis.classList.contains('show') || !hinweis.classList.contains('unten') ||
      hinweis.textContent !== '2 Kämpfe – Tippen auf die Karte überspringt')
      throw new Error('Hinweis: ' + hinweis.className + ' „' + hinweis.textContent + '"');
    // Während des Nachspiels: kein zweites Zugende, kein Feldblatt
    const seq = S.logSeq;
    zugEnde();
    if (S.logSeq !== seq || S.cur !== pi) throw new Error('„Zug beenden" wirkte während des Nachspiels');
    // Bild 2: die Flanke – Macht 5 gegen 3, die Armee steht im Bild noch (Stand davor)
    G('combatNext')();
    const b2 = [fightText('fight-a'), fightText('fight-sign'), fightText('fight-d'), fightText('fight-caption')];
    if (JSON.stringify(b2) !== JSON.stringify(['⚔️ 5', '>', '🛡️ 3', 'Flanke 2/2 · Armee zerstört']))
      throw new Error('Bild 2: ' + b2.join(' | '));
    if ($('map').querySelectorAll('.fight-from').length !== 2) throw new Error('Flanke: nicht beide Felder markiert');
    if (!armeeGezeichnet(E.r, E.c, E.owner)) throw new Error('Bild 2 zeigt die Armee vor der Flanke nicht');
    freiVonWerten('Bild 2');
    // Englisch
    G('switchLang')('en');
    try {
      G('clearMissing')();
      const cap = [G('combatCaption')(k.kaempfe[0], 0, 2), G('combatCaption')(k.kaempfe[1], 1, 2)].join(' | ');
      if (cap !== 'City 1/2 · holds | Flank 2/2 · army destroyed') throw new Error('englisch: ' + cap);
      const fehlt = G('missingStrings')();
      if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.join(' | '));
    } finally { G('switchLang')('de'); }
    // Ein Tipp auf die Karte überspringt den Rest; danach geht es wie gewohnt weiter
    SET('COMBAT_MS', 0);
    G('tapHex')(C.r, C.c);
    if (G('ui').combat) throw new Error('Tippen hat nicht übersprungen');
    // weder der Hinweis noch – doppelt zum eben Gezeigten – der letzte Kampf als Meldung
    if (hinweis.classList.contains('show')) throw new Error('nach dem Nachspiel steht noch: „' + hinweis.textContent + '"');
    if (S.sieges[pi + '|' + C.id] || S.armies.includes(E)) throw new Error('Ausgang: die Stadt hält (keine Belagerung), die Armee fällt');
    if (G('S').cur === pi || !G('ui').botLock) throw new Error('nach dem Nachspiel kein Zugwechsel mit Bot-Blatt');
    let guard = 0;
    while (G('ui').botLock && guard++ < 10) $('bot-next').onclick();
  } finally { SET('COMBAT_MS', 0); }
  console.log('       Bild 1: ⚔️ 5 ≤ 🛡️ 12 · Stadt 1/2 · hält · Bild 2: ⚔️ 5 > 🛡️ 3 · Flanke 2/2 · Armee zerstört · Tipp überspringt');
});
step('v90: das Menü (☰) beendet ein laufendes Nachspiel, bevor es öffnet', () => {
  const { S, pi, C, E } = kampfLage();
  SET('COMBAT_MS', 1000);
  try {
    zugEnde();
    if (!G('ui').combat) throw new Error('kein Nachspiel');
    SET('COMBAT_MS', 0);
    $('g-menu').onclick();
    if (G('ui').combat) throw new Error('das Nachspiel läuft weiter');
    if (!$('overlay').classList.contains('show')) throw new Error('das Menü ist nicht offen');
    if (G('S').cur === pi && !G('ui').botLock) throw new Error('kein Zugwechsel');
    if (S.sieges[pi + '|' + C.id] || S.armies.includes(E)) throw new Error('Ausgang: die Stadt hält, die Armee fällt');
    G('closeModal')();
    let guard = 0;
    while (G('ui').botLock && guard++ < 10) $('bot-next').onclick();
  } finally { SET('COMBAT_MS', 0); }
  console.log('       ☰ mitten im Nachspiel: Rest übersprungen, Zug gewechselt, dann das Menü');
});
step('v90: im Zug eines Bots erst der Kampf, dann das Blatt', () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  // Ein Bot mit einer Armee an der eigenen Hauptstadt; sein Zug selbst tut nichts (botTurn
  // stillgelegt), damit genau dieser Angriff übrig bleibt.
  const cap = G('capitalOf')(S, pi);
  const bi = S.players.findIndex(p => p.kind === 'bot');
  const spot = G('neighbors')(cap.r, cap.c).find(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
  S.armies.push({ id: 991, owner: bi, r: spot[0], c: spot[1], mp: 0, born: 0 });
  const echt = G('botTurn');
  SET('botTurn', () => { });
  SET('COMBAT_MS', 1000);
  try {
    // bis zum Zug dieses Bots durchklicken
    zugEnde();
    let guard = 0;
    while (G('S').cur !== bi && G('ui').botLock && guard++ < 10) $('bot-next').onclick();
    const k = G('ui').combat;
    if (!k) throw new Error('kein Nachspiel im Bot-Zug');
    if ($('sheet').classList.contains('open')) throw new Error('das Bot-Blatt ist schon offen');
    if (k.kaempfe[0].art !== 'stadt' || k.kaempfe[0].pi !== bi) throw new Error('falscher Kampf: ' + JSON.stringify(k.kaempfe[0]).slice(0, 80));
    SET('COMBAT_MS', 0);
    G('combatNext')();
    if (G('ui').combat || !$('sheet').classList.contains('open') || !$('bot-next')) throw new Error('nach dem Nachspiel kein Bot-Blatt');
    guard = 0;
    while (G('ui').botLock && guard++ < 10) $('bot-next').onclick();
  } finally { SET('botTurn', echt); SET('COMBAT_MS', 0); }
  console.log('       Bot-Angriff auf die Hauptstadt: erst das Kampfbild, dann das Blatt mit „Weiter"');
});
step('v90: Zugfolge nach Plätzen – Plättchenkarte zu dritt mit zweimal Russland', () => {
  $('m-new').onclick();
  G('setupSetMode')('drei');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  ['russland', 'griechenland', 'russland'].forEach((civ, i) => {
    const sel = $('setup-list').children[i].querySelector('[data-civpick]');
    sel.value = civ; sel.onchange();
  });
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [1, 2].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
  $('setup-start').value = '1'; $('setup-start').onchange();
  const mitEreignis = $('setup-events').checked;
  $('setup-events').checked = false; $('setup-events').onchange();
  mitBots(() => $('setup-go').onclick());
  $('setup-events').checked = mitEreignis; $('setup-events').onchange();
  G('closeModal')();
  {
    const st = G('placeState'), seat = G('placeSeatNow')();
    const rcs = G('slotRC')(st.plan, seat.slot), ok = G('placeOptions')(st.plan, seat, st.o);
    const i = ok.indexOf(true);
    G('plTap')(rcs[i][0], rcs[i][1]); G('placeConfirm')();
  }
  const S = G('S');
  const reihe = S.players.map(p => p.civ + '/' + p.slot).join(' ');
  if (reihe !== 'russland/0 griechenland/1 russland/2') throw new Error('Zugfolge: ' + reihe);
  if (S.players[S.startIdx].slot !== 1) throw new Error('Startspieler nicht Platz 2');
  // die klassische Aufstellung bleibt bei Russland → Griechenland → England → Wikinger
  const K = (() => { frischesSpiel(); return G('S'); })();
  if (K.players.map(p => p.civ).join() !== 'russland,griechenland,england,wikinger')
    throw new Error('klassisch: ' + K.players.map(p => p.civ).join());
  console.log('       Plätze 1–3 (Russland, Griechenland, Russland) ziehen in dieser Reihenfolge, ab Platz 2 · klassisch unverändert');
});

step('Duell auf den festen Karten: zwei Hauptstädte auf ihren Sternen, Duellschwellen', () => {
  for (const karte of ['0']) {
    $('m-new').onclick();
    G('setupSetMode')('duell');
    $('setup-map').value = karte; $('setup-map').onchange();
    $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
    $('setup-list').children[1].querySelector('[data-kind="ki"]').onclick();
    $('setup-start').value = '0'; $('setup-start').onchange();
    $('setup-go').onclick();
    const S = G('S'), map = G('MAPS')[+karte];
    if (!$('screen-game').classList.contains('show')) throw new Error('kein Spielbildschirm');
    if (!S.duel || S.players.length !== 2) throw new Error('kein Duell');
    if (S.map.name !== map.name) throw new Error('Karte: ' + S.map.name);
    if (S.cities.length !== 2) throw new Error(S.cities.length + ' Hauptstädte');
    for (const c of S.cities) {
      const [r, cc] = map.capitals[S.players[c.owner].civ];
      if (c.r !== r || c.c !== cc) throw new Error('Hauptstadt nicht auf ihrem Stern');
    }
    $('a-end').onclick();
    let n = 0;
    while (AUTO(G('P')(S)) && !S.over && n++ < 3 && $('bot-next')) $('bot-next').onclick();
    if (AUTO(G('P')(S)) && !S.over) throw new Error('die KI gibt den Zug nicht zurück');
    console.log('       ' + S.map.name + ': ' + S.players.map(p => p.civ).join(' gegen '));
  }
  G('show')('screen-menu');
});

/* ============================================ Meine Karten (Mehrspieler-Erweiterung)
   Eigene Karten als Liste mit Namen, nur spielbare werden gespeichert, im Aufbau wählbar
   (auch im Duell), „Nochmal spielen" auf derselben Karte, Umzug der alten Einzelkarte. */
window.confirm = () => true;
const kartenEditor = () => { $('m-editor').onclick(); return G('__get')('editMap'); };
step('Meine Karten: speichern nur mit Namen und nur spielbar', () => {
  G('__set')('myMaps', []); window.localStorage.removeItem('hochciv.maps');
  const m = kartenEditor();
  if (!$('ed-name') || !$('ed-maps')) throw new Error('Namensfeld oder „Meine Karten" fehlt');
  $('ed-name').value = '';
  $('ed-save').onclick();
  if (G('myMaps').length) throw new Error('ohne Namen gespeichert');
  $('ed-name').value = 'Testinsel';
  const vorher = m.spawns[1];
  m.spawns[1] = [0, 0];                                   // im Meer
  $('ed-save').onclick();
  if (G('myMaps').length) throw new Error('unspielbare Karte gespeichert');
  if (!/nicht spielbar/.test($('toast').textContent)) throw new Error('keine Meldung: ' + $('toast').textContent);
  m.spawns[1] = vorher;
  G('__set')('edTool', 'B'); G('edTap')(8, 8);
  $('ed-save').onclick();
  const liste = JSON.parse(window.localStorage.getItem('hochciv.maps') || '[]');
  if (G('myMaps').length !== 1 || liste.length !== 1 || liste[0].name !== 'Testinsel') throw new Error('nicht in der Liste');
  if (liste[0].rows[8][8] !== 'B') throw new Error('Änderung nicht gespeichert');
  // ein zweiter Name = eine zweite Karte; derselbe Name überschreibt
  kartenEditor(); $('ed-name').value = 'Zweite'; $('ed-save').onclick();
  kartenEditor(); $('ed-name').value = 'Zweite'; $('ed-save').onclick();
  if (G('myMaps').map(x => x.name).join() !== 'Zweite,Testinsel') throw new Error('Liste: ' + G('myMaps').map(x => x.name).join());
  console.log('       ' + G('myMaps').map(x => x.name).join(' · '));
});
step('Meine Karten: Liste mit Bearbeiten und Löschen', () => {
  kartenEditor();
  $('ed-maps').onclick();
  const eintraege = $('ov-body').querySelectorAll('.mymap');
  if (eintraege.length !== 2) throw new Error(eintraege.length + ' Einträge');
  $('ov-body').querySelector('[data-open="1"]').onclick();
  if ($('ed-name').value !== 'Testinsel' || G('__get')('editMap').rows[8][8] !== 'B') throw new Error('falsche Karte geöffnet');
  $('ed-maps').onclick();
  $('ov-body').querySelector('[data-del="0"]').onclick();
  if (G('myMaps').map(x => x.name).join() !== 'Testinsel') throw new Error('nicht gelöscht');
  G('closeModal')();
});
step('Meine Karten: im Aufbau wählbar (vier Reiche und Duell), das Spiel läuft auf ihr', () => {
  for (const mode of ['vier', 'duell']) {
    $('m-new').onclick();
    G('setupSetMode')(mode);
    const wert = 'karte:Testinsel';
    if (![...$('setup-map').options].some(o => o.value === wert)) throw new Error(mode + ': nicht im Kartenmenü');
    $('setup-map').value = wert; $('setup-map').onchange();
    $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
    [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
    $('setup-start').value = '0'; $('setup-start').onchange();
    $('setup-go').onclick();
    const S = G('S');
    if (S.map.name !== 'Testinsel' || S.map.rows[8][8] !== 'B') throw new Error(mode + ': Spiel nicht auf der eigenen Karte');
    if (mode === 'duell' && (!S.duel || S.players.length !== 2)) throw new Error('kein Duell');
  }
  // „Nochmal spielen": wieder dieselbe Karte
  G('startFromRecipe')(G('S').recipe);
  if (G('S').map.name !== 'Testinsel') throw new Error('Nochmal spielen: ' + G('S').map.name);
  G('show')('screen-menu');
});
step('Meine Karten: die alte Einzelkarte wird übernommen', () => {
  window.localStorage.removeItem('hochciv.maps');
  const alt = JSON.parse(JSON.stringify(G('MAP_ORIGINAL')));
  window.localStorage.setItem('hochciv.map', JSON.stringify(alt));
  G('loadMyMaps')();
  const l = G('myMaps');
  if (l.length !== 1 || l[0].rows.join() !== alt.rows.join()) throw new Error('nicht übernommen');
  if (l[0].name !== 'Eigene Karte') throw new Error('trägt noch den Namen der Vorlage: ' + l[0].name);
  if (!JSON.parse(window.localStorage.getItem('hochciv.maps')).length) throw new Error('nicht gespeichert');
  // die alte Fassung kennt nur „eigene" als Kartenwert
  if (G('mapForPick')('eigene') !== l[0]) throw new Error('Rezept „eigene" findet die Karte nicht');
  window.localStorage.removeItem('hochciv.map');
  console.log('       übernommen als „' + l[0].name + '"');
});
/* Karteneditor (Mehrspieler-Erweiterung): Einstellungen der Karte, Startpunkte, Prüfzeile, Speichern und
   Veröffentlichen als eigene Knöpfe. */
step('Karteneditor: Einstellungen – Max. Reiche gibt die Startpunkte vor, Marathon, Größe', () => {
  kartenEditor();
  for (const id of ['ed-name', 'ed-max', 'ed-marathon', 'ed-rows', 'ed-cols', 'ed-size', 'ed-save', 'ed-publish', 'ed-status'])
    if (!$(id)) throw new Error(id + ' fehlt');
  $('ed-new').onclick();
  $('ov-body').querySelector('[data-tpl="0"]').onclick();
  const m = () => G('__get')('editMap');
  if (m().spawns.length !== 4) throw new Error('Vorlage mit ' + m().spawns.length + ' Startpunkten');
  if (!/Spielbar/.test($('ed-status').textContent)) throw new Error('Vorlage nicht spielbar: ' + $('ed-status').textContent);
  // sechs Reiche: zwei Startpunkte mehr, noch nicht gesetzt
  $('ed-max').value = '6'; $('ed-max').onchange();
  if (m().spawns.length !== 6) throw new Error('nicht sechs Startpunkte');
  const werkzeuge = [...$('ed-palette').querySelectorAll('[data-tool^="spawn:"]')].length;
  if (werkzeuge !== 6) throw new Error(werkzeuge + ' Startpunkt-Werkzeuge');
  if (!/Startpunkt 5 fehlt/.test($('ed-status').textContent)) throw new Error('Prüfzeile: ' + $('ed-status').textContent);
  // größer machen, dann zwei weitere Startpunkte auf Land setzen
  $('ed-rows').value = '20'; $('ed-cols').value = '30'; $('ed-size').onclick();
  if (m().rows.length !== 20 || m().rows[0].length !== 30) throw new Error('Größe nicht übernommen');
  const land = (r, c) => { const t = G('TERRAIN')[m().rows[r][c]]; return t.land && !t.block; };
  G('__set')('edTool', 'G');
  for (const [r, c] of [[15, 22], [18, 27]]) G('edTap')(r, c);
  G('__set')('edTool', 'spawn:4'); G('edTap')(15, 22);
  if (G('edTool') !== 'spawn:5') throw new Error('nächstes Werkzeug nicht bereitgelegt: ' + G('edTool'));
  G('edTap')(18, 27);
  if (!land(15, 22) || !/Spielbar.*6 Reiche/.test($('ed-status').textContent)) throw new Error('Prüfzeile: ' + $('ed-status').textContent);
  // Startpunkt zweimal antippen = entfernen; Meer übermalen entfernt ihn auch
  G('__set')('edTool', 'spawn:5'); G('edTap')(18, 27);
  if (m().spawns[5]) throw new Error('nicht entfernt');
  G('edTap')(18, 27);
  G('__set')('edTool', 'M'); G('edTap')(18, 27);
  if (m().spawns[5]) throw new Error('Startpunkt im Meer');
  G('__set')('edTool', 'G'); G('edTap')(18, 27); G('__set')('edTool', 'spawn:5'); G('edTap')(18, 27);
  $('ed-marathon').checked = true; $('ed-marathon').onchange();
  if (!/Marathon/.test($('ed-status').textContent)) throw new Error('Marathon nicht in der Prüfzeile');
  $('ed-name').value = 'Sechs Inseln';
  $('ed-save').onclick();
  const k = G('myMap')('Sechs Inseln');
  if (!k || k.maxPlayers !== 6 || !k.marathon || k.spawns.length !== 6) throw new Error('nicht so gespeichert: ' + JSON.stringify(k && [k.maxPlayers, k.marathon]));
  if (!$('screen-editor').classList.contains('show')) throw new Error('Speichern verlässt den Editor');
  console.log('       ' + $('ed-status').textContent);
});
step('Karteneditor: Veröffentlichen ohne Mehrspielerserver sagt, warum es nicht geht', () => {
  const vorher = G('mapAccount');
  G('__set')('mapAccount', null);
  $('ed-publish').onclick();
  if (!/Mehrspielerserver/.test($('toast').textContent)) throw new Error('Meldung: ' + $('toast').textContent);
  // mit einem Konto (hier ein Stellvertreter): erst speichern, dann der Code im Fenster
  let veroeffentlicht = null;
  G('__set')('mapAccount', {
    loggedIn: () => true, codeOf: () => veroeffentlicht, saved: () => {}, deleted: () => {},
    // antwortet sofort (die Schritte hier laufen ohne Warten): then → catch → then
    publish: name => { veroeffentlicht = 'ABC234'; const sofort = v => ({ then: f => sofort(f(v)), catch: () => sofort(v) }); return sofort('ABC234'); },
    unpublish: () => Promise.resolve(), load: () => Promise.reject(new Error('x')),
  });
  $('ed-publish').onclick();
});
step('Karteneditor: der Code steht im Fenster und am Knopf', () => {
  if (!/ABC234/.test($('ov-body').textContent)) throw new Error('kein Code im Fenster: ' + $('ov-body').textContent.slice(0, 80));
  G('closeModal')();
  if (!/ABC234/.test($('ed-publish').textContent)) throw new Error('Knopf: ' + $('ed-publish').textContent);
  G('__set')('mapAccount', null);
});
step('Karteneditor: Werkzeuge – Pinselgröße, Füllen, Rückgängig und Wiederholen', () => {
  $('ed-new').onclick();
  if (!$('ov-body').querySelector('.ed-tpl svg path')) throw new Error('Vorlagen ohne Vorschau');
  $('ed-new-rows').value = '10'; $('ed-new-cols').value = '12'; $('ed-new-fill').value = 'M';
  $('ed-new-empty').onclick();
  const m = () => G('__get')('editMap');
  if (m().rows.length !== 10 || m().rows[0] !== 'MMMMMMMMMMMM' || m().spawns.some(Boolean)) throw new Error('leere Karte: ' + m().rows[0]);
  if (!/Startpunkt 1 fehlt/.test($('ed-status').textContent)) throw new Error('Prüfzeile: ' + $('ed-status').textContent);
  if (!$('ed-undo').disabled) throw new Error('Rückgängig ohne Änderung');
  // Pinsel 7 Felder: das Feld und seine sechs Nachbarn
  G('edSetBrush')(1); G('__set')('edTool', 'G'); G('edTap')(5, 5);
  const gras = () => m().rows.join('').split('').filter(t => t === 'G').length;
  if (gras() !== 7) throw new Error('Pinsel: ' + gras() + ' Felder');
  if ($('ed-undo').disabled || !$('ed-save').classList.contains('dirty')) throw new Error('Änderung nicht vermerkt');
  // Füllen: das ganze Meer um die Insel wird Wald, die Insel bleibt
  G('edSetMode')('fill'); G('__set')('edTool', 'W'); G('edTap')(0, 0);
  if (gras() !== 7 || m().rows[0][0] !== 'W' || m().rows.join('').includes('M')) throw new Error('Füllen: ' + m().rows.join('/'));
  // Rückgängig: erst das Füllen, dann der Pinsel; Wiederholen bringt das Füllen zurück
  G('editorUndo')();
  if (m().rows[0][0] !== 'M' || gras() !== 7) throw new Error('Rückgängig (Füllen)');
  G('editorUndo')();
  if (gras() !== 0 || !$('ed-undo').disabled) throw new Error('Rückgängig (Pinsel)');
  G('editorRedo')(); G('editorRedo')();
  if (m().rows[0][0] !== 'W' || !$('ed-redo').disabled) throw new Error('Wiederholen');
  // Startpunkte gehen mit Rückgängig zurück, ebenso Max. Reiche
  G('edSetMode')('paint'); G('edSetBrush')(0);
  G('__set')('edTool', 'spawn:0'); G('edTap')(5, 5);
  if (!m().spawns[0] || G('edTool') !== 'spawn:1') throw new Error('Startpunkt');
  $('ed-max').value = '5'; $('ed-max').onchange();
  G('editorUndo')();
  if (m().spawns.length !== 4) throw new Error('Max. Reiche nicht zurückgenommen');
  G('editorUndo')();
  if (m().spawns[0]) throw new Error('Startpunkt nicht zurückgenommen');
  // Malen in Ziehen entscheidet die Mobilschicht über edOwnsDrag: Verschieben gibt den Finger frei
  G('edSetMode')('pan');
  if (G('edOwnsDrag')()) throw new Error('Verschieben malt');
  G('edSetMode')('paint');
  if (!G('edOwnsDrag')()) throw new Error('Malen verschiebt');
  // Zurück mit ungespeicherten Änderungen fragt nach (hier: nein – der Editor bleibt)
  const ja = window.confirm; window.confirm = () => false;
  G('__set')('edTool', 'B'); G('edTap')(1, 1);
  $('ed-back').onclick();
  window.confirm = ja;
  if (!$('screen-editor').classList.contains('show')) throw new Error('ohne Nachfrage verlassen');
  // Meine Karten zeigt Kacheln mit Vorschau
  $('ed-maps').onclick();
  if (!$('ov-body').querySelector('.mymap .map-thumb path')) throw new Error('Meine Karten ohne Vorschau');
  G('closeModal')();
});
step('Eigene Marathonkarte für sechs: im Aufbau 2–6 Reiche, Start mit Draft auf dieser Karte', () => {
  $('m-new').onclick();
  $('setup-map').value = 'karte:Sechs Inseln'; $('setup-map').onchange();
  const zahlen = [...$('setup-count').options].map(o => +o.value).join();
  if (zahlen !== '2,3,4,5,6') throw new Error('Reiche: ' + zahlen);
  if (!/Marathon/.test($('setup-map').selectedOptions[0].text)) throw new Error('Kartenwahl nennt den Marathon nicht: ' + $('setup-map').selectedOptions[0].text);
  $('setup-count').value = '5'; $('setup-count').onchange();
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  $('setup-go').onclick();
  if (!$('screen-draft').classList.contains('show')) throw new Error('kein Draft');
  const V = G('draftState').V;
  if (V.map.name !== 'Sechs Inseln' || V.players.length !== 5 || !V.marathon) throw new Error('Draft: ' + [V.map.name, V.players.length, V.marathon]);
  G('show')('screen-menu');
});
step('Meine Karten auf Englisch', () => {
  G('switchLang')('en');
  try {
    G('clearMissing')();
    kartenEditor();
    $('ed-maps').onclick();
    if (!/My maps/.test($('ov-title').textContent)) throw new Error('Titel: ' + $('ov-title').textContent);
    if ($('ed-name').placeholder !== 'Map name') throw new Error('Platzhalter: ' + $('ed-name').placeholder);
    G('closeModal')();
    G('checkCustomMap')({ rows: [] });
    $('ed-name').value = 'X'; G('__get')('editMap').capitals = {}; $('ed-save').onclick();
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('unübersetzt: ' + fehlt.join(' | '));
  } finally { G('switchLang')('de'); G('show')('screen-menu'); }
});

/* ============================================ Spielerzahl und Zufall (Mehrspieler-Erweiterung)
   Erst die Karte, dann 2–8 Reiche (so viele, wie die Karte zulässt), „Zufällige Nationen
   für alle". Ab fünf Reichen wiederholen sich die Zivilisationen. */
step('Reiche: die Karte bestimmt, wie viele (feste Karten 2–4, Plättchenkarte 2–8)', () => {
  $('m-new').onclick();
  const zahlen = () => [...$('setup-count').options].map(o => +o.value).join();
  $('setup-map').value = '0'; $('setup-map').onchange();
  if (zahlen() !== '2,3,4') throw new Error('Originalkarte: ' + zahlen());
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  if (zahlen() !== '2,3,4,5,6,7,8') throw new Error('Plättchenkarte: ' + zahlen());
  $('setup-count').value = '8'; $('setup-count').onchange();
  if ($('setup-list').children.length !== 8) throw new Error($('setup-list').children.length + ' Plätze');
  // zurück auf eine feste Karte: es bleiben vier
  $('setup-map').value = '0'; $('setup-map').onchange();
  if ($('setup-list').children.length !== 4) throw new Error('feste Karte mit ' + $('setup-list').children.length + ' Plätzen');
});
step('Acht Reiche auf der Plättchenkarte: Zivilisationen doppelt, eigene Farben, die Partie läuft', () => {
  $('m-new').onclick();
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  $('setup-count').value = '8'; $('setup-count').onchange();
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  [...$('setup-list').children].slice(1).forEach(x => x.querySelector('[data-kind="ki"]').onclick());
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-go').onclick();
  const st = G('placeState');
  if (!st || st.plan.seats.length !== 8) throw new Error('keine Legephase für acht');
  // der Mensch legt, die sieben KI haben schon gelegt
  const seat = G('placeSeatNow')();
  const rcs = G('slotRC')(st.plan, seat.slot), ok = G('placeOptions')(st.plan, seat, st.o);
  G('plTap')(rcs[ok.indexOf(true)][0], rcs[ok.indexOf(true)][1]);
  G('placeConfirm')(); G('placeConfirm')();
  const S = G('S');
  if (S.players.length !== 8 || S.cities.length !== 8) throw new Error(S.players.length + ' Reiche, ' + S.cities.length + ' Städte');
  const farben = new Set(S.players.map(p => G('civOf')(p).color));
  if (farben.size !== 8) throw new Error(farben.size + ' Farben');
  if (!S.players.some(p => / II$/.test(G('civOf')(p).n))) throw new Error('keine „II"');
  $('a-end').onclick();
  let n = 0;
  while (AUTO(G('P')(S)) && !S.over && n++ < 10 && $('bot-next')) $('bot-next').onclick();
  if (AUTO(G('P')(S)) && !S.over) throw new Error('die KI gibt den Zug nicht zurück');
  console.log('       ' + S.players.map(p => G('civOf')(p).n).join(' · '));
  G('show')('screen-menu');
});
step('Zufällige Nationen für alle: jeder Platz ausgelost, auch auf der Originalkarte paarweise verschieden', () => {
  $('m-new').onclick();
  $('setup-map').value = '0'; $('setup-map').onchange();
  $('setup-count').value = '4'; $('setup-count').onchange();
  $('setup-random').checked = true; $('setup-random').onchange();
  const plaetze = [...$('setup-list').children];
  if (!plaetze.every(x => x.dataset.civ === 'zufall')) throw new Error('nicht alle ausgelost');
  if (!plaetze.every(x => x.querySelector('[data-civpick]').disabled)) throw new Error('Zivilisation noch wählbar');
  $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-go').onclick();
  const S = G('S');
  const civs = S.players.map(p => p.civ);
  if (new Set(civs).size !== 4 || civs.includes('zufall')) throw new Error('Auslosung: ' + civs.join(','));
  if (!S.recipe.randomCivs) throw new Error('Rezept merkt sich den Zufall nicht');
  $('m-new').onclick();
  $('setup-random').checked = false; $('setup-random').onchange();
  G('show')('screen-menu');
});

/* Technologiebogen im Mehrspielermodus (Mehrspieler-Erweiterung): er zeigt das eigene Reich
   (viewerHook, gesetzt von mp.js) – auch im fremden Zug, dann nur zum Ansehen. */
step('Technologiebogen: im fremden Zug das eigene Reich, nur zum Ansehen', () => {
  $('m-new').onclick();
  $('setup-map').value = '0'; $('setup-map').onchange();
  $('setup-count').value = '2'; $('setup-count').onchange();
  [...$('setup-list').children].forEach(x => x.querySelector('[data-kind="human"]').onclick());
  $('setup-start').value = '0'; $('setup-start').onchange();
  $('setup-go').onclick();
  const S = G('S');
  const ich = 1 - S.cur;                                   // „mein" Reich ist gerade nicht dran
  S.players[ich].res.sci = 99;
  G('__set')('viewerHook', () => ich);
  try {
    G('redraw')();
    if ($('a-tech').disabled) throw new Error('Forschen im fremden Zug gesperrt');
    G('techModal')();
    if (!/nicht am Zug/.test($('ov-title').textContent)) throw new Error('Titel: ' + $('ov-title').textContent);
    if ($('ov-body').querySelector('[data-tech]')) throw new Error('im fremden Zug lässt sich forschen');
    if (!$('ov-body').querySelector('.tech.avail.afford')) throw new Error('eigene Wissenschaft (99) nicht zugrunde gelegt');
    const ownTechs = Object.keys(S.players[ich].techs).length;
    if ($('ov-body').querySelectorAll('.tech.owned').length < ownTechs) throw new Error('nicht der eigene Bogen');
    G('closeModal')();
    // im eigenen Zug: wie immer, mit Knöpfen
    G('__set')('viewerHook', () => S.cur);
    G('techModal')();
    if (/nicht am Zug/.test($('ov-title').textContent)) throw new Error('eigener Zug als fremd markiert');
    G('closeModal')();
  } finally { G('__set')('viewerHook', null); G('show')('screen-menu'); }
});

/* ------------------------------------------------------------------ Erstes Spiel (v92, umgebaut v93) */
const FG = () => G('S').fg;
const fgId = () => G('fgSchritt')().id;
const panelText = () => $('tut-body').textContent.replace(/\s+/g, ' ');
// Seite vor der Partie: Weg antippen (die Seite liegt als Fenster über dem Menü bzw. dem Spielende)
const fgSeiteWahl = pfad => {
  if (!$('overlay').classList.contains('show') || !$('ov-body').querySelector('.fg-seite')) throw new Error('keine Seite vor der Partie');
  $('ov-body').querySelector(`[data-pfad="${pfad}"]`).onclick();
};
// Spielt mit den Musterlösungen bis zum Schritt `ziel` – das Zugende über den echten Knopf
// (samt Nachfrage) und das Bot-Blatt über „Weiter", wie ein Mensch es täte
function fgSpieleBis(ziel) {
  const echt = G('fgTestZug');
  SET('fgTestZug', () => {
    $('a-end').onclick();
    if (G('ui').fg && G('ui').fg.frage) $('a-end').onclick();
    let n = 0;
    while (G('ui').botLock && n++ < 4) $('bot-next').onclick();
  });
  try {
    for (let n = 0; n < 120; n++) {
      if (G('ui').botLock) { $('bot-next').onclick(); continue; }
      const st = G('fgSchritt')();
      if (!st || st.id === ziel || st.ende) return st && st.id;
      if (st.fertig()) { G('fgNachholen')(); G('redraw')(); continue; }
      st.loesung();
      G('redraw')();
    }
  } finally { SET('fgTestZug', echt); }
  return 'abbruch';
}
step('v92/v102: Menü – „Erstes Spiel" rot ganz oben, „Neues Spiel" darunter; mit Spielstand „Spiel fortsetzen" rot oben', () => {
  G('show')('screen-menu');
  const gespeichert = window.localStorage.getItem('hochciv.save');
  window.localStorage.removeItem('hochciv.save'); G('menuButtons')();
  const knoepfe = [...$('screen-menu').querySelectorAll('.menu-actions .btn')].filter(b => !b.hidden);
  if (knoepfe.map(b => b.id).join() !== 'm-first,m-new') throw new Error('Knöpfe: ' + knoepfe.map(b => b.id).join());
  if (knoepfe[0].id !== 'm-first') throw new Error('oben steht ' + knoepfe[0].id);
  if (!$('m-first').classList.contains('primary')) throw new Error('„Erstes Spiel" ist nicht rot');
  const rot = knoepfe.filter(b => b.classList.contains('primary')).map(b => b.id);
  if (rot.join() !== 'm-first') throw new Error('rot sind: ' + rot.join());
  if ($('m-first').textContent.trim() !== 'Erstes Spiel') throw new Error('Text: ' + $('m-first').textContent);
  G('switchLang')('en');
  const en = $('m-first').textContent.trim();
  G('switchLang')('de');
  if (en !== 'First game') throw new Error('englisch: ' + en);
  // mit Spielstand: „Spiel fortsetzen" oben und rot, „Erstes Spiel" nicht mehr rot
  window.localStorage.setItem('hochciv.save', JSON.stringify(G('S') || {}));
  G('menuButtons')();
  const mit = [...$('screen-menu').querySelectorAll('.menu-actions .btn')].filter(b => !b.hidden);
  const rotMit = mit.filter(b => b.classList.contains('primary')).map(b => b.id).join();
  if (gespeichert == null) window.localStorage.removeItem('hochciv.save'); else window.localStorage.setItem('hochciv.save', gespeichert);
  G('menuButtons')();
  if (mit[0].id !== 'm-continue' || rotMit !== 'm-continue') throw new Error('mit Spielstand: ' + mit.map(b => b.id).join() + ' · rot: ' + rotMit);
  console.log('       ' + knoepfe.map(b => b.id + (b.classList.contains('primary') ? ' (rot)' : '')).join(', ') + ' · mit Spielstand: m-continue (rot) oben');
});
step('v93: Erstes Spiel – erst die Seite (Steinzeit, mehrere Wege), dann gleich die Wahl', () => {
  window.localStorage.removeItem('hochciv.fg');
  const vorher = G('S');
  $('m-first').onclick();
  if (G('S') !== vorher || $('screen-game').classList.contains('show')) throw new Error('Partie schon gestartet');
  const txt = $('ov-body').textContent.replace(/\s+/g, ' ');
  if ($('ov-title').textContent !== 'Erstes Spiel' || !/einzige Stadt in der Steinzeit/.test(txt) || !/Zeiten überdauert/.test(txt) ||
    !/mehr als einen Weg zum Sieg/.test(txt)) throw new Error('Seite: ' + txt.slice(0, 160));
  const wege = [...$('ov-body').querySelectorAll('[data-pfad]')].map(b => b.dataset.pfad);
  if (wege.join() !== 'militaer,wirtschaft,wissenschaft') throw new Error('Wege: ' + wege.join());
  if ($('ov-body').querySelector('.fg-ja')) throw new Error('schon abgehakt');
  // Schließen ändert nichts: zurück im Menü, keine Partie
  G('closeModal')();
  if ($('screen-game').classList.contains('show')) throw new Error('nach dem Schließen läuft eine Partie');
  $('m-first').onclick();
  fgSeiteWahl('militaer');
  console.log('       „' + txt.slice(0, 95) + '…"');
});
step('v92: Erstes Spiel – Start, Ziel, Tipp, Ablehnung, Hauptstadt antippen', () => {
  const S = G('S');
  if (!$('screen-game').classList.contains('show') || $('tut-panel').hidden) throw new Error('kein Spiel mit Panel');
  if ($('overlay').classList.contains('show')) throw new Error('die Seite steht noch');
  if (!window.document.body.classList.contains('fg')) throw new Error('body.fg fehlt');
  if (S.players.map(p => p.civ + ':' + p.kind).join() !== 'griechenland:human,england:ki') throw new Error('Aufstellung');
  if (S.fg.pfad !== 'militaer' || !/Militärsieg · Runde 1/i.test($('tut-panel').querySelector('.tut-sub').textContent)) throw new Error('Weg im Kopf: ' + $('tut-panel').querySelector('.tut-sub').textContent);
  if (fgId() !== 'hauptstadt' || !/Ziel: Tippe deine Hauptstadt an/.test(panelText()) || !/Dein Weg: Militärsieg/.test(panelText())) throw new Error('Schritt 1: ' + panelText());
  if (!/Tipp anzeigen/.test($('tut-next').textContent) || $('tut-next').disabled) throw new Error('Leiste');
  // Erst etwas anderes versuchen: der Bogen geht auf, Forschen wird abgelehnt – mit Grund
  $('a-tech').onclick();
  const mathe = $('ov-body').querySelector('[data-tech="mathematik"]');
  mathe.onclick();
  if (S.players[0].techs.mathematik) throw new Error('Mathematik trotz Schiene erforscht');
  if (!/Eins nach dem anderen/.test($('toast').textContent)) throw new Error('Meldung: ' + $('toast').textContent);
  G('closeModal')();
  // Tipp: Text, goldene Umrandung, Knopf danach aus
  $('tut-next').onclick();
  const cap = G('capitalOf')(S, 0);
  if (!/So geht es/.test(panelText()) || !$('tut-next').disabled) throw new Error('Tipp nicht offen');
  if (!G('fgHighlight')().some(h => h[0] === cap.r && h[1] === cap.c)) throw new Error('Hauptstadt nicht markiert');
  G('tapHex')(cap.r, cap.c);
  if (fgId() !== 'faehigkeit') throw new Error('nicht weiter: ' + fgId());
  if (!$('sheet').classList.contains('open')) throw new Error('Stadtblatt zu (soll stehen bleiben)');
  if (!$('tut-body').querySelector('.fg-gut') || !/sechs Felder/.test(panelText())) throw new Error('keine Rückmeldung');
  $('a-abil').onclick();
  if (fgId() !== 'gratis') throw new Error('Fähigkeiten: ' + fgId());
  console.log('       „' + $('toast').textContent + '" · Schritt 3: ' + $('tut-title').textContent);
});
step('v93: Erstes Spiel – kostenlos forschen, dann der Würfel: blasse Kacheln antippen', () => {
  const S = G('S');
  G('closeSheet')();
  $('a-tech').onclick();
  $('ov-body').querySelector('[data-tech="rad"]').onclick();
  if (S.players[0].techs.rad || !/kostet 2/.test($('toast').textContent)) throw new Error('Rad: ' + $('toast').textContent);
  // vor dem Würfel-Schritt: eine blasse Kachel erklärt sich, zählt aber noch nicht
  $('ov-body').querySelector('[data-blass="astronomie"]').onclick();
  if (!/gibt es in dieser Partie nicht/.test($('toast').textContent) || S.fg.flags.blass) throw new Error('zu früh: ' + $('toast').textContent);
  $('ov-body').querySelector('[data-tech="mathematik"]').onclick();
  $('ov-body').querySelector('[data-tech="taktik"]').onclick();
  // Ohne Pause (FG_AUTO_MS = 0) schließt das Weiterschalten den Bogen, bevor der Knopf ihn neu
  // zeichnet – in der App kommt das Schließen 0,9 s später (Chromium-Prüfung).
  G('closeModal')();
  if (fgId() !== 'wuerfel') throw new Error('nach dem Forschen: ' + fgId());
  if (!/Mittelalter in Forschung und Militär/.test(panelText()) || !/Forschung: 2 von 4 · Militär: 1 von 3/.test(panelText())) throw new Error('Würfel: ' + panelText());
  $('tut-next').onclick();                                      // Tipp: die durchgefallenen leuchten
  $('a-tech').onclick();
  const gold = [...$('ov-body').querySelectorAll('.fg-hl')].map(b => b.dataset.blass).filter(Boolean).sort();
  if (gold.join() !== 'alchemie,buchdruck,burgenbau,schiesspulver') throw new Error('golden: ' + gold.join());
  if ($('ov-body').querySelector('[data-blass="papier"]') || !$('ov-body').querySelector('[data-tech="rad"]')) throw new Error('Kacheln falsch');
  // noch nicht ausgewürfelt (Produktion, Mittelalter): erklärt, zählt nicht
  $('ov-body').querySelector('[data-blass="segeln"]').onclick();
  if (!/noch nicht ausgewürfelt/.test($('toast').textContent) || fgId() !== 'wuerfel') throw new Error('Segeln: ' + $('toast').textContent);
  const w = G('fgWurf')(0, 'alchemie');
  $('ov-body').querySelector('[data-blass="alchemie"]').onclick();
  if (!new RegExp(`Alchemie gibt es in dieser Partie nicht: Der Würfel zeigte ${w}`).test($('toast').textContent)) throw new Error('Alchemie: ' + $('toast').textContent);
  if (fgId() !== 'gruenden1' || $('overlay').classList.contains('show')) throw new Error('nicht weiter: ' + fgId());
  if (!/Alchemie ist durchgefallen: Der Würfel zeigte \d/.test(panelText()) || !/50 %/.test(panelText())) throw new Error('Rückmeldung: ' + panelText());
  console.log('       „' + $('toast').textContent + '"');
});
step('v92: Erstes Spiel – gründen, wachsen, Zugende, Englands Zug', () => {
  const S = G('S');
  $('a-found').onclick();
  G('tapHex')(5, 6);
  $('sheet-body').querySelector('.opt[data-label="Hier gründen"]').onclick();
  if (G('cityAt')(S, 5, 6) || !/4 🌾/.test($('toast').textContent)) throw new Error('falscher Platz: ' + $('toast').textContent);
  G('tapHex')(5, 5);
  $('sheet-body').querySelector('.opt[data-label="Hier gründen"]').onclick();
  if (!G('cityAt')(S, 5, 5) || fgId() !== 'wachsen1') throw new Error('gründen: ' + fgId());
  const cap = G('capitalOf')(S, 0);
  G('tapHex')(cap.r, cap.c);
  $('sheet-body').querySelector('.opt[data-label="Bevölkerungswachstum"]').onclick();
  if (fgId() !== 'zug1') throw new Error('wachsen: ' + fgId());
  zugEnde();
  if (!G('ui').botLock || !/England ist am Zug/.test($('tut-title').textContent)) throw new Error('Englands Zug: ' + $('tut-title').textContent);
  $('bot-next').onclick();
  if (S.round !== 2 || fgId() !== 'wachsen2' || !/in Runde 1 waren es 1, 4 und 4/.test(panelText())) throw new Error('Runde 2: ' + panelText());
  console.log('       Runde 2 · ' + panelText().slice(0, 90));
});
step('v92: Erstes Spiel – alle Städte wachsen, Handelsroute, dritte Stadt, belagert', () => {
  const S = G('S');
  $('a-abil').onclick();
  $('sheet-body').querySelector('.opt[data-label="Alle Städte wachsen"]').onclick();
  if (fgId() !== 'strasse') throw new Error('wachsen: ' + fgId());
  if (!/gut für deinen Angriff/.test(panelText())) throw new Error('Militärweg führt nicht: ' + panelText());
  $('a-tech').onclick();
  $('ov-body').querySelector('[data-tech="rad"]').onclick();
  G('closeModal')();
  G('tapHex')(4, 2);
  $('sheet-body').querySelector('.opt[data-label="Straße bauen"]').onclick();
  if (G('roadLevel')(S, 4, 2) || !/nicht zwischen/.test($('toast').textContent)) throw new Error('Straße abseits: ' + $('toast').textContent);
  for (const [r, c] of [[5, 3], [5, 4]]) { G('tapHex')(r, c); $('sheet-body').querySelector('.opt[data-label="Straße bauen"]').onclick(); }
  if (fgId() !== 'gruenden2') throw new Error('Handelsroute: ' + fgId());
  $('a-found').onclick(); G('tapHex')(2, 3);
  $('sheet-body').querySelector('.opt[data-label="Hier gründen"]').onclick();
  if (fgId() !== 'zug2') throw new Error('dritte Stadt: ' + fgId());
  zugEnde(); $('bot-next').onclick();
  if (fgId() !== 'belagert' || !/Angriff 3 gegen Verteidigung 2/.test(panelText())) throw new Error('belagert: ' + panelText());
  // Zugende geht nicht, solange die Stadt fiele
  zugEnde();
  if (S.round !== 3 || S.cur !== 0 || !/Die Stadt fiele/.test($('toast').textContent)) throw new Error('Zugende: ' + $('toast').textContent);
  const stadt = G('cityAt')(S, 5, 5);
  G('tapHex')(5, 5);
  $('sheet-body').querySelector('.opt[data-label="Armee bauen"]').onclick();
  $('sheet-body').querySelector('.opt[data-label="Armee bewegen"]').onclick();
  G('tapHex')(4, 4);
  if (!G('ui').army || !/direkt neben/.test($('toast').textContent)) throw new Error('Zug weg: ' + $('toast').textContent);
  G('tapHex')(4, 6);
  if (!G('armyAt')(S, 4, 6)) throw new Error('Armee nicht auf 4/6');
  if (!/Verteidigung 2 · Englands Angriff 3/.test(panelText())) throw new Error('Stand: ' + panelText());
  $('a-power').onclick();
  $('sheet-body').querySelector('[data-n="1"]').onclick();
  if (fgId() !== 'rest3') throw new Error('Macht: ' + fgId() + ' ' + G('defenseValue')(S, stadt));
  console.log('       ' + panelText().slice(0, 100));
});
step('v93: Erstes Spiel – Runde 3 vom Weg geführt, Nachfrage beim Zugende, Flanke, Militärsieg', () => {
  const S = G('S');
  if (!/Ziel: Erforsche Belagerungsmaschinen/.test(panelText())) throw new Error('Runde 3, Militär: ' + panelText());
  $('a-tech').onclick();
  $('ov-body').querySelector('[data-tech="schrift"]').onclick();
  if (S.players[0].techs.schrift || !/Erst Belagerungsmaschinen/.test($('toast').textContent)) throw new Error('Schrift: ' + $('toast').textContent);
  G('closeModal')();
  zugEnde();
  if (S.cur !== 0 || !/Belagerungsmaschinen noch nicht erforscht/.test($('toast').textContent)) throw new Error('keine Nachfrage: ' + $('toast').textContent);
  zugEnde();
  $('bot-next').onclick();
  if (S.round !== 4 || fgId() !== 'flanke') throw new Error('Runde 4: ' + fgId());
  if (fgSpieleBis('m_belagern') !== 'm_belagern') throw new Error('bis zum Militärweg: ' + fgId());
  fgSpieleBis('ende');
  if (!S.over || !/^Militärsieg/.test(S.over.how) || fgId() !== 'ende') throw new Error('kein Militärsieg: ' + (S.over && S.over.how));
  if ($('ov-title').textContent !== 'Spielende' || !/Gewonnen!/.test($('ov-body').textContent)) throw new Error('Spielende: ' + $('ov-body').textContent.slice(0, 80));
  if (!$('ov-body').querySelector('[data-fg="anders"]') || !/Zum Menü/.test($('tut-next').textContent)) throw new Error('Knöpfe am Ende');
  if (JSON.parse(window.localStorage.getItem('hochciv.fg')).geschafft.join() !== 'militaer') throw new Error('nicht gemerkt');
  console.log('       ' + S.over.how + ' in Runde ' + S.round);
});
step('v93: Erstes Spiel – anderer Weg: die Seite wieder (Militär abgehakt), Wirtschaft, dann Forschung', () => {
  $('ov-body').querySelector('[data-fg="anders"]').onclick();
  if (!$('ov-body').querySelector('.fg-seite [data-pfad="militaer"] .fg-ja')) throw new Error('Militärweg nicht abgehakt');
  fgSeiteWahl('wirtschaft');
  let S = G('S');
  if (S.round !== 1 || S.over || fgId() !== 'hauptstadt' || S.fg.pfad !== 'wirtschaft') throw new Error('keine neue Partie: ' + fgId());
  fgSpieleBis('rest3');
  if (!/Ziel: Erforsche Keramik/.test(panelText())) throw new Error('Runde 3, Wirtschaft: ' + panelText());
  fgSpieleBis('ende');
  S = G('S');
  if (!S.over || !/^Wirtschaftssieg/.test(S.over.how)) throw new Error('kein Wirtschaftssieg: ' + (S.over && S.over.how));
  $('ov-body').querySelector('[data-fg="anders"]').onclick();
  fgSeiteWahl('wissenschaft');
  fgSpieleBis('rest4');
  // die Musterlösung hat Papier schon in Runde 3 mitgenommen (billig) – dann sagt das Ziel das
  if (!/Ziel: (Erforsche Papier|Gib aus, was noch geht – Papier hast du schon)/.test(panelText())) throw new Error('Runde 4, Forschung: ' + panelText());
  fgSpieleBis('ende');
  S = G('S');
  if (!S.over || !/^Forschungssieg/.test(S.over.how)) throw new Error('kein Forschungssieg: ' + (S.over && S.over.how));
  const gemerkt = JSON.parse(window.localStorage.getItem('hochciv.fg')).geschafft.join();
  if (gemerkt !== 'militaer,wirtschaft,wissenschaft') throw new Error('gemerkt: ' + gemerkt);
  console.log('       Wirtschaft, Forschung: ' + S.over.how + ' in Runde ' + S.round + ' · gemerkt: ' + gemerkt);
});
step('v92: Erstes Spiel – fortsetzen, Englisch, beenden (England spielt als KI weiter)', () => {
  G('closeModal')();
  $('m-first').onclick();
  fgSeiteWahl('militaer');
  fgSpieleBis('belagert');
  G('saveGame')();
  G('show')('screen-menu');
  G('endTutorialPanel')();
  $('m-continue').hidden = false;
  $('m-continue').onclick();
  if (fgId() !== 'belagert' || $('tut-panel').hidden || !G('ui').fg) throw new Error('nicht fortgesetzt: ' + (G('S').fg && fgId()));
  G('switchLang')('en');
  const en = $('tut-title').textContent + ' · ' + $('tut-panel').querySelector('.tut-sub').textContent + ' · ' + panelText().slice(0, 60);
  if (!/Under siege!/.test(en) || !/Military victory · round 3/i.test(en) || G('missingStrings')().length) throw new Error('englisch: ' + en + ' ' + G('missingStrings')().join(' | '));
  G('switchLang')('de');
  $('tut-quit').onclick();
  $('fg-aus').onclick();
  const S = G('S');
  if (S.fg || G('ui').fg || !$('tut-panel').hidden) throw new Error('nicht beendet');
  const r = S.round;
  // jetzt ohne Schienen: Zugende geht, England zieht als KI
  zugEnde();
  if (G('ui').botLock) $('bot-next').onclick();
  if (G('S').round !== r + 1) throw new Error('Zug ging nicht weiter: Runde ' + G('S').round);
  console.log('       ' + en + ' · beendet, Runde ' + G('S').round + ' ohne Führung');
});
step('v93: Spielstand von v92 ohne Weg – das Panel fragt zuerst, dann geht es weiter', () => {
  G('closeModal')();
  $('m-first').onclick();
  fgSeiteWahl('wirtschaft');
  fgSpieleBis('w_theologie');
  const S = G('S');
  S.fg.pfad = null; S.fg.schritt = 'wahl'; S.fg.v = 1; S.fg.wahl = '{}';    // so sah es in v92 vor der Wahl aus
  G('saveGame')();
  G('show')('screen-menu');
  G('endTutorialPanel')();
  $('m-continue').hidden = false;
  $('m-continue').onclick();
  const knoepfe = [...$('tut-body').querySelectorAll('[data-pfad]')].map(b => b.dataset.pfad).join();
  if (knoepfe !== 'militaer,wirtschaft,wissenschaft' || !/Wähle deinen Weg/.test(panelText())) throw new Error('keine Wahl im Panel: ' + panelText());
  zugEnde();
  if (!/Wähle deinen Weg/.test($('toast').textContent) || G('S').round !== 5) throw new Error('Zugende ohne Weg: ' + $('toast').textContent);
  $('tut-body').querySelector('[data-pfad="wirtschaft"]').onclick();
  if (G('S').fg.pfad !== 'wirtschaft' || fgId() !== 'w_theologie' || 'wahl' in G('S').fg) throw new Error('nach der Wahl: ' + fgId());
  console.log('       ' + $('tut-title').textContent + ' · ' + panelText().slice(0, 70));
  G('closeModal')();
});

/* ======================================================= v94 (v95: je Aktion eine Szene, Tempo)
   Züge von KI und Bots nachspielen statt des Blatts mit „Weiter". Oben laufen alle älteren
   Schritte mit Animationen „Keine" (wie bis v93); hier ist die Einstellung an (ab Werk
   „Langsam"). ANIM_MS 0: alles läuft sofort durch. ANIM_MS groß: der Zeitgeber kommt während
   eines Schritts nie – die Szenen schaltet animNext weiter, so wie er es täte. */
const mitAnimation = (ms, fn, stufe = 'langsam') => {
  const vorher = [G('prefs').anim, G('ANIM_MS')];
  G('prefs').anim = stufe; SET('ANIM_MS', ms);
  try { return fn(); } finally {
    if (G('ui').anim) { SET('ANIM_MS', 0); G('endAnim')(); }
    G('prefs').anim = vorher[0]; SET('ANIM_MS', vorher[1]);
  }
};
const goldFelder = () => $('map').querySelectorAll('polygon[fill="rgba(255,214,102,.30)"]').length;
const werIst = pi => { const p = G('S').players[pi]; return G('civOf')(p).n + (p.kind === 'ki' ? ' (KI)' : p.kind === 'bot' ? ' (Bot)' : ''); };
step('v95/v102: Animationen im Spielmenü – Langsam (ab Werk) / Schnell / Keine, gemerkt, v94-Häkchen übernommen, englisch', () => {
  const vorher = window.localStorage.getItem('hochciv.prefs'), jetzt = G('prefs').anim;
  try {
    window.localStorage.removeItem('hochciv.prefs');
    G('loadPrefs')();
    if (G('prefs').anim !== 'langsam') throw new Error('ab Werk: ' + G('prefs').anim);
    G('show')('screen-game'); $('g-menu').onclick();
    const knoepfe = () => [...$('mm-anim').querySelectorAll('[data-anim]')];
    if (knoepfe().map(b => b.dataset.anim + '=' + b.textContent.trim()).join() !== 'langsam=Langsam,schnell=Schnell,aus=Keine')
      throw new Error('Einträge: ' + knoepfe().map(b => b.textContent).join());
    if (knoepfe().find(b => b.classList.contains('on')).dataset.anim !== 'langsam') throw new Error('ab Werk nicht „Langsam" markiert');
    for (const stufe of ['schnell', 'aus', 'langsam']) {
      knoepfe().find(b => b.dataset.anim === stufe).onclick();
      if (knoepfe().filter(b => b.classList.contains('on')).map(b => b.dataset.anim).join() !== stufe) throw new Error(stufe + ' nicht markiert');
      G('prefs').anim = 'x'; G('loadPrefs')();
      if (G('prefs').anim !== stufe) throw new Error(stufe + ' nicht gemerkt: ' + G('prefs').anim);
    }
    // gespeichert von v94 mit Häkchen „Keine Animationen" – bzw. ohne
    window.localStorage.setItem('hochciv.prefs', JSON.stringify({ listPrice: false, noAnim: true }));
    G('loadPrefs')();
    const alt = G('prefs').anim;
    window.localStorage.setItem('hochciv.prefs', JSON.stringify({ listPrice: true, noAnim: false }));
    G('loadPrefs')();
    if (alt !== 'aus' || G('prefs').anim !== 'langsam') throw new Error('v94 übernommen: ' + alt + ' / ' + G('prefs').anim);
    G('closeModal')();
    G('clearMissing')();
    G('switchLang')('en');
    $('g-menu').onclick();
    const zeile = window.document.querySelector('.mm-row span').textContent.trim();
    const eintraege = knoepfe().map(b => b.textContent.trim()).join('/');
    G('closeModal')();
    G('switchLang')('de');
    if (zeile !== 'Animations' || eintraege !== 'Slow/Fast/None') throw new Error('englisch: ' + zeile + ' | ' + eintraege);
    console.log('       ' + zeile + ': ' + eintraege);
  } finally {
    if (vorher == null) window.localStorage.removeItem('hochciv.prefs'); else window.localStorage.setItem('hochciv.prefs', vorher);
    G('prefs').anim = jetzt;
    G('closeModal')();
    G('show')('screen-game');
  }
});
step('v94: nach dem Zugende laufen alle Bots durch, bis du wieder dran bist – kein Blatt, alles im Protokoll', () => {
  mitAnimation(0, () => {
    const S = griechenSpiel('basis'), pi = S.cur, r0 = S.round, seq = S.logSeq;
    $('sheet-body').innerHTML = '';                                     // das Blatt behält sonst den Inhalt des letzten
    zugEnde();
    if (S.cur === pi && S.round === r0) zugEnde();          // eine Warnung bestätigen
    if (G('ui').botLock || $('sheet').classList.contains('open') || $('bot-next')) throw new Error('ein Blatt steht');
    if (S.cur !== pi || S.round !== r0 + 1) throw new Error(`nicht wieder dran: Runde ${S.round}, am Zug ${S.cur}`);
    if (G('ui').anim || window.document.body.classList.contains('blocked')) throw new Error('noch gesperrt');
    // v102: kein Hinweis „… ist am Zug" – die Kopfzeile sagt es; der Satz der Szenen ist weg
    const tt = $('toast');
    if (tt.classList.contains('show') && (tt.classList.contains('anim') || /ist am Zug/.test(tt.textContent))) throw new Error('Meldung: ' + tt.textContent);
    if (!/^Griechenland/.test($('hud-name').textContent)) throw new Error('Kopfzeile: ' + $('hud-name').textContent);
    // Im Protokoll: jeder Bot mit seiner Überschrift und seinen Aktionen
    const neu = G('logSince')(S, seq);
    const bots = S.players.map((p, i) => i).filter(i => i !== pi);
    G('logModal')();
    const prot = $('ov-body').textContent;
    G('closeModal')();
    for (const bi of bots) {
      const kopf = neu.findIndex(l => l.c === 'head' && l.m.includes(werIst(bi)));
      if (kopf < 0 || !prot.includes(neu[kopf].m)) throw new Error('keine Überschrift für ' + werIst(bi));
      const akt = neu.slice(kopf + 1).filter(l => l.c === 'act');
      if (!akt.length || !prot.includes(akt[0].m)) throw new Error('keine Aktion von ' + werIst(bi) + ' im Protokoll');
    }
    console.log(`       3 Bots in einem Rutsch · Runde ${S.round}, Griechenland am Zug · ${neu.filter(l => l.c === 'act').length} Aktionen im Protokoll`);
  });
});
step('v94: zwei Menschen am Tisch – die Bots dazwischen laufen durch, dann ist der andere Mensch dran', () => {
  mitAnimation(0, () => {
    $('m-new').onclick();
    G('setupSetMode')('vier');
    $('setup-map').value = '0'; $('setup-map').onchange();
    // Platz 2 ist ein Bot wie in einem Spielstand von früher (im Aufbau KI, beim Start zum Bot)
    ['human', 'ki', 'human', 'ki'].forEach((k, i) => $('setup-list').children[i].querySelector(`[data-kind="${k}"]`).onclick());
    mitBots(() => $('setup-go').onclick(), 'prinz', [1]);
    const S = G('S'), arten = () => S.players.map(p => p.kind);
    const mensch = S.players.map((p, i) => i).filter(i => S.players[i].kind === 'human');
    const zugEnde = () => { const wer = S.cur; $('a-end').onclick(); if (S.cur === wer) $('a-end').onclick(); };
    const folge = [];
    for (let n = 0; n < 4; n++) {
      if (G('P')(S).kind !== 'human') throw new Error('kein Mensch am Zug: ' + arten()[S.cur]);
      folge.push(S.cur + '@' + S.round);
      zugEnde();
      if (G('ui').botLock || G('ui').anim) throw new Error('angehalten');
    }
    if (mensch.length !== 2 || new Set(folge.map(f => f.split('@')[0])).size !== 2) throw new Error('Folge: ' + folge.join(' '));
    console.log('       Aufstellung ' + arten().join('/') + ' · Menschen am Zug: ' + folge.join(' → '));
  });
});
step('v94: Szene für Szene – Karte, Satz unten, Sperre; ein Tipp überspringt den Rest des Zugs', () => {
  mitAnimation(100000, () => {
    const S = griechenSpiel('basis'), pi = S.cur;
    const cap = G('capitalOf')(S, pi);
    zugEnde();
    if (!G('ui').anim && S.cur === pi) zugEnde();
    const a = G('ui').anim;
    if (!a) throw new Error('kein Nachspiel');
    const bi = S.cur, t = $('toast');
    if (bi === pi || a.szenen.some(s => s.pi !== bi)) throw new Error('falscher Zug');
    if (G('ui').botLock || $('sheet').classList.contains('open')) throw new Error('ein Blatt steht');
    if (!window.document.body.classList.contains('blocked')) throw new Error('Leiste nicht gesperrt');
    const arten = [];
    for (let i = 0; i < a.szenen.length; i++) {
      const s = a.szenen[i];
      if (G('ui').anim !== a || a.i !== i) throw new Error('Szene ' + i + ' nicht an der Reihe');
      arten.push(s.art);
      // der Satz: was geschieht, darunter „Tippen …" und die wievielte
      const satz = G('animText')(s, werIst(bi));
      if (!t.classList.contains('show') || !t.classList.contains('unten') || !t.classList.contains('anim')) throw new Error('kein Satz unten');
      if (t.querySelector('b').textContent !== satz || !t.querySelector('small').textContent.endsWith(`${i + 1}/${a.szenen.length}`))
        throw new Error('Satz: ' + t.textContent);
      if (!/Tippen auf die Karte überspringt/.test(t.textContent)) throw new Error('kein Hinweis aufs Überspringen');
      // die Karte: der Stand nach der Szene, das Neue golden, Ringe und Marken
      if (goldFelder() !== s.felder.length) throw new Error(`${s.art}: ${goldFelder()} goldene Felder statt ${s.felder.length}`);
      if ($('map').querySelectorAll('.anim-ring').length !== s.ringe.length) throw new Error(s.art + ': Ringe');
      const marken = [...$('map').querySelectorAll('.anim-marke')].map(m => m.textContent).join();
      if (marken !== s.marken.map(m => m.text).join()) throw new Error(s.art + ': Marken ' + marken);
      const gleiten = new Set(s.zuege.map(z => z.id));
      for (const ar of s.bild.armies) {
        if (gleiten.has(ar.id) === armeeGezeichnet(ar.r, ar.c, ar.owner)) throw new Error(s.art + ': Armee ' + ar.id + ' falsch gezeichnet');
      }
      // Zugende geht nicht, das Protokoll (Leiste) ist gesperrt
      zugEnde();
      if (G('ui').anim !== a) throw new Error('„Zug beenden" hat eingegriffen');
      G('animNext')();
    }
    if (G('ui').anim === a) throw new Error('nach der letzten Szene nicht zu Ende');
    if (!arten.length || arten.includes('sonst') && arten.length === 1) throw new Error('Szenen: ' + arten.join());
    // jetzt der nächste Bot – ein Tipp auf die Karte überspringt jeweils den Rest seines Zugs,
    // auch einer auf den Rand neben den Feldern (der erste hier)
    let n = 0, guard = 0;
    while (G('ui').anim && guard++ < 6) {
      const b = G('ui').anim, wer = S.cur;
      if (wer === bi) throw new Error('derselbe Bot zweimal');
      if (n === 0) $('map').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      else G('tapHex')(cap.r, cap.c);
      if (G('ui').anim === b || S.cur === wer && G('ui').anim) throw new Error('Tipp hat nicht übersprungen');
      if ($('sheet').classList.contains('open')) throw new Error('Tipp hat das Stadtblatt geöffnet');
      n++;
    }
    if (!n) throw new Error('kein weiterer Bot zum Überspringen');
    if (S.cur !== pi || G('ui').anim || G('ui').botLock) throw new Error('nicht wieder dran');
    if (window.document.body.classList.contains('blocked')) throw new Error('Leiste bleibt gesperrt');
    if (t.classList.contains('show') && t.classList.contains('anim')) throw new Error('der Satz bleibt stehen: ' + t.textContent);
    if (!/^Griechenland/.test($('hud-name').textContent)) throw new Error('Kopfzeile: ' + $('hud-name').textContent);
    console.log(`       ${werIst(bi)}: ${arten.join(' → ')} · danach ${n} Bots per Tipp übersprungen · wieder dran`);
  });
});
step('v94: eine Szene auf der Karte – die Armee gleitet, die Spur bleibt, +1 an der Stadt, ohne Bewegung gleich das Ende', () => {
  mitAnimation(100000, () => {
    const S = griechenSpiel('basis');
    const bi = S.players.findIndex(p => p.kind === 'bot'), cap = G('capitalOf')(S, bi);
    const frei = (r, c) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c);
    const [fr, fc] = G('neighbors')(cap.r, cap.c).find(([r, c]) => frei(r, c));
    S.armies.push({ id: 977, owner: bi, r: cap.r, c: cap.c, mp: 2, born: 0 });
    const A = G('animSnap')(S);
    const ar = S.armies.find(x => x.id === 977); ar.r = fr; ar.c = fc;
    const B = G('animSnap')(S);
    cap.pop += 1;
    const C = G('animSnap')(S);
    S.armies.push({ id: 978, owner: bi, r: cap.r, c: cap.c, mp: 2, born: S.round });   // zuletzt: eine neue Armee
    const D = G('animSnap')(S);
    const szenen = G('animSzenen')({ vor: A, bilder: [{ m: 'zieht', snap: B }, { m: 'wächst', snap: C }, { m: 'baut', snap: D }] }, bi);
    if (szenen.map(s => s.art).join() !== 'zug,wachsen,armee') throw new Error('Szenen: ' + szenen.map(s => s.art).join());
    let fertig = null;
    G('playAnim')(szenen, g => { fertig = g; });
    // Bild 1: die Armee gleitet von der Hauptstadt aufs Nachbarfeld
    const HEX = G('HEX'), [x0, y0] = G('hexCenter')(cap.r, cap.c, HEX), [x1, y1] = G('hexCenter')(fr, fc, HEX);
    const g = $('map').querySelectorAll('.anim-armee');
    const tr = g.length === 1 && g[0].querySelector('animateTransform');
    if (!tr || tr.getAttribute('from') !== `${x0} ${y0}` || tr.getAttribute('to') !== `${x1} ${y1}` ||
      g[0].getAttribute('transform') !== `translate(${x1},${y1})` || tr.getAttribute('fill') !== 'freeze') throw new Error('kein Gleiten');
    if (armeeGezeichnet(fr, fc, bi) || armeeGezeichnet(cap.r, cap.c, bi)) throw new Error('die Armee steht zusätzlich still');
    const spur = $('map').querySelectorAll('.anim-spur');
    if (spur.length !== 1 || +spur[0].getAttribute('x1') !== x0 || +spur[0].getAttribute('x2') !== x1) throw new Error('keine Spur');
    if (spur[0].getAttribute('stroke') !== G('civOf')(S.players[bi]).color) throw new Error('Spur nicht in der Farbe des Reichs');
    if (goldFelder() !== 1 || !/zieht eine Armee/.test($('toast').textContent) || !/1\/3$/.test($('toast').textContent)) throw new Error('Bild 1: ' + $('toast').textContent);
    // gezeichnet ist der Stand nach der Szene – nicht schon das Ende des Zugs
    const stadtZahl = () => [...$('map').querySelectorAll('text')].filter(t => t.textContent === String(cap.pop)).length;
    const neuZahl = stadtZahl();
    if (G('ui').anim.szenen[0].bild.cities.find(c => c.id === cap.id).pop !== cap.pop - 1) throw new Error('Stand vor dem Wachsen');
    // Bild 2: die Hauptstadt wächst, die Armee steht jetzt
    G('animNext')();
    const marke = $('map').querySelectorAll('.anim-marke');
    if (marke.length !== 1 || marke[0].textContent !== '+1' || $('map').querySelector('.anim-armee')) throw new Error('Bild 2: Marke');
    if (!armeeGezeichnet(fr, fc, bi) || !/lässt eine Stadt wachsen/.test($('toast').textContent)) throw new Error('Bild 2: ' + $('toast').textContent);
    if (armeeGezeichnet(cap.r, cap.c, bi)) throw new Error('die Armee aus Bild 3 steht schon da');
    if (stadtZahl() <= neuZahl) throw new Error('Bild 1 zeigte die Stadt schon gewachsen');
    // Bild 3: die neue Armee in der Hauptstadt, mit Ring
    G('animNext')();
    if (!armeeGezeichnet(cap.r, cap.c, bi) || $('map').querySelectorAll('.anim-ring').length !== 1 || !/baut eine Armee/.test($('toast').textContent)) throw new Error('Bild 3: ' + $('toast').textContent);
    // Wer reduzierte Bewegung eingestellt hat, sieht gleich das Ende – ohne <animate>
    G('animNext')(); G('animNext')();                             // (zu Ende – zweimal schadet nicht)
    if (fertig !== true || G('ui').anim) throw new Error('nicht zu Ende');
    const mm = window.matchMedia;
    window.matchMedia = q => ({ matches: /reduce/.test(q) });
    try {
      G('playAnim')(szenen, () => { });
      if ($('map').querySelector('animateTransform, animate') || $('map').querySelectorAll('.anim-armee').length !== 1) throw new Error('reduzierte Bewegung: es bewegt sich');
      G('animNext')();
      if ($('map').querySelector('animate') || !$('map').querySelector('.anim-marke')) throw new Error('reduzierte Bewegung, Bild 2');
      G('animNext')();
      if ($('map').querySelector('animate') || !$('map').querySelector('.anim-ring')) throw new Error('reduzierte Bewegung, Bild 3');
      G('endAnim')();
    } finally { window.matchMedia = mm; }
    // Takt (v95): Langsam 1,5 × ANIM_MS je Szene, immer; Schnell wie v94 – ANIM_MS, ab 8 Szenen
    // kürzer, höchstens bis 60 %; gezogene Armeen je das 1,4-Fache. Der Zeitgeber wird dafür
    // nur mitgeschrieben – die Szenen schaltet animNext.
    const echterZeitgeber = window.setTimeout, takte = {};
    const M = G('ANIM_MS'), lang = Array.from({ length: 14 }, () => szenen[1]);
    window.setTimeout = (fn, ms) => { if (fn === G('animNext')) takte[G('prefs').anim + G('ui').anim.szenen.length].push(ms); return 0; };
    try {
      for (const stufe of ['langsam', 'schnell']) for (const liste of [szenen, lang]) {
        G('prefs').anim = stufe; takte[stufe + liste.length] = [];
        G('playAnim')(liste, () => { });
        G('animNext')(); G('animNext')();
        G('endAnim')();
      }
    } finally { window.setTimeout = echterZeitgeber; G('prefs').anim = 'langsam'; }
    const soll = { langsam3: [2.1, 1.5, 1.5], langsam14: [1.5, 1.5, 1.5], schnell3: [1.4, 1, 1], schnell14: [0.6, 0.6, 0.6] };
    for (const k in soll) if (takte[k].join() !== soll[k].map(f => Math.round(M * f)).join()) throw new Error('Takt ' + k + ': ' + takte[k].join());
    // Englisch
    G('clearMissing')();
    G('switchLang')('en');
    G('playAnim')(szenen, () => { });
    const en = $('toast').textContent;
    G('endAnim')();
    G('switchLang')('de');
    if (!/moves an army/.test(en) || !/Tap the map to skip · 1\/3/.test(en) || G('missingStrings')().length) throw new Error('englisch: ' + en + ' ' + G('missingStrings')().join(' | '));
    console.log('       Bild 1: Armee gleitet ' + `${cap.r}/${cap.c} → ${fr}/${fc}` + ', Spur · Bild 2: +1 · Bild 3: Ring · ohne Bewegung: gleich das Ende · „' + en + '"');
  });
});
step('v94: der Kampf eines Bots kommt nach seinen Szenen, dann geht es gleich weiter', () => {
  mitAnimation(100000, () => {
    const S = griechenSpiel('basis'), pi = S.cur;
    const cap = G('capitalOf')(S, pi);
    const bi = S.players.findIndex(p => p.kind === 'bot');
    const spot = G('neighbors')(cap.r, cap.c).find(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
    S.armies.push({ id: 991, owner: bi, r: spot[0], c: spot[1], mp: 0, born: 0 });
    // sein Zug: nur die Hauptstadt wachsen lassen (eine Szene), dann greift die Armee an
    const echt = G('botTurn');
    SET('botTurn', (S2, i) => { if (i === bi) G('growCity')(S2, i, G('capitalOf')(S2, i), 'paid'); });
    SET('COMBAT_MS', 1000);
    try {
      zugEnde();
      if (!G('ui').anim && S.cur === pi) zugEnde();
      const a = G('ui').anim;
      if (!a || S.cur !== bi || a.szenen.map(s => s.art).join() !== 'wachsen') throw new Error('erst die Szene: ' + (a && a.szenen.map(s => s.art).join()));
      if (G('ui').combat) throw new Error('Kampf schon während der Szene');
      G('animNext')();
      const k = G('ui').combat;
      if (G('ui').anim || !k || k.kaempfe[0].pi !== bi || k.kaempfe[0].art !== 'stadt') throw new Error('dann der Kampf');
      const t = $('toast');
      if (t.classList.contains('show') && /wachsen/.test(t.textContent)) throw new Error('der Satz der Szene steht über dem Kampf: ' + t.textContent);
      if (!window.document.body.classList.contains('blocked')) throw new Error('Leiste im Kampf nicht gesperrt');
      SET('COMBAT_MS', 0);
      G('combatNext')();
      if (G('ui').combat || G('ui').anim || G('ui').botLock || $('sheet').classList.contains('open')) throw new Error('danach hängt es');
      if (S.cur !== pi) throw new Error('nicht wieder dran: ' + S.cur);
    } finally { SET('botTurn', echt); SET('COMBAT_MS', 0); }
    console.log('       ' + werIst(bi) + ': Szene „wachsen" → Kampf an der Hauptstadt → die übrigen Bots → wieder dran');
  });
});
step('v94: neu geladen mitten im Nachspiel – der Bot zieht nicht noch einmal, es geht beim nächsten weiter', () => {
  mitAnimation(100000, () => {
    const S0 = griechenSpiel('basis'), pi = S0.cur;
    zugEnde();
    if (!G('ui').anim && S0.cur === pi) zugEnde();
    const alt = G('ui').anim;
    if (!alt) throw new Error('kein Nachspiel');
    const bi = S0.cur, runde = S0.round;
    // wie ein Neustart der App: der gespeicherte Stand, alles andere frisch (runBots käme nach 400 ms)
    G('show')('screen-menu');
    $('m-continue').hidden = false;
    $('m-continue').onclick();
    if (G('ui').anim || window.document.body.classList.contains('blocked') || $('toast').classList.contains('anim')) throw new Error('vom alten Nachspiel blieb etwas stehen');
    const S = G('S');
    if (S === S0 || S.cur !== bi || !S.autoPlayed) throw new Error('nicht der gespeicherte Stand');
    G('runBots')();
    const kopf = S.log.filter(l => l.c === 'head' && l.m.includes(werIst(bi)) && l.m.includes(G('T')('Runde %s', runde)));
    if (kopf.length !== 1) throw new Error(werIst(bi) + ' zog ' + kopf.length + '×');
    const a = G('ui').anim;
    if (S.cur === bi || (a && a.szenen.some(s => s.pi !== S.cur))) throw new Error('nicht beim nächsten weiter');
    let guard = 0;
    while (G('ui').anim && guard++ < 6) G('tapHex')(0, 0);
    if (S.cur !== pi || G('ui').anim) throw new Error('nicht wieder dran');
    console.log('       ' + werIst(bi) + ' einmal gezogen · weiter mit dem nächsten · wieder dran');
  });
});
step('v95: Animationen „Keine" über die Einstellungen – das Blatt mit „Weiter" wie bisher; „Schnell" und „Langsam" spielen nach', () => {
  const jetzt = G('prefs').anim;
  try {
    const stelle = stufe => {
      G('setAnim')(stufe);
      G('show')('screen-game');
    };
    SET('ANIM_MS', 900);
    const S = griechenSpiel('basis'), pi = S.cur;
    stelle('aus');
    zugEnde();
    if (!G('ui').botLock && S.cur === pi) zugEnde();
    if (!G('ui').botLock || !$('bot-next') || G('ui').anim) throw new Error('kein Blatt mit „Weiter"');
    let guard = 0;
    while (G('ui').botLock && guard++ < 10) $('bot-next').onclick();
    if (S.cur !== pi) throw new Error('nach „Weiter" nicht wieder dran');
    const weiter = guard;
    // Schnell und Langsam: der erste Bot spielt nach (Szene 1), ein Tipp je Bot führt zurück
    const nachgespielt = [];
    for (const stufe of ['schnell', 'langsam']) {
      stelle(stufe);
      const r = S.round;
      zugEnde();
      if (!G('ui').anim && S.cur === pi && S.round === r) zugEnde();
      if (G('ui').botLock || !G('ui').anim) throw new Error(stufe + ': kein Nachspiel');
      nachgespielt.push(stufe + ' ' + G('ui').anim.szenen[0].tempo);
      guard = 0;
      while ((G('ui').anim || G('ui').combat) && guard++ < 12) G('tapHex')(0, 0);
      // Hat ein Bot in diesen Zügen gewonnen, gibt es kein „wieder dran" mehr – das Nachspiel lief trotzdem
      if (S.over) { nachgespielt[nachgespielt.length - 1] += ' (Partie entschieden)'; break; }
      if (S.cur !== pi || S.round !== r + 1) throw new Error(stufe + ': nicht wieder dran' + ` (cur ${S.cur}/${pi}, Runde ${S.round}/${r + 1}, anim ${!!G('ui').anim}, combat ${!!G('ui').combat}, guard ${guard})`);
    }
    console.log(`       Keine: ${weiter}× „Weiter" · ${nachgespielt.join(' · ')} (Faktor der ersten Szene)`);
  } finally { SET('ANIM_MS', 0); G('prefs').anim = jetzt; G('store')('hochciv.prefs', G('prefs')); }
});
step('v94: Erstes Spiel – Englands Zug auf der Karte, das Panel sagt es, dann Runde 2', () => {
  mitAnimation(100000, () => {
    G('closeModal')();
    $('m-first').onclick();
    fgSeiteWahl('militaer');
    if (fgSpieleBis('zug1') !== 'zug1') throw new Error('nicht bis zum Zugende: ' + fgId());
    if (!/auf der Karte siehst du, was es tut/.test(panelText())) throw new Error('Zugende-Text: ' + panelText());
    const S = G('S');
    zugEnde();
    const a = G('ui').anim;
    if (!a || G('ui').botLock || $('sheet').classList.contains('open')) throw new Error('kein Nachspiel von Englands Zug');
    if (!/England ist am Zug/.test($('tut-title').textContent) || !/Schau auf der Karte zu, was England tut/.test(panelText()) ||
      !/Ein Tipp auf die Karte überspringt/.test(panelText())) throw new Error('Panel: ' + $('tut-title').textContent + ' · ' + panelText());
    const arten = a.szenen.map(s => s.art).join();
    if (arten !== 'gruenden,wachsen') throw new Error('Englands Szenen: ' + arten);
    if (fgId() !== 'zug1') throw new Error('das Panel ist schon weiter: ' + fgId());
    G('animNext')();
    G('tapHex')(0, 0);
    if (G('ui').anim || S.round !== 2 || fgId() !== 'wachsen2') throw new Error('Runde 2: ' + fgId() + ' / ' + S.round);
    console.log('       Englands Zug: ' + arten + ' · danach ' + $('tut-title').textContent);
  });
  // ohne Wartezeit läuft das Erste Spiel mit Animationen bis zum Sieg durch, ohne Blatt
  mitAnimation(0, () => {
    if (fgSpieleBis('ende') !== 'ende' || !G('S').over) throw new Error('kein Ende: ' + fgId());
    if (!/^Militärsieg/.test(G('S').over.how)) throw new Error(G('S').over.how);
    G('closeModal')();
  });
});

/* ======================================================= v96
   Anweisungen des Autors: Eisenbahn +4, gekaufte Felder zählen zur Hauptstadt, Kacheln ohne die
   Hinweise, was die Bürokratie mitverdoppelt (im Regelbogen bleiben sie), laufender Stand in der
   Kopfzeile, solange KI und Bots nachgespielt werden. */
step('v96: Kacheln nennen die Bürokratie nicht – der Regelbogen nennt alles; Straßenknöpfe mit +1/+4; deutsch und englisch', () => {
  frischesSpiel();
  const S = G('S'), pi = S.cur, p = G('P')(S), TB = G('TECH_BY_KEY');
  const pruefen = sprache => {
    bogenMitWissenschaft();
    const kacheln = [...$('ov-body').querySelectorAll('.techgrid .tech')].map(b => [b.querySelector('b').textContent, b.querySelector('.eff').textContent]);
    G('closeModal')();
    const kachel = k => (kacheln.find(([n]) => n === TB[k].n) || [])[1];
    if (kachel('buerokratie') !== TB.buerokratie.e || kachel('kolonialismus') !== TB.kolonialismus.e)
      throw new Error(sprache + ' Kacheln: ' + kachel('buerokratie') + ' | ' + kachel('kolonialismus'));
    if (kacheln.some(([, e]) => /Bürokratie|Bureaucracy/.test(e))) throw new Error(sprache + ': eine Kachel nennt die Bürokratie');
    G('rulesModal')();
    const regel = [...$('ov-body').querySelectorAll('.rule-tech')].map(d => [d.querySelector('b').textContent, d.querySelector('i').textContent]);
    G('closeModal')();
    const zeile = k => (regel.find(([n]) => n === TB[k].n) || [])[1];
    if (zeile('buerokratie') !== TB.buerokratie.voll || zeile('kolonialismus') !== TB.kolonialismus.voll || zeile('mathematik') !== TB.mathematik.e)
      throw new Error(sprache + ' Regelbogen: ' + zeile('buerokratie') + ' | ' + zeile('kolonialismus'));
    return [kachel('buerokratie'), zeile('buerokratie')];
  };
  const de = pruefen('deutsch');
  if (de[0] !== 'Hauptstadt produziert doppelt' || !/Handelsrouten, Ökologie, Gentechnik und beanspruchte Felder/.test(de[1])) throw new Error('deutsch: ' + de.join(' | '));
  // Straßenknöpfe: die Zuschläge der Regel
  p.techs.rad = true; p.techs.eisenbahn = true; p.res.coins = 20;
  const cap = G('capitalOf')(S, pi);
  const feld = G('neighbors')(cap.r, cap.c).find(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && G('roadLevel')(S, r, c) === 0);
  G('tapHex')(feld[0], feld[1]);
  const knoepfe = () => [...$('sheet-body').querySelectorAll('.opt')].filter(b => /bauen/.test(b.dataset.label || '')).map(b => b.querySelector('small').textContent);
  const k = knoepfe();
  if (k.join(' / ') !== 'Bewegung ½ Punkt · Handelsroute +1 / Bewegung 1/10 Punkt · Handelsroute +4') throw new Error('Straßenknöpfe: ' + k.join(' / '));
  G('closeSheet')();
  G('clearMissing')();
  G('switchLang')('en');
  let en, ken;
  try {
    en = pruefen('englisch');
    G('tapHex')(feld[0], feld[1]); ken = knoepfe(); G('closeSheet')();
    if (G('missingStrings')().length) throw new Error('ohne Übersetzung: ' + G('missingStrings')().slice(0, 3).join(' | '));
  } finally { G('switchLang')('de'); }
  if (en[0] !== 'The capital produces double' || !/trade routes, ecology, genetic engineering and claimed tiles/.test(en[1])) throw new Error('englisch: ' + en.join(' | '));
  if (ken.join(' / ') !== 'movement ½ point · trade route +1 / movement 1/10 point · trade route +4') throw new Error('englisch, Straßenknöpfe: ' + ken.join(' / '));
  // zurück auf Deutsch: wieder die deutschen Texte (der Sprachwechsel trägt auch `voll`)
  if (TB.buerokratie.voll !== de[1]) throw new Error('nach dem Zurückschalten: ' + TB.buerokratie.voll);
  console.log(`       Kachel „${de[0]}" · Regelbogen „${de[1]}" · englisch „${en[0]}" · Knöpfe ${k.join(' / ')}`);
});
step('v96: laufender Vorrat in der Kopfzeile – je Szene der Stand danach und ein −x/+x am Kästchen; danach der echte Stand', () => {
  mitAnimation(100000, () => {
    // ein Mensch (beginnt) gegen drei KI auf der Originalkarte, ohne Ereignisse
    $('m-new').onclick();
    G('setupSetMode')('vier');
    $('setup-map').value = '0'; $('setup-map').onchange();
    $('setup-list').children[0].querySelector('[data-kind="human"]').onclick();
    [1, 2, 3].forEach(i => $('setup-list').children[i].querySelector('[data-kind="ki"]').onclick());
    $('setup-start').value = '0'; $('setup-start').onchange();
    const mitEreignis = $('setup-events').checked;
    $('setup-events').checked = false; $('setup-events').onchange();
    $('setup-go').onclick();
    $('setup-events').checked = mitEreignis; $('setup-events').onchange();
    const S = G('S'), pi = S.cur;
    if (S.players[pi].kind !== 'human') throw new Error('der Mensch beginnt nicht');
    zugEnde();
    if (!G('ui').anim && S.cur === pi) zugEnde();
    const a = G('ui').anim;
    if (!a || S.players[S.cur].kind !== 'ki') throw new Error('kein Nachspiel eines KI-Zugs');
    const marken = () => [...$('screen-game').querySelectorAll('.hud-res .res-delta')]
      .map(m => m.dataset.k + ':' + m.textContent + ':' + (m.classList.contains('minus') ? 'rot' : 'gruen') + ':' + m.parentElement.querySelector('b').id);
    const id = { sci: 'hud-sci', food: 'hud-food', coins: 'hud-coins', power: 'hud-power' };
    const zahlen = () => ['hud-sci', 'hud-food', 'hud-coins', 'hud-power'].map(x => $(x).textContent).join('/');
    const bericht = [];
    let mitMarke = 0;
    for (let i = 0; i < a.szenen.length; i++) {
      const s = a.szenen[i], k = G('animKopf')(S, s);
      const soll = [k.nach.sci, k.nach.food + (k.nach.deficit ? ` (−${k.nach.deficit})` : ''), k.nach.coins, k.nach.power].join('/');
      if (zahlen() !== soll) throw new Error(`Szene ${i + 1} (${s.art}): Kopfzeile ${zahlen()} statt ${soll}`);
      const sollM = ['sci', 'food', 'coins', 'power'].filter(x => k.delta[x])
        .map(x => `${x}:${k.delta[x] < 0 ? '−' : '+'}${Math.abs(k.delta[x])}:${k.delta[x] < 0 ? 'rot' : 'gruen'}:${id[x]}`);
      if (marken().join() !== sollM.join()) throw new Error(`Szene ${i + 1} (${s.art}): Marken ${marken().join()} statt ${sollM.join()}`);
      // die Bevölkerung in der Zeile darunter läuft mit
      if ($('hud-popn').textContent !== `${k.pop}/${k.welt}`) throw new Error('Bevölkerung: ' + $('hud-popn').textContent);
      if (sollM.length) mitMarke++;
      bericht.push(s.art + (sollM.length ? ' ' + sollM.map(x => x.split(':').slice(0, 2).join('')).join(' ') : ''));
      // ein Neuzeichnen zwischendurch zeigt weiter den Stand der Szene
      G('redraw')();
      if (zahlen() !== soll) throw new Error('nach redraw: ' + zahlen());
      G('animNext')();
    }
    if (!mitMarke) throw new Error('keine Szene mit Ausgaben');
    // der nächste KI-Zug läuft schon – ein Tipp je Zug, dann ist der Mensch wieder dran
    let guard = 0;
    while ((G('ui').anim || G('ui').combat) && guard++ < 12) G('tapHex')(0, 0);
    if (S.cur !== pi) throw new Error('nicht wieder dran');
    const p = S.players[pi];
    if (marken().length || zahlen() !== [p.res.sci, p.res.food + (p.foodDeficit ? ` (−${p.foodDeficit})` : ''), p.res.coins, G('powerOf')(S, pi)].join('/'))
      throw new Error('danach: ' + marken().join() + ' · ' + zahlen());
    // Überspringen mitten im Zug: danach steht, was jetzt dran ist – die erste Szene der nächsten KI
    // samt ihren Marken, oder (ganz am Ende) wieder der eigene Stand ohne Marken
    const jetzt = () => {
      const c = G('ui').anim;
      if (c) {
        const k = G('animKopf')(S, c.szenen[c.i]);
        return [[k.nach.sci, k.nach.food + (k.nach.deficit ? ` (−${k.nach.deficit})` : ''), k.nach.coins, k.nach.power].join('/'),
          Object.keys(k.delta).length];
      }
      const x = G('P')(S);
      return [[x.res.sci, x.res.food + (x.foodDeficit ? ` (−${x.foodDeficit})` : ''), x.res.coins, G('powerOf')(S, S.cur)].join('/'), 0];
    };
    zugEnde();
    if (!G('ui').anim && S.cur === pi) zugEnde();
    if (!G('ui').anim) throw new Error('kein zweites Nachspiel');
    guard = 0;
    let uebersprungen = 0;
    while (G('ui').anim && guard++ < 12) {
      G('animNext')();                                        // eine Szene weiter, dann überspringen
      if (!G('ui').anim) break;
      G('endAnim')();
      uebersprungen++;
      const [soll, n] = jetzt();
      if (zahlen() !== soll || marken().length !== n) throw new Error(`nach dem Überspringen: ${zahlen()} statt ${soll}, ${marken().length} Marken statt ${n}`);
    }
    while (G('ui').combat && guard++ < 24) G('tapHex')(0, 0);
    if (!uebersprungen || S.cur !== pi || marken().length || zahlen() !== jetzt()[0]) throw new Error('am Ende: ' + zahlen() + ' / ' + marken().join());
    // Reduzierte Bewegung: die Marke steht still; die Dauer folgt dem Takt der Szene
    const mm = window.matchMedia;
    const mitAusgabe = a.szenen.find(s => Object.keys(G('animKopf')(S, s).delta).length);
    G('playAnim')([mitAusgabe], () => { });
    const dauer = $('screen-game').querySelector('.res-delta').style.animationDuration;
    G('endAnim')();
    window.matchMedia = qy => ({ matches: /reduce/.test(qy) });
    try {
      G('playAnim')([mitAusgabe], () => { });
      const still = [...$('screen-game').querySelectorAll('.res-delta')];
      if (!still.length || still.some(m => !m.classList.contains('still') || m.style.animationDuration)) throw new Error('reduzierte Bewegung: ' + still.map(m => m.className).join());
      G('endAnim')();
    } finally { window.matchMedia = mm; }
    if (dauer !== Math.round(G('ANIM_MS') * mitAusgabe.tempo * (mitAusgabe.zuege.length ? 1.4 : 1)) + 'ms') throw new Error('Dauer der Marke: ' + dauer);
    // Was eine Aktion bringt, steht grün mit „+" da: Münzen aus der Sklaverei, gekaufte Macht (gegen Münzen)
    const ki = S.players.findIndex(x => x.kind === 'ki'), kp = S.players[ki];
    const vorG = G('animSnap')(S);
    kp.res.coins += 7; kp.power += 2;
    const nachG = G('animSnap')(S);
    kp.res.coins -= 7; kp.power -= 2;
    const gewinn = G('animSzenen')({ vor: vorG, bilder: [{ m: 'x', snap: nachG }] }, ki);
    G('playAnim')(gewinn, () => { });
    const gm = marken();
    G('endAnim')();
    if (!gm.includes('coins:+7:gruen:hud-coins') || !gm.includes('power:+2:gruen:hud-power')) throw new Error('Gewinn: ' + gm.join());
    console.log(`       ${werIst(a.szenen[0].pi)}: ${bericht.join(' · ')} · danach wieder der eigene Stand`);
  });
});

/* ======================================================= v97 (Anweisung des Autors) */
// Russland als einziger Mensch auf der Originalkarte, mit dieser Fähigkeit, am Zug
const russenSpiel = abil => {
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  const ri = [...$('setup-list').children].findIndex(x => x.dataset.civ === 'russland');
  [0, 1, 2, 3].forEach(i => $('setup-list').children[i].querySelector(i === ri ? '[data-kind="human"]' : '[data-kind="ki"]').onclick());
  const sel = $('setup-list').children[ri].querySelector('[data-abil]');
  sel.value = abil; sel.onchange();
  $('setup-start').value = String(ri); $('setup-start').onchange();
  const mitEreignis = $('setup-events').checked;
  $('setup-events').checked = false; $('setup-events').onchange();
  mitBots(() => $('setup-go').onclick());
  $('setup-events').checked = mitEreignis; $('setup-events').onchange();
  const S = G('S'), p = G('P')(S);
  if (p.civ !== 'russland' || p.ability !== abil || p.kind !== 'human')
    throw new Error(`am Zug: ${p.civ}/${p.ability}/${p.kind} statt Russland/${abil}`);
  S.map.rows = S.map.rows.map(z => z.replace(/[^X]/g, 'G'));     // Nahrungsgrenze weit weg
  G('redraw')();
  return S;
};
step('v97: Siedlertrecks wachsen zum Preis der kleineren Stadt, Fruchtbarkeit zweimal je Runde – am Stadtknopf', () => {
  const knopf = () => $('sheet-body').querySelector('.opt[data-label="Bevölkerungswachstum"]');
  const preis = () => knopf().querySelector('.cost').textContent;
  // Siedlertrecks: die Hauptstadt hat 2 Bevölkerung, wachsen kostet 1 und 1
  let S = russenSpiel('siedler'), p = G('P')(S);
  const cap = G('capitalOf')(S, S.cur);
  p.res = { sci: 0, food: 10, coins: 10 };
  G('tapHex')(cap.r, cap.c);
  const vorher = preis();
  if (cap.pop !== 2 || vorher !== '1🌾 1🪙') throw new Error(`Siedlertrecks: Bevölkerung ${cap.pop}, Knopf ${vorher}`);
  knopf().onclick();
  if (cap.pop !== 3 || p.res.food !== 9 || p.res.coins !== 9) throw new Error(`gewachsen auf ${cap.pop}, Vorrat ${p.res.food}/${p.res.coins}`);
  if (!knopf().disabled) throw new Error('ohne Keramik ein zweites Wachstum');
  G('closeSheet')();
  // Fruchtbarkeit: keine Nahrung, zweimal je Runde – ohne Keramik
  S = russenSpiel('wachstum'); p = G('P')(S);
  const c2 = G('capitalOf')(S, S.cur);
  p.res = { sci: 0, food: 0, coins: 10 };
  G('tapHex')(c2.r, c2.c);
  const erst = preis();
  knopf().onclick();
  const dann = preis();
  if (c2.pop !== 2 || knopf().disabled) throw new Error(`Fruchtbarkeit: nach dem ersten Wachstum ${c2.pop}, zweites ${knopf().disabled ? 'gesperrt' : 'frei'}`);
  knopf().onclick();
  if (c2.pop !== 3 || p.res.coins !== 7 || p.res.food !== 0) throw new Error(`zweimal gewachsen auf ${c2.pop}, Vorrat ${p.res.food}/${p.res.coins}`);
  if (!knopf().disabled || !/schon gewachsen/.test(knopf().textContent)) throw new Error('ein drittes Mal: ' + knopf().textContent);
  G('closeSheet')();
  // Regelbogen englisch: die geänderten Texte, nichts unübersetzt
  G('switchLang')('en');
  try {
    G('clearMissing')();
    G('rulesModal')();
    const txt = $('ov-body').textContent.replace(/\s+/g, ' ');
    G('closeModal')();
    for (const t of ['Techs cost 1/1/2/2/5 less', 'Twice per game, at most once per round: research one researchable technology of any age for free, the Singularity included',
      'Population growth costs no food; one extra growth per city', 'grow at the price of a city one size smaller',
      'Each of your armies grants +1 power', 'Tech costs −2/−3/−4/−5/−10 (by age)'])
      if (!txt.includes(t)) throw new Error('fehlt auf Englisch: ' + t);
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.slice(0, 3).join(' | '));
  } finally { G('switchLang')('de'); }
  console.log(`       Siedlertrecks 2 → 3: ${vorher} · Fruchtbarkeit 1 → 2 → 3: ${erst}, ${dann}, dann gesperrt · Regelbogen englisch`);
});

/* --- v99 (Anweisungen des Autors): experimenteller Plättchenmodus, Welt in Zugfolge und in der
   Legephase, kein Schritt „Spiel beginnen“ mehr, Flüsse und Inseln neu gezeichnet. */
step('v99/v107/v111: Aufbau – keine große Karte, „Zufällig“ als Startspieler, zu viert ist die Plättchenkarte die aus 14 Dreiecken', () => {
  G('show')('screen-menu');
  $('m-new').onclick();
  G('setupSetMode')('vier');
  G('__set')('startWanted', null); G('refreshStart')();
  const karten = [...$('setup-map').options].map(o => o.value);
  if (karten.includes('1') || [...$('setup-map').options].some(o => /Große|Large/.test(o.text)))
    throw new Error('die große Karte steht noch im Menü: ' + karten.join(','));
  if ($('setup-start').value !== 'zufall') throw new Error('Startspieler nicht „Zufällig“: ' + $('setup-start').value);
  // v111: der bis v110 „experimentelle“ Plättchenmodus ist die Plättchenkarte zu viert – kein eigener
  // Eintrag mehr (v107–v110 einer der Liste, bis v106 ein Häkchen)
  if (karten.includes('plaettchen14')) throw new Error('14 Dreiecke noch als eigene Karte: ' + karten.join(','));
  if ($('setup-hex-row')) throw new Error('das Häkchen „Sechseck-Plättchen“ steht noch im Aufbau');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  if ($('setup-count').value !== '4') throw new Error('Plättchenkarte nicht zu viert: ' + $('setup-count').value);
  if (!$('setup-list').querySelector('[data-civpick]')) throw new Error('keine freie Zivilisationswahl auf 14 Dreiecken');
  console.log('       Karten: ' + [...$('setup-map').options].map(o => o.text).join(' · ') + ' · Startspieler Zufällig');
});
step('v107: 14 Dreiecke legen – drei Lagen, Welt in Zugfolge, Bogen mit den Schwellen zu viert (v101), danach gleich das Spiel', () => {
  // Platz 1 Mensch, die übrigen KI; Startspieler bleibt „Zufällig“
  [...$('setup-list').children].forEach((x, i) => x.querySelector(i ? '[data-kind="ki"]' : '[data-kind="human"]').onclick());
  $('setup-go').onclick();
  const st = G('placeState');
  if (!st || st.plan.shapeKey !== 'tri14') throw new Error('kein Plan aus 14 Dreiecken');
  if (st.plan.tiles.length !== 14 || st.queue.length !== 1) throw new Error('nicht 14 Plättchen / ein Mensch');
  if (st.plan.seats.filter(x => x.cell != null).length !== 3) throw new Error('die KI hat nicht schon gelegt');
  if (!/Lage 1 von 3/.test($('pl-note').textContent)) throw new Error('Lagenanzeige: ' + $('pl-note').textContent.slice(0, 80));
  const lagen = new Set();
  for (let i = 0; i < 3; i++) { lagen.add(G('tileMap')(st.plan, { show: [G('placeSeatNow')().slot], seat: G('placeSeatNow')(), o: st.o }).rows.join('')); G('placeRotate')(); }
  if (st.o !== 0) throw new Error('nach drei Drehungen nicht wieder Lage 1');
  if (lagen.size < 2) throw new Error('Drehen ändert das Plättchen nicht');
  // Welt in der Legephase: die Reiche in Zugfolge, der legende Platz hervorgehoben
  $('pl-world').onclick();
  const namen = [...$('ov-body').querySelectorAll('.civ-n')].map(e => e.textContent.trim());
  const { ordered, startIdx } = G('seatingOrder')(st.cfg);
  const soll = ordered.slice(startIdx).concat(ordered.slice(0, startIdx)).map((p, i) => `${i + 1}. ${G('civOf')(p).n}`);
  if (namen.join('|') !== soll.join('|')) throw new Error('Welt in der Legephase: ' + namen.join(', ') + ' statt ' + soll.join(', '));
  if ($('ov-body').querySelectorAll('.civ-row.self').length !== 1) throw new Error('der legende Platz ist nicht hervorgehoben');
  G('closeModal')();
  // v101: der Bogen der Legephase zeigt die Siegschwellen zu viert, obwohl seine Wegwerf-Partie
  // nur ein Reich hat
  $('pl-tech').onclick();
  const bogen4 = $('ov-body').textContent;
  G('closeModal')();
  if (!bogen4.includes('>1/2 der Bevölkerung zum Sieg') || !bogen4.includes('>2/5 der Bevölkerung zum Sieg') || /3\/5 der Bev/.test(bogen4))
    throw new Error('Legephase zu viert: Theologie/UN nicht 1/2 und 2/5');
  // Hauptstadt setzen, Fertig – und schon läuft die Partie
  const rcs = legeHelfer.rcs(), frei = legeHelfer.frei();
  G('plTap')(rcs[frei.indexOf(true)][0], rcs[frei.indexOf(true)][1]);
  G('placeConfirm')();
  const S = G('S');
  if (G('placeState') !== null || !$('screen-game').classList.contains('show')) throw new Error('das Spiel beginnt nicht gleich');
  if (S.map.tiles !== 'tri14' || S.cities.length !== 4) throw new Error('keine Partie auf 14 Dreiecken mit vier Hauptstädten');
  if (S.recipe.mapPick !== 'plaettchen') throw new Error('„Nochmal spielen“ wüsste nichts von der Plättchenkarte');
  // ein Rezept von v107–v110 mit „plaettchen14“ legt wieder die 14 Dreiecke (recipeNow)
  if (G('recipeNow')({ mode: 'vier', mapPick: 'plaettchen14' }).mapPick !== 'plaettchen') throw new Error('altes Rezept nicht übersetzt');
  // dieselbe Reihenfolge im Spiel
  G('worldModal')();
  const imSpiel = [...$('ov-body').querySelectorAll('.civ-n')].map(e => e.textContent.trim().split(' · ')[0]);
  if (imSpiel.join('|') !== soll.join('|')) throw new Error('Welt im Spiel: ' + imSpiel.join(', '));
  G('closeModal')();
  console.log('       ' + S.map.name + ' · Zugfolge ' + imSpiel.join(', '));
});
/* --- v107 (Anweisung des Autors): sind auf der Plättchenkarte alle Reiche ausgelost, wählen sie vor
   dem Legen ihre Fähigkeit samt Zivilisation – rückwärts in der Zugfolge; die Forschung der
   Legephase zeigt, was alle anderen erforschen könnten. */
const aufbauZufall = (arten, start) => {
  G('show')('screen-menu');
  $('m-new').onclick();
  G('setupSetMode')('vier');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  [...$('setup-list').children].forEach(x => { const s = x.querySelector('[data-civpick]'); s.value = 'zufall'; s.onchange(); });
  [...$('setup-list').children].forEach((x, i) => x.querySelector(`[data-kind="${arten[i]}"]`).onclick());
  $('setup-start').value = String(start); $('setup-start').onchange();
  $('setup-go').onclick();
};
step('v107: alle Reiche ausgelost – Fähigkeiten wählen, rückwärts in der Zugfolge, dann legen', () => {
  // Platz 2 beginnt: Zugfolge 2, 3, 4, 1 – gewählt wird 1 (Mensch), 4 (KI), 3 (Mensch), 2 (KI, bekommt die letzte)
  aufbauZufall(['human', 'ki', 'human', 'ki'], 1);
  if (!$('screen-draft').classList.contains('show')) throw new Error('keine Fähigkeitswahl vor dem Legen');
  if (!/Fähigkeiten wählen|Choose abilities/.test($('dr-title').textContent)) throw new Error('Titel: ' + $('dr-title').textContent);
  if (!$('dr-note').hidden || !$('dr-go').hidden) throw new Error('Hinweis oder „Spiel beginnen“ in der Fähigkeitswahl');
  const karten = () => [...$('dr-pool').querySelectorAll('[data-ab]')];
  if (karten().length !== 4 || new Set(karten().map(b => b.dataset.ab)).size !== 4) throw new Error('kein Vorrat aus vier verschiedenen');
  const plaetze = [...$('dr-players').querySelectorAll('.dr-pl')];
  const nummern = plaetze.map(x => x.querySelector('h4').textContent.trim().split('.')[0]);
  if (nummern.join() !== '4,1,2,3') throw new Error('Plätze nicht in der Reihenfolge des Aufbaus mit ihrem Platz in der Zugfolge: ' + nummern.join());
  if (!plaetze[0].classList.contains('now')) throw new Error('Platz 1 (Zugfolge 4) wählt nicht zuerst');
  if (plaetze.some(x => !x.querySelectorAll('p').length)) throw new Error('ein Platz ohne Starttechnologien');
  if ([...$('screen-draft').querySelectorAll('.sub, .hint')].some(x => !x.hidden && x.textContent.trim())) throw new Error('Hilfstexte in der Fähigkeitswahl');
  const erste = karten()[0].dataset.ab;
  karten()[0].click();
  // die KI auf Platz 4 hat sofort gewählt, jetzt Platz 3
  const D = G('placeState').D;
  if (D.picks[0][0] !== erste || D.picks[3].length !== 1) throw new Error('Wahl oder KI-Wahl fehlt: ' + JSON.stringify(D.picks));
  if (karten().length !== 2) throw new Error('Platz 3 hat nicht zwei zur Wahl, sondern ' + karten().length);
  if (!$('dr-players').querySelectorAll('.dr-pl')[2].classList.contains('now')) throw new Error('Platz 3 ist nicht dran');
  const wikinger = G('abilById')(erste).civ === 'wikinger';
  karten()[1].click();
  // der Startspieler (KI) bekommt die letzte, dann wird gelegt
  const st = G('placeState');
  if (!$('screen-place').classList.contains('show') || st.D) throw new Error('nach der Wahl geht es nicht ans Legen');
  const pl = st.cfg.players;
  if (pl.some(p => p.pick || !G('CIV_BY_KEY')[p.civ] || !G('CIV_BY_KEY')[p.civ].abilities.some(a => a.k === p.ability)))
    throw new Error('Plätze ohne gültige Zivilisation und Fähigkeit: ' + pl.map(p => p.civ + ':' + p.ability).join(', '));
  if (G('abilById')(pl[0].civ + ':' + pl[0].ability).id !== erste) throw new Error('Platz 1 hat nicht, was er gewählt hat');
  if (st.plan.seats.some(s => s.civ !== pl[s.idx].civ)) throw new Error('der Plan kennt die gewählten Zivilisationen nicht');
  const doppelt = pl.filter(p => p.roman).length, gleiche = pl.length - new Set(pl.map(p => p.civ)).size;
  if (gleiche && doppelt < gleiche + 1) throw new Error('Doppelgänger ohne Ziffern');
  G('closeModal')();
  // Forschung vor dem Legen: die anderen drei als Marken, keine Hilfszeile (v107)
  $('pl-tech').onclick();
  const marken = [...$('ov-body').querySelectorAll('.owner-mark.can')];
  const farben = new Set(marken.map(m => m.style.borderColor));
  if (!marken.length || farben.size > 3) throw new Error(`Marken anderer Reiche: ${marken.length}, ${farben.size} Farben`);
  if ($('ov-body').querySelector('.owner-mark.self')) throw new Error('eigene Marke im eigenen Bogen');
  if (/Vor dem Legen ausgewürfelt|Rolled before placing/.test($('ov-body').textContent)) throw new Error('Hilfszeile noch da');
  const nav = $('ov-body').querySelector('.tech.avail b') && [...$('ov-body').querySelectorAll('.tech.avail b')].some(b => /Navigation/.test(b.textContent));
  G('closeModal')();
  if (wikinger && !nav) throw new Error('die gewählten Wikinger haben keine Navigation');
  console.log(`       gewählt: ${pl.map(p => G('civOf')(p).n + ' · ' + G('abilInfo')(p).n).join(' | ')} · ${marken.length} Marken`);
});
step('v107: keine Fähigkeitswahl mit festen Reichen oder nur einem, der wählt', () => {
  // Bots stehen im Aufbau der Mehrspieler-Erweiterung nicht zur Wahl – die Regel direkt geprüft
  const z = kind => ({ civ: 'zufall', ability: 'zufall', kind });
  if (G('pickWanted')([z('human'), z('bot'), z('bot'), z('bot')])) throw new Error('ein Mensch gegen Bots wählt');
  // ein Reich fest, die anderen ausgelost – Startspieler Platz 2, der Mensch käme also zum Wählen
  G('show')('screen-menu');
  $('m-new').onclick();
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  ['zufall', 'zufall', 'zufall', 'wikinger'].forEach((k, i) => {
    const el = $('setup-list').children[i].querySelector('[data-civpick]'); el.value = k; el.onchange();
  });
  [...$('setup-list').children].forEach((x, i) => x.querySelector(i ? '[data-kind="ki"]' : '[data-kind="human"]').onclick());
  $('setup-start').value = '1'; $('setup-start').onchange();
  $('setup-go').onclick();
  if (!$('screen-place').classList.contains('show')) throw new Error('nicht alle ausgelost: nicht gleich ans Legen');
  const ps = G('placeState').cfg.players;
  if (ps.some(p => p.pick || p.civ === 'zufall') || ps[3].civ !== 'wikinger') throw new Error('Zufall nicht wie bisher aufgelöst: ' + ps.map(p => p.civ).join(','));
  G('closeModal')();
});
step('v107: „Nochmal spielen“ nach einer Fähigkeitswahl wählt wieder', () => {
  aufbauZufall(['human', 'ki', 'ki', 'ki'], 0);
  // der Startspieler wählt zuletzt – der einzige Mensch hat keine Wahl, also gleich ans Legen
  if (!$('screen-place').classList.contains('show')) throw new Error('ohne Wahl für den Menschen nicht gleich ans Legen');
  const rec = G('placeState').cfg.recipe;
  if (!rec.players.every(p => p.civ === 'zufall')) throw new Error('das Rezept vergisst den Zufall');
  G('closeModal')();
  const kopie = JSON.parse(JSON.stringify(rec));
  kopie.start = '1';
  G('startFromRecipe')(kopie);
  if (!$('screen-draft').classList.contains('show')) throw new Error('„Nochmal spielen“ wählt nicht wieder');
  // Marathon danach: derselbe Bildschirm hat wieder Titel und Hinweis des Drafts
  G('show')('screen-menu');
  marathonAufbau(['human', 'ki', 'ki', 'ki']);
  $('setup-go').onclick();
  if (!/Marathon/.test($('dr-title').textContent) || $('dr-note').hidden) throw new Error('Marathon nach der Fähigkeitswahl: ' + $('dr-title').textContent);
  G('show')('screen-menu');
});
step('v99: Flüsse als Wasserlauf, Inseln mit Wasser rundum', () => {
  // die Originalkarte hat Flüsse und Inseln – gezeichnet in ein eigenes SVG, wie im Editor
  const svg = window.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const karte = G('MAP_ORIGINAL');
  G('drawMap')(svg, karte, {});
  const rows = karte.rows;
  let fluesse = 0, inseln = 0;
  rows.forEach(r => { for (const t of r) { if (t === 'F') fluesse++; if (t === 'I') inseln++; } });
  const laeufe = svg.querySelectorAll('path[stroke="#3576b0"]').length;
  if (laeufe !== fluesse) throw new Error(`${laeufe} Wasserläufe für ${fluesse} Flussfelder`);
  const polys = [...svg.querySelectorAll('polygon[data-r]')];
  const farbe = (t) => polys.filter(p => rows[+p.dataset.r][+p.dataset.c] === t).map(p => p.getAttribute('fill'));
  if (!farbe('I').every(f => f === G('TERRAIN').M.color)) throw new Error('Inselfelder nicht in Meerfarbe');
  if (farbe('F').some(f => f === G('TERRAIN').M.color)) throw new Error('Flussfelder in Meerfarbe');
  const strand = svg.querySelectorAll(`path[fill="${G('TERRAIN').I.color}"]`).length;
  if (strand !== inseln) throw new Error(`${strand} Eilande für ${inseln} Inseln`);
  console.log(`       ${fluesse} Flussfelder mit Wasserlauf, ${inseln} Inseln mit Strand im Wasser`);
});

/* v109 (Anweisungen des Autors): Auswahl klar anders als England, Stadtscheiben mit einem Hauch der
   Reichsfarbe, einmal je Zug nachfragen, wenn noch etwas ginge, und das Einkommen je Reich in der Welt */
const zweiMenschen = () => {
  SET('S', G('newGame')({ seed: 5, players: [{ civ: 'england', kind: 'human' }, { civ: 'russland', kind: 'human' }] }));
  G('startGameScreen')(); G('closeModal')(); G('closeSheet')();
  return G('S');
};
step('v109: Auswahl weiß mit dunklem Rand – in keiner Reichsfarbe; Stadtscheiben in der Farbe ihres Reichs getönt', () => {
  const S = zweiMenschen(), cap = G('capitalOf')(S, S.cur);
  G('ui').sel = [cap.r, cap.c]; G('redraw')();
  const lagen = [...$('map').querySelectorAll('polygon')].slice(-2).map(p => [p.getAttribute('stroke'), +p.getAttribute('stroke-width')]);
  if (JSON.stringify(lagen) !== JSON.stringify([['#2a2721', 6.5], ['#ffffff', 3.5]])) throw new Error('Auswahl: ' + JSON.stringify(lagen));
  const farben = G('CIVS').map(c => c.color.toLowerCase());
  if (lagen.some(([s]) => farben.includes(s.toLowerCase()))) throw new Error('Auswahl in einer Reichsfarbe');
  const fill = G('cityFill');
  if (fill('#8f2f3f') !== '#e4cec3' || fill('#3f6f3f') !== '#d6dac3') throw new Error('Tönung: ' + fill('#8f2f3f') + ' / ' + fill('#3f6f3f'));
  const ist = [...$('map').querySelectorAll('circle[r="15"]')].map(c => c.getAttribute('fill')).sort();
  const soll = S.cities.map(ct => fill(G('civOf')(S.players[ct.owner]).color)).sort();
  if (ist.join() !== soll.join() || new Set(ist).size < 2) throw new Error('Scheiben: ' + ist.join() + ' statt ' + soll.join());
  G('ui').sel = null;
});
step('v109: Welt – je Reich das Einkommen des nächsten Zugs als ∑, gleich der Summe im Technologiebogen', () => {
  const S = G('S');
  G('worldModal')();
  const zahlen = el => [...el.querySelectorAll('.yv')].map(v => +(v.textContent.replace(/[^0-9-]/g, '') || 0));
  const reihen = [...$('ov-body').querySelectorAll('.civ-row')];
  const folge = S.players.map((x, i) => i).filter(i => S.players[i].kind !== 'barbar')
    .sort((a, b) => G('turnPosition')(S, a) - G('turnPosition')(S, b));
  const ist = reihen.map(r => zahlen(r.querySelector('.civ-y')));
  const soll = folge.map(i => G('incomeBreakdown')(S, i).total);
  if (JSON.stringify(ist) !== JSON.stringify(soll)) throw new Error('Welt: ' + JSON.stringify(ist) + ' statt ' + JSON.stringify(soll));
  if (reihen.some(r => /∑/.test(r.querySelector('.civ-n').textContent))) throw new Error('der Name trägt die Summe mit');
  const eigen = ist[folge.indexOf(S.cur)];
  G('closeModal')(); G('techModal')();
  const bogen = zahlen($('ov-body').querySelector('.yrow.sum'));
  G('closeModal')();
  if (JSON.stringify(bogen) !== JSON.stringify(eigen)) throw new Error(`Bogen ${bogen} ≠ Welt ${eigen}`);
  console.log('       ' + ist.map(y => '∑ ' + y.join('/')).join(' · '));
});
step('v109: Zug beenden mit Resten – einmal je Zug ein Fenster; „Zurück" spielt weiter, danach endet der Zug ohne Frage', () => {
  const S = zweiMenschen(), offen = () => $('overlay').classList.contains('show');
  const erster = S.cur;
  S.players[erster].res = { sci: 0, food: 0, coins: 9 };
  $('a-end').onclick();
  if (S.cur !== erster || !offen() || $('ov-title').textContent !== 'Zug beenden?') throw new Error('kein Fenster: ' + $('ov-title').textContent);
  const text = $('ov-body').textContent;
  if (!/🪙 9 verfallen am Zugende – genug für: .*Macht.*Armee bauen/.test(text)) throw new Error('Text: ' + text);
  $('end-back').onclick();
  if (offen() || S.cur !== erster) throw new Error('„Zurück" beendet oder bleibt offen');
  $('a-end').onclick();                                      // einmal je Zug – jetzt ohne Frage
  if (S.cur === erster || offen()) throw new Error('der zweite Tipp beendet nicht');
  // Der Nächste wird wieder gefragt; „Zug beenden" im Fenster beendet und schließt es
  const zweiter = S.cur;
  S.players[zweiter].res = { sci: 0, food: 0, coins: 9 };
  $('a-end').onclick();
  if (S.cur !== zweiter || !$('end-ok') || !offen()) throw new Error('der Nächste wurde nicht gefragt');
  $('end-ok').onclick();
  if (S.cur === zweiter || offen()) throw new Error('„Zug beenden" im Fenster beendet nicht');
  // Nichts übrig, nichts offen: keine Frage
  const dritter = S.cur;
  S.players[dritter].res = { sci: 0, food: 0, coins: 0 };
  if (G('unspent')(S, dritter).frei.length) throw new Error('Voraussetzung: nichts kostenlos offen');
  $('a-end').onclick();
  if (S.cur === dritter || offen()) throw new Error('ohne Reste kam doch eine Frage');
  // Nur Kostenloses (ohne Vorrat): „Noch offen", auf Englisch
  const vierter = S.cur;
  S.players[vierter].res = { sci: 0, food: 0, coins: 0 };
  const echt = G('unspent');
  SET('unspent', () => ({ kaufbar: [], frei: ['wachstum'] }));
  G('switchLang')('en');
  try {
    $('a-end').onclick();
    if ($('ov-title').textContent !== 'End turn?' || !/^Still open: Grow for free\.$/.test($('ov-body').querySelector('p').textContent))
      throw new Error('Englisch: ' + $('ov-title').textContent + ' · ' + $('ov-body').querySelector('p').textContent);
    $('end-back').onclick();
  } finally { SET('unspent', echt); G('switchLang')('de'); }
});

/* --- v111 (Anweisungen des Autors): experimentelle Zivilisationen hinter einem Häkchen, Aztekenreich
   und Ägypten nur mit Weltwundern; China sammelt einmal sofort ein; Venedig gründet nicht. */
const expSpiel = civs => {
  const plan = G('tilePlan')(civs.map(c => c[0]), 31), rnd = G('mapRng')(32);
  plan.seats.forEach(st => G('botPlaceSeat')(plan, st, rnd));
  SET('S', G('newGame')({ seed: 5, map: G('tileMap')(plan), seatOrder: true, startPlayer: 0, wonders: true,
    players: civs.map(([civ, ability]) => ({ civ, kind: 'human', ability })) }));
  G('startGameScreen')(); G('closeModal')(); G('closeSheet')();
  return G('S');
};
step('v111: Häkchen „Experimentelle Zivilisationen“ – nur mit Zivilisationswahl, Aztekenreich und Ägypten nur mit Weltwundern', () => {
  G('show')('screen-menu');
  $('m-new').onclick();
  const row = $('setup-expciv-row'), box = $('setup-expciv'), wo = $('setup-wonders');
  const civs = () => [...$('setup-list').querySelector('[data-civpick]').options].map(o => o.value).filter(v => v !== 'zufall');
  // Mehrspieler-Erweiterung: keine Spielart-Knöpfe – Karte und Zahl der Reiche
  G('setupSetMode')('vier');
  $('setup-map').value = '0'; $('setup-map').onchange();
  if (!row.hidden) throw new Error('auf der festen Karte steht das Häkchen');
  G('setupSetMode')('duell');
  if (!row.hidden) throw new Error('auf der festen Karte zu zweit steht das Häkchen');
  G('setupSetMode')('marathon');
  if (!row.hidden) throw new Error('im Marathon steht das Häkchen');
  G('setupSetMode')('duell');
  $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
  if (row.hidden) throw new Error('im Duell auf der Plättchenkarte fehlt das Häkchen');
  if (box.checked) throw new Error('ab Werk an');
  wo.checked = false; wo.onchange();
  if (civs().join() !== G('CIV_KEYS').join()) throw new Error('ohne Häkchen: ' + civs().join());
  box.checked = true; box.onchange();
  const ohneWunder = civs();
  if (ohneWunder.length !== 10 || ohneWunder.includes('azteken') || ohneWunder.includes('aegypten'))
    throw new Error('mit Häkchen, ohne Weltwunder: ' + ohneWunder.join());
  wo.checked = true; wo.onchange();
  if (civs().length !== 12 || civs().includes('atlantis')) throw new Error('mit Häkchen und Weltwundern: ' + civs().join());
  if (!$('setup-list').querySelector('optgroup')) throw new Error('keine Gruppe „Experimentell“');
  // Aztekenreich gewählt, dann Weltwunder aus: der Platz fällt auf die Vorauswahl zurück
  let sel = $('setup-list').querySelector('[data-civpick]');
  sel.value = 'azteken'; sel.onchange();
  if ($('setup-list').children[0].dataset.civ !== 'azteken') throw new Error('Aztekenreich nicht gewählt');
  wo.checked = false; wo.onchange();
  if ($('setup-list').children[0].dataset.civ === 'azteken') throw new Error('Aztekenreich bleibt ohne Weltwunder stehen');
  // Rom: eine Zivilisation, zwei Fähigkeiten zur Wahl (dazu der Zufall)
  sel = $('setup-list').querySelector('[data-civpick]');
  sel.value = 'rom'; sel.onchange();
  const abils = [...$('setup-list').children[0].querySelector('[data-abil]').options].map(o => o.value);
  if (abils.join() !== 'basis,viaappia,zufall') throw new Error('Rom: ' + abils.join());
  if (!G('setupRecipe')('plaettchen', 'zufall').expCivs) throw new Error('das Rezept weiß nichts vom Häkchen');
  // ausgelost wird aus dem, was zur Wahl steht
  const gezogen = new Set();
  for (let i = 0; i < 60; i++)
    gezogen.add(G('resolveRandom')([{ civ: 'zufall', kind: 'human', ability: 'zufall' }], true, { exp: true, wo: false })[0].civ);
  if (gezogen.has('azteken') || gezogen.has('aegypten') || ![...gezogen].some(k => G('EXP_CIV_KEYS').includes(k)))
    throw new Error('Auslosung mit Häkchen ohne Weltwunder: ' + [...gezogen].join());
  G('switchLang')('en');
  try { if (!/Experimental civilisations/.test(row.textContent)) throw new Error('Englisch: ' + row.textContent.trim()); }
  finally { G('switchLang')('de'); }
  box.checked = false; box.onchange();
  if ($('setup-list').children[0].dataset.civ === 'rom') throw new Error('Rom bleibt ohne Häkchen stehen');
  // ein Rezept von v111 mit Atlantis (seit v112 entfernt): „Nochmal spielen" lost diesen Platz neu aus
  const alt = G('recipeNow')({ mode: 'duell', mapPick: 'plaettchen', players: [{ civ: 'atlantis', kind: 'ki', ability: 'basis' }, { civ: 'rom', kind: 'human', ability: 'viaappia' }] });
  if (alt.players.map(p => p.civ + ':' + p.ability).join() !== 'zufall:zufall,rom:viaappia') throw new Error('Rezept mit Atlantis: ' + JSON.stringify(alt.players));
  console.log('       zur Wahl: ' + ohneWunder.length + ' ohne, 12 mit Weltwundern · Rom: Legion/Via Appia');
});
step('v111: China – „Einkommen sofort einsammeln“ im Fähigkeitenblatt, einmal je Partie', () => {
  const S = expSpiel([['china', 'basis'], ['russland', 'basis']]);
  if (S.players[S.cur].civ !== 'china') throw new Error('China ist nicht am Zug');
  $('a-abil').onclick();
  const knopf = () => $('sheet').querySelector('[data-label="Einkommen sofort einsammeln"]');
  if (!knopf() || knopf().disabled) throw new Error('kein offener Knopf');
  const p = S.players[S.cur], vor = p.res.coins, inc = G('income')(S, S.cur);
  knopf().onclick();
  if (p.res.coins !== vor + inc.coins) throw new Error('Münzen ' + vor + ' → ' + p.res.coins + ' statt +' + inc.coins);
  if (!knopf() || !knopf().disabled) throw new Error('der Knopf ist danach nicht gesperrt');
  if (!/In Runde 1 eingesammelt/.test(knopf().textContent)) throw new Error('Text: ' + knopf().textContent);
  G('closeSheet')();
});
step('v111: Venedig – Gründen erklärt sich, „Feld beanspruchen“ ohne Kolonialismus', () => {
  const S = expSpiel([['venedig', 'basis'], ['russland', 'basis']]);
  $('a-found').onclick();
  if (G('ui').mode === 'found') throw new Error('Gründungsmodus für Venedig');
  if (!/Venedig gründet keine Städte/.test($('toast').textContent)) throw new Error('Meldung: ' + $('toast').textContent);
  const own = new Set();
  S.players.forEach((_, i) => G('controlledTiles')(S, i).forEach(k => own.add(k)));
  let ziel = null;
  S.map.rows.forEach((row, r) => [...row].forEach((t, c) => {
    if (!ziel && t !== 'X' && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c) && !own.has(r + ',' + c)) ziel = [r, c];
  }));
  G('openTile')(...ziel);
  const b = $('sheet').querySelector('[data-label="Feld beanspruchen"]');
  if (!b || b.disabled) throw new Error('kein offener Knopf „Feld beanspruchen“');
  if (b.querySelectorAll('.pips i.on').length !== G('VENICE_CLAIMS')) throw new Error('nicht drei Punkte');
  b.onclick();
  if (!G('isColony')(S, S.cur, ...ziel)) throw new Error('nicht beansprucht');
  G('closeSheet')();
  // die Regeln nennen die experimentellen in eigenem Abschnitt, Aztekenreich und Ägypten mit Hinweis
  G('rulesModal')();
  const regeln = $('ov-body').textContent;
  G('closeModal')();
  if (!/Experimentelle Zivilisationen — im Aufbau zuschaltbar/.test(regeln) || !/Lagunenrepublik|3× pro Runde ein herrenloses Feld/.test(regeln))
    throw new Error('Regeln ohne die experimentellen');
  if ((regeln.match(/\(nur mit Weltwundern\)/g) || []).length !== 2) throw new Error('Hinweis „nur mit Weltwundern“ nicht zweimal');
  if (!/Immer die Plättchenkarte aus acht Dreiecken/.test(regeln)) throw new Error('Duell: nicht acht Dreiecke');
});

/* ------------------------------------------------------------------ Vereinfachtes Spiel (v113)
   Auf der Seite „Erstes Spiel" unter der Führung abgesetzt; eine freie Partie gegen die KI auf einer
   gespiegelten Zufallskarte, zwei Bäume, ohne Fähigkeiten und Wirtschaftssieg. */
// Bis der Mensch dran ist: Züge der KI über das Blatt mit „Weiter" (Animationen „Keine")
const bisMenschDran = () => {
  for (let n = 0; n < 10 && G('isAuto')(G('P')(G('S'))) && !G('S').over; n++) {
    if (!G('ui').botLock) G('runBots')();
    if (G('ui').botLock) $('bot-next').onclick();
  }
};
step('v113: Erstes Spiel – darunter abgesetzt „Vereinfachtes Spiel“, ohne Unterzeile; startet eine freie Partie', () => {
  G('show')('screen-menu');
  window.localStorage.removeItem('hochciv.einfach');
  $('m-first').onclick();
  const seite = $('ov-body').querySelector('.fg-seite');
  if (!seite) throw new Error('keine Seite vor der Partie');
  const wege = [...seite.querySelectorAll('[data-pfad]')].map(b => b.dataset.pfad);
  if (wege.join() !== 'militaer,wirtschaft,wissenschaft') throw new Error('Wege: ' + wege.join());
  const knopf = seite.querySelector('.fg-einfach [data-einfach]');
  if (!knopf) throw new Error('kein Knopf');
  if (knopf.textContent.trim() !== 'Vereinfachtes Spiel' || knopf.querySelector('small, .fg-ja')) throw new Error('Knopf: ' + knopf.innerHTML);
  const teile = [...seite.children];
  if (knopf.closest('.fg-wahl') || teile.indexOf(knopf.parentElement) !== teile.length - 1 || teile.indexOf(seite.querySelector('.hint')) !== teile.length - 2)
    throw new Error('nicht abgesetzt unter dem Hinweis');
  knopf.onclick();
  const S = G('S');
  if (!S.einfach || S.fg || !$('screen-game').classList.contains('show') || !$('tut-panel').hidden || $('overlay').classList.contains('show'))
    throw new Error('keine freie vereinfachte Partie');
  if (S.players.map(p => p.kind).join() !== 'human,ki' || S.players[1].kiLevel !== 'leicht') throw new Error('Aufstellung: ' + S.players.map(p => p.kind + ':' + p.kiLevel));
  if (S.map.rows.length !== 10 || S.map.rows.some(z => z.length !== 16 || /[^GMB]/.test(z))) throw new Error('Karte');
  bisMenschDran();
  if (G('isAuto')(G('P')(S))) throw new Error('der Mensch kommt nicht dran');
  if ($('hud-popk').style.display !== 'none') throw new Error('der Strich der Siegschwelle steht da');
  console.log('       ' + S.players.map(p => p.civ + ' (' + p.kind + ')').join(' gegen ') + ' · ' + S.map.name);
});
step('v113: vereinfacht – Bogen mit zwei Bäumen, Fähigkeiten, Welt, Nahrung und Regeln ohne Fehlendes', () => {
  G('techModal')();
  const grid = $('ov-body').querySelector('.techgrid');
  const koepfe = [...grid.querySelectorAll('.techcol h4')].map(h => h.textContent);
  if (!grid.classList.contains('zwei') || koepfe.join('|') !== 'Forschung & Produktion|Militär & Spezial') throw new Error('Bäume: ' + koepfe.join('|'));
  const kacheln = [...$('ov-body').querySelectorAll('.tech b')].map(b => b.textContent);
  if (kacheln.length !== 38 || kacheln.some(n => /^(Taktik|Navigation|Rad|Theologie|Keramik|Mathematik)$/.test(n))) throw new Error(kacheln.length + ' Kacheln: ' + kacheln.join(', '));
  G('closeModal')();
  $('a-abil').onclick();
  const blatt = $('sheet-body');
  if (/Bots haben keine Fähigkeit/.test(blatt.textContent) || blatt.querySelector('.abil-card') || !/Alle Städte wachsen/.test(blatt.textContent))
    throw new Error('Fähigkeiten: ' + blatt.textContent.replace(/\s+/g, ' ').slice(0, 120));
  G('closeSheet')();
  $('hud-civ').onclick();
  if ($('ov-body').querySelectorAll('.civ-row').length !== 2 || /Bots haben keine Fähigkeit|ohne Ereignisse/.test($('ov-body').textContent))
    throw new Error('Welt: ' + $('ov-body').textContent.replace(/\s+/g, ' ').slice(0, 160));
  G('closeModal')();
  $('hud-feed').onclick();
  if (/Gentechnik|Massenmedien/.test($('sheet-body').textContent)) throw new Error('Nahrung nennt Gentechnik/Massenmedien');
  G('closeSheet')();
  G('rulesModal')();
  const regeln = $('ov-body').textContent;
  if (!/Forschung & Produktion/.test(regeln) || !/Militär & Spezial/.test(regeln) || !/Startausgleich: Wer als Zweiter zieht, bekommt im ersten Zug 4 Münzen/.test(regeln))
    throw new Error('Regeln ohne die Bäume oder den Startausgleich');
  const fremd = ['Zivilisationen', 'Straße', 'Kontrollzone', 'Weltwunder', 'Wirtschaftssieg', 'Ereignis', 'Wald', 'Fluss', 'Insel', 'Theologie', 'Spielarten']
    .filter(w => regeln.includes(w));
  if (fremd.length) throw new Error('Regeln nennen: ' + fremd.join(', '));
  if ($('ov-body').querySelectorAll('table tr').length !== 5) throw new Error('Geländetabelle nicht drei Felder und Stadt');
  G('closeModal')();
});
step('v113: vereinfacht – Zug beenden, die KI zieht, du bist wieder dran', () => {
  const S = G('S'), runde = S.round;
  zugEnde();
  bisMenschDran();
  if (G('S') !== S || (!S.over && (S.round !== runde + 1 || G('isAuto')(G('P')(S))))) throw new Error('Runde ' + S.round + ', am Zug ' + G('P')(S).kind);
  if (G('UI_ERRORS').length) throw new Error(G('UI_ERRORS').join(' | '));
  // gespeichert wie jede Partie: „Spiel fortsetzen" macht vereinfacht weiter
  G('show')('screen-menu'); G('menuButtons')();
  $('m-continue').onclick();
  const L = G('S');
  if (L === S || !L.einfach || L.round !== S.round || !$('screen-game').classList.contains('show')) throw new Error('fortgesetzt: ' + JSON.stringify([L.einfach, L.round]));
  G('techModal')();
  if (!$('ov-body').querySelector('.techgrid.zwei')) throw new Error('fortgesetzt ohne die zwei Bäume');
  G('closeModal')();
});
step('v113: vereinfacht – Spielende: Tipp passt, „Nochmal spielen“ eine Stufe schwerer auf neuer Karte, Haken auf der Seite', () => {
  const S = G('S'), mensch = S.players.findIndex(p => p.kind === 'human');
  S.over = { winner: mensch, winners: [mensch], how: 'Militärsieg (Test)' };
  S.tip = null;
  G('gameOver')();
  const tipp = $('ov-body').querySelector('.tip').textContent;
  if (/Straßen|Griechenland|England|Russland|Wikinger|Wirtschaftssieg|Keramik|Taktik|Theologie/.test(tipp)) throw new Error('Tipp: ' + tipp);
  const nochmal = $('go-again');
  if (!nochmal || nochmal.textContent.trim() !== 'Nochmal spielen · Mittel') throw new Error('Knopf: ' + (nochmal && nochmal.textContent));
  if (!G('einfachGewonnen')()) throw new Error('der Sieg ist nicht gemerkt');
  const c = $('confetti'); if (c) c.remove();
  nochmal.onclick();
  const N = G('S');
  if (N === S || !N.einfach || N.players.find(p => p.kind === 'ki').kiLevel !== 'mittel') throw new Error('keine neue Partie gegen Mittel');
  if (N.map.rows.join() === S.map.rows.join()) throw new Error('dieselbe Karte');
  G('show')('screen-menu');
  $('m-first').onclick();
  if (!$('ov-body').querySelector('[data-einfach] .fg-ja')) throw new Error('kein Haken am Knopf');
  G('closeModal')();
  console.log('       „' + tipp.replace(/^Tipp/, '').slice(0, 70) + '…"');
});
step('v113: vereinfacht auf Englisch – Seite, Bogen, Regeln, Welt, Blätter und Spielende übersetzt', () => {
  G('switchLang')('en');
  try {
    G('clearMissing')();
    G('show')('screen-menu');
    $('m-first').onclick();
    const knopf = $('ov-body').querySelector('[data-einfach]');
    if (!/^Simplified game/.test(knopf.textContent.trim())) throw new Error('Knopf: ' + knopf.textContent);
    knopf.onclick();
    bisMenschDran();
    G('techModal')();
    const koepfe = [...$('ov-body').querySelectorAll('.techcol h4')].map(h => h.textContent).join('|');
    if (koepfe !== 'Research & Production|Military & Special') throw new Error('Bäume: ' + koepfe);
    G('closeModal')();
    G('rulesModal')(); G('closeModal')();
    $('hud-civ').onclick(); G('closeModal')();
    $('a-abil').onclick(); G('closeSheet')();
    $('hud-feed').onclick(); G('closeSheet')();
    const S = G('S');
    if (!/Random map/.test(S.map.name)) throw new Error('Kartenname: ' + S.map.name);
    S.over = { winner: 1, winners: [1], how: 'Test' };
    G('gameOver')(); G('closeModal')();
    const c = $('confetti'); if (c) c.remove();
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.join(' | '));
  } finally { G('switchLang')('de'); }
});

/* ======================================================= v114
   Anweisungen des Autors: Die Hauptstadt fällt nach drei gewonnenen Belagerungen, auch mit Pausen
   (je Angreifer, verfallen nie) – das steht im Stadtblatt beider Seiten und im Kampfnachspiel. Die
   Wirkung Deutschlands nennt die Siegschwelle der Spielart, auch im Aufbau. */
step('v115: Hauptstadt – doppelte Verteidigung, Belagerung 1/2 wie überall; Regeln deutsch und englisch', () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  const feind = S.cities.find(c => c.owner !== pi && c.cap), eigene = G('capitalOf')(S, pi);
  const text = (r, c) => { G('tapHex')(r, c); const t = $('sheet-body').textContent.replace(/\s+/g, ' '); G('closeSheet')(); return t; };
  S.sieges[pi + '|' + feind.id] = 1;
  S.sieges[feind.owner + '|' + eigene.id] = 1;
  const fremd = text(feind.r, feind.c), mein = text(eigene.r, eigene.c);
  if (!/Belagerung 1\/2/.test(fremd)) throw new Error('fremde Hauptstadt: ' + fremd.slice(0, 160));
  if (/Belagerung/.test(mein)) throw new Error('das eigene Blatt nennt wieder keine Belagerung (v114 zurückgenommen): ' + mein.slice(0, 160));
  const soll = 2 * G('defenseBase')(S, eigene);
  if (!mein.includes(`Verteidigung ${soll}`) || G('defenseValue')(S, eigene) !== soll) throw new Error('Verteidigung der Hauptstadt: ' + mein.slice(0, 160));
  const cap = G('combatCaption')({ art: 'stadt', sieg: true, zug: 1 }, 0, 1);
  if (cap !== 'Stadt 1/1 · Belagerung 1/2') throw new Error('Nachspiel: ' + cap);
  delete S.sieges[pi + '|' + feind.id]; delete S.sieges[feind.owner + '|' + eigene.id];
  G('switchLang')('en');
  try {
    G('clearMissing')();
    G('rulesModal')();
    if (!/defence = population \+ adjacent armies, double in the capital/.test($('ov-body').textContent) || /three turns/.test($('ov-body').textContent))
      throw new Error('englische Regeln: ' + $('ov-body').textContent.slice(0, 200));
    G('closeModal')();
    const fehlt = G('missingStrings')();
    if (fehlt.length) throw new Error('ohne Übersetzung: ' + fehlt.join(' | '));
  } finally { G('switchLang')('de'); }
  G('rulesModal')();
  const regeln = $('ov-body').textContent;
  G('closeModal')();
  if (!/in der Hauptstadt doppelt/.test(regeln) || /drei Zügen/.test(regeln) || !/und 1\/10, wenn beide eine Eisenbahn haben/.test(regeln))
    throw new Error('Regeln: ' + regeln.slice(0, 200));
  console.log(`       fremde Hauptstadt „Belagerung 1/2“ · eigene ohne · Verteidigung ${soll} (doppelt) · Regeln de/en`);
});
step('v115: Stadtnamen auf der Karte, im Stadtblatt und im Protokoll; abschaltbar im Menü', () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  const namen = () => [...$('map').querySelectorAll('text[data-name]')].map(t => t.textContent);
  const alle = S.cities.map(c => G('cityName')(c));
  if (JSON.stringify(namen().sort()) !== JSON.stringify(alle.slice().sort())) throw new Error('Karte: ' + namen().join(', ') + ' statt ' + alle.join(', '));
  if (!namen().includes('Athen')) throw new Error('Griechenlands Hauptstadt heißt nicht Athen: ' + namen().join(', '));
  // Menü: an/aus, sofort sichtbar, gemerkt
  $('g-menu').onclick();
  const knopf = an => $('mm-names').querySelector(`[data-names="${an ? 1 : 0}"]`);
  if (!knopf(true).classList.contains('on')) throw new Error('ab Werk nicht an');
  knopf(false).onclick();
  if (namen().length || G('load')('hochciv.prefs').names !== false) throw new Error('aus: noch Namen oder nicht gemerkt');
  knopf(true).onclick();
  G('closeModal')();
  if (namen().length !== alle.length) throw new Error('wieder an: ' + namen().length);
  // Stadtblatt: der Name ist der Titel
  const cap = G('capitalOf')(S, pi);
  G('tapHex')(cap.r, cap.c);
  const titel = $('sheet-body').querySelector('h3').textContent;
  G('closeSheet')();
  if (titel !== 'Athen') throw new Error('Titel des Stadtblatts: ' + titel);
  // Protokoll: Wachsen nennt die Stadt; englisch die englische Form
  S.players[pi].res = { sci: 0, food: 30, coins: 30 };
  G('growCity')(S, pi, cap, 'paid');
  if (!/Athen wächst auf/.test(S.log[S.log.length - 1].m)) throw new Error('Protokoll: ' + S.log[S.log.length - 1].m);
  G('switchLang')('en');
  try {
    G('redraw')();
    if (!namen().includes('Athens')) throw new Error('englisch: ' + namen().join(', '));
  } finally { G('switchLang')('de'); G('redraw')(); }
  console.log('       ' + alle.join(', ') + ' · Menü an/aus · Blatt „Athen“ · Protokoll „Athen wächst auf …“ · englisch „Athens“');
});
step('v115: belagerte Städte tragen eine Plakette in der Farbe des Angreifers – ohne Schrift', () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  const feind = S.cities.find(c => c.owner !== pi && c.cap);
  const plakette = id => $('map').querySelector(`[data-siege="${id}"]`);
  if (plakette(feind.id)) throw new Error('ohne Belagerung schon eine Plakette');
  S.sieges[pi + '|' + feind.id] = 1;
  G('redraw')();
  const p = plakette(feind.id);
  if (!p) throw new Error('keine Plakette');
  const farbe = p.querySelector('circle').getAttribute('fill');
  if (farbe !== G('civOf')(S.players[pi]).color) throw new Error('Farbe ' + farbe);
  if (p.querySelector('text')) throw new Error('Plakette mit Schrift');
  delete S.sieges[pi + '|' + feind.id];
  G('redraw')();
  if (plakette(feind.id)) throw new Error('Plakette bleibt nach der Belagerung');
  console.log('       Plakette in ' + farbe + ', ohne Text; weg, sobald die Belagerung vorbei ist');
});
step('v115: Analysebrett – unter „Nochmal spielen“, Schritte vor und zurück, Varianten mit festen Würfeln', () => {
  // Duell gegen die KI: ein paar Züge, dann gewinnt Griechenland militärisch (zwei Treffer in Folge)
  // mit Rezept wie aus dem Aufbau – dann gibt es „Nochmal spielen“, und das Brett steht darunter
  const recipe = { mode: 'duell', mapPick: '0', start: '0', events: false, eventMode: 'easy', wonders: false, expCivs: false,
    players: [{ civ: 'griechenland', kind: 'human', ability: 'basis' }, { civ: 'russland', kind: 'ki', kiLevel: 'leicht' }] };
  SET('S', G('newGame')({ players: [{ civ: 'griechenland', kind: 'human', ability: 'basis' }, { civ: 'russland', kind: 'ki', kiLevel: 'leicht' }],
    duel: true, startPlayer: 0, seed: 515, map: G('MAPS')[0], recipe }));
  G('startGameScreen')();
  let S = G('S');
  const ich = S.cur;
  if (S.players[ich].kind !== 'human') throw new Error('kein Mensch am Zug');
  /* Die Hauptstadt der KI fällt: zwei Armeen daneben und viel Macht – gesetzt VOR der ersten Aktion,
     dann gehört es zum Anfangsstand der Aufzeichnung (danach ginge es nur noch über Aktionen, sonst
     käme beim Nachspielen etwas anderes heraus). Dann in jedem Zug forschen, was geht, und Zugende:
     zwei Treffer in Folge, bevor die KI am Ende der zweiten Runde wirtschaftlich gewinnt. */
  const feind = S.cities.find(c => c.owner !== ich && c.cap);
  const frei = G('neighbors')(feind.r, feind.c).filter(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && !G('armyAt')(S, r, c));
  S.armies.push({ id: 990, owner: ich, r: frei[0][0], c: frei[0][1], mp: 0, born: 0 }, { id: 991, owner: ich, r: frei[1][0], c: frei[1][1], mp: 0, born: 0 });
  S.players[ich].power = 99;
  for (let z = 0; z < 2 && !S.over; z++) {
    const t = G('researchable')(S, ich).find(x => G('techCost')(S, ich, x) <= S.players[ich].res.sci);
    if (t) G('doResearch')(S, ich, t.k);
    zugEnde();
    if (G('ui').botLock) $('bot-next').onclick();
    S = G('S');
  }
  if (!S.over || S.over.winner !== ich) throw new Error('kein Sieg: ' + JSON.stringify(S.over));
  if (!S.hist || S.hist.acts.length < 4) throw new Error('nichts aufgezeichnet: ' + (S.hist ? S.hist.acts.length : 'kein hist'));
  const knoepfe = [...$('ov-body').querySelectorAll('button')].map(b => b.id);
  const a = knoepfe.indexOf('go-analyse');
  if (a < 0 || knoepfe.indexOf('go-again') < 0 || knoepfe.indexOf('go-again') > a || knoepfe.indexOf('go-menu') < a)
    throw new Error('Knöpfe: ' + knoepfe.join(', '));
  $('go-analyse').onclick();
  const AN = G('AN');
  if (!AN || !window.document.body.classList.contains('an') || $('an-panel').hidden) throw new Error('Brett nicht offen');
  const zeilen = $('an-liste').querySelectorAll('[data-id]');
  if (zeilen.length < 6) throw new Error('Liste: ' + zeilen.length);
  if ($('an-liste').querySelector('.an-cur').textContent !== S.over.how) throw new Error('nicht am Ende: ' + $('an-liste').querySelector('.an-cur').textContent);
  if (!$('an-vor').disabled || $('an-zurueck').disabled) throw new Error('Knöpfe am Ende');
  // zum Anfang und Schritt für Schritt vor: ein Mensch spielt jeden Platz
  $('an-anfang').onclick();
  if (G('AN').cur !== 0 || G('S').round !== 1) throw new Error('nicht am Anfang');
  $('an-vor').onclick();
  if (G('AN').cur !== 1) throw new Error('Schritt vor');
  $('an-ende').onclick();
  if (G('AN').cur !== AN.endeHaupt || !G('S').over) throw new Error('Ende der Hauptlinie');
  // Variante: am Anfang des zweiten Zugs der KI anders – sie kauft Macht; der Platz der KI ist spielbar
  const kopf = [...$('an-liste').querySelectorAll('.an-kopf')].find(e => e.textContent.includes(G('civOf')(S.players[1 - ich]).n));
  kopf.click();
  const X = G('S');
  if (X.cur === ich || $('a-power').disabled) throw new Error('KI-Platz nicht spielbar');
  const vorher = G('AN').knoten.size;
  X.players[X.cur].res.coins = Math.max(X.players[X.cur].res.coins, 10);
  G('buyPower')(X, X.cur, 1); G('redraw')();
  if (G('AN').knoten.size !== vorher + 1 || $('an-loeschen').hidden) throw new Error('keine Variante');
  if (!$('an-liste').querySelector('.an-v .an-cur')) throw new Error('Variante nicht eingerückt markiert');
  // gespeichert: der beendete Spielstand mit der Variante
  const gesp = G('load')('hochciv.save');
  if (!gesp.over || !gesp.hist.var || gesp.hist.var.length !== 1) throw new Error('gespeichert: ' + JSON.stringify(gesp.hist.var));
  $('a-end').onclick();
  if (G('AN').knoten.size !== vorher + 2 || G('S').cur !== ich) throw new Error('Zugende in der Variante');
  // löschen: zurück an den Knoten davor
  $('an-loeschen').onclick();
  if (G('AN').knoten.size !== vorher || G('S').cur === ich) throw new Error('löschen');
  // feste Würfel: dieselbe Forschung in anderer Reihenfolge → dieselben Technologien verfügbar
  $('an-anfang').onclick();
  let Y = G('S');
  // zwei Technologien aus verschiedenen Feldern: jede würfelt das nächste Zeitalter ihres Felds aus
  const p = Y.cur, kann = G('researchable')(Y, p);
  const zwei = [...new Set(kann.map(t => t.f))].slice(0, 2).map(f => kann.find(t => t.f === f));
  if (zwei.length < 2) throw new Error('keine zwei Felder zum Forschen');
  const versuch = folge => {
    $('an-anfang').onclick();
    const Z = G('S'); Z.players[p].res.sci = 99;
    folge.forEach(t => G('doResearch')(Z, p, t.k));
    return JSON.stringify(Object.keys(Z.players[p].avail).sort());
  };
  const ab = versuch(zwei), ba = versuch(zwei.slice().reverse());
  if (ab !== ba) throw new Error('andere Reihenfolge, andere Verfügbarkeit: ' + ab + ' / ' + ba);
  // ✕: zurück zum Spielende
  $('an-schliessen').onclick();
  if (G('AN') || window.document.body.classList.contains('an') || !$('go-analyse')) throw new Error('nicht zurück am Spielende');
  // nach dem Neuladen: wieder aufrufbar, Varianten bleiben
  const n = G('load')('hochciv.save').hist.var.length;
  SET('S', G('migrateState')(G('load')('hochciv.save')));
  G('closeModal')();
  G('gameOver')();
  $('go-analyse').onclick();
  if ([...G('AN').knoten.values()].filter(k => !k.haupt).length !== n) throw new Error('Varianten nach dem Neuladen');
  $('an-schliessen').onclick();
  G('closeModal')();
  console.log(`       ${AN.endeHaupt} Schritte · Variante für den KI-Platz · gespeichert · gelöscht · Würfel fest · zurück zum Ende`);
});
step('v114: Deutschland nennt im Aufbau und im Spiel die Siegschwelle seiner Spielart', () => {
  G('show')('screen-menu');
  $('m-new').onclick();
  const box = $('setup-expciv');
  const schwelle = modus => {
    G('setupSetMode')(modus);   // Erweiterung: die Zahl der Reiche statt der Spielart-Knöpfe
    // Mehrspieler-Erweiterung: wählbar nur auf der Plättchenkarte, in jeder Spielart
    $('setup-map').value = 'plaettchen'; $('setup-map').onchange();
    box.checked = true; box.onchange();
    const sel = $('setup-list').querySelector('[data-civpick]');
    sel.value = 'deutschland'; sel.onchange();
    $('setup-list').children[0].querySelector('[data-abilpick]').onclick();
    const t = $('ov-body').textContent;
    G('closeModal')();
    return (t.match(/>(\d+\/\d+) der Bevölkerung zum Sieg/) || [])[1];
  };
  const w = ['duell', 'drei', 'vier'].map(schwelle);
  box.checked = false; box.onchange();
  if (w.join() !== '3/5,3/7,1/3') throw new Error('Aufbau: ' + w.join());
  console.log('       Duell 3/5 · drei Reiche 3/7 · vier Reiche 1/3');
});

/* ======================================================= v116: Forschung sichtbar
   Ein Popup in der Mitte, 1–2 s, nur der Name der Technologie und die Zahlen der Animation – für
   Menschen und im Nachspiel von KI und Bots, im Takt von „Animationen". Großer ANIM_MS: kein Zeitgeber
   kommt während eines Schritts; geschlossen wird von Hand. */
const forschDanach = (S, pi, k) => {
  const A = Object.assign({}, S, G('animSnap')(S)), B = Object.assign({}, S, G('animSnap')(S));
  B.players[pi].techs[k] = true;
  return [A, B];
};
const popTexte = () => [...$('fpop').querySelectorAll('.fpop-buehne text, .fpop-buehne .fb-d, .fpop-buehne .ff-plus span')].map(e => e.textContent);
const gewinnVon = (S, pi, A, B) => { const a = G('incomeBreakdown')(A, pi).total, b = G('incomeBreakdown')(B, pi).total; return [0, 1, 2].map(i => b[i] - a[i]); };
step('v116: Forschen zeigt ein Popup – Ertragstechnologien als Balken oder Feld, ein Tipp schließt', () => {
  const S = griechenSpiel('basis'), pi = S.cur, p = S.players[pi];
  const kandidaten = Object.keys(G('YIELD_TECHS')).filter(k => !p.techs[k]);
  const mitGewinn = kandidaten.filter(k => { const [A, B] = forschDanach(S, pi, k); return gewinnVon(S, pi, A, B).some(d => d); });
  const ohneGewinn = kandidaten.filter(k => !mitGewinn.includes(k));
  if (mitGewinn.length < 2 || !ohneGewinn.length) throw new Error('Testkarte: ' + mitGewinn.join() + ' / ' + ohneGewinn.join());
  const box = $('fpop'), schliessen = () => { G('forschLauf').seit -= 1000; box.onclick(); };
  const forsche = (k, art) => {
    p.res.sci = 99; p.avail[k] = true;
    SET('FORSCH_ART', art);
    const [A, B] = forschDanach(S, pi, k), d = gewinnVon(S, pi, A, B);
    G('techModal')();
    $('ov-body').querySelector(`[data-tech="${k}"]`).onclick();
    if (box.hidden) throw new Error(k + ': kein Popup');
    const name = box.querySelector('.fpop-name').textContent;
    if (name !== G('TECH_BY_KEY')[k].n || box.dataset.forschung !== k) throw new Error(k + ': Name ' + name);
    return d;
  };
  let txt = '';
  mitAnimation(100000, () => {
    // Balken: drei Zeilen, was wächst, trägt seinen Zuwachs
    const k1 = mitGewinn[0], d1 = forsche(k1, 'balken');
    const zeilen = [...box.querySelectorAll('.fb-z')];
    if (box.dataset.art !== 'balken' || zeilen.length !== 3) throw new Error('Balken: ' + box.dataset.art + ' ' + zeilen.length);
    zeilen.forEach((z, i) => {
      const soll = d1[i] ? (d1[i] > 0 ? '+' : '−') + Math.abs(d1[i]) : '';
      if (z.querySelector('.fb-d').textContent !== soll || z.classList.contains('neu') !== !!d1[i]) throw new Error(`Balken ${i}: ${z.querySelector('.fb-d').textContent} statt ${soll}`);
    });
    // Ein Tipp gleich nach der Aktion zählt nicht (nachlaufend), später schließt er
    box.onclick();
    if (!G('forschLauf')) throw new Error('ein nachlaufender Tipp schloss das Popup');
    schliessen();
    if (G('forschLauf') || !box.classList.contains('zu')) throw new Error('Tipp schließt nicht');
    G('forschSchliessen')(true);
    G('closeModal')();
    // Feld: das Gelände bzw. die Stadtscheibe, darunter der Gewinn des Reichs
    const k2 = mitGewinn[1], d2 = forsche(k2, 'feld'), on = G('YIELD_TECHS')[k2].on;
    const feld = box.querySelector('.ff-feld polygon').getAttribute('fill');
    const sollFeld = on === 'pop' ? G('TERRAIN').G.color : G('TERRAIN')[on].color;
    if (box.dataset.art !== 'feld' || feld !== sollFeld) throw new Error(`Feld ${k2}: ${feld} statt ${sollFeld}`);
    const plus = [...box.querySelectorAll('.ff-plus span')].map(e => e.textContent).join(' ');
    const sollPlus = d2.map((d, i) => d ? (d > 0 ? '+' : '−') + Math.abs(d) + G('Y_ICON')[i] : '').filter(Boolean).join(' ');
    if (plus !== sollPlus) throw new Error(`Feld ${k2}: „${plus}“ statt „${sollPlus}“`);
    G('forschSchliessen')(true);
    G('closeModal')();
    // Bringt sie nichts: immer das Feld, auch ohne Vorgabe
    forsche(ohneGewinn[0], null);
    if (box.dataset.art !== 'feld' || box.querySelector('.ff-plus')) throw new Error('ohne Gewinn: ' + box.dataset.art);
    G('forschSchliessen')(true);
    G('closeModal')();
    txt = `${k1} Balken ${d1.join('/')} · ${k2} Feld „${sollPlus}“ · ${ohneGewinn[0]} ohne Gewinn: Feld`;
  });
  SET('FORSCH_ART', null);
  // „Keine": kein Popup
  p.res.sci = 99; p.avail[ohneGewinn[1] || mitGewinn[2]] = true;
  G('techModal')();
  $('ov-body').querySelector(`[data-tech="${ohneGewinn[1] || mitGewinn[2]}"]`).onclick();
  G('closeModal')();
  if (!box.hidden) throw new Error('Popup trotz „Keine"');
  console.log('       ' + txt + ' · ein Tipp schließt · „Keine": nichts');
});
step('v116: jede Technologie hat ihr Popup; die Zahlen kommen aus den Regeln', () => {
  const S = griechenSpiel('basis'), pi = S.cur, p = S.players[pi];
  const alle = G('TECHS').map(t => t.k).concat('singularitaet');
  const ohne = alle.filter(k => !G('forschHat')(k));
  if (ohne.length) throw new Error('ohne Popup: ' + ohne.join(', '));
  // eine gewöhnliche Stadt neben der Hauptstadt, Bevölkerung 3 – dort zeigt sich die Verteidigung
  const cap = G('capitalOf')(S, pi);
  const platz = G('within')(cap.r, cap.c, 4).find(([r, c]) => G('isLand')(S, r, c) && !G('cityAt')(S, r, c) && G('hexDistance')(cap.r, cap.c, r, c) >= 2);
  S.cities.push({ id: S.nextId++, owner: pi, r: platz[0], c: platz[1], pop: 3, cap: false, grown: 0, born: 0, nm: G('nextCityName')(S, pi) });
  cap.pop = 9;                               // Wissenschaft genug, dass die Gentechnik Nahrung bringt
  p.power = 4;                               // die Burg verteidigt mit der Macht des Reichs
  const ergebnis = {};
  mitAnimation(100000, () => {
    for (const k of alle) {
      const [A, B] = forschDanach(S, pi, k);
      G('forschZeigen')(pi, k, A, B);
      if ($('fpop').hidden || !$('fpop').querySelector('.fpop-buehne').children.length) throw new Error(k + ': leer');
      ergebnis[k] = { texte: popTexte(), A, B };
      G('forschSchliessen')(true);
    }
  });
  const hat = (k, ...soll) => { const t = ergebnis[k].texte; const fehlt = soll.filter(x => !t.includes(x)); if (fehlt.length) throw new Error(`${k}: ${fehlt.join(', ')} fehlt in ${t.join(' | ')}`); };
  // Verteidigung: die gewöhnliche Stadt, Zuwachs genau wie der Text – +5, die Macht, 3 je Bevölkerung
  const neu = S.cities[S.cities.length - 1];
  for (const k of ['stadtmauern', 'burgenbau', 'maschinengewehr']) {
    const { A, B } = ergebnis[k];
    const d = G('defenseValue')(B, B.cities.find(c => c.id === neu.id)) - G('defenseValue')(A, A.cities.find(c => c.id === neu.id));
    hat(k, '+' + d);
  }
  hat('stadtmauern', '+5'); hat('maschinengewehr', '+9');
  hat('burgenbau', '+' + G('powerOf')(S, pi));
  // Wissenschaftliche Methode: alle fünf Rabatte, Gentechnik: die Nahrung, die sie bringt
  hat('wiss_methode', '−2', '−3', '−4', '−5', '−10');
  const gen = gewinnVon(S, pi, ergebnis.gentechnik.A, ergebnis.gentechnik.B);
  if (gen[1] <= 0) throw new Error('Gentechnik bringt hier keine Nahrung: ' + gen.join('/'));
  hat('gentechnik', '4 : 1', '+' + gen[1]);
  hat('stahl', '5🪙', '4🪙'); hat('panzer', '5🪙', '3🪙');
  hat('eisenverarbeitung', '½', '⅓'); hat('gewehre', '½', '¼');
  hat('rittertum', '−2', '−1'); hat('militaergericht', '−2', '±0');
  hat('computertechnik', '2 : 1', '1 : 1'); hat('alchemie', '1 : 1');
  const oA = G('victoryOption')(S, p), oB = G('victoryOption')(ergebnis.theologie.B, ergebnis.theologie.B.players[pi]);
  hat('theologie', oA.label, oB.label);
  hat('rad', '+' + G('TRADE_ROAD_BONUS')); hat('eisenbahn', '+' + G('TRADE_RAIL_BONUS'));
  hat('sklaverei', '−1', '+' + G('SLAVERY_COINS') + '🪙');
  console.log(`       ${alle.length} Technologien · Stadtmauern +5, Burgenbau +${G('powerOf')(S, pi)}, Maschinengewehr +9 (gewöhnliche Stadt, 3 Bevölkerung) · Methode −2…−10 · Gentechnik +${gen[1]}🌾`);
});
step('v116: im Nachspiel von KI und Bots wartet die Szene auf das Popup; ein Tipp überspringt; nicht auf dem Analysebrett', () => {
  const S = griechenSpiel('basis'), pi = S.cur;
  const bot = S.players.findIndex((q, i) => i !== pi && !q.dead), q = S.players[bot];
  const box = $('fpop');
  let txt = '';
  mitAnimation(100000, () => {
    q.res.sci = 50;
    const rec = G('animAufnahme')(S, () => { G('doResearch')(S, bot, 'taktik'); });
    const sz = G('animSzenen')(rec, bot);
    if (G('forschSzene')(sz[0]) !== 2000) throw new Error('Langsam: nicht 2 s');
    G('prefs').anim = 'schnell';
    if (G('forschSzene')(sz[0]) !== 1200) throw new Error('Schnell: nicht 1,2 s');
    G('forschSchliessen')(true);
    G('prefs').anim = 'langsam';
    let weiter = false;
    G('playAnim')(sz, () => { weiter = true; });
    if (box.hidden || box.dataset.forschung !== 'taktik') throw new Error('kein Popup in der Szene');
    G('forschLauf').seit -= 1000;
    box.onclick();
    if (G('ui').anim || !box.hidden || !weiter) throw new Error('Tipp überspringt nicht: ' + !!G('ui').anim + '/' + box.hidden + '/' + weiter);
    txt = `Szene ${S.players[bot].civ} „Taktik“ · Langsam 2 s, Schnell 1,2 s · Tipp überspringt`;
    // Analysebrett: kein Popup
    SET('AN', {});
    try {
      if (G('forschAn')()) throw new Error('auf dem Analysebrett an');
    } finally { SET('AN', null); }
    // Reduzierte Bewegung: gleich der Stand danach
    const mm = window.matchMedia;
    window.matchMedia = () => ({ matches: true });
    try {
      SET('FORSCH_ART', 'balken');
      const k = Object.keys(G('YIELD_TECHS')).find(t => !S.players[pi].techs[t]);
      const [A, B] = forschDanach(S, pi, k);
      G('forschZeigen')(pi, k, A, B);
      const b = G('incomeBreakdown')(B, pi).total;
      const zahlen = [...box.querySelectorAll('.fb-n')].map(e => e.textContent);
      if (!box.classList.contains('still') || zahlen.join() !== b.map(n => G('forschZahl')(n)).join()) throw new Error('reduziert: ' + zahlen.join());
      G('forschSchliessen')(true);
    } finally { window.matchMedia = mm; SET('FORSCH_ART', null); }
  });
  console.log('       ' + txt + ' · Analysebrett aus · reduzierte Bewegung: gleich das Ende');
});

step('kein abgefangener Fehler im Zugablauf', () => {
  const f = G('UI_ERRORS');
  if (f.length) throw new Error(f.join(' | '));
});

say(errors.length ? `smoke  ${errors.length} failed · ${passed} passed` : `smoke  ${passed} passed`);
process.exit(errors.length ? 1 : 0);
