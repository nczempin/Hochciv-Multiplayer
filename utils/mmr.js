/**
 * Calculates the new MMR for players with pairwise Elo and a fixed K-factor.
 * @param {Array<{ dbUserId: string, mmr: number, points: number, isWinner: boolean }>} players
 * @returns {Array<{ dbUserId: string, oldMmr: number, mmrChange: number, newMmr: number }>}
 */
function calculateMMR(players) {
    const results = players.map(p => ({
        ...p,
        mmrChange: 0
    }));

    const N = players.length;
    if (N <= 1) return results;

    // Keep the existing normalization across multiplayer match sizes.
    const K = 16 * (2 / N);
    for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
            const A = results[i];
            const B = results[j];

            // Expected win chance (standard Elo)
            const E_A = 1 / (1 + Math.pow(10, (B.mmr - A.mmr) / 400));
            const E_B = 1 - E_A;

            // Actual outcome score
            let S_A = 0.5;
            let S_B = 0.5;
            
            if (A.isWinner && !B.isWinner) {
                S_A = 1; S_B = 0;
            } else if (B.isWinner && !A.isWinner) {
                S_A = 0; S_B = 1;
            } else if (N > 2 && !A.isWinner && !B.isWinner) {
                // In multiplayer, points order the remaining places. A shared win is a tie.
                if (A.points > B.points) { S_A = 1; S_B = 0; }
                else if (A.points < B.points) { S_A = 0; S_B = 1; }
            }

            A.mmrChange += K * (S_A - E_A);
            B.mmrChange += K * (S_B - E_B);
        }
    }

    // MMR never drops below 0; mmrChange is the shift that is actually booked (5 MMR − 12 → −5)
    return results.map(r => {
        const newMmr = Math.max(0, r.mmr + Math.round(r.mmrChange));
        return { dbUserId: r.dbUserId, oldMmr: r.mmr, mmrChange: newMmr - r.mmr, newMmr };
    });
}

module.exports = { calculateMMR };
