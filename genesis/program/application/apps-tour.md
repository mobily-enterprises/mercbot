# The apps tour (client)

A guided walk over the home's real screens that shows each person what apps are (D-278): a coach-mark card beside a
spotlight on the real control, at the foot of a phone, in Mercbot's words. It waits for the person to do each thing
for real and says what to do when it can't happen. Which tour shows, and that it was seen, is the server's
(`genesis/program/account/tours.md`); this is the page's half.

## Sources

- Main: `src/components/mercbot/tour/MercbotAppsTour.vue`
- `src/components/mercbot/tour/useAppsTour.js`
- `src/components/mercbot/tour/appsTourSteps.js`
- `src/components/mercbot/tour/appsTourApi.js`
- `src/components/mercbot/tour/tourAnchors.js`
- `src/components/mercbot/tour/tourModals.js`
- `src/components/mercbot/tour/MercbotTourOverlay.vue`
- `src/components/mercbot/tour/MercbotTourCard.vue`
- `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/MercbotAccountMenu.vue`
- `tools/standInModel.mjs`

## Public contract

- `MercbotAppsTour` in the shell: props `home`, `phone`, `welcomeStep` (the open chat's onboarding step), `chat`,
  `messages`, `me`, `bots`; emits `drawer` (open or close a phone's sidebar) and `suggest` (text for the open chat's
  box, which the shell puts there and focuses).
- `replayAppsTour()` (`appsTourApi.js`): runs the tour again in the shell, telling the server nothing. `?tour=apps` in
  the home's address does the same, and is taken out of it.
- `appsTourApi`: `state()` (`GET /api/tours/apps`) and `seen()` (`POST /api/tours/apps/seen`).
- Anchors, `data-tour` attributes on the shell's parts: `apps` (the sidebar's Apps section), `app-<slug>` (an app's
  sidebar row or rail button), `botapp-center`, `app-bar` and `app-bar-<slug>` (the bar of open apps), `app-frame-<slug>`
  (an open app's frame, on its own screen or beside the chats), `composer`; inside an app, `app-ask-bot` (Ask <bot>, whose
  `aria-expanded` says its chat is open).

## Behaviour

1. **When**: the shell asks the server as it opens, and again each time the open chat's welcome script ends (its step
   gone or only `await-nudge` left), until the tour has run once that visit; never while that script runs. "welcome"
   walks the tour; "whats_new" asks first ("New: apps. A 1-minute tour?": Take the tour, or Not now, which is seen).
2. **The steps** (`appsTourSteps.js`): what an app is; one of many (BotApp Center, Get BotApps, the Builder); open
   Calendar, then the bar it waits in; Ask Planner inside it; send the suggested message from the open chat and see the
   event in Calendar; close Calendar, the bar going with the last app.
3. **Waits** (`useAppsTour.js`, every 250 ms while it runs): Calendar on show in the home's open apps; Ask Planner's
   chat open in Calendar's frame (20 s for its button, else "Calendar didn't open"); a message of the person's own sent,
   then a new event named as the suggestion in Calendar's events (how many are named so, the server's count, grown
   since the step began: never one page of them, which a home that took the tour often outgrows), read after each bot message and every 5 s ("Nothing in
   Calendar yet" at 90 s, still watching; while the bot's newest message is a question card for the person still open, the card points
   at it (`data-tour="question"`, on the newest open question the person answers) and waits, that time not counted); the bar gone. No Calendar: "No Calendar here", with Open BotApp Center or a
   skip past every step that needs it, the home's apps read again as the step opens and every 5 s meanwhile (the open
   that adds the sample Calendar may still be adding it). No chat with a bot: says so.
4. **Ending**: Skip tour, Escape, Done, Not now and Open BotApp Center end it and tell the server once; a replay never.
5. **Accessibility**: a non-modal dialog named by its title and described by its words, focused at each card; Enter
   presses its main button (step 5's is Go to the message: the focus in the message box, its text kept, the caret at its
   end, `focusMessageBox`); a polite live region says each card; nothing of it takes a click but the card; reduced
   motion stops its motion (transform and opacity only).

6. **Under another dialog**: while any other modal dialog holds the page (a showing, active `aria-modal="true"`
   element: Settings, Add bots, a copy's own dialog), the tour doesn't start, shows no card, moves no step and takes no
   focus or key, its waits' clocks stopped; when the last closes it starts or resumes at the same card. Not counted: its
   own card (`data-tour-overlay`), a surface marked `data-tour-surface`, a dialog holding the current card's control
   (`tourModals.js blockingModal`, followed by a MutationObserver in `useModalOpen` only while the tour runs: dialogs
   added or removed, elements made modal, and each modal dialog's own class, style and hidden, never another element's,
   so a page with no tour, its bot faces glancing, pays nothing for it).
7. **After a first open's windows**: the server isn't asked while a part of the shell holds the page with its dialog
   (`shellChat.js` `held`, a copy's own first windows) or the notifications question shows or may still
   (`notifyNudge.asking`), nor started when one opened while the server answered; it's asked again once they've gone,
   so a first open shows one window at a time, the tour last (`MercbotAppsTour.vue` `firstWindows`).

## Data and side effects

- Reads the home's apps (`appsApi.list`) and how many of Calendar's events are named as the suggestion (`appsApi.records("events", { search })`'s `total`); opens, shows,
  hides apps through `useOpenApps`; puts text in the chat's box. It sends no message and makes no AI call: the person
  sends the suggested message.

## Verification

- `tests/client/appsTourSteps.vitest.js`, `appsTour.vitest.js`, `appsTourShown.vitest.js`, `appsTourCard.vitest.js`,
  `appsTourReplay.vitest.js`, `appsTourModals.vitest.js`; `tests/server/standInCalendar.test.js`; `tests/e2e/apps-tour.spec.ts` at 390 and 1280 px,
  and `tests/e2e/chats-first-run.spec.ts` meeting it after a new person's welcome. The browser fixtures mark every
  prepared person's tour seen (`tests/support/fixtures.mjs`), so no other spec meets it.
