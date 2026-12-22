# A person's country

Each person's own country, one of the world's countries and unset until they say, which they set and change
themselves: every bot leans local by it (sources, units, prices, laws, holidays and spelling), and the country's usual
currency is what Mercbot offers as their preferred one. A copy built on Mercbot may do more with each save.

## Sources

- Main: `packages/account/src/server/CountryFeature.js`
- `packages/account/src/server/personCountries.js`
- `packages/account/src/server/countryRoutes.js`
- `packages/account/src/shared/countries.js`
- `packages/account/src/server/tableResources.js`
- `packages/account/src/server/types.js`
- `packages/account/package.json`
- `migrations/20270224130000_person_countries.cjs`

## Public contract

- `GET /api/account/country`, for the signed-in person, in no home: `{ country }`, an ISO 3166-1 alpha-2 code, null
  until they say. One statement.
- `PUT /api/account/country { country }`: sets or changes the signed-in person's own country and answers `{ country }`.
  No person's id is read from the request, so nobody sets another's. A code that isn't on `countries.js`'s list is 400
  `account.country.unknown` ("Choose one of the world's countries."), nothing written. Signed out, both are JSKIT's 401.
  Once the save has committed, `entity.changed { source: "account", entity: "country", entityId }` goes out on
  `runtime.events`.
- `mercbot.account.countries` (`CountryFeature`, `personCountries.js`): `{ countries: { country(options),
  saveCountry(code, options), countryOf(userId) } }`, the first two for the person their call options' context names,
  `countryOf` for the server's own work for a person (a bot's turn, a routine's or a request's run, through the
  feature's system context): their code or null, one statement.
- `mercbot.country-chosen` (optional, `types.js` `CountryChosen`; Mercbot provides none): a copy's list of handlers,
  each run as `(userId, country, { first }, options)` after the country is kept and in the same transaction, `first`
  when it is the first country the person gave; one that throws undoes the save.
- `countries.js` (`@local/account/shared/countries`, server and browser alike): `COUNTRIES` (every code with the ISO
  4217 currency people there usually pay in, the one in everyday use where a country has none or two), `isCountry`,
  `currencyOf(code)`, `countryChoices(language)` and `currencyChoices(language, country)` (named with
  `Intl.DisplayNames` in the person's language and sorted for it; the currencies every one the runtime knows, the
  country's own first), and `guessCountry()` (the region the browser's language names, else its time zone's country
  from a short list, else the language's own country, else null), used only to pre-choose.

Where it's asked and changed (the start page's "Where are you?", the question before the shell for anyone without one,
Your account → Preferences and Mercbot's `set_preferences`) is in `genesis/program/application/home.md`,
`genesis/program/accounts/settings.md` and `genesis/program/bots/bot-tools.md`; the line every turn's state note says
is in `genesis/program/bots/turns.md`.

## Behavior

- **One row a person.** The first save inserts the person's row, any later one changes it; two first saves at once meet
  on the unique index (`ux_person_countries_key`), so exactly one of them is `first`. The table is the person's own
  (ownership `user`): another person's row is never read or written by a person's call.
- **Several servers (D-15).** Everything is in PostgreSQL; a page keeps the country it read for its own load only.

## Data

- `person_countries` (owned): `user_id` (one row a person, goes with them), `country` (two capital letters,
  `person_countries_country_check`; which codes are countries is `countries.js`'s list), `set_at` (when they last set
  it). JSKIT's `user_settings` is never altered: the preferred currency stays its `currency_code`.

## Proved by

- `tests/server/personCountry.integration.test.js`: through a real server's routes, a person sets, reads and changes
  their own; an unknown code is refused; signed out is 401; the handlers run in the save's transaction, told `first`.
- `tests/client/countryCurrency.vitest.js`: each country's currency, every country named in the person's language, and
  the browser's guess.
- `npm run test:migrations`: the schema built from empty matches the test snapshot.
