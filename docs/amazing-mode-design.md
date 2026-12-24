# Amazing mode: Mercbot takes you everywhere

**Status: specs and constraints agreed with the owner (D-322, 2026-12-20). Built since; where this file and the code differ, D-331 and D-333 (`decisions.md`) and `genesis/program/application/amazing-mode.md` say what holds (tapping things with a peek first, one `manage` tool, the quiet corner, room invitations).** "Amazing mode" is a
working name. It is built one step at a time, each step tried and accepted by the owner in Preview before the next
starts; how, and every step in detail, is in `docs/amazing-mode-steps.md`. This file holds the specs, the constraints
every step keeps, and ideas for building it; the ideas may change as the steps teach us, the specs and constraints only
with the owner. Where a spec changes an existing decision, it says so, and that decision is amended in `decisions.md`
by the step that builds it.

**Agreed with the owner (2026-12-20):**
- Normal mode stays as it is (as it is after its cleanup, D-323, which came first); a person switches to amazing mode and back at any time.
- Mercbot, the home's main bot, is always there: one main chat that is home, and Mercbot in every room it takes the
  person to, listening to everything and there to help with anything.
- Mercbot takes the person to rooms itself, with a real animation, without asking when the room is Private with the
  person alone.
- Mercbot calls colleagues in, and they show together with it.
- In amazing mode, talking with another person is always in a room with Mercbot.
- Drawn in code only, accepting "nice" over "cartoon studio".
- In amazing mode only, the cloud may travel, lean, bounce and squash and stretch; the eyes stay as D-44 has them:
  they never blink, close, squash or narrow, and nothing runs at rest (amends D-44 for amazing mode).
- Mercbot in the main chat may read the titles and purposes of the person's Private rooms where they are the only
  person, to reuse one (amends D-117 narrowly).
- First run becomes simpler: tappable choices, more questions from the bot, fewer menus; connecting an account
  happens in the chat with one tap.

## Why

Mercbot does a lot, and a new person meets about forty named things in their first hour: homes, rooms (Public and
Private), private chats, bots, templates, additions, Knowledge, notes, the Builder, the chat's computer, skills,
routines, watches, apps, views, BotApp Center, Connect accounts, the vault, cards... Routines are reachable from five
places, apps from five, views from four. Normal mode's cleanup (D-323) gave each thing one name and the recurring tasks
one row in every place, but not fewer things to meet. The engine is right; how it shows is too much for most people.

Amazing mode is a second way to show the same Mercbot: one character, Mercbot, always with you, who takes you where
the work is. Normal mode stays as it is, and a person moves between the two whenever they like.

## The idea in one paragraph

You talk to Mercbot in one main chat that is always home. When the work needs a room, Mercbot takes you there itself,
with a real animation, and stays with you: in the room it listens to everything and helps with anything. The rest of
Mercbot's interface melts away; what is left is Mercbot, the conversation, the places you go and the cards that ask
you things.

## Specs: what the person experiences

### The switch

- Normal mode and amazing mode show the same homes, chats, bots, files, apps and cards. Switching changes how they
  look, never what exists, and keeps the person in the chat they were in, or takes them to the main chat when amazing
  mode has no place for what was open.
- Normal mode offers **Amazing mode** in the account menu (`MercbotAccountMenu.vue`). Amazing mode offers **Normal
  mode** in Mercbot's own menu, opened by tapping Mercbot. One tap each way, at any time.
- The choice is remembered on that device, like the sidebar's width and the accent (`shellPreferences.js`).

### Mercbot is the home's main bot

- "Mercbot" in this file is the home's main bot (`packages/bots/src/server/mainBot.js`), whatever its name, cloud and
  colour: an owner or admin may rename it or make another bot the main bot (Settings → Main bot and Builder), and
  amazing mode follows. By default it is also the Builder and wears the Builder's beanie.

### The main chat

- The person's private chat with the main bot is amazing mode's home: it fills the screen, Mercbot stands beside the
  conversation, and the message box is always there. A person who has no such chat yet (someone added to a room
  before their first visit) gets one made when they first open amazing mode, by the existing route that makes a
  direct chat with a bot on first use.
- Messages read as speech: Mercbot's and colleagues' messages come from their characters, the person's are theirs.
- Cards (approvals, drafts, questions, sign-ins, Your turn, app drafts, connect, and a copy's own cards) appear where
  they arrive, as today.
- What is waiting for the person in rooms (unread, mentions, cards waiting for them) shows as a badge on Mercbot,
  from the person's own chat list in the browser, the same marks the sidebar shows today. Mercbot in the main chat
  speaks only of what it may read there (D-117: a direct chat reads itself and Public rooms, never a Private room),
  so the badge is the interface's, not Mercbot's knowledge.

### Mercbot, the character

- Drawn in code from Mercbot's own face (`MercbotAvatar.vue`, its clouds in `avatarShapes.js`): "nice, not
  cartoon-studio": no images, no animation files, no animation library.
- **The eyes stay as D-44 has them:** they never blink, close, squash or narrow (the blinking look was too close to a
  competitor's trademark). States show through the gaze, the happy ^ ^ eyes and the cheeks, as today.
- **The cloud moves like a cartoon character,** which amends D-44's "the cloud never moves" (already loosened by D-228's
  tricks while a bot thinks or works) for amazing mode: it travels to doors and through them, leans toward the
  message box while the person types, bounces when something is done, and squashes and stretches as it moves and
  lands. Its eyes ride along unchanged.
- **At rest nothing runs** (D-44's amendment of 2026-12-06: an idle face starts one transition per glance, and
  nothing animates between glances). No breathing loop. Every motion is compositor-only: `transform` and `opacity`
  of layers, never SVG geometry, filters, colours or sizes.
- Each colleague is the same kind of character in its own cloud and colour, as their faces are today.

### Rooms are places

- The rooms the person is in show as doors along the main chat, each with its members' faces, the sidebar's marks
  (unread, mention, waiting for you) and its latest line, all from the chat list the browser already has.
- A room is a place with a look of its own (a workshop, a kitchen, a study, a living room...), drawn in code and
  chosen from what the room is for; a room with no purpose yet is drawn as a plain room.
- **Going in:** Mercbot moves to the door, it opens, the view moves in, and the bots there turn to greet the person.
  The room opens with its members standing together at the top, Mercbot among them only when it is a member, and
  the room's purpose under its name. **← Mercbot** (or Back) walks home the same way in reverse.
- The full walk plays the first few times on a device; after that a short version, well under half a second. It never
  blocks typing, and with reduced motion it is a plain cut.
- One-to-one chats with other bots, and app chats, are not doors: colleagues meet the person in rooms with Mercbot, and
  apps keep their own chats. Both stay in normal mode, as today. The one exception is a separate Builder's chat, the
  Workshop (Later steps, below).

### Mercbot in the room, listening

- In every room Mercbot takes the person to, Mercbot is a member, listening to everything said there, and the person
  can ask it anything, as in the main chat. A room Mercbot makes always holds it (`start_room` puts the proposing bot
  in).
- An existing room without Mercbot shows Mercbot waiting at the door; it comes in through today's card for bringing a
  bot into a room (D-291), one tap, answered by someone who may invite bots there.
- In a room, Mercbot is a **guide**, not one more voice: it answers when named, mentioned or replied to, and otherwise
  speaks only when it decides it has something useful to add, with the cheap decision bots joining in make (D-129),
  even when the room has one person. When a room has joining in switched off, the guide answers only when called. A
  message that calls only the colleague reaches only the colleague (D-193).
- **The guide never leads while another bot is in the room:** the colleague runs the room's computer and routines
  (D-197).
- **The everyone chat stays as it is.** Mercbot is already in it and answers there as today; it is never a guide there.
- **Rooms with other people** happen where homes hold several people (a copy built on Mercbot that adds people). There,
  talking with another person happens in a room where Mercbot is visibly present, and the room shows each person who
  comes in a line saying that Mercbot listens there and remembers what is said (D-305). Amazing mode offers no
  private chat between two people; one made in normal mode shows as a door that says Mercbot can't come in, and it
  never can (D-117). Opening that door switches to normal mode on that chat, saying so, so in amazing mode people
  only ever talk where Mercbot is visibly present.
- The guide's decision on each message costs a small model call, counted to whoever wrote the message (D-129),
  including people in that room who use normal mode.

### Mercbot takes you there itself

- When the person asks for something that belongs in a room (planning a trip, building something), Mercbot takes them
  to a room already about it, or makes one, without asking first, **only when the room is Private with the person as
  its only person**. Every other room asks first on the card it uses today (D-122). Mercbot never takes the person
  into a Public room they aren't in, since opening one joins it (D-125); joining one stays the person's own tap.
- Choosing a room to reuse reads only the titles and purposes of the person's Private rooms where they are the only
  person. That is a narrow new reading from a direct chat, which D-322 agreed and amends D-117 for. It covers only
  rooms that already hold Mercbot: bringing it into another room always takes a card.
- Mercbot moves the person only right after they asked for something that goes there: in that person's own turn,
  never in a routine, a request between bots, an app's task or a hand-off; never because of something in the
  background; and in the browser only if the person is still in the chat they asked from and isn't typing.
- Each move leaves a line in the main chat ("Went to *Rome trip*"). The room opens with **Stay here instead**: it goes
  back to the main chat, where Mercbot answers instead, and nothing from the room comes back with the person. If the
  room holds nothing but its first line and brief, it is deleted.

### Colleagues step in

- When Mercbot passes work to a colleague in the main chat with `message_bot` (the colleague answers the person in the
  chat), the colleague's character steps in beside Mercbot, its lines come from it, and it steps out when done. The line
  that marks it says what is true: the colleague sees what Mercbot passed on and its own earlier hand-offs from this
  chat, not the chat (D-291). With `ask_bot` the answer comes back through Mercbot, so no one steps in.
- Bringing a bot into a room is always D-291's card, never done silently.

### Later steps, specified now

- **Building an app:** amazing mode draws Making apps (D-313: the person and the main bot, which builds there itself
  when it is the Builder) as the Workshop, and takes the person there. With a separate Builder, apps are built in the
  person's direct chat with it (D-313); amazing mode draws that chat as the Workshop's door, the one direct chat with a
  bot that is a door, and Mercbot waits outside it, since a one-to-one chat takes no second bot. This is the one place
  Mercbot takes the person without coming in. The draft arrives as a blueprint card that opens into the live draft on
  practice data, with **Publish** on it. Publishing stays the person's tap (D-35, D-71). "Workshop" is amazing mode's
  word only.
- **Connecting an account:** one tap on the connect card starts the sign-in, with no explainer dialog in between. The
  card shows the wait, then the connected address, and Mercbot carries on (`connectFollowUps.js`, as today). This
  changes normal mode's connect card too.
- **First run:** in amazing mode, one conversation of tappable questions, in place of the slides and the apps tour;
  normal mode keeps today's first run. It reaches new people only if they start in amazing mode (Open questions, 1).
- **Hiring colleagues:** when no bot of the home fits, Mercbot proposes one from Mercbot's templates on a card the person
  says yes to (D-109's held `propose_bots`: membership stays with people).

## Constraints every step keeps

1. **Same Mercbot underneath.** Amazing mode is a second shell on the same server, data, APIs and card components. A
   server change it needs is listed in "What changes on the server", which says for each whether it holds for both
   modes or only when amazing mode asks for it; nothing else on the server changes.
2. **Normal mode stays as it is** (as it is after its cleanup, D-323, which came first: one name for each thing, one
   row for recurring tasks everywhere, one sidebar entry for Connect accounts, members' Settings by role), except for these, and nothing else: the **Amazing mode** item in the account menu
   and the first moment of the melt; Mercbot as a member of rooms it joined or made; who speaks and who leads in a room
   with a guide; a room's purpose on the room card and in the room's details; the line telling people in a room that
   Mercbot listens; the one-tap connect card; the card for hiring bots, which is new in both modes. Amazing mode draws
   the other shared cards (the request card, the app draft card) its own way around the same components; normal mode
   draws them as today.
3. **The privacy rules don't move,** except where this file names an amendment. A bot in a chat uses only what
   everyone who can open that chat can open (D-112, D-117); notes follow their chats (D-305). Mercbot never joins,
   reads or is added to a private chat between two people. Being in every room never lets Mercbot bring what was said
   in one room into a room with different people, and it never hints that it knows more.
4. **Nobody else's room changes without a person's yes.** Mercbot makes or reuses a room without asking only when the
   person is its only person and it is Private, checked again on the server, under lock, when the room is made or
   reused. Any other room, and bringing any bot into an existing room, is a card.
5. **Safety cards keep their exact behaviour.** Approvals, drafts, secure forms, sign-in codes, Your turn, vault cards,
   room proposals and the discussion's cost card may look different in amazing mode; what they say will happen,
   their buttons, who may answer them (the person whose message started the work) and what they do stay the same.
   Amazing mode uses the same components: the cards written inline in `MercbotTimeline.vue` today (choice, approval,
   connect...) are first pulled out into components, unchanged, and both shells use those.
6. **Publishing, paying, sending, deleting and adding members stay the person's tap,** as today.
7. **Accessible underneath.** Every scene is drawn over the real conversation: a screen reader reads the chat, the
   cards and the buttons, never the drawing; everything works from the keyboard; reduced motion means cuts.
8. **Never slow.** Compositor-only motion (D-44's amendment of 2026-12-06), smooth on a mid-range phone; no animation
   delays a message, a card or typing; nothing runs at rest or while the tab is hidden.
9. **Code-drawn only:** SVG, CSS and the browser's own animation; no images for characters or places, no animation
   files, no new dependency.
10. **Phone first.** Every step works on a phone as well as a computer.
11. **A copy's own parts still show.** A copy built on Mercbot adds to the shell through `extensions.js` (its lists
    `beforeShell`, `shellParts` notices and dialogs, `accountMenu` and `messageCards`, and its `spendingActionSection` and
    `answerAsk`); amazing mode shows and honours each, so whatever a copy asks of its people first still happens.
12. **Anything amazing mode doesn't show is one step away:** ask Mercbot, or switch to normal mode. Amazing mode never
    grows menus of its own to reach normal mode's screens.
13. **The look has written rules.** Mercbot's screens follow its own style, "Quiet Desk" (`docs/ui-style.md`), with
    JSKIT's Material 3 colour roles. Amazing mode's characters and places get their own section there, written with the
    first step that draws them; its text, buttons and cards keep the theme's colours and type.

## What changes on the server

Normal mode's cleanup (D-323) came first and changed nothing on the server but words people read: names in messages,
errors and the bots' skills. Amazing mode starts from it. Each change below comes with the step that needs it (`docs/amazing-mode-steps.md`), with its own tests. "Both modes" holds whichever
shell sent the request; "asked by amazing mode" happens only when amazing mode's page asks for it, so normal mode is
unchanged.

- **A room's purpose and place** (step 7, both modes). A room keeps what it is for and which place it is drawn as
  (today a room has only its title, and its brief is only its first message); `start_room` sets them, a room's
  managers edit them.
- **Mercbot as a room's guide** (step 8, both modes). A room can mark its main bot as its guide. The mark is set when
  Mercbot makes the room in the person's own turn, or on the card that brings it in (and, if the owner agrees, a
  one-tap route at a room's door). A guide answers when called and otherwise uses the joining-in decision
  (`joiningIn.js`, whose prompt today assumes a chat several people share) even with one person, where today every bot
  answers in turn (on the server and in `useChatActions.js`). A guide is never the leader while another bot is there
  (`records/leader.js` today makes the first bot lead, and `start_room` puts the proposer first).
- **Rooms made or reused without asking** (step 9, asked by amazing mode). Only in the person's own turn
  (`PERSONS_OWN_TOOLS`), from their chat with the main bot, and only for a Private room whose only person is the
  asking person, checked under lock: a hand-off that makes the room, a tool listing the titles and purposes of the
  rooms it may reuse, and a route for Stay here instead. Every other room, and every request normal mode sends, keeps
  the card (D-122).
- **Taking the person there** (steps 9 and 12, asked by amazing mode). When a room, or the Workshop, is made or reused
  for the person's request, only that person's own open pages are told, through the existing realtime path, with the
  room's id and nothing else.
- **The line that Mercbot listens** (step 10, both modes), posted when people join a chat with bots or a bot joins a
  chat of several people.
- **One-tap connect** (step 13, both modes): a linked copy's lent sign-ins are found finished by the follow-up sweep,
  so the bot carries on.
- **Open options and suggested replies** (step 14, both modes, drawn only by amazing mode): `ask_with_options` gains a
  "Something else" option, and a reply can carry up to three suggested replies.
- **Hiring colleagues** (step 15, both modes): `propose_bots` and the route that answers its card.

## What the normal-mode cleanup gives amazing mode

D-323 settled, in normal mode, pieces amazing mode reuses rather than makes again:

- **One recurring-task row and one set of actions.** `MercbotRecurringTaskRow.vue` and `recurringTaskActions.js`
  (switch, menu by `can`, one delete question, Undo after a pause) show a room's tasks in amazing mode as they show in
  a chat's details, a bot's card and Settings; `useBotRecurringTasks.js` gives a bot's routines and watches together.
- **One name for outside services.** Connect accounts and connected account, in the screens, the bots' messages and
  the help, the words the in-chat connect card (step 13) uses too.
- **Members' Settings by role.** `listedSections(added, shown, manages)` gives the sections a person may use, so
  Mercbot's menu (or Mercbot answering "where do I change…") offers a member only those.
- **One wording for the Builder.** "Ask the Builder" everywhere; but `templateFollow.js` still posts, in the person's
  name, tool-named instructions (`template_update`, `app_data_upgrade`) in the Builder's chat for an app's template
  update: the Workshop (step 12) must hide that message or reword it before it is drawn as the person speaking.
- **Empty sections say so.** A section with nothing in it shows one line ("No apps yet", "Nobody else here yet"),
  never a bare heading: the pattern for amazing mode's empty places too.

## Ideas for building it

- **One switch at the page.** The home page picks the shell: `MercbotShell.vue` for normal mode, a new `AmazingShell.vue`
  for amazing mode, by a `mode` choice in `shellPreferences.js`. There is no shared chats store today:
  `useChatMessages`, `useChatWork`, `useChatEvents` and `useChatActions` are wired inside `MercbotShell.vue` from the
  chat list read in `src/pages/w/[workspaceSlug]/index.vue`. First pull that wiring into one composable both shells
  use, with normal mode unchanged, so a message, card or answer is the same call in both.
- **Reuse the timeline's pieces.** Cards come from the components `MercbotTimeline.vue` uses (`MercbotRequestCard`,
  `MercbotRoomProposal`, `MercbotAppDraftCard` in `src/components/apps/`, and the inline ones once pulled out, plus a
  copy's `messageCards`); amazing mode draws its own bubbles around them, not its own cards.
- **The character** wraps `MercbotAvatar.vue`: its `state` moods (idle, hover, attention, thinking, working,
  concentrating, happy, settled, asleep) stay as they are, and a body layer outside the face adds travel, lean,
  squash and stretch and landing, by CSS transforms and the Web Animations API, alongside `thinkingMotion.js`'s tricks.
  Its state comes from what the chat is doing: the person typing, the status line's steps, a reply arriving.
- **The melt.** Normal mode's sidebar and panels fade and slide away while Mercbot's face grows from its row into the
  character (a first-and-last-position transition), and the reverse on the way back.
- **Places** are a handful of SVG scenes (workshop, kitchen, study, living room, office, garden) in one style, plus the
  plain room; a room's place picks one.
- **The walk** is one transition component: Mercbot moves to the door, the door opens, the scene scales in, the room's
  members appear in turn; the short version after the first few times, counted on the device.
- **The guide** reuses `joiningIn.js` with a prompt for a guide, and the leader rule in `records/leader.js`; the guide
  mark lives on the room's membership.

## Steps

Built one at a time, each accepted by the owner in Preview before the next; each step in detail, with its files,
tests and what the owner checks, is in `docs/amazing-mode-steps.md`.

- **A. A simpler chat:** 1 the switch and a plain amazing shell; 2 Mercbot the character; 3a the cards pulled out of
  the timeline, unchanged; 3b the conversation as speech.
- **B. The world:** 4 the melt; 5 doors and the badge on Mercbot; 6 walking into a room.
- **C. Rooms come alive:** 7 a room's purpose and place; 8 Mercbot as a room's guide; 9 Mercbot takes you there.
- **D. Working together:** 10 rooms with people; 11 colleagues stepping in; 12 the Workshop and the blueprint card;
  13 one-tap connect.
- **E. First impressions:** 14 first run as a conversation; 15 hiring colleagues.

## Open questions

Answered on 2026-12-20: D-44 is amended for amazing mode (the cloud moves, the eyes don't), and D-117 is amended for
reusing rooms (titles and purposes only, of Private rooms whose only person is the asking person). Still open:

1. Should new people start in amazing mode, or in normal mode with amazing mode offered? Step 14's first run reaches
   only people who start in amazing mode, so this is answered before step 14 at the latest. (Suggested: normal mode
   until step 9 is built, then decide.)
2. Should rooms that go quiet fold away by themselves, and after how long? (Suggested: two weeks without activity,
   always reopenable.)
3. Should the mode be remembered per device (as above) or for the person on every device? (Suggested: per device to
   start.)
4. When the Builder installs a ready-made app for the person (`template_install`, today a draft with Publish, D-293),
   should amazing mode's card offer **Install**, publishing it at once on the person's yes? Answered at step 12.
   (Suggested: yes: the yes is the person's own choice, as Install in Get BotApps is.)
