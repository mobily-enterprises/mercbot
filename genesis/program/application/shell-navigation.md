# Shell navigation

Composes the adaptive shell's navigation and status areas from placements.
Defines where top-level menu, section-navigation, identity, and status content
render across compact, medium, and expanded layouts.

## Sources

- Main: `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/useShellLayout.js`
- `src/components/mercbot/useShellKeys.js`
- `src/components/mercbot/useSidebarCommands.js`
- `src/components/mercbot/useShellTheme.js`
- `src/components/mercbot/useShellDialogs.js`
- `src/components/ShellLayout.vue`
- `src/components/mercbot/MercbotSidebar.vue`
- `src/components/mercbot/MercbotChatList.vue`
- `src/components/mercbot/MercbotChatList.css`
- `src/components/mercbot/MercbotSidebarRow.vue`
- `src/components/files/MercbotFilesEntry.vue`
- `src/components/apps/MercbotAppsEntry.vue`
- `src/components/apps/useOpenApps.js`
- `src/components/apps/useAppFrames.js`
- `src/components/apps/appUpdates.js`
- `src/components/mercbot/MercbotAppDock.vue`
- `src/components/mercbot/MercbotAppSwitcher.vue`
- `src/components/mercbot/useAppDock.js`
- `src/components/mercbot/appDrag.js`
- `src/components/apps/useAppExit.js`
- `src/components/apps/appExit.js`
- `src/components/mercbot/chatMenus.js`
- `src/components/mercbot/useChatDrag.js`
- `src/components/mercbot/chatDirectory.js`
- `src/components/mercbot/useShellAddress.js`
- `src/components/mercbot/MercbotDetailsPanel.vue`
- `src/components/mercbot/MercbotMemberCard.vue`
- `src/components/mercbot/MercbotChatPanel.vue`
- `src/components/mercbot/useBotLibrary.js`
- `src/components/mercbot/MercbotPageShare.vue`
- `src/components/mercbot/useBotRecurringTasks.js`
- `src/components/mercbot/MercbotRecurringTaskRow.vue`
- `src/components/mercbot/recurringTaskActions.js`
- `src/components/mercbot/useBotInstructions.js`
- `src/components/mercbot/useChatEvents.js`
- `src/components/mercbot/shellChat.js`
- `src/components/mercbot/extensions.js`
- `src/components/mercbot/useChatMessages.js`
- `src/components/mercbot/useFindInChat.js`
- `src/components/mercbot/MercbotSearchPalette.vue`
- `src/components/mercbot/paletteEntries.js`
- `src/components/mercbot/usePaletteRunner.js`
- `src/components/mercbot/useDrafts.js`
- `src/components/mercbot/useArchivedChats.js`
- `src/components/mercbot/MercbotContextMenu.vue`
- `src/components/mercbot/MercbotConfirmDialog.vue`
- `src/components/mercbot/MercbotChatAvatar.vue`
- `src/components/mercbot/shellInitials.js`
- `src/components/mercbot/shellGeometry.js`
- `src/components/mercbot/shellPreferences.js`
- `src/components/mercbot/shortcuts.js`
- `index.html`
- `src/placement.js`
- `src/placementTopology.js`
- `config/public.js`
- `src/main.js`
- `src/components/mercbot/fieldAutocomplete.js`
- `src/theme/index.js`
- `src/shellUi.js`
- `src/components/mercbot/MercbotUiButton.vue`
- `src/components/mercbot/MercbotDialogFrame.vue`
- `src/browser.js`
- `src/types.js`
- `packages/main/src/client/providers/MainClientProvider.js`
- `src/components/apps/usePinnedApps.js`
- `src/components/apps/appsNotices.js`
- `src/components/mercbot/MercbotShortcutsDialog.vue`
- `src/components/mercbot/drawerSwipe.js`
- `src/components/mercbot/pointerDrag.js`
- `src/components/mercbot/MercbotTooltip.vue`
- `src/components/mercbot/MercbotShell.css`
- `src/views/NotFound.vue`
- `src/error.js`
- `src/components/mercbot/accountApi.js`
- `src/components/mercbot/typeAhead.js`
- `src/components/mercbot/eventStream.js`
- `src/components/mercbot/httpClient.js`
- `src/components/mercbot/nativeApp.js`
- `src/components/mercbot/serverAddress.js`
- `src/components/mercbot/phoneShortcuts.js`
- `src/components/mercbot/phoneWidget.js`
- `src/components/mercbot/phoneActivities.js`
- `src/components/mercbot/useRoomJoin.js`

## Public contract

**Phones** (below 600 px):
- The chat fills the screen. The chat list is a drawer, opened from the menu button at the top
  left (a dot marks news in another chat), or with a swipe toward the right over the chat, past a third of the screen
  or a quick flick, unless it starts on something that scrolls sideways (`MercbotDrawer.vue`, `drawerSwipe.js`
  `swipeOpens`, D-207); choosing a chat closes it, and so does a swipe past a third of its width or a quick flick
  (`drawerSwipe.js`); anything less springs back.
- Chat details, or a member's card, cover the chat.
- Settings and Connect accounts fill the screen. Settings shows its list of sections (All settings, under a bar with
  Close settings first) or one section with **All settings** back to the list; Connect accounts shows one column of accounts.
- From 600 px up, the desktop layout applies (rail below 704 px). The rail names each face under it, as Material 3's
  rail labels a destination, and scrolls up and down only, with BotApp Center, the pinned apps and Home files at the
  top of the same scrolling list, so only the home switcher stays above it and the faces keep its height; no scrollbar
  takes a face's width (D-168, amended 2026-12-07). BotApp Center and Home files show their icons in the rail. A rail
  the person chose (Ctrl+B, or the sidebar's edge dragged left of 210 px) widens again by its edge dragged back out,
  as wide as it's let go, or by Show the full sidebar at its foot (`useShellLayout.js` `resizeSidebar`, `MercbotSidebar`
  `expand`); a rail the window forces has neither. Crossing 600 px keeps the chat list mounted
  (`MercbotDrawer.vue` holds it in one element either way), so what it has open, such as New home and what was typed
  in it, stays open.

**The phone app** (Mercbot inside JSKIT's Capacitor app, as http-web's `serverUrl` tells it: `nativeApp.js`
`runsInNativeApp`):
- Every request goes to the server's address with the app's token instead of the cookie, through the one HTTP client
  Mercbot's API clients share (`httpClient.js`, which also reads the CSRF token once for uploads); on the web each path
  is the page's own. Every address goes through `serverUrl`, which refuses another host's, or one starting `//`, before
  anything is sent, so the app's token reaches only its own server (D-251, amended 2026-12-06; JSKIT 0.2.170 adds the
  token only for that server too).
- A picture, a sound, a download link or a screenshot of a server path, which sends no credentials there, takes a
  signed link to the path (`serverAddress.js`, http-web's `signedUrls`, JSKIT 0.2.171, each link lasting 5 minutes),
  asked for once however many screens show it, and the paths read in the same moment signed together, a request per
  100 (120 pictures are 2 requests, so a screen of many stays within the link route's 60 a minute; D-251): nothing until the first arrives (a picture isn't drawn, and Download isn't offered, until then),
  asked for again 4 minutes after it came while the one it has keeps showing, and dropped once its 5 minutes end when
  nothing read it again. On the web it is the path itself.
- The app's shortcuts (a long press on its icon) are the home the person is in, its Files and its Apps, none outside a
  home (`phoneShortcuts.js`); a tapped one is opened once, by JSKIT's mobile runtime.
- Its home-screen widget shows the home, how many of its chats have news and the first three of them, each opening its
  chat, written to the widget's store only when that changed (`phoneWidget.js`).
- On an iPhone, a bot's work in a chat that has gone on for a minute shows as a Live Activity (Lock Screen and Dynamic
  Island): the chat's name and the bot's step, following each new step and ending with the work, or only the chat and
  "Working…" to a person who hides message text (`phoneActivities.js`, looked at as the work changes and every 15
  seconds, one look at a time, so overlapping looks start one activity and work that ended while it was starting ends
  it). On the web and on Android there is none.
- Signing out leaves nothing of the person on the phone's home screen or Lock Screen (D-251, amended 2026-12-06): each
  capability adds a sign-out step through JSKIT's `addSignOutStep` as it is configured (released when configured again,
  none on the web), removing the widget's summary, setting the shortcuts to none and ending every running Live Activity
  with "Mercbot · Signed out", naming no chat, dismissed at once (`{ dismissal: "immediate" }`); one that fails is logged
  and doesn't stop the sign-out.

- The initial document shows Mercbot's splash before JavaScript is available: the orange cloud (D-44), the name,
  both from the first paint, where an installed app's launch screen leaves off (D-287), an indeterminate bar (still under reduced motion) and "Loading Mercbot…" as a polite status, on the app's own
  background in light or dark, by the device's setting or the theme saved on the device. Reload page, a link to the
  page shown as a text button, shows only after 10 seconds (a CSS timer), or at once when the script can't be
  downloaded or initialization fails, which then says "Mercbot could not open". Successful mounting replaces it.
  An app's page (`?in=panel`: a BotApp in a frame of the home's page, or its address with that mark in a window of its
  own) shows the app's shape instead, from the first paint: a top bar with the close and the title, then a heading and
  rows, in the same colours, with the same status said (not shown), failure and reload; the home's gate goes on in that
  shape (`AppOpening.vue`) until the app draws its own (`tests/server/startupSplash.test.js`).
- Pressing an app's row in the sidebar, or an open app's button in the bar whose page isn't kept loaded, starts its
  frame hidden before the click, which then shows that same frame; a press the browser cancels, or that isn't a click
  within a second, lets it go (`useOpenApps` `press`/`letGo`, `tests/client/appOpenEarly.vitest.js`).
- An address that is no page shows "Page not found", "There's nothing at this address. Check the link, or open Mercbot and find it from there." and Open Mercbot, to the start page (`NotFound.vue`). Failures reach the person through
  JSKIT's error runtime (`src/error.js`): an action's in a snackbar, a recoverable one in a banner, a blocking one in a
  dialog, and a resource that didn't load silently, for its own place to say. The shell's own notices (its `notify`,
  `shellChat.js` `createNotices`) replace each other: a newer one dismisses the one still showing or waiting, so two
  quick changes end on the newest words (`tests/client/shellNoticeReplaces.vitest.js`). A request refused reads in the server's
  own words (a 4xx with a message, or a 5xx Mercbot gave its own code), else the place's own sentence and why (on
  Mercbot's side, with the failure's reference, or Mercbot not reached), never the transport's or a 5xx's text
  (`accountApi.js` `saidByServer`, D-220, D-312); a sidebar command the server refuses (who may, a
  chat archived meanwhile, the everyone chat, which no one leaves, a bad name) is said that way too, else "That didn't
  work. Try again." (`useSidebarCommands.js`). Mercbot's dialogs are named by their titles, a confirmation by its
  question (`MercbotDialogFrame.vue`, `MercbotConfirmDialog.vue`).
- Offline, by the browser's online and offline events, a status line over the chat, under its header, says "You're
  offline. Mercbot reconnects by itself when you're back.", covering nothing and taking no click, until the connection
  is back (`MercbotShell.vue`); the chat's news and sends recover by themselves.
- The page's title, which a browser tab, a bookmark and a phone's home-screen shortcut show, is `Mercbot` from the
  initial document on; the help centre sets its own page's title while it is open and gives it back.
- The `home` surface uses the app-owned Mercbot shell: sidebar or compact
  rail, chat panel and the details panel (`MercbotDetailsPanel.vue`: Chat details for a room, or a member's card for a
  direct chat's bot or other person and for a member opened beside the chat), with per-device layout choices (compact,
  widths, dragged with the pointer or, the edge focused, moved 16 px by the left and right arrows, `pointerDrag.js`, details open, accent, each home's folded sections). Other surfaces keep the JSKIT shell.
- The account menu offers Your account (the person's own account page, `/account`, `accounts/settings.md`), on the web
  and in the phone apps alike, then Settings (the home's); a copy built on Mercbot adds its own entries, such as Sign
  out (`extensions.js` `accountMenu`).
- The sidebar footer shows the account's avatar (its name in its menu) and one Connect accounts pill, the rest of the
  row wide, with its name and app icons, always, so a touch screen sees the name too (UX pass); the name always shows whole, the icons leaving when the pill is too narrow for both (a container query, D-242). The rail has it above the account button. Skills has no
  button of its own (D-323): the pill's window holds Your accounts and skills, and Skills, Ctrl+Alt+W, the palette's
  Skills and the composer's "/", opens Connect accounts on Your accounts and skills
  (`startPage: "manage"`), scrolled to Private skills. The account button's avatar, there and in
  the rail, is the picture the person uploaded in account settings
  (`GET /api/settings/profile/avatar`), else their initials. It comes from the
  placement context's user, as JSKIT's account bar reads it (JSKIT's own
  fallback there, a Gravatar address, doesn't count), which JSKIT reads again
  as the person comes back from their settings, so a changed or removed
  picture shows with no reload; one that doesn't load shows the initials.
- Global shortcuts are listed in the shortcuts sheet (Ctrl+/, `MercbotShortcutsDialog.vue`, the keys that really work
  here, filling the screen on a phone); tooltips (`MercbotTooltip.vue`) never show on a device without hover; a key typed with AltGr (which Windows
  reports as Ctrl+Alt) is the person's character, never a shortcut, and shows no position hints; where the browser keeps a
  key for itself, Mercbot uses its own replacement (D-2). Back and forward are the
  browser's own (D-64): Mercbot binds no key for them. Ctrl+[ is the Up
  arrow's key: on Apps, an app, a table and Files the home layout
  (`src/pages/w/[workspaceSlug].vue`) runs JSKIT's Up for it, or the page's close where it has one (Apps and an app).
- A close goes back one level (D-106, D-123, D-158). The apps area is `/w/<home>/apps` and everything under it (App
  Center, every app, live or `?version=draft`, every table). An app's navigation replaces the open history entry
  (`AppFrame.vue`); a button's `go` to another of its screens adds one, so the shell's Up and the browser's Back return
  along them (D-167). The shell's button first in BotApp Center's bar, and in an app's bar on its top-level screens, is a
  close (`useShellPageClose`, an X, with Ctrl+[), named for where it goes ("Back
  to BotApp Center", "Back to <room or bot>", "Back to Home files", "Back to Mercbot", `exitLabel`). It leaves through
  JSKIT's `finish()` for the nearest trail step outside the app (`useAppExit(app)`), or, in BotApp Center, outside the
  area (`appExit.js` `openerOf` over `appsAreaOf`), else the home's chat: an app opened from BotApp Center goes back
  there, whose close goes to the chat it was entered from. Below an app's top level the button is the shell's Up. Nothing in the area walks the history
  (`nav/history`); skipping Apps too waits for JSKIT's `leave()` (D-106, Later).
- The Follow System / Light / Dark theme preference applies at startup and
  tracks live system changes.
- One font, the system UI stack, in light and dark (`src/theme/index.js` `typography`, `docs/ui-style.md` section 2):
  the page's text and every Material 3 type class read it, inside the app and in its dialogs and menus, never JSKIT's
  Roboto Flex.
- A link is the theme's link role (`src/styles/mercbot.css`, `docs/ui-style.md` section 1), never the browser's blue or
  purple, except one of Vuetify's parts drawn as a link (a class starting `v-`), which keeps its own colours.
- No form offers the browser's memory of what was typed elsewhere (the owner, 22 Nov): a text field or text area that
  names no autocomplete of its own gets `autocomplete="off"` as it's focused, on every page; one that names its own (an
  email, a password, a one-time code) keeps it, so password managers still fill sign-in (`fieldAutocomplete.js`,
  `tests/client/fieldAutocomplete.vitest.js`).
- JSKIT's own screens (sign-in and registration, password reset, email change, sign-out, two-step sign-in and its
  setup, and the "Confirm it's you" dialog) are drawn in Mercbot's parts, through JSKIT shell-web's UI kit
  (`provideShellUi` in `src/main.js`, with `src/shellUi.js`; `docs/ui-style.md` section 6): their buttons are Mercbot's
  pills (a main action the dark pill, a destructive one the danger pill) or its text button, their dialog is Mercbot's
  dialog frame, named by its title and closed by Escape, a click outside or its close, and their text roles are sizes
  on Mercbot's type scale. Their fields, switch, checkbox, card and alerts stay Vuetify's, drawn by the theme. Public
  Mercbot shows none of these screens itself (its sign-in pages answer 404); a copy built on Mercbot that adds them
  gets Mercbot's look without a kit of its own.
- The sidebar (`MercbotSidebar.vue`) is dense (D-117). Its top row is the home switcher, which takes the room left, then
  the Search icon button; under it, always in view, two full-width rows like a chat's, BotApp Center and Home files
  (`MercbotAppsEntry.vue` and `MercbotFilesEntry.vue` `row`, `MercbotSidebarRow`, each selected while its page is open,
  D-158). Below them (`MercbotChatList.vue`, `chatDirectory.js` `buildSidebarModel`): the chats with people and bots the
  person pinned ("Pinned chats", `tiles`, D-135; their pinned rooms are in Rooms, D-207), at the top of the list as rows like any other
  (`MercbotSidebarRow` with its pin mark, D-189: its face, whole name, globe or lock and marks, its latest message in its
  description), in pin order, dragged to reorder them; then the sections, each with a small header whose title
  folds and unfolds it (`foldSection`, saved on the device for each home, `shellPreferences.folded`) and a + icon button:
  - **Rooms** (+ "New room"; "+ New room" at its foot while there are none but the everyone chat): the home's everyone
    chat first, in no section, with a pin mark (`MercbotSidebarRow` `pinned`), a pinned chat's menu and no drag; then
    the rooms the person pinned (`rooms.pinned`, D-207), in no section, in pin order whatever comes in, with the pin
    mark and menu, dragged to reorder them (the drop sends every pin's order, `pins`); then every other room (a chat that is neither a
    person's chat with a bot nor a chat between two people) the person is in, in their sections, "Unassigned", rows by
    latest activity; then the home's Public rooms they aren't in (`chatsApi.publicRooms`, every page read), faded, with
    "You're not in it yet: opening it joins you." in their tooltip (D-125): shown when there are three or fewer, else under
    "N more public rooms" (and "Show fewer").
  - **Apps** (D-151, between Rooms and People, while there's something in it or the person may install apps, when it
    says "No apps yet" under its heading; `MercbotChatList.vue`'s slot, which
    the sidebar fills with `MercbotAppsEntry` `list`): for everyone in the home (D-35, amended 2026-12-07), the home's
    pins in their order, then its other live apps (never a view or an app not published yet) and the apps whose bot the
    person talks to, in BotApp Center's order (`usePinnedApps.js` `sidebarApps`, D-147); past seven rows the rest are
    "N more", which opens BotApp Center, every pinned app, app chat and the app on show staying (`shownApps`). It reads
    the home's apps again on the page's own `appsChanged()` and on the home's `apps` news from its bot events, which any
    server sends when the home's apps or pins change (`useChatEvents.js`, `appsNotices.js`). One `MercbotSidebarRow` an app with
    its `AppTile` and its full name, and at most its chat's unread dot (an app, not a chat: never the chat's last words
    or an "@", the owner, 2 Dec), selected while it's on show; a row opens the app the
    one way an app opens (D-202, below), with its chat (`?chat=1`) when it isn't open yet and its chat has news. The
    compact rail's app buttons do the same. Its heading's + ("Get BotApps") goes to BotApp Center's Get apps
    (`/apps?tab=templates`), only for those who may install apps (the apps list's `canManage`). A removed app isn't
    listed (D-149).
  - **People** (+ only when a copy built on Mercbot gives one, `extensions.js` `peopleActions`): the home's other people
    by name, each opening the person's private chat with them (`chatsApi.personDirect`, made on first use). Shown while
    the home has someone else, or while the copy's + lets the person invite, when, with nobody else yet, it says
    "Nobody else here yet" (D-323: an empty section says so, never a bare heading). The shell asks the +'s `visible` once as
    the sidebar opens; at most one is taken, and extensions that still name `teamActions` stop the shell at start-up
    ("extensions.teamActions is gone: use peopleActions, the People section's +.", `shellChat.js`).
  - **Bots** (+ "Add bots"; "+ Add bots" at its foot while there are none): the home's active bots, the main bot first,
    then by name, each opening the person's direct chat with it; under "Archived bots" (folded, with its count), each
    archived bot, faded, opening its card.
  Until the home's people and bots answer (`chatDirectory.js` `members`), Bots shows rows in their shape (the rail
  its faces' shape), People stays hidden and "+ Add bots" waits; a read that failed says "Your home's people and bots
  didn't load." with Try again in Bots' place, never an empty home, and the person's chats still open (the latest in
  use first).
  People and Bots each show every entry while they have seven or fewer (`chatDirectory.js`), so a new home's one other
  person or its first bots are never behind "1 more". Past seven, an entry goes under "N more" (opened for the visit)
  only when it was both added and last talked with (its direct chat's latest activity) more than 14 days ago; the open
  one, the main bot and any unread or mentioning the person always show. A bot's added date is when it was made
  (`createdAt` on the bots' list); JSKIT's members list carries no join date, so past seven a person is judged by
  their direct chat alone. A folded section shows only its rows that are unread, mention the person or are open, with
  how many it hides. A section of the person's own folds at once, and goes back as it was, saying so, when the server
  refuses the fold (`useSidebarCommands.js`). Rows (`MercbotSidebarRow.vue`) are one line: a 24 px face (a room its members', a person their
  initials, a bot its live face), the name, and marks for a draft, "Waiting for you", "@" or unread, and a room's globe
  (Public) or lock (Private); the latest message, the draft or the task waiting is the row's tooltip. A bot's row shows
  its template's tag after its name (the template chip's source, D-98), smaller and in `on-surface-variant`, shrinking
  long before the name so the bot's name is cut last; its tooltip and accessible description add "Template <tag>:
  <description>", while its accessible name is its name. A row's
  accessible name ends with its marks (", draft", ", waiting for you: <task>", ", mentioned you" or ", unread"), as a
  rail face's ends ", unread" and the bar's Chats and a phone's menu button add ", new messages". A bot with no template shows its name alone. "Hidden chats" and "Archived chats"
  (newest archived first, "Archived · read-only") follow, for rooms. The list the page loads leaves archived chats out
  and counts them; Archived chats shows that count, and reads them 100 at a time when it opens (and as the page opens
  when it was left open) and on its "N more" (`useArchivedChats.js`); a read that fails says "Your archived chats didn't load. Open
  Archived chats again to try again." once, and the section reads again when next opened; one of the person's chats archived, unarchived
  or deleted reads the first page and the count again. Position hints, Go to chat (Ctrl+Alt+1…9),
  previous/next (Alt+Up/Down) and Switch chats follow the visual order of what's shown (pins, the everyone chat, rooms, faded rooms,
  people, bots, then hidden and archived when open); the rail shows the same faces in groups with dividers. A room's
  menu (`chatMenus.js`, on right-click) has Pin, Move to (the sections, Unassigned, Create section) or Move to new
  section, Mark as read or unread, Mute or Unmute (on a row or a pin; a muted chat never notifies), Rename room (its maker and the home's owners and admins; the name becomes a field in
  place, on a row or a pin: Enter keeps it, Escape doesn't; a section's Rename likewise keeps Enter's trimmed name, and
  Escape's or an empty name's old one), Copy room ID, Hide from
  sidebar, Leave room (not the everyone chat), Archive (a Public room only) and Delete (its maker and the home's owners
  and admins; not the everyone chat; `chatMenus.js` `chatRights`); a person's or a bot's row, once its chat is made, has
  Pin, Mark as read or unread, Mute or Unmute, Copy chat ID, Leave chat (a chat between two people only) and Delete. Each change is on the
  person's own place or the chat (`genesis/program/bots/chats.md`); Archive ("Archive “<title>”?", "It stays readable
  for everyone in it, and no one can write in it until it's unarchived."), Leave (a Public room: "It's public, so it
  stays in Rooms, faded, and opening it again brings you back."; the last person of a private chat: "You're the
  last one here, so this room and everything in it will be deleted.") and Delete ("This chat goes for everyone in it,
  with its whole history, its files and its bots' computers. Its bots stay in the home. This can't be undone.") ask
  first. Hidden rows offer Show in sidebar, archived ones Unarchive. Pins drag to reorder, the new order shown as they
  go and their block marked as where they drop, and rooms drag between sections (`useChatDrag.js`). Drafts are kept per chat on the device.
- The address names what's shown (`useShellAddress.js`): `?chat=<id>` the open chat, which choosing a chat always sets
  (choosing the one already shown names it in place, adding no history entry), and `&member=bot:<id>` or
  `person:<id>` a member's card beside it. Links from elsewhere name a bot: `?bot=<id>` opens the person's direct chat
  with it (made on first use), and `?bot=<id>&files=1` that chat with the bot's card at Files. An old `?team=1` is
  ignored. A chat the person can't open is a 404 and the first chat opens, unless the address names another chat by the time the
  refusal comes (`useShellAddress.js` `followUnlistedChat`); with none named, the chat opens on the first
  chat in the list's order and keeps it while news reorders the list. A Public room the person isn't in joins them as it opens,
  however it's opened (Rooms, search, a link; `useRoomJoin.js`, D-125), and its row stops being faded.
- The chat's header (`MercbotChatPanel.vue`) shows its title and, for a room, "Public" or "Private" with its members,
  for a direct chat "Private · only you and <name>" (`chatView.js` `directLine`); then **Invite** (for a room's own
  people, Public or Private) or **Invite a bot** (someone reading a Public room without being in it), never in a direct chat, which opens `MercbotInviteDialog.vue`
  (`genesis/program/bots/chats.md`); in a chat with a bot, "Continue with others…"; in a Public room the person is in,
  after those, an outlined **Leave room** ("Leave" on a phone), asking first (D-125); and Chat details (i). An archived
  chat says "This chat is archived, so it's read-only." with Unarchive for whoever may. The composer's + offers Attach
  files and, in a chat with one bot, "Teach <Bot> a task"; "/" picks skills in a chat with one bot, "@" mentions in a
  chat of several. With no chat open: while the home's chats and members load, the chat's shape (its header, three
  messages, the composer), never "No chats yet"; then, with chats but none open, "No chat open", "Open a chat in the
  sidebar, start a room in <home>, or open a person or a bot to talk with them."; with none, "No chats yet", "Start a
  room in <home>, or open a person or a bot in the sidebar to talk with them."; each with New room and Add bots.
- The details panel shows Chat details for a room (`genesis/program/bots/chats.md`) or, for a direct chat's bot or
  other person and for a member opened beside the chat, the member's card (`genesis/program/bots/team.md`) with the bot's live avatar, an in-place editable name and its
  template's tag (`MercbotTemplateTag.vue`, a button to its Instructions), and Details, Files and Library tabs (no
  Computer tab since D-323: where the bot leads the open chat, Details opens that chat's computer, `open-computer`); the chosen tab is saved on the device. Ctrl+Alt+B opens it; Escape closes it when nothing else is open and it wasn't pressed in a field
  (the message box keeps it). Its
  top shows, for a bot, the actions a copy built on Mercbot adds there (`extensions.js` `botActions`), and for another
  person, never on their own card, the copy's `personActions` (D-226), before Close; Mercbot adds none. A message's
  menus (right-click and More) end with the copy's `messageActions`, and a web page's More menu with its `pageActions`,
  each item shown only where its `shows` says (`addedActions.js`, D-226).
- The Library tab gives each row its age ("now", "5m", "3h", "4d",
  "2w", "1y") and a hover card: what it is, its name, the bot, when it was made
  and, for a page, who can open it (`pageAccess`, from its folder: this chat's, the bot's or the home's).
  "…" or a right-click opens its menu: Pin or Unpin, and for
  a page Open, Share… (who can open it, with Copy text and Download) and Delete,
  which asks first in the app's own dialog, naming the item. A first read that fails says "<Bot>'s library didn't
  load." (or the server's refusal) with Try again, never an empty Library; a later one keeps the rows shown
  (`useBotLibrary.js`). When the server left older things out (`older`), a line under the rows says "Only <Bot>'s newest
  things and every pinned one are listed here. Older ones are still in the files of the chats they were made in."
  (2026-12-11).
- Instructions come first on the Details tab (`useBotInstructions.js`, D-98), in their shape while they're read, a
  failed read said in place with Try again:
  "This bot is a <tag> bot, plus its own additions.", the template's box
  (read-only with a lock: its source, Tested day, the newest change, its
  instructions with Show all, its skills, and Change template, which opens
  `MercbotChangeTemplateDialog.vue`: the home's templates and Mercbot's in the
  template browser, then a confirm with the template in full and the additions
  that stay; Escape goes back), then the Additions box: its maker and the
  home's owners and admins select it to edit in a text box
  with Cancel and Save additions (pills, as Settings' forms; Escape closes it, asking "Discard what you typed?" with
  Keep editing and Discard when it changed); a refusal shows under the box
  in the server's words, Save additions staying pending while it saves, and a note says who
  can change them. They're read again when Mercbot's own line comes in the open chat
  (`chatView.js` `detailsNews`: an approved change, a routine set up or moved), never for each message, so an
  approved change card shows there too; the bot's routines below are read again on the same lines and on a routine's run. An approval card that carries a
  `change` shows it as Before and After.
- A bot's **Recurring tasks** sit on its card's Details tab: its routines and its watches together
  (`useBotRecurringTasks.js`), each the shared row of Settings → Recurring tasks (`MercbotRecurringTaskRow.vue`,
  `recurringTaskActions.js`, D-323). On a card opened in a chat the routines are that bot's in that chat alone
  (`?bot=`), so no row names its chat; on one opened outside a chat (the sidebar's Bots) they are its routines in every
  chat the person can open, each row naming its chat. A watch keeps why Mercbot paused it (D-134). A late answer for
  the bot before a quick switch never shows on the bot now open, nor do its instructions or Library
  (`genesis/program/bots/routines.md`). Each row's switch, and its ⋯ or right-click menu (`MercbotMenu`): Pause or
  Resume, Open chat, Edit for the maker's routines (puts `Edit your routine "<name>": ` in the composer and focuses
  it) and Delete, each only when the task's `can` allows, Delete after the one question "Delete “<name>”?" ("It stops
  for good. This can't be undone."), and a pause offers Undo (D-237). Whenever it has any, "All of <Bot>'s recurring
  tasks, with what they cost →" opens Settings → Recurring tasks filtered to the bot.
- The shell listens to `/api/w/:workspaceSlug/bot-events` (`useChatEvents.js`, through JSKIT's `openEventStream`,
  `eventStream.js`: a fresh sign-in ticket each connection; a dropped stream opens again on a new connection a second
  later, its handlers on that one only, and closes for good, releasing them, as the shell goes): a bot's work plays its avatar's
  moods on the chat's row and its new messages are read in, marking the chat unread unless it is open. A `messages`
  notice reads that chat's row again and, if its messages are loaded, only what changed since its cursor; a `chat`
  notice reads the chat again (each time, when news comes quickly; an older read answering after a newer one is dropped)
  or, when it's gone for the person, takes it off the list (and opens the first chat
  if it was the one shown); on each connection, the first too (the page read its list, open chat and team before its
  stream opened, so news written meanwhile was never heard, 2026-12-08), the list, every loaded chat, the team and the
  public rooms catch up the same way. A chat opens on its
  newest 100 messages; scrolling within 600 px of the top reads the page before
  and puts it above, keeping the reader on the message they were reading, one read at a time per chat (another
  chat's, still going after a switch, doesn't hold this one back). A
  chat's read that arrives late (a message was sent while the chat loaded) keeps
  what the page added meanwhile after the messages it read: the message, its
  reply, or "Couldn't get a reply." with Try again. A
  catch-up leaves a changed message older than the loaded pages for its page to
  bring. Find in chat searches the loaded pages on the page and counts the
  matches further back on the server (`GET …/chats/:chatId/find`); the counter
  covers both, and going to a match further back brings the pages down to it,
  as a message chosen in the search palette does. Opening an unread chat
  puts the "new" divider above the first message after the person's `readUpTo`, for that
  visit.
- The search palette opens with Ctrl+K (which also closes
  it), Ctrl+Shift+F or the sidebar's search button, with no motion and nothing
  remembered. What is typed while it loads with its first opening is kept for its search (Backspace and Enter too),
  never sent to the chat's message box (`typeAhead.js`). It's a fixed 560×453 panel at 20% from the top over a 50% scrim.
  Empty, it lists the person's chats, then commands: Add bots, New room,
  Keyboard shortcuts, Settings: <section> (the sections the person's Settings lists), BotApp Center, Create an app
  (as BotApp Center's pill, found by "apps"), Connect accounts, Skills, and Theme: System, Light or Dark (ticked, applied
  at once and saved to the account). Typing matches a name that starts with what was typed first, then one with a word
  that does, then one that has it inside, then (three letters or more) its letters in order close together from a
  word's start ("mnn" for Morning news), never letters scattered across a name (`paletteEntries.js` `score`), keywords
  and second lines after, and lists chats (by name or who's in them), the home's bots (by name or
  template tag; opens the direct chat) and people (with their role; opens their card), the home's own apps (`GET …/apps`
  as it opens; by name, "BotApp"; opens the app the one way an app opens, D-202), connected apps (by name or description; opens the app's
  page), hidden chats, the home's public rooms the person isn't in (the sidebar's faded rows, tagged "not in it", never
  listed before typing; opening one joins it, D-125), archived chats (the loaded ones, and those `GET …/chats?archived=only&q=` finds by the same
  letters a moment after typing stops), commands, then from `GET …/search?q=` up to 20 routines (the server matches their
  names the same way, from the first letter), made files and up to 5 messages (each in its chat: "In <chat> · <when>", days counted by the calendar, so
  yesterday is the day before today; opens the chat with the message at the top, ringed;
  `genesis/program/bots/chats.md`). Contiguous
  runs are bold; five placeholder rows show while only messages are pending, then
  results, or "Nothing matches “<what was typed>”." over its ways on: "Search the help for “<what was typed>”" (the help
  centre in a tab of its own at `?q=`, which its search starts with), Add bots and New room; a search that failed says "Routines, archived chats, messages and files
  couldn't be searched just now. Try again." (beginning "Apps, …", or "Apps couldn't be searched…" alone, while the
  apps read as it opened failed, which is read again with the next search), never that nothing matches, and a found message whose older pages didn't load says "Older messages
  didn't load.". Up and Down stop at the ends. For a screen reader its field is a combobox over the results, naming the row
  the arrows are on, and the focus stays in it.


Composer skill picker: in a chat with one bot, "/" at the start of the composer opens
up to five skills (book icon, name, grey description; one- or two-letter queries match anywhere,
longer ones the start of the name). Arrow keys, Enter or Tab choose; the chosen skill becomes a
`/Name` token in the bot's colour that is deleted as one unit. The Settings dialog has a File storage section (D-26).

Settings' sections, in order (`settingsSections.js`), are the home's, never the person's own: General, Computer, Permissions, File storage, Website (when a copy has
it), Templates, Main bot and Builder, Bots' common knowledge, Recurring tasks, Vault, Spending, Mercbot account, About.
Those marked `forManagers` (File storage, Website, Main bot and Builder) are listed to the home's owners and admins
alone (`listedSections(added, shown, manages)`, D-323); a member sees General, Computer (resetting the computers of
chats only they are in), Permissions (their own approval rules), Templates, Bots' common knowledge, Recurring tasks,
Vault, Spending, Mercbot account and About, and a member's address or command naming
a hidden section opens All settings, as one Settings doesn't have, also when `manages` answers after the address was
read. Visibility only: the routes refuse what they refused before. The home's main
bot and Builder and its common knowledge are the home's, not a bot's (D-119), so they live in Settings, and each bot's
card links there: its Details shows a "Main bot" or "Builder" chip when it is one and, for the home's owners and
admins, "Change in Settings →" (or "Main bot and Builder in Settings →"); under its Rooms memory, "<Bot> also knows
the home's common knowledge (N) →". Each opens Settings at its section (`open-settings`, the `openSettings` command
with `section`, `useSidebarCommands.js`). Opened without a section (the account menu's Settings, Ctrl+,, a bare
`?settings` or one naming no section it has), Settings lands on All settings, its list of sections with none chosen
(`useShellDialogs.js`, section `""`, the address `?settings`): on a phone the list alone under a bar with Close
settings; on a computer the list beside a pane titled All settings that says to choose a section, Material 3's
list-detail with nothing chosen, so both widths land on the same list. Escape, Close settings or a click outside close
it from any screen (`settingsLanding.vitest.js`, `settingsAddress.vitest.js`, `tests/e2e/settings-landing.spec.ts`).
Leaving Settings for a place a section links to (a recurring task's chat or app, or a routine to edit) goes through
`leaveSettings` (`useShellDialogs.js`): Settings closes, the place opens, and the address loses Settings.
A main bot chosen there reads the home's bots again (`bots-changed`), so the
sidebar's order and each card's chip follow at once. A bot's Files tab lists this chat's folder and the bot's own; the home's
folder is a "Home files →" link to the Home files page, and Move to… still offers it.
- **Apps kept open** (D-185, D-202). The home's open apps on this device (`useOpenApps.js`, localStorage
  `mercbot.openApps.<home>`): in the order they were opened, at most 8 (the one used longest ago goes), the one on show
  on its own screen (`active`), on a computer the one kept beside the chats (`beside`), and each one's last screen; the
  4 used last keep their page loaded in a frame, the rest reopen at their last screen. An app opened at a screen named
  (a draft card's Preview, a page's doorway) goes there, loaded or not: its frame is made again (`asked`, `useAppFrames.js`
  `frameKey`); one that leaves for the other place (back to the bar from beside the chats, or the other way) is forgotten
  and comes back at its last screen. Each open app is in one place:
  on show, beside the chats, or only in the bar. Each runs as its own app page in a frame (`?in=panel`, `appEmbed.js`,
  `useAppFrames.js`), which tells the shell its screen and name and closes through it; a place outside the app it goes
  to (Ask the Builder's chat) opens in the chats, which come back on show (`useAppDock.js` `go`).
  - **A new version of an app kept open** (D-202, amended 2026-12-07): each frame says which live version it loaded
    (`version`, none for a draft's preview); the home's news that an app has a new one (`mercbot:app-updated`,
    `appsNotices.js`, from the home's bot events on any server) is passed to that app's frame (`useAppFrames.js`
    `catchUp`, also when a frame says it loaded a version older than the news named). On show with nothing being typed
    it reloads in place at the same screen; with a form's text not saved or a dialog open it shows a banner with Reload;
    hidden, with nothing typed, it says `stale` and the page lets its frame go, made again at its last screen only as it
    next shows or is pressed, not as the open apps otherwise change (the home's apps read again after the same news,
    `useAppFrames.js` `letGo`) (`appUpdates.js`). A kept frame shown again reads the home's apps once (`readLive`), so news missed while the
    stream was down keeps it on the version before no longer than that tap; a read started before some news never undoes
    it (`newsHeard`).
  - **One way to open an app** (`useOpenApps.js` `useOpenApp`): the sidebar's rows, BotApp Center's tiles and a draft's
    Preview there, Get apps' Open and a template's install, a chat's draft card, a view's Open, a page's doorway and
    Settings' recurring task each open it on show at a screen (a draft's `?version=draft`, the doorway's screen) or its
    last one, and bring up the home's page when it isn't the page. A view's Open in the full-screen viewer closes the
    viewer as the view goes on show (`ViewActions.vue` `opened`, `MercbotViewViewer.vue`). An app's address visited (a bookmark, a reload) is
    still its page (that's also what each frame loads). A template's install leaves its note for the app's first load, after its offer to pin it (D-293)
    in the tab's session storage (`leaveNotice`, `takeNotice`).
  - **The bar** (`MercbotAppSwitcher.vue`), on a phone and a computer alike, the last row of the shell's column right of
    the sidebar (`.mb-shell__column`, the chat, the panel beside it and the details in `.mb-shell__row` above it), 48 px:
    Chats first (with the dot for another chat's news), then each open app's picture, the one on show in Material 3's
    active indicator, the one beside the chats with a small panel mark. A tap shows it on its own screen, a layer over
    the row (`?in=panel&on=layer`), leaving the panel beside the chats in view; its own close says "Back to chats" and
    keeps it open. Press and hold (500 ms; a finger's tremble keeps the hold, a real move along the bar ends it, and
    the bar scrolls under a finger, `appDrag.js` `pressMoved`) or a right click offers "Close app", and on a computer "Keep beside the
    chats"; a computer also closes it from a × on hover or Delete on the focused one, and opens the menu from Shift+F10
    (`aria-keyshortcuts`; the menu takes the focus as it opens), and its tooltip names it. Closing one from the bar moves
    the focus to the next app, else the one before; the last one closed takes the bar with it, and the focus goes to the
    chat's message box (`MercbotShell.vue`); focus that was in an app leaving the screen (its Back to
    chats, Back to the bar) or in its menu comes back to its button. Escape drops a drag where it started. An app the
    home no longer has (removed, or a slug the device kept that it never had) leaves the bar when the sidebar reads the
    home's apps (`usePinnedApps.js`, `knownOnly`); one opened while that read ran stays. An app put on show closes the drawer. An BotApp Center tile is a link to
    the app's address: a plain click opens it the one way, its ⋮ menu doesn't, and a click asking for another tab or
    window is the browser's (`opensInPlace`).
  - **Beside the chats, a computer's** (`MercbotAppDock.vue`): dragging an app's icon from the bar (a mouse or pen,
    8 px before it's a drag, `appDrag.js`) shows a drop target over the right of the column ("Drop here to keep it
    beside the chats"); dropped there, the app sits in a panel between the chat and the details, one at a time (another
    swaps it). The panel's header names it and has "Back to the bar"; dragging the header down onto the bar (which says
    "Drop here to put it back in the bar") does the same. Its own close ("Close") closes it. It's dragged wider by its
    left edge, or by the arrows with it focused (360–760 px, 440 at first, kept per device, `shellPreferences.dockWidth`), and floats over the chat with a
    scrim when the window can't fit it beside a chat of 424 px (`shellGeometry.js`); the scrim puts it back in the bar.
    Where the panel and the details don't both fit, the one asked for last shows: an app moved beside closes the
    details, the details put it back in the bar.
- Every menu (`v-menu`) has Mercbot's look, `content-class="mb-popover"` (`docs/ui-style.md`), and lint refuses one
  without it (`eslint.config.mjs`' `vue/no-restricted-syntax`, D-150).

## Proved by

- `tests/server/linkColour.test.js`
- `tests/client/appExit.vitest.js`
- `tests/e2e/app-exit.spec.ts`
- `tests/e2e/startup.spec.ts`
- `tests/client/commonKnowledgeSettings.vitest.js`
- `tests/client/settingsLanding.vitest.js`
- `tests/client/settingsAddress.vitest.js`
- `tests/e2e/settings-landing.spec.ts`
- `tests/e2e/instructions.spec.ts`
- `tests/client/chatList.vitest.js`
- `tests/client/chatEventsStream.vitest.js`
- `tests/client/paletteTypeAhead.vitest.js`
- `tests/client/searchPalette.vitest.js`
- `tests/e2e/rooms-people-bots.spec.ts`
- `tests/client/serverAddress.vitest.js`
- `tests/client/timelineRequests.vitest.js`
- `tests/client/phoneShortcuts.vitest.js`
- `tests/client/phoneWidget.vitest.js`
- `tests/client/phoneActivities.vitest.js`
- `tests/client/phoneSignOut.vitest.js`
- `tests/client/phoneAppServer.vitest.js`
- `tests/client/requestsStayOnServer.vitest.js`
- `tests/client/phoneAppShell.vitest.js`
- `tests/client/chatDirectory.vitest.js`
- `tests/client/chatHeader.vitest.js`
- `tests/client/shellAddress.vitest.js`
- `tests/client/chatNews.vitest.js`
- `tests/client/chatPages.vitest.js`
- `tests/client/mercbotShell.vitest.js`
- `tests/client/openApps.vitest.js`
- `tests/client/appDock.vitest.js`
- `tests/client/appDrag.vitest.js`
- `tests/client/viewOpen.vitest.js`
- `tests/e2e/apps-kept-open.spec.ts`
- `tests/client/shellSizes.vitest.js`
- `tests/client/sidebarRail.vitest.js`
- `tests/e2e/shell-sizes.spec.ts`
- `tests/client/appUpdated.vitest.js`
- `tests/server/appUpdateTwoServers.integration.test.js`
- `tests/e2e/app-update-open.spec.ts`
- `tests/client/sidebarApps.vitest.js`
- `tests/client/appsNotices.vitest.js`
- `tests/e2e/member-apps.spec.ts`
- `tests/client/shellParts.vitest.js`
- `tests/client/shellChat.vitest.js`
- `tests/client/shellNoticeReplaces.vitest.js`
- `tests/e2e/shell.spec.ts`
- `tests/e2e/theme-font.spec.ts`
- `tests/client/shellUi.vitest.js`
