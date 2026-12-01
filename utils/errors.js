/**
 * The server's errors as { code, error, args? } (CQ-32 of the code quality review). The texts are in
 * client/errors.js, shared with the page, which translates by the code (client/i18n.js ERRORS).
 *
 *   return fail('game_not_found');               → { code: 'game_not_found', error: 'Spiel nicht gefunden.' }
 *   res.status(400).json(fail('too_many_maps', 5)) → { code, error: 'Höchstens 5 eigene Karten – …', args: ['5'] }
 *
 * args may themselves be messages (an engine refusal inside custom_map); the page translates them too.
 */
const ERRORS = require('../client/errors');

/** The error for a code, its %s filled from args in order; an unknown code is a bug, so it throws. */
function fail(code, ...args) {
    const text = ERRORS[code];
    if (text == null) throw new Error(`Unbekannter Fehlercode: ${code}`);
    let i = 0;
    const error = text.replace(/%s/g, () => String(args[i++]));
    return args.length ? { code, error, args: args.map(String) } : { code, error };
}

/** Is this the error of that code? (for the few places that react to one error) */
const is = (r, code) => !!r && r.code === code;

module.exports = { fail, is, ERRORS };
