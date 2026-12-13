// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright 2026 Thomas Pantle
/* prüft die Einzeldatei in jsdom: lädt, startet ein Spiel mit beiden Erweiterungen.
   Ausgabe (v102): grün eine Zeile („single  ok"), sonst die Fehler; alles mit --verbose. */
const fs=require('fs'), {JSDOM}=require('jsdom');
const VERBOSE = process.argv.includes('--verbose') || process.argv.includes('-v');
const say = console.log, notes = [];
console.log = (...a) => { const z = a.join(' '); notes.push(z); if (VERBOSE || /FEHLER/.test(z)) say(z); };
const html=fs.readFileSync('hochzeivilization-einzeldatei.html','utf8');
const errs=[];
const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,
  beforeParse(w){
    w.SVGElement.prototype.createSVGPoint=function(){return {x:0,y:0,matrixTransform(){return{x:0,y:0}}}};
    w.SVGElement.prototype.getScreenCTM=function(){return {a:1,inverse(){return this}}};
    w.HTMLElement.prototype.setPointerCapture=function(){};
    w.onerror=e=>errs.push(e);
  }});
const w=dom.window, $=id=>w.document.getElementById(id);
// Ereignisse und Weltwunder stehen seit v102 immer im Aufbau (ab Werk aus) – ankreuzen
w.eval("show('screen-setup'); setupScreen();");
if ($('setup-events-row').hidden || $('setup-wonders-row').hidden || $('screen-options'))
  { console.log('FEHLER: Ereignis- und Wunderzeile fehlen im Aufbau (oder es gibt noch Einstellungen)'); process.exit(1); }
$('setup-events').checked=true; $('setup-events').onchange();
$('setup-wonders').checked=true;
$('setup-go').onclick();
const S=w.eval('S');
const fields=$('map').querySelectorAll('[data-r]').length;
console.log('Karte:', S.map.rows.length+'x'+S.map.rows[0].length, '|', fields, 'Felder');
console.log('Erweiterungen:', 'Ereignisse='+(S.ev?S.ev.mode:'aus'), 'Wunder='+S.wo);
console.log('Techs im Bogen:', (w.eval("$('a-tech').onclick(); $('ov-body').querySelectorAll('.tech').length")));
// Plättchenkarte samt Legephase: einmal komplett durchspielen
w.eval("closeModal(); show('screen-setup'); setupScreen();");
w.eval("setupSetMode('duell')");
w.eval("$('setup-map').value='plaettchen'; $('setup-map').onchange(); $('setup-go').onclick()");
w.eval("closeModal()");
w.eval(`(() => {
  const rcs = slotRC(placeState.plan, placeSeatNow().slot);
  const ok = placeOptions(placeState.plan, placeSeatNow(), placeState.o);
  const i = ok.indexOf(true);
  plTap(rcs[i][0], rcs[i][1]); placeConfirm(); placeConfirm();
})()`);
const T = w.eval('S');
console.log('Plättchenkarte:', T.map.name, T.map.rows.length + 'x' + T.map.rows[0].length,
  '|', $('map').querySelectorAll('[data-r]').length, 'Felder |', T.cities.length, 'Hauptstädte');
// Marathon (v83): Zufallskarte, Draft mit der KI, dann das Spiel
w.eval("closeModal(); show('screen-setup'); setupScreen();");
w.eval("setupSetMode('marathon'); $('setup-go').onclick()");
w.eval(`(() => {
  let n = 0;
  while (!draftDone(draftState.D) && n++ < 20)
    [...$('dr-pool').querySelectorAll('[data-ab]')].find(b => !b.disabled).onclick();
  $('dr-go').onclick();
})()`);
const M = w.eval('S');
console.log('Marathon:', M.map.name, '|', $('map').querySelectorAll('[data-r]').length, 'Felder |',
  M.players.map(p => w.eval('abilitiesOf')(p).length).join('/'), 'Fähigkeiten je Reich');
if (!M.marathon || M.players.some(p => w.eval('abilitiesOf')(p).length !== 2))
  { console.log('FEHLER: Marathon startet nicht mit gedrafteten Fähigkeiten'); process.exit(1); }
// „Fähigkeiten" (v87): das Blatt aus der Leiste, hier mit den gedrafteten Fähigkeiten
const F = w.eval(`(() => { closeModal(); if (isAuto(P(S))) return null; $('a-abil').onclick();
  return [$('sheet-body').querySelectorAll('.abil-card').length, $('sheet-body').querySelectorAll('.opt').length]; })()`);
console.log('Fähigkeiten:', F ? F[0] + ' Fähigkeit(en), ' + F[1] + ' Knöpfe' : 'KI am Zug – übersprungen');
if (F && F[0] < 1) { console.log('FEHLER: das Blatt „Fähigkeiten" nennt keine Fähigkeit'); process.exit(1); }
// Erstes Spiel (v92, v93): der rote Knopf ganz oben zeigt erst die Seite mit den drei Wegen,
// ein Weg startet die geführte Partie mit Ziel im Panel
w.eval("closeModal(); closeSheet(); show('screen-menu')");
const oben = [...w.document.querySelectorAll('.menu-actions .btn')].find(b => !b.hidden);
$('m-first').onclick();
const seite = w.document.querySelectorAll('#ov-body .fg-seite [data-pfad]').length;
const wahl = w.document.querySelector('#ov-body [data-pfad="wissenschaft"]');
if (wahl) wahl.onclick();
const E = w.eval(`({ fg: !!S.fg, schritt: S.fg && S.fg.schritt, pfad: S.fg && S.fg.pfad, panel: !$('tut-panel').hidden,
  ziel: ($('tut-body').querySelector('.fg-ziel') || {}).textContent })`);
console.log('Erstes Spiel:', oben.id, oben.classList.contains('primary') ? 'rot oben' : 'NICHT rot', '|', seite, 'Wege |', E.pfad, '|', E.schritt, '|', E.ziel);
if (oben.id !== 'm-first' || seite !== 3 || !E.fg || E.pfad !== 'wissenschaft' || !E.panel || !E.ziel)
  { console.log('FEHLER: Erstes Spiel startet nicht wie vorgesehen'); process.exit(1); }
// Züge von KI und Bots nachspielen (v94, v95): js/anim.js steckt in der Datei, die Auswahl
// „Animationen" steht seit v102 im Spielmenü (☰) und steht ab Werk auf „Langsam"
const A = w.eval(`(() => { closeModal(); fgBeenden && ui.fg && fgBeenden(); $('g-menu').onclick();
  const r = { wahl: $('mm-anim') ? [...$('mm-anim').querySelectorAll('[data-anim]')].map(b => b.dataset.anim).join('/') : null,
    stufe: prefs.anim, anim: typeof animSzenen === 'function' && typeof playAnim === 'function' };
  closeModal(); return r; })()`);
console.log('Nachspielen (v95):', A.anim ? 'js/anim.js da' : 'js/anim.js FEHLT', '|', A.wahl ? 'Auswahl ' + A.wahl : 'KEINE Auswahl', '|', 'ab Werk ' + A.stufe);
if (A.wahl !== 'langsam/schnell/aus' || A.stufe !== 'langsam' || !A.anim) { console.log('FEHLER: Nachspielen der KI- und Bot-Züge fehlt'); process.exit(1); }
if (errs.length) { say('FEHLER:', errs); process.exit(1); }
say('single  ok · ' + notes.length + ' Prüfungen in jsdom');
