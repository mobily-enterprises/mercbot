# Notices between servers

Carries small "something changed" notices between Mercbot servers, so a page
open on one server hears about work done on another (D-15).

## Sources

- Main: `packages/notices/src/server/NoticesFeature.js`
- `packages/notices/src/server/notices.js`
- `packages/notices/src/server/publishIn.js`
- `packages/notices/src/server/types.js`
- `packages/notices/package.json`

## Public contract

The `mercbot.notices` capability gives `publish(topic, key, event)` and
`subscribe(topic, key, listener)`, which returns an unsubscribe function. A
notice goes out with PostgreSQL `pg_notify` on the `mercbot_notices` channel;
each server keeps one connection listening on it and hands each notice to its
own listeners for that topic and key; a listener that throws is logged, and the others still hear the notice and the
connection the next one. Notices only say what changed, such as a
bot starting a routine run (`bots`, keyed by person), a computer changing state
(`computer`, keyed by the chat's computer) or a home's tables changing (`apps-data`, keyed by
home); listeners read the state itself from the database.
`publishIn(transaction, topic, key, event)` sends one as part of a transaction,
so it goes out only if that commits, and `publishEachIn(transaction, topic, key, events)` several for one key the same
way, in one statement however many (a change to several of a home's apps at once tells the home of each). `HOME_APPS`
(`home-apps`, keyed by home) is the topic of a home's apps changing (D-35). `subscribeAll(topic, listener)` hears every
notice of a topic whatever its key, as `listener(event, key)`, for a background loop whose work any home's writes may
make (the apps' watches, D-222), and returns an unsubscribe function.

Telling many keys costs one statement however many there are, so its cost never
grows with a home: `publishEach(topic, keys, event)` sends the same event to
each key (a reply in a chat telling each of its people), and
`publishMany(topic, [{ keys, event }])` sends each event to its own keys (a
line in each of many chats, such as work paused when a person leaves a home, tells each chat's
people of their own chat: the bots' `chatSeats.js` `tellEach`). Both are one
`pg_notify` over `unnest`, and send nothing for no keys.

## Keeping the connection listening

The listening connection is kept alive at the TCP level. Because keep-alive
alone can take minutes to notice a network path that dropped without closing,
each server also sends itself a private heartbeat notice every 30 seconds
(`HEARTBEAT_MS`); one not heard back within 10 seconds (`HEARTBEAT_TIMEOUT_MS`)
means the connection went quiet, and it is ended. A heartbeat that can't be
sent says nothing about the connection and changes nothing.

There is one listen loop at a time: whatever ends the connection (an unheard
heartbeat, an error, its end, or all of them together) starts a single
reconnect, two seconds later (`RECONNECT_MS`). `close()` stops every timer and
ends the connection, and nothing connects again after it, even if an end arrives
later. Its tests move these timers on a clock of their own
(`tests/support/moduleClock.mjs`) instead of waiting them out.

Notices published while no connection listened are lost, so after any
reconnect (not the first connect) the capability tells whoever asked through
`onMissed(listener)`, which returns an unsubscribe function. The bots' event
stream (`GET /api/w/:workspaceSlug/bot-events`) then ends every page's open
stream; each page connects again and, as on any reconnect, reads its chats and
bots again to catch up.

## Proved by

- `tests/server/notices.integration.test.js` (on `moduleClock`)
- `tests/server/noticesListeners.test.js`
