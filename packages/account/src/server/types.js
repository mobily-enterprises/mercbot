// The types of the `mercbot.account` and `mercbot.meter` capabilities, for features that require them, of
// `mercbot.provider-failures` and `mercbot.usage-recorder`, which the account feature reads when a feature provides them,
// of `mercbot.failure-recorder`, which the failures feature reads when a feature provides it (D-312), and of
// `mercbot.media-check`, which the account and files features read when a feature provides it (D-90), and of
// `mercbot.country-chosen`, which the country feature runs when a feature provides it.

/** @typedef {ReturnType<typeof import("./accountService.js").createAccountService>} Account */

/**
 * Who reads a home's spending (spending.js readerOf): owners and admins (`manages`) see the whole home, a member their
 * own use; `from` and `to` are a report's days, "YYYY-MM-DD".
 * @typedef {{ userId: string, manages: boolean, from?: string, to?: string }} SpendingReader
 */

/**
 * A spending report's CSV: its file name and its lines, as they're read.
 * @typedef {{ fileName: string, stream: import("node:stream").Readable }} SpendingCsv
 */

/**
 * What a recurring task used in the last 30 days (D-132): its kind and id, its runs and AI calls, and what was spent.
 * @typedef {{ kind: string, id: string, runs: number, calls: number, spentNano: number }} TaskSpending
 */

/**
 * What a home has spent, for the routes /usage, /spending and /spending/export, and what each recurring
 * task has cost for the home's list of them (`tasks`, D-132): Mercbot's own
 * (spending.js and reports.js, what work cost at its providers), or a copy's (`UsageRecorder.spending`), which answers
 * the same shapes and may add to them.
 * @typedef {{
 *   summary: (homeId: string, reader: SpendingReader) => Promise<{
 *     scope: "home" | "own", month: string, monthNano: number, note: string | null, attention: boolean, action: string | null
 *   }>,
 *   report: (homeId: string, reader: SpendingReader) => Promise<object>,
 *   exportCsv: (homeId: string, reader: SpendingReader) => SpendingCsv | Promise<SpendingCsv>,
 *   tasks: (homeId: string, reader: SpendingReader) => Promise<TaskSpending[]>
 * }} Spending
 */

/**
 * How what work uses is recorded (`mercbot.usage-recorder`; Mercbot's own is usage.js createUsageRecorder, which a copy
 * built on Mercbot may replace). The meter calls the recording methods around every AI call, a computer's time and a
 * command's computation: `open`, `startComputerTime` and `startComputation` may refuse the work before it starts by
 * throwing meter.js `refuseWork`, and `renewComputerTime` and `renewComputation` by answering false. A computer's time
 * is recorded as it goes (D-206): `renewComputerTime(ticket, seconds)` is called each block (meter.js
 * `COMPUTATION_BLOCK_SECONDS`) while it's awake with the whole seconds since its last record, which the recorder counts
 * then, and `finishComputerTime(ticket, seconds)` when it sleeps, or its server stops, with only the rest (0 or more);
 * the two add up to its time awake, and a crash loses at most one block. `pausedMessage`
 * is what a bot says instead of starting new work in a home (null: it starts), and `estimateNano` what some tokens of
 * an AI call would cost a home before any call is made, as the recorder would count them (a bot's Knowledge shows it,
 * D-107). `open` is given the pictures a call asks for (`pictures`) and the size it names for them (`pictureSize`, such
 * as "2K", or null when it names none: the provider's default), the reply length it asks for (`mostOutput`), whether
 * it names one (`capsOutput`), and `sharedStart: true` when the call sent the start every home's bots share (meter.js
 * `sendingSharedStart`, D-274: a warm-up is skipped only after such a call, warmUpLedger.js), and which AI path the
 * call is on, each null for none (track()'s `chatId`, `chatKind`: "direct", "room" or "app", `appId` for an app's
 * chat, and `turnId`, the person's message whose turn caused it; D-73, amended 7 Dec 2026), and `startKey`, the
 * `prompt_cache_key` the call asks its provider to route it by, or null for none (D-274); a
 * recorder may answer a shorter one as the ticket's `mostOutput`, and the call then asks
 * the provider for no more. When the provider says that shorter limit stopped the reply, `finish` is told so
 * (`capReached: true` with the call's figures: what it wrote is recorded as ever), and the call then ends with the
 * refusal the ticket names in `whenCapReached` (refuseWork's `{ message, code, notice }`), as refused work does, so a
 * bot says the notice in place of a reply with nothing in it or only part of one; a ticket without it hands the cut
 * reply back as any other. A copy's own also answers what a home has spent (`spending`) and names the columns it adds to the daily
 * totals, archived with Mercbot's (`archivedColumns`).
 * @typedef {ReturnType<typeof import("./usage.js").createUsageRecorder> & {
 *   spending?: Spending,
 *   archivedColumns?: ReadonlyArray<string>
 * }} UsageRecorder
 */

/**
 * @typedef {ReturnType<typeof import("./meter.js").createMeter> & {
 *   countTaskRun: ReturnType<typeof import("./usage.js").createTaskRuns>["countRun"],
 *   taskCosts: Spending["tasks"],
 *   spentSince: UsageRecorder["spentSince"],
 *   pausedMessage: UsageRecorder["pausedMessage"],
 *   estimateNano: UsageRecorder["estimateNano"],
 *   warmUps: ReturnType<typeof import("./warmUpLedger.js").createWarmUpLedger>
 * }} Meter
 */

/**
 * Where the AI providers' failures are kept (`mercbot.provider-failures`): `record` gets each one, its message already
 * without the key; the meter doesn't wait for it.
 * @typedef {{ record: (failure: { kind: string, provider: string, status: number | null, message: string }) => Promise<void> }} AiFailures
 */

/**
 * An unexpected failure (D-312), the server's (a 5xx answer) or a browser's: its reference, when, where (the route, or
 * the browser's page path), who it was for, and its cause, cut to size (failures.js failureEntry). Never a request's
 * body, headers, cookies or query.
 * @typedef {{ ref: string, at: string, source: "server" | "browser", status: number | null, code: string, message: string,
 *   stack: string, method: string, route: string, page: string, userId: string | null, homeId: string | null }} Failure
 */

/**
 * Where unexpected failures are kept (`mercbot.failure-recorder`), when a copy built on Mercbot keeps them: `record` gets
 * each one after its answer was sent, and nothing waits for it.
 * @typedef {{ record: (failure: Failure) => Promise<void> }} FailureRecorder
 */

/**
 * Where a picture or video to check came from: a file the person uploaded or attached, a picture a bot made, a photo the
 * Vault reads, a profile picture, a bot's computer's screenshot or a file a bot saved in a turn.
 * @typedef {"upload" | "picture" | "vault_photo" | "profile_picture" | "screenshot" | "saved_file"} MediaOrigin
 */

/**
 * A checker's answer: `notice`, when given, is the sentence the person is shown in place of Mercbot's own for that
 * verdict; `ref` is the checker's own reference to its record of the check.
 * @typedef {{ verdict: "allow" | "block" | "unavailable", notice?: string, ref?: string }} MediaVerdict
 */

/**
 * A picture or video to check: the whole file, its type as its own first bytes say (mediaCheck.js sniffMedia, never its
 * name's or a browser's), where it came from, whose it is, where it would be kept (a virtual path such as
 * "/files/chat/Uploads/cat.jpg", or a computer's screenshot's name) and the address of the request that brought it in.
 * `conversationId` is the chat it came in (D-112), or for a screenshot its computer's chat_bots id (a bot in a chat);
 * the name stays, as checkers outside Mercbot read it. `place` is the files place that path is in, for an upload (the
 * chat's, the bot's or the home's) and a file a bot saved, and null for every other origin: an opaque, JSON-safe object
 * a checker may keep and give back to `files.media.remove` (D-90).
 * @typedef {{
 *   bytes: Buffer,
 *   mime: string,
 *   origin: MediaOrigin,
 *   workspaceId: string | null,
 *   userId: string | null,
 *   botId: string | null,
 *   conversationId: string | null,
 *   place: object | null,
 *   path: string | null,
 *   ip: string | null
 * }} MediaItem
 */

/**
 * What a picture is asked to show, before it's made.
 * @typedef {{
 *   text: string,
 *   origin: "picture_prompt",
 *   workspaceId: string | null,
 *   userId: string | null,
 *   botId: string | null,
 *   conversationId: string | null
 * }} MediaText
 */

/**
 * How a copy built on Mercbot checks every picture and video before it's kept or sent (`mercbot.media-check`, D-90;
 * Mercbot has none, and allows everything). A verdict of "block" or "unavailable" keeps nothing, except a screenshot a
 * reply shows or a file a bot saved, which is checked afterwards and removed only when blocked. A throw counts as
 * "unavailable". A copy whose own review later judges a file it allowed removes it with `files.media.remove(item)`.
 * @typedef {{
 *   check: (item: MediaItem) => Promise<MediaVerdict>,
 *   checkText: (item: MediaText) => Promise<MediaVerdict>
 * }} MediaCheck
 */

/**
 * A keeper of each home's own Vault key (D-264): it locks a home's 32-byte key into text the account stores, and unlocks
 * it again; the key never leaves this server otherwise. Mercbot's own keeper locks under MERCBOT_VAULT_KEY
 * (localKeeper.js); a copy built on Mercbot may provide another (`mercbot.vault-keeper`). `name` is stored with each
 * locked key, so a key keeps opening with the keeper that locked it until the upkeep moves it. A keeper whose own key
 * is rotated keeps opening locks made under its older versions; `currentPrefix` is how its newest locks start, and
 * `relock` locks a key again under the newest version without handing it out (the upkeep does this to every lock that
 * doesn't start with the prefix). A failure throws; a failure of the keeper itself rather than of one key (unreachable,
 * timed out) is marked `error.unreachable = true`, and stops the upkeep until its next hour instead of being tried for
 * every key. A keeper may also take many keys in one call (`lockMany`, `unlockMany`, `relockMany`, optional): the
 * upkeep then asks once per batch of keys instead of once per key. Each answers in the order it was given, an Error in
 * the place of a key it couldn't do; a call that throws is the keeper's own failure.
 * @typedef {{
 *   name: string,
 *   lock: (homeId: string, key: Buffer) => Promise<string>,
 *   unlock: (homeId: string, locked: string) => Promise<Buffer>,
 *   currentPrefix: () => Promise<string>,
 *   relock: (homeId: string, locked: string) => Promise<string>,
 *   lockMany?: (entries: Array<{ homeId: string, key: Buffer }>) => Promise<Array<string | Error>>,
 *   unlockMany?: (entries: Array<{ homeId: string, locked: string }>) => Promise<Array<Buffer | Error>>,
 *   relockMany?: (entries: Array<{ homeId: string, locked: string }>) => Promise<Array<string | Error>>
 * }} VaultKeeper
 */

/**
 * A sealed column of an owner's table, as the re-seal upkeep walks it (sealedColumns.js `sealedColumn` makes one with the
 * owner's own handle): `read(after, size)` answers up to `size` rows after the row `after` (null: from the first), in id
 * order, each with its sealed value (null for none), what it's sealed for (`place`) and the row it's bound to (`row`);
 * `write(changes)` stores each row's value sealed again, only where it still holds what was read (`was`), and answers
 * how many it stored.
 * @typedef {{
 *   name: string,
 *   read: (after: string | null, size: number) => Promise<Array<{ id: string, sealed: object | null, place: string, row: string }>>,
 *   write: (changes: Array<{ id: string, was: object, sealed: object }>) => Promise<number>
 * }} SealedColumn
 */

/**
 * Every secret Mercbot seals besides the Vault's (`mercbot.account`'s `sealed`, sealedValues.js): each value bound to its
 * row (`place`, its table and column, "plugin_accounts:tokens"; `row`, the row's id or the key that names it for good),
 * under a key of its own the key keeper in use locks. `ready` says whether this server can seal at all (some keeper is
 * in use: MERCBOT_VAULT_KEY, OpenBao or a copy's own). `addColumn` adds a column the owner seals to the re-seal upkeep.
 * @typedef {ReturnType<typeof import("./sealedValues.js").createSealedValues> & {
 *   addColumn: (column: SealedColumn) => void
 * }} SealedValues
 */

/**
 * A copy's handler of a person's country (`mercbot.country-chosen`, optional: a copy built on Mercbot provides a list of
 * them; Mercbot itself has none). Each runs whenever a person sets or changes their own country
 * (personCountries.js saveCountry), after it is kept and in the same transaction, so one that throws undoes the save:
 * the person's id, the country's ISO 3166-1 alpha-2 code, `first` when it is the first country the person gave, and the
 * save's call options (`{ context, trx }`) for its own writes.
 * @typedef {(userId: string, country: string, change: { first: boolean }, options: { context: object, trx: object }) => Promise<void>} CountryChosen
 */

/** @typedef {ReturnType<typeof import("./personCountries.js").createPersonCountries>} PersonCountries */

export {};
