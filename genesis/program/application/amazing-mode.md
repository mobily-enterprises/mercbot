# Amazing mode

A second way to show the same home (D-322): Mercbot does a lot, and a new person meets about forty named things in
their first hour, so amazing mode shows the same server, data, chats and cards in a much simpler form, built around Mercbot, the
home's main bot, and the places he takes the person to. Classic stays as it is; nothing here runs unless the person
chose amazing mode on that device. Its specs are `docs/amazing-mode-design.md` and `docs/amazing-mode-steps.md`.

## Sources

- Main: `src/components/mercbot/useAmazingShell.js`
- `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/shellPreferences.js`
- `src/components/mercbot/amazingActs.js`
- `src/components/mercbot/amazingPlaces.js`
- `src/components/mercbot/MercbotAmazingHeader.vue`
- `src/components/mercbot/MercbotAvatar.vue`
- `src/components/mercbot/mercbotFlight.js`
- `src/components/mercbot/MercbotAmazingMenu.vue`
- `src/components/mercbot/amazingMenu.js`
- `src/components/mercbot/MercbotPocket.vue`
- `src/components/mercbot/tappables.js`
- `src/components/mercbot/MercbotTappable.vue`
- `src/components/mercbot/MercbotPeek.vue`
- `src/components/mercbot/firstLookHints.js`
- `src/components/mercbot/layerStack.js`
- `src/components/mercbot/MercbotRoomScene.vue`
- `src/components/mercbot/roomScenes.js`
- `src/components/mercbot/MercbotDoorRow.vue`
- `src/components/mercbot/doorRow.js`
- `src/components/mercbot/MercbotRoomPicker.vue`
- `src/components/mercbot/MercbotDialogFrame.vue`
- `src/components/mercbot/chatCardHost.js`
- `src/components/mercbot/MercbotAmazingCards.vue`
- `src/components/mercbot/MercbotRoomCard.vue`
- `src/components/mercbot/MercbotInvitationCard.vue`
- `src/components/mercbot/MercbotSettingsCards.vue`
- `src/components/mercbot/MercbotSetupCards.vue`
- `src/components/mercbot/setupCards.js`
- `src/components/mercbot/MercbotFindCard.vue`
- `src/components/mercbot/MercbotAccountsCards.vue`
- `src/components/mercbot/MercbotStage.vue`
- `src/components/mercbot/useAmazingStage.js`
- `src/components/mercbot/MercbotScreenSlot.vue`
- `src/components/mercbot/computerPower.js`
- `src/components/mercbot/MercbotStageHost.vue`
- `src/components/mercbot/appBubbles.js`
- `src/components/mercbot/useWaitingMarks.js`
- `src/components/mercbot/MercbotAppBubbles.vue`
- `src/components/mercbot/MercbotPreviewBar.vue`
- `src/components/mercbot/MercbotRoomCall.vue`
- `src/components/mercbot/useRoomCalls.js`
- `src/components/mercbot/waitingMarks.js`
- `src/components/mercbot/MercbotWhileAway.vue`
- `src/components/mercbot/useWhileAway.js`
- `src/components/mercbot/workLight.js`
- `src/components/mercbot/MercbotOpenChip.vue`
- `src/components/mercbot/MercbotLineChips.vue`
- `src/components/mercbot/extensions.js`

## Public contract

- **Choosing it:** the mode is the person's choice on each device (`shellPreferences.js` `mode`, "amazing" or
  "classic"), switched at any time, one tap each way (the pocket's quick switches, Settings → General's "How you use Mercbot", the setup's first question). Both modes are
  the same shell over the same routes; amazing mode has no sidebar or details panel.
- **Mercbot above his chat:** the home's main bot, always the orange cloud whatever its name, big in the middle above
  the chat at rest, and small in a band while the person types or reads back (`MercbotAmazingHeader.vue`). The person's
  own chat with him is home, and opens when no chat is in the address. He floats, leans toward the pointer, hops as he
  starts thinking and bounces when done, each motion a compositor transform, nothing running at rest; under reduced
  motion none of it moves. Left alone 30 seconds he sleeps, eyes closed, and the next input wakes him with a stretch
  (D-331, which amends D-44 for this alone); back after 8 hours or more away, he's found asleep. A den (a one-to-one chat
  with another bot) shows that bot as it is. Beside the bot of a one-to-one chat, Mercbot in his own and a den's bot in
  its den, the chat's computer is a small desk computer (`MercbotDeskComputer`, its screen a `MercbotScreenSlot.vue`;
  D-197: every chat with a bot keeps its computer), whose peek is the computer's switch as a room's screen is; the
  header's other things act at their first tap (`tappables.js` `headerPeekHost`).
- **One menu, opened by tapping Mercbot** (D-333; or its ☰): the place's few big drawn tiles, then Everything else…, with
  Mercbot's pocket around them (`MercbotPocket.vue`): the person's homes as little houses and their invitations as
  envelopes, quick switches (dark mode, notifications, Classic), what's waiting, then People, You, Help, Find anything,
  Install on phone, Home files, a copy's own tiles and its Sign out. His first appearances on a device say "tap me".
- **Tapping things is the main way to act** (D-333, `tappables.js`): each place has a few drawn
  things, each meaning one idea everywhere (Mercbot is the menu; a door leaves or goes in; the TV remote or screen is the
  computer; the filing cabinet the files; the clock the recurring tasks; the notice board what's pinned; the lamp mutes;
  the name sign is the room's card; "+" invites; a person or bot is their card, named as the room knows them, even
  someone who has left the home; a bubble is an app), each offered only
  where the person may take it. **Peek first:** the first tap opens a small peek naming the thing with its one or two
  actions; a second tap, or the peek's action, acts. Every thing wears one coded look (`MercbotTappable.vue`: at least
  44 px, an outline on hover, a press-in, a focus ring, a glint on a first visit), and the menu lists everything the
  things do.
- **Places:** a room is drawn as the place its name suggests, with who's in it standing at the front, Mercbot first
  (`MercbotRoomScene.vue`, `roomScenes.js`); going in, doors slide open once its messages are drawn and Mercbot flies in.
  A chat between two people is a quiet corner, without Mercbot and without a computer's screen (D-333); every other place has
  the computer's screen slot, always in the same spot (`MercbotScreenSlot.vue`).
- **The computer's switch** (`MercbotScreenSlot.vue`, `computerPower.js`; the server's side
  `genesis/program/computer/bot-computer.md`): the small screen says what the computer is, "Off" on dark glass with its
  power light dim, the start's phase and step on the little screen with a step dot (still under reduced motion), its live
  picture with its power light lit, "Can't start" with Try again, or "On the big screen" while the big view shows that
  same picture, and tells its place (`power`: `off`, `starting`, `on`, `failed`, or "" until heard). The screen's (or the
  remote's) peek offers Turn on while it's off or couldn't start ("It's off. Turn it on to use it."), Make big and Turn
  off while it starts or is on, and Take over once it's on. Turn off is done at once: "Turned the computer off." with Turn
  on to undo it; a refusal says the server's words. The big view on the stage has labelled Make small (put away, the
  computer left on) and Turn off (off, then put away) buttons, and says "The computer is off" with Turn on. Under Mercbot, three doors lead to the
  places the person most likely wants, then All rooms (`MercbotDoorRow.vue`; below 960 px wide the band shows All rooms
  alone). Things are drawn above the people, so a figure never covers a thing.
- **One way out of everything** (D-333, `layerStack.js`): whatever opens over the chat (a peek, the menu, a card, a card
  tray, the stage, a flight) is a layer, and Back, Escape, a swipe down or a tap outside closes the topmost first. A
  layer adds an entry to the router's history, so the platform's Back closes it; the app never steps back through
  history itself (JSKIT forbids it), so a layer closed on the page leaves its entry for the next one to reuse, and at
  most one Back press may then do nothing before Back leaves the page.
- **Cards in the chat:** forms and screens open as cards in the chat on the shared dialog frame
  (`MercbotDialogFrame.vue`, `chatCardHost.js`), the same components Classic shows in dialogs: the Room card (Chat
  details), the Invitation card, a bot's and a person's card, People, Notifications, Home files, Settings as a card of
  drawn section tiles (`MercbotSettingsCards.vue`), Your accounts (`MercbotAccountsCards.vue`), the Find card, While you
  were away, and a copy's own; files dropped on a bot standing in a room offer its knowledge card only to someone who
  may change the bot (its maker, the home's owners and admins: Team's `canArchive`), as the server checks again before
  a file goes in. Mercbot's reversible changes are done at once with an Undo chip; deleting,
  people, publishing, widening access and archiving are cards the person presses.
- **The stage** (`MercbotStage.vue`): what's too big for a card (a page, the computer's live view, BotApp Center, My
  data, the files) grows from where it was tapped and shrinks back there; the person's apps float as bubbles by the
  chat (`MercbotAppBubbles.vue`: pinned, open and their own drafts, at most six; a draft is theirs only when it was made
  for them, `appBubbles.js` `isOwnDraft`, so an older one with no maker floats for nobody and is reached from BotApp
  Center), and a draft's preview has its bar (Practice data, Ask for changes, Publish, asked once). The open apps'
  frames are made on the stage from the start (its place for them, `MercbotStageHost.vue`'s, drawn out of sight until it
  first comes out, `useAmazingStage.js` `appsStaged`), so an app never reloads the first time it goes on the stage.
- **Waiting and calls:** one life cycle for what waits in each room (`waitingMarks.js`: new, called, dismissed, seen),
  shared by door marks, the picker, Mercbot's count, the pocket, calls from other rooms (`MercbotRoomCall.vue`, a small
  pill while the person is busy) and While you were away (`MercbotWhileAway.vue`, after 8 hours or more away), whose
  Mark all seen reads every waiting room in one request (`useWaitingMarks.js` `allSeen`, `POST …/chats/read`, 200 rooms
  a request; `genesis/program/bots/chats.md`). A room
  where a bot works for the person shows the work light in its screen slot and a progress ring on its door
  (`workLight.js`).
- **What Mercbot opens for the person:** the server's `go_to` and `show_card` (`genesis/program/bots/bot-tools.md`)
  post a line with an Open chip (`MercbotOpenChip.vue`) and nudge the person's own page, which opens the place or card
  only while it still shows that chat and the composer is empty and unfocused (an app asked for by its slug alone,
  `GET …/apps/:slug`, saying when it isn't in the home; `useOpenTarget.js`); a Hire card's Add, a reply's suggested
  replies (`MercbotLineChips.vue`) and Undo are the person's own taps.
- **Setting up a home:** for a home's owners and admins, while it has no bot but its main one (a starter app's bot,
  `starter`, not counting), the setup cards in Mercbot's chat (`MercbotSetupCards.vue`: Pick apps, Pick your crew, then
  Add to home, each pick ticking off as it arrives), once per device and not while Mercbot is still getting to know them; Not now puts them away, and the menu's Add apps and
  bots or Mercbot's `show_card setup` brings them back.
- **What a copy built on Mercbot adds** (`extensions.js`): `amazingPocket`, tiles at the pocket's foot, each `{ title,
  component, visible, art }`, `visible` asked as the pocket shows, the component shown as a card through its v-model
  passing on its `failure`, and `art` the tile's drawing in a 64 px square (else Mercbot's drawing for a copy's own);
  `amazingSetup`, whether the setup cards show (true for Mercbot's own; a copy whose own setup takes their place says
  false); and `amazingSetupCards`, a copy's own cards after the setup cards' Done, each `{ title, component, visible }`,
  the first whose `visible` says yes shown as a card. Mercbot's own has no pocket tiles and no setup cards of its own.
  The copy's `accountMenu` "foot" items show at the pocket's foot too.

## Proved by

- `tests/client/amazingShell.vitest.js`
- `tests/client/amazingMenu.vitest.js`
- `tests/client/mercbotPocket.vitest.js`
- `tests/client/tappables.vitest.js`
- `tests/client/layerStack.vitest.js`
- `tests/client/roomScenes.vitest.js`
- `tests/client/doorRow.vitest.js`
- `tests/client/amazingHeaderSleep.vitest.js`
- `tests/client/avatarLidClosed.vitest.js`
- `tests/client/onboardingCards.vitest.js`
- `tests/client/stageSurface.vitest.js`
- `tests/client/appBubbles.vitest.js`
- `tests/client/waitingMarks.vitest.js`
- `tests/client/whileAway.vitest.js`
- `tests/client/smallComputerPower.vitest.js`
- `tests/client/denComputer.vitest.js`
- `tests/client/stageAppNoReload.vitest.js`
- `tests/client/knowledgeOfferRights.vitest.js`
- `tests/e2e/amazing-journeys-m1.spec.ts` to `amazing-journeys-m6.spec.ts`
