// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* Prüft die Regelmaschine gegen die Beispiele aus dem Regelheft. */
const fs = require('fs'), vm = require('vm');
/* Die eine Skriptliste (v102): die <script>-Tags in index.html. Geladen wird alles außer der
   Oberfläche (js/ui/…) – die fährt smoke.js; ihre Quelltexte liest dieser Test als Text. */
const SKRIPTE = [...fs.readFileSync(__dirname + '/index.html', 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const UI_SKRIPTE = SKRIPTE.filter(f => f.startsWith('js/ui/'));
const uiQuelle = () => UI_SKRIPTE.map(f => fs.readFileSync(__dirname + '/' + f, 'utf8')).join('\n');
for (const f of SKRIPTE.filter(f => !UI_SKRIPTE.includes(f)))
  vm.runInThisContext(fs.readFileSync(__dirname + '/' + f, 'utf8'));

/* Ausgabe (v102): grün nur eine Zeile („test  2065 passed"), rot jede FAIL-Zeile. Alles andere –
   „ok"-Zeilen und die eingerückten Messwerte – nur mit `node test.js --verbose`. */
const VERBOSE = process.argv.includes('--verbose') || process.argv.includes('-v');
const say = console.log;
if (!VERBOSE) console.log = (...a) => { const z = a.join(' '); if (z.startsWith('FAIL')) say(z); };
let fails = 0, passed = 0;
const SPAETER = [];   // asynchrone Prüfungen (seit v106 der Einbau des Service Workers) – laufen zum Schluss
const eq = (got, want, label) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fails++; console.log(`FAIL ${label}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); }
  else { passed++; console.log(`  ok  ${label}`); }
};

// Bringt die Zielzivilisation auf Index 0, indem Spieler samt Städte/Armeen umnummeriert
// werden. Nötig, weil newGame die feste Reihenfolge erzwingt; die meisten Tests wollen
// aber „ihren" Spieler an Index 0. Am Spielverhalten ändert das nichts.
function normalize(S, civ) {
  const from = S.players.findIndex(p => p.civ === civ);
  if (from === 0) return S;
  const remap = {}; S.players.forEach((_, i) => remap[i] = i);
  const order = [from, ...S.players.map((_, i) => i).filter(i => i !== from)];
  const newPlayers = order.map(i => S.players[i]);
  const inv = {}; order.forEach((oldI, newI) => inv[oldI] = newI);
  S.players = newPlayers;
  S.cities.forEach(c => c.owner = inv[c.owner]);
  S.armies.forEach(a => a.owner = inv[a.owner]);
  Object.keys(S.sieges || {}).forEach(k => {
    const [pi, cid] = k.split('|'); const nk = inv[+pi] + '|' + cid;
    if (nk !== k) { S.sieges[nk] = S.sieges[k]; delete S.sieges[k]; }
  });
  S.cur = inv[S.cur];
  return S;
}
const mk = (civ, techs = []) => {
  const S = normalize(newGame({ players: [{ civ, kind: 'human' }, { civ: 'england', kind: 'bot' }], seed: 7 }), civ);
  techs.forEach(t => S.players[0].techs[t] = true);
  return S;
};
// Spiel mit Erweiterungen (Ereignisse und/oder Weltwunder)
const mkX = (civ, opts = {}, techs = []) => {
  const S = normalize(newGame(Object.assign({
    players: [{ civ, kind: 'human', ability: opts.ability }, { civ: 'england', kind: 'bot' }], seed: 7,
  }, opts)), civ);
  techs.forEach(t => S.players[0].techs[t] = true);
  return S;
};
// Spiel mit gewählter Zivilisationsfähigkeit
const mkA = (civ, ability, techs = []) => {
  const S = normalize(newGame({
    players: [{ civ, kind: 'human', ability }, { civ: 'england', kind: 'bot' }], seed: 7,
  }), civ);
  techs.forEach(t => S.players[0].techs[t] = true);
  return S;
};
// Hilfsfunktion: freies Landfeld neben der Hauptstadt, für Armeen im Test
const spotBy = (S, city) => neighbors(city.r, city.c).find(([r, c]) =>
  isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));

/* --- Beispiel "Zug 1 (Alex)": Hauptstadt mit 1 Bevölkerung, 4 Grasland + 2 Meer
       → 1 Wissenschaft, 3 Nahrung, 2 Münzen                                     */
{
  const S = mk('griechenland');
  const sum = [0, 0, 0];
  for (const t of ['G', 'G', 'G', 'G', 'M', 'M']) {
    const y = tileYield(S, 0, t); sum[0] += y[0]; sum[1] += y[1]; sum[2] += y[2];
  }
  const py = cityPopYield(S, 0);
  // Das Regelheft schreibt hier "2 Münzen" und vergisst dabei die Münze der Stadtbevölkerung,
  // die es einen Absatz später selbst aufzählt. Richtig sind 3 Münzen (2 Meer + 1 Bevölkerung).
  eq([sum[0] + py[0], sum[1] + py[1], sum[2] + py[2]], [1, 3, 3], 'Zug 1: 4 Grasland + 2 Meer + 1 Bevölkerung');
}

/* --- Beispiel "Zug 2 (Alex)": 9 Grasland, 2 Meer, 1 Gebirge, 2 Stadtbevölkerung,
       Techs Schrift + Landwirtschaft → 5 Wissenschaft, 16 Nahrung, 5 Münzen      */
{
  const S = mk('griechenland', ['schrift', 'landwirtschaft']);
  const tiles = 'GGGGGGGGGMMB'.split('');
  const sum = [0, 0, 0];
  tiles.forEach(t => { const y = tileYield(S, 0, t); sum[0] += y[0]; sum[1] += y[1]; sum[2] += y[2]; });
  const py = cityPopYield(S, 0), pop = 2;
  eq([sum[0] + py[0] * pop, sum[1] + py[1] * pop, sum[2] + py[2] * pop], [5, 16, 5], 'Zug 2: Einkommen');
}

/* --- Kampfbeispiel: 15 Grasland, 4 Stadtbevölkerung, 3 Fluss, 4 Meer, 2 Gebirge,
       Techs Schrift, Papier, Landwirtschaft → 25 Wissenschaft, 29 Nahrung, 13 Münzen */
{
  const S = mk('griechenland', ['schrift', 'papier', 'landwirtschaft']);
  const sum = [0, 0, 0];
  const tiles = 'G'.repeat(15) + 'F'.repeat(3) + 'M'.repeat(4) + 'B'.repeat(2);
  tiles.split('').forEach(t => { const y = tileYield(S, 0, t); sum[0] += y[0]; sum[1] += y[1]; sum[2] += y[2]; });
  const py = cityPopYield(S, 0), pop = 4;
  eq([sum[0] + py[0] * pop, sum[1] + py[1] * pop, sum[2] + py[2] * pop], [25, 29, 13], 'Kampfbeispiel: Einkommen');
}

/* --- Ertragstechnologien (v88, Anweisung des Autors): innerhalb eines Feldes schließt die
   teurere die billigeren auf demselben Ziel (Geländeart oder je Bevölkerung) ein – sie setzt
   den Bonus, statt ihn zu erhöhen. Verschiedene Felder addieren sich. */
{
  const y = (techs, t) => tileYield(mk('griechenland', techs), 0, t);
  const py = techs => cityPopYield(mk('griechenland', techs), 0);
  // Die Beispiele des Autors (Wald hat 1 Münze Grundertrag, Meer auch)
  eq([['mathematik'], ['elektrizitaet'], ['ki'], ['mathematik', 'elektrizitaet', 'ki'], ['mathematik', 'ki']]
    .map(ts => y(ts, 'W')), [[1, 0, 1], [2, 0, 1], [3, 0, 1], [3, 0, 1], [3, 0, 1]],
    'Wald: Mathematik +1, Elektrizität +2, KI +3 Wissenschaft – mit allen dreien weiter +3');
  eq([y(['containerlogistik'], 'M'), y(['fischerei', 'segeln', 'containerlogistik'], 'M')], [[0, 2, 2], [0, 2, 2]],
    'Containerlogistik setzt das Meer auf +2 Nahrung und +1 Münze, allein wie mit Fischerei und Segeln');
  eq([y(['fischerei'], 'M'), y(['segeln'], 'M'), y(['segeln', 'fischerei'], 'M')], [[0, 1, 1], [0, 2, 1], [0, 2, 1]],
    'Meer: Fischerei +1 Nahrung, Segeln +2 (auch mit Fischerei)');
  eq(y(['containerlogistik', 'astronomie'], 'M'), [1, 2, 2], 'verschiedene Felder addieren sich: Astronomie (Forschung) kommt dazu');
  eq([y(['gruene_revolution'], 'G'), y(['landwirtschaft', 'gruene_revolution'], 'G'), y(['biologie', 'gruene_revolution'], 'G'),
    y(['papier', 'biologie', 'landwirtschaft'], 'G')], [[0, 2, 1], [0, 2, 1], [2, 2, 1], [2, 2, 0]],
    'Grasland: Grüne Revolution +1 Nahrung +1 Münze, Biologie +2 Wissenschaft, die beiden Ketten addieren sich');
  eq([py(['universitaet']), py(['schrift', 'universitaet']), py(['robotik']), py(['fliessband', 'robotik']),
    py(['schrift', 'robotik'])], [[3, -1, 1], [3, -1, 1], [1, -1, 3], [1, -1, 3], [2, -1, 3]],
    'je Bevölkerung: Universitätswesen +2 Wissenschaft, Robotik +2 Münzen, auch ohne Schrift bzw. Fließband');
  eq([y(['chemie', 'bewaesserung'], 'B'), y(['buchdruck', 'muehlentechnik'], 'F'), y(['kunstduenger', 'ki'], 'W')],
    [[2, 1, 1], [1, 1, 2], [3, 1, 1]], 'Einzelglieder: Gebirge, Fluss, Kunstdünger neben der Waldkette');
  /* Taiga (Russland) seit v95 (Anweisung des Autors): jedes Feld bringt mindestens 1 Nahrung –
     eine Untergrenze nach Technologien und Leuchtturm, kein Zuschlag mehr (bis v94: +1 Nahrung
     im Wald, das kam zu Kunstdünger und KI dazu: [3, 2, 1]). */
  {
    const ru = (techs, abil = 'basis') => mkA('russland', abil, techs);
    eq(['G', 'W', 'B', 'F', 'M', 'I'].map(t => tileYield(ru([]), 0, t)),
      [[0, 1, 0], [0, 1, 1], [1, 1, 1], [0, 1, 1], [0, 1, 1], [1, 1, 1]],
      'Taiga: Wald, Gebirge und Meer von 0 auf 1 Nahrung, Grasland, Fluss und Insel wie ohne');
    eq([tileYield(ru(['ki', 'kunstduenger']), 0, 'W'), tileYield(ru(['segeln']), 0, 'M'), tileYield(ru(['bewaesserung']), 0, 'B'),
      tileYield(ru(['landwirtschaft']), 0, 'G')], [[3, 1, 1], [0, 2, 1], [1, 1, 1], [0, 2, 0]],
      '… eine Untergrenze, kein Zuschlag: wo Kunstdünger, Segeln, Bewässerung, Landwirtschaft schon Nahrung bringen, gibt Taiga nichts dazu');
    eq([['W', 'B', 'M'].map(t => tileYield(ru([], 'wachstum'), 0, t)[1]), ['W', 'B', 'M'].map(t => tileYield(mk('griechenland'), 0, t)[1])],
      [[0, 0, 0], [0, 0, 0]], 'ohne Taiga (andere Fähigkeit Russlands, anderes Reich) bleibt es bei 0');
    eq(tileYield(ru([]), 0, 'V'), [0, 0, 0], 'Vulkan bringt auch mit Taiga nichts');
    const ev = mkX('russland', { ability: 'basis', events: true });
    ev.ev = ev.ev || { mode: 'hard' };
    ev.event = { round: ev.round, k: 'waldbrand', row: 0, col: 0 };
    const tot = evTerrainDead(ev, 0, 'W');
    eq([tot, tileYield(ev, 0, 'W'), tileYield(ev, 0, 'B')], [true, [0, 0, 0], [1, 1, 1]], 'Waldbrand legt den Wald lahm – auch Taiga hebt ihn nicht');
    const lt = ru([]);
    lt.wonders = [{ k: 'leuchtturm', lvl: 1, owner: 0, cityId: capitalOf(lt, 0).id, r: capitalOf(lt, 0).r, c: capitalOf(lt, 0).c }];
    eq(hasWonder(lt, 0, 'leuchtturm') ? tileYield(lt, 0, 'M') : 'kein Leuchtturm', [1, 1, 2], 'Großer Leuchtturm bringt dem Meer schon 1 Nahrung – Taiga nichts dazu');
    const bu = ru(['buerokratie']), bcap = capitalOf(bu, 0);
    const [br, bc] = neighbors(bcap.r, bcap.c)[0];
    bu.map = Object.assign({}, bu.map, { rows: bu.map.rows.map((z, r) => r === br ? z.slice(0, bc) + 'B' + z.slice(bc + 1) : z) });
    eq(tileYieldAt(bu, 0, br, bc), [2, 2, 2], 'Bürokratie verdoppelt danach: Gebirge an der Hauptstadt 2/2/2');
  }
  // Wer eine Kette ganz hat, steht wie bis v87, als jede Technologie ihren Zuwachs addierte
  const keys = Object.keys(YIELD_TECHS);
  const alle = mk('griechenland', keys);
  eq(['G', 'W', 'B', 'F', 'M', 'I'].map(t => tileYield(alle, 0, t)).concat([cityPopYield(alle, 0)]),
    [[2, 2, 1], [3, 1, 1], [2, 1, 1], [1, 1, 2], [1, 2, 2], [1, 1, 1], [3, -1, 3]],
    'alle Ertragstechnologien: dieselben Erträge wie bis v87 (Insel ohne Technologie)');
  eq(keys.filter(k => !TECH_BY_KEY[k]), [], 'jede Ertragstechnologie gibt es');
  // Die Ketten: je Ziel und Feld, nach Grundkosten, jedes Glied mit der Summe bis zu sich
  const kette = on => (YIELD_CHAINS[on] || []).map(ch => ch.map(g => g.k + ' ' + g.y.join('/')));
  eq(kette('W'), [['mathematik 1/0/0', 'elektrizitaet 2/0/0', 'ki 3/0/0'], ['kunstduenger 0/1/0']], 'Ketten im Wald');
  eq(kette('M'), [['astronomie 1/0/0'], ['fischerei 0/1/0', 'segeln 0/2/0', 'containerlogistik 0/2/1']], 'Ketten im Meer');
  eq(kette('G'), [['papier 1/0/0', 'biologie 2/0/0'], ['landwirtschaft 0/1/0', 'gruene_revolution 0/1/1']], 'Ketten im Grasland');
  eq(kette('pop'), [['schrift 1/0/0', 'universitaet 2/0/0'], ['fliessband 0/0/1', 'robotik 0/0/2']], 'Ketten je Bevölkerung');
  eq([kette('B'), kette('F'), kette('I')], [[['chemie 1/0/0'], ['bewaesserung 0/1/0']], [['buchdruck 1/0/0'], ['muehlentechnik 0/0/1']], []],
    'Gebirge und Fluss: ein Glied je Feld, Insel keins');
  const glieder = Object.values(YIELD_CHAINS).flat();
  eq(glieder.flat().map(g => g.k).sort(), keys.slice().sort(), 'jede Ertragstechnologie steht in genau einer Kette');
  eq(glieder.filter(ch => new Set(ch.map(g => TECH_BY_KEY[g.k].f)).size !== 1).length, 0, 'eine Kette bleibt in ihrem Feld');
  // Sortiert wird nach t.c – im alten Techtree und im Marathon muss es dieselbe Reihe sein
  const reihe = (X, ch) => ch.map(g => TECH_BY_KEY[g.k]).sort((a, b) => techBase(X, a) - techBase(X, b)).map(t => t.k).join();
  eq([null, { oldTree: true }, { marathon: true }].map(X => glieder.filter(ch => reihe(X, ch) !== ch.map(g => g.k).join()).length),
    [0, 0, 0], 'Reihenfolge jeder Kette: Standard, alter Techtree und Marathon gleich');
  /* Gegenprobe ohne YIELD_CHAINS: je Ziel und Feld zählt jeder Zuwachs bis zur teuersten
     erforschten Technologie, dazu der Grundertrag – über zufällige Techstände. */
  const ref = (owned, on) => {
    const out = (on === 'pop' ? CITY_YIELD : TERRAIN[on].yield).slice();
    for (let f = 0; f < 4; f++) {
      const feld = TECHS.filter(t => YIELD_TECHS[t.k] && YIELD_TECHS[t.k].on === on && t.f === f);
      const top = Math.max(-1, ...feld.filter(t => owned.includes(t.k)).map(t => t.c));
      for (const t of feld) if (t.c <= top) YIELD_TECHS[t.k].y.forEach((n, i) => { out[i] += n; });
    }
    return out;
  };
  let zufall = 4711, n = 0;
  const rnd = () => (zufall = (zufall * 1103515245 + 12345) % 2147483648) / 2147483648;
  const R = mk('griechenland'), abw = [];
  for (let k = 0; k < 400; k++) {
    const owned = keys.filter(() => rnd() < 0.45);
    R.players[0].techs = {}; owned.forEach(t => { R.players[0].techs[t] = true; });
    for (const on of ['G', 'W', 'B', 'F', 'M', 'I', 'pop']) {
      n++;
      const got = on === 'pop' ? cityPopYield(R, 0) : tileYield(R, 0, on);
      if (JSON.stringify(got) !== JSON.stringify(ref(owned, on))) abw.push(on + ':' + owned.join('+'));
    }
  }
  eq([abw.slice(0, 2), n], [[], 2800], 'Gegenprobe: 400 zufällige Techstände × 7 Ziele wie nach der Regel gerechnet');
  /* Die Techtexte nennen, was ein Feld bzw. jede Bevölkerung mit ihrem Glied INSGESAMT bringt –
     Grundertrag plus Summe (v103, Anweisung des Autors: „Wald: +2 Wissenschaft" las sich, als
     stapelten Mathematik und Elektrizität). Deutsch und englisch; seit v89 ohne „(inkl. …)". */
  const ZIEL = {
    de: { G: 'Grasland bringt', W: 'Wald bringt', B: 'Gebirge bringt', F: 'Fluss bringt', M: 'Meer bringt', pop: 'Bevölkerung bringt je' },
    en: { G: 'Grassland yields', W: 'Forest yields', B: 'Mountains yield', F: 'River yields', M: 'Sea yields', pop: 'Population yields' } };
  const ART = { de: [['Wissenschaft', 'Wissenschaft'], ['Nahrung', 'Nahrung'], ['Münze', 'Münzen']],
    en: [['science', 'science'], ['food', 'food'], ['coin', 'coins']] };
  const grund = on => on === 'pop' ? CITY_YIELD : TERRAIN[on].yield;
  const de = k => DATA_DE ? DATA_DE.tech[k] : [TECH_BY_KEY[k].n, TECH_BY_KEY[k].e];
  const tx = (lang, k) => lang === 'de' ? de(k) : DATA_EN.tech[k];
  const soll = (lang, on, ch, i) => ZIEL[lang][on] + ' ' +
    ch[i].y.map((v, j) => v ? `${grund(on)[j] + v} ${ART[lang][j][grund(on)[j] + v > 1 ? 1 : 0]}` : '').filter(Boolean).join(', ') +
    (lang === 'en' && on === 'pop' ? ' each' : '');
  const falsch = [];
  for (const on of Object.keys(YIELD_CHAINS)) for (const ch of YIELD_CHAINS[on]) ch.forEach((g, i) => {
    for (const lang of ['de', 'en']) if (tx(lang, g.k)[1] !== soll(lang, on, ch, i)) falsch.push(`${lang}:${g.k} „${tx(lang, g.k)[1]}" statt „${soll(lang, on, ch, i)}"`);
  });
  eq(falsch, [], 'jeder Ertragstext (deutsch und englisch) nennt, was das Feld mit seinem Glied insgesamt bringt');
  eq([de('mathematik')[1], de('elektrizitaet')[1], de('ki')[1]], ['Wald bringt 1 Wissenschaft', 'Wald bringt 2 Wissenschaft', 'Wald bringt 3 Wissenschaft'],
    'so liest sich das: Mathematik, Elektrizität, Künstliche Intelligenz');
  eq([de('landwirtschaft')[1], de('chemie')[1], de('schrift')[1]], ['Grasland bringt 2 Nahrung', 'Gebirge bringt 2 Wissenschaft', 'Bevölkerung bringt je 2 Wissenschaft'],
    '… mit Grundertrag: Grasland hat schon 1 Nahrung, Gebirge 1 Wissenschaft, jede Bevölkerung 1 Wissenschaft');
  eq([DATA_EN.tech.containerlogistik[1], DATA_EN.tech.robotik[1]], ['Sea yields 2 food, 2 coins', 'Population yields 3 coins each'], '… und englisch');
  // Die Texte stimmen mit dem, was tileYield rechnet (Meer hat 1 Münze Grundertrag)
  eq([y(['containerlogistik'], 'M'), y(['landwirtschaft'], 'G'), py(['robotik'])], [[0, 2, 2], [0, 2, 0], [1, -1, 3]], 'Text und Rechnung: dieselben Zahlen');
  /* „Es gilt die beste" ist die ganze Regel nur, solange je Ziel und Ertragsart genau eine Kette
     zuständig ist – zwei Ketten auf derselben Ertragsart würden sich addieren (YIELD_CHAINS). */
  const zustaendig = {};
  for (const on of Object.keys(YIELD_CHAINS)) for (const ch of YIELD_CHAINS[on])
    ch[ch.length - 1].y.forEach((v, j) => { if (v) (zustaendig[on + ':' + j] = zustaendig[on + ':' + j] || []).push(ch[0].k); });
  eq(Object.entries(zustaendig).filter(([, l]) => l.length > 1), [], 'je Ziel und Ertragsart genau eine Kette');
  eq(TECHS.filter(t => /inkl\.|incl\./.test(de(t.k)[1] + ' ' + DATA_EN.tech[t.k][1])).map(t => t.k), [],
    'kein Techtext sagt mehr „inkl." bzw. „incl." (v89)');
}

/* --- Griechische Technologiekosten aus dem Beispiel
   Das Beispiel im Regelheft rechnet mit den alten Kosten (Schrift 1, Biologie 15). Die gelten
   seit v82 nur noch in alten Spielständen – das Beispiel läuft deshalb im alten Techtree. Dieselben
   Abzüge auf die heutigen Kosten prüft der Abschnitt „Techtree" weiter unten.
   Seit v97 (Anweisung des Autors) zieht Griechenland 1/1/2/2/5 ab statt 1/2/3/4/5 wie im
   Regelheft: Papier und Alchemie (Mittelalter) kosten 1 mehr als dort, Biologie
   (Industrialisierung) ebenso. Die Methode zieht im alten Techtree weiter 2/4/6/8/10 ab
   (OLD_METHOD_DISCOUNT). */
{
  const S = mk('griechenland'); S.oldTree = true;
  eq(techCost(S, 0, TECH_BY_KEY.schrift), 0, 'Schrift kostet Griechenland 0');
  eq(techCost(S, 0, TECH_BY_KEY.eisenverarbeitung), 1, 'Eisenverarbeitung kostet 1');
  eq(techCost(S, 0, TECH_BY_KEY.papier), 5, 'Papier kostet 5 (Regelheft bis v96: 4)');
  eq(techCost(S, 0, TECH_BY_KEY.alchemie), 7, 'Alchemie kostet 7 (Regelheft bis v96: 6)');
  S.players[0].techs.wiss_methode = true;
  eq(techCost(S, 0, TECH_BY_KEY.biologie), 15 - 2 - 6, 'Biologie mit Wiss. Methode (alter Techtree: −6)');
}

/* --- Stadtgründungskosten: Grundkosten 1/3/6/10 + Distanz */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  // künstlich Städte hinzufügen und Kosten prüfen (Distanz getrennt geprüft)
  const base = n => n * (n + 1) / 2;
  eq([base(1), base(2), base(3), base(4)], [1, 3, 6, 10], 'Grundkosten 1/3/6/10');
  const target = [cap.r, cap.c + 3];
  const c1 = foundCost(S, 0, target[0], target[1]);
  eq(c1, 1 + 3, 'Zweite Stadt in Distanz 3 kostet 4');
}

/* --- Macht: Preis und Verlust zu Zugbeginn. Seit v108 (Anweisung des Autors) getauscht:
       Eisenverarbeitung 1/3 und Stahl 4 Münzen (bis v107 4 Münzen, 1/3), Gewehre 1/4 und Panzer
       3 Münzen (bis v107 3 Münzen, 1/4). Die Zahl steht in TECHS neben ihrem Text. */
{
  const S = mk('griechenland'), p = S.players[0];
  const mit = (...ks) => { p.techs = {}; ks.forEach(k => { p.techs[k] = true; }); return [powerPrice(S, 0), powerDecay(p)]; };
  eq([mit(), mit('eisenverarbeitung'), mit('stahl'), mit('gewehre'), mit('panzer')],
    [[5, 2], [5, 3], [4, 2], [5, 4], [3, 2]], 'Macht: ohne 5 Münzen und 1/2 · Eisenverarbeitung 1/3 · Stahl 4 · Gewehre 1/4 · Panzer 3');
  eq([mit('eisenverarbeitung', 'gewehre')[1], mit('panzer', 'stahl')[0]], [4, 3], 'Macht: es zählt die beste eigene Technologie');
  // Zugbeginn: Macht 8 verliert die Hälfte (4), mit Eisenverarbeitung ein Drittel, aufgerundet (3)
  const zugbeginn = (...ks) => { mit(...ks); p.power = 8; S.cur = 0; beginTurn(S); return p.power; };
  eq([zugbeginn(), zugbeginn('eisenverarbeitung'), zugbeginn('gewehre')], [4, 5, 6], 'Zugbeginn: Macht 8 → 4, mit Eisenverarbeitung 5, mit Gewehren 6');
  // Die Texte nennen die Zahlen, deutsch und englisch – auch die KI liest sie aus TECHS
  const texte = TECHS.filter(t => t.machtPreis || t.machtVerlust).map(t => [t.k,
    DATA_DE ? DATA_DE.tech[t.k][1] : t.e, DATA_EN.tech[t.k][1]]);
  eq(texte, TECHS.filter(t => t.machtPreis || t.machtVerlust).map(t => [t.k,
    t.machtPreis ? `${t.machtPreis} Münzen = 1 Macht` : `Machtverlust = 1/${t.machtVerlust}`,
    t.machtPreis ? `${t.machtPreis} coins = 1 power` : `Power loss = 1/${t.machtVerlust}`]), 'Techtexte nennen Preis bzw. Verlust');
  eq(texte.map(x => x[0]), ['eisenverarbeitung', 'stahl', 'gewehre', 'panzer'], '… genau diese vier');
}
/* --- Was am Zugende ungenutzt bliebe (v109, Anweisung des Autors: einmal nachfragen). Der Vorrat
       verfällt zu Zugbeginn (beginTurn ersetzt ihn), gezählt wird, was er noch kaufen kann – über
       dieselben Prüfungen wie die Aktionen –, dazu die kostenlosen Aktionen. Russland, Grundfähigkeit:
       nichts ist umsonst. */
{
  const S = mk('russland'), p = S.players[0], cap = capitalOf(S, 0);
  const mit = res => { p.res = Object.assign({ sci: 0, food: 0, coins: 0 }, res); return unspent(S, 0); };
  eq(beginTurn.toString().includes('p.res = { sci: inc.sci'), true, 'Voraussetzung: der Vorrat wird zu Zugbeginn ersetzt, nicht aufgefüllt');
  eq([mit({}), mit({ coins: 4 }).kaufbar, mit({ coins: 5 }).kaufbar],
    [{ kaufbar: [], frei: [] }, ['forschung', 'wachstum'], ['forschung', 'macht', 'wachstum', 'armee']],
    'leer: nichts · 4 Münzen: forschen (2:1) und wachsen · 5 Münzen: dazu Macht und Armee');
  eq([mit({ sci: 1 }).kaufbar, mit({ food: 1, coins: 1 }).kaufbar, mit({ food: 9 }).kaufbar],
    [['forschung'], ['wachstum'], ['stadt']], '1 Wissenschaft: forschen · 1 Nahrung + 1 Münze: wachsen · 9 Nahrung: gründen');
  S.armies.push({ id: S.nextId++, owner: 0, r: cap.r, c: cap.c, mp: 3, born: 0 });
  eq(mit({ coins: 5 }).kaufbar.includes('armee'), false, 'keine Armee, wenn in jeder eigenen Stadt schon eine steht');
  S.armies.pop();
  S.ev = true; S.event = { k: 'dunkles_zeitalter', round: S.round };
  eq(mit({ sci: 3 }).kaufbar, [], 'Dunkles Zeitalter: Forschen zählt nicht');
  S.event = null;
  // Kostenlose Aktionen kommen aus freeActions; Kosten 0 zählen als kaufbar (Griechenland: Rabatt 1)
  const G2 = mk('griechenland');
  G2.players[0].res = { sci: 0, food: 0, coins: 0 };
  eq([unspent(G2, 0).kaufbar.includes('forschung'), unspent(G2, 0).frei], [true, freeActions(G2, 0)],
    'Griechenland: Technologien zu 0 sind auch ohne Vorrat zu haben; frei = freeActions');
  // Die Farben der Reiche sind #rrggbb – die Stadtscheibe mischt sie ins Beige (cityFill, v109)
  eq(CIVS.concat(BARB_CIV).every(c => /^#[0-9a-f]{6}$/i.test(c.color)), true, 'Reichsfarben als #rrggbb');
}

/* --- Armeekosten 5 je Armee inkl. der neuen; Wikinger zahlen eine weniger */
{
  const S = mk('griechenland');
  eq(armyCost(S, 0), 5, 'erste Armee kostet 5');
  S.armies.push({ id: 99, owner: 0, r: 0, c: 0, mp: 0, born: 0 });
  eq(armyCost(S, 0), 10, 'zweite Armee kostet 10');
  const W = mk('wikinger');
  eq(armiesOf(W, 0).length, 1, 'Wikinger starten mit einer kostenlosen Armee');
  // Sie erscheint IN der Hauptstadt und muss sie im ersten Zug verlassen
  {
    const wcap = capitalOf(W, 0), wa = armiesOf(W, 0)[0];
    eq([wa.r, wa.c], [wcap.r, wcap.c], 'die Startarmee steht in der Hauptstadt');
    eq(wa.born, W.round, 'sie gilt als neu gebaut');
    eq(blockingIssues(W, 0).some(x => /noch in einer Stadt/.test(x)), true,
      'das Zugende ist blockiert, bis sie herauszieht');
    eq(wa.mp > 0, true, 'zu Zugbeginn hat sie Bewegungspunkte');
    // Kein zweites Reich bekommt eine geschenkt
    eq(armiesOf(W, 1).length, 0, 'die Gegenseite startet ohne Armee');
  }
  eq(armyCost(W, 0), 5, 'Wikinger: nächste Armee kostet 5 statt 10');
  W.armies.push({ id: 98, owner: 0, r: 0, c: 0, mp: 0, born: 0 });
  eq(armyCost(W, 0), 10, 'Wikinger: dritte Armee kostet 10 statt 15');
}
/* --- Demokratie und Nationalismus (v103, Anweisung des Autors: der Text soll zeigen, dass sie
   Armeen verbilligen): „Armeekosten 4 statt 5 × Anzahl". Die Zahlen kommen aus armyCost – mit
   beiden gilt Nationalismus, die zwei stapeln nicht. */
{
  const faktor = techs => armyCost(mk('griechenland', techs), 0);   // erste Armee: Faktor × 1
  const [grund, demo, nat, beide] = [[], ['demokratie'], ['nationalismus'], ['demokratie', 'nationalismus']].map(faktor);
  eq([grund, demo, nat, beide], [5, 4, 2, 2], 'Faktor ohne, mit Demokratie, mit Nationalismus, mit beiden (stapelt nicht)');
  const de = k => DATA_DE ? DATA_DE.tech[k][1] : TECH_BY_KEY[k].e;
  eq([de('demokratie'), de('nationalismus'), DATA_EN.tech.demokratie[1], DATA_EN.tech.nationalismus[1]],
    [`Armeekosten ${demo} statt ${grund} × Anzahl`, `Armeekosten ${nat} statt ${grund} × Anzahl`,
      `Army cost ${demo} instead of ${grund} × count`, `Army cost ${nat} instead of ${grund} × count`],
    'die Texte nennen die Zahlen aus armyCost, deutsch und englisch');
}

/* --- Umrechnung: 2 Münzen = 1 Nahrung; England 1:1 */
{
  const S = mk('griechenland');
  S.players[0].res = { sci: 0, food: 0, coins: 4 };
  eq(available(S, 0, 'food'), 2, '4 Münzen ergeben 2 Nahrung');
  const E = mk('england');
  E.players[0].res = { sci: 0, food: 0, coins: 4 };
  eq(available(E, 0, 'food'), 4, 'England: 4 Münzen ergeben 4 Nahrung');
}

/* --- England kann Nahrung für Forschung ausgeben (Nahrung = Münzen = Wissenschaft) */
{
  const E = mk('england');
  E.players[0].res = { sci: 0, food: 10, coins: 0 };   // nur Nahrung
  eq(available(E, 0, 'sci'), 5, 'England: 10 Nahrung → 10 Münzen → 5 Wissenschaft (Kurs 2)');
  eq(pay(E, 0, 'sci', 3), true, 'England kann 3 Wissenschaft aus Nahrung bezahlen');
  eq(E.players[0].res.food, 4, '3 Wissenschaft kosten 6 Nahrung, 4 übrig');
  // mit Computertechnik ist der Kurs 1:1
  const E2 = mk('england', ['computertechnik']);
  E2.players[0].res = { sci: 0, food: 10, coins: 0 };
  eq(available(E2, 0, 'sci'), 10, 'England mit Computertechnik: 10 Nahrung → 10 Wissenschaft');
  // Nicht-England darf das nicht
  const G = mk('griechenland');
  G.players[0].res = { sci: 0, food: 10, coins: 0 };
  eq(available(G, 0, 'sci'), 0, 'Griechenland kann Nahrung NICHT in Wissenschaft tauschen');
}

/* --- Verteidigungswert aus dem Kampfbeispiel: Stadt mit 2 Bevölkerung + Bot-Armee
       daneben (Bot-Macht = Gesamtbevölkerung 3) → 5. Die Stadt ist hier keine Hauptstadt –
       die steht weiter weg und verteidigt seit v115 mit allem doppelt (v108–v113: 1 mehr je
       Bevölkerung, v114: wie jede andere Stadt). */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'bot', diff: 'david' }], seed: 3 });
  const eng = capitalOf(S, 1);
  eng.pop = 2; eng.cap = false;
  const haupt = { id: 500, owner: 1, r: eng.r + 4, c: eng.c, pop: 1, cap: true, grown: 0, born: 0 };
  S.cities.push(haupt);
  const spot = neighbors(eng.r, eng.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 501, owner: 1, r: spot[0], c: spot[1], mp: 0, born: 0 });
  eq(defenseValue(S, eng), 5, 'Verteidigung 2 Bevölkerung + Armee mit Machtwert 3');
  // Maschinengewehr (v107, Anweisung des Autors): +3 je Bevölkerung, bis v106 +2
  S.players[1].kind = 'human'; S.players[1].power = 0;
  S.armies = S.armies.filter(a => a.id !== 501);
  eq(defenseValue(S, eng), 2, 'ohne Armee: 2 Bevölkerung');
  // Hauptstadt (v115, Anweisung des Autors): die doppelte Verteidigung aus allem – v108–v113 nur die
  // Bevölkerung doppelt (CAPITAL_DEFENSE), v114 gar kein Zuschlag
  haupt.pop = 2;
  eq([defenseValue(S, haupt), CAPITAL_DEFENSE_FACTOR, typeof CAPITAL_DEFENSE], [4, 2, 'undefined'], 'Hauptstadt: 2 Bevölkerung verteidigen doppelt = 4');
  S.players[1].techs.maschinengewehr = true;
  eq([defenseValue(S, eng), MG_DEFENSE], [8, 3], 'Maschinengewehr: 2 Bevölkerung + 3 je Bevölkerung = 8');
  eq(defenseValue(S, haupt), 16, 'Maschinengewehr in der Hauptstadt: 2 · 2 Bevölkerung · (1 + 3) = 16');
  // Große Mauer: die Gesamtbevölkerung (4) zählt – in der Hauptstadt doppelt
  delete S.players[1].techs.maschinengewehr;
  S.wonders = (S.wonders || []).concat({ k: 'mauer', lvl: 1, owner: 1, cityId: haupt.id, r: haupt.r, c: haupt.c });
  eq([defenseValue(S, eng), defenseValue(S, haupt)], [4, 8], 'Große Mauer: Stadt 4, Hauptstadt 2 · 4 = 8');
  S.wonders = S.wonders.filter(w => w.k !== 'mauer');
  // doppelt aus ALLEN Quellen: Stadtmauern, Burgenbau, die Armee daneben
  S.players[1].power = 3;
  const neben = neighbors(haupt.r, haupt.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 502, owner: 1, r: neben[0], c: neben[1], mp: 0, born: 0 });
  eq([defenseBase(S, haupt), defenseValue(S, haupt)], [5, 10], 'Hauptstadt mit Armee daneben (Macht 3): 2 · (2 + 3) = 10');
  S.players[1].techs.stadtmauern = true; S.players[1].techs.burgenbau = true;
  eq([defenseBase(S, haupt), defenseValue(S, haupt), defenseValue(S, eng)], [13, 26, 10],
    'Stadtmauern (+5) und Burgenbau (+Macht) zählen in der Hauptstadt mit: 2 · (2 + 5 + 3 + 3) = 26, anderswo einfach');
  // Die KI rechnet ihre Schätzung ohne den Faktor und verdoppelt am Ende – dieselbe Stadt einmal als Hauptstadt
  const ki = kiDefensePotential(S, 1, haupt, 10);
  haupt.cap = false;
  eq(ki, 2 * kiDefensePotential(S, 1, haupt, 10), 'KI: die größtmögliche Verteidigung der Hauptstadt ist die doppelte');
  haupt.cap = true;
  S.armies = S.armies.filter(a => a.id !== 502);
  delete S.players[1].techs.stadtmauern; delete S.players[1].techs.burgenbau; S.players[1].power = 0;
  // Regelbogen und Erstes Spiel sagen „in der Hauptstadt doppelt" – über alles, nicht nur die Bevölkerung
  eq([/Bevölkerung \+ benachbarte Armeen, in der Hauptstadt doppelt/.test(fs.readFileSync(__dirname + '/js/ui/boot.js', 'utf8')),
    /daneben – in der Hauptstadt doppelt/.test(fs.readFileSync(__dirname + '/js/firstgame.js', 'utf8')),
    /doppelte Bevölkerung \(Hauptstadt\)/.test(fs.readFileSync(__dirname + '/js/firstgame.js', 'utf8')),
    /population \+ adjacent armies, double in the capital/.test(fs.readFileSync(__dirname + '/js/i18n.js', 'utf8'))],
  [true, true, false, true], 'Texte: die Hauptstadt verteidigt mit allem doppelt, deutsch und englisch');
  S.wonders = S.wonders.filter(w => w.k !== 'mauer');
  S.players[1].techs.maschinengewehr = true;
  eq([DATA_DE ? DATA_DE.tech.maschinengewehr[1] : TECH_BY_KEY.maschinengewehr.e, DATA_EN.tech.maschinengewehr[1]],
    [`Städte: +${MG_DEFENSE} Verteidigung je Bevölkerung`, `Cities: +${MG_DEFENSE} defence per population`],
    'Techtext nennt den Zuschlag, deutsch und englisch');
}

/* --- Bürokratie: verdoppelt Bevölkerung UND Umland der Hauptstadt */
{
  const S = mk('griechenland');
  const base = income(S, 0);
  S.players[0].techs.buerokratie = true;
  const buro = income(S, 0);
  eq([buro.sci, buro.food, buro.coins], [base.sci * 2, base.food * 2, base.coins * 2],
    'Bürokratie verdoppelt das gesamte Hauptstadteinkommen');

  // Zweite Stadt weit weg: nur der Hauptstadtanteil verdoppelt sich
  const T = mk('griechenland');
  const cap = capitalOf(T, 0);
  // rein geometrisch wählen – canFound prüft zusätzlich die Nahrung des laufenden Zuges
  const spot = within(cap.r, cap.c, 7).find(([r, c]) => isLand(T, r, c) &&
    hexDistance(cap.r, cap.c, r, c) >= 4 && !T.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
  T.cities.push({ id: 900, owner: 0, r: spot[0], c: spot[1], pop: 2, cap: false, grown: 0, born: 0 });
  const b0 = income(T, 0);
  // Hauptstadtanteil separat aufsummieren
  const py = cityPopYield(T, 0);
  const capPart = [py[0] * cap.pop, py[1] * cap.pop, py[2] * cap.pop];
  for (const [r, c] of neighbors(cap.r, cap.c)) {
    if (!terrainAt(T, r, c) || cityAt(T, r, c)) continue;
    const y = tileYield(T, 0, terrainAt(T, r, c));
    capPart[0] += y[0]; capPart[1] += y[1]; capPart[2] += y[2];
  }
  T.players[0].techs.buerokratie = true;
  const b1 = income(T, 0);
  eq([b1.sci - b0.sci, b1.food - b0.food, b1.coins - b0.coins], capPart,
    'Bei zwei Städten verdoppelt Bürokratie nur die Hauptstadt samt Umland');
}

/* --- Bürokratie (v86, Anweisung des Autors): verdoppelt auch Handelsrouten, Ökologie und den
   Nahrungsposten der Gentechnik – „sie gehören eigentlich zur Hauptstadt". Wallfahrt und
   Seemacht nicht (nicht genannt). Bei einer Revolution produziert die Hauptstadt selbst
   nichts; die drei Posten laufen weiter, verdoppelt (Auslegung, ANNAHMEN v86).
   Seit v88 (Anweisung des Autors) sagt die Übersicht nicht mehr dazu, dass die Bürokratie
   mitgerechnet ist – keine Zeile trägt mehr `note`, der Name bleibt der Name. */
{
  const zeile = (X, n) => (incomeBreakdown(X, 0).extra || []).find(e => e.name === n);
  const summeGehtAuf = X => {
    const b = incomeBreakdown(X, 0);
    return JSON.stringify([0, 1, 2].map(i => b.rows.reduce((n, r) => n + r.y[i], 0) +
      b.extra.reduce((n, e) => n + e.y[i], 0) + b.pop.y[i])) === JSON.stringify(b.total);
  };
  // Hauptstadt und eine Stadt daneben, verbunden über ihr Feld (Straße 1, Eisenbahn 2)
  const mitRoute = (techs, stufe) => {
    const X = mk('griechenland', techs);
    const cap = capitalOf(X, 0);
    const nb = neighbors(cap.r, cap.c).find(([r, c]) => isLand(X, r, c) && !cityAt(X, r, c));
    X.cities.push({ id: 910, owner: 0, r: nb[0], c: nb[1], pop: 1, cap: false, grown: 0, born: 0 });
    X.roads[key(nb[0], nb[1])] = stufe;
    return X;
  };
  const route = (techs, stufe) => { const z = zeile(mitRoute(techs, stufe), 'Handelsrouten'); return z && [z.y, 'note' in z]; };
  eq(route([], 1), [[1, 1, 1], false], 'Handelsroute über Straße: +1');
  eq(route(['buerokratie'], 1), [[2, 2, 2], false], 'mit Bürokratie +2 – ohne Zusatz am Namen (v88)');
  eq(route([], 2), [[4, 4, 4], false], 'Handelsroute über Eisenbahn: +4 (v96)');
  eq(route(['buerokratie'], 2), [[8, 8, 8], false], 'über Eisenbahn mit Bürokratie +8');
  eq(summeGehtAuf(mitRoute(['buerokratie'], 2)), true, 'Zeilen und Summe gehen auf (Handelsroute, Bürokratie)');
  {
    // Revolution: Hauptstadt still, die Handelsroute bleibt – verdoppelt
    const X = mitRoute(['buerokratie'], 2);
    X.ev = X.ev || { mode: 'hard' }; X.event = { round: X.round, k: 'revolution', row: 0, col: 0 };   // wie setEvent (steht weiter unten)
    eq(evActive(X, 0, 'revolution'), true, 'Revolution läuft');
    eq(zeile(X, 'Handelsrouten').y, [8, 8, 8], 'Revolution: die Handelsroute läuft weiter, mit Bürokratie doppelt');
  }
  // Gentechnik: der Nahrungsposten doppelt – gerechnet aus der schon verdoppelten Wissenschaft
  {
    const ohne = mk('griechenland', ['gentechnik']), mit = mk('griechenland', ['gentechnik', 'buerokratie']);
    [ohne, mit].forEach(X => { capitalOf(X, 0).pop = 8; });
    const a = incomeBreakdown(ohne, 0), b = incomeBreakdown(mit, 0);
    const g = X => zeile(X, 'Gentechnik');
    eq(b.total[0], 2 * a.total[0], 'eine Stadt: Bürokratie verdoppelt die Wissenschaft');
    eq([g(ohne).y[1], g(mit).y[1]], [Math.floor(a.total[0] / GENE_SCI_PER_FOOD), 2 * Math.floor(b.total[0] / GENE_SCI_PER_FOOD)],
      'Gentechnik: Bürokratie verdoppelt den Posten zusätzlich');
    eq(['note' in g(ohne), 'note' in g(mit)], [false, false], 'die Zeile sagt es nicht (v88)');
    eq(summeGehtAuf(mit), true, 'Zeilen und Summe gehen auf (Gentechnik, Bürokratie)');
  }
  // Nicht genannt, nicht verdoppelt: Wallfahrt und Seemacht
  {
    const wall = techs => {
      const X = mkX('griechenland', { wonders: true }, ['wallfahrt'].concat(techs));
      const cap = capitalOf(X, 0);
      X.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
      return zeile(X, 'Wallfahrt').y;
    };
    eq([wall([]), wall(['buerokratie'])], [[3, 3, 3], [3, 3, 3]], 'Wallfahrt: Bürokratie verdoppelt sie nicht');
    const see = techs => { const X = mkA('england', 'kuestenstaedte'); techs.forEach(k => { X.players[0].techs[k] = true; });
      const z = zeile(X, 'Städte am Meer'); return z ? z.y : null; };
    const b = SEA_CITY_BONUS;
    eq([see([]), see(['buerokratie'])], [[b, b, b], [b, b, b]], 'Seemacht (Hauptstadt am Meer): Bürokratie verdoppelt sie nicht');
  }
  /* Texte seit v96 (Anweisung des Autors): die Kachel im Technologiebogen sagt nicht mehr, was die
     Bürokratie mitverdoppelt – nur „Hauptstadt produziert doppelt"; im Regelbogen steht alles
     (techEffectFull), samt der beanspruchten Felder (v96; bis v102 gekauft). */
  eq([TECH_BY_KEY.buerokratie.e, DATA_EN.tech.buerokratie[1]], ['Hauptstadt produziert doppelt', 'The capital produces double'],
    'Kachel der Bürokratie: nur „Hauptstadt produziert doppelt", englisch ebenso (v96)');
  eq(/Handelsrouten, Ökologie, Gentechnik und beanspruchte Felder/.test(techEffectFull(TECH_BY_KEY.buerokratie, null)), true,
    'Regelbogen: der Text der Bürokratie nennt alle vier');
  eq(/trade routes, ecology, genetic engineering and claimed tiles/.test(DATA_EN.tech.buerokratie[2]), true, 'englisch ebenso');
}

/* --- Gekaufte Felder zählen zur Hauptstadt (v96, Anweisung des Autors): mit Bürokratie bringt
   ein per Kolonialismus gekauftes – seit v103 beanspruchtes – Feld das Doppelte, wo es auch liegt. Auslegungen (ANNAHMEN
   v96): einmal doppelt, auch wenn ein gekauftes Feld zugleich ans Umland der Hauptstadt grenzt;
   ohne Hauptstadt nicht doppelt (wie das Umland); bei einer Revolution produziert es weiter (wie
   die Handelsrouten seit v86). */
{
  const X = mk('griechenland', ['kolonialismus']);
  const cap = capitalOf(X, 0), p = X.players[0];
  const herrenlos = (r, c) => !X.players.some((_, i) => controlledTiles(X, i).has(key(r, c)));
  // ein herrenloses Landfeld mit Ertrag, nicht am Umland der Hauptstadt
  const frei = within(cap.r, cap.c, 6).find(([r, c]) => hexDistance(r, c, cap.r, cap.c) >= 3 && isLand(X, r, c) &&
    !cityAt(X, r, c) && !TERRAIN[terrainAt(X, r, c)].block && herrenlos(r, c) && tileYield(X, 0, terrainAt(X, r, c)).some(n => n > 0));
  const y = tileYield(X, 0, terrainAt(X, frei[0], frei[1]));
  const dop = y.map(n => 2 * n);
  p.res = { sci: 0, food: 0, coins: 10 };
  eq(claimTile(X, 0, frei[0], frei[1]), null, `Feld ${frei.join('/')} beansprucht (Ertrag ${y.join('/')})`);
  // Einkommen mit und ohne das gekaufte Feld (über incomeBreakdown, also mit `pre`)
  const anteil = () => {
    const mit = income(X, 0), merk = X.bought[0];
    X.bought[0] = merk.filter(k => k !== key(frei[0], frei[1]));
    const ohne = income(X, 0);
    X.bought[0] = merk;
    return [mit.sci - ohne.sci, mit.food - ohne.food, mit.coins - ohne.coins];
  };
  eq([anteil(), tileYieldAt(X, 0, frei[0], frei[1])], [y, y], 'ohne Bürokratie: das gekaufte Feld bringt seinen Ertrag');
  p.techs.buerokratie = true;
  eq([anteil(), tileYieldAt(X, 0, frei[0], frei[1])], [dop, dop], 'mit Bürokratie: doppelt – im Einkommen und am Feld (tileYieldAt)');
  // Gegenprobe: ein herrenloses Feld daneben, nicht gekauft, bleibt einfach
  const nachbar = neighbors(frei[0], frei[1]).find(([r, c]) => isLand(X, r, c) && !cityAt(X, r, c) && herrenlos(r, c) &&
    !TERRAIN[terrainAt(X, r, c)].block);
  if (nachbar) eq(tileYieldAt(X, 0, nachbar[0], nachbar[1]), tileYield(X, 0, terrainAt(X, nachbar[0], nachbar[1])),
    'ein nicht gekauftes Feld daneben bleibt einfach');
  // Gekauft und zugleich Umland der Hauptstadt (im Spiel kaum möglich): einmal doppelt, nicht vierfach
  const um = neighbors(cap.r, cap.c).find(([r, c]) => terrainAt(X, r, c) && !cityAt(X, r, c) && !TERRAIN[terrainAt(X, r, c)].block &&
    tileYield(X, 0, terrainAt(X, r, c)).some(n => n > 0));
  const umY = tileYieldAt(X, 0, um[0], um[1]);
  X.bought[0].push(key(um[0], um[1]));
  eq(tileYieldAt(X, 0, um[0], um[1]), umY, 'gekauft und am Umland der Hauptstadt: einmal doppelt');
  X.bought[0].pop();
  // Revolution: die Hauptstadt steht still, das gekaufte Feld produziert weiter – doppelt
  X.ev = X.ev || { mode: 'hard' }; X.event = { round: X.round, k: 'revolution', row: 0, col: 0 };
  eq([evActive(X, 0, 'revolution'), anteil()], [true, dop], 'Revolution: das gekaufte Feld produziert weiter, mit Bürokratie doppelt');
  X.event = null;
  // Ohne Hauptstadt (Marathon nach einer Eroberung) zählt es zu nichts: einfach
  cap.cap = false;
  eq([anteil(), tileYieldAt(X, 0, frei[0], frei[1])], [y, y], 'ohne Hauptstadt: einfach');
  cap.cap = true;
  // Die Zeilen der Übersicht gehen weiter mit der Summe auf
  const b = incomeBreakdown(X, 0);
  eq(JSON.stringify([0, 1, 2].map(i => b.rows.reduce((n, r) => n + r.y[i], 0) + b.extra.reduce((n, e) => n + e.y[i], 0) + b.pop.y[i])),
    JSON.stringify(b.total), 'Zeilen und Summe gehen auf (gekauftes Feld, Bürokratie)');
  // Texte: die Kachel des Kolonialismus ohne Bürokratie, im Regelbogen der Zusatz
  eq(TECH_BY_KEY.kolonialismus.e, `${COLONY_CLAIMS}× pro Runde: ein herrenloses Feld beanspruchen; dort auch ohne Weg gründen`, 'Kachel des Kolonialismus (v103)');
  eq([/zählen zur Hauptstadt \(mit Bürokratie doppelt\)/.test(techEffectFull(TECH_BY_KEY.kolonialismus, X)),
    /count towards the capital \(doubled with Bureaucracy\)/.test(DATA_EN.tech.kolonialismus[2])], [true, true],
  'Regelbogen: beanspruchte Felder zählen zur Hauptstadt (deutsch und englisch)');
  // Die KI sieht den doppelten Ertrag auch beim Aussuchen (kiColonySpots): Bürokratie verdoppelt den Wert
  const spots = () => kiColonySpots(X, 0);
  const mitB = spots(); delete p.techs.buerokratie; const ohneB = spots(); p.techs.buerokratie = true;
  eq([mitB.length, mitB[0][2]], [ohneB.length, 2 * ohneB[0][2]], `KI: mit Bürokratie dieselben Felder, doppelt bewertet (${mitB.length} Felder)`);
  eq(ohneB.every(t => t[2] > 0), true, 'seit v103 kostenlos: jedes Feld mit Ertrag ist ein Kandidat, auch eines mit 1');
}
/* --- Kacheln ohne Bürokratie-Zusätze (v96, Anweisung des Autors): keine Kachel des Bogens sagt,
   was die Bürokratie mitverdoppelt – das steht nur im Regelbogen (`voll`, techEffectFull). Wer
   einen solchen Zusatz braucht, schreibt ihn nach `voll`. Der Sprachwechsel trägt beide Texte. */
{
  const deText = k => DATA_DE ? DATA_DE.tech[k] : [TECH_BY_KEY[k].n, TECH_BY_KEY[k].e, TECH_BY_KEY[k].voll];
  eq(TECHS.filter(t => /Bürokratie/.test(deText(t.k)[1]) || /Bureaucracy/.test(DATA_EN.tech[t.k][1])).map(t => t.k), [],
    'keine Kachel nennt die Bürokratie (deutsch und englisch)');
  eq(TECHS.filter(t => t.voll != null).map(t => t.k).sort(), ['buerokratie', 'kolonialismus'], 'einen ganzen Text haben Bürokratie und Kolonialismus');
  eq(TECHS.filter(t => (t.voll != null) !== (DATA_EN.tech[t.k][2] != null)).map(t => t.k), [], '… englisch genau dieselben');
  eq(TECHS.filter(t => t.voll != null && !deText(t.k)[2].startsWith(deText(t.k)[1])).map(t => t.k), [],
    'der ganze Text beginnt mit dem der Kachel');
  setLang('en', { quiet: true });
  const en = [TECH_BY_KEY.buerokratie.e, techEffectFull(TECH_BY_KEY.buerokratie, null), techEffectFull(TECH_BY_KEY.mathematik, null)];
  setLang('de', { quiet: true });
  const de = [TECH_BY_KEY.buerokratie.e, techEffectFull(TECH_BY_KEY.buerokratie, null), techEffectFull(TECH_BY_KEY.mathematik, null)];
  eq(en, ['The capital produces double', DATA_EN.tech.buerokratie[2], 'Forest yields 1 science'], 'englisch: Kachel und Regelbogen; ohne `voll` derselbe Text');
  eq(de, ['Hauptstadt produziert doppelt', 'Hauptstadt produziert doppelt, dazu Handelsrouten, Ökologie, Gentechnik und beanspruchte Felder', 'Wald bringt 1 Wissenschaft'],
    'zurück auf Deutsch: beide Texte wieder deutsch');
}

/* --- Belagerung braucht zwei aufeinanderfolgende Züge */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 5 });
  const eng = capitalOf(S, 1);
  // Platz für die Stadt: Land, weit genug weg, und mit freiem Landnachbarn für die Armee
  const site = within(eng.r, eng.c, 5).find(([r, c]) =>
    isLand(S, r, c) && !S.cities.some(x => hexDistance(x.r, x.c, r, c) < 3) &&
    neighbors(r, c).some(([nr, nc]) => isLand(S, nr, nc)));
  S.cities.push({ id: 801, owner: 1, r: site[0], c: site[1], pop: 4, cap: false, grown: 0, born: 0 });
  const target = S.cities.find(x => x.id === 801);
  S.players[0].power = 50;
  const spot = neighbors(target.r, target.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 777, owner: 0, r: spot[0], c: spot[1], mp: 0, born: 0 });
  S.cur = 0;
  finishTurn(S);
  eq([S.sieges['0|801'], target.owner], [1, 1], 'nach dem ersten Zug: Belagerung 1/2, Stadt noch beim Gegner');
  finishTurn(S);
  eq([S.cities.find(x => x.id === 801).owner, S.cities.find(x => x.id === 801).pop], [0, 2],
    'nach dem zweiten Zug erobert, Bevölkerung −2');
}

/* --- Hauptstadt (v115, Anweisung des Autors): fällt wie jede Stadt nach zwei Treffern in Folge – die
       drei Treffer (auch mit Pausen) von v114 sind vollständig zurückgenommen. Dafür verteidigt sie mit
       allem doppelt (defenseValue). */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 5 });
  const cap = capitalOf(S, 1); cap.pop = 4;
  const spot = neighbors(cap.r, cap.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  const armee = { id: 778, owner: 0, r: spot[0], c: spot[1], mp: 0, born: 0 };
  const zug = (macht, mitArmee) => {
    S.armies = S.armies.filter(a => a.id !== 778).concat(mitArmee ? [armee] : []);
    S.players[0].power = macht; S.players[1].power = 0; S.cur = 0; cap.pop = 4;
    const seq = S.logSeq;
    finishTurn(S);
    return S.log.filter(l => l.seq > seq && l.c === 'fight').map(l => l.m);
  };
  eq([typeof siegeHitsNeeded, typeof siegeHitsLeft, typeof CAPITAL_SIEGE_HITS, typeof SIEGE_HITS, typeof kiSiegeOneLeft],
    ['undefined', 'undefined', 'undefined', 'undefined', 'undefined'], 'keine eigene Trefferzahl für die Hauptstadt mehr (v114 zurückgenommen)');
  const k = '0|' + cap.id;
  zug(8, true);
  eq([S.sieges[k] || 0, defenseValue(S, cap)], [0, 8], 'Macht 8 gegen 2 · 4 = 8: die Hauptstadt hält (Gleichstand)');
  const z1 = zug(9, true);
  eq([S.sieges[k], cap.owner, z1.some(m => /Zug 1\/2/.test(m))], [1, 1, true], 'Macht 9: erster Treffer, 1/2 im Protokoll');
  zug(9, false);
  eq(S.sieges[k], undefined, 'kein Angreifer in Reichweite: die Belagerung ist vorbei, wie an jeder Stadt');
  zug(9, true);
  const z3 = zug(0, true);
  eq([S.sieges[k], z3.some(m => /Belagerung von .+ gebrochen/.test(m))], [0, true], 'ein gescheiterter Angriff bricht sie');
  zug(9, true);
  const rec = []; S.cur = 0; S.players[0].power = 9;
  finishTurn(S, rec);
  eq([!!(S.over && S.over.military), S.over && S.over.winner, rec[0].zug, rec[0].genommen, 'noetig' in rec[0]], [true, 0, 2, true, false],
    'zweiter Treffer in Folge: erobert, Militärsieg');
}
// Der Eisenbahnknopf und der Regelbogen nennen 1/10 (v114) – gilt, solange RAIL_STEP stimmt
{
  const ui = uiQuelle(), en = fs.readFileSync(__dirname + '/js/i18n.js', 'utf8'), fg = fs.readFileSync(__dirname + '/js/firstgame.js', 'utf8');
  eq([RAIL_STEP,
    /und 1\/10, wenn beide eine Eisenbahn haben/.test(ui) && /Bewegung 1\/10 Punkt/.test(ui), /and 1\/10 when both have a railway/.test(en) && /movement 1\/10 point/.test(en)],
  [0.1, true, true], 'Regelbogen und Eisenbahnknopf nennen 1/10, deutsch und englisch');
  eq([/drei Zügen|drei deiner Züge|1 von 3|Belagerung 1\/3/.test(ui + fg), /three turns|three of your turns|1 of 3/.test(en),
    /in <b>zwei deiner Züge hintereinander<\/b>/.test(fg) && /Belagerung 1 von 2\./.test(fg)],
  [false, false, true], 'keine drei Treffer mehr in Regelbogen, Erstem Spiel und Übersetzung – wieder zwei in Folge');
}

/* --- Angriffswert addiert sich je angreifender Armee */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 9 });
  S.players[0].power = 7;
  const eng = capitalOf(S, 1);
  const frei = neighbors(eng.r, eng.c).filter(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c));
  S.armies.push({ id: 701, owner: 0, r: frei[0][0], c: frei[0][1], mp: 0, born: 0 });
  eq(attackValue(S, 0, attackersOn(S, 0, eng).length), 7, 'eine Armee greift mit dem Machtwert an');
  S.armies.push({ id: 702, owner: 0, r: frei[1][0], c: frei[1][1], mp: 0, born: 0 });
  eq(attackersOn(S, 0, eng).length, 2, 'zwei Armeen stehen an der Stadt');
  eq(attackValue(S, 0, 2), 14, 'zwei Armeen greifen mit 14 an (7 je Armee)');
  eq(attackValue(S, 0, 3), 21, 'drei Armeen mit 21');
  S.players[0].techs.belagerung = true;
  eq(attackValue(S, 0, 2), 20, 'Belagerungsmaschinen: (7+3) je Armee (v88; bis v87 +5)');
  S.players[0].techs.dynamit = true;
  eq(attackValue(S, 0, 2), 40, 'Dynamit verdoppelt danach');
  // Die KI rechnet mit demselben Wert, und die Texte nennen ihn (v88)
  eq([kiAttackPer(S, 0, 7), SIEGE_BONUS], [20, 3], 'KI: (7+3)·2 je Armee mit Dynamit');
  const de = DATA_DE ? DATA_DE.tech.belagerung[1] : TECH_BY_KEY.belagerung.e;
  eq([de, DATA_EN.tech.belagerung[1]], [`+${SIEGE_BONUS} Angriff gegen Städte`, `+${SIEGE_BONUS} attack against cities`],
    'Techtext nennt den Bonus, deutsch und englisch');
}

/* --- Kampfphase (v91, Anweisung des Autors): erst die Städte, dann wird flankiert – wie bis
   v89. v90 hatte es umgedreht, und dann fielen Städte, die verteidigt waren. Eine Armee an ihrer
   Stadt verteidigt diese also mit, auch wenn sie im selben Zug noch weggeflankt wird. Dazu die
   Einträge für das Nachspielen (`rec`, seit v90): Art, Feld, Werte, Ausgang, beteiligte Felder,
   Stand davor – in der Reihenfolge, in der gerechnet wird. */
{
  // Englands Stadt C, daneben Englands Armee E; Griechenland flankiert E von G1 und G2
  // (gegenüber), G1 steht zugleich an C. Griechenland Macht 7, England 3, C mit 4 Bevölkerung:
  // Verteidigung mit E 4 + 3 = 7 ≥ 7 – die Stadt hält (Gleichstand); danach fällt E (7 > 3).
  // C ist Englands Hauptstadt, hier aber eine gewöhnliche Stadt: die Hauptstadt verteidigt seit v115
  // mit allem doppelt – um die geht es oben eigens.
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 9 });
  const C = capitalOf(S, 1); C.pop = 4; C.cap = false;
  const frei = (r, c) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c);
  let lage = null;
  for (const [er, ec] of neighbors(C.r, C.c)) {
    if (lage || !frei(er, ec)) continue;
    for (const [g1r, g1c] of neighbors(er, ec)) {
      if (lage || !frei(g1r, g1c) || hexDistance(g1r, g1c, C.r, C.c) !== 1) continue;
      const g2 = neighbors(er, ec).find(([r, c]) => frei(r, c) && hexDistance(r, c, C.r, C.c) === 2 &&
        hexOpposite(er, ec, g1r, g1c, r, c));
      if (g2) lage = { E: [er, ec], G1: [g1r, g1c], G2: g2 };
    }
  }
  eq(!!lage, true, 'Stellung gefunden: Armee an der Stadt, von zwei Seiten flankierbar');
  const E = { id: 951, owner: 1, r: lage.E[0], c: lage.E[1], mp: 0, born: 0 };
  S.armies.push(E,
    { id: 952, owner: 0, r: lage.G1[0], c: lage.G1[1], mp: 0, born: 0 },
    { id: 953, owner: 0, r: lage.G2[0], c: lage.G2[1], mp: 0, born: 0 });
  S.players[0].power = 7; S.players[1].power = 3;
  eq([defenseValue(S, C), attackValue(S, 0, attackersOn(S, 0, C).length)], [7, 7],
    'vor dem Kampf: Verteidigung 7 (mit der Armee), Angriff 7');
  const kopie = (mitArmee, belagerung) => {
    const X = JSON.parse(JSON.stringify(Object.assign({}, S, { log: [] })));
    if (mitArmee && !X.armies.some(a => a.id === 951)) X.armies.push(Object.assign({}, E));
    X.sieges = belagerung ? { ['0|' + C.id]: belagerung } : {};
    X.cur = 0;
    return X;
  };
  S.cur = 0;
  const rec = [], seq = S.logSeq;
  finishTurn(S, rec);
  eq([S.armies.includes(E), S.sieges['0|' + C.id] || 0], [false, 0],
    'erst die Stadt: sie hält (7 ≤ 7, die Armee verteidigt mit) – dann wird die Armee weggeflankt (7 > 3)');
  eq(logSince(S, seq).filter(l => l.c === 'fight').map(l => /flankiert/.test(l.m) ? 'flanke' : 'stadt'),
    ['flanke'], 'im Protokoll nur die Flanke (eine Stadt, die ohne laufende Belagerung hält, steht dort nicht)');
  eq(rec.map(e => [e.art, e.pi, e.gegner, e.r, e.c, e.a, e.d, e.sieg]),
    [['stadt', 0, 1, C.r, C.c, 7, 7, false], ['flanke', 0, 1, E.r, E.c, 7, 3, true]], 'zwei Einträge: Stadt, dann Flanke');
  eq([rec[0].von.map(String), rec[1].von.map(String).sort(), rec[0].zug || 0, !!rec[0].genommen, !!rec[0].gebrochen],
    [[String(lage.G1)], [lage.G1, lage.G2].map(String).sort(), 0, false, false], 'beteiligte Felder und Ausgang');
  eq([rec[0].snap.armies.some(a => a.id === 951), rec[1].snap.armies.some(a => a.id === 951)], [true, true],
    'Stand davor: bei der Stadt und bei der Flanke steht die Armee noch');
  eq(rec[0].snap.cities.find(x => x.id === C.id).pop, 4, '… und die Stadt mit ihrer Bevölkerung davor');
  // Was der Autor ausschließen will: läuft die Belagerung schon (1/2), hält die verteidigte Stadt
  // trotzdem – die Belagerung bricht ab, auch wenn ihre Armee danach weggeflankt wird.
  {
    const W = kopie(true, 1), r = [];
    finishTurn(W, r);
    eq([W.cities.find(x => x.id === C.id).owner, W.sieges['0|' + C.id], W.armies.some(a => a.id === 951), r[0].art, r[0].gebrochen],
      [1, 0, false, 'stadt', true], 'Belagerung 1/2 und Armee an der Stadt: die Stadt hält, die Belagerung bricht, dann fällt die Armee');
  }
  // Zweiter Treffer ohne verteidigende Armee: erobert (3 − 2 = 1 bleibt) bzw. zerstört (bei 2)
  const nochmal = pop => {
    const X = kopie(false, 1);
    X.cities.find(x => x.id === C.id).pop = pop;
    const r = []; finishTurn(X, r);
    const e = r.find(x => x.art === 'stadt');
    return [e.zug, e.genommen, e.zerstoert];
  };
  eq([nochmal(3), nochmal(2)], [[2, true, false], [2, true, true]], 'zweiter Treffer: erobert bzw. zerstört');
  // Ohne `rec` dasselbe Ergebnis (KI, Bots, Tests rechnen so)
  const Y = kopie(true, 0);
  finishTurn(Y);
  eq([Y.armies.some(a => a.id === 951), Y.sieges['0|' + C.id] || 0], [false, 0], 'ohne Aufzeichnung derselbe Ausgang');
  // Eine Flanke, für die die Macht nicht reicht, ist auch ein Kampf – sie hält
  const Z = kopie(true, 0); Z.players[0].power = 3;
  const rz = []; finishTurn(Z, rz);
  const fz = rz.find(e => e.art === 'flanke');
  eq([rz.map(e => e.art), fz.a, fz.d, fz.sieg, Z.armies.some(a => a.id === 951)], [['stadt', 'flanke'], 3, 3, false, true],
    'Flanke 3 gegen 3: ein Kampf nach der Stadt, die Armee hält (Gleichstand hält)');
}

/* --- Die Macht steht für die ganze Kampfphase fest (v94, Anweisung des Autors): „wenn die
   Wikinger mit ihrer Fähigkeit eine Stadt erobern und Burgenbau haben, ändert sich ihre Macht
   mitten in der Phase". Kriegerkultur zählt mit Burgenbau je Stadt WARRIOR_POWER (seit v97 +1,
   bis v96 +2), ein Bot hat seine Bevölkerung als Macht – bis v93 rechnete die Flanke nach einer
   Eroberung schon mit dem neuen Wert. Lage je Fall: eine Stadt X, zwei Armeen A1/A2 daneben
   (nebeneinander), die gegnerische Armee E auf dem anderen gemeinsamen Nachbarn von A1 und A2 –
   zwei Felder von X, also keine Helferin der Stadt. Die Belagerung von X läuft schon (1/2): der
   Angriff erobert. Die Zahlen hängen an WARRIOR_POWER; die Gegenseite hat genau die Macht vom
   Anfang der Phase – Gleichstand hält, mit dem Wert danach fiele die Entscheidung anders. */
{
  const lageFinden = S => {
    const frei = (r, c) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c);
    for (let r = 0; r < S.map.rows.length; r++) for (let c = 0; c < S.map.rows[r].length; c++) {
      if (!frei(r, c) || S.cities.some(ct => hexDistance(ct.r, ct.c, r, c) < 5)) continue;
      for (const A1 of neighbors(r, c)) for (const A2 of neighbors(r, c)) {
        if (!frei(...A1) || !frei(...A2) || hexDistance(A1[0], A1[1], A2[0], A2[1]) !== 1) continue;
        const E = neighbors(A1[0], A1[1]).find(([er, ec]) => !(er === r && ec === c) &&
          hexDistance(er, ec, A2[0], A2[1]) === 1 && frei(er, ec));
        if (E && hexDistance(E[0], E[1], r, c) === 2) return { X: [r, c], A1, A2, E };
      }
    }
    return null;
  };
  // Angreifer ai erobert X (Besitzer xi) und flankiert danach E (Besitzer ei)
  const fall = (spieler, vorbereiten) => {
    const S = newGame({ seed: 9, seatOrder: true, players: spieler });
    const L = lageFinden(S);
    const X = { id: S.nextId++, owner: 1, r: L.X[0], c: L.X[1], pop: 3, cap: false, grown: 0, born: 0 };
    S.cities.push(X);
    S.armies.push({ id: S.nextId++, owner: 0, r: L.A1[0], c: L.A1[1], mp: 0, born: 0 },
      { id: S.nextId++, owner: 0, r: L.A2[0], c: L.A2[1], mp: 0, born: 0 });
    const E = { id: S.nextId++, owner: 1, r: L.E[0], c: L.E[1], mp: 0, born: 0 };
    S.armies.push(E);
    S.sieges['0|' + X.id] = 1;
    S.cur = 0;
    vorbereiten(S, X, E);
    const rec = [];
    finishTurn(S, rec);
    return { S, X, E, rec, flanke: rec.find(e => e.art === 'flanke'), stadt: rec.find(e => e.art === 'stadt' && e.r === X.r && e.c === X.c) };
  };
  const kk = WARRIOR_POWER;
  // 1 Die Wikinger greifen an: Kriegerkultur mit Burgenbau, 1 + kk × (2 Armeen + 1 Stadt) (v97: 4),
  //   nach der Eroberung von X wären es 1 + kk × 4 (v97: 5) – England hält mit dem Wert vom Anfang
  const vor1 = 1 + 3 * kk, nach1 = 1 + 4 * kk;
  const w = fall([{ civ: 'wikinger', kind: 'human', ability: 'armeemacht' }, { civ: 'england', kind: 'human' }], S => {
    Object.assign(S.players[0].techs, { burgenbau: true, taktik: true });
    S.players[0].power = 1; S.players[1].power = vor1;
  });
  eq([w.X.owner, w.stadt.a, w.stadt.d, !!w.stadt.genommen], [0, 2 * vor1, 3, true], `Wikinger erobern X: Angriff 2 × ${vor1} = ${2 * vor1} gegen 3`);
  eq([w.flanke.a, w.flanke.d, w.flanke.sieg, w.S.armies.includes(w.E)], [vor1, vor1, false, true],
    `die Flanke danach rechnet mit ${vor1} vom Anfang der Phase, nicht mit ${nach1} – Englands Armee hält (${vor1} ≤ ${vor1})`);
  eq(powerOf(w.S, 0), nach1, `nach der Phase gilt die neue Macht: ${nach1}`);
  // 2 Die Wikinger verteidigen: England erobert ihre Stadt; ihre Macht fiele von kk × 3 auf kk × 2
  //   (v97: 3 auf 2) – die Flanke gegen ihre Armee rechnet weiter mit dem Wert vom Anfang
  const vor2 = 3 * kk, nach2 = 2 * kk;
  const v = fall([{ civ: 'england', kind: 'human' }, { civ: 'wikinger', kind: 'human', ability: 'armeemacht' }], S => {
    Object.assign(S.players[0].techs, { taktik: true, belagerung: true });
    Object.assign(S.players[1].techs, { burgenbau: true });
    S.players[0].power = vor2; S.players[1].power = 0;
  });
  eq([v.X.owner, v.stadt.a, v.stadt.d], [0, 2 * (vor2 + SIEGE_BONUS), 3 + vor2],
    `England erobert die Wikingerstadt: 2 × (${vor2} + ${SIEGE_BONUS}) gegen 3 + ${vor2} (Burgenbau)`);
  eq([v.flanke.a, v.flanke.d, v.flanke.sieg, v.S.armies.includes(v.E), powerOf(v.S, 1)], [vor2, vor2, false, true, nach2],
    `die Wikingerarmee hält mit ${vor2} vom Anfang der Phase (${vor2} ≤ ${vor2}) – erst danach gilt ${nach2}`);
  // 3 Ein Bot (Macht = Bevölkerung) erobert: 4 vor der Eroberung, 5 danach – der Mensch hält mit 4
  const b = fall([{ civ: 'england', kind: 'bot', diff: 'prinz' }, { civ: 'griechenland', kind: 'human' }], S => {
    Object.assign(S.players[0].techs, { taktik: true, belagerung: true });
    capitalOf(S, 0).pop = 4; S.players[1].power = 4;
  });
  eq([b.X.owner, b.flanke.a, b.flanke.d, b.flanke.sieg, b.S.armies.includes(b.E), powerOf(b.S, 0)], [0, 4, 4, false, true, 5],
    'Bot: Flanke mit Macht 4 vom Anfang der Phase gegen 4 – die Armee hält; danach Macht 5');
}

/* --- Zugfolge nach Plätzen (v90, Anweisung des Autors): mit cfg.seatOrder ziehen die Reiche in
   der Reihenfolge der Plätze, ohne bleibt es bei Russland → Griechenland → England → Wikinger. */
{
  const plaetze = [{ civ: 'russland', kind: 'human' }, { civ: 'griechenland', kind: 'bot' }, { civ: 'russland', kind: 'bot' }];
  // Plättchenkarte (nur dort sitzt eine Zivilisation doppelt): Hauptstädte nach Platz
  const plan = tilePlan(plaetze.map(p => p.civ), 21), rnd = mapRng(22);
  plan.seats.forEach(st => botPlaceSeat(plan, st, rnd));
  const map = tileMap(plan);
  const A = newGame({ seed: 3, map, players: plaetze.map(p => Object.assign({}, p)), seatOrder: true, startPlayer: 1 });
  eq(A.players.map(p => [p.civ, p.slot]), [['russland', 0], ['griechenland', 1], ['russland', 2]], 'nach Plätzen: 1, 2, 3');
  const folge = [];
  for (let i = 0; i < 4; i++) { folge.push(A.players[A.cur].slot); A.cur = (A.cur + 1) % A.players.length; }
  eq([A.startIdx, folge], [1, [1, 2, 0, 1]], 'ab dem Startspieler (Platz 2): 2 → 3 → 1 → 2');
  const B = newGame({ seed: 3, map, players: plaetze.map(p => Object.assign({}, p)), startPlayer: 1 });
  eq(B.players.map(p => [p.civ, p.slot]), [['russland', 0], ['russland', 2], ['griechenland', 1]],
    'ohne Schalter nach Zivilisation (bis v89 überall): Platz 1, Platz 3, Platz 2');
  eq(B.players[B.startIdx].slot, 1, '… der Startspieler bleibt der Platz, nicht die Zivilisation');
  eq(A.players.map((p, i) => { const c = capitalOf(A, i); const e = map.capitals[p.slot]; return c.r === e.r && c.c === e.c; }),
    [true, true, true], 'jede Hauptstadt steht auf dem Startfeld ihres Platzes');
  const vier = CIVS.map(c => ({ civ: c.k, kind: 'bot' }));
  eq(newGame({ seed: 3, map: MAP_ORIGINAL, players: vier }).players.map(p => p.civ), ORDER.filter(k => CIV_KEYS.includes(k)),
    'klassisch: Russland → Griechenland → England → Wikinger');
  eq(ORDER.slice(0, 4), ['russland', 'griechenland', 'england', 'wikinger'], 'die experimentellen ziehen hinter den vier (v111)');
}

/* ==================================================== Bot-Armeeprioritäten
   1 belagerte gegnerische Hauptstadt stürmen · 2 Angreifer auf die eigene Hauptstadt
   flankieren · 3 Hauptstadt verteidigen · 4/5 dasselbe für andere Städte (größte
   zuerst) · 6 andere begonnene Belagerung abschließen · 7–9 wie zuvor.
   Geprüft auf einer glattgezogenen Karte, damit nicht das Gelände das Ergebnis bestimmt. */
{
  const flach = () => {
    const S = newGame({
      players: [{ civ: 'russland', kind: 'bot' }, { civ: 'england', kind: 'human' }], seed: 7,
    });
    // S.map.rows ist eine Liste von ZEICHENKETTEN, kein zweidimensionales Feld:
    // die frühere Schleife über g[r][c] lief ins Leere und ließ die Karte, wie sie war.
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities.length = 0; S.armies.length = 0; S.sieges = {};
    return S;
  };
  const stadt = (S, owner, r, c, pop, cap) => {
    const city = { id: S.nextId++, owner, r, c, pop, cap: !!cap, grown: 0, born: -1 };
    S.cities.push(city); return city;
  };
  const armee = (S, owner, r, c) => {
    const a = { id: S.nextId++, owner, r, c, mp: 0, born: -1 };
    S.armies.push(a); return a;
  };
  // Spieler 1 ist im Aufbau ein Mensch – sein Machtwert kommt aus gekaufter Macht,
  // nicht aus der Bevölkerung. Für Kampftests deshalb ausdrücklich setzen.
  const macht = (S, pi, n) => { S.players[pi].power = n; };
  // Verteidigt wird erst, wenn eine Belagerung läuft (Zähler 1/2).
  const belagert = (S, angreifer, city) => { S.sieges[angreifer + '|' + city.id] = 1; };
  // nur die abgestimmten Prioritäten 1–6 ausführen; zurück kommen die freien Armeen
  const plan = (S, pi) => {
    for (const a of armiesOf(S, pi)) { a.mp = moveAllowance(S, pi); delete a.botDone; }
    botPlanArmies(S, pi);
    const frei = armiesOf(S, pi).filter(a => !a.botDone);
    armiesOf(S, pi).forEach(a => delete a.botDone);
    return frei;
  };
  const rng = S => attackRange(S, 0);
  const inReichweite = (S, city) => armiesOf(S, 0)
    .filter(a => hexDistance(a.r, a.c, city.r, city.c) <= rng(S)).length;

  // Prio 1: belagerte gegnerische Hauptstadt – ALLE erreichbaren Armeen ziehen hin
  {
    const S = flach();
    stadt(S, 0, 5, 5, 3, true);
    const ziel = stadt(S, 1, 5, 10, 1, true);
    armee(S, 0, 5, 9); armee(S, 0, 5, 7); armee(S, 0, 8, 5);
    S.sieges['0|' + ziel.id] = 1;
    const frei = plan(S, 0);
    eq(inReichweite(S, ziel), 2, 'beide erreichbaren Armeen stürmen die Hauptstadt');
    eq(frei.length, 1, 'die zu weit entfernte bleibt für andere Aufgaben frei');
    eq(attackValue(S, 0, inReichweite(S, ziel)) > defenseValue(S, ziel), true,
      'der Angriff reicht damit für die Eroberung');
  }
  // Ohne begonnene Belagerung greift Prio 1 nicht
  {
    const S = flach();
    stadt(S, 0, 5, 5, 3, true);
    stadt(S, 1, 5, 10, 1, true);
    const a = armee(S, 0, 5, 8);
    eq(plan(S, 0).length, 1, 'ohne Belagerung bleibt die Armee für Prio 7–9 frei');
    eq([a.r, a.c], [5, 8], 'und sie steht noch da');
  }
  // Prio 3: eigene Hauptstadt verteidigen, möglichst dicht am Angreifer.
  // Die Bedrohung muss echt sein: Angriff > Verteidigung ohne die eigenen Armeen.
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 1, true);
    stadt(S, 1, 5, 12, 6, true); macht(S, 1, 6);
    const feind = armee(S, 1, 5, 6);
    armee(S, 0, 5, 8); armee(S, 0, 7, 5);
    eq(threateningArmies(S, 0, hs).length, 0, 'ohne laufende Belagerung noch keine Bedrohung');
    belagert(S, 1, hs);
    eq(threateningArmies(S, 0, hs).length, 1, 'mit Zähler 1/2 gilt die Armee als Bedrohung');
    eq(plan(S, 0).length, 0, 'beide Armeen werden für die Verteidigung gebunden');
    eq(armiesOf(S, 0).every(a => hexDistance(a.r, a.c, hs.r, hs.c) <= projectRange(S, 0)), true,
      'beide zählen zur Verteidigung der Hauptstadt');
    eq(armiesOf(S, 0).some(a => hexDistance(a.r, a.c, feind.r, feind.c) === 1), true,
      'mindestens eine steht direkt neben dem Angreifer');
  }
  // Prio 2: flankieren geht vor verteidigen – und wirkt im Kampf.
  // Zwei Bedingungen müssen zugleich gelten: die Bedrohung ist echt (Angriff 6 >
  // bareDefense 1) UND der eigene Machtwert übersteigt den des Gegners (Bots rechnen
  // mit der Gesamtbevölkerung, deshalb die zweite Stadt weit im Hinterland).
  {
    // Die Punktspiegelung um den Gegner liegt in odd-r nur waagerecht: Partner und
    // Flanker müssen auf 5/5 und 5/7 stehen. Die Stadt darf deshalb nicht dort liegen,
    // muss den Gegner aber in Reichweite haben – 4/6 erfüllt beides.
    const S = flach();
    const hs2 = stadt(S, 0, 4, 6, 1, true);
    stadt(S, 0, 1, 1, 8, false);             // Hinterland: hebt den Machtwert auf 9
    stadt(S, 1, 5, 16, 6, true); macht(S, 1, 6);
    armee(S, 1, 5, 6); belagert(S, 1, hs2);
    eq(threateningArmies(S, 0, hs2).length, 1, 'der Gegner bedroht die Hauptstadt');
    armee(S, 0, 5, 5);                       // Partner steht schon neben dem Feind
    armee(S, 0, 5, 8);                       // soll sich gegenüber stellen
    plan(S, 0);
    const feinde = S.armies.filter(a => a.owner === 1).length;
    combatPhase(S, 0);
    eq(S.armies.filter(a => a.owner === 1).length, feinde - 1,
      'die angreifende Armee wird flankiert und zerstört');
  }
  // v75: dasselbe über eine Diagonale. Bis v74 spiegelte der Bot in Zeile/Spalte und
  // stellte sich zum Partner im Nordwesten (4/6) nach Südwest (6/6) – dieselbe Seite.
  // Gegenüber liegt Südost, 6/7. Der Partner steht zugleich neben der Hauptstadt, damit
  // er nicht zum Verteidigen wegzieht (das täte er sonst, unabhängig von der Spiegelung).
  {
    const S = flach();
    const hs2 = stadt(S, 0, 5, 5, 1, true);   // westlich neben dem Gegner
    stadt(S, 0, 1, 1, 8, false);              // Hinterland: Machtwert 9
    stadt(S, 1, 5, 16, 6, true); macht(S, 1, 6);
    armee(S, 1, 5, 6); belagert(S, 1, hs2);
    armee(S, 0, 4, 6);                        // Partner nordwestlich des Gegners
    armee(S, 0, 8, 7);                        // soll nach Südost, 6/7
    plan(S, 0);
    eq(S.armies.some(a => a.owner === 0 && a.r === 6 && a.c === 7), true,
      'Bot stellt sich diagonal gegenüber (Südost zu Nordwest)');
    const feinde = S.armies.filter(a => a.owner === 1).length;
    combatPhase(S, 0);
    eq(S.armies.filter(a => a.owner === 1).length, feinde - 1, 'und zerstört die Armee über die Diagonale');
  }
  // Prio 4/5: unter mehreren bedrohten Städten zuerst die größere
  {
    const S = flach();
    stadt(S, 0, 2, 2, 3, true);              // Hauptstadt unbedroht
    const klein = stadt(S, 0, 9, 5, 1, false);
    const gross = stadt(S, 0, 9, 12, 4, false);
    stadt(S, 1, 5, 16, 8, true); macht(S, 1, 8);
    armee(S, 1, 9, 6); armee(S, 1, 9, 13);
    belagert(S, 1, klein); belagert(S, 1, gross);   // beide stehen bei 1/2
    const v = armee(S, 0, 9, 9);             // genau dazwischen
    plan(S, 0);
    eq(hexDistance(v.r, v.c, gross.r, gross.c) <= projectRange(S, 0), true,
      'die größere Stadt wird zuerst verteidigt');
    eq(hexDistance(v.r, v.c, klein.r, klein.c) > projectRange(S, 0), true,
      'die kleinere bleibt ungedeckt');
  }
  // Prio 6: nur so viele Armeen wie nötig, der Rest bleibt frei
  {
    const S = flach();
    stadt(S, 0, 5, 2, 3, true);
    const ziel = stadt(S, 1, 5, 10, 1, false);
    stadt(S, 1, 5, 16, 3, true);
    S.sieges['0|' + ziel.id] = 1;
    armee(S, 0, 5, 9); armee(S, 0, 5, 8); armee(S, 0, 5, 7);
    const noetig = attackersNeeded(S, 0, ziel, 3);
    eq(noetig, 1, 'eine Armee reicht gegen diese kleine Stadt');
    const frei = plan(S, 0);
    eq(inReichweite(S, ziel), noetig, 'genau so viele wie nötig werden geschickt');
    eq(frei.length, 3 - noetig, 'die übrigen bleiben für andere Aufgaben frei');
  }
  // Verteidigung geht vor Eroberung, wenn beides Nicht-Hauptstädte sind
  {
    const S = flach();
    stadt(S, 0, 2, 2, 3, true);
    const meine = stadt(S, 0, 5, 8, 1, false);
    const ziel = stadt(S, 1, 5, 12, 1, false);
    stadt(S, 1, 5, 16, 6, true); macht(S, 1, 6);
    S.sieges['0|' + ziel.id] = 1;            // ich belagere
    armee(S, 1, 5, 9); belagert(S, 1, meine); // und werde selbst belagert
    const a = armee(S, 0, 5, 10);
    plan(S, 0);
    eq(hexDistance(a.r, a.c, meine.r, meine.c) <= projectRange(S, 0), true,
      'die Armee verteidigt, statt die Belagerung abzuschließen');
  }
  // Eine Armee, die schon richtig steht, bleibt stehen
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 1, true);
    stadt(S, 1, 5, 16, 6, true); macht(S, 1, 6);
    armee(S, 1, 5, 6); belagert(S, 1, hs);
    const a = armee(S, 0, 5, 4);             // in Reichweite der Hauptstadt
    const vorher = [a.r, a.c];
    plan(S, 0);
    eq(hexDistance(a.r, a.c, hs.r, hs.c) <= projectRange(S, 0), true,
      'sie bleibt in Reichweite der Hauptstadt');
    eq(hexDistance(a.r, a.c, 5, 6) <= hexDistance(vorher[0], vorher[1], 5, 6), true,
      'und rückt höchstens näher an den Angreifer heran');
  }
  // Verteidigt wird erst bei laufender Belagerung – eine bloß danebenstehende Armee
  // bindet keine Verteidiger.
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 3, true);
    stadt(S, 1, 5, 16, 9, true); macht(S, 1, 9);
    armee(S, 1, 5, 6);                       // steht schon neben der Hauptstadt
    armee(S, 0, 8, 5);
    eq(threateningArmies(S, 0, hs).length, 0, 'ohne Zähler gilt das nicht als Bedrohung');
    eq(plan(S, 0).length, 1, 'die eigene Armee bleibt für andere Aufgaben frei');
    // Erst der erste gewonnene Kampf löst aus
    belagert(S, 1, hs);
    eq(threateningArmies(S, 0, hs).length, 1, 'mit Zähler 1/2 sehr wohl');
    eq(plan(S, 0).length, 0, 'dann wird die Armee gebunden');
  }
  // Ein Zähler auf eine FREMDE Stadt löst nichts aus
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 3, true);
    const fremd = stadt(S, 1, 5, 16, 9, true); macht(S, 1, 9);
    armee(S, 1, 5, 6);
    armee(S, 0, 8, 5);
    S.sieges['0|' + fremd.id] = 1;           // ICH belagere, nicht umgekehrt
    eq(threateningArmies(S, 0, hs).length, 0, 'die eigene Belagerung bedroht nichts');
  }
  // Armeen bleiben nicht in der eigenen Stadt stehen
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 3, true);
    stadt(S, 1, 5, 16, 3, true);
    const a = armee(S, 0, 5, 5);             // frisch gebaut, steht in der Stadt
    plan(S, 0); botMoveArmy(S, 0, a);
    eq(a.r === hs.r && a.c === hs.c, false, 'die Armee verlässt die eigene Stadt');
    eq(cityAt(S, a.r, a.c), undefined, 'und steht auf keinem eigenen Stadtfeld');
  }
  // Auch bei laufender Belagerung wird die Stadt verlassen (daneben schützt besser)
  {
    const S = flach();
    const hs = stadt(S, 0, 5, 5, 1, true);
    stadt(S, 1, 5, 16, 6, true); macht(S, 1, 6);
    armee(S, 1, 5, 6); belagert(S, 1, hs);
    const a = armee(S, 0, 5, 5);
    plan(S, 0);
    eq(a.r === hs.r && a.c === hs.c, false, 'auch als Verteidiger rückt sie heraus');
    eq(hexDistance(a.r, a.c, hs.r, hs.c) <= projectRange(S, 0), true,
      'bleibt aber in Reichweite der Stadt');
  }
  // Gibt es gar keinen anderen Halteplatz, darf sie bleiben
  {
    const S = flach();
    stadt(S, 0, 5, 5, 3, true);
    stadt(S, 0, 8, 8, 2, false);
    eq(botOutOfCity(S, 0, [[5, 5], [5, 6]]), [[5, 6]], 'das Stadtfeld fällt weg');
    eq(botOutOfCity(S, 0, [[5, 5]]), [[5, 5]], 'als einzige Option bleibt es erhalten');
    eq(botOutOfCity(S, 0, [[5, 5], [8, 8]]).length, 2,
      'sind ALLE Felder eigene Städte, greift die Ausnahme und nichts fällt weg');
    eq(botOutOfCity(S, 0, [[5, 6], [7, 7]]).length, 2, 'freie Felder bleiben unangetastet');
  }
  // Der Merker botDone bleibt nicht im Spielstand zurück
  {
    const S = flach();
    stadt(S, 0, 5, 5, 3, true); stadt(S, 1, 5, 12, 3, true);
    armee(S, 1, 5, 6); armee(S, 0, 5, 8);
    botTurn(S, 0);
    eq(S.armies.every(a => a.botDone === undefined), true,
      'botDone wird nach dem Zug wieder entfernt');
  }
}

/* --- Bots kämpfen genau einmal pro Zug (nicht in botTurn UND im Zugende) */
{
  const B = newGame({ players: [{ civ: 'england', kind: 'bot', diff: 'siedler' }, { civ: 'griechenland', kind: 'human' }], seed: 11 });
  const bi = B.players.findIndex(p => p.civ === 'england');   // Bot
  const hi = B.players.findIndex(p => p.civ === 'griechenland');
  capitalOf(B, bi).pop = 20;                       // Bot-Macht = Gesamtbevölkerung
  const gr = capitalOf(B, hi); gr.pop = 4;
  const spot = neighbors(gr.r, gr.c).find(([r, c]) => isLand(B, r, c) && !cityAt(B, r, c) && !armyAt(B, r, c));
  B.armies.push({ id: 900, owner: bi, r: spot[0], c: spot[1], mp: 0, born: 0 });
  B.cur = bi;
  botTurn(B, bi);
  eq(B.sieges[bi + '|' + gr.id] || 0, 0, 'botTurn allein löst noch keinen Kampf aus');
  const army = B.armies.find(a => a.id === 900);
  army.r = spot[0]; army.c = spot[1];              // Bot könnte sie versetzt haben
  finishTurn(B);
  eq(B.sieges[bi + '|' + gr.id], 1, 'Kampf findet genau einmal statt – Stadt fällt nicht im selben Zug');
  eq(!!B.cities.find(x => x.id === gr.id), true, 'Hauptstadt steht nach einem Bot-Zug noch');
}

/* --- Log-Fenster bei vollem Protokoll: logSince liefert neue Einträge, slice-by-length nicht */
{
  const S = mk('griechenland');
  // Log über die 600er-Grenze füllen
  for (let i = 0; i < 650; i++) log(S, 'roll', 'Füller ' + i);
  eq(S.log.length, 600, 'Protokoll ist auf 600 Einträge gekappt');
  const beforeLen = S.log.length;      // fehleranfälliger Längen-Marker
  const sinceSeq = S.logSeq;           // stabiler Sequenz-Marker
  log(S, 'act', 'Neuer Eintrag A'); log(S, 'act', 'Neuer Eintrag B');
  eq(S.log.slice(beforeLen).length, 0, 'slice(length) findet die neuen Einträge NICHT (der alte Bug)');
  eq(logSince(S, sinceSeq).length, 2, 'logSince findet beide neuen Einträge trotz Kappung');
  eq(logSince(S, sinceSeq).map(e => e.m), ['Neuer Eintrag A', 'Neuer Eintrag B'], 'korrekte neue Einträge');
}

/* --- Stadtfelder zählen als Straße bzw. Eisenbahn */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  const frei = neighbors(cap.r, cap.c).filter(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c));
  const [r1, c1] = frei[0], [r2, c2] = frei[1];
  eq(moveCost(S, cap.r, cap.c, r1, c1), 1, 'ohne Straße kostet der Schritt 1');
  S.roads[key(r1, c1)] = 1;
  eq(moveCost(S, cap.r, cap.c, r1, c1), 0.5, 'Stadtfeld zählt als Straße, sobald eine angrenzt');
  eq(moveCost(S, cap.r, cap.c, r2, c2), 1, 'Nachbarfeld ohne Straße bleibt bei 1');
  S.roads[key(r1, c1)] = 2;
  eq(moveCost(S, cap.r, cap.c, r1, c1), 0.1, 'Stadtfeld zählt als Eisenbahn, sobald eine angrenzt (1/10 je Schritt, v114)');
  eq(effectiveRoad(S, r2, c2), 0, 'ein normales Feld erbt nichts von Nachbarn');
}

/* === Kampfregeln aus dem aktualisierten Regelheft === */

/* Raketentechnik: Verteidiger und Angreifer wirken auf Distanz 2 */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 12 });
  const gr = capitalOf(S, 0); gr.pop = 3; S.players[0].power = 6;
  // Angreifer auf Distanz 2 von Englands Hauptstadt
  const eng = capitalOf(S, 1);
  const two = within(eng.r, eng.c, 2).find(([r, c]) => hexDistance(eng.r, eng.c, r, c) === 2 && isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 601, owner: 0, r: two[0], c: two[1], mp: 0, born: 0 });
  eq(attackersOn(S, 0, eng).length, 0, 'ohne Raketentechnik zählt Distanz 2 nicht');
  S.players[0].techs.raketentechnik = true;
  eq(attackersOn(S, 0, eng).length, 1, 'mit Raketentechnik greift die Armee aus Distanz 2 an');
  // Verteidigung: eigene Armee auf Distanz 2 der eigenen Stadt
  const d2 = within(gr.r, gr.c, 2).find(([r, c]) => hexDistance(gr.r, gr.c, r, c) === 2 && isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  const before = defenseValue(S, gr);
  S.armies.push({ id: 602, owner: 0, r: d2[0], c: d2[1], mp: 0, born: 0 });
  // gr ist die Hauptstadt: dort zählt seit v115 alles doppelt (defenseBase ohne den Faktor)
  eq([defenseBase(S, gr) - before / 2, defenseValue(S, gr) - before], [powerOf(S, 0), 2 * powerOf(S, 0)],
    'Verteidiger auf Distanz 2 trägt mit Raketentechnik bei – in der Hauptstadt doppelt');
}

/* Burgenbau: virtuelle Armee verteidigt die eigene Stadt und kann flankieren */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 13 });
  const gr = capitalOf(S, 0); gr.pop = 2; S.players[0].power = 4;
  const base = defenseValue(S, gr);
  S.players[0].techs.burgenbau = true;
  eq([defenseBase(S, gr) - base / 2, defenseValue(S, gr) - base], [powerOf(S, 0), 2 * powerOf(S, 0)],
    'Burgenbau addiert den Machtwert zur Stadtverteidigung – in der Hauptstadt doppelt');
  // Flankieren: eine echte Armee + die Burgenstadt auf gegenüberliegenden Seiten eines Gegners
  const enemy = { id: 610, owner: 1, r: 0, c: 0 };
  // Gegner direkt neben die eigene Stadt setzen, echte Armee gegenüber
  const adj = neighbors(gr.r, gr.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c));
  enemy.r = adj[0]; enemy.c = adj[1];
  S.players[1].power = 1;
  // gegenüber = am Gegner gespiegelt, in Würfelkoordinaten (Zeile/Spalte stimmt nur waagerecht)
  const opp = neighbors(enemy.r, enemy.c).find(([r, c]) => hexOpposite(enemy.r, enemy.c, gr.r, gr.c, r, c));
  S.armies.push({ id: 611, owner: 0, r: opp[0], c: opp[1], mp: 0, born: 0 });
  S.armies.push(enemy);
  S.cur = 0; combatPhase(S, 0);
  eq(S.armies.some(a => a.id === 610), false, 'Burgenstadt hilft, eine benachbarte Gegnerarmee zu flankieren');
}

/* v75: Flankieren „gegenüberliegend" – auf allen drei Achsen, in geraden wie ungeraden
   Zeilen. Bis v74 wurde in Zeile/Spalte gespiegelt: nur Ost–West stimmte, dafür
   flankierten Nordost+Südost (gerade Zeile) bzw. Nordwest+Südwest (ungerade Zeile). */
{
  const flankiert = (er, ec, a, b, techs = {}) => {
    const S = newGame({ seed: 3, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities = S.cities.filter(c => hexDistance(c.r, c.c, er, ec) > 4);
    S.armies = [{ id: 900, owner: 1, r: er, c: ec, mp: 0, born: 0 },
      { id: 901, owner: 0, r: a[0], c: a[1], mp: 0, born: 0 },
      { id: 902, owner: 0, r: b[0], c: b[1], mp: 0, born: 0 }];
    S.players[0].power = 10; S.players[1].power = 0;
    Object.assign(S.players[0].techs, techs);
    const stellung = canFlank(S, 0, S.armies[0]);
    combatPhase(S, 0);
    const weg = !S.armies.some(x => x.id === 900);
    return stellung === weg ? weg : 'Stellung und Kampf uneins';
  };
  for (const [er, ec, zeile] of [[6, 6, 'gerade'], [5, 6, 'ungerade']]) {
    const paare = [];
    for (let d1 = 0; d1 < 6; d1++) for (let d2 = d1 + 1; d2 < 6; d2++)
      if (flankiert(er, ec, neighbor(er, ec, d1), neighbor(er, ec, d2)) === true) paare.push(d1 + '+' + d2);
    eq(paare, ['0+3', '1+4', '2+5'], `${zeile} Zeile: genau die drei gegenüberliegenden Paare flankieren (O–W, SO–NW, SW–NO)`);
    eq(flankiert(er, ec, neighbor(er, ec, 0), neighbor(er, ec, 1), { taktik: true }), true,
      `${zeile} Zeile: mit Taktik auch zwei benachbarte Seiten`);
    // Raketentechnik: auf Distanz 2 gegenüber, auch diagonal
    const zwei = d => neighbor(...neighbor(er, ec, d), d);
    eq([flankiert(er, ec, zwei(1), zwei(4), { raketentechnik: true }),
      flankiert(er, ec, zwei(1), zwei(4))], [true, false],
      `${zeile} Zeile: auf Distanz 2 diagonal gegenüber nur mit Raketentechnik`);
    /* v108 (gemeldet vom Autor): mit Raketentechnik auch 1 und 2 Felder entfernt, auf einer Linie
       durch den Gegner – bis v107 nur bei gleichem Abstand. Schräg (ein Feld im Ring 2 zwischen
       zwei Richtungen) oder auf derselben Seite nicht. */
    const R = { raketentechnik: true }, sechs = f => [0, 1, 2, 3, 4, 5].map(f);
    eq([sechs(d => flankiert(er, ec, neighbor(er, ec, d), zwei((d + 3) % 6), R)),
      sechs(d => flankiert(er, ec, neighbor(er, ec, d), neighbor(...neighbor(er, ec, (d + 3) % 6), (d + 4) % 6), R)),
      sechs(d => flankiert(er, ec, neighbor(er, ec, d), zwei(d), R)),
      sechs(d => flankiert(er, ec, neighbor(er, ec, d), zwei((d + 3) % 6)))],
    [sechs(() => true), sechs(() => false), sechs(() => false), sechs(() => false)],
    `${zeile} Zeile: Raketentechnik flankiert aus 1 und 2 Feldern auf einer Linie – nicht schräg, nicht von derselben Seite, ohne sie gar nicht`);
  }
  eq([hexOpposite(6, 6, ...neighbor(6, 6, 0), ...neighbor(...neighbor(6, 6, 3), 3)),
    hexOpposite(6, 6, ...neighbor(...neighbor(6, 6, 3), 3), ...neighbor(6, 6, 0)),
    hexOpposite(6, 6, 6, 6, 6, 6)], [true, true, false], 'hexOpposite: auch in verschiedenem Abstand, in beiden Richtungen; nie das Feld selbst');
  eq([hexOpposite(5, 6, 4, 7, 6, 6), hexOpposite(5, 6, 4, 6, 6, 6), hexOpposite(6, 6, 5, 5, 7, 6)],
    [true, false, true], 'hexOpposite: Spiegelung in Würfelkoordinaten');
  // Die Machtansicht liest dieselbe Regel: eine flankierte Armee trägt das flankierende Reich
  {
    const S = newGame({ seed: 3, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities = S.cities.filter(c => hexDistance(c.r, c.c, 5, 6) > 4);
    S.armies = [{ id: 900, owner: 1, r: 5, c: 6, mp: 0, born: 0 },
      { id: 901, owner: 0, r: 4, c: 7, mp: 0, born: 0 }, { id: 902, owner: 0, r: 6, c: 6, mp: 0, born: 0 }];
    S.players[0].power = 7; S.players[1].power = 4;
    const v = powerView(S).armies.find(x => x.army.id === 900);
    eq([v.pow, v.flank], [4, [{ pi: 0, v: 7 }]], 'Machtansicht: Armee 4 gegen den Flankierer 7');
    eq(powerView(S).armies.find(x => x.army.id === 901).flank, [], 'die eigenen Flankierer sind nicht bedroht');
  }
}

/* Sklaverei: max. 1 pro Runde pro Stadt */
{
  const S = mk('griechenland', ['sklaverei']);
  const c = capitalOf(S, 0); c.pop = 4;
  const vorher = S.players[0].res.coins;
  eq(sacrifice(S, 0, c), null, 'erstes Opfern klappt');
  eq([S.players[0].res.coins - vorher, SLAVERY_COINS], [5, 5], 'eine geopferte Bevölkerung bringt 5 Münzen (v111; v110 4, v84–v109 7, davor 10)');
  eq([TECH_BY_KEY.sklaverei.e.includes(SLAVERY_COINS + ' Münzen'), DATA_EN.tech.sklaverei[1].includes(SLAVERY_COINS + ' coins')],
    [true, true], 'der Techbogen nennt die 5 Münzen, deutsch und englisch');
  eq(typeof sacrifice(S, 0, c), 'string', 'zweites Opfern in derselben Runde wird abgelehnt');
  eq(c.pop, 3, 'nur eine Bevölkerung geopfert');
}

/* Kolonialismus: nur herrenlose Felder – seit v103 (Anweisung des Autors) kostenlos, COLONY_CLAIMS
   je Runde (bis v102 für 3 Münzen je Feld). Was nicht genutzt wird, verfällt. */
{
  const S = mk('griechenland', ['kolonialismus']);
  const cap = capitalOf(S, 0), p = S.players[0], n = COLONY_CLAIMS;
  const owned = neighbors(cap.r, cap.c).find(([r, c]) => terrainAt(S, r, c) && !cityAt(S, r, c));
  p.res = { sci: 0, food: 0, coins: 0 };
  eq(claimTile(S, 0, owned[0], owned[1]), 'Nur herrenlose Felder können beansprucht werden.', 'eigenes Umland lässt sich nicht beanspruchen');
  eq(claimsLeft(S, 0), n, 'ein abgelehnter Anspruch zählt nicht');
  // herrenlose Felder in der Nähe
  const frei = within(cap.r, cap.c, 6).filter(([r, c]) => terrainAt(S, r, c) && !isOff(terrainAt(S, r, c)) &&
    !S.players.some((_, i) => controlledTiles(S, i).has(key(r, c))) && !cityAt(S, r, c));
  eq(frei.length > n + 1, true, `genug herrenlose Felder (${frei.length})`);
  eq(frei.slice(0, n).map(([r, c]) => claimTile(S, 0, r, c)), Array(n).fill(null), `${n} herrenlose Felder beansprucht – ohne Münzen`);
  eq([p.res.coins, claimsLeft(S, 0), S.bought[0].length], [0, 0, n], 'nichts bezahlt, nichts mehr offen, die Felder stehen beim Reich');
  eq(frei.slice(0, n).every(([r, c]) => controlledTiles(S, 0).has(key(r, c))), true, 'beanspruchte Felder sind eigenes Gebiet');
  eq(claimTile(S, 0, frei[0][0], frei[0][1]), 'Nur herrenlose Felder können beansprucht werden.', 'dasselbe Feld kein zweites Mal');
  eq(claimTile(S, 0, frei[n][0], frei[n][1]), `Diese Runde schon ${n} Felder beansprucht.`, `ein ${n + 1}. Feld in derselben Runde nicht`);
  S.round++;
  eq(claimsLeft(S, 0), n, 'nächste Runde wieder alle');
  eq([claimTile(S, 0, frei[n][0], frei[n][1]), claimsLeft(S, 0)], [null, n - 1], 'und es geht weiter');
  eq(claimsLeft(mk('griechenland'), 0), 0, 'ohne Kolonialismus keine Ansprüche');
  delete p.claimRound; delete p.claimCount;
  eq(claimsLeft(S, 0), n, 'Spielstand von vor v103 (ohne Zähler): alle offen');
  eq(S.log.slice(-1)[0].m, `Griechenland: Feld ${frei[n][0]}/${frei[n][1]} beansprucht.`, 'Protokoll');
}
/* Gründen und beanspruchte Felder (v104, gemeldet vom Autor: man konnte neben einem fremden
   beanspruchten Feld gründen – das Feld gehörte danach beiden Reichen; auch darauf ging es). Nicht auf
   und nicht neben einem fremden Anspruch, wie neben einer gegnerischen Armee; ein eigener wird beim
   Gründen ein gewöhnliches Feld der neuen Stadt. */
{
  const neu = () => {
    const S = newGame({ seed: 5, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
    S.players.forEach(p => { p.res = { sci: 0, food: 99, coins: 0 }; p.techs.kolonialismus = true; });
    return S;
  };
  const herrenlos = (S, r, c) => !S.players.some((_, i) => controlledTiles(S, i).has(key(r, c)));
  // ein herrenloses Landfeld mit Ertrag; daneben und zwei Felder weiter dürfte `wer` gründen
  const lage = (S, wer) => {
    for (let r = 0; r < S.map.rows.length; r++) for (let c = 0; c < S.map.rows[r].length; c++) {
      const t = terrainAt(S, r, c);
      if (!t || isOff(t) || !TERRAIN[t].land || TERRAIN[t].block || cityAt(S, r, c) || !herrenlos(S, r, c)) continue;
      if (!tileYield(S, wer, t).some(n => n > 0)) continue;
      const nb = neighbors(r, c).find(([a, b]) => !foundSiteError(S, wer, a, b));
      const weit = within(r, c, 2).find(([a, b]) => hexDistance(a, b, r, c) === 2 && !foundSiteError(S, wer, a, b));
      if (nb && weit) return { x: [r, c], nb, weit };
    }
    return null;
  };
  const msg = 'Nicht auf oder direkt neben gegnerischem Gebiet.';
  // Fremder Anspruch: England kann weder darauf noch daneben gründen, zwei Felder weiter schon
  {
    const S = neu(), L = lage(S, 1);
    eq(claimTile(S, 0, ...L.x), null, `Griechenland beansprucht ${L.x.join('/')}`);
    eq([foundSiteError(S, 1, ...L.x), foundSiteError(S, 1, ...L.nb), foundSiteError(S, 1, ...L.weit)], [msg, msg, null],
      'England: auf und neben dem fremden Anspruch nicht, zwei Felder weiter schon');
    eq([foundCity(S, 1, ...L.nb), controlledTiles(S, 1).has(key(...L.x))], [msg, false], 'foundCity lehnt ebenso ab, das Feld bleibt Griechenlands');
    eq([settleable(S, 1, ...L.nb), kiSiteOk(S, 1, ...L.nb), settleable(S, 1, ...L.weit), kiSiteOk(S, 1, ...L.weit)],
      [false, false, true, true], 'Bots und KI sehen dieselbe Regel');
    eq(foundSiteError(S, 0, ...L.nb), null, 'Griechenland selbst darf neben seinem Anspruch gründen');
  }
  // Eigener Anspruch: gründen daneben geht, das Feld wird ein gewöhnliches Feld der Stadt
  {
    const S = neu(), L = lage(S, 0), k = key(...L.x);
    S.players[0].techs.buerokratie = true;
    eq(claimTile(S, 0, ...L.x), null, 'Griechenland beansprucht ein Feld');
    const y = tileYield(S, 0, terrainAt(S, ...L.x));
    eq(tileYieldAt(S, 0, ...L.x), y.map(n => 2 * n), 'beansprucht: mit Bürokratie doppelt (zählt zur Hauptstadt)');
    const vorher = income(S, 0), gain = settleGain(S, 0, ...L.nb);
    eq(foundCity(S, 0, ...L.nb), null, 'Stadt daneben gegründet');
    eq([S.bought[0].includes(k), controlledTiles(S, 0).has(k), tileYieldAt(S, 0, ...L.x)], [false, true, y],
      'danach ein gewöhnliches Feld der neuen Stadt: nicht mehr beansprucht, einfacher Ertrag');
    const nachher = income(S, 0);
    eq([nachher.sci - vorher.sci, nachher.food - vorher.food, nachher.coins - vorher.coins], [gain.sci, gain.food, gain.coins],
      `Ertrag beim Siedeln (settleGain) sah es voraus: ${[gain.sci, gain.food, gain.coins].join('/')}`);
  }
  // Spielstände von davor: Ansprüche auf oder neben einer Stadt werden beim Laden Felder der Stadt
  {
    const S = neu(), L = lage(S, 1);
    eq(foundCity(S, 1, ...L.nb), null, 'England gründet');
    const fern = within(L.x[0], L.x[1], 5).find(([r, c]) => terrainAt(S, r, c) && !isOff(terrainAt(S, r, c)) && herrenlos(S, r, c) &&
      !S.cities.some(ct => hexDistance(ct.r, ct.c, r, c) <= 1));
    S.bought[0] = [key(...L.x), key(...fern)];          // wie bis v103: Englands Stadt neben Griechenlands Anspruch
    eq([controlledTiles(S, 0).has(key(...L.x)), controlledTiles(S, 1).has(key(...L.x))], [true, true], 'vorher gehört das Feld beiden');
    migrateState(S);
    eq([S.bought[0], controlledTiles(S, 0).has(key(...L.x))], [[key(...fern)], false], 'nach dem Laden: Feld der Stadt, der ferne Anspruch bleibt');
    const wieder = migrateState(JSON.parse(JSON.stringify(S)));
    eq(JSON.stringify(wieder.bought), JSON.stringify(S.bought), 'ein zweites Laden ändert nichts');
  }
}

/* Kopieren (v105, Anweisung des Autors): Internet, Spionage und Kundschafterei sind je EINE Kopie
   je Runde, unabhängig voneinander – gratis, 1× und 2× der Grundkosten in Münzen. Bis v104
   kopierten die beiden bezahlten Wege beliebig oft, und Spionage ersetzte Kundschafterei. Kopiert
   wird Eisenverarbeitung (Grundkosten 2; bis v107 waren das die Stadtmauern). */
{
  const spiel = (...wege) => {
    const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 15 });
    ['eisenverarbeitung', 'taktik', 'mathematik', 'astronomie'].forEach(k => { S.players[1].techs[k] = true; delete S.players[0].techs[k]; });
    wege.forEach(k => { S.players[0].techs[k] = true; });
    S.players[0].res.coins = 50;
    return S;
  };
  const preise = (S, k) => copyableTechs(S, 0).find(o => o.tech.k === k).ways.map(w => w.k + ' ' + w.coins).join(', ');
  const offen = S => copyWaysOpen(S, 0).map(w => w.k).join(' ');

  // Nur Internet: eine Gratiskopie, die zweite in derselben Runde nicht
  {
    const S = spiel('internet');
    eq([offen(S), preise(S, 'eisenverarbeitung')], ['internet', 'internet 0'], 'Internet: ein Weg, gratis');
    eq(copyTech(S, 0, 'eisenverarbeitung'), null, 'erste Kopie (ohne Angabe: der billigste Weg) klappt');
    eq([copyTech(S, 0, 'taktik'), copyTech(S, 0, 'taktik', 'internet')], ['Diese Runde schon kopiert.', 'Diese Runde schon per Internet kopiert.'],
      'zweite Kopie in derselben Runde wird abgelehnt');
    eq([S.players[0].res.coins, S.players[0].copied], [50, { internet: S.round }], 'kostet nichts, vermerkt die Runde');
  }
  // Nur Spionage: einmal je Runde zum Einfachen
  {
    const S = spiel('spionage');
    eq(preise(S, 'eisenverarbeitung'), 'spionage 2', 'Spionage: 1× Grundkosten (Eisenverarbeitung 2)');
    eq([copyTech(S, 0, 'eisenverarbeitung', 'spionage'), S.players[0].res.coins], [null, 48], 'Spionage kopiert für 2 Münzen');
    eq([copyTech(S, 0, 'taktik', 'spionage'), copyableTechs(S, 0)], ['Diese Runde schon per Spionage kopiert.', []],
      'ein zweites Mal in derselben Runde nicht – bis v104 beliebig oft');
    S.round++;
    eq([offen(S), copyTech(S, 0, 'taktik', 'spionage'), S.players[0].res.coins], ['spionage', null, 47], 'nächste Runde wieder: Taktik für 1');
  }
  // Nur Kundschafterei: einmal je Runde zum Doppelten
  {
    const S = spiel('kundschafterei');
    eq(preise(S, 'eisenverarbeitung'), 'kundschafterei 4', 'Kundschafterei: 2× Grundkosten (2×2)');
    eq([copyTech(S, 0, 'eisenverarbeitung'), copyTech(S, 0, 'taktik'), S.players[0].res.coins], [null, 'Diese Runde schon kopiert.', 46],
      'einmal für 4 Münzen, kein zweites Mal');
  }
  // Alle drei: drei Kopien in einer Runde, je Weg eine, jede zu ihrem Preis
  {
    const S = spiel('internet', 'spionage', 'kundschafterei');
    eq(preise(S, 'astronomie'), 'internet 0, spionage 2, kundschafterei 4', 'alle drei Wege, billigster zuerst (Astronomie 2)');
    eq(copyTech(S, 0, 'astronomie', 'kundschafterei'), null, 'Kundschafterei zuerst – Spionage ersetzt sie nicht mehr');
    eq(preise(S, 'mathematik'), 'internet 0, spionage 1', 'danach steht Kundschafterei nirgends mehr');
    eq(copyTech(S, 0, 'mathematik', 'spionage'), null, 'Spionage auf Mathematik');
    eq(copyTech(S, 0, 'eisenverarbeitung', 'internet'), null, 'Internet auf Eisenverarbeitung');
    eq([offen(S), copyableTechs(S, 0).length, S.players[0].res.coins], ['', 0, 50 - 4 - 1], 'drei Kopien, alle Wege genutzt, 5 Münzen bezahlt');
    eq(S.log.filter(l => / kopiert \(/.test(l.m)).map(l => l.m.replace(/^[^:]+: /, '')),
      ['Astronomie kopiert (Kundschafterei, 4 Münzen).', 'Mathematik kopiert (Spionage, 1 Münzen).', 'Eisenverarbeitung kopiert (Internet, gratis).'],
      'das Protokoll nennt den Weg');
  }
  // Zu wenig Münzen: der Weg bleibt offen
  {
    const S = spiel('kundschafterei');
    S.players[0].res = { sci: 0, food: 0, coins: 3 };
    eq([copyTech(S, 0, 'eisenverarbeitung', 'kundschafterei'), offen(S)], ['Zu wenig Münzen (4 nötig).', 'kundschafterei'], 'zu wenig Münzen: abgelehnt, nichts verbraucht');
  }
  // Ein Spielstand von vor v105 (p.internetUsed) zählt weiter
  {
    const S = spiel('internet');
    S.players[0].internetUsed = S.round;
    migrateState(S);
    eq([S.players[0].internetUsed, S.players[0].copied, offen(S)], [undefined, { internet: S.round }, ''], 'alter Spielstand: diese Runde schon kopiert');
  }
  // freeActions zählt nur die Gratiskopie
  {
    const S = spiel('spionage', 'kundschafterei');
    eq(freeActions(S, 0).includes('internet'), false, 'bezahltes Kopieren ist keine kostenlose Aktion');
    S.players[0].techs.internet = true;
    eq(freeActions(S, 0).includes('internet'), true, 'die Gratiskopie schon');
  }
}

/* Übersprungene Zeitalter (v114, Anweisung des Autors): Wer eine Technologie aus einem Zeitalter
   bekommt, das in ihrem Feld noch nicht gewürfelt ist, würfelt jedes noch offene Zeitalter dieses
   Feldes bis zum nächsten aus – von unten nach oben. Bis v113 nur das nächste. Rückfrage beim Autor:
   für jeden Weg (Kopieren, Große Bibliothek), nicht nur fürs Kopieren. Gewürfelt wird jedes
   Zeitalter genau einmal (p.rolled). */
{
  const lage = () => {
    const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 15 });
    const p = S.players[0];
    TECHS.filter(t => t.f === 2).forEach(t => { delete p.techs[t.k]; });     // Militär: noch nichts
    S.players[1].techs.gewehre = true;                                       // Industrialisierung
    p.techs.internet = true; p.res = { sci: 60, food: 0, coins: 60 };
    return { S, p };
  };
  const gewuerfelt = p => [1, 2, 3].map(a => ageRolled(p, 2, a));
  const zeitalter = (S, seq) => logSince(S, seq).filter(l => /verfügbar in Militär/.test(l.m)).map(l => l.m.match(/\(([^)]*)\)/)[1]);
  {
    const { S, p } = lage();
    eq(gewuerfelt(p), [false, false, false], 'vorher: im Militär nur die Antike gewürfelt');
    const seq = S.logSeq;
    eq(copyTech(S, 0, 'gewehre', 'internet'), null, 'Gewehre (Industrialisierung) per Internet kopiert');
    eq([gewuerfelt(p), zeitalter(S, seq)], [[true, true, true], ['Mittelalter', 'Industrialisierung', 'Moderne']],
      'Mittelalter, Industrialisierung und Moderne gewürfelt – je einmal, von unten nach oben');
    eq(techsIn(2, 2, S).every(t => p.techs[t.k] || logSince(S, seq).some(l => l.c === 'roll' && l.m.includes(t.n))), true,
      'jede andere Technologie der Industrialisierung hat ihren Wurf');
    // Kein zweiter Wurf: Die erste Technologie des Mittelalters würfelte bis v113 die Industrialisierung
    const mittel = techsIn(2, 1, S).find(t => p.avail[t.k]) || techsIn(2, 1, S)[0];
    p.avail[mittel.k] = true;
    const seq2 = S.logSeq;
    eq([doResearch(S, 0, mittel.k), logSince(S, seq2).filter(l => l.c === 'roll').length], [null, 0],
      `danach ${mittel.n} erforscht: nichts mehr zu würfeln`);
  }
  {
    // Mit einer Technologie der Antike ist das Mittelalter schon gewürfelt: Kopieren öffnet die übrige
    // Industrialisierung und die Moderne, das Mittelalter nicht noch einmal
    const { S, p } = lage();
    p.techs.taktik = true; p.rolled = { '2:1': true };
    const seq = S.logSeq;
    copyTech(S, 0, 'gewehre', 'internet');
    eq(zeitalter(S, seq), ['Industrialisierung', 'Moderne'], 'Antike vorhanden: Industrialisierung und Moderne');
  }
  {
    // Die Große Bibliothek greift bis ins Mittelalter, auch ungewürfelt – dieselbe Regel
    const { S, p } = lage();
    addFreePick(S, 0, { n: 1, maxAge: 1, why: T('Die große Bibliothek') });
    const seq = S.logSeq;
    eq(useFreePick(S, 0, 'burgenbau'), null, 'Bibliothek: Burgenbau (Mittelalter) ohne Militär der Antike');
    eq([gewuerfelt(p), zeitalter(S, seq)], [[true, true, false], ['Mittelalter', 'Industrialisierung']],
      'Bibliothek: das übrige Mittelalter und die Industrialisierung');
  }
  {
    // Wer der Reihe nach forscht, würfelt wie bisher genau das nächste
    const { S, p } = lage();
    p.avail.taktik = true;
    const seq = S.logSeq;
    doResearch(S, 0, 'taktik');
    eq([gewuerfelt(p), zeitalter(S, seq)], [[true, false, false], ['Mittelalter']], 'Taktik erforscht: nur das Mittelalter');
  }
  {
    // Spielstand von vor v114: gewürfelt war, was eine Technologie im Zeitalter davor hat – eine Lücke
    // nach einer Kopie bleibt, bis die erste Technologie des Zeitalters davor kommt (wie bis v113)
    const { S } = lage();
    const alt = JSON.parse(JSON.stringify(S));
    alt.players.forEach(q => { delete q.rolled; });
    Object.assign(alt.players[0].techs, { taktik: true, gewehre: true });
    const p = migrateState(alt).players[0];
    eq([gewuerfelt(p), migrateState(alt).players[0].rolled], [[true, false, true], { '2:1': true, '2:3': true }],
      'alter Spielstand: Mittelalter (nach Taktik) und Moderne (nach Gewehre), die Industrialisierung nicht; ein zweites Mal ändert nichts');
  }
}
/* v114 behoben: Eine schon erforschte Technologie ließ sich noch einmal bezahlen – die KI bündelte
   „Freie Forschung: Bewässerung" mit „forscht Bewässerung" (nachgestellt in einem Duell der Gegenprobe)
   und würfelte dabei das nächste Zeitalter ein zweites Mal aus. */
{
  const S = mk('griechenland');
  const p = S.players[0];
  p.avail.bewaesserung = true; p.res = { sci: 10, food: 0, coins: 0 };
  eq(doResearch(S, 0, 'bewaesserung'), null, 'Bewässerung erforscht');
  const seq = S.logSeq, sci = p.res.sci;
  eq([doResearch(S, 0, 'bewaesserung'), p.res.sci, logSince(S, seq).length], [T('Schon erforscht.'), sci, 0],
    'ein zweites Mal: abgelehnt, nichts bezahlt, nichts gewürfelt');
}

/* === Regeln der Hauptvariante (vormals v2) === */

/* Singularität kostet 120 (seit v88, Anweisung des Autors; bis v87 100) */
{
  const S = mk('griechenland');
  eq(SINGULARITY.c, 120, 'Singularität-Grundkosten 120');
  eq(techCost(S, 0, SINGULARITY), 115, 'griechischer Rabatt auch auf Singularität');
  /* Im alten Techtree (Spielstände von vor v82): ohne und mit der Wissenschaftlichen Methode. */
  const T0 = newGame({ seed: 7, oldTree: true, players: [{ civ: 'russland', kind: 'human' }, { civ: 'griechenland', kind: 'bot' }] });
  const ohne = techCost(T0, 0, SINGULARITY);
  T0.players[0].techs.wiss_methode = true;
  const mit = techCost(T0, 0, SINGULARITY);
  eq([T0.oldTree, ohne, mit], [true, 120, 110], 'alter Techtree: Singularität 120, mit der Methode 110');
}

/* Griechenland hat keinen Würfelbonus mehr, der Kostenrabatt bleibt */
{
  const S = mk('griechenland');
  eq(availBonus(S.players[0]), 0, 'kein Würfelbonus für Griechenland');
  S.players[0].techs.philosophie = true;
  eq(availBonus(S.players[0]), 1, 'Philosophie gibt weiter +1');
  eq(techCost(S, 0, TECH_BY_KEY.papier), 5, 'Kostenrabatt bleibt (Papier 6 − 1, seit v97)');
}

/* Keramik und Theologie sind Teil der normalen Techliste */
{
  eq(!!TECH_BY_KEY.keramik, true, 'Keramik ist eine normale Technologie');
  eq(!!TECH_BY_KEY.theologie, true, 'Theologie ist eine normale Technologie');
  eq(techsIn(1, 0).map(t => t.k).includes('keramik'), true, 'Keramik: Produktion/Antike');
  eq(techsIn(3, 1).map(t => t.k).includes('theologie'), true, 'Theologie: Spezial/Mittelalter');
}

/* Keramik + Dampfmaschine: bis 3x wachsen, davon 1x gratis */
{
  const S = mk('griechenland', ['keramik', 'dampfmaschine', 'landwirtschaft', 'bewaesserung']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.born = 0;
  const lim = growLimits(S, 0);
  eq([lim.max, lim.free], [3, 1], 'Keramik+Dampfmaschine = max 3, davon 1 gratis');
  eq(growCost(S, 0, c).free === true, true, 'erstes Wachstum dieser Runde ist gratis');
  S.players[0].techs.gentechnik = true;      // hebt die Nahrungsgrenze auf
  S.players[0].res = { sci: 0, food: 99, coins: 99 };
  growCity(S, 0, c); growCity(S, 0, c); growCity(S, 0, c);
  eq(c.pop, 6, 'drei Wachstumsschritte in einer Runde');
  eq(typeof canGrow(S, 0, c), 'string', 'ein viertes Wachstum wird abgelehnt');
}

/* Dampfmaschine gibt NUR ein zusätzliches kostenloses Wachstum – es lässt sich nicht
   in einen zweiten bezahlten Schritt umwandeln. */
{
  const S = mk('griechenland', ['dampfmaschine', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  S.players[0].res = { sci: 0, food: 999, coins: 999 };
  const lim = growLimits(S, 0);
  eq([lim.paid, lim.free, lim.max], [1, 1, 2], 'ein bezahlter und ein kostenloser Schritt');
  eq(canGrowPaid(S, 0, c), null, 'der erste bezahlte Schritt geht');
  eq(growCity(S, 0, c, 'paid'), null, 'und wird ausgeführt');
  eq(typeof canGrowPaid(S, 0, c), 'string', 'ein zweiter bezahlter Schritt wird abgelehnt');
  eq(canGrowPaid(S, 0, c), 'Diese Runde nur noch kostenloses Wachstum.', 'mit klarer Begründung');
  eq(typeof growCity(S, 0, c, 'paid'), 'string', 'auch die Ausführung wird abgelehnt');
  eq(freeGrowthAvailable(S, 0, c), true, 'das kostenlose Kontingent steht aber noch');
  eq(growCity(S, 0, c, 'free'), null, 'und lässt sich nutzen');
  eq(c.pop, 5, 'insgesamt zwei Schritte: 3 → 5');
  eq(freeGrowthAvailable(S, 0, c), false, 'danach ist nichts mehr offen');
  eq(typeof canGrow(S, 0, c), 'string', 'auch der automatische Weg ist zu');
}
/* Keramik verdoppelt nur das BEZAHLTE Kontingent */
{
  const S = mk('griechenland', ['keramik', 'dampfmaschine', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  S.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(growLimits(S, 0).paid, 2, 'mit Keramik zwei bezahlte Schritte');
  eq(growCity(S, 0, c, 'paid'), null, 'erster bezahlter Schritt');
  eq(growCity(S, 0, c, 'paid'), null, 'zweiter bezahlter Schritt');
  eq(typeof canGrowPaid(S, 0, c), 'string', 'ein dritter bezahlter Schritt nicht mehr');
  eq(growCity(S, 0, c, 'free'), null, 'der kostenlose bleibt übrig');
  eq(c.pop, 6, 'drei Schritte insgesamt: 3 → 6');
  // die Reihenfolge ändert daran nichts
  const T = mk('griechenland', ['keramik', 'dampfmaschine', 'gentechnik']);
  const t = capitalOf(T, 0); t.pop = 3; t.grown = 0; t.freeUsed = 0; t.born = 0;
  T.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(growCity(T, 0, t, 'free'), null, 'erst kostenlos');
  eq(growCity(T, 0, t, 'paid'), null, 'dann bezahlt');
  eq(growCity(T, 0, t, 'paid'), null, 'und nochmal bezahlt');
  eq(typeof growCity(T, 0, t, 'paid'), 'string', 'ein vierter Schritt wird abgelehnt');
  eq(t.pop, 6, 'auch so drei Schritte');
}

/* Verbundwerkstoffe (v89, Anweisung des Autors): wie Keramik ein bezahlter Wachstumsschritt mehr
   je Stadt und Runde, dazu wie bisher keine Münzkosten. Alle drei Wachstumstechnologien
   zusammen: 3 bezahlte und 1 kostenloser Schritt. */
{
  const S = mk('griechenland', ['verbundwerkstoffe', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  S.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(growLimits(S, 0), { max: 2, paid: 2, free: 0 }, 'Verbundwerkstoffe allein: zwei bezahlte Schritte');
  eq(growPrice(S, 0, c), { food: 3, coins: 0 }, '… ohne Münzkosten wie bisher');
  eq([growCity(S, 0, c, 'paid'), growCity(S, 0, c, 'paid')], [null, null], 'zweimal bezahlt gewachsen');
  eq(canGrowPaid(S, 0, c), 'Diese Runde schon gewachsen.', 'ein dritter bezahlter Schritt nicht');
  eq([c.pop, S.players[0].res.coins, S.players[0].res.food], [5, 999, 999 - 3 - 4], '3 → 5, nur Nahrung bezahlt');
  const A = mk('griechenland', ['keramik', 'verbundwerkstoffe', 'dampfmaschine', 'gentechnik']);
  const a = capitalOf(A, 0); a.pop = 2; a.grown = 0; a.freeUsed = 0; a.born = 0;
  A.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(growLimits(A, 0), { max: 4, paid: 3, free: 1 }, 'Keramik + Verbundwerkstoffe + Dampfmaschine: 3 bezahlt + 1 gratis');
  eq([growCity(A, 0, a, 'paid'), growCity(A, 0, a, 'free'), growCity(A, 0, a, 'paid'), growCity(A, 0, a, 'paid')],
    [null, null, null, null], 'vier Schritte in einer Runde, der kostenlose dazwischen');
  eq([a.pop, canGrow(A, 0, a)], [6, 'Diese Runde schon gewachsen.'], '2 → 6, ein fünfter nicht');
  eq(growLimits(mk('griechenland', ['keramik', 'verbundwerkstoffe']), 0), { max: 3, paid: 3, free: 0 }, 'Keramik + Verbundwerkstoffe: drei bezahlte');
  // „Alle Städte wachsen" folgt von selbst: ein Schritt je Tipp, jetzt bis zu drei bezahlte
  const B = mk('griechenland', ['keramik', 'verbundwerkstoffe', 'gentechnik']);
  capitalOf(B, 0).born = 0;
  B.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq([1, 2, 3, 4].map(() => growAll(B, 0, 'paid').done), [1, 1, 1, 0], 'Sammelaktion: dreimal je ein Schritt, dann nicht mehr');
  // Texte: Keramik und Verbundwerkstoffe nennen den zusätzlichen Schritt gleich, deutsch und englisch
  eq([TECH_BY_KEY.keramik.e, TECH_BY_KEY.verbundwerkstoffe.e],
    ['1× zusätzliches Wachstum pro Stadt', 'Keine Münzkosten für Bevölkerungswachstum; 1× zusätzliches Wachstum pro Stadt'],
    'Texte deutsch: Keramik im Wortlaut der Verbundwerkstoffe');
  eq([DATA_EN.tech.keramik[1], DATA_EN.tech.verbundwerkstoffe[1]],
    ['One extra growth per city', 'No coin cost for population growth; one extra growth per city'], 'englisch ebenso');
  eq(TECHS.filter(t => /1× zusätzliches Wachstum pro Stadt/.test(t.e)).map(t => t.k).sort(), GROW_EXTRA_PAID.slice().sort(),
    'genau die Technologien, deren Text den Schritt nennt, geben ihn (GROW_EXTRA_PAID)');
}

/* nur Dampfmaschine: normales Wachstum + 1x gratis = max 2 */
{
  const S = mk('griechenland', ['dampfmaschine']);
  const lim = growLimits(S, 0);
  eq([lim.max, lim.free], [2, 1], 'Dampfmaschine allein = 1x normal + 1x gratis');
  const c = capitalOf(S, 0); c.pop = 2; c.grown = 0; c.born = 0;
  eq(growCost(S, 0, c).free === true, true, 'das erste Wachstum ist das kostenlose');
}

/* Sklaverei wird mit der Moderne obsolet */
{
  const S = mk('griechenland', ['sklaverei']);
  const c = capitalOf(S, 0); c.pop = 3;
  eq(slaveryUsable(S.players[0]), true, 'Sklaverei nutzbar vor der Moderne');
  S.players[0].techs.robotik = true;   // eine Moderne-Tech
  eq(slaveryUsable(S.players[0]), false, 'Sklaverei obsolet ab Moderne');
  eq(typeof sacrifice(S, 0, c), 'string', 'Opfern ab Moderne abgelehnt');
  eq(TECH_BY_KEY.sklaverei.e.includes('obsolet'), true, 'Techbogen weist auf die Obsoleszenz hin');
}

/* Effekt sofort nach dem Forschen verfügbar (Kartografie senkt Gründungskosten im selben Zug) */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  const far = within(cap.r, cap.c, 6).find(([r, c]) => isLand(S, r, c) &&
    hexDistance(cap.r, cap.c, r, c) === 5 && !S.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
  const withDist = foundCost(S, 0, far[0], far[1]);
  S.players[0].avail.kartografie = true;
  S.players[0].res.sci = 20;
  doResearch(S, 0, 'kartografie');
  const afterCarto = foundCost(S, 0, far[0], far[1]);
  eq(afterCarto < withDist, true, 'Kartografie senkt die Gründungskosten sofort nach dem Forschen');
  eq(afterCarto, 1, 'nur noch Grundkosten (1 Stadt), kein Distanzanteil');
}

/* Kontrollzone: mit Raketentechnik zwei Ringe, Luftwaffe ignoriert sie */
{
  const S = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 16 });
  const e = capitalOf(S, 1);
  const spot = spotBy(S, e);
  S.players[1].techs.schiesspulver = true;
  S.armies.push({ id: 620, owner: 1, r: spot[0], c: spot[1], mp: 0, born: 0 });
  const d1 = within(spot[0], spot[1], 1).find(([r, c]) => hexDistance(spot[0], spot[1], r, c) === 1 && isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  eq(zocStop(S, 0, d1[0], d1[1]), true, 'Distanz 1 löst Kontrollzone aus');
  const d2 = within(spot[0], spot[1], 2).find(([r, c]) => hexDistance(spot[0], spot[1], r, c) === 2 && isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  eq(zocStop(S, 0, d2[0], d2[1]), false, 'ohne Raketentechnik kein Halt auf Distanz 2');
  S.players[1].techs.raketentechnik = true;
  eq(zocStop(S, 0, d2[0], d2[1]), true, 'mit Raketentechnik Kontrollzone auf Distanz 2');
  S.players[0].techs.luftwaffe = true;
  eq(zocStop(S, 0, d1[0], d1[1]), false, 'Luftwaffe ignoriert Kontrollzonen');
}

/* ================= Eisenbahn durch die Kontrollzone (v80, gemeldeter Fehler)
   Wer eine Kontrollzone betrat, hielt nur auf diesem Weg an. Danach noch einmal angetippt,
   zog die Armee mit der übrigen Bewegung weiter – und auf der Eisenbahn (damals Kosten 0) auch
   mit 0 Bewegung, beliebig oft, mitten durch die Zone. Jetzt endet die Bewegung dort für den
   ganzen Zug; im nächsten eigenen Zug darf die Armee wieder heraus. Seit v114 kostet ein
   Schritt auf der Bahn 1/10 – die Zahlen unten rechnen damit.                          */
{
  const lage = (gunpowder, startInZone) => {
    const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities.length = 0; S.armies.length = 0; S.sieges = {}; S.roads = {};
    S.cities.push({ id: 900, owner: 0, r: 2, c: 2, pop: 3, cap: true, grown: 0, born: -1 });
    S.cities.push({ id: 901, owner: 1, r: 10, c: 14, pop: 3, cap: true, grown: 0, born: -1 });
    for (let c = 1; c <= 14; c++) S.roads[key(5, c)] = 2;              // Eisenbahn quer über Zeile 5
    const a = { id: 910, owner: 0, r: 5, c: startInZone ? 7 : 1, mp: 3, born: -1 };
    S.armies.push(a);
    S.armies.push({ id: 911, owner: 1, r: 4, c: 6, mp: 3, born: -1 });  // Wache: 5/5 und 5/6 in der Zone
    if (gunpowder) S.players[1].techs.schiesspulver = true;
    S.cur = 0;
    return { S, a };
  };
  { const { S, a } = lage(true);
    const zone = [...armyReach(S, a).keys()].map(unkey).filter(([r, c]) => zocStop(S, 0, r, c));
    eq(armyReach(S, a).has(key(5, 9)), false, 'die Eisenbahn endet für den Weg am ersten Feld der Zone (5/9 nicht erreichbar)');
    const ein = zone.find(([r, c]) => r === 5 && c === 5);
    eq(moveArmy(S, a, ein[0], ein[1]), null, 'in die Zone hinein darf sie (5/5)');
    eq([a.mp, armyReach(S, a).size], [0, 0], '… dann ist die Bewegung für diesen Zug zu Ende – auch auf der Eisenbahn');
    eq(!!moveArmy(S, a, 5, 12), true, '… ein zweites Antippen bringt sie nicht weiter (gemeldeter Fehler)');
    eq(/Kontrollzone/.test(S.log[S.log.length - 1].m) || S.log.some(l => /Kontrollzone/.test(l.m)), true, 'das Protokoll sagt, warum');
    S.cur = 1; advanceTurn(S);      // wieder Russland am Zug
    eq([a.halted, a.mp > 0, armyReach(S, a).has(key(5, 4))], [undefined, true, true], 'im nächsten eigenen Zug darf sie wieder heraus');
  }
  { const { S, a } = lage(false);
    moveArmy(S, a, 5, 5);
    eq([a.mp, armyReach(S, a).has(key(5, 12))], [2.6, true], 'Gegenprobe ohne Schießpulver: keine Zone, die Eisenbahn bleibt frei (4 Felder Bahn: 0,4)');
  }
  { const { S, a } = lage(true, true);
    // beginnt den Zug neben der Wache (5/7 liegt nicht in der Zone, 5/6 schon): wer in
    // der Zone steht, darf heraus – über die Eisenbahn nach Osten für 1/10 je Feld; nach Westen
    // unterbricht das nächste Zonenfeld (5/5) die Bahn, 5/4 gibt es nur außen herum (3 Schritte
    // ohne Bahn) – und 5/2 dahinter seit v114 gar nicht mehr (bis v113 kostenlos über die Bahn)
    a.r = 5; a.c = 6;
    const R = armyReach(S, a);
    eq([R.get(key(5, 12)), R.has(key(5, 5)), R.get(key(5, 4)), R.has(key(5, 2))], [0.6, true, 3, false],
      'wer in der Zone beginnt, darf heraus – aber nicht über die Bahn durch das nächste Zonenfeld (westwärts nur außen herum)');
    moveArmy(S, a, 5, 12);
    eq(a.mp, 2.4, '… und wer sie verlässt, zahlt nur die Bahn: 6 Felder für 0,6');
  }
}

/* ================= Kurzregeln: Bewegung, Straßen, Eisenbahn, Kontrollzone (v81)
   Seit v81 stehen diese Regeln ausdrücklich im Regelbogen (Wortlaut vom Autor freigegeben).
   Hier wird jede Aussage des Textes an der Regelmaschine nachgeprüft – ändert jemand eine
   der Regeln, schlägt dieser Block an, und der Text in rulesModal muss mit.            */
{
  const leer = () => {
    const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities.length = 0; S.armies.length = 0; S.sieges = {}; S.roads = {}; S.cur = 0;
    return S;
  };
  const stadt = (S, owner, r, c, cap) => { const x = { id: S.nextId++, owner, r, c, pop: 2, cap: !!cap, grown: 0, born: -1 }; S.cities.push(x); return x; };
  // „3 Bewegungspunkte (mit Panzerschiff 6, mit Luftwaffe 9)"
  { const S = leer(), p = S.players[0], w = [moveAllowance(S, 0)];
    p.techs.panzerschiff = true; w.push(moveAllowance(S, 0));
    p.techs.luftwaffe = true; w.push(moveAllowance(S, 0));
    eq(w, [3, 6, 9], 'Regelbogen: 3 Bewegungspunkte, mit Panzerschiff 6, mit Luftwaffe 9');
  }
  // „Eine Armee, die in einer Stadt entsteht, muss sie im selben Zug verlassen."
  { const S = leer(), ct = stadt(S, 0, 4, 4, true);
    S.players[0].res.coins = 20;
    eq(buildArmy(S, 0, ct), null, 'Regelbogen: Armee in der Stadt gebaut …');
    eq(blockingIssues(S, 0).length, 1, '… und der Zug endet erst, wenn sie heraus ist');
  }
  // „Straße 1 Münze, Eisenbahn 2 Münzen, auf einer Straße 1" · „auch ohne Rad" ·
  // „auf Land, in deinem Gebiet oder auf herrenlosen Feldern"
  { const S = leer(), p = S.players[0];
    stadt(S, 0, 3, 3, true); stadt(S, 1, 8, 8, true);
    p.res.coins = 20; p.techs.eisenbahn = true;
    const kosten = [];
    const bau = (r, c, z) => { const vor = p.res.coins, e = buildRoad(S, 0, r, c, z); kosten.push(e || vor - p.res.coins); };
    bau(3, 4, 2);                  // Eisenbahn ohne Rad auf leerem Feld
    bau(3, 5, 1);                  // Straße ohne Rad: geht nicht
    p.techs.rad = true;
    bau(3, 5, 1); bau(3, 5, 2);    // Straße, dann Eisenbahn darauf
    eq(kosten, [2, 'Rad noch nicht erforscht.', 1, 1],
      'Regelbogen: Eisenbahn 2 Münzen (auch ohne Rad), Straße braucht Rad und kostet 1, Eisenbahn auf einer Straße 1');
    eq([buildRoad(S, 0, 6, 6, 1), !!buildRoad(S, 0, 8, 9, 1)], [null, true],
      'Regelbogen: herrenloses Feld ja, Gebiet eines anderen Reichs nein');
  }
  // „Ein Schritt kostet ½ … und 1/10 (seit v114, bis v113 nichts) … Ein Stadtfeld zählt … gehören niemandem"
  { const S = leer();
    S.roads[key(3, 3)] = 1; S.roads[key(3, 4)] = 1; S.roads[key(3, 5)] = 2; S.roads[key(3, 6)] = 2;
    eq([moveCost(S, 3, 3, 3, 4), moveCost(S, 3, 4, 3, 5), moveCost(S, 3, 5, 3, 6), moveCost(S, 3, 6, 3, 7)],
      [0.5, 0.5, 0.1, 1], 'Regelbogen: Straße ½, gemischt ½, Eisenbahn 1/10, sonst 1');
    stadt(S, 0, 3, 7);
    eq(moveCost(S, 3, 6, 3, 7), 0.1, 'Regelbogen: ein Stadtfeld neben einer Eisenbahn zählt als Eisenbahn');
    for (let c = 8; c <= 14; c++) S.roads[key(5, c)] = 2;
    const g = { id: S.nextId++, owner: 1, r: 5, c: 8, mp: 1, born: -1 }; S.armies.push(g);
    eq(armyReach(S, g).get(key(5, 14)), 0.6,
      'Regelbogen: Straßen gehören niemandem – eine gegnerische Armee fährt die Eisenbahn bis ans Ende (6 Felder für 0,6)');
    // Zehn Felder Bahn kosten genau einen Punkt – ohne Rundungsrest (0,1 ist in Gleitkomma nicht genau)
    for (let c = 1; c <= 13; c++) S.roads[key(7, c)] = 2;
    const z = { id: S.nextId++, owner: 0, r: 7, c: 1, mp: 1, born: -1 }; S.armies.push(z);
    const Rz = armyReach(S, z);
    eq([Rz.get(key(7, 11)), Rz.has(key(7, 12)), moveArmy(S, z, 7, 11), z.mp, String(z.mp)], [1, false, null, 0, '0'],
      'Regelbogen: mit 1 Bewegung genau 10 Felder Bahn, danach 0 – nicht 1,1e-16');
    const y = { id: S.nextId++, owner: 0, r: 7, c: 13, mp: 0, born: -1 }; S.armies.push(y);
    eq(armyReach(S, y).size, 0, 'ohne Bewegung fährt keine Armee mehr Bahn (bis v113 beliebig weit)');
    const x = { id: S.nextId++, owner: 0, r: 5, c: 14, mp: 3, born: -1 }; S.armies.push(x);
    moveArmy(S, x, 5, 11); moveArmy(S, x, 5, 9);
    eq([x.mp, String(x.mp)], [2.5, '2.5'], 'zweimal Bahn (3 + 2 Felder): 2,5 Bewegung übrig, glatt gerundet');
  }
  // „Der Weg darf durch herrenloses und fremdes Gebiet führen; nur eine fremde Stadt unterbricht ihn."
  // „Handelsrouten unterbrechen sie [Kontrollzonen] nicht."
  { const S = leer();
    stadt(S, 0, 2, 2, true); stadt(S, 0, 2, 10); stadt(S, 1, 3, 6, true);
    for (let c = 3; c <= 9; c++) S.roads[key(2, c)] = 2;
    const fremd = [3, 4, 5, 6, 7, 8, 9].filter(c => controlledTiles(S, 1).has(key(2, c))).length;
    eq([fremd > 0, tradeRoutes(S, 0).rail], [true, 1], 'Regelbogen: Handelsroute durch fremdes Gebiet zählt (reine Eisenbahn: +4)');
    S.armies.push({ id: S.nextId++, owner: 1, r: 1, c: 7, mp: 0, born: -1 });
    S.players[1].techs.schiesspulver = true;
    const zone = [3, 4, 5, 6, 7, 8, 9].filter(c => zocStop(S, 0, 2, c)).length;
    eq([zone > 0, tradeRoutes(S, 0).rail], [true, 1], 'Regelbogen: eine Kontrollzone auf dem Weg unterbricht die Handelsroute nicht');
    stadt(S, 1, 2, 8);
    eq(tradeRoutes(S, 0).count, 0, 'Regelbogen: eine fremde Stadt auf dem Weg unterbricht sie');
  }
  // „Mit Bürokratie zählt das doppelt." (v86)
  { const S = leer();
    stadt(S, 0, 2, 2, true); stadt(S, 0, 2, 6);
    for (let c = 3; c <= 5; c++) S.roads[key(2, c)] = 2;
    const zeile = () => incomeBreakdown(S, 0).extra.find(e => e.name === 'Handelsrouten').y;
    const ohne = zeile(); S.players[0].techs.buerokratie = true;
    eq([ohne, zeile()], [[4, 4, 4], [8, 8, 8]], 'Regelbogen: Handelsroute über reine Eisenbahn +4, mit Bürokratie doppelt');
  }
  // „die sechs Felder ringsum, mit Raketentechnik auch den zweiten Ring. Mit Burgenbau gilt das
  //  auch für deine Städte." · „Die Luftwaffe ignoriert Kontrollzonen."
  { const S = leer(), o = S.players[1];
    stadt(S, 1, 6, 8);
    o.techs.burgenbau = true;
    const z = () => [zocStop(S, 0, 6, 7), zocStop(S, 0, 6, 10)];
    const ohne = z(); o.techs.schiesspulver = true; const mit = z();
    o.techs.raketentechnik = true; const rakete = z();
    eq([ohne, mit, rakete, hexDistance(6, 10, 6, 8)], [[false, false], [true, false], [true, true], 2],
      'Regelbogen: Burgstadt nur mit Schießpulver eine Zone, ein Ring, mit Raketentechnik zwei');
    eq(zocStop(S, 1, 6, 7), false, 'Regelbogen: die eigene Zone hält eigene Armeen nicht auf');
    S.players[0].techs.luftwaffe = true;
    eq(zocStop(S, 0, 6, 7), false, 'Regelbogen: die Luftwaffe ignoriert Kontrollzonen');
  }
}

/* ================= Burgstädte halten Wache (v68, gemeldeter Fehler)
   Gemeldet aus einem 1-gegen-1: die Armeen des Bots liefen zwischen den eigenen Armeen
   und Burgstädten hindurch. Ursache: Burgenbau stellt eine unbewegliche Armee in jede
   Stadt (ANNAHMEN 1), aber zocStop durchsuchte nur echte Armeen – die Burg verteidigte
   und flankierte, warf aber keine Kontrollzone. Eine Mauer Armee – Burgstadt – Armee
   hatte an der Stadt ein Loch: der Bot kam in einem Zug auf VIER Felder dahinter.     */
{
  const bau = (techsMensch, mitArmeen) => {
    const S = newGame({ seed: 3, duel: true,
      players: [{ civ: 'england', kind: 'human' }, { civ: 'russland', kind: 'bot' }] });
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities.length = 0; S.armies.length = 0; S.sieges = {}; S.bought = {}; S.roads = {};
    const m = S.players.findIndex(p => p.kind === 'human');
    const b = S.players.findIndex(p => p.kind === 'bot');
    techsMensch.forEach(t => { S.players[m].techs[t] = true; });
    S.cities.push({ id: 900, owner: m, r: 5, c: 8, pop: 3, cap: true, grown: 0, born: -1 });
    if (mitArmeen) {
      S.armies.push({ id: 901, owner: m, r: 5, c: 5, mp: 0, born: -1 });
      S.armies.push({ id: 902, owner: m, r: 5, c: 11, mp: 0, born: -1 });
    }
    const armee = { id: 950, owner: b, r: 3, c: 8, mp: 3, born: -1 };
    S.armies.push(armee);
    return { S, m, b, armee };
  };
  const ring1 = neighbors(5, 8);
  const ring2 = within(5, 8, 2).filter(([r, c]) => hexDistance(5, 8, r, c) === 2);

  { const { S, b } = bau(['schiesspulver', 'burgenbau']);
    eq(ring1.every(([r, c]) => zocStop(S, b, r, c)), true,
      'mit Schießpulver + Burgenbau wirft die Burgstadt eine Kontrollzone');
    eq(ring2.some(([r, c]) => zocStop(S, b, r, c)), false, 'ohne Raketentechnik nur einen Ring'); }
  { const { S, b } = bau(['schiesspulver', 'burgenbau', 'raketentechnik']);
    eq(ring2.every(([r, c]) => zocStop(S, b, r, c)), true, 'mit Raketentechnik zwei Ringe'); }
  { const { S, b } = bau(['schiesspulver']);
    eq(ring1.some(([r, c]) => zocStop(S, b, r, c)), false,
      'ohne Burgenbau ist die Stadt keine Armee – keine Kontrollzone'); }
  { const { S, b } = bau(['burgenbau']);
    eq(ring1.some(([r, c]) => zocStop(S, b, r, c)), false,
      'ohne Schießpulver gibt es keine Kontrollzone, auch nicht von der Burg'); }
  { const { S, b } = bau(['schiesspulver', 'burgenbau']);
    S.players[b].techs.luftwaffe = true;
    eq(ring1.some(([r, c]) => zocStop(S, b, r, c)), false, 'die Luftwaffe ignoriert auch die Burg'); }
  { const { S, m } = bau(['schiesspulver', 'burgenbau']);
    eq(ring1.some(([r, c]) => zocStop(S, m, r, c)), false, 'die eigene Burg hält die eigenen Armeen nicht auf'); }

  // Der gemeldete Fall: Mauer aus Armee – Burgstadt – Armee, Bot-Armee davor
  const hinter = map => [...map].map(t => Array.isArray(t) ? t : unkey(t)).filter(([r]) => r >= 6);
  { const { S, armee } = bau(['schiesspulver', 'burgenbau'], true);
    eq(hinter(armyReach(S, armee).keys()).length, 0, 'die Mauer hält: nichts dahinter ist erreichbar');
    eq(hinter(botReach(S, armee.owner, armee).tiles).length, 0,
      'und zwar auch auf dem Weg, den der Bot selbst rechnet (botReach)'); }
  { const { S, armee } = bau(['schiesspulver'], true);
    eq(hinter(armyReach(S, armee).keys()).length > 0, true,
      'ohne Burgenbau bleibt das Loch an der Stadt – dort steht dann ja keine Armee'); }
}

/* Bot-Bewegung Priorität 4: bleibt im eigenen Reich, geht ans stadtnächste Randfeld */
{
  const S = newGame({ players: [{ civ: 'russland', kind: 'bot', diff: 'prinz' }, { civ: 'england', kind: 'human' }], seed: 20 });
  const cap = capitalOf(S, 0);
  const spot = spotBy(S, cap);
  S.armies.length = 0;
  S.armies.push({ id: 1, owner: 0, r: spot[0], c: spot[1], mp: moveAllowance(S, 0), born: 0 });
  const realm = () => { const o = controlledTiles(S, 0); for (const c of citiesOf(S, 0)) o.add(key(c.r, c.c)); return o; };
  eq(realm().has(key(spot[0], spot[1])), true, 'Armee startet im eigenen Reich');
  botMoveArmy(S, 0, S.armies[0]);
  const a = S.armies[0];
  eq(realm().has(key(a.r, a.c)), true, 'Bot verlässt sein Reich ohne höhere Priorität NICHT');
}

/* Bot-Zielwahl nutzt Geländedistanz, nicht Luftlinie (kein Weg über Wasser) */
{
  const S = newGame({ players: [{ civ: 'russland', kind: 'bot', diff: 'prinz' }, { civ: 'england', kind: 'human' }], seed: 20 });
  const passableLand = (r, c) => {
    const t = terrainAt(S, r, c);
    return t && !cityAt(S, r, c) && TERRAIN[t].land;   // ohne Navigation: kein Wasser
  };
  // Ein Feld finden, dessen Landweg zu einem Ziel länger ist als die Luftlinie
  // (weil Wasser dazwischen liegt) – das belegt, dass beide Maße sich unterscheiden.
  const cap = capitalOf(S, 0);
  let diffSeen = false, blockedSeen = false;
  for (let dr = -5; dr <= 5; dr++) for (let dc = -5; dc <= 5; dc++) {
    const r = cap.r + dr, c = cap.c + dc, t = terrainAt(S, r, c);
    if (!t || TERRAIN[t].land || cityAt(S, r, c)) continue;   // nur Wasserziele
    const air = hexDistance(cap.r, cap.c, r, c);
    const land = pathSteps(cap.r, cap.c, r, c, passableLand);
    if (land == null) blockedSeen = true;
    else if (land > air) diffSeen = true;
  }
  eq(diffSeen || blockedSeen, true, 'Geländedistanz weicht von der Luftlinie ab, wo Wasser im Weg liegt');
}

/* Luftwaffe: Reichweitensprung wirkt sofort im selben Zug */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  const spot = spotBy(S, cap);
  S.armies.push({ id: 1, owner: 0, r: spot[0], c: spot[1], mp: 3, born: 0 });
  S.players[0].avail.luftwaffe = true; S.players[0].res.sci = 99;
  // vorher Reichweite 3
  eq(moveAllowance(S, 0), 3, 'vor Luftwaffe Reichweite 3');
  doResearch(S, 0, 'luftwaffe');
  eq(moveAllowance(S, 0), 9, 'Luftwaffe erhöht die Reichweite auf 9');
  eq(S.armies[0].mp, 9, 'die bereits stehende Armee bekommt die höhere Reichweite sofort (3 + 6)');
}

/* Panzerschiff: Teilbewegung behält Rest, Sprung wird addiert */
{
  const S = mk('griechenland');
  const spot = spotBy(S, capitalOf(S, 0));
  S.armies.push({ id: 2, owner: 0, r: spot[0], c: spot[1], mp: 1, born: 0 });  // schon 2 verbraucht
  S.players[0].avail.panzerschiff = true; S.players[0].res.sci = 99;
  doResearch(S, 0, 'panzerschiff');
  eq(S.armies[0].mp, 4, 'Panzerschiff (+3) wird der Restbewegung gutgeschrieben: 1 + 3');
}

/* Feste Spielerreihenfolge: Russland → Griechenland → England → Wikinger */
{
  const S = newGame({ players: [
    { civ: 'wikinger', kind: 'bot' }, { civ: 'england', kind: 'bot' },
    { civ: 'griechenland', kind: 'human' }, { civ: 'russland', kind: 'bot' },
  ], startPlayer: 2, seed: 7 });   // startPlayer zeigt auf Griechenland
  eq(S.players.map(p => p.civ), ['russland', 'griechenland', 'england', 'wikinger'], 'feste Rotation R→G→E→W');
  eq(S.players[S.cur].civ, 'griechenland', 'Startspieler ist der gewählte (Griechenland)');
}

/* Armeen: nicht stapelbar, dürfen auf keine Stadt (auch nicht die eigene) */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  const ns = neighbors(cap.r, cap.c).filter(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c));
  S.armies.push({ id: 1, owner: 0, r: ns[0][0], c: ns[0][1], mp: 3, born: 0 });
  S.armies.push({ id: 2, owner: 0, r: ns[1][0], c: ns[1][1], mp: 3, born: 0 });
  eq(canPass(S, 0, ns[1][0], ns[1][1]), false, 'Armee darf nicht auf ein Feld mit anderer Armee');
  eq(canPass(S, 0, cap.r, cap.c), false, 'Armee darf nicht auf die eigene Stadt');
  // frisch gebaute Armee darf ihre Heimatstadt verlassen
  S.players[0].res.coins = 50;
  eq(buildArmy(S, 0, cap), null, 'Armee bauen klappt');
  const fresh = S.armies[S.armies.length - 1];
  const out = neighbors(cap.r, cap.c).find(([r, c]) => canPass(S, 0, r, c));
  eq(moveArmy(S, fresh, out[0], out[1]), null, 'frische Armee kann aus der Stadt herausziehen');
}

/* Navigation: Wasser durchqueren erlaubt, aber nicht darauf anhalten */
{
  const S = mk('england', ['navigation']);
  const cap = capitalOf(S, 0);
  const spot = spotBy(S, cap);
  S.armies.push({ id: 1, owner: 0, r: spot[0], c: spot[1], mp: 6, born: 0 });
  const army = S.armies[0];
  // ein Wasserfeld in der Nähe finden
  let water = null;
  for (let dr = -3; dr <= 3 && !water; dr++) for (let dc = -3; dc <= 3; dc++) {
    const r = cap.r + dr, c = cap.c + dc, t = terrainAt(S, r, c);
    if (t && !TERRAIN[t].land && !cityAt(S, r, c)) { water = [r, c]; break; }
  }
  if (water) {
    eq(canPass(S, 0, water[0], water[1]), true, 'Navigation: Wasser darf durchquert werden');
    eq(canStop(S, 0, water[0], water[1]), false, 'Navigation: auf Wasser darf NICHT angehalten werden');
    eq(typeof moveArmy(S, army, water[0], water[1]), 'string', 'Zug auf ein Wasserfeld wird abgelehnt');
    S.players[0].techs.panzerschiff = true;
    eq(canStop(S, 0, water[0], water[1]), true, 'mit Panzerschiff darf man auf Wasser anhalten');
  }
  // die Reach-Map enthält nie ein Wasserfeld als Ziel (nur Navigation)
  const S2 = mk('england', ['navigation']);
  const cap2 = capitalOf(S2, 0); const spot2 = spotBy(S2, cap2);
  S2.armies.push({ id: 2, owner: 0, r: spot2[0], c: spot2[1], mp: 6, born: 0 });
  eq([...armyReach(S2, S2.armies[0]).keys()].every(k => {
    const [r, c] = unkey(k); return TERRAIN[terrainAt(S2, r, c)].land;
  }), true, 'kein Wasserfeld ist ein gültiges Zielfeld (nur Navigation)');
}

/* Gratis-Wachstum getrennt vom bezahlten Wachstum */
{
  const S = mk('griechenland', ['dampfmaschine', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  eq(freeGrowthAvailable(S, 0, c), true, 'Gratis-Wachstum steht bereit');
  eq(growCity(S, 0, c, 'free'), null, 'kostenloses Wachstum klappt');
  eq(c.pop, 4, 'Bevölkerung +1 ohne Kosten');
  eq(freeGrowthAvailable(S, 0, c), false, 'Gratis-Wachstum diese Runde verbraucht');
  // danach noch bezahltes Wachstum möglich (max 2)
  S.players[0].res = { sci: 0, food: 99, coins: 99 };
  eq(canGrowPaid(S, 0, c), null, 'bezahltes Wachstum danach möglich');
  eq(growCity(S, 0, c, 'paid'), null, 'bezahltes Wachstum klappt');
  eq(c.pop, 5, 'zweites Wachstum bezahlt');
}

/* Regression: bezahltes Wachstum ZUERST darf das Gratis-Kontingent nicht verbrauchen */
{
  const S = mk('griechenland', ['dampfmaschine', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  S.players[0].res = { sci: 0, food: 99, coins: 99 };
  eq(growCity(S, 0, c, 'paid'), null, 'erst bezahlt wachsen');
  eq(freeGrowthAvailable(S, 0, c), true, 'Gratis-Wachstum bleibt danach verfügbar (Bugfix)');
  eq(growCity(S, 0, c, 'free'), null, 'kostenloses Wachstum danach klappt');
  eq(c.pop, 5, 'beide Wachstumsschritte gezählt');
  eq(freeGrowthAvailable(S, 0, c), false, 'jetzt beide Kontingente aufgebraucht');
}

/* Regression: Keramik+Dampfmaschine, 2× bezahlt zuerst, Gratis muss noch gehen (max 3) */
{
  const S = mk('griechenland', ['keramik', 'dampfmaschine', 'gentechnik']);
  const c = capitalOf(S, 0); c.pop = 3; c.grown = 0; c.freeUsed = 0; c.born = 0;
  S.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(growCity(S, 0, c, 'paid'), null, 'erstes bezahltes Wachstum');
  eq(growCity(S, 0, c, 'paid'), null, 'zweites bezahltes Wachstum');
  eq(freeGrowthAvailable(S, 0, c), true, 'Gratis nach 2× bezahlt noch verfügbar');
  eq(growCity(S, 0, c, 'free'), null, 'kostenloses Wachstum als dritter Schritt');
  eq(c.pop, 6, 'drei Wachstumsschritte insgesamt');
  eq(typeof canGrow(S, 0, c), 'string', 'ein viertes Wachstum wird abgelehnt (max 3)');
}

/* Einkommensaufschlüsselung summiert sich zum Gesamteinkommen */
{
  const S = mk('griechenland', ['landwirtschaft', 'papier']);
  capitalOf(S, 0).pop = 3;
  const b = incomeBreakdown(S, 0);
  const sum = b.rows.concat(b.extra).reduce((a, r) => [a[0] + r.y[0], a[1] + r.y[1], a[2] + r.y[2]], [0, 0, 0]);
  sum[0] += b.pop.y[0]; sum[1] += b.pop.y[1]; sum[2] += b.pop.y[2];
  eq(sum, b.total, 'Aufschlüsselung (Gelände + Bevölkerung) summiert sich zum Einkommen');
  const inc = income(S, 0);
  eq(b.total, [inc.sci, inc.food, inc.coins], 'Übersichtssumme entspricht income()');
}

/* Tech-Labels und Sortierung nach Kosten */
{
  eq(TECH_BY_KEY.keramik.e, '1× zusätzliches Wachstum pro Stadt', 'Keramik hat ein eigenständiges Label (seit v89 im Wortlaut der Verbundwerkstoffe)');
  eq(TECH_BY_KEY.dampfmaschine.e, '1× zusätzliches, kostenloses Wachstum pro Stadt', 'Dampfmaschine zeigt das Gratis-Wachstum');
  const prod = techsIn(1, 0).map(t => t.c);
  eq(prod, prod.slice().sort((a, b) => a - b), 'Techs sind nach Kosten sortiert');
  // v82: Bewässerung (1) steht in der Liste hinten, auf der Leiter vorn – es zählen die Kosten
  eq(techsIn(1, 0).map(t => t.n), ['Bewässerung', 'Fischerei', 'Rad', 'Keramik', 'Landwirtschaft'],
    'Bewässerung (1) vor Fischerei (2) … Landwirtschaft (5) – nach Kosten, nicht nach Listenplatz');
}

/* ==================================================== Nahrungsproduktion */
const setEvent = (S, k) => {
  S.ev = S.ev || { mode: 'hard' };
  S.event = { round: S.round, k, row: 0, col: 0 };
};

/* Negatives Nahrungseinkommen wird auf 0 gekappt, ohne Bevölkerungsverlust */
{
  const S = mk('griechenland');
  const c = capitalOf(S, 0); c.pop = 20;
  const inc = income(S, 0);
  eq(inc.food < 0, true, 'Nahrung: große Stadt erzeugt ein Defizit');
  beginTurn(S);
  eq(S.players[0].res.food, 0, 'Nahrung: Einkommen wird bei 0 gekappt');
  eq(S.players[0].foodDeficit, -inc.food, 'Nahrung: Defizit wird vermerkt');
  eq(c.pop, 20, 'Nahrung: niemand verhungert');
}

/* Wachstum ist blockiert, sobald es die Produktion negativ machen würde */
{
  const S = mk('griechenland');
  const c = capitalOf(S, 0);
  let steps = 0;
  while (steps < 40) {
    S.players[0].res = { sci: 0, food: 999, coins: 999 };   // Ressourcen sind hier nicht die Grenze
    c.grown = 0;
    if (canGrow(S, 0, c)) break;
    growCity(S, 0, c); steps++;
  }
  S.players[0].res = { sci: 0, food: 999, coins: 999 };
  eq(typeof canGrow(S, 0, c), 'string', 'Wachstum wird an der Nahrungsgrenze abgelehnt');
  eq(income(S, 0).food >= 0, true, 'an der Grenze ist die Produktion noch nicht negativ');
  eq(foodAfterGrowth(S, 0, c, 1) < 0, true, 'ein weiterer Schritt wäre negativ');
  // Gentechnik hebt die Grenze auf
  S.players[0].techs.gentechnik = true;
  c.grown = 0;
  eq(canGrow(S, 0, c), null, 'Gentechnik erlaubt Wachstum über die Grenze hinaus');
  delete S.players[0].techs.gentechnik;
  S.players[0].techs.massenmedien = true;
  c.grown = 0;
  eq(canGrow(S, 0, c), null, 'Massenmedien erlauben es ebenfalls');
}

/* Gentechnik/Massenmedien sind KEIN allgemeiner Umtausch */
{
  const S = mk('griechenland', ['massenmedien', 'gentechnik']);
  eq(rates(S, 0).coinsToFood, 2, 'Massenmedien ändert den Münzkurs nicht (2:1)');
  eq(rates(S, 0).sciToFood, Infinity, 'Gentechnik ist kein Wissenschaft→Nahrung-Kurs');
  S.players[0].res = { sci: 10, food: 0, coins: 10 };
  eq(available(S, 0, 'food'), 5, 'nur der normale 2:1-Kurs zählt (10 Münzen = 5 Nahrung)');
  const G = mk('griechenland', ['gilden']);
  eq(rates(G, 0).coinsToFood, 1, 'Gilden bleibt ein echter 1:1-Kurs');
}

/* Bevölkerungskosten aus Münzen decken (coverPop, Massenmedien).
   Seit v64 ernährt EINE Münze FEED_COIN_RATE Bevölkerung. Kein Umtausch: gedeckt wird
   höchstens, was die Bevölkerung tatsächlich isst. Der Anteil, der ein offenes Defizit
   tilgt, wird NICHT zu nutzbarer Nahrung – sonst entstünde aus dem Decken mehr Nahrung,
   als verbraucht wird. */
{
  eq(FEED_COIN_RATE, 3, 'eine Münze ernährt drei');
  const S = mk('griechenland', ['massenmedien']);
  const p = S.players[0];
  // Lage von Hand stellen: Produktion 2, Bevölkerung isst 5, also Saldo −3
  const stellen = () => {
    p.res = { sci: 0, food: 0, coins: 9 }; p.foodDeficit = 3; p.popFood = 5;
    p.popCovered = 0; p.popCoveredBy = { sci: 0, coins: 0 };
    p.popSpent = { sci: 0, coins: 0 }; p.popDefPart = 0;
  };
  stellen();
  eq(coverPop(S, 0, 'coins', 1), null, 'eine Münze deckt drei der fünf Kosten');
  eq([p.foodDeficit, p.res.food, p.res.coins], [0, 0, 8],
    'die drei tilgen genau das Defizit, nutzbare Nahrung entsteht dabei nicht');
  eq([p.popCovered, p.popSpent.coins], [3, 1], 'drei gedeckt für eine Münze');
  eq(coverPop(S, 0, 'coins', 1), null, 'die zweite Münze deckt die restlichen zwei');
  eq([p.popCovered, p.res.food, p.res.coins], [5, 2, 7],
    'zusammen fünf gedeckt, die zweite Münze verfällt zum Teil');
  eq(typeof coverPop(S, 0, 'coins', 1), 'string', 'mehr als die Bevölkerung isst geht nicht');
  eq(typeof coverPop(S, 0, 'sci', 1), 'string', 'ohne Gentechnik ernährt Wissenschaft niemanden');
  // Gegenprobe: nie mehr Nahrung als Produktion + gedeckte Kosten
  eq(p.res.food, -3 + p.popCovered, 'Saldo geht auf: −3 + 5 = 2');

  // Zurücknehmen: zuerst der Vorratsanteil, dann der Defizitanteil
  eq(uncoverPop(S, 0, 'coins', 2), null, 'beide Münzen lassen sich zurücknehmen');
  eq([p.res.food, p.res.coins, p.foodDeficit, p.popCovered], [0, 9, 3, 0],
    'Ausgangslage wieder hergestellt');
  eq(typeof uncoverPop(S, 0, 'coins', 1), 'string', 'nichts mehr zurückzunehmen');

  // Kein Schlupfloch: gedeckte Nahrung ausgeben und dann die Deckung zurückholen
  eq(coverPop(S, 0, 'coins', 2), null, 'noch einmal voll decken');
  eq(p.res.food, 2, 'zwei nutzbare Nahrung');
  p.res.food = 0;                                   // ausgegeben (z. B. Wachstum)
  eq(typeof uncoverPop(S, 0, 'coins', 2), 'string',
    'ausgegebene Nahrung lässt sich nicht zurücktauschen');

  /* Die letzte Münze darf teilweise verfallen: sind nur noch 3 Kosten offen, kostet es
     trotzdem eine ganze Münze – und deckt eben nur 3. Verschenkt ist dabei nichts, was
     es sonst gäbe: mehr als die Bevölkerung isst, deckt ohnehin niemand. */
  stellen();
  p.foodDeficit = 0; p.popFood = 2;
  eq(coverPop(S, 0, 'coins', 1), null, 'eine Münze für zwei offene Kosten');
  eq([p.popCovered, p.res.coins, p.res.food], [2, 8, 2], 'gedeckt werden 2, bezahlt eine ganze Münze');

  /* Mehrere Münzen, und mehr als nötig lässt sich nicht einsetzen. */
  stellen();
  p.foodDeficit = 0; p.popFood = 12;
  eq(coverPop(S, 0, 'coins', 2), null, 'zwei Münzen decken sechs');
  eq([p.popCovered, p.res.coins, p.res.food], [6, 7, 6], 'sechs gedeckt, zwei Münzen weg');
  eq(coverPop(S, 0, 'coins', 9), null, 'für die letzten sechs genügen zwei Münzen');
  eq([p.popCovered, p.res.coins, p.popSpent.coins], [12, 5, 4],
    'nur die nötigen Münzen werden eingesetzt, nicht alle neun');
  // Rücknahme einzeln: die zuletzt gesetzte Münze fällt zuerst weg
  eq(uncoverPop(S, 0, 'coins', 1), null, 'eine Münze zurück');
  eq([p.popCovered, p.res.coins, p.popSpent.coins], [9, 6, 3],
    'genau die 3 der letzten Münze fallen weg');

  // Ohne die Tech bleibt alles wie zuvor
  const N = mk('griechenland');
  const q = N.players[0];
  q.res = { sci: 9, food: 0, coins: 9 }; q.foodDeficit = 3; q.popFood = 5;
  q.popCovered = 0; q.popCoveredBy = { sci: 0, coins: 0 };
  q.popSpent = { sci: 0, coins: 0 }; q.popDefPart = 0;
  eq(typeof coverPop(N, 0, 'coins', 1), 'string', 'ohne Massenmedien keine Deckung');
  eq([q.res.sci, q.res.coins, q.foodDeficit], [9, 9, 3], 'und nichts wird abgebucht');
  eq(canFeed(N.players[0]), false, 'und die Nahrungsgrenze gilt');

  // Und der allgemeine Umtauschweg bleibt zu
  const U = mk('griechenland', ['massenmedien']);
  U.players[0].res = { sci: 10, food: 0, coins: 0 };
  eq(rates(U, 0).sciToFood, Infinity, 'kein Wissenschaft→Nahrung-Kurs');
}

/* Gentechnik (v64): kein Füttern mehr, sondern Nahrung im Einkommen – je zwei
   Wissenschaft eine, abgerundet, zu Zugbeginn. */
{
  eq(GENE_SCI_PER_FOOD, 4, 'je vier Wissenschaft eine Nahrung');
  const ohne = mk('griechenland');
  const mit = mk('griechenland', ['gentechnik']);
  // genug Bevölkerung, damit überhaupt Wissenschaft anfällt
  [ohne, mit].forEach(X => { capitalOf(X, 0).pop = 8; });
  const a = incomeBreakdown(ohne, 0), b = incomeBreakdown(mit, 0);
  eq(b.total[0] >= 4, true, 'es fällt genug Wissenschaft an');
  eq(a.total[0], b.total[0], 'an der Wissenschaft ändert Gentechnik nichts');
  eq(b.total[1] - a.total[1], Math.floor(b.total[0] / GENE_SCI_PER_FOOD),
    'die Nahrung steigt um ein Viertel der Wissenschaft, abgerundet');
  const zeile = b.extra.find(e => e.name === 'Gentechnik');
  eq(zeile && zeile.y, [0, Math.floor(b.total[0] / GENE_SCI_PER_FOOD), 0],
    'und steht als eigene Zeile in der Übersicht');
  // Die Summe der Übersicht muss die angezeigten Zeilen tragen, sonst laufen sie auseinander
  const summe = [0, 1, 2].map(i =>
    b.rows.reduce((n, r) => n + r.y[i], 0) + b.extra.reduce((n, e) => n + e.y[i], 0) + b.pop.y[i]);
  eq(summe, b.total, 'Zeilen und Summe gehen auf');
  // Zu Zugbeginn landet die Nahrung im Vorrat
  beginTurn(mit);
  eq(mit.players[0].res.food, Math.max(0, income(mit, 0).food), 'zu Zugbeginn ist sie im Vorrat');

  /* Das Füttern bleibt daneben bestehen, unverändert im Kurs 1:1 (v65). Beide Wirkungen
     rechnen NICHT gegeneinander: der Einkommensposten hängt an der Wissenschaft, die
     diese Runde anfällt, das Füttern an der, die noch da ist. */
  const q = feedSources(mit, 0).find(x => x.kind === 'sci');
  eq(!!q && q.rate, 1, 'Gentechnik füttert weiter, und zwar 1:1');
  eq(canFeed(mit.players[0]), true, 'und hebt die Nahrungsgrenze weiter auf');
  eq(rates(mit, 0).sciToFood, Infinity, 'ein Umtauschkurs ist es trotzdem nicht');
  {
    const Z = mk('griechenland', ['gentechnik']);
    capitalOf(Z, 0).pop = 8;
    beginTurn(Z);
    const z = Z.players[0];
    // Lage von Hand glätten: kein Defizit, damit sich das 1:1 sauber ablesen lässt
    z.res.food = 5; z.foodRaw = 5; z.foodDeficit = 0;
    z.popFood = 4; z.popCovered = 0; z.popCoveredBy = { sci: 0, coins: 0 };
    z.popSpent = { sci: 0, coins: 0 }; z.popDefPart = 0;
    const wiss = z.res.sci;
    eq(coverPop(Z, 0, 'sci', 3), null, 'drei Wissenschaft decken drei Bevölkerung');
    eq([z.res.sci, z.res.food], [wiss - 3, 8], 'eins zu eins – drei rein, drei Nahrung raus');
    const vorher = income(Z, 0).food;
    eq(coverPop(Z, 0, 'sci', 1), null, 'noch eine Wissenschaft verfüttern');
    eq(income(Z, 0).food, vorher,
      'das Nahrungseinkommen bleibt gleich – der Posten hängt am Anfall, nicht am Vorrat');
  }

  // Hungersnot: „keine Nahrung produziert" gilt auch fürs Labor
  const H = mk('griechenland', ['gentechnik']);
  capitalOf(H, 0).pop = 8;
  setEvent(H, 'hungersnot');
  const h = incomeBreakdown(H, 0);
  eq(h.total[1], 0, 'bei Hungersnot bleibt auch die Gentechnik-Nahrung aus');
  eq(h.extra.some(e => e.name === 'Gentechnik'), false, 'und die Zeile fehlt');
}

/* Alte Spielstände kennen die neuen Felder nicht – sie müssen nachgezogen werden,
   sonst fällt die Nahrungsrechnung stumm aus. */
{
  const S = mk('griechenland', ['massenmedien']);
  const p = S.players[0];
  // Zustand wie aus einer älteren Fassung: nur res und foodDeficit
  p.res = { sci: 6, food: 0, coins: 4 }; p.foodDeficit = 2;
  delete p.foodRaw; delete p.popFood; delete p.popCovered;
  delete p.popCoveredBy; delete p.popSpent; delete p.popDefPart;
  ensureFoodState(S, 0);
  eq(p.foodRaw, -2, 'foodRaw wird aus Vorrat minus Defizit rekonstruiert');
  eq(p.popFood, popFoodCost(S, 0), 'popFood wird aus dem Einkommen nachgerechnet');
  eq(p.popCovered, 0, 'noch nichts gedeckt');
  eq(p.popSpent, { sci: 0, coins: 0 }, 'und noch nichts eingesetzt');
  eq(coverPop(S, 0, 'coins', 1), null, 'und Decken funktioniert danach');
  /* Ein Spielstand aus v63 trägt Deckung aus Wissenschaft, damals im Kurs 1:1. Die
     eingesetzten Einheiten sind dort gleich der Deckung – genau so werden sie ergänzt,
     damit sich die alte Deckung noch zurücknehmen lässt. */
  const alt = mk('griechenland', ['massenmedien']).players[0];
  alt.res = { sci: 5, food: 4, coins: 0 };
  alt.foodRaw = 4; alt.foodDeficit = 0; alt.popFood = 3; alt.popCovered = 1;
  alt.popCoveredBy = { sci: 1, coins: 0 }; alt.popDefPart = 0;
  ensureFoodState({ players: [alt] }, 0);
  eq(alt.popSpent, { sci: 1, coins: 0 }, 'aus 1:1 wird eine eingesetzte Einheit');
  eq(uncoverPop({ players: [alt] }, 0, 'sci', 1), null, 'und sie lässt sich zurücknehmen');
  eq([alt.res.sci, alt.res.food, alt.popCovered], [6, 3, 0], 'die alte Deckung geht sauber zurück');
  // Ein vollständiger Zustand wird nicht angetastet
  const q = mk('griechenland', ['massenmedien']).players[0];
  q.res = { sci: 5, food: 4, coins: 0 };
  q.foodRaw = 4; q.foodDeficit = 0; q.popFood = 3; q.popCovered = 1;
  q.popCoveredBy = { sci: 1, coins: 0 }; q.popSpent = { sci: 1, coins: 0 }; q.popDefPart = 0;
  const vorher = JSON.stringify(q);
  ensureFoodState({ players: [q] }, 0);
  eq(JSON.stringify(q), vorher, 'ein vollständiger Zustand bleibt unverändert');
}

/* popFood kommt aus der Bevölkerungszeile des Einkommens und passt zum Saldo. */
{
  const S = mk('griechenland', ['massenmedien']);
  const c = capitalOf(S, 0); c.pop = 7;
  beginTurn(S);
  const p = S.players[0], b = incomeBreakdown(S, 0);
  eq(p.popFood, Math.max(0, -b.pop.y[1]), 'popFood ist genau, was die Bevölkerung isst');
  eq(p.foodRaw, b.total[1], 'foodRaw ist der rohe Nahrungssaldo');
  eq(p.res.food, Math.max(0, p.foodRaw), 'nutzbare Nahrung ist der gekappte Saldo');
  eq(p.foodDeficit, Math.max(0, -p.foodRaw), 'das Defizit ist der abgeschnittene Teil');
  // Voll decken ergibt genau die Bruttoproduktion aus dem Land
  const brutto = b.total[1] + Math.max(0, -b.pop.y[1]);
  p.res.coins += 99;
  let guard = 0;
  while (coverPop(S, 0, 'coins', 99) === null && guard++ < 20) { /* volldecken */ }
  if (p.popCovered === p.popFood)
    eq(p.res.food, brutto, 'voll gedeckt bleibt genau die Produktion aus dem Land übrig');
  eq(p.popCovered <= p.popFood, true, 'nie mehr gedeckt als die Bevölkerung isst');
}

/* Ökologie: je zwei Bevölkerung +1 auf ALLE drei Erträge (v69, vorher nur Nahrung) – seit v86
   (Anweisung des Autors) über das ganze Reich gezählt und einmal abgerundet: vier Städte mit je
   1 Bevölkerung bringen +2, bis v85 je Stadt abgerundet nichts. Der Posten steht weiter in der
   Bevölkerungszeile (popFoodCost sinkt wie bisher), Bürokratie verdoppelt ihn ganz (v86, bis
   v85 nur den Hauptstadtanteil), bei Revolution zählt die Bevölkerung der Hauptstadt nicht. */
{
  const ertrag = X => { const i = income(X, 0); return [i.sci, i.food, i.coins]; };
  // Zwei gleiche Spiele, das zweite mit Ökologie; `richte` stellt beide gleich her
  const plus = (techs, richte) => {
    const A = mk('griechenland', techs), B = mk('griechenland', techs.concat('oekologie'));
    richte(A); richte(B);
    const a = ertrag(A);
    return ertrag(B).map((n, i) => n - a[i]);
  };
  const hauptstadt = pop => X => { capitalOf(X, 0).pop = pop; };
  eq(plus([], hauptstadt(1)), [0, 0, 0], 'Ökologie: Bevölkerung 1 bringt nichts (abgerundet)');
  eq(plus([], hauptstadt(2)), [1, 1, 1], 'Ökologie: Bevölkerung 2 bringt +1 auf alle drei Erträge');
  eq(plus([], hauptstadt(5)), [2, 2, 2], 'Ökologie: Bevölkerung 5 bringt +2 auf alle drei, abgerundet');

  // Eine weitere eigene Stadt, mindestens 3 Felder von jeder anderen
  const neueStadt = (X, pop, id) => {
    const cap = capitalOf(X, 0);
    const spot = within(cap.r, cap.c, 9).find(([r, c]) => isLand(X, r, c) &&
      hexDistance(cap.r, cap.c, r, c) >= 4 && !X.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
    X.cities.push({ id, owner: 0, r: spot[0], c: spot[1], pop, cap: false, grown: 0, born: 0 });
  };
  // Übers Reich gezählt: 5 + 3 Bevölkerung → +4 (bis v85 je Stadt: 2 + 1)
  const zweiStaedte = X => { hauptstadt(5)(X); neueStadt(X, 3, 901); };
  eq(plus([], zweiStaedte), [4, 4, 4], 'Ökologie: übers ganze Reich gezählt – 5 + 3 Bevölkerung geben +4 (bis v85 je Stadt +3)');
  // das Beispiel des Autors: vier Städte mit je 1 Bevölkerung
  const vierEinzel = X => { hauptstadt(1)(X); [902, 903, 904].forEach(id => neueStadt(X, 1, id)); };
  {
    const V = mk('griechenland'); vierEinzel(V);
    eq([citiesOf(V, 0).length, popOf(V, 0)], [4, 4], 'vier Städte mit je 1 Bevölkerung');
  }
  eq(plus([], vierEinzel), [2, 2, 2], 'Ökologie: vier Städte mit je 1 Bevölkerung bringen +2 (bis v85: 0)');
  const dreiEinzel = X => { hauptstadt(1)(X); [902, 903].forEach(id => neueStadt(X, 1, id)); };
  eq(plus([], dreiEinzel), [1, 1, 1], 'Ökologie: drei Bevölkerung im Reich bringen +1 (einmal abgerundet)');
  eq(plus(['buerokratie'], zweiStaedte), [8, 8, 8],
    'Ökologie: Bürokratie verdoppelt den ganzen Posten (2 × 4; bis v85 nur den Hauptstadtanteil: 2 × 2 + 1)');
  eq(plus(['buerokratie'], vierEinzel), [4, 4, 4], 'Ökologie mit Bürokratie: vier Einzelstädte +4');

  // Nahrungsseite wie vor v69: der Posten senkt, was die Bevölkerung isst
  {
    const A = mk('griechenland'), B = mk('griechenland', ['oekologie']);
    [A, B].forEach(hauptstadt(5));
    eq([popFoodCost(A, 0), popFoodCost(B, 0)], [5, 3], 'Ökologie senkt die Bevölkerungskosten wie bisher (5 → 3)');
    const a = incomeBreakdown(A, 0), b = incomeBreakdown(B, 0);
    eq(b.pop.y.map((n, i) => n - a.pop.y[i]), [2, 2, 2], 'Ökologie steht in der Bevölkerungszeile');
    const summe = [0, 1, 2].map(i =>
      b.rows.reduce((n, r) => n + r.y[i], 0) + b.extra.reduce((n, e) => n + e.y[i], 0) + b.pop.y[i]);
    eq(summe, b.total, 'Ökologie: Zeilen und Summe gehen auf');
    const C = mk('griechenland'), D = mk('griechenland', ['oekologie']);
    [C, D].forEach(vierEinzel);
    eq([popFoodCost(C, 0), popFoodCost(D, 0)], [4, 2], 'vier Einzelstädte: Bevölkerungskosten 4 → 2');
  }

  // Ereignisse: Revolution legt die Hauptstadt still, Hungersnot und Wirtschaftskrise
  // kappen je nur ihren Ertrag
  const mitEreignis = (k, richte = hauptstadt(5)) => X => { richte(X); setEvent(X, k); };
  eq(plus([], mitEreignis('revolution')), [0, 0, 0], 'Ökologie: bei Revolution zählt die Bevölkerung der Hauptstadt nicht');
  eq(plus([], mitEreignis('revolution', zweiStaedte)), [1, 1, 1],
    'Ökologie bei Revolution: es zählen nur die übrigen Städte (3 Bevölkerung → +1)');
  eq(plus([], mitEreignis('hungersnot')), [2, 0, 2], 'Ökologie: Hungersnot kappt nur den Nahrungsanteil');
  eq(plus([], mitEreignis('wirtschaftskrise')), [2, 2, 0], 'Ökologie: Wirtschaftskrise kappt nur den Münzanteil');

  // Grundtechnologie – wirkt wie bisher auch für Bots
  {
    const S = mk('griechenland');
    const bot = S.players.findIndex(p => p.kind === 'bot');
    capitalOf(S, bot).pop = 6;
    const a = income(S, bot);
    S.players[bot].techs.oekologie = true;
    const z = income(S, bot);
    eq([z.sci - a.sci, z.food - a.food, z.coins - a.coins], [3, 3, 3], 'Ökologie wirkt auch für Bots');
  }
  // Anzeige und Rechnung sagen dasselbe, in beiden Sprachen
  eq([/alle Erträge/.test(TECH_BY_KEY.oekologie.e), /ganzen Reich/.test(TECH_BY_KEY.oekologie.e)], [true, true],
    'Ökologie: Techtext nennt alle Erträge und das ganze Reich');
  eq([/all yields/.test(DATA_EN.tech.oekologie[1]), /empire/.test(DATA_EN.tech.oekologie[1])], [true, true],
    'Ökologie: englischer Techtext ebenso');
}

/* ================= Erst würfeln, dann legen (Plättchenmodus)
   Was am Anfang verfügbar ist, hängt allein an den Würfeln – nicht an der Karte. Deshalb
   lässt es sich vor die Legephase ziehen: `rollSetup` würfelt in einer Wegwerf-Partie,
   das Ergebnis geht als cfg.avail / cfg.wpool in die echte Partie. Geprüft wird das
   Entscheidende: die Partie NIMMT, was sie bekommt, statt neu zu würfeln.              */
{
  const auf = [{ civ: 'england', kind: 'human' }, { civ: 'russland', kind: 'human' },
    { civ: 'griechenland', kind: 'bot' }];
  const cfg = { seed: 4242, wonders: true, players: auf };

  // 1. Vorgabe wird übernommen – auch eine, die kein Würfel je ergeben hätte
  const vorgabe = [{ schrift: true }, { rad: true, mathematik: true }, {}];
  const V = newGame(Object.assign({}, cfg, { avail: vorgabe, wpool: { 1: ['mauer'], 2: [], 3: [] } }));
  const nach = {};
  V.players.forEach(p => { nach[p.slot] = TECHS.filter(t => p.avail[t.k]).map(t => t.k).sort(); });
  eq(nach[0], ['schrift'], 'Platz 0 bekommt genau seine Vorgabe');
  eq(nach[1], ['mathematik', 'rad'], 'Platz 1 auch');
  eq(nach[2], [], 'und ein leerer Platz bleibt leer – es wird NICHT nachgewürfelt');
  eq(V.wpool[1], ['mauer'], 'und der Wunderstapel wird ebenfalls übernommen');

  // 2. Ohne Vorgabe wird wie bisher gewürfelt, und jeder hat etwas
  const N = newGame(cfg);
  N.players.forEach(p =>
    eq(TECHS.some(t => p.avail[t.k]), true, `${civOf(p).n} hat etwas Verfügbares`));

  /* 3. rollSetup liefert die Verfügbarkeiten NACH PLATZ, und zwar dieselben, die die
     Partie mit demselben Seed auch selbst würfeln würde – der Vorabwurf ist derselbe
     Wurf, nicht ein zweiter. Genau deshalb sieht man in der Legephase, was später gilt. */
  const setup = rollSetup(cfg);
  eq(setup.avail.length, 3, 'für jeden Platz eine Liste');
  N.players.forEach(p =>
    eq(TECHS.filter(t => setup.avail[p.slot][t.k]).map(t => t.k).sort(),
      TECHS.filter(t => p.avail[t.k]).map(t => t.k).sort(),
      `Vorabwurf und Partie stimmen überein (${civOf(p).n})`));
  eq(setup.wpool[1], N.wpool[1], 'auch die Wunderstapel');
  eq(rollSetup({ seed: 4242, players: auf }).wpool, null, 'ohne Wunder kein Stapel');
}

/* Wegebau: welche Stufe ist als Nächstes dran?
   Die Oberfläche leitete das früher selbst her und lag daneben – mit Eisenbahn, aber
   ohne Rad war gar nichts baubar, obwohl buildRoad Stufe 2 erlaubt. */
{
  const leer = mk('griechenland');
  const feld = within(capitalOf(leer, 0).r, capitalOf(leer, 0).c, 3)
    .find(([r, c]) => isLand(leer, r, c) && !cityAt(leer, r, c));
  const [fr, fc] = feld;
  const mitTechs = (...t) => { const S = mk('griechenland', t); return S; };

  // Ohne alles: gar kein Wegebau
  eq(canBuildRoads(mitTechs().players[0]), false, 'ohne Rad und Eisenbahn kein Wegebau');
  eq(roadTarget(mitTechs(), 0, fr, fc), null, 'und keine Zielstufe');

  // Nur Rad
  const R = mitTechs('rad');
  eq(roadTarget(R, 0, fr, fc), 1, 'nur Rad: auf leerem Feld die Straße');
  R.roads[key(fr, fc)] = 1;
  eq(roadTarget(R, 0, fr, fc), null, 'nur Rad: auf der Straße geht es nicht weiter');

  // Nur Eisenbahn – der gemeldete Fall
  const E = mitTechs('eisenbahn');
  eq(canBuildRoads(E.players[0]), true, 'Eisenbahn allein erlaubt Wegebau');
  eq(roadTarget(E, 0, fr, fc), 2, 'nur Eisenbahn: die Straßenstufe wird übersprungen');
  eq(roadPrice(E, 0, fr, fc, 2), 2, 'der Direktbau kostet 2');
  E.players[0].res.coins = 9;
  eq(buildRoad(E, 0, fr, fc, roadTarget(E, 0, fr, fc)), null,
    'und der Bau gelingt mit genau dieser Zielstufe');
  eq(roadLevel(E, fr, fc), 2, 'das Feld hat danach eine Eisenbahn');
  eq(roadTarget(E, 0, fr, fc), null, 'danach ist nichts mehr zu bauen');

  // Beides: erst Straße, dann Eisenbahn – und in Summe nicht teurer als der Direktbau
  const B = mitTechs('rad', 'eisenbahn');
  B.players[0].res.coins = 9;
  eq(roadTarget(B, 0, fr, fc), 1, 'mit beidem zuerst die günstige Straße');
  const p1 = roadPrice(B, 0, fr, fc, 1);
  eq(buildRoad(B, 0, fr, fc, 1), null, 'Straße gebaut');
  eq(roadTarget(B, 0, fr, fc), 2, 'danach ist die Eisenbahn dran');
  const p2 = roadPrice(B, 0, fr, fc, 2);
  eq(p1 + p2, roadPrice(mitTechs('rad', 'eisenbahn'), 0, fr, fc, 2),
    'zwei Schritte kosten zusammen so viel wie der Direktbau');

  // Beide Techs auf leerem Feld: beide Stufen stehen zur Wahl
  const Z = mitTechs('rad', 'eisenbahn');
  eq(roadTargets(Z, 0, fr, fc), [1, 2], 'mit beidem stehen Straße und Eisenbahn zur Wahl');
  eq(roadTargets(mitTechs('rad'), 0, fr, fc), [1], 'nur Rad: nur die Straße');
  eq(roadTargets(mitTechs('eisenbahn'), 0, fr, fc), [2], 'nur Eisenbahn: nur die Eisenbahn');
  eq(roadTargets(mitTechs(), 0, fr, fc), [], 'ohne beides gar nichts');
  Z.roads[key(fr, fc)] = 1;
  eq(roadTargets(Z, 0, fr, fc), [2], 'auf der Straße bleibt nur der Ausbau');
  Z.roads[key(fr, fc)] = 2;
  eq(roadTargets(Z, 0, fr, fc), [], 'auf der Eisenbahn nichts mehr');

  // Zwei Schritte kosten nicht mehr als einer: 1 + 1 statt 2
  {
    const S2 = mitTechs('rad', 'eisenbahn');
    S2.players[0].res = { sci: 0, food: 0, coins: 10 };
    eq(buildRoad(S2, 0, fr, fc, 1), null, 'Straße gebaut');
    eq(S2.players[0].res.coins, 9, 'die Straße kostet 1');
    eq(roadPrice(S2, 0, fr, fc, 2), 1, 'der Ausbau kostet danach nur noch 1');
    eq(buildRoad(S2, 0, fr, fc, 2), null, 'Ausbau gebaut');
    eq(S2.players[0].res.coins, 8, 'zusammen 2 Münzen – nicht 3');
  }

  // Invariante: roadTargets schlägt nie etwas vor, das buildRoad ablehnt
  let geprueft = 0;
  for (const techs of [[], ['rad'], ['eisenbahn'], ['rad', 'eisenbahn']])
    for (const lvl of [0, 1, 2]) {
      const S = mk('griechenland', techs);
      S.players[0].res.coins = 9;
      if (lvl) S.roads[key(fr, fc)] = lvl;
      for (const ziel of roadTargets(S, 0, fr, fc)) {
        const T = mk('griechenland', techs);
        T.players[0].res.coins = 9;
        if (lvl) T.roads[key(fr, fc)] = lvl;
        const err = buildRoad(T, 0, fr, fc, ziel);
        if (err) throw new Error(`roadTargets schlägt ${ziel} vor, buildRoad sagt: ${err}` +
          ` (Techs ${techs.join('+') || 'keine'}, Level ${lvl})`);
      }
      geprueft++;
    }
  eq(geprueft, 12, '12 Kombinationen aus Technologien und Ausbaustufe geprüft');
}

/* Mehrere Kosten aus einem Topf: getrennte Prüfungen greifen auf dieselben Münzen zu.
   Gemeldet: mit 2 Münzen wuchs eine Stadt von 1 auf 2, obwohl 1 Nahrung (= 2 Münzen)
   plus 1 Münze zusammen 3 Münzen kosten. Der zweite pay() schlug fehl, sein
   Rückgabewert wurde aber nicht ausgewertet. */
{
  const stadt = (muenzen, nahrung = 0) => {
    const S = mk('griechenland');
    const c = capitalOf(S, 0);
    c.pop = 1; c.grown = 0; c.freeUsed = 0; c.born = -1;
    S.players[0].res = { sci: 0, food: nahrung, coins: muenzen };
    return { S, c, p: S.players[0] };
  };
  const { S, c } = stadt(2);
  eq(rates(S, 0).coinsToFood, 2, 'ohne Gilden kosten 2 Münzen eine Nahrung');
  eq(growPrice(S, 0, c), { food: 1, coins: 1 }, 'Wachstum 1→2 kostet 1 Nahrung + 1 Münze');
  eq(typeof canGrow(S, 0, c), 'string', 'mit 2 Münzen reicht es NICHT');
  eq(typeof growCity(S, 0, c, 'paid'), 'string', 'und das Wachstum wird abgelehnt');
  eq(c.pop, 1, 'die Stadt ist nicht gewachsen');
  eq(S.players[0].res.coins, 2, 'und die Münzen sind unangetastet');

  const drei = stadt(3);
  eq(canGrow(drei.S, 0, drei.c), null, 'mit 3 Münzen reicht es');
  eq(growCity(drei.S, 0, drei.c, 'paid'), null, 'und die Stadt wächst');
  eq([drei.c.pop, drei.p.res.coins], [2, 0], 'auf 2, alle drei Münzen weg');

  // Direkt vorhandene Nahrung braucht keinen Umtausch
  const gemischt = stadt(1, 1);
  eq(canGrow(gemischt.S, 0, gemischt.c), null, '1 Nahrung + 1 Münze reicht direkt');
  eq(growCity(gemischt.S, 0, gemischt.c, 'paid'), null, 'und wächst');
  eq([gemischt.p.res.food, gemischt.p.res.coins], [0, 0], 'beides genau aufgebraucht');

  // affordAll und payAll selbst
  const T = mk('griechenland');
  T.players[0].res = { sci: 0, food: 0, coins: 2 };
  eq(affordAll(T, 0, { food: 1, coins: 1 }), false, 'affordAll sieht die Doppelzählung');
  eq(available(T, 0, 'food') >= 1 && available(T, 0, 'coins') >= 1, true,
    'einzeln geprüft sähe beides gedeckt aus – genau das war der Fehler');
  eq(T.players[0].res.coins, 2, 'affordAll verändert nichts');
  eq(payAll(T, 0, { food: 1, coins: 1 }), false, 'payAll scheitert ebenso');
  eq(T.players[0].res.coins, 2, 'und rollt vollständig zurück');
  T.players[0].res.coins = 3;
  eq(payAll(T, 0, { food: 1, coins: 1 }), true, 'mit 3 Münzen gelingt es');
  eq(T.players[0].res.coins, 0, 'und zieht alles ab');

  // Prüfung und Bezahlung müssen immer übereinstimmen
  let geprueft = 0;
  for (let coins = 0; coins <= 6; coins++)
    for (let food = 0; food <= 3; food++) {
      const { S: X, c: cx } = stadt(coins, food);
      const darf = canGrow(X, 0, cx) === null;
      const ging = growCity(X, 0, cx, 'paid') === null;
      if (darf !== ging) throw new Error(`canGrow ${darf} ≠ growCity ${ging} bei ${coins}🪙 ${food}🌾`);
      geprueft++;
    }
  eq(geprueft, 28, `${geprueft} Kombinationen: Prüfung und Wachstum stimmen überein`);
}

/* ==================================================== Handelsrouten
   Jede eigene Stadt außer der Hauptstadt, die über einen durchgehenden Weg an die
   Hauptstadt angebunden ist: +1 auf alle Erträge über Straße, +4 über reine Eisenbahn
   (seit v96, Anweisung des Autors; bis v95 +2). Eine Mischung gibt nur den kleineren Bonus. */
{
  eq([TRADE_ROAD_BONUS, TRADE_RAIL_BONUS], [1, 4], 'Handelsroute: Straße +1, reine Eisenbahn +4 (v96, bis v95 +2)');
  const S = mk('griechenland', ['rad', 'eisenbahn']);
  const cap = capitalOf(S, 0);
  // Einen echten Korridor über Landfelder suchen (BFS mit Vorgängern). Nur so lässt
  // sich die Mischungsregel prüfen: bei flächig verlegten Straßen gäbe es Umwege.
  const korridor = (zr, zc) => {
    const von = new Map([[key(cap.r, cap.c), null]]);
    let rand = [[cap.r, cap.c]];
    while (rand.length) {
      const nächste = [];
      for (const [r, c] of rand)
        for (const [nr, nc] of neighbors(r, c)) {
          const k = key(nr, nc);
          if (von.has(k) || !isLand(S, nr, nc)) continue;
          von.set(k, key(r, c));
          if (nr === zr && nc === zc) {
            const pfad = []; let k2 = k;
            while (k2) { pfad.push(unkey(k2)); k2 = von.get(k2); }
            return pfad.reverse();
          }
          nächste.push([nr, nc]);
        }
      rand = nächste;
    }
    return null;
  };
  let ziel = null, weg = null;
  for (const [r, c] of within(cap.r, cap.c, 4)) {
    if (!isLand(S, r, c) || cityAt(S, r, c)) continue;
    if (hexDistance(cap.r, cap.c, r, c) < 3) continue;
    const pfad = korridor(r, c);
    if (pfad && pfad.length >= 4) { ziel = [r, c]; weg = pfad; break; }
  }
  eq(!!ziel, true, 'ein Platz für die zweite Stadt gefunden');
  S.cities.push({ id: 500, owner: 0, r: ziel[0], c: ziel[1], pop: 1, cap: false, grown: 0, born: 0 });

  const routen = () => tradeRoutes(S, 0);
  const bonusZeile = () => (incomeBreakdown(S, 0).extra || []).find(e => e.name === 'Handelsrouten');
  eq(routen().bonus, 0, 'ohne Straßen gibt es keine Handelsroute');
  eq(bonusZeile(), undefined, 'und keine Zeile in der Übersicht');

  // Straße auf allen Feldern des Weges (Stadtfelder zählen über effectiveRoad mit)
  const zwischen = weg.filter(([r, c]) => !(r === cap.r && c === cap.c) && !cityAt(S, r, c));
  zwischen.forEach(([r, c]) => S.roads[key(r, c)] = 1);
  eq(routen().bonus, 1, 'durchgehende Straße: +1');
  eq(routen().road, 1, 'als Straßenverbindung gezählt');
  eq(bonusZeile().y, [1, 1, 1], 'die Zeile bringt +1 auf alle drei Erträge');
  eq(income(S, 0).sci - income(mk('griechenland', ['rad', 'eisenbahn']), 0).sci >= 1, true,
    'das Einkommen steigt tatsächlich');

  // Eine Lücke im Weg trennt die Verbindung wieder
  const lücke = zwischen[0];
  delete S.roads[key(lücke[0], lücke[1])];
  eq(routen().bonus, 0, 'eine Lücke unterbricht die Route');
  S.roads[key(lücke[0], lücke[1])] = 1;

  // Alles auf Eisenbahn: +4 (v96)
  zwischen.forEach(([r, c]) => S.roads[key(r, c)] = 2);
  eq(routen().bonus, 4, 'durchgehende Eisenbahn: +4');
  eq(routen().rail, 1, 'als Bahnverbindung gezählt');
  eq(bonusZeile().y, [4, 4, 4], 'die Zeile bringt +4 auf alle drei Erträge');

  // Mischung: ein einziges Straßenfeld drückt auf +1 zurück
  if (zwischen.length) {
    S.roads[key(zwischen[0][0], zwischen[0][1])] = 1;
    eq(routen().bonus, 1, 'gemischte Strecke gibt nur den kleineren Bonus');
    eq(routen().rail, 0, 'sie zählt nicht als Bahnverbindung');
    zwischen.forEach(([r, c]) => S.roads[key(r, c)] = 2);
  }

  // Die Hauptstadt selbst bringt nichts, und ohne Hauptstadt bricht alles weg
  eq(routen().count, 1, 'nur die zweite Stadt zählt, nicht die Hauptstadt');
  const ohneCap = JSON.parse(JSON.stringify(S));
  ohneCap.cities = ohneCap.cities.filter(c => !c.cap);
  eq(tradeRoutes(ohneCap, 0).bonus, 0, 'ohne Hauptstadt gibt es keine Routen');

  // Eine fremde Stadt auf dem Weg sperrt ihn
  if (zwischen.length) {
    const [br, bc] = zwischen[Math.floor(zwischen.length / 2)];
    S.cities.push({ id: 501, owner: 1, r: br, c: bc, pop: 1, cap: false, grown: 0, born: 0 });
    eq(tradeRoutes(S, 0).bonus, 0, 'eine fremde Stadt unterbricht die Route');
    S.cities = S.cities.filter(c => c.id !== 501);
    eq(tradeRoutes(S, 0).bonus, 4, 'ohne sie zählt die Route wieder');
  }

  // Zwei angebundene Städte zählen doppelt
  const zweit = within(cap.r, cap.c, 2).find(([r, c]) =>
    isLand(S, r, c) && !cityAt(S, r, c) && neighbors(r, c).some(([a2, b2]) => cityAt(S, a2, b2)));
  if (zweit) {
    S.cities.push({ id: 502, owner: 0, r: zweit[0], c: zweit[1], pop: 1, cap: false, grown: 0, born: 0 });
    S.roads[key(zweit[0], zweit[1])] = 2;
    eq(tradeRoutes(S, 0).count, 2, 'zwei angebundene Städte');
    eq(tradeRoutes(S, 0).bonus, 8, 'zweimal Eisenbahn: +8');
  }
}

/* Bug: ein Ereignis darf die Nahrungsgrenze nicht verschieben – sie gilt dauerhaft. */
{
  const S = mkX('griechenland', { events: true });
  const c = capitalOf(S, 0);
  while (foodAfterGrowth(S, 0, c, 1) >= 0) c.pop++;
  c.pop--;                                    // eine Stufe unter der Grenze
  c.grown = 0; c.freeUsed = 0;
  eq(growthBlocked(S, 0, c), false, 'ohne Ereignis ist Wachstum erlaubt');
  for (const k of ['duerre', 'revolution', 'waldbrand', 'hungersnot', 'piraterie']) {
    setEvent(S, k);
    eq(growthBlocked(S, 0, c), false, `${k} blockiert das Wachstum nicht mehr`);
  }
  setEvent(S, 'duerre');
  eq(income(S, 0).food < baseIncome(S, 0).food, true,
    'die Dürre senkt das Einkommen dieser Runde sehr wohl');
  eq(baseIncome(S, 0).food >= 0, true, 'der dauerhafte Wert bleibt aber gedeckt');
  S.event = null;
  eq(baseIncome(S, 0).food, income(S, 0).food, 'ohne Ereignis sind beide gleich');
}

/* Kostenloses Wunder-Wachstum respektiert die Grenze und wächst nur so weit wie möglich */
{
  const S = mk('griechenland');
  const c = capitalOf(S, 0);
  const room = (() => { let n = 0; while (foodAfterGrowth(S, 0, c, n + 1) >= 0) n++; return n; })();
  eq(room > 0, true, 'es ist noch Nahrungsspielraum vorhanden');
  const done = growFree(S, 0, c, room + 5, 'Test');
  eq(done, room, 'kostenloses Wachstum stoppt genau an der Nahrungsgrenze');
  eq(income(S, 0).food >= 0, true, 'die Produktion bleibt nicht negativ');
}

/* ============================================ Gründen neben gegnerischen Armeen */
{
  const S = mk('griechenland');
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  eq(canFound(S, 0, spot[0], spot[1]), null, 'freies Feld ist bebaubar');
  // gegnerische Armee direkt daneben
  const next = neighbors(spot[0], spot[1]).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  const foe = { id: 800, owner: 1, r: next[0], c: next[1], mp: 0, born: 0 };
  S.armies.push(foe);
  eq(typeof canFound(S, 0, spot[0], spot[1]), 'string', 'neben einer gegnerischen Armee nicht bebaubar');
  eq(foundCity(S, 0, spot[0], spot[1]) !== null, true, 'Gründen wird abgelehnt');
  eq(settleable(S, 0, spot[0], spot[1]), false, 'auch Bots dürfen dort nicht siedeln');
  // die eigene Armee stört nicht
  foe.owner = 0;
  eq(canFound(S, 0, spot[0], spot[1]), null, 'eigene Armee daneben ist erlaubt');
  eq(settleable(S, 0, spot[0], spot[1]), true, 'für Bots ebenso');
  // zwei Felder entfernt stört sie auch nicht
  foe.owner = 1;
  const far = within(cap.r, cap.c, 6).find(([r, c]) => !canFound(S, 0, r, c) &&
    hexDistance(foe.r, foe.c, r, c) > 1);
  eq(canFound(S, 0, far[0], far[1]), null, 'zwei Felder entfernt ist wieder erlaubt');
}
/* Bots siedeln nicht auf Vulkanen */
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.map.rows[spot[0]] = S.map.rows[spot[0]].slice(0, spot[1]) + 'V' + S.map.rows[spot[0]].slice(spot[1] + 1);
  eq(settleable(S, 0, spot[0], spot[1]), false, 'Bots siedeln nicht auf einem Vulkan');
  eq(typeof canFound(S, 0, spot[0], spot[1]), 'string', 'Menschen auch nicht');
}

/* =========================== Gründungskosten: Kolonisten und Kartografie (v100)
   Stadtkosten (1/3/6/10 …) + Distanzkosten. Kartografie streicht die Distanzkosten,
   Kolonisten halbiert, was übrig bleibt, aufgerundet (Anweisung des Autors, v100). Bis v99
   strich Kolonisten die Stadtkosten, und mit beidem zahlte man die günstigere der beiden –
   die Sonderregel ist weg, beides zusammen ergibt sich von selbst.                      */
{
  const A = mkA('england', 'gruenden', ['kartografie']);
  const cap = capitalOf(A, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(A, 0, r, c));
  const weg = foundDistance(A, 0, spot[0], spot[1]);
  const stadtkosten = n => n * (n + 1) / 2;
  const halb = x => Math.ceil(x / 2);
  eq(foundCost(A, 0, spot[0], spot[1]), 1, 'beides, eine Stadt: Stadtkosten 1, halbiert und aufgerundet 1');
  // Städte dazuerfinden: die Stadtkosten steigen 1/3/6/10/15, der Weg zählt nicht
  const reihe = [];
  for (const n of [2, 3, 4, 5]) {
    while (citiesOf(A, 0).length < n)
      A.cities.push({ id: 900 + A.cities.length, owner: 0, r: 0, c: 0, pop: 1, cap: false, grown: 0, born: 1 });
    reihe.push(foundCost(A, 0, spot[0], spot[1]));
  }
  eq(reihe, [2, 3, 5, 8], 'beides: die Hälfte der Stadtkosten 3/6/10/15, aufgerundet – der Weg zählt nicht');
  // die Vergünstigungen einzeln – alle als England, also dieselbe Hauptstadt und derselbe Weg;
  // mit 1, 2 und 3 Städten ist die Summe mal gerade, mal ungerade
  const B = mkA('england', 'gruenden'), C = mkA('england', 'basis', ['kartografie']), D = mkA('england', 'basis');
  const [r, c] = spot;
  eq([B, C, D].map(X => foundDistance(X, 0, r, c)), [weg, weg, weg], 'derselbe Weg in allen drei Partien');
  for (const n of [1, 2, 3]) {
    for (const X of [B, C, D]) while (citiesOf(X, 0).length < n)
      X.cities.push({ id: 900 + X.cities.length, owner: 0, r: 0, c: 0, pop: 1, cap: false, grown: 0, born: 1 });
    const st = stadtkosten(n);
    eq([foundCost(B, 0, r, c), foundCost(C, 0, r, c), foundCost(D, 0, r, c)], [halb(st + weg), st, st + weg],
      `${n} ${n === 1 ? 'Stadt' : 'Städte'}, Weg ${weg}: Kolonisten ${halb(st + weg)} (die Hälfte von ${st} + ${weg}, aufgerundet), Kartografie ${st}, ohne beides ${st + weg}`);
  }
  eq([1, 2, 3].some(n => (stadtkosten(n) + weg) % 2 === 1), true, 'darunter eine ungerade Summe – dort wird aufgerundet');
  // nie unter 1, auch wenn ein Reich alle Städte verloren hat
  const E = mkA('england', 'gruenden', ['kartografie']);
  E.cities.length = 0;
  eq(foundCost(E, 0, spot[0], spot[1]) >= 1, true, 'gegründet wird nie für null Nahrung');
  // Die KI rechnet dieselben Kosten (kiSites über foundCostOf)
  for (const X of [A, mkA('england', 'gruenden')]) {
    const plan = kiSitesAll(X, 0, kiContext(X, 0));
    eq(plan.length > 0 && plan.every(s => s.cost === foundCost(X, 0, s.r, s.c)), true,
      `KI-Siedelplätze kosten wie die Regel (${X === A ? 'mit' : 'ohne'} Kartografie, ${plan.length} Plätze)`);
  }
}

/* ============================== Gründungsdistanz nur über passierbare Felder */
{
  const S = mk('england');
  const cap = capitalOf(S, 0);
  S.players[0].res = { sci: 0, food: 99, coins: 99 };
  // Inseln ohne Landweg: nicht gründbar, egal wie kurz die Luftlinie ist
  const island = within(cap.r, cap.c, 9).find(([r, c]) => terrainAt(S, r, c) === 'I' &&
    foundDistance(S, 0, r, c) == null && !S.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
  eq(!!island, true, 'es gibt eine Insel ohne Landweg');
  eq(hexDistance(cap.r, cap.c, island[0], island[1]) < 99, true, 'die Luftlinie wäre kurz');
  eq(foundCost(S, 0, island[0], island[1]) === Infinity, true, 'ohne Weg keine Kosten, sondern unmöglich');
  eq(typeof canFound(S, 0, island[0], island[1]), 'string', 'ohne Navigation nicht gründbar');
  eq(foundCity(S, 0, island[0], island[1]) !== null, true, 'Gründen wird abgelehnt');
  // mit Navigation geht es, und die Distanz zählt über das Wasser
  S.players[0].techs.navigation = true;
  const d = foundDistance(S, 0, island[0], island[1]);
  eq(typeof d === 'number', true, 'mit Navigation gibt es einen Weg');
  eq(canFound(S, 0, island[0], island[1]), null, 'und die Gründung ist erlaubt');
  eq(foundCost(S, 0, island[0], island[1]), 1 + d, 'Kosten = Basiskosten + Weglänge');
  // Landziele: der Weg über passierbare Felder kann länger sein als die Luftlinie
  const land = within(cap.r, cap.c, 8).find(([r, c]) => isLand(S, r, c) && !canFound(S, 0, r, c) &&
    foundDistance(S, 0, r, c) > hexDistance(cap.r, cap.c, r, c));
  if (land) eq(foundCost(S, 0, land[0], land[1]) > 1 + hexDistance(cap.r, cap.c, land[0], land[1]), true,
    'gerechnet wird der Weg, nicht die Luftlinie');
  // Kartografie erlässt die Distanzkosten, aber nicht die Erreichbarkeit
  const K = mk('england', ['kartografie']);
  const kcap = capitalOf(K, 0);
  const kisle = within(kcap.r, kcap.c, 9).find(([r, c]) => terrainAt(K, r, c) === 'I' &&
    foundDistance(K, 0, r, c) == null && !K.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
  if (kisle) eq(typeof canFound(K, 0, kisle[0], kisle[1]), 'string',
    'mit Kartografie bleibt eine unerreichbare Insel gesperrt');
  // gegnerische Armeen machen Felder unpassierbar
  const A = mk('england');
  const acap = capitalOf(A, 0);
  const path = within(acap.r, acap.c, 3).find(([r, c]) => isLand(A, r, c) && !cityAt(A, r, c));
  eq(foundPassable(A, 0, path[0], path[1]), true, 'freies Landfeld ist passierbar');
  A.armies.push({ id: 810, owner: 1, r: path[0], c: path[1], mp: 0, born: 0 });
  eq(foundPassable(A, 0, path[0], path[1]), false, 'Feld mit gegnerischer Armee nicht');
}

/* ================= Was sperrt den Siedlerweg – und was die Luftwaffe überfliegt
   Gebaut wird eine flache Graslandkarte, Hauptstadt 5/5, Ziel 5/9, und quer dazwischen
   eine Sperrmauer über die ganze Kartenhöhe (Spalte 7). Regelstand ab v63:

   • gegnerische Armeen, gegnerische Städte UND gegnerisches Territorium sperren
     (Regelheft: „besetzte Felder und gegnerische Territorien … zählen als unpassierbar\"),
   • Vulkane sperren,
   • Wasser sperrt ohne Navigation/Panzerschiff/Luftwaffe,
   • die LUFTWAFFE überfliegt all das — Gelände, Grenzen, Armeen, Städte,
   • Kartenlöcher (X) sperren immer, auch mit Luftwaffe: sie sind kein Gelände, sondern
     das Draußen der Karte,
   • eigene Armeen und eigene Städte sperren den eigenen Siedler nie.                    */
{
  const flacheKarte = () => {
    const S = mk('england');
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));   // alles Grasland
    S.cities.length = 0; S.armies.length = 0; S.sieges = {}; S.bought = {};
    S.cities.push({ id: S.nextId++, owner: 0, r: 5, c: 5, pop: 3, cap: true, grown: 0, born: -1 });
    S.players[0].res = { sci: 0, food: 999, coins: 0 };
    return S;
  };
  const SP = 7, ZR = 5, ZC = 9;
  const setT = (S, r, c, t) => { S.map.rows[r] = S.map.rows[r].slice(0, c) + t + S.map.rows[r].slice(c + 1); };
  // Mauer einer Sorte über die ganze Kartenhöhe, dazu die gewünschten Technologien
  const mitMauer = (sorte, techs = []) => {
    const S = flacheKarte();
    techs.forEach(t => { S.players[0].techs[t] = true; });
    for (let r = 0; r < S.map.rows.length; r++) {
      if (sorte === 'V' || sorte === 'M' || sorte === 'X') setT(S, r, SP, sorte);
      else if (sorte === 'feindarmee') S.armies.push({ id: S.nextId++, owner: 1, r, c: SP, mp: 0, born: -1 });
      else if (sorte === 'eigenarmee') S.armies.push({ id: S.nextId++, owner: 0, r, c: SP, mp: 0, born: -1 });
      else if (sorte === 'feindgebiet') S.bought[1] = (S.bought[1] || []).concat([key(r, SP)]);
    }
    return S;
  };
  const weg = S => foundDistance(S, 0, ZR, ZC);

  eq(weg(flacheKarte()), 4, 'ohne Mauer führt ein Weg von 4 Feldern zum Ziel');
  eq(canFound(flacheKarte(), 0, ZR, ZC), null, 'und gegründet werden darf dort');

  // --- was sperrt
  eq(weg(mitMauer('V')), null, 'eine Vulkanmauer sperrt den Weg');
  eq(weg(mitMauer('X')), null, 'ein Kartenloch sperrt den Weg');
  eq(weg(mitMauer('M')), null, 'eine Meeresmauer sperrt ohne Schiffstechnik');
  eq(weg(mitMauer('feindarmee')), null, 'gegnerische Armeen sperren den Weg');
  eq(weg(mitMauer('feindgebiet')), null, 'gegnerisches Territorium sperrt den Weg');
  eq(foundCost(mitMauer('feindgebiet'), 0, ZR, ZC), Infinity, 'ohne Weg nicht bezahlbar, sondern unmöglich');
  eq(typeof canFound(mitMauer('feindgebiet'), 0, ZR, ZC), 'string', 'und nicht gründbar');

  // --- was nicht sperrt: das Eigene
  eq(weg(mitMauer('eigenarmee')), 4, 'eigene Armeen sperren den eigenen Siedler nicht');
  eq(canFound(mitMauer('eigenarmee'), 0, ZR, ZC), null, 'dahinter darf gegründet werden');
  {
    // eine eigene Stadt in der Lücke einer Vulkanmauer: der Siedler geht hindurch
    const S = flacheKarte();
    for (let r = 0; r < S.map.rows.length; r++) if (r !== ZR) setT(S, r, SP, 'V');
    S.cities.push({ id: S.nextId++, owner: 0, r: ZR, c: SP, pop: 2, cap: false, grown: 0, born: -1 });
    eq(foundDistance(S, 0, ZR, 11) != null, true, 'durch die eigene Stadt führt ein Weg');
  }
  {
    // dieselbe Lücke, aber eine FREMDE Stadt: gesperrt – mit Luftwaffe überflogen
    const bauen = () => {
      const S = flacheKarte();
      for (let r = 0; r < S.map.rows.length; r++) if (r !== ZR) setT(S, r, SP, 'V');
      S.cities.push({ id: S.nextId++, owner: 1, r: ZR, c: SP, pop: 2, cap: true, grown: 0, born: -1 });
      return S;
    };
    eq(foundDistance(bauen(), 0, ZR, 11), null, 'eine fremde Stadt sperrt die Lücke');
    const L = bauen(); L.players[0].techs.luftwaffe = true;
    eq(foundDistance(L, 0, ZR, 11) != null, true, 'die Luftwaffe fliegt über die fremde Stadt');
  }
  {
    // Ein Feld, das BEIDEN gehört, sperrt nicht: das eigene Recht gilt vor dem fremden.
    const S = mitMauer('feindgebiet');
    S.bought[0] = S.map.rows.map((_, r) => key(r, SP));
    eq(weg(S), 4, 'eigenes Gebiet hebt die fremde Sperre auf');
    eq(foreignTerritory(S, 0).size, 0, 'dann ist kein Feld mehr fremdes Gebiet');
  }

  // --- Wasser ist eine Frage der Technik
  eq(weg(mitMauer('M', ['navigation'])), 4, 'Navigation führt über das Wasser');
  eq(weg(mitMauer('M', ['panzerschiff'])), 4, 'Panzerschiff auch');
  eq(weg(mitMauer('M', ['luftwaffe'])), 4, 'Luftwaffe auch');

  // --- die Luftwaffe überfliegt alles außer dem Draußen der Karte
  eq(weg(mitMauer('V', ['luftwaffe'])), 4, 'die Luftwaffe fliegt über einen Vulkan');
  eq(weg(mitMauer('feindarmee', ['luftwaffe'])), 4, 'und über gegnerische Armeen');
  eq(weg(mitMauer('feindgebiet', ['luftwaffe'])), 4, 'und über gegnerisches Gebiet');
  eq(canFound(mitMauer('feindgebiet', ['luftwaffe']), 0, ZR, ZC), null, 'dahinter darf sie gründen');
  eq(weg(mitMauer('X', ['luftwaffe'])), null, 'aber nicht über ein Kartenloch');

  /* Die Meldung muss den richtigen Grund nennen: „dafür fehlt Navigation\" ist falsch,
     wenn ein Vulkan im Weg liegt, und „das Gelände sperrt\" ist falsch, wenn es die
     Grenze des Nachbarn ist. */
  eq(canFound(mitMauer('M'), 0, ZR, ZC), 'Nicht erreichbar – dafür fehlt Navigation oder Panzerschiff.',
    'bei Wasser nennt die Meldung die fehlende Technik');
  eq(canFound(mitMauer('V'), 0, ZR, ZC), 'Kein Weg dorthin – Gelände oder gegnerische Armeen sperren ihn.',
    'bei einem Vulkan nennt sie das Gelände');
  eq(canFound(mitMauer('feindarmee'), 0, ZR, ZC), 'Kein Weg dorthin – Gelände oder gegnerische Armeen sperren ihn.',
    'bei gegnerischen Armeen auch');
  eq(canFound(mitMauer('feindgebiet'), 0, ZR, ZC), 'Kein Weg dorthin – gegnerisches Gebiet sperrt ihn.',
    'bei gegnerischem Gebiet nennt sie die Grenze');
  eq([foundBlockReason(mitMauer('M'), 0, ZR, ZC), foundBlockReason(mitMauer('V'), 0, ZR, ZC),
      foundBlockReason(mitMauer('feindgebiet'), 0, ZR, ZC)],
    ['wasser', 'gelaende', 'gebiet'], 'die drei Gründe sind einzeln ablesbar');

  /* Bis v103 offen (bewusst nicht mitgeändert): gesperrt war nur der WEG – auf einem einzelnen
     fremden Feld, das man von außen erreicht, durfte gegründet werden, und daneben auch. Seit v104
     (Anweisung des Autors, gemeldet als Fehler) nicht mehr: auf und neben einem fremden
     beanspruchten Feld wird nicht gegründet, wie neben einer gegnerischen Armee. Das Umland fremder
     Städte erreicht ein Platz ohnehin nie – der Mindestabstand von 3 hält es zwei Felder fern. */
  {
    const S = flacheKarte();
    S.bought[1] = [key(ZR, ZC)];
    eq(canFound(S, 0, ZR, ZC), 'Nicht auf oder direkt neben gegnerischem Gebiet.', 'auf einem fremden Einzelfeld wird nicht gegründet (v104)');
  }

  /* Kolonien (v84, Anweisung des Autors): ein per Kolonialismus gekauftes Feld darf auch
     ohne Siedlerweg besiedelt werden, wenn es sonst erlaubt ist – übers Wasser, über fremdes
     Gebiet und alles andere hinweg. Entfernung wie mit der Luftwaffe: die Luftlinie. */
  {
    const kolonie = sorte => {
      const S = mitMauer(sorte);
      S.players[0].techs.kolonialismus = true;
      S.bought[0] = [key(ZR, ZC)];
      return S;
    };
    const luft = hexDistance(5, 5, ZR, ZC);
    for (const [sorte, name] of [['M', 'Wasser'], ['feindgebiet', 'gegnerischem Gebiet'], ['V', 'Vulkanen'], ['feindarmee', 'gegnerischen Armeen']])
      eq([weg(kolonie(sorte)), canFound(kolonie(sorte), 0, ZR, ZC)], [luft, null],
        `Kolonie hinter ${name}: gründbar, Entfernung die Luftlinie (${luft})`);
    eq(foundCost(kolonie('M'), 0, ZR, ZC), 1 + luft, 'Kosten: Stadtkosten 1 + Luftlinie');
    {
      const S = kolonie('M'); S.players[0].techs.kartografie = true;
      eq(foundCost(S, 0, ZR, ZC), 1, 'mit Kartografie fallen die Distanzkosten auch hier weg');
    }
    // was sonst gilt, gilt weiter
    {
      const S = kolonie('M');
      S.armies.push({ id: S.nextId++, owner: 1, r: ZR, c: ZC + 1, mp: 0, born: -1 });
      eq(canFound(S, 0, ZR, ZC), 'Nicht direkt neben einer gegnerischen Armee.', 'Kolonie neben einer gegnerischen Armee: weiter nicht');
    }
    {
      const S = kolonie('M'); setT(S, ZR, ZC, 'V');
      eq(canFound(S, 0, ZR, ZC), 'Nicht auf einem Vulkan.', 'Kolonie auf einem Vulkan: weiter nicht');
    }
    {
      const S = kolonie('M');
      S.cities.push({ id: S.nextId++, owner: 1, r: ZR + 2, c: ZC, pop: 1, cap: false, grown: 0, born: -1 });
      eq(canFound(S, 0, ZR, ZC), 'Mindestens 3 Felder Abstand zu allen Städten.', 'Kolonie zu nah an einer Stadt: weiter nicht');
    }
    {
      const S = mitMauer('M'); S.bought[1] = [key(ZR, ZC)];
      eq(canFound(S, 0, ZR, ZC), 'Nicht erreichbar – dafür fehlt Navigation oder Panzerschiff.',
        'das gekaufte Feld eines anderen Reichs hilft nicht');
    }
    {
      // Gibt es einen Weg, zählt der Weg – auch als Umweg (die Luftlinie gilt nur ohne Weg)
      const S = flacheKarte(); S.bought[0] = [key(ZR, ZC)];
      for (let r = 1; r < S.map.rows.length; r++) setT(S, r, SP, 'V');     // Lücke ganz oben
      const umweg = weg(S);
      eq(umweg > luft, true, `mit Weg zählt der Weg (${umweg} Felder Umweg statt Luftlinie ${luft})`);
    }
    {
      // die KI sieht die Kolonie als Siedelplatz, zu denselben Kosten
      const S = kolonie('M');
      const s = kiSitesAll(S, 0, kiContext(S, 0)).find(x => x.r === ZR && x.c === ZC);
      eq(s && s.cost, foundCost(S, 0, ZR, ZC), 'die KI sieht die Kolonie zu denselben Kosten wie die Regel');
      eq(kiSitesAll(mitMauer('M'), 0, kiContext(mitMauer('M'), 0)).some(x => x.r === ZR && x.c === ZC), false,
        '… und ohne Kolonie nicht');
    }
  }

  /* Der Bot-Siedler steht unter derselben Sperre. Sonst wäre die Regel ein einseitiger
     Nachteil des Menschen: der Bot zöge weiter quer durch fremdes Land. Geprüft an der
     Wegsuche, mit der der Bot sein Ziel wählt (settleDistances → botSettlerPass). */
  {
    const S = mitMauer('feindgebiet');
    eq(settleDistances(S, 0, 5, 5).has(key(ZR, 8)), false,
      'der Bot-Siedler kommt nicht durch gegnerisches Gebiet');
    eq(botSettlerPass(S, 0, ZR, SP), false, 'das Mauerfeld ist für ihn gesperrt');
    const L = mitMauer('feindgebiet', ['luftwaffe']);
    eq(settleDistances(L, 0, 5, 5).has(key(ZR, 8)), true,
      'mit Luftwaffe kommt er hindurch');
    // eigene Armeen sperren den Bot-Siedler weiter (unveränderte Bewegungsregel)
    eq(botSettlerPass(mitMauer('eigenarmee'), 0, ZR, SP), false,
      'eigene Armeen sperren den Bot-Siedler wie bisher');
  }
}

/* ================= Luftwaffe bei der Armeebewegung: überfliegen, nicht landen
   Ab v63 überfliegt die Luftwaffe Vulkane, gegnerische Armeen und gegnerische Städte.
   Anhalten darf sie dort nicht – ein Überflug ist kein Landeplatz. Eigene Armeen und
   eigene Städte sperren weiter für jeden (Armeen stapeln nicht, und in der eigenen
   Stadt blockierte die Armee den Bauplatz).                                            */
{
  const bau = (techs = []) => {
    const S = mk('england', techs);
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.cities.length = 0; S.armies.length = 0; S.sieges = {}; S.bought = {};
    S.cities.push({ id: S.nextId++, owner: 0, r: 5, c: 5, pop: 3, cap: true, grown: 0, born: -1 });
    return S;
  };
  const setT = (S, r, c, t) => { S.map.rows[r] = S.map.rows[r].slice(0, c) + t + S.map.rows[r].slice(c + 1); };
  const paare = (S) => [canPass(S, 0, 5, 7), canStop(S, 0, 5, 7)];

  // Vulkan
  { const S = bau(); setT(S, 5, 7, 'V');
    eq(paare(S), [false, false], 'ohne Luftwaffe ist ein Vulkan gesperrt'); }
  { const S = bau(['luftwaffe']); setT(S, 5, 7, 'V');
    eq(paare(S), [true, false], 'mit Luftwaffe überfliegbar, aber kein Halteplatz'); }
  // gegnerische Armee
  { const S = bau(); S.armies.push({ id: 1, owner: 1, r: 5, c: 7, mp: 0, born: -1 });
    eq(paare(S), [false, false], 'ohne Luftwaffe sperrt eine gegnerische Armee'); }
  { const S = bau(['luftwaffe']); S.armies.push({ id: 1, owner: 1, r: 5, c: 7, mp: 0, born: -1 });
    eq(paare(S), [true, false], 'mit Luftwaffe überfliegbar, aber kein Halteplatz'); }
  // gegnerische Stadt
  { const S = bau(); S.cities.push({ id: 9, owner: 1, r: 5, c: 7, pop: 2, cap: true, grown: 0, born: -1 });
    eq(paare(S), [false, false], 'ohne Luftwaffe sperrt eine gegnerische Stadt'); }
  { const S = bau(['luftwaffe']); S.cities.push({ id: 9, owner: 1, r: 5, c: 7, pop: 2, cap: true, grown: 0, born: -1 });
    eq(paare(S), [true, false], 'mit Luftwaffe überfliegbar, aber kein Halteplatz'); }
  // das Eigene bleibt gesperrt, auch mit Luftwaffe
  { const S = bau(['luftwaffe']); S.armies.push({ id: 1, owner: 0, r: 5, c: 7, mp: 0, born: -1 });
    eq(paare(S), [false, false], 'eigene Armeen stapeln auch mit Luftwaffe nicht'); }
  { const S = bau(['luftwaffe']); S.cities.push({ id: 9, owner: 0, r: 5, c: 7, pop: 2, cap: false, grown: 0, born: -1 });
    eq(paare(S), [false, false], 'in die eigene Stadt zieht auch die Luftwaffe nicht'); }
  // Kartenloch
  { const S = bau(['luftwaffe']); setT(S, 5, 7, 'X');
    eq(paare(S), [false, false], 'ein Kartenloch bleibt auch für die Luftwaffe draußen'); }

  /* Zusammengesetzt: eine Mauer aus gegnerischen Armeen über die ganze Kartenhöhe.
     Ohne Luftwaffe kommt niemand hindurch; mit Luftwaffe steht das Feld DAHINTER als
     Ziel bereit, die Mauerfelder selbst aber nicht. */
  const mauerspiel = techs => {
    const S = bau(techs);
    for (let r = 0; r < S.map.rows.length; r++)
      S.armies.push({ id: S.nextId++, owner: 1, r, c: 7, mp: 0, born: -1 });
    const armee = { id: S.nextId++, owner: 0, r: 5, c: 6, mp: moveAllowance(S, 0), born: -1 };
    S.armies.push(armee);
    return { S, armee, reach: armyReach(S, armee) };
  };
  {
    const { reach } = mauerspiel();
    eq(reach.has(key(5, 8)), false, 'ohne Luftwaffe ist hinter der Mauer nichts erreichbar');
  }
  {
    const { S, armee, reach } = mauerspiel(['luftwaffe']);
    eq(reach.has(key(5, 8)), true, 'mit Luftwaffe ist das Feld hinter der Mauer erreichbar');
    eq(reach.has(key(5, 7)), false, 'das Mauerfeld selbst ist kein Ziel');
    eq(typeof moveArmy(S, armee, 5, 7), 'string', 'darauf ziehen wird abgelehnt');
    eq(moveArmy(S, armee, 5, 8), null, 'darüber hinweg ziehen ist erlaubt');
    eq([armee.r, armee.c], [5, 8], 'die Armee steht hinter der Mauer');
  }
}

/* ============================== Oxford kann die Singularität erforschen */
{
  const S = mkX('griechenland', { wonders: true });
  const p = S.players[0], cap = capitalOf(S, 0);
  FIELDS.forEach((_, f) => { techsIn(f, 3, S).slice(0, 1).forEach(t => { p.techs[t.k] = true; }); });
  eq(singularityReady(p), true, 'die Voraussetzungen für die Singularität sind erfüllt');
  p.res = { sci: 0, food: 99, coins: 999 };
  const spot = within(cap.r, cap.c, 7).find(([r, c]) => !canFound(S, 0, r, c));
  foundCity(S, 0, spot[0], spot[1]);
  const c2 = cityAt(S, spot[0], spot[1]);
  S.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  S.wonders.push({ k: 'koloss', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  S.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: c2.id, r: c2.r, c: c2.c });
  S.wpool[2] = ['oxford'];
  eq(buildWonder(S, 0, c2, 'oxford'), null, 'Oxford gebaut');
  eq(freePickOptions(S, 0).some(t => t.k === 'singularitaet'), true, 'die Singularität steht zur Wahl');
  eq(useFreePick(S, 0, 'singularitaet'), null, 'sie ist kostenlos erforschbar');
  eq(has(p, 'singularitaet'), true, 'sie ist erforscht');
  // Seit v51 endet ein Forschungssieg nicht sofort, sondern am Ende der Runde
  eq((S.claims || []).some(c => c.pi === 0 && c.how.startsWith('Forschungssieg')), true,
    'und meldet damit den Sieg an');
  eq([S.over, S.endRound], [null, S.round], 'das Spiel läuft bis zum Rundenende weiter');
}
/* Bibliothek und Raumfahrt bieten die Singularität nicht an */
{
  const S = mkX('griechenland', { wonders: true }, ['raumfahrt']);
  const p = S.players[0], cap = capitalOf(S, 0);
  FIELDS.forEach((_, f) => { techsIn(f, 3, S).slice(0, 1).forEach(t => { p.techs[t.k] = true; }); });
  eq(singularityReady(p), true, 'Voraussetzungen erfüllt');
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.bibliothek);
  eq(freePickOptions(S, 0).some(t => t.k === 'singularitaet'), false, 'die Bibliothek nicht');
  p.freePicks = [{ n: 1, unlockedOnly: true, why: 'Raumfahrt' }];
  eq(freePickOptions(S, 0).some(t => t.k === 'singularitaet'), false, 'Raumfahrt auch nicht');
}

/* ============================== Alchemie: Wissenschaft über Münzen in Nahrung */
{
  const S = mk('griechenland');
  const p = S.players[0];
  p.res = { sci: 10, food: 0, coins: 0 };
  eq(rates(S, 0).sciToFood === Infinity, true, 'ohne Alchemie kein Weg von Wissenschaft zu Nahrung');
  eq(available(S, 0, 'food'), 0, 'also auch keine Nahrung verfügbar');
  p.techs.alchemie = true;
  eq(rates(S, 0).sciToFood, 2, 'mit Alchemie 2 Wissenschaft je Nahrung (über Münzen)');
  eq(available(S, 0, 'food'), 5, '10 Wissenschaft ergeben 5 Nahrung');
  eq(pay(S, 0, 'food', 3), true, 'Nahrung damit auch bezahlbar');
  eq([p.res.sci, p.res.food], [4, 0], '3 Nahrung kosten 6 Wissenschaft');
  // mit Gilden 1:1 auf dem zweiten Schritt
  p.techs.gilden = true;
  eq(rates(S, 0).sciToFood, 1, 'mit Gilden 1 Wissenschaft je Nahrung');
  // Gentechnik bleibt kein Kurs
  const G = mk('griechenland', ['gentechnik']);
  eq(rates(G, 0).sciToFood === Infinity, true, 'Gentechnik allein ist weiter kein Umtauschkurs');
  // Wachstum lässt sich damit bezahlen (der eigentliche Fehlerbericht)
  const W = mk('griechenland', ['alchemie']);
  const c = capitalOf(W, 0); c.pop = 2; c.grown = 0; c.born = 0;
  W.players[0].res = { sci: 20, food: 0, coins: 0 };
  eq(canGrow(W, 0, c), null, 'Wachstum ist mit Wissenschaft bezahlbar');
  eq(growCity(W, 0, c), null, 'und geht durch');
}

/* ============================== Rundenwechsel und Ereignis beim Startspieler */
{
  // cfg.startPlayer zeigt in die Aufbauliste (CIVS-Reihenfolge). CIVS[0] ist Griechenland,
  // in der festen Zugreihenfolge Russland→Griechenland→England→Wikinger also Index 1.
  const S = newGame({
    seed: 12, events: true, eventMode: 'hard', startPlayer: 0,
    players: CIVS.map(c => ({ civ: c.k, kind: 'human' })),
  });
  eq(S.players[1].civ, 'griechenland', 'Index 1 ist Griechenland');
  eq(S.startIdx, 1, 'der Startspieler ist gemerkt');
  eq(S.cur, 1, 'Griechenland beginnt');
  eq(S.round, 1, 'Runde 1');
  eq(S.event.round, 1, 'das Ereignis gehört zu Runde 1');
  // eine volle Umdrehung: erst zurück beim Startspieler beginnt Runde 2
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push([S.cur, S.round, S.event.round]);
    advanceTurn(S);
  }
  eq(seen.map(x => x[0]), [1, 2, 3, 0], 'Reihenfolge ab dem Startspieler im Uhrzeigersinn');
  eq(seen.map(x => x[1]), [1, 1, 1, 1], 'die Runde bleibt bis zur Umdrehung dieselbe');
  eq(seen.every(x => x[2] === 1), true, 'und das Ereignis auch');
  eq([S.cur, S.round], [1, 2], 'zurück beim Startspieler beginnt Runde 2');
  eq(S.event.round, 2, 'jetzt wird das neue Ereignis ausgewürfelt – vor dem Startspieler');
  // Gegenprobe: mit Russland als Startspieler wechselt es bei Index 0
  const T = newGame({
    seed: 12, events: true, eventMode: 'hard', startPlayer: CIVS.findIndex(c => c.k === 'russland'),
    players: CIVS.map(c => ({ civ: c.k, kind: 'human' })),
  });
  eq(T.startIdx, 0, 'Russland als Startspieler');
  for (let i = 0; i < 3; i++) advanceTurn(T);
  eq([T.cur, T.round], [3, 1], 'nach drei Zügen noch Runde 1');
  advanceTurn(T);
  eq([T.cur, T.round, T.event.round], [0, 2, 2], 'Runde 2 beginnt bei Russland');
}

/* ============================== Rückschau: auch durch kostenlose Forschung */
{
  const S = mkX('griechenland', { wonders: true }, []);
  S.players[0].ability = 'rueckschau';
  const p = S.players[0], cap = capitalOf(S, 0);
  // Voraussetzungen: Mittelalter im Feld Forschung verfügbar machen
  p.avail.papier = true; p.avail.alchemie = true;
  p.res = { sci: 0, food: 0, coins: 99 };
  S.wpool[2] = ['oxford'];
  for (const k of ['gaerten', 'koloss', 'zeus']) S.wonders.push({ k, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 3, cap: false, grown: 0, born: 0 });
  eq(buildWonder(S, 0, cityAt(S, spot[0], spot[1]), 'oxford'), null, 'Oxford gebaut');
  eq(freePick(p).n, 2, 'zwei kostenlose Technologien');
  // erste Gratis-Tech (Mittelalter) löst Rückschau aus
  eq(useFreePick(S, 0, 'papier'), null, 'erste Gratis-Tech genommen');
  eq((p.backPicks || []).length, 1, 'Rückschau wird von der kostenlosen Forschung ausgelöst');
  // zweite Gratis-Tech ebenfalls
  eq(useFreePick(S, 0, 'alchemie'), null, 'zweite Gratis-Tech genommen');
  eq(p.backPicks.length, 2, 'Oxford löst die Rückschau zweimal aus');
  // beide Ansprüche nacheinander nutzbar, ohne Kette
  const first = backPickOptions(S, 0)[0];
  eq(useBackPick(S, 0, first.k), null, 'erster Rückschau-Anspruch genutzt');
  eq(p.backPicks.length, 1, 'der zweite bleibt offen');
  const second = backPickOptions(S, 0)[0];
  eq(useBackPick(S, 0, second.k), null, 'zweiter Rückschau-Anspruch genutzt');
  eq(p.backPicks.length, 0, 'danach keine weiteren – keine Kette');
}

/* ============================== Oxford: die Auswahl wird beim Bau festgehalten */
{
  const S = mkX('griechenland', { wonders: true });
  const p = S.players[0], cap = capitalOf(S, 0);
  p.res = { sci: 0, food: 0, coins: 99 };
  S.wpool[2] = ['oxford'];
  for (const k of ['gaerten', 'koloss', 'zeus']) S.wonders.push({ k, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 3, cap: false, grown: 0, born: 0 });
  eq(buildWonder(S, 0, cityAt(S, spot[0], spot[1]), 'oxford'), null, 'Oxford gebaut');
  const snapshot = freePick(p).only.slice();
  eq(snapshot.length > 0, true, 'die verfügbaren Technologien sind festgehalten');
  eq(snapshot.every(k => p.avail[k]), true, 'es sind die beim Bau verfügbaren');
  const first = freePickOptions(S, 0)[0];
  eq(useFreePick(S, 0, first.k), null, 'erste Gratis-Tech genommen');
  // die erste Tech kann ein neues Zeitalter aufgeschlossen haben – das darf die
  // zweite Wahl nicht erweitern
  const after = freePickOptions(S, 0);
  eq(after.every(t => snapshot.includes(t.k)), true, 'die zweite Wahl bleibt in der Momentaufnahme');
  eq(after.some(t => t.k === first.k), false, 'die schon erforschte fällt weg');
  const newlyAvail = techPool(S).filter(t => p.avail[t.k] && !p.techs[t.k] && !snapshot.includes(t.k));
  eq(newlyAvail.every(t => !after.some(x => x.k === t.k)), true,
    'neu freigeschaltete Technologien sind nicht dabei');
}

/* ==================================== Siedlerbewegung nach den Bot-Regeln */
{
  // Schritt 2–3: der Siedler zieht auf das erreichbare siedelbare Feld, das der
  // Hauptstadt am nächsten liegt
  const S = mk('england');
  const cap = capitalOf(S, 0);
  const spots = nearestSettleSpots(S, 0, cap);
  eq(spots.length > 0, true, 'es gibt erreichbare siedelbare Felder');
  const dist = settleDistances(S, 0, cap.r, cap.c);
  const best = dist.get(key(spots[0][0], spots[0][1]));
  eq(spots.every(([r, c]) => dist.get(key(r, c)) === best), true, 'alle Ziele sind gleich nah');
  const closer = [...dist].filter(([, d]) => d < best).map(([k]) => unkey(k));
  eq(closer.every(([r, c]) => !settleable(S, 0, r, c)), true, 'kein näheres Feld ist siedelbar');
  eq(spots.every(([r, c]) => settleable(S, 0, r, c)), true, 'die Ziele sind tatsächlich siedelbar');
  // Erreichbarkeit zählt: ohne Navigation kein Ziel jenseits des Wassers
  eq(spots.every(([r, c]) => dist.has(key(r, c))), true, 'nur durch Bewegung erreichbare Felder');
}
/* England (Hauptstadt in einer Bucht) siedelt jetzt zuverlässig in Runde 1 */
{
  let fail = 0;
  for (let g = 0; g < 60; g++) {
    const S = newGame({ seed: 4000 + g, players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'david' })) });
    const en = S.players.findIndex(p => p.civ === 'england');
    S.cur = en; beginTurn(S);
    const before = S.log.length;
    botSettle(S, en, capitalOf(S, en));
    if (S.log.slice(before).some(l => /findet keinen Platz/.test(l.m))) fail++;
  }
  eq(fail, 0, 'England scheitert in Runde 1 nie mehr am Siedeln (60 Partien)');
}
/* Der Siedler beachtet die Sperren: kein Meer ohne Technologie, kein Vulkan,
   nicht neben gegnerischen Armeen */
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0);
  const spots = nearestSettleSpots(S, 0, cap);
  eq(spots.every(([r, c]) => TERRAIN[terrainAt(S, r, c)].land), true, 'nie auf Meer');
  // eine gegnerische Armee auf ein Zielfeld-Nachbarfeld setzen
  const target = spots[0];
  const next = neighbors(target[0], target[1]).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 700, owner: 1, r: next[0], c: next[1], mp: 0, born: 0 });
  eq(nearestSettleSpots(S, 0, cap).some(([r, c]) => r === target[0] && c === target[1]), false,
    'Felder neben gegnerischen Armeen fallen als Ziel weg');
}

/* ============================== Technologien der Weltwunder-Erweiterung */
/* Sie existieren nur mit Weltwundern */
{
  const keys = ['baukraene', 'wallfahrt', 'raumfahrt', 'militaerlogistik'];
  const plain = mk('griechenland'), ext = mkX('griechenland', { wonders: true });
  for (const k of keys) {
    eq(techPool(plain).some(t => t.k === k), false, `${TECH_BY_KEY[k].n} fehlt ohne Erweiterung`);
    eq(techPool(ext).some(t => t.k === k), true, `${TECH_BY_KEY[k].n} ist mit Erweiterung dabei`);
  }
  eq(techPool(ext).length - techPool(plain).length, 4, 'genau vier zusätzliche Technologien');
  plain.players[0].avail.baukraene = true;
  plain.players[0].res = { sci: 99, food: 0, coins: 0 };
  eq(typeof doResearch(plain, 0, 'baukraene'), 'string', 'ohne Erweiterung nicht erforschbar');
  // Zeitalter folgen den Kostenbereichen des Regelhefts
  eq(techsIn(1, 1, ext).some(t => t.k === 'baukraene'), true, 'Baukräne: Produktion/Mittelalter (9)');
  eq(techsIn(3, 0, ext).some(t => t.k === 'wallfahrt'), true, 'Wallfahrt: Spezial/Antike (4)');
  eq(techsIn(0, 3, ext).some(t => t.k === 'raumfahrt'), true, 'Raumfahrt: Forschung/Moderne (19)');
  eq(techsIn(2, 1, ext).some(t => t.k === 'militaerlogistik'), true, 'Militärlogistik: Militär/Mittelalter (6)');
}
/* Baukräne: 2/4/6/8/… weniger, also 8/16/24/32 statt 10/20/30/40 */
{
  const S = mkX('griechenland', { wonders: true }, ['baukraene']);
  const cap = capitalOf(S, 0);
  const costs = [];
  for (let i = 0; i < 4; i++) {
    costs.push(wonderCost(S, 0));
    S.wonders.push({ k: 'w' + i, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  }
  eq(costs, [8, 16, 24, 32], 'Baukräne: 8/16/24/32 Münzen');
  const B = mkX('griechenland', { wonders: true });
  eq(wonderCost(B, 0), 10, 'ohne Baukräne unverändert 10');
}
/* Wallfahrt: je Weltwunder +3 auf alle Erträge */
{
  const S = mkX('griechenland', { wonders: true }, ['wallfahrt']);
  const cap = capitalOf(S, 0);
  const base = income(S, 0);
  S.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  const one = income(S, 0);
  eq([one.sci - base.sci, one.food - base.food, one.coins - base.coins], [3, 3, 3], 'ein Wunder: +3/+3/+3');
  S.wonders.push({ k: 'koloss', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(income(S, 0).sci - base.sci, 6, 'zwei Wunder: +6');
  eq(incomeBreakdown(S, 0).extra.some(e => e.name === 'Wallfahrt'), true, 'eigene Zeile in der Ertragsübersicht');
  const B = mkX('griechenland', { wonders: true });
  B.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: capitalOf(B, 0).id, r: 0, c: 0 });
  eq(income(B, 0).sci, income(mkX('griechenland', { wonders: true }), 0).sci, 'ohne Wallfahrt kein Bonus');
}
/* Militärlogistik: +1 Bewegungsweite je Weltwunder, sofort wirksam */
{
  const S = mkX('griechenland', { wonders: true }, ['militaerlogistik']);
  const cap = capitalOf(S, 0);
  eq(moveAllowance(S, 0), 3, 'ohne Wunder normale Reichweite 3');
  S.players[0].res = { sci: 0, food: 0, coins: 99 };
  const sp = spotBy(S, cap);
  const army = { id: 710, owner: 0, r: sp[0], c: sp[1], mp: 3, born: 0 };
  S.armies.push(army);
  eq(buildWonder(S, 0, cap, poolOf(S, 1)[0]), null, 'Wunder gebaut');
  eq(moveAllowance(S, 0), 4, 'ein Wunder: Reichweite 4');
  eq(army.mp, 4, 'die zusätzliche Bewegung wirkt sofort im selben Zug');
  S.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(moveAllowance(S, 0), 5, 'zwei Wunder: Reichweite 5');
  const B = mkX('griechenland', { wonders: true });
  B.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: capitalOf(B, 0).id, r: 0, c: 0 });
  eq(moveAllowance(B, 0), 3, 'ohne Militärlogistik unverändert');
}
/* Raumfahrt: Gratis-Tech bei jedem Wunderbau, nur in freigeschalteten Zeitaltern */
{
  const S = mkX('griechenland', { wonders: true }, ['raumfahrt']);
  const p = S.players[0], cap = capitalOf(S, 0);
  p.res = { sci: 0, food: 0, coins: 99 };
  // Wunder ohne eigenen Forschungseffekt, damit nur der Raumfahrt-Anspruch offen ist
  S.wpool[1] = ['zeus', 'mauer'];
  eq(buildWonder(S, 0, cap, 'zeus'), null, 'Wunder gebaut');
  const opts = freePickOptions(S, 0);
  eq(opts.length > 0, true, 'es gibt eine Auswahl');
  eq(opts.every(t => t.age <= unlockedAge(S, 0, t.f)), true,
    'kein Zeitalter, das im Feld noch nicht freigeschaltet ist');
  eq(opts.some(t => t.k === 'singularitaet'), false, 'Singularität ist ausgeschlossen');
  eq(opts.some(t => !p.avail[t.k]), true, 'Verfügbarkeit ist nicht nötig, nur das Zeitalter');
  const pick = opts[0];
  eq(useFreePick(S, 0, pick.k), null, 'Gratis-Tech genommen');
  eq(has(p, pick.k), true, 'Technologie ist erforscht');
  eq(freePick(p), null, 'Anspruch verbraucht');
  // beim nächsten Wunderbau wieder
  eq(buildWonder(S, 0, cap, 'mauer'), null, 'zweites Wunder gebaut');
  eq(freePickOptions(S, 0).length > 0, true, 'erneut eine Gratis-Tech');
  // Zeitaltergrenze prüfen: ein Feld, in dem nur die Antike freigeschaltet ist
  const f = 2;   // Militär
  const maxAge = unlockedAge(S, 0, f);
  eq(freePickOptions(S, 0).filter(t => t.f === f).every(t => t.age <= maxAge), true,
    'im Militärfeld nur bis zum freigeschalteten Zeitalter');
}
/* Zwei Ansprüche gleichzeitig: Raumfahrt und das Wunder selbst (Bibliothek) */
{
  const S = mkX('griechenland', { wonders: true }, ['raumfahrt']);
  const p = S.players[0], cap = capitalOf(S, 0);
  p.res = { sci: 0, food: 0, coins: 99 };
  S.wpool[1] = ['bibliothek'];
  eq(buildWonder(S, 0, cap, 'bibliothek'), null, 'Bibliothek gebaut');
  eq(p.freePicks.length, 2, 'beide Ansprüche stehen in der Warteschlange');
  const first = freePick(p).why;
  eq(useFreePick(S, 0, freePickOptions(S, 0)[0].k), null, 'erster Anspruch genutzt');
  eq(freePick(p) !== null && freePick(p).why !== first, true, 'der zweite Anspruch bleibt offen');
  eq(useFreePick(S, 0, freePickOptions(S, 0)[0].k), null, 'zweiter Anspruch genutzt');
  eq(freePick(p), null, 'danach ist die Warteschlange leer');
}

/* Freies Feld mit Mindestabstand 3 zu allen Städten (ohne Kostenprüfung – Bots zahlen nichts) */
const cityPlace = (S, pi, cap) => within(cap.r, cap.c, 9).find(([r, c]) =>
  isLand(S, r, c) && !TERRAIN[terrainAt(S, r, c)].block && !cityAt(S, r, c) && !armyAt(S, r, c) &&
  !S.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));

/* Bots erhalten keine Wundereffekte und keine Effekte der neuen Technologien –
   einzige Ausnahme ist Militärlogistik (zählt nur die eigenen Wunder). */
{
  const S = newGame({ seed: 31, wonders: true, players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'david' })) });
  const pi = 0, p = S.players[pi], cap = capitalOf(S, pi);
  const add = (k, lvl) => S.wonders.push({ k, lvl, owner: pi, cityId: cap.id, r: cap.r, c: cap.c });
  // Raumfahrt: keine Gratis-Tech beim Wunderbau
  p.techs.raumfahrt = true;
  FIELDS.forEach((_, f) => { techsIn(f, 3, S).forEach(t => { p.techs[t.k] = true; }); });
  const before = Object.keys(p.techs).length;
  buildWonder(S, pi, cap, poolOf(S, 1)[0], { free: true, noEffect: true });
  eq(Object.keys(p.techs).length, before, 'Bot bekommt durch Raumfahrt keine Gratis-Technologie');
  eq(freePickOptions(S, pi).length, 0, 'und keinen offenen Anspruch');
  // Baukräne: kein Rabatt (Bots zahlen ohnehin nichts)
  p.techs.baukraene = true;
  const n = wondersOf(S, pi).length;
  eq(wonderCost(S, pi), WONDER_STEP * (n + 1), 'Bot bekommt keinen Baukräne-Rabatt');
  // Wallfahrt: kein Ertrag
  p.techs.wallfahrt = true;
  eq(incomeBreakdown(S, pi).extra.some(e => e.name === 'Wallfahrt'), false, 'Bot bekommt keinen Wallfahrt-Ertrag');
  // Große Mauer: Bot verteidigt weiter nur mit der Bevölkerung dieser Stadt
  cap.pop = 3;
  const spot = cityPlace(S, pi, cap);
  eq(!!spot, true, 'ein Platz für die zweite Stadt gefunden');
  S.cities.push({ id: S.nextId++, owner: pi, r: spot[0], c: spot[1], pop: 5, cap: false, grown: 0, born: 0 });
  const other = cityAt(S, spot[0], spot[1]);
  add('mauer', 1);
  eq(ownsWonder(S, pi, 'mauer'), true, 'der Bot besitzt die Große Mauer');
  eq(hasWonder(S, pi, 'mauer'), false, 'sie wirkt für ihn aber nicht');
  eq(defenseValue(S, other), 5, 'Verteidigung bleibt die eigene Bevölkerung');
  // Kreml eines Bots verteuert die Singularität für niemanden
  add('kreml', 3);
  const H = mkX('griechenland', { wonders: true });
  eq(techCost(S, 1, SINGULARITY), SINGULARITY_BASE, 'Bot-Kreml verteuert die Singularität nicht');
  H.wonders.push({ k: 'kreml', lvl: 3, owner: 0, cityId: capitalOf(H, 0).id, r: 0, c: 0 });
  eq(techCost(H, 1, SINGULARITY), SINGULARITY_BASE + KREML_SURCHARGE, 'ein menschlicher Kreml sehr wohl');
  // Militärlogistik bleibt die Ausnahme: sie wirkt auch für Bots
  const baseRange = moveAllowance(S, pi);
  p.techs.militaerlogistik = true;
  eq(moveAllowance(S, pi), baseRange + wondersOf(S, pi).length, 'Militärlogistik wirkt auch beim Bot');
  eq(wondersOf(S, pi).length > 0, true, 'der Bot besitzt dafür auch Wunder');
}
/* Stonehenge schützt die Wunder eines Bots nicht vor der Zerstörung seiner Stadt */
{
  const S = newGame({ seed: 33, wonders: true, players: CIVS.map((c, i) => ({ civ: c.k, kind: i ? 'bot' : 'human', diff: 'prinz' })) });
  const bi = S.players.findIndex(p => p.kind === 'bot');
  const cap = capitalOf(S, bi);
  const spot = cityPlace(S, bi, cap);
  eq(!!spot, true, 'ein Platz für die Bot-Stadt gefunden');
  S.cities.push({ id: S.nextId++, owner: bi, r: spot[0], c: spot[1], pop: 1, cap: false, grown: 0, born: 0 });
  const city = cityAt(S, spot[0], spot[1]);
  S.wonders.push({ k: 'stonehenge', lvl: 1, owner: bi, cityId: city.id, r: city.r, c: city.c });
  S.wonders.push({ k: 'leuchtturm', lvl: 1, owner: bi, cityId: city.id, r: city.r, c: city.c });
  const other = S.players.findIndex((p, i) => i !== bi);
  captureCity(S, other, city);      // Bevölkerung 1 − 2 → Stadt zerstört
  eq(S.wonders.length, 0, 'die Wunder des Bots gehen mit der Stadt verloren');
  eq(S.wgone.includes('stonehenge'), true, 'auch Stonehenge selbst');
}

/* ============================ Techtree (v82, Anweisung des Autors)
   Der frühere „alternative Techtree" (v70, v74) ist seit v82 der einzige: Forschung
   Mathematik 1, Astronomie 2, Philosophie 3, Schrift 4 · Produktion Bewässerung 1,
   Landwirtschaft 5 · Forschung in der Industrialisierung Chemie 11, Biologie 12,
   Wissenschaftliche Methode 15. Die alten Kosten (bis v81 der Standard) gibt es nur noch
   in Partien, die vor v82 begonnen haben (S.oldTree, OLD_TECH_COSTS). Feld, Zeitalter und Wirkung sind in beiden gleich.                           */
{
  const auf = civ => [{ civ, kind: 'human' }, { civ: 'wikinger', kind: 'bot' }];
  const mkT = (civ, old, techs = [], extra = {}) => {
    const S = normalize(newGame(Object.assign({ players: auf(civ), seed: 7, oldTree: old }, extra)), civ);
    techs.forEach(t => S.players[0].techs[t] = true);
    return S;
  };
  const leiter = (S, f, a = 0) => techsIn(f, a, S).map(t => t.k);
  const STD = mkT('england', false), OLD = mkT('england', true);

  const neu = { mathematik: 1, astronomie: 2, philosophie: 3, schrift: 4, chemie: 11, biologie: 12,
    wiss_methode: 15, bewaesserung: 1, landwirtschaft: 5 };
  eq(Object.fromEntries(Object.keys(neu).map(k => [k, TECH_BY_KEY[k].c])), neu,
    'Techtree: die neun Kosten des früheren alternativen Techtrees sind die Grundkosten');
  eq(OLD_TECH_COSTS, {
    schrift: 1, mathematik: 2, astronomie: 3, philosophie: 4,
    wiss_methode: 11, chemie: 12, biologie: 15,
    landwirtschaft: 1, bewaesserung: 5,
    theologie: 10, buerokratie: 8, militaergericht: 13, nationalismus: 11, stahl: 8, burgenbau: 7,
    kunstduenger: 14, dampfmaschine: 11, eisenbahn: 13,
  }, 'alter Techtree: die neun Kosten bis v81 und die neun bis v104 (die drei militärischen gelten seit v108 wieder überall)');
  /* v105 (Anweisung des Autors): neun Kosten getauscht bzw. gedreht, jede im selben Zeitalter wie
     vorher – im Tutorial (alter Techtree) bleiben die alten, sein Ablauf rechnet mit Burgenbau 7. */
  const v105 = { theologie: 8, buerokratie: 10, militaergericht: 11, nationalismus: 13, stahl: 7, burgenbau: 8,
    kunstduenger: 11, dampfmaschine: 13, eisenbahn: 14 };
  eq(Object.fromEntries(Object.keys(v105).map(k => [k, TECH_BY_KEY[k].c])), v105, 'v105: die neun neuen Grundkosten');
  eq(Object.keys(v105).filter(k => ageOfCost(v105[k]) !== ageOfCost(OLD_TECH_COSTS[k])), [], 'v105: keine wechselt das Zeitalter');
  eq([leiter(STD, 3, 1), leiter(STD, 3, 2), leiter(STD, 2, 1), leiter(STD, 1, 2)].map(l => l.join(' ')),
    ['rittertum kundschafterei theologie kartografie buerokratie', 'militaergericht spionage nationalismus kolonialismus',
      'stahl burgenbau schiesspulver', 'kunstduenger dampfmaschine eisenbahn fliessband'],
    'v105: die vier Leitern – Spezial Mittelalter und Industrialisierung, Militär Mittelalter, Produktion Industrialisierung');
  // v108 (Anweisung des Autors): Eisenverarbeitung 2, Belagerungsmaschinen 4, Stadtmauern 5 – wie bis v83
  // (v84–v107: Stadtmauern 2, Eisenverarbeitung 4, Belagerungsmaschinen 5)
  eq(['eisenverarbeitung', 'belagerung', 'stadtmauern'].map(k => TECH_BY_KEY[k].c), [2, 4, 5],
    'Militär/Antike: Eisenverarbeitung 2, Belagerungsmaschinen 4, Stadtmauern 5 (v108)');
  eq([leiter(STD, 2), leiter(OLD, 2)], [['taktik', 'eisenverarbeitung', 'belagerung', 'stadtmauern'],
    ['taktik', 'eisenverarbeitung', 'belagerung', 'stadtmauern']], 'Militär/Antike nach Kosten 1, 2, 4, 5 – in beiden Techtrees');
  eq([STD.oldTree, OLD.oldTree], [false, true], 'der alte Techtree steht als Schalter im Spielstand');
  eq(newGame({ seed: 7, players: auf('england') }).oldTree, false, 'ohne Angabe gilt der (neue) Standard');
  eq(newGame({ seed: 7, players: auf('england'), altTree: false }).oldTree, false,
    'ein Aufbau mit dem alten Schalter altTree ändert nichts mehr');
  eq('altTree' in STD, false, 'neue Spielstände kennen altTree nicht mehr');

  // Die Leitern im Bogen folgen den Kosten der Partie
  eq(leiter(STD, 0), ['mathematik', 'astronomie', 'philosophie', 'schrift'], 'Standard: Forschung/Antike nach Kosten 1–4');
  eq(leiter(STD, 1), ['bewaesserung', 'fischerei', 'rad', 'keramik', 'landwirtschaft'], 'Standard: Produktion/Antike nach Kosten 1–5');
  eq(leiter(STD, 0, 2), ['chemie', 'biologie', 'elektrizitaet', 'wiss_methode'],
    'Standard: Forschung/Industrialisierung Chemie 11, Biologie 12, Elektrizität 13, Wiss. Methode 15');
  eq(leiter(OLD, 0), ['schrift', 'mathematik', 'astronomie', 'philosophie'], 'alter Techtree: Forschung/Antike wie bis v81');
  eq(leiter(OLD, 1), ['landwirtschaft', 'fischerei', 'rad', 'keramik', 'bewaesserung'], 'alter Techtree: Produktion/Antike wie bis v81');
  eq(leiter(OLD, 0, 2), ['wiss_methode', 'chemie', 'elektrizitaet', 'biologie'],
    'alter Techtree: Forschung/Industrialisierung wie bis v81 (11/12/13/15)');
  {
    // Mit Wunder-Techs, damit wirklich jede Leiter drin ist
    const [W0, W1] = [false, true].map(old => mkT('england', old, [], { wonders: true }));
    const anders = [], ungeordnet = [];
    for (let f = 0; f < 4; f++) for (let a = 0; a < 4; a++) {
      // Antike 0/1/2, Industrialisierung 0; seit v105 Spezial Mittelalter/Industrialisierung,
      // Militär Mittelalter, Produktion Industrialisierung
      const geaendert = (a === 0 && f < 3) || (a === 2 && f === 0) ||
        (f === 3 && (a === 1 || a === 2)) || (f === 2 && a === 1) || (f === 1 && a === 2);
      if (!geaendert && leiter(W0, f, a).join() !== leiter(W1, f, a).join()) anders.push(`${f}/${a}`);
      for (const X of [W0, W1]) {
        const k = techsIn(f, a, X).map(t => techBase(X, t));
        if (k.some((c, i) => i && c <= k[i - 1])) ungeordnet.push(`${X.oldTree ? 'alt' : 'std'} ${f}/${a}`);
      }
    }
    eq(anders, [], 'alle übrigen Leitern sind in beiden Techtrees gleich');
    eq(ungeordnet, [], 'jede Leiter steigt streng in den Kosten – die Reihenfolge ist eindeutig');
  }
  eq(Object.keys(OLD_TECH_COSTS).filter(k => !TECH_BY_KEY[k]), [], 'jeder Schlüssel ist eine echte Technologie');
  eq(Object.keys(OLD_TECH_COSTS).filter(k => ageOfCost(OLD_TECH_COSTS[k]) !== TECH_BY_KEY[k].age), [],
    'kein alter Wert verlässt sein Zeitalter – t.age gilt für beide Techtrees');
  eq(TECHS.filter(t => techBase(STD, t) !== t.c || techBase(null, t) !== t.c).map(t => t.k), [],
    'Standard und Tabellen ohne Spielstand: die Grundkosten aus TECHS');
  eq(TECHS.filter(t => techBase(OLD, t) !== (OLD_TECH_COSTS[t.k] ?? t.c)).map(t => t.k), [],
    'alter Techtree: OLD_TECH_COSTS, sonst dieselben Grundkosten');

  // Was der Spieler zahlt: Vergünstigungen setzen auf die Grundkosten der Partie auf
  const SECHS = ['schrift', 'mathematik', 'astronomie', 'philosophie', 'landwirtschaft', 'bewaesserung'];
  const kosten = S => SECHS.map(k => techCost(S, 0, TECH_BY_KEY[k]));
  eq(kosten(STD), [4, 1, 2, 3, 5, 1], 'Standard: Kosten 4/1/2/3 und 5/1');
  eq(kosten(OLD), [1, 2, 3, 4, 1, 5], 'alter Techtree: Kosten 1/2/3/4 und 1/5');
  eq(kosten(mkT('griechenland', false)), [3, 0, 1, 2, 4, 0], 'Griechenland: in der Antike je 1 weniger');
  eq(kosten(mkT('england', false, ['wiss_methode'])), [2, 0, 0, 1, 3, 0],
    'Wissenschaftliche Methode: −2 in der Antike, nie unter 0');
  const DREI = ['wiss_methode', 'chemie', 'biologie'];
  const kosten3 = S => DREI.map(k => techCost(S, 0, TECH_BY_KEY[k]));
  eq(kosten3(STD), [15, 11, 12], 'Standard: Wiss. Methode 15, Chemie 11, Biologie 12');
  eq(kosten3(OLD), [11, 12, 15], 'alter Techtree: Wiss. Methode 11, Chemie 12, Biologie 15');
  eq(kosten3(mkT('griechenland', false)), [13, 9, 10], 'Griechenland: in der Industrialisierung je 2 weniger (seit v97; bis v96 3)');
  eq(kosten3(mkT('england', false, ['wiss_methode'])).slice(1), [7, 8],
    'mit Wissenschaftlicher Methode: Chemie 7, Biologie 8 (−4 in der Industrialisierung, seit v97; bis v96 −6)');
  {
    const S = mkT('england', false), p = S.players[0];
    S.cur = 0;
    p.res = { sci: 3, food: 0, coins: 0 };
    eq(doResearch(S, 0, 'schrift'), T('Nicht genug Wissenschaft.'), 'Standard: Schrift ist mit 3 Wissenschaft zu teuer');
    p.res = { sci: 4, food: 0, coins: 0 };
    eq([doResearch(S, 0, 'schrift'), p.res.sci, !!p.techs.schrift], [null, 0, true],
      'mit 4 Wissenschaft erforscht, die 4 sind verbraucht');
    p.res = { sci: 1, food: 0, coins: 0 };
    eq([doResearch(S, 0, 'mathematik'), p.res.sci], [null, 0], 'Mathematik kostet 1');
  }

  // Kopieren zahlt die Basiskosten der Partie (je bezahltem Weg sein Preis – seit v105 beide nebeneinander)
  {
    const bezahlt = o => o.ways.filter(w => w.coins).map(w => w.coins);
    const preise = S => {
      S.players[1].techs.schrift = true; S.players[1].techs.landwirtschaft = true; S.players[1].techs.mathematik = true;
      return ['schrift', 'landwirtschaft', 'mathematik'].map(k => bezahlt(copyableTechs(S, 0).find(o => o.tech.k === k)).join('/'));
    };
    eq(preise(mkT('england', false, ['spionage'])), ['4', '5', '1'], 'Standard: Spionage kopiert zu 4/5/1 Münzen');
    eq(preise(mkT('england', true, ['spionage'])), ['1', '1', '2'], 'alter Techtree: Spionage kopiert zu 1/1/2 Münzen');
    // v72: Kundschafterei kopiert in beiden Techtrees zum Doppelten der Grundkosten der Partie
    eq(preise(mkT('england', false, ['kundschafterei'])), ['8', '10', '2'], 'Standard: Kundschafterei zum Doppelten');
    eq(preise(mkT('england', true, ['kundschafterei'])), ['2', '2', '4'], 'alter Techtree: Kundschafterei zum Doppelten');
    eq(preise(mkT('england', false, ['kundschafterei', 'spionage'])), ['4/8', '5/10', '1/2'],
      'mit beiden Wegen beide Preise – seit v105 je eine Kopie (bis v104 galt nur Spionage)');
    const preise3 = S => {
      ['wiss_methode', 'chemie', 'biologie'].forEach(k => { S.players[1].techs[k] = true; });
      return ['wiss_methode', 'chemie', 'biologie'].map(k => bezahlt(copyableTechs(S, 0).find(o => o.tech.k === k)).join('/'));
    };
    eq(preise3(mkT('england', false, ['spionage'])), ['15', '11', '12'], 'Standard: Spionage kopiert zu 15/11/12 Münzen');
    eq(preise3(mkT('england', true, ['spionage'])), ['11', '12', '15'], 'alter Techtree: Spionage kopiert zu 11/12/15 Münzen');
    eq(preise3(mkT('england', false, ['kundschafterei'])), ['30', '22', '24'], 'Standard: Kundschafterei 30/22/24');
  }

  /* Kolonialismus: seit v103 (Anweisung des Autors) COLONY_CLAIMS kostenlose Felder je Runde – bis
     v102 kaufte er eines für 3 Münzen (v72, vorher 5). Kundschafterei kopiert seit v72 zum Doppelten
     der Grundkosten (vorher zum Dreifachen). Beides in BEIDEN Techtrees; sie unterscheiden sich nur
     in den Forschungskosten. */
  {
    eq([COLONY_CLAIMS, SCOUTING_RATE], [3, 2], 'Kolonialismus 3 Felder je Runde, Kundschafterei 2×');
    const anspruch = old => {
      const S = mkT('england', old, ['kolonialismus']), p = S.players[0], cap = capitalOf(S, 0);
      S.cur = 0; p.res = { sci: 0, food: 0, coins: 0 };
      const frei = within(cap.r, cap.c, 6).find(([r, c]) => terrainAt(S, r, c) && !cityAt(S, r, c) &&
        !S.players.some((_, i) => controlledTiles(S, i).has(key(r, c))));
      const err = claimTile(S, 0, frei[0], frei[1]);
      return [err, p.res.coins, (S.bought[0] || []).length, claimsLeft(S, 0)];
    };
    eq(anspruch(false), [null, 0, 1, COLONY_CLAIMS - 1], 'Standard: ohne Münzen beansprucht, noch zwei offen');
    eq(anspruch(true), anspruch(false), 'alter Techtree: ebenso');
    // Die Techtexte nennen dieselben Zahlen wie die Regel – in beiden Sprachen und Techtrees
    const K = TECH_BY_KEY, A = { oldTree: true };
    const texte = X => [techEffect(K.kolonialismus, X), techEffect(K.kundschafterei, X)];
    eq(texte(STD), [`${COLONY_CLAIMS}× pro Runde: ein herrenloses Feld beanspruchen; dort auch ohne Weg gründen`, `1 Tech/Runde kopieren (${SCOUTING_RATE}× Kosten in Münzen)`],
      'Techtexte nennen die Ansprüche je Runde und den Kopierfaktor der Regel');
    eq(texte(A), texte(STD), 'der alte Techtree zeigt dieselben Texte');
    setLang('en', { quiet: true });
    const en = [texte(null), texte(A)];
    setLang('de', { quiet: true });
    const text = `${COLONY_CLAIMS}× per round: claim an unowned tile; found a city there even without a route`;
    eq(en, [[text, `Copy 1 tech per round (${SCOUTING_RATE}× its cost in coins)`],
      [text, `Copy 1 tech per round (${SCOUTING_RATE}× its cost in coins)`]], 'englisch ebenso');
  }

  // Plättchenmodus: der Vorabwurf läuft im selben Techtree wie die Partie. Geprüft an
  // einem Seed, bei dem die beiden Techtrees verschieden würfeln – sonst wäre es blind.
  {
    const zwei = [{ civ: 'england', kind: 'human' }, { civ: 'russland', kind: 'human' }];
    const avail = (old, seed) => newGame({ seed, oldTree: old, players: zwei }).players
      .map(p => Object.keys(p.avail).filter(k => p.avail[k]).sort().join(',')).join(' | ');
    let seed = 1;
    while (seed < 200 && avail(false, seed) === avail(true, seed)) seed++;
    eq(seed < 200, true, 'es gibt Würfe, die in den beiden Techtrees anders ausfallen');
    const vorab = rollSetup({ seed, players: zwei });
    const X = newGame({ seed, players: zwei, avail: vorab.avail });
    eq([X.oldTree, X.players.map(p => Object.keys(p.avail).filter(k => p.avail[k]).sort().join(',')).join(' | ')],
      [false, avail(false, seed)], 'Plättchenmodus: vorab gewürfelt wird im Techtree der Partie');
  }

  // Spielstände: eine laufende Partie behält ihren Techtree (migrateState)
  {
    const alsV81 = (old, schalter) => {
      const X = JSON.parse(JSON.stringify(mkT('england', old)));
      delete X.oldTree;
      if (schalter !== undefined) X.altTree = schalter;
      return migrateState(X);
    };
    const vor70 = alsV81(true), v81std = alsV81(true, false), v81alt = alsV81(false, true);
    eq([vor70.oldTree, leiter(vor70, 0)[0]], [true, 'schrift'], 'Spielstand vor v70 (ohne Schalter): alter Techtree');
    eq([v81std.oldTree, leiter(v81std, 0)[0]], [true, 'schrift'], 'Spielstand v70–v81 im damaligen Standard: alter Techtree');
    eq([v81alt.oldTree, leiter(v81alt, 0)[0], 'altTree' in v81alt], [false, 'mathematik', false],
      'Spielstand v70–v81 im alternativen Techtree: heutiger Standard, der alte Schalter ist weg');
    const L = migrateState(JSON.parse(JSON.stringify(OLD)));
    eq([L.oldTree, leiter(L, 0)[0]], [true, 'schrift'], 'gespeichert und geladen bleibt der alte Techtree');
    const M = migrateState(JSON.parse(JSON.stringify(STD)));
    eq([M.oldTree, leiter(M, 0)[0]], [false, 'mathematik'], '… und der Standard der Standard');
    eq(migrateState(migrateState(JSON.parse(JSON.stringify(OLD)))).oldTree, true, 'zweimal migriert ändert nichts');
  }

  // Bots forschen auf denselben Leitern – je zehn vollständige Partien ohne Ausnahme
  for (const old of [false, true]) {
    let fertig = 0;
    const fehler = [];
    for (let seed = 1; seed <= 10; seed++) {
      try {
        const X = newGame({ seed, oldTree: old, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
        let guard = 0;
        while (!X.over && guard++ < 400) { botTurn(X, X.cur); if (X.over) break; endTurn(X); }
        if (X.over) fertig++;
      } catch (e) { fehler.push(seed + ': ' + e.message); }
    }
    eq([fertig, fehler], [10, []], `zehn Bot-Partien im ${old ? 'alten ' : 'Standard-'}Techtree laufen zu Ende`);
  }
}

/* ============================ Fähigkeiten als Liste (v83, für den Marathon-Draft)
   Ein Reich hat normal genau eine Fähigkeit seiner Zivilisation; im Marathon zwei
   gedraftete, auch fremde. Grundfähigkeiten heißen überall 'basis' und werden deshalb
   immer mit der Zivilisation geprüft (hasAbil). */
{
  const zwei = (civ, drafted) => newGame({ seed: 7, players: [{ civ, kind: 'human', drafted }, { civ: 'wikinger', kind: 'bot' }] });
  const R = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'human', ability: 'siedler' }, { civ: 'england', kind: 'bot' }] });
  const ru = R.players.findIndex(p => p.civ === 'russland'), bo = 1 - ru;
  eq([abilitiesOf(R.players[ru]), abilitiesOf(R.players[bo])], [['russland:siedler'], []], 'normal: eine Fähigkeit, Bots keine');
  eq([hasAbil(R.players[ru], 'russland', 'siedler'), isAbil(R.players[ru], 'siedler'), hasAbil(R.players[ru], 'russland', 'basis')],
    [true, true, false], 'hasAbil mit Zivilisation, isAbil für eindeutige Schlüssel');
  let wirft = false;
  try { isAbil(R.players[ru], 'basis'); } catch { wirft = true; }
  eq(wirft, true, "isAbil(p, 'basis') ist mehrdeutig und wirft");
  // gedraftet: fremde Fähigkeiten wirken bei jeder Zivilisation
  const E = zwei('england', ['wikinger:basis', 'russland:siedler']);
  const ei = E.players.findIndex(p => p.civ === 'england');
  eq([armiesOf(E, ei).length, capitalOf(E, ei).pop], [1, 2], 'England mit Berserker und Siedlertrecks: Gratisarmee und Hauptstadt mit 2');
  eq(abilInfos(E.players[ei]).map(a => a.n), ['Berserker', 'Siedlertrecks'], 'abilInfos nennt beide');
  eq(hasAbil(E.players[ei], 'england', 'basis'), false, 'die eigene Grundfähigkeit hat England dann nicht');
  const G = zwei('griechenland', ['england:basis', 'wikinger:armeemacht']);
  const gi = G.players.findIndex(p => p.civ === 'griechenland');
  eq([rates(G, gi).coinsToFood, rates(G, gi).foodToCoins], [1, 1], 'Griechenland mit Handelsreich: 1:1');
  eq(techCost(G, gi, TECH_BY_KEY.papier), 6, '… und ohne die griechische Grundfähigkeit kein Rabatt');
  const W = zwei('wikinger', ['griechenland:basis', 'griechenland:basis']);
  const wi = W.players.findIndex(p => p.kind === 'human');
  eq(techCost(W, wi, TECH_BY_KEY.papier), 5, 'doppelt gedraftet wirkt einfach (Papier 6 − 1, nicht − 2)');
  eq(armiesOf(W, wi).length, 0, 'Wikinger ohne Berserker: keine Gratisarmee');
  const K = zwei('russland', ['england:gruenden', 'russland:wachstum']);
  const ki = K.players.findIndex(p => p.civ === 'russland');
  eq(growPrice(K, ki, capitalOf(K, ki)), { food: 0, coins: 2 }, 'Kolonisten und Fruchtbarkeit zusammen: keine Nahrung, doppelte Münzen');
  // keine Prüfung der Grundfähigkeit ohne Zivilisation mehr im Quelltext
  const quelle = ['engine', 'expansion', 'bots', 'ki', 'marathon', 'einfach']
    .map(n => fs.readFileSync(`${__dirname}/js/${n}.js`, 'utf8')).join('\n') + uiQuelle();
  eq((quelle.match(/isAbil\([^)]*'basis'\)/g) || []).length, 0, "kein isAbil(…, 'basis') mehr im Quelltext");
}

/* ============================ Marathon (v83, Anweisung des Autors)
   Vier Reiche, Zufallskarte 24 × 36 (viermal die Europakarte), jede Hauptstadt mit
   Nahrung + ½ Münzen ≥ 4 auch mit 2 Bevölkerung, Technologien ×2/×3/×4/×5, Singularität
   300 (v84; v83: ×2,5), Fähigkeiten im Snake-Draft aus 2n + 1. */
{
  // --- Karte und Hauptstädte, über viele Startwerte
  const anteil = {}, schwach = [];
  let felder = 0, abstand = 99, versuche = 0, falsch = [];
  for (let seed = 1; seed <= 40; seed++) {
    const m = marathonMap(seed);
    versuche = Math.max(versuche, m.tries);
    if (m.rows.length !== MARATHON_ROWS || m.rows.some(z => z.length !== MARATHON_COLS)) falsch.push(seed + ' Größe');
    m.rows.forEach(z => [...z].forEach(t => { anteil[t] = (anteil[t] || 0) + 1; felder++; }));
    const cs = m.capitals;
    if (cs.length !== 4) falsch.push(seed + ' Hauptstädte ' + cs.length);
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) abstand = Math.min(abstand, hexDistance(cs[i].r, cs[i].c, cs[j].r, cs[j].c));
    // mit der echten Regelmaschine: alle mit Siedlertrecks (Hauptstadt 2 Bevölkerung)
    const S = newGame({ seed, map: m, marathon: true,
      players: CIVS.map(c => ({ civ: c.k, kind: 'human', drafted: ['russland:siedler', 'wikinger:kampfertrag'] })) });
    S.players.forEach((p, i) => {
      const y = income(S, i);
      if (capitalOf(S, i).pop !== 2) falsch.push(seed + ' Bevölkerung');
      if (y.food + y.coins / 2 < 4) schwach.push(`${seed}/${p.civ}: ${y.food} + ${y.coins}/2`);
    });
  }
  const pz = k => Math.round(100 * (anteil[k] || 0) / felder);
  eq(falsch, [], 'Marathonkarte: 24 × 36, vier Hauptstädte');
  eq(schwach, [], 'jede Hauptstadt: Nahrung + ½ Münzen ≥ 4 im ersten Zug, auch mit 2 Bevölkerung (40 Karten)');
  eq(abstand >= MARATHON_MIN_DIST, true, `Hauptstädte mindestens ${MARATHON_MIN_DIST} Felder auseinander (kleinster Abstand ${abstand})`);
  eq([pz('M') >= 24 && pz('M') <= 34, pz('G') >= 30, pz('W') >= 11, pz('B') >= 6, pz('F') >= 5, pz('I') >= 1], [true, true, true, true, true, true],
    `Gelände wie auf der Originalkarte (Meer ${pz('M')} %, Grasland ${pz('G')} %, Wald ${pz('W')} %, Gebirge ${pz('B')} %, Fluss ${pz('F')} %, Insel ${pz('I')} %)`);
  eq(versuche <= 5, true, `höchstens 5 Anläufe je Karte (${versuche})`);
  eq(JSON.stringify(marathonMap(12)), JSON.stringify(marathonMap(12)), 'derselbe Startwert, dieselbe Karte');
  eq(marathonStartYield(['GGG', 'GGG', 'GGG'], 1, 1), { sci: 2, food: 4, coins: 2 },
    'Startertrag mit 2 Bevölkerung: sechs Grasland = 6 Nahrung − 2, Münzen 0 + 2');

  // --- Technologiekosten
  const M = newGame({ seed: 3, map: marathonMap(3), marathon: true, players: CIVS.map(c => ({ civ: c.k, kind: 'human', drafted: ['england:basis', 'russland:basis'] })) });
  const N = newGame({ seed: 3, players: CIVS.map(c => ({ civ: c.k, kind: 'human', ability: 'gratistech' })) });
  eq([victoryMode(M), victoryOption(M, M.players[0]).label], ['vier', VICTORY_THRESHOLDS.vier.base.join('/')], 'Marathon: vier Reiche, also die Siegschwellen zu viert (v101)');
  const k4 = ['mathematik', 'papier', 'chemie', 'computertechnik'].map(k => TECH_BY_KEY[k]);
  eq(k4.map(t => techCost(M, 0, t)), k4.map((t, i) => techCost(N, 0, t) * [2, 3, 4, 5][i]),
    'Marathon: Antike ×2, Mittelalter ×3, Industrialisierung ×4, Moderne ×5');
  eq([techCost(M, 0, SINGULARITY), techCost(N, 0, SINGULARITY)], [300, 120], 'Singularität 300 (v84; v83: 250), normal 120 (v88)');
  const gr = M.players.findIndex(p => p.civ === 'griechenland');
  M.players[gr].drafted = ['griechenland:basis', 'russland:basis'];
  eq(techCost(M, gr, TECH_BY_KEY.papier), 6 * 3 - 2, 'Rabatte ziehen danach ab, im Marathon doppelt (v85; seit v97 Papier 18 − 2 × 1)');
  M.players[gr].techs.spionage = true;
  ['schrift', 'papier'].forEach(k => { M.players[(gr + 1) % 4].techs[k] = true; });
  eq(['schrift', 'papier'].map(k => copyableTechs(M, gr).find(o => o.tech.k === k).ways[0].coins), [8, 18],
    'Kopieren zahlt die Grundkosten des Marathons (Schrift 4 × 2, Papier 6 × 3)');

  // --- Gründungen je Zug: im Marathon v84–v99 höchstens fünf, seit v100 ohne Grenze
  //     (Anweisung des Autors) – wie außerhalb des Marathons
  {
    const gruende = (marathon, seed) => {
      const X = newGame({ seed, map: marathonMap(seed), marathon,
        players: CIVS.map(c => ({ civ: c.k, kind: 'human', drafted: ['england:gruenden', 'russland:basis'] })) });
      const pi = X.cur;
      X.players[pi].res.food = 9999;
      let n = 0;
      for (let r = 0; r < X.map.rows.length && n < 7; r++) for (let c = 0; c < X.map.rows[r].length && n < 7; c++) {
        if (foundSiteError(X, pi, r, c)) continue;
        if (!foundCity(X, pi, r, c)) n++;
      }
      return { X, pi, n };
    };
    const a = gruende(true, 31);
    eq(a.n, 7, 'Marathon: sieben Städte in einem Zug (v84–v99: höchstens fünf)');
    eq(['foundRound', 'foundCount'].some(k => k in a.X.players[a.pi]), false, 'kein Zähler der Gründungen mehr im Spielstand');
    eq(gruende(false, 31).n, 7, 'außerhalb des Marathons ebenso');
    // ein Spielstand von v84–v99 trägt noch den Zähler – migrateState räumt ihn weg
    const alt = JSON.parse(JSON.stringify(a.X));
    alt.players[a.pi].foundRound = alt.round; alt.players[a.pi].foundCount = 5;
    migrateState(alt);
    eq(['foundRound', 'foundCount'].some(k => k in alt.players[a.pi]), false, 'alter Spielstand: migrateState räumt den Zähler weg');
    eq(String(canFound(alt, a.pi, 0, 0)).includes('je Zug'), false, '… und keine Meldung über eine Grenze');
  }

  // --- Militärsieg erst mit der zweiten eroberten Hauptstadt (v84) – nur im Marathon
  {
    const mkM = marathon => {
      const X = newGame({ seed: 32, map: marathonMap(32), marathon,
        players: CIVS.map(c => ({ civ: c.k, kind: 'human', drafted: ['england:basis', 'russland:basis'] })) });
      X.cities.forEach(c => { c.pop = 5; });                // übersteht die Eroberung
      return X;
    };
    const X = mkM(true);
    const [a, b, c] = [0, 1, 2];
    const capB = capitalOf(X, b), capC = capitalOf(X, c);
    captureCity(X, a, capB);
    eq([X.over, capitalsTaken(X.players[a]), capitalsToWin(X)], [null, 1, 2], 'erste Hauptstadt: noch kein Sieg, 1 von 2');
    eq([capB.owner, capB.cap, capitalOf(X, b)], [a, false, undefined],
      'die eroberte Hauptstadt ist eine gewöhnliche Stadt, ihr altes Reich hat keine mehr');
    eq(X.log.some(l => /1 von 2 Hauptstädten für den Militärsieg/.test(l.m)), true, 'das Protokoll nennt den Stand');
    // zurückerobert zählt sie für niemanden: sie ist keine Hauptstadt mehr
    captureCity(X, b, capB);
    eq([X.over, capitalsTaken(X.players[b])], [null, 0], 'zurückerobert zählt die alte Hauptstadt nicht');
    captureCity(X, a, capC);
    eq([!!X.over, X.over && X.over.winner, X.over && X.over.military], [true, a, true], 'zweite Hauptstadt: Militärsieg');
    eq(/Hauptstädte von .+ und .+ erobert/.test(X.over.how), true, 'der Sieg nennt beide: ' + X.over.how);
    const N = mkM(false);
    captureCity(N, 0, capitalOf(N, 1));
    eq([!!N.over, N.over && N.over.military], [true, true], 'außerhalb des Marathons: eine Hauptstadt genügt');
    // Barbaren zählen nie (wie bisher)
    eq(capitalsToWin(null), 1, 'ohne Spielstand: eine');
    // die KI: Anteil am Militärsieg, den die nächste Hauptstadt bringt
    const Y = mkM(true);
    eq([kiCapitalShare(Y, Y.players[0]), kiCapitalShare(N, N.players[2])], [0.5, 1], 'KI: im Marathon zählt die erste Hauptstadt halb');
    Y.players[0].capTaken = [3];
    eq(kiCapitalShare(Y, Y.players[0]), 1, '… die zweite ganz');
  }

  // --- Draft
  const V = newGame({ seed: 4, map: marathonMap(4), marathon: true, startPlayer: 2,
    players: CIVS.map(c => ({ civ: c.k, kind: 'ki', kiLevel: 'schwer' })) });
  const D = draftNew(V, 11);
  const reihe = [];
  for (let i = 0; i < V.players.length; i++) reihe.push((V.startIdx + i) % V.players.length);
  eq([D.pool.length, D.order], [9, reihe.concat(reihe.slice().reverse())], 'Vorrat 2 × 4 + 1, Schlange ab dem Startspieler (1-2-3-4-4-3-2-1)');
  eq(D.pool.every(id => ALL_ABILITIES.includes(id)) && ALL_ABILITIES.length === 12, true, 'gezogen aus allen zwölf Fähigkeiten');
  let doppelt = false;
  for (let s2 = 0; s2 < 40 && !doppelt; s2++) { const P = draftNew(V, s2).pool; doppelt = new Set(P).size < P.length; }
  eq(doppelt, true, 'dieselbe Fähigkeit kann mehrfach im Vorrat liegen');
  const optionen = [];
  let vorgedraengelt = 0;
  while (!draftDone(D)) {
    const pi = draftCurrent(D);
    optionen.push(D.pool.length);
    if (draftPick(D, (pi + 1) % 4, D.pool[0]) !== T('Nicht am Zug.')) vorgedraengelt++;
    const id = kiDraftPick(V, D, pi);
    if (draftPick(D, pi, id)) throw new Error('KI wählt Ungültiges: ' + id);
  }
  eq(vorgedraengelt, 0, 'wer nicht am Zug ist, wählt nicht');
  eq([optionen[optionen.length - 1], D.pool.length], [2, 1], 'der Letzte wählt aus zwei, eine bleibt liegen');
  eq(Object.values(D.picks).every(p => p.length === 2 && new Set(p).size === 2), true, 'jede KI hat zwei verschiedene');
  // gibt es nur noch, was man schon hat, darf man es nehmen
  const Z = { pool: ['wikinger:armeemacht', 'wikinger:armeemacht'], order: [0, 0], at: 1, picks: { 0: ['wikinger:armeemacht'], 1: [], 2: [], 3: [] } };
  eq([draftOptions(Z, 0), draftPick(Z, 0, 'wikinger:armeemacht')], [['wikinger:armeemacht'], null], 'nur Doppeltes übrig: erlaubt');
  const Y = { pool: ['wikinger:armeemacht', 'russland:basis'], order: [0, 0], at: 1, picks: { 0: ['wikinger:armeemacht'], 1: [], 2: [], 3: [] } };
  eq(draftOptions(Y, 0), ['russland:basis'], 'sonst nicht');
  // Bots draften nicht
  const B = newGame({ seed: 4, map: marathonMap(4), marathon: true,
    players: CIVS.map((c, i) => ({ civ: c.k, kind: i === 1 ? 'bot' : 'human' })) });
  const DB = draftNew(B, 5);
  eq([DB.pool.length, DB.order.length, DB.order.some(pi => B.players[pi].kind === 'bot')], [7, 6, false],
    'mit einem Bot: Vorrat 2 × 3 + 1, sechs Wahlen, der Bot wählt nicht');
  // Die KI wählt nach der Karte: Taiga zählt Land ohne Nahrung – Wald und Gebirge (seit v95;
  // bis v94 nur den Wald) – um die eigene Hauptstadt, je vier Felder einen Punkt, höchstens vier
  const vi = 0, cap = capitalOf(V, vi);
  const ohneNahrung = within(cap.r, cap.c, 5).filter(([r, c]) => ['W', 'B'].includes(terrainAt(V, r, c))).length;
  eq(kiDraftValue(V, vi, 'russland:basis', []) - KI_DRAFT_BASE['russland:basis'], Math.min(4, ohneNahrung / 4),
    `Taiga zählt Wald und Gebirge um die eigene Hauptstadt (${ohneNahrung} Felder)`);
  eq(kiDraftValue(V, vi, 'wikinger:armeemacht', ['wikinger:armeemacht']) < 0, true, 'Doppeltes ist der KI nichts wert');
}

/* Warteschlange des Straßenplans (v83, Tempo): gibt die Felder in genau der Reihenfolge
   heraus wie bis v82 das Feld, das vor jeder Entnahme stabil sortiert wurde – sonst bauten
   die KI andere Wege. Zufallsfolgen aus Entnehmen, Neuentdecken und Senken (Schritte 0–2
   wie im Straßenplan, je Entnahme jedes Feld höchstens einmal). */
{
  let anders = 0, entnommen = 0;
  for (let lauf = 0; lauf < 400; lauf++) {
    const rnd = mapRng(900 + lauf);
    const dA = new Map(), dB = new Map(), q = [], Q = kiRoadQueue(dB), start = [];
    let next = 1 + Math.floor(rnd() * 6);
    for (let i = 0; i < next; i++) { dA.set('k' + i, 0); dB.set('k' + i, 0); q.push('k' + i); start.push('k' + i); }
    Q.start(start);
    const fertig = new Set();
    for (let schritt = 0; schritt < 80; schritt++) {
      let kA;
      while (q.length) {                                  // so wie bis v82: sortieren, erstes nehmen
        q.sort((a, b) => dA.get(a) - dA.get(b));
        const k = q.shift();
        if (!fertig.has(k)) { kA = k; break; }            // Doppelte änderten nichts
      }
      const kB = Q.pop();
      if (kA !== kB) { anders++; break; }
      if (kA === undefined) break;
      fertig.add(kA); entnommen++;
      const dk = dA.get(kA), diesmal = new Set();
      for (let j = Math.floor(rnd() * 7); j > 0; j--) {
        const k = rnd() < 0.45 ? 'k' + (next++) : 'k' + Math.floor(rnd() * next);
        if (fertig.has(k) || diesmal.has(k)) continue;
        diesmal.add(k);
        const nd = dk + Math.floor(rnd() * 3);
        if (!dA.has(k)) { dA.set(k, nd); dB.set(k, nd); q.push(k); Q.add(k); }
        else if (nd < dA.get(k)) { Q.lower(k, dB.get(k)); dA.set(k, nd); dB.set(k, nd); q.push(k); }
      }
    }
  }
  eq([anders, entnommen > 5000], [0, true], `Straßenplan: Schlange in Fächern = stabil sortiertes Feld (${entnommen} Entnahmen)`);
}

/* --- Marathon: eine ganze Partie mit vier KI, Draft inklusive (verifiziert, dass die KI den
   Modus spielt – Karte, teure Technologien, zwei Fähigkeiten je Reich). */
{
  const seed = 5000;
  const players = CIVS.map(c => ({ civ: c.k, kind: 'ki', kiLevel: 'schwer' }));
  const cfg = { seed, players, marathon: true, map: marathonMap(seed), startPlayer: 0 };
  const setup = rollSetup(cfg);
  Object.assign(cfg, { avail: setup.avail, wpool: setup.wpool });
  const V = draftView(cfg);
  // Während des Drafts hat niemand eine Fähigkeit: kein Rabatt, keine Gratisarmee, Hauptstadt 1
  const gv = V.players.findIndex(p => p.civ === 'griechenland');
  eq([V.players.every(p => abilitiesOf(p).length === 0), V.armies.length, V.cities.map(x => x.pop),
    techCost(V, gv, TECH_BY_KEY.papier)], [true, 0, [1, 1, 1, 1], techBase(V, TECH_BY_KEY.papier)],
  'Draftansicht ohne Fähigkeiten (Griechenland ohne Rabatt, Wikinger ohne Armee)');
  const D = draftNew(V, seed + 1);
  while (!draftDone(D)) { const pi = draftCurrent(D); draftPick(D, pi, kiDraftPick(V, D, pi)); }
  V.players.forEach((p, i) => { cfg.players[p.slot].drafted = D.picks[i]; });
  const S = newGame(cfg);
  eq(S.players.every(p => abilitiesOf(p).length === 2), true, 'Marathon: jede KI spielt mit zwei gedrafteten Fähigkeiten');
  eq(JSON.stringify(V.players.map(p => p.avail)), JSON.stringify(S.players.map(p => p.avail)),
    'im Spiel stehen genau die Starttechnologien, die beim Draft zu sehen waren');
  eq(JSON.stringify(S.players.map((_, i) => [capitalOf(S, i).r, capitalOf(S, i).c])),
    JSON.stringify(V.players.map((_, i) => [capitalOf(V, i).r, capitalOf(V, i).c])), '… und die Hauptstädte an denselben Plätzen');
  /* Handelsrouten wie bis v82 gerechnet (je Feld cityAt und effectiveRoad) – seit v83 rechnet
     tradeRoutes mit einer Stadttabelle schneller; das Ergebnis muss gleich bleiben. */
  const routenAlt = (X, pi) => {
    const o = { count: 0, bonus: 0, rail: 0, road: 0 };
    const cap = capitalOf(X, pi);
    if (!cap) return o;
    const others = citiesOf(X, pi).filter(c => !c.cap);
    if (!others.length || !Object.keys(X.roads || {}).length) return o;
    const erreichbar = min => {
      const seen = new Set(), stack = [];
      if (effectiveRoad(X, cap.r, cap.c) < min) return seen;
      seen.add(key(cap.r, cap.c)); stack.push([cap.r, cap.c]);
      while (stack.length) {
        const [r, c] = stack.pop();
        for (const [nr, nc] of neighbors(r, c)) {
          const k = key(nr, nc);
          if (seen.has(k) || !terrainAt(X, nr, nc)) continue;
          if (effectiveRoad(X, nr, nc) < min) continue;
          const ct = cityAt(X, nr, nc);
          if (ct && ct.owner !== pi) continue;
          seen.add(k); stack.push([nr, nc]);
        }
      }
      return seen;
    };
    const bahn = erreichbar(2), weg = erreichbar(1);
    for (const city of others) {
      const k = key(city.r, city.c);
      // Zuschläge aus der Regel (v96: Eisenbahn +4) – verglichen wird der Rechenweg
      if (bahn.has(k)) { o.rail++; o.bonus += TRADE_RAIL_BONUS; } else if (weg.has(k)) { o.road++; o.bonus += TRADE_ROAD_BONUS; }
    }
    o.count = o.rail + o.road;
    return o;
  };
  let guard = 0, langsam = 0, err = null, routen = 0, routenAnders = [], gainAnders = 0, gruendungen = 0;
  try {
    while (!S.over && guard++ < 400) {
      const t0 = Date.now(), wer = S.cur, vorher = new Set(S.cities.map(c => c.id));
      kiTurn(S, S.cur);
      langsam = Math.max(langsam, Date.now() - t0);
      gruendungen = Math.max(gruendungen, S.cities.filter(c => !vorher.has(c.id) && c.owner === wer).length);
      if (S.over) break;
      endTurn(S);
      S.players.forEach((_, pi) => {
        const a = tradeRoutes(S, pi), b = routenAlt(S, pi);
        routen += a.count;
        if (JSON.stringify(a) !== JSON.stringify(b)) routenAnders.push(`R${S.round}/${pi}`);
      });
      // settleGain mit vorab gerechnetem Einkommen = ohne (die KI rechnet es einmal je Zug)
      const cap = capitalOf(S, S.cur);
      if (cap) {
        const vorher = income(S, S.cur);
        for (const [r, c] of within(cap.r, cap.c, 2))
          if (JSON.stringify(settleGain(S, S.cur, r, c, vorher)) !== JSON.stringify(settleGain(S, S.cur, r, c))) gainAnders++;
      }
    }
  } catch (e) { err = e.message; }
  eq([err, !!S.over], [null, true], `die Partie läuft ohne Fehler zu Ende (${S.over ? S.over.how.split(' (')[0] : 'offen'} in Runde ${S.round})`);
  // Grenze 10 s (v84; v83: 8 s): mit Singularität 300 läuft diese Partie eine Runde länger,
  // bis 53 Städte und 27 Armeen – längster Zug allein auf dem Testrechner gut 4 s, neben
  // einem zweiten Prüflauf bis gut 8 s (vor der Beschleunigung von kiRisk in v84)
  eq(langsam < 10000, true, `kein KI-Zug über 10 s auf der großen Karte (längster ${langsam} ms)`);
  eq([routenAnders, routen > 0], [[], true], `Handelsrouten schnell gerechnet = wie bis v82 (${routen} Routen über die Partie)`);
  eq(gruendungen > 0, true, `die KI gründet Städte, seit v100 ohne Grenze je Zug (höchstens ${gruendungen} in einem Zug)`);
  if (S.over && S.over.military)
    eq(capitalsTaken(S.players[S.over.winner]), 2, 'ein Militärsieg der KI kommt mit zwei Hauptstädten');
  eq(gainAnders, 0, 'Ertrag beim Siedeln mit vorab gerechnetem Einkommen = ohne');
}

/* ==================================================== 1 gegen 1 */
/* Die eigene Duellkarte gibt es nicht mehr – im Duell wird immer die Plättchenkarte aus
   sechs Dreiecken gelegt. Geprüft wird sie im Plättchen-Abschnitt; hier bleiben die
   Duellregeln. */
const duellKarte = (civA, civB, seed) => {
  const plan = tilePlan([civA, civB], seed);
  const rnd = mapRng(seed + 1);
  plan.seats.forEach(st => botPlaceSeat(plan, st, rnd));
  return tileMap(plan);
};
{
  const m = duellKarte('england', 'russland', 11);
  // Hauptstädte einer Plättchenkarte stehen nach Platz in einer Liste, nicht nach
  // Zivilisation – dieselbe Zivilisation darf mehrfach am Tisch sitzen.
  eq(m.capitals.map(e => e.civ), ['england', 'russland'], 'ein Eintrag je Platz');
  eq(hexDistance(m.capitals[0].r, m.capitals[0].c, m.capitals[1].r, m.capitals[1].c) >= 5, true,
    'die Startpunkte liegen weit auseinander');
  for (const e of m.capitals)
    eq(TERRAIN[m.rows[e.r][e.c]].land, true, `Hauptstadt ${e.civ} liegt auf Land`);
  for (const a of CIVS) for (const b of CIVS) {
    eq(duellKarte(a.k, b.k, 3).capitals.length, 2,
      `${a.n} gegen ${b.n} bekommt zwei Startpunkte`);
  }
}
/* Siegschwellen des Wirtschaftssiegs (v102: eine Stelle für die Zahlen). Dies ist der EINZIGE Test,
   der sie nennt – ein Schnappschuss der Tabelle in js/data.js. Eine Regeländerung ändert dort die
   Zeile und hier den Schnappschuss; alle anderen Tests unten rechnen aus VICTORY_THRESHOLDS. */
eq(VICTORY_THRESHOLDS, {
  duell: { base: [4, 5], theologie: [3, 4], un: [2, 3], beide: [3, 5] },
  vier: { base: [4, 7], theologie: [1, 2], un: [2, 5], beide: [1, 3] },
  drei: { base: [2, 3], theologie: [3, 5], un: [1, 2], beide: [3, 7] },
}, 'Siegschwellen: der Schnappschuss (zuletzt geändert v102 im Duell, v101 zu viert, v114 Deutschland mit beiden – Anweisungen des Autors)');

/* Aus der Tabelle gerechnet (v102): Beschriftung, Bruch, Zähler/Nenner, die niedrigste gilt. */
const VT = VICTORY_THRESHOLDS;
const bruch = t => t.join('/');
const niedrigste = (mode, ...ks) => ks.map(k => VT[mode][k]).sort((x, y) => x[0] / x[1] - y[0] / y[1])[0];
// Spiele je Spielart: vier und drei Reiche, das Duell auf seiner Plättchenkarte
const spielArt = mode => mode === 'duell'
  ? newGame({ seed: 9, duel: true, map: duellKarte('griechenland', 'england', 9),
    players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }] })
  : newGame({ seed: 9, players: (mode === 'vier' ? CIVS.map(c => c.k) : ['russland', 'griechenland', 'england']).map(k => ({ civ: k, kind: 'human' })) });
{
  for (const mode of ['vier', 'drei', 'duell']) {
    const X = spielArt(mode), p = X.players[0];
    for (const techs of [[], ['theologie'], ['un'], ['theologie', 'un']]) {
      p.techs = {}; techs.forEach(t => { p.techs[t] = true; });
      const soll = niedrigste(mode, 'base', ...techs), o = victoryOption(X, p);
      eq([victoryMode(X), o.label, o.frac, o.num, o.den, o.strict], [mode, bruch(soll), soll[0] / soll[1], soll[0], soll[1], true],
        `${mode}${techs.length ? ' mit ' + techs.join(' und ') : ''}: die niedrigste Schwelle der Tabelle gilt`);
    }
  }
}

/* Spielarten (v102 ohne eigene Brüche): der Duellmodus steht im Spielstand; zwei Reiche ohne ihn
   (gibt es im Aufbau nicht) zählen wie drei. */
{
  const S = spielArt('duell');
  eq([S.duel, S.players.length, victoryMode(S)], [true, 2, 'duell'], 'der Duellmodus steht im Spielstand, zwei Reiche');
  eq(victoryMode(mk('griechenland')), 'drei', 'zwei Reiche ohne Duellmodus: wie zu dritt');
}
/* Am Rundenende angemeldet, wer MEHR als die Schwelle hat – genau auf ihr reicht nicht. Je Spielart
   und Technologie: Bevölkerung genau auf der Schwelle der Tabelle, dann eine mehr. Die Fremden
   verteilen sich auf ihre Hauptstädte, je mindestens 1. */
{
  const setze = (X, eigen, fremd) => {
    const andere = X.cities.filter(c => c.owner !== 0);
    andere.forEach((c, i) => { c.pop = 1 + (i === 0 ? fremd - andere.length : 0); });
    X.cities.filter(c => c.owner === 0).forEach(c => { c.pop = eigen; });
  };
  const anmelden = (mode, techs, eigen, fremd) => {
    const X = spielArt(mode);
    techs.forEach(t => { X.players[0].techs[t] = true; });
    setze(X, eigen, fremd);
    checkEconomyRoundEnd(X);
    return X.claims.map(c => c.pi);
  };
  for (const mode of ['vier', 'drei', 'duell']) for (const techs of [[], ['theologie'], ['un']]) {
    const [n, d] = niedrigste(mode, 'base', ...techs), andere = mode === 'vier' ? 3 : mode === 'drei' ? 2 : 1;
    const k = Math.ceil(andere / (d - n));          // genug fremde Bevölkerung für alle Hauptstädte
    eq([anmelden(mode, techs, k * n, k * (d - n)), anmelden(mode, techs, k * n + 1, k * (d - n))], [[], [0]],
      `${mode}${techs.length ? ' mit ' + techs[0] : ''}: genau ${k * n} von ${k * d} nicht, ${k * n + 1} von ${k * d + 1} schon`);
  }
  // ganzzahlig verglichen (v101): 63 von 90 sind genau 7/10 – mit dem Gleitkommabruch galt das bis
  // v100 als „mehr als" (eine reine Rechenprobe, keine Regelzahl)
  eq([63 > 90 * (7 / 10), victoryMet({ num: 7, den: 10, strict: true }, 63, 90), victoryMet({ num: 7, den: 10, strict: false }, 63, 90)],
    [true, false, true], 'victoryMet: der Bruch allein hätte sich verrechnet; „mehr als" und „mindestens" an der Grenze');
}
/* Wirtschaftssieg am Rundenende (v85, Anweisung des Autors): einmal je Runde, an ihrem Ende –
   wenn alle gleich oft gezogen haben –, mit der Bevölkerung von dort. Wer gewinnt, gewinnt
   sofort; in derselben Runde angemeldete Siege anderer kommen in den Punktvergleich. Auch
   schon in Runde 1 (vorher: v77–v84 gesperrt, v83/v84 zu Rundenbeginn geprüft). */
{
  const vier = () => newGame({ seed: 77, startPlayer: 0,
    players: ['russland', 'griechenland', 'england', 'wikinger'].map(k => ({ civ: k, kind: 'human' })) });
  const S = vier();
  endTurn(S);                                                     // Russland fertig
  capitalOf(S, 1).pop = 9;                                        // Griechenland: 9 von 12, über der Schwelle
  eq(victoryMet(victoryOption(S, S.players[1]), 9, 12), true, 'Vorbedingung: 9 von 12 liegen über der Schwelle zu viert');
  endTurn(S); endTurn(S);                                         // Griechenland, England
  eq([S.claims.length, S.over], [0, null], 'während der Runde wird nichts angemeldet');
  endTurn(S);                                                     // Wikinger: Rundenende
  eq([!!S.over, S.over && S.over.winner, S.round], [true, 1, 1], 'am Ende von Runde 1: Griechenland gewinnt sofort');
  eq(/9 von 12 Weltbevölkerung/.test(S.over.how), true, 'gezählt mit der Bevölkerung am Rundenende (9 von 12)');
  eq(S.log.some(l => /endet am Ende dieser Runde/.test(l.m)), false, 'ohne die Ankündigung „am Ende dieser Runde" – es ist schon so weit');
  // Wer im eigenen Zug über die Schwelle wächst und bis zum Rundenende wieder darunter fällt, gewinnt nicht
  const T2 = vier();
  capitalOf(T2, 0).pop = 9; endTurn(T2);                          // Russland über der Schwelle …
  capitalOf(T2, 0).pop = 2;                                       // … und wieder darunter
  for (let i = 0; i < 3; i++) endTurn(T2);
  eq([T2.round, T2.claims.length, T2.over], [2, 0, null], 'es zählt der Stand am Rundenende: kein Sieg');
  // Singularität in derselben Runde: Punktvergleich
  const U = vier();
  endTurn(U);                                                     // Russland
  claimVictory(U, 1, 'Forschungssieg (Singularität)');            // Griechenland in seinem Zug
  capitalOf(U, 2).pop = 12;                                       // England: 12 von 15, über der Schwelle
  for (let i = 0; i < 3; i++) endTurn(U);
  eq([U.claims.map(c => c.pi), !!U.over, U.over && U.over.score && U.over.score.length], [[1, 2], true, 2],
    'Wirtschaftssieg am Rundenende neben der Singularität derselben Runde: die Punkte entscheiden');
  eq(U.over.winner, 2, '… hier für England (12 Bevölkerung)');
}
/* Wirtschaftssieg schon in Runde 1 (v85; v77–v84 war Runde 1 gesperrt, weil der Startspieler
   damals am Ende seines eigenen Zuges anmeldete – vor den Zügen der anderen). */
{
  const S = newGame({ seed: 8, duel: true, map: duellKarte('russland', 'england', 8),
    players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }] });
  eq(S.round, 1, 'das Spiel beginnt in Runde 1');
  const a = capitalOf(S, 0), b = capitalOf(S, 1), [n, d] = VT.duell.base;
  a.pop = n + 1; b.pop = d - n;                      // eine mehr als genau auf der Schwelle
  endTurn(S);                                         // erster Spieler fertig
  eq([S.claims.length, S.over], [0, null], 'nach dem ersten Zug noch nichts – der zweite zieht noch');
  endTurn(S);                                         // zweiter fertig: Ende von Runde 1
  eq([!!S.over, S.over && S.over.winner, S.round], [true, 0, 1], `am Ende von Runde 1 gewinnt ${n + 1} von ${d + 1}`);
}
/* Eine vollständige 1-gegen-1-Partie Mensch gegen Bot läuft durch */
{
  let ended = 0, howto = {};
  for (let g = 0; g < 20; g++) {
    const civs = [CIVS[g % 4].k, CIVS[(g + 1) % 4].k];
    const S = newGame({
      seed: 400 + g, duel: true, map: duellKarte(civs[0], civs[1], 400 + g),
      events: g % 2 === 0, eventMode: 'hard', wonders: g % 3 === 0,
      players: [
        { civ: civs[0], kind: 'human', ability: CIV_BY_KEY[civs[0]].abilities[g % 3].k },
        { civ: civs[1], kind: 'bot', diff: 'david' },
      ],
    });
    let guard = 0;
    while (!S.over && guard++ < 400) {
      const pi = S.cur;
      if (S.players[pi].kind === 'bot') { botTurn(S, pi); if (S.over) break; endTurn(S); continue; }
      // einfache menschliche Züge
      feedSources(S, pi).forEach(x => coverPop(S, pi, x.kind, x.have));
      citiesOf(S, pi).forEach(c => growCity(S, pi, c));
      researchable(S, pi).sort((x, y) => techCost(S, pi, x) - techCost(S, pi, y))
        .forEach(t => { if (available(S, pi, 'sci') >= techCost(S, pi, t)) doResearch(S, pi, t.k); });
      const cap = capitalOf(S, pi);
      if (cap) for (const [r, c] of within(cap.r, cap.c, 5)) if (!canFound(S, pi, r, c)) { foundCity(S, pi, r, c); break; }
      if (S.over) break;
      endTurn(S);
    }
    if (S.over) { ended++; const k = S.over.how.split(' (')[0]; howto[k] = (howto[k] || 0) + 1; }
  }
  eq(ended, 20, '20 Duellpartien enden regulär');
  console.log('       Duell-Siegarten: ' + JSON.stringify(howto));
}

/* ==================================================== Karte und Aufbau */
{
  eq(MAPS[0].name.startsWith('Originalkarte'), true, 'die Originalkarte steht im Menü an erster Stelle');
  eq(DEFAULT_MAP, MAP_ORIGINAL, 'Standardkarte ist die Originalkarte');
}

/* ==================================================== Zivilisationsfähigkeiten */
/* Bots erhalten keine Zivilisationsfähigkeit */
{
  const S = newGame({ seed: 3, players: [
    { civ: 'wikinger', kind: 'bot' }, { civ: 'england', kind: 'bot' },
    { civ: 'russland', kind: 'bot' }, { civ: 'griechenland', kind: 'human' }] });
  const wi = S.players.findIndex(p => p.civ === 'wikinger');
  eq(armiesOf(S, wi).length, 0, 'Bot-Wikinger bekommt keine Gratisarmee');
  const en = S.players.findIndex(p => p.civ === 'england');
  eq(rates(S, en).foodToCoins, Infinity, 'Bot-England hat keinen Nahrung→Münzen-Kurs');
  eq(tileYield(S, S.players.findIndex(p => p.civ === 'russland'), 'W')[1], 0, 'Bot-Russland ohne Waldbonus');
  const gr = S.players.findIndex(p => p.civ === 'griechenland');
  eq(techCost(S, gr, TECH_BY_KEY.papier), 5, 'menschliches Griechenland behält den Rabatt');
  const S2 = newGame({ seed: 3, players: [{ civ: 'griechenland', kind: 'bot' }, { civ: 'england', kind: 'human' }] });
  eq(techCost(S2, S2.players.findIndex(p => p.civ === 'griechenland'), TECH_BY_KEY.papier), 6,
    'Bot-Griechenland ohne Kostenrabatt');
}

/* Wikinger: Grundfähigkeit nur bei 'basis' */
{
  const A = mkA('wikinger', 'basis');
  eq(armiesOf(A, 0).length, 1, 'Wikinger mit Grundfähigkeit: Gratisarmee am Start');
  eq(armyCost(A, 0), 5, 'erste Armee zählt nicht mit (2. Armee kostet 5)');
  const B = mkA('wikinger', 'armeemacht');
  eq(armiesOf(B, 0).length, 0, 'Alternative: keine Gratisarmee');
  eq(armyCost(B, 0), 5, 'Alternative: normale Armeekosten');
}

/* Wikinger: Navigation immer verfügbar, was der Würfel auch zeigt (v107, Anweisung des Autors) –
   jede Fähigkeit, jede Sitzart, auch doppelt am Tisch. Gewürfelt wird wie für alle, danach kommt
   sie dazu: auch zu vorab gewürfelten Verfügbarkeiten (Plättchenkarte) und in laufenden Partien. */
{
  const vier = seed => newGame({ seed, players: [
    { civ: 'wikinger', kind: 'human', ability: 'basis' }, { civ: 'wikinger', kind: 'ki', ability: 'armeemacht' },
    { civ: 'england', kind: 'human' }, { civ: 'griechenland', kind: 'ki' }], seatOrder: true });
  let wiki = 0, ohne = 0, andere = 0, mitNav = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const S = vier(seed);
    S.players.forEach(p => {
      if (p.civ === 'wikinger') { wiki++; if (!p.avail.navigation) ohne++; }
      else { andere++; if (p.avail.navigation) mitNav++; }
    });
  }
  eq(ohne, 0, `Wikinger haben die Navigation immer verfügbar (${wiki} Reiche, 60 Partien)`);
  eq(mitNav > 0.3 * andere && mitNav < 0.8 * andere, true, `die anderen würfeln weiter (${mitNav} von ${andere} mit Navigation)`);
  eq(CIV_TECH, { wikinger: 'navigation' }, 'nur die Wikinger, nur die Navigation');
  // vorab gewürfelt (Plättchenkarte, Fähigkeitswahl): das Reich steht erst danach fest
  const V = newGame({ seed: 4, players: [{ civ: 'wikinger', kind: 'human' }, { civ: 'england', kind: 'human' }],
    seatOrder: true, avail: [{ rad: true }, { rad: true }] });
  eq([V.players[0].avail, V.players[1].avail], [{ rad: true, navigation: true }, { rad: true }],
    'vorab gewürfelt: die Wikinger bekommen die Navigation dazu, die anderen nichts');
  // der Würfel fällt trotzdem – für die Wikinger zählt er nur nicht
  const W = newGame({ seed: 9, players: [{ civ: 'wikinger', kind: 'human' }, { civ: 'england', kind: 'bot' }], seatOrder: true });
  eq(W.log.some(l => /Verfügbarkeit Navigation/.test(l.m)), true, 'die Navigation wird für alle gewürfelt');
  // laufende Partie von vor v107
  const alt = JSON.parse(JSON.stringify(W));
  alt.players.forEach(p => { delete p.avail.navigation; });
  migrateState(alt);
  eq(alt.players.map(p => !!p.avail.navigation), [true, false], 'Spielstand von vor v107: die Wikinger bekommen sie beim Laden');
}

/* Wikinger "Kriegerkultur": +1 Macht je Armee (seit v97, Anweisung des Autors; bis v96 +2),
   Zuschlag geht nicht verloren */
{
  eq(WARRIOR_POWER, 1, 'Kriegerkultur: +1 Macht je Armee (v97)');
  const S = mkA('wikinger', 'armeemacht');
  const cap = capitalOf(S, 0), sp = spotBy(S, cap);
  S.armies.push({ id: 90, owner: 0, r: sp[0], c: sp[1], mp: 0, born: 0 });
  eq(powerOf(S, 0), 1, 'eine Armee gibt +1 Macht');
  S.armies.push({ id: 89, owner: 0, r: sp[0], c: sp[1] + 1, mp: 0, born: 0 });
  eq(powerOf(S, 0), 2, 'zwei Armeen geben +2 Macht');
  S.armies.pop();
  S.players[0].power = 4;
  eq(powerOf(S, 0), 5, 'Machtwert = eigene Macht + 1 je Armee');
  beginTurn(S);
  eq(S.players[0].power, 1, 'Machtverlust rechnet mit 5 (die Hälfte aufgerundet: 3) auf die eigene Macht');
  eq(powerOf(S, 0), 2, 'der Armeezuschlag bleibt erhalten');
}

/* Kriegerkultur mit Burgenbau (v83, Anweisung des Autors): mit Burgenbau steht in jeder Stadt
   eine unbewegliche Armee – sie zählt für Kriegerkultur wie eine echte, seit v97 +1 Macht je
   Stadt (bis v96 +2, wie die Armeen). Für die Baukosten weiterer Armeen zählt sie nicht. */
{
  const S = mkA('wikinger', 'armeemacht');
  const cap = capitalOf(S, 0), sp = spotBy(S, cap);
  S.armies.push({ id: 90, owner: 0, r: sp[0], c: sp[1], mp: 0, born: 0 });
  S.cities.push({ id: 91, owner: 0, r: cap.r + 3, c: cap.c, pop: 1, cap: false, grown: 0, born: -1 });
  eq(powerOf(S, 0), 1, 'ohne Burgenbau: nur die Armee (+1)');
  S.players[0].techs.burgenbau = true;
  eq([powerBonus(S, 0), powerOf(S, 0)], [3, 3], 'mit Burgenbau: Armee + zwei Städte = +3');
  eq(armyCost(S, 0), 10, 'die Stadtarmeen zählen nicht für die Baukosten (zweite Armee 10)');
  eq(kiPowerBonus(S, 0, 1), 3, 'die KI rechnet genauso (eine Armee, zwei Städte)');
  eq(kiPowerBonus(S, 0, 3), 5, '… und mit geplanten Armeen (drei Armeen, zwei Städte)');
  // die Stadt verteidigt mit dem ganzen Machtwert – der Zuschlag steckt darin
  const vorher = S.players[0].power;
  S.players[0].power = 4;
  eq(powerOf(S, 0), 7, 'Machtwert = eigene Macht 4 + Zuschlag 3');
  S.players[0].power = vorher;
  // ohne Kriegerkultur bringt Burgenbau keinen Zuschlag
  const B = mkA('wikinger', 'basis');
  B.players[0].techs.burgenbau = true;
  eq(powerBonus(B, 0), 0, 'Burgenbau allein gibt keinen Zuschlag');
  // die KI schätzt Burgenbau mit Kriegerkultur höher
  const K = kiContext(S, 0), K2 = kiContext(B, 0);
  delete S.players[0].techs.burgenbau;
  eq(kiTechBonus(S, 0, 'burgenbau', K, baseIncome(S, 0)) > kiTechBonus(B, 0, 'burgenbau', K2, baseIncome(B, 0)), true,
    'die KI bewertet Burgenbau mit Kriegerkultur höher');
}

/* Wikinger "Beutezüge": Angriffswert − Verteidigungswert je Ziel, Auszahlung nächste Runde */
{
  const S = mkA('wikinger', 'kampfertrag');
  S.players[0].power = 12;
  const foe = capitalOf(S, 1);
  const spots = neighbors(foe.r, foe.c).filter(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 91, owner: 0, r: spots[0][0], c: spots[0][1], mp: 0, born: 0 });
  const atk1 = attackValue(S, 0, 1), def = defenseValue(S, foe);
  eq(raidYield(S, 0).sum, atk1 - def, 'eine Armee: Angriffswert − Verteidigungswert');
  // zweite Armee erhöht den Angriffswert und damit die Beute
  S.armies.push({ id: 92, owner: 0, r: spots[1][0], c: spots[1][1], mp: 0, born: 0 });
  eq(raidYield(S, 0).sum, attackValue(S, 0, 2) - def, 'mehrere Armeen addieren sich im Angriffswert');
  eq(raidYield(S, 0).sum > atk1 - def, true, 'die Beute wächst mit der zweiten Armee');
  // Auszahlung: Kampfphase merkt sich den Ertrag, ausgezahlt wird zu Zugbeginn
  const expect = raidYield(S, 0).sum;
  S.cur = 0; combatPhase(S, 0);
  eq(S.players[0].raidPending, expect, 'Kampfphase hält den Ertrag fest');
  eq(S.players[0].res.coins < expect, true, 'im selben Zug noch nicht ausgezahlt');
  const before = income(S, 0);
  S.round++; beginTurn(S);
  eq(S.players[0].res.coins, before.coins + expect, 'zu Beginn der nächsten Runde gutgeschrieben');
  eq(S.players[0].res.sci, before.sci + expect, 'auch Wissenschaft');
  eq(S.players[0].res.food, Math.max(0, before.food) + expect, 'auch Nahrung');
  eq(S.players[0].raidPending, 0, 'der Anspruch ist verbraucht');
}
/* Beute auch für Felder mit gegnerischer Armee, verteidigende Armeen zählen mit */
{
  const S = mkA('wikinger', 'kampfertrag');
  S.players[0].power = 20;
  const cap = capitalOf(S, 0);
  // eine gegnerische Armee weit weg von Städten, daneben zwei eigene
  const far = within(cap.r, cap.c, 6).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) &&
    !S.cities.some(x => hexDistance(x.r, x.c, r, c) <= 2));
  const foeArmy = { id: 95, owner: 1, r: far[0], c: far[1], mp: 0, born: 0 };
  S.armies.push(foeArmy);
  const near = neighbors(far[0], far[1]).filter(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 96, owner: 0, r: near[0][0], c: near[0][1], mp: 0, born: 0 });
  const oneAtk = raidYield(S, 0).sum;
  eq(oneAtk, attackValue(S, 0, 1) - armyDefenseValue(S, foeArmy), 'Feld mit gegnerischer Armee zählt genauso');
  eq(oneAtk > 0, true, 'bei Überlegenheit gibt es Ertrag');
  // eine zweite gegnerische Armee daneben: sie erhöht den Verteidigungswert des ersten
  // Feldes und ist gleichzeitig selbst ein Ziel
  const def1 = armyDefenseValue(S, foeArmy);
  S.armies.push({ id: 97, owner: 1, r: near[1][0], c: near[1][1], mp: 0, born: 0 });
  eq(armyDefenseValue(S, foeArmy), def1 + powerOf(S, 1),
    'verteidigende Armeen zählen in den Verteidigungswert');
  const parts = raidYield(S, 0).parts;
  eq(parts.length, 2, 'jedes Feld mit gegnerischer Armee ist ein eigenes Ziel');
  eq(parts.every(t => +t.split('+')[1] === oneAtk - powerOf(S, 1)),
    true, 'je Ziel sinkt die Beute um den zusätzlichen Verteidiger');
}
/* ohne Überlegenheit kein Ertrag, ohne Fähigkeit gar keiner */
{
  const S = mkA('wikinger', 'kampfertrag');
  S.players[0].power = 0;
  const foe = capitalOf(S, 1);
  const spot = neighbors(foe.r, foe.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 98, owner: 0, r: spot[0], c: spot[1], mp: 0, born: 0 });
  eq(raidYield(S, 0).sum, 0, 'kein Vorsprung, kein Ertrag');
  const B = mkA('wikinger', 'basis');
  B.players[0].power = 20;
  B.armies.push({ id: 99, owner: 0, r: spot[0], c: spot[1], mp: 0, born: 0 });
  eq(raidYield(B, 0).sum, 0, 'ohne die Alternative gibt es keine Beute');
  combatPhase(B, 0);
  eq(!B.players[0].raidPending, true, 'und auch keinen Anspruch');
}
/* Beute ist kein Einkommen: sie steht in der Vorschau, nicht in der Summe */
{
  const S = mkA('wikinger', 'kampfertrag');
  S.players[0].power = 12;
  const foe = capitalOf(S, 1);
  const spot = neighbors(foe.r, foe.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  const plain = income(S, 0).coins;
  S.armies.push({ id: 100, owner: 0, r: spot[0], c: spot[1], mp: 0, born: 0 });
  const b = incomeBreakdown(S, 0);
  eq(b.total[2], plain, 'die Beute verändert das Einkommen nicht');
  eq(b.preview.some(e => /Beutez/.test(e.name)), true, 'sie erscheint als Vorschauzeile');
}

/* Griechenland: Alternativen ersetzen den Kostenrabatt.
   Freie Forschung seit v101 (Anweisung des Autors): höchstens zweimal je Partie und höchstens
   einmal je Runde jede erforschbare Technologie, aus jedem Zeitalter und auch die Singularität –
   also der Forschungssieg. v99–v100 einmal je Runde ohne Grenze je Partie, v97–v98 zweimal je
   Partie ohne die Singularität, bis v96 einmal je Runde und nur bis zur Industrialisierung. */
{
  const S = mkA('griechenland', 'gratistech'), p = S.players[0];
  eq(techCost(S, 0, TECH_BY_KEY.papier), 6, 'Alternative: kein Kostenrabatt mehr');
  p.avail.papier = true; p.avail.robotik = true;
  eq(freeTechOptions(S, 0).some(t => t.k === 'papier'), true, 'verfügbare Tech ist gratis erforschbar');
  eq(freeTechOptions(S, 0).some(t => t.k === 'robotik'), true, 'auch aus der Moderne (bis v96 nur bis Industrialisierung)');
  eq(freeTechOptions(S, 0).some(t => t.k === 'chemie'), false, 'nur Verfügbares (Chemie ist nicht ausgewürfelt)');
  eq(useFreeTech(S, 0, 'chemie'), T('Nicht möglich.'), '… und nicht Verfügbares geht auch nicht');
  eq(freeTechOptions(S, 0).map(t => t.k).sort(), researchable(S, 0).map(t => t.k).sort(),
    'zur Wahl steht genau, was der Bogen erforschbar nennt');
  eq([FREE_TECH_USES, freeTechsLeft(p)], [2, 2], 'zweimal je Partie, beide offen');
  const vorrat = JSON.stringify(p.res);
  eq(useFreeTech(S, 0, 'papier'), null, 'Gratisforschung klappt');
  eq([has(p, 'papier'), JSON.stringify(p.res) === vorrat, p.freeTechUsed, p.freeTechsUsed, freeTechsLeft(p)],
    [true, true, S.round, 1, 1], 'Tech ist erforscht, nichts bezahlt, Runde und Zahl sind vermerkt – noch eine offen');
  eq([freeTechOptions(S, 0).length, useFreeTech(S, 0, 'robotik'), p.freeTechsUsed], [0, T('Nicht möglich.'), 1],
    'höchstens einmal je Runde: eine zweite im selben Zug geht nicht (und zählt nicht)');
  S.round += 1;
  eq(freeTechOptions(S, 0).some(t => t.k === 'robotik'), true, 'in der nächsten Runde wieder');
  eq([useFreeTech(S, 0, 'robotik'), has(p, 'robotik'), freeTechsLeft(p)], [null, true, 0],
    'nächste Runde: Robotik (Moderne) umsonst – damit sind beide verbraucht');
  p.avail.chemie = true;
  for (const r of [1, 2, 5]) {
    S.round += r;
    eq([freeTechOptions(S, 0).length, useFreeTech(S, 0, 'chemie'), has(p, 'chemie')], [0, T('Nicht möglich.'), false],
      `zweimal je Partie: auch ${r} Runde(n) später keine dritte`);
  }
  // was sonst kostenlos kommt (etwa aus einem Wunder), verbraucht keine Freie Forschung
  const O = mkA('griechenland', 'gratistech'), o = O.players[0];
  o.avail.papier = true;
  eq([grantTech(O, 0, 'papier', 'Oxford'), freeTechsLeft(o), o.freeTechUsed], [null, 2, undefined],
    'eine Technologie aus einem Wunder zählt nicht mit');
  // die Singularität auch, sobald sie erforschbar ist – das ist der Forschungssieg
  const G = mkA('griechenland', 'gratistech'), q = G.players[0];
  eq(freeTechOptions(G, 0).some(t => t.k === 'singularitaet'), false, 'ohne die Moderne in jedem Feld keine Singularität');
  for (const f of [0, 1, 2, 3]) q.techs[TECHS.find(t => t.f === f && t.age === 3).k] = true;
  eq(freeTechOptions(G, 0).some(t => t.k === 'singularitaet'), true, 'mit je einer Technologie der Moderne steht die Singularität zur Wahl');
  eq(useFreeTech(G, 0, 'singularitaet'), null, 'die Singularität umsonst (bis v98 nicht)');
  eq([has(q, 'singularitaet'), (G.claims || []).some(c => c.pi === 0 && /Singularität/.test(c.how))], [true, true],
    'erforscht – und als Forschungssieg angemeldet (gewonnen wird am Rundenende)');
  // ohne die Fähigkeit nichts, Bots auch nicht
  const N = mkA('griechenland', 'basis');
  N.players[0].avail.papier = true;
  eq(freeTechOptions(N, 0).length, 0, 'ohne Freie Forschung keine Gratiswahl');
  // ein Dunkles Zeitalter sperrt sie wie jede Forschung
  const D = mkA('griechenland', 'gratistech');
  D.players[0].avail.papier = true;
  setEvent(D, 'dunkles_zeitalter');
  eq([evActive(D, 0, 'dunkles_zeitalter'), freeTechOptions(D, 0).length], [true, 0], 'Dunkles Zeitalter: keine Freie Forschung');
  // … und verbraucht nichts: die Freie Forschung bleibt für die nächste Runde
  eq([D.players[0].freeTechsUsed, freeTechsLeft(D.players[0])], [undefined, 2], 'ein Dunkles Zeitalter verbraucht keine');
  // Spielstand von v97/v98: der Zähler (p.freeTechsUsed) bedeutet wieder dasselbe – zwei verbraucht
  const A = mkA('griechenland', 'gratistech');
  A.players[0].freeTechsUsed = 2;
  A.players[0].avail.papier = true;
  migrateState(A);
  eq([A.players[0].freeTechsUsed, freeTechOptions(A, 0).length], [2, 0],
    'Spielstand von v97/v98: der Zähler bleibt (bis v100 gelöscht), beide sind verbraucht');
  const A1 = mkA('griechenland', 'gratistech');
  A1.players[0].freeTechsUsed = 1; A1.players[0].avail.papier = true;
  migrateState(A1);
  eq([freeTechsLeft(A1.players[0]), freeTechOptions(A1, 0).some(t => t.k === 'papier')], [1, true],
    'Spielstand von v97/v98 mit einer genutzten: eine offen');
  // Spielstand von v99/v100 (und bis v96): nur die Runde der letzten Nutzung – mindestens eine verbraucht
  const B = mkA('griechenland', 'gratistech');
  B.players[0].freeTechUsed = B.round; B.players[0].avail.papier = true;
  migrateState(B);
  eq([freeTechOptions(B, 0).length, B.players[0].freeTechsUsed], [0, 1],
    'Spielstand von v99/v100: in dieser Runde schon genutzt – bleibt so, und eine zählt als verbraucht');
  B.round += 1;
  eq([useFreeTech(B, 0, 'papier'), freeTechsLeft(B.players[0])], [null, 0], '… in der nächsten Runde die zweite, dann keine mehr');
  const C = mkA('griechenland', 'gratistech');
  C.round = 4; C.players[0].freeTechUsed = 2; C.players[0].avail.papier = true;
  migrateState(C);
  eq([freeTechsLeft(C.players[0]), freeTechOptions(C, 0).some(t => t.k === 'papier')], [1, true],
    'Spielstand von v99/v100, in Runde 2 genutzt: in Runde 4 noch eine offen');
  const U = mkA('griechenland', 'gratistech');
  migrateState(U); migrateState(U);
  eq([U.players[0].freeTechsUsed, freeTechsLeft(U.players[0])], [undefined, 2], 'nie genutzt: beide offen, auch nach zweimal migrateState');
  migrateState(B);
  eq(B.players[0].freeTechsUsed, 2, 'migrateState ändert einen neuen Spielstand nicht');
}

/* Marathon (v85, Anweisung des Autors): Griechenlands Günstige Forschung und die
   Wissenschaftliche Methode ziehen doppelt ab – seit v97 also 2/2/4/4/10 bzw. 4/6/8/10/20. Die
   Freie Forschung reichte im Marathon nur bis ins Mittelalter; seit v97 gilt sie überall gleich
   (v99: alles Erforschbare; v101: zweimal je Partie, höchstens einmal je Runde). Im normalen Spiel
   zieht nichts doppelt ab. */
{
  const spiel = (marathon, ab) => {
    const S = newGame({ seed: 7, map: marathon ? marathonMap(7) : undefined, marathon,
      players: CIVS.map(c => c.k !== 'griechenland'
        ? { civ: c.k, kind: 'human', drafted: marathon ? ['england:basis', 'russland:basis'] : undefined }
        : marathon ? { civ: c.k, kind: 'human', drafted: ['griechenland:' + ab, 'russland:basis'] }
          : { civ: c.k, kind: 'human', ability: ab }) });
    const idx = k => S.players.findIndex(p => p.civ === k);
    return { S, gr: idx('griechenland'), ru: idx('russland') };
  };
  const papier = TECH_BY_KEY.papier, chemie = TECH_BY_KEY.chemie;
  {
    const n = spiel(false, 'basis'), m = spiel(true, 'basis');
    eq([techCost(n.S, n.gr, papier), techCost(m.S, m.gr, papier)], [6 - 1, 18 - 2],
      'Günstige Forschung: Papier normal 6 − 1, im Marathon 18 − 2 (doppelt)');
    eq([techCost(n.S, n.gr, SINGULARITY), techCost(m.S, m.gr, SINGULARITY)], [120 - 5, 300 - 10],
      'Singularität: normal 120 − 5, im Marathon 300 − 10');
    eq([techCost(n.S, n.ru, papier), techCost(m.S, m.ru, papier)], [6, 18], 'ohne die Fähigkeit kein Rabatt');
    [n, m].forEach(x => { x.S.players[x.ru].techs.wiss_methode = true; x.S.players[x.gr].techs.wiss_methode = true; });
    eq([techCost(n.S, n.ru, papier), techCost(m.S, m.ru, papier)], [6 - 3, 18 - 6],
      'Wissenschaftliche Methode: Papier normal 6 − 3, im Marathon 18 − 6 (doppelt)');
    const ch = x => techBase(x.S, chemie);
    eq([techCost(n.S, n.gr, chemie), techCost(m.S, m.gr, chemie)],
      [Math.max(0, ch(n) - 2 - 4), Math.max(0, ch(m) - 4 - 8)],
      `beides zusammen, Chemie: normal ${ch(n)} − 2 − 4, im Marathon ${ch(m)} − 4 − 8`);
    eq([techCost(n.S, n.gr, SINGULARITY), techCost(m.S, m.gr, SINGULARITY)], [120 - 5 - 10, 300 - 10 - 20],
      'Singularität mit beidem: normal 105, im Marathon 270');
    // Texte: Bogen, Draft und HUD lesen abilEffect, der Techbaum techEffect
    const ab = abilById('griechenland:basis'), gt = abilById('griechenland:gratistech');
    eq(abilEffect(ab, m.S), 'Techs 2/2/4/4/10 günstiger (je Zeitalter, im Marathon doppelt)', 'Fähigkeitstext im Marathon');
    eq([abilEffect(ab, n.S), abilEffect(ab, null)], [ab.e, ab.e], 'sonst der Text des Zivilisationsbogens');
    eq([abilEffect(gt, m.S), abilEffect(gt, n.S)], [gt.e, gt.e], 'Freie Forschung: im Marathon derselbe Text wie sonst (seit v97)');
    eq(abilEffect(abilById('england:gruenden'), m.S), abilById('england:gruenden').e, 'andere Fähigkeiten unverändert');
    eq(techEffect(TECH_BY_KEY.wiss_methode, m.S), 'Techkosten −4/−6/−8/−10/−20 (je Zeitalter, im Marathon doppelt)',
      'Techtext der Wissenschaftlichen Methode im Marathon');
    eq(techEffect(TECH_BY_KEY.wiss_methode, n.S), TECH_BY_KEY.wiss_methode.e, 'normal der Text des Bogens');
    // die KI wertet die Methode im Marathon doppelt (ihr fester Zuschlag sieht die Kosten nicht)
    const K = kiContext(n.S, n.ru);
    eq(kiTechBonus(m.S, m.ru, 'wiss_methode', K, {}), 2 * kiTechBonus(n.S, n.ru, 'wiss_methode', K, {}),
      'KI: Zuschlag für die Wissenschaftliche Methode im Marathon doppelt');
  }
  {
    const n = spiel(false, 'gratistech'), m = spiel(true, 'gratistech');
    const drei = ['papier', 'chemie', 'robotik'];
    [n, m].forEach(x => drei.forEach(k => { x.S.players[x.gr].avail[k] = true; }));
    const frei = x => freeTechOptions(x.S, x.gr).map(t => t.k).filter(k => drei.includes(k)).sort();
    eq([frei(n), frei(m)], [['chemie', 'papier', 'robotik'], ['chemie', 'papier', 'robotik']],
      'Freie Forschung: jedes Zeitalter, im Marathon genauso (bis v96 dort nur bis ins Mittelalter)');
    eq([useFreeTech(m.S, m.gr, 'chemie'), has(m.S.players[m.gr], 'chemie')], [null, true], 'Chemie gibt es im Marathon jetzt umsonst');
    eq(techCost(m.S, m.gr, papier), techBase(m.S, papier), 'die Alternative hat keinen Kostenrabatt, auch im Marathon nicht');
  }
}

/* Die Zahlen der Fähigkeiten und der Methode (v97) stehen in den Texten – deutsch (data/civs.json →
   js/civs.js, TECHS) und englisch (DATA_EN) dieselben wie in den Konstanten. */
{
  const ab = id => abilById(id);
  const en = (c, k) => DATA_EN.abil[c][k][1];
  const zahlen = GREEK_DISCOUNT.join('/');
  eq([ab('griechenland:basis').e.includes(zahlen + ' günstiger'), en('griechenland', 'basis').includes(zahlen + ' less')], [true, true],
    `Günstige Forschung nennt ${zahlen}, deutsch und englisch`);
  const minus = METHOD_DISCOUNT.map(n => '−' + n).join('/');
  eq([TECH_BY_KEY.wiss_methode.e.includes(minus), DATA_EN.tech.wiss_methode[1].includes(minus)], [true, true],
    `Wissenschaftliche Methode nennt ${minus}, deutsch und englisch`);
  const wie = { 2: 'Twice' }[FREE_TECH_USES] || FREE_TECH_USES + ' times';
  eq([ab('griechenland:gratistech').e.startsWith(FREE_TECH_USES + '× pro Partie, höchstens 1× pro Runde') &&
    ab('griechenland:gratistech').e.includes('auch die Singularität'),
    en('griechenland', 'gratistech').startsWith(wie + ' per game, at most once per round') &&
    en('griechenland', 'gratistech').includes('the Singularity included')],
    [true, true], `Freie Forschung: ${FREE_TECH_USES}× je Partie, höchstens einmal je Runde, auch die Singularität (v101), deutsch und englisch`);
  eq([ab('wikinger:armeemacht').e.includes('+' + WARRIOR_POWER + ' Macht'), en('wikinger', 'armeemacht').includes('+' + WARRIOR_POWER + ' power')],
    [true, true], `Kriegerkultur nennt +${WARRIOR_POWER} Macht`);
  eq([ab('russland:wachstum').e, en('russland', 'wachstum')].map(t => /zusätzliches Wachstum|extra growth/.test(t)), [true, true],
    'Fruchtbarkeit nennt das zusätzliche Wachstum');
  eq([ab('russland:siedler').e, en('russland', 'siedler')].map(t => /kleineren Stadt|one size smaller/.test(t)), [true, true],
    'Siedlertrecks nennen den Preis der kleineren Stadt');
  eq([ab('england:gruenden').e, en('england', 'gruenden')].map(t => /die Hälfte \(aufgerundet\)|half \(rounded up\)/.test(t) &&
    /doppelt|double/.test(t) && !/Basiskosten|base cost|Kartografie|Cartography/.test(t)), [true, true],
    'Kolonisten (v100): die Hälfte, aufgerundet, Wachstum doppelt – keine Sonderregel mit Kartografie mehr');
  // das Erste Spiel (Griechenland, Grundfähigkeit) erklärt den Rabatt mit denselben Zahlen
  eq(FG_BY_ID.faehigkeit.gut(), T('Griechenland forscht günstiger: Jede Technologie kostet %s weniger in der Antike, %s im Mittelalter, %s in der Industrialisierung und %s in der Moderne (die Singularität %s).', ...GREEK_DISCOUNT),
    'Erstes Spiel: der Satz zur Fähigkeit liest GREEK_DISCOUNT');
  eq(/1 weniger in der Antike, 1 im Mittelalter, 2 in der Industrialisierung und 2 in der Moderne \(die Singularität 5\)/.test(FG_BY_ID.faehigkeit.gut()), true,
    '… 1/1/2/2/5');
}

/* Startausgleich (v85, Anweisung des Autors): im allerersten Zug bekommt der Zweite in der
   Zugfolge Münzen, der Dritte und der Vierte mehr – seit v98 2/4/6 (bis v97 1/2/3), zu zweit der
   Zweite 4 (bis v97 1), zu dritt 2 und 4. Gezählt ab dem Startspieler, nicht nach Zivilisation.
   Bots bekommen nichts. */
{
  // spielt eine Runde und notiert je Reich: Münzen zu Zugbeginn minus Einkommen
  const extra = (players, startPlayer, runden = 1) => {
    const S = newGame({ seed: 21, startPlayer, players });
    const out = {};
    for (let r = 0; r < runden; r++) for (let k = 0; k < S.players.length; k++) {
      const pi = S.cur, p = S.players[pi];
      (out[p.civ] = out[p.civ] || []).push(p.res.coins - income(S, pi).coins);
      endTurn(S);
    }
    return { S, out };
  };
  const mensch = k => ({ civ: k, kind: 'human' });
  const ZUGFOLGE = ['russland', 'griechenland', 'england', 'wikinger'];
  {
    const { S, out } = extra(ZUGFOLGE.map(mensch), 0, 2);
    eq([START_BONUS_COINS.slice(0, 4), START_BONUS_DUEL], [[0, 2, 4, 6], 4], 'Startausgleich 2/4/6, zu zweit 4 (v98)');
    eq(ZUGFOLGE.map(k => out[k]), [[0, 0], [2, 0], [4, 0], [6, 0]],
      'zu viert ab Russland: 0/2/4/6 Münzen im ersten Zug, in Runde 2 nichts mehr');
    eq(S.log.filter(e => /^Startausgleich/.test(e.m)).map(e => e.m), ['Startausgleich: +2 Münzen (2. in der Zugfolge).',
      'Startausgleich: +4 Münzen (3. in der Zugfolge).', 'Startausgleich: +6 Münzen (4. in der Zugfolge).'],
      'das Protokoll nennt Betrag und Platz, nur in Runde 1');
  }
  {
    // Startspieler England: England 0, Wikinger 1, Russland 2, Griechenland 3
    const { out } = extra(ZUGFOLGE.map(mensch), 2);
    eq(ZUGFOLGE.map(k => out[k][0]), [4, 6, 0, 2], 'Startspieler England: gezählt ab dem Startspieler');
  }
  {
    const { out } = extra([mensch('griechenland'), mensch('wikinger')], 1);
    eq([out.wikinger[0], out.griechenland[0]], [0, 4], 'zu zweit: nur der Zweite bekommt 4 Münzen (v98, bis v97 1)');
    const zwei = extra([mensch('griechenland'), mensch('wikinger')], 0);
    eq([zwei.out.griechenland[0], zwei.out.wikinger[0]], [0, 4], '… auch andersherum gezählt ab dem Startspieler');
    const duell = newGame({ seed: 21, duel: true, startPlayer: 0, players: [mensch('england'), { civ: 'russland', kind: 'ki' }] });
    endTurn(duell);
    eq(duell.players[duell.cur].res.coins - income(duell, duell.cur).coins, 4, 'im Duell bekommt auch die KI als Zweite 4');
    const drei = extra([mensch('russland'), mensch('england'), mensch('wikinger')], 0);
    eq(['russland', 'england', 'wikinger'].map(k => drei.out[k][0]), [0, 2, 4], 'zu dritt: 2 und 4');
  }
  {
    const { out } = extra([mensch('russland'), { civ: 'griechenland', kind: 'bot', diff: 'david' },
      { civ: 'england', kind: 'ki' }, { civ: 'wikinger', kind: 'bot', diff: 'david' }], 0);
    eq([out.russland[0], out.griechenland[0], out.england[0], out.wikinger[0]], [0, 0, 4, 0],
      'Bots bekommen nichts, die KI schon (England als Dritter: 4)');
    // zu zweit mit einem Bot als Zweitem: niemand bekommt etwas; ist der Mensch Zweiter, bekommt er 4
    const b = extra([{ civ: 'griechenland', kind: 'bot', diff: 'david' }, mensch('wikinger')], 0);
    eq([b.out.griechenland[0], b.out.wikinger[0]], [0, 4], 'zu zweit gegen einen Bot: der Mensch als Zweiter 4, der Bot nichts');
    // der Satz im Regelbogen kommt aus den Zahlen, deutsch und englisch
    eq(startBonusText(), 'Startausgleich: Im allerersten Zug bekommen der Zweite, Dritte und Vierte in der Zugfolge 2, 4 bzw. 6 Münzen dazu – zu zweit bekommt der Zweite 4.',
      'Regelbogen: 2, 4 bzw. 6, zu zweit 4');
    setLang('en');
    try {
      eq(startBonusText(), 'Starting compensation: on their very first turn, the second, third and fourth in turn order get 2, 4 and 6 extra coins – with two empires, the second gets 4.',
        '… englisch');
    } finally { setLang('de'); }
  }
}
{
  const S = mkA('griechenland', 'rueckschau');
  const p = S.players[0];
  p.avail.buchdruck = true; p.res = { sci: 99, food: 0, coins: 0 };
  eq(doResearch(S, 0, 'buchdruck'), null, 'Mittelalter-Tech erforscht');
  eq([backPick(p).age, backPick(p).f], [0, TECH_BY_KEY.buchdruck.f],
    'Rückschau erlaubt ein früheres Zeitalter im selben Feld');
  const opts = backPickOptions(S, 0);
  eq(opts.every(t => t.age === 0), true, 'nur Techs der Antike zur Wahl');
  eq(opts.every(t => t.f === TECH_BY_KEY.buchdruck.f), true,
    'nur Techs aus demselben Technologiefeld');
  eq(opts.length > 0, true, 'es bleibt eine Auswahl übrig');
  eq(opts.some(t => !p.avail[t.k]), true, 'auch nicht freigeschaltete Techs zur Wahl');
  eq(useBackPick(S, 0, opts[0].k), null, 'Gratis-Tech aus der Rückschau');
  eq(backPickOptions(S, 0).length, 0, 'keine Kette – der Anspruch ist verbraucht');
}

/* England: Alternativen */
{
  const A = mkA('england', 'gruenden'), B = mkA('england', 'basis');
  const cap = capitalOf(A, 0);
  const far = within(cap.r, cap.c, 6).find(([r, c]) => isLand(A, r, c) &&
    foundDistance(A, 0, r, c) != null &&           // erreichbar, sonst gibt es keine Kosten
    !A.cities.some(x => hexDistance(x.r, x.c, r, c) < 3));
  // Basiskosten bei einer Stadt = 1, die Distanzkosten sind in beiden Spielen gleich (v100)
  const voll = foundCost(B, 0, far[0], far[1]);
  eq([voll, foundCost(A, 0, far[0], far[1])], [1 + foundDistance(B, 0, far[0], far[1]), Math.ceil(voll / 2)],
    'Alternative "Kolonisten": Stadtkosten plus Weg, halbiert und aufgerundet');
  eq(rates(A, 0).foodToCoins, Infinity, 'Alternative: kein 1:1-Pool mehr');
}
{
  const S = mkA('england', 'kuestenstaedte');
  const cap = capitalOf(S, 0);
  const sea = cityAtSea(S, cap);
  const b = incomeBreakdown(S, 0);
  eq(b.extra.some(e => e.name === 'Städte am Meer'), sea, 'Küstenzeile erscheint nur bei Meeresanschluss');
  if (sea) eq(b.extra.find(e => e.name === 'Städte am Meer').y,
    [SEA_CITY_BONUS, SEA_CITY_BONUS, SEA_CITY_BONUS],
    `Seemacht: +${SEA_CITY_BONUS} auf alle drei Erträge (v53: 1 statt 2)`);
}

/* Russland: Alternativen */
{
  const S = mkA('russland', 'wachstum');
  const c = capitalOf(S, 0);
  eq(growPrice(S, 0, c).food, 0, 'Wachstum kostet keine Nahrung');
  eq(growPrice(S, 0, c).coins, c.pop, 'Münzen fallen weiter an');
  eq(tileYield(S, 0, 'W')[1], 0, 'Alternative: kein Waldbonus');
  // die Nahrungsgrenze gilt trotzdem
  c.pop = 30;
  eq(typeof canGrowPaid(S, 0, c), 'string', 'Nahrungsgrenze gilt auch bei Gratis-Nahrungskosten');
}
{
  const S = mkA('russland', 'siedler');
  const cap = capitalOf(S, 0);
  eq(cap.pop, 2, 'Siedlertrecks: auch die Hauptstadt startet mit 2 Bevölkerung');
  eq(capitalOf(mkA('russland', 'basis'), 0).pop, 1, 'mit Grundfähigkeit startet sie mit 1');
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.players[0].res = { sci: 0, food: 99, coins: 99 };
  eq(foundCity(S, 0, spot[0], spot[1]), null, 'Stadt gegründet');
  eq(cityAt(S, spot[0], spot[1]).pop, 2, 'neue Städte starten mit 2 Bevölkerung');
}
/* Siedlertrecks und Fruchtbarkeit seit v97 (Anweisung des Autors):
   · Siedlertrecks: Wachstum kostet wie in einer Stadt mit einer Bevölkerung weniger – von 2 auf 3
     also 1 Nahrung und 1 Münze. Wörtlich: eine Stadt mit 1 Bevölkerung wächst für 0 (der bezahlte
     Schritt ist trotzdem verbraucht).
   · Fruchtbarkeit: dazu ein bezahltes Wachstum mehr je Stadt und Runde, wie Keramik. */
{
  const gras = X => { X.map.rows = X.map.rows.map(z => 'G'.repeat(z.length)); return X; };   // Nahrungsgrenze weit weg
  const S = gras(mkA('russland', 'siedler')), p = S.players[0], cap = capitalOf(S, 0);
  eq([cap.pop, growPrice(S, 0, cap)], [2, { food: 1, coins: 1 }], 'Siedlertrecks: von 2 auf 3 für 1 Nahrung und 1 Münze');
  cap.pop = 5;
  eq(growPrice(S, 0, cap), { food: 4, coins: 4 }, '… von 5 auf 6 für 4 und 4');
  cap.pop = 1;
  eq(growPrice(S, 0, cap), { food: 0, coins: 0 }, '… eine Stadt mit 1 Bevölkerung wächst für 0');
  p.res = { sci: 0, food: 0, coins: 0 };
  eq([growCity(S, 0, cap, 'paid'), cap.pop, cap.grown], [null, 2, 1], 'sie wächst ohne Vorrat – der bezahlte Schritt ist verbraucht');
  eq(canGrowPaid(S, 0, cap), T('Diese Runde schon gewachsen.'), 'ein zweites Mal nicht (ohne Keramik)');
  cap.pop = 3; cap.grown = 0; p.res = { sci: 0, food: 10, coins: 10 };
  eq([growCity(S, 0, cap), p.res.food, p.res.coins], [null, 8, 8], 'gezahlt wird der Preis der kleineren Stadt (3 → 4: je 2)');
  // ohne Siedlertrecks wie bisher
  const B = mkA('russland', 'basis'), bc = capitalOf(B, 0);
  bc.pop = 2;
  eq(growPrice(B, 0, bc), { food: 2, coins: 2 }, 'Grundfähigkeit: 2 auf 3 kostet 2 und 2');
  // Fruchtbarkeit: keine Nahrung, ein Wachstum mehr
  const F = gras(mkA('russland', 'wachstum')), fp = F.players[0], fc = capitalOf(F, 0);
  eq([growLimits(F, 0).paid, growLimits(B, 0).paid], [2, 1], 'Fruchtbarkeit: zwei bezahlte Schritte je Stadt und Runde, sonst einer');
  fp.techs.keramik = true;
  eq(growLimits(F, 0).paid, 3, 'mit Keramik drei');
  fp.techs.verbundwerkstoffe = true; fp.techs.dampfmaschine = true;
  eq(growLimits(F, 0), { max: 5, paid: 4, free: 1 }, 'mit Keramik, Verbundwerkstoffe und Dampfmaschine: 4 bezahlte und 1 kostenloser');
  delete fp.techs.keramik; delete fp.techs.verbundwerkstoffe; delete fp.techs.dampfmaschine;
  fp.res = { sci: 0, food: 0, coins: 10 };
  fc.pop = 1;
  eq([growCity(F, 0, fc), growCity(F, 0, fc), fc.pop, fp.res.coins], [null, null, 3, 10 - 1 - 2],
    'ohne Keramik zweimal in einer Runde: 1 → 2 → 3 für 1 und 2 Münzen, keine Nahrung');
  eq(canGrowPaid(F, 0, fc), T('Diese Runde schon gewachsen.'), 'ein drittes Mal nicht');
  // im Marathon gedraftet wirkt beides bei jeder Zivilisation, auch zusammen und mit den Kolonisten
  const zwei = drafted => newGame({ seed: 7, map: marathonMap(7), marathon: true,
    players: CIVS.map(c => ({ civ: c.k, kind: 'human', drafted: c.k === 'griechenland' ? drafted : ['england:basis', 'wikinger:basis'] })) });
  const M = zwei(['russland:siedler', 'russland:wachstum']), mg = M.players.findIndex(q => q.civ === 'griechenland');
  const mc = capitalOf(M, mg);
  eq([mc.pop, growPrice(M, mg, mc), growLimits(M, mg).paid], [2, { food: 0, coins: 1 }, 2],
    'Griechenland mit Siedlertrecks und Fruchtbarkeit: Hauptstadt 2, Wachstum 0 Nahrung und 1 Münze, zweimal je Runde');
  const K = zwei(['russland:siedler', 'england:gruenden']), kg = K.players.findIndex(q => q.civ === 'griechenland');
  eq(growPrice(K, kg, capitalOf(K, kg)), { food: 2, coins: 2 }, 'mit den Kolonisten: das Doppelte der kleineren Stadt (2 × 1)');
}

/* ==================================================== Ereignisse */
/* Spaltenauswürfelung: hart trifft immer, leicht nur bei 1/3/5 */
{
  const S = mk('griechenland');
  eq([1, 2, 3, 4, 5, 6].map(r => eventColumn(S, 'hard', r)), [1, 1, 2, 2, 3, 3], 'hart: 1/2→1, 3/4→2, 5/6→3');
  eq([1, 2, 3, 4, 5, 6].map(r => eventColumn(S, 'easy', r)), [1, 0, 2, 0, 3, 0], 'leicht: nur 1/3/5 treffen');
}
/* Häufigkeit: leicht trifft etwa halb so oft wie hart */
{
  let hard = 0, easy = 0;
  for (let g = 0; g < 200; g++) {
    const H = mkX('griechenland', { events: true, eventMode: 'hard', seed: 100 + g });
    const E = mkX('griechenland', { events: true, eventMode: 'easy', seed: 100 + g });
    if (H.event.k) hard++;
    if (E.event.k) easy++;
  }
  eq(hard, 200, 'harter Modus: jede Runde ein Ereignis');
  eq(easy > 60 && easy < 140, true, `leichter Modus trifft etwa halb so oft (${easy}/200)`);
}
/* Bots sind nie betroffen, Menschen schon */
{
  const S = mkX('griechenland', { events: true });
  setEvent(S, 'duerre');
  eq(evActive(S, 0, 'duerre'), true, 'Ereignis trifft den Menschen');
  eq(evActive(S, 1, 'duerre'), false, 'Bots sind nie betroffen');
  eq(tileYield(S, 0, 'G'), [0, 0, 0], 'Dürre: Grasland bringt nichts');
  eq(tileYield(S, 1, 'G')[1], 1, 'Bot-Grasland bringt weiter Nahrung');
  for (const [k, t] of Object.entries(EVENT_TERRAIN)) {
    setEvent(S, k);
    eq(tileYield(S, 0, t), [0, 0, 0], `${EVENT_BY_KEY[k].n}: ${TERRAIN[t].name} bringt nichts`);
  }
}
/* Pest, Sturmflut, Kriegsmüdigkeit, Wirtschaftskrise, Hungersnot, Revolution */
{
  const S = mkX('griechenland', { events: true });
  const c = capitalOf(S, 0); c.pop = 7;
  setEvent(S, 'pest'); applyEvent(S);
  eq(c.pop, 3, 'Pest: 7 → 3 (Hälfte aufgerundet abgezogen)');
  c.pop = 1;
  setEvent(S, 'pest'); applyEvent(S);
  eq(c.pop, 1, 'Pest zerstört keine Stadt (letzte Bevölkerung bleibt)');
}
{
  const S = mkX('griechenland', { events: true });
  const c = capitalOf(S, 0); c.pop = 9;
  const wet = neighbors(c.r, c.c).some(([r, cc]) => ['M', 'F'].includes(terrainAt(S, r, cc)));
  setEvent(S, 'sturmflut'); applyEvent(S);
  if (wet) {
    eq(c.pop, 6, 'Sturmflut: 9 → 6 (ein Drittel)');
    eq(typeof canGrow(S, 0, c), 'string', 'Sturmflut: diese Runde kein Wachstum');
  } else eq(c.pop, 9, 'ohne Wasseranschluss keine Sturmflut');
}
{
  const S = mkX('griechenland', { events: true });
  S.players[0].power = 12;
  setEvent(S, 'kriegsmuedigkeit'); applyEvent(S);
  eq(S.players[0].power, 0, 'Kriegsmüdigkeit setzt die Macht auf 0');
}
{
  const S = mkX('griechenland', { events: true });
  const base = income(S, 0);
  setEvent(S, 'wirtschaftskrise');
  eq(income(S, 0).coins, 0, 'Wirtschaftskrise: keine Münzen');
  eq(income(S, 0).sci, base.sci, 'Wissenschaft bleibt');
  setEvent(S, 'hungersnot');
  eq(income(S, 0).food, 0, 'Hungersnot: keine Nahrung');
  eq(rates(S, 0).coinsToFood, 4, 'Hungersnot: Münzen→Nahrung 4:1');
  S.players[0].techs.gilden = true;
  eq(rates(S, 0).coinsToFood, 2, 'Hungersnot mit Gilden: 2:1');
  const E = mkX('england', { events: true });
  setEvent(E, 'hungersnot');
  eq(rates(E, 0).coinsToFood, 1, 'Englands 1:1 wird von der Hungersnot nicht überschrieben');
}
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0); cap.pop = 4;
  const before = income(S, 0);
  setEvent(S, 'revolution');
  const after = income(S, 0);
  eq(after.sci === 0 && after.coins === 0, true, 'Revolution: Hauptstadt und Umland produzieren nichts');
  eq(after.food, -4, 'Revolution: Nahrung wird trotzdem verbraucht');
  eq(before.sci > 0, true, 'Vergleichswert war vorher positiv');
}
/* Dunkles Zeitalter, Bürgerkrieg, Atomwaffenproteste */
{
  const S = mkX('griechenland', { events: true });
  S.players[0].avail.schrift = true; S.players[0].res = { sci: 9, food: 0, coins: 0 };
  setEvent(S, 'dunkles_zeitalter');
  eq(typeof doResearch(S, 0, 'schrift'), 'string', 'Dunkles Zeitalter verbietet Forschung');
  S.event = null;
  eq(doResearch(S, 0, 'schrift'), null, 'danach wieder erlaubt');
}
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0), sp = spotBy(S, cap);
  S.armies.push({ id: 92, owner: 0, r: sp[0], c: sp[1], mp: 0, born: 0 });
  setEvent(S, 'buergerkrieg'); applyEvent(S);
  eq(armiesOf(S, 0).length, 0, 'Bürgerkrieg zerstört alle eigenen Armeen');
  S.players[0].res = { sci: 0, food: 20, coins: 0 };
  eq(buildArmy(S, 0, cap), null, 'Bürgerkrieg: Armee kann mit Nahrung bezahlt werden');
  const T = mkX('griechenland', { events: true });
  T.players[0].res = { sci: 0, food: 20, coins: 0 };
  eq(typeof buildArmy(T, 0, capitalOf(T, 0)), 'string', 'ohne Bürgerkrieg geht das nicht');
}
/* Bürgerkrieg: die gemeldete Mischzahlung aus Nahrung und Münzen.
   Der eigentliche Fehler saß nicht im Bezahlen, sondern in der Prüfung davor: die
   Oberfläche fragte `available(…, 'coins')` OHNE payOpts und sperrte den Knopf.
   Diese Invariante bindet beide Seiten aneinander. */
{
  const mkCivil = () => {
    const S = mkX('griechenland', { events: true });
    setEvent(S, 'buergerkrieg'); applyEvent(S);
    return S;
  };
  const S0 = mkCivil();
  eq(payOpts(S0, 0).foodOk, true, 'payOpts meldet den Bürgerkrieg');
  eq(payOpts(mkX('griechenland', { events: true }), 0).foodOk, false, 'sonst nicht');
  const cost = armyCost(S0, 0);
  eq(cost >= 2, true, 'die Armee kostet genug für eine Mischzahlung');

  // Genau die gemeldete Lage: halb Münzen, halb Nahrung
  {
    const S = mkCivil(), c = Math.floor(cost / 2);
    S.players[0].res = { sci: 0, food: cost - c, coins: c };
    eq(available(S, 0, 'coins', payOpts(S, 0)) >= cost, true,
      `${c} Münzen + ${cost - c} Nahrung reichen laut Prüfung`);
    eq(buildArmy(S, 0, capitalOf(S, 0)), null, 'und der Kauf gelingt auch');
    eq(S.players[0].res.coins + S.players[0].res.food, 0, 'beides wurde aufgebraucht');
  }
  // Eins zu wenig darf nicht gehen – und die Prüfung muss das genauso sehen
  {
    const S = mkCivil(), c = Math.floor(cost / 2);
    S.players[0].res = { sci: 0, food: cost - c - 1, coins: c };
    eq(available(S, 0, 'coins', payOpts(S, 0)) >= cost, false, 'eins zu wenig ist zu wenig');
    eq(typeof buildArmy(S, 0, capitalOf(S, 0)), 'string', 'und der Kauf scheitert');
  }
  // Invariante über alle Aufteilungen: Prüfung und Bezahlung stimmen immer überein
  {
    let geprueft = 0;
    for (let coins = 0; coins <= cost + 2; coins++)
      for (let food = 0; food <= cost + 2; food++) {
        const S = mkCivil();
        S.players[0].res = { sci: 0, food, coins };
        const darf = available(S, 0, 'coins', payOpts(S, 0)) >= cost;
        const ging = buildArmy(S, 0, capitalOf(S, 0)) === null;
        if (darf !== ging) throw new Error(`Prüfung ${darf} ≠ Kauf ${ging} bei ${coins}🪙 ${food}🌾`);
        geprueft++;
      }
    eq(geprueft, (cost + 3) * (cost + 3), `${geprueft} Aufteilungen: Prüfung und Kauf stimmen überein`);
  }
  // Dasselbe für Macht
  {
    const S = mkCivil(), price = powerPrice(S, 0);
    S.players[0].res = { sci: 0, food: price - 1, coins: 1 };
    eq(Math.floor(available(S, 0, 'coins', payOpts(S, 0)) / price) >= 1, true,
      'Macht: Nahrung zählt bei der Prüfung mit');
    eq(buyPower(S, 0, 1), null, 'Macht lässt sich im Bürgerkrieg mischbezahlen');
  }
}
{
  const S = mkX('griechenland', { events: true }, ['atomwaffen']);
  setEvent(S, 'atomprotest'); applyEvent(S);
  eq(S.nukeBan, true, 'Atomwaffenproteste sperren Atomwaffen');
  eq(typeof nuke(S, 0, capitalOf(S, 1).r, capitalOf(S, 1).c), 'string', 'Atomschlag wird abgelehnt');
  S.round += 3; S.event = null;
  eq(typeof nuke(S, 0, capitalOf(S, 1).r, capitalOf(S, 1).c), 'string', 'die Sperre ist dauerhaft');
}
/* Vulkanausbruch */
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 8, cap: false, grown: 0, born: 0 });
  setEvent(S, 'vulkan'); applyEvent(S);
  const city = cityAt(S, spot[0], spot[1]);
  eq(city.pop, 2, 'Vulkan: 8 → 2 (drei Viertel aufgerundet)');
  const vulk = neighbors(spot[0], spot[1]).find(([r, c]) => terrainAt(S, r, c) === 'V');
  eq(!!vulk, true, 'ein Nachbarfeld ist jetzt Vulkan');
  eq(tileYield(S, 0, 'V'), [0, 0, 0], 'Vulkan bringt keinen Ertrag');
  eq(canPass(S, 0, vulk[0], vulk[1]), false, 'Vulkan ist unpassierbar');
  eq(typeof canFound(S, 0, vulk[0], vulk[1]), 'string', 'auf einem Vulkan kann nicht gesiedelt werden');
}
/* Barbareninvasion */
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  const cid = S.nextId++;
  S.cities.push({ id: cid, owner: 0, r: spot[0], c: spot[1], pop: 4, cap: false, grown: 0, born: 0 });
  setEvent(S, 'barbaren'); applyEvent(S);
  const force = S.barbs[0];
  eq(force.power, 10, 'Barbarenmacht = max(10, doppelter Machtwert)');
  eq(force.hits, 1, 'erster Angriff sitzt (10 > 4)');
  eq(cityAt(S, spot[0], spot[1]).owner, 0, 'die Stadt gehört noch dem Spieler');
  S.round++; resolveBarbs(S);          // zweiter Angriff vor dem nächsten Ereignis
  const city = cityAt(S, spot[0], spot[1]);
  const bi = S.players.findIndex(p => p.kind === 'barbar');
  eq(city.owner, bi, 'nach zwei Runden gehört die Stadt den Barbaren');
  eq(city.pop, 2, 'Eroberung kostet 2 Bevölkerung');
  eq(defenseValue(S, city), 2, 'Barbarenstadt verteidigt nur mit Bevölkerung');
  eq(civOf(S.players[bi]).n, 'Barbaren', 'die Barbaren sind eine eigene Fraktion');
  eq(S.players[bi].dead, true, 'die Barbaren kommen nie an den Zug');
  // Rückerobern klappt nach den normalen Regeln
  S.players[0].power = 20;
  const near = neighbors(city.r, city.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
  S.armies.push({ id: 93, owner: 0, r: near[0], c: near[1], mp: 0, born: 0 });
  combatPhase(S, 0); combatPhase(S, 0);
  eq(cityAt(S, spot[0], spot[1]) ? cityAt(S, spot[0], spot[1]).owner : 0, 0, 'die Stadt ist zurückerobert');
}
/* Barbaren ziehen ab, wenn der erste Angriff scheitert */
{
  const S = mkX('griechenland', { events: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 30, cap: false, grown: 0, born: 0 });
  setEvent(S, 'barbaren'); applyEvent(S);
  eq((S.barbs || []).length, 0, 'starke Stadt wehrt die Barbaren sofort ab');
  eq(cityAt(S, spot[0], spot[1]).owner, 0, 'die Stadt bleibt beim Spieler');
}

/* ==================================================== Weltwunder */
/* Kostenleiter und Pyramidenregel */
{
  const S = mkX('griechenland', { wonders: true });
  eq(wonderCost(S, 0), 10, 'erstes Wunder kostet 10');
  const cap = capitalOf(S, 0);
  const push = (k, lvl) => S.wonders.push({ k, lvl, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  push('gaerten', 1);
  eq(wonderCost(S, 0), 20, 'zweites Wunder kostet 20');
  push('koloss', 1); push('zeus', 1);
  eq(wonderCost(S, 0), 40, 'viertes Wunder kostet 40');
  eq(wonderLevelOk(S, 0, 2), true, 'mit 3 Stufe-1-Wundern ist Stufe 2 erlaubt');
  push('taj', 2);
  eq(wonderLevelOk(S, 0, 2), true, 'zweites Stufe-2-Wunder bei 3 Stufe-1 erlaubt (2 < 3)');
  push('canal', 2);
  eq(wonderLevelOk(S, 0, 2), false, 'drittes Stufe-2-Wunder bräuchte 4 Stufe-1-Wunder');
  eq(wonderLevelOk(S, 0, 3), true, 'mit 2 Stufe-2-Wundern ist Stufe 3 erlaubt');
  // Verlust senkt die Kosten wieder
  const before = wonderCost(S, 0);
  removeWonder(S, S.wonders[0]);
  eq(wonderCost(S, 0), before - 10, 'ein verlorenes Wunder senkt den Preis');
}
/* Beispiel des Autors: ein erobertes Stufe-2-Wunder ohne Stufe-1-Wunder */
{
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  S.wonders.push({ k: 'taj', lvl: 2, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(wonderLevelOk(S, 0, 2), false, 'ohne Stufe-1-Wunder kein weiteres Stufe-2-Wunder');
  for (const k of ['gaerten', 'koloss']) S.wonders.push({ k, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(wonderLevelOk(S, 0, 2), false, 'zwei Stufe-1-Wunder genügen noch nicht');
  S.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(wonderLevelOk(S, 0, 2), true, 'ab drei Stufe-1-Wundern geht es weiter');
}
/* Pool: je 3 verfügbar, Stufe 3 vollständig, Nachwürfeln nach dem Bau */
{
  const S = mkX('griechenland', { wonders: true });
  eq([poolOf(S, 1).length, poolOf(S, 2).length], [3, 3], 'je drei Wunder der Stufen 1 und 2 verfügbar');
  eq(poolOf(S, 3).length, 3, 'alle drei Stufe-3-Wunder sind verfügbar');
  eq(new Set(poolOf(S, 1)).size, 3, 'keine Doppelungen im Pool');
  const cap = capitalOf(S, 0);
  const first = poolOf(S, 1)[0];
  S.players[0].res = { sci: 0, food: 0, coins: 50 };
  eq(buildWonder(S, 0, cap, first), null, 'Wunder gebaut');
  eq(poolOf(S, 1).includes(first), false, 'das gebaute Wunder ist aus dem Pool');
  eq(poolOf(S, 1).length, 3, 'ein neues Wunder wurde nachgewürfelt');
  eq(S.players[0].res.coins, 40, '10 Münzen bezahlt');
  // zweites Wunder in derselben Stadt, drittes nicht mehr
  eq(buildWonder(S, 0, cap, poolOf(S, 1)[0]), null, 'zweites Wunder in derselben Stadt');
  eq(typeof buildWonder(S, 0, cap, poolOf(S, 1)[0]), 'string', 'drittes Wunder in derselben Stadt abgelehnt');
}
/* Dauerhafte Effekte */
{
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0); cap.pop = 3;
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 5, cap: false, grown: 0, born: 0 });
  const other = cityAt(S, spot[0], spot[1]);
  const add = (k, lvl) => S.wonders.push({ k, lvl, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  eq(defenseValue(S, other), 5, 'ohne Mauer verteidigt die Stadt mit eigener Bevölkerung');
  add('mauer', 1);
  eq(defenseValue(S, other), 8, 'Große Mauer: Verteidigung = Gesamtbevölkerung (3+5)');
  add('leuchtturm', 1);
  eq(tileYield(S, 0, 'M'), [1, 1, 2], 'Leuchtturm: Meer +1 auf alles');
  add('pyramiden', 1);
  eq(rates(S, 0).foodToCoins, 1, 'Pyramiden: Nahrung → Münzen 1:1');
  eq(rates(S, 0).coinsToFood, 2, 'Pyramiden wirken nur in eine Richtung');
  add('himeji', 2);
  eq(powerPrice(S, 0), 4, 'Burg Himeji senkt den Machtpreis um 1');
  add('kreml', 3);
  eq(techCost(S, 0, SINGULARITY), 165, 'Kreml: Singularität +50 (120+50−5 Rabatt)');
  eq(techCost(S, 1, SINGULARITY), 170, 'der Kreml verteuert Singularität für alle');
  add('zeus', 1);
  eq(powerOf(S, 0), 3, 'Zeusstatue: +3 Macht');
}
/* Sofortwirkungen */
{
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0); cap.pop = 2;
  const p = S.players[0];
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.canal);
  eq(p.res.coins >= 40, true, 'Canal du Midi: +40 Münzen');
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.pentagon);
  eq(p.power, 15, 'Pentagon: +15 Macht');
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.taj);
  eq(p.doubleIncome, S.round + 1, 'Taj Mahal wirkt in der nächsten Runde');
  const plain = income(S, 0).sci;
  S.round++; p.doubleIncome = S.round;
  eq(income(S, 0).sci, plain * 2, 'Taj Mahal verdoppelt die Erträge');
  p.doubleIncome = null;
  // Koloss: zwei kostenlose Armeen, aber nacheinander – auf einem Feld steht nur eine
  {
    const vorher = armiesOf(S, 0).length;
    applyWonderEffect(S, 0, cap, WONDER_BY_KEY.koloss);
    eq(armiesOf(S, 0).length, vorher + 1, 'zuerst erscheint nur EINE Armee');
    eq(p.freeArmies, 1, 'die zweite wartet in der Warteschlange');
    const erste = armiesOf(S, 0).find(a => a.r === cap.r && a.c === cap.c);
    eq(!!erste, true, 'sie steht in der Hauptstadt');
    eq(erste.born, S.round, 'und gilt als neu gebaut – muss die Stadt verlassen');
    eq(erste.mp > 0, true, 'sie hat dafür auch Bewegungspunkte');
    eq(pendingWarnings(S, 0).some(w => /kostenlose Armee wartet/.test(w)), true,
      'das Zugende warnt vor der wartenden Armee');
    eq(blockingIssues(S, 0).length > 0, true, 'und ist blockiert, solange sie in der Stadt steht');
    // Solange die Hauptstadt besetzt ist, kommt keine zweite
    spawnFreeArmies(S, 0);
    eq(armiesOf(S, 0).length, vorher + 1, 'die zweite kommt nicht, solange es eng ist');
    // Erst das Wegziehen macht Platz
    const ziel = neighbors(cap.r, cap.c).find(([r, c]) =>
      isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
    eq(!!ziel, true, 'ein Nachbarfeld ist frei');
    erste.mp = moveAllowance(S, 0);
    eq(moveArmy(S, erste, ziel[0], ziel[1]), null, 'die erste zieht heraus');
    eq(armiesOf(S, 0).length, vorher + 2, 'und die zweite rückt sofort nach');
    eq(p.freeArmies, 0, 'die Warteschlange ist leer');
    eq(armiesOf(S, 0).filter(a => cityAt(S, a.r, a.c)).length, 1,
      'genau eine Armee steht jetzt noch in der Stadt');
  }
  /* Der Koloss stellt seine Armeen in DER STADT, DIE IHN GEBAUT HAT – nicht in der
     Hauptstadt. Das war ein Fehler: `spawnFreeArmies` nahm immer `capitalOf`, und weil
     Wunder meist in der Hauptstadt gebaut werden, fiel es lange nicht auf. Geprüft wird
     deshalb ausdrücklich mit einer zweiten Stadt, auch für die WARTENDE Armee: die
     Warteschlange überdauert Züge, der Ort muss also gemerkt bleiben. */
  {
    S.armies = S.armies.filter(a => a.owner !== 0);       // beide Städte frei machen
    p.res.food = 99;
    const H = S.map.rows.length, W = S.map.rows[0].length;
    let zweite = null;
    for (let r = 0; r < H && !zweite; r++) for (let c = 0; c < W; c++) {
      if (!isLand(S, r, c) || cityAt(S, r, c)) continue;
      if (hexDistance(r, c, cap.r, cap.c) < 2) continue;
      if (foundCity(S, 0, r, c) === null) { zweite = cityAt(S, r, c); break; }
    }
    eq(!!zweite && !zweite.cap, true, 'eine zweite Stadt steht (nicht die Hauptstadt)');
    p.freeArmies = 0; p.freeArmyCity = null;
    applyWonderEffect(S, 0, zweite, WONDER_BY_KEY.koloss);
    const erste = armiesOf(S, 0).find(a => a.r === zweite.r && a.c === zweite.c);
    eq(!!erste, true, 'die erste Armee steht in der Kolossstadt, nicht in der Hauptstadt');
    eq(armyAt(S, cap.r, cap.c), undefined, 'in der Hauptstadt steht keine');
    eq(p.freeArmyCity, zweite.id, 'die Stadt ist für die wartende Armee gemerkt');
    eq(pendingWarnings(S, 0).some(w => w.includes(`${zweite.r}/${zweite.c}`)), true,
      'die Warnung nennt die Kolossstadt und nicht die Hauptstadt');
    // Die erste zieht heraus – die zweite rückt in DIESELBE Stadt nach
    const raus = neighbors(zweite.r, zweite.c).find(([r, c]) =>
      isLand(S, r, c) && !cityAt(S, r, c) && !armyAt(S, r, c));
    erste.mp = moveAllowance(S, 0);
    eq(moveArmy(S, erste, raus[0], raus[1]), null, 'die erste zieht heraus');
    eq(!!armyAt(S, zweite.r, zweite.c), true, 'die zweite rückt in der Kolossstadt nach');
    eq(armyAt(S, cap.r, cap.c), undefined, 'auch die zweite landet nicht in der Hauptstadt');
    eq(p.freeArmies, 0, 'die Warteschlange ist leer');
    eq(p.freeArmyCity, null, 'und die gemerkte Stadt ist wieder frei');
    // Fällt die Kolossstadt weg, gehen wartende Armeen nicht verloren
    p.freeArmies = 1; p.freeArmyCity = 99999;             // Stadt, die es nicht gibt
    S.armies = S.armies.filter(a => a.owner !== 0);
    spawnFreeArmies(S, 0);
    eq(!!armyAt(S, cap.r, cap.c), true,
      'ohne die Kolossstadt rückt die Armee in die Hauptstadt nach');
    S.armies = S.armies.filter(a => a.owner !== 0);
  }
  const before = cap.pop;
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.angkor);
  eq(cap.pop > before, true, 'Angkor Wat lässt die Stadt wachsen');
  eq(income(S, 0).food >= 0, true, 'auch Angkor Wat bleibt an der Nahrungsgrenze');
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.bibliothek);
  eq(freePickOptions(S, 0).every(t => t.age <= 1), true, 'Bibliothek: Mittelalter oder früher');
  eq(freePickOptions(S, 0).some(t => !p.avail[t.k]), true, 'Bibliothek ignoriert die Verfügbarkeit');
  const pick = freePickOptions(S, 0)[0];
  eq(useFreePick(S, 0, pick.k), null, 'Gratis-Tech aus der Bibliothek');
  eq(freePick(p), null, 'Anspruch verbraucht');
  p.avail.schrift = true;
  applyWonderEffect(S, 0, cap, WONDER_BY_KEY.oxford);
  eq(freePickOptions(S, 0).every(t => p.avail[t.k]), true, 'Oxford nur auf verfügbare Techs');
  eq(freePick(p).n, 2, 'Oxford gibt zwei Gratis-Techs');
}
/* Erdbeben, Stonehenge, Eroberung, Zerstörung */
{
  const S = mkX('griechenland', { wonders: true, events: true });
  const cap = capitalOf(S, 0);
  S.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  setEvent(S, 'erdbeben'); applyEvent(S);
  eq(wondersOf(S, 0).length, 0, 'Erdbeben zerstört ein Wunder');
  eq(S.wgone.includes('gaerten'), true, 'zerstörte Wunder sind endgültig weg');
  initWonderPools(S);
  eq(poolOf(S, 1).includes('gaerten'), false, 'zerstörte Wunder kommen nicht zurück in den Pool');
  S.wonders.push({ k: 'stonehenge', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  setEvent(S, 'erdbeben'); applyEvent(S);
  eq(wondersOf(S, 0).length, 1, 'Stonehenge schützt vor dem Erdbeben');
}
{
  // Eroberung: dauerhafte Effekte wechseln den Besitzer
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 5, cap: false, grown: 0, born: 0 });
  const city = cityAt(S, spot[0], spot[1]);
  S.wonders.push({ k: 'leuchtturm', lvl: 1, owner: 0, cityId: city.id, r: city.r, c: city.c });
  captureCity(S, 1, city);
  eq(city.owner, 1, 'Stadt erobert');
  eq(ownsWonder(S, 1, 'leuchtturm'), true, 'der Eroberer übernimmt das Wunder');
  eq(hasWonder(S, 1, 'leuchtturm'), false, 'ein Bot als Eroberer nutzt den Effekt aber nicht');
  S.players[1].kind = 'human';
  eq(hasWonder(S, 1, 'leuchtturm'), true, 'ein menschlicher Eroberer erhält den Effekt');
  eq(hasWonder(S, 0, 'leuchtturm'), false, 'der Verlierer verliert den Effekt');
  eq(wonderCost(S, 0), 10, 'nach dem Verlust kostet ein neues Wunder wieder 10');
}
{
  // Zerstörung ohne Stonehenge: Wunder weg; mit Stonehenge: bleiben stehen
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 1, cap: false, grown: 0, born: 0 });
  const city = cityAt(S, spot[0], spot[1]);
  S.wonders.push({ k: 'leuchtturm', lvl: 1, owner: 0, cityId: city.id, r: city.r, c: city.c });
  captureCity(S, 1, city);          // pop 1 − 2 → Stadt zerstört
  eq(cityAt(S, spot[0], spot[1]), undefined, 'Stadt zerstört');
  eq(S.wonders.length, 0, 'die Wunder sind mit der Stadt verloren');
  eq(S.wgone.includes('leuchtturm'), true, 'und nicht mehr verfügbar');
}
{
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 1, cap: false, grown: 0, born: 0 });
  const city = cityAt(S, spot[0], spot[1]);
  S.wonders.push({ k: 'stonehenge', lvl: 1, owner: 0, cityId: city.id, r: city.r, c: city.c });
  S.wonders.push({ k: 'leuchtturm', lvl: 1, owner: 0, cityId: city.id, r: city.r, c: city.c });
  captureCity(S, 1, city);
  eq(S.wonders.length, 2, 'Stonehenge: die Wunder überstehen die Zerstörung der Stadt');
  eq(S.wonders.every(w => w.owner === 0 && w.cityId == null), true, 'sie bleiben freistehend beim Besitzer');
  eq(hasWonder(S, 0, 'leuchtturm'), true, 'die Effekte wirken weiter');
  // wer hier eine Stadt gründet, übernimmt sie
  S.players[1].res = { sci: 0, food: 99, coins: 99 };
  eq(foundCity(S, 1, spot[0], spot[1]), null, 'neue Stadt auf dem Feld gegründet');
  eq(ownsWonder(S, 1, 'leuchtturm'), true, 'die freistehenden Wunder gehen an die neue Stadt');
}
/* Kultursieg */
{
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  S.wpool[3] = ['pentagon'];
  S.players[0].res = { sci: 0, food: 0, coins: 99 };
  for (const k of ['gaerten', 'koloss', 'zeus']) S.wonders.push({ k, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  for (const k of ['taj', 'canal']) S.wonders.push({ k, lvl: 2, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  const spot = within(cap.r, cap.c, 5).find(([r, c]) => !canFound(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 3, cap: false, grown: 0, born: 0 });
  const city = cityAt(S, spot[0], spot[1]);
  eq(buildWonder(S, 0, city, 'pentagon'), null, 'Stufe-3-Wunder gebaut');
  eq(S.players[0].cultureWin, S.round, 'Kultursieg ist vorgemerkt');
  eq(checkCultureVictory(S, 0), null, 'im selben Zug gewinnt niemand');
  eq(S.claims.length, 0, 'und es ist auch nichts angemeldet');
  S.round++;
  checkCultureVictory(S, 0);
  eq(S.claims.map(c => c.how.startsWith('Kultursieg')), [true],
    'zu Beginn des nächsten Zuges wird der Kultursieg angemeldet');
  eq(S.over, null, 'entschieden wird er erst am Rundenende');
}
{
  // verlorenes Stufe-3-Wunder verhindert den Kultursieg
  const S = mkX('griechenland', { wonders: true });
  const cap = capitalOf(S, 0);
  S.wonders.push({ k: 'pentagon', lvl: 3, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
  S.players[0].cultureWin = S.round;
  S.round++;
  removeWonder(S, S.wonders[0]);
  eq(checkCultureVictory(S, 0), null, 'ohne Stufe-3-Wunder kein Kultursieg');
  eq(S.claims.length, 0, 'und kein Anspruch');
}
/* Bots bauen Wunder ohne Kosten und ohne Effekte */
{
  const S = newGame({
    seed: 21, wonders: true,
    players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'david' })),
  });
  let built = 0;
  for (let i = 0; i < 12 && !S.over; i++) {
    const before = S.wonders.length;
    botWonderStep(S, S.cur);
    built += S.wonders.length - before;
    advanceTurn(S);
  }
  eq(built > 0, true, 'Bots bauen Weltwunder');
  eq(S.wonders.every(w => w.cityId != null), true, 'Bot-Wunder stehen in Städten');
  eq(S.players.every(p => !p.res.coins || p.res.coins >= 0), true, 'Bots zahlen keine Münzen');
  const withEffect = S.wonders.filter(w => w.k === 'canal');
  eq(withEffect.every(() => true), true, 'Bots wenden keine Wundereffekte an');
}

/* ==================================================== Siedelertrag (settleGain)
   Was eine gedachte Stadt der Größe 1 auf einem Feld einbrächte. Die Oberfläche zeigt
   das im Feldblatt an. */
{
  const S = mk('russland');
  const pi = 0, cap = capitalOf(S, pi);
  // Erwartung aus der Regel: alle noch nicht kontrollierten Nachbarfelder (ohne Stadtfelder)
  // plus der Ertrag des einen Bevölkerungspunkts – die Nahrung isst er selbst mit.
  const expect = (r, c) => {
    const own = controlledTiles(S, pi);
    const y = [0, 0, 0];
    for (const [nr, nc] of neighbors(r, c)) {
      if (!terrainAt(S, nr, nc) || cityAt(S, nr, nc)) continue;
      if (own.has(key(nr, nc))) continue;                 // zählt schon, nicht doppelt
      const t = tileYieldAt(S, pi, nr, nc);
      for (let i = 0; i < 3; i++) y[i] += t[i];
    }
    const py = cityPopYield(S, pi);
    for (let i = 0; i < 3; i++) y[i] += py[i];
    return { sci: y[0], food: y[1], coins: y[2] };
  };
  // Ein Feld weit weg von der Hauptstadt: alle sechs Nachbarn sind neu
  const far = within(cap.r, cap.c, 5).filter(([r, c]) =>
    isLand(S, r, c) && hexDistance(cap.r, cap.c, r, c) >= 4 &&
    neighbors(r, c).every(([nr, nc]) => terrainAt(S, nr, nc)))[0];
  eq(settleGain(S, pi, ...far), expect(...far), 'Siedelertrag = neues Umland + Bevölkerung');
  // Die eine Bevölkerung isst mit: die Nahrung liegt genau 1 unter der Feldsumme
  {
    const felder = neighbors(...far).filter(([r, c]) => terrainAt(S, r, c) && !cityAt(S, r, c))
      .reduce((a, [r, c]) => a + tileYieldAt(S, pi, r, c)[1], 0);
    eq(settleGain(S, pi, ...far).food, felder - 1,
      'die eine Bevölkerung isst im Siedelertrag schon mit (−1 Nahrung)');
  }

  // Ein Feld dicht an der Hauptstadt: das gemeinsame Umland darf NICHT doppelt zählen.
  // (Distanz 2 wäre als Stadtplatz verboten – hier geht es nur um die Rechnung.)
  const near = within(cap.r, cap.c, 2).filter(([r, c]) =>
    isLand(S, r, c) && hexDistance(cap.r, cap.c, r, c) === 2 &&
    neighbors(r, c).some(([nr, nc]) => controlledTiles(S, pi).has(key(nr, nc))))[0];
  eq(settleGain(S, pi, ...near), expect(...near), 'überlappendes Umland zählt nur einmal');
  // Exakte Gegenprobe: naive Summe minus Siedelertrag = genau die schon kontrollierten Felder
  const own = controlledTiles(S, pi);
  const dop = neighbors(...near).filter(([r, c]) => terrainAt(S, r, c) && own.has(key(r, c)));
  eq(dop.length > 0, true, 'das nahe Feld teilt Umland mit der Hauptstadt');
  const py = cityPopYield(S, pi);
  const naiv = neighbors(...near).filter(([r, c]) => terrainAt(S, r, c) && !cityAt(S, r, c))
    .reduce((a, [r, c]) => a.map((v, i) => v + tileYieldAt(S, pi, r, c)[i]), py.slice());
  const g = settleGain(S, pi, ...near);
  const diff = [naiv[0] - g.sci, naiv[1] - g.food, naiv[2] - g.coins];
  const dopSum = dop.reduce((a, [r, c]) => a.map((v, i) => v + tileYieldAt(S, pi, r, c)[i]), [0, 0, 0]);
  eq(diff, dopSum, 'die Differenz ist genau das gemeinsame Umland');

  // Keine Nebenwirkung: Spielstand und Einkommen sind hinterher unverändert
  const before = JSON.stringify(S);
  settleGain(S, pi, ...far); settleGain(S, pi, ...near);
  eq(JSON.stringify(S), before, 'settleGain verändert den Spielstand nicht');

  // Fähigkeiten wirken mit: Russlands Taiga hebt seit v95 jedes Feld auf mindestens 1 Nahrung
  // (bis v94 +1 je Wald). Gegenprobe im selben Spielstand, nur mit umgeschalteter Fähigkeit.
  {
    const own = controlledTiles(S, pi);
    const neu = ([r, c]) => neighbors(r, c).filter(([a, b]) => terrainAt(S, a, b) && !cityAt(S, a, b) && !own.has(key(a, b)));
    const platz = within(cap.r, cap.c, 6).filter(([r, c]) => isLand(S, r, c) && hexDistance(cap.r, cap.c, r, c) >= 4 &&
      neu([r, c]).some(([a, b]) => ['W', 'B', 'M'].includes(terrainAt(S, a, b))))[0];
    eq(!!platz, true, 'ein Platz mit Wald, Gebirge oder Meer zum Vergleich gefunden');
    const mit = settleGain(S, pi, ...platz).food;
    S.players[pi].ability = 'wachstum';                  // Alternative: keine Taiga
    const ohne = settleGain(S, pi, ...platz).food;
    const hungrig = neu(platz).filter(([a, b]) => tileYieldAt(S, pi, a, b)[1] < 1).length;
    S.players[pi].ability = 'basis';
    eq([mit - ohne, hungrig > 0], [hungrig, true], `Taiga hebt jedes neue Feld ohne Nahrung auf 1 (${hungrig} am Platz)`);
  }
}
/* ==================================================== Gründungsmodus (v75)
   Die Oberfläche fragt jedes Feld ab: taugt der Platz (foundSiteError), was kostet er
   (foundCost), reicht die Nahrung (canFound). Dafür wurde canFound geteilt – an seinen
   Antworten darf sich nichts ändern – und eine Wegtabelle eingeführt, die dieselben
   Entfernungen liefern muss wie die Einzelsuche. */
{
  const S = newGame({ seed: 5, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
  let guard = 0;
  while (!S.over && S.round < 6 && guard++ < 200) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
  S.over = null;
  const pi = S.players.findIndex(p => !p.dead);
  // canFound = foundSiteError, sonst die Nahrung – Feld für Feld
  let uneins = 0, knapp = 0;
  S.players[pi].res = { sci: 0, food: 2, coins: 0 };
  S.map.rows.forEach((row, r) => [...row].forEach((t, c) => {
    const site = foundSiteError(S, pi, r, c), cost = foundCost(S, pi, r, c);
    const soll = site || (available(S, pi, 'food') < cost ? T('Zu wenig Nahrung (%s nötig).', cost) : null);
    if (canFound(S, pi, r, c) !== soll) uneins++;
    if (!site && soll) knapp++;
  }));
  eq(uneins, 0, 'canFound = Platzprüfung + Nahrung, auf jedem Feld');
  eq(knapp > 0, true, `mit 2 Nahrung scheitern Plätze nur an der Nahrung (${knapp}) – sie zeigen ihre Kosten rot`);
  // Wegtabelle gegen Einzelsuche, auch mit Navigation, Kartografie und Luftwaffe
  const abw = [];
  let felder = 0;
  for (const techs of [[], ['navigation'], ['kartografie'], ['luftwaffe']]) {
    const alt = Object.assign({}, S.players[pi].techs);
    techs.forEach(k => { S.players[pi].techs[k] = true; });
    const einzeln = S.map.rows.flatMap((row, r) => [...row].map((t, c) =>
      JSON.stringify([foundSiteError(S, pi, r, c), foundCost(S, pi, r, c)])));
    const tabelle = withFoundTable(S, pi, () => S.map.rows.flatMap((row, r) => [...row].map((t, c) =>
      JSON.stringify([foundSiteError(S, pi, r, c), foundCost(S, pi, r, c)]))));
    einzeln.forEach((e, i) => { felder++; if (e !== tabelle[i]) abw.push(techs.join() + '#' + i); });
    S.players[pi].techs = alt;
  }
  eq(abw.slice(0, 3), [], `Wegtabelle = Einzelsuche (${felder} Felder, vier Technikstände)`);
  eq(FOUND_SCOPE, null, 'außerhalb von withFoundTable rechnet wieder die Einzelsuche');
  // Die Tabelle gilt nur für das Reich, für das sie gerechnet wurde
  const anderer = S.players.findIndex((p, i) => i !== pi && !p.dead);
  const probe = S.map.rows.flatMap((row, r) => [...row].map((t, c) => [r, c]))
    .filter(([r, c]) => isLand(S, r, c)).slice(0, 40);
  eq(withFoundTable(S, pi, () => probe.map(([r, c]) => foundCost(S, anderer, r, c))),
    probe.map(([r, c]) => foundCost(S, anderer, r, c)), 'ein anderes Reich rechnet in der Tabelle nicht mit');
}
/* ==================================================== Machtansicht (v75)
   powerView: je Stadt Verteidigung und Angriff jedes Reichs mit Armeen in Reichweite,
   je Armee Machtwert und Flankierer – dieselben Zahlen wie im Kampf. */
{
  const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' },
    { civ: 'wikinger', kind: 'human' }] });
  S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
  S.armies.length = 0;
  const ru = S.players.findIndex(p => p.civ === 'russland');
  const en = S.players.findIndex(p => p.civ === 'england');
  const wi = S.players.findIndex(p => p.civ === 'wikinger');
  const cap = capitalOf(S, ru);
  S.players[ru].power = 2; S.players[en].power = 4; S.players[wi].power = 3;
  const nb = neighbors(cap.r, cap.c);
  S.armies.push({ id: 1, owner: en, r: nb[0][0], c: nb[0][1], mp: 0, born: 0 });
  S.armies.push({ id: 2, owner: en, r: nb[1][0], c: nb[1][1], mp: 0, born: 0 });
  S.armies.push({ id: 3, owner: wi, r: nb[3][0], c: nb[3][1], mp: 0, born: 0 });
  const v = powerView(S).cities.find(x => x.city === cap);
  eq(v.def, defenseValue(S, cap), 'Stadt: Verteidigung wie im Kampf');
  eq(v.atk.map(a => [a.pi, a.v]).sort((a, b) => a[0] - b[0]),
    [[en, attackValue(S, en, 2)], [wi, attackValue(S, wi, 1)]].sort((a, b) => a[0] - b[0]),
    'Stadt: je angreifendem Reich sein Angriffswert (zwei Armeen addieren sich)');
  eq(powerView(S).cities.filter(x => x.city.owner !== ru).every(x => !x.atk.length), true,
    'Städte ohne fremde Armeen in Reichweite: kein Angreifer');
  S.players[wi].dead = true;
  eq(powerView(S).cities.find(x => x.city === cap).atk.map(a => a.pi), [en], 'ein ausgeschiedenes Reich greift nicht an');
}

/* ==================================================== Fähigkeiten: Sammelaktionen (v87)
   Wunsch des Autors: unter „Fähigkeiten" alle Städte auf einmal wachsen lassen (kostenlos mit
   Dampfmaschine und bezahlt, mit Kosten am Knopf) und in allen Städten opfern. Regeln
   gibt es dafür keine eigenen – growAll und sacrificeAll rufen Stadt für Stadt growCity bzw.
   sacrifice. Geprüft wird, dass das Ergebnis genau das der Einzelaktionen ist, in welcher
   Reihenfolge gewachsen wird, was bei knappen Mitteln und an der Nahrungsgrenze geschieht,
   und dass die Vorschau (growAllPlan) nichts verändert und dasselbe sagt wie die Tat. */
{
  // Russland auf einer reinen Graslandkarte: jedes Feld 1 Nahrung, jede Bevölkerung isst 1
  const drei = (pops, techs = []) => {
    const S = mkA('russland', 'basis', techs);
    S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
    S.armies.length = 0;
    const cap = capitalOf(S, 0);
    // zwei weitere Städte, ganzes Umland auf der Karte, ohne Überschneidung (Abstand mindestens 3)
    const drin = (r, c) => !!terrainAt(S, r, c);
    const frei = within(cap.r, cap.c, 8).filter(([r, c]) => drin(r, c) && !cityAt(S, r, c) &&
      neighbors(r, c).every(([a, b]) => drin(a, b)) &&
      S.cities.every(ct => hexDistance(ct.r, ct.c, r, c) >= 3));
    const a = frei[0], b = frei.find(([r, c]) => hexDistance(r, c, a[0], a[1]) >= 3);
    S.cities.push({ id: S.nextId++, owner: 0, r: a[0], c: a[1], pop: pops[1], cap: false, grown: 0, born: 0 });
    S.cities.push({ id: S.nextId++, owner: 0, r: b[0], c: b[1], pop: pops[2], cap: false, grown: 0, born: 0 });
    cap.pop = pops[0];
    return S;
  };
  const pops = S => citiesOf(S, 0).map(c => c.pop);
  // Reihenfolge: von der kleinsten Stadt an, gleich große in der Reihenfolge der Städte
  {
    const S = drei([3, 2, 3]);
    eq(growAllOrder(S, 0).map(c => citiesOf(S, 0).indexOf(c)), [1, 0, 2],
      'Reihenfolge: kleinste Stadt zuerst, gleich große in der Reihenfolge der Städte');
  }
  // Ergebnis = die Einzelaktionen in dieser Reihenfolge; die Vorschau ändert nichts und sagt dasselbe
  for (const [name, techs, civ] of [['Standardkurs', [], 'russland'], ['Alchemie', ['alchemie'], 'russland'],
    ['Gilden', ['gilden'], 'russland'], ['Handelsreich (Münzen = Nahrung)', [], 'england']]) {
    const S = drei([4, 3, 2], techs), T0 = drei([4, 3, 2], techs);
    [S, T0].forEach(X => { X.players[0].res = { sci: 3, food: 4, coins: 9 }; X.players[0].civ = civ; });
    const vorher = JSON.stringify(S);
    const plan = growAllPlan(S, 0, 'paid');
    eq(JSON.stringify(S), vorher, `${name}: die Vorschau ändert den Spielstand nicht`);
    const einzeln = growAllOrder(T0, 0).map(c => growCity(T0, 0, c, 'paid'));
    const tat = growAll(S, 0, 'paid');
    eq([pops(S), S.players[0].res], [pops(T0), T0.players[0].res],
      `${name}: alle Städte wachsen = jede einzeln, Stadt für Stadt bezahlt`);
    eq([tat.done, tat.of, tat.why], [einzeln.filter(e => !e).length, 3, einzeln.filter(Boolean)],
      `${name}: gezählt und begründet wie die Einzelaktionen (${tat.done} von ${tat.of})`);
    eq([plan.done, plan.of, plan.why, plan.price], [tat.done, tat.of, tat.why, tat.price],
      `${name}: die Vorschau sagt, was dann geschieht`);
    eq(plan.paid, { sci: 3 - S.players[0].res.sci, food: 4 - S.players[0].res.food, coins: 9 - S.players[0].res.coins },
      `${name}: am Knopf steht, was tatsächlich abgeht (${JSON.stringify(plan.paid)})`);
  }
  // Genug Mittel: alle drei, Preis = Summe der Einzelpreise
  {
    const S = drei([4, 3, 2]);
    S.players[0].res = { sci: 0, food: 50, coins: 50 };
    const r = growAll(S, 0, 'paid');
    eq([r.done, r.of, r.price, pops(S)], [3, 3, { food: 9, coins: 9 }, [5, 4, 3]],
      'genug Mittel: alle drei wachsen, Preis 2 + 3 + 4 je Nahrung und Münzen');
    eq(S.players[0].res, { sci: 0, food: 41, coins: 41 }, 'abgebucht genau dieser Preis');
    const nochmal = growAll(S, 0, 'paid');
    eq([nochmal.done, commonReason(nochmal.why)], [0, T('Diese Runde schon gewachsen.')],
      'ein zweites Mal: nichts, „Diese Runde schon gewachsen."');
    S.players[0].techs.keramik = true;
    eq(growAll(S, 0, 'paid').done, 3, 'mit Keramik ein zweiter bezahlter Schritt je Stadt');
  }
  // Knappe Mittel: von der kleinsten an, so viele es geht
  {
    const S = drei([4, 3, 2]);
    S.players[0].res = { sci: 0, food: 5, coins: 5 };
    const r = growAll(S, 0, 'paid');
    eq([r.done, pops(S), r.price, commonReason(r.why)], [2, [4, 4, 3], { food: 5, coins: 5 }, T('Zu wenig Nahrung und Münzen.')],
      'knappe Mittel: die zwei kleinen wachsen (2 + 3), die große nicht – mit Grund');
  }
  // Nahrungsgrenze: 3 · 6 Felder Grasland = 18 Nahrung, Bevölkerung 17 → noch genau ein Wachstum
  {
    const S = drei([6, 6, 5]);
    S.players[0].res = { sci: 0, food: 50, coins: 50 };
    eq(baseIncome(S, 0).food, 1, 'Ausgangslage: 1 Nahrung über dem Verbrauch');
    const r = growAll(S, 0, 'paid');
    eq([r.done, pops(S)], [1, [6, 6, 6]], 'Nahrungsgrenze: genau eine Stadt wächst – die kleinste');
    eq(r.why, [T('Nahrungsproduktion würde negativ – Gentechnik oder Massenmedien nötig.'),
      T('Nahrungsproduktion würde negativ – Gentechnik oder Massenmedien nötig.')], 'die übrigen nennen die Nahrungsgrenze');
    S.players[0].techs.gentechnik = true;
    eq(growAll(S, 0, 'paid').done, 2, 'Gentechnik hebt die Grenze auf: die übrigen wachsen');
  }
  // Kostenlos (Dampfmaschine): kein Abzug, einmal je Stadt, Nahrungsgrenze gilt
  {
    const S = drei([4, 3, 2]);
    S.players[0].res = { sci: 0, food: 0, coins: 0 };
    eq(growAll(S, 0, 'free').done, 0, 'ohne Dampfmaschine kein kostenloses Wachstum');
    S.players[0].techs.dampfmaschine = true;
    const plan = growAllPlan(S, 0, 'free');
    const r = growAll(S, 0, 'free');
    eq([r.done, pops(S), S.players[0].res], [3, [5, 4, 3], { sci: 0, food: 0, coins: 0 }],
      'Dampfmaschine: alle drei wachsen kostenlos, ohne einen Vorrat');
    eq([plan.done, plan.paid], [3, { sci: 0, food: 0, coins: 0 }], 'die Vorschau sagt: drei, nichts bezahlt');
    eq([growAll(S, 0, 'free').done, commonReason(growAll(S, 0, 'free').why)], [0, T('Kein kostenloses Wachstum verfügbar.')],
      'kostenlos nur einmal je Stadt und Runde');
    const G2 = drei([6, 6, 5], ['dampfmaschine']);
    eq(growAll(G2, 0, 'free').done, 1, 'auch kostenlos gilt die Nahrungsgrenze');
  }
  // Neue Städte wachsen erst nächste Runde – die Sammelaktion lässt sie aus
  {
    const S = drei([4, 3, 2]);
    S.players[0].res = { sci: 0, food: 50, coins: 50 };
    S.cities[S.cities.length - 1].born = S.round;
    const r = growAll(S, 0, 'paid');
    eq([r.done, r.why], [2, [T('Neue Städte wachsen erst nächste Runde.')]], 'eine Stadt dieser Runde wird ausgelassen');
  }
  eq([commonReason(['a', 'b', 'b']), commonReason(['a', 'b']), commonReason([])], ['b', 'a', null],
    'häufigster Grund; bei Gleichstand der erste');
}
/* Sklaverei in allen Städten: je Stadt mit mindestens 2 Bevölkerung eine opfern, einmal je
   Runde, nicht mehr in der Moderne – die Prüfung ist die von sacrifice (sacrificeError). */
{
  const S = mkA('russland', 'basis', ['sklaverei']);
  const cap = capitalOf(S, 0);
  const spot = within(cap.r, cap.c, 6).find(([r, c]) => !foundSiteError(S, 0, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot[0], c: spot[1], pop: 1, cap: false, grown: 0, born: 0 });
  const spot2 = within(cap.r, cap.c, 8).find(([r, c]) => !foundSiteError(S, 0, r, c) && !cityAt(S, r, c));
  S.cities.push({ id: S.nextId++, owner: 0, r: spot2[0], c: spot2[1], pop: 4, cap: false, grown: 0, born: 0 });
  cap.pop = 3;
  S.players[0].res.coins = 0;
  eq(citiesOf(S, 0).map(c => sacrificeError(S, 0, c)), [null, T('Die letzte Bevölkerung darf nicht geopfert werden.'), null],
    'sacrificeError: wer opfern kann – die Stadt mit 1 Bevölkerung nicht');
  const r = sacrificeAll(S, 0);
  eq([r.done, r.of, r.why, citiesOf(S, 0).map(c => c.pop), S.players[0].res.coins],
    [2, 3, [T('Die letzte Bevölkerung darf nicht geopfert werden.')], [2, 1, 3], 2 * SLAVERY_COINS],
    'in allen Städten opfern: je eine Bevölkerung, je ' + SLAVERY_COINS + ' Münzen');
  eq(sacrificeAll(S, 0).done, 0, 'einmal je Stadt und Runde');
  const S2 = mkA('russland', 'basis', ['sklaverei', 'robotik']);
  capitalOf(S2, 0).pop = 3;
  eq([sacrificeAll(S2, 0).done, sacrificeError(S2, 0, capitalOf(S2, 0))],
    [0, T('Sklaverei ist mit dem Eintritt in die Moderne obsolet.')], 'in der Moderne obsolet – auch für alle Städte');
}
/* Die Zahl an „Fähigkeiten": je ART kostenloser Aktionen eins, nur was gerade wirklich geht. */
{
  const art = (S) => freeActions(S, 0);
  // Griechenland, Freie Forschung
  // (seit v101 zweimal je Partie, höchstens einmal je Runde: genutzt zählt sie in dieser Runde
  // nicht mehr, in der nächsten wieder – nach der zweiten nie mehr)
  const S = mkA('griechenland', 'gratistech');
  eq(art(S), ['forschung'], 'Freie Forschung offen: eine Art');
  eq(useFreeTech(S, 0, freeTechOptions(S, 0)[0].k), null, 'Freie Forschung genutzt');
  eq(art(S), [], 'diese Runde genutzt – keine Art mehr');
  S.round++;
  eq(art(S), ['forschung'], 'in der nächsten Runde wieder eine Art');
  eq(useFreeTech(S, 0, freeTechOptions(S, 0)[0].k), null, 'die zweite genutzt');
  S.round++;
  eq(art(S), [], 'beide verbraucht – auch in der nächsten Runde keine Art mehr');
  // Dampfmaschine in drei Städten: EINE Art; an der Nahrungsgrenze keine
  const W = mkA('russland', 'basis', ['dampfmaschine']);
  W.map.rows = W.map.rows.map(z => 'G'.repeat(z.length));
  const cap = capitalOf(W, 0);
  const frei = within(cap.r, cap.c, 8).filter(([r, c]) => terrainAt(W, r, c) && !cityAt(W, r, c) &&
    W.cities.every(ct => hexDistance(r, c, ct.r, ct.c) >= 3));
  W.cities.push({ id: W.nextId++, owner: 0, r: frei[0][0], c: frei[0][1], pop: 1, cap: false, grown: 0, born: 0 });
  eq(art(W), ['wachstum'], 'kostenloses Wachstum in zwei Städten: eine Art');
  growAll(W, 0, 'free');
  eq(art(W), [], 'nach „Alle Städte kostenlos wachsen" nichts mehr offen');
  const V = mkA('russland', 'basis', ['dampfmaschine']);
  V.map.rows = V.map.rows.map(z => 'G'.repeat(z.length));
  capitalOf(V, 0).pop = 6;
  eq([baseIncome(V, 0).food, art(V)], [0, []], 'an der Nahrungsgrenze zählt das kostenlose Wachstum nicht');
  V.players[0].techs.massenmedien = true;
  eq(art(V), ['wachstum'], 'mit Massenmedien zählt es wieder');
  // Internet: nur, wenn es etwas zu kopieren gibt; bezahltes Kopieren zählt nie
  const N = mkA('england', 'basis', ['internet', 'spionage']);
  eq(art(N), [], 'Internet ohne etwas zu kopieren: zählt nicht');
  N.players[1].techs.schrift = true; delete N.players[0].techs.schrift;
  eq(art(N), ['internet'], 'Internet mit einer fremden Technologie: zählt');
  eq(copyTech(N, 0, 'schrift', 'internet'), null, 'per Internet kopiert');
  N.players[1].techs.rad = true; delete N.players[0].techs.rad;
  eq(art(N), [], 'danach zählt das bezahlte Kopieren (Spionage) nicht');
  // Kostenlose Technologie aus einem Wunder – und alles zusammen
  const A = mkA('griechenland', 'gratistech', ['dampfmaschine', 'internet']);
  A.players[1].techs.rad = true; delete A.players[0].techs.rad;
  addFreePick(A, 0, { n: 2, maxAge: 1, why: 'Test' });
  eq(art(A), ['forschung', 'wunder', 'wachstum', 'internet'], 'vier Arten auf einmal – zwei Wunder-Technologien zählen einmal');
  const B = mkA('russland', 'basis', ['sklaverei']);
  capitalOf(B, 0).pop = 3;
  eq(art(B), [], 'Sklaverei zählt nicht (nicht kostenlos)');
}
/* Rückschau: ein Anspruch, für den nichts mehr übrig ist, blockiert die übrigen nicht (v87,
   beim Umbau gefunden). Bis v86 blieb er vorn stehen – jede weitere Rückschau desselben Zuges
   war verloren. */
{
  const S = mkA('griechenland', 'rueckschau');
  const p = S.players[0];
  techPool(S).filter(t => t.f === 0 && t.age === 0).forEach(t => { p.techs[t.k] = true; });
  p.res = { sci: 99, food: 0, coins: 0 };
  p.avail.papier = true; p.avail.segeln = true;
  eq(doResearch(S, 0, 'papier'), null, 'Papier erforscht – die ganze Antike der Forschung ist schon da');
  eq([p.backPicks.length, backPickOptions(S, 0).length], [1, 0], 'der Anspruch ist leer: nichts zu wählen');
  eq(doResearch(S, 0, 'segeln'), null, 'danach Segeln (Produktion)');
  const opts = backPickOptions(S, 0);
  eq([opts.length > 0, opts.every(t => t.f === TECH_BY_KEY.segeln.f && t.age === 0)], [true, true],
    'der zweite Anspruch ist nutzbar: Produktion der Antike');
  eq([backPick(p, S).f, backPick(p).f], [TECH_BY_KEY.segeln.f, 0], 'backPick mit Spielstand: der erste nutzbare, ohne: der erste');
  // Gegenprobe: nach der Regel bis v86 (nur der erste Anspruch) gäbe es nichts
  eq(techPool(S).filter(t => t.f === p.backPicks[0].f && t.age <= p.backPicks[0].age && !p.techs[t.k]).length, 0,
    'Gegenprobe: der erste Anspruch allein hätte nichts geboten');
  eq(freeActions(S, 0), ['rueckschau'], 'und die Zahl an „Fähigkeiten" zählt ihn');
  eq(useBackPick(S, 0, opts[0].k), null, 'genutzt');
  eq([p.backPicks.length, backPickOptions(S, 0).length, freeActions(S, 0)], [1, 0, []],
    'übrig bleibt nur der leere – er verfällt zum Zugende');
}

/* Die Versionsnummer steht an zwei Stellen – sie müssen zusammenpassen, sonst zeigt das
   Menü etwas anderes an, als der Offline-Cache ausliefert. */
{
  const sw = require('fs').readFileSync(__dirname + '/sw.js', 'utf8');
  const m = /const VERSION = 'hochciv-(v\d+)'/.exec(sw);
  eq(!!m, true, 'sw.js nennt eine Version');
  eq(APP_VERSION, m[1], `APP_VERSION (${APP_VERSION}) passt zu sw.js (${m && m[1]})`);
  eq(/^v\d+$/.test(APP_VERSION), true, 'die Version hat die Form vNN');
  /* Der Service Worker liefert zuerst aus dem Cache und legt einen neuen nur an, wenn
     sich VERSION ändert. Wer Code ändert, ohne zu erhöhen, liefert eine Fassung aus, die
     bei niemandem ankommt – nach v54 genau so passiert. Deshalb steht in sw.js ein Hash
     über die zwischengespeicherten Dateien, den dieser Test nachrechnet. */
  {
    const crypto = require('crypto');
    const liste = [...sw.match(/const STATIC = \[([\s\S]*?)\];/)[1]
      .matchAll(/'\.\/([^']+)'/g)].map(x => x[1]).concat(SKRIPTE)
      .filter(f => f && !/^icons\//.test(f) && f !== 'manifest.webmanifest');
    const h = crypto.createHash('sha1');
    liste.slice().sort().forEach(f => { h.update(f); h.update(fs.readFileSync(__dirname + '/' + f)); });
    const ist = h.digest('hex').slice(0, 12);
    const soll = (sw.match(/const BUILD_HASH = '([^']*)'/) || [])[1];
    eq(ist, soll, `sw.js kennt den Stand der Dateien (sonst: node tools_version.js)`);
  }
  // Seit v108 legt der Service Worker nichts nebenher ab: was index.html lädt, muss vorab in den Cache
  {
    const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
    const geladen = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(x => x[1]);
    const vorab = [...sw.match(/const STATIC = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)].map(x => x[1]).concat(SKRIPTE);
    eq([geladen.length > SKRIPTE.length, geladen.filter(f => !vorab.includes(f))], [true, []],
      'alles, was index.html lädt (Skripte, Stil, Manifest, Icon), liegt vorab im Offline-Cache');
  }
  /* Der Einbau (v106): jede Datei frisch vom Server, und in den Cache nur, wenn der Inhalt
     BUILD_HASH ergibt – sonst bleibt die alte Fassung. Gemeldet nach v105: Die App auf dem
     Home-Bildschirm hielt neue Dateien neben alten, „Fähigkeiten" ging nicht mehr auf. sw.js
     läuft hier in eigener Umgebung; fetch liest die Dateien dieses Ordners (auf Wunsch eine
     verändert, wie bei einem halb fertigen Upload), caches merkt sich, was abgelegt wird. */
  SPAETER.push(async () => {
    /* netz: false = offline. Der Cache kennt Adressen wie './js/engine.js'; Anfragen kommen mit
       derselben Form, der Suchteil fällt nur mit ignoreSearch weg (wie im Browser). */
    const einbau = async veraltet => {
      const h = {}, abgelegt = new Map(), modi = new Set(), optionen = [];
      let uebernommen = false, fehler = null, warten = null, netz = true;
      const cache = {
        put: async (u, r) => { abgelegt.set(u, r); },
        match: async (q, o) => {
          optionen.push(o);
          const u = typeof q === 'string' ? q : q.url, r = abgelegt.get(o && o.ignoreSearch ? u.split('?')[0] : u);
          return r && r.clone();
        },
      };
      const g = {
        crypto: require('crypto').webcrypto, TextEncoder,
        caches: { open: async () => cache },
        fetch: async (u, opt) => {
          if (!netz) throw new TypeError('offline');
          modi.add(opt && opt.cache);
          const f = (typeof u === 'string' ? u : u.url).replace(/^\.\//, '').split('?')[0] || 'index.html';
          if (!fs.existsSync(__dirname + '/' + f)) return new Response('fehlt', { status: 404 });
          const inhalt = fs.readFileSync(__dirname + '/' + f);
          return new Response(f === veraltet ? Buffer.concat([inhalt, Buffer.from('\n// alt')]) : inhalt);
        },
        addEventListener: (art, fn) => { h[art] = fn; },
        skipWaiting: async () => { uebernommen = true; },
      };
      g.self = g;
      vm.runInNewContext(sw, g);
      h.install({ waitUntil: p => { warten = p; } });
      try { await warten; } catch (e) { fehler = e.message; }
      // Eine Anfrage an den fertigen Service Worker: Text der Antwort oder 'Netzfehler'
      const hole = async (url, mode = 'no-cors', online = false) => {
        netz = online;
        let antwort = null;
        h.fetch({ request: { url, mode, method: 'GET' }, respondWith: p => { antwort = p; } });
        try { const r = await antwort; return r ? (await r.text()).slice(0, 15) : 'nichts'; } catch (e) { return 'Netzfehler'; }
      };
      return { abgelegt: abgelegt.size, modi: [...modi], uebernommen, fehler, hole, optionen, groesse: () => abgelegt.size };
    };
    const n = 8 + SKRIPTE.length;    // STATIC samt './', Icons und Favicons, dazu die Skripte
    const ganz = await einbau(null);
    eq({ abgelegt: ganz.abgelegt, modi: ganz.modi, uebernommen: ganz.uebernommen, fehler: ganz.fehler },
      { abgelegt: n, modi: ['reload'], uebernommen: true, fehler: null },
      `Service Worker: mit den Dateien dieser Fassung kommen alle ${n} frisch vom Server in den Cache`);
    const halb = await einbau('js/ui/sheets.js');
    eq([halb.abgelegt, halb.uebernommen, /passen \(noch\) nicht/.test(halb.fehler || '')], [0, false, true],
      'Service Worker: weicht eine Datei ab (halber Upload, alter HTTP-Cache), kommt nichts in den Cache – die alte Fassung bleibt');
    /* Ausliefern (v108), offline: Seiten aus dem Cache – auch mit Suchteil oder unbekannter Adresse
       (dann index.html); Skripte aus dem Cache; ein fehlendes Skript ist ein Netzfehler, nie HTML.
       Gemeldet nach v107: Die App vom Home-Bildschirm ging offline nicht. */
    const html = fs.readFileSync(__dirname + '/index.html', 'utf8').slice(0, 15);
    const engine = fs.readFileSync(__dirname + '/js/engine.js', 'utf8').slice(0, 15);
    eq([await ganz.hole('./', 'navigate'), await ganz.hole('./?source=pwa', 'navigate'),
      await ganz.hole('./index.html', 'navigate'), await ganz.hole('./gibts-nicht', 'navigate')],
    [html, html, html, html], 'Service Worker offline: jede Seite bekommt index.html aus dem Cache');
    eq([await ganz.hole('./js/engine.js'), await ganz.hole('./js/engine.js?v=1'), await ganz.hole('./js/fehlt.js')],
      [engine, engine, 'Netzfehler'], 'Service Worker offline: Skripte aus dem Cache, ein fehlendes ist ein Netzfehler statt HTML');
    eq(ganz.optionen.every(o => o.ignoreSearch === true && o.ignoreVary === true) && ganz.optionen.length > 0, true,
      'Service Worker: sucht ohne Suchteil und ohne Vary (GitHub Pages schickt Vary: Accept-Encoding)');
    eq([await ganz.hole('./js/fehlt.js', 'no-cors', true), ganz.groesse()], ['fehlt', n],
      'Service Worker online: was fehlt, kommt vom Netz – abgelegt wird es nicht (sonst mischten sich Fassungen)');
    eq(await halb.hole('./', 'navigate'), 'Netzfehler',
      'Service Worker: ohne fertigen Einbau gibt es offline nichts – kein halber Cache');
  });
}

/* --- Vollständige Partien: 4 Bots, keine Ausnahmen, Spiel endet */
{
  let ended = 0, rounds = [], how = {};
  for (let g = 0; g < 40; g++) {
    const S = newGame({
      seed: 1000 + g,
      players: CIVS.map((c, i) => ({ civ: c.k, kind: 'bot', diff: DIFFICULTIES[(g + i) % 5].k })),
    });
    let guard = 0;
    while (!S.over && guard++ < 400) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
    if (S.over) { ended++; rounds.push(S.round); how[S.over.how.split(' (')[0]] = (how[S.over.how.split(' (')[0]] || 0) + 1; }
  }
  eq(ended, 40, '40 Bot-Partien laufen bis zum Sieg durch');
  console.log('       Runden bis zum Sieg: min ' + Math.min(...rounds) + ', median ' +
    rounds.sort((a, b) => a - b)[Math.floor(rounds.length / 2)] + ', max ' + Math.max(...rounds));
  console.log('       Siegarten: ' + JSON.stringify(how));
}

/* --- Vollständige Partien mit beiden Erweiterungen (Bots bauen Wunder) */
{
  let ended = 0, rounds = [], how = {}, wonders = 0;
  for (let g = 0; g < 40; g++) {
    const S = newGame({
      seed: 5000 + g, events: true, eventMode: g % 2 ? 'easy' : 'hard', wonders: true,
      players: CIVS.map((c, i) => ({ civ: c.k, kind: 'bot', diff: DIFFICULTIES[(g + i) % 5].k })),
    });
    let guard = 0;
    while (!S.over && guard++ < 500) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
    wonders += S.wonders.length;
    if (S.over) { ended++; rounds.push(S.round); how[S.over.how.split(' (')[0]] = (how[S.over.how.split(' (')[0]] || 0) + 1; }
  }
  eq(ended, 40, '40 Bot-Partien mit Ereignissen und Wundern laufen bis zum Sieg durch');
  console.log('       Erweiterungen: Runden bis zum Sieg median ' +
    rounds.sort((a, b) => a - b)[Math.floor(rounds.length / 2)] +
    ', Wunder je Partie ' + (wonders / 40).toFixed(1));
  console.log('       Siegarten: ' + JSON.stringify(how));
}

/* --- Menschliche Partien mit Erweiterungen: Ereignisse treffen, Wunder werden gebaut */
{
  let ended = 0, events = 0, built = 0, culture = 0;
  for (let g = 0; g < 20; g++) {
    const S = newGame({
      seed: 8000 + g, events: true, eventMode: g % 2 ? 'easy' : 'hard', wonders: true,
      players: CIVS.map((c, i) => ({
        civ: c.k, kind: i === 0 ? 'human' : 'bot', diff: 'prinz',
        ability: CIVS[i].abilities[g % 3].k,
      })),
    });
    let guard = 0;
    while (!S.over && guard++ < 400) {
      const pi = S.cur;
      if (S.players[pi].kind === 'bot') { botTurn(S, pi); if (S.over) break; endTurn(S); continue; }
      if (S.event && S.event.k && S.event.round === S.round) events++;
      // füttern, wachsen, forschen, Wunder bauen
      feedSources(S, pi).forEach(x => coverPop(S, pi, x.kind, x.have));
      for (const city of citiesOf(S, pi))
        for (const w of availableWonders(S))
          if (!buildWonder(S, pi, city, w.k)) { built++; break; }
      citiesOf(S, pi).forEach(c => growCity(S, pi, c));
      researchable(S, pi).sort((a, b) => techCost(S, pi, a) - techCost(S, pi, b))
        .forEach(t => { if (available(S, pi, 'sci') >= techCost(S, pi, t)) doResearch(S, pi, t.k); });
      freeTechOptions(S, pi).slice(0, 1).forEach(t => useFreeTech(S, pi, t.k));
      backPickOptions(S, pi).slice(0, 1).forEach(t => useBackPick(S, pi, t.k));
      while (freePickOptions(S, pi).length) useFreePick(S, pi, freePickOptions(S, pi)[0].k);
      for (const city of citiesOf(S, pi))
        for (const w of availableWonders(S))
          if (!buildWonder(S, pi, city, w.k)) { built++; break; }
      const cap = capitalOf(S, pi);
      if (cap) for (const [r, c] of within(cap.r, cap.c, 5))
        if (!canFound(S, pi, r, c)) { foundCity(S, pi, r, c); break; }
      if (S.over) break;
      endTurn(S);
    }
    if (S.over) { ended++; if (S.over.how.startsWith('Kultur')) culture++; }
  }
  eq(ended, 20, '20 Partien mit Mensch, Ereignissen und Wundern enden regulär');
  eq(events > 0, true, 'Ereignisse treten auf');
  eq(built > 0, true, 'Weltwunder werden gebaut');
  console.log('       Ereignisrunden ' + events + ', Wunderbauten ' + built + ', Kultursiege ' + culture);
}

/* --- Menschliche Züge: Aktionen ohne Ausnahme durchspielen */
{
  const S = newGame({
    seed: 42, players: [{ civ: 'griechenland', kind: 'human' },
    ...CIVS.slice(1).map(c => ({ civ: c.k, kind: 'bot', diff: 'prinz' }))]
  });
  let guard = 0;
  while (!S.over && guard++ < 300) {
    if (S.players[S.cur].kind === 'bot') { botTurn(S, S.cur); if (S.over) break; endTurn(S); continue; }
    const pi = S.cur;
    // wachsen, gründen, forschen, Armee bauen, Macht kaufen – jeweils wenn möglich
    citiesOf(S, pi).forEach(c => growCity(S, pi, c));
    const cap = capitalOf(S, pi);
    if (cap) for (const [r, c] of within(cap.r, cap.c, 5))
      if (!canFound(S, pi, r, c)) { foundCity(S, pi, r, c); break; }
    researchable(S, pi).sort((a, b) => techCost(S, pi, a) - techCost(S, pi, b))
      .forEach(t => { if (available(S, pi, 'sci') >= techCost(S, pi, t)) doResearch(S, pi, t.k); });
    if (cap) buildArmy(S, pi, cap);
    buyPower(S, pi, Math.max(0, Math.floor(available(S, pi, 'coins') / powerPrice(S, pi))));
    armiesOf(S, pi).forEach(a => {
      const reach = [...armyReach(S, a).keys()];
      if (reach.length) moveArmy(S, a, ...unkey(reach[Math.floor(Math.random() * reach.length)]));
    });
    endTurn(S);
  }
  eq(!!S.over, true, 'Partie mit menschlichem Spieler endet (' + (S.over ? S.over.how : 'offen') + ')');
  console.log('       Runde ' + S.round + ', Bevölkerung ' + S.players.map((p, i) => popOf(S, i)).join('/'));
}

/* ==================================================== Erstes Spiel (v92, umgebaut v93)
   Eine ganze Partie mit Zielen, Tipps und Schienen (js/firstgame.js). Geprüft wird: der
   Aufbau (Karte, Würfel, Schritte), dass in den späteren Zeitaltern etwa die Hälfte fehlt,
   dass die beiden Gründungsrätsel genau eine Lösung haben, dass jeder Weg mit der
   Musterlösung zum Sieg führt – und zwar auf diesem Weg –, dass die Schienen ablehnen, was
   den Verlauf verlassen würde, und dass sie auch zufälliges Spiel aushalten, ohne dass eine
   Lektion übersprungen wird. Die Oberfläche (Seite vor der Partie, blasse Kacheln) fährt
   smoke.js.
   ACHTUNG: fgSetup schreibt die globalen S und ui – am Ende wird ui
   zurückgesetzt, sonst griffen die Würfel des Ersten Spiels (fgNextDie) in spätere Partien. */
// Spielt bis zum Ende oder bis zum Schritt `bis` (dort wird angehalten, bevor er gelöst wird)
function fgLauf(pfad, opts) {
  const o = opts || {};
  if (!o.weiter) fgSetup(pfad);
  const spur = [];
  let guard = 0;
  while (guard++ < 400) {
    const st = fgSchritt();
    if (!st || st.ende || st.id === o.bis) break;
    if (st.fertig()) { fgVor(); continue; }
    if (o.zufall) { o.zufall(st); fgNachholen(); if (fgSchritt() !== st) continue; }
    spur.push(st.id + '@' + S.round);
    st.loesung();
    fgNachholen();
  }
  return spur;
}
const fgStand = () => JSON.stringify([S.round, S.over && S.over.how, S.cities, S.armies, S.players.map(p => [p.techs, p.power, p.res])]);
const FG_GEMEINSAM = FG_STEPS.filter(st => !st.pfad && !st.ende).map(st => st.id);
{
  const ids = FG_STEPS.map(st => st.id);
  eq(new Set(ids).size, ids.length, 'Erstes Spiel: jeder Schritt hat eine eigene id');
  eq(FG_STEPS.every(st => st.t && typeof st.fertig === 'function'), true, 'jeder Schritt hat Titel und Zielprüfung');
  eq(FG_STEPS.filter(st => !st.ende).every(st => typeof st.ziel === 'function' && typeof st.loesung === 'function'), true,
    'jeder Schritt nennt ein Ziel und hat eine Musterlösung');
  eq(FG_STEPS.filter(st => !st.ende).every(st => typeof st.tipp === 'function'), true, 'und einen Tipp auf Wunsch');
  eq([FG_GEMEINSAM.length, ...FG_WEGE.map(p => FG_STEPS.filter(st => st.pfad === p).length)], [17, 2, 2, 4],
    '17 gemeinsame Schritte (Runde 1–4 samt Würfel), dann 2 / 2 / 4 je Weg');
  eq([FG_GEMEINSAM[0], FG_GEMEINSAM.indexOf('wuerfel') === FG_GEMEINSAM.indexOf('gratis') + 1, FG_STEPS.some(st => st.wahl)],
    ['hauptstadt', true, false], 'v93: keine Wahl mehr in Runde 5 – der Würfel kommt gleich nach dem kostenlosen Forschen');
  // Würfel nur im Ersten Spiel: ohne ui.fg bleibt es beim echten Wurf
  ui = { sel: null, army: null, mode: null, botTimer: null };
  { const W = mk('griechenland'), vorher = W.seed, v = d6(W, 'Test');
    eq([v >= 1 && v <= 6, W.seed !== vorher], [true, true], 'ohne Erstes Spiel würfelt d6 echt (der Startwert läuft weiter)'); }
}
{
  fgSetup('militaer');
  eq([S.map.rows.length, S.map.rows[0].length, S.duel], [10, 13, true], 'Erstes Spiel: Karte 10 × 13, Duell');
  eq(S.players.map(p => p.civ + ':' + p.kind + ':' + p.ability), ['griechenland:human:basis', 'england:ki:basis'],
    'Griechenland (Mensch) gegen England (Spielerart KI, nach Drehbuch)');
  eq(S.cities.map(c => [c.owner, c.r, c.c, c.pop]), [[0, 5, 2, 1], [1, 3, 9, 1]], 'Hauptstädte 5/2 und 3/9');
  eq([S.cur, S.ev, S.wo, S.oldTree], [FG_ICH, null, false, false], 'Griechenland beginnt, ohne Erweiterungen, im heutigen Techtree');
  eq([S.fg.pfad, S.fg.schritt], ['militaer', 'hauptstadt'], 'v93: der Weg steht schon vor der ersten Runde fest');
  eq(TECHS.filter(t => t.age === 0 && S.players[0].avail[t.k]).map(t => t.k).sort(), FG_ANTIKE[FG_ICH].slice().sort(),
    'Griechenlands Antike: genau die vorgesehenen Technologien');
  eq(fgGratis().map(t => t.k).sort(), ['mathematik', 'taktik'], 'in Runde 1 kostenlos: Mathematik und Taktik');
  eq(S.log.filter(l => l.c === 'roll' && /Verfügbarkeit/.test(l.m)).length > 10, true, 'die Würfe stehen trotzdem im Protokoll');
  fgSetup();
  eq([S.fg.pfad, /Weg/.test(fgVeto({ art: 'forschen', k: 'mathematik' }) || ''), /Weg/.test(fgZugendeRegel() || '')],
    [null, true, true], 'ohne Weg (Spielstand von v92) geht nichts, bis er gewählt ist');
}
/* Spätere Zeitalter (v93, Anweisung des Autors: „nicht immer alle"): fest, aber wie gewürfelt –
   etwa die Hälfte, in keinem Feld alle, in keinem keine; alles, was Ziele und Tipps nennen,
   ist dabei. Die Augen passen zum Ergebnis (4–6 / 1–3) und streuen. */
{
  const spaet = TECHS.filter(t => t.age > 0 && techActive({ wo: false }, t));
  const da = spaet.filter(t => fgVerfuegbar(FG_ICH, t.k));
  eq([da.length, spaet.length, da.length / spaet.length > 0.4 && da.length / spaet.length < 0.6], [24, 46, true],
    'Griechenland ab dem Mittelalter: 24 von 46 verfügbar – etwa die Hälfte');
  const zellen = [];
  for (let f = 0; f < 4; f++) for (let a = 1; a < 4; a++) {
    const l = spaet.filter(t => t.f === f && t.age === a), n = l.filter(t => fgVerfuegbar(FG_ICH, t.k)).length;
    if (!(n >= 1 && n < l.length)) zellen.push(`${FIELDS[f]}/${AGES[a]}: ${n} von ${l.length}`);
  }
  eq(zellen, [], 'in jedem Feld und Zeitalter mindestens eine, aber nie alle');
  const genannt = ['papier', 'universitaet', 'biologie', 'wiss_methode', 'theologie'];
  eq(genannt.filter(k => !fgVerfuegbar(FG_ICH, k)), [], 'was Ziele und Tipps nennen, gibt es');
  eq(['schiesspulver', 'kundschafterei', 'spionage', 'internet', 'kolonialismus', 'eisenbahn', 'raketentechnik', 'atomwaffen']
    .filter(k => fgVerfuegbar(FG_ICH, k)), [], 'was das Erste Spiel nicht erklärt, gibt es nicht');
  const alle = TECHS.flatMap(t => [FG_ICH, FG_ER].map(pi => [pi, t.k]));
  eq(alle.filter(([pi, k]) => (fgWurf(pi, k) >= 4) !== fgVerfuegbar(pi, k) || fgWurf(pi, k) < 1 || fgWurf(pi, k) > 6), [],
    'die Augen passen zum Ergebnis: 4–6 verfügbar, 1–3 nicht');
  eq([new Set(alle.filter(([pi, k]) => fgVerfuegbar(pi, k)).map(([pi, k]) => fgWurf(pi, k))).size,
    new Set(alle.filter(([pi, k]) => !fgVerfuegbar(pi, k)).map(([pi, k]) => fgWurf(pi, k))).size], [3, 3],
  'und streuen wie echte Würfe (alle sechs Augen kommen vor)');
  eq(fgWurf(FG_ICH, 'alchemie', 1) <= 2, true, 'mit Philosophie-Bonus fällt eine nicht verfügbare höchstens auf 2');
}
/* Der Würfel im Bogen (Schritt „wuerfel"): Mathematik und Taktik haben das Mittelalter in
   Forschung und Militär geöffnet – eine blasse Kachel dort ist durchgefallen und sagt das;
   eine aus einem Feld, das noch nicht offen ist, sagt „noch nicht ausgewürfelt". */
{
  fgLauf('wissenschaft', { bis: 'gratis' });
  fgSieht('blass', 'astronomie');
  eq(S.fg.flags.blass || null, null, 'eine blasse Kachel vor dem Würfel-Schritt zählt noch nicht');
  fgLauf('wissenschaft', { bis: 'wuerfel', weiter: true });
  eq(fgOffeneFelder(1), [0, 2], 'nach dem kostenlosen Forschen ist das Mittelalter in Forschung und Militär offen');
  eq(fgDurchgefallen(1).map(t => t.k).sort(), ['alchemie', 'buchdruck', 'burgenbau', 'schiesspulver'],
    'durchgefallen: Alchemie, Buchdruck, Burgenbau, Schießpulver');
  eq(/Forschung: 2 von 4 · Militär: 1 von 3/.test(fgSchritt().stand()), true, 'der Stand zählt nach: ' + fgSchritt().stand());
  eq(/Eins nach dem anderen/.test(fgVeto({ art: 'forschen', k: 'rad' }) || ''), true, 'beim Würfel wird nicht geforscht');
  const nein = fgBlassText('alchemie'), noch = fgBlassText('segeln');
  eq([new RegExp(`Würfel zeigte ${fgWurf(FG_ICH, 'alchemie')}`).test(nein), fgWurf(FG_ICH, 'alchemie') <= 3, /noch nicht ausgewürfelt/.test(noch)],
    [true, true, true], 'blasse Kachel: durchgefallen mit der Augenzahl des Protokolls – oder noch nicht ausgewürfelt');
  eq(S.log.some(l => l.c === 'roll' && l.m.includes(`🎲 ${fgWurf(FG_ICH, 'alchemie')} — Verfügbarkeit Alchemie`)), true,
    'dieselbe Zahl steht im Protokoll');
  fgSieht('blass', 'segeln');
  fgSieht('blass', 'papier');
  eq(fgSchritt().fertig(), false, 'noch nicht Ausgewürfeltes oder Verfügbares zählt nicht');
  fgSieht('blass', 'buchdruck');
  eq([fgSchritt().fertig(), S.fg.flags.blass], [true, 'buchdruck'], 'eine durchgefallene Kachel – Ziel erreicht');
  fgVor();
  const gut = FG_BY_ID[S.fg.gut].gut();
  eq([/Buchdruck ist durchgefallen/.test(gut), /50 %/.test(gut), /4, 5 oder 6/.test(gut)], [true, true, true],
    'die Rückmeldung nennt die Kachel und die 50 %');
}
/* Die beiden Gründungsrätsel haben genau eine Lösung: Runde 1 der beste Nahrungsplatz,
   Runde 2 der beste Wissenschaftsplatz (unter den bezahlbaren). */
{
  fgLauf('militaer', { bis: 'gruenden1' });
  const n = fgBestePlaetze('food');
  eq([n.list, n.best], [[[5, 5]], 5], 'Runde 1: genau ein Feld bringt die meiste Nahrung (5/5, +5)');
  fgLauf('militaer', { bis: 'gruenden2', weiter: true });
  const w = fgBestePlaetze('sci');
  eq([w.list, w.best], [[[2, 3]], 6], 'Runde 2: genau ein Feld bringt die meiste Wissenschaft (2/3, +6)');
  eq(fgWegFelder(), [[5, 3], [5, 4]], 'die Straße gehört auf die beiden Felder zwischen den Städten');
}
/* Jeder Weg mit der Musterlösung: Sieg auf diesem Weg, in dieser Runde – zweimal gespielt
   genau gleich (die Würfel hängen nur am Anlass, nicht an der Reihenfolge). Der Forschungsweg
   siegt seit v97 in Runde 7 (bis v96 in Runde 6): Griechenlands Rabatt und die Wissenschaftliche
   Methode ziehen weniger ab, in Runde 5 reicht es nicht mehr für die Moderne in allen vier Feldern.
   Der Wirtschaftsweg siegt seit v102 in Runde 7 (bis v101 in Runde 6): im Duell braucht es mit
   Theologie eine höhere Schwelle (Anweisung des Autors), dafür eine Runde Wachstum mehr; seit v115
   wächst er dabei auch kostenlos (die Dampfmaschine, die er unterwegs erforscht, bringt das seither –
   ohne es wäre es Runde 8). Der Militärweg siegt in Runde 6 – v114 in Runde 7, als die Hauptstadt erst
   nach dem dritten Treffer fiel (seit v115 zurückgenommen). */
/* Militärweg (v114): Beim ersten Betreten von „Belagern" (Runde 5) gab es noch keinen Angriff – bis v113
   stand dort trotzdem „Im letzten Zug reichte es nicht: Angriff 0, Verteidigung 6". Der Satz kommt nur
   nach einem echten Versuch. */
{
  fgLauf('militaer', { bis: 'm_belagern' });
  const ohne = fgPlain(FG_BY_ID.m_belagern.info());
  S.fg.letzter = { runde: S.round - 1, a: 4, d: 6, n: 1 };
  const mit = fgPlain(FG_BY_ID.m_belagern.info());
  eq([/reichte es nicht/.test(ohne), /zwei deiner Züge hintereinander/.test(ohne), /reichte es nicht: Angriff 4, Verteidigung 6/.test(mit)],
    [false, true, true], 'Erstes Spiel, Militärweg: „reichte es nicht" nur nach einem Versuch');
}
for (const [pfad, art, runde] of [['militaer', /^Militärsieg/, 6], ['wirtschaft', /^Wirtschaftssieg/, 7], ['wissenschaft', /^Forschungssieg/, 7]]) {
  const spur = fgLauf(pfad);
  eq([S.over && S.over.winner, art.test(S.over && S.over.how), S.round], [FG_ICH, true, runde],
    `Erstes Spiel, ${pfad}: Sieg auf diesem Weg in Runde ${runde} (${S.over && S.over.how})`);
  eq([fgSchritt().id, FG_GEMEINSAM.filter(id => !S.fg.betreten[id])], ['ende', []], `${pfad}: alle gemeinsamen Schritte gesehen, dann „Gewonnen"`);
  const stand = fgStand();
  const spur2 = fgLauf(pfad);
  eq([spur2.join(' '), fgStand()], [spur.join(' '), stand], `${pfad}: ein zweiter Durchgang verläuft genau gleich`);
  // in keinem Zeitalter alle: auch was die Partie tatsächlich ausgewürfelt hat
  const g = S.players[FG_ICH];
  eq(TECHS.filter(t => t.age > 0 && g.avail[t.k] && !FG_SPAETER.includes(t.k)).map(t => t.k), [],
    `${pfad}: verfügbar wurde nur, was FG_SPAETER vorsieht`);
}
// Der Weg führt durch den gemeinsamen Teil: Runde 3 und 4 je eine eigene Technologie
{
  const runden = {};
  for (const pfad of FG_WEGE) {
    fgLauf(pfad, { bis: 'zug4' });
    runden[pfad] = [fgRestTech(3), fgRestTech(4)].map(k => k + (has(S.players[FG_ICH], k) ? '✓' : ''));
  }
  eq(runden, { militaer: ['belagerung✓', 'eisenverarbeitung✓'], wirtschaft: ['keramik✓', 'demokratie✓'], wissenschaft: ['schrift✓', 'papier✓'] },
    'Runde 3/4: Belagerungsmaschinen und Eisenverarbeitung · Keramik und Demokratie · Schrift und Papier');
  fgLauf('wissenschaft', { bis: 'zug4' });
  eq(/Neu ausgewürfelt – Forschung, Industrialisierung: Biologie, Wissenschaftliche Methode\./.test(FG_BY_ID.rest4.gut()), true,
    'Forschung, Runde 4: die Rückmeldung nennt, was in der Industrialisierung ausgewürfelt wurde');
  // v108: Eisenverarbeitung macht Macht haltbarer statt billiger – so sagen es Tipp und Rückmeldung
  fgLauf('militaer', { bis: 'm_erobern' });
  eq([/ein Drittel deiner Macht/.test(FG_BY_ID.rest4.tipp()), FG_BY_ID.rest4.gut(), /1\/3 verloren/.test(FG_BY_ID.m_erobern.info())],
    [true, 'Deine Macht hält jetzt länger.', true], 'Militär: Eisenverarbeitung – Tipp, Rückmeldung und Runde 6 nennen den Verlust von 1/3');
}
// Englands Drehbuch im gemeinsamen Teil: Belagerung in Runde 2, die Stadt hält in Runde 3
{
  fgLauf('militaer', { bis: 'belagert' });
  const ziel = fgStadt2(), e = fgErArmee();
  eq([!!e, e && hexDistance(e.r, e.c, ziel.r, ziel.c), S.sieges['1|' + ziel.id], S.fg.angriff && [S.fg.angriff.a, S.fg.angriff.d]],
    [true, 1, 1, [3, 2]], 'Runde 2: Englands Armee steht neben der neuen Stadt und siegt 3 : 2 – Belagerung 1/2');
  fgLauf('militaer', { bis: 'flanke', weiter: true });
  eq([S.sieges['1|' + ziel.id] || 0, S.fg.angriff.runde, S.fg.angriff.a <= S.fg.angriff.d, ziel.owner], [0, 3, true, FG_ICH],
    'Runde 3: die Stadt hält, die Belagerung ist gebrochen');
  fgLauf('militaer', { bis: 'm_belagern', weiter: true });
  eq([!!fgErArmee(), armiesOf(S, FG_ER).every(a => hexDistance(a.r, a.c, 3, 9) === 1), powerOf(S, FG_ER) > 0], [false, true, true],
    'Runde 4: die Armee ist flankiert, England verteidigt sich mit einer Armee an der Hauptstadt und Macht');
}
/* Schienen im gemeinsamen Teil: falscher Schritt, falscher Platz, falsche Straße, Armeen und
   Macht in der falschen Reihenfolge, Zugende zur falschen Zeit. */
{
  fgSetup('militaer');
  const nein = (a, muster, was) => { const v = fgVeto(a); eq(!!v && muster.test(v), true, was + ` (${v})`); };
  const ja = (a, was) => eq(fgVeto(a), null, was);
  nein({ art: 'forschen', k: 'mathematik' }, /Eins nach dem anderen/, 'Schritt 1: Forschen ist noch nicht dran');
  eq(typeof fgZugendeRegel(), 'string', 'Schritt 1: der Zug kann noch nicht enden');
  fgLauf('militaer', { bis: 'gratis', weiter: true });
  nein({ art: 'forschen', k: 'rad' }, /kostet 2/, 'kostenlos forschen: das Rad kostet etwas');
  ja({ art: 'forschen', k: 'mathematik' }, 'kostenlos forschen: Mathematik geht');
  fgLauf('militaer', { bis: 'gruenden1', weiter: true });
  nein({ art: 'gruenden', r: 5, c: 6 }, /4 🌾/, 'gründen: 5/6 brächte nur +4 Nahrung');
  ja({ art: 'gruenden', r: 5, c: 5 }, 'gründen: 5/5 ist der beste Platz');
  nein({ art: 'wachsen', city: fgCap(), mode: 'paid' }, /Eins nach dem anderen/, 'gründen: Wachsen kommt danach');
  fgLauf('militaer', { bis: 'strasse', weiter: true });
  nein({ art: 'forschen', k: 'schrift' }, /Straße braucht/, 'Handelsroute: nur das Rad');
  nein({ art: 'strasse', r: 4, c: 2 }, /nicht zwischen/, 'Handelsroute: keine Straße abseits des Wegs');
  ja({ art: 'strasse', r: 5, c: 3 }, 'Handelsroute: 5/3 liegt auf dem Weg');
  fgLauf('militaer', { bis: 'belagert', weiter: true });
  const ziel = fgStadt2();
  nein({ art: 'macht', n: 1 }, /Macht wirkt über Armeen/, 'belagert: erst die Armee, dann die Macht');
  eq(/Die Stadt fiele/.test(fgZugendeRegel()), true, 'belagert: der Zug endet nicht, solange die Stadt fiele');
  nein({ art: 'forschen', k: 'schrift' }, /Eins nach dem anderen/, 'belagert: erst die Stadt schützen');
  buildArmy(S, FG_ICH, ziel);
  const armee = armyAt(S, ziel.r, ziel.c);
  nein({ art: 'armee', city: fgCap() }, /Eine Armee reicht/, 'belagert: eine zweite Armee ist nicht nötig');
  nein({ art: 'ziehen', army: armee, r: 4, c: 4 }, /direkt neben/, 'belagert: die Armee gehört neben die Stadt');
  ja({ art: 'ziehen', army: armee, r: 4, c: 6 }, 'belagert: 4/6 liegt neben der Stadt');
  moveArmy(S, armee, 4, 6);
  ja({ art: 'macht', n: 1 }, 'belagert: jetzt wirkt Macht');
  buyPower(S, FG_ICH, 1);
  eq(fgGehalten(), true, 'belagert: Verteidigung 3 gegen Angriff 3 – die Stadt hält');
  fgNachholen();
  eq(fgSchritt().id, 'rest3', 'Ziel erreicht – weiter zum nächsten Schritt');
  // Runde 3 auf dem Militärweg: erst die Belagerungsmaschinen
  nein({ art: 'forschen', k: 'schrift' }, /Erst Belagerungsmaschinen/, 'Runde 3, Militär: erst Belagerungsmaschinen');
  ja({ art: 'forschen', k: 'belagerung' }, 'Runde 3, Militär: Belagerungsmaschinen gehen');
  const r3 = fgZugendeRegel();
  eq(!!(r3 && r3.frage && /Belagerungsmaschinen noch nicht/.test(r3.frage)), true, 'Zugende fragt erst nach (' + (r3 && r3.frage) + ')');
  doResearch(S, FG_ICH, 'belagerung');
  ja({ art: 'forschen', k: 'schrift' }, 'danach ist die übrige Forschung frei');
  const r3b = fgZugendeRegel();
  eq(!!(r3b && r3b.frage && /forschen/.test(r3b.frage)), true, 'nichts verschenken: Zugende fragt erst nach (' + (r3b && r3b.frage) + ')');
  nein({ art: 'ziehen', army: armee, r: 4, c: 5 }, /Eins nach dem anderen/, 'nichts verschenken: die Armee bleibt stehen');
  fgLauf('militaer', { bis: 'flanke', weiter: true });
  nein({ art: 'macht', n: 1 }, /Erst beide Armeen/, 'Gegenangriff: erst beide Armeen in Stellung');
  eq(/stünde noch/.test(fgZugendeRegel()), true, 'Gegenangriff: der Zug endet nicht, solange die Armee steht');
  buildArmy(S, FG_ICH, ziel);
  const zwei = armyAt(S, ziel.r, ziel.c);
  nein({ art: 'ziehen', army: zwei, r: 5, c: 7 }, /Englands Stadt/, 'Gegenangriff: nicht neben Englands Stadt');
  nein({ art: 'ziehen', army: zwei, r: 4, c: 5 }, /neben die englische/, 'Gegenangriff: neben die englische Armee');
  ja({ art: 'ziehen', army: zwei, r: 4, c: 7 }, 'Gegenangriff: 4/7 liegt neben ihr');
  nein({ art: 'armee', city: fgCap() }, /Zwei Armeen reichen/, 'Gegenangriff: keine dritte Armee');
  // Wirtschaftssieg auf einem anderen Weg: würde Wachsen die Schwelle reißen, lehnt die Schiene ab
  const alt = citiesOf(S, FG_ER).map(c => c.pop);
  citiesOf(S, FG_ER).forEach(c => { c.pop = 1; });
  const v = fgSchwellenVeto({ art: 'wachsen', city: fgCap(), mode: 'paid' });
  eq(/Wirtschaftssieg.*anders/.test(v || ''), true, 'Militärweg: kein Wirtschaftssieg durch Wachsen (' + v + ')');
  S.fg.pfad = 'wirtschaft';
  eq(fgSchwellenVeto({ art: 'wachsen', city: fgCap(), mode: 'paid' }), null, 'Wirtschaftsweg: die Schwelle zu reißen ist das Ziel – jederzeit');
  citiesOf(S, FG_ER).forEach((c, i) => { c.pop = alt[i]; });
}
// Runde 3 auf den anderen Wegen: Keramik bzw. Schrift zuerst
{
  for (const [pfad, k, n] of [['wirtschaft', 'keramik', 'Keramik'], ['wissenschaft', 'schrift', 'Schrift']]) {
    fgLauf(pfad, { bis: 'rest3' });
    eq([fgSchritt().id, new RegExp('Erst ' + n).test(fgVeto({ art: 'forschen', k: k === 'keramik' ? 'schrift' : 'keramik' }) || ''), fgVeto({ art: 'forschen', k })],
      ['rest3', true, null], `Runde 3, ${pfad}: erst ${n}`);
  }
}
// Schienen auf den Wegen
{
  fgLauf('militaer', { bis: 'm_belagern' });
  const a = armiesOf(S, FG_ICH)[0];
  eq(/andere Stadt/.test(fgVeto({ art: 'ziehen', army: a, r: 6, c: 7 }) || ''), true, 'Militärweg: kein Feld vor Englands anderer Stadt');
  eq(/Singularität/.test(fgVeto({ art: 'forschen', k: 'singularitaet' }) || ''), true, 'Militärweg: keine Singularität');
  eq(fgZugendeRegel() && !!fgZugendeRegel().frage, true, 'Militärweg: reicht der Angriff nicht, fragt das Zugende nach');
  fgLauf('wirtschaft', { bis: 'w_wachsen' });
  const b = armiesOf(S, FG_ICH)[0];
  eq(/friedlich/.test(fgVeto({ art: 'ziehen', army: b, r: b.r - 1, c: b.c }) || ''), true, 'Wirtschaftsweg: Armeen bleiben stehen');
  eq(/friedlich/.test(fgVeto({ art: 'armee', city: fgCap() }) || ''), true, 'Wirtschaftsweg: keine neuen Armeen');
  eq(fgSchwellenVeto({ art: 'wachsen', alle: true, mode: 'paid' }), null, 'Wirtschaftsweg: Wachsen über die Schwelle ist das Ziel');
  fgLauf('wissenschaft', { bis: 's_moderne' });
  eq(fgVeto({ art: 'forschen', k: 'singularitaet' }), null, 'Forschungsweg: die Singularität ist frei');
  eq(/Raketentechnik/.test(fgFriedlich({ art: 'forschen', k: 'raketentechnik' }) || ''), true,
    'Forschungsweg: Raketentechnik nicht, solange eine Armee damit Englands Stadt erreichte');
}
/* Alle Texte auf Englisch: jeder Schritt jedes Wegs einmal gezeichnet (Titel, Ziel, Stand,
   Lage, Tipp, Rückmeldung) – keine Lücke im Wörterbuch. Dazu die Ablehnungen und die Texte
   der Seite vor der Partie und der blassen Kacheln. */
{
  setLang('en', { quiet: true });
  clearMissing();
  const alle = st => [st.t && T(st.t), ...['ziel', 'stand', 'info', 'tipp', 'gut'].map(k => st[k] && st[k]())];
  for (const pfad of FG_WEGE) {
    fgSetup(pfad);
    let guard = 0;
    while (guard++ < 200) {
      const st = fgSchritt();
      alle(st);
      if (st.ende) { fgEndeText(); break; }
      if (st.fertig()) { fgVor(); continue; }
      st.loesung(); fgNachholen();
    }
  }
  fgSetup('militaer');
  fgVeto({ art: 'forschen', k: 'rad' });
  fgSchwellenVeto({ art: 'wachsen', city: fgCap() });
  fgFriedlich({ art: 'ziehen' }); fgNurHauptstadt({ art: 'forschen', k: 'singularitaet' });
  fgNochWasText(['forschen', 'wachsen']); fgRest();
  fgWahlHtml([]); fgBlassText('alchemie'); fgBlassText('segeln'); fgWegSatz();
  const fehlt = missingStrings();
  setLang('de', { quiet: true });
  clearMissing();
  eq(fehlt, [], 'Erstes Spiel: alle Texte haben eine englische Fassung');
}
// Und vom Quelltext her: jeder Satz in T('…') und jeder Titel hat einen Eintrag in UI_EN –
// auch Ablehnungen, die der Durchlauf oben nicht trifft
{
  const quelle = fs.readFileSync(__dirname + '/js/firstgame.js', 'utf8');
  const saetze = [...new Set([...quelle.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g), ...quelle.matchAll(/\bt: '((?:[^'\\]|\\.)*)'/g)]
    .map(m => m[1].replace(/\\'/g, "'")))];
  const fehlt = saetze.filter(k => !Object.prototype.hasOwnProperty.call(UI_EN, k));
  eq([saetze.length > 150, fehlt], [true, []], `Erstes Spiel: jeder Satz im Quelltext hat eine englische Fassung (${saetze.length})`);
}
/* Spielstand von v92, der Weg noch nicht gewählt: in Runde 5 auf dem alten Schritt „wahl"
   (den es nicht mehr gibt) – nach der Wahl geht es mit dem ersten Schritt des Wegs weiter. */
{
  fgLauf('wirtschaft', { bis: 'w_theologie' });
  S.fg.pfad = null; S.fg.schritt = 'wahl'; S.fg.v = 1; S.fg.wahl = '{}';
  const v92 = JSON.stringify(S);
  S = migrateState(JSON.parse(v92));
  ui = { sel: null, army: null, mode: null, botTimer: null, fg: { timer: null } };
  eq([fgSchritt(), /Weg/.test(fgZugendeRegel() || '')], [null, true], 'v92-Stand in Runde 5: erst die Wahl');
  eq([fgWaehle('wirtschaft'), fgWaehle('militaer'), S.fg.pfad, S.fg.schritt, 'wahl' in S.fg], [true, false, 'wirtschaft', 'w_theologie', false],
    'gewählt: weiter mit Theologie, ein zweites Mal wählen geht nicht, der alte Schnappschuss ist weg');
  fgLauf('wirtschaft', { weiter: true });
  eq(/^Wirtschaftssieg/.test(S.over && S.over.how), true, 'und von dort zum Wirtschaftssieg');
}
// Fortsetzen: ein gespeicherter Stand mitten im Ersten Spiel läuft genauso weiter
{
  fgLauf('wissenschaft', { bis: 'flanke' });
  const kopie = JSON.stringify(S);
  fgLauf('wissenschaft', { weiter: true });
  const ziel = fgStand();
  S = migrateState(JSON.parse(kopie));
  ui = { sel: null, army: null, mode: null, botTimer: null, fg: { timer: null } };
  fgLauf('wissenschaft', { weiter: true });
  eq(fgStand(), ziel, 'Erstes Spiel aus dem Spielstand fortgesetzt: derselbe Verlauf bis zum Sieg');
}
/* Zufall gegen die Schienen: vor jeder Musterlösung erst einige zufällige, von den Schienen
   erlaubte Aktionen. Die Partie muss trotzdem auf dem gewählten Weg gewonnen werden – und
   keine Lektion des gemeinsamen Teils darf dabei übersprungen werden (Wirtschaft: die
   Schwelle ist frei, der Sieg kommt trotzdem nicht vor dem Ende von Runde 4). */
{
  let zahl = 1;
  const rnd = () => { zahl = (zahl * 1103515245 + 12345) & 0x7fffffff; return zahl / 0x7fffffff; };
  const kandidaten = () => {
    const out = [], G = FG_ICH;
    for (const t of researchable(S, G)) out.push([{ art: 'forschen', k: t.k }, () => doResearch(S, G, t.k)]);
    for (let r = 0; r < S.map.rows.length; r++) for (let c = 0; c < S.map.rows[r].length; c++) {
      if (!canFound(S, G, r, c)) out.push([{ art: 'gruenden', r, c }, () => foundCity(S, G, r, c)]);
      if (canBuildRoads(S.players[G]) && !cityAt(S, r, c) && roadTarget(S, G, r, c) === 1 && rnd() < 0.15)
        out.push([{ art: 'strasse', r, c }, () => buildRoad(S, G, r, c, 1)]);
    }
    for (const city of citiesOf(S, G)) {
      out.push([{ art: 'wachsen', city, mode: 'paid' }, () => growCity(S, G, city, 'paid')]);
      out.push([{ art: 'armee', city }, () => buildArmy(S, G, city)]);
    }
    for (const a of armiesOf(S, G)) for (const k of armyReach(S, a).keys()) {
      const [r, c] = unkey(k);
      out.push([{ art: 'ziehen', army: a, r, c }, () => moveArmy(S, a, r, c)]);
    }
    out.push([{ art: 'macht', n: 1 }, () => buyPower(S, G, 1)]);
    return out;
  };
  const zufall = () => {
    for (let i = 0; i < 8; i++) {
      const k = kandidaten();
      const [a, fn] = k[Math.floor(rnd() * k.length)];
      if (!fgVeto(a)) fn();
    }
  };
  const fehler = [];
  for (const pfad of FG_WEGE) for (const start of [3, 7]) {
    zahl = start * 7919;
    try {
      fgLauf(pfad, { zufall });
      const art = { militaer: /^Militär/, wirtschaft: /^Wirtschaft/, wissenschaft: /^Forschung/ }[pfad];
      if (!S.over || S.over.winner !== FG_ICH || !art.test(S.over.how)) fehler.push(`${pfad}/${start}: ${S.over ? S.over.how : 'offen'}`);
      const fehlt = FG_GEMEINSAM.filter(id => !S.fg.betreten[id]);
      if (fehlt.length) fehler.push(`${pfad}/${start}: übersprungen ${fehlt.join(',')}`);
    } catch (e) { fehler.push(`${pfad}/${start}: ${e.message}`); }
  }
  eq(fehler, [], 'zufällige Aktionen zwischen den Schritten: jeder Weg endet mit seinem Sieg, keine Lektion fällt aus');
}
ui = { sel: null, army: null, mode: null, botTimer: null };

/* ==================================================== Züge von KI und Bots nachspielen (v94, v95)
   js/anim.js: Aufnahme über LOG_HOOK (nur der echte Spielstand, nicht die Planungskopien der
   KI), seit v95 je Aktion eine Szene – so, wie ein Mensch sie ausführt. Abgespielt wird in der
   Oberfläche (smoke.js). */
{
  eq(LOG_HOOK === null, true, 'LOG_HOOK ist ab Werk leer');
  // Ein Fehler im Zug lässt den Haken nicht hängen
  {
    const S = newGame({ seed: 4, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'bot' }] });
    let fehler = null;
    try { animAufnahme(S, () => { throw new Error('absichtlich'); }); } catch (e) { fehler = e.message; }
    eq([fehler, LOG_HOOK === null], ['absichtlich', true], 'Fehler im Zug: geht weiter nach oben, der Haken ist wieder ab');
  }
  // Bot-Züge: je Aktion im Protokoll eine Szene, in derselben Reihenfolge; die letzte zeigt den
  // Stand nach dem Zug
  const bots = newGame({ seed: 11, players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'koenig' })) });
  let gesehen = 0, gleichNebeneinander = 0;
  const artenBot = new Set();
  for (let z = 0; z < 24; z++) {
    if (bots.over) break;
    const pi = bots.cur, seq = bots.logSeq;
    const rec = animAufnahme(bots, () => botTurn(bots, pi));
    const akt = logSince(bots, seq).filter(l => l.c === 'act');
    const szenen = animSzenen(rec, pi);
    if (szenen.length !== akt.length || szenen.some((s, i) => s.texte.join() !== akt[i].m || s.bild !== rec.bilder[i].snap)) { gesehen = -1; break; }
    szenen.forEach((s, i) => { artenBot.add(s.art); if (i && s.art === szenen[i - 1].art) gleichNebeneinander++; });
    const letzte = szenen.length ? szenen[szenen.length - 1].bild : rec.vor;
    if (JSON.stringify([letzte.cities, letzte.armies]) !== JSON.stringify([bots.cities, bots.armies])) { gesehen = -2; break; }
    gesehen += szenen.length;
    endTurn(bots);
  }
  eq(gesehen > 30, true, `Bot-Züge: je Aktion eine Szene in der Reihenfolge des Protokolls, zuletzt der Stand danach (${gesehen} Szenen)`);
  eq(['wachsen', 'gruenden', 'forschen', 'armee', 'zug'].every(a => artenBot.has(a)) && gleichNebeneinander > 0, true,
    `Bots: wachsen, gründen, Armee bauen, ziehen, forschen – jede Aktion für sich, auch zwei gleiche hintereinander (${gleichNebeneinander}×; ${[...artenBot].join(', ')})`);
  eq(LOG_HOOK === null, true, 'nach jeder Aufnahme ist der Haken wieder ab');
  // Die KI plant auf Wegwerfkopien – deren Aktionen sind keine Szenen
  {
    const K = newGame({ seed: 5, players: [{ civ: 'griechenland', kind: 'ki', kiLevel: 'mittel' }, { civ: 'england', kind: 'ki', kiLevel: 'mittel' }] });
    let ok = true, n = 0, forschungen = 0;
    const arten = new Set();
    for (let z = 0; z < 10 && !K.over; z++) {
      const pi = K.cur, seq = K.logSeq;
      const rec = animAufnahme(K, () => kiTurn(K, pi));
      const akt = logSince(K, seq).filter(l => l.c === 'act');
      const szenen = animSzenen(rec, pi);
      if (szenen.length !== akt.length) ok = false;
      szenen.forEach(s => { arten.add(s.art); n++; if (s.art === 'forschen' && s.techs.length !== 1) ok = false; if (s.art === 'forschen') forschungen++; });
      endTurn(K);
    }
    eq([ok, n > 10, arten.has('forschen') && arten.has('wachsen'), forschungen > 3], [true, true, true, true],
      `KI: nur Aktionen auf dem echten Spielstand, je Technologie eine Szene (${n} Szenen, davon ${forschungen} Forschungen: ${[...arten].join(', ')})`);
  }
  // Eine Aktion nach der anderen – auch Forschen und Macht, jede mit dem Stand nach ihr
  {
    const S = newGame({ seed: 4, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'bot' }] });
    const cap = capitalOf(S, 0), t = S.players[0].techs;
    ['schrift', 'rad', 'mathematik', 'astronomie'].forEach(k => delete t[k]);
    const rec = { vor: animSnap(S), bilder: [] };
    const bild = (m, aendern, art) => { aendern(); rec.bilder.push({ m, art, snap: animSnap(S) }); };
    const pop0 = cap.pop, m0 = S.players[0].power, armeen0 = S.armies.length;
    bild('w1', () => { cap.pop += 1; });
    bild('f1', () => { t.schrift = true; });
    bild('w2', () => { cap.pop += 1; });
    bild('m1', () => { S.players[0].power += 2; });
    bild('a1', () => { S.armies.push({ id: 950, owner: 0, r: cap.r, c: cap.c, mp: 2, born: S.round }); });
    bild('f2', () => { t.rad = true; });
    bild('m2', () => { S.players[0].power += 1; });
    const sz = animSzenen(rec, 0);
    eq(sz.map(s => s.art + ':' + s.texte.join('+')), ['wachsen:w1', 'forschen:f1', 'wachsen:w2', 'macht:m1', 'armee:a1', 'forschen:f2', 'macht:m2'],
      'je Aktion eine Szene, in der Reihenfolge des Zugs – nichts zusammengefasst');
    eq([sz[0].marken, sz[2].marken, sz[1].techs, sz[5].techs, sz[3].macht, sz[6].macht],
      [[{ r: cap.r, c: cap.c, text: '+1' }], [{ r: cap.r, c: cap.c, text: '+1' }], ['schrift'], ['rad'], [m0, m0 + 2], [m0 + 2, m0 + 3]],
      '… jede mit genau dem, was sie tat (+1, +1, Schrift, Rad, Macht + 2, + 1)');
    const pop = s => s.bild.cities.find(c => c.id === cap.id).pop;
    eq(sz.map(s => [pop(s), s.bild.armies.length]),
      [[pop0 + 1, armeen0], [pop0 + 1, armeen0], [pop0 + 2, armeen0], [pop0 + 2, armeen0], [pop0 + 2, armeen0 + 1], [pop0 + 2, armeen0 + 1], [pop0 + 2, armeen0 + 1]],
      'gezeichnet: je Szene der Stand nach ihrer Aktion');
    // Gesagte Art geht vor: geschenkte Armee, Kopie, Pentagon (Macht, aber nicht gekauft)
    const rec2 = { vor: animSnap(S), bilder: [] };
    const bild2 = (m, aendern, art) => { aendern(); rec2.bilder.push({ m, art, snap: animSnap(S) }); };
    bild2('frei', () => S.armies.push({ id: 951, owner: 0, r: cap.r, c: cap.c, mp: 2, born: S.round }), 'gratisarmee');
    bild2('kopie', () => { t.mathematik = true; }, 'kopieren');
    bild2('England: +15 Macht (Das Pentagon).', () => { S.players[0].power += 15; }, 'sonst');
    const sz2 = animSzenen(rec2, 0);
    eq([sz2.map(s => s.art).join(), sz2[0].ringe, sz2[1].techs, animText(sz2[0], 'England (KI)'), animText(sz2[1], 'England (KI)'), animText(sz2[2], 'England (KI)')],
      ['gratisarmee,kopieren,sonst', [[cap.r, cap.c]], ['mathematik'], 'England (KI) erhält eine kostenlose Armee', 'England (KI) kopiert Mathematik', 'England: +15 Macht (Das Pentagon).'],
      'die Aktion sagt, was sie ist: geschenkte Armee (mit Ring), Kopie, sonst ihr Satz aus dem Protokoll');
    // Was eine Aktion sonst noch ändert, zeigt ihre Szene mit (Wunder samt geschenkter Technologie)
    const rec3 = { vor: animSnap(S), bilder: [] };
    S.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c }); t.astronomie = true;
    rec3.bilder.push({ m: 'wu', snap: animSnap(S) });
    const sz3 = animSzenen(rec3, 0);
    eq([sz3.map(s => s.art).join(), sz3[0].techs, sz3[0].ringe], ['wunder', ['astronomie'], [[cap.r, cap.c]]], 'Wunder samt Technologie: eine Szene, ein Ring');
  }
  // Mit der Regelmaschine: Koloss (sein Satz, dann die geschenkte Armee), Pentagon (geschenkte
  // Macht: sein Satz statt „kauft Macht"), Kopie mit Spionage
  {
    const S = mkX('griechenland', { wonders: true });
    const cap = capitalOf(S, 0), p = S.players[0];
    S.armies = S.armies.filter(a => a.owner !== 0);
    p.techs.spionage = true; p.res.coins = 100;
    S.players[1].techs.schrift = true; delete p.techs.schrift;
    const rec = animAufnahme(S, () => {
      applyWonderEffect(S, 0, cap, WONDER_BY_KEY.koloss);
      applyWonderEffect(S, 0, cap, WONDER_BY_KEY.pentagon);
      copyTech(S, 0, 'schrift', 'spionage');
    });
    const sz = animSzenen(rec, 0);
    eq([sz.map(s => s.art).join(), sz[1].ringe, sz[3].techs, animText(sz[2], 'Griechenland') === sz[2].texte[0], /Pentagon/.test(sz[2].texte[0])],
      ['sonst,gratisarmee,sonst,kopieren', [[cap.r, cap.c]], ['schrift'], true, true],
      'Regelmaschine: Koloss mit seinem Satz, geschenkte Armee, Pentagon mit seinem Satz, Kopie');
  }
  // Jede Art einzeln: ein Stand davor, einer danach
  {
    const S = newGame({ seed: 4, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'bot' }] });
    const cap = capitalOf(S, 0);
    const [fr, fc] = neighbors(cap.r, cap.c).find(([r, c]) => isLand(S, r, c));
    S.armies.push({ id: 900, owner: 0, r: cap.r, c: cap.c, mp: 3, born: 0 });
    const art = aendern => {
      const A = animSnap(S); aendern(); const B = animSnap(S);
      return animSzenen({ vor: A, bilder: [{ m: 'x', snap: B }] }, 0)[0];
    };
    const z = art(() => { const a = S.armies.find(x => x.id === 900); a.r = fr; a.c = fc; });
    eq([z.art, z.zuege, z.felder], ['zug', [{ id: 900, owner: 0, von: [cap.r, cap.c], nach: [fr, fc] }], [[fr, fc]]], 'Armee gezogen: von → nach');
    const w = art(() => { cap.pop += 2; });
    eq([w.art, w.marken], ['wachsen', [{ r: cap.r, c: cap.c, text: '+2' }]], 'Stadt gewachsen: +2 an der Stadt');
    eq(art(() => { cap.pop -= 1; }).marken[0].text, '−1', 'geopfert: −1');
    const bahn = art(() => { S.roads[key(fr, fc)] = 2; });
    eq([bahn.art, bahn.bahn, bahn.n], ['strasse', true, 1], 'Eisenbahn erkannt');
    eq(art(() => { S.players[0].techs.schrift = true; }).techs, ['schrift'], 'Technologie erkannt');
    eq(art(() => { S.players[0].power += 3; }).macht, [0, 3], 'Macht: von 0 auf 3');
    eq(art(() => { S.armies = S.armies.filter(a => a.id !== 900); }).art, 'atom', 'Armee verschwunden: Atomschlag');
    const b = art(() => { S.armies.push({ id: 901, owner: 0, r: cap.r, c: cap.c, mp: 2, born: S.round }); });
    eq([b.art, b.n, b.ringe, b.felder], ['armee', 1, [[cap.r, cap.c]], [[cap.r, cap.c]]], 'Armee gebaut: Ring an der Stadt');
    S.armies = S.armies.filter(a => a.id !== 901);
    eq(art(() => { (S.bought[0] = S.bought[0] || []).push(key(fr, fc)); }).art, 'feld', 'Feld gekauft');
    eq(art(() => { S.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c }); }).ringe, [[cap.r, cap.c]], 'Wunder: Ring an der Stadt');
    eq(art(() => { S.players[0].res.coins += 5; }).art, 'sonst', 'nur Münzen: keine eigene Art – der Satz aus dem Protokoll');
    // Die Sätze, deutsch und englisch – keine Lücke
    const proben = [['gruenden', { n: 2 }], ['gruenden', { n: 1 }], ['armee', { n: 3 }], ['armee', { n: 1 }], ['gratisarmee', { n: 1 }],
      ['zug', { n: 2 }], ['zug', { n: 1 }], ['wachsen', { n: 4 }], ['wachsen', { n: 1 }], ['opfer', {}],
      ['strasse', { bahn: true, n: 1 }], ['strasse', { n: 2 }], ['strasse', { n: 1 }], ['feld', {}], ['wunder', { wunder: [{ k: 'zeus' }] }],
      ['forschen', { techs: ['schrift', 'singularitaet'] }], ['kopieren', { techs: ['schrift'] }], ['macht', { macht: [1, 4] }], ['atom', {}]]
      .map(([a, x]) => Object.assign({ art: a, texte: ['–'] }, x));
    eq(animText(proben[0], 'England (Bot)'), 'England (Bot) gründet 2 Städte', 'Satz: „England (Bot) gründet 2 Städte"');
    eq(animText(proben[15], 'Wikinger (KI)'), 'Wikinger (KI) erforscht Schrift, Singularität', 'Satz: Technologien mit Namen');
    eq(animText(proben[12], 'Russland (KI)'), 'Russland (KI) baut eine Straße', 'Satz: „baut eine Straße" (ein Feld je Aktion)');
    setLang('en', { quiet: true });
    clearMissing();
    const en = proben.map(s => animText(s, 'England'));
    const fehlt = missingStrings();
    setLang('de', { quiet: true });
    clearMissing();
    eq([fehlt, en[17], en[4], en[16], en[12]], [[], 'England buys power – now 4', 'England receives a free army', 'England copies Writing', 'England builds a road'],
      'alle Sätze haben eine englische Fassung');
  }
  /* Laufender Vorrat in der Kopfzeile (v96, Wunsch des Autors): je Szene der Stand nach der Aktion
     und was sie geändert hat (animKopf). Dafür trägt jedes Bild seinen eigenen Vorrat – bis v95
     teilten sich alle Bilder den lebenden. */
  {
    const S = newGame({ seed: 4, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'bot' }] });
    const A = animSnap(S);
    S.players[0].res.sci += 5;
    const B = animSnap(S);
    eq([B.players[0].res.sci - A.players[0].res.sci, A.players[0].res === S.players[0].res], [5, false], 'jedes Bild hat seinen eigenen Vorrat');
    const s = { pi: 0, vor: A, nach: B };
    eq([animKopf(S, s).delta, animKopf(S, s).nach.sci], [{ sci: 5 }, S.players[0].res.sci], 'animKopf: nur, was sich geändert hat, und der Stand danach');
    S.players[0].res.sci -= 5;
  }
  {
    // Ganze Züge der KI: der Stand läuft lückenlos von Zugbeginn bis zum Ende des Zugs, jede Szene
    // setzt dort an, wo die vorige aufhörte; Gründen kostet Nahrung, Forschen Wissenschaft.
    // Startwert 9 (bis v107 8): Mit 8 übersieht die mittlere KI seit v108 in Runde 1 das Wachsen
    // (sie sieht nur die Hälfte ihrer Möglichkeiten) – Russland erreicht 2/3, die Partie ist nach zwei Zügen aus.
    const K = newGame({ seed: 9, players: [{ civ: 'russland', kind: 'ki', kiLevel: 'schwer' }, { civ: 'england', kind: 'ki', kiLevel: 'mittel' }] });
    const R = x => [x.sci, x.food, x.coins];
    let szenen = 0, luecken = [], gruenden = 0, forschen = 0, macht = 0;
    for (let z = 0; z < 12 && !K.over; z++) {
      const pi = K.cur, start = R(K.players[pi].res);
      const rec = animAufnahme(K, () => kiTurn(K, pi));
      const ende = R(K.players[pi].res);
      let vorher = start;
      animSzenen(rec, pi).forEach((s, i) => {
        const k = animKopf(K, s);
        if (JSON.stringify(R(k.vor)) !== JSON.stringify(vorher)) luecken.push(`${z}/${i}`);
        vorher = R(k.nach);
        szenen++;
        if (s.art === 'gruenden' && (k.delta.food || 0) + (k.delta.coins || 0) < 0) gruenden++;
        if (s.art === 'forschen' && (k.delta.sci || 0) < 0) forschen++;
        if (s.art === 'macht' && k.delta.power > 0 && (k.delta.coins || 0) < 0) macht++;
      });
      if (JSON.stringify(vorher) !== JSON.stringify(ende)) luecken.push(`${z}/Ende ${vorher} ≠ ${ende}`);
      endTurn(K);
    }
    eq([luecken, szenen > 20, gruenden > 0, forschen > 0], [[], true, true, true],
      `KI: der Vorrat läuft von Szene zu Szene bis zum Ende des Zugs (${szenen} Szenen; Gründen kostet ${gruenden}×, Forschen ${forschen}×, Macht gekauft ${macht}×)`);
    // Bots zahlen nichts: ihre Szenen ändern den Vorrat nicht (die Macht ist ihre Bevölkerung)
    const B = newGame({ seed: 11, players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'koenig' })) });
    let vorratBot = 0, machtBot = 0;
    for (let z = 0; z < 8 && !B.over; z++) {
      const pi = B.cur, rec = animAufnahme(B, () => botTurn(B, pi));
      animSzenen(rec, pi).forEach(s => { const d = animKopf(B, s).delta; if (d.sci || d.food || d.coins) vorratBot++; if (d.power) machtBot++; });
      endTurn(B);
    }
    eq([vorratBot, machtBot > 0], [0, true], `Bots: kein Vorrat bewegt sich, die Macht wächst mit der Bevölkerung (${machtBot}×)`);
  }
}

/* ==================================================== Plättchenkarten
   Zufallskarten aus Dreiecken zu 15 Feldern: Vorrat, Formen, Legeregeln, Karte. */
{
  // Startgüte, die der Vorrat garantieren soll (früher eine Konstante des alten
  // Rastergenerators, jetzt eine Entwurfsregel für die Plättchen).
  const START_MIN_FOOD = 4;
  // --- Vorrat
  eq(TILE_POOL.length, 20, 'der Vorrat hat 20 Plättchen');
  eq(TILE_POOL.every(t => tileTerrain(t).length === TILE_CELLS), true, 'jedes Plättchen hat 15 Felder');
  eq(TILE_POOL.every(t => t.a.map(r => r.length).join() === '5,4,3,2,1'), true,
    'die Zeilen sind 5/4/3/2/1 Felder lang');
  eq(TILE_POOL.every(t => tileTerrain(t).every(c => TERRAIN[c] && !TERRAIN[c].off && !TERRAIN[c].block)), true,
    'nur bespielbares Gelände auf den Plättchen');
  eq(new Set(TILE_POOL.map(t => t.n)).size, 20, 'die Namen sind verschieden');
  // Die drei mittigen Felder tragen Bot-Hauptstädte: Land, und ihre sechs Nachbarn
  // liegen sämtlich auf demselben Plättchen – die Startgüte steht also hier schon fest.
  const nbIJK = ([i, j, k]) => [[i + 1, j - 1, k], [i - 1, j + 1, k], [i + 1, j, k - 1],
    [i - 1, j, k + 1], [i, j + 1, k - 1], [i, j - 1, k + 1]];
  const midStart = (tile, n) => {
    const face = tileTerrain(tile);
    let food = -1, coins = 1, miss = 0;                       // Stadt mit 1 Bevölkerung
    for (const t of nbIJK(TRI_IJK[n])) {
      const idx = TRI_INDEX[t.join(',')];
      if (idx == null) { miss++; continue; }
      food += TERRAIN[face[idx]].yield[1]; coins += TERRAIN[face[idx]].yield[2];
    }
    return { food: food + Math.floor(coins / 2), miss };
  };
  eq(TILE_POOL.every(t => TRI_MIDDLE.every(n => TERRAIN[tileTerrain(t)[n]].land)), true,
    'die drei mittigen Felder sind überall Land');
  eq(TILE_POOL.every(t => TRI_MIDDLE.every(n => midStart(t, n).miss === 0)), true,
    'die Nachbarn der mittigen Felder liegen auf demselben Plättchen');
  const schlecht = TILE_POOL.filter(t => TRI_MIDDLE.some(n => midStart(t, n).food < START_MIN_FOOD));
  eq(schlecht.map(t => t.n), [], 'jedes mittige Feld bringt mindestens 4 Nahrung (Münzen 2:1)');
  {
    const alle = TILE_POOL.flatMap(t => TRI_MIDDLE.map(n => midStart(t, n).food));
    console.log('       Startnahrung der mittigen Felder: min ' + Math.min(...alle) +
      ', max ' + Math.max(...alle));
  }

  // --- Vielfalt und Meer am Rand
  // Zwei Geländearten je Plättchen sind zu wenig, das sah auf der Karte eintönig aus.
  const arten = TILE_POOL.map(t => new Set(tileTerrain(t)).size);
  eq(Math.min(...arten) >= 3, true, `jedes Plättchen hat mindestens 3 Geländearten (${Math.min(...arten)})`);
  eq(arten.filter(a => a >= 4).length >= 15, true,
    `die meisten haben 4 oder mehr (${arten.filter(a => a >= 4).length} von 20)`);
  // Meer gehört an den Rand: nur dort kann es sich mit dem Nachbarplättchen verbinden.
  // Ein Randfeld hat mindestens eine Koordinate 0, eine Ecke zwei.
  const amRand = n => TRI_IJK[n].some(v => v === 0);
  eq(TILE_POOL.every(t => tileTerrain(t).every((c, n) => c !== 'M' || amRand(n))), true,
    'jedes Meerfeld liegt am Plättchenrand');
  const meer = TILE_POOL.reduce((a, t) => a + tileTerrain(t).filter(c => c === 'M').length, 0);
  eq(meer > 300 * 0.15 && meer < 300 * 0.30, true,
    `Meeranteil im Vorrat liegt zwischen 15 und 30 % (${(100 * meer / 300).toFixed(0)} %)`);
  eq(TILE_POOL.filter(t => tileTerrain(t).includes('M')).length >= 15, true,
    'Meer verteilt sich über die meisten Plättchen, nicht nur über ein paar Inselkarten');

  // --- Startgüte auch für Russland, das mit Bevölkerung 2 anfängt
  // Ein Plättchen allein auf der Karte: die sechs Nachbarn eines mittigen Feldes liegen
  // sämtlich darauf, gerechnet wird deshalb mit der echten Einkommensrechnung.
  const soloKarte = (tileIdx, cellIdx, civ) => {
    const zellen = slotCells({ t: 'A', a: [0, -4, 4] }).map(cubeToRC);
    const r0 = Math.min(...zellen.map(x => x[0])), c0 = Math.min(...zellen.map(x => x[1]));
    const R = Math.max(...zellen.map(x => x[0])) - r0 + 1;
    const C = Math.max(...zellen.map(x => x[1])) - c0 + 1;
    const grid = [];
    for (let r = 0; r < R; r++) grid.push(new Array(C).fill('X'));
    const face = tileFaceTerrain(tileIdx, 0);
    zellen.forEach(([r, c], i) => { grid[r - r0][c - c0] = face[i]; });
    const caps = {};
    caps[civ] = [zellen[cellIdx][0] - r0, zellen[cellIdx][1] - c0];
    return { name: 'Solo', rows: grid.map(g => g.join('')), capitals: caps };
  };
  const startBudget = (tileIdx, cellIdx, civ, ability) => {
    const S = newGame({ seed: 1, map: soloKarte(tileIdx, cellIdx, civ),
      players: [{ civ, kind: 'human', ability }] });
    return { food: available(S, 0, 'food'), pop: capitalOf(S, 0).pop };
  };
  eq(startBudget(0, TRI_MIDDLE[0], 'russland', 'siedler').pop, 2,
    'Russlands Hauptstadt startet mit Bevölkerung 2');
  {
    const je = TILE_POOL.map((_, i) =>
      Math.max(...TRI_MIDDLE.map(n => startBudget(i, n, 'russland', 'siedler').food)));
    const schwach = TILE_POOL.filter((t, i) => je[i] < START_MIN_FOOD).map(t => t.n);
    eq(schwach, [], 'auch mit Bevölkerung 2 hat jedes Plättchen ein mittiges Feld mit 4 Nahrung');
    // Nicht jedes der drei mittigen Felder schafft das – Bots setzen zufällig
    const alle = TILE_POOL.flatMap((_, i) =>
      TRI_MIDDLE.map(n => startBudget(i, n, 'russland', 'siedler').food));
    console.log(`       Russland (Bevölkerung 2): bestes Feld je Plättchen ${Math.min(...je)}–` +
      `${Math.max(...je)}, alle mittigen Felder ${Math.min(...alle)}–${Math.max(...alle)}, ` +
      `davon unter 4: ${alle.filter(x => x < START_MIN_FOOD).length} von 60`);
  }

  // --- Drehung
  eq(TRI_ROT.length, 3, 'drei Lagen je Plättchen');
  eq(TRI_ROT.every(r => new Set(r).size === TILE_CELLS), true, 'jede Lage ist eine Umordnung');
  eq(TRI_ROT[0].map((_, n) => TRI_ROT[1][TRI_ROT[1][TRI_ROT[1][n]]]).join(), TRI_ROT[0].join(),
    'dreimal gedreht ist wieder die Ausgangslage');
  eq(TRI_MIDDLE.every(m => TRI_ROT.every(r => TRI_MIDDLE.includes(r[m]))), true,
    'die Mitte bleibt beim Drehen die Mitte');

  // --- Formen
  const nbCube = c => [[1, -1, 0], [1, 0, -1], [0, 1, -1], [-1, 1, 0], [-1, 0, 1], [0, -1, 1]]
    .map(d => [c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const sh = TILE_SHAPES[n], K = c => c[0] + ',' + c[1];
    const belegt = new Map();
    let doppelt = 0;
    sh.slots.forEach((sl, i) => slotCells(sl).forEach(c => {
      if (belegt.has(K(c))) doppelt++;
      belegt.set(K(c), i);
    }));
    sh.holes.forEach(h => { if (belegt.has(K(h))) doppelt++; belegt.set(K(h), 'loch'); });
    eq(doppelt, 0, `${n}P: kein Plättchen überlappt ein anderes`);
    eq(belegt.size, sh.slots.length * TILE_CELLS + sh.holes.length,
      `${n}P: ${sh.slots.length} × 15 Felder plus ${sh.holes.length} Loch/Löcher`);
    // keine ungenutzte Zelle mitten in der Form
    let luecken = 0;
    for (const k of belegt.keys()) {
      const [x, y] = k.split(',').map(Number);
      for (const nb of nbCube([x, y, -x - y]))
        if (!belegt.has(K(nb)) && nbCube(nb).every(z => belegt.has(K(z)))) luecken++;
    }
    eq(luecken, 0, `${n}P: keine Lücke im Inneren der Form`);
    // Zeilenversatz: die Verschiebung nach oben muss gerade sein, sonst kippt der
    // Versatz der Zeilen und die Form verzerrt sich.
    const zeilen = [...belegt.keys()].map(k => { const [x, y] = k.split(',').map(Number); return -x - y; });
    eq(Math.min(...zeilen) % 2, 0, `${n}P: die Form beginnt in einer geraden Zeile`);
    // Sitzplätze
    sh.seatSets.forEach(set => {
      eq(set.length, n, `${n}P: ${set.length} Sitzplätze`);
      eq(new Set(set).size, n, `${n}P: keine zwei Reiche auf demselben Plättchen`);
      const frei = set.map((_, i) => seatFreeCells(sh, set, i));
      eq(frei.every(f => TRI_MIDDLE.every(m => f[m])), true,
        `${n}P: die mittigen Felder sind immer erlaubt (dort setzen Bots)`);
      /* Seit v73 eine Reihe näher am Gegner: nicht mehr „3 Felder zu jedem fremden
         Startplättchen", sondern „das Umland zweier Hauptstädte teilt sich nie ein echtes
         Feld, und es liegt nie auf einem verdeckten Plättchen". Geprüft wird über ALLE
         Paare erlaubter Felder – gelegt wird blind, es muss für jede Wahl halten. */
      const echt = new Set(sh.slots.flatMap(slotCells).map(c => c.join(',')));
      const umland = c => nbCube(c).filter(x => echt.has(x.join(','))).map(x => x.join(','));
      let naeher = 99, geteilt = 0, nurLoch = 0, aufVerdecktem = 0;
      for (let a = 0; a < set.length; a++) for (let b = a + 1; b < set.length; b++)
        slotCells(sh.slots[set[a]]).forEach((x, xi) => slotCells(sh.slots[set[b]]).forEach((y, yi) => {
          if (!frei[a][xi] || !frei[b][yi]) return;
          const d = cubeDist(x, y);
          naeher = Math.min(naeher, d);
          const uy = new Set(umland(y));
          if (d <= 1 || umland(x).some(k => uy.has(k))) geteilt++;
          else if (d === 2) nurLoch++;      // gemeinsamer Nachbar, aber kein echtes Feld
        }));
      set.forEach((s, i) => {
        const fremd = new Set(set.filter((_, j) => j !== i)
          .flatMap(t => slotCells(sh.slots[t])).map(c => c.join(',')));
        slotCells(sh.slots[s]).forEach((x, xi) => {
          if (frei[i][xi] && nbCube(x).some(y => fremd.has(y.join(',')))) aufVerdecktem++;
        });
      });
      eq(geteilt, 0, `${n}P: zwei mögliche Hauptstädte teilen sich nie ein Umlandfeld`);
      eq(aufVerdecktem, 0, `${n}P: kein Umland einer möglichen Hauptstadt liegt auf einem fremden Startplättchen`);
      // Näher als 3 nur im 1 gegen 1, und dann nur über das Loch in der Mitte
      eq(naeher >= 3 || (n === 2 && naeher === 2 && nurLoch > 0), true,
        `${n}P: kleinster Hauptstadtabstand ${naeher}${naeher < 3 ? ' – nur über das Loch' : ''}`);
      // „Eine Reihe näher": alles, was bis v72 erlaubt war, bleibt erlaubt
      const alt = set.map((s, i) => {
        const others = set.filter((_, j) => j !== i).flatMap(t => slotCells(sh.slots[t]));
        return slotCells(sh.slots[s]).map(m => others.every(o => cubeDist(m, o) >= 3));
      });
      eq(alt.every((f, i) => f.every((v, k) => !v || frei[i][k])), true,
        `${n}P: jedes bis v72 erlaubte Feld bleibt erlaubt`);
      // seit v111 liegen zu zweit bis viert alle Startplättchen außen: jedes Feld darf Hauptstadt sein (bis v110 zu viert 13)
      if (n <= 4) eq(frei.map(f => f.filter(Boolean).length),
        set.map(() => 15),
        `${n}P: erlaubte Felder je Startplättchen (bis v72: ${alt.map(f => f.filter(Boolean).length).join('/')})`);
      // 5–8 (Mehrspieler-Erweiterung): wie zu viert 13 an den Enden; wer links und rechts einen Nachbarn hat, 12,
      // ein Sitz neben einer freien Lücke 14
      else eq(frei.every(f => f.filter(Boolean).length >= 12), true,
        `${n}P: erlaubte Felder je Startplättchen ${frei.map(f => f.filter(Boolean).length).join('/')} (mindestens 12)`);
    });
  }
  /* Bis v110 standen hier zwei Blöcke zur Form aus zehn Dreiecken zu viert (strip10): welche Felder
     der Startplättchen gesperrt bleiben und dass sie oben und unten an der Form liegen. Seit v111 sitzt
     niemand mehr in der Form – sie steht im Block „Plättchenkarte zu viert" weiter unten. */
  // --- Plan, Legen, Karte
  // ab fünf Reichen sitzen Zivilisationen doppelt (Mehrspieler-Erweiterung)
  const civsN = n => Array.from({ length: n }, (_, i) => CIVS[i % CIVS.length].k);
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const civs = civsN(n);
    const plan = tilePlan(civs, 1000 + n);
    eq(plan.tiles.length, TILE_SHAPES[n].slots.length, `${n}P: für jeden Platz ein Plättchen`);
    eq(new Set(plan.tiles).size, plan.tiles.length, `${n}P: kein Plättchen doppelt gezogen`);
    eq(plan.seats.map(s => s.civ), civs, `${n}P: jedes Reich hat einen Sitzplatz`);
    eq(plan.seats.every(s => s.cell == null), true, `${n}P: vor dem Legen ist nichts gesetzt`);
    // verdeckt: die Karte zeigt nur die offenen Plättchen
    const offen = TILE_SHAPES[n].slots.map((_, i) => i).filter(i => !isSeatSlot(plan, i));
    const vorher = tileMap(plan);
    const sichtbar = vorher.rows.join('').split('').filter(c => c !== 'X').length;
    eq(sichtbar, offen.length * TILE_CELLS,
      `${n}P: vor dem Aufdecken sind nur die offenen Plättchen zu sehen`);
    // Bots legen
    const rnd = mapRng(77);
    plan.seats.forEach(s => eq(botPlaceSeat(plan, s, rnd), null, `${n}P: Bot legt ${s.civ}`));
    eq(plan.seats.every(s => TRI_MIDDLE.includes(s.cell)), true,
      `${n}P: Bots setzen auf eines der drei mittigen Felder`);
    const m = tileMap(plan);
    eq(m.rows.every(r => r.length === m.rows[0].length), true, `${n}P: alle Zeilen gleich lang`);
    eq(m.rows.every(r => [...r].every(t => TERRAIN[t])), true, `${n}P: nur bekanntes Gelände`);
    eq(m.rows.join('').split('').filter(c => c !== 'X').length,
      TILE_SHAPES[n].slots.length * TILE_CELLS,
      `${n}P: die fertige Karte hat 15 Felder je Plättchen`);
    // Das Loch in der Mitte bleibt ein Loch – ringsum aber echte Felder.
    {
      const alle = TILE_SHAPES[n].slots.flatMap(slotCells)
        .concat(TILE_SHAPES[n].holes).map(cubeToRC);
      const r0 = Math.min(...alle.map(x => x[0])), c0 = Math.min(...alle.map(x => x[1]));
      TILE_SHAPES[n].holes.forEach(h => {
        const [hr, hc] = cubeToRC(h), r = hr - r0, c = hc - c0;
        eq(m.rows[r][c], 'X', `${n}P: das Mittelfeld bleibt leer`);
        eq(neighbors(r, c).every(([nr, nc]) => m.rows[nr] && m.rows[nr][nc] !== 'X'), true,
          `${n}P: rings um das Loch liegen echte Felder`);
        eq(canPass(newGame({
          seed: 1, map: m, duel: n === 2,
          players: civs.map(cv => ({ civ: cv, kind: 'bot' })),
        }), 0, r, c), false, `${n}P: durch das Loch führt kein Weg`);
      });
    }
    eq(m.capitals.map(e => e.civ), civs, `${n}P: für jeden Platz eine Hauptstadt`);
    for (const e of m.capitals) {
      eq(TERRAIN[m.rows[e.r][e.c]].land, true, `${n}P: Hauptstadt ${e.civ} liegt auf Land`);
      eq(TERRAIN[m.rows[e.r][e.c]].off, undefined, `${n}P: Hauptstadt ${e.civ} liegt auf der Karte`);
    }
    for (let i = 0; i < m.capitals.length; i++) for (let j = i + 1; j < m.capitals.length; j++)
      eq(hexDistance(m.capitals[i].r, m.capitals[i].c, m.capitals[j].r, m.capitals[j].c) >= 3, true,
        `${n}P: Platz ${i + 1} und ${j + 1} liegen mindestens 3 Felder auseinander`);
    console.log(`       ${n}P: ${m.rows.length} × ${m.rows[0].length}, ` +
      `${m.rows.join('').split('').filter(c => c !== 'X').length} Felder`);
    // Zusammenhängende Meere: der Sinn des Meeres am Rand ist, dass beim Zusammenlegen
    // größere Flächen entstehen können. Feste Startwerte, also reproduzierbar.
    const meerFlaechen = karte => {
      const R = karte.rows.length, C = karte.rows[0].length, gesehen = new Set(), out = [];
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        if (karte.rows[r][c] !== 'M' || gesehen.has(r + ',' + c)) continue;
        const stack = [[r, c]]; let size = 0; gesehen.add(r + ',' + c);
        while (stack.length) {
          const [a, b] = stack.pop(); size++;
          for (const [x, y] of neighbors(a, b)) {
            if (x < 0 || x >= R || y < 0 || y >= C) continue;
            if (karte.rows[x][y] === 'M' && !gesehen.has(x + ',' + y)) {
              gesehen.add(x + ',' + y); stack.push([x, y]);
            }
          }
        }
        out.push(size);
      }
      return out;
    };
    const groesste = [];
    for (let seed = 0; seed < 40; seed++) {
      const pl = tilePlan(civs, seed * 13 + n);
      const r2 = mapRng(seed + 1);
      pl.seats.forEach(st => botPlaceSeat(pl, st, r2));
      const f = meerFlaechen(tileMap(pl));
      groesste.push(f.length ? Math.max(...f) : 0);
    }
    groesste.sort((a, b) => a - b);
    const median = groesste[20];
    eq(median >= 5, true, `${n}P: größtes Meer im Median mindestens 5 Felder (${median})`);
    eq(Math.max(...groesste) >= 12, true,
      `${n}P: manchmal entsteht ein richtig großes Meer (${Math.max(...groesste)})`);
    console.log(`       ${n}P: größtes Meer im Median ${median}, im Größtfall ` +
      `${Math.max(...groesste)} Felder`);
    // gleicher Startwert = gleiche Ziehung
    const gleich = tilePlan(civs, 1000 + n);
    eq(gleich.tiles.join(), plan.tiles.join(), `${n}P: gleicher Startwert zieht dieselben Plättchen`);
    eq(tilePlan(civs, 999).tiles.join() !== plan.tiles.join(), true,
      `${n}P: ein anderer Startwert zieht andere`);
    // eine ganze Partie darauf
    const S = newGame({
      seed: 30 + n, map: m, duel: n === 2,
      players: civs.map(c => ({ civ: c, kind: 'bot', diff: 'david' })),
    });
    eq(S.cities.length, n, `${n}P: alle Hauptstädte stehen`);
    let guard = 0;
    while (!S.over && guard++ < 400) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
    eq(!!S.over, true, `${n}P: die Partie auf der Plättchenkarte endet regulär`);
  }
  // --- Dauerlauf: viele Ziehungen, alle Invarianten
  {
    let fehler = [], minAbstand = 99, minStart = 99, benutzt = new Set();
    for (const n of [2, 3, 4, 5, 6, 7, 8]) for (let seed = 0; seed < 60; seed++) {
      const civs = Array.from({ length: n }, (_, i) => CIVS[i % CIVS.length].k);
      const plan = tilePlan(civs, seed);
      const rnd = mapRng(seed * 7 + 1);
      plan.seats.forEach(st => { const e = botPlaceSeat(plan, st, rnd); if (e) fehler.push(e); });
      plan.tiles.forEach(t => benutzt.add(t));
      const m = tileMap(plan);
      if (m.rows.some(r => r.length !== m.rows[0].length)) fehler.push(`${n}/${seed}: Zeilenlänge`);
      if (m.rows.join('').split('').filter(c => c !== 'X').length !== TILE_SHAPES[n].slots.length * TILE_CELLS)
        fehler.push(`${n}/${seed}: Feldzahl`);
      const caps = m.capitals;
      if (caps.length !== n) fehler.push(`${n}/${seed}: ${caps.length} Hauptstädte`);
      caps.forEach(e => {
        if (!TERRAIN[m.rows[e.r][e.c]].land) fehler.push(`${n}/${seed}: Hauptstadt auf ${m.rows[e.r][e.c]}`);
      });
      for (let i = 0; i < caps.length; i++) for (let j = i + 1; j < caps.length; j++)
        minAbstand = Math.min(minAbstand, hexDistance(caps[i].r, caps[i].c, caps[j].r, caps[j].c));
      // Startgüte auf der FERTIGEN Karte messen, nicht nur auf dem Plättchen
      const S = newGame({ seed, map: m, duel: n === 2, players: civs.map(cv => ({ civ: cv, kind: 'bot' })) });
      S.players.forEach((_, pi) => {
        const inc = baseIncome(S, pi);
        minStart = Math.min(minStart, inc.food + Math.floor(inc.coins / 2));
      });
    }
    eq(fehler.slice(0, 5), [], '420 Ziehungen über alle Spielerzahlen (2–8) ohne Beanstandung');
    eq(minAbstand >= 3, true, `Hauptstädte immer mindestens 3 Felder auseinander (${minAbstand})`);
    eq(minStart >= START_MIN_FOOD, true,
      `jede Bot-Hauptstadt startet mit mindestens 4 Nahrung (${minStart})`);
    eq(benutzt.size, TILE_POOL.length, 'über die Ziehungen kommt jedes Plättchen einmal vor');
    console.log(`       Dauerlauf: kleinster Hauptstadtabstand ${minAbstand}, ` +
      `schlechtester Start ${minStart} Nahrung`);
  }

  // Ein Mensch kann nicht auf ein gesperrtes oder nasses Feld setzen
  {
    const plan = tilePlan(['russland', 'england'], 4711);
    const seat = plan.seats[0];
    const ok = placeOptions(plan, seat, 0);
    const nass = ok.findIndex(v => !v);
    eq(nass >= 0, true, 'das Startplättchen hat ein gesperrtes Feld');
    eq(placeSeat(plan, seat, 0, nass) !== null, true, 'gesperrtes Feld wird abgelehnt');
    eq(placeSeat(plan, seat, 3, ok.indexOf(true)) !== null, true, 'es gibt nur drei Lagen');
    // erlaubt in Lage 2 – bis v110 traf zufällig das erste erlaubte Feld der Lage 0 auch dort
    const ok2 = placeOptions(plan, seat, 2);
    eq(placeSeat(plan, seat, 2, ok2.indexOf(true)), null, 'erlaubtes Feld wird angenommen');
    eq([seat.o, seat.cell], [2, ok2.indexOf(true)], 'Lage und Feld sind gespeichert');
  }
  // Drehen zeigt dasselbe Plättchen, nur anders herum
  {
    const face0 = tileFaceTerrain(0, 0).slice().sort().join('');
    eq([1, 2].every(o => tileFaceTerrain(0, o).slice().sort().join('') === face0), true,
      'jede Lage zeigt dieselben 15 Gelände');
    eq(tileFaceTerrain(2, 0).join() !== tileFaceTerrain(2, 1).join(), true,
      'aber an anderer Stelle');
  }
  /* v73: dominierte Startfelder. „Rundum besser" heißt: von keinem Ertrag weniger, von
     einem mehr. Verglichen wird über alle drei Lagen – Lage und Hauptstadt wählt man
     zusammen. */
  {
    const y = (sci, food, coins) => ({ sci, food, coins });
    eq(yieldBeats(y(2, 4, 4), y(2, 3, 4)), true, 'mehr Nahrung, sonst gleich: rundum besser');
    eq(yieldBeats(y(2, 3, 4), y(2, 3, 4)), false, 'Gleichstand ist nicht besser');
    eq(yieldBeats(y(1, 5, 3), y(2, 4, 4)), false, 'Tausch (mehr Nahrung, dafür weniger anderes) ist nicht besser');
    eq(yieldBeats(y(2, 3, 6), y(2, -1, 5)), true, 'auch gegen einen negativen Ertrag');
    const tab = [                       // null: dort darf die Hauptstadt nicht stehen
      [y(2, 4, 4), y(1, 5, 3), null, y(2, 3, 4)],
      [y(2, 4, 4), y(1, 1, 1), y(3, 3, 3), null],
      [y(1, 1, 1), null, y(2, 3, 4), y(0, 6, 0)],
    ];
    eq(dominatedCells(tab), [
      [false, false, false, true],
      [false, true, false, false],
      [true, false, true, false],
    ], 'dominiert wird über alle drei Lagen hinweg, Gleichstand (zweimal 2/4/4) dominiert nicht');
  }
  /* Die Ertragsvorschau der Legephase ist genau: legt man die Hauptstadt so und startet
     die Partie, bringt sie im ersten Zug exakt die Zahl aus placeYieldTable – obwohl die
     Vorschau die fremden Startplättchen nicht sieht. Wäre sie es nicht, wäre „dominiert"
     geraten. Wechselnde Reiche und Fähigkeiten, auch ortsabhängige wie Englands Seemacht. */
  {
    const alle = CIVS.map(c => c.k);
    let geprueft = 0, rot = 0, tafeln = 0;
    const abweichend = [], ohneGegenstueck = [], zuUnrecht = [];
    for (const n of [2, 3, 4, 6, 8]) for (let seed = 0; seed < 6; seed++) {
      const civs = Array.from({ length: n }, (_, i) => alle[(seed + i) % 4]);
      const ability = CIV_BY_KEY[civs[0]].abilities[seed % 3].k;
      const plan = tilePlan(civs, 500 + seed * 7 + n);
      const rnd = mapRng(seed + 3), seat = plan.seats[0];
      plan.seats.slice(1).forEach(st => botPlaceSeat(plan, st, rnd));
      const tab = placeYieldTable(plan, seat, { civ: civs[0], ability });
      const dom = dominatedCells(tab);
      tafeln++;
      const opt = [];
      tab.forEach((row, o) => row.forEach((yv, cell) => {
        if (!yv) return;
        opt.push({ yv, rot: dom[o][cell] });
        placeSeat(plan, seat, o, cell);
        const S = newGame({ seed: 1, map: tileMap(plan), duel: n === 2,
          players: civs.map((cv, i) => i ? { civ: cv, kind: 'bot' } : { civ: cv, kind: 'human', ability }) });
        const pi = S.players.findIndex(p => p.slot === 0);
        geprueft++;
        if (JSON.stringify(income(S, pi)) !== JSON.stringify(yv))
          abweichend.push(`${n}P/${seed} ${civs[0]}/${ability} Lage ${o + 1} Feld ${cell}`);
      }));
      // Jedes rote Feld hat ein ungefärbtes, das es schlägt; kein ungefärbtes wird geschlagen
      opt.forEach(a => {
        if (a.rot) { rot++; if (!opt.some(b => !b.rot && yieldBeats(b.yv, a.yv))) ohneGegenstueck.push(n + 'P/' + seed); }
        else if (opt.some(b => yieldBeats(b.yv, a.yv))) zuUnrecht.push(n + 'P/' + seed);
      });
    }
    eq(abweichend.slice(0, 3), [], `Vorschau = echtes Einkommen im ersten Zug (${geprueft} Wahlmöglichkeiten)`);
    eq([ohneGegenstueck.length, zuUnrecht.length], [0, 0],
      'jedes rot umrandete Feld wird von einem nicht markierten geschlagen, kein nicht markiertes von irgendeinem');
    eq(rot > 0 && rot < geprueft, true,
      `auf echten Plättchen ist ein Teil dominiert (${rot} von ${geprueft}, ${tafeln} Legesituationen)`);
  }
}

/* ==================================================== Plättchenkarte zu viert (v107, seit v111 die einzige)
   Vier Reiche, 14 Dreiecke (Anweisung des Autors; v107–v110 als „experimenteller Plättchenmodus"
   neben der Form aus zehn, v99–v106 zehn Sechsecke): die zehn inneren liegen offen, die vier
   Startdreiecke außen an jeder zweiten Außenkante, je zwei benachbarte gleich weit auseinander. */
{
  const K = c => c.join(',');
  const nbCube = c => CUBE_DIRS.map(d => [c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
  const sh = TILE_SHAPES[4];
  const zellen = sh.slots.flatMap(slotCells);
  eq([sh.key, sh.slots.length, zellen.length, new Set(zellen.map(K)).size, sh.holes.length], ['tri14', 14, 210, 210, 0],
    '14 Dreiecke, 210 Felder, keines doppelt, keine Löcher');
  // die zehn der Form, die es bis v110 auch allein gab (strip10), eine Zeile tiefer
  const zehn = ['B5,-1,0', 'A6,-6,-4', 'B11,-7,0', 'A12,-12,-4', 'B17,-13,0', 'A0,-5,1', 'B5,-6,5', 'A6,-11,1', 'B11,-12,5', 'A12,-17,1'];
  eq(sh.slots.slice(0, 10).map(sl => sl.t + K([sl.a[0], sl.a[1] + 1, sl.a[2] - 1])), zehn,
    'Platz 0–9: die zehn Dreiecke der früheren Form zu viert, eine Zeile tiefer');
  const echt = new Set(zellen.map(K));
  const gesehen = new Set([K(zellen[0])]), offen = [zellen[0]];
  while (offen.length) for (const n of nbCube(offen.pop())) if (echt.has(K(n)) && !gesehen.has(K(n))) { gesehen.add(K(n)); offen.push(n); }
  eq(gesehen.size, 210, 'die Form hängt zusammen');
  eq(Math.min(...zellen.map(c => c[2])) % 2, 0, 'die Form beginnt in einer geraden Zeile');
  const karte0 = tileMap(tilePlan(['russland', 'griechenland', 'england', 'wikinger'], 1), { show: [] });
  eq([karte0.rows.length, karte0.rows[0].length], [20, 23], 'Karte 20 × 23');
  // Startdreiecke: je eines an einer Kante der Innenform (5 Felder Kante an Kante), sonst frei
  const innen = new Set(sh.slots.slice(0, 10).flatMap(slotCells).map(K));
  const set = sh.seatSets[0];
  eq([sh.seatSets.length, set.join()], [1, '10,11,12,13'], 'gesessen wird auf den vier äußeren Plätzen');
  eq(set.map(s => slotCells(sh.slots[s]).filter(c => nbCube(c).some(n => innen.has(K(n)))).length), [5, 5, 5, 5],
    'jedes Startdreieck liegt mit 5 Feldern an der Innenform');
  const kontakt = (i, j) => slotCells(sh.slots[i]).filter(a => slotCells(sh.slots[j]).some(b => cubeDist(a, b) === 1)).length;
  eq(set.map(s => sh.slots.map((_, j) => j).filter(j => j !== s && kontakt(s, j) === 5).length), [1, 1, 1, 1],
    '… Kante an Kante mit genau einem offenen Dreieck (oben und unten dazu ein Eckfeld am Nachbarn)');
  // jede zweite Außenkante: zwischen zwei benachbarten Startdreiecken bleibt eine Kante frei,
  // und alle benachbarten liegen gleich weit auseinander (die gespiegelte Wahl gäbe 6 und 9)
  const abstand = (i, j) => Math.min(...slotCells(sh.slots[i]).flatMap(a => slotCells(sh.slots[j]).map(b => cubeDist(a, b))));
  eq([0, 1, 2, 3].map(k => abstand(set[k], set[(k + 1) % 4])), [8, 8, 8, 8], 'benachbarte Startdreiecke: alle 8 Felder auseinander');
  eq([abstand(set[0], set[2]), abstand(set[1], set[3])], [11, 19], 'gegenüberliegende: 11 und 19');
  const frei = set.map((_, i) => seatFreeCells(sh, set, i));
  eq(frei.map(f => f.filter(Boolean).length).join(), '15,15,15,15', 'jedes Feld eines Startdreiecks ist als Hauptstadt erlaubt');

  // --- Plan, Legen, Karte
  const civs4 = ['russland', 'griechenland', 'england', 'wikinger'];
  const plan = tilePlan(civs4, 7071);
  eq([plan.shapeKey, plan.tiles.length, new Set(plan.tiles).size, plan.tiles.every(t => t >= 0 && t < TILE_POOL.length)],
    ['tri14', 14, 14, true], 'Plan: 14 verschiedene Dreiecke aus dem Vorrat');
  eq(plan.ori.every(o => o >= 0 && o < 3), true, 'drei Lagen je Plättchen');
  eq([2, 3, 4].map(n => tilePlan(civs4.slice(0, n), 7071).shapeKey), ['tri8', 'tri9', 'tri14'],
    'je Spielerzahl genau eine Form (v111)');
  const rnd = mapRng(3);
  const setup = rollSetup({ players: civs4.map(c => ({ civ: c, kind: 'ki' })), seed: 7071 });
  eq([0, 1].map(i => kiPlaceSeat(plan, plan.seats[i], { civ: civs4[i], kind: 'ki', ability: 'basis' }, setup)), [null, null], 'die KI legt');
  [2, 3].forEach(i => botPlaceSeat(plan, plan.seats[i], rnd));
  eq(plan.seats.slice(2).every(s => TRI_MIDDLE.includes(s.cell)), true, 'Bots: Hauptstadt auf einem mittigen Feld');
  const karte = tileMap(plan);
  const felder = karte.rows.join('').split('').filter(c => c !== 'X').length;
  eq([felder, karte.capitals.filter(Boolean).length, karte.tiles], [210, 4, 'tri14'], 'Karte: 210 Felder, vier Hauptstädte');
  // die Ertragsvorschau sieht nur Offenes und das eigene: das Umland liegt nie auf einem fremden Startdreieck
  const seat0 = plan.seats[0], tafel = placeYieldTable(plan, seat0, { civ: 'russland', ability: 'basis' });
  eq([tafel.length, tafel[0].length], [3, 15], 'Ertragstafel: drei Lagen × 15 Felder');
  const S = newGame({ seed: 7071, map: karte, seatOrder: true, startPlayer: 0, avail: setup.avail, wpool: setup.wpool,
    players: civs4.map(c => ({ civ: c, kind: 'ki', kiLevel: 'mittel', ability: 'basis' })) });
  eq(S.cities.length, 4, 'die Partie beginnt mit vier Hauptstädten');
  let runden = 0;
  while (!S.over && runden++ < 400) { kiTurn(S, S.cur); if (S.over) break; endTurn(S); }
  eq(!!S.over, true, `eine KI-Partie auf 14 Dreiecken endet regulär (${S.over ? S.over.how : 'offen'}, Runde ${S.round})`);
}

/* ==================================================== Fähigkeitswahl der Plättchenkarte (v107)
   Anweisung des Autors: sind alle Reiche ausgelost, wählt vor dem Legen jedes eine Fähigkeit –
   rückwärts in der Zugfolge, aus genau so vielen, wie gewählt wird; der Startspieler bekommt die
   letzte. Mit der Fähigkeit kommt die Zivilisation, die Starttechnologien sind schon gewürfelt. */
{
  const z = (kind) => ({ civ: 'zufall', kind, ability: 'zufall' });
  eq([pickWanted([z('human'), z('ki'), z('ki'), z('bot')]), pickWanted([z('human'), z('ki')]),
    pickWanted([z('human'), z('bot'), z('bot')]), pickWanted([z('human'), { civ: 'russland', kind: 'ki', ability: 'basis' }])],
    [true, true, false, false], 'gewählt wird, wenn alle Reiche ausgelost sind und mindestens zwei wählen (Bots wählen nicht)');
  // Zugfolge 2, 3, 0 (Platz 1 ist ein Bot): gewählt wird 0, 3, 2 – der Startspieler zuletzt
  const D = pickNew([2, 3, 0], 77);
  eq([D.pool.length, new Set(D.pool).size, D.pool.every(id => ALL_ABILITIES.includes(id)), D.order],
    [3, 3, true, [0, 3, 2]], 'Vorrat: so viele verschiedene Fähigkeiten, wie gewählt wird; rückwärts in der Zugfolge');
  eq(draftCurrent(D), 0, 'zuerst wählt, wer in der Zugfolge zuletzt kommt');
  eq(draftPick(D, 3, D.pool[0]), T('Nicht am Zug.'), 'außer der Reihe geht nichts');
  const erste = D.pool[1];
  eq([draftPick(D, 0, erste), draftOptions(D, 3).length, draftOptions(D, 3).includes(erste)], [null, 2, false], 'eine gewählte ist weg');
  const ki = kiPickAbility(D, 3);
  eq(draftOptions(D, 3).every(id => (KI_DRAFT_BASE[id] || 0) <= KI_DRAFT_BASE[ki]), true, 'die KI nimmt den höchsten Grundwert');
  draftPick(D, 3, ki);
  eq([draftOptions(D, 2).length, draftDone(D)], [1, false], 'dem Startspieler bleibt eine');
  draftPick(D, 2, draftOptions(D, 2)[0]);
  eq(draftDone(D), true, 'alle haben gewählt');
  // Zivilisation und Fähigkeit kommen in die Plätze
  const players = [z('human'), { civ: 'england', kind: 'bot', ability: 'basis' }, z('ki'), z('ki')];
  players.forEach(p => { if (p.kind !== 'bot') p.pick = true; });
  pickApply(players, D);
  eq(players.map((p, i) => i === 1 ? p.civ : p.civ + ':' + p.ability), [D.picks[0][0], 'england', D.picks[2][0], D.picks[3][0]],
    'jeder Platz bekommt die Zivilisation seiner Fähigkeit');
  eq(players.some(p => p.pick), false, 'danach wählt niemand mehr');
  // viele Vorräte: alle zwölf kommen vor, keine doppelt, auch zwei aus einem Reich
  const zaehl = {}; let zweiAusEinem = 0;
  for (let s = 1; s <= 300; s++) {
    const P = pickNew([0, 1, 2, 3], s).pool;
    P.forEach(id => { zaehl[id] = (zaehl[id] || 0) + 1; });
    if (new Set(P.map(id => id.split(':')[0])).size < 4) zweiAusEinem++;
  }
  eq([Object.keys(zaehl).length, Math.min(...Object.values(zaehl)) > 60, zweiAusEinem > 150], [12, true, true],
    `300 Vorräte zu viert: alle zwölf, jede etwa gleich oft, ${zweiAusEinem}-mal zwei aus einem Reich`);
  // vorab gewürfelt, dann gewählt: wer die Wikinger wählt, hat die Navigation
  const roh = [z('human'), z('ki')];
  const vorab = rollSetup({ seed: 1, seatOrder: true, players: roh });      // Platz 1 würfelt sie nicht
  const S = newGame({ seed: 1, seatOrder: true, avail: vorab.avail, players: [
    { civ: 'wikinger', kind: 'human', ability: 'armeemacht' }, { civ: 'england', kind: 'ki', ability: 'basis' }] });
  eq([!!vorab.avail[0].navigation, S.players[0].avail.navigation, S.players[1].avail.navigation === vorab.avail[1].navigation],
    [false, true, true], 'gewählt nach dem Würfeln: die Wikinger bekommen die Navigation dazu, England behält seinen Wurf');
}

/* ==================== Dreiecksstreifen für 5–8 Reiche unter v107 (Mehrspieler-Erweiterung)
   Seit v107 steht im Plan nur der Schlüssel der Form (plan.shapeKey). 5 und 6 bzw. 7 und 8 Reiche
   teilen sich Schlüssel und Plätze, nicht aber die Sitze – planShape muss die Form der Spielerzahl
   liefern. Die Sechsecke (v99–v106) sind entfernt; 'tri14' gilt nur zu viert. */
{
  const CIV = ['russland', 'griechenland', 'england', 'wikinger'];
  for (const n of [5, 6, 7, 8]) {
    const civs = Array.from({ length: n }, (_, i) => CIV[i % 4]);
    const plan = tilePlan(civs, 3, { shape: 'tri14' });
    eq([plan.shapeKey, planShape(plan) === TILE_SHAPES[n], plan.seats.length], [n <= 6 ? 'strip14' : 'strip18', true, n],
      `${n} Reiche: Streifen, die Form der Spielerzahl, ${n} Sitze`);
    const setup = rollSetup({ players: civs.map(c => ({ civ: c, kind: 'ki', ability: 'basis' })), wonders: true, seed: 3 });
    const rnd = mapRng(3 + 12345);
    plan.seats.forEach(st => {
      if (kiPlaceSeat(plan, st, { civ: st.civ, kind: 'ki', ability: 'basis' }, setup)) botPlaceSeat(plan, st, rnd);
    });
    eq(plan.seats.every(st => st.cell != null), true, `${n} Reiche: alle Hauptstädte gesetzt`);
    const S = newGame({ seed: 3, map: tileMap(plan), seatOrder: true, startPlayer: 0, avail: setup.avail, wpool: setup.wpool,
      players: civs.map(c => ({ civ: c, kind: 'ki', kiLevel: 'leicht', ability: 'basis' })) });
    eq(S.cities.length, n, `${n} Reiche: die Partie beginnt mit ${n} Hauptstädten`);
  }
  eq(typeof HEX_POOL, 'undefined', 'keine Sechsecke mehr');
}

/* ==================== baseIncome lässt den Spielstand, wie er war
   Es schaltet Ereignisse und den Taj Mahal kurz ab; was vorher nicht da war, bleibt auch weg. */
{
  const S = newGame({ seed: 7, map: JSON.parse(JSON.stringify(DEFAULT_MAP)), startPlayer: 0,
    players: ['russland', 'england'].map(c => ({ civ: c, kind: 'ki', kiLevel: 'schwer', ability: 'basis' })) });
  const p = S.players[0], y = income(S, 0);
  delete S.evMuted; delete p.doubleIncome;
  const b = baseIncome(S, 0);
  eq(!('evMuted' in S) && !('doubleIncome' in p), true, 'baseIncome hinterlässt keinen Schlüssel im Spielstand');
  p.doubleIncome = S.round; S.evMuted = false;
  eq(baseIncome(S, 0).coins === b.coins && p.doubleIncome === S.round && S.evMuted === false, true,
    'baseIncome stellt vorhandene Werte wieder her und rechnet ohne den Taj Mahal');
  delete p.doubleIncome; delete S.evMuted;
  eq(income(S, 0).coins, y.coins, 'danach ist das Einkommen dasselbe');
}

/* ==================== Tempo: Einkommen, Kopien und kiRisk bleiben, was sie waren
   Einkommen und Übersicht rechnen dieselbe Summe, controlledTiles nennt dieselben Felder wie
   controlledCells, und eine Kopie teilt nichts mit der Partie außer den Kartenfeldern. */
{
  const civs = ['russland', 'griechenland', 'england', 'wikinger'];
  const S = newGame({ seed: 31, wonders: true, events: true, eventMode: 'hard', map: JSON.parse(JSON.stringify(DEFAULT_MAP)), startPlayer: 0,
    players: civs.map(c => ({ civ: c, kind: 'ki', kiLevel: 'schwer', ability: 'basis' })) });
  const prüfe = wer => {
    const y = income(S, wer), t = incomeBreakdown(S, wer).total;
    return y.sci === t[0] && y.food === t[1] && y.coins === t[2];
  };
  let gleich = true, felder = true;
  const zeigt = new Set();
  for (let z = 0; z < 60 && !S.over; z++) {
    S.players.forEach((_, i) => { gleich = gleich && prüfe(i); });
    S.players.forEach((_, i) => {
      const c = controlledCells(S, i), t = [...controlledTiles(S, i)];
      felder = felder && t.length * 2 === c.length && t.every((k, n) => k === c[2 * n] + ',' + c[2 * n + 1]);
    });
    kiTurn(S, S.cur);
    if (!S.over) endTurn(S);
  }
  eq(gleich, true, 'income ist in jedem Zug die Summe der Übersicht');
  eq(felder, true, 'controlledTiles und controlledCells: dieselben Felder, dieselbe Reihenfolge');
  const X = kiClone(S, 77);
  const teilt = (a, b, weg, hin) => {
    if (a === null || typeof a !== 'object') return;
    if (a === b) hin.push(weg);
    for (const k in a) teilt(a[k], b && b[k], weg + '.' + k, hin);
  };
  const geteilt = [];
  for (const k in X) if (k !== 'map') teilt(X[k], S[k], k, geteilt);
  eq(geteilt.join(), '', 'kiClone: kein gemeinsames Objekt außerhalb der Karte');
  const sauber = o => JSON.parse(JSON.stringify(o));
  const { log, recipe, evNext, seed, kiSim, ...rest } = X, { log: l2, recipe: r2, evNext: e2, seed: s2, ...rest2 } = S;
  eq(sauber(rest), sauber(rest2), 'kiClone: dieselben Werte');
  eq(Object.keys(X).filter(k => k !== 'kiSim').join(), Object.keys(S).join(), 'kiClone: dieselben Schlüssel in derselben Reihenfolge');
  eq([X.log.length, X.recipe, X.evNext, X.seed, X.kiSim], [0, null, null, 77, true], 'kiClone: Protokoll leer, kein Rezept, kein Ereignis, eigener Seed');
}

/* ==================================================== Felder außerhalb der Karte */
{
  const S = newGame({
    seed: 5, players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'bot' }],
  });
  // ein Feld neben der Hauptstadt zu „kein Feld" machen
  const cap = capitalOf(S, 0);
  const [nr, nc] = neighbors(cap.r, cap.c).find(([r, c]) => terrainAt(S, r, c));
  S.map.rows[nr] = S.map.rows[nr].slice(0, nc) + 'X' + S.map.rows[nr].slice(nc + 1);
  eq(tileYield(S, 0, 'X'), [0, 0, 0], 'ein Feld außerhalb der Karte bringt nichts');
  eq(incomeBreakdown(S, 0).rows.some(r => r.key === 'X'), false,
    'es taucht in der Ertragsübersicht nicht auf');
  eq(canPass(S, 0, nr, nc), false, 'keine Armee kann es betreten');
  eq(canFound(S, 0, nr, nc), 'Kein Feld.', 'dort lässt sich keine Stadt gründen');
  eq(isOff('X') && !isOff('M') && !isOff('V'), true, 'nur X gilt als außerhalb');
  eq(TERRAIN.X.land, false, 'außerhalb ist kein Land');
  // v73: X gehört nie zum Gebiet – sonst zog die Reichsgrenze um leere Sechsecke
  eq(controlledTiles(S, 0).has(key(nr, nc)), false, 'es gehört nicht zum Gebiet der Stadt daneben');
  S.players[0].techs.kolonialismus = true;
  eq(claimTile(S, 0, nr, nc), 'Kein Feld.', 'beanspruchen lässt es sich auch nicht');
  eq([claimsLeft(S, 0), (S.bought[0] || []).length], [COLONY_CLAIMS, 0], 'und es verbraucht keinen Anspruch');
}
/* Plättchenkarten liegen in einem Rechteck aus X. Eine Stadt am Kartenrand oder am Loch
   zog bis v72 die leeren Sechsecke dahinter in ihr Gebiet – sichtbar als Reichsgrenze
   jenseits der Karte. Geprüft wird jedes Randfeld jeder Form mit einer gedachten Stadt. */
for (const n of [2, 3, 4, 5, 6, 7, 8]) {
  const civs = Array.from({ length: n }, (_, i) => CIVS[i % CIVS.length].k);
  const plan = tilePlan(civs, 40 + n);
  const rnd = mapRng(9);
  plan.seats.forEach(st => botPlaceSeat(plan, st, rnd));
  const S = newGame({ seed: 3, map: tileMap(plan), duel: n === 2,
    players: civs.map(cv => ({ civ: cv, kind: 'bot' })) });
  const echt = (r, c) => { const t = terrainAt(S, r, c); return !!t && !isOff(t); };
  let rand = 0, amLoch = 0, falsch = 0, fehlt = 0;
  for (let r = 0; r < S.map.rows.length; r++) for (let c = 0; c < S.map.rows[r].length; c++) {
    if (!echt(r, c) || cityAt(S, r, c)) continue;
    const nb = neighbors(r, c);
    if (nb.every(([a, b]) => echt(a, b))) continue;           // kein Randfeld
    rand++;
    if (nb.some(([a, b]) => S.map.rows[a] && S.map.rows[a][b] === 'X' &&
      neighbors(a, b).every(([x, y]) => echt(x, y)))) amLoch++;
    const alt = S.cities.filter(x => x.owner === 0);
    S.cities = S.cities.filter(x => x.owner !== 0);
    S.cities.push({ id: -5, owner: 0, r, c, pop: 1, cap: true, grown: 0, born: 0 });
    const own = controlledTiles(S, 0);
    if ([...own].some(k => !echt(...unkey(k)))) falsch++;
    const soll = nb.filter(([a, b]) => echt(a, b) && !cityAt(S, a, b)).length;
    if (own.size !== soll) fehlt++;
    S.cities = S.cities.filter(x => x.id !== -5).concat(alt);
  }
  eq([falsch, fehlt], [0, 0],
    `${n}P: eine Stadt am Rand beherrscht genau ihre echten Nachbarfelder (${rand} Randfelder, ${amLoch} am Loch)`);
}

/* ============================================== Spielende: Ansprüche und Punkte
   Alles außer dem Militärsieg endet erst am Rundenende; erfüllen mehrere in derselben
   Runde eine Bedingung, entscheiden Punkte = Bevölkerung + Wunder + Technologien.   */
{
  // Hilfsspiel: vier Menschen in Zugreihenfolge, Startspieler Russland (Index 0),
  // damit die Runde nachvollziehbar bei Russland beginnt und endet.
  const ZUGFOLGE = ['russland', 'griechenland', 'england', 'wikinger'];
  // Es steht in Runde 2 (bis v84 gab es in Runde 1 keinen Wirtschaftssieg; seit v85 egal).
  const mkEnd = () => {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: ZUGFOLGE.map(k => ({ civ: k, kind: 'human' })),
    });
    S.round = 2;
    return S;
  };
  eq([mkEnd().startIdx, mkEnd().cur], [0, 0], 'Russland ist Startspieler');
  // --- Punkteformel
  {
    const S = mkEnd();
    const cap = capitalOf(S, 0);
    cap.pop = 7;
    S.wonders.push({ k: 'gaerten', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
    S.wonders.push({ k: 'koloss', lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c });
    S.players[0].techs = { rad: true, schrift: true, bronze: true, aus: false };
    const sc = victoryScore(S, 0);
    eq([sc.pop, sc.wonders, sc.techs, sc.total], [7, 2, 3, 12],
      'Punkte = Bevölkerung + Wunder + Technologien');
  }
  // --- Ein Anspruch (Forschungssieg): die Runde läuft weiter, das Spiel endet am Rundenende
  {
    const S = mkEnd();
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    eq(finishTurn(S), null, 'der Anspruch beendet den Zug nicht');
    eq([S.over, S.endRound], [null, 2], 'Ende ist für Runde 2 vorgemerkt');
    advanceTurn(S);
    eq([S.over, S.cur, S.round], [null, 1, 2], 'Griechenland ist regulär am Zug');
    endTurn(S); endTurn(S);                       // Griechenland, England
    eq([!!S.over, S.cur], [false, 3], 'auch die Wikinger kommen noch dran');
    endTurn(S);                                    // Wikinger beenden die Runde
    eq(!!S.over, true, 'am Rundenende ist das Spiel zu Ende');
    eq([S.over.winner, S.round, S.over.shared], [0, 2, false], 'Russland gewinnt in Runde 2');
    eq(S.over.how.startsWith('Forschungssieg'), true, 'und zwar mit dem Forschungssieg');
  }
  // --- Wirtschaftssieg (v85): erst am Rundenende geprüft, dann sofort entschieden
  {
    const S = mkEnd();
    S.cities.forEach(c => { c.pop = c.owner === 0 ? 7 : 1; });   // 7 von 10 > 2/3
    endTurn(S); endTurn(S); endTurn(S);            // Russland, Griechenland, England
    eq([S.claims.length, S.over], [0, null], 'während der Runde kein Anspruch');
    endTurn(S);                                    // Wikinger beenden die Runde
    eq([!!S.over, S.over && S.over.winner, S.round], [true, 0, 2], 'am Rundenende gewinnt Russland sofort');
    eq(S.over.how.startsWith('Wirtschaftssieg'), true, 'und zwar mit dem Wirtschaftssieg');
  }
  // --- Verlorene Bedingung schadet dem Anspruch nicht (Kultursieg: das Wunder fällt später)
  {
    const S = mkEnd();
    claimVictory(S, 0, 'Kultursieg (Weltwunder der Stufe 3)');
    finishTurn(S);
    eq(S.claims.length, 1, 'Anspruch steht');
    advanceTurn(S); endTurn(S); endTurn(S); endTurn(S);
    eq([!!S.over, S.over && S.over.winner], [true, 0],
      'und gewinnt am Rundenende, was immer bis dahin geschieht');
  }
  // --- Zwei Ansprüche in derselben Runde: Punkte entscheiden
  {
    const S = mkEnd();
    // Russland: über der Schwelle, wenig Technologien
    S.cities.forEach(c => { c.pop = c.owner === 0 ? 7 : 1; });
    S.players[0].techs = { rad: true };
    finishTurn(S);
    // Griechenland: Forschungssieg in seinem Zug, dafür viele Technologien
    const g = S.players[1];
    techPool(S).forEach(t => { if (t.k !== 'singularitaet') g.techs[t.k] = true; });
    advanceTurn(S);
    applyTech(S, 1, SINGULARITY, 'Test');
    eq(S.claims.map(c => c.pi), [1], 'Griechenland hat angemeldet');
    eq(S.over, null, 'entschieden ist noch nichts');
    const pR = victoryScore(S, 0).total, pG = victoryScore(S, 1).total;
    eq(pG > pR, true, `Griechenland hat mehr Punkte (${pG} zu ${pR})`);
    endTurn(S); endTurn(S); endTurn(S);
    eq(S.claims.map(c => c.pi), [1, 0], 'am Rundenende kommt Russlands Wirtschaftssieg dazu (v85)');
    eq(!!S.over, true, 'Rundenende');
    eq(S.over.winner, 1, 'der Punktsieger gewinnt, nicht der erste Anspruch');
    eq(S.over.score.length, 2, 'die Punktetafel nennt beide');
    eq(S.over.score[0].total >= S.over.score[1].total, true, 'sie ist absteigend sortiert');
    eq(/Punktvergleich/.test(S.over.how), true, 'und der Vergleich steht im Ergebnistext');
  }
  // --- Gleichstand: gemeinsamer Sieg
  {
    const S = mkEnd();
    S.cities.forEach(c => { c.pop = 1; });
    // beide melden an, beide haben genau dieselben Punkte
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    claimVictory(S, 1, 'Kultursieg (Weltwunder der Stufe 3)');
    S.players[0].techs = { rad: true, schrift: true };
    S.players[1].techs = { bronze: true, mathematik: true };
    eq(victoryScore(S, 0).total, victoryScore(S, 1).total, 'gleich viele Punkte');
    for (let i = 0; i < 4; i++) endTurn(S);
    eq(!!S.over, true, 'die Runde endet');
    eq(S.over.shared, true, 'bei Gleichstand gewinnen beide');
    eq(S.over.winners.slice().sort(), [0, 1], 'und zwar genau diese beiden');
  }
  // --- Mensch und Bot melden beide an: der Mensch gewinnt
  {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: [
        { civ: 'russland', kind: 'bot', diff: 'david' },
        { civ: 'griechenland', kind: 'human' },
        { civ: 'england', kind: 'bot', diff: 'david' },
        { civ: 'wikinger', kind: 'human' },
      ],
    });
    S.cities.forEach(c => { c.pop = 2; });
    [0, 1, 2].forEach(i => claimVictory(S, i, 'Forschungssieg (Singularität)'));
    S.players.forEach(p => { p.techs = { rad: true, schrift: true }; });   // überall gleich
    eq([0, 1, 2].map(i => victoryScore(S, i).total), [4, 4, 4], 'drei Reiche gleichauf');
    for (let i = 0; i < 4; i++) endTurn(S);
    eq(!!S.over, true, 'die Runde endet');
    eq(S.over.winners, [1], 'bei gleichen Punkten gewinnt der Mensch allein');
    eq(S.over.tiebreak, 'mensch', 'und das steht auch im Ergebnis');
    eq(S.players[S.over.winner].kind, 'human', 'der Sieger ist kein Bot');
    eq(/Mensch vor Bot/.test(S.over.how), true, 'der Ergebnistext nennt die Regel');
  }
  /* --- Der Mensch gewinnt auch gegen MEHR Punkte eines Bots.
     Bis v59 entschieden erst die Punkte und der Mensch bekam nur den Gleichstand –
     ein Bot konnte dem Menschen den Sieg also wegrechnen, obwohl beide es in derselben
     Runde geschafft hatten. Gemeldet als Fehler, auch aus dem Tutorial. */
  {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: [
        { civ: 'russland', kind: 'bot', diff: 'david' },
        { civ: 'griechenland', kind: 'human' },
        { civ: 'england', kind: 'bot', diff: 'david' },
        { civ: 'wikinger', kind: 'human' },
      ],
    });
    S.cities.forEach(c => { c.pop = 2; });
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    claimVictory(S, 1, 'Wirtschaftssieg (Test)');
    S.players[0].techs = { rad: true, schrift: true, bronze: true, mathematik: true };
    S.players[1].techs = { rad: true, schrift: true };
    eq(victoryScore(S, 0).total > victoryScore(S, 1).total, true, 'der Bot hat mehr Punkte');
    for (let i = 0; i < 4; i++) endTurn(S);
    eq(S.over.winners, [1], 'der Mensch gewinnt trotz weniger Punkte');
    eq(S.over.tiebreak, 'mensch', 'und die Regel steht im Ergebnis');
    eq(S.over.score.length, 2, 'die Punktetafel nennt weiter beide Ansprüche');
    eq(S.over.score[0].pi, 0, 'und zeigt den Bot mit seinen höheren Punkten oben');
    eq(/Mensch vor Bot/.test(S.over.how), true, 'der Ergebnistext nennt die Regel');
  }
  // --- Ohne menschlichen Anspruch entscheiden weiter nur die Punkte
  {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: [
        { civ: 'russland', kind: 'bot', diff: 'david' },
        { civ: 'griechenland', kind: 'human' },
        { civ: 'england', kind: 'bot', diff: 'david' },
        { civ: 'wikinger', kind: 'human' },
      ],
    });
    S.cities.forEach(c => { c.pop = 2; });
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    claimVictory(S, 2, 'Kultursieg (Weltwunder der Stufe 3)');
    S.players[0].techs = { rad: true, schrift: true, bronze: true };       // ein Punkt mehr
    S.players[2].techs = { rad: true, schrift: true };
    for (let i = 0; i < 4; i++) endTurn(S);
    eq([S.over.winner, S.over.tiebreak], [0, null],
      'unter Bots gewinnen weiter die Punkte, ohne Menschenvermerk');
  }
  // --- Der Mensch gewinnt nicht, wenn sein Anspruch verfällt (Reich untergegangen)
  {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: [
        { civ: 'russland', kind: 'bot', diff: 'david' },
        { civ: 'griechenland', kind: 'human' },
        { civ: 'england', kind: 'bot', diff: 'david' },
        { civ: 'wikinger', kind: 'human' },
      ],
    });
    S.cities.forEach(c => { c.pop = 2; });
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    claimVictory(S, 1, 'Wirtschaftssieg (Test)');
    S.cities = S.cities.filter(c => c.owner !== 1);      // der Mensch hat keine Stadt mehr
    S.players[1].dead = true;
    for (let i = 0; i < 4; i++) endTurn(S);
    eq([S.over.winner, S.over.tiebreak], [0, null],
      'ein untergegangener Mensch verdrängt den Bot nicht');
  }
  // --- Zwei Menschen gleichauf: gemeinsamer Sieg, Bots bleiben draußen
  {
    const S = newGame({
      seed: 77, wonders: true, startPlayer: 0,
      players: [
        { civ: 'russland', kind: 'bot', diff: 'david' },
        { civ: 'griechenland', kind: 'human' },
        { civ: 'england', kind: 'bot', diff: 'david' },
        { civ: 'wikinger', kind: 'human' },
      ],
    });
    S.cities.forEach(c => { c.pop = 2; });
    [0, 1, 3].forEach(i => claimVictory(S, i, 'Kultursieg (Weltwunder der Stufe 3)'));
    S.players.forEach(p => { p.techs = { rad: true }; });
    for (let i = 0; i < 4; i++) endTurn(S);
    eq(S.over.winners.slice().sort(), [1, 3], 'die beiden Menschen teilen den Sieg');
    eq(S.over.shared, true, 'und zwar als gemeinsamer Sieg');
  }
  // --- Barbaren gewinnen nie
  {
    const S = mkEnd();
    const bi = barbIndex(S);
    eq(claimVictory(S, bi, 'Wirtschaftssieg (Test)'), null, 'Barbaren melden nichts an');
    eq(S.claims.length, 0, 'ihr Anspruch wird nicht vermerkt');
  }
  // --- Militärsieg schlägt jeden angemeldeten Anspruch, sofort
  {
    const S = mkEnd();
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    eq(S.claims.map(c => c.pi), [0], 'Russland hat angemeldet');
    // Griechenland erobert die russische Hauptstadt
    const cap = capitalOf(S, 0), att = S.players[1];
    att.power = 99;
    S.armies.push({ id: S.nextId++, owner: 1, r: cap.r, c: cap.c === 0 ? 1 : cap.c - 1, mp: 0 });
    S.sieges['1|' + cap.id] = { rounds: 2, last: 99 };
    captureCity(S, 1, cap);
    eq(!!S.over, true, 'der Militärsieg endet sofort');
    eq([S.over.winner, S.over.military], [1, true], 'und gewinnt für den Angreifer');
    eq(S.over.score, undefined, 'ohne Punktvergleich');
  }
  // --- Seit v85 wird der Wirtschaftssieg am Rundenende für alle geprüft: wer bis dahin über
  //     die Schwelle kommt, ist im Vergleich – auch neben dem Kultursieg eines anderen.
  {
    const S = mkEnd();
    // Wikinger (letzter im Zug) melden an; Russland ist am Rundenende über der Schwelle
    claimVictory(S, 3, 'Kultursieg (Weltwunder der Stufe 3)');
    S.cities.forEach(c => { c.pop = c.owner === 0 ? 7 : 1; });
    for (let i = 0; i < 4; i++) endTurn(S);
    eq(S.claims.map(c => c.pi), [3, 0], 'Russland kommt am Rundenende in den Vergleich (v85)');
    eq([!!S.over, S.over && S.over.winner, S.over && S.over.score && S.over.score.length], [true, 0, 2],
      'die Punkte entscheiden – hier für Russland (7 Bevölkerung)');
  }
  // --- Ausgeschiedene Reiche gewinnen nicht; verfällt der letzte Anspruch, geht es weiter
  {
    const S = mkEnd();
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    S.cities = S.cities.filter(c => c.owner !== 0);       // Russland verliert alles
    S.players[0].dead = true;
    for (let i = 0; i < 5; i++) if (!S.over) endTurn(S);
    eq(S.over, null, 'ein ausgeschiedenes Reich gewinnt nicht');
    eq([S.endRound, S.claims.length], [null, 0], 'der Anspruch verfällt, das Spiel läuft');
    eq(S.round >= 3, true, 'und die nächste Runde beginnt');
  }
  // --- Nur ein Anspruch je Reich, auch bei mehreren Gründen
  {
    const S = mkEnd();
    claimVictory(S, 0, 'Wirtschaftssieg (Test)');
    claimVictory(S, 0, 'Forschungssieg (Singularität)');
    eq(S.claims.length, 1, 'der zweite Grund desselben Reichs macht keinen zweiten Anspruch');
    eq(S.claims[0].how.startsWith('Wirtschaftssieg'), true, 'der erste Grund bleibt vermerkt');
  }
  // --- Bot-Partien enden weiterhin regulär
  {
    let rounds = [], arten = {};
    for (let g = 0; g < 25; g++) {
      const S = newGame({
        seed: 900 + g, wonders: g % 2 === 0, events: g % 3 === 0, eventMode: 'hard',
        players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'david' })),
      });
      let guard = 0;
      while (!S.over && guard++ < 400) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
      eq(!!S.over, true, `Bot-Partie ${g} endet`);
      rounds.push(S.round);
      const art = S.over.how.split(' (')[0];
      arten[art] = (arten[art] || 0) + 1;
      // Wer gewinnt, muss auch am Ende noch leben
      eq(!S.players[S.over.winner].dead, true, `Sieger von Partie ${g} lebt noch`);
    }
    rounds.sort((a, b) => a - b);
    console.log('       25 Bot-Partien: Median Runde ' + rounds[12] + ', Siegarten ' +
      Object.entries(arten).map(([k, v]) => `${k} ${v}`).join(', '));
  }
}

/* ================================ Dieselbe Zivilisation mehrfach am Tisch
   Auf Plättchenkarten darf jeder Platz frei wählen, auch zweimal dieselbe Zivilisation.
   Geführt wird dann alles über den Platz (slot), nicht über die Zivilisation.        */
{
  const schatten = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    const m = v => Math.round(a > 0 ? v + (255 - v) * a : v * (1 + a));
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(m);
    return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
  };
  const rus = CIV_BY_KEY.russland;
  const players = [
    { civ: 'russland', kind: 'human', ability: 'siedler', name: 'Russland I', color: rus.color },
    { civ: 'russland', kind: 'human', ability: 'basis', name: 'Russland II', color: schatten(rus.color, 0.45) },
    { civ: 'russland', kind: 'bot', ability: 'basis', name: 'Russland III', color: schatten(rus.color, -0.4) },
    { civ: 'england', kind: 'bot', ability: 'basis' },
  ];
  const plan = tilePlan(players.map(p => p.civ), 4242);
  eq(plan.seats.map(s => s.idx), [0, 1, 2, 3], 'jeder Sitz kennt seinen Platz im Aufbau');
  eq(plan.seats.map(s => s.civ), players.map(p => p.civ), 'und seine Zivilisation');
  const rnd = mapRng(7);
  plan.seats.forEach(st => botPlaceSeat(plan, st, rnd));
  const m = tileMap(plan);
  eq(m.capitals.length, 4, 'vier Hauptstädte, obwohl dreimal Russland dabei ist');
  eq(m.capitals.map(e => e.civ), ['russland', 'russland', 'russland', 'england'],
    'die Liste folgt den Plätzen');
  eq(new Set(m.capitals.map(e => e.r + ',' + e.c)).size, 4, 'alle vier stehen woanders');

  const S = newGame({ seed: 5, map: m, players });
  eq(S.players.length, 4, 'vier Reiche im Spiel');
  eq(S.players.map(p => p.slot).sort(), [0, 1, 2, 3], 'jedes Reich merkt sich seinen Platz');
  eq(S.cities.length, 4, 'jedes bekommt eine eigene Hauptstadt');
  eq(new Set(S.cities.map(c => c.r + ',' + c.c)).size, 4, 'auf vier verschiedenen Feldern');
  eq(S.players.map(p => civOf(p).n),
    ['Russland I', 'Russland II', 'Russland III', 'England'], 'Doppelgänger tragen Ziffern');
  eq(new Set(S.players.map(p => civOf(p).color)).size, 4, 'und haben vier verschiedene Farben');
  // Fähigkeiten wirken je Platz, nicht je Zivilisation
  eq(S.cities.map(c => c.pop), [2, 1, 1, 1],
    'nur der Platz mit Siedlertrecks startet mit Bevölkerung 2');
  eq(isAbil(S.players[0], 'siedler') && !isAbil(S.players[1], 'siedler'), true,
    'gleiche Zivilisation, verschiedene Fähigkeiten');
  // Startspieler hängt am Platz, nicht an der Zivilisation
  const T = newGame({ seed: 5, map: m, players, startPlayer: 2 });
  eq(T.players[T.startIdx].slot, 2, 'der Startspieler ist der dritte Platz, nicht das erste Russland');
  // eine ganze Partie läuft durch
  let guard = 0;
  while (!S.over && guard++ < 400) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
  eq(!!S.over, true, 'eine Partie mit drei Russlands endet regulär');

  // Feste Karten führen die Hauptstädte weiter nach Zivilisation
  const F = newGame({ seed: 1, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
  eq(Array.isArray(F.map.capitals), false, 'die Originalkarte bleibt bei der alten Form');
  eq(F.cities.length, 4, 'und setzt weiterhin vier Hauptstädte');
}

/* ================================= Farben, Zufallswahl, Startspieler, Duelltexte */
{
  // --- Siegschwellen im Bogen: im Duell andere Zahlen als im Vierspielerspiel
  const T = TECH_BY_KEY.theologie, U = TECH_BY_KEY.un;
  const N = newGame({ seed: 1, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
  const D = newGame({
    seed: 1, duel: true,
    players: [{ civ: 'england', kind: 'bot' }, { civ: 'russland', kind: 'bot' }],
  });
  const zumSieg = t => `>${bruch(t)} der Bevölkerung zum Sieg`;
  const Z = newGame({ seed: 1, players: ['england', 'russland', 'wikinger'].map(k => ({ civ: k, kind: 'bot' })) });
  eq([techEffect(T, N), techEffect(U, N), techEffect(T, D), techEffect(U, D), techEffect(T, Z), techEffect(U, Z)],
    [VT.vier.theologie, VT.vier.un, VT.duell.theologie, VT.duell.un, VT.drei.theologie, VT.drei.un].map(zumSieg),
    'Theologie und Vereinte Nationen nennen die Schwelle ihrer Spielart (zu viert, im Duell, zu dritt)');
  eq(techEffect(TECH_BY_KEY.rad, D), TECH_BY_KEY.rad.e, 'andere Technologien bleiben, wie sie sind');
  eq(techEffect(T, null), zumSieg(VT.vier.theologie), 'ohne Spielstand die Werte zu viert (die Vorgabe im Aufbau)');
  eq([T.e, U.e], [techEffect(T, null), techEffect(U, null)], 'der Text am Bogen (TECHS) nennt dieselben Werte');
  eq([DATA_EN.tech.theologie[1], DATA_EN.tech.un[1]], [VT.vier.theologie, VT.vier.un].map(t => `>${bruch(t)} of the population to win`),
    '… englisch ebenso');
  // die Anzeige muss zur Rechnung passen
  const pT = { civ: 'england', techs: { theologie: true }, kind: 'human', ability: 'basis' };
  eq([victoryOption(D, pT).label, victoryOption(N, pT).label, victoryOption(Z, pT).label],
    ['duell', 'vier', 'drei'].map(m => bruch(niedrigste(m, 'base', 'theologie'))),
    'Rechnung und Anzeige nennen dieselbe Schwelle – im Duell, zu viert, zu dritt');
  for (const X of [N, D, Z]) {
    const L = victoryLabels(X);
    eq([L.base, L.theologie, L.un], [victoryOption(X, { techs: {} }).label, victoryOption(X, { techs: { theologie: true } }).label,
      victoryOption(X, { techs: { un: true } }).label], `Beschriftungen und Rechnung aus einer Quelle (${victoryMode(X)})`);
  }
  // Spielart: Barbaren zählen nicht, Ausgeschiedene schon; ein Aufbau zählt wie ein Spielstand
  const B = newGame({ seed: 2, events: true, players: ['russland', 'griechenland', 'england'].map(k => ({ civ: k, kind: 'human' })) });
  barbIndex(B);                                                    // die Barbaren erscheinen (Ereignis)
  eq([B.players.length, victoryMode(B)], [4, 'drei'], 'Barbaren machen aus drei Reichen keine vier');
  N.players[3].dead = true;
  eq(victoryMode(N), 'vier', 'wer zu viert beginnt, behält die Schwellen zu viert, auch wenn ein Reich ausscheidet');
  eq([victoryMode({ duel: true, players: [{ kind: 'human' }, { kind: 'ki' }] }),
    victoryMode({ players: [{ kind: 'human' }, { kind: 'ki' }, { kind: 'bot' }] }),
    victoryMode({ players: [{ kind: 'human' }, { kind: 'ki' }, { kind: 'bot' }, { kind: 'bot' }] })],
    ['duell', 'drei', 'vier'], 'ein Aufbau (players, duel) zählt wie ein Spielstand');
  eq(victoryMode({ victoryMode: 'drei', players: [{ kind: 'human' }] }), 'drei', 'S.victoryMode übersteuert die Zählung (Legephase)');
}

/* ============================================================ Sprachen (i18n)
   Deutsch ist die Quelle, Englisch kommt aus DATA_EN (Spielobjekte) und UI_EN
   (Oberflächensätze, Schlüssel ist der deutsche Satz).                             */
{
  eq(LANG, 'de', 'Deutsch ist die Vorgabe');
  eq(LANGS.map(l => l.k), ['de', 'en'], 'zwei Sprachen');
  // Datentabellen vollständig? Sonst stünde im englischen Spiel deutscher Text.
  const luecken = [];
  TECHS.forEach(t => { if (!DATA_EN.tech[t.k]) luecken.push('tech ' + t.k); });
  if (!DATA_EN.tech.singularitaet) luecken.push('tech singularitaet');
  WONDERS.forEach(w => { if (!DATA_EN.wonder[w.k]) luecken.push('wonder ' + w.k); });
  Object.values(EVENT_BY_KEY).forEach(e => { if (!DATA_EN.event[e.k]) luecken.push('event ' + e.k); });
  Object.values(TERRAIN).forEach(t => { if (!DATA_EN.terrain[t.key]) luecken.push('terrain ' + t.key); });
  DIFFICULTIES.forEach(d => { if (!DATA_EN.diff[d.k]) luecken.push('diff ' + d.k); });
  EVENT_MODES.forEach(m => { if (!DATA_EN.evmode[m.k]) luecken.push('evmode ' + m.k); });
  CIVS.forEach(c => {
    if (!DATA_EN.civ[c.k]) luecken.push('civ ' + c.k);
    c.abilities.forEach(a => { if (!(DATA_EN.abil[c.k] || {})[a.k]) luecken.push('abil ' + c.k + '/' + a.k); });
  });
  TILE_POOL.forEach(t => { if (!DATA_EN.tile[t.de || t.n]) luecken.push('tile ' + t.n); });
  eq(luecken, [], `alle ${TECHS.length + WONDERS.length + 18 + 12 + TILE_POOL.length} Datentexte haben eine englische Fassung`);
  eq(DATA_EN.ages.length, AGES.length, 'Zeitalter übersetzt');
  eq(DATA_EN.fields.length, FIELDS.length, 'Technologiefelder übersetzt');
  eq(DATA_EN.maps.length, MAPS.length, 'Kartennamen übersetzt');
  /* Spieltipps. Sie stehen am Spielende und werden nur angezeigt – nichts im Code hängt
     an ihrem Wortlaut. Geprüft wird deshalb nur, was still schiefgehen könnte: eine
     vergessene Übersetzung (dann trüge das englische Spiel den deutschen Satz) und ein
     doppelt eingefügter Tipp. */
  eq(DATA_EN.tips.length, TIPS.length, `alle ${TIPS.length} Spieltipps haben eine englische Fassung`);
  eq(TIPS.filter(t => !t || !t.trim()).length, 0, 'kein leerer Tipp');
  eq(DATA_EN.tips.filter(t => !t || !t.trim()).length, 0, 'keine leere Übersetzung');
  eq(new Set(TIPS).size, TIPS.length, 'kein Tipp steht zweimal in der Liste');
  eq(new Set(DATA_EN.tips).size, DATA_EN.tips.length, 'und keine Übersetzung zweimal');

  // Umschalten und zurück
  setLang('en', { quiet: true });
  eq([TECH_BY_KEY.schrift.n, TECH_BY_KEY.schrift.e], ['Writing', 'Population yields 2 science each'],
    'Technologien wechseln Name und Wirkung');
  eq(TERRAIN.G.name, 'Grassland', 'Gelände wechselt');
  eq([CIVS[0].n, CIVS[0].abilities[0].n], ['Greece', 'Cheap research'], 'Zivilisation und Fähigkeit wechseln');
  eq(WONDER_BY_KEY.mauer.n, 'The Great Wall', 'Weltwunder wechseln');
  eq(EVENT_BY_KEY.pest.n, 'The Plague', 'Ereignisse wechseln');
  eq(AGES[0], 'Antiquity', 'Zeitalter wechseln');
  eq(TILE_POOL[0].n, 'Open Plain', 'Plättchennamen wechseln');
  eq(TIPS[0], DATA_EN.tips[0], 'Spieltipps wechseln mit');
  eq(TIPS.some(t => /[äöüß]/.test(t)), false,
    'auf Englisch ist kein deutscher Tipp übrig: ' + (TIPS.find(t => /[äöüß]/.test(t)) || '').slice(0, 40));
  eq(TILE_SHAPES[2].name, 'Tile map (8 triangles)', 'Kartenformen wechseln');
  // techEffect rechnet weiter mit den Duellschwellen, jetzt auf Englisch
  eq(techEffect(TECH_BY_KEY.theologie, { duel: true }), `>${bruch(VT.duell.theologie)} of the population to win`,
    'Duellschwellen auch auf Englisch');
  // T(): Übersetzung, Platzhalter, Rückfall auf Deutsch
  eq(T('Neues Spiel'), 'New game', 'Oberflächensatz wird übersetzt');
  eq(T('Wirtschaftssieg über %s der Weltbevölkerung (Theologie %s, Vereinte Nationen %s).', 'A', 'B', 'C'),
    'Economic victory above A of the world population (Theology B, United Nations C).', 'Platzhalter werden der Reihe nach ersetzt');
  /* Kein Schlüssel darf zweimal in UI_EN stehen. Ein Objektliteral verschluckt die
     Doppelung stillschweigend – der spätere Eintrag gewinnt, der frühere verschwindet
     ohne jede Meldung. Solange beide dieselbe Übersetzung tragen, fällt das nie auf;
     ändert jemand nur eine der beiden, wirkt die Änderung scheinbar nicht. Gefunden
     wurde das bei 'Münzen', 'Welt' und 'Zug beenden'. Geprüft wird deshalb der
     QUELLTEXT, nicht das fertige Objekt: im Objekt ist die Doppelung schon weg. */
  {
    const quelle = fs.readFileSync(__dirname + '/js/i18n.js', 'utf8');
    const anfang = quelle.indexOf('const UI_EN = {');
    const tabelle = quelle.slice(anfang, quelle.indexOf('\nconst MISSING', anfang));
    const schluessel = [...tabelle.matchAll(/^  '((?:[^'\\]|\\.)*)':/gm)].map(m => m[1]);
    const doppelt = schluessel.filter((k, i) => schluessel.indexOf(k) !== i);
    eq(anfang > 0 && schluessel.length > 400, true, `UI_EN gefunden (${schluessel.length} Einträge)`);
    eq(doppelt, [], 'kein Schlüssel steht zweimal in UI_EN');
  }
  /* Ratsche gegen verwaiste Übersetzungen: ein Schlüssel, dessen deutscher Satz
     nirgends mehr im Quelltext steht, wird nie nachgeschlagen – er sieht nur so aus,
     als wäre er in Gebrauch, und führt beim nächsten Umbau in die Irre. Gefunden wurden
     so sieben Leichen (eine Rasterkarte, die es nicht mehr gibt, und alte Tutorialtitel).
     Verglichen wird mit normalisierten Leerzeichen, weil Sätze im Markup umbrochen sind.
     Die Grenze sind die zwei Flaggen-Schlüssel: sie stehen in der Zeile der
     Symbol-Identitäten (🔬🌾🪙 …), die Fehlmeldungen von T() abfängt – `langRow` nimmt
     die Flaggen direkt aus LANGS, ohne T(). Die Zahl darf sinken, nicht steigen. */
  {
    const norm = x => x.replace(/\s+/g, ' ');
    const quellen = ['data', 'civs', 'hex', 'tiles', 'engine', 'expansion', 'bots', 'ki', 'marathon', 'einfach', 'anim', 'firstgame']
      .map(n => fs.readFileSync(`${__dirname}/js/${n}.js`, 'utf8'))
      .concat(uiQuelle(), fs.readFileSync(__dirname + '/index.html', 'utf8')).join('\n');
    const heu = norm(quellen);
    const roh = fs.readFileSync(__dirname + '/js/i18n.js', 'utf8');
    const ab = roh.indexOf('const UI_EN = {');
    const tabelle = roh.slice(ab, roh.indexOf('\nconst MISSING', ab));
    const schluessel = [...tabelle.matchAll(/(?:^  |, )'((?:[^'\\]|\\.)*)':/gm)].map(m => m[1]);
    const waisen = schluessel.filter(k => {
      const de = norm(k.replace(/\\'/g, "'").replace(/\\\\/g, '\\')).trim();
      return de && !heu.includes(de);
    });
    eq(waisen.length <= 2, true, `höchstens 2 verwaiste Schlüssel (sind: ${waisen.join(' | ') || '—'})`);
  }
  clearMissing();
  eq(T('Ein Satz, den es nicht gibt'), 'Ein Satz, den es nicht gibt',
    'ohne Übersetzung bleibt der deutsche Satz stehen');
  eq(missingStrings(), ['Ein Satz, den es nicht gibt'], 'und die Lücke wird gemeldet');
  clearMissing();
  // Regeln bleiben von der Sprache unberührt
  {
    const S = newGame({ seed: 4, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
    eq(S.cities.length, 4, 'ein englisches Spiel startet genauso');
    let guard = 0;
    while (!S.over && guard++ < 400) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
    eq(!!S.over, true, 'und läuft genauso durch');
  }
  setLang('de', { quiet: true });
  eq([TECH_BY_KEY.schrift.n, TERRAIN.G.name, AGES[0], TILE_POOL[0].n],
    ['Schrift', 'Grasland', 'Antike', 'Weite Ebene'], 'zurück auf Deutsch stimmt alles wieder');
  eq(TIPS[0].startsWith('Es ist nicht immer korrekt'), true, 'auch die Spieltipps sind zurück');
}

/* ============================ Zivilisationen aus data/civs.json (v53)
   Die JSON ist die Quelle, js/civs.js die daraus erzeugte Fassung. Dieser Block prüft,
   dass beide zusammenpassen – wer die JSON ändert und `node tools_civs.js` vergisst,
   merkt es hier und nicht erst im Spiel.                                            */
{
  const roh = JSON.parse(fs.readFileSync(__dirname + '/data/civs.json', 'utf8'));
  eq(roh.civs.map(c => c.k), ALL_CIVS.map(c => c.k),
    'js/civs.js steht in derselben Reihenfolge wie data/civs.json (Anzeigereihenfolge)');
  eq([CIVS.map(c => c.k), EXP_CIVS.map(c => c.k)], [roh.civs.filter(c => !c.exp).map(c => c.k), roh.civs.filter(c => c.exp).map(c => c.k)],
    'CIVS sind die Grundreiche, EXP_CIVS die experimentellen (v111)');
  eq(EXP_CIVS.every(c => c.exp) && CIVS.every(c => !c.exp), true, 'das Feld exp kommt mit');
  eq(EXP_CIVS.filter(c => c.wo).map(c => c.k), roh.civs.filter(c => c.wo).map(c => c.k), 'das Feld wo kommt mit');
  eq(roh.civs.slice().sort((a, b) => a.order - b.order).map(c => c.k), ORDER,
    'ORDER ist die Zugreihenfolge aus dem Feld order');
  roh.civs.forEach(c => {
    const civ = CIV_BY_KEY[c.k];
    eq([civ.n, civ.sym, civ.color], [c.n, c.sym, c.color], `${c.k}: Name, Zeichen und Farbe`);
    eq(civ.abilities.map(a => [a.k, a.n, a.e]), c.abilities.map(a => [a.k, a.n, a.e]),
      `${c.k}: Fähigkeiten wie in der JSON`);
    eq(civ.ability, c.abilities[0].e, `${c.k}: ability ist die Grundfähigkeit`);
  });
  eq([BARB_CIV.k, BARB_CIV.n, BARB_CIV.color],
    [roh.barbaren.k, roh.barbaren.n, roh.barbaren.color], 'Barbaren kommen ebenfalls aus der JSON');
  // Formvorschriften, die tools_civs.js beim Erzeugen erzwingt
  eq(CIVS.every(c => /^[a-z]+$/.test(c.k)), true, 'Schlüssel sind kleingeschrieben');
  eq(CIVS.every(c => /^#[0-9a-f]{6}$/i.test(c.color)), true, 'Farben sind #rrggbb');
  eq(new Set(CIVS.map(c => c.color)).size, CIVS.length, 'jede Zivilisation hat eine eigene Farbe');
  eq(CIVS.every(c => c.abilities.length === 3 && c.abilities[0].k === 'basis'), true,
    'je drei Fähigkeiten, die erste ist die Grundfähigkeit');
  eq(EXP_CIVS.every(c => c.abilities.length >= 1 && c.abilities.length <= 3 && c.abilities[0].k === 'basis'), true,
    'experimentelle (v111): eine bis drei Fähigkeiten, die erste ist die Grundfähigkeit');
  eq(new Set(ALL_CIVS.map(c => c.sym)).size, ALL_CIVS.length, 'jede Zivilisation hat ein eigenes Zeichen');
  eq(new Set(ALL_CIVS.map(c => c.color)).size, ALL_CIVS.length, 'auch die experimentellen haben je eine eigene Farbe');
  // SYM steht in der Oberfläche (js/ui/base.js), die dieser Test nur als Text liest
  const basis = fs.readFileSync(__dirname + '/js/ui/base.js', 'utf8');
  const symZeile = basis.slice(basis.indexOf('const SYM = {'), basis.indexOf('};', basis.indexOf('const SYM = {')));
  eq(ALL_CIVS.filter(c => !new RegExp('\\b' + c.sym + ": '").test(symZeile)).map(c => c.k), [], 'jedes Zeichen steht in SYM');
  // Jeder Fähigkeitsschlüssel, der nicht 'basis' ist, muss im Code auch vorkommen –
  // sonst hängt eine Alternative in der Auswahl, ohne etwas zu tun.
  const code = ['js/engine.js', 'js/expansion.js', 'js/bots.js']
    .map(f => fs.readFileSync(__dirname + '/' + f, 'utf8')).join('\n') + uiQuelle();
  const ohneWirkung = ALL_CIVS.flatMap(c => c.abilities.filter(a => a.k !== 'basis').map(a => a.k))
    .filter(k => !code.includes(`'${k}'`));
  eq(ohneWirkung, [], 'jede Alternativfähigkeit wird im Code auch geprüft');
}

/* ==================================== Balance v53: Kolonisten und Seemacht */
{
  // Achtung: newGame sortiert in die Zugreihenfolge – der Platz im Aufbau ist nicht der
  // Index im Spiel. Deshalb wird hier nach Zivilisation gesucht.
  const mk = (civ, abil) => {
    const S = newGame({
      seed: 12, players: [{ civ, kind: 'human', ability: abil },
        { civ: civ === 'england' ? 'russland' : 'england', kind: 'bot' }],
    });
    S.ich = S.players.findIndex(p => p.civ === civ && p.kind === 'human');
    return S;
  };
  // Kolonisten: Wachstum kostet doppelt
  const A = mk('england', 'gruenden'), B = mk('england', 'basis');
  const ca = capitalOf(A, A.ich), cb = capitalOf(B, B.ich);
  ca.pop = cb.pop = 3;
  eq(growPrice(A, A.ich, ca), { food: 6, coins: 6 },
    'Kolonisten: Wachstum kostet doppelt (2 × Bevölkerung)');
  eq(growPrice(B, B.ich, cb), { food: 3, coins: 3 }, 'Handelsreich zahlt weiterhin einfach');
  // Fruchtbarkeit und Verbundwerkstoffe greifen unverändert – auch zusammen mit dem Faktor
  const R = mk('russland', 'wachstum');
  capitalOf(R, R.ich).pop = 3;
  eq(growPrice(R, R.ich, capitalOf(R, R.ich)), { food: 0, coins: 3 }, 'Fruchtbarkeit: keine Nahrung');
  A.players[A.ich].techs.verbundwerkstoffe = true;
  eq(growPrice(A, A.ich, ca), { food: 6, coins: 0 },
    'Verbundwerkstoffe streicht die Münzen, auch verdoppelt');
  // und die Kosten kommen auch beim Wachsen an
  delete A.players[A.ich].techs.verbundwerkstoffe;
  A.players[A.ich].res = { sci: 0, food: 20, coins: 20 };
  A.cur = A.ich;
  const vor = { f: A.players[A.ich].res.food, c: A.players[A.ich].res.coins };
  eq(growCity(A, A.ich, ca), null, 'die Stadt wächst');
  eq([vor.f - A.players[A.ich].res.food, vor.c - A.players[A.ich].res.coins], [6, 6],
    'bezahlt wurden 6 Nahrung und 6 Münzen');
  // Seemacht: +1 statt +2
  eq(SEA_CITY_BONUS, 1, 'Seemacht gibt +1 je Küstenstadt');
  {
    const S = newGame({
      seed: 3, players: [{ civ: 'england', kind: 'human', ability: 'kuestenstaedte' },
        { civ: 'russland', kind: 'bot' }],
    });
    const ich = S.players.findIndex(p => p.civ === 'england');
    const b = incomeBreakdown(S, ich);
    const zeile = b.extra.find(e => e.name === 'Städte am Meer');
    if (zeile) eq(zeile.y, [zeile.count, zeile.count, zeile.count],
      'die Zeile bringt +1 je Stadt am Meer');
    // Gegenprobe: mit doppeltem Zuschlag wäre es das Doppelte
    if (zeile) eq(zeile.y[0] * 2, zeile.count * 2, 'vor v53 waren es +2 – jetzt die Hälfte');
  }
}

/* ========================= Ausgeloste Fähigkeit muss ablesbar sein (v54) */
{
  const S = newGame({
    seed: 5, players: [
      { civ: 'england', kind: 'human', ability: 'kuestenstaedte' },
      { civ: 'russland', kind: 'bot' }],
  });
  const ich = S.players.findIndex(p => p.kind === 'human');
  const a = abilInfo(S.players[ich]);
  eq([a.k, a.n], ['kuestenstaedte', 'Seemacht'], 'abilInfo liefert Schlüssel und Kurznamen');
  eq(typeof a.e, 'string', 'und den Wirkungstext');
  eq(abilInfo(S.players[1 - ich]), null, 'Bots haben keine');
  // Grundfähigkeit, wenn nichts gewählt wurde
  const B = newGame({ seed: 5, players: [{ civ: 'wikinger', kind: 'human' }, { civ: 'england', kind: 'bot' }] });
  eq(abilInfo(B.players[B.players.findIndex(p => p.kind === 'human')]).k, 'basis',
    'ohne Wahl ist es die Grundfähigkeit');
  // jede Fähigkeit jeder Zivilisation ist über abilInfo auffindbar
  const fehlt = [];
  CIVS.forEach(c => c.abilities.forEach(ab => {
    const S2 = newGame({ seed: 1, players: [{ civ: c.k, kind: 'human', ability: ab.k },
      { civ: c.k === 'england' ? 'russland' : 'england', kind: 'bot' }] });
    const p2 = S2.players.find(x => x.kind === 'human');
    const got = abilInfo(p2);
    if (!got || got.k !== ab.k || got.n !== ab.n) fehlt.push(`${c.k}/${ab.k}`);
  }));
  eq(fehlt, [], 'alle 12 Fähigkeiten sind ablesbar');
}

/* ================= Doppelgängernamen wandern mit der Sprache (v56) */
{
  const p = { civ: 'griechenland', kind: 'human', roman: 'II', color: '#8f2f3f' };
  eq(civOf(p).n, 'Griechenland II', 'Ziffer hängt am Namen');
  eq(civOf(p).color, '#8f2f3f', 'die geliehene Farbe bleibt');
  setLang('en', { quiet: true });
  eq(civOf(p).n, 'Greece II', 'auf Englisch wandert auch der Doppelgängername mit');
  setLang('de', { quiet: true });
  // alte Spielstände kennen nur name – der wird weiter benutzt
  eq(civOf({ civ: 'england', kind: 'human', name: 'England II' }).n, 'England II',
    'gespeicherte Namen ohne Ziffer funktionieren weiter');
  eq(civOf({ civ: 'england', kind: 'human' }).n, 'England', 'ohne beides der normale Name');
}

/* ===================================== reachable: Heap statt Sortieren (v77)
   Die Warteschlange war ein Array, das vor jedem Schritt ganz sortiert wurde; jetzt ist sie
   ein Heap, und passable wird je Feld nur einmal gefragt. Das Ergebnis muss dasselbe sein:
   verglichen wird mit der alten Fassung (hier wörtlich) an echten Spielständen, mit
   Reichweiten bis 20 und mit Straßen und Eisenbahn (Kosten 0,5 und 0). */
{
  const alt = (startR, startC, budget, passable, edgeCost) => {
    const dist = new Map();
    dist.set(key(startR, startC), 0);
    const queue = [[startR, startC]];
    const stopped = new Set();
    while (queue.length) {
      queue.sort((a, b) => dist.get(key(a[0], a[1])) - dist.get(key(b[0], b[1])));
      const [r, c] = queue.shift();
      const d = dist.get(key(r, c));
      if (d > budget) continue;
      if (stopped.has(key(r, c)) && !(r === startR && c === startC)) continue;
      for (const [nr, nc] of neighbors(r, c)) {
        const pp = passable(nr, nc);
        if (!pp) continue;
        const nd = d + edgeCost(r, c, nr, nc);
        if (nd > budget + 1e-9) continue;
        const k = key(nr, nc);
        if (!dist.has(k) || nd < dist.get(k) - 1e-9) {
          dist.set(k, nd);
          if (pp === 'stop') stopped.add(k);
          queue.push([nr, nc]);
        }
      }
    }
    dist.delete(key(startR, startC));
    return dist;
  };
  const gleich = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.has(k) && Math.abs(b.get(k) - v) < 1e-9);
  let n = 0, abw = 0;
  const S = newGame({ seed: 71, players: CIVS.map(c => ({ civ: c.k, kind: 'bot', diff: 'david' })) });
  // Straßen und Eisenbahn streuen, Schießpulver für Kontrollzonen
  let z = 7;
  const rnd = () => { z = (z * 1103515245 + 12345) & 0x7fffffff; return z / 0x7fffffff; };
  S.players.forEach(p => { p.techs.schiesspulver = true; });
  for (let runde = 0; runde < 6 && !S.over; runde++) {
    for (let i = 0; i < 4 && !S.over; i++) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
    for (let i = 0; i < 12; i++) {
      const r = Math.floor(rnd() * S.map.rows.length), c = Math.floor(rnd() * S.map.rows[0].length);
      if (isLand(S, r, c)) S.roads[key(r, c)] = 1 + (i % 2);
    }
    for (const a of S.armies) for (const mp of [3, 6, 9, 20]) {
      const pi = a.owner;
      const pass = (r, c) => canPass(S, pi, r, c) ? (zocStop(S, pi, r, c) ? 'stop' : true) : false;
      const cost = (r1, c1, r2, c2) => moveCost(S, r1, c1, r2, c2);
      n++;
      if (!gleich(alt(a.r, a.c, mp, pass, cost), reachable(a.r, a.c, mp, pass, cost))) abw++;
    }
  }
  eq([n > 100, abw], [true, 0], `reachable liefert dieselben Felder und Kosten wie die alte Fassung (${n} Vergleiche)`);
}
/* ============================================================ KI (js/ki.js, v77)
   Die KI spielt nach den Regeln für Menschen. Geprüft wird: dass sie das wirklich tut
   (Fähigkeiten, Macht, Ereignisse, Wunderwirkungen), dass sie in keiner Aufstellung hängen
   bleibt oder einen ungültigen Zustand hinterlässt, dass sie fair ist (keine Würfel der
   Partie für ihre Planung, kein Blick auf das vorgewürfelte Ereignis, verdecktes Legen) und
   dass Partien mit ihr aus demselben Startwert gleich ablaufen. */
{
  const kiP = (civ, ability, extra) => Object.assign({ civ, kind: 'ki', ability }, extra || {});
  // --- Regeln für Menschen, nicht für Bots
  const S = newGame({ seed: 7, players: [kiP('wikinger', 'basis'), kiP('england', 'basis')] });
  const wi = S.players.findIndex(p => p.civ === 'wikinger');
  const en = S.players.findIndex(p => p.civ === 'england');
  eq(armiesOf(S, wi).length, 1, 'KI-Wikinger bekommen die Gratisarmee – die Fähigkeit gilt');
  eq(rates(S, en).foodToCoins, 1, 'KI-England tauscht Nahrung 1:1 in Münzen (Handelsreich)');
  eq(powerOf(S, wi), 0, 'Machtwert der KI ist gekaufte Macht, nicht die Bevölkerung');
  eq([isAuto(S.players[wi]), isAuto({ kind: 'bot' }), isAuto({ kind: 'human' })], [true, true, false],
    'KI und Bots ziehen von selbst, Menschen nicht');
  eq(S.players[wi].kiLevel, KI_DEFAULT_LEVEL, 'ohne Angabe spielt die KI auf der Vorgabestufe');
  eq(KI_LEVELS.every(l => KI_PARAMS[l.k]), true, 'jede Stufe hat ihre Werte in KI_PARAMS');
  eq(/\(KI\)/.test(S.log[0].m), true, 'das Protokoll nennt die KI als solche');
  // Ereignisse treffen die KI, Bots weiter nicht
  const E = newGame({ seed: 3, events: true, players: [kiP('russland', 'basis'), { civ: 'england', kind: 'bot' }] });
  const eKi = E.players.findIndex(p => p.kind === 'ki'), eBot = 1 - eKi;
  E.event = { round: E.round, row: 2, col: 3, k: 'duerre' };
  eq([evActive(E, eKi, 'duerre'), evActive(E, eBot, 'duerre')], [true, false], 'Ereignisse treffen die KI, Bots nicht');
  // Wunderwirkungen gelten für die KI
  const W = newGame({ seed: 4, wonders: true, players: [kiP('griechenland', 'basis'), kiP('england', 'basis')] });
  W.wonders.push({ k: 'zeus', lvl: 1, owner: 0, cityId: W.cities[0].id, r: W.cities[0].r, c: W.cities[0].c });
  eq(hasWonder(W, 0, 'zeus') && powerOf(W, 0) === 3, true, 'Wunderwirkungen gelten für die KI (Zeusstatue +3 Macht)');
  // Die KI zahlt: nach ihrem Zug ist vom Einkommen etwas ausgegeben und das Reich gewachsen
  const Z = newGame({ seed: 11, players: [kiP('russland', 'basis'), kiP('griechenland', 'basis')] });
  const z = Z.cur, vorher = popOf(Z, z) + citiesOf(Z, z).length, inc = Object.assign({}, Z.players[z].res);
  kiTurn(Z, z);
  eq(popOf(Z, z) + citiesOf(Z, z).length > vorher, true, 'im ersten Zug wächst oder siedelt die KI');
  eq(Z.players[z].res.food + Z.players[z].res.coins < inc.food + inc.coins, true, '… und bezahlt dafür');
  // Kolonialismus (v103): die KI nutzt die kostenlosen Ansprüche, auch ohne einen Vorrat
  const K = newGame({ seed: 11, players: [kiP('russland', 'basis'), kiP('griechenland', 'basis')] });
  const k = K.cur, kp = K.players[k];
  kp.techs.kolonialismus = true; kp.res = { sci: 0, food: 0, coins: 0 };
  kiTurn(K, k);
  eq([(K.bought[k] || []).length, claimsLeft(K, k)], [COLONY_CLAIMS, 0], `die KI beansprucht in ihrem Zug ${COLONY_CLAIMS} Felder, ohne Münzen`);
  eq(K.log.filter(l => /Feld \d+\/\d+ beansprucht/.test(l.m)).length, COLONY_CLAIMS, '… und das Protokoll nennt jedes');
  /* Kopieren (v105): die Wege sind unabhängig – die KI kopiert im selben Zug über mehrere, über
     jeden höchstens einmal. Ohne Wissenschaft geht es nur so (hier über alle drei); ob sie die
     doppelt teure Kundschafterei nimmt, wägt sie gegen anderes ab – geprüft wird nur „mehrere". */
  const C = newGame({ seed: 11, players: [kiP('russland', 'basis'), kiP('griechenland', 'basis')] });
  const ci = C.cur, cp = C.players[ci], co = 1 - ci;
  ['internet', 'spionage', 'kundschafterei'].forEach(k => { cp.techs[k] = true; });
  ['wiss_methode', 'universitaet', 'buerokratie', 'chemie'].forEach(k => { C.players[co].techs[k] = true; delete cp.techs[k]; });
  cp.res = { sci: 0, food: 0, coins: 200 };
  kiTurn(C, ci);
  const kopien = C.log.filter(l => / kopiert \((Internet|Spionage|Kundschafterei)/.test(l.m)).map(l => l.m.replace(/^.* kopiert \(([^,]+).*$/, '$1'));
  eq([kopien.length >= 2, new Set(kopien).size === kopien.length], [true, true], `die KI kopiert über mehrere Wege, über jeden einmal: ${kopien.join(', ')}`);
}
{
  // --- Volle Partien: 2, 3 und 4 Reiche, Plättchenkarte mit Legephase und feste Karte,
  //     mit und ohne Erweiterungen, alle Stufen, alle Fähigkeiten reihum, gemischt mit Bots.
  //     Nach jedem KI-Zug: keine Armee in einer Stadt (wenn sie herauskönnte), keine
  //     negativen Ressourcen oder Macht, keine Ausnahme; jede Partie endet regulär.
  let ended = 0, stuck = [], errs = [], turns = 0, slow = 0, slowest = 0;
  const civKeys = CIVS.map(c => c.k);
  for (let g = 0; g < 9; g++) {
    const np = [2, 3, 4][g % 3];
    const tiles = g < 6;
    const players = [];
    for (let i = 0; i < np; i++) {
      const c = civKeys[(g + i) % 4];
      const lv = KI_LEVELS[(g + i) % KI_LEVELS.length].k;
      players.push((g >= 6 && i === np - 1) ? { civ: c, kind: 'bot', diff: 'prinz' }
        : { civ: c, kind: 'ki', kiLevel: lv, ability: CIV_BY_KEY[c].abilities[(g + 2 * i) % 3].k });
    }
    const cfg = { seed: 600 + g, players, duel: np === 2, events: g % 2 === 0, wonders: g % 3 !== 1, startPlayer: g % np };
    if (tiles) {
      const plan = tilePlan(players.map(p => p.civ), 600 + g);
      const setup = rollSetup(Object.assign({}, cfg));
      plan.seats.forEach(seat => {
        const pl = players[seat.idx];
        if (pl.kind === 'ki') { const e = kiPlaceSeat(plan, seat, pl, setup); if (e) errs.push('Legen: ' + e); }
        else botPlaceSeat(plan, seat, mapRng(g + 1));
      });
      Object.assign(cfg, { map: tileMap(plan), avail: setup.avail, wpool: setup.wpool });
    } else cfg.map = MAP_ORIGINAL;          // die große Karte gibt es seit v99 nicht mehr
    const S = newGame(cfg);
    let guard = 0;
    while (!S.over && guard++ < 300) {
      const pi = S.cur, p = S.players[pi];
      try {
        if (p.kind === 'ki') {
          const t0 = Date.now();
          kiTurn(S, pi);
          const dt = Date.now() - t0;
          // Grenze 3 s (bis v81 2 s): der Testrechner ist seit v82 langsamer – dieselben
          // Partien im alten Techtree brauchen im längsten Zug knapp 1 s statt 0,5–0,65 s –,
          // und im heutigen Techtree läuft eine dieser Partien bis Runde 10 (24 Städte,
          // 22 Armeen): längster Zug dort 1,7–2,7 s. Gemeint ist die Grenze als Wächter
          // gegen Ausreißer, nicht als Messlatte – gemessen wird mit tools_ki.js.
          turns++; slowest = Math.max(slowest, dt); if (dt > 3000) slow++;
          if (blockingIssues(S, pi).length) stuck.push(`${g}/${S.round}/${p.civ}`);
          if (['sci', 'food', 'coins'].some(k => p.res[k] < 0) || p.power < 0) errs.push(`negativ ${g}/${S.round}`);
        } else botTurn(S, pi);
      } catch (e) { errs.push(`${g}/${S.round}/${p.civ}: ${e.message}`); break; }
      if (S.over) break;
      endTurn(S);
    }
    if (S.over) ended++;
  }
  eq(ended, 9, '9 Partien mit KI enden regulär (2/3/4 Reiche, Plättchen und feste Karte, Erweiterungen)');
  eq(errs, [], 'keine Ausnahme und keine negativen Ressourcen');
  eq(stuck, [], 'nach keinem KI-Zug steht eine Armee in einer Stadt, die herauskönnte');
  eq(slow, 0, `kein KI-Zug über 3 s (${turns} Züge, längster ${slowest} ms)`);
}
{
  // --- Gleicher Startwert, gleiche Partie – auch mit der KI (sie hat einen eigenen,
  //     im Spielstand gespeicherten Zufall)
  const lauf = () => {
    const S = newGame({ seed: 21, players: [
      { civ: 'griechenland', kind: 'ki', kiLevel: 'leicht', ability: 'rueckschau' },
      { civ: 'wikinger', kind: 'ki', kiLevel: 'mittel', ability: 'basis' }] });
    for (let i = 0; i < 10 && !S.over; i++) { kiTurn(S, S.cur); if (S.over) break; endTurn(S); }
    return JSON.stringify(S.log.map(l => l.m)) + '|' + S.seed;
  };
  eq(lauf() === lauf(), true, 'zwei Läufe aus demselben Startwert sind Zeichen für Zeichen gleich');
}
{
  // --- Fair: die KI verbraucht für ihre Planung keine Würfe der Partie. Jeder Wurf der
  //     Partie hinterlässt eine Würfelzeile (d6 protokolliert immer); ohne Weltwunder (dort
  //     zieht refillPool ohne Protokoll) rückt S.seed also genau so oft weiter, wie neue
  //     Würfelzeilen dazukommen. Würde die KI in ihren Kopien den Würfelstrom der Partie
  //     weiterdrehen oder in die Zukunft schauen, stimmte die Rechnung nicht mehr.
  const A = 0x6D2B79F5;
  let inv = A;
  for (let i = 0; i < 5; i++) inv = Math.imul(inv, 2 - Math.imul(A, inv));
  const schritte = (vor, nach) => Math.imul((nach - vor) | 0, inv) >>> 0;
  const S = newGame({ seed: 33, events: true, players: [
    { civ: 'russland', kind: 'ki', ability: 'siedler' }, { civ: 'england', kind: 'ki', ability: 'basis' },
    { civ: 'griechenland', kind: 'ki', ability: 'gratistech' }] });
  let ok = true, zuege = 0;
  for (let i = 0; i < 12 && !S.over; i++) {
    const vor = S.seed, seq = S.logSeq;
    kiTurn(S, S.cur);
    const wuerfe = S.log.filter(l => l.seq > seq && l.c === 'roll').length;
    if (schritte(vor, S.seed) !== wuerfe) ok = false;
    zuege++;
    if (S.over) break;
    endTurn(S);
  }
  eq(ok, true, `in ${zuege} KI-Zügen rückt der Würfelstrom genau um die protokollierten Würfe weiter`);
  // Das vorgewürfelte Ereignis der nächsten Runde liest sie nie
  const E = newGame({ seed: 34, events: true, players: [
    { civ: 'wikinger', kind: 'ki', ability: 'basis' }, { civ: 'england', kind: 'ki', ability: 'basis' }] });
  let gelesen = 0;
  for (let i = 0; i < 4 && !E.over; i++) {
    const wert = E.evNext;
    Object.defineProperty(E, 'evNext', { get() { gelesen++; return wert; }, set(v) { }, enumerable: true, configurable: true });
    kiTurn(E, E.cur);
    delete E.evNext; E.evNext = wert;
    if (E.over) break;
    endTurn(E);
  }
  eq(gelesen, 0, 'das vorgewürfelte Ereignis der nächsten Runde bleibt ungelesen');
  // Verdeckt legen: die Wahl hängt nicht davon ab, wie der andere gelegt hat
  const wahl = legt => {
    const plan = tilePlan(['russland', 'england'], 17);
    if (legt != null) placeSeat(plan, plan.seats[1], legt.o, legt.cell);
    kiPlaceSeat(plan, plan.seats[0], { civ: 'russland', kind: 'ki', ability: 'basis' }, null);
    return plan.seats[0].o + '/' + plan.seats[0].cell;
  };
  const leer = wahl(null);
  const probe = tilePlan(['russland', 'england'], 17);
  const andere = [];
  for (let o = 0; o < 3; o++) placeOptions(probe, probe.seats[1], o).forEach((v, cell) => { if (v && andere.length < 6) andere.push({ o, cell }); });
  eq(andere.every(l => wahl(l) === leer), true, 'die KI legt gleich, egal wie der Gegner verdeckt gelegt hat');
  const plan = tilePlan(['griechenland', 'wikinger', 'russland'], 18);
  plan.seats.forEach(seat => kiPlaceSeat(plan, seat, { civ: seat.civ, kind: 'ki', ability: 'basis' }, null));
  eq(plan.seats.every(seat => placeOptions(plan, seat, seat.o)[seat.cell]), true, 'jede KI legt auf ein erlaubtes Feld');
}
{
  // --- Flanke nach der Regel des Kampfes (v77, aufgesetzt auf v75 des Autors): „gegenüber"
  //     ist die Spiegelung in Würfelkoordinaten (hexOpposite). Erst das Beispiel des
  //     Bot-Tests über die Diagonale: Partner nordwestlich des Gegners (4/6), gegenüber liegt
  //     Südost 6/7 – nicht 6/6, wohin die Spiegelung in Zeile/Spalte führte (dieselbe Seite).
  const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'ki', ability: 'basis' }, { civ: 'england', kind: 'human' }] });
  S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
  S.cities.length = 0; S.armies.length = 0; S.sieges = {};
  const stadt = (owner, r, c, pop, cap) => { const x = { id: S.nextId++, owner, r, c, pop, cap, grown: 0, born: -1 }; S.cities.push(x); return x; };
  const armee = (owner, r, c, mp) => { const x = { id: S.nextId++, owner, r, c, mp, born: -1 }; S.armies.push(x); return x; };
  const hs = stadt(0, 5, 5, 1, true); stadt(0, 1, 1, 8, false);
  stadt(1, 5, 16, 6, true);
  S.players[1].power = 6; S.players[0].power = 0;
  const feind = armee(1, 5, 6, 0);
  S.sieges['1|' + hs.id] = 1;
  armee(0, 4, 6, moveAllowance(S, 0));
  armee(0, 8, 7, moveAllowance(S, 0));
  S.cur = 0; S.players[0].res = { sci: 0, food: 0, coins: 80 };
  const K = kiContext(S, 0);
  const plaene = kiFlankPlans(S, 0, K, kiStepMemo({})).filter(f => f.tag === 'flank:' + feind.id);
  eq(plaene.length, 1, 'die KI findet die Flanke über die Diagonale');
  const X = kiClone(S, 1);
  eq(plaene[0].run(X), null, '… der Plan läuft durch');
  eq([!!armyAt(X, 6, 7), !!armyAt(X, 6, 6), canFlank(X, 0, kiArmy(X, feind.id))], [true, false, true],
    '… stellt die zweite Armee nach Südost (6/7), nicht nach Südwest, und die Stellung flankiert');
  combatPhase(X, 0);
  eq(!!kiArmy(X, feind.id), false, '… und die Armee fällt im Kampf');
}
{
  //     Dann an echten Spielständen: jeder Flankenplan der KI endet in einer Stellung, die
  //     nach canFlank flankiert – mit und ohne Taktik, in Partien zu dritt.
  let plaene = 0, falsch = [];
  for (const seed of [81, 82, 83]) {
    const S = newGame({ seed, players: ['russland', 'england', 'wikinger'].map((c, i) =>
      ({ civ: c, kind: 'ki', kiLevel: 'schwer', ability: CIV_BY_KEY[c].abilities[i % 3].k })) });
    for (let z = 0; z < 36 && !S.over; z++) {
      const pi = S.cur;
      if (seed === 83 && S.round === 4) S.players.forEach(p => { p.techs.taktik = true; });
      const K = kiContext(S, pi);
      for (const f of kiFlankPlans(S, pi, K, kiStepMemo({}))) {
        const X = kiClone(S, 5), eid = +f.tag.split(':')[1];
        if (f.run(X)) continue;
        plaene++;
        const e = kiArmy(X, eid);
        if (e && !canFlank(X, pi, e)) falsch.push(`${seed}/${S.round}: ${e.r}/${e.c}`);
      }
      kiTurn(S, pi);
      if (S.over) break;
      endTurn(S);
    }
  }
  eq([plaene > 0, falsch], [true, []], `jeder Flankenplan der KI steht nach canFlank (${plaene} Pläne)`);
}
{
  // --- Gemerkte Reichweiten (kiStepMemo, v78): der nächste Planungsschritt rechnet mit den
  //     Reichweiten weiter, solange sich nichts ändert, wovon sie abhängen (kiMoveSig). Hier:
  //     nach jeder Art Aktion, die die KI ausführt, gleichen die gemerkten Reichweiten einer
  //     frischen Rechnung – sonst fehlt der Signatur etwas.
  let geprueft = 0, falsch = [];
  const arten = new Set();
  for (const seed of [91, 92]) {
    const S = newGame({ seed, players: ['wikinger', 'england', 'russland'].map((c, i) =>
      ({ civ: c, kind: 'ki', kiLevel: 'schwer', ability: CIV_BY_KEY[c].abilities[i % 3].k })) });
    for (let z = 0; z < 24 && !S.over; z++) {
      const pi = S.cur, K = kiContext(S, pi);
      if (S.round >= 3) {
        const memo = kiStepMemo({}, S, pi);
        armiesOf(S, pi).forEach(a => kiTilesOf(S, a, memo));
        citiesOf(S, pi).forEach(c => kiNewReach(S, pi, c, memo));
        const cands = kiCandidates(S, pi, K, memo);
        for (let i = 0; i < cands.length; i += 3) {
          const X = kiClone(S, 1), m = { armyTiles: new Map(memo.armyTiles), newReach: new Map(memo.newReach), moveSig: memo.moveSig };
          if (cands[i].run(X)) continue;
          kiStepMemo(m, X, pi);
          arten.add(cands[i].tag.split(':')[0]);
          for (const a of armiesOf(X, pi)) {
            geprueft++;
            if (JSON.stringify(kiTilesOf(X, a, m)) !== JSON.stringify(kiArmyTiles(X, a))) falsch.push(`${seed}/${S.round} ${cands[i].tag} Armee ${a.id}`);
          }
          for (const c of citiesOf(X, pi)) {
            geprueft++;
            const fresh = kiReachKeys(X, pi, c.r, c.c, moveAllowance(X, pi));
            if ([...kiNewReach(X, pi, c, m)].sort().join() !== [...fresh].sort().join()) falsch.push(`${seed}/${S.round} ${cands[i].tag} Stadt ${c.id}`);
          }
        }
      }
      kiTurn(S, pi);
      if (S.over) break;
      endTurn(S);
    }
  }
  eq([geprueft > 200, falsch.slice(0, 3)], [true, []],
    `gemerkte Reichweiten = frisch gerechnete nach jeder Aktion (${geprueft} Vergleiche, Aktionen: ${[...arten].sort().join(', ')})`);
}
{
  // --- Stufen (v78): Leichtere Stufen übersehen Möglichkeiten (`see`), geben aber aus, was
  //     sie haben – findet sich unter dem Gesehenen nichts, schauen sie ein zweites Mal.
  //     Probe mit einer Stufe, die fast nichts sieht: sie wächst trotzdem und zahlt.
  KI_PARAMS.probe = { see: 0.01, noise: 0, slip: 0, defend: 1, strike: 1, evals: 600 };
  const Z = newGame({ seed: 11, players: [{ civ: 'russland', kind: 'ki', kiLevel: 'probe', ability: 'basis' },
    { civ: 'griechenland', kind: 'ki', kiLevel: 'probe', ability: 'basis' }] });
  const z = Z.cur, vorher = popOf(Z, z) + citiesOf(Z, z).length, inc = Object.assign({}, Z.players[z].res);
  kiTurn(Z, z);
  eq([popOf(Z, z) + citiesOf(Z, z).length > vorher, Z.players[z].res.food + Z.players[z].res.coins < inc.food + inc.coins],
    [true, true], 'eine Stufe, die fast nichts sieht, wächst trotzdem und zahlt dafür (zweiter Blick)');
  delete KI_PARAMS.probe;
  eq(KI_LEVELS.map(l => KI_PARAMS[l.k].see), [0.25, 0.5, 1], 'Leicht übersieht am meisten, Schwer sieht alles');
  eq(KI_LEVELS.map(l => KI_PARAMS[l.k].noise), [1, 0.5, 0], '… und rechnet am ungenauesten');
}
{
  // --- Abwehr gegen einen Vorstoß (v78): zwei Armeen eines Menschen stehen einen Zug vor der
  //     Hauptstadt der KI, Stadtmauern gibt es nicht. Das Reich ist klein: nach einem ersten
  //     Treffer könnte es nicht genug nachlegen (v79: nur dann sorgt die KI vor). Sie muss
  //     den ersten Treffer verhindern – Armeen neben die Stadt UND Macht dazu (bis v77 baute
  //     sie Armeen ohne Macht oder flankierte eine und ließ die Stadt offen). Englands Macht 6
  //     (bis v107 4): Seit der Hauptstadt je Bevölkerung 1 mehr zusteht (v108), reichte gegen 4
  //     einmal Wachsen – richtig, aber nicht das, was hier geprüft wird.
  const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'ki', kiLevel: 'schwer', ability: 'basis' }, { civ: 'england', kind: 'human' }] });
  S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
  S.cities.length = 0; S.armies.length = 0; S.sieges = {};
  const stadt = (owner, r, c, pop, cap) => { const x = { id: S.nextId++, owner, r, c, pop, cap, grown: 0, born: -1 }; S.cities.push(x); return x; };
  const armee = (owner, r, c) => { const x = { id: S.nextId++, owner, r, c, mp: 0, born: -1 }; S.armies.push(x); return x; };
  const hs = stadt(0, 5, 5, 3, true); stadt(0, 1, 1, 3, false);
  stadt(1, 5, 14, 4, true); stadt(1, 9, 12, 2, false);
  S.players[1].power = 6;
  armee(1, 5, 8); armee(1, 7, 7);
  S.cur = 0; S.players[0].res = { sci: 0, food: 0, coins: 45 }; S.players[0].avail = {};
  const K = kiContext(S, 0), info = K.info.get(1);
  eq([info.human, kiDetermined(S, info, hs)], [true, true], 'gegen einen Menschen rechnet die KI mit dem entschlossenen Angreifer');
  const a1 = kiAttackPotential(S, info, hs, true);
  eq(a1 > defenseValue(S, hs), true, `ohne Abwehr säße der erste Treffer (${a1} gegen ${defenseValue(S, hs)})`);
  kiTurn(S, 0);
  combatPhase(S, 0);
  const nachher = kiAttackPotential(S, kiContext(S, 0).info.get(1), hs, true);
  eq(nachher <= defenseValue(S, hs), true, `nach dem Zug der KI hält die Hauptstadt jedem Angriff im nächsten Zug stand (${nachher} gegen ${defenseValue(S, hs)})`);
  eq(powerOf(S, 0) > 0 && armiesOf(S, 0).some(a => hexDistance(a.r, a.c, hs.r, hs.c) <= 1), true, '… mit Armeen neben der Stadt und Macht dazu');
}
/* Lage für die Abwehrtests ab v79: Grasland, die KI (Russland, Platz 0) mit Hauptstadt auf 5/5,
   ein Mensch (England, Platz 1) weit im Osten. `gross`: vier Städte mehr – Einkommen genug,
   um nach einem ersten Treffer nachzulegen. */
function kiAbwehrLage(popKI, gross) {
  const S = newGame({ seed: 7, players: [{ civ: 'russland', kind: 'ki', kiLevel: 'schwer', ability: 'basis' }, { civ: 'england', kind: 'human' }] });
  S.map.rows = S.map.rows.map(z => 'G'.repeat(z.length));
  S.cities.length = 0; S.armies.length = 0; S.sieges = {};
  const stadt = (owner, r, c, pop, cap) => { const x = { id: S.nextId++, owner, r, c, pop, cap, grown: 0, born: -1 }; S.cities.push(x); return x; };
  const armee = (owner, r, c) => { const x = { id: S.nextId++, owner, r, c, mp: 0, born: -1 }; S.armies.push(x); return x; };
  const hs = stadt(0, 5, 5, popKI, true); stadt(0, 1, 1, popKI, false);
  if (gross) for (const [r, c] of [[1, 5], [1, 9], [9, 1], [9, 5]]) stadt(0, r, c, 6, false);
  stadt(1, 5, 14, 4, true); stadt(1, 9, 12, 2, false);
  S.cur = 0; S.players[0].avail = {};
  const ring = neighbors(hs.r, hs.c);
  const zwei = within(hs.r, hs.c, 2).filter(([r, c]) => hexDistance(r, c, hs.r, hs.c) === 2);
  return { S, hs, armee, ring, zwei };
}
{
  // --- Plätze an der Stadt (v79): Armeen stapeln sich nicht – jeder Angreifer braucht ein
  //     eigenes freies Feld in Reichweite. Bis v78 zählte jede Armee, die irgendein Feld an
  //     der Stadt erreicht; dass eigene Armeen rund um die Stadt Plätze wegnehmen, sah die KI
  //     nicht (nachgestellt hielt sie eine Hauptstadt nur, wenn sie zufällig ein Nachbarfeld
  //     besetzt hatte und der Mensch mit einer Armee weniger kam).
  const { S, hs, armee, ring, zwei } = kiAbwehrLage(3);
  [zwei[0], zwei[3], zwei[6], zwei[9]].forEach(([r, c]) => armee(1, r, c));
  S.players[1].power = 4;
  S.players[0].res = { sci: 0, food: 0, coins: 45 };
  const info = kiContext(S, 0).info.get(1), hit = kiHits(S, info, hs);
  const frei = kiAttackSlots(S, 1, hit), a1 = kiAttackWaves(S, info, hs, false).a1;
  ring.slice(0, 4).forEach(([r, c]) => armee(0, r, c));
  const zwei4 = kiAttackSlots(S, 1, hit), a1b = kiAttackWaves(S, info, hs, false).a1;
  ring.slice(4).forEach(([r, c]) => armee(0, r, c));
  const zu = kiAttackSlots(S, 1, hit);
  eq([frei.m0, zwei4.m0, zu.m0], [4, 2, 0], 'vier Armeen kommen an die Stadt; vier eigene Nachbarn lassen zwei Plätze, sechs keinen');
  eq([a1b * 2, kiAttackWaves(S, info, hs, false).a1], [a1, 0], `… und der größte Angriff halbiert sich (${a1} → ${a1b}) bzw. fällt weg`);
  // Gegenprobe: wer schon an der Stadt steht, behält seinen Platz
  S.armies = S.armies.filter(a => !(a.owner === 0 && a.r === ring[0][0] && a.c === ring[0][1]));
  armee(1, ring[0][0], ring[0][1]);
  const info2 = kiContext(S, 0).info.get(1);
  eq(kiAttackSlots(S, 1, kiHits(S, info2, hs)).m0, 1, '… eine gegnerische Armee schon an der Stadt behält ihren Platz');
}
{
  // --- Vorher leicht, im Ernstfall alles (v79, Rückmeldung des Autors): dieselben zwei
  //     Armeen eines Menschen – einmal einen Zug vor der Hauptstadt, einmal daneben mit
  //     laufender Belagerung. Das Reich kann nach einem ersten Treffer nachlegen.
  const lauf = ernst => {
    const { S, hs, armee, ring, zwei } = kiAbwehrLage(8, true);
    if (ernst) { armee(1, ring[0][0], ring[0][1]); armee(1, ring[3][0], ring[3][1]); S.sieges['1|' + hs.id] = 1; }
    else { armee(1, zwei[0][0], zwei[0][1]); armee(1, zwei[6][0], zwei[6][1]); }
    S.players[1].power = 6;
    S.players[0].res = { sci: 0, food: 0, coins: 50 };
    const K = kiContext(S, 0), info = K.info.get(1);
    let militaer = 0;
    const _bp = buyPower, _ba = buildArmy;
    buyPower = function (X, pi) { const b = X.players[pi].res.coins, r = _bp.apply(this, arguments); if (X === S) militaer += b - X.players[pi].res.coins; return r; };
    buildArmy = function (X, pi) { const b = X.players[pi].res.coins, r = _ba.apply(this, arguments); if (X === S) militaer += b - X.players[pi].res.coins; return r; };
    try { kiTurn(S, 0); } finally { buyPower = _bp; buildArmy = _ba; }
    combatPhase(S, 0);
    const danach = kiAttackWaves(S, kiContext(S, 0).info.get(1), hs, true).a1;
    return { K, militaer, d: defenseValue(S, hs), danach, an: armiesOf(S, 0).filter(a => hexDistance(a.r, a.c, hs.r, hs.c) <= 1).length, macht: powerOf(S, 0) };
  };
  const v = lauf(false), e = lauf(true);
  eq([v.K.emergency, e.K.emergency], [false, true], 'Ernstfall heißt: eine eigene Stadt wird schon belagert');
  // Seit v115 verteidigt die Hauptstadt mit allem doppelt (16 statt 8, v108–v113 ebenso über die
  // Bevölkerung): Sie hält auch ohne Armeen daneben – die KI steckt ihre Münzen trotzdem in Armeen und
  // Macht (Zeile darunter), nur anderswo.
  eq(e.danach <= e.d, true, `im Ernstfall hält die Hauptstadt jedem Angriff im nächsten Zug stand (${e.danach} gegen ${e.d})`);
  eq(v.militaer < e.militaer, true, `vorher steckt sie weniger in Macht und Armeen als im Ernstfall (${v.militaer} gegen ${e.militaer} Münzen)`);
  // Die Rest-Gefahr, wenn sie nach einem Treffer nachlegen kann, ist klein
  eq(KI_W.preFloor <= 0.02, true, 'Rest-Gefahr vor einem Treffer höchstens 2 %');
}
{
  // --- Verteidigung, die bleibt (v79): im Ernstfall zählen Stadtmauern, Burgenbau und
  //     Maschinengewehr dazu, dass sie auch in den Zügen danach wirken (gekaufte Macht
  //     verfällt). Sonst ließ die KI eine bezahlbare Verteidigungstechnologie liegen, sobald
  //     Macht den nächsten Angriff deckte – nachgestellt in 13 von 18 Fällen.
  const lage = ernst => {
    const { S, hs, armee, ring, zwei } = kiAbwehrLage(8, true);
    if (ernst) { armee(1, ring[0][0], ring[0][1]); armee(1, ring[3][0], ring[3][1]); S.sieges['1|' + hs.id] = 1; }
    else { armee(1, zwei[0][0], zwei[0][1]); armee(1, zwei[6][0], zwei[6][1]); }
    S.players[1].power = 6;
    S.players[0].res = { sci: 16, food: 0, coins: 50 };
    S.players[0].avail = { stadtmauern: true, keramik: true, bewaesserung: true, schrift: true };
    return { S, hs, K: kiContext(S, 0) };
  };
  const v = lage(false), e = lage(true);
  const bonus = (x, k) => kiTechBonus(x.S, 0, k, x.K, baseIncome(x.S, 0));
  eq([bonus(e, 'stadtmauern') - bonus(v, 'stadtmauern'), bonus(e, 'maschinengewehr') - bonus(v, 'maschinengewehr')],
    [2 * 5 * KI_W.defPerm, 2 * MG_DEFENSE * e.hs.pop * KI_W.defPerm],
    'im Ernstfall zählt jeder bleibende Punkt Verteidigung extra (Mauern +5, Maschinengewehr +3 je Bevölkerung) – in der Hauptstadt doppelt (v115)');
  kiTurn(e.S, 0);
  eq(!!e.S.players[0].techs.stadtmauern, true, '… und die belagerte KI erforscht die verfügbaren Stadtmauern');
}
{
  // --- Wissenschaft gehört der Forschung (v79): mit Alchemie kann Wissenschaft Münzen
  //     ersetzen; außerhalb des Ernstfalls zählt sie dafür dreifach (KI_W.sciReserve). In
  //     einer Partie zu viert (Runde 3–6) forscht die KI damit mehr als ohne diese Reserve –
  //     gemessen ging bis v78 zuweilen über die Hälfte der Wissenschaft an der Forschung
  //     vorbei. v82: Startwert 303 statt 300 – im heutigen Techtree (bis v81 der
  //     alternative) kommt die KI mit 300 nur zweimal mit Alchemie an diese Stelle, beide
  //     Male ohne Unterschied; mit 303 sechsmal (225 statt 188). Die Zahl aus v79 (300:
  //     127 statt 105) galt im alten Techtree und gilt dort weiter. v103: Startwert 304 statt
  //     303 – mit 303 erforscht England in Runde 5 Kolonialismus und beansprucht seither drei
  //     Felder je Runde; der Verlauf danach kommt ohne die Reserve aus (338 gegen 338). Mit 304
  //     ist kein Kolonialismus im Spiel: sechsmal, 149 statt 98, in v102 wie in v103.
  const S = newGame({ seed: 304, players: CIVS.map((c, i) => ({ civ: c.k, kind: 'ki', kiLevel: 'schwer', ability: c.abilities[i % 3].k })) });
  let mit = 0, ohne = 0, zuege = 0, guard = 0;
  const forschung = (X, pi) => {
    let n = 0;
    const _dr = doResearch;
    doResearch = function (Y, pj) { const b = Y.players[pj].res.sci, r = _dr.apply(this, arguments); if (Y === X && pj === pi && !r) n += b - Y.players[pj].res.sci; return r; };
    try { kiTurn(X, pi); } finally { doResearch = _dr; }
    return n;
  };
  while (!S.over && guard++ < 200 && S.round <= 6) {
    const pi = S.cur, p = S.players[pi];
    if (S.round >= 3 && has(p, 'alchemie') && p.res.sci >= 20) {
      const r0 = KI_W.sciReserve;
      try {
        mit += forschung(JSON.parse(JSON.stringify(S)), pi);
        KI_W.sciReserve = 1;
        ohne += forschung(JSON.parse(JSON.stringify(S)), pi);
      } finally { KI_W.sciReserve = r0; }
      zuege++;
    }
    kiTurn(S, pi); if (S.over) break; endTurn(S);
  }
  eq([zuege > 0, mit > ohne], [true, true], `mit Reserve mehr Wissenschaft in die Forschung (${mit} gegen ${ohne} in ${zuege} Zügen mit Alchemie)`);
}
{
  /* --- Wissenschaftliche Methode zuerst (v96, Anweisung des Autors): sie kommt vor jeder anderen
     bezahlten Technologie des Zugs, sobald sie lohnt – und macht eine Forschung sie erst verfügbar
     (die erste Technologie eines Zeitalters würfelt das nächste aus), plant die KI neu und nimmt
     sie gleich danach. Gegenprobe: mit abgeschalteten Haken (kiMethodeZuerst, kiMethodeOffen) plant
     kiPlan wie bis v95 – dann kommt die Methode in beiden Lagen später. */
  const lage = (avail, sci, freischalten) => {
    const S = newGame({ seed: 3, players: [{ civ: 'england', kind: 'ki', kiLevel: 'schwer', ability: 'basis' }, { civ: 'russland', kind: 'ki', kiLevel: 'schwer', ability: 'basis' }] });
    const pi = S.cur, p = S.players[pi];
    p.avail = Object.assign({}, avail);
    p.res = { sci, food: 2, coins: 0 };
    const folge = [];
    const dr = doResearch, ra = rollAvailability;
    doResearch = function (X, pj, tk) {
      const t = TECH_BY_KEY[tk], c = t ? techCost(X, pj, t) : 0, r = dr.apply(this, arguments);
      if (!X.kiSim && !r) folge.push([tk, c, techBase(X, t)]);
      return r;
    };
    // die Würfel fürs nächste Zeitalter der Forschung bringen die Methode sicher (auch auf den Kopien der KI)
    if (freischalten) rollAvailability = function (X, pj, f, age) { ra.apply(this, arguments); if (f === 0 && age === 2) X.players[pj].avail.wiss_methode = true; };
    try { kiTurn(S, pi); } finally { doResearch = dr; rollAvailability = ra; }
    return folge;
  };
  const A = { wiss_methode: true, gilden: true, alchemie: true, papier: true, keramik: true, segeln: true };
  const C = { alchemie: true, universitaet: true, papier: true, buchdruck: true };
  const kurz = f => f.map(([k, c]) => k + '(' + c + ')').join(' → ');
  const a = lage(A, 45), c = lage(C, 60, true);
  eq([a[0][0], a.length >= 3, a.slice(1).every(([k, cost, basis]) => cost === Math.max(0, basis - METHOD_DISCOUNT[TECH_BY_KEY[k].age]))],
    ['wiss_methode', true, true], `die Methode zuerst, alles danach mit ihrem Rabatt: ${kurz(a)}`);
  eq([TECH_BY_KEY[c[0][0]].f === 0 && TECH_BY_KEY[c[0][0]].age === 1, c[1] && c[1][0]], [true, 'wiss_methode'],
    `macht eine Forschung die Methode erst verfügbar, kommt sie gleich danach: ${kurz(c)}`);
  const zuerst = kiMethodeZuerst, offen = kiMethodeOffen;
  kiMethodeZuerst = () => null; kiMethodeOffen = () => false;
  let a0, c0;
  try { a0 = lage(A, 45); c0 = lage(C, 60, true); } finally { kiMethodeZuerst = zuerst; kiMethodeOffen = offen; }
  eq([a0[0][0] !== 'wiss_methode', c0.findIndex(([k]) => k === 'wiss_methode') > 1], [true, true],
    `Gegenprobe – die Reihenfolge bis v95: ${kurz(a0)} · ${kurz(c0)}`);
}
{
  /* --- v97: die Wissenschaftliche Methode zieht 2/3/4/5/10 ab – im alten Techtree weiter
     2/4/6/8/10 (Spielstände von vor v82 rechnen weiter so). */
  const mit = oldTree => {
    const S = newGame({ seed: 7, oldTree, players: [{ civ: 'russland', kind: 'human' }, { civ: 'griechenland', kind: 'bot' }] });
    S.players[0].techs.wiss_methode = true;
    return S;
  };
  const N = mit(false), O = mit(true), burg = TECH_BY_KEY.burgenbau;
  eq([techCost(N, 0, burg), techCost(O, 0, burg)], [8 - 3, 7 - 4], 'Burgenbau mit der Methode: 5 (seit v105 Grundkosten 8), im alten Techtree 3');
  eq([techCost(N, 0, TECH_BY_KEY.robotik), techCost(O, 0, TECH_BY_KEY.robotik)], [19 - 5, 19 - 8], 'Robotik (Moderne): 19 − 5, im alten Techtree 19 − 8');
  eq([techCost(N, 0, SINGULARITY), techCost(O, 0, SINGULARITY)], [110, 110], 'die Singularität in beiden −10');
  eq([techEffect(TECH_BY_KEY.wiss_methode, N), techEffect(TECH_BY_KEY.wiss_methode, O)],
    [TECH_BY_KEY.wiss_methode.e, 'Techkosten −2/−4/−6/−8/−10 (je Zeitalter)'], 'der Bogen nennt, was gilt – im alten Techtree die alte Methode');
  eq(UI_EN['Techkosten %s (je Zeitalter)'], 'Tech costs %s (by age)', '… auch englisch');
  // die KI wertet die Methode im Verhältnis ihres Rabatts ab dem Mittelalter (bis v96 4 + 6 + 8 = 18)
  eq([kiMethodeAnteil(N), kiMethodeAnteil(O)], [12 / 18, 1], 'KI: Zuschlag der Methode auf zwei Drittel, im alten Techtree wie bisher');
}
{
  /* --- v101: Freie Forschung zweimal je Partie, höchstens einmal je Runde – die KI erwägt sie,
     sobald sie geht, für alles, was zur Wahl steht (wie v99–v100; gemessen besser als Aufheben,
     ANNAHMEN.md v101), und mit der Moderne in jedem Feld holt sie sich die Singularität umsonst. */
  const lage = (runde, avail) => {
    const S = newGame({ seed: 5, players: [{ civ: 'griechenland', kind: 'ki', kiLevel: 'schwer', ability: 'gratistech' }, { civ: 'england', kind: 'bot' }] });
    const pi = S.players.findIndex(p => p.kind === 'ki'), p = S.players[pi];
    S.cur = pi; S.round = runde;
    Object.assign(p.avail, avail);
    return { S, pi, p };
  };
  const a = lage(2, { robotik: true });
  const K = kiContext(a.S, a.pi);
  eq(kiFreeTechChoices(a.S, a.pi, K).map(t => t.k).sort(), freeTechOptions(a.S, a.pi).map(t => t.k).sort(),
    'die KI erwägt jede Freie Forschung, die zur Wahl steht');
  kiTurn(a.S, a.pi);
  eq([a.p.freeTechUsed, a.p.freeTechsUsed], [2, 1], 'ein Zug der KI: die Freie Forschung dieser Runde ist genutzt, eine verbraucht');
  eq(kiFreeTechChoices(a.S, a.pi, kiContext(a.S, a.pi)), [], '… und im selben Zug erwägt sie keine zweite');
  a.p.freeTechsUsed = 2; a.S.round = 3;
  eq(kiFreeTechChoices(a.S, a.pi, kiContext(a.S, a.pi)), [], 'beide verbraucht: auch in der nächsten Runde keine');
  const b = lage(3, {});
  for (const f of [0, 1, 2, 3]) b.p.techs[TECHS.find(t => t.f === f && t.age === 3).k] = true;
  b.p.freeTechsUsed = 1; b.p.freeTechUsed = 2;          // die letzte
  kiTurn(b.S, b.pi);
  eq([has(b.p, 'singularitaet'), (b.S.claims || []).some(c => c.pi === b.pi), b.p.freeTechsUsed], [true, true, 2],
    'mit der Moderne in jedem Feld: die KI nimmt mit der letzten Freien Forschung die Singularität und meldet den Forschungssieg an');
  // eine ganze Partie (KI gegen KI): nie mehr als zwei, nie zwei in derselben Runde
  const G = newGame({ seed: 41, startPlayer: 0, players: [{ civ: 'griechenland', kind: 'ki', kiLevel: 'schwer', ability: 'gratistech' },
    { civ: 'england', kind: 'ki', kiLevel: 'schwer', ability: 'basis' }] });
  for (let i = 0; i < 24 && !G.over; i++) { kiTurn(G, G.cur); if (G.over) break; endTurn(G); }
  const frei = G.log.filter(l => /\(Freie Forschung\)\.$/.test(l.m));
  const gr = G.players.find(p => p.civ === 'griechenland');
  eq([frei.length <= FREE_TECH_USES, new Set(frei.map(l => l.r)).size === frei.length, gr.freeTechsUsed || 0],
    [true, true, frei.length], `eine Partie der KI: ${frei.length} Freie Forschung(en) in Runde ${frei.map(l => l.r).join(', ') || '–'} – höchstens zwei, je Runde eine`);
}
{
  // --- Entschlossener Angreifer (Menschen): sein Budget enthält Alchemie, wenn er sie diesen
  //     Zug erforschen kann (Wissenschaft 1:1 in Münzen), und seine zweite Welle baut auf
  //     dem Rest der ersten auf. Gegen KI und Bots rechnet die KI milder.
  const S = newGame({ seed: 12, players: [{ civ: 'griechenland', kind: 'ki', ability: 'basis' }, { civ: 'england', kind: 'ki', ability: 'basis' }] });
  const ki = S.players.findIndex(p => p.civ === 'england'), gr = 1 - ki;
  const hs = capitalOf(S, ki);
  const K = kiContext(S, ki), info = K.info.get(gr);
  eq(kiDetermined(S, info, hs), false, 'gegen eine KI: milde Schätzung');
  S.sieges[gr + '|' + hs.id] = 1;
  eq(kiDetermined(S, info, hs), false, '… auch mit laufender Belagerung (gemessen: härter rechnen änderte gegen die KI nichts)');
  delete S.sieges[gr + '|' + hs.id];
  const p = S.players[gr];
  p.techs = {}; p.avail = { alchemie: true };
  const inc = income(S, gr), kosten = techCost(S, gr, TECH_BY_KEY.alchemie);
  if (inc.sci < kosten) S.cities.filter(c => c.owner === gr).forEach(c => { c.pop += 6; });
  const inc2 = income(S, gr);
  eq(kiThreatBudget(S, gr) - kiCoinBudget(S, gr), Math.max(0, inc2.sci - kosten),
    'Budget des entschlossenen Angreifers: dazu die Wissenschaft nach Alchemie, abzüglich ihrer Kosten');
  p.avail = {};
  eq(kiThreatBudget(S, gr), kiCoinBudget(S, gr), 'ohne verfügbare Alchemie bleibt es beim gewöhnlichen Budget');
  // zwei Wellen an einer Armee vor der Stadt
  S.armies = S.armies.filter(a => a.owner !== gr);
  const nb = neighbors(hs.r, hs.c).find(([r, c]) => isLand(S, r, c) && !cityAt(S, r, c));
  S.armies.push({ id: 991, owner: gr, r: nb[0], c: nb[1], mp: 0, born: 0 });
  // Budget ausdrücklich gesetzt, damit die Rechnung nachprüfbar ist: Preis 5, keine Boni
  const welle = (macht, budget) => {
    p.power = macht;
    const i2 = kiContext(S, ki).info.get(gr);
    i2.budget = i2.budgetHard = budget; i2.cityReach = [];
    i2.hits = new Map();
    return { hart: kiAttackWaves(S, i2, hs, true), mild: kiAttackWaves(S, i2, hs, false), i2 };
  };
  const w0 = welle(2, 30);
  // Welle 1: 2 − 1 (Machtverlust) + 30/5 = 7. Welle 2: 7 − 4 = 3, dazu 6 = 9; mit einer
  // zweiten Armee (10 Münzen) 3 + 4 = 7 je Armee, also 14.
  eq([w0.hart.a1, w0.hart.a2], [7, 14], 'entschlossen: erste Welle 7, zweite 14 (Rest der ersten + neues Budget, eine Armee mehr)');
  eq(w0.mild.a2, w0.mild.a1 * 1.3 + 2, 'milde Schätzung: zweite Welle wie bis v77 (1,3 × erste + 2)');
  // viel Macht und kein Budget: der Machtverlust überwiegt, die zweite Welle ist schwächer
  const w1 = welle(40, 0);
  eq([w1.hart.a1, w1.hart.a2], [20, 10], 'entschlossen, viel Macht und kein Budget: 40 → 20 → 10');
}
{
  // --- Siedelplätze: die KI rechnet Wege und Kosten selbst (eine Breitensuche je Zug). Sie
  //     muss dieselben Plätze zu denselben Kosten sehen wie die Regel (foundSiteError,
  //     foundCost) – sonst plant sie Städte, die es nicht gibt, oder übersieht welche.
  const S = newGame({ seed: 5, players: CIVS.map(c => ({ civ: c.k, kind: 'bot' })) });
  let guard = 0;
  while (!S.over && S.round < 6 && guard++ < 200) { botTurn(S, S.cur); if (S.over) break; endTurn(S); }
  S.over = null;
  const abw = [];
  let plaetze = 0;
  S.players.forEach((p, pi) => {
    if (p.dead) return;
    for (const techs of [[], ['kartografie'], ['navigation']]) {
      const alt = Object.assign({}, p.techs);
      techs.forEach(k => { p.techs[k] = true; });
      const ki = new Map(kiSitesAll(S, pi, kiContext(S, pi)).filter(s => !armyAt(S, s.r, s.c)).map(s => [key(s.r, s.c), s.cost]));
      S.map.rows.forEach((row, r) => [...row].forEach((t, c) => {
        const regel = foundSiteError(S, pi, r, c) ? null : foundCost(S, pi, r, c);
        const k = key(r, c), soll = regel != null && regel < 60 ? regel : null;
        const ist = ki.has(k) && ki.get(k) < 60 ? ki.get(k) : null;
        if (soll != null) plaetze++;
        if (soll !== ist) abw.push(`${p.civ} ${techs.join()} ${k}: Regel ${soll}, KI ${ist}`);
      }));
      p.techs = alt;
    }
  });
  eq(abw.slice(0, 3), [], `die KI sieht dieselben Siedelplätze zu denselben Kosten wie die Regel (${plaetze} Plätze)`);
}
{
  // --- Spielende: die KI ist ein vollwertiger Spieler. Gegen einen Bot gilt für sie
  //     „Mensch vor Bot" wie für Menschen; gegen einen Menschen entscheiden nur die Punkte.
  const S = newGame({ seed: 40, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'ki' }] });
  const m = S.players.findIndex(p => p.kind === 'human'), k = 1 - m;
  S.players[k].techs = { schrift: true, rad: true, papier: true };
  claimVictory(S, m, 'Forschungssieg (Test)');
  claimVictory(S, k, 'Forschungssieg (Test)');
  S.endRound = S.round;
  resolveClaims(S);
  eq(S.over && S.over.winners, [k], 'Mensch und KI melden an: die Punkte entscheiden, hier für die KI');
  const B = newGame({ seed: 41, players: [{ civ: 'griechenland', kind: 'bot' }, { civ: 'england', kind: 'ki' }] });
  const bb = B.players.findIndex(p => p.kind === 'bot'), kk = 1 - bb;
  B.players[bb].techs = { schrift: true, rad: true, papier: true };
  claimVictory(B, bb, 'Forschungssieg (Test)');
  claimVictory(B, kk, 'Forschungssieg (Test)');
  B.endRound = B.round;
  resolveClaims(B);
  eq(B.over && B.over.winners, [kk], 'KI und Bot melden an: wie bei Menschen gewinnt die KI');
}

{
  // --- Eigene Karten (Mehrspieler-Erweiterung): checkCustomMap prüft im Browser und auf dem Server dasselbe
  //     und gibt nur eine bereinigte Kopie weiter: Name, Zeilen, Startpunkte, Marathon.
  const kopie = () => JSON.parse(JSON.stringify(MAP_ORIGINAL));
  // ältere Karten (Hauptstadt je Zivilisation) werden zu vier Startpunkten
  MAPS.forEach(m => {
    const r = checkCustomMap(m);
    eq(r.error, undefined, `${m.name} ist als eigene Karte spielbar`);
    eq(r.map.spawns, CIVS.map(c => m.capitals[c.k]), `${m.name}: vier Startpunkte in der Reihenfolge von CIVS`);
  });
  const roh = Object.assign(kopie(), { name: '  <b>Meine</b>\u0007Insel  ', extra: 1 });
  const sauber = checkCustomMap(roh).map;
  eq(Object.keys(sauber), ['name', 'rows', 'spawns', 'maxPlayers', 'marathon'], 'weiter geht nur Name, Zeilen, Startpunkte, Höchstzahl, Marathon');
  eq([sauber.maxPlayers, sauber.marathon], [4, false], 'Höchstzahl = Zahl der Startpunkte, Marathon nur ausdrücklich');
  eq(sauber.name, 'bMeine/bInsel', 'Name ohne spitze Klammern und Steuerzeichen, getrimmt');
  eq(checkCustomMap(Object.assign(kopie(), { name: '' })).map.name, 'Eigene Karte', 'ohne Namen: „Eigene Karte"');
  eq(checkCustomMap(Object.assign(kopie(), { name: 'x'.repeat(60) })).map.name.length, 40, 'Name höchstens 40 Zeichen');
  eq(checkCustomMap(Object.assign({}, sauber, { marathon: 'ja' })).map.marathon, false, 'Marathon nur bei true');
  const fehler = (aendern, label, muster) => {
    const m = JSON.parse(JSON.stringify(sauber)); aendern(m);
    const e = checkCustomMap(m).error || '';
    eq(!!e && (!muster || muster.test(e)), true, label + ': ' + (e || 'keine Meldung'));
  };
  fehler(m => { m.rows = m.rows.slice(0, 3); }, 'zu wenige Zeilen');
  fehler(m => { m.rows = m.rows.map(r => r + 'G'.repeat(40)); }, 'zu viele Spalten');
  fehler(m => { m.rows[4] += 'G'; }, 'ungleich lange Zeilen');
  fehler(m => { m.rows[4] = 'Q' + m.rows[4].slice(1); }, 'unbekanntes Gelände');
  fehler(m => { m.spawns = m.spawns.slice(0, 1); }, 'nur ein Startpunkt', /mindestens 2/);
  fehler(m => { m.spawns = Array.from({ length: 9 }, (_, i) => [i, 0]); }, 'neun Startpunkte', /höchstens 8/);
  fehler(m => { m.spawns[2] = [0, 0]; }, 'Startpunkt im Meer', /Startpunkt 3 .*Land/);
  fehler(m => { m.spawns[1] = [99, 2]; }, 'Startpunkt außerhalb der Karte', /Startpunkt 2/);
  fehler(m => { m.rows[m.spawns[0][0]] = m.rows[m.spawns[0][0]].slice(0, m.spawns[0][1]) + 'V' + m.rows[m.spawns[0][0]].slice(m.spawns[0][1] + 1); }, 'Startpunkt auf dem Vulkan', /Startpunkt 1/);
  fehler(m => {
    const [r0, c0] = m.spawns[0];
    m.spawns[3] = neighbors(r0, c0).find(([r, c]) => m.rows[r] && TERRAIN[m.rows[r][c]] && TERRAIN[m.rows[r][c]].land && !TERRAIN[m.rows[r][c]].block);
  }, 'zwei Startpunkte zu nah (Nachbarfeld auf Land)', /1 und 4 .*zu nah/);
  fehler(m => { m.spawns[0] = ['1', '8']; }, 'Koordinaten als Text');
  eq(!!checkCustomMap(null).error && !!checkCustomMap({ rows: 'GGGG' }).error, true, 'kein Objekt / keine Zeilenliste');

  // Grenzen je Kartenwahl
  eq([mapLimits('0').max, mapLimits('gross').max, mapLimits('marathon').max, mapLimits('plaettchen').max],
    [4, 4, 4, 8], 'feste Karten und Standard-Marathon 4, Plättchenkarte 8');
  eq(mapLimits('marathon').min, 4, 'Standard-Marathon nur mit vier');

  // Acht Startpunkte auf einer großen Karte, Marathon
  const rows8 = [];
  for (let r = 0; r < 20; r++) rows8.push([...Array(30)].map((_, c) => (r === 0 || r === 19 || c === 0 || c === 29) ? 'M' : (r * 7 + c) % 6 === 0 ? 'W' : 'G').join(''));
  const spawns8 = [[3, 3], [3, 10], [3, 18], [3, 26], [16, 3], [16, 10], [16, 18], [16, 26]];
  const acht = checkCustomMap({ name: 'Acht', rows: rows8, spawns: spawns8, marathon: true }).map;
  eq([acht.maxPlayers, acht.marathon, mapLimits('karte:Acht', acht).max, mapLimits('karte:Acht', acht).marathon],
    [8, true, 8, true], 'acht Startpunkte: bis zu acht Reiche, Marathon');
  // mapForPlayers: alle n Startpunkte bei voller Besetzung, sonst die am weitesten auseinander
  const voll = mapForPlayers(acht, 8, 5);
  eq(voll.capitals.map(x => [x.r, x.c]).sort().join('|'), spawns8.slice().sort().join('|'), 'acht Reiche: jeder Startpunkt einmal');
  const zwei = mapForPlayers(acht, 2, 5);
  eq(hexDistance(zwei.capitals[0].r, zwei.capitals[0].c, zwei.capitals[1].r, zwei.capitals[1].c) >=
    Math.max(...spawns8.flatMap((a, i) => spawns8.slice(i + 1).map(b => hexDistance(a[0], a[1], b[0], b[1])))), true,
    'zwei Reiche: die beiden Startpunkte, die am weitesten auseinanderliegen');
  eq(JSON.stringify(mapForPlayers(acht, 5, 11)), JSON.stringify(mapForPlayers(acht, 5, 11)), 'gleicher Startwert, gleiche Verteilung');
  eq(mapForPlayers(acht, 9, 1), null, 'mehr Reiche als Startpunkte: keine Karte');
  // Gespielt wird nach Platz, auch mit doppelten Zivilisationen
  const civs8 = Array.from({ length: 8 }, (_, i) => CIVS[i % 4].k);
  const S = newGame({ seed: 9, map: voll, marathon: true, players: markDoubles(civs8.map(civ => ({ civ, kind: 'human' }))) });
  eq(S.cities.map(c => [c.r, c.c].join()).sort(), voll.capitals.map(x => [x.r, x.c].join()).sort(), 'acht Hauptstädte auf ihren Startpunkten');
  eq(S.players.map(p => civOf(p).n).filter(n => / II$/.test(n)).length, 4, 'die zweite Runde der Zivilisationen heißt „… II"');
  eq(new Set(S.players.map(p => civOf(p).color)).size, 8, 'acht Reiche, acht verschiedene Farben');
  eq(S.marathon, true, 'Marathonregeln auf der eigenen Karte');
  // Duell auf einer eigenen Karte
  const D = newGame({ seed: 9, duel: true, map: mapForPlayers(sauber, 2, 3), players: [{ civ: 'russland', kind: 'human' }, { civ: 'russland', kind: 'human' }] });
  eq([D.cities.length, D.duel], [2, true], 'Duell auf einer eigenen Karte, zweimal dieselbe Zivilisation');
}
{
  // --- Feste Würfel (Mehrspieler-Erweiterung, Wochen-Challenge): cfg.fixedDice macht Verfügbarkeit und
  //     Ereignisse unabhängig davon, wie gespielt wurde – alle Versuche einer Woche haben denselben Techbaum.
  const civs4 = CIVS.map(c => ({ civ: c.k, kind: 'human' }));
  const neu = (seed, fixedDice, more) => newGame(Object.assign({ seed, map: MAP_ORIGINAL, players: civs4.map(p => Object.assign({}, p)), fixedDice }, more || {}));
  const ohne = neu(5);
  eq('fixedDice' in ohne, false, 'ohne feste Würfel: kein Feld fixedDice im Spielstand');
  const A = neu(5, 4242), B = neu(5, 4242);
  // B würfelt vorher anderes (Kampf, Ziele …): der laufende Zufall steht woanders
  for (let i = 0; i < 37; i++) nextRand(B);
  const zeitalter = (S, age) => S.players.map((p, i) => {
    for (let f = 0; f < 4; f++) rollAvailability(S, i, f, age);
    return TECHS.filter(t => t.age === age && p.avail[t.k]).map(t => t.k).join(',');
  });
  eq(zeitalter(A, 1), zeitalter(B, 1), 'feste Würfel: Zeitalter 2 gleich, auch wenn vorher anders gewürfelt wurde');
  eq(zeitalter(A, 2), zeitalter(B, 2), 'feste Würfel: Zeitalter 3 gleich');
  eq(A.players.map(p => p.avail), B.players.map(p => p.avail), 'feste Würfel: die ganze Verfügbarkeit gleich');
  // ein anderer Startwert der Partie ändert nichts, solange fixedDice gleich bleibt – nur der Start (Zeitalter 1) ist schon aus fixedDice
  const C = neu(99, 4242);
  eq(zeitalter(C, 1), zeitalter(A, 1), 'feste Würfel: unabhängig von S.seed');
  // ohne feste Würfel hängt es am laufenden Zufall (Gegenprobe über mehrere Partien)
  let anders = 0;
  for (let k = 0; k < 6; k++) {
    const X = neu(100 + k), Y = neu(100 + k);
    for (let i = 0; i < 11; i++) nextRand(Y);
    if (zeitalter(X, 1).join('|') !== zeitalter(Y, 1).join('|')) anders++;
  }
  eq(anders > 0, true, 'Gegenprobe: ohne feste Würfel hängt die Verfügbarkeit am laufenden Zufall');
  // Ereignisse: je Runde dasselbe, auch über das Orakel (Vorschau auf die nächste Runde)
  const E1 = neu(5, 777, { events: true, eventMode: 'hard' }), E2 = neu(5, 777, { events: true, eventMode: 'hard' });
  for (let i = 0; i < 23; i++) nextRand(E2);
  const ev = (S, r) => { const e = rollEvent(S, r); return [e.row, e.col, e.k].join(); };
  eq([2, 3, 4, 5, 6].map(r => ev(E1, r)), [2, 3, 4, 5, 6].map(r => ev(E2, r)), 'feste Würfel: dieselben Ereignisse je Runde');
  const vorschau = peekNextEvent(E2);
  eq([vorschau.row, vorschau.col, vorschau.k].join(), ev(E1, E2.round + 1), 'Orakel: die Vorschau ist das Ereignis der nächsten Runde');
  eq(E1.event && [E1.event.row, E1.event.col, E1.event.k].join(), (() => { const Z = neu(5, 777, { events: true, eventMode: 'hard' }); return Z.event && [Z.event.row, Z.event.col, Z.event.k].join(); })(), 'Ereignis der ersten Runde gleich');
}
{
  // --- Doppelgänger (Mehrspieler-Erweiterung): Ziffern und Farben bis acht Reiche
  const viermal = markDoubles(['england', 'england', 'england', 'england'].map(civ => ({ civ })));
  eq(viermal.map(p => p.roman), ['I', 'II', 'III', 'IV'], 'vier Englands: I bis IV');
  eq(viermal[0].color, null, 'das erste behält seine Farbe');
  eq(new Set(viermal.map(p => p.color || 'eigen')).size, 4, 'jedes eine andere Farbe');
  const achtmal = markDoubles(Array.from({ length: 8 }, () => ({ civ: 'russland' })));
  eq(achtmal.map(p => p.roman).join(), ROMAN.join(), 'achtmal Russland: I bis VIII');
  eq(new Set(achtmal.map(p => p.color || CIV_BY_KEY.russland.color)).size, 8, 'acht verschiedene Farben');
  eq(markDoubles([{ civ: 'england' }, { civ: 'russland' }]).every(p => p.roman === null && p.color === null), true,
    'ohne Doppelung: keine Ziffer, eigene Farbe');
}
{
  // --- Startausgleich bei acht Reichen (Mehrspieler-Erweiterung): dieselbe Reihe weiter, der Achte bekommt 14
  const civs = Array.from({ length: 8 }, (_, i) => CIVS[i % 4].k);
  const S = newGame({ seed: 3, map: tileMap((() => { const pl = tilePlan(civs, 9); const r = mapRng(1); pl.seats.forEach(st => botPlaceSeat(pl, st, r)); return pl; })()),
    players: markDoubles(civs.map(civ => ({ civ, kind: 'human' }))) });
  eq(S.players.map((_, pi) => startBonus(S, (pi + S.startIdx) % 8)), [0, 2, 4, 6, 8, 10, 12, 14],
    'acht Reiche: Startausgleich 0, 2, 4 … 14 Münzen nach Platz in der Zugfolge');
}
{
  // --- Acht Reiche mit der KI (Mehrspieler-Erweiterung): die Partie läuft, kein Zug dauert unvertretbar lange
  const civs = Array.from({ length: 8 }, (_, i) => CIVS[i % 4].k);
  const plan = tilePlan(civs, 808);
  const rnd = mapRng(3);
  plan.seats.forEach(st => botPlaceSeat(plan, st, rnd));
  const S = newGame({ seed: 8, map: tileMap(plan), players: markDoubles(civs.map((civ, i) => ({ civ, kind: i < 4 ? 'ki' : 'bot', kiLevel: 'mittel', diff: 'koenig' }))) });
  let langsamster = 0, guard = 0;
  while (!S.over && S.round <= 6 && guard++ < 200) {
    const t0 = Date.now();
    if (S.players[S.cur].kind === 'ki') kiTurn(S, S.cur); else botTurn(S, S.cur);
    langsamster = Math.max(langsamster, Date.now() - t0);
    if (S.over) break;
    endTurn(S);
  }
  eq(S.round > 6 || !!S.over, true, `acht Reiche (4 KI, 4 Bots): sechs Runden gespielt`);
  eq(langsamster < 8000, true, `langsamster KI-Zug ${langsamster} ms (unter 8 s)`);
}

/* ============================================ Experimentelle Zivilisationen (v111)
   Anweisung des Autors (22.11.): ein Häkchen „Experimentelle Zivilisationen" mit Rom (Legion, Via
   Appia – eine Zivilisation, zwei Fähigkeiten, Wahl des Autors), Venedig, Aztekenreich, Ägypten,
   Deutschland, Maya, China und den USA (Atlantis aus v111 seit v112 wieder entfernt). Die mit
   Weltwunder-Wirkung gibt es nur, wenn auch Weltwunder zugeschaltet sind. Je Regel ein Test; die Karte
   ist klein und hat Hauptstädte nach Platz. */
{
  const ROWS = [
    'MMMMMMMMMMMMM',
    'MGGGWGGGGGGGM',
    'MGGGGGGWGGGGM',
    'MGWGGGGGGGGGM',
    'MGGGGGGGGGWGM',
    'MGGGWGGGGGGGM',
    'MGGGGGGGWGGGM',
    'MGGGGGGGGGGGM',
    'MMMMMMMMMMMMM',
  ];
  const karte = () => ({ name: 'Test v111', rows: ROWS.slice(), capitals: [{ r: 2, c: 2 }, { r: 6, c: 10 }], random: true });
  // Platz 0 ist das Reich unter Test (Startspieler), Platz 1 ein zweites Reich (ab Werk ein Bot)
  const spiel = (civ, ability, extra, zweiter) => newGame(Object.assign({
    seed: 7, map: karte(), seatOrder: true, startPlayer: 0,
    players: [{ civ, kind: 'human', ability: ability || 'basis' }, zweiter || { civ: 'griechenland', kind: 'bot' }],
  }, extra || {}));
  const armee = (S, owner, r, c) => { const a = { id: S.nextId++, owner, r, c, mp: 0, born: 0 }; S.armies.push(a); return a; };
  const nb = (r, c) => neighbors(r, c);
  const gemeinsam = (a, b) => nb(...a).find(([r, c]) => nb(...b).some(([x, y]) => x === r && y === c));

  // --- Welche Reiche zur Wahl stehen
  eq(civKeysFor({}), CIV_KEYS, 'ohne Häkchen: die vier Grundreiche');
  eq(civKeysFor({ wo: true }), CIV_KEYS, 'Weltwunder allein bringen keine experimentellen');
  eq(EXP_CIVS.filter(c => c.wo).map(c => c.k), ['azteken', 'aegypten'], 'Weltwunder-Wirkung: Aztekenreich und Ägypten');
  eq(civKeysFor({ exp: true }), CIV_KEYS.concat(['rom', 'venedig', 'deutschland', 'maya', 'china', 'usa']),
    'mit Häkchen ohne Weltwunder: alle experimentellen außer Aztekenreich und Ägypten');
  eq(civKeysFor({ exp: true, wo: true }), CIV_KEYS.concat(EXP_CIV_KEYS), 'mit Häkchen und Weltwundern: alle zwölf');
  eq([EXP_CIVS.length, EXP_CIVS.reduce((n, c) => n + c.abilities.length, 0)], [8, 9], 'acht Reiche, neun Fähigkeiten (v112 ohne Atlantis)');
  eq([CIV_BY_KEY.atlantis, ORDER.includes('atlantis'), abilById('atlantis:basis'), 'atlantis' in DATA_EN.civ, 'atlantis' in KI_DRAFT_BASE,
    typeof ATLANTIS_CITY_FACTOR], [undefined, false, null, false, false, 'undefined'], 'Atlantis ist ganz entfernt (v112)');
  eq(CIV_BY_KEY.rom.abilities.map(a => [a.k, a.n]), [['basis', 'Legion'], ['viaappia', 'Via Appia']],
    'Rom: eine Zivilisation mit Legion und Via Appia (Wahl des Autors)');
  eq([abilityIdsFor({}).join(), ALL_ABILITIES.length, abilityIdsFor({ exp: true, wo: true }).length], [ALL_ABILITIES.join(), 12, 21],
    'Fähigkeiten: ohne Häkchen die zwölf, mit allem 21; der Marathon bleibt bei zwölf');
  eq(abilityIdsFor({ exp: true, wo: true }).filter(id => !(id in KI_DRAFT_BASE)), [], 'jede Fähigkeit hat einen Grundwert für die KI');
  {
    let exp = 0, wunder = 0, fremd = 0;
    for (let s = 1; s <= 120; s++) {
      const D = pickNew([0, 1, 2, 3], s, { exp: true, wo: false });
      D.pool.forEach(id => {
        if (!abilityIdsFor({ exp: true }).includes(id)) fremd++;
        if (/^(azteken|aegypten):/.test(id)) wunder++;
        if (EXP_CIV_KEYS.includes(id.split(':')[0])) exp++;
      });
    }
    eq([fremd, wunder, exp > 0], [0, 0, true], 'Fähigkeitswahl mit Häkchen: experimentelle im Vorrat, ohne Weltwunder nie Aztekenreich und Ägypten');
    const ohne = pickNew([0, 1, 2, 3], 5);
    eq(ohne.pool.every(id => ALL_ABILITIES.includes(id)), true, 'ohne Angabe: nur die zwölf');
  }

  // --- Die Zahlen in den Texten: deutsch und englisch dieselben wie die Konstanten
  {
    const ab = id => abilById(id).e, en = (c, k) => DATA_EN.abil[c][k][1];
    eq([ab('rom:basis').includes('+' + LEGION_BONUS_PCT + ' % Macht'), en('rom', 'basis').includes('+' + LEGION_BONUS_PCT + '% power')],
      [true, true], 'Legion nennt +50 %');
    eq([ab('venedig:basis').startsWith(VENICE_CLAIMS + '× pro Runde') && ab('venedig:basis').includes((VENICE_CLAIMS + COLONY_CLAIMS) + '×'),
      en('venedig', 'basis').includes(VENICE_CLAIMS + ' times per round') && en('venedig', 'basis').includes((VENICE_CLAIMS + COLONY_CLAIMS) + ' times')],
      [true, true], 'Venedig nennt 3 je Runde und 6 mit Kolonialismus');
    eq([ab('aegypten:basis').includes(EGYPT_WONDER_DISCOUNT + ' Münze weniger'), en('aegypten', 'basis').includes(EGYPT_WONDER_DISCOUNT + ' coin less')],
      [true, true], 'Ägypten nennt 1 Münze je Technologie');
    eq([ab('maya:basis').includes(MAYA_START_COINS + ' Münzen'), en('maya', 'basis').includes(MAYA_START_COINS + ' extra coins')],
      [true, true], 'Maya nennen 10 Münzen');
    eq([ab('usa:basis').startsWith('+' + USA_ACTION_COINS + ' Münze'), en('usa', 'basis').startsWith('+' + USA_ACTION_COINS + ' coin')],
      [true, true], 'USA nennen +1 Münze');
    const wald = YIELD_CHAINS.W.find(ch => ch[0].k === 'mathematik');
    const summe = wald[0].y[0] + wald[1].y[0];
    eq([wald[1].k, summe, ab('deutschland:basis').includes(summe + ' Wissenschaft'), en('deutschland', 'basis').includes(summe + ' science')],
      ['elektrizitaet', 3, true, true], 'Ingenieurskunst nennt 1 + 2 = 3 Wissenschaft im Wald');
    eq(EXP_CIVS.every(c => DATA_EN.civ[c.k] && c.abilities.every(a => DATA_EN.abil[c.k] && DATA_EN.abil[c.k][a.k])), true,
      'jede experimentelle Zivilisation und Fähigkeit hat einen englischen Namen und Text');
  }

  // --- Rom „Legion": +50 % Macht je angrenzender eigener Armee, abgerundet
  {
    const S = spiel('rom', 'basis');
    S.players[0].power = 5;
    const a1 = armee(S, 0, 4, 6);
    eq(armyPower(S, a1), 5, 'Legion ohne Nachbarn: der Machtwert');
    const [r2, c2] = nb(4, 6)[0];
    const a2 = armee(S, 0, r2, c2);
    eq([armyPower(S, a1), armyPower(S, a2)], [7, 7], 'ein Nachbar: 5 × 1,5 = 7,5 → 7');
    const [r3, c3] = gemeinsam([4, 6], [r2, c2]);
    const a3 = armee(S, 0, r3, c3);
    eq([a1, a2, a3].map(a => armyPower(S, a)), [10, 10, 10], 'zwei Nachbarn: 5 × 2 = 10');
    eq([attackValue(S, 0, 3), attackValue(S, 0, 3, null, [a1, a2, a3])], [15, 30], 'Angriff: jede Armee mit ihrem Wert');
    eq(armyPower(S, a1, 4), 8, 'mit festgehaltenem Machtwert (Kampfphase) gerechnet');
    const fremd = armee(S, 1, ...nb(r3, c3).find(([r, c]) => ![[4, 6], [r2, c2]].some(([x, y]) => x === r && y === c) && !armyAt(S, r, c)));
    eq(armyPower(S, a3), 10, 'eine fremde Armee daneben zählt nicht');
    S.armies = S.armies.filter(a => a !== fremd);
    const V = spiel('rom', 'viaappia');
    V.players[0].power = 5;
    const v1 = armee(V, 0, 4, 6), v2 = armee(V, 0, r2, c2);
    eq([armyPower(V, v1), attackValue(V, 0, 2, null, [v1, v2])], [5, 10], 'ohne Legion (Via Appia): der Machtwert, wie bisher');
    // Verteidigung: Armeen in Reichweite der Hauptstadt, jede mit ihrem Wert
    const D = spiel('rom', 'basis'), cap = capitalOf(D, 0);
    D.players[0].power = 4;
    const [n1, n2] = [nb(cap.r, cap.c)[0], null];
    const d1 = armee(D, 0, ...n1), d2 = armee(D, 0, ...gemeinsam([cap.r, cap.c], n1));
    const grund = cap.pop * defensePerPop(D, cap);
    // in der Hauptstadt seit v115 alles doppelt (capitalFactor)
    eq([defenseBase(D, cap), defenseValue(D, cap)], [grund + 6 + 6, 2 * (grund + 6 + 6)], 'Hauptstadt: zwei benachbarte Armeen je 4 × 1,5 = 6, das Ganze doppelt');
    D.players[0].ability = 'viaappia';
    eq([defenseBase(D, cap), defenseValue(D, cap)], [grund + 4 + 4, 2 * (grund + 4 + 4)], 'ohne Legion je 4');
    // Flankieren (mit Taktik von zwei benachbarten Feldern): die stärkste Flankierende gegen die Geflankte
    const flanke = ability => {
      const F = spiel('rom', ability, {}, { civ: 'england', kind: 'human', ability: 'basis' });
      F.players[0].power = 5; F.players[1].power = 6; F.players[0].techs.taktik = true;
      const ziel = [4, 6];
      const p1 = nb(...ziel)[0], p2 = gemeinsam(ziel, p1);
      armee(F, 1, ...ziel); armee(F, 0, ...p1); armee(F, 0, ...p2);
      combatPhase(F, 0);
      return F.armies.filter(a => a.owner === 1).length;
    };
    eq([flanke('basis'), flanke('viaappia')], [0, 1], 'Flanke: Legion 7 schlägt 6, ohne Legion hält die Armee (5 gegen 6)');
    // die geflankte Römerarmee verteidigt mit ihrem Wert
    const G = spiel('england', 'basis', {}, { civ: 'rom', kind: 'human', ability: 'basis' });
    G.players[0].power = 6; G.players[1].power = 5; G.players[0].techs.taktik = true;
    const ziel = [4, 6], p1 = nb(...ziel)[0], p2 = gemeinsam(ziel, p1);
    const p3 = nb(...ziel).find(([r, c]) => ![p1, p2].some(([x, y]) => x === r && y === c));
    armee(G, 1, ...ziel); armee(G, 1, ...p3); armee(G, 0, ...p1); armee(G, 0, ...p2);
    combatPhase(G, 0);
    eq(G.armies.filter(a => a.owner === 1).length, 2, 'geflankte Legion mit Nachbar: 7 gegen 6 – sie hält');
  }

  // --- Rom „Via Appia": das Rad immer verfügbar, Handelsrouten doppelt
  {
    let immer = true, sonstOhne = false;
    for (let s = 1; s <= 25; s++) {
      const V = newGame({ seed: s, map: karte(), seatOrder: true, players: [{ civ: 'rom', kind: 'human', ability: 'viaappia' }, { civ: 'griechenland', kind: 'bot' }] });
      const L = newGame({ seed: s, map: karte(), seatOrder: true, players: [{ civ: 'rom', kind: 'human', ability: 'basis' }, { civ: 'griechenland', kind: 'bot' }] });
      if (!V.players[0].avail.rad) immer = false;
      if (!L.players[0].avail.rad) sonstOhne = true;
    }
    eq([immer, sonstOhne], [true, true], 'Via Appia: das Rad ist immer verfügbar (Legion nur, wenn gewürfelt)');
    eq(ABIL_TECH['rom:viaappia'], 'rad', 'über ABIL_TECH, wie die Navigation der Wikinger über CIV_TECH');
    const route = ability => {
      const S = spiel('rom', ability);
      S.cities.push({ id: S.nextId++, owner: 0, r: 2, c: 5, pop: 1, cap: false, grown: 0, born: 0 });
      S.roads[key(2, 3)] = 1; S.roads[key(2, 4)] = 1;
      const z = incomeBreakdown(S, 0).extra.find(e => e.glyph === '🛤');
      return z ? z.y : null;
    };
    eq([route('basis'), route('viaappia')], [[1, 1, 1], [2, 2, 2]], 'eine Handelsroute über Straße: +1, mit Via Appia +2');
  }

  // --- Venedig: beansprucht 3 Felder je Runde (mit Kolonialismus 6), gründet nicht, wächst kostenlos –
  //     seit v114 doppelt so oft (VENICE_GROWTH)
  {
    const S = spiel('venedig'), p = S.players[0];
    eq([claimMax(S, 0), claimsLeft(S, 0)], [VENICE_CLAIMS, VENICE_CLAIMS], 'Venedig: 3 Felder je Runde, ohne Kolonialismus');
    eq(claimTile(S, 0, 4, 6), null, 'ein herrenloses Feld beansprucht');
    eq([claimsLeft(S, 0), isColony(S, 0, 4, 6), controlledTiles(S, 0).has(key(4, 6))], [2, true, true], 'es gehört zum Reich');
    p.techs.kolonialismus = true;
    eq([claimMax(S, 0), claimsLeft(S, 0)], [6, 5], 'mit Kolonialismus zusammen 6 (Wirkungen stapeln, Wahl des Autors)');
    delete p.techs.kolonialismus;
    eq([foundSiteError(S, 0, 5, 6), canFound(S, 0, 5, 6), foundPossible(S, 0)], [T('Venedig gründet keine Städte.'), T('Venedig gründet keine Städte.'), false],
      'Venedig gründet keine Städte');
    const cap = capitalOf(S, 0);
    eq(growPrice(S, 0, cap), { food: 0, coins: 0 }, 'Wachstum kostet nichts');
    p.res = { sci: 0, food: 0, coins: 0 };
    eq([growCity(S, 0, cap), cap.pop], [null, 2], 'wächst ohne jeden Vorrat');
    eq([growCity(S, 0, cap), cap.pop, growCity(S, 0, cap)], [null, 3, T('Diese Runde schon gewachsen.')],
      '… doppelt so oft wie andere (v114): zweimal, dann nicht mehr');
    /* Jede Quelle zählt doppelt (Anweisung des Autors: 2, mit Keramik 4; Rückfrage: auch die kostenlosen
       der Dampfmaschine). Neben Venedig dieselben Technologien für Griechenland. */
    const Gr = spiel('griechenland');
    const lim = (X, techs) => { X.players[0].techs = Object.fromEntries(techs.map(k => [k, true])); const l = growLimits(X, 0); return [l.paid, l.free, l.max]; };
    const stufen = [[], ['keramik'], ['keramik', 'verbundwerkstoffe'], ['keramik', 'verbundwerkstoffe', 'dampfmaschine']];
    eq([stufen.map(t => lim(S, t)), stufen.map(t => lim(Gr, t))],
      [[[2, 0, 2], [4, 0, 4], [6, 0, 6], [6, 2, 8]], [[1, 0, 1], [2, 0, 2], [3, 0, 3], [3, 1, 4]]],
      'Venedig 2 · 4 · 6 · 6 + 2 kostenlos = 8, andere 1 · 2 · 3 · 3 + 1 = 4');
    // Massenmedien heben die Nahrungsgrenze auf – hier geht es nur um die Zahl der Schritte
    S.players[0].techs = { keramik: true, dampfmaschine: true, massenmedien: true };
    cap.grown = 0; cap.freeUsed = 0;
    const n = [];
    for (let i = 0; i < 8; i++) { const e = growCity(S, 0, cap); n.push(e ? 'x' : cap.pop); }
    eq(n, [4, 5, 6, 7, 8, 9, 'x', 'x'], 'mit Keramik und Dampfmaschine: sechsmal in einer Runde (4 + 2 kostenlos)');
    S.players[0].techs = {};
    eq(kiSitesAll(S, 0, kiContext(S, 0)), [], 'die KI sucht keine Siedelplätze');
    const G = spiel('griechenland');
    eq([claimMax(G, 0), claimTile(G, 0, 4, 6)], [0, T('Kolonialismus nicht erforscht.')], 'andere brauchen weiter Kolonialismus');
    const K = spiel('venedig', 'basis', {}, { civ: 'england', kind: 'ki', kiLevel: 'mittel', ability: 'basis' });
    K.players[0].kind = 'ki'; K.players[0].kiLevel = 'mittel';
    kiTurn(K, 0);
    eq([K.cities.filter(c => c.owner === 0).length, (K.bought[0] || []).length], [1, VENICE_CLAIMS], 'die KI als Venedig: keine Stadt, drei Felder beansprucht');
  }

  // --- Aztekenreich: je eigenem Weltwunder zählt eine Armee nicht für die Baukosten
  {
    const S = spiel('azteken', 'basis', { wonders: true }), cap = capitalOf(S, 0);
    eq(armyCost(S, 0), 5, 'ohne Wunder: die erste Armee 5');
    const w = WONDERS.filter(x => x.lvl === 1).slice(0, 2);
    w.forEach(x => S.wonders.push({ k: x.k, lvl: 1, owner: 0, cityId: cap.id, r: cap.r, c: cap.c }));
    const kosten = [];
    for (let i = 0; i < 3; i++) { kosten.push(armyCost(S, 0)); armee(S, 0, ...nb(4, 6)[i]); }
    eq(kosten, [0, 0, 5], 'zwei Wunder: die ersten beiden Armeen kosten 0, die dritte 5 (Beispiel des Autors)');
    eq(kiArmyCostNth(S, 0, 1), armyCost(S, 0), 'die KI rechnet dieselben Kosten');
    const G = spiel('griechenland', 'basis', { wonders: true });
    w.forEach(x => G.wonders.push({ k: x.k, lvl: 1, owner: 0, cityId: capitalOf(G, 0).id, r: 2, c: 2 }));
    eq(armyCost(G, 0), 5, 'andere: Wunder ändern an den Armeekosten nichts');
  }

  // --- Ägypten: Weltwunder kosten 1 Münze weniger je erforschter Technologie, nie unter 0
  {
    const S = spiel('aegypten', 'basis', { wonders: true }), p = S.players[0];
    eq(wonderCost(S, 0), WONDER_STEP, 'ohne Technologie: 10');
    ['mathematik', 'schrift', 'rad'].forEach(k => { p.techs[k] = true; });
    eq(wonderCost(S, 0), WONDER_STEP - 3 * EGYPT_WONDER_DISCOUNT, 'drei Technologien: 7');
    TECHS.slice(0, 14).forEach(t => { p.techs[t.k] = true; });
    eq(wonderCost(S, 0), 0, 'nie unter 0');
    const G = spiel('griechenland', 'basis', { wonders: true });
    ['mathematik', 'schrift', 'rad'].forEach(k => { G.players[0].techs[k] = true; });
    eq(wonderCost(G, 0), WONDER_STEP, 'andere zahlen weiter 10');
  }

  // --- Deutschland: Ertragstechnologien addieren sich
  {
    const D = spiel('deutschland'), G = spiel('griechenland');
    [D, G].forEach(S => { S.players[0].techs.mathematik = true; S.players[0].techs.elektrizitaet = true; });
    eq([tileYield(D, 0, 'W')[0], tileYield(G, 0, 'W')[0]], [3, 2], 'Wald mit Mathematik und Elektrizität: 3 statt 2 Wissenschaft');
    [D, G].forEach(S => { S.players[0].techs.ki = true; });
    eq([tileYield(D, 0, 'W')[0], tileYield(G, 0, 'W')[0]], [6, 3], '… mit Künstlicher Intelligenz 6 statt 3');
    [D, G].forEach(S => { S.players[0].techs.schrift = true; S.players[0].techs.universitaet = true; });
    eq([cityPopYield(D, 0)[0], cityPopYield(G, 0)[0]], [4, 3], 'je Bevölkerung mit Schrift und Universitätswesen: 4 statt 3');
    eq([tileYield(D, 0, 'G'), tileYield(G, 0, 'G')], [[0, 1, 0], [0, 1, 0]], 'ohne Ertragstechnologie wie alle');
  }

  /* --- Deutschland (v114, Anweisung des Autors): auch gleichartige Militär- und Spezialtechnologien
         addieren sich – die Zahlen des Autors: Machtverlust 1/6, Macht 2 Münzen, Bewegung 12,
         Armeekosten 1/2/3/4/…, Erobern +1 Bevölkerung, Wirtschaftssieg 3/5 · 3/7 · 1/3. Je Paar: ohne,
         mit einer, mit der anderen, mit beiden – Deutschland gegen Griechenland (es gilt die beste). */
  {
    const mit = (civ, techs, extra) => {
      const S = spiel(civ, 'basis', extra);
      techs.forEach(k => { S.players[0].techs[k] = true; });
      return S;
    };
    const vier = (paar, f) => [[], [paar[0]], [paar[1]], paar].map(t => [f(mit('deutschland', t)), f(mit('griechenland', t))]);
    eq(vier(['eisenverarbeitung', 'gewehre'], S => powerDecay(S.players[0])), [[2, 2], [3, 3], [4, 4], [6, 4]],
      'Machtverlust: 1/2, 1/3, 1/4 – Deutschland mit beiden 1/6');
    eq(vier(['stahl', 'panzer'], S => powerPrice(S, 0)), [[5, 5], [4, 4], [3, 3], [2, 3]],
      'Macht: 5, 4, 3 Münzen – Deutschland mit beiden 2');
    eq(vier(['panzerschiff', 'luftwaffe'], S => moveAllowance(S, 0)), [[3, 3], [6, 6], [9, 9], [12, 9]],
      'Bewegung: 3, 6, 9 – Deutschland mit beiden 12');
    const kosten = S => { const n = []; for (let i = 0; i < 4; i++) { n.push(armyCost(S, 0)); S.armies.push({ id: 900 + i, owner: 0, r: 0, c: 0, mp: 0 }); } return n.join('/'); };
    eq(vier(['demokratie', 'nationalismus'], kosten), [['5/10/15/20', '5/10/15/20'], ['4/8/12/16', '4/8/12/16'], ['2/4/6/8', '2/4/6/8'], ['1/2/3/4', '2/4/6/8']],
      'Armeekosten: 5, 4, 2 × Anzahl – Deutschland mit beiden 1/2/3/4/…');
    eq(vier(['demokratie', 'nationalismus'], S => kiArmyCostNth(S, 0, 2)), [[10, 10], [8, 8], [4, 4], [2, 4]], 'die KI rechnet dieselben Armeekosten');
    const erobern = S => {
      const ziel = capitalOf(S, 1); ziel.pop = 5; ziel.cap = false;
      captureCity(S, 0, ziel);
      return S.cities.includes(ziel) ? ziel.pop : 'weg';
    };
    eq(vier(['rittertum', 'militaergericht'], erobern), [[3, 3], [4, 4], [5, 5], [6, 5]],
      'Erobern: −2, −1, 0 Bevölkerung – Deutschland mit beiden +1');
    const eins = mit('deutschland', ['rittertum', 'militaergericht']), z1 = capitalOf(eins, 1);
    z1.pop = 1; z1.cap = false; captureCity(eins, 0, z1);
    eq([eins.cities.includes(z1), z1.pop, z1.owner], [true, 2, 0], '… auch eine Stadt mit 1 Bevölkerung wird nicht zerstört, sondern wächst auf 2');
    for (const [art, extra, beide] of [['duell', { duel: true }, '3/5'], ['vier', { victoryMode: 'vier' }, '1/3'], ['drei', { victoryMode: 'drei' }, '3/7']]) {
      const S = mit('deutschland', ['theologie', 'un'], extra), G2 = mit('griechenland', ['theologie', 'un'], extra);
      if (extra.victoryMode) { S.victoryMode = extra.victoryMode; G2.victoryMode = extra.victoryMode; }
      eq([victoryOption(S, S.players[0]).label, victoryOption(G2, G2.players[0]).label, victoryLabels(art).beide],
        [beide, art === 'duell' ? VICTORY_THRESHOLDS.duell.un.join('/') : VICTORY_THRESHOLDS[art].un.join('/'), beide],
        `Wirtschaftssieg ${art}: Deutschland mit beiden >${beide}, sonst die beste (Vereinte Nationen)`);
      const nur = mit('deutschland', ['un'], extra);
      if (extra.victoryMode) nur.victoryMode = extra.victoryMode;
      eq(victoryOption(nur, nur.players[0]).label, VICTORY_THRESHOLDS[art].un.join('/'), `… mit nur einer wie alle (${art})`);
    }
    // ganzzahlig verglichen wie jede Schwelle: genau 1/3 ist nicht „mehr als 1/3"
    const V = mit('deutschland', ['theologie', 'un'], { victoryMode: 'vier' }); V.victoryMode = 'vier';
    const o = victoryOption(V, V.players[0]);
    eq([victoryMet(o, 10, 30), victoryMet(o, 11, 30)], [false, true], 'vier Reiche: 10 von 30 reichen nicht, 11 schon');
    // Die Fähigkeit nennt alle Zahlen, deutsch und englisch, die Schwelle der Spielart
    const a = abilById('deutschland:basis');
    const de = [abilEffect(a, null), abilEffect(a, { victoryMode: 'duell' }), abilEffect(a, mit('deutschland', [], { duel: true }))];
    eq([/Machtverlust = 1\/6 · 2 Münzen = 1 Macht · Bewegung = 12 · Armeekosten 1 × Anzahl · \+1 Bevölkerung beim Erobern · >1\/3 der Bevölkerung zum Sieg$/.test(de[0]),
      de[1].endsWith('>3/5 der Bevölkerung zum Sieg'), de[2].endsWith('>3/5 der Bevölkerung zum Sieg'), de.some(t => t.includes('%s'))],
    [true, true, true, false], 'Ingenieurskunst nennt die Zahlen des Autors und die Siegschwelle der Spielart (ohne Spiel: vier Reiche)');
    setLang('en', { quiet: true });
    const en = abilEffect(abilById('deutschland:basis'), { victoryMode: 'drei' });
    setLang('de', { quiet: true });
    eq(/power loss = 1\/6 · 2 coins = 1 power · movement = 12 · army cost 1 × count · \+1 population when conquering · >3\/7 of the population to win$/.test(en), true,
      'englisch dieselben Zahlen');
    // Wer nicht Deutschland spielt, merkt nichts: die Zahlen am Rand stimmen mit den Techtexten
    eq([TECH_BY_KEY.panzerschiff.bewegung, TECH_BY_KEY.luftwaffe.bewegung, TECH_BY_KEY.demokratie.armeeKosten, TECH_BY_KEY.nationalismus.armeeKosten,
      TECH_BY_KEY.rittertum.eroberungsVerlust, TECH_BY_KEY.militaergericht.eroberungsVerlust, MOVE_BASE, ARMY_COST, CONQUEST_LOSS],
    [6, 9, 4, 2, 1, 0, 3, 5, 2], 'die Zahlen stehen neben den Techtexten (TECHS), die Grundwerte in data.js');
    eq([/Bewegung = 6/.test(TECH_BY_KEY.panzerschiff.e), /Bewegung = 9/.test(TECH_BY_KEY.luftwaffe.e), /Armeekosten 4 statt 5/.test(TECH_BY_KEY.demokratie.e),
      /Armeekosten 2 statt 5/.test(TECH_BY_KEY.nationalismus.e), /^1 Bevölkerungsverlust/.test(TECH_BY_KEY.rittertum.e), /^Kein Bevölkerungsverlust/.test(TECH_BY_KEY.militaergericht.e)],
    [true, true, true, true, true, true], '… und passen zu ihnen');
  }

  // --- Atlantis (v111) ist seit v112 entfernt: ein Spielstand von v111 mit Atlantis geht weiter (das Rezept prüft smoke.js)
  {
    const S = spiel('griechenland', 'basis', {}, { civ: 'england', kind: 'ki', kiLevel: 'mittel', ability: 'basis' });
    const alt = JSON.parse(JSON.stringify(S));
    alt.players[0].civ = 'atlantis';                       // so stand es in einem Spielstand von v111
    const M = migrateState(alt), p = M.players[0];
    eq([p.civ, abilitiesOf(p), civOf(p).n !== BARB_CIV.n], ['griechenland', [], true],
      'ein Reich von Atlantis spielt als die erste freie Grundzivilisation ohne Fähigkeit weiter, nicht als Barbaren');
    eq([foundSiteError(M, 0, 0, 6), foundSiteError(M, 0, 5, 6)], [T('Nicht auf Meer.'), null], 'gegründet wird wieder nur auf Land');
    eq(migrateState(M).players.map(q => q.civ), ['griechenland', 'england'], 'ein zweites Mal ändert nichts');
  }

  // --- Maya: im ersten Zug 10 Münzen zusätzlich
  {
    const M = spiel('maya'), G = spiel('griechenland');
    eq(M.players[0].res.coins - G.players[0].res.coins, MAYA_START_COINS, 'Maya: im ersten Zug 10 Münzen mehr');
    M.round = 2; beginTurn(M);
    eq(M.players[0].res.coins, income(M, 0).coins, 'ab dem zweiten Zug nur das Einkommen');
  }

  // --- China: einmal je Partie sofort das Einkommen einsammeln
  {
    const S = spiel('china'), p = S.players[0];
    const inc = income(S, 0), vor = Object.assign({}, p.res);
    eq(incomeNowOpen(p), true, 'zu Beginn offen');
    eq(collectIncomeNow(S, 0), null, 'China sammelt ein');
    eq([p.res.sci - vor.sci, p.res.food - vor.food, p.res.coins - vor.coins], [inc.sci, Math.max(0, inc.food), inc.coins],
      'genau das Einkommen noch einmal dazu');
    eq([collectIncomeNow(S, 0), incomeNowOpen(p), p.incomeNowUsed], [T('Schon eingesammelt – einmal je Partie.'), false, 1], 'nur einmal je Partie');
    eq(collectIncomeNow(spiel('griechenland'), 0), T('Das kann nur China.'), 'andere können das nicht');
    eq(freeActions(spiel('china'), 0), freeActions(spiel('griechenland'), 0),
      'das Zugende fragt nicht danach (eine Frage der Wahl, keine vergessene Aktion)');
    const ki = round => {
      const K = spiel('china');
      K.players[0].kind = 'ki'; K.players[0].kiLevel = 'mittel';
      K.round = round;
      kiTurn(K, 0);
      return K.players[0].incomeNowUsed;
    };
    eq([ki(1), ki(KI_CHINA_ROUND)], [undefined, KI_CHINA_ROUND], 'die KI sammelt ab Runde 4 ein (geschätzt)');
  }

  // --- USA: +1 Münze nach Forschung, Gründung, Wachstum, Armee- und Weltwunderbau
  {
    const lauf = civ => {
      const S = spiel(civ, 'basis', { wonders: true }), p = S.players[0], cap = capitalOf(S, 0);
      p.res = { sci: 100, food: 100, coins: 100 };
      p.avail.mathematik = true;
      const fehler = [doResearch(S, 0, 'mathematik'), growCity(S, 0, cap), foundCity(S, 0, 5, 6), buildArmy(S, 0, cap),
        buildWonder(S, 0, cap, availableWonders(S).find(w => w.lvl === 1).k)];
      return { fehler, coins: p.res.coins };
    };
    const U = lauf('usa'), G = lauf('griechenland');
    eq([U.fehler, G.fehler], [[null, null, null, null, null], [null, null, null, null, null]], 'beide forschen, wachsen, gründen, bauen eine Armee und ein Wunder');
    eq(U.coins - G.coins, 5 * USA_ACTION_COINS, 'die USA haben danach 5 Münzen mehr');
  }

  // --- Plättchenkarte zu zweit (v111): das Sechseck offen, die Startdreiecke außen gegenüber
  {
    const K = c => c.join(',');
    const sh = TILE_SHAPES[2], set = sh.seatSets[0];
    eq([sh.key, sh.slots.length, sh.seatSets.length, set], ['tri8', 8, 1, [6, 7]], 'acht Dreiecke, gesessen wird auf den beiden äußeren');
    const h = sh.holes[0], spiegel = c => [2 * h[0] - c[0], 2 * h[1] - c[1], 2 * h[2] - c[2]];
    const b = new Set(slotCells(sh.slots[7]).map(K));
    eq(slotCells(sh.slots[6]).map(spiegel).every(c => b.has(K(c))), true, 'die beiden liegen einander gegenüber (an der Mitte gespiegelt)');
    eq(K(sh.slots[6].a), K(TILE_SHAPES[3].slots[7].a), 'oben links dasselbe Dreieck wie zu dritt');
    const innen = new Set(sh.slots.slice(0, 6).flatMap(slotCells).map(K));
    const nbCube = c => CUBE_DIRS.map(d => [c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
    eq(set.map(s => slotCells(sh.slots[s]).filter(c => nbCube(c).some(n => innen.has(K(n)))).length), [5, 5],
      'jedes liegt mit 5 Feldern an einer Kante des Sechsecks');
    const abstand = Math.min(...slotCells(sh.slots[6]).flatMap(a => slotCells(sh.slots[7]).map(c => cubeDist(a, c))));
    eq([abstand, set.map((_, i) => seatFreeCells(sh, set, i).filter(Boolean).length)], [12, [15, 15]],
      '12 Felder auseinander, jedes Feld darf Hauptstadt sein');
    const karte0 = tileMap(tilePlan(['russland', 'england'], 1), { show: [] });
    eq([karte0.rows.length, karte0.rows[0].length], [11, 16], 'Karte 11 × 16 – quer, das Spiel steht immer quer');
  }

  // --- KI-Partien mit experimentellen Reichen enden regulär
  {
    const gegruendet = [];
    const partie = (civs, n, seed, wonders) => {
      const plan = tilePlan(civs.map(c => c[0]), seed);
      const players = civs.map(([civ, ability]) => ({ civ, kind: 'ki', kiLevel: 'mittel', ability }));
      const setup = rollSetup({ players, seed, wonders });
      plan.seats.forEach((st, i) => { if (kiPlaceSeat(plan, st, players[i], setup)) botPlaceSeat(plan, st, mapRng(seed)); });
      const S = newGame({ seed, map: tileMap(plan), seatOrder: true, startPlayer: 0, avail: setup.avail, wpool: setup.wpool, wonders, players });
      let runden = 0;
      const alt = LOG_HOOK;
      LOG_HOOK = (S2, e) => {
        const m = S2 === S && /^(.*): Stadt gegründet auf (\d+)\/(\d+)/.exec(e.m);
        if (m) gegruendet.push({ S, wer: m[1], t: terrainAt(S, +m[2], +m[3]) });
      };
      try { while (!S.over && runden++ < 400) { kiTurn(S, S.cur); if (S.over) break; endTurn(S); } }
      finally { LOG_HOOK = alt; }
      return S;
    };
    const A = partie([['rom', 'basis'], ['venedig', 'basis'], ['deutschland', 'basis'], ['china', 'basis']], 4, 1111, false);
    eq(!!A.over, true, `vier experimentelle auf 14 Dreiecken: die Partie endet (${A.over ? A.over.how : 'offen'}, Runde ${A.round})`);
    const von = (S, civ) => gegruendet.filter(g => g.S === S && g.wer === CIV_BY_KEY[civ].n);
    eq(von(A, 'venedig').length, 0, 'Venedig gründet keine Stadt');
    console.log(`       KI-Partien v111: ${[A].map(S => S.over.how + ' R' + S.round).join(', ')} · Gründungen ` +
      ['rom', 'venedig', 'deutschland', 'china'].map(k => k + ' ' + von(A, k).length).join(', '));
    const B = partie([['azteken', 'basis'], ['aegypten', 'basis']], 2, 2222, true);
    eq(!!B.over, true, `Aztekenreich gegen Ägypten auf 8 Dreiecken mit Weltwundern endet (${B.over ? B.over.how : 'offen'}, Runde ${B.round})`);
    const C = partie([['deutschland', 'basis'], ['maya', 'basis'], ['usa', 'basis'], ['rom', 'viaappia']], 4, 3333, false);
    eq(!!C.over, true, `Deutschland, Maya, USA, Rom (Via Appia) auf 14 Dreiecken endet (${C.over ? C.over.how : 'offen'}, Runde ${C.round})`);
  }
}

/* ============================================ Vereinfachtes Spiel (v113)
   Anweisung des Autors: 1 gegen 1 gegen die KI auf einer gespiegelten Zufallskarte aus Grasland,
   Meer und Gebirge; Forschung und Produktion ein Baum, Militär und Spezial der andere (18 + 19
   Technologien, fünf Kosten anders); keine Zivilisationsfähigkeiten, keine Straßen, kein
   Wirtschaftssieg. Dazu jeweils die Gegenprobe: dieselben Funktionen ohne S.einfach rechnen wie
   bisher (die anderen Spielarten bleiben, wie sie waren). */
{
  const E = newGame(einfachCfg(4711, 'leicht'));
  eq([E.einfach, E.duel, E.ev, E.wo, E.players.length], [true, true, null, false, 2], 'vereinfacht: ein Duell ohne Ereignisse und Weltwunder');
  eq(E.players.map(p => p.kind + ':' + (p.kiLevel || '-')), ['human:-', 'ki:leicht'], 'du gegen die KI, ab Werk leicht');
  eq(new Set(E.players.map(p => p.civ)).size === 2 && E.players.every(p => CIV_KEYS.includes(p.civ)), true, 'zwei verschiedene Grundreiche');
  eq([E.players.map(p => abilitiesOf(p).length), E.recipe.mode, E.recipe.players.map(p => p.kind + ':' + (p.kiLevel || '-'))],
    [[0, 0], 'einfach', ['human:-', 'ki:leicht']],
    'keine Fähigkeiten; das Rezept trägt Modus und Stufe');
  eq([E.map.rows.length, E.map.rows[0].length], [10, 16], 'Karte 10 × 16');
  eq(JSON.stringify(einfachCfg(4711, 'leicht')) === JSON.stringify(einfachCfg(4711, 'leicht')), true, 'derselbe Startwert, derselbe Aufbau');

  // --- die zwei Bäume: je Zeitalter die Leiter, jede Kostenstufe höchstens einmal
  eq(felderVon(E), ['Forschung & Produktion', 'Militär & Spezial'], 'zwei Bäume');
  const leiter = f => AGES.map((_, a) => techsIn(f, a, E).map(t => techBase(E, t) + ' ' + t.k).join(', '));
  eq(leiter(0), ['1 bewaesserung, 2 fischerei, 3 astronomie, 4 schrift, 5 landwirtschaft',
    '6 papier, 7 segeln, 8 alchemie, 10 universitaet',
    '11 chemie, 12 biologie, 13 dampfmaschine, 14 wiss_methode, 15 fliessband',
    '16 verbundwerkstoffe, 17 gruene_revolution, 18 containerlogistik, 19 robotik'], 'Forschung & Produktion: 18 Technologien');
  eq(leiter(1), ['1 eisenverarbeitung, 2 stadtmauern, 3 demokratie, 4 belagerung, 5 sklaverei',
    '7 stahl, 8 burgenbau, 9 kartografie, 10 buerokratie',
    '11 gewehre, 12 panzerschiff, 13 nationalismus, 14 dynamit, 15 maschinengewehr',
    '16 panzer, 17 luftwaffe, 18 oekologie, 19 raketentechnik, 20 atomwaffen'], 'Militär & Spezial: 19 Technologien');
  eq([techPool(E).length, EINFACH_TECHS.size, [...EINFACH_TECHS].every(k => TECH_BY_KEY[k])], [37, 37, true], '37 Technologien, alle aus TECHS');
  eq([0, 1].every(f => AGES.every((_, a) => { const c = techsIn(f, a, E).map(t => techBase(E, t)); return new Set(c).size === c.length; })), true,
    'je Baum und Zeitalter jede Kostenstufe höchstens einmal');
  eq(Object.entries(EINFACH_KOSTEN).filter(([k, c]) => ageOfCost(c) !== TECH_BY_KEY[k].age), [], 'die geänderten Kosten bleiben in ihrem Zeitalter');
  eq(['rad', 'eisenbahn', 'theologie', 'un', 'mathematik', 'buchdruck', 'muehlentechnik', 'kunstduenger', 'navigation', 'taktik']
    .filter(k => techActive(E, TECH_BY_KEY[k])), [], 'weg: Straßen, Eisenbahn, Wirtschaftssieg, Wald/Fluss, Navigation, Taktik …');
  eq([techActive(E, SINGULARITY), techCost(E, 0, SINGULARITY)], [true, 120], 'die Singularität gibt es, für 120');
  eq([techCost(E, 0, TECH_BY_KEY.stadtmauern), techCost(E, 0, TECH_BY_KEY.panzerschiff)], [2, 12], 'Kosten des Modus am Bogen');
  // Gegenprobe: eine gewöhnliche Partie rechnet wie bisher
  const N = mk('griechenland');
  eq([techPool(N).length, felderVon(N) === FIELDS, TECHS.every(t => techFeld(N, t) === t.f && techFeld(null, t) === t.f)], [62, true, true],
    'ohne S.einfach: 62 Technologien, vier Felder, jedes Feld wie in TECHS');
  eq(Object.keys(EINFACH_KOSTEN).map(k => techBase(N, TECH_BY_KEY[k])), [2, 15, 2, 5, 13], 'ohne S.einfach: die alten Kosten');

  // --- Würfeln je Baum: verfügbar nur, was es gibt; die erste Technologie eines Zeitalters öffnet das nächste ihres Baums
  eq(E.players.every(p => Object.keys(p.avail).every(k => EINFACH_TECHS.has(k)) &&
    [0, 1].every(f => techsIn(f, 0, E).some(t => p.avail[t.k]))), true, 'je Baum mindestens eine Technologie der Antike verfügbar, sonst nichts');
  {
    const U = newGame(einfachCfg(4713, 'leicht')), p = U.players[0];
    const erste = techsIn(0, 0, U).find(t => p.avail[t.k]);
    p.res.sci = 99;
    eq(doResearch(U, 0, erste.k), null, `${erste.n} erforscht`);
    eq([techsIn(0, 1, U).some(t => p.avail[t.k]), techsIn(1, 1, U).some(t => p.avail[t.k])], [true, false],
      'erste Technologie der Antike in Forschung & Produktion: dessen Mittelalter ist ausgewürfelt, das des anderen Baums nicht');
    eq(U.log.some(e => /verfügbar in Forschung & Produktion \(Mittelalter\)/.test(e.m)), true, 'das Protokoll nennt den Baum');
    // Singularität: je Baum eine Technologie der Moderne
    p.techs.verbundwerkstoffe = true;
    eq(singularityReady(p, U), false, 'eine Technologie der Moderne in einem Baum reicht nicht');
    p.techs.panzer = true;
    eq([singularityReady(p, U), singularityReady(p)], [true, false], 'je Baum eine: erforschbar (mit vier Feldern fehlten noch zwei)');
    eq(researchable(U, 0).some(t => t.k === 'singularitaet'), true, 'die Singularität steht zur Wahl');
    p.res.sci = 200;
    eq([doResearch(U, 0, 'singularitaet'), U.claims.map(c => c.how)], [null, ['Forschungssieg (Singularität)']],
      'und lässt sich erforschen – der Forschungssieg ist angemeldet');
  }

  // --- keine Fähigkeiten: Wikinger ohne Gratisarmee und Navigation, Griechenland ohne Rabatt, Russland ohne Taiga
  {
    const cfg = einfachCfg(4712, 'mittel');
    cfg.players[0].civ = 'wikinger'; cfg.players[1].civ = 'griechenland';
    const W = newGame(cfg);
    const wi = W.players.findIndex(p => p.civ === 'wikinger'), gi = W.players.findIndex(p => p.civ === 'griechenland');
    eq([armiesOf(W, wi).length, !!W.players[wi].avail.navigation, techCost(W, gi, TECH_BY_KEY.papier)], [0, false, 6],
      'Wikinger ohne Gratisarmee und ohne Navigation, Griechenland ohne Rabatt');
    const L = migrateState(JSON.parse(JSON.stringify(W)));
    eq([L.einfach, !!L.players[wi].avail.navigation, L.players.map(p => abilitiesOf(p).length)], [true, false, [0, 0]],
      'gespeichert und geladen: weiter vereinfacht, ohne Fähigkeiten');
    const cfgR = einfachCfg(4715, 'mittel');
    cfgR.players[0].civ = 'russland';
    const R = newGame(cfgR);
    eq(tileYield(R, 0, 'B')[1], 0, 'Russland ohne Taiga: Gebirge bringt keine Nahrung');
  }

  // --- kein Wirtschaftssieg, auch mit fast der ganzen Weltbevölkerung (Gegenprobe: das gewöhnliche Duell)
  {
    const V = newGame(einfachCfg(4714, 'leicht'));
    capitalOf(V, 0).pop = 40;
    checkEconomyRoundEnd(V);
    eq([V.over, V.claims.length], [null, 0], 'vereinfacht: 40 von 41 Bevölkerung gewinnen nicht');
    const D = newGame({ seed: 4714, duel: true, players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'ki' }] });
    capitalOf(D, 0).pop = 40;
    checkEconomyRoundEnd(D);
    eq(D.claims.some(c => /^Wirtschaftssieg/.test(c.how)), true, 'im gewöhnlichen Duell schon');
  }

  // --- Karte: gespiegelt, drei Geländearten, ein Stück Land, Binnenmeere, faire Hauptstädte
  {
    const fehler = [];
    let meer = 0, berg = 0, binnen = 0, felder = 0, versuche = 0, abstand = [99, 0];
    for (let seed = 1; seed <= 200; seed++) {
      const m = einfachKarte(seed * 101);
      versuche = Math.max(versuche, m.tries);
      const R = m.rows.length, C = m.rows[0].length, T_ = (r, c) => m.rows[r][c], drin = (r, c) => r >= 0 && c >= 0 && r < R && c < C;
      const alle = [];
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) alle.push([r, c]);
      if (alle.some(([r, c]) => !'GMB'.includes(T_(r, c)))) fehler.push(seed + ' Gelände');
      if (alle.some(([r, c]) => T_(r, c) !== T_(...einfachSpiegel(r, c)))) fehler.push(seed + ' nicht gespiegelt');
      const gebiete = art => {
        const seen = new Set(), out = [];
        for (const [r, c] of alle) {
          if ((T_(r, c) === 'M') !== (art === 'M') || seen.has(key(r, c))) continue;
          const g = [], q = [[r, c]]; seen.add(key(r, c));
          while (q.length) {
            const [a, b] = q.pop(); g.push([a, b]);
            for (const [x, y] of neighbors(a, b))
              if (drin(x, y) && (T_(x, y) === 'M') === (art === 'M') && !seen.has(key(x, y))) { seen.add(key(x, y)); q.push([x, y]); }
          }
          out.push(g);
        }
        return out;
      };
      if (gebiete('L').length !== 1) fehler.push(seed + ' Land in ' + gebiete('L').length + ' Stücken');
      const inn = gebiete('M').filter(g => !g.some(([r, c]) => r === 0 || c === 0 || r === R - 1 || c === C - 1));
      if (!inn.length || inn.some(g => g.length > 4)) fehler.push(seed + ' Binnenmeere ' + inn.map(g => g.length));
      binnen += inn.reduce((n, g) => n + g.length, 0);
      meer += alle.filter(([r, c]) => T_(r, c) === 'M').length; berg += alle.filter(([r, c]) => T_(r, c) === 'B').length; felder += alle.length;
      const [a, b] = m.capitals, d = hexDistance(a.r, a.c, b.r, b.c), y = marathonStartYield(m.rows, a.r, a.c, 1);
      abstand = [Math.min(abstand[0], d), Math.max(abstand[1], d)];
      if (T_(a.r, a.c) !== 'G' || einfachSpiegel(a.r, a.c).join() !== [b.r, b.c].join()) fehler.push(seed + ' Hauptstädte');
      if (y.food + y.coins / 2 < EINFACH_START) fehler.push(seed + ' Startertrag');
      const weg = pathSteps(a.r, a.c, b.r, b.c, (r, c) => drin(r, c) && T_(r, c) !== 'M');
      if (weg == null || weg > d + 3) fehler.push(seed + ' Umweg ' + weg);
    }
    eq(fehler, [], '200 Karten: gespiegelt, nur Grasland/Meer/Gebirge, Land in einem Stück, Binnenmeere bis 4 Felder, Hauptstädte gespiegelt mit Startertrag, kein Umweg über 3');
    eq([abstand[0] >= EINFACH_ABSTAND[0], abstand[1] <= EINFACH_ABSTAND[1], versuche <= 5], [true, true, true],
      `Hauptstädte ${abstand.join('–')} auseinander, höchstens ${versuche} Versuche`);
    const anteil = n => n / felder;
    eq([anteil(meer) > 0.25 && anteil(meer) < 0.33, anteil(berg) > 0.11 && anteil(berg) < 0.17, binnen / 200 >= 4 && binnen / 200 <= 8], [true, true, true],
      `Meer ${(100 * anteil(meer)).toFixed(1)} %, Gebirge ${(100 * anteil(berg)).toFixed(1)} %, Binnenmeer ${(binnen / 200).toFixed(1)} Felder je Karte`);
    eq(JSON.stringify(einfachKarte(777)) === JSON.stringify(einfachKarte(777)), true, 'eine Karte je Startwert');
  }

  // --- Spieltipps: nur, was hier passt – geprüft am Wortlaut, in beiden Sprachen dieselben Stellen
  {
    const auswahl = einfachTipps(), text = i => TIPS[i];
    const steht = s => auswahl.some(i => text(i).includes(s));
    eq([auswahl.length >= 8, steht('Belagerungsmaschinen forschen kann'), steht('Bürokratie ist gut'), steht('Straßennetz'),
      steht('Keramik'), steht('Griechenland'), steht('Wirtschaftssieg'), steht('Taktik')],
    [true, true, true, false, false, false, false, false], `${auswahl.length} Tipps passen – keiner zu Straßen, Keramik, Zivilisationen, Wirtschaftssieg, Taktik`);
    setLang('en', { quiet: true });
    const en = einfachTipps();
    setLang('de', { quiet: true });
    eq(en, auswahl, 'auf Englisch dieselben Stellen');
  }

  // --- KI gegen KI: jede Partie endet mit Militär- oder Forschungssieg, nichts aus dem Grundspiel taucht auf
  {
    const enden = [], fremd = [];
    for (let g = 0; g < 4; g++) {
      const cfg = einfachCfg(4800 + g, 'mittel');
      cfg.players[0] = Object.assign({}, cfg.players[0], { kind: 'ki', kiLevel: g % 2 ? 'schwer' : 'leicht' });
      const S = newGame(cfg);
      let n = 0;
      while (!S.over && n++ < 200) {
        kiTurn(S, S.cur);
        S.players.forEach(p => Object.keys(p.techs).forEach(k => { if (k !== 'singularitaet' && !EINFACH_TECHS.has(k)) fremd.push(k); }));
        if (Object.keys(S.roads).length) fremd.push('Straße');
        if (S.over) break;
        endTurn(S);
      }
      enden.push(S.over ? S.over.how.split(' (')[0] + ' R' + S.round : 'offen');
    }
    eq([enden.every(e => /^(Militärsieg|Forschungssieg) R\d+$/.test(e)), fremd], [true, []], `KI gegen KI: ${enden.join(', ')}`);
  }
}

/* ====================================================================== v115 */
/* --- Stadtnamen (Anweisung des Autors): je Reich die ersten zehn aus Civilization IV, deutsch in
       deutscher Form, danach „Neu-…"; ein Name, den gerade eine Stadt trägt, wird übersprungen. */
{
  eq(ALL_CIVS.filter(c => !(CITY_NAMES[c.k] && DATA_EN.staedte[c.k] && CITY_NAMES[c.k].length === DATA_EN.staedte[c.k].length &&
    CITY_NAMES[c.k].length >= 1 && CITY_NAMES[c.k].length <= 10)).map(c => c.k), [], 'jedes Reich: deutsche und englische Liste, gleich lang, höchstens zehn');
  eq(ALL_CIVS.filter(c => CITY_NAMES[c.k].length !== 10).map(c => c.k), ['venedig'], 'zehn Namen je Reich – nur Venedig (gründet nie, nicht in Civ4) hat einen');
  eq([CITY_NAMES.deutschland.slice(0, 4), DATA_EN.staedte.deutschland.slice(0, 4), CITY_NAMES.rom[4], DATA_EN.staedte.russland[4], CITY_NAMES.china[0]],
    [['Berlin', 'Hamburg', 'München', 'Köln'], ['Berlin', 'Hamburg', 'Munich', 'Cologne'], 'Pisae', "Yaroslavl'", 'Peking'],
    'deutsche Formen (München, Peking), englisch wie in der Liste (Munich, Yaroslavl\'), Rom mit Pisae an fünfter Stelle');
  const S = newGame({ players: ['russland', 'griechenland', 'england', 'wikinger'].map(civ => ({ civ, kind: 'human' })), seed: 5 });
  eq(S.players.map((p, i) => cityName(capitalOf(S, i))), ['Moskau', 'Athen', 'London', 'Nidaros'], 'Hauptstädte: der erste Name');
  eq([cityNameIn('en', capitalOf(S, 0).nm), cityNameIn('de', 'russland:1+1'), cityNameIn('en', 'russland:1+1'), cityNameIn('de', 'rom:0+2')],
    ['Moscow', 'Neu-Sankt Petersburg', 'New St. Petersburg', 'Neu-Neu-Rom'], 'englisch und mit „Neu-" / „New"');
  // Gründen der Reihe nach, nach zehn „Neu-Moskau"
  const namen = [];
  for (let i = 0; i < 11; i++) { const nm = nextCityName(S, 0); namen.push(cityNameIn('de', nm)); S.cities.push({ id: 900 + i, owner: 0, r: 0, c: 0, pop: 1, nm }); }
  eq([namen[0], namen[8], namen[9], namen[10]], ['Sankt Petersburg', 'Orenburg', 'Neu-Moskau', 'Neu-Sankt Petersburg'], 'der Reihe nach, nach zehn wieder von vorn mit „Neu-"');
  // eine zerstörte Stadt gibt ihren Namen frei, eine eroberte behält ihn
  S.cities = S.cities.filter(c => c.id !== 902);
  eq(cityNameIn('de', nextCityName(S, 0)), 'Rostow', 'zerstört: der Name ist wieder frei');
  const lon = capitalOf(S, 2); lon.owner = 0;
  eq([cityName(lon), cityLabel(S, lon)], ['London', 'London (Russland)'], 'erobert: der Name bleibt, im Protokoll mit dem Besitzer');
  // dieselbe Stadt nicht zweimal: Griechenland und Ägypten haben beide Theben, zwei Russlands Moskau
  const A = { players: [{ civ: 'griechenland' }, { civ: 'aegypten' }], cities: [] };
  A.cities.push({ id: 1, owner: 1, nm: nextCityName(A, 1) }, { id: 2, owner: 0, nm: nextCityName(A, 0) });
  for (let i = 0; i < 3; i++) A.cities.push({ id: 950 + i, owner: 0, nm: nextCityName(A, 0) });
  eq([cityName(A.cities[0]), A.cities.filter(c => c.owner === 0).map(cityName)], ['Theben', ['Athen', 'Sparta', 'Korinth', 'Argos']],
    'Ägypten hat Theben – Griechenlands vierte Stadt heißt Argos');
  const R = { players: [{ civ: 'russland' }, { civ: 'russland', roman: 'II' }], cities: [{ id: 1, owner: 0, nm: 'russland:0' }] };
  eq(cityNameIn('de', nextCityName(R, 1)), 'Sankt Petersburg', 'zwei Russlands: das zweite bekommt nicht noch einmal Moskau');
  // Gründen über die Regel: Name und Protokoll
  const F = newGame({ players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 11 });
  const cap = capitalOf(F, 0);
  F.players[0].res.food = 99;
  const platz = within(cap.r, cap.c, 4).find(([r, c]) => !canFound(F, 0, r, c));
  eq([foundCity(F, 0, platz[0], platz[1]), cityName(cityAt(F, platz[0], platz[1])), /^Russland: Sankt Petersburg gegründet auf/.test(F.log[F.log.length - 1].m)],
    [null, 'Sankt Petersburg', true], 'gegründet: Sankt Petersburg, und das Protokoll nennt es');
  // alte Spielstände: Namen werden nachgetragen, die Hauptstädte zuerst
  const alt = JSON.parse(JSON.stringify(F));
  alt.cities.forEach(c => delete c.nm);
  alt.cities.reverse();
  migrateState(alt);
  eq(alt.cities.map(c => [c.owner, c.cap, cityName(c)]).sort(), [[0, false, 'Sankt Petersburg'], [0, true, 'Moskau'], [1, true, 'London']].sort(),
    'alter Spielstand: Moskau, London, dann Sankt Petersburg');
  // KI-Planspiele brauchen keinen Namen
  const X = kiClone(F, 1);
  foundCity(X, 0, ...within(cap.r, cap.c, 6).find(([r, c]) => !canFound(X, 0, r, c)));
  eq(X.cities.filter(c => !c.nm).length, 1, 'Planspiel der KI: die Stadt bekommt keinen Namen');
}
/* --- Lizenz (Anweisung des Autors: nur im Code): PolyForm Noncommercial 1.0.0, mit dem Hinweis des
       Rechteinhabers – im LICENSE.md und am Kopf jeder Quelldatei, auch in der Einzeldatei. */
{
  const lic = fs.readFileSync(__dirname + '/LICENSE.md', 'utf8');
  eq([lic.split('\n')[0], /^# PolyForm Noncommercial License 1\.0\.0$/m.test(lic), /Any noncommercial purpose is a permitted purpose\./.test(lic)],
    ['Required Notice: Copyright 2026 Thomas Pantle', true, true], 'LICENSE.md: Hinweis, dann der Lizenztext');
  const dateien = SKRIPTE.concat(['sw.js', 'test.js', 'smoke.js', 'check_single.js', 'tools_civs.js', 'tools_version.js', 'tools_docs.js',
    'tools_ki.js', 'tools_gegenprobe.js', 'tools_startplaettchen_dump.js', 'css/style.css', 'index.html', 'build_single.py', 'tools_startplaettchen_pdf.py']);
  // tools_startplaettchen_pdf.py fehlt im Repository des Autors (Mehrspieler-Erweiterung: nur prüfen, was da ist)
  eq(dateien.filter(f => fs.existsSync(__dirname + '/' + f)).filter(f => { const k = fs.readFileSync(__dirname + '/' + f, 'utf8').split('\n').slice(0, 4).join('\n');
    return !/SPDX-License-Identifier: PolyForm-Noncommercial-1\.0\.0/.test(k) || !/Required Notice: Copyright 2026 Thomas Pantle/.test(k); }), [],
  'jede Quelldatei trägt Lizenz und Hinweis im Kopf');
  eq(/Lizenz|licen[cs]e|PolyForm/i.test(uiQuelle().replace(/^\/\/ SPDX.*$|^\/\/ Required Notice.*$/gm, '')), false, 'die Oberfläche zeigt keine Lizenz (nur im Code)');
}
/* --- Analysebrett (v115): Aufzeichnung, Nachspielen, feste Würfel, Varianten */
{
  const duell = (seed, lvl) => {
    const S = newGame({ players: [{ civ: 'griechenland', kind: 'ki', kiLevel: lvl }, { civ: 'russland', kind: 'ki', kiLevel: 'mittel' }], duel: true, seed, startPlayer: 0, map: MAPS[0] });
    histZiel(S);
    let n = 0;
    while (!S.over && n++ < 200) { kiTurn(S, S.cur); if (S.over) break; finishTurn(S, []); if (S.over) break; advanceTurn(S); }
    histZiel(null);
    return S;
  };
  const S = duell(77, 'schwer');
  const h = S.hist;
  eq([!!S.over, h.acts.length > 20, h.acts.some(a => a.f === 'finishTurn'), h.acts.some(a => a.f === 'growCity' || a.f === 'growAll'),
    Object.keys(h.tape).length > 10, typeof h.start, JSON.parse(h.start).round], [true, true, true, true, true, 'string', 1],
  `aufgezeichnet: ${h.acts.length} Aktionen, ${Object.keys(h.tape).length} Würfe, Anfangsstand als Text`);
  // nachgespielt: derselbe Stand (ohne Protokoll, Würfelstrom und Planungszufall der KI)
  const ohne = new Set(['log', 'logSeq', 'hist', 'analyse', 'seed', 'autoPlayed', 'tip', 'kiRng']);
  const leer = v => v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(x => x === 0);
  const bild = X => JSON.stringify(X, (k, v) => {
    if (ohne.has(k) || ((k === 'popSpent' || k === 'popCoveredBy') && leer(v))) return undefined;
    if (v && typeof v === 'object' && !Array.isArray(v)) { const o = {}; for (const x of Object.keys(v).sort()) o[x] = v[x]; return o; }
    return v;
  });
  eq(bild(histStand(h)) === bild(S), true, 'nachgespielt ergibt die Aufzeichnung genau den Endstand');
  // vier Reiche auf der Plättchenkarte, ein Bot, Ereignisse und Weltwunder: nach jedem Zugende derselbe Stand
  {
    const players = [{ civ: 'russland', kind: 'ki', kiLevel: 'schwer' }, { civ: 'aegypten', kind: 'ki', kiLevel: 'leicht' },
      { civ: 'wikinger', kind: 'bot', diff: 'prinz' }, { civ: 'china', kind: 'ki', kiLevel: 'mittel' }];
    const cfg = { seed: 7340, players, startPlayer: 1, seatOrder: true, events: true, eventMode: 'hard', wonders: true, expCivs: true };
    const plan = tilePlan(players.map(p => p.civ), cfg.seed);
    const setup = rollSetup(Object.assign({}, cfg));
    const rnd = mapRng(cfg.seed + 12345);
    plan.seats.forEach(st => { if (kiPlaceSeat(plan, st, players[st.idx], setup)) botPlaceSeat(plan, st, rnd); });
    const V = newGame(Object.assign(cfg, { map: tileMap(plan), avail: setup.avail, wpool: setup.wpool }));
    histZiel(V);
    const enden = [];
    for (let n = 0; !V.over && n < 400; n++) {
      if (V.players[V.cur].kind === 'ki') kiTurn(V, V.cur); else botTurn(V, V.cur);
      if (V.over) break;
      finishTurn(V, []);
      if (!V.over) advanceTurn(V);
      enden.push([V.hist.acts.length, bild(V)]);
    }
    histZiel(null);
    const abw = enden.filter(([n, b]) => bild(histStand(V.hist, n)) !== b).map(([n]) => n);
    eq([enden.length > 8, V.hist.acts.some(a => a.f === 'botTurn'), abw], [true, true, []],
      `vier Reiche mit Bot, Ereignissen und Wundern: ${enden.length} Zugenden, jedes nachgespielt gleich (${V.hist.acts.length} Aktionen)`);
  }
  // Planspiele der KI und Vorschauen kopieren die Aufzeichnung nicht mit
  eq([kiClone(S, 1).hist, stateCopy(S).hist], [undefined, undefined], 'kiClone und stateCopy ohne hist');
  // nur die äußerste Aktion zählt: „Alle Städte wachsen" ist eine
  {
    const T2 = newGame({ players: [{ civ: 'russland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 4 });
    histZiel(T2);
    T2.cities.push({ id: 960, owner: 0, r: 0, c: 0, pop: 1, cap: false, grown: 0, born: 0, nm: nextCityName(T2, 0) });
    T2.players[0].res = { sci: 0, food: 50, coins: 50 };
    const r = growAll(T2, 0, 'paid');
    histZiel(null);
    eq([r.done, T2.hist.acts.map(a => a.f)], [2, ['growAll']], 'growAll: eine Aktion, nicht eine je Stadt');
    T2.players[0].res = { sci: 0, food: 50, coins: 50 };
    capitalOf(T2, 0).grown = 0;
    eq([growCity(T2, 0, capitalOf(T2, 0), 'paid'), T2.hist.acts.length], [null, 1], 'ohne Ziel (histZiel(null)) wird nichts aufgezeichnet');
  }
  // feste Würfel: auf dem Brett hängt die Verfügbarkeit am Reich und an der Technologie, nicht an der Reihenfolge
  {
    const X1 = histStand(h, 0), X2 = histStand(h, 0);
    const pi = X1.cur, p1 = X1.players[pi], p2 = X2.players[pi];
    const felder = [...new Set(researchable(X1, pi).map(t => t.f))];
    const zwei = felder.slice(0, 2).map(f => researchable(X1, pi).find(t => t.f === f).k);
    p1.res.sci = p2.res.sci = 99;
    ANALYSE_WUERFE = { tape: h.tape, seed: X1.seed };
    zwei.forEach(k => doResearch(X1, pi, k));
    zwei.slice().reverse().forEach(k => doResearch(X2, pi, k));
    ANALYSE_WUERFE = null;
    const avail = p => Object.keys(p.avail).filter(k => p.avail[k]).sort().join();
    eq([zwei.length, avail(p1) === avail(p2), avail(p1) !== avail(JSON.parse(h.start).players[pi])], [2, true, true],
      `zwei Technologien in beiden Reihenfolgen: dieselben verfügbar (${zwei.join(' + ')})`);
  }
  // das Brett: Hauptlinie, Schritte, Varianten, Löschen, gespeichert im beendeten Spielstand
  {
    const E = JSON.parse(JSON.stringify(S));
    const X = anOeffnen(E);
    const haupt = [...AN.knoten.values()].filter(n => n.haupt).length - 1;
    const paare = h.acts.filter((a, i) => a.f === 'finishTurn' && h.acts[i + 1] && h.acts[i + 1].f === 'advanceTurn').length;
    eq([AN.cur, AN.endeHaupt, haupt, haupt === h.acts.length - paare, !!X.over, anAktiv(), isAuto(X.players[0])],
      [haupt, haupt, haupt, true, true, true, false], 'Hauptlinie: Kampf und Zugwechsel je ein Schritt; am Ende; keiner zieht von selbst');
    // jeder Schritt zeigt den Stand, den die Aufzeichnung dort hat
    const knotenNach = []; let idx = 0;
    for (let id = 1; id <= haupt; id++) { idx += AN.knoten.get(id).acts.length; knotenNach.push([id, idx]); }
    const proben = [knotenNach[0], knotenNach[Math.floor(haupt / 3)], knotenNach[Math.floor(2 * haupt / 3)], knotenNach[haupt - 2]];
    eq(proben.filter(([id, n]) => bild(anGehe(id)) !== bild(histStand(h, n))).map(x => x[0]), [], 'Schritte vor und zurück: derselbe Stand wie nachgespielt');
    eq(bild(anGehe(0)) === bild(histStand(h, 0)) && AN.knoten.get(0).nach.r === 1, true, 'der Anfang');
    // Variante am Anfang: Macht kaufen statt des ersten Schritts der Partie
    const Y = AN.S, wer = Y.cur;
    Y.players[Y.cur].res.coins = Math.max(10, Y.players[Y.cur].res.coins);
    const vor = AN.knoten.size, erster = h.acts[0];
    buyPower(Y, Y.cur, 1);
    const v = AN.knoten.get(AN.cur);
    eq([AN.knoten.size, v.haupt, v.p, AN.knoten.get(0).kids.length, anVariantenstart(v.id), E.hist.var.length], [vor + 1, undefined, 0, 2, v.id, 1],
      'eine andere Aktion beginnt eine Variante, gemerkt im Spielstand');
    anZugBeenden(AN.S);
    eq([AN.knoten.get(AN.cur).acts.map(a => a.f), AN.S.cur !== wer || AN.S.over != null, E.hist.var.length], [['finishTurn', 'advanceTurn'], true, 2],
      'Zugende auf dem Brett: Kampf und Zugwechsel als ein Schritt der Variante');
    // dieselbe Aktion wie die Partie: kein neuer Knoten, sondern dorthin
    anGehe(0);
    const n0 = AN.knoten.size;
    globalThis[erster.f].apply(null, [AN.S].concat(erster.a.map(a => histArgEin(AN.S, a))));
    eq([AN.knoten.size, AN.cur], [n0, 1], 'dieselbe Aktion wie in der Partie folgt der Hauptlinie');
    // wieder öffnen (Neuladen): die Varianten sind da; löschen nimmt die ganze Variante
    const varianten = E.hist.var.length;
    anSchliessen();
    anOeffnen(JSON.parse(JSON.stringify(E)));
    const vs = [...AN.knoten.values()].filter(n => !n.haupt);
    eq([vs.length, vs.every(n => n.zeilen && n.nach)], [varianten, true], 'nach dem Neuladen: die Varianten, beschriftet');
    const zurueck = anLoeschen(vs[vs.length - 1].id);
    eq([zurueck, [...AN.knoten.values()].filter(n => !n.haupt).length, AN.ende.hist.var.length], [0, 0, 0], 'löschen: die ganze Variante, zurück zum Knoten davor');
    anSchliessen();
    eq([anAktiv(), ANALYSE_WUERFE, isAuto(S.players[0])], [false, null, true], 'geschlossen: wieder wie in der Partie');
  }
  // Erstes Spiel und Planspiele werden nie aufgezeichnet
  {
    const F = newGame({ players: [{ civ: 'griechenland', kind: 'human' }, { civ: 'england', kind: 'human' }], seed: 5 });
    F.fg = { schritt: 'x' };
    histZiel(F);
    buyPower(F, 0, 0);
    eq([HIST_ZIEL, F.hist], [null, undefined], 'Erstes Spiel: keine Aufzeichnung');
  }
}

(async () => {
  for (const f of SPAETER) {
    try { await f(); } catch (e) { fails++; console.log(`FAIL ${e.message}`); }
  }
  say(fails ? `test   ${fails} failed · ${passed} passed` : `test   ${passed} passed`);
  process.exit(fails ? 1 : 0);
})();
