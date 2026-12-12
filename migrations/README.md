# Application migrations

Mercbot's own Knex migrations. JSKIT package migrations are discovered separately by `npm run db:prepare`.

`20261113120000_baseline.cjs` creates the whole schema at once. Add each later change as a new forward migration
after it, and never edit one that has run. A database migrated before the baseline can't be migrated any further:
recreate it empty and run `npm run db:prepare`.

Every migration after the baseline only adds (expand): a copy on several servers is updated one server at a time, so
the release before still runs on the same database while a migration runs. Take something away (drop, rename, delete
rows) only in a later release, once no server runs code that reads it, with `exports.contracts` saying why it may;
`tests/server/migrationsExpandOnly.test.js` refuses a migration that takes away without it.

The history is checked by `npm run test:migrations` (`jskit migration-history`, a part of `npm run verify`), its one
replay: it migrates an empty database from the baseline through every migration and compares the result, rows
included, with the snapshot the test suites are restored from. No test migrates the test database or replays the
history; a test of one migration's data port runs only that migration's `up`, on its own file's copy of the database.
A migration that writes rows never writes a random value: a date or time a build takes from its own clock compares as
"clock" only inside that build's window, so anything else that differs between two builds fails the check.
