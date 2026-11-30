/**
 * Join codes – the one generator for live games (sessions.js) and async games (async/service.js),
 * CQ-19 of the code quality review.
 */
const crypto = require('crypto');

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I confusion

const randomCode = length => {
    let code = '';
    for (let i = 0; i < length; i++) code += CHARS[crypto.randomInt(CHARS.length)];
    return code;
};

/** A code of `length` characters for which `taken(code)` is false. */
function joinCode(length, taken = () => false) {
    let code;
    do code = randomCode(length); while (taken(code));
    return code;
}

/** The same with an asynchronous `taken` (e.g. a database lookup). */
async function joinCodeAsync(length, taken) {
    let code;
    do code = randomCode(length); while (await taken(code));
    return code;
}

module.exports = { joinCode, joinCodeAsync, CHARS };
