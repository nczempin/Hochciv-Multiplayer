/**
 * TEST ONLY – runs inside the server container, called by scenario.test.js (stdin → node -).
 *
 * Challenges made by players (#144) in a process of their own (its own async/service.js, so the
 * running server's game cache is not touched): A makes challenges from the replay of the match
 * GAME, B plays attempts to their end by only ending turns – the KI plays the rest. Prints the
 * checks as JSON: [[ok, name, info], …].
 *
 * Env: USER_A, NAME_A, USER_B, NAME_B, GAME.
 */
const service = require('./async/service');
const L = require('./async/logic');
const S_ = require('./utils/scenario');
const Replay = require('./utils/replay');
const { AsyncGame, Scenario, ScenarioResult } = require('./models');

const checks = [];
const ok = (cond, name, info) => checks.push([!!cond, name, info == null ? '' : String(info)]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** B ends every own turn until the attempt is over (the KI plays the others). */
async function playOut(user, id, maxMs = 120000) {
    const until = Date.now() + maxMs;
    let row;
    while (Date.now() < until) {
        row = await AsyncGame.findByPk(id);
        if (row.status !== 'playing') return row;
        const S = row.state, seat = row.data.seats.find(s => s.userId === user.id);
        const cur = S.players[S.cur];
        if (cur && seat && cur.slot === seat.slot && !S.over) {
            const r = await service.action(user, id, 'endTurn', {});
            if (r && r.error) return Object.assign(row, { actionError: r.error });
        } else await sleep(150);
    }
    return row;
}

(async () => {
    const A = { id: process.env.USER_A, username: process.env.NAME_A, accountType: 'human', termsAcceptedAt: new Date(), termsVersion: 999 };
    const B = { id: process.env.USER_B, username: process.env.NAME_B, accountType: 'human', termsAcceptedAt: new Date(), termsVersion: 999 };
    service.init({ in: () => ({ fetchSockets: async () => [] }), to: () => ({ emit: () => {} }) });

    const doc = await Replay.load(process.env.GAME);
    const frames = doc.frames;
    // a turn in round 2 or later: the empire whose turn it is, with an opponent alive
    const turn = frames.findIndex(f => f.round >= 2 && !f.over && f.players[f.cur] && f.players[f.cur].kind !== 'barbar' && !f.players[f.cur].dead);
    const seat = frames[turn].cur, startRound = frames[turn].round;
    const base = { gameId: process.env.GAME, turn, seat, kiLevel: 'leicht', name: 'Test-Challenge', description: 'Halte durch.' };

    // ── refused ──
    const code = r => (r && r.code) || JSON.stringify(r);
    ok(code(await S_.create(A, { ...base, turn: frames.length - 1, goal: { type: 'win' } })) === 'scenario_frame_over', 'create: not from the end of the game');
    ok(code(await S_.create(A, { ...base, turn: frames.length + 5, goal: { type: 'win' } })) === 'scenario_no_frame', 'create: not from a turn the replay lacks');
    ok(code(await S_.create(A, { ...base, goal: { type: 'winBy', rounds: 0 } })) === 'scenario_bad_goal', 'create: rounds 1..50');
    ok(code(await S_.create(A, { ...base, goal: { type: 'nope' } })) === 'scenario_bad_goal', 'create: an unknown goal');
    ok(code(await S_.create(A, { ...base, kiLevel: 'gott', goal: { type: 'win' } })) === 'scenario_bad_ki_level', 'create: an unknown KI level');
    ok(code(await S_.create(A, { ...base, name: '', goal: { type: 'win' } })) === 'scenario_name_length', 'create: a name is needed');
    ok(code(await S_.create(A, { ...base, seat: 99, goal: { type: 'win' } })) === 'scenario_bad_seat', 'create: an empire that is not there');
    ok(code(await S_.create(A, { ...base, gameId: '00000000-0000-4000-8000-000000000000', goal: { type: 'win' } })) === 'no_replay', 'create: a match without a replay');
    ok(code(await S_.create({ ...A, accountType: 'bot' }, { ...base, goal: { type: 'win' } })) === 'scenario_no_bots', 'create: not for bots');

    // ── survive 1 round ──
    const made = await S_.create(A, { ...base, goal: { type: 'survive', rounds: 1 } });
    ok(made.scenario && made.scenario.round === startRound && made.scenario.goal.type === 'survive', 'create: survive 1 round', JSON.stringify(made).slice(0, 200));
    const sc1 = made.scenario.id;
    const row = await Scenario.findByPk(sc1);
    const st = row.state;
    ok(st.seed === undefined && st.fixedDice === undefined && st.over === null && Array.isArray(st.log) && !st.log.length, 'stored: no dice, no end, no log');
    ok(st.players.every(p => p.name == null) && st.players[seat].kind === 'human'
        && st.players.every((p, i) => i === seat || p.kind === 'barbar' || (p.kind === 'ki' && p.kiLevel === 'leicht')), 'stored: no names, the challenger human, the rest KI');
    ok(Number.isInteger(row.seed) && row.version === doc.version && row.sourceTurn === turn, 'stored: the secret dice, the version, the source turn');
    ok(!('seed' in made.scenario) && !('state' in made.scenario), 'the entry: neither the state nor the dice');

    ok(code(await S_.info(B, sc1)) === 'scenario_not_found' && code(await S_.start(B, sc1)) === 'scenario_not_found', 'unpublished: others neither see nor play it');
    const pub = await S_.publish(A, sc1);
    ok(pub.scenario && /^[A-Z2-9]{6}$/.test(pub.scenario.code), 'publish: a 6-character code', pub.scenario && pub.scenario.code);
    const byCode = await S_.byCode(null, pub.scenario.code.toLowerCase().replace(/^(...)/, '$1-'));
    ok(byCode.scenario && byCode.scenario.id === sc1 && byCode.me === null, 'by code: for everybody, case and dash don\'t matter');
    ok(code(await S_.byCode(null, 'ABC')) === 'scenario_code_format' && code(await S_.byCode(null, 'ZZZZZZ')) === 'no_published_scenario', 'by code: a wrong code');

    const st1 = await S_.start(B, sc1);
    ok(st1.asyncId, 'start: an attempt', JSON.stringify(st1));
    let g = await AsyncGame.findByPk(st1.asyncId);
    const sc = g.data.config.scenario;
    ok(sc && sc.id === sc1 && sc.idx === seat && sc.startRound === startRound && g.state.round === startRound, 'attempt: a Korrespondenzspiel from the challenge\'s round', JSON.stringify(sc));
    const mine = g.data.seats.find(s => s.userId === B.id);
    ok(mine && mine.kind === 'human' && g.data.seats.filter(s => s.kind === 'ki').length === g.data.seats.length - 1 && g.state.players[seat].name === B.username, 'attempt: B plays the empire, KI the others');
    ok(g.state.fixedDice === row.seed && g.state.seed !== row.seed, 'attempt: the challenge\'s fixed dice, its own seed');
    const view = L.view({ ...g.data, id: g.id, status: g.status, state: g.state, seats: g.data.seats, invites: g.data.invites || [], config: g.data.config, hostUserId: g.hostUserId }, B.id);
    ok(view.state && view.state.seed === undefined && view.state.fixedDice === undefined && !('fixedDice' in view.config), 'view: neither seed nor fixed dice');
    ok((await Scenario.findByPk(sc1)).plays === 1, 'plays: counted for others');
    ok(code(await service.leave(B, st1.asyncId)) === 'challenge_resign_only' && code(await service.cancel(B, st1.asyncId)) === 'challenge_resign_only', 'attempt: no leaving, no cancelling – only resigning');

    g = await playOut(B, st1.asyncId);
    ok(g.status === 'finished' && g.state.over && g.state.over.scenario === 'won' && g.state.over.how === 'Challenge geschafft – überlebt', 'survive: ends after the round, won', JSON.stringify(g.state.over) + ' ' + g.status + ' ' + (g.actionError || ''));
    await sleep(300);
    const r1 = await ScenarioResult.findOne({ where: { scenarioId: sc1, userId: B.id } });
    ok(r1 && r1.finished && r1.won && r1.rounds === 1 && r1.gameId, 'result: won, 1 round, the match', JSON.stringify(r1 && r1.toJSON()));

    // ── win within 1 round: time runs out; starting again resigns the running attempt ──
    const sc2 = (await S_.create(A, { ...base, name: 'Blitzsieg', goal: { type: 'winBy', rounds: 1 } })).scenario.id;
    await S_.publish(A, sc2);
    const first = await S_.start(B, sc2);
    const again = await S_.start(B, sc2);
    ok(first.asyncId && again.asyncId && first.asyncId !== again.asyncId, 'start again: a new attempt');
    await sleep(300);
    const resigned = await ScenarioResult.findOne({ where: { asyncId: first.asyncId } });
    ok(resigned && resigned.finished && !resigned.won, 'start again: the running attempt is resigned, a loss', JSON.stringify(resigned && resigned.toJSON()));
    g = await playOut(B, again.asyncId);
    ok(g.status === 'finished' && g.state.over && g.state.over.scenario === 'lost' && g.state.over.how === 'Challenge verloren – die Zeit ist um'
        && Array.isArray(g.state.over.winners) && g.state.over.winners.length && !g.state.over.winners.includes(seat), 'winBy: the time is up – lost, a KI named winner', JSON.stringify(g.state.over));

    // ── leaderboard ──
    const info = await S_.info(B, sc1);
    ok(info.list.length === 1 && info.list[0].userId === B.id && info.list[0].won && info.me.best.rank === 1 && info.me.attempts === 1 && !info.me.own,
        'leaderboard: B first, B\'s best', JSON.stringify(info.list));
    ok(info.scenario.source && info.scenario.source.gameId === process.env.GAME, 'info: links the source turn while the replay is kept');
    const info2 = await S_.info(B, sc2);
    ok(info2.list.length === 1 && !info2.list[0].won && info2.me.attempts === 2, 'leaderboard: each player once, the best attempt', JSON.stringify(info2.list));
    const ownStart = await S_.start(A, sc1);
    ok(ownStart.asyncId && (await Scenario.findByPk(sc1)).plays === 1, 'plays: the author\'s attempts don\'t count');
    await service.resign(A, ownStart.asyncId);

    const listed = await S_.list(A);
    ok(listed.scenarios.length === 2 && listed.max === S_.MAX_SCENARIOS, 'list: the own challenges');
    const unp = await S_.unpublish(A, sc2);
    ok(unp.scenario && unp.scenario.code === null && code(await S_.info(B, sc2)) === 'scenario_not_found', 'unpublish: gone for others');
    ok(code(await S_.remove(B, sc1)) === 'scenario_not_found', 'delete: only the author');

    // ── browser, favourites, reports (PR 2) ──
    const ids = r => (r.scenarios || []).map(s => s.id);
    const byA = await S_.browse(null, { q: A.username });
    ok(ids(byA).join() === sc1 && byA.scenarios[0].author === A.username && !('seed' in byA.scenarios[0]) && !('state' in byA.scenarios[0]) && byA.moderator === false,
        'browse: published only, found by the author, no state or dice', JSON.stringify(ids(byA)));
    ok(ids(await S_.browse(null, { q: 'Test-Chall' })).includes(sc1) && !ids(await S_.browse(null, { q: 'Blitzsieg' })).includes(sc2), 'browse: by name; unpublished ones not');
    ok(ids(await S_.browse(null, { q: A.username, goal: 'survive' })).join() === sc1 && !ids(await S_.browse(null, { q: A.username, goal: 'winBy' })).length, 'browse: the goal filter');
    ok(code(await S_.browse(null, { only: 'favorites' })) === 'scenario_login_needed', 'browse: favourites need a login');
    const f1 = await S_.setFavorite(B, sc1, true), f2 = await S_.setFavorite(B, sc1, true);
    ok(f1.fav && f1.favorites === 1 && f2.favorites === 1, 'favourite: counted once', JSON.stringify([f1, f2]));
    await S_.setFavorite(A, sc1, true);
    ok(ids(await S_.browse(B, { only: 'favorites' })).includes(sc1) && (await S_.browse(B, { q: A.username })).scenarios[0].fav === true, 'favourite: in B\'s favourites, flagged');
    ok(code(await S_.setFavorite(B, sc2, true)) === 'scenario_unpublished', 'favourite: not of an unpublished challenge');
    const infoF = await S_.info(B, sc1);
    ok(infoF.me.fav === true && infoF.scenario.favorites === 2, 'info: the favourite and the count', JSON.stringify([infoF.me.fav, infoF.scenario.favorites]));
    const reports = require('./utils/reports');
    const { Report } = require('./models');
    const rep = await reports.reportScenario({ scenario: await S_.forReport(sc1), reporter: B, reason: 'Test' });
    ok(rep.ok, 'report: B reports the challenge', JSON.stringify(rep));
    ok(code(await reports.reportScenario({ scenario: await S_.forReport(sc1), reporter: B, reason: 'again' })) === 'scenario_reported'
        && code(await reports.reportScenario({ scenario: await S_.forReport(sc1), reporter: A, reason: '' })) === 'cannot_report_own_scenario'
        && code(await reports.reportScenario({ scenario: await S_.forReport(sc2), reporter: B, reason: '' })) === 'scenario_unpublished', 'report: once, not one\'s own, not unpublished');
    const rrow = await Report.findOne({ where: { kind: 'scenario', sourceId: sc1, reporterId: B.id } });
    ok(rrow && rrow.reportedId === A.id && rrow.message.code === pub.scenario.code && rrow.context.goal.type === 'survive' && rrow.reason === 'Test', 'report: stored with name, code and goal');
    ok((await S_.adminUnpublish({ username: 'test-admin' }, sc1)).ok && !ids(await S_.browse(null, { q: A.username })).length
        && code(await S_.info(B, sc1)) === 'scenario_not_found' && (await S_.info(A, sc1)).scenario, 'admin: out of the browser, still the author\'s');

    // ── editor (PR 3): changes to the turn, checked on the server ──
    const Edit = require('./client/scenario-edit');
    const lib = S_.engineLib(doc.version);
    const F = frames[turn];
    const cap = F.cities.find(c => c.owner === seat && c.cap);
    const try1 = e => Edit.applyOne(JSON.parse(JSON.stringify(F)), e, lib);
    let site = null;
    for (let r = 0; r < F.map.rows.length && !site; r++)
        for (let c = 0; c < F.map.rows[r].length && !site; c++) if (!try1({ t: 'city', r, c, owner: seat, pop: 4 })) site = [r, c];
    let sea = null;
    for (let r = 0; r < F.map.rows.length && !sea; r++) { const c = [...F.map.rows[r]].indexOf('M'); if (c >= 0) sea = [r, c]; }
    const other = F.players.findIndex((p, i) => i !== seat && p.kind !== 'barbar' && !p.dead);
    const tech = lib.TECHS.find(t => t.age === 1 && !F.players[seat].techs[t.k] && (!lib.techActive || lib.techActive(F, t)));
    const ed = edits => S_.create(A, { ...base, name: 'Bearbeitet', goal: { type: 'survive', rounds: 1 }, edits });
    ok(code(await ed('x')) === 'scenario_bad_edit' && code(await ed([{ t: 'nope' }])) === 'scenario_bad_edit'
        && code(await ed(Array(301).fill({ t: 'armyDel', id: -1 }))) === 'scenario_edit_too_many', 'editor: no list, an unknown change, too many');
    ok(code(await ed([{ t: 'cityDel', id: cap.id }])) === 'scenario_edit_capital' && code(await ed([{ t: 'cityOwner', id: cap.id, owner: other }])) === 'scenario_edit_capital', 'editor: capitals stay');
    ok(!sea || code(await ed([{ t: 'city', r: sea[0], c: sea[1], owner: seat, pop: 1 }])) === 'scenario_edit_site', 'editor: no city on the sea', sea);
    ok(code(await ed([{ t: 'res', owner: other, sci: 1, food: 1, coins: 1 }])) === 'scenario_edit_res_turn', 'editor: stock only for the empire whose turn it is');
    ok(code(await ed([{ t: 'tech', owner: seat, k: 'singularitaet', on: true }])) === 'scenario_bad_edit', 'editor: not the Singularity');
    ok(site, 'editor: a free site for a city', site);
    const cityId = F.nextId, armyId = F.nextId + 1;
    const list = [
        { t: 'city', r: site[0], c: site[1], owner: seat, pop: 4 },
        { t: 'army', r: site[0], c: site[1], owner: seat },
        { t: 'cityPop', id: cityId, pop: 6 },
        { t: 'tech', owner: seat, k: tech.k, on: true },
        { t: 'res', owner: seat, sci: 50, food: 40, coins: 30 },
    ];
    ok(code(await ed([list[0], { t: 'city', r: site[0], c: site[1] + 1, owner: seat, pop: 1 }])) === 'scenario_edit_city_near'
        || code(await ed([list[0], { t: 'city', r: site[0], c: site[1] + 1, owner: seat, pop: 1 }])) === 'scenario_edit_site', 'editor: no city next to another');
    const edited = await ed(list);
    ok(edited.scenario && edited.scenario.edits === list.length, 'editor: saved, the changes counted', JSON.stringify(edited).slice(0, 300));
    if (edited.scenario) {
        const er = await Scenario.findByPk(edited.scenario.id), es = er.state, me = es.players[seat];
        const city = es.cities.find(c => c.id === cityId), army = es.armies.find(a => a.id === armyId);
        ok(city && city.owner === seat && city.pop === 6 && army && army.r === site[0] && army.c === site[1] && army.mp > 0, 'editor: the city and the army, ready to move', JSON.stringify({ city, army }));
        ok(me.techs[tech.k] && me.res.sci === 50 && me.res.food === 40 && me.res.coins === 30, 'editor: the technology and the stock', tech.k);
        ok(es.seed === undefined && es.fixedDice === undefined && !es.log.length && es.nextId === F.nextId + 2 && er.edits === list.length, 'editor: no dice, no log, ids go on');
        await S_.remove(A, edited.scenario.id);
    }

    // ── accounts ──
    await S_.mergeUser(B.id, { id: A.id, username: A.username });
    ok(await ScenarioResult.count({ where: { userId: B.id } }) === 0 && await ScenarioResult.count({ where: { userId: A.id } }) >= 3, 'merge: the attempts move over');
    ok((await Scenario.findByPk(sc1)).favorites === 1 && await require('./models').ScenarioFavorite.count({ where: { scenarioId: sc1 } }) === 1, 'merge: a favourite both had counts once');
    await S_.removeUser(A.id);
    ok(await Scenario.count({ where: { id: [sc1, sc2] } }) === 0 && await ScenarioResult.count({ where: { scenarioId: [sc1, sc2] } }) === 0, 'delete account: the challenges go with their attempts');

    for (const id of [st1.asyncId, first.asyncId, again.asyncId, ownStart.asyncId]) service.evict(id);
    console.log(JSON.stringify(checks));
    process.exit(0);
})().catch(e => { console.log(JSON.stringify([[false, 'play-scenario', e.stack]])); process.exit(0); });
