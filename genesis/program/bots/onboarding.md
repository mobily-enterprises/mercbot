# The welcome chat and a bot's first chat

A person's first visit to a home opens their welcome chat with the home's main bot, and every bot's first chat with a
person opens with its greeting (D-10, D-109, D-112). In a new home the main bot is made here, with the home's everyone
chat (D-294), and named by the person, then asks its owner the home's tone (D-276) and what the home is for.

## Sources

- Main: `packages/bots/src/server/onboarding.js`
- `packages/bots/src/server/mainBot.js`
- `packages/homes/src/shared/tones.js`
- `packages/bots/src/server/botWriting.js`
- `packages/bots/src/server/botTeams.js`
- `packages/bots/src/server/botList.js`
- `packages/bots/src/server/botCards.js`
- `packages/bots/src/server/botChat.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/records/chatRepository.js`
- `src/components/mercbot/useOnboarding.js`
- `src/pages/w/[workspaceSlug]/index.vue`
- `src/components/mercbot/MercbotIntro.vue`
- `src/components/mercbot/useChatActions.js`

## Public contract

**The welcome chat** (`POST /api/w/:workspaceSlug/chats/welcome`, the page's first visit): the person's direct chat
with the home's main bot, Private and readable only from itself like every chat with a bot (D-117), made once (two first visits at once make one), answered as the
chat list shows it. In a home with no bot yet, the main bot comes with it ("Mercbot", colour `#1C1C1C`, on Mercbot's
general template, `mainBot.js` `MAIN_BOT`: never archived or removed, and the home's Builder until another is chosen) and the chat's script starts at `start`; in a home that has one, a newcomer is greeted at
`intro-greet`. The chat's `onboarding_step` names where the script is. A home without its everyone chat gets it in the
same transaction (D-294): Public, named after the home ("Everyone" for none), every active member and the main bot in
it, pinned first under Rooms for each of them (O9, `genesis/program/bots/chats.md`); everyone in the home hears it made
(a `chat` event, `created`). The page asks for the welcome while the person has no chat but the everyone chat
(`index.vue`), and opens the shell on the welcome chat (`?chat=`), as the everyone chat is the list's first.

**The script** (`ONBOARDING_STEPS`): each step appends messages and names the next; the page waits the step's delay (`chatsApi.js` `ONBOARDING_TIMING`: 1.5 s before each short step, 2.5 s before the two explaining ones, so a line arrives as a person reads, never more; `tone-set`, after the home's tone card is answered, 1.5 s with "Typing", while the card's own step waits on the person),
then asks `POST …/chats/:chatId/onboarding/advance {step}`, which runs only while the chat is still at that step
(another page may have moved it on). A card answered just before the person switched chats still lets the welcome
chat carry on: the page reads that chat's step, not the chat now open. Each step's words come first, outside the transaction (a model call is never held
under the chat's lock), and a paused home (D-73) gets the steps' own words with no AI call.
- `start`: "Good to have you here, <first name>. From now on I'll be looking after things for you, at work and at
  home." and a name card ("First things first: pick a name for me. You're free to rename me any time.") with name
  ideas; `POST …/onboarding/name {name}` answers it (409 `bots_choice_closed` once it isn't open), then `confirm`
  ("<Name> it is. Nice to meet you properly, <first name>!") and `rename`, which renames the bot for everyone in the
  home with a "Renamed to <Name>" line.
- For the home's owners (`homes.tone.change`, D-276), straight after the rename, a `home-tone` card: "How should the
  bots in this home sound in chats?" with "Serious", "Serious but balanced", "Neutral", "Slightly playful" and "Very
  playful" ("Neutral if you're not sure. You can change it, and each bot's own, any time."). Answering it saves the
  home's tone (`mercbot.homes.tones` `changeHomeTone`, in the answer's transaction) and moves to `tone-set`: "<Level> it
  is. Chats inside apps stay calm: never more playful than Neutral.", with the `home-for` card after it when it
  applies. Typing instead leaves the home Neutral. A returning person who owns the new home gets the same card
  after their short greeting.
- While the home has no bot but its main one (the starter apps' bots, Planner of the sample Calendar, not counting:
  D-277), a `home-for` card: "What's this home for? I can suggest a few bots to
  help with it." with "Describe what I need", "Show me ready-made sets" and "Not now" ("You see them before anything
  is added, or just type to skip."). Answering it answers `addBots` (`describe`, `teams`, or null), which opens Add
  bots on the page (`useChatActions.js`) and moves on to `about`; nothing is added until the person says so there, and
  the teams are never listed in the chat.
- Nothing asks whether anyone else will use the home: its everyone chat is there from the welcome (D-294). A welcome
  chat that was waiting on that question when it went moved on to `about`.
- `about` ("A bit about how I work:" and the offer to connect email), `connect` (a Gmail Connect card) and, once the
  person has done nothing more, `await-nudge` ("Whenever you're ready, the Gmail card above is still there to
  connect.").
- Typing at a step waiting on a card (`ask-name`, `home-tone`, `home-for`) passes the card over and moves on to
  `about`, without a rename or bots offered; typing makes the Gmail nudge unneeded.
- Writing at `start`, before the greeting came, has the greeting written above the person's message, in the message's
  transaction (`beforeMessage`), and ends the script: its cards would arrive after the bot's answer (D-238).
- **A person who has met Mercbot** (a welcome chat with a main bot in another home that has begun, its greeting written,
  whether or not its naming card was answered (D-241), or a greeting all along: `records.makers.metMainBotElsewhere`, read as the bots' system) gets a short welcome in a new home (D-238):
  `start` says "Welcome to <home>, <first name>. I'm <bot>, this home's main bot: rename me on my card whenever you
  like." with the `home-tone` or `home-for` card as they apply, no name card; and `about` ends the script, with no
  "how I work" and no Gmail card.

**A bot's first chat** with a person (a new bot's direct chat with its maker, a bot opened from the sidebar's Bots, the
main bot meeting someone new), Private like the welcome chat: `intro-greet` greets with its template's greeting, which says who the bot is and gives examples of what to ask,
asking nothing (D-203); a bot on
Mercbot's general template writes a greeting instead (falling back on "Hi <first name>, I'm <Bot>. Happy to get started
whenever you are."), then `intro-ask` posts a generated first question as a `first-task` card (single or several picks,
with "Something else"; falling back on "Where should I start helping?"). A first question is dropped once the person
has already asked for something.

**Bots added together** (a team, or Add bots' batch, D-105, D-109) are introduced in the person's welcome chat by the
main bot as one message, "Your home's new bots are here: <names>. Start a chat with one of them whenever you like."
(a single bot "Your home's new bot is here: <name>. Start a chat with it whenever you like."), with a Message for each (`team`); they open no chats of their own. A starter app's bot
made as its app comes (Planner, D-277: `botTeams.js` `appBot`) isn't announced; the apps tour introduces it.

**On the page** (`src/pages/w/[workspaceSlug]/index.vue`, `MercbotIntro.vue`, `useOnboarding.js`): a person's first
visit to a home with no chats yet makes their welcome chat, shows the intro slides, then opens the shell on it; opening
a chat at a step advances it after the step's delay, and an archived chat's steps wait until it's back in use. While
the person's chats are read the page shows the shell's own loading look ("Loading your chats…"), and a read that failed
says "Mercbot couldn't load your chats." there with Try again. The intro's slides are each said to a screen reader as
they come, and Previous back to the first slide gives its focus to Next (`genesis/program/application/home.md`).

## Proved by

- `tests/server/welcomeChat.integration.test.js`
- `tests/server/homeTones.integration.test.js`
- `tests/server/onboarding.test.js`
- `tests/server/firstUse.integration.test.js`
- `tests/client/welcomeAnswers.vitest.js`
- `tests/e2e/chats-first-run.spec.ts`
- `tests/e2e/new-home.spec.ts`
