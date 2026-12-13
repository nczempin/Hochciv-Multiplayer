// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* Hochzeivilization – Analysebrett (v115, Anweisung des Autors): die ganze Partie nach ihrem Ende
   Schritt für Schritt nachgehen und Varianten ausprobieren, wie auf einem Schach-Analysebrett. Alle
   Plätze spielt man dort von Hand, auch die von KI und Bots; die Würfel sind fest – wer anders
   forscht, bekommt dieselben Technologien verfügbar.

   AUFZEICHNUNG. Die Oberfläche nennt den Spielstand der laufenden Partie (histZiel). Mit dessen
   erster Aktion entsteht S.hist: der Stand davor als Text (`start`), danach jede Aktion (`acts`:
   Funktion und Argumente, Städte und Armeen als ihre Nummer) und jeder Wurf unter seinem Schlüssel
   (`tape`, nextRand in js/engine.js). Aktionen sind die Funktionen in HIST_AKTIONEN; sie werden hier
   umwickelt, aufgezeichnet wird nur die äußerste (growAll ruft growCity – das ist eine Aktion), nur
   wenn sie etwas getan hat (keine Fehlermeldung), und nie auf Planspielen der KI oder im Ersten
   Spiel. Die KI zieht über dieselben Funktionen, ein Bot-Zug ist eine Aktion (botTurn). Der Stand
   reist mit dem Spielstand (Speichern, Export) – nach einem Neuladen geht es nahtlos weiter.

   NACHSPIELEN. Vom Start aus jede Aktion noch einmal, mit S.analyse: Dann würfelt nextRand nicht,
   sondern nimmt den Wurf der Partie unter demselben Schlüssel (anRand) – dieselben Aktionen ergeben
   denselben Stand. Eine Variante würfelt, wo sie Neues tut, fest aus dem Schlüssel.

   DAS BRETT (AN). Knoten = Schritte: eine Aktion, nur Kampf und Zugwechsel am Zugende sind einer.
   Die Partie ist die Hauptlinie; was man auf dem Brett anders macht, hängt als Variante am Knoten
   davor (wie dort schon gespielt: dann geht es einfach dorthin). Varianten werden mit dem
   beendeten Spielstand gespeichert (hist.var). Stände: vom nächsten gemerkten Vorgänger aus
   nachgespielt – gemerkt sind der Start, jedes Zugende der Hauptlinie und die zuletzt besuchten. */
const HIST_AKTIONEN = ['doResearch', 'useFreeTech', 'useFreePick', 'useBackPick', 'copyTech', 'growCity', 'growAll',
  'sacrifice', 'sacrificeAll', 'buildArmy', 'moveArmy', 'buyPower', 'buildRoad', 'foundCity', 'claimTile', 'nuke',
  'collectIncomeNow', 'coverPop', 'uncoverPop', 'buildWonder', 'finishTurn', 'advanceTurn', 'endTurn', 'botTurn'];
const HIST_ROH = {};          // die Funktionen selbst – Nachspielen ruft sie ohne Hülle
let HIST_ZIEL = null;         // der Spielstand, der aufgezeichnet wird
let HIST_TIEFE = 0;           // > 0: wir sind schon in einer Aktion
let AN = null;                // das offene Analysebrett

const anAktiv = () => !!AN;
function histZiel(S) { HIST_ZIEL = S && !S.fg && !S.analyse ? S : null; }

/* Argumente: Zahlen und Texte wie sie sind, Städte und Armeen als Nummer (nach der Aktion gibt es
   sie vielleicht nicht mehr), die Sammelliste der Kämpfe (finishTurn) leer, sonst eine Kopie. */
function histArgAus(S, x) {
  if (x === undefined) return { u: 1 };
  if (x === null || typeof x !== 'object') return x;
  if (Array.isArray(x)) return { l: 1 };
  if (S.cities.includes(x)) return { c: x.id };
  if (S.armies.includes(x)) return { a: x.id };
  return { o: JSON.parse(JSON.stringify(x)) };
}
function histArgEin(S, x) {
  if (x === null || typeof x !== 'object') return x;
  if (x.u) return undefined;
  if (x.l) return [];
  if (x.c != null) return S.cities.find(c => c.id === x.c) || null;
  if (x.a != null) return S.armies.find(a => a.id === x.a) || null;
  return JSON.parse(JSON.stringify(x.o));
}
// Hat die Aktion etwas getan? Fehler kommen als Text; die Sammelaktionen zählen, was ging.
function histGetan(name, r) {
  if (typeof r === 'string') return false;
  if (name === 'growAll' || name === 'sacrificeAll') return !!(r && r.done);
  return true;
}
function histStart(S) {
  const roh = {};
  for (const k in S) if (k !== 'hist') roh[k] = S[k];
  // `app`: die Fassung, mit deren Regeln aufgezeichnet wurde – eine spätere spielt mit ihren nach
  S.hist = { v: 1, app: typeof APP_VERSION === 'string' ? APP_VERSION : null, start: JSON.stringify(roh), acts: [], tape: {} };
}
function histHuelle(name, roh) {
  return function (X) {
    const brett = AN && X === AN.S && !AN.still;
    if (HIST_TIEFE > 0 || !X || (X !== HIST_ZIEL && !brett) || X.kiSim || X.fg) return roh.apply(this, arguments);
    const args = Array.prototype.slice.call(arguments, 1).map(a => histArgAus(X, a));
    const vor = { seq: X.logSeq || 0, r: X.round, pi: X.cur };
    if (!brett && !X.hist) histStart(X);
    HIST_TIEFE++;
    let r;
    try { r = roh.apply(this, arguments); } finally { HIST_TIEFE--; }
    if (histGetan(name, r)) {
      const act = { f: name, a: args };
      if (brett) anAufgenommen(act, vor);
      else X.hist.acts.push(act);
    }
    return r;
  };
}
// Umwickeln: die globalen Funktionen zeigen danach auf die Hülle – auch Aufrufe aus der Regelmaschine
for (const n of HIST_AKTIONEN) {
  const roh = globalThis[n];
  if (typeof roh !== 'function') continue;
  HIST_ROH[n] = roh;
  globalThis[n] = histHuelle(n, roh);
}
function histNachspielen(S, act) {
  HIST_TIEFE++;
  try { return HIST_ROH[act.f].apply(null, [S].concat(act.a.map(a => histArgEin(S, a)))); } finally { HIST_TIEFE--; }
}
/* Der Stand der Partie nach `n` Aktionen, nachgespielt (Tests, Brett): mit den Würfeln der Partie. */
function histStand(hist, n) {
  const X = JSON.parse(hist.start);
  X.analyse = true;
  const vorher = ANALYSE_WUERFE;
  ANALYSE_WUERFE = { tape: hist.tape, seed: X.seed };
  try { for (let i = 0; i < Math.min(n == null ? Infinity : n, hist.acts.length); i++) histNachspielen(X, hist.acts[i]); }
  finally { ANALYSE_WUERFE = vorher; }
  return X;
}
const histKann = S => !!(S && S.hist && S.hist.acts && S.hist.acts.length && !S.fg);

/* ------------------------------------------------------------------ das Brett */
// Ein Schritt endet den Zug: Kampf und Zugwechsel (oder der Kampf, der die Partie beendet)
const anZugende = n => n.acts.some(a => a.f === 'advanceTurn' || a.f === 'endTurn' || a.f === 'finishTurn');
function anOeffnen(ende) {
  const h = ende.hist;
  const knoten = new Map([[0, { id: 0, p: -1, acts: [], kids: [], haupt: true }]]);
  let vor = 0;
  for (let i = 0; i < h.acts.length; i++) {
    const acts = [h.acts[i]];
    if (h.acts[i].f === 'finishTurn' && h.acts[i + 1] && h.acts[i + 1].f === 'advanceTurn') acts.push(h.acts[++i]);
    const id = knoten.size;
    knoten.set(id, { id, p: vor, acts, kids: [], haupt: true });
    knoten.get(vor).kids.push(id);
    vor = id;
  }
  const ende0 = vor;
  let naechste = knoten.size;
  for (const v of h.var || []) {
    if (!knoten.has(v.p)) continue;
    knoten.set(v.id, { id: v.id, p: v.p, acts: v.acts, kids: [] });
    knoten.get(v.p).kids.push(v.id);
    naechste = Math.max(naechste, v.id + 1);
  }
  AN = { ende, knoten, cur: 0, naechste, endeHaupt: ende0, cache: new Map(), zuletzt: [], still: false, sammeln: null,
    S: null, version: 0 };
  ANALYSE_WUERFE = { tape: h.tape, seed: JSON.parse(h.start).seed };
  AN.cache.set(0, h.start);
  // die Hauptlinie einmal durchspielen: Beschriftungen, Zugenden merken
  const X = JSON.parse(h.start);
  X.analyse = true;
  anDanach(X, knoten.get(0));
  AN.still = true;
  try {
    let id = 0;
    while (knoten.get(id).kids.length && knoten.get(knoten.get(id).kids[0]).haupt) {
      id = knoten.get(id).kids[0];
      anSchritt(X, knoten.get(id));
      if (anZugende(knoten.get(id))) AN.cache.set(id, JSON.stringify(X));
    }
    // gespeicherte Varianten beschriften: jede vom Stand davor aus einmal nachspielen
    const offen = [...knoten.values()].filter(n => !n.haupt).sort((a, b) => a.id - b.id);
    for (const n of offen) if (n.zeilen == null) {
      const Y = anStand(n.p);
      AN.still = true;
      anSchritt(Y, n);
      AN.cache.set(n.id, JSON.stringify(Y));      // die Fortsetzung der Variante beginnt hier
    }
  } finally { AN.still = false; }
  AN.S = X;
  AN.cur = ende0;
  anMerken(ende0, X);
  return X;
}
// Einen Schritt auf X ausführen und dabei beschriften (Zug, in dem er geschah; seine Zeilen im Protokoll)
function anSchritt(X, n) {
  const seq = X.logSeq || 0;
  if (!n.wo) n.wo = { r: X.round, pi: X.cur };
  for (const a of n.acts) histNachspielen(X, a);
  if (n.zeilen == null) n.zeilen = anZeilen(X, seq);
  anDanach(X, n);
}
// Wer danach am Zug ist – und ob die Partie damit endet (für die Zugköpfe der Liste)
function anDanach(X, n) { n.nach = { r: X.round, pi: X.cur, over: X.over ? X.over.how : null }; }
// Was ein Schritt ins Protokoll geschrieben hat – ohne Würfe und ohne den Kopf des nächsten Zugs
function anZeilen(X, seq) {
  return logSince(X, seq).filter(e => e.c !== 'roll').map(e => ({ c: e.c, m: e.m }));
}
function anMerken(id, X) {
  AN.cache.set(id, JSON.stringify(X));
  AN.zuletzt = AN.zuletzt.filter(k => k !== id).concat(id);
  // die zuletzt besuchten 60 bleiben gemerkt, Start und Zugenden der Hauptlinie immer
  while (AN.zuletzt.length > 60) {
    const k = AN.zuletzt.shift(), n = AN.knoten.get(k);
    if (k !== 0 && !(n && n.haupt && anZugende(n))) AN.cache.delete(k);
  }
}
// Der Stand nach Knoten `id`: vom nächsten gemerkten Vorgänger aus nachgespielt
function anStand(id) {
  const weg = [];
  let k = id;
  while (!AN.cache.has(k)) { weg.push(k); k = AN.knoten.get(k).p; }
  const X = JSON.parse(AN.cache.get(k));
  X.analyse = true;
  AN.still = true;
  try { for (let i = weg.length - 1; i >= 0; i--) anSchritt(X, AN.knoten.get(weg[i])); } finally { AN.still = false; }
  return X;
}
function anGehe(id) {
  if (!AN || !AN.knoten.has(id)) return null;
  if (id === AN.cur && AN.S) return AN.S;
  // ein Schritt vorwärts geht auf dem Stand selbst weiter, alles andere über die gemerkten
  let X;
  if (AN.knoten.get(id).p === AN.cur && AN.S) {
    X = AN.S;
    AN.still = true;
    try { anSchritt(X, AN.knoten.get(id)); } finally { AN.still = false; }
  } else X = anStand(id);
  AN.S = X; AN.cur = id;
  anMerken(id, X);
  return X;
}
// Eine Aktion auf dem Brett (aus histHuelle): sammeln (Zugende) oder als Schritt anhängen
function anAufgenommen(act, vor) {
  if (AN.sammeln) { AN.sammeln.acts.push(act); return; }
  anNeu([act], vor);
}
function anNeu(acts, vor) {
  const cur = AN.knoten.get(AN.cur), txt = JSON.stringify(acts);
  let n = cur.kids.map(k => AN.knoten.get(k)).find(x => JSON.stringify(x.acts) === txt);
  if (!n) {
    n = { id: AN.naechste++, p: cur.id, acts, kids: [], wo: { r: vor.r, pi: vor.pi } };
    AN.knoten.set(n.id, n);
    cur.kids.push(n.id);
    anVarianten();
  }
  if (n.zeilen == null) n.zeilen = anZeilen(AN.S, vor.seq);
  anDanach(AN.S, n);
  AN.cur = n.id;
  AN.version = (AN.version || 0) + 1;
  anMerken(n.id, AN.S);
  return n;
}
// Zugende auf dem Brett: Kampf und Zugwechsel als ein Schritt
function anZugBeenden(X) {
  const vor = { seq: X.logSeq || 0, r: X.round, pi: X.cur };
  AN.sammeln = { acts: [] };
  try {
    finishTurn(X, []);
    if (!X.over) advanceTurn(X);
  } finally {
    const acts = AN.sammeln.acts;
    AN.sammeln = null;
    if (acts.length) anNeu(acts, vor);
  }
}
// Varianten in den beendeten Spielstand (gespeichert wird er von der Oberfläche)
function anVarianten() {
  AN.ende.hist.var = [...AN.knoten.values()].filter(n => !n.haupt).sort((a, b) => a.id - b.id)
    .map(n => ({ id: n.id, p: n.p, acts: n.acts }));
}
// Nächster Schritt auf der Linie: das erste Kind (Hauptlinie bzw. die Fortsetzung der Variante)
const anVor = id => { const n = AN.knoten.get(id); return n && n.kids.length ? n.kids[0] : null; };
function anLinienende(id) { let k = id; for (let x = anVor(k); x != null; x = anVor(k)) k = x; return k; }
// Anfang der Variante, in der `id` liegt (null auf der Hauptlinie)
function anVariantenstart(id) {
  for (let k = id; k > 0; k = AN.knoten.get(k).p) {
    const n = AN.knoten.get(k), p = AN.knoten.get(n.p);
    if (p.kids[0] !== k) return k;
  }
  return null;
}
function anLoeschen(id) {
  const start = anVariantenstart(id);
  if (start == null) return null;
  const n = AN.knoten.get(start), p = AN.knoten.get(n.p);
  p.kids = p.kids.filter(k => k !== start);
  const weg = [start];
  while (weg.length) {
    const k = weg.pop();
    weg.push(...AN.knoten.get(k).kids);
    AN.knoten.delete(k); AN.cache.delete(k);
  }
  AN.zuletzt = AN.zuletzt.filter(k => AN.knoten.has(k));
  anVarianten();
  return p.id;
}
function anSchliessen() {
  const ende = AN.ende;
  AN = null;
  ANALYSE_WUERFE = null;
  return ende;
}
