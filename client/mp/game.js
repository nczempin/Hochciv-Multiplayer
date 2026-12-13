/**
 * The patches of the game's own functions (Hochciv's ui.js): moves go to the server, and its
 * screens show the state the server sends – after mp.js (CQ-16).
 */
// --- Monkey Patch redraw() to fix army reference sync bug ---
// When the server sends a new state, the S.armies array contains completely new objects.
// If the UI is currently tracking an army (ui.army) for movement, the reference equality 
// check (!S.armies.includes(ui.army)) in the vanilla redraw() will falsely fail and clear the selection.
// We intercept redraw() to proactively restore the reference using the army ID.
const originalRedraw = window.redraw;
if (originalRedraw) {
    window.redraw = function () {
        if (typeof ui !== 'undefined' && ui && ui.army && typeof S !== 'undefined' && S && S.armies) {
            const freshArmy = S.armies.find(a => a.id === ui.army.id);
            if (freshArmy) ui.army = freshArmy;
        }
        return originalRedraw.apply(this, arguments);
    };
}

// ── Monkey Patch closeModal(): after "since your last turn", the turn goes on ──
// The popup comes before the game's turn-start dialogs (food, free pick …). However it is
// closed – "Weiter", ✕ or a tap beside it – those follow.
const originalCloseModal = window.closeModal;
if (originalCloseModal) {
    window.closeModal = function () {
        const r = originalCloseModal.apply(this, arguments);
        const after = MP._afterSummary;
        if (after) { MP._afterSummary = null; setTimeout(after, 0); }
        return r;
    };
}

// ── Monkey Patch techModal() / modal(): remember whether the tech tree is open ──
// MP.applyState redraws it from the server's state (MP.refreshTechModal). Any other modal
// replaces it in the same overlay, so that one clears the mark.
const originalTechModal = window.techModal, originalModal = window.modal;
if (originalTechModal && originalModal) {
    let drawingTechs = false;
    window.modal = function () {
        if (!drawingTechs) MP._techOpen = false;
        return originalModal.apply(this, arguments);
    };
    window.techModal = function () {
        drawingTechs = true;
        try { return originalTechModal.apply(this, arguments); } finally { drawingTechs = false; MP._techOpen = true; }
    };
}

// ── Monkey Patch logHtml() / logSince(): the game log in the player's language ─
// The server writes it in German; client/logtext.js puts each line together again (Protokoll,
// "since your last turn", the turn's log and its battle toast).
for (const name of ['logHtml', 'logSince']) {
    const original = window[name];
    if (typeof original !== 'function' || typeof LOGTEXT === 'undefined') continue;
    window[name] = name === 'logHtml'
        ? function (entries, ...rest) {
            if (!MP.active) return original.call(this, entries, ...rest);
            const localized = LOGTEXT.entries(entries);
            const batchLog = typeof S !== 'undefined' && S && Array.isArray(S.batchLog) ? S.batchLog : null;
            return batchLog && batchLog.length
                ? LOGTEXT.renderWithBatchTimes(localized, batchLog, chunk => original.call(this, chunk, ...rest))
                : original.call(this, localized, ...rest);
        }
        : function () { const r = original.apply(this, arguments); return MP.active ? LOGTEXT.entries(r) : r; };
}

// ── Monkey Patch logModal(): opt-in batch submission timestamps toggle ────────
const originalLogModal = window.logModal;
if (typeof originalLogModal === 'function' && typeof LOGTEXT !== 'undefined') {
    window.logModal = function () {
        const r = originalLogModal.apply(this, arguments);
        if (MP.active) {
            const body = $('ov-body');
            if (body && !$('mp-log-batch-wrap')) {
                const wrap = document.createElement('label');
                wrap.id = 'mp-log-batch-wrap';
                wrap.className = 'mp-log-batch-toggle';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.id = 'mp-log-batch-ts';
                cb.checked = LOGTEXT.showBatchTimes();
                cb.onchange = () => {
                    LOGTEXT.setShowBatchTimes(cb.checked);
                    const prevScroll = body.scrollTop;
                    const hadFocus = document.activeElement === cb;
                    window.logModal.apply(this, arguments);
                    const nb = $('ov-body');
                    if (nb) nb.scrollTop = prevScroll;
                    if (hadFocus) {
                        const ncb = $('mp-log-batch-ts');
                        if (ncb) ncb.focus({ preventScroll: true });
                    }
                };
                wrap.appendChild(cb);
                wrap.appendChild(document.createTextNode(' ' + TX('Batch-Zeitstempel anzeigen')));
                body.insertBefore(wrap, body.firstChild);
            }
        }
        return r;
    };
}

// ── Monkey Patch saveGame(): the local single-player save is not ours ──────────
// The game saves S as its local game ('hochciv.save') on every redraw. A multiplayer game (live,
// Korrespondenzspiel, watching, replay) would overwrite the player's own local game with it – and
// "Weiterspielen" in the menu would then open the multiplayer state as a local game.
const originalSaveGame = window.saveGame;
if (originalSaveGame) {
    window.saveGame = function () {
        if (MP.active) return;
        return originalSaveGame.apply(this, arguments);
    };
}

// ── The analysis board (v115) of an ended game ──────────────────────────────
// The end screen's „Analysebrett" (the game's end.js) opens it once the server has sent the game's
// record with the ended state (S.hist, engine-adapter.js). On the board every seat is played here,
// on this device: its moves and „Zug beenden" never go to the server (ACTIONS, the turn button),
// and the server's updates of the ended game do not replace the board's state (MP.applyState).
MP.onBoard = () => typeof anAktiv === 'function' && anAktiv();
/** Close the board without going back to the end screen (another screen, another game). */
MP.leaveBoard = function () {
    if (!MP.onBoard()) return;
    S = anSchliessen();
    document.body.classList.remove('an');
    const panel = $('an-panel');
    if (panel) panel.hidden = true;
};
// The board's list of steps and its ⏮ ◀ ▶ ⏭ ✕ sit where the chat button and the player list are:
// those are for the running game and step aside while the board is open
(function () {
    const style = document.createElement('style');
    style.textContent = 'body.an #mp-chat, body.an #mp-players-container, body.an #mp-next-game, body.an .mp-waiting-toast { display: none !important; }';
    document.head.appendChild(style);
})();
const originalShowScreen = window.show;
if (originalShowScreen) {
    window.show = function (id) {
        if (id !== 'screen-game') MP.leaveBoard();
        return originalShowScreen.apply(this, arguments);
    };
}

// ── Monkey Patch gameOver(): player names (with profile links) under the engine's result ──
const originalGameOver = window.gameOver;
if (originalGameOver) {
    window.gameOver = function () {
        const r = originalGameOver.apply(this, arguments);
        if (MP.active) {
            // "Zurück zum Menü" deletes the local game ('hochciv.save') – here it only leaves
            const menu = $('go-menu');
            if (menu) menu.onclick = () => MP.leaveToMenu();
            MP.addGameOverPlayers();
            MP.addRematch();
            if (MP.lastStats && typeof STATS !== 'undefined') STATS.addToEndScreen(MP.lastStats);
            if (MP.lastRecord && typeof REPLAY !== 'undefined') REPLAY.addToEndScreen(MP.lastRecord);
            // a weekly challenge attempt: compare it with the week's best (client/challenge.js)
            if (MP.lastRecord && typeof CHALLENGE !== 'undefined') CHALLENGE.addToEndScreen(MP.lastRecord);
            MP.updatePlayerList();
            MP.setTurnClock(null);
        }
        // full screen: "<name> gewinnt das Spiel", then the end screen above (client/victory.js)
        if (typeof VICTORY !== 'undefined') VICTORY.play();
        return r;
    };
}

// ── Monkey Patch automatic turns ────────────────────────────────────────────
// ui.js plays bot / KI turns locally (startGameScreen → runBots, afterAutoTurn). In a
// multiplayer game the server plays them and pushes the result via 'state:update', so
// running them here as well would desync the client.
const originalRunBots = window.runBots;
if (originalRunBots) {
    window.runBots = function () {
        if (MP.active && !MP.onBoard()) {
            if (typeof S !== 'undefined' && S && S.over) return gameOver();
            if (MP.isMyTurn()) return humanTurnStart();
            MP.syncTurnBlocker();
            return redraw();
        }
        return originalRunBots.apply(this, arguments);
    };
}
// A tap on the map ends the scene or battle on screen (ui.js) – in multiplayer it skips
// everything that is still queued as well (MP.skipScenes)
for (const name of ['endAnim', 'endCombat']) {
    const original = window[name];
    if (typeof original !== 'function') continue;
    window[name] = function () {
        const running = typeof ui !== 'undefined' && ui && (name === 'endAnim'
            ? ui.anim && ui.anim.i < ui.anim.szenen.length
            : ui.combat && ui.combat.i < ui.combat.kaempfe.length);
        if (MP.active && running) MP.skipScenes();
        return original.apply(this, arguments);
    };
}
const originalHumanTurnStart = window.humanTurnStart;
if (originalHumanTurnStart) {
    window.humanTurnStart = function () {
        // Only open the turn-start dialogs (food, free pick …) for the player whose turn it is.
        if (MP.active && !MP.onBoard() && typeof S !== 'undefined' && S && !S.over && !MP.isMyTurn()) {
            MP.syncTurnBlocker();
            return redraw();
        }
        // What the others did plays first (client/scenes.js) – the turn starts after it
        if (MP.active && MP.scenesBusy) {
            MP.afterScenes = () => window.humanTurnStart();
            return redraw();
        }
        // "Since your last turn" pops up first; the game's turn-start dialogs follow when it closes
        const self = this, args = arguments;
        if (MP.active && MP.summaryBeforeTurn(() => originalHumanTurnStart.apply(self, args))) return redraw();
        return originalHumanTurnStart.apply(this, arguments);
    };
}

// ── Monkey Patch Marathon draft (v83) ───────────────────────────────────────
// The server holds the draft and plays the KI picks. Locally we only draw it; a click
// goes to the server, which answers every client with 'draft:update' – and with
// 'game:start' once the last ability is picked (so there is no "Spiel beginnen" here).
MP.draftMine = function () {
    if (typeof draftState === 'undefined' || !draftState || !draftState.V) return -1;
    return draftState.V.players.findIndex(p => p.slot === MP.lobbyIndex);
};
const originalDrawDraft = window.drawDraft;
if (originalDrawDraft) {
    window.drawDraft = function () {
        const out = originalDrawDraft.apply(this, arguments);
        if (MP.active && draftState && draftState.D) {
            const D = draftState.D;
            const cur = D.at < D.order.length ? D.order[D.at] : null;
            const mine = cur != null && cur === MP.draftMine();
            $('dr-go').hidden = true;
            if (!mine) $('dr-pool').querySelectorAll('[data-ab]').forEach(b => { b.disabled = true; });
            const note = $('dr-note');
            if (cur == null) {
                note.innerHTML += ' ' + TX('Das Spiel startet …');
            } else if (mine) {
                note.innerHTML = `<b>${TX('Du bist dran!')}</b> ` + note.innerHTML;
            } else {
                const seat = MP.players.find(x => x.index === draftState.V.players[cur].slot);
                note.innerHTML = TX('Warte auf %s …', `<b>${seat ? escHtml(seat.name) : TX('andere Spieler')}</b>`) + ' ' + note.innerHTML;
            }
        }
        return out;
    };
}
const originalDraftChoose = window.draftChoose;
if (originalDraftChoose) {
    window.draftChoose = function (id) {
        if (MP.active) {
            const D = draftState && draftState.D;
            if (!D || D.at >= D.order.length) return;
            if (D.order[D.at] !== MP.draftMine()) return toast(TX('Du bist nicht am Zug!'));
            $('dr-pool').querySelectorAll('[data-ab]').forEach(b => { b.disabled = true; });
            const done = res => { if (res && res.error) { toast(TXS(res)); drawDraft(); } };
            if (MP.asyncId) MP.socket.emit('async:draft', { id: MP.asyncId, abilityId: id }, done);
            else MP.socket.emit('draft:pick', { id }, done);
            return;
        }
        return originalDraftChoose.apply(this, arguments);
    };
}

// ── Monkey Patch Engine Actions ─────────────────────────────────────────────
// The game shows its screens for the player who looks at them (viewer in ui.js) – here that is
// always the own empire, also during other players' turns (e.g. the tech tree).
// Spectators (playerIndex -1) see the screens of the player on turn, as in a local game.
if (typeof viewerHook !== 'undefined') viewerHook = () => (MP.active && Number.isInteger(MP.playerIndex) && MP.playerIndex >= 0 ? MP.playerIndex : null);
// A game without that (v83, only for Korrespondenzspiele started on it) would show the tree of the
// player on turn – there "Forschen" stays blocked while it is not your turn (CSS below).
else document.documentElement.classList.add('mp-no-viewer');

const ACTIONS = {
    doResearch: (state, pi, tech) => ({ type: 'research', params: { tech } }),
    useFreeTech: (state, pi, tech) => ({ type: 'freeTech', params: { tech } }),
    useFreePick: (state, pi, tech) => ({ type: 'freePick', params: { tech } }),
    useBackPick: (state, pi, tech) => ({ type: 'backPick', params: { tech } }),
    copyTech: (state, pi, tech, mode) => ({ type: 'copyTech', params: { tech, mode } }),
    foundCity: (state, pi, r, c) => ({ type: 'foundCity', params: { r, c } }),
    growCity: (state, pi, city, mode) => ({ type: 'growCity', params: { cityId: city.id, mode } }),
    sacrifice: (state, pi, city) => ({ type: 'sacrifice', params: { cityId: city.id } }),
    buildArmy: (state, pi, city) => ({ type: 'buildArmy', params: { cityId: city.id } }),
    moveArmy: (state, army, r, c) => ({ type: 'moveArmy', params: { armyId: army.id, r, c } }),
    buyPower: (state, pi, n) => ({ type: 'buyPower', params: { n } }),
    buildRoad: (state, pi, r, c, target) => ({ type: 'buildRoad', params: { r, c, target } }),
    buyTile: (state, pi, r, c) => ({ type: 'buyTile', params: { r, c } }),          // Kolonialismus up to v100
    claimTile: (state, pi, r, c) => ({ type: 'claimTile', params: { r, c } }),      // Kolonialismus since v103
    collectIncomeNow: (state, pi) => ({ type: 'collectIncomeNow', params: {} }),     // China since v111
    coverPop: (state, pi, kind, amount) => ({ type: 'coverPop', params: { kind, amount } }),
    uncoverPop: (state, pi, kind, amount) => ({ type: 'uncoverPop', params: { kind, amount } }),
    buildWonder: (state, pi, city, wonder) => ({ type: 'buildWonder', params: { cityId: city.id, wonder } }),
    nuke: (state, pi, r, c) => ({ type: 'nuke', params: { r, c } })
};

for (const [fnName, makePayload] of Object.entries(ACTIONS)) {
    const orig = window[fnName];
    if (!orig) continue; // safety check
    window[fnName] = function (state, ...args) {
        // Only actions on the live state go to the server. The game also runs them on throwaway
        // copies to plan (growAllPlan prices "Alle Städte wachsen" when Fähigkeiten opens) –
        // sending those made every city grow just by opening the sheet.
        if (MP.active && state === S && !MP.onBoard()) {
            if (MP.spectator) return TX('Du schaust nur zu.');
            const pi = fnName === 'moveArmy' ? args[0].owner : args[0];
            if (pi !== MP.playerIndex) return TX('Du bist nicht am Zug (oder nicht deine Armee).');

            // 1) Test local execution for validation / Optimistic UI
            const err = orig(state, ...args);
            if (err) return err;

            // 2) Validation passed, send command definitively to authoritative server
            MP.sendAction(makePayload(state, ...args));
            return null;
        }
        return orig(state, ...args);
    };
}

// ── Monkey Patch Turn Button ────────────────────────────────────────────────
const patchTurnButton = setInterval(() => {
    const aEnd = $('a-end');
    if (aEnd && aEnd.onclick) {
        clearInterval(patchTurnButton);
        const origEnd = aEnd.onclick;
        aEnd.onclick = () => {
            if (MP.active && !MP.onBoard()) {
                if (!S || S.over) return;
                if (MP.spectator) return toast(TX('Du schaust nur zu.'));
                if (!MP.isMyTurn()) return toast(TX('Du bist nicht am Zug!'));
                if (typeof ui !== 'undefined' && ui.botLock) return;
                // Hard block from ui.js (v80+): an army still standing in a city prevents
                // ending the turn – the server rejects it too.
                if (typeof blockingIssues === 'function') {
                    const stop = blockingIssues(S, S.cur);
                    if (stop.length) return toast(stop[0]);
                }
                // Once per turn (round:player of this game): sent – further taps wait for the server
                // and send nothing (a second endTurn could end the next turn, once the KI turns
                // in between have come back round). A click on the bar while the dialog is open
                // is no confirmation, only the dialog's own "Zug beenden" is.
                const key = (MP.asyncId || MP.joinCode || '') + ':' + S.round + ':' + S.cur;
                if (MP.endTurnSent === key) return toast(TX('Warte auf Server...'));
                if ($('end-ok') && $('overlay').classList.contains('show')) return;
                // Ask once per turn, as the game does (turns.js endHumanTurn). Since v109 a dialog
                // ("Zug beenden?": what is left and what it could still buy, open free actions);
                // its "Zug beenden" comes back here. Older versions: a toast, tap again.
                const warn = pendingWarnings(S, S.cur);
                const rest = typeof unspent === 'function' && typeof endTurnAsk === 'function' && !ui.fg
                    ? unspent(S, S.cur) : { kaufbar: [], frei: [] };
                if ((warn.length || rest.kaufbar.length || rest.frei.length) && MP.endConfirmed !== key) {
                    if (typeof endTurnAsk !== 'function') {
                        MP.endConfirmed = key;
                        return toast(warn[0] + ' ' + TX('Nochmal tippen zum Bestätigen.'));
                    }
                    endTurnAsk(warn, rest);
                    const ok = $('end-ok');
                    if (ok) ok.onclick = () => { MP.endConfirmed = key; closeModal(); aEnd.onclick(); };
                    return;
                }
                if ($('end-ok') && $('overlay').classList.contains('show')) closeModal();
                ui.confirmedEnd = false; ui.army = null; ui.sel = null; ui.mode = null;
                closeSheet();

                MP.endTurnSent = key;
                MP.sendAction({ type: 'endTurn', params: { round: S.round } }, res => {
                    if (!res || !res.error) return;
                    if (MP.endTurnSent === key) MP.endTurnSent = null;     // refused: may try again
                    if (!MP.asyncId && res.code !== 'turn_already_ended') toast(TXS(res));
                });
                toast(TX('Warte auf Server...'));
            } else {
                origEnd();
            }
        };
    }
}, 100);
