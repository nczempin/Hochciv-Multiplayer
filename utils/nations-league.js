const { randomInt, randomUUID } = require('node:crypto');
const engine = require('../engine-adapter');

const MAX_ENTRIES = 32;

function rulesFor(version) {
    const rules = engine.forVersion(version);
    if (!version || rules.version() !== version) throw new Error('Unsupported rules edition.');
    return rules;
}

function profileMatches(event, bot) {
    return bot?.id === event.bot.id && bot.profile === event.bot.profile;
}

function create({ version, mapKey, wonders, expCivs, ranked = false, doubleHeader = false, roster }, bot) {
    if (!bot?.id || bot.accountType !== 'bot' || bot.optedIn !== true ||
        !/^[a-f0-9]{64}$/.test(bot.profile || '')) throw new Error('An opted-in bot with a frozen profile is required.');
    if (ranked !== false) throw new Error('Nations leagues must be unranked.');
    if (![wonders, expCivs, doubleHeader].every(value => typeof value === 'boolean')) throw new Error('Invalid league settings.');
    if (mapKey !== 'plaettchen') throw new Error('Nations leagues require a two-player tile map.');
    if (!Array.isArray(roster) || roster.length < 2 || roster.length > MAX_ENTRIES) throw new Error('Invalid nation roster size.');

    const rules = rulesFor(version);
    const config = { mapKey, playerCount: 2, kiCount: 0, civMode: 'fixed', turnOrder: 'pick',
        startPlayer: 0, wonders, expCivs, ranked: false, events: false, playerBots: true };
    const allowed = new Map(rules.civsFor(config).map(civ => [civ.k, civ]));
    const entries = roster.map(({ civ, ability = 'basis' }) => {
        const nation = allowed.get(civ);
        const power = nation?.abilities?.find(def => def.k === ability);
        if (!power || (nation.wo && !wonders)) throw new Error(`Unavailable nation or ability: ${civ}:${ability}`);
        return { id: `${civ}:${ability}`, civ, ability, nationName: nation.n, abilityName: power.n, botId: bot.id };
    });
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('Duplicate nation entry.');

    const id = randomUUID();
    const fixtures = [];
    for (const [index, a] of entries.entries()) {
        for (const b of entries.slice(index + 1)) {
            const pairId = randomUUID();
            const seed = randomInt(1, 2 ** 31);
            const seats = randomInt(2) ? [a.id, b.id] : [b.id, a.id];
            fixtures.push({ id: randomUUID(), pairId, seed, leg: 1, seats });
            if (doubleHeader) fixtures.push({ id: randomUUID(), pairId, seed, leg: 2, seats: seats.slice().reverse() });
        }
    }
    return { id, kind: 'nations-league', version, doubleHeader, config, bot: { id: bot.id, profile: bot.profile }, entries, fixtures };
}

/** Start positions must depend on the deal and seat, independently of the assigned nation. */
function setup(event, fixture) {
    const rules = rulesFor(event.version);
    const E = rules.getEngine();
    const entries = fixture.seats.map(id => event.entries.find(entry => entry.id === id));
    const plan = E.tilePlan(entries.map(entry => entry.civ), fixture.seed);
    const rnd = E.mapRng(fixture.seed + 12345);
    for (const seat of plan.seats) {
        const error = E.botPlaceSeat(plan, seat, rnd);
        if (error) throw new Error(error);
    }
    const players = entries.map(entry => ({ ...entry, kind: 'human',
        name: `${entry.nationName} · ${entry.abilityName}` }));
    const gameConfig = { ...event.config, seed: fixture.seed, map: E.tileMap(plan) };
    gameConfig.setup = rules.rollSetup({ players, gameConfig }, fixture.seed);
    const arena = { kind: event.kind, eventId: event.id, pairId: fixture.pairId, leg: fixture.leg,
        seed: fixture.seed, profile: event.bot.profile, seats: entries.map((entry, slot) => ({
            slot, entryId: entry.id, botId: entry.botId, civ: entry.civ, ability: entry.ability,
        })) };
    return { players, gameConfig, arena };
}

/** Completed legs can be archived immediately. A double-header scores only once both legs finish. */
function standings(event, results) {
    const byEntry = new Map(event.entries.map(entry => [entry.id, { ...entry, games: 0, points: 0, opponents: {} }]));
    for (let i = 0; i < event.fixtures.length; i += event.doubleHeader ? 2 : 1) {
        const legs = event.fixtures.slice(i, i + (event.doubleHeader ? 2 : 1));
        if (legs.some(leg => !results.get(leg.id)?.completed)) continue;
        for (const leg of legs) {
            const { seats } = results.get(leg.id);
            if (!Array.isArray(seats) || seats.length !== 2 || seats.some((seat, slot) =>
                seat.entryId !== leg.seats[slot] || typeof seat.isWinner !== 'boolean')) {
                throw new Error(`Result seats do not match fixture ${leg.id}.`);
            }
            for (const [slot, seat] of seats.entries()) {
                const entry = byEntry.get(seat.entryId);
                const opponent = seats[1 - slot].entryId;
                const points = seat.isWinner === seats[1 - slot].isWinner ? 0.5 : Number(seat.isWinner);
                entry.games++;
                entry.points += points;
                entry.opponents[opponent] = (entry.opponents[opponent] || 0) + points;
            }
        }
    }
    const rows = [...byEntry.values()];
    for (const entry of rows) entry.sonnebornBerger = Object.entries(entry.opponents)
        .reduce((sum, [id, points]) => sum + byEntry.get(id).points * points, 0);
    return rows.sort((a, b) => b.points - a.points || b.sonnebornBerger - a.sonnebornBerger || a.id.localeCompare(b.id));
}

module.exports = { create, profileMatches, setup, standings };
