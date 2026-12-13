// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* js/ui/analyse.js – Analysebrett (v115, Anweisung des Autors): die Bedienung. Die Regeln dahinter –
   Aufzeichnung, feste Würfel, Knoten und Varianten – stehen in js/analyse.js.
   Bedienung wie auf einem Schach-Analysebrett: links (gestapelt: unter der Karte) die Liste der
   Schritte, Zug für Zug unter einem Kopf mit Runde und Reich; ein Tipp auf einen Schritt zeigt den
   Stand danach, ein Tipp auf einen Kopf den Beginn dieses Zugs. Darunter ⏮ ◀ ▶ ⏭, dazu – nur in
   einer Variante – Löschen, und ✕ zurück zum Spielende. Pfeiltasten, Pos1 und Ende gehen auch.
   Gespielt wird wie sonst über Karte und Leiste, für das Reich, das gerade am Zug ist – auch für
   Plätze, die in der Partie KI oder Bot hatten. „Zug beenden" kämpft und wechselt sofort, ohne
   Nachfrage und ohne Nachspiel. Weicht ein Schritt von der Partie ab, beginnt eine Variante. */
const AN_SVG = {
  anfang: '<path d="M6 5v14"/><path d="M18 6l-8 6 8 6z" class="f"/>',
  zurueck: '<path d="M15.5 5.5L8 12l7.5 6.5z" class="f"/>',
  vor: '<path d="M8.5 5.5L16 12l-7.5 6.5z" class="f"/>',
  ende: '<path d="M18 5v14"/><path d="M6 6l8 6-8 6z" class="f"/>',
  loeschen: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10.5v6M14 10.5v6"/>',
};
const anIcon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${AN_SVG[k]}</svg>`;
function anStarten() {
  if (!S || !S.over || !histKann(S)) return;
  closeModal(); closeSheet();
  const schnipsel = $('confetti'); if (schnipsel) schnipsel.remove();
  histZiel(null);
  S = anOeffnen(S);
  ui.sel = null; ui.army = null; ui.mode = null;
  AN.listeVersion = -1;
  document.body.classList.add('an');
  $('an-panel').hidden = false;
  show('screen-game');
  redraw();
  setBarHeight();
}
function anZeigen(id) {
  if (!AN || id == null || !AN.knoten.has(id)) return;
  closeSheet();
  ui.sel = null; ui.army = null; ui.mode = null;
  S = anGehe(id);
  redraw();
}
// „Zug beenden" auf dem Brett: Kampf und Zugwechsel sofort, als ein Schritt
function anZugEndeUI() {
  if (!S || S.over) return;
  const stop = blockingIssues(S, S.cur);
  if (stop.length) { toast(stop[0]); return; }
  ui.army = null; ui.sel = null; ui.mode = null;
  closeSheet();
  anZugBeenden(S);
  redraw();
}
function anBeenden() {
  if (!AN) return;
  closeSheet();
  S = anSchliessen();
  document.body.classList.remove('an');
  $('an-panel').hidden = true;
  redraw();
  setBarHeight();
  gameOver(true);
}
// Was ein Schritt in der Liste heißt: seine erste Zeile im Protokoll, ohne den Namen des Reichs davor
function anText(n) {
  const z = n.zeilen || [];
  const civ = AN.S.players[n.wo ? n.wo.pi : 0];
  // „Deutschland: …" und „Deutschland erforscht …" – der Kopf darüber nennt das Reich schon
  const name = civ ? civOf(civ).n : '';
  const ohne = m => {
    const rest = name && m.startsWith(name + ': ') ? m.slice(name.length + 2) : name && m.startsWith(name + ' ') ? m.slice(name.length + 1) : m;
    return rest === m ? m : rest.charAt(0).toUpperCase() + rest.slice(1);
  };
  const acts = z.filter(e => e.c === 'act');
  if (acts.length > 1 && n.acts.length === 1 && n.acts[0].f === 'botTurn')
    return acts.slice(0, 2).map(e => ohne(e.m)).join(' · ') + (acts.length > 2 ? ' …' : '');
  const e = acts[0] || z.find(x => x.c === 'fight') || z.find(x => x.c === 'warn') || z.find(x => x.c === 'info') || z[0];
  return e ? ohne(e.m) : '·';
}
function anKopf(id, nach, out) {
  if (nach.over) { out.push(`<div class="an-kopf an-schluss" data-id="${id}">${esc(nach.over)}</div>`); return; }
  const p = AN.S.players[nach.pi], civ = p ? civOf(p) : null;
  out.push(`<div class="an-kopf" data-id="${id}"><i style="background:${civ ? civ.color : '#999'}"></i>` +
    `<b>${nach.r}</b>${civ ? esc(civ.n) : ''}</div>`);
}
function anZeile(id, out) {
  const n = AN.knoten.get(id);
  if (id === 0) return anKopf(0, n.nach || { r: 1, pi: 0 }, out);
  if (anZugende(n)) {
    anKopf(id, n.nach || {}, out);
    (n.zeilen || []).filter(e => e.c === 'fight').forEach(e => out.push(`<div class="an-k" data-id="${id}">${esc(e.m)}</div>`));
    return;
  }
  out.push(`<div class="an-z" data-id="${id}">${esc(anText(n))}</div>`);
}
// Eine Linie ab `id`: Schritt für Schritt das erste Kind, Varianten eingerückt gleich nach ihrer Alternative
function anLinie(id, out) {
  anZeile(id, out);
  for (let k = id; ;) {
    const n = AN.knoten.get(k);
    if (!n.kids.length) break;
    const [haupt, ...neben] = n.kids;
    anZeile(haupt, out);
    for (const v of neben) { out.push('<div class="an-v">'); anLinie(v, out); out.push('</div>'); }
    k = haupt;
  }
}
/* Nach jedem Zeichnen (redraw): Liste neu, wenn sich der Baum geändert hat, sonst nur die Markierung;
   die Knöpfe nach dem, was geht. */
function anPanel() {
  if (!AN) return;
  const liste = $('an-liste');
  if (AN.listeVersion !== AN.version) {
    const out = [];
    anLinie(0, out);
    liste.innerHTML = out.join('');
    AN.listeVersion = AN.version;
  }
  liste.querySelectorAll('.an-cur').forEach(e => e.classList.remove('an-cur'));
  const hier = liste.querySelector(`[data-id="${AN.cur}"]`);
  if (hier) {
    hier.classList.add('an-cur');
    if (hier.scrollIntoView) hier.scrollIntoView({ block: 'nearest' });
  }
  const vor = anVor(AN.cur) != null;
  // Namen für Vorlesehilfen – folgen der Sprache, deshalb bei jedem Zeichnen
  [['an-anfang', 'Zum Anfang'], ['an-zurueck', 'Schritt zurück'], ['an-vor', 'Schritt vor'], ['an-ende', 'Zum Ende'],
    ['an-loeschen', 'Variante löschen'], ['an-schliessen', 'Analyse beenden']].forEach(([id, t]) => $(id).setAttribute('aria-label', T(t)));
  $('an-anfang').disabled = $('an-zurueck').disabled = AN.cur === 0;
  $('an-vor').disabled = $('an-ende').disabled = !vor;
  $('an-loeschen').hidden = anVariantenstart(AN.cur) == null;
}
function anInit() {
  $('an-anfang').innerHTML = anIcon('anfang');
  $('an-zurueck').innerHTML = anIcon('zurueck');
  $('an-vor').innerHTML = anIcon('vor');
  $('an-ende').innerHTML = anIcon('ende');
  $('an-loeschen').innerHTML = anIcon('loeschen');
  $('an-anfang').onclick = () => anZeigen(0);
  $('an-zurueck').onclick = () => AN && anZeigen(AN.knoten.get(AN.cur).p);
  $('an-vor').onclick = () => AN && anZeigen(anVor(AN.cur));
  $('an-ende').onclick = () => AN && anZeigen(anLinienende(AN.cur));
  $('an-loeschen').onclick = () => { if (AN) { const p = anLoeschen(AN.cur); AN.version++; if (p != null) anZeigen(p); } };
  $('an-schliessen').onclick = anBeenden;
  $('an-liste').onclick = e => {
    const t = e.target.closest('[data-id]');
    if (t) anZeigen(+t.dataset.id);
  };
  document.addEventListener('keydown', e => {
    if (!AN || $('overlay').classList.contains('show') || e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const ziel = e.key === 'ArrowLeft' ? (AN.cur ? AN.knoten.get(AN.cur).p : null)
      : e.key === 'ArrowRight' ? anVor(AN.cur)
        : e.key === 'Home' ? 0 : e.key === 'End' ? anLinienende(AN.cur) : undefined;
    if (ziel === undefined) return;
    e.preventDefault();
    if (ziel != null) anZeigen(ziel);
  });
}
