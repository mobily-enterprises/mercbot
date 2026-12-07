# Guided tours

Which guided tour each person is shown, once (D-278): the apps tour, its welcome version for someone who joined after
it came, once their welcome chat is over, and a short what's new for everyone who was already here, on their next
visit. Seen or skipped, it's never shown again, on any device, in any home, from any server.

## Sources

- Main: `packages/account/src/server/ToursFeature.js`
- `packages/account/src/server/tours.js`
- `packages/account/src/server/tourRoutes.js`
- `packages/account/src/server/tableResources.js`
- `packages/account/package.json`
- `packages/bots/src/server/records/makerRepository.js`
- `migrations/20270119140000_person_tours.cjs`
- `jskit-data-access.json`

## Public contract

- `GET /api/tours/apps`, for the signed-in person, in no home: `{ show: "welcome" | "whats_new" | null }`, the apps
  tour to show now, null for none.
- `POST /api/tours/apps/seen`: the person has seen or skipped the apps tour; answers `{ show: null }`, the same however
  often it's sent.
- Signed out, both are JSKIT's 401 (`auth.session.required`, "Authentication required.").
- `mercbot.account.tours` (`ToursFeature`): `{ tours: { appsTour(options), appsTourSeen(options) } }`, the person their
  call options' context.
- The bots' records answer `makers.welcomeOver(userId, options)`: whether the person's welcome chat in any home the
  options reach (their direct chat with its main bot) has said all its script says, its step null or only the Gmail
  nudge left (`await-nudge`). One statement.

Replaying the tour from Help is the page's alone and changes nothing here.

## Behavior

- **Who sees which tour.** A person with a row in `person_tours` is shown its `apps_due` until `apps_seen_at` is set.
  The migration that made the table gave everyone already there a row due `whats_new`, so they see what's new on their
  next visit, whatever their welcome chat's step. Anyone after has no row until they've seen the tour: they're shown
  `welcome` once their welcome is over (`welcomeOver`), and nothing before, nor before they've opened their welcome
  chat.
- **When the welcome is over.** The welcome chat's own script decides, in whichever home: its step is null (the
  script ended, or the person typed before its greeting) or `await-nudge` (all it says is said; only the Gmail
  reminder three minutes later is left). Someone who joined another person's home by invitation has the same chat
  there with its main bot, a greeting and a first question, which ends at null; their own home's longer welcome counts
  the same way. A direct chat with a bot that isn't its home's main bot never counts.
- **Seen once.** Seen or skipped is one upsert of the person's row (`ux_person_tours_key`): their tour due is kept
  (what's new from the migration, else `welcome`), and `apps_seen_at` is when they last said so. A second time changes
  only that time. Another person's row is never read or written: the table is the person's own (ownership `user`).
- **Cost.** A person with a row is answered in one statement. Only someone newer who hasn't seen it yet is read twice,
  their row and then their welcome chats, with the feature's system context, since their chats are in every home
  they're in.
- **Several servers (D-15).** Everything is in PostgreSQL; nothing is kept in a server's memory.

## Data

- `person_tours` (owned): `user_id` (one row per person, goes with them), `apps_due` (`welcome` or `whats_new`,
  `person_tours_apps_due_check`), `apps_seen_at`.
- Read through the bots' records: `conversations` and `bots` (a person's direct chats with main bots and their step).

## Proved by

- `tests/server/appsTour.integration.test.js`: through the routes of a real server, a new person sees nothing before
  or during their welcome, `welcome` once it ended or only the nudge is left, nothing once seen; seen twice is fine;
  another person's seen changes nothing; signed out, both routes are JSKIT's 401.
- `tests/server/appsTourBackfill.integration.test.js`: the migration's `up` run again on the file's database copy
  marks every person there due `whats_new` (the snapshot's three test users too), shown even with their welcome chat
  unopened and not after it's seen, and leaves a person who had seen the welcome tour as they were.
- `tests/server/toursReads.integration.test.js`: one statement for a person with a row, two for a newer one; the check,
  the one row per person and the cascade refused or applied by the database.
- `tests/server/welcomeOver.integration.test.js`: over at null and at `await-nudge`, not at any earlier step nor with no
  chat; another person's chat and a direct chat with a bot that isn't the main one don't count; one statement.
- `npm run test:migrations`: the schema built from empty matches the test snapshot.
