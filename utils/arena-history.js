const { Op } = require('sequelize');

const kinds = ['ladder', 'tournament', 'nations-league'];
const filters = ['all', 'arena', 'manual', ...kinds];

function query(value) {
    return filters.includes(value) ? value : 'all';
}

function matches(filter, arena) {
    if (filter === 'all') return true;
    if (filter === 'arena') return !!arena;
    if (filter === 'manual') return !arena;
    return arena?.kind === filter;
}

function where(filter) {
    if (filter === 'all') return {};
    if (filter === 'arena') return { arena: { [Op.ne]: null } };
    if (filter === 'manual') return { arena: { [Op.is]: null } };
    return { arena: { [Op.contains]: { kind: filter } } };
}

module.exports = { query, matches, where };
