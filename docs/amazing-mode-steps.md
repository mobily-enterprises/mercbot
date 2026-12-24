# Amazing mode: how it is built, step by step

**Status: agreed with the owner (D-322, 2026-12-20). Built since; where this file and the code differ, D-331 and D-333 (`decisions.md`) and `genesis/program/application/amazing-mode.md` say what holds (tapping things with a peek first, one `manage` tool, the quiet corner, room invitations).** The specs and constraints are in
`docs/amazing-mode-design.md`; read it whole before any step. This file says how the work goes and what each step
does. Line numbers are from 2026-12-20 and drift: find the code by name. Anything marked *(unverified)* is checked
first by the step that needs it.

## How we work

Amazing mode is built **one step at a time, with the owner checking each step in Preview before the next starts.**
Nothing is planned in bulk and shown at the end. Preview is the running app the owner tries, at the address their host
gives them; a copy built on Mercbot checks each step in its own app.

1. **One step at a time.** A step is one small change the owner can see and judge. Step N+1 starts only after the
   owner says OK to step N. A step marked L or M–L, or with parts sized apart (step 7's server and scenes), is split,
   when it is built, into smaller pieces, and each piece is shown, accepted and saved the same way.
2. **Before building a step,** read that step's section here, the design's constraints, the files it names and the
   JSKIT guide pages its work needs (client features, data access, typed features, tests). Confirm what it marks
   *(unverified)*. If the code says something different from this file, stop and tell the owner before going on.
3. **Build only that step.** No work from later steps, no unrelated tidying, nothing "while we're here". Normal mode
   stays as it is, except where the design's constraint 2 says a change shows there too.
4. **Prove it.** Write the step's own tests, see each fail once, then pass. Run lint and only those tests, plus the
   existing tests the step names as "must keep passing". Never the whole suite in the middle of a step.
5. **Show it.** When the step works and Preview runs it, tell the owner it is ready, with the step's "You check" list
   written out as clicks: where to go, what to do, what to look at, on a computer and at phone width.
6. **Stop and wait.** The owner tries it. Their changes are made inside the same step and shown again. The step is
   done only when the owner says it is.
7. **Record it.** A step that changes a decision writes the amendment into `decisions.md` with the next free D-number
   (the numbers below are guesses). The step updates the design file if it taught us something the owner agreed.
8. **Save each step on its own,** once the owner accepts it (each piece of a split step, once accepted): one saved
   change per step or piece, so any of them can be looked at or undone alone.
9. **The whole-project check runs once a milestone is done,** with the owner's OK: each milestone (after steps 3b, 6,
   9, 13 and 15) is one change, and its whole check (`npm run verify`) is that change's one run at its end, as
   AGENTS.md says. The next milestone's first step waits until that check passes; a failure is fixed first. While a
   milestone is under way, each step runs only the files it touches (Test commands, below).
10. **When unsure, ask.** A product choice the step meets (marked **Owner decides** below) is asked as a question with a
    recommended answer, before building that part.

### Milestones

- **A. A simpler chat (steps 1–3b):** amazing mode works as a chat with Mercbot as a character.
- **B. The world (steps 4–6):** the melt, the doors, walking into rooms. Nothing on the server yet.
- **C. Rooms come alive (steps 7–9):** places, Mercbot as guide, Mercbot taking you there. The server steps.
- **D. Working together (steps 10–13):** people, colleagues stepping in, the Workshop, one-tap connect.
- **E. First impressions (steps 14–15):** first run as a conversation, hiring colleagues.

### Test commands

Run each file a step touches as README's "Check changes" says, which is the one place that lists the commands: the
section's own command (`npm test -- tests/server/<file>`, `npm run test:client -- tests/client/<file>`), through the
host's check runner where it has one, and a browser spec only through the host's managed browser runner where it has
one, never by starting Playwright or `npm run test:e2e` in the session. A step that adds a migration also runs
`npm run test:migrations`.

---

## Milestone A: a simpler chat

### Step 1 — The switch and a plain amazing shell (M)

**Goal:** Account menu → **Amazing mode** shows the main chat full-screen, plain and working (send, reply, cards), with
**Normal mode** in Mercbot's menu.

**Server:** none. The main chat is the person's direct chat with the main bot, made on first use by the existing
direct-chat route (`chatsApi.direct(mainBot.id)`, `POST /bots/:id/direct`) *(unverified: that it runs no welcome
steps)*.

**Files:**
- `src/components/mercbot/useShellChats.js` (new) takes the chat wiring out of `MercbotShell.vue`: the `chats` list,
  `useChatMessages`, `useArchivedChats`, `useChatWork` and `chatFromServer`, `useChatEvents`, the `MERCBOT_CHAT_KEY`
  provide, `useChatActions` (about lines 95–547 before normal mode's cleanup, D-323, which moved them a little: the
  shell now passes `manages` to `useShellDialogs` for members' Settings, gives the search palette `openAppsHome` and
  `startApp`, and the sidebar has no `skills` event). It is called **once, in the home page**
  (`src/pages/w/[workspaceSlug]/index.vue`), above both shells, so switching mode reads nothing again. It takes the
  current chat as a lazy `computed`.
- `MercbotShell.vue` uses it, and nothing else changes.
- `shellPreferences.js`: `mode: "normal" | "amazing"`, default `"normal"`; an unknown value reads as normal.
- The home page shows `AmazingShell` (loaded on demand) when the mode is amazing, otherwise `MercbotShell`.
- `MercbotAccountMenu.vue`: an **Amazing mode** item before Help and support.
- `src/components/amazing/AmazingShell.vue` (new): Mercbot's button opening a `MercbotMenu` with **Normal mode** and
  a copy's `accountMenu` items and `spendingActionSection` (a member's Settings links follow `listedSections(…, manages)`, D-323); `MercbotChatPanel` (bare) on the main chat with a copy's notice
  parts in its slot; a copy's dialog parts; the connect explainer; the offline notice; `?chat=<main chat>` in the
  address.

**Order:** composable → normal shell on it, existing shell tests green → preference → page switch → menu item →
AmazingShell → actions amazing mode doesn't show yet (open a page, a room proposal's room, the computer, take over,
rules, a skill, `?template=` and `?settings=` links) switch to normal mode on that target.

**Edge cases:** a copy's `beforeShell` runs before the page picks a shell; its notices, dialogs, `accountMenu`,
`messageCards` and `answerAsk` all appear. The main bot renamed or changed: follow `team.mainBot`, with a loading shape
until the team has loaded. Safe-area insets on phones. The menu works from the keyboard (D-302). AmazingShell is not in
the page's first load *(unverified: whether `firstLoadImports.vitest.js` guards it)*.

**Tests:** `tests/client/shellPreferencesMode.vitest.js` (remembered, unknown → normal);
`accountMenuAmazing.vitest.js` (a menu item, sets the mode, a copy's items stay); `homeShellChoice.vitest.js` (the
page picks by mode, first run still goes through welcome and intro); `amazingShellMainChat.vitest.js` (opens the main
bot's chat, makes it when missing, shows a copy's parts, Normal mode returns on the same chat);
`tests/e2e/amazing-mode.spec.ts` (switch, send, reply, answer a choice card, reload keeps the mode, switch back).
Must keep passing: `shellOpensChat`, `shellPicksChat`, `shellStates`, `shellParts`, `shellNoticeReplaces`,
`chatNewsRequests`, `accountMenuItems`, `accountMenuRoles`, `menuRoles`, `homeFirstVisit`, `shellPreferencesStored`;
`shell.spec.ts`, `chats-first-run.spec.ts`, `menu-keyboard.spec.ts`.

**You check:** account menu → Amazing mode; send a message and answer a card; reload; tap Mercbot → Normal mode, which
looks exactly as before; the same at phone width.

### Step 2 — Mercbot the character (M)

**Goal:** Mercbot leans in while you type, plays its tricks while it works, bounces when a reply lands, and at rest
does nothing but its glances. Writes the D-44 amendment.

**Server:** none.

**Files:**
- `MercbotAvatar.vue`: today the cloud and the eyes share one layer (`.mb-face__body`), so squashing it would squash
  the eyes. An optional `squash` prop gives the cloud's drawing a layer of its own, with more room around the face
  when set (`BLEED` is 4 and the box is `contain: strict`, so a stretched cloud would be cut). Faces without the prop
  stay identical.
- `src/components/amazing/mercbotBody.js` (new, pure): from the person typing (draft changes), the chat's mood
  (`moodByChat`) and a new bot message (not older pages loading), decides a motion and a face state.
- `src/components/amazing/bodyMotion.js` (new): keyframes, `transform` and `opacity` only.
- `src/components/amazing/AmazingMercbot.vue` (new): a body layer around the avatar for travel, lean and bounce;
  `thinkingMotion.js`'s tricks stay on the face, so the two never fight.

**Edge cases:** the eyes may move and tilt with the cloud but never scale unevenly, blink or close (D-44). Nothing runs
at rest. The page's paused-motion rule stops CSS animations only, so the body checks `visibilitychange` itself, as
the glances do. Reduced motion: no body motion. The Builder's beanie rides along.

**Tests:** `tests/client/mercbotBodyStates.vitest.js` (typing → lean, working → tricks' state, reply → bounce and happy,
nothing at rest, nothing with reduced motion or a hidden tab); `mercbotBodyMotion.vitest.js` (every keyframe is
transform or opacity; the eye layer never scales unevenly); `tests/e2e/amazing-idle.spec.ts` (after
`idle-cpu.spec.ts`: nothing runs between glances or while hidden). Must keep passing: `avatarGlances`,
`thinkingTricks`, `chatAvatarFaces`, `avatarShapes`, `idle-cpu.spec.ts`, `motion-and-field-rules.spec.ts`.

**You check:** type and watch it lean; ask something long and watch it work; watch the reply land; leave it a minute;
turn on reduced motion; look at the eyes close up, on every cloud shape.

### Step 3a — The cards pulled out of the timeline, unchanged (M)

**Goal:** the cards written inline in `MercbotTimeline.vue` become components both shells use. Nothing looks or works
differently; this step exists so step 3b can't change a card by accident.

**Server:** none.

**Files:** `MercbotChoiceCard.vue` (the choice card, which also draws approvals and room questions: today's template
around lines 701–757 and its script around 355–416; the shared `waitingFor` moves to a small file);
`MercbotSecureFormCard.vue` (around 890–897, its dialog stays in the parent); `MercbotConnectCard.vue` (around
926–944); `MercbotMessageCard.vue`, one switch over every card kind, a copy's `messageCards` included.

**Tests:** the existing card tests, with their assertions unchanged, are the proof: `timelineCardStates`,
`timelineAccessibleParts`, `multiChoiceAnswered`, `toneChoiceCard`, `githubRepoPick`, `secureForm`, `askCard`,
`connectFromCard`, `chatTimeline`, `timelineRequests`; `ask-card.spec.ts`, `shell.spec.ts`. New:
`tests/client/messageCardKinds.vitest.js` (every kind, a copy's card included, reaches its component).

**You check:** nothing should look different. In normal mode, a chat with each kind of card: each looks and answers
exactly as before.

### Step 3b — The conversation as speech (M)

**Goal:** messages come as speech from the characters, cards are the step 3a components, and the message box is
styled for amazing mode.

**Server:** none.

**Files:** `src/components/amazing/AmazingConversation.vue` (new): bubbles for text through `mentions.js` and
`richText.js`; cards through `MercbotMessageCard`; `MercbotStatusLine` kept as the screen reader's working status;
the tour's `data-tour` marks passed through. `MercbotChatPanel.vue`: an option to style its message box for amazing
mode.

**Edge cases:** constraint 5 (same buttons, words, who may answer). Every bubble keeps the message menu, with a copy's
`messageActions` (reporting a message, for one). Screen readers read the text, never the drawing. 390px wide.

**Tests:** `tests/client/amazingSpeech.vitest.js` (who speaks each line, the person's side, a copy's cards);
`amazingSpeechA11y.vitest.js` (drawings hidden from screen readers, every button reachable);
`tests/e2e/amazing-cards.spec.ts` (choice, approval, connect, secure form and draft cards work in amazing mode, with
the accessibility check, at phone width).

**You check:** a chat with every kind of card in amazing mode; answer each; keyboard only; phone width.

---

## Milestone B: the world

### Step 4 — The melt (M)

**Goal:** switching mode turns the main bot's face into the character and back; the sidebar and panels fade and
slide away. The address and drafts never change.

**Server:** none.

**Files:** `src/components/mercbot/shellMelt.js` (new) `switchMode(mode)`, called by both menus; the faces it melts
between carry `view-transition-name: mercbot-face` (the header avatar when the main chat is open, else the main bot's
row or rail face; on a phone with the drawer closed, a crossfade); a reduced-motion rule in `src/styles/mercbot.css`.

**Order:** `switchMode` uses `document.startViewTransition` around changing the mode, or just changes it where the
browser lacks it or reduced motion is on → mark the faces → load AmazingShell's code when the account menu opens →
after the switch, focus the message box and announce "Amazing mode" or "Normal mode" politely.

**Edge cases:** a second switch mid-melt ends the first (`skipTransition()`) and lands on the newest mode. The first
frame of a page never melts. Browsers without view transitions get a cut *(unverified: Firefox)*.

**Tests:** `tests/client/shellMelt.vitest.js` (used when available and allowed; a cut with reduced motion or without
it; a second switch ends on the newest; the address stays); `tests/e2e/amazing-melt.spec.ts` (390 and 1280px, both
ways, `?chat=` and a typed draft kept, focus in the message box, no animations with reduced motion).

**You check:** the feel and the speed, both ways, on a phone and a computer, and with the main bot's row folded away.

### Step 5 — Doors and the badge on Mercbot (M)

**Goal:** the rooms the person is in show as doors along the main chat, with members' faces, the sidebar's marks and
the latest line; a badge on Mercbot counts the rooms waiting for them.

**Server:** none: the chat list already carries people, bots (with `waitingTask`), `place.unread` and `mentioned`, and
`latest.preview`, live through `useChatEvents`.

**Files:** `src/components/mercbot/amazingDoors.js` (new, pure): `doorsOf({ chats, mainBotId, openId })` and
`badgeOf(doors, openId)`; `AmazingDoors.vue`, `AmazingDoor.vue`; the badge on the character; the sidebar row's label
rule moved into `chatView.js` (`rowName`) so a door and a row say the same words.

**Rules:** a door is a room (`isRoom`) the person is in: not a faded Public room (opening one joins it, D-125; that stays
the person's own tap in normal mode or from a link), not archived, not hidden. Direct chats with bots and app chats are
not doors. The everyone chat comes first, then rooms that need the person, then the rest by latest activity. A door
shows at most 4 faces and "+N". The badge counts rooms unread, mentioning the person or waiting for them, never the
open one. Doors are a `nav` named Rooms holding buttons named as the sidebar's rows are; the badge is part of
Mercbot's button name ("Mercbot, 3 rooms need you"). On a computer the doors are a column beside the chat; on a phone,
a strip above it that scrolls sideways (a proposal for the owner).

**Edge cases:** no doors until the team has loaded; doors don't move at rest; muted rooms count as the sidebar counts
them *(unverified)*. A private chat between two people (where a copy's homes hold several people) is a door that says
Mercbot can't come in; opening it switches to normal mode on that chat, saying so.

**Tests:** `tests/client/amazingDoors.vitest.js` (each rule: faded, archived, hidden, direct and app chats left out;
everyone first; order by need; the badge's count leaves out the open room); `amazingDoorMarks.vitest.js` (a door's name
and mark match the sidebar row's; a typing line replaces the latest line); `tests/e2e/amazing-doors.spec.ts` (a new
message in a room lights its door and the badge live; tapping opens it and clears the mark; no door for a faded room).

**You check:** can you tell at a glance what is going on? At phone width, and with about 20 rooms.

### Step 6 — Walking into a room (L)

**Goal:** opening a door plays the walk: Mercbot goes to the door, it opens, the room scales in, the members appear.
The room has a stage with its members. **← Mercbot** walks home. A short version after the first few walks; a cut with
reduced motion.

**Server:** none. A room's purpose comes with step 7; until then the line under the name is its kind (Private or
Public), and every room is the plain room.

**Files:** `src/components/amazing/AmazingWalk.vue` (a drawing hidden from screen readers that takes no clicks) and
`walkMotion.js` (`walkKind({ reduced, walksSeen, from, to })`: a cut with reduced motion; the first 3 walks full; then
short, at most 300ms; room to room short); `AmazingRoomStage.vue`; `shellPreferences.js` gains `walksSeen`.

**Order:** the address changes at the tap, so the conversation and message box switch at once, and the walk is drawn
over them, never blocking typing → the walk, `transform` and `opacity` only → `walksSeen` counts finished full walks →
the stage: `chat.people` and `chat.bots`, Mercbot only when the main bot is a member (otherwise it stays at the door,
for step 8), "+N" past 8 with the names in its label → **← <main bot's name>** opens the main chat with the walk
reversed; the browser's Back does the same.

**Edge cases:** choosing another chat mid-walk finishes the running animations and starts from there. A hidden tab
plays nothing. Focus stays in the message box if the person was typing, else goes to the room's name; walking home
returns focus to the door they came from. The everyone chat shows Mercbot as a member. Seen marks as today.

**Tests:** `tests/client/walkMotion.vitest.js` (full for the first 3, then short; a cut with reduced motion; counts
only finished full walks; room to room short); `amazingRoomStage.vitest.js` (Mercbot only where a member; "+N" past 8;
← names the main bot and opens the main chat); `tests/e2e/amazing-walk.spec.ts` (typing works during the walk; focus
lands right both ways; no animations with reduced motion; the 4th walk under 500ms).

**You check:** the animation, its short version, reduced motion, Back.

---

## Milestone C: rooms come alive (server)

### Step 7 — A room's purpose and place (server S, scenes M)

**Goal:** a room keeps what it is for and which place it is drawn as; the places are drawn.

**Server:**
- Migration (only adds): `conversations.purpose varchar(200) NULL` and `conversations.place varchar(16) NULL`, a CHECK
  limiting `place` to the list, and a CHECK allowing both only on rooms (no direct chat, no everyone chat, no app
  chat). Both in `conversationResource` (`records/tableResources.js`).
- `packages/bots/src/shared/places.js`: `workshop, kitchen, study, living_room, office, garden`.
- `roomTools.js`: `start_room` takes `purpose` (one line, at most 200; by default the brief's first sentence) and
  `place` (one of the list), passed through to `chats.create`. The room card shows the purpose.
- Editing: `change()` in `chatMembers.js` takes `purpose` and `place` under the same rule as renaming (a manager;
  refused in direct chats and the everyone chat), through the existing `PATCH …/chats/:chatId`. `viewsOf` returns both.

**Client:** `src/components/amazing/places/`, one SVG scene per place plus the plain room, in one style; the stage shows
the purpose under the name and lets a manager edit it; `chatsApi.js` `setPurpose`; a Places section in
`docs/ui-style.md`.

**Edge cases:** the purpose is the room's content: only people who can open the room see it, as with its title (D-112);
a Public room's purpose shows in the faded list as its title does. Rooms made with New room have none until edited.

**Decisions:** a new decision for a room's purpose and place (a new decision, the next free number); D-122 amended (the card shows the purpose; the
bot picks the place).

**Tests:** `tests/server/roomPurposePlace.integration.test.js` (database: `start_room` stores both; a manager edits;
anyone else 403; direct and everyone chats 409; the view carries both); `roomPurposeRefusals.test.js` (a place outside
the list, an over-long purpose); `tests/client/amazingPlaces.vitest.js` (each place draws its scene; none draws the
plain room).

**You check:** the look of each place; editing the purpose redraws the room.

### Step 8 — Mercbot as a room's guide (L)

**Goal:** in a room, Mercbot speaks when called and otherwise only when it has something useful to add; it never leads
while a colleague is there.

**Server:**
- Migration: `chat_bots.guide boolean NOT NULL DEFAULT false` and a unique index on `(conversation_id) WHERE guide`.
  `guide` in `chatBotResource`, `botsOf` (`records/chatRepository.js`) and the view's `bots[]`.
- The mark is set by `start_room` on the proposer's seat when the proposer is the live main bot (the tool exists only
  in the person's own turn, `PERSONS_OWN_TOOLS`), and by the D-291 card when the bot brought in is the main bot, in the
  same transaction. Never in the everyone chat, a direct chat or an app chat. Changing the main bot clears the home's
  marks *(unverified: where `botSettings.js` changes it)*.
- `records/leader.js`: the leader is chosen from the bots that aren't the guide whenever there are any; a chosen lead
  pointing at a guide is ignored while another bot is there, and choosing the guide is refused (409). When a colleague
  joins a room the guide led, its routines move to the colleague (`routinesToLeader`), the leader line is posted and
  the lead change is told (a new `leadershipAfterJoin` in `chatLeader.js`, called by `addMembers`).
- `addressedBots.js`: with one person, the guide may pass unless the message calls it; a message calling only the
  colleague reaches only the colleague (D-193); with joining in off, the guide answers only when called.
- `joiningIn.js`: a fixed `guideInstructions()`, the same for every home (D-274), with its own fixed-start key; metered
  to whoever wrote the message (D-129).
- `useChatActions.js`' `answering()` mirrors the rule in the browser (a room with a guide and another live bot waits
  for the server to say who answers).

**Owner decides:**
1. Mercbot waiting at the door of a room with no colleague: no bot there can post today's card. Suggested: the door
   shows the same question and wording, and its yes calls a new `POST …/chats/:chatId/guide`, guarded by
   `requireMayInviteBots`.
2. A guide alone in a room answers every message, with no decision call. Suggested: yes.
3. D-174's half hour of listening after being called applies to the guide. Suggested: yes.

**Decisions:** Mercbot as a room's guide (a new decision, the next free number); D-129 amended (a guide decides even with one person, with its own
prompt); D-197 amended (a guide never leads while another bot is there); D-291 amended (the card marks Mercbot as
guide); D-174 and D-193 restated for the guide.

**Tests:** `tests/server/roomGuideLeader.test.js` (never leads beside a colleague, even if chosen; leads alone);
`guideAddressed.test.js` (passes beside a colleague; calling only the colleague; joining in off);
`guideDeciding.test.js` (the exact instructions); `roomGuide.integration.test.js` (database: `start_room` marks it;
never in a routine or another bot's work; one guide a room; a colleague joining moves the routines and the line says
so; metered to the writer); `guideInviteCard.integration.test.js` (database: the card and the route mark it; 403 for
someone who may not invite bots); `tests/client/guideAnswering.vitest.js`.

**You check:** in a room with a colleague, Mercbot helps without talking over it; it answers when you name it; at an
empty room's door, one tap brings it in.

### Step 9 — Mercbot takes you there (L)

**Goal:** right after the person asks, from the main chat in amazing mode, Mercbot takes them to a Private room where
they are the only person, made or reused, without asking. Writes the D-117 and D-122 amendments.

**Server:**
- **Only from amazing mode.** The page's reply request gains `takesMeThere`, sent only by amazing mode, which only ever
  narrows what happens; normal mode keeps the card. It counts only in the person's own turn (not another bot's request,
  a routine, an app task, a goal round, a resumed or after-card turn) and only for the main bot in its direct chat with
  this person.
- **Making a room:** a new `roomHandOff.js` on the pattern of `makingApps.js`' `handOff`, acting as the person. Taken
  only for a Private room whose only person is the asker; it makes the room as `start_room` does, posts the brief,
  starts the answer, puts "Went to *title*" in the main chat with the room's id, and publishes `{ type: "go", chatId }`
  to that person only.
- **Reusing a room:** a new `my_rooms` tool, only in that turn and chat: `{ id, title, purpose }` of at most 20 rooms
  that are Private, have the asker as their only person, aren't hidden and already hold the main bot (bringing a bot into
  a room always takes a card). One query, run as the person: the amended D-117 reading. `start_room({ room })` then,
  locking the room, checks all of that again, posts the brief and sends the `go`. The bot reads the titles itself because
  the amendment allows exactly that, and matching on the server would cost a second model call or match poorly; both
  chats are open to this one person only. *(Unverified: recording those rooms in `shown_chats` so notes keep them as
  sources, D-305.)*
- **Realtime:** the existing per-person notices (`notices` → `bot-events`) carry only the room's id, to that person's
  pages only.
- **Stay here instead:** `POST …/chats/:chatId/stay-here`. Locking the room, it deletes it only if it holds just its first
  line and brief, no bot is working there and the person is its only person; then "Stayed here" in the main chat, and the
  main bot answers there in a turn that may not move the person again *(unverified: how that turn starts)*.

**Client:** `useChatEvents.js` `onGo` moves only when all hold: amazing mode, the main chat open, a reply pending there,
the draft empty, no key pressed lately; it reads the room first if the list hasn't got it; a page in another home
ignores it. The room opens with **Stay here instead**.

**Edge cases:** never a Public room (D-125); every other room keeps the card (D-122); a person added meanwhile is caught
under the lock; the everyone chat untouched; with no live main bot nothing moves.

**Decisions:** rooms made or reused without asking (a new decision, the next free number); D-122 and D-117 amended as D-322 agreed; a note in D-15 for
the `go` notice.

**Tests:** `tests/server/startRoomWithoutAsking.integration.test.js` (database: no card only under the conditions;
another person or Public → the card; a normal-mode request → the card; another bot's work refused);
`roomReuse.integration.test.js` (database: lists only qualifying rooms, exactly those fields; a person added before the
lock brings the card back); `goToRoomNotice.integration.test.js` (database: only the asker, payload exactly `{ chatId }`);
`stayHere.integration.test.js` (database: deletes only an untouched room; the answer comes in the main chat);
`tests/client/goToRoom.vitest.js` (typing, another chat open, nothing pending: no move).

**You check:** right room, right moment; asking about the same thing again goes back to the same room; Stay here
instead goes back and the empty room is gone.

---

## Milestone D: working together

### Step 10 — Rooms with people (S)

Only where a copy's homes hold several people; a home of one person never sees it.

**Goal:** everyone in a room can tell that Mercbot listens there and remembers; a private chat between two people is a
door Mercbot can't go through.

**Server:** `chatInvites.js` posts a `bots_listen` line beside `members_added` when people join a chat that has bots,
or a bot joins a chat of two or more people; rooms made with people get it too. Its words follow D-305 as amended on
2026-12-18, naming every bot there, for example: "Mercbot listens here and remembers what's said. It may bring it up
later with people who were here, never with anyone else."

**Client:** the stage shows the line under the purpose; a direct chat between two people (`isPersonDirect`) is a door
marked "Mercbot can't come in", with no waiting Mercbot, which opens that chat in normal mode, saying so (step 5).

**Owner decides:** inviting someone from amazing mode: by asking Mercbot, or through normal mode. Suggested: ask Mercbot,
which opens the existing Invite.

**Decisions:** D-305 amended (the line and when it is posted).

**Tests:** `tests/server/roomListenLine.integration.test.js` (database: the line on a person added and on a bot added to
a chat of several people; none with one person); `tests/client/amazingPersonDirectDoor.vitest.js`;
`tests/e2e/amazing-rooms-people.spec.ts` (two people).

**You check:** add a person to a room and read the line on both sides; a two-person chat's door.

### Step 11 — Colleagues stepping in (S)

**Goal:** a `message_bot` hand-off shows the colleague stepping in beside Mercbot and stepping out when done.

**Server:** none: the colleague's lines already carry `body.askedBy` (`chatSeats.js` `askedSeat`), and the request card
carries `kind`, `status` and `other` (`botRequests.js`).

**Client:** a pure `steppingIn(messages)` in `messageAuthors.js`: a colleague is in while its `pass` card is queued,
working, asking or waiting for approval, and out when done, failed or cancelled; its lines come from its character.
In amazing mode, `MercbotRequestCard.vue` is drawn as the line that marks it (normal mode draws the card as today): "Pantry sees what Mercbot passed on and its own earlier
hand-offs from this chat, not the chat" (D-291), or "only what Mercbot passed on" when no earlier hand-off to it is in
the loaded messages. An `ask_bot` stays a card, and nobody steps in.

**Decisions:** a line under D-291 recording the wording.

**Tests:** `tests/client/messageAuthorsStepIn.vitest.js` (a pass steps in, an ask doesn't, out on each closing status);
`stepInLine.vitest.js` (both wordings).

**You check:** "ask Pantry to…": Pantry steps in, answers, steps out; an ask shows nobody stepping in.

### Step 12 — The Workshop and the blueprint card (M)

**Goal:** from "I need an app for…" to a published app without leaving the flow.

**Server:** `makingApps.js` `handOff`, in the person's own turn from their main chat in amazing mode, sends step 9's
`go` with the Making apps chat's id; other bots' requests, routines and app tasks never move anyone.

**Client:** a chat with `makingAppsBotId` is drawn as the Workshop *(unverified: that the chat list carries it)*.
In amazing mode, `MercbotAppDraftCard.vue` is drawn as the blueprint card (normal mode draws it as today): **Open**
puts the draft in the card,
`embeddedAddress('/apps/<slug>?version=draft', 'panel', 'card')`, loaded only on Open, with `embedMode`
(`appEmbed.js`) gaining `on=card`; `AppFrame.vue` keeps the practice-data banner but hides its own Publish there, so the
card's Publish is the only one. On a phone, Open goes to the app's own screen (D-202). Publishing stays the person's tap
(D-35, D-71); the card's "gone" state stays.

**The template-update message:** `templateFollow.js` posts, in the person's name, an instruction naming the Builder's
tools (`template_update`, `app_data_upgrade`) in the Builder's chat for an app whose template changed; drawn as the
person speaking in the Workshop it would read as theirs. Hide it, or reword it as Mercbot's line, in this step.

**Separate Builder:** building happens in the person's direct chat with the Builder (D-313), so that chat is drawn as
the Workshop door with Mercbot waiting outside (a second bot can't join a one-to-one chat).

**Owner decides:** when the Builder installs a ready-made app (`template_install`, today a draft with Publish, D-293),
whether amazing mode's card offers **Install**, publishing it at once on the person's yes (design, open question 4).
If yes, D-293 is amended.

**Decisions:** D-313 amended (the move); D-202 amended (`on=card`); the design's "direct chats with bots are not doors"
gains the Builder's chat.

**Tests:** `tests/server/makingAppsMove.integration.test.js` (database: moves only in the person's own turn, only that
person); `tests/client/blueprintCard.vitest.js` (beside `appDraftCardOpens.vitest.js`); `tests/e2e/amazing-workshop.spec.ts`.

**You check:** ask for an app, arrive in the Workshop, try the draft in the card, publish.

### Step 13 — One-tap connect, in both modes (M–L)

**Goal:** one tap on the connect card goes straight to the sign-in; the card shows waiting, connecting, connected, and
Mercbot carries on.

**Client:** today `continueConnect` opens the sign-in window only after awaiting `pluginsApi.addAccount`, outside the
tap, where browsers may block it. The card's tap now opens `/account/connect?…&card=<chatId>:<messageId>` at once
(`window.open`, or on a phone `router.push` after `rememberWayBack`), before anything is awaited, and
`src/pages/account/connect.vue` does the rest: reuses an account not yet connected or adds one with an empty label
(D-110), calls `chatsApi.connectFromCard`, then `pluginsApi.connect`. `MercbotConnectExplainer.vue` leaves the card's
path; its sharing line moves into the card's footnote. Apps needing an address (D-265) or credentials (D-93: email,
calendar and address-book passwords, keys) show a form inside the card, whose button is the tap; for people who aren't
owners or admins, a credentials app says an owner or admin enters them. `listenForSignIns` stays.

**Server:** a copy linked to a hub only finds a lent sign-in finished when something reads the apps list
(`syncPending`, on `GET /plugins` and `GET /plugin-accounts/:id`), and nothing does after a card's sign-in, so Mercbot
never carries on. The once-a-minute sweep in `connectFollowUps.js` also runs it, as each waiting row's person, for
accounts lent by a hub, within the wait, claimed through the database (D-15) *(unverified: a person-scoped call the bots
package can make)*.

**Decisions:** D-110 (no explainer from a card; the sharing line on it), D-77 (the sweep), D-97 amended.

The card's words name the outside service as normal mode does since D-323: **Connect accounts** and **connected
account**, never "apps" (`tests/server/retiredScreenNames.test.js` refuses "Connect apps").

**Tests:** `tests/client/connectOneTap.vitest.js` (the window opens in the click, before any await);
`connectPageFromCard.vitest.js`; `tests/server/connectHubSweep.integration.test.js` (database: a hub stand-in, the clock
moved by the test, one follow-up across two servers); the assertions of `connectFromCard.vitest.js` and
`connectExplainer.vitest.js` rewritten for the new path; `tests/e2e/connect-one-tap.spec.ts`.

**You check:** on a computer and a phone: one tap, the sign-in, back in the chat, Mercbot carries on; an app with a
password form.

---

## Milestone E: first impressions

### Step 14 — First run as a conversation (M)

**Goal:** a new person reaches a first useful result through tappable questions.

**Before it starts:** the owner answers the design's open question 1 (which mode new people start in), since this first
run reaches only people who start in amazing mode.

**Client:** the home page skips `MercbotIntro` in amazing mode; a copy's `beforeShell` still runs first, and
`introSlides: false` (D-142) is still honoured. AmazingShell has no apps tour: short lines from Mercbot replace it the
first time a door, an app or a card shows, counted on the device. In amazing mode, making the first home is a
conversation (normal mode keeps `MercbotFirstHome.vue`'s screen as it is): the
home's address is suggested from its name (`toHomeSlug`), checked with `addressTaken` before it is shown, and said as
"*/w/smith-family* is its address for good", with **Use it** and **Change it**; when it is taken, Mercbot offers
another openly. Nothing is made without the tap.

**Server:** `ask_with_options` gains `open` (a "Something else…" option that focuses the message box; typing closes the
card as today), and a new `suggest_replies` (1–3) puts `body.suggestions` on a reply, shown as tappable replies.
`answerChoice` and the welcome steps (`ONBOARDING_STEPS`) are unchanged. Normal mode ignores both new fields.

**Decisions:** D-295 (the suggested address), D-36 and D-142 (no slides in amazing mode), the apps tour's decision, and
D-112's R4 (the open option) amended.

**Tests:** `tests/server/askWithOptionsOpen.test.js`; `tests/client/firstHomeConversation.vitest.js`;
`amazingFirstRun.vitest.js` (`beforeShell` awaited, no slides, no tour); `tests/e2e/amazing-first-run.spec.ts`.

**You check:** from a new account to a first task done.

### Step 15 — Hiring colleagues (M)

**Goal:** Mercbot rarely proposes bots from Mercbot's templates, on a card the person says yes to.

**Server:** `propose_bots`, for the main bot only, in `PERSONS_OWN_TOOLS`: `{ library[], why }`, library and home
templates only (new templates stay in Add bots). It posts a `bot_plan` card; the yes, answered only by the person whose
message started the work, goes through a new route to `botTeams.js`' `addBots` (today's `POST …/bots/batch`), all or
none. Limits: once a turn; one open card a chat; nothing again for 7 days after a no in that chat; only when the bot list
(D-299) has no bot that fits (a prompt rule); never in another bot's work or a routine. The main bot's tools reach 124
of 128: `turnToolCount.test.js` is updated.

**Client:** `MercbotBotPlanCard.vue`, from `MercbotPlanReview.vue`'s rows, in both modes. After the yes, a new bot comes
into a room only through the room cards.

**Decisions:** D-109's held phase 3 carried out; D-299 amended.

**Tests:** `tests/server/proposeBots.test.js` (each refusal and limit); `proposeBotsCard.integration.test.js` (database:
made once, 409 when already in the home, nobody else can answer); `tests/client/botPlanCard.vitest.js`.

**You check:** ask for something no bot covers: one card; yes adds the bot; after a no, no card again soon.
