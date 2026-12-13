[← Documentation](../README.md)

# Languages

Everything this server adds follows the game's language buttons (🇩🇪/🇬🇧): menus, lobby, Korrespondenzspiele, player profile, login, account and admin pages, and the messages the server sends back.

## How it works

German is the source text and the key; the English is in the table `EN` in `client/i18n.js` – the same scheme as the game's own `T()`.

| Where | Function |
|---|---|
| `mp.js` and the other game-page scripts | `TX('…')` |
| account page (`client/account.js`) | `tx('…')` for texts, `txs()` for server messages |
| server messages shown in the client | `HC_I18N.tr(msg)` |

The server's errors come as `{ code, error, args? }` ([REST API](../reference/rest-api.md)): `code` is a fixed name, `error` its German text from `client/errors.js` (loaded before `client/i18n.js` as `window.MP_ERRORS`), with its `%s` filled from `args`. `HC_I18N.tr()` takes the whole object (or the `Error` that `MPUtil.api` throws, which carries `code` and `args`): English is `ERRORS[code]` in `client/i18n.js`, the `args` translated too (`rule` – the engine's refusal – is just its `args[0]`). Pass the object, not `.error`; a text without a code is still translated by the table.

Numbers and names inside other server messages stay as they are; the rest is translated by the table.

`client/i18n.js` is loaded on the game page before `profile.js` and `mp.js` (see `inject.js`), on the account and admin pages (`client/account.html`, `client/admin.html`) and the portal page (`client/index.html`).

## Adding a text

1. Write the German text in the code, wrapped in `TX()` / `tx()`.
2. Add its line to `EN` in `client/i18n.js`.
3. Run `tests/i18n/english.test.js` – it walks all screens in English and fails on German left over ([Testing](testing.md)).

## Adding a server error

1. Add the code and its German text to `client/errors.js` (`%s` for each value).
2. Add its English, with the same `%s`, to `ERRORS` in `client/i18n.js`.
3. Return `fail('the_code', ...values)` (`utils/errors.js`) on the server – an unknown code throws.
4. Run `tests/quality/codes.test.js`: it checks every `fail()` against the table, the English for every code, and that no literal error text is left.

## What stays German

The legal pages (Impressum, Datenschutzerklärung, Nutzungsbedingungen) and the e-mails.
