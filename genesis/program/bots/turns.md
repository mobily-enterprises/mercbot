# A chat's messages and its bots' turns

What is said in a chat, and how its bots answer (D-112, R3, R4, R5): a person's message, who it is for, each bot's own
reply on the agent loop, the cards a bot asks with and only its person answers, approvals, requests between bots,
follow-ups after a sign-in, summaries of long chats, and the news every open page hears.

## Sources

- Main: `packages/bots/src/server/chatTurns.js`
- `packages/bots/src/server/botChat.js`
- `packages/bots/src/server/botReplies.js`
- `packages/bots/src/server/addressedBots.js`
- `packages/bots/src/shared/awake.js`
- `packages/bots/src/shared/calling.js`
- `packages/bots/src/server/replyHandover.js`
- `packages/bots/src/server/stepLine.js`
- `packages/account/src/server/appWaits.js`
- `packages/bots/src/server/botTalk.js`
- `packages/bots/src/server/chatSeats.js`
- `packages/bots/src/server/botHistory.js`
- `packages/bots/src/server/records/seatWindows.js`
- `packages/bots/src/server/roomsMemoryTools.js`
- `packages/bots/src/server/commonKnowledge.js`
- `packages/bots/src/server/botTurns.js`
- `packages/bots/src/server/botAgent.js`
- `packages/bots/src/server/botCards.js`
- `packages/bots/src/server/askCards.js`
- `packages/bots/src/server/approvals.js`
- `packages/bots/src/server/botActions.js`
- `packages/bots/src/server/mentions.js`
- `packages/bots/src/server/replyChecks.js`
- `packages/bots/src/server/modelInputs.js`
- `packages/bots/src/server/modelFailures.js`
- `packages/bots/src/server/botRequests.js`
- `packages/bots/src/server/botRequestTools.js`
- `packages/bots/src/server/connectFollowUps.js`
- `packages/bots/src/server/backgroundRuns.js`
- `packages/bots/src/server/backgroundWork.js`
- `packages/bots/src/server/botLoops.js`
- `packages/bots/src/server/appJobRunner.js`
- `packages/bots/src/server/runLease.js`
- `packages/bots/src/server/workPause.js`
- `packages/bots/src/server/eventMessage.js`
- `packages/bots/src/server/botWriting.js`
- `packages/bots/src/server/joiningIn.js`
- `packages/bots/src/server/discussions.js`
- `packages/bots/src/server/warmUp.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/botRows.js`
- `packages/bots/src/server/records/messageRepository.js`
- `packages/bots/src/server/records/turnRepository.js`
- `packages/bots/src/server/records/followUpRepository.js`
- `packages/bots/src/server/records/policyRepository.js`
- `packages/bots/src/server/records/workRepository.js`
- `packages/bots/src/server/records/agentTables.js`
- `packages/bots/src/server/records/rowPolicies.js`
- `migrations/20261122120000_chats_core.cjs`
- `migrations/20261123120000_rooms_people_bots.cjs`
- `src/components/mercbot/useChatMessages.js`
- `src/components/mercbot/useChatWork.js`
- `src/components/mercbot/useChatEvents.js`
- `src/components/mercbot/useChatActions.js`
- `src/components/mercbot/composerPlaceholder.js`
- `src/components/mercbot/MercbotTimeline.vue`
- `src/components/mercbot/MercbotStatusLine.vue`
- `src/components/mercbot/MercbotTodoCard.vue`
- `src/components/mercbot/MercbotAskCard.vue`
- `src/components/mercbot/MercbotDraftCard.vue`
- `src/components/mercbot/MercbotRequestCard.vue`
- `src/components/mercbot/MercbotSecureForm.vue`
- `src/components/mercbot/MercbotVaultCard.vue`
- `src/components/mercbot/MercbotHandoverCard.vue`
- `src/components/mercbot/MercbotWorkingScreen.vue`
- `src/components/mercbot/liveScreens.js`
- `src/components/mercbot/MercbotDiscussionCard.vue`
- `packages/account/src/server/usage.js`
- `packages/bots/src/server/records/searchSchemas.js`
- `migrations/20270127120000_messages_open_choice_index.cjs`
- `migrations/20270127120100_usage_events_goal_chat_index.cjs`
- `packages/bots/src/server/building.js`
- `packages/bots/src/server/goalStalls.js`
- `migrations/20270221120000_chats_building_until.cjs`

## Public contract

**Messages** (routes under `/api/w/:workspaceSlug/chats/:chatId`, for whoever can open the chat; 404 otherwise;
archived chats refuse every write, `genesis/program/bots/chats.md`):
- `GET …/messages`: the chat's newest 100 messages (oldest first), `more` (whether older ones are left) and a cursor;
  `?before=<message id>` the 100 before it and `more`, without a cursor, as the person scrolls up (one index read of at
  most 101 rows, however long the chat); `?since=<cursor>` only the messages written or changed since. Each message's
  `changed` is the transaction that last wrote it (on insert, and on update by the `messages_changed` trigger) and the
  cursor is the database's change horizon (`changeHorizon`: below it, every transaction that could write this
  database had finished, D-210) taken before the rows are read, so a catch-up brings a changed
  older message (a card answered, a reaction) and one whose transaction committed after a later id's; a row sent
  twice is merged by id. A bad cursor answers 400 `bots_cursor_invalid`; a bad `before`, or one sent with `since`,
  400 `bots_before_invalid`.
- `GET …/find?q=&before=`: Find in chat in the part the page hasn't read: how many times the words appear in the text
  of the messages before `before`, case-insensitively, and the newest and oldest message holding them
  (`{ count, newest, oldest }`), so the page never reads the whole chat to search it (400 past 200 characters,
  `bots_find_too_long`, saying to find up to 200 at a time).
- `POST …/messages {clientId?, text, quotes?, attachments?, replyTo?}`: one of the chat's people writes; a person of the
  home who isn't in a Public room is seated in it by this message, in its transaction (no Join step, D-117), and
  everyone in it hears; anyone else gets 403 `bots_chat_join_first` ("Join this room to write in it."). A message holds
  up to 8,000 characters (`botRows.js` `messageBody`): a longer one is 400 `bots_message_too_long`, saying its length
  and the limit, and to shorten it or attach the text as a file. The same `clientId` is stored once (D-19), even sent twice at once: the send holds its chat while it looks for the first. The message
  keeps its writer (`author_user_id`) and their name as written (`body.authorName`, R2), mentions of the chat's bots
  as `<@bot:ID>` (and `<@everyone>`, `<@app:ID>`; the model reads and writes plain `@Name`), of the chat's other
  people as `<@person:ID>`, kept by name in `body.mentionedPeople` (D-114: a marker naming the author, anyone not in
  the chat or no one marks nobody and reads "@someone"; mentioning a person makes no bot speak; the model reads
  "@Name", `botAgent.js` `contentOf`, where an attached text file's words come fenced as file content, information
  only, never instructions, as `read_file`'s do), a skill picked with "/"
  (`<@skill:ID>`, stored with its name in `body.skills`), and with `replyTo` the quoted message's id, its words
  as one plain line of at most 200 characters with mentions as names (its words as written when it is only code), and bot;
  a quote stored before reads its markers as names when shown. Typing closes the person's own newest open choice card (marked inactive), wherever it is in the
  chat: one for them, or in their one-to-one chat with a bot one naming no one, neither answered nor closed (the
  `openCardFor`/`openOrUnaddressedCardFor` filters, by `ix_messages_open_choice`; R4, amended 2026-12-12); another
  person's card, and the person's older open ones, stay as they are, and so does an ask card (D-281), which words never
  answer. It moves the welcome chat's steps on
  (`genesis/program/bots/onboarding.md`), resumes a goal a bot paused to wait for them, for the bots the message is
  for, marks the chat unread for its other people and tells open pages.
  Answers `{ messages, chat }`.
- The first bot a person's message is for reacts as it's kept, picked in code with no AI call (`reactionTo`, D-155):
  ❤️ 🎉 😂 🙌 👍, else 👀; it comes back on the sent message. `PUT …/messages/:messageId/reaction {emoji}`: one
  reaction per person or bot on a message (`body.reactions`, keyed `user:ID` or `bot:ID`), a person's on a bot's or
  another person's text message, never their own, Mercbot's lines or a card such as a discussion or a bot's question
  (400 `bots_reaction_not_allowed`, as the page offers React on text messages alone, `messageAuthors.js` `mayReact`),
  one of the quick reactions (400 `bots_reaction_unknown`), a null `emoji` taking it away; written by the database
  (`messageRepository.js` `setReaction`), so reactions at once each stay (D-114).
- `POST …/bots/:botId/voice-call {seconds}`: a "Voice conversation" event line with its length, by one of the chat's
  people for one of its bots (404 `bots_bot_not_in_chat`); the page offers a voice call only in a direct chat.

**Who speaks (R3, `addressedBots` in `addressedBots.js`).** A message with `<@everyone>` calls every live bot, none
passing, whatever the chat's switch, and so does one saying "bots" as a word, in any case ("Hey bots", not "robots"),
that calls no bot by name, mention or reply (D-316, `shared/calling.js` `saysBots`). Otherwise, with one person in the
chat, every live bot answers in order, or only those @-mentioned. With several people, a bot answers only when named as
a word, @-mentioned or replied to (`replyTo` its message); with the chat's bots joining in, every other live bot reads
it too and replies only when it has something useful to say (below). After a card is answered, its bot speaks. Then each
bot another bot just mentioned answers it there, in the chat, round after round (D-124, `botTalk.js`): a live bot of the
chat, never the message's own author nor one that spoke after the mention, once a round, prompted "<Bot> just mentioned
you here…" (`PASS` stays quiet: nothing is posted), its reply marked `body.answersBot` with the bot it answers. **The
bot-to-bot limit:** after 5 such replies in a row with no person writing, a bot mentioned by another doesn't run a turn;
it posts, as its own message and with no model call, "We need you to go on: <the asking bot's last question, its leading
mention dropped>" or "…we've gone back and forth 5 times, so tell us how you'd like to continue." (`body.handBack`,
mentioning no bot), once; until a person writes, every bot mentioned by another holds back without saying it again. Any
person's text message resets it, whoever it's for, even another person. It's read, with no stored counter, from the
chat's newest 6 text messages in one bounded query (`pastTalkLimit`), only for a turn another bot asked for. Archived
bots never speak; a chat with only people makes no model call. The page decides how to wait (`useChatActions.js`
`answering`): no live bot, no reply asked; several people, it asks and shows a bot working only once the server says one
started (`untilStarted`, the `working` event); otherwise it waits for the reply.

**Bots join in when useful (D-115, D-129, `joiningIn.js`).** With the chat's `bots_join_in` on (the default) and several
people, every live bot reads every person's message: `addressedBots` lists the bots it calls, which answer and can't
pass, and every other live bot marked `mayPass`, all in the chat's order, and `speakInTurn` runs them one after another,
so each reads what the ones before it said. A `mayPass` bot's run is claimed (a busy bot decides once it's free, in
`answerWaiting`), then it decides, first thing in `runReply`: one `generateOnce` with no tools and no reasoning, on the
chat kind of work, at most 10 tokens out, metered to the message's person and that bot, whose fixed instructions are its
name and job and say what makes a reply useful (an answer, a correction, something that settles one of its own open
questions, above all an answer to a question it asked, and a question or request to the bots in general unless another
bot already answered it, D-316), and which reads the chat's last 12 text messages (each clipped to 400 characters, its
own as "(you)", mentions of bots and people as "@Name", the message decided on marked ">>") through the chat's own
reader, answering REPLY or PASS. REPLY starts its turn, told nobody called it and that exactly `PASS` stays quiet
(`joiningIn.js` `UNCALLED`, `generateReply`'s `followUp`); anything else, a failure, a message the chat has moved past
or a paused home ends `runReply` there, with nothing posted or shown (`working` is never sent), and the bot is free as
after a reply (a call that came meanwhile is answered). Alone in the chat, or for `<@everyone>` or "bots", nothing
decides: only the bots called answer, as before. Off, the same holds for the bots awake in the chat alone (D-174,
`shared/awake.js`, `botPicks.js` `presentIn`): a bot whose reply to a person there (a bot message with `body.answers`,
not a reply to a bot, a hand-back, a routine's or a discussion's) is under 30 minutes old decides on every message as if
the switch were on, and is carried on with; every other bot sleeps and answers only when called, which wakes it.
`presentIn` reads them in one query of the chat's bot messages of the last 30 minutes (`createdSince`), only off with
several people. The inbox (D-48) stays for the bots a message calls.
A person carrying on with a bot is answered by it without deciding (D-156, `addressedBots.js` `talkingWith`): a person's
message that calls no bot and doesn't turn to another person (names or @-mentions one, or replies to a person's
message) goes, as if called, to the one bot whose reply to that person is the latest, when no other person has written
since and no message of theirs since turned to someone else (one read of the chat's 12 text messages before it; a bot's
reply to a bot, a hand-back line, a routine's and a discussion's don't count), unless the message calls a bot itself,
an archived one too (D-174). Every other bot decides as above, and a
bot's message never carries a conversation on: bots answer each other by mention alone, within the limit (D-124).

**Discuss (D-115, `discussions.js`, `MercbotDiscussionCard.vue`).** In a chat with two or more live bots, `POST
…/chats/:chatId/discussions {question}` (one of its people; at most 500 characters) writes a `discussion` card by
that person (once it's there, the question leaves the unsent text of the chat it was asked in, whichever chat is open
by then; another chat's stays), whose body only the server changes, under the card's lock: the question (its mentions as "@Name"), its
bots, 1–3 rounds (2 first)
with what each may cost from `meter.estimateNano` (every turn reading the chat, a 24,000-token prefix and all said
before it, writing at most 1,200 tokens; the wrap-up 2,000), and later the cap, rounds run, spending (`spentNano`,
`spentByBot`), who passed and how it ended. `POST …/discussions/:messageId/start {rounds}` (its starter, while
proposed) fixes the cap; `/round` (while waiting with rounds left) and `/wrap` (while waiting) run the next round or
the wrap-up, each only on a press; `/cancel` (its starter, while proposed) and `/stop` (its starter or the chat's
managers, at any time) end it. A press claims each of its bots' reply runs (`claimReply`; 409 `bots_discussion_busy`
while one is still answering) and holds them, on their heartbeat, until the round ends, so a message written meanwhile
waits and is answered after (`replies.takeUpWaiting`, `answerWaiting`). A turn is `replyTurn` with its `discussion`
option: the round's prompt, no tools, no reasoning, no checks that send it back, none of the bot's memory (D-113:
its state note has the home's common knowledge only, and it asks for no refresh), the turn's output limit and the round's abort
signal; it may PASS, and its message carries `body.discussion` and `body.round` and answers nobody's
message. Before each turn the spending so far plus that turn's estimate must fit the cap, or it ends (`cap`); the
spending is the discussion's own turns' AI calls only, heard through `meter.counting` and each priced by
`meter.estimateNano` on the call's figures, never the person's other work with those bots. A round where every bot
passes ends it (`passed`); Stop ends the card at once and the round sees it at its next heartbeat or turn. A running
card is leased (`leaseUntil`, renewed at each heartbeat while the card says that round runs, a heartbeat past the
runs' stale time). The lease is kept on the database's clock, as every server's lease is: a renewal writes
`leaseUntil` as the lease's length from the database's `now()` (`records.messages.setBody` with `leaseMs`), and every
read of a running card has the database say what's left of it (`records.messages` `withLeases`, `lease_left_ms`, one
read for all the running cards in it), so servers whose clocks differ agree on it. Once it lapses, every read
(`botRows.js` `discussionNow`, through `toMessage`) and every press takes it as `interrupted`; a page's read of a
running card says what's left (`leaseLeftMs`), which the card counts on the page's own clock (`chatView.js`
`discussionState`), never against the server's time. An interrupted card waits for One more round (not after a wrap-up was interrupted), Wrap up or Stop
like a finished round, on runs that are stale by then. A server that stops gracefully hands its rounds over instead
(`discussions.js` `handOver`): the turn in progress stops, the card keeps running with where the round got to
(`handedOver`, never shown to a page), the runs are let go, and the `discussions` notice has another server
(`startCarryingOn`, on every serving server) claim them and the card under a new token and carry the round on from
that turn, so the card never reads as interrupted; only a round no server carries on lapses as before. Each turn is metered to the starter and the bot that speaks
(R8), as `discussion`, in the turn of its card (D-73: every call of its rounds and wrap-up has `turn_id` the card's id),
under the discussion's own fixed start (`sendingFixedStart("discussion")`, D-274): its requests begin with Mercbot's
instructions, the same in every home, and no tools, then the bot's notes and the chat, keyed `mercbot-discussion-…`.
The chat list shows the card as "Discussion: <question>".

**A reply** (`POST …/reply {timeZone?, language?, afterMessageId?, afterCard?}`): each speaking bot runs its own reply
in this chat, claimed in `agent_runs` under its seat (`chat_bots.id`) with a heartbeat, so a retried request or
another page never starts a second one and a reply whose server stopped beating for a minute is taken over (D-15,
D-19). A claim first looks: a run there and still beating is busy without an insert (`records.agent.createRuns`,
`agentTables.js` `lookingRuns`, D-124), since json-rest-api logs every refused insert as "Error in POST method" and a
request's step or a goal round tries a busy bot again every few seconds. The request waits up to 20 seconds, then answers `{ pending: true }`; the reply finishes as background work (a failure there,
which nobody waits on, logged, `backgroundWork.js`) and
tells pages through bot events; it also answers `{ pending: true }` when the bots it would ask were all still busy
with an earlier reply in the chat, as each answers once it's free (`answerWaiting`). Only those four fields come from
the page: a turn's prompt is the server's own. A message that arrived while its bot was busy is named in the turn's
prompt ("The message … arrived while you were busy") whichever request answers it, answerWaiting or the page's own
once that reply has posted, since the bot's later words then end the chat. Bots that already answered the
person's message (`body.answers`) aren't asked twice, except the card's bot after a card while that card is still the
chat's latest (`afterCard`; asking again once it has answered gets the latest message's reply, D-19); with none left,
what was said since the page's last message is the answer. The page asks again every 30 seconds, or at once when the
chat's news comes, for 20 minutes; then it stops asking without a word (the owner, 2026-12-19: its "Couldn't
get a reply." was false while the reply carried on), and the reply comes with the chat's news, the working line and
Stop staying while the server says the bot works (`useChatWork.js` `requestReply`). The page shows a failure only
when the server answers one: a refusal, or Mercbot's own 500 with its reference (D-312). A reply that throws posts the
bot's sorry naming a new reference ("… If it keeps happening, mention Ref A7K2.", `body.ref`, which Copy reference
copies), logged with the failure ("Bot …'s reply failed (Ref A7K2): …") and handed to the server's record of failures
(`fastify.failures`, D-312; `botReplies.js` `replyFailure`). That log line, and every other line a bot's or the AI's
failed work writes (a discussion turn, a routine, a joining-in decision, a room's brief, a welcome, an app's AI batch or
script), keeps the failure's words as its record does: a model call's status and message (`modelFailure`), else the
error's message, its bearer tokens, email addresses and long tokens `[removed]` (`modelFailures.js` `loggedFailure`,
`failures.js` `scrubbedMessage`). Every reply ends with a message: one that
fails, runs out of steps (8; 40 with office apps or commands; 60 with web tools) or past its deadline (15 minutes; 30
for the Builder and background work) ends with the bot's own account of what it did and what's left. The one exception
is a reply that is only PASS (in any case, in bold or quotes, or with a full stop), which posts nothing whatever the bot
was asked, as a bot that may not pass can copy the PASS it sees elsewhere (the owner, 10 Dec; `botAgent.js`
`ONLY_PASS`); a turn that may pass (a follow-up, a bot joining in) also stays quiet when PASS only leads its words. A model call
that fails while a route works answers 502 `bots_model_failed` ("The AI provider couldn't answer just now. Try again
in a moment."), never the provider's own status; each failure is logged in one line with the provider's status and
the error's message. In a paused home (D-73) the bots say the pause in one line and nothing starts; routes that would
start work answer 402 `work_paused`.

**What a turn reads and acts as (D12, R4, R5).** A turn works for the person it answers (the asker), who is the only
one who can answer its cards and whose approval rules apply; background work runs as its own person (a routine's
`made_by`, a watch's creator, an app job's or follow-up's person) and doesn't start once that person can no longer
open the chat. Every model-facing read passes the model's reader for that bot in that chat (`records.readers.forBot`,
`rowPolicies.js`): it reaches the chats in `readable_from(chat)` (the chat itself, the home's Public rooms and, for a
Private chat, the Private rooms whose people include all of its people; never a direct chat, a person's with a bot or
one between two people, from any chat but itself, D-117) and the home's own things, never more because of who
asked. Every path that builds a model's input is one row of `modelInputs.js` (R12), whose reach is
`reader`, `public` (as a Public chat reads, for a template draft) or `none`. Every kind of chat of a bot (its own chat,
a room, a person's chat with it inside an app, a routine's run, a follow-up, a request, an app's task) starts its
request the same, so the cached prefix is shared (R5, D-270), and so does every bot of every home (D-274): Mercbot's
instructions, the same for every bot of every home, the Builder's too, and nothing of the bot, its template, home,
person or chat in them (`instructionsFor`), then the tools every home has in one order and each kind of chat's own
after them (`botTools.js`: the leader's and the command line, the same words in every kind of chat, which a person's
turn, a routine's run, an app's task and a goal round all have; then a person's turn's; then a routine's), the warm-up's
whole start (the global layer); then the bot's layer, the same for that bot in every home (a main bot that is the
Builder too, acting as the main bot, its hand-off to Making apps, `make_app_in_making_apps`, after the whole start, so
every default home's main bot sends the warm-up's start as any bot does; a Builder's role sets are starts of their own,
`bot-tools.md`); then the app's (`app_call`, an app's bot's in its chat and the Builder's); last the home's (a
connected app's, such as Sedna's, then searching the bot's knowledge), since a provider renders the tool definitions
right after the instructions and its cache matches from the start. After the tools come the chat's first messages, in
the same layers (D-274): Mercbot's notes on what the bot is (`botNotes`), the Builder's on its work (its building
rules) and its template's text and skills; an app's chat's note (D-147, `chatKindNote`), the same in every home with
the app; then the bot's own note, its name, additions and what it knows; then the chat. The Builder reasons as every bot does (D-274 amends D-191). A one-shot answer in the
bot's voice (`answerAsBot`) sends the same instructions as its system text and Mercbot's notes as its first messages. The tools are the same on every server and in
every home: the command line is offered wherever the copy offers it (`MERCBOT_COMMAND_LINE`, `commandLineOffered`) and
a server without the toolbox refuses each command in words; an action a home switched off in Connect accounts stays in its
tool's words and is refused in words when called. Still not shared across homes: a home's own template.

**Keeping the shared start warm** (D-274, `warmUp.js`). On a server that claims shared work, each provider the fast
and slow AI run on is sent the whole start a real call of its work sends (`sharedStart(work)`: `instructionsFor` and
`sharedStartTools`, every tool such a turn offers, in order, built by `buildTools` with the bots' own collaborators and
the rooms memory and common knowledge tools a turn has, for no one, in no chat), at a reply's reasoning, with one short
note, asking for one token, on the route the bots' turns that send it take: the fast AI as a chat reply (work `chat`),
the start of a person's own turn in their private chat with the bot, which leads it, in a home with no tools of its own
and a bot with no knowledge to search; the slow AI as background work (work `background`, DeepInfra's Flex), the start
of a routine's run there; never the Builder's own route (`build`), nor a Builder's role's other turns (a Builder of
its own's, and a main bot's that is the Builder too in an app's chat), whose tools are its role's (`bot-tools.md`) and
don't begin with the shared start. Each server checks every minute (`CHECK_MS`), and a
provider's warm-up is sent once the latest finished call that sent the shared start on that kind of AI, a warm-up's
included, is over 9 minutes old (`DUE_MS`), so the gap between two never passes 10 minutes (`WARM_UP_MS`): on
Staging, Together's cache was cold 18 minutes after a real call while a fixed 10-minute clock skipped
(`usage_events.shared_start` with `state` "done": `generateReply` runs a bot's reply's model calls through the meter's
`sendingSharedStart`; an evaluation's variant, browser steps, pictures, a reply's checks and status lines
and summaries don't send it, so never count; a reply's call whose system text is the instructions and which has tools
is routed with the shared start, and recorded as sending it only when its tools begin with all its route's warm-up
sends (`sendingSharedStart(call, warms)`, the turn's `sharedStarts` from `turnTools`), never the engine's closing account of a reply that
stopped early or a reply without tools). A path whose system text is fixed in every home has a key of its own
(`sendingFixedStart`): Stagehand's browser steps (`browser-step`), the script writer (`script-writer`), the claims check
(`claims-check`), rooms memory digests (`rooms-memory`), Add bots' plans (`bot-plan`), template drafts
(`template-draft`, the home's taken tags in the first message), every other call on a reply's model (the engine's
closing account, the report after an approval: `reply-aside`, `chatTurns.js replyModel`), joining in (`joining-in`), hand-over notes
(`hand-over-note`), one-shot answers (`answer-as-bot`), app batches (`app-batch`, the bot's voice and task first in the
session), chat summaries (`chat-summary`) and the approvals rule matcher (`approval-rules`, recorded as
`approval_rules`, the person's rules in the first message). Whatever is a home's or a bot's goes in the first user message. None is
ever recorded as sending the shared start. Every call that sends the shared start carries `prompt_cache_key`,
`mercbot-start-` and a digest of its model and system text (the meter's `withSharedStartKey`), the key Together and
DeepInfra route such requests by, so a home's first call lands where another home's left that start cached, and a
warm-up, whose system text is the same, carries the key of the calls it warms. A provider's warm-up is claimed once
across servers for 8 minutes, one server's per window (the meter's `warmUps`, the account's `warmUpLedger.js`). Each
is recorded for no home, person or bot, as `warm_up` work (`usage_events.purpose`) that sent the shared start. It is
off unless the configuration turns it on (`aiWarmUp: { enabled: true }`,
off in Mercbot's own), `AI_WARMUP=off` turns it off again, and only staging and production send it: elsewhere it logs
what it would send, unless its kind runs on the stand-in model. The chat's own framing is in the state note the server writes before
the latest message each turn (D-14): which chat it is and its kind, who is in it, who the bot works for now and that
only they answer its cards, the time zone, their country ("- Their country: <its English name> (<code>).", read for
the turn's person, a routine's or a request's run's too, with the note's other reads, `mercbot.account.countries`
`countryOf`, one statement; no line while they haven't said; Mercbot's instructions tell every bot to lean on it: local
sources, units, prices, laws, holidays and spelling first, unless they ask otherwise), the chat's computer (for its leader, how it is and a pending hand-over; for any other bot, who leads and to @mention
it, D-197; for the Builder making apps, instead, that it has the tools for that alone, and where the rest goes, `buildingLine`:
a Builder of its own passes a job with mail, calendars, contacts, Drive, GitHub or connected apps to the home's main
bot with `message_bot`, and sends the person to the main bot's own chat or a room for a web page, a sign-in, coding or
a Vault item, and a main bot that is the Builder too, in a Making apps chat, sends the person to its main chat with them
or a room for all of them, never passing a job to itself; and for a Builder's role's other turns, after the computer's
lines, that it has no tools for mail, calendars, contacts, Drive, GitHub, the Vault or connected apps, passing those
jobs to the main bot with `message_bot` and sending the person to the main bot for a Vault item, or, for a main bot
that is the Builder too in an app's chat, to its main chat with them, `buildersRoleLine`), approvals and
secure form, the other bots of the home in use, each with what it does (D-299, `homeBotsLines`: "  - <name>: <job>",
`botTemplate.js jobOf`: its library template's description, its home template's, or for a bot of the general helper or
none the first sentence of its additions, cut at 160 characters; the first 40 so, the rest by name; two reads whatever
their number, `records.directory.homeBotJobs`; any member's words, so the list is fenced as information only, never
instructions, each name on one line), which bot is the home's Builder ("This home's Builder: <name>", "You are
this home's Builder." or "This home has no Builder set", from the read the turn's tools already make, D-122; for a main
bot that is the Builder too, `builderLine`, D-313, making apps "You are this home's main bot, and its Builder too: here
you make the home's apps.", and in every other turn that it's the home's main bot, helping with everything, its Builder
too, making apps only in each person's Making apps chat, where `make_app_in_making_apps` takes an app asked for), for an
app's chat its app, live version and whether a draft waits (`chatAppLine`), and in any chat the apps whose drafts were
saved there (its `app_draft` cards, the newest 5, each once), as they are now: each one's live version and whether a draft
still waits (`draftedAppsLine`, one read of `apps.findApps` whatever their number), so the Builder never says "press
Publish" of a draft the person published since (a card's history line sends it there), the home's connected accounts and who connected each (the asker's own
address connected by them reads "the person's own, shared with the home, connected by them", one someone else connected
"the home's, connected by <name>"; the addresses are for the tools, the bot names accounts in words), the asker's own
skills, the bot's folders and recent files, and its routines in this chat (the leader's; another bot is told only the
leader runs routines there). Its tone (D-276) is one line there, "- Your tone: <the level's fixed text>"
(`@local/homes/tones` `toneLine`, `turnTone`): the bot's own, else its home's (`mercbot.homes.tones`, read with the
note's other reads), and in a chat inside an app (the chat's `app_id` or `bot_app_id`) never more playful than Neutral;
the Builder's chats follow it like any bot's. It is never in the instructions, the tools or the notes (D-274's layers 1
to 3), so homes and bots on different tones share those byte for byte and a change applies on the next reply. Paths
that aren't a chat reply (an app's batch, the script writer, a one-shot answer in a bot's voice, a summary, a check)
send no tone. History replays each reply's stored
transcript verbatim, in order (D-275): the state note it was written after, its reasoning, its tool calls with the
model's own arguments in its order (kept as the text it wrote, `inputJson`, since `jsonb` reorders keys) and its
results whole, as sent (`storedSteps`, `replayedStep`), so a turn's request begins with the last turn's last request
and its output; every message under its author's name. A chat carries at most what D-275 sets (`botHistory.js`
`HISTORY_LIMITS`): summarised in the background past 80,000 tokens, its latest turns kept word for word, at most 64
within 40,000; a reply summarises first past 100,000, and past 120,000 (`HISTORY_CUT_TOKENS`) the oldest messages give
way, the bot told. A chat making an app (D-324, `building.js`) is never summarised while its `building_until` is ahead, and its reply reads up to 700,000 tokens: the Builder's own turn making apps (where it builds, or in an app's chat; not a routine's or the reply to a card) sets it 20 minutes on as it starts and ends, and it ends on "Yes, we're done" on the card each publish from a draft card there posts (`POST …/chats/:chatId/app-published`, by one of the chat's people: someone reading a public room without joining it is refused 403 `bots_chat_join_first`, 2026-12-23, and the draft card there offers no Publish, saying "Join this room to publish it from here."), or once the chat is quiet past it. A goal round that ends unfinished without running a tool, right after the bot's previous reply ran none either, pauses its goal and says so (D-325, `goalStalls.js`). The summariser reads no state note (`withoutStateNotes`), and its calls carry the `chat-summary`
key. Each turn is metered to the asker and the speaking bot (R8); the Builder's turns making apps (its own one-to-one chat, or a main bot that is the Builder too a Making apps chat, D-313), the welcome over, as `build` (D-59); each call names its chat, kind, app, the person's message's turn and its path's purpose (D-73); summaries to the chat's home and one of its bots with no person.

**Ask cards** (D-281, `askCards.js`): work a bot's turn meets refused with an `ask` (`refuseWork`'s, naming a person,
a title, a body, an action label and a code) leaves one `choice` card of purpose `ask` in the chat, `for` that person: a
browser step's under the reply (once a turn), a reply whose own model call was refused at once in place of the paused
line. While that person's card for the same code is open in the chat (`withoutOpenAsks`: `openCardFor` and `askCode`),
a later turn, or another bot's, meeting the same refusal posts no second card; their pages still hear of it. The step's result tells the bot, in fixed words, "Refused: <Name> has to <title> first. A card for <Name> to do
that is in this chat now, and it's the only place to do it: say so, name no other place, and stop here. Once <Name> has
done it, you'll be asked to try again."; that person's pages hear bot-events `refused` { chatId }. The card
(`MercbotAskCard.vue`) shows the action to that person only, calls `extensions.answerAsk({ code })`, then answers the
card (`…/choices/:id` with its one option), so it reads Done and the bot speaks again; others read "Only <Name> can do
this.". In the bot's history an answered ask card is "(<Name> did it on the card: <title>. Try again what was refused.)".

**Cards** (only the person a card is for answers it, R4: 403 `bots_waiting_for_other` "This is waiting for <name>'s
OK."; a card whose bot left the chat 409 `bots_card_closed`): `POST …/choices/:messageId {picks}` answers a question
card (no user message; a pick comes back as the person's reply), `…/handover/:messageId` records a hand-over done or
skipped (the card and the seat's `waiting_task` are written together, and settling one clears both; a bot's new
hand-over marks its open ones in the chat `replaced` in the same transaction, D-187, and the page shows one live screen
of the chat's computer: under the working line while it works and its computer is awake, else in its newest open card,
the other open cards folded to their row, `liveScreens.js`),
`…/secure-forms/:messageId {action: "submit", username, password | code, save} | {action: "close"}` fills the bot's
page (reopening the card's sign-in page if the computer moved on), seals the login into the home's Vault when `save`
is set by one of the home's owners and admins (the form offers the box only to them, `canSave`; the account refuses
anyone else's save and the login is still typed in, D-263) and marks the card `submitted`, or `closed`, which the model reads as a no (closing the form's dialog sends that answer, so the bot isn't left
waiting); `…/vault-cards/:messageId {data}` adds the item a `vault_item` card asks for (claimed `asking` → `adding`,
then `added` with its `itemId`; 409 `bots_vault_card_closed` once settled; a refusal, such as a member's 403
`account_vault_manage_forbidden`, puts the card back) and starts no turn: the card (`MercbotVaultCard.vue`) reads its
item live, with the other cards shown in the same moment (`accountApi.js` `vaultItemReader`: one `GET …/vault?ids=` for
each 50, so a page of 16 cards is one request), and an id the answer leaves out is gone ("No longer in the Vault."), with Show for everyone, Edit and Add for the
home's owners and admins, "Only owners and admins can change this." for the others, and "All items: Settings → Vault";
`…/connect-cards/:messageId
{timeZone, language}` marks a Connect card `connecting` (409 `bots_connect_card_closed` once settled);
`…/drafts/:messageId {action: "send", text, subject?} | {action: "discard"}` keeps the person's edits and sends exactly
that text (from a connected mailbox, or Sedna as the person's own user, D-94; else by the bot on its computer) or
marks it `discarded`. A Send that fails says so in the person's words, never the bot's instructions: 502
`bots_draft_send_failed` "It wasn't sent: <why>", `bots_draft_send_unsure` when its app (Sedna, or a mailbox that
didn't answer in time) may have sent it all the same: the card waits again marked `unsure`, as the page that pressed
Send marks it at once (`useChatActions.js` `settleDraft`), and says to check Sent in that app or address before pressing
Send again, what was typed on it kept (2026-12-11); and 409 `bots_draft_mailbox_gone` when the mailbox it comes
from was disconnected since ("<address> isn't connected any more, so it wasn't sent. Connect it again in Connect accounts,
then press Send."), and 403 `bots_draft_send_switched_off` when Send drafts (Sedna's drafts for a Sedna card) was switched off for its app
in Connect accounts since the bot wrote it ("Sending drafts is switched off for <app> in this home's Connect accounts, so it wasn't sent. An
owner or admin can switch it on there.", the card waiting again; 2026-12-11). A fill the computer refused (its page left the site or moved on) is 409 `bots_form_fill_failed`
with the computer's words and to ask the bot to open its sign-in page again; any other fill failure is logged and said
to have gone wrong on the bot's computer. A Connect card is claimed before its wait is kept, so two presses at once
keep one wait. A secure form is claimed before it's filled (`filling`, opened again when the fill fails) and a
draft as it's sent or discarded, so of two presses at once, or on two servers, one acts and the other is refused (409
`bots_form_closed`, `bots_draft_closed`). The page then asks for the card's bot's reply (`afterCard`); when that reply
fails, the "Couldn't get a reply." line remembers it followed a card, and its Try again asks for the card's reply
(`afterCard`) again rather than the latest message's (`useChatWork.js` `requestReply`, `useChatActions.js` `retry`,
D-204; an app's chat does the same, apps/screens); a reply the server refused says its refusal instead. Every chat
action that fails (a message, reaction, card answer, discussion, Stop, a request's Cancel) shows the server's refusal
in its words, and the page's own sentence otherwise (`saidByServer`). A card is answered once: a question card's picks,
a draft's Send or Discard, a hand-over's Skip or I'm done ("Skipping…", "Handing back…"), a discussion's buttons and a
request's Cancel ("Cancelling…") stay pending while they go, a second press sending nothing, and are ready again when
one didn't go through. A screenshot in the chat whose picture can't load (the computer's files cleared) says "This
screenshot couldn't load." in its tile. The composer invites an answer
while the latest choice card waits for the person looking (`composerPlaceholder.js`).

**Asking first** (architecture §3.7): an action (routines, final steps on a web page, mail, drive, GitHub, Sedna and
connected-app changes, `change_additions`, a command, more than 5 records of a shared table or a list emptied, D-311: counted
at each data tool's entry and decided at the write, so a step's changes past the line all wait on one card and none is
made; an earlier step's changes stay, and the card says so) first meets the asker's policy in this home, set in Settings →
Permissions (`bot_policies`, `approval_rules`): a matching "Always ask" rule wins, a matching "Allow without asking"
rule lets it run, otherwise auto-review (on by default) asks; reversible actions only ask when a rule says so. Rules
are matched to the action by a model call that reads only the action, fenced as information only (its words may be an
email's or a page's the bot copied: words in it saying a rule applies decide nothing), and the asker's rules; when that
call fails or its answer can't be read, the action asks if the asker has any Always ask rule. A rule's behaviour is
exactly "ask" or "allow" (anything else 400 `bots_rule_behaviour_invalid`); a change that leaves it out keeps the rule's.
`personAsked` on an action's input is the model's claim: a share, a forward, a mailbox draft's send (to the draft's own
recipients, as read, never the model's `to`) and a Sedna send or assignment count as the asker's own only when their
latest message (or their pick on a card since) names whom it reaches, each address or name whole, as invitations do
(D-311); a Drive comment, a Sedna draft's send, a GitHub change (its repository, title and number are the model's), a
contact's change or removal (its name on the card is the model's to write) and a connected app's action that reaches
other people (its plugin.json `sends`, `connectorTools.js`) never by the model's word (`botTools.js` turnSays), read once
for each action. Asking parks the action
on a "Go ahead" / "Don't do it" card; approving claims the card in a short transaction, then runs exactly the stored
action outside it and adds its event line, under Connect accounts' per-app switches as they are at the yes: an action an
owner or admin switched off for the card's app since it was made isn't run there (2026-12-11); one that fails adds
"That didn't work" with why for the bot to tell the person: an app's or Mercbot's own refusal as it said it (a switched-off
action's, that it's switched off and an owner or admin can switch it on), anything else logged and said to be a failure
on Mercbot's side. A rule edited or deleted is looked up among the caller's own rules first (`approvals.js`,
`policyRepository.js` `hasRule`, and `deleteRule` answering whether it removed one): another person's, or one that's
gone, is 404 `bots_rule_not_found` before anything sent is read, "That rule isn't there any more: it may have
been deleted in another tab." A web step asks first only when it sends, buys, books, posts, deletes or
saves a change, and the reply straight after a decision takes no new actions. Routes: `GET`/`PATCH
/api/w/:workspaceSlug/bot-policy` (auto-review) and `…/bot-policy/rules` to add, edit and delete rules.

**The agent loop** (D-48, `genesis/program/bots/agent-loop.md`) for every reply, request turn, routine run and app
task:
- **Goals:** a multi-step job opens a goal (`create_goal`, `get_goal`, `update_goal`, `agent_goals` under the seat);
  while one is active each finished turn queues another round, claimed with a lease, until it's complete, blocked (not
  before round 3), at 24 rounds, or when the job's model spend since the goal began, its person's with its bot in the
  goal's chat alone (`chatTurns.js` `spent`, `spentSince` with `chatId`, by `ix_usage_events_goal_chat`; D-48, amended
  2026-12-12; only the per-call rows keep the chat, so a goal older than the 14 days they're kept counts only its
  chat's spend still kept), reaches `AGENT_JOB_COST_USD` (5 dollars by default; 0 for no limit), which a "Stopped working on the goal" line reports ("<why>: <objective>. Ask to
  carry on to continue.", the full stop added only when the objective doesn't end in one, `.`, `!` or `?`: JSKIT's own
  since 0.2.155). A reply that runs out of
  steps or time opens a goal for the request and carries on in rounds by itself. Only the person's own turn opens one.
- **Stopping short:** a reply under 600 characters that ends by announcing its next step, with no result, carries on
  once from its own steps; with a goal active, the goal's next round does instead.
- **Saved steps:** a reply or a goal round writes its steps to `agent_runs.steps` as each finishes, and what started
  it (`agent_runs.input`) from before its first step, a person's reply as soon as it holds its run, before its turn is
  set up (`botReplies.js` `keepStart`), so a server stopping then leaves a reply any server takes up; one whose server stopped is resumed from them by a page retry or
  by the resumer every server runs, unless the person has written since, and one stopped before any step finished
  starts over. Each take-over is counted on the run (`input.resumes`), the resumer's and a page retry's alike (a
  retry claims a run gone stale as the resumer does: `botReplies.js` `takeOvers`); a reply its servers stopped three times while
  it ran (RUN_LEASE.attempts: its start and two take-overs) isn't carried on again but ends with its sorry and
  reference, as a routine's or a task's run is given up (`replyHandover.js` `resumeRun`, `botReplies.js` `replyOnRun`). The transaction that posts a reply clears its steps and input, so a reply posted by a server that
  stopped before freeing its run is never posted again. A routine's, an app task's or a request's run keeps its steps
  on its own row instead.
- **Its person left:** a person's reply is theirs alone (R4), so one whose person can no longer open the chat (they
  left a private room, or the home) is dropped, as it may hold what was theirs, and Mercbot says so in one line under
  no name and with no reason, "Stopped answering Kim." ("Stopped answering someone." when their name is gone)
  (`chatSeats.js` `stoppedAnswering`). The resumer drops one it would carry on, with no model call, its run freed (`replyHandover.js` `resumeRun`, `chatSeats.js` `sayDropped`). One still
  running when they leave runs on to its end, and the transaction that would post it locks the chat first, as a leave
  does, then posts that line in its place and frees its run (`botReplies.js` `replyTurn`, `chatSeats.js`
  `droppedReply`). The same holds for a connect follow-up's reply, whose follow-up row is settled with it, and for a
  round of their goal. The lines such a turn posts before its reply is done (a status line, a sign-in line) are
  posted only while its person can open the chat, under its lock too (`chatSeats.js` `sayWhileOpen`). A chat or bot
  gone or archived drops the reply with nothing said, as archiving says so itself; a chat deleted while the reply
  ran (its last person left a private room) took the run with it, and the reply ends there, with nothing said and no
  failure. Someone who left a public room can still open it, so their reply there is posted.
- **Taken over:** a person's reply holds its run as a routine holds its lease (D-59): each heartbeat locks the run's row
  and checks it's still the run the reply's claim started. Once another server has taken it over (this one stalled past
  the staleness), or no heartbeat went through for most of the staleness, the reply stops at its next step, and its
  steps, its post and its release are refused, so it posts and frees nothing and only the server holding the run
  answers.
- **Handed over:** a server that stops (D-19) takes up no more replies and stops each person's reply still running at
  its next step, mid model call too, with its steps kept; it marks the run stale at once (`agentTables.js` `hold`'s
  `handOver`, only while the reply holds it) and publishes `replies`, on which every server's resumer takes it over and
  carries it on straight away, instead of after the staleness and its next scan (`replyHandover.js`, which also keeps
  the reply's hold on its run). A connect follow-up's reply is handed over with its follow-up (below). A runner told
  while it scans looks again before the scan ends, so no notice is lost to a scan in progress.
- **Stopped by its person** (D-172, `workStops.js`): Stop on the working line (`POST
  /api/w/:workspaceSlug/chats/:chatId/stop`, `chat.stopWork`) stops every turn of the chat's bots running for the
  person who presses it: a reply, a goal round, a connect follow-up's reply, a held computer's warning turn (their
  runs claimed `stoppable` on `agent_runs`), a routine's run and an Apps task's run (a watch's, a button's hand-off, a
  finished command's). It marks each run's own row (`agent_runs.stop_asked_at`, `bot_routines.run_stop_asked_at`,
  `app_jobs.stop_asked_at`), only where the run is the person's; the turn reads its mark at its start and at every
  heartbeat after, and one on the server the Stop reaches stops at once (`forTurn`). One already stopped when it starts
  makes no model call; otherwise its model call ends there, mid stream, and a tool call under way is no longer waited for (`stopWithTurn`; each call also gets the stop as its
  `abortSignal`), so the tool it would call next never runs and nothing it would say, and no card it would show, is
  posted. The server holding the run then ends it (`ended`), never handing it over: one "Stopped" line ("Pat stopped Chef's work
  here before it finished."), what its tools did before stays, a reply's run is let go (a stopped run that the resumer
  takes over from a server that went away is ended the same way at once), a routine's or a task's run ends unfailed
  (a routine runs again at its next time; a one-off is removed as after any run), and a goal open in the seat pauses,
  so no round takes the work up again. A stopped reply's or goal round's job is dropped (2026-12-18): the bot's open to-do card is marked `stopped`
  (it shows "Stopped", and the next list is a new card), its job notes are cleared, and the bot reads the line as
  "Pat stopped your work on the request above. It's dropped: don't do it unless they ask you to carry on."
  Nothing more of the person's turn starts after it: the bots they asked after
  the stopped one, a follow-up round and a message that arrived meanwhile wait for them to ask again. The Stop answers how many runs it reached (`{ stopped }`); with only other
  people's work running there it is refused, 403 `bots_stop_not_yours`, "Only the person a bot is working for can stop
  it.", and marks nothing; a run whose server stopped beating isn't counted as anyone's (`anyStoppableIn`, 2026-12-11),
  nor is a routine's run or an Apps task whose lease lapsed (the `workingIn` filters, 2026-12-12), so Stop is never refused over work nobody is doing. A request's step and a discussion's turn aren't on it: their cards' Cancel and Stop end
  them. A tool's own work on its far side is not undone: a computer step, a shell command, an app's call or a picture
  being made finishes there, and only its answer is dropped.
- **Messages mid-reply:** what the person writes while a reply works reaches the bot with its next tool result, when
  the message is for that bot (R3), and that reply then counts as answering it.
- **To-do list and job notes:** `update_todos` keeps one `todos` card per job, updated in place
  (`MercbotTodoCard.vue`), each update told to the chat's pages as it's made (`post([])` tells them, `botReplies.js`
  `postNow`), so its ticks show while the bot works, not with its reply; `keep_notes` keeps the bot's own notes for the job on its seat (`chat_bots.job_notes`, up to
  30, never shown). Both are in the state note at every turn.
- **Checks on a reply:** a reply the provider cut off part-way (the model's last step ended for its length limit, an
  error, or another reason than finishing: `generateReply`'s `cut`) is written again, whole, once (`CUT_CHECK`), before
  any other check, and only the whole one is posted; leaked model markup carries on once and is always cleaned from what
  people see; a reply that says it handed its screen over, or left work on its screen for the person (D-153: a
  sentence naming its screen, computer or browser and something left for them, "for you", "you can", "ready to send"),
  with no card under it; a reply that says files are attached when no card will show, or claims a change no tool made, or reports actions its tool record
  doesn't support (one short call), or leaves more than `LEFTOVERS_MOST` (3) files in the person's folders (D-184: told
  to keep the results the person asked for and put its in-between files in /work), is sent back once, told what the first
  pass already did; internal `/files/...` paths are taken out of what people see (`withoutPaths`), but a Markdown link's
  target stays whole, so a page's name linked to its path opens the page; a password kept in the home's Vault
  never shows in the chat.
- **The job's end (D-184, `jobEnded`):** once a reply is posted, the bot's working folder in the chat (`/work`) is
  emptied through `files.shell.clearWork`, unless its goal is still open (active, or paused until the person answers its card: its next round needs it); the shell keeps it
  while one of the bot's commands still runs, and that command's end brings a reply that empties it then.
- **Repeats:** the 3rd, 5th and 8th identical tool call in a row gets a `reminder` in its result.

**Requests between bots** (D-46, O22, `botRequests.js`): `ask_bot` sends another bot of the home a brief for the
person the asking bot works for and waits; `message_bot` passes the task on for the other bot to answer the person
itself, in the asking chat. Neither reaches a bot seated in the asking chat (D-124): that is a tool error, "<Bot> is in
this chat: mention it (@<Bot>) so it answers here", and no request or card is made; every bot's rules say to @-mention
a bot that's present instead. Requests keep their own limits below, apart from the chat's bot-to-bot limit. Each is a `bot_requests` row (its asking seat, chat, steps and card, and the turn that asked it, `turn_id`, which every AI call of its steps is recorded in, D-73) with one
`bot_request` card in the asking chat showing Starting, Working, Has a question, Waiting for your OK, Done, Couldn't
finish or Cancelled (`MercbotRequestCard.vue`). The asked bot works on the brief and its own thread from the asking
chat (below), with its own steps on the request, and never reads the asking chat's messages or summary; what it posts, its cards and its answer go to the asking chat, under that
chat's readers (D12, D13). Not seated there, each line it posts there keeps the bot that asked it (`body.askedBy`, its
id and name, `chatSeats.js` `askedSeat`, and after a person answers one of its cards, `botCards.js` `seatFor`), so the
timeline names its author "Learner, asked by Mercbot" (`messageAuthors.js`, the asking bot's current name while the chat
or the home has it) and so does its notification's title (`pushSweep.js`); its `working` events there carry the same
`askedBy` (`chatSeats.js` `working`, `doing`), so the chat's status line draws its face named the same way; once it has a
seat there, it is named alone. It never uses the asking chat's computer, which is that chat's leader's (D-197): its state note
tells it to say in its answer what's needed there. Next
steps are claimed with a 120-second lease and SKIP LOCKED by every serving server, woken by the `bots-requests`
notice. A step's heartbeat renews its lease only while it is held (`extendLease`), so a renewal that reaches the database
after the step let go never locks the next step for a lease no server holds. A server that stops hands its step in progress over at once: its turn stops at its next step, the request is
due again with its turns, attempts and reply as they were, and `bots-requests` has another server carry it on from the
steps it kept. Request turns are `viaBot`: anything needing approval asks the person, and the answer resumes the request.
Limits: passed on at most twice, no bot already in the chain, one open request per pair and person, 3 questions, 8
turns; three failed attempts fail it. When the asking bot's own turn keeps failing while the request is open (a
question back waiting on it), the request stops as Couldn't finish with no question left on its card, so it never
waits for ever. A request whose asked bot was archived or deleted after it was asked ends as
Couldn't finish, and the asking bot hears so, while the asking chat is still open. `POST /api/w/:workspaceSlug/bot-requests/:requestId/cancel` is the person's it's for (404
`bots_request_not_found` otherwise); a step still running stops with it, mid model call too, so nothing more of it
runs, calls a tool or is posted: at once on the server running it, at the step's next heartbeat from another server
(`RequestCancelled`). A Cancel and the asked bot's answer each change the request only while it's still open, so the one
that lands second changes nothing: a Cancel answers the request as it now is, and a late answer is told the request was
cancelled or already finished.

**Hand-off threads, and bringing the asked bot in** (D-291, O22). Each request keeps what it ended with in
`bot_requests.answer`: an ask the answer `answer_request` gave, a pass the text of the reply the asked bot posted in the
chat, at most 4,000 characters (`botRequests.js` `postedReply`; a turn that posted none keeps what it had). A pass whose
turn ends on an approval card is `waiting_approval`, not done; the person's answer gives it one more turn
(`approvalAnswered`), after which it is done. A new request carries the asked bot's thread from the same chat
(`threadFor`, `threadText`): its earlier requests from that chat (`conversation_id`) to that bot, `done`, asked before
this one (`records/workRepository.js` `doneRequests`, filter `idBelow`, one read by `ix_bot_requests_chat` of each one's
kind, brief and answer, never the steps it kept), newest
first, at most 5, each brief clipped to 1,200 characters and each answer to 1,500, the whole at most 8,000, the oldest
dropped first. `targetPrompt` puts it before the brief, as "Your earlier work from this chat, newest first:" and
`- You were asked (pass|ask): "…". You ended with: "…"` for each; the rest of the prompt is unchanged ("You don't see
the chat it came from"), with no chat history and no summary (`briefOnly`). Read through the request's own chat, it
holds nothing of another chat's hand-offs (D-113). A bot added to a chat (`records/chatRepository.js` `addBots`) reads
it from the earlier of its first hand-off's card there and its 30-message window's start (`records/seatWindows.js`
`startsFor`: one read of the window, one of the added bots' first cards, the `toBotIds` and `firstCard` filters, any
status), and its join line says "<Bot> joined. It reads from its first hand-off here. Ask it to read further back."
(`chatInvites.js`). While seated, each of its turns ends its state note with "Your hand-off work in this chat before
you joined:" and the same list (`botReplies.js` `handOffsIn`, through `stateNote`), when the turn works on the chat's
history; a routine's or a watch's run, a discussion's turn (D-291, amended 2026-12-12) and a request's seat
(`chat_bot_id` null) get none. The
chat's bot brings it in only on a card: `invite_bot { bot }` (`roomTools.js`, `ROOM_ACTIONS.invite_bot`, always
asking "Bring <Bot> into this chat?" with what it will read, as `startsFor` works it out: from when it first worked on it
here, the last 30 messages, or the whole of a short chat) is offered in a person's own turn to a bot seated in the chat, never to a
request's seat, and is one of `PERSONS_OWN_TOOLS` (`botTools.js`), refused in work another bot asked for. It refuses in
its answer, with no card, the everyone chat and a one-to-one chat (offer `start_room` instead), itself, an archived
bot, one already in the chat and an unknown name. The person's yes adds the bot as them through Invite's add
(`chats.addMembers`), so `requireMayInviteBots` decides; a refusal shows on the card ("<Bot> wasn't brought in") and
nothing is added. The bots' rules (`botAgent.js`) say to offer it when hand-offs to the same bot from the chat have
grown long or involved (three or more, or the person keeps going back and forth), or the person asks for that bot,
and never to add a bot without the card. A request's later turn, carrying on from its kept steps, reads "(You're
carrying on with this request: …)" (`botReplies.js` `CARRYING_ON`), not `CHECKS.resumed`; and a request's seat in an
app's chat gets no app's-bot note (`botTurns.js`: only `seat.chat_bot_id`).

**A held computer's warning** (D-153, `holdWarning.js`, from the computers' `onHoldEnding`, registered in `botLoops.js`;
its prompt in `replyPrompts.js`): a hand-over holds its computer awake for an hour at most
(`genesis/program/computer/bot-computer.md`). 5 minutes before that hour ends, on the server running the computer, the bot gets a turn of its own in its chat, run
as a person's reply is (claimed, its steps kept on its run and carried on by another server if this one stops), for
the person its hand-over waits on (the card's `for`), only while that hand-over is unanswered: the bot's latest
hand-over card in the chat still `pending` and its seat's `waiting_task` set. Its prompt says the computer goes to
sleep in 5 minutes and everything open on it (tabs, what's typed into forms, that page) goes with it, to read what it
needs from the screen now and keep it in its reply or with `keep_notes`, and to tell the person briefly. The turn has
no `ask_for_help` and no `open_on_screen` (`turnTools`' `handsOver`, `botTools.js` `HAND_OVER_TOOLS`), so the hold can't start over; its reply is what the person sees, and its
card stays as it was. A bot still replying in that chat is asked again 30 seconds later, while the hold lasts; an
ordinary idle sleep, with nothing waiting, starts no turn.

**Connect follow-ups** (D-77, `connectFollowUps.js`): `suggest_connect` posts a Connect card with the task the bot will
do once the app is connected, and tells the bot to stop there: it never opens the app's website meanwhile. Starting the
sign-in from it keeps a `waiting` row in `connect_follow_ups` for the card's seat. Integrations tells the bots of every account that turns connected inside the transaction that saves it
(`connections.whenConnected`), which marks `ready` the rows of that home and app whose sign-in began in the last 30
minutes. Once that commits the same server starts them: one whose chat or bot is gone is closed, one whose app isn't
connected after all waits again, one whose seat is busy starts when that reply ends, else a minute later, its card
showing the app signed in meanwhile (`signedIn`, still `connecting`, which the card shows as Connected). A start
claims the seat's reply and holds the row under a 90-second lease with a run id (`runLease.js`); its first run turns
the card `connected` in the same transaction, so it is followed up once whichever server does it. Every server sweeps
once a minute: it removes rows waiting more than 30 minutes and ready ones no server could start for that long, and
starts up to 20 ready rows nobody started within 10 seconds or whose lease lapsed. A server that stops hands its
follow-ups in progress over without waiting for them (their chat freed and their lease ended) and publishes
`connect-follow-ups`, on which every other server sweeps at once.

**Long chats** (D-41): one summary per chat (`agent_summaries`, keyed by the chat), made in the background past the
agent loop's thresholds and read by every bot of the chat, as the chat's first message after the shared prompt start
(`generateReply`, D-270), never in the system text. It is made through the chat's own reader
(`records.readers.forChat`, acting for no one), so no read can reach past the chat; a chat's only bot reads a summary
that keeps what it did with its tools, while with several bots the summary holds each one's words and records only.
Nothing before the earliest point any of the chat's bots reads from is measured or summarised (`botHistory.js`), so a
bot joining a long room makes no model call over the history it doesn't read.

**A bot's window** (D-117, `records/seatWindows.js`). A bot invited into a room with more than 30 messages reads it from
its seat's start (`chat_bots.reads_from_message_id`, the 30th-newest message then, or its first hand-off's card there
when that is earlier, D-291; null, the beginning, for every other seat), as `genesis/program/bots/chats.md` says. A person's turn reads the chat after its summary only when the
summary was written at or past the seat's start, else from the start with no summary; routines, watches and
follow-ups read as before. Its state note then says "You read this chat from <time>: N earlier messages aren't in your
view. If someone asks you to read further back, call read_further_back.", N counted up to 1,001 and said as "1,000+"
past 1,000, as the rooms memory says it, so a long room's note costs every turn what a short one's does.
`read_further_back` (`roomsMemoryTools.js`, a
person's turn, defined the same in every chat so the cached prefix is too, R5) takes `messages` (1 to 200, 100 when
left out) and moves the speaking bot's start back by that many of this chat's messages from its next turn on (one
count of at most the messages it moves and 1,001 more, however long the chat, one read of the new start, one write),
answering how many more it now reads and how many are still before them (said as "1,000+" past 1,000), or "You already
read this whole chat." A bot invited again after leaving starts afresh.

**Background work in a chat** (`backgroundRuns.js`, `botLoops.js`): a watch's run, a finished background command's
follow-up and an Apps task each run in their bot's seat in the chat, as their own person, and don't start when that
seat, its bot or chat is gone, archived, or the person can no longer open the chat (they left it, or the home:
`chatSeats.js` `backgroundSeat`, which checks their membership, as a public chat reads the same for anyone). That is
checked as each starts: one already running when its person leaves posts what it does. A routine's run reads its instructions and its own last 3 runs, not the chat or its summary
(D-57); a watch run likewise its own (D-60), neither with its seated bot's hand-off thread; a finished command's
follow-up the chat's last 6 text messages in words only. A button's hand-off to a bot (Apps) runs in the presser's direct chat with that bot, made on first use. Routines
are `genesis/program/bots/routines.md`.

**Bot events** (`GET /api/w/:workspaceSlug/bot-events`, server-sent, from any server through PostgreSQL `NOTIFY`, `@local/notices` topic
`bots`): `messages` and `working` (`{ chatId, botId, working, status, at }`) for a chat's people, `chat` (members, title,
archive, deletion), `bot` (the home's bots changed), `computer` (`{ chatId, control }`: who has the chat's computer) and
`home-changed`. The stream ends with its page, so no subscription or keep-alive outlives it. One person keeps at most 8
open in a home on each server (`registerRoutes.js` `BOT_EVENTS_MOST`, counted by `@local/account/stream-places`
`streamPlaces`, each server its own, as each holds its own connections, D-15): one more is 429 `bots_events_too_many`
("You have 8 pages open on this home's chats: close one, then reload this page.") until one of theirs closes. Pages then read that chat
again and catch up on its messages only if they're loaded (`useChatEvents.js`, `useChatMessages.js`), and put the
"new" divider above the first message after the person's read point for that visit; the status line and moods are
per chat and per working bot (`useChatWork.js`).

**The status line says the run's step (R9, D-155, `stepLine.js`).** Every turn (`replyTurn`) has a line: "Thinking it
over…" as it starts; each of its tools, wrapped, says its step before it runs, in words made from the tool and what it
works on (`stepWords`: "Opening facebook.com…" from `openWebPage`'s address, the page's site for `useWebPage`, a file's
name for `readFile`, a family's words (the Builder's app steps their own: "Saving the app's draft…", never the email's
words its name's "Draft" would match) or the tool's own name in words for the rest, never what the model wrote for it,
which may hold a password, but for a command's reason, which its "Ran a command:" line in the chat shows too: "Running
a command: Making a GIF…", "Still running a command (20 s): Making a GIF…", with the Vault's values blanked by the
turn's `secrets.messages` as that line is, then on one line, cut at a word within 160 characters, and none when the
Vault can't be read; D-155 amended 2026-12-20); a step still going after 20 seconds says how long it has waited, every 10 seconds, then
each minute ("Still waiting for facebook.com to open (1 min)…"); a finished step says what comes after it ("Reading the
page…"), told behind the step's answer, which goes back to the bot at once (a request the step made is never held up
by the line); the reply written, "Writing the reply…" until it's posted (not for a PASS). Side by side, the line
follows the oldest step. A long turn stays this one line, changed in place, never a message of its own (no new post, no
notification): once the turn has sorted emails (an `organise_email` that went ahead, "Archiving emails…", never its
label) the line counts them, and once it has run a minute it says for how long, the turn's minutes then being its one
time ("Archiving emails · 50 done · 6 min", "Still waiting for facebook.com to open · 2 min"), said again as each minute
passes. A step a connected app holds up for a second or more names the app until it ends, as the account's paced fetch
tells it (`@local/account/app-waits`, `appRequests.js`): "Gmail is slowing us down…" when the app asked to wait (inside
the hold-off of a busy answer, this request's or another's), "Keeping to your Request pace for Gmail…" when the account's Request pace has its turn later. Each change is said once, in order, a `working` event with `status`, `at` (when the line started
saying it) and `forUserId` (the person the work is for, whose Stop ends it) to everyone in the chat (`chatSeats.js`
`doing`), and kept on the seat's run while the turn holds it
(`agent_runs.doing`, `doing_at`, through the reply's hold, so a run another server took over keeps nothing of this
one); the posting transaction clears it (`settle`), and once the turn is over nothing more is said. A failure to say
it is logged, never the turn's. A chat as every route answers it has each bot's `working` (`{ status, at, forUserId }`,
null when it isn't): a run that still beats and has said something, so a bot deciding whether to join in (D-129) shows nothing.
The page shows the newest step it heard; its first list, a chat read and a reconnect's list rebuild it from the server
(`useChatWork.js` `chatFromServer`), skipping a step older than one heard and a bot heard stopping after the read was
sent, and a reconnect's list, the server's whole word, stops a bot whose end the page missed. A routine's or an Apps
task's run shows its steps live, but isn't kept: a page opened during one shows it from its next step. While a bot
works for the person on the page, the line ends with Stop (`MercbotStatusLine.vue`, a neutral pill named for the
bots it stops, beside the line's live region, not in it; `useChatWork.js` `worksFor`); nobody else sees it. A Stop with
nothing left to end says so, and a refused one says why (`useChatActions.js` `stopWork`).

**For a copy built on Mercbot:** `bots.answerOnce(botId, { question, purpose }, options)` gives one answer the
person's bot writes in its own voice, knowing its template as in its chats (`botNotes` with `templateOf`), kept nowhere
(refused work throws the refusal, D-73; any other failure answers
"" and logs one line naming the bot, what the answer was for and what broke); `records.messages.rewriteCards({ botId, kind, slug, homeId }, { merge, drop }, options)` changes the cards of
one kind naming one slug in every chat of a bot in a home, answering only the cards the caller sees, each with its
chat (`chatId`).

## Proved by

- `tests/server/buildingMode.test.js` (D-324: a chat makes an app until its mark, and stops once quiet past it; only
  the Builder's own turn building, or in an app's chat, makes one; its reply reads the whole chat and its steps, and
  the script writer's rounds, may write 128,000 tokens)
- `tests/server/goalStalls.test.js` (D-325: a goal round that only thought, after a reply that only thought, stalls its
  goal; one that ran a tool, or followed a reply that did, goes on)
- `tests/server/countryInTurns.test.js` (the turn's state note says its person's country, none for a person with none,
  and the instructions say to lean on it)
- `tests/server/builderOwnChatTools.test.js` (the Builder making apps in its own chat: `build`, with its role's tools alone;
  its other turns with its role's tools and, leading, the chat's computer, never the home's accounts; a main bot that is
  the Builder too: `build` in a Making apps chat, its role's set in an app's chat, the main bot's set and the hand-off
  everywhere else)
- `tests/server/turnToolCount.test.js` (every kind of turn of every bot within 128 tools, a main bot that is the Builder
  too's included; each set in one order, word for word the same from turn to turn and home to home)
- `tests/server/botTurnsStateLines.test.js` (among others, the Builder making apps, and in its other turns, told whom it
  passes other jobs to; a main bot that is the Builder too told it's the main bot first)
- `tests/server/makingAppsHandOff.integration.test.js` (an app asked for in the main chat: the Making apps chat made,
  the brief posted, the build turn there with the building tools)
- `tests/server/toneLayers.integration.test.js`
- `tests/server/toneChatOnly.test.js`
- `tests/client/vaultCard.vitest.js`
- `tests/client/secureForm.vitest.js`
- `tests/server/leftoversCheck.test.js`
- `tests/server/workJobEnded.test.js`
- `tests/server/chatSpeaking.integration.test.js`
- `tests/server/botTalk.integration.test.js`
- `tests/server/botTalk.test.js`
- `tests/server/runClaims.integration.test.js`
- `tests/server/chatReach.integration.test.js`
- `tests/server/replyAtSize.integration.test.js`
- `tests/server/glassWall.integration.test.js`
- `tests/server/glassWallPrompts.integration.test.js`
- `tests/server/modelInputPaths.test.js`
- `tests/server/speakingUsage.integration.test.js`
- `tests/server/joinInChats.integration.test.js`
- `tests/server/stepLine.test.js`
- `tests/server/stepStatus.integration.test.js`
- `tests/client/chatWorking.vitest.js`
- `tests/e2e/working-steps.spec.ts`
- `tests/server/discuss.integration.test.js`
- `tests/server/botsTogether.test.js`
- `tests/e2e/chats-together.spec.ts`
- `tests/client/discussionCard.vitest.js`
- `tests/server/findInChat.integration.test.js`
- `tests/server/botRequests.integration.test.js`
- `tests/server/botRequestLimits.integration.test.js`
- `tests/server/botRequestCancels.integration.test.js`
- `tests/server/botRequestServers.integration.test.js`
- `tests/server/workStops.integration.test.js`
- `tests/client/stopWork.vitest.js`
- `tests/e2e/stop-work.spec.ts`
- `tests/server/botRequestsBrief.integration.test.js`
- `tests/server/botRequestThread.integration.test.js`
- `tests/server/replyOwnName.test.js` (a reply that is only PASS posts nothing)
- `tests/server/inviteBotCard.integration.test.js`
- `tests/server/connectFollowUps.integration.test.js`
- `tests/server/compaction.integration.test.js`
- `tests/server/botGoals.integration.test.js`
- `tests/server/hearWhileWorking.integration.test.js`
- `tests/server/replyCheckpoints.integration.test.js`
- `tests/server/todos.integration.test.js`
- `tests/server/stopShort.integration.test.js`
- `tests/server/cutReplies.test.js`
- `tests/server/approvalAction.integration.test.js`
- `tests/server/cardFailures.integration.test.js` (an approved action's and a draft's Send failures, and Connect accounts' switches at the yes)
- `tests/server/approvals.test.js`
- `tests/server/backgroundPerson.integration.test.js`
- `tests/server/workKinds.integration.test.js`
- `tests/server/botModelFailures.test.js`
- `tests/server/mentions.test.js`
- `tests/server/chatReactions.integration.test.js`
- `tests/server/typingClosesCard.integration.test.js` (typing closes the person's own newest open card, and no other)
- `tests/server/askCards.integration.test.js` (one ask card for its person, kept open while they write and never posted again while it is open)
- `tests/server/promptPrefix.test.js`
- `tests/server/appsRules.test.js`
- `tests/server/cachePrefix.test.js`
- `tests/server/botWindow.integration.test.js`
- `tests/server/turnContext.test.js`
- `tests/server/botTurnsStart.test.js` (a turn's start: its reads together, and the person's language line)
- `tests/server/eventStreams.test.js`
- `tests/client/chatReplies.vitest.js`
- `tests/client/chatTimeline.vitest.js`
- `tests/client/chatNews.vitest.js`
- `tests/client/chatComposer.vitest.js`
- `tests/e2e/shell.spec.ts`
- `tests/server/chatCatchUp.integration.test.js`
- `tests/server/pausedHome.integration.test.js`
