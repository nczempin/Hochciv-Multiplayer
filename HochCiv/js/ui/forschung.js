// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* js/ui/forschung.js – Forschung sichtbar (v116, Anweisung des Autors): „kleine Animationen, wenn eine
   Technologie erforscht wird. Nichts Aufwendiges, ein Popup von 1–2 s in der Bildschirmmitte, das sich
   von selbst schließt." Vorab entschieden: für jede Forschung – Menschen wie KI und Bots (dort in der
   Szene ihres Zugs, die so lange wartet) –, im Takt der Einstellung „Animationen" (Langsam 2 s, Schnell
   1,2 s, Keine: kein Popup) und als Text nur der Name der Technologie, dazu die Zahlen, die die
   Animation selbst braucht.
   Ertragstechnologien (YIELD_TECHS) zeigen zufällig eine von zwei Fassungen:
   · Balken – die drei Erträge des nächsten Zugs (incomeBreakdown) als Balken; was die Technologie
     bringt, wächst dazu, die Zahl zählt mit.
   · Feld – ein Feld der Geländeart (bei 'pop' eine Stadtscheibe mit 1 Bevölkerung) mit seinen Chips wie
     im Gründungsmodus; der neue Ertrag springt hinein, darunter, was das ganze Reich gewinnt.
   Bringt sie dem Reich gerade nichts (kein Feld dieser Art), immer das Feld – die Balken stünden still.
   Alle übrigen Technologien (FORSCH_ANIM, unten): vom Autor in einer Vorschau gesehen und so genommen,
   mit drei Änderungen – Gentechnik zeigt auch die Nahrung, die sie bringt; die Verteidigung eine
   gewöhnliche Stadt samt Zuwachs; die Wissenschaftliche Methode alle fünf Rabatte (vorher je ein
   Beispiel, deren Rechnung sich nicht nachprüfen ließ).
   Ein Tipp schließt das Popup (während eines Nachspiels überspringt er wie auf der Karte den Rest des
   Zugs); solange es steht, erreicht kein Tipp das Spiel – nichts wird versehentlich gekauft. Nicht auf
   dem Analysebrett. Wer reduzierte Bewegung eingestellt hat, sieht gleich das Ende. */
const FORSCH_MS = { langsam: 2000, schnell: 1200 };
// Tests: 'balken' oder 'feld' erzwingen (sonst zufällig)
let FORSCH_ART = null;
const forschDauer = () => FORSCH_MS[prefs.anim] || FORSCH_MS.langsam;
function forschAn() { return animAn() && !(typeof anAktiv === 'function' && anAktiv()); }
/* Animationen der übrigen Technologien: Schlüssel → (Bühne, ctx), ctx wie in forschZeigen. Gefüllt am
   Ende dieser Datei – jede Technologie hat eine (ein Test hält das fest). */
const FORSCH_ANIM = {};
// Welche Technologie ein Popup bekommt
const forschHat = k => !!YIELD_TECHS[k] || !!FORSCH_ANIM[k];

/* Eine Aktion eines Menschen, die eine Technologie bringen kann (Forschen, Freie Forschung, Rückschau,
   kostenlose Technologie, Kopieren): davor den Stand merken, danach zeigen, was neu ist. */
function mitForschung(pi, fn) {
  const vor = forschAn() ? animSnap(S) : null;
  const e = fn();
  if (!e && vor && S && !S.over) {
    const k = animNeueTechs(vor, S, pi).find(forschHat);
    if (k) forschZeigen(pi, k, Object.assign({}, S, vor), S);
  }
  return e;
}
/* Szene eines KI- oder Bot-Zugs (js/ui/turns.js): zeigt das Popup und gibt zurück, wie lange die
   Szene stehen muss (0: kein Popup). */
function forschSzene(s) {
  if (!forschAn() || !s.techs) return 0;
  const k = s.techs.find(forschHat);
  if (!k) return 0;
  return forschZeigen(s.pi, k, Object.assign({}, S, s.vor), Object.assign({}, S, s.nach));
}

let forschLauf = null;
// Das Popup: Name mit dem Punkt in der Farbe des Reichs, darunter die Bühne. A und B: Stand davor und danach.
function forschZeigen(pi, k, A, B) {
  forschSchliessen(true);
  const dauer = forschDauer(), still = forschStill();
  const box = $('fpop'), t = k === 'singularitaet' ? SINGULARITY : TECH_BY_KEY[k], civ = civOf(B.players[pi]);
  const a = incomeBreakdown(A, pi).total, b = incomeBreakdown(B, pi).total;
  const gewinn = [0, 1, 2].map(i => b[i] - a[i]);
  const art = !YIELD_TECHS[k] ? 'eigen'
    : FORSCH_ART || (gewinn.every(d => !d) ? 'feld' : Math.random() < 0.5 ? 'balken' : 'feld');
  // Takt: der Wechsel beginnt nach einem Fünftel, wächst gut ein Drittel lang, danach die Summe
  const warte = Math.round(dauer * 0.2), wachsen = Math.round(dauer * 0.35), danach = Math.round(dauer * 0.55);
  box.style.setProperty('--warte', warte + 'ms');
  box.style.setProperty('--wachsen', wachsen + 'ms');
  box.style.setProperty('--danach', danach + 'ms');
  box.querySelector('.fpop-name').innerHTML = `<i style="background:${civ.color}"></i>${esc(t.n)}`;
  const buehne = box.querySelector('.fpop-buehne');
  const lauf = { timer: [], raf: 0, seit: Date.now(), art, k };
  forschLauf = lauf;
  // Was jede Animation bekommt: Reich, Technologie, beide Stände, Einkommen davor und danach, der Takt
  const ctx = { pi, k, A, B, a, b, gewinn, civ, dauer, warte, wachsen, danach, still, lauf };
  if (art === 'balken') forschBalken(buehne, ctx);
  else if (art === 'feld') forschFeld(buehne, ctx);
  else FORSCH_ANIM[k](buehne, ctx);
  box.dataset.art = art;
  box.dataset.forschung = k;            // nicht data-tech: das sind die Kacheln des Bogens
  box.classList.remove('zu', 'los');
  box.classList.toggle('still', still);
  box.hidden = false;
  void box.offsetWidth;                   // Startwerte stehen, erst dann beginnen die Übergänge
  box.classList.add('los');
  lauf.timer.push(setTimeout(() => box.classList.add('zu'), Math.max(0, dauer - 180)));
  lauf.timer.push(setTimeout(() => forschSchliessen(true), dauer));
  return dauer;
}
function forschSchliessen(sofort) {
  const lauf = forschLauf, box = typeof document !== 'undefined' && $('fpop');
  if (lauf) { lauf.aus = true; lauf.timer.forEach(clearTimeout); cancelAnimationFrame(lauf.raf); forschLauf = null; }
  if (!box || box.hidden) return;
  if (sofort) { box.hidden = true; box.classList.remove('los', 'zu'); return; }
  box.classList.add('zu');
  setTimeout(() => { if (!forschLauf) { box.hidden = true; box.classList.remove('los', 'zu'); } }, 180);
}
const forschStill = () => typeof window !== 'undefined' && !!window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Zahl mit echtem Minus
const forschZahl = n => (n < 0 ? '−' : '') + Math.abs(n);

/* Balken: die drei Erträge des nächsten Zugs. Maßstab ist der größte Wert davor und danach (mindestens
   1); was nicht wächst, steht etwas blasser. Negative Nahrung: leerer Balken, rote Zahl. */
function forschBalken(buehne, { a, b, lauf, warte, wachsen, still }) {
  const max = Math.max(1, ...a, ...b) * 1.08;
  const breite = n => (Math.max(0, n) / max * 100).toFixed(1) + '%';
  buehne.innerHTML = '<div class="fb">' + [0, 1, 2].map(i => {
    const d = b[i] - a[i];
    return `<div class="fb-z${d ? ' neu' : ''}" data-y="${i}" style="--f:${YIELD_CHIP[i]}">` +
      `<span class="fb-i">${Y_ICON[i]}</span><span class="fb-s"><i style="width:${breite(still ? b[i] : a[i])}"></i></span>` +
      `<b class="fb-n${(still ? b[i] : a[i]) < 0 ? ' minus' : ''}">${forschZahl(still ? b[i] : a[i])}</b>` +
      `<em class="fb-d${d < 0 ? ' minus' : ''}">${d ? (d > 0 ? '+' : '−') + Math.abs(d) : ''}</em></div>`;
  }).join('') + '</div>';
  if (still) return;
  const zeilen = [...buehne.querySelectorAll('.fb-z')];
  requestAnimationFrame(() => zeilen.forEach((z, i) => { z.querySelector('.fb-s i').style.width = breite(b[i]); }));
  // Die Zahlen zählen im selben Takt mit
  const start = Date.now() + warte;
  const schritt = () => {
    const f = Math.min(1, Math.max(0, (Date.now() - start) / wachsen));
    const e = 1 - Math.pow(1 - f, 3);
    zeilen.forEach((z, i) => {
      if (a[i] === b[i]) return;
      const n = Math.round(a[i] + (b[i] - a[i]) * e), el = z.querySelector('.fb-n');
      el.textContent = forschZahl(n);
      el.classList.toggle('minus', n < 0);
    });
    if (f < 1) lauf.raf = requestAnimationFrame(schritt);
  };
  lauf.raf = requestAnimationFrame(schritt);
}

/* Feld: ein Feld der Geländeart, die die Technologie verbessert, in den Farben der Karte und mit
   ihren Chips (Wissenschaft blau, Nahrung grün, Münzen gold; Nullen weggelassen). Bei 'pop' statt des
   Geländes eine Stadtscheibe in der Farbe des Reichs mit 1 – die Chips sind dann der Ertrag je
   Bevölkerung. Gerechnet wie das Spiel (tileYield, cityPopYield): mit Fähigkeiten und Wundern. Die
   Chips stehen gleich dort, wo sie danach stehen – ein neuer springt in seine Lücke. Darunter, was
   das ganze Reich gewinnt, sofern es etwas gewinnt. */
function forschFeld(buehne, { A, B, pi, k, gewinn, lauf, warte, still }) {
  const on = YIELD_TECHS[k].on, pop = on === 'pop';
  const ya = pop ? cityPopYield(A, pi) : tileYield(A, pi, on);
  const yb = pop ? cityPopYield(B, pi) : tileYield(B, pi, on);
  const civ = civOf(B.players[pi]);
  const svg = svgEl('svg', { viewBox: '-34 -36 68 72', class: 'ff-feld', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('polygon', {
    points: hexPath(HEX), fill: pop ? TERRAIN.G.color : TERRAIN[on].color, stroke: '#8a8258', 'stroke-width': 1,
  }));
  if (pop) {
    svg.appendChild(svgEl('circle', { cx: 0, cy: -7, r: 11, fill: cityFill(civ.color), stroke: civ.color, 'stroke-width': 2 }));
    const n = svgEl('text', { x: 0, y: -1.8, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: civ.color });
    n.textContent = '1'; svg.appendChild(n);
  } else {
    terrainGlyph(svg, on, 0, -7);
    if (on === 'F') svg.appendChild(svgEl('path', {
      d: 'M-24,-2 q10,-9 20,-3 t22,-4', fill: 'none', stroke: '#5f93b5', 'stroke-width': 3, 'stroke-linecap': 'round',
    }));
  }
  const liste = [0, 1, 2].filter(i => yb[i] > 0 || ya[i] > 0);
  liste.forEach((i, j) => {
    const x = (j - (liste.length - 1) / 2) * 16, neu = ya[i] !== yb[i];
    const g = svgEl('g', { class: 'ff-chip' + (neu ? ' neu' : '') + (ya[i] > 0 ? '' : ' auf'), transform: `translate(${x},14.5)`, 'data-y': i });
    const innen = svgEl('g', { class: 'ff-in' });
    innen.appendChild(svgEl('circle', { r: 7.4, fill: YIELD_CHIP[i], stroke: '#fbf7ec', 'stroke-width': 1.3 }));
    const zahl = svgEl('text', { y: 3.7, 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: '#fff' });
    zahl.textContent = still || ya[i] <= 0 ? yb[i] : ya[i];
    innen.appendChild(zahl);
    g.appendChild(innen);
    svg.appendChild(g);
    if (neu && !still && ya[i] > 0) lauf.timer.push(setTimeout(() => { zahl.textContent = yb[i]; }, warte));
  });
  const plus = gewinn.map((d, i) => d ? `<span style="color:${d > 0 ? YIELD_CHIP[i] : 'var(--red)'}">${d > 0 ? '+' : '−'}${Math.abs(d)}${Y_ICON[i]}</span>` : '').join('');
  buehne.innerHTML = '<div class="ff"></div>';
  const ff = buehne.firstChild;
  ff.appendChild(svg);
  if (plus) ff.insertAdjacentHTML('beforeend', `<div class="ff-plus">${plus}</div>`);
}
/* ------------------------------------------------------------------ Bühne der übrigen Technologien
   SVG 240 × 104, Maße wie die Karte (HEX 30). Takt aus dem Popup: --warte (der Wechsel beginnt),
   --wachsen (er dauert), --danach (das Ergebnis erscheint). Die Zahlen rechnen die Regeln des Spiels
   am Stand davor (A) und danach (B) – Preise, Verteidigung, Bewegung, Siegschwellen. Bewegt wird in
   CSS (fx-…, css/style.css); was sich bewegt, steckt in einer inneren Gruppe, die Lage trägt die
   äußere (eine CSS-Transformation ersetzte sonst das transform-Attribut). */
const FX_B = 240, FX_H = 104, FX_W3 = Math.sqrt(3);
const FX_MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,monospace';
const FX_GRUEN = '#56713f', FX_ROT = '#9d3b2f', FX_TINTE = '#2a2721', FX_BLASS = '#6f6551';
function fxBuehne(buehne, h = FX_H) {
  const svg = svgEl('svg', { viewBox: `0 0 ${FX_B} ${h}`, width: FX_B, height: h, class: 'fx', 'aria-hidden': 'true' });
  buehne.innerHTML = '';
  buehne.appendChild(svg);
  return svg;
}
function fxG(p, x, y, cls, stil) {
  const aussen = svgEl('g', { transform: `translate(${x},${y})` });
  const innen = svgEl('g', cls ? { class: cls } : {});
  if (stil) innen.setAttribute('style', stil);
  aussen.appendChild(innen);
  p.appendChild(aussen);
  return innen;
}
const fxSpaeter = ms => `animation-delay:calc(var(--warte) + ${Math.round(ms)}ms)`;
function fxText(p, x, y, txt, o = {}) {
  const t = svgEl('text', {
    x, y, 'text-anchor': o.anker || 'middle', 'font-size': o.gr || 16, 'font-weight': 700,
    fill: o.farbe || FX_TINTE, 'font-family': o.serif ? 'Georgia,serif' : FX_MONO,
  });
  if (o.cls) t.setAttribute('class', o.cls);
  t.textContent = txt;
  p.appendChild(t);
  return t;
}
function fxFeld(p, x, y, t, s = 1, o = {}) {
  const g = svgEl('g', { transform: `translate(${x},${y}) scale(${s})` });
  g.appendChild(svgEl('polygon', {
    points: hexPath(HEX), fill: o.fill || (t === 'I' ? TERRAIN.M.color : TERRAIN[t].color),
    stroke: o.rand || '#8a8258', 'stroke-width': o.rand ? 2.6 / s : 1 / s, 'stroke-linejoin': 'round',
  }));
  if (!o.ohne) terrainGlyph(g, t, 0, 0);
  p.appendChild(g);
  return g;
}
// Stadtscheibe wie auf der Karte
function fxStadt(p, x, y, civ, pop, cap, s = 1) {
  const g = svgEl('g', { transform: `translate(${x},${y}) scale(${s})` });
  g.appendChild(svgEl('circle', { r: 15, fill: cityFill(civ.color), stroke: cap ? FX_TINTE : civ.color, 'stroke-width': cap ? 3.5 : 2.4 }));
  const n = String(pop);
  const t = svgEl('text', { y: n.length > 1 ? 6 : 7, 'text-anchor': 'middle', 'font-size': n.length > 1 ? 17 : 20, 'font-weight': 700, fill: civ.color });
  t.textContent = n;
  g.appendChild(t);
  p.appendChild(g);
  return { g, zahl: t };
}
// Armee wie auf der Karte: das Zeichen des Reichs mit hellem Umriss
function fxArmee(p, x, y, civ, gr = 25) {
  const g = svgEl('g', { transform: `translate(${x},${y})` });
  for (const halo of [true, false]) {
    const t = svgEl('text', {
      y: gr * 0.32, 'text-anchor': 'middle', 'font-size': gr, fill: halo ? 'none' : civ.color,
      stroke: halo ? '#f7f1e0' : 'none', 'stroke-width': halo ? gr / 5 : 0, 'stroke-linejoin': 'round',
    });
    t.textContent = SYM[civ.sym];
    g.appendChild(t);
  }
  p.appendChild(g);
  return g;
}
// Ertragschip wie im Gründungsmodus
function fxChip(p, x, y, i, txt, r = 9) {
  const g = svgEl('g', { transform: `translate(${x},${y})` });
  g.appendChild(svgEl('circle', { r, fill: YIELD_CHIP[i], stroke: '#fbf7ec', 'stroke-width': 1.4 }));
  const t = svgEl('text', { y: r * 0.38, 'text-anchor': 'middle', 'font-size': r * (String(txt).length > 2 ? 0.95 : 1.15), 'font-weight': 700, fill: '#fff' });
  t.textContent = txt;
  g.appendChild(t);
  p.appendChild(g);
  return g;
}
// Weltwunder: die Raute wie unter einer Stadt
function fxWunder(p, x, y, s = 2) {
  const g = svgEl('g', { transform: `translate(${x},${y}) scale(${s})` });
  g.appendChild(svgEl('rect', { x: -6, y: -6, width: 12, height: 12, rx: 2, transform: 'rotate(45)', fill: '#f7f1e0', stroke: '#8a6f2f', 'stroke-width': 1.6 }));
  g.appendChild(svgEl('circle', { r: 2.2, fill: '#8a6f2f' }));
  p.appendChild(g);
  return g;
}
/* Kachel des Technologiebogens, ohne Schrift: Striche, oder `punkte` (Zeitalter 1–4), oder `stern`
   (Singularität); `leer` gestrichelt (ein freier Platz). */
function fxKarte(p, x, y, o = {}) {
  const g = svgEl('g', { transform: `translate(${x},${y})` });
  g.appendChild(svgEl('rect', {
    x: -15, y: -20, width: 30, height: 40, rx: 4, fill: o.fill || '#fbf3e6', stroke: o.rand || FX_ROT,
    'stroke-width': 1.6, 'stroke-dasharray': o.leer ? '3 3' : '',
  }));
  if (o.punkte) for (let i = 0; i < o.punkte; i++) g.appendChild(svgEl('circle', { cx: (i - (o.punkte - 1) / 2) * 6.5, cy: -10, r: 2.2, fill: FX_BLASS }));
  else if (o.stern) fxText(g, 0, 8, '✦', { gr: 22, farbe: '#c79a2b', serif: true });
  else if (!o.leer) for (const yy of [-9, -2, 5]) g.appendChild(svgEl('line', { x1: -9, x2: yy === 5 ? 3 : 9, y1: yy, y2: yy, stroke: '#c9bb98', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  p.appendChild(g);
  return g;
}
// Linie, die sich zieht (pathLength 100 – das Stilblatt kennt die Länge)
function fxStrich(p, x1, y1, x2, y2, o = {}) {
  const l = svgEl('line', { x1, y1, x2, y2, stroke: o.farbe || FX_TINTE, 'stroke-width': o.dick || 2.4, 'stroke-linecap': 'round', pathLength: 100, class: o.cls || 'fx-zieh' });
  p.appendChild(l);
  return l;
}
function fxPfeil(p, x1, x2, y, farbe = FX_BLASS) {
  p.appendChild(svgEl('line', { x1, y1: y, x2: x2 - 6, y2: y, stroke: farbe, 'stroke-width': 2, 'stroke-linecap': 'round' }));
  p.appendChild(svgEl('path', { d: `M${x2 - 8},${y - 5} L${x2},${y} L${x2 - 8},${y + 5}`, fill: 'none', stroke: farbe, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}
// Ein Wert wird zum anderen: der alte bleibt durchgestrichen stehen, der neue kommt daneben
function fxAltNeu(p, x, y, alt, neu, o = {}) {
  const gr = o.gr || 22, abstand = o.abstand || 58;
  if (alt != null && alt !== neu) {
    fxText(p, x - abstand / 2, y, alt, { gr, farbe: FX_BLASS, cls: 'fx-blass' });
    const w = Math.max(16, String(alt).length * gr * 0.58);
    fxStrich(p, x - abstand / 2 - w / 2 - 2, y - gr * 0.33, x - abstand / 2 + w / 2 + 2, y - gr * 0.33, { farbe: FX_ROT, dick: 2.6 });
    fxText(fxG(p, x + abstand / 2, y, 'fx-spaet'), 0, 0, neu, { gr, farbe: o.farbe });
    return;
  }
  fxText(fxG(p, x, y, alt == null ? 'fx-spaet' : ''), 0, 0, neu, { gr, farbe: o.farbe });
}
// Was dazukommt, unter oder neben einer Zahl: grün, rot wenn es weniger wird; nichts bei 0
function fxPlus(p, x, y, d, gr = 15) {
  if (!d) return;
  fxText(fxG(p, x, y, 'fx-spaet'), 0, 0, (d > 0 ? '+' : '−') + Math.abs(d), { gr, farbe: d > 0 ? FX_GRUEN : FX_ROT });
}
// Zahl, die im Takt des Popups zählt
function fxZaehlen(ctx, el, von, nach) {
  el.textContent = forschZahl(ctx.still ? nach : von);
  if (ctx.still || von === nach) return;
  const start = Date.now() + ctx.warte;
  const schritt = () => {
    if (ctx.lauf.aus) return;
    const f = Math.min(1, Math.max(0, (Date.now() - start) / ctx.wachsen)), e = 1 - Math.pow(1 - f, 3);
    el.textContent = forschZahl(Math.round(von + (nach - von) * e));
    if (f < 1) requestAnimationFrame(schritt);
  };
  requestAnimationFrame(schritt);
}
// Felder um eine Mitte (axial, spitze Ecke oben) mit Abstand ≤ n, und wo sie liegen
function fxBlume(n) {
  const out = [];
  for (let q = -n; q <= n; q++) for (let r = -n; r <= n; r++) if (Math.abs(q + r) <= n) out.push([q, r]);
  return out;
}
const fxLage = (q, r, s, cx, cy) => [cx + s * FX_W3 * HEX * (q + r / 2), cy + s * 1.5 * HEX * r];
const fxAbstand = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
// Eine Reihe Felder, mittig: ihre Mittelpunkte zurück
function fxReihe(p, gelaende, s, y) {
  const w = s * FX_W3 * HEX, x0 = FX_B / 2 - (gelaende.length - 1) * w / 2;
  return gelaende.map((t, i) => { const x = x0 + i * w; fxFeld(p, x, y, t, s); return x; });
}
// Ein anderes Reich der Partie (Gegner, Besitzer der Vorlage), sonst die Barbaren
function fxAnderes(S2, pi) {
  const i = S2.players.findIndex((q, j) => j !== pi && !q.dead);
  return i >= 0 ? civOf(S2.players[i]) : BARB_CIV;
}
// Wachstum, Sklaverei: die Hauptstadt, sonst die größte Stadt
function fxStadtVon(S2, pi) {
  const st = citiesOf(S2, pi);
  return st.find(c => c.cap) || st.slice().sort((a, b) => b.pop - a.pop)[0] || null;
}
/* Verteidigung: eine gewöhnliche Stadt (die größte) – dort kommt genau dazu, was der Text sagt: +5,
   die Macht, 3 je Bevölkerung (mit der Großen Mauer je Bevölkerung des ganzen Reichs). Nur wer keine
   hat, sieht die Hauptstadt, dort doppelt (v115). Nachgerechnet auf Rückfrage des Autors. */
function fxStadtFuerVerteidigung(S2, pi) {
  const st = citiesOf(S2, pi);
  return st.filter(c => !c.cap).sort((a, b) => b.pop - a.pop || a.id - b.id)[0] || st.find(c => c.cap) || null;
}
const fxBruch = n => ({ 2: '½', 3: '⅓', 4: '¼', 5: '⅕', 6: '⅙', 8: '⅛' })[n] || '1/' + n;

// Erträge für alles (Wallfahrt, Ökologie, Bürokratie): die Balken der Ertragstechnologien. Bringt es
// noch nichts (Wallfahrt ohne Wunder): das Wunder mit dem, was es je Wunder bringt.
function fxErtraege(buehne, ctx) {
  if (ctx.gewinn.some(d => d)) return forschBalken(buehne, ctx);
  const svg = fxBuehne(buehne);
  if (ctx.k === 'wallfahrt') fxWunder(svg, 70, 52, 2.4);
  else fxText(svg, 70, 62, '👥', { gr: 30 });
  const n = ctx.k === 'wallfahrt' ? 3 : 1;
  [0, 1, 2].forEach((i, j) => fxChip(fxG(svg, 132 + j * 30, 52, 'fx-auf', fxSpaeter(j * 110)), 0, 0, i, '+' + n, 11));
}
/* Umtausch: was man gibt, fliegt hinüber zu dem, was man bekommt; darunter der Kurs, der alte
   durchgestrichen. Bringt der Kurs dem Einkommen etwas (Gentechnik: Nahrung aus Wissenschaft), steht es
   unter dem, was man bekommt. */
const FX_TAUSCH = {
  alchemie: { von: 0, nach: 2, alt: r => r.sciToCoins === Infinity ? null : [r.sciToCoins, 1], neu: r => [r.sciToCoins, 1] },
  computertechnik: { von: 2, nach: 0, alt: r => [r.coinsToSci, 1], neu: r => [r.coinsToSci, 1] },
  gilden: { von: 2, nach: 1, alt: r => [r.coinsToFood, 1], neu: r => [r.coinsToFood, 1] },
  gentechnik: { von: 0, nach: 1, alt: () => null, neu: () => [GENE_SCI_PER_FOOD, 1] },
  massenmedien: { von: 2, nach: 'pop', alt: r => [r.coinsToFood, 1], neu: () => [1, FEED_COIN_RATE] },
};
function fxTausch(buehne, ctx) {
  const d = FX_TAUSCH[ctx.k], svg = fxBuehne(buehne);
  const rA = rates(ctx.A, ctx.pi), rB = rates(ctx.B, ctx.pi);
  const icon = i => i === 'pop' ? '👥' : Y_ICON[i];
  fxText(svg, 48, 48, icon(d.von), { gr: 30 });
  fxText(fxG(svg, 192, 48, 'fx-hops', 'animation-delay:calc(var(--warte) + var(--wachsen) * .85)'), 0, 0, icon(d.nach), { gr: 30 });
  fxPfeil(svg, 76, 160, 38);
  fxText(fxG(svg, 192, 48, 'fx-flug', '--dx:-144px'), 0, 0, icon(d.von), { gr: 24 });
  const kurs = k => k ? `${k[0]} : ${k[1]}` : null;
  const alt = kurs(d.alt(rA)), neu = kurs(d.neu(rB));
  fxAltNeu(svg, 118, 76, alt === neu ? null : alt, neu, { gr: 17, abstand: 74 });
  if (d.nach !== 'pop') fxPlus(svg, 192, 86, ctx.gewinn[d.nach], 17);
}
// Billiger: das Ding, daneben sein Preis – der alte durchgestrichen, der neue daneben
function fxBilliger(buehne, ctx) {
  const { k, A, B, pi, civ } = ctx, svg = fxBuehne(buehne);
  let alt, neu, einheit = '🪙';
  const g = fxG(svg, 62, 50);
  if (k === 'stahl' || k === 'panzer') { alt = powerPrice(A, pi); neu = powerPrice(B, pi); fxText(g, 0, 11, '⚔︎', { gr: 34, farbe: civ.color }); }
  else if (k === 'demokratie' || k === 'nationalismus') { alt = armyCost(A, pi); neu = armyCost(B, pi); fxArmee(g, 0, 0, civ, 36); }
  else if (k === 'baukraene') { alt = wonderCost(A, pi); neu = wonderCost(B, pi); fxWunder(g, 0, 0, 2.4); }
  else {                                   // Kartografie: der Weg (hier 3 Felder) kostet nichts mehr
    const n = citiesOf(A, pi).length, st = n * (n + 1) / 2;
    alt = foundCostOf(A.players[pi], st, 3); neu = foundCostOf(B.players[pi], st, 3); einheit = '🌾';
    fxStadt(g, -24, 0, civ, 2, false, 0.62);
    for (let i = 0; i < 3; i++) g.appendChild(svgEl('circle', { cx: -6 + i * 12, cy: 0, r: 2.6, fill: FX_TINTE, class: 'fx-weg', style: fxSpaeter(i * 90) }));
    g.appendChild(svgEl('path', { d: 'M30,8 L30,-14 L42,-9 L30,-4', fill: civ.color, stroke: FX_TINTE, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
  }
  fxAltNeu(svg, 168, 60, alt + einheit, neu + einheit, { gr: 21, abstand: 70 });
}
/* Wissenschaftliche Methode: je Zeitalter eine Kachel (Punkte = Zeitalter), dazu die Singularität (✦);
   darunter, was sie dort spart – die Zahlen des Texts, im Marathon doppelt, im alten Techtree die alten
   (discountFactor, methodDiscount). */
function fxMethode(buehne, ctx) {
  const svg = fxBuehne(buehne), f = discountFactor(ctx.B), r = methodDiscount(ctx.B);
  for (let a = 0; a < 5; a++) {
    const x = 32 + a * 44;
    fxKarte(svg, x, 38, a < 4 ? { punkte: a + 1 } : { stern: true });
    fxText(fxG(svg, x, 86, 'fx-auf', fxSpaeter(a * 110)), 0, 0, '−' + f * r[a], { gr: 16, farbe: FX_GRUEN });
  }
}
// Macht hält länger: der Teil der Macht, der zu Zugbeginn verfällt, wird kleiner
function fxMacht(buehne, ctx) {
  const svg = fxBuehne(buehne), dA = powerDecay(ctx.A.players[ctx.pi]), dB = powerDecay(ctx.B.players[ctx.pi]);
  const x0 = 50, w = 164, y = 34, h = 20;
  fxText(svg, 26, 51, '⚔︎', { gr: 24, farbe: ctx.civ.color });
  svg.appendChild(svgEl('rect', { x: x0, y, width: w, height: h, rx: 6, fill: ctx.civ.color, opacity: 0.85 }));
  const wegA = w / dA, wegB = w / dB;
  svg.appendChild(svgEl('rect', {
    x: x0 + w - wegA, y, width: wegA, height: h, rx: 6, fill: '#c2735f', class: 'fx-schrumpf',
    style: `--s:${(wegB / wegA).toFixed(3)}`,
  }));
  svg.appendChild(svgEl('rect', { x: x0, y, width: w, height: h, rx: 6, fill: 'none', stroke: FX_BLASS, 'stroke-width': 1.2 }));
  fxText(svg, x0 + w - wegA / 2, y + h + 26, fxBruch(dA), { gr: 22, farbe: FX_ROT, cls: dA !== dB ? 'fx-weg' : '' });
  if (dA !== dB) fxText(fxG(svg, x0 + w - wegB / 2, y + h + 26, 'fx-spaet'), 0, 0, fxBruch(dB), { gr: 22, farbe: FX_ROT });
}
// Verteidigung (Stadtmauern, Burgenbau, Maschinengewehr): die Stadt, ihr Wert zählt hoch, darunter der Zuwachs
function fxVerteidigung(buehne, ctx) {
  const { A, B, pi, civ, k } = ctx, ct = fxStadtFuerVerteidigung(B, pi);
  if (!ct) return fxGenerisch(buehne, ctx);
  const cA = A.cities.find(c => c.id === ct.id) || ct;
  const svg = fxBuehne(buehne), x = 78, y = 52, t = terrainAt(B, ct.r, ct.c) || 'G';
  fxFeld(svg, x, y, t, 1.35, { fill: t === 'I' ? TERRAIN.I.color : null, ohne: true });   // die Scheibe deckt das Gelände
  if (k === 'stadtmauern') svg.appendChild(svgEl('circle', { cx: x, cy: y, r: 27, fill: 'none', stroke: '#5b4a33', 'stroke-width': 5.5, 'stroke-dasharray': '5 3.2', class: 'fx-auf' }));
  fxStadt(fxG(svg, x, y, k === 'maschinengewehr' ? 'fx-hops' : ''), 0, 0, civ, ct.pop, ct.cap, 1.3);
  if (k === 'burgenbau') fxArmee(fxG(svg, x + 24, y - 26, 'fx-auf'), 0, 0, civ, 22);
  const vor = defenseValue(A, cA), nach = defenseValue(B, ct);
  fxText(svg, 146, 56, '🛡️', { gr: 24 });
  fxZaehlen(ctx, fxText(svg, 194, 57, '', { gr: 26 }), vor, nach);
  fxPlus(svg, 194, 86, nach - vor);
}
// Angriff auf Städte: Armee gegen Stadt, der Angriff je Armee zählt hoch, daneben der Zuwachs
function fxAngriff(buehne, ctx) {
  const { A, B, pi, civ } = ctx, svg = fxBuehne(buehne), feind = fxAnderes(B, pi);
  fxArmee(svg, 46, 66, civ, 34);
  fxStadt(svg, 196, 66, feind, 3, false, 1.2);
  fxStrich(svg, 70, 66, 168, 66, { farbe: civ.color, dick: 3 });
  svg.appendChild(svgEl('path', { d: 'M160,59 L170,66 L160,73', fill: 'none', stroke: civ.color, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'fx-spaet' }));
  const pow = powerOf(A, pi) || 4, vor = attackValue(A, pi, 1, pow), nach = attackValue(B, pi, 1, pow);
  fxText(svg, 100, 34, '⚔︎', { gr: 22, farbe: civ.color });
  fxZaehlen(ctx, fxText(svg, 134, 35, '', { gr: 24 }), vor, nach);
  fxPlus(svg, 174, 35, nach - vor);
}
// Bewegung und Reichweite
function fxPunkte(svg, xs, y, von, bis, verzug, ohne) {
  for (let i = von; i <= bis && i < xs.length; i++) {
    if (ohne.has(i)) continue;
    const neu = verzug != null;
    svg.appendChild(svgEl('circle', {
      cx: xs[i], cy: y, r: 4.2, fill: '#fbf7ec', stroke: FX_TINTE, 'stroke-width': 2,
      class: neu ? 'fx-auf' : '', style: neu ? fxSpaeter(verzug + (i - von) * 70) : '',
    }));
  }
}
const FX_REIHE = { navigation: ['G', 'M', 'M', 'G', 'G', 'G'], panzerschiff: ['G', 'G', 'M', 'M', 'G', 'G', 'G'], luftwaffe: ['G', 'G', 'V', 'G', 'G', 'G', 'G'] };
function fxBewegung(buehne, ctx) {
  const { k, A, B, pi, civ } = ctx, svg = fxBuehne(buehne);
  if (k === 'raketentechnik') {            // Reichweite: der zweite Ring kommt dazu
    const s = 0.42;
    for (const [q, r] of fxBlume(2)) {
      const [x, yy] = fxLage(q, r, s, 120, 52), d = fxAbstand(q, r);
      fxFeld(svg, x, yy, 'G', s, { ohne: true });
      const farbe = { points: hexPath(HEX * s), fill: civ.color, opacity: 0.32 };
      if (d === 1) svg.appendChild(svgEl('polygon', Object.assign({ transform: `translate(${x},${yy})` }, farbe)));
      if (d === 2) fxG(svg, x, yy, 'fx-auf', fxSpaeter(((Math.atan2(yy - 52, x - 120) + Math.PI) / (2 * Math.PI)) * 260)).appendChild(svgEl('polygon', farbe));
    }
    fxArmee(svg, 120, 52, civ, 20);
    return;
  }
  if (k === 'schiesspulver') {             // Kontrollzone: ein Gegner hält an ihrem Rand
    const s = 0.62, cx = 92;
    for (const [q, r] of fxBlume(1)) {
      const [x, yy] = fxLage(q, r, s, cx, 52);
      fxFeld(svg, x, yy, 'G', s, { ohne: true });
      if (q || r) fxG(svg, x, yy, 'fx-auf').appendChild(svgEl('polygon', { points: hexPath(HEX * s - 2), fill: civ.color, opacity: 0.3, stroke: civ.color, 'stroke-width': 2 }));
    }
    fxFeld(svg, cx + 2 * s * FX_W3 * HEX, 52, 'G', s, { ohne: true });
    fxArmee(svg, cx, 52, civ, 22);
    fxArmee(fxG(svg, cx + s * FX_W3 * HEX, 52, 'fx-gleit', '--dx:96px'), 0, 0, fxAnderes(B, pi), 22);
    return;
  }
  // Eine Reihe Feldern: die Armee links, Punkte, wohin sie kommt – davor ruhend, danach neu
  const reihe = FX_REIHE[k] || ['G', 'G', 'G', 'G', 'G', 'G'], y = 54;
  const s = reihe.length > 6 ? 0.6 : 0.7, xs = fxReihe(svg, reihe, s, y);
  const meer = p0 => has(p0, 'navigation') || has(p0, 'panzerschiff') || has(p0, 'luftwaffe');
  const weit = (m, p0) => {
    let n = 0;
    for (let i = 1; i < reihe.length && i <= m; i++) {
      if ((reihe[i] === 'M' && !meer(p0)) || (reihe[i] === 'V' && !has(p0, 'luftwaffe'))) break;
      n = i;
    }
    return n;
  };
  const wA = weit(moveAllowance(A, pi), A.players[pi]), wB = weit(moveAllowance(B, pi), B.players[pi]);
  const ohne = new Set(reihe.map((t, i) => t === 'V' ? i : -1).filter(i => i >= 0));
  fxPunkte(svg, xs, y + 15, 1, wA, null, ohne);
  fxPunkte(svg, xs, y + 15, wA + 1, wB, 0, ohne);
  if (k === 'militaerlogistik' && wB === wA && wA + 1 < xs.length) {     // noch kein Wunder: was eines brächte
    fxWunder(fxG(svg, xs[wA + 1], y - 26, 'fx-auf'), 0, 0, 1.2);
    svg.appendChild(svgEl('circle', { cx: xs[wA + 1], cy: y + 15, r: 4.2, fill: '#fbf7ec', stroke: FX_TINTE, 'stroke-width': 2, 'stroke-dasharray': '2 2', class: 'fx-auf' }));
  }
  let ziel = wB;
  while (ziel > 0 && reihe[ziel] === 'M') ziel--;          // auf dem Meer hält sie nicht
  const armee = fxG(svg, xs[ziel], y, ziel === wA ? '' : k === 'luftwaffe' ? 'fx-bogen' : 'fx-gleit',
    `--dx:${(xs[0] - xs[ziel]).toFixed(1)}px;animation-delay:calc(var(--warte) + 140ms)`);
  fxArmee(armee, 0, 0, civ, 22);
}
// Wachstum: die Stadt und ihre Schritte je Runde (+1), kostenlose golden; darunter der Preis
function fxWachstum(buehne, ctx) {
  const { A, B, pi, civ } = ctx, ct = fxStadtVon(B, pi);
  if (!ct) return fxGenerisch(buehne, ctx);
  const svg = fxBuehne(buehne), lA = growLimits(A, pi), lB = growLimits(B, pi);
  fxStadt(svg, 56, 44, civ, ct.pop, ct.cap, 1.25);
  const schritte = [];
  for (let i = 0; i < lB.paid; i++) schritte.push({ frei: false, neu: i >= lA.paid });
  for (let i = 0; i < lB.free; i++) schritte.push({ frei: true, neu: i >= lA.free });
  schritte.slice(0, 5).forEach((st, i) => {
    const g = fxG(svg, 112 + i * 30, 44, st.neu ? 'fx-auf' : '');
    g.appendChild(svgEl('circle', { r: 12, fill: st.frei ? '#e0b23a' : '#fbf7ec', stroke: st.frei ? '#8a6f2f' : FX_TINTE, 'stroke-width': 1.8 }));
    fxText(g, 0, 4.5, '+1', { gr: 12, farbe: st.frei ? '#fff' : FX_TINTE });
  });
  const pA = growPrice(A, pi, ct), pB = growPrice(B, pi, ct);
  fxText(svg, 36, 94, pA.food + '🌾', { gr: 15 });
  fxText(svg, 82, 94, pA.coins + '🪙', { gr: 15, cls: pB.coins < pA.coins ? 'fx-blass' : '' });
  if (pB.coins < pA.coins) fxStrich(svg, 64, 89, 100, 89, { farbe: FX_ROT, dick: 2.4 });
}
// Straßen und Eisenbahn: zwei Städte, der Weg zieht sich, danach der Zuschlag je Ertrag (Handelsroute)
function fxStrasse(buehne, ctx) {
  const { k, civ } = ctx, svg = fxBuehne(buehne), y = 66, bahn = k === 'eisenbahn';
  const xs = fxReihe(svg, ['G', 'G', 'G', 'G', 'G'], 0.8, y);
  if (bahn) {
    svg.appendChild(svgEl('line', { x1: xs[0], y1: y, x2: xs[4], y2: y, stroke: '#5b4a33', 'stroke-width': 2 }));
    for (const d of [-3, 3]) fxStrich(svg, xs[0], y + d, xs[4], y + d, { farbe: '#3b3226', dick: 1.8 });
    for (let x = xs[0] + 8; x < xs[4] - 4; x += 9) svg.appendChild(svgEl('line', { x1: x, y1: y - 5.5, x2: x, y2: y + 5.5, stroke: '#3b3226', 'stroke-width': 1.6, class: 'fx-auf', style: fxSpaeter((x - xs[0]) / (xs[4] - xs[0]) * 300) }));
  } else fxStrich(svg, xs[0], y, xs[4], y, { farbe: '#5b4a33', dick: 2.6 });
  fxStadt(svg, xs[0], y, civ, 2, true, 0.8);
  fxStadt(svg, xs[4], y, civ, 2, false, 0.8);
  const n = '+' + (bahn ? TRADE_RAIL_BONUS : TRADE_ROAD_BONUS);
  for (const x of [xs[0], xs[4]]) [0, 1, 2].forEach((i, j) => fxChip(fxG(svg, x + (j - 1) * 19, 28, 'fx-spaet', `animation-delay:calc(var(--danach) + ${j * 60}ms)`), 0, 0, i, n, 8.5));
}
// Kopieren: eine Technologie eines anderen Reichs, die Kopie gleitet herüber; der Preis darunter
function fxKopieren(buehne, ctx) {
  const { k, B, pi, civ } = ctx, svg = fxBuehne(buehne), feind = fxAnderes(B, pi);
  const marke = (g, c) => g.appendChild(svgEl('circle', { cx: 11, cy: 15, r: 6, fill: c.color, stroke: '#fbf7ec', 'stroke-width': 1.5 }));
  marke(fxKarte(svg, 52, 46), feind);
  fxKarte(svg, 188, 46, { leer: true, rand: FX_BLASS, fill: 'none' });
  const kopie = fxG(svg, 188, 46, 'fx-gleit', '--dx:-136px');
  fxKarte(kopie, 0, 0, { rand: '#9fb37a', fill: '#dfe7cf' });
  marke(fxG(kopie, 0, 0, 'fx-spaet'), civ);
  fxPfeil(svg, 80, 158, 46);
  fxText(svg, 120, 94, { kundschafterei: '2×🪙', spionage: '1×🪙', internet: '0🪙' }[k], { gr: 17 });
}
// Sieg näher: die Weltbevölkerung als Balken, der eigene Anteil, die Schwelle rückt heran
function fxSieg(buehne, ctx) {
  const { A, B, pi, civ } = ctx, svg = fxBuehne(buehne);
  const oA = victoryOption(A, A.players[pi]), oB = victoryOption(B, B.players[pi]);
  const W = worldPop(B), mein = W ? popOf(B, pi) / W : 0;
  const x0 = 22, w = 196, y = 50, h = 18, bewegt = oA.frac !== oB.frac;
  svg.appendChild(svgEl('rect', { x: x0, y, width: w, height: h, rx: 6, fill: '#efe6ce', stroke: '#c9bb98' }));
  svg.appendChild(svgEl('rect', { x: x0, y, width: Math.max(4, w * mein), height: h, rx: 6, fill: civ.color, opacity: 0.85 }));
  fxText(svg, x0 - 2, y + h + 22, '👥', { gr: 16, anker: 'start' });
  const xA = x0 + w * oA.frac, xB = x0 + w * oB.frac;
  const m = fxG(svg, xB, 0, bewegt ? 'fx-gleit' : '', `--dx:${(xA - xB).toFixed(1)}px`);
  m.appendChild(svgEl('line', { x1: 0, y1: y - 8, x2: 0, y2: y + h + 8, stroke: FX_TINTE, 'stroke-width': 2.6, 'stroke-linecap': 'round' }));
  m.appendChild(svgEl('path', { d: `M0,${y - 8} L0,${y - 24} L13,${y - 19} L0,${y - 14}`, fill: FX_ROT, stroke: FX_TINTE, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
  if (bewegt) fxText(svg, xA, y + h + 24, oA.label, { gr: 15, farbe: FX_BLASS, cls: 'fx-weg' });
  fxText(fxG(svg, xB, y + h + 24, bewegt ? 'fx-spaet' : ''), 0, 0, oB.label, { gr: 15 });
}
// Eroberung: die Stadt wechselt die Farbe, der Verlust an Bevölkerung wird kleiner
function fxEroberung(buehne, ctx) {
  const { A, B, pi, civ } = ctx, svg = fxBuehne(buehne), feind = fxAnderes(B, pi);
  const lA = techZahl(A.players[pi], 'eroberungsVerlust', CONQUEST_LOSS, Math.min);
  const lB = techZahl(B.players[pi], 'eroberungsVerlust', CONQUEST_LOSS, Math.min);
  const pop = 4, x = 86, y = 56;
  fxFeld(svg, x, y, 'G', 1.35);
  fxStadt(fxG(svg, x, y, 'fx-weg'), 0, 0, feind, pop, false, 1.3);
  fxStadt(fxG(svg, x, y, 'fx-auf'), 0, 0, civ, Math.max(1, pop - lB), false, 1.3);
  const fmt = l => l > 0 ? '−' + l : l < 0 ? '+' + -l : '±0';
  fxAltNeu(svg, 178, 62, fmt(lA), fmt(lB), { gr: 22, abstand: 62, farbe: FX_ROT });
}
// Philosophie: die sechs Seiten des Würfels, eine mehr gelingt (Verfügbarkeit: Wurf + Zuschlag ≥ 4)
function fxPhilosophie(buehne, ctx) {
  const svg = fxBuehne(buehne), bA = availBonus(ctx.A.players[ctx.pi]), bB = availBonus(ctx.B.players[ctx.pi]);
  for (let i = 1; i <= 6; i++) {
    const x = 28 + (i - 1) * 37, y = 30, gutA = i + bA >= 4, gutB = i + bB >= 4;
    svg.appendChild(svgEl('rect', { x: x - 15, y, width: 30, height: 30, rx: 6, fill: gutA ? FX_GRUEN : '#fbf7ec', stroke: FX_BLASS, 'stroke-width': 1.4 }));
    if (gutB && !gutA) svg.appendChild(svgEl('rect', { x: x - 15, y, width: 30, height: 30, rx: 6, fill: FX_GRUEN, stroke: FX_BLASS, 'stroke-width': 1.4, class: 'fx-auf' }));
    fxText(svg, x, y + 21, String(i), { gr: 16, farbe: gutA ? '#fff' : FX_TINTE });
    if (gutB && !gutA) fxText(fxG(svg, x, y + 21, 'fx-auf'), 0, 0, String(i), { gr: 16, farbe: '#fff' });
  }
  fxText(svg, 120, 92, '🎲', { gr: 18 });
}
// Taktik: zwei Armeen, nicht gegenüber, flankieren doch
function fxTaktik(buehne, ctx) {
  const { B, pi, civ } = ctx, svg = fxBuehne(buehne), s = 0.62, cx = 120, cy = 52, feind = fxAnderes(B, pi);
  for (const [q, r] of fxBlume(1)) { const [x, y] = fxLage(q, r, s, cx, cy); fxFeld(svg, x, y, 'G', s, { ohne: true }); }
  const [x1, y1] = fxLage(1, 0, s, cx, cy), [x2, y2] = fxLage(-1, 1, s, cx, cy);
  fxStrich(svg, x1, y1, cx, cy, { farbe: civ.color, dick: 3 });
  fxStrich(svg, x2, y2, cx, cy, { farbe: civ.color, dick: 3 });
  svg.appendChild(svgEl('circle', { cx, cy, r: 17, fill: 'none', stroke: civ.color, 'stroke-width': 3.5, class: 'fx-spaet' }));
  fxArmee(svg, cx, cy, feind, 22);
  fxArmee(svg, x1, y1, civ, 22);
  fxArmee(svg, x2, y2, civ, 22);
}
// Sklaverei: eine Bevölkerung weniger, dafür Münzen
function fxSklaverei(buehne, ctx) {
  const { B, pi, civ } = ctx, ct = fxStadtVon(B, pi);
  if (!ct) return fxGenerisch(buehne, ctx);
  const svg = fxBuehne(buehne), x = 84, y = 56;
  const st = fxStadt(svg, x, y, civ, ct.pop, ct.cap, 1.3);
  fxZaehlen(ctx, st.zahl, ct.pop, Math.max(1, ct.pop - 1));
  fxText(fxG(svg, x + 30, y - 24, 'fx-auf'), 0, 0, '−1', { gr: 16, farbe: FX_ROT });
  fxText(fxG(svg, 176, 62, 'fx-gleit', '--dy:16px;animation-delay:var(--danach)'), 0, 0, '+' + SLAVERY_COINS + '🪙', { gr: 22, farbe: '#b07a12' });
}
// Kolonialismus: drei herrenlose Felder bekommen die Grenze des Reichs
function fxKolonialismus(buehne, ctx) {
  const { civ } = ctx, svg = fxBuehne(buehne), s = 0.5;
  for (const [q, r] of fxBlume(1)) {
    const [x, y] = fxLage(q, r, s, 62, 54);
    fxFeld(svg, x, y, 'G', s, { ohne: true, rand: q || r ? civ.color : null });
  }
  fxStadt(svg, 62, 54, civ, 3, true, 0.7);
  [[150, 30, 'W'], [176, 74, 'G'], [204, 30, 'B']].forEach(([x, y, t], i) => {
    fxFeld(svg, x, y, t, s);
    const g = fxG(svg, x, y, 'fx-auf', fxSpaeter(i * 160));
    g.appendChild(svgEl('polygon', { points: hexPath(HEX * s), fill: 'none', stroke: civ.color, 'stroke-width': 3, 'stroke-linejoin': 'round' }));
    g.appendChild(svgEl('path', { d: 'M-1,7 L-1,-11 L9,-7 L-1,-3', fill: civ.color, stroke: FX_TINTE, 'stroke-width': 1, 'stroke-linejoin': 'round' }));
  });
}
// Raumfahrt: aus einem Wunder kommt eine Technologie
function fxRaumfahrt(buehne) {
  const svg = fxBuehne(buehne);
  fxWunder(svg, 74, 56, 2.6);
  const g = fxG(svg, 170, 50, 'fx-gleit', '--dx:-96px');
  fxKarte(g, 0, 0, { rand: '#9fb37a', fill: '#dfe7cf' });
  fxText(fxG(g, 0, 0, 'fx-spaet'), 0, 9, '✓', { gr: 22, farbe: FX_GRUEN });
}
// Atomwaffen: ein Blitz über Feld und Umland, die Armeen dort sind fort
function fxAtom(buehne, ctx) {
  const { B, pi } = ctx, svg = fxBuehne(buehne), s = 0.62, cx = 120, cy = 52, feind = fxAnderes(B, pi);
  for (const [q, r] of fxBlume(1)) { const [x, y] = fxLage(q, r, s, cx, cy); fxFeld(svg, x, y, 'G', s, { ohne: true }); }
  [[0, 0], [1, 0], [0, -1], [-1, 1]].forEach(([q, r]) => { const [x, y] = fxLage(q, r, s, cx, cy); fxArmee(fxG(svg, x, y, 'fx-weg', 'animation-delay:calc(var(--warte) + var(--wachsen) * .3)'), 0, 0, feind, 20); });
  svg.appendChild(svgEl('circle', { cx, cy, r: 56, fill: '#fff6d6', stroke: '#e0b23a', 'stroke-width': 3, class: 'fx-blitz' }));
}
// Singularität: ein goldener Stern
function fxSingularitaet(buehne) {
  const svg = fxBuehne(buehne);
  svg.appendChild(svgEl('circle', { cx: 120, cy: 52, r: 44, fill: 'none', stroke: '#e0b23a', 'stroke-width': 3, class: 'fx-welle' }));
  fxText(fxG(svg, 120, 52, 'fx-hops'), 0, 19, '✦', { gr: 56, farbe: '#c79a2b', serif: true });
}
// Ersatz, wo das Bild etwas braucht, das fehlt (keine Stadt): die Kachel wird erforscht (✓, grün)
function fxGenerisch(buehne) {
  const svg = fxBuehne(buehne);
  svg.appendChild(svgEl('rect', { x: 60, y: 16, width: 120, height: 72, rx: 9, fill: '#fbf3e6', stroke: FX_ROT, 'stroke-width': 2 }));
  svg.appendChild(svgEl('rect', { x: 60, y: 16, width: 120, height: 72, rx: 9, fill: '#dfe7cf', stroke: '#9fb37a', 'stroke-width': 2, class: 'fx-spaet' }));
  fxText(fxG(svg, 120, 52, 'fx-auf'), 0, 13, '✓', { gr: 38, farbe: FX_GRUEN });
}
// Jede Technologie ohne Ertrag, nach Art
Object.assign(FORSCH_ANIM, {
  wallfahrt: fxErtraege, oekologie: fxErtraege, buerokratie: fxErtraege,
  alchemie: fxTausch, computertechnik: fxTausch, gilden: fxTausch, gentechnik: fxTausch, massenmedien: fxTausch,
  stahl: fxBilliger, panzer: fxBilliger, demokratie: fxBilliger, nationalismus: fxBilliger, baukraene: fxBilliger, kartografie: fxBilliger,
  wiss_methode: fxMethode,
  eisenverarbeitung: fxMacht, gewehre: fxMacht,
  stadtmauern: fxVerteidigung, burgenbau: fxVerteidigung, maschinengewehr: fxVerteidigung,
  belagerung: fxAngriff, dynamit: fxAngriff,
  navigation: fxBewegung, panzerschiff: fxBewegung, luftwaffe: fxBewegung, militaerlogistik: fxBewegung, raketentechnik: fxBewegung, schiesspulver: fxBewegung,
  keramik: fxWachstum, dampfmaschine: fxWachstum, verbundwerkstoffe: fxWachstum,
  rad: fxStrasse, eisenbahn: fxStrasse,
  kundschafterei: fxKopieren, spionage: fxKopieren, internet: fxKopieren,
  theologie: fxSieg, un: fxSieg,
  rittertum: fxEroberung, militaergericht: fxEroberung,
  philosophie: fxPhilosophie, taktik: fxTaktik, sklaverei: fxSklaverei, kolonialismus: fxKolonialismus,
  raumfahrt: fxRaumfahrt, atomwaffen: fxAtom, singularitaet: fxSingularitaet,
});

// Das Popup schließt ein Tipp; im Nachspiel eines Zugs überspringt er dessen Rest (wie die Karte)
function forschInit() {
  const box = $('fpop');
  box.onclick = () => {
    if (forschLauf && Date.now() - forschLauf.seit < 250) return;   // ein nachlaufender Tipp der Aktion selbst
    if (ui && ui.anim) return endAnim();
    forschSchliessen();
  };
}
