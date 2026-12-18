'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculateMMR } = require('../../utils/mmr');
const { finalPoints } = require('../../utils/score');

const player = (id, mmr, points, isWinner) => ({ dbUserId: id, mmr, points, isWinner });
const shifts = players => calculateMMR(players).map(p => p.mmrChange);

test('a ranked win earns the same MMR at every score margin', () => {
    for (const [winner, loser] of [[12, 50], [31, 29], [80, 10], [200, 1]]) {
        const points = finalPoints({ total: winner }, true);
        assert.deepEqual(shifts([
            player('winner', 1000, points, true),
            player('loser', 1000, loser, false),
        ]), [8, -8]);
    }
});

test('the favorite gains less for a win and loses more for an upset', () => {
    assert.deepEqual(shifts([
        player('favorite', 1199, 62, true),
        player('underdog', 975, 29, false),
    ]), [3, -3]);
    assert.deepEqual(shifts([
        player('favorite', 1199, 29, false),
        player('underdog', 975, 62, true),
    ]), [-13, 13]);
});

test('a pair without a flagged winner still compares points and draws on equal points', () => {
    assert.deepEqual(shifts([
        player('a', 1000, 20, false),
        player('b', 1000, 100, false),
    ]), [-8, 8]);
    assert.deepEqual(shifts([
        player('a', 1200, 20, false),
        player('b', 1000, 20, false),
    ]), [-4, 4]);
});

test('the first flagged winner retains precedence when both seats won', () => {
    assert.deepEqual(shifts([
        player('a', 1000, 20, true),
        player('b', 1000, 20, true),
    ]), [8, -8]);
    assert.deepEqual(shifts([
        player('a', 1000, 20, true),
        player('b', 1000, 100, true),
    ]), [8, -8]);
});

test('multiplayer placements use pairwise outcomes and fixed normalized K', () => {
    assert.deepEqual(shifts([
        player('winner', 1000, 40, true),
        player('second', 1000, 30, false),
        player('third', 1000, 20, false),
        player('fourth', 1000, 10, false),
    ]), [12, 4, -4, -12]);
    assert.deepEqual(shifts([
        player('winner', 1000, 400, true),
        player('second', 1000, 40, false),
        player('third', 1000, 20, false),
        player('fourth', 1000, 10, false),
    ]), [12, 4, -4, -12]);
    assert.deepEqual(shifts([
        player('joint winner A', 1000, 100, true),
        player('joint winner B', 1000, 80, true),
        player('third', 1000, 10, false),
        player('fourth', 1000, 10, false),
    ]), [12, 4, -8, -8]);
});

test('the rating floor reports the actual booked change', () => {
    const [loser, winner] = calculateMMR([
        player('loser', 5, 0, false),
        player('winner', 5, 300, true),
    ]);
    assert.deepEqual(loser, { dbUserId: 'loser', oldMmr: 5, mmrChange: -5, newMmr: 0 });
    assert.deepEqual(winner, { dbUserId: 'winner', oldMmr: 5, mmrChange: 8, newMmr: 13 });
});
