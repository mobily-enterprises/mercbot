# Running app screens

Draws an app's screens from its stored definition and runs only the queries and buttons that
definition contains, so an app can't do anything it wasn't saved to do (D-35).

## Sources

- Main: `packages/apps/src/server/runtime.js`
- `packages/apps/src/shared/screenState.js`
- `packages/apps/src/server/listSelects.js`
- `src/components/apps/AppSelect.vue`
- `migrations/20270204120000_multiple_selects_keep_lists.cjs`
- `packages/apps/src/shared/library.js`
- `packages/apps/src/shared/bodges.js`
- `packages/apps/src/shared/choices.js`
- `src/components/apps/AppCards.vue`
- `src/components/apps/AppGallery.vue`
- `src/components/apps/AppFeed.vue`
- `src/components/apps/AppHeader.vue`
- `src/components/apps/AppFocus.vue`
- `src/components/apps/AppNotice.vue`
- `src/components/apps/AppFrame.vue`
- `src/components/apps/appExit.js`
- `src/components/apps/useAppExit.js`
- `src/components/apps/appEmbed.js`
- `src/components/apps/AppNode.vue`
- `src/components/apps/screenKeys.js`
- `src/components/apps/useSnackbar.js`
- `src/components/apps/AppChart.vue`
- `src/components/apps/AppForm.vue`
- `src/components/apps/appRuntime.js`
- `src/components/apps/appsApi.js`
- `src/components/apps/yaml.js`
- `src/components/apps/MercbotAppDraftCard.vue`
- `src/pages/w/[workspaceSlug]/apps/index.vue`
- `src/pages/w/[workspaceSlug]/apps/[slug]/[[...path]].vue`
- `src/pages/w/[workspaceSlug]/apps/data/[table].vue`
- `packages/apps/src/shared/namedFormulas.js`
- `src/components/apps/askInChat.js`
- `packages/apps/src/shared/lines.js`
- `packages/apps/src/shared/boards.js`
- `src/components/apps/AppBoard.vue`
- `src/components/apps/AppBoardCard.vue`
- `src/components/apps/AppCalendar.vue`
- `src/components/apps/AppTimeline.vue`
- `src/components/apps/useBoardCards.js`
- `src/components/apps/AppCelebration.vue`
- `src/components/apps/appLists.js`
- `src/components/apps/AppSwipeRow.vue`
- `src/components/apps/AppQuickAdd.vue`
- `src/components/apps/AppNavigation.vue`
- `src/components/apps/AppNavDestination.vue`
- `src/components/apps/AppSettingsPage.vue`
- `src/components/apps/AppMoreMenu.vue`
- `packages/apps/src/shared/listParts.js`
- `packages/apps/src/shared/screenShape.js`
- `src/components/apps/AppList.vue`
- `src/components/apps/appListItems.js`
- `src/components/apps/AppChips.vue`
- `src/components/apps/AppDialog.vue`
- `src/components/apps/AppConfirm.vue`
- `src/components/apps/AppSaveInput.vue`
- `src/components/apps/AppSegmented.vue`
- `src/components/apps/appDialogs.js`
- `src/components/apps/AppEmpty.vue`
- `src/components/apps/AppBarHeading.vue`
- `src/components/apps/appNavigation.js`
- `src/components/apps/appPanes.js`
- `src/components/apps/useAppPanes.js`
- `src/components/apps/AppPane.vue`
- `src/components/apps/AppScreenPane.vue`
- `src/components/apps/AppBarActions.vue`
- `src/components/apps/AppField.vue`
- `src/components/apps/AppBotChat.vue`
- `src/components/apps/appBotChat.js`
- `src/components/apps/appSnapshot.js`
- `src/components/apps/AppLife.vue`
- `src/components/apps/appLife.js`
- `src/components/apps/appRecordParts.js`
- `src/components/apps/appColours.js`
- `src/components/apps/appScroll.js`
- `src/components/apps/screenReturns.js`
- `src/components/apps/useAppTrail.js`
- `src/components/apps/useTopAppBar.js`
- `src/components/apps/AppAskBot.vue`
- `src/components/apps/AppNeedsAi.vue`
- `src/components/apps/AppCopyUpdate.vue`
- `src/components/apps/usePointAndAsk.js`
- `packages/bots/src/shared/onScreen.js`
- `packages/apps/src/shared/rhythm.js`
- `packages/apps/src/shared/selectMany.js`
- `packages/apps/src/server/pickedRows.js`
- `src/components/apps/AppSelectBar.vue`
- `src/components/apps/useSelectMany.js`

## Public contract

- **Every inner screen has a parent (D-211):** below the top level, a screen that isn't public, a view or a view's copy
  names its `parent` (`screenShape.js` `NO_PARENT`), checked once the first screen and the navigation are right (each
  looked up among the app's own screens, never an inherited name such as `constructor`, as an app test's is), on
  the Builder's saves and templates; a save that moves no screen (`saveDraft`'s `movesNoScreen`: a view's copy taking
  its newer version, the Builder keeping a test) doesn't ask an app saved before D-211 for the parents it never had. A
  button's or script's `go` to the page the person came from (the trail's last) leaves the open screen through JSKIT's
  `finish` (`appNavigation.js` `returnsToTop`), so Up goes on from there. A records calendar passes `span` (week).


- `POST …/apps/:slug/query {screen, query, state, params, version}` runs one declared query of
  that screen: a list (filter, sort, pages of 100), one record, or totals. Page values are limited
  to the declared ones and their types. A query touching a removed field fails closed
  (`needsAttention`, no records). Totals over too many records to work out tell a person "These totals cover too many
  records to work out here: ask the Builder to narrow them down." (a bot, the Builder trying a screen, keeps the words
  saying what to filter).
- **What a failure reads as (D-220):** Apps screens show a failed request's text through `appsApi.js` `errorText`: the
  server's own words when it refused (a 4xx with a message), else the screen's own sentence, never the transport's
  ("Request failed with status 502."), a server failure's or a fault in the page.
- `POST …/apps/:slug/action {screen, path, row, values, typed, …}` runs the steps stored at `path`
  (`do`, `onRowClick`, a table's `swipe/do` and `swipe/undo`, or an input's `onEnter` with `typed`, D-165; a list's
  `onOpen`, `leading/checkbox/do` and `/undo`, `trailing/button/do` and `trailing/menu/<n>/do`, and chips' `do`, D-167,
  each on the row: a table's row only by its id, read again, a script's row as D-166 says): neighbouring create/update/markObsolete steps in one transaction through
  the data gate, a form writing only the fields it shows; go/notify/dialog steps come back as
  effects. A row's step `{ "openDialog": { "key", "row": "=row" } }` (D-334; the string form stays) comes back with
  the row as the screen's rows come (`{ openDialog, row }`), the dialog's parts read `row` (`AppDialog.vue`, the
  runtime's `openDialog`), and its buttons and forms are pressed with the row's id, their steps running on that row
  read again (`dialogRows`, `definitions.js`); the save check takes `row` only in a row's steps of a table's records,
  from rows of one table, and a dialog opened with its row everywhere it opens, and a tryout describes the dialog as
  its list's first row shows it (`row: { from, id }`). `version: "draft"` works on the draft's practice copy (D-71, practice.md): writes land there, the
  result's `practice` lists them (`changes`) with what was only reported (`wouldSend`, `simulated`), and nothing is
  audited or sent. An app without a draft still only reports what a button would do (`dryRun`).
- Screens that make sense (D-167, `screenShape.js`, `listParts.js`): Material 3's `list` (one to three lines, a
  leading icon, avatar or checkbox, trailing text, button or menu, `onOpen` with a chevron when it goes to a screen,
  headings, swipe, `empty`), filter `chips` and one `fab` a screen. A part's icon (a button's, a swipe's, a heading's,
  a navigation item's, a list's leading icon) is any of `check.js` `ICONS`: the 32 part icons, then every app icon
  (D-307, drawn by `appRuntime.js` `ICON_PATHS`); any other is refused with `appIcons.js` `ICON_REFUSAL`. Chips are for 6 choices at most (D-283,
  `choices.js` `MOST_CHOICES`): more is a `select` (`label`, `bind` a text screen value, `rows`, `option`, `value`,
  `multiple`, `AppSelect.vue`: Material 3's outlined field with its ▾, "All" when nothing is picked, the first and
  "+N" shown). With `multiple` it keeps a list screen value (D-283, amended 2026-12-16; `"type": "list"`,
  `screenState.js`): `["Cats", "Dogs"]`, `[]` for nothing ticked, read with `field in state.x` (all while nothing is
  ticked with `size(state.x) == 0 ||`), shown as words "Cats, Dogs" (a text part, app_try), taken by the server only
  as a list of texts (`runtime.js` `pageValues`, a `set` step), and given to scripts as a list; the save check refuses
  `state.x.split(",")` on it in plain words, and the migration `20270204120000_multiple_selects_keep_lists.cjs`
  (`listSelects.js`) rewrote every app version saved before, leaving (and counting) a value read any other way, whose
  select still keeps text joined by commas. The save check refusing chips over a choice field of more than 6 choices and more than 6
  buttons setting one screen value; past 6 rows `AppChips.vue` draws any chips as that select itself (`menu` its name,
  a records piece's filter's field), each tick a tap on its chip. Their words wrap and are never cut short (D-279): a
  list item's lines and trailing text (`AppList.vue`, its leading badge and trailing part beside the first line), a
  chip's label (`AppChips.vue`) and, in the app's area and its overlays, every menu's options and a field's chosen
  option (`AppTheme.vue`); the Builder's skill says what stays on one line (tabs, buttons, labels, titles). Off the main screens (the first screen and the everyday navigation's, `appNavigation.js` `mainScreens`, D-168) the
  frame's one bar leads with the shell's Up (the app doesn't claim the page's close there, `useAppExit` `closes`) and
  shows the screen's `title` (`AppBarHeading.vue`); Up follows JSKIT's trail of the app's screens (a `go` pushes,
  `appNavigation.js` `MOVES`), else the route's parent, the app's first screen (`[slug]/[[...path]].vue`: `parent:
  "/apps/:slug"`), which from a Settings screen the frame's route guard turns into the Settings page (`upInstead`).
  `parent` in a definition is the Builder's model, the save check's, and the rail's way to the destination a screen
  belongs to with no trail (`destinationOf`). Below the top level every screen names its `parent` (D-211, `screenShape.js` `NO_PARENT`), which has the screen's params; the save check refuses one without once the first screen and the navigation are right, and exempts a public screen and a view's copy. A `go` to the trail's last page, with the same params, leaves the open screen through JSKIT's `finish` (`appNavigation.js` `returnsToTop`, `AppFrame.vue` `moveTo`), so Up goes on from there (a quiz's Finish to its lesson, then Up to its unit); any other `go` pushes. The bar's control, title and navigation are the shown screen's (`shownKey`): during a move they stay the one before's until the next screen shows. In a draft's preview a
  move within the app keeps `?version=draft` (`onBeforeRouteUpdate`), so Up to the declared parent, which knows no
  draft, stays in the draft; only Publish goes live. A dialog holding a form fills a phone's screen (`AppDialog.vue`) with Close, its title and the form's main button;
  every app dialog opens over the page, never inside the app's area, whose `contain: paint` would hold it to the area
  (D-168), and a screen's FAB sits in the frame's layer outside the area (`APP_LAYER_KEY`); a form in a dialog, full
  screen or not, has no card of its own (`AppForm.vue`). While a tap's steps run, the list's checkbox, trailing button,
  menu and swipe button, the chips, the FAB and a table's swipe button are `v-pending`, not disabled, so focus stays.
  The save check refuses a
  hand-made back button (one handing this screen's own params back, under their names or under those its opener gave
  them), two forms outside dialogs, and a form beside a list whose rows are changed in place; a
  `lines` part's add form sits in its own dialog behind Add line.
- **Canonical layouts and bar actions (D-170, `appPanes.js`, `useAppPanes.js`):** by the width the app's area has
  beside the open chat. Expanded (840 and over): a screen below the top level whose `parent`, else the screen Up returns
  to, has a list or table opening it shows beside that list (list-detail), when that screen is a list screen with no
  params of its own (another record's page, a course beside its unit, isn't: the page fills the window): the list pane
  320 px (400 from 1200), the list
  screen's own runtime (`AppScreenPane.vue`), its opened item marked (`APP_PANE_KEY` `selected`, for `AppList`), its FAB
  at the pane's foot; the address stays the detail's. A tap in the pane replaces the entry (`MOVES.navigation`), so Up,
  along the trail or with none (the frame's route guard, `toList`), closes the detail; from detail to list the pane's
  runtime is shown as it is and the list's runtime is reused on the way in, so neither reads again (D-161). A screen's
  `{ "type": "supporting", "label"?, "content" }` part is a 360 px pane on its right on an expanded window without a
  list pane, else under its content. A `{ "type": "calendars" }` or `{ "type": "address_books" }` part draws the home's
  Calendars or Address books part (`AppNode.vue`; what they show is in `layers.md`). Compact and medium windows show one screen with Up. A pane's margin is 16 px in a
  compact window and 24 px wider, the screen fills its pane (a text-only screen stops at 720 px), and a list in the
  pane's own content reaches 16 px past the margin, so its items' words start on the keyline. A screen's
  `{ "type": "actions", "content": [buttons] }` part is drawn in its top app bar (`AppBarActions.vue`): the first two
  that put nothing away as icon buttons named by their labels, the rest, and last any that marks a record obsolete (in
  `error`, asking first), in the bar's overflow menu, which on a phone also holds the platform's entries. Both parts sit
  only in the screen's own content, once, never on a public screen or in a view (`screenShape.js` `checkPanes`). Every
  app snackbar sits `--app-snackbar-bottom` above Vuetify's own place (80 px over a phone's navigation bar, 72 more over
  a FAB), set on the page's root while the app is open. A wider dialog holding a form is Material 3's basic dialog in
  Mercbot's frame: 16 px corners, 24 px in, a 22 px title, and Cancel then the form's main action as text buttons at its
  foot (`AppDialog.vue`, offered by `AppForm.vue`); a dialog is named by its title, and closed gives focus back to what
  opened it. `AppField.vue` is the field part's value-first read view; long text keeps its line breaks there, so paragraphs read as
  paragraphs (D-200). A form's link search offers the last search's records, whichever answers last, and the frame shows
  the app or version it's at even when the one it left answers last.
- Parts include `chart` (bar, line or pie of a totals query, Chart.js loaded only with a chart)
  and create forms (`form.table`). Steps include `askBot` (see automation.md). Totals grouped by a
  link are named by the linked record's title, the groups' records read in one query.
- The frame at `/w/<home>/apps/<app>/<screen>/<id>` shows the platform's navigation of the app, chosen by the window,
  never by the definition (D-168, `AppNavigation.vue`, `navigationKind`): Material 3's navigation bar on a phone's main
  screens, its navigation rail wider (in a frame of the home's page, the window is the home's, `useNavigationCompact.js`:
  an app on show right of the sidebar or beside the chats takes the rail wherever the home isn't a phone's, so its
  bottom bar never stacks over the home's bar of open apps, D-168 amended 2026-12-07) with Settings pinned to its foot, the current destination in its active indicator
  (`AppNavDestination.vue`, sizes in docs/ui-style.md section 7), a screen below the top level lighting the destination
  JSKIT's trail reached it from (`useAppTrail.js`), under Material 3's small top app bar, which takes surface-container
  once the page scrolls under it (`useTopAppBar.js`); `navigation.style` is accepted and ignored. A navigation item's
  `showIf` (D-334) is true or false from `me` alone (`screenShape.js` `checkNavigationShowIf`), and an item it doesn't
  show, or any item with one for a visitor, isn't one of that person's destinations (`appNavigation.js` `navigationFor`).
  A member's screens read `me` as `{ id, name, role }`, `role` being "owner", "admin" or "member" from their own
  membership of the home (`runtime.js` `meOf`, the page's `me` and a tryout's alike), never a value the browser sends. The
  Settings page, `/apps/<app>/settings` (`AppSettingsPage.vue`, never a definition's screen: the save check refuses
  one named `settings`), lists the Settings screens; on a phone the bar's More menu opens it (`AppMoreMenu.vue`). The
  frame shows the catalog's parts with skeleton loading, values by field type, a draft
  banner ("Practice data: …") with Reset practice data and Publish (pending with their labels while they run), Ask the Builder, Point and
  ask, and the details panel. An app whose read fails other than 404 says the server's refusal or "This app couldn't
  load." with Try again. A record a screen shows that couldn't be read is said over its parts (`appRuntime.js`
  `recordTrouble`), never as fields reading "Not set": "This record couldn't load." with Try again, or "This record isn't
  available to you: its table is private."; an edit form says the same in its own place, else "This record doesn't
  exist.". Parts that point at a
  removed field are skipped and the panel says so. A list part with no rows says why (`appRuntime.js` `readProblem`):
  a read the server refused in its own words (a 4xx but a private table's, such as totals over too many records; the
  runtime's `refusals`), else (`listProblem`) its table is private, its read failed ("This list couldn't load. Try again in a moment.", never that it uses a
  removed field), or it uses a removed field; a list the screen's search or filter values narrowed to nothing says
  "Nothing matches these filters." with Clear filters, which sets them back to where the screen starts (`emptyOf`,
  `clearFilters`), and a table's own search "Nothing matches that search." with Clear search. Totals, a chart and filter
  chips with nothing to show say the same reasons, else "Nothing to count yet.", "No data yet." and "Nothing to choose
  from yet.". A screen's reads still on their way stop, with those of the views
  on it (`appRuntime.js` `stop()` and `signal`, an aborted fetch), when another screen opens and before Reset or
  Publish, which clear the practice copy they read. Each new screen runtime starts the screen's parts again (after
  Reset, a view copy reads the new practice copy), and Publish that fails reads the draft again.
- **A screen value's change (D-167, amended):** `appRuntime.js` `followState` reads again only the queries that read
  the value that changed (`state.<name>` in their definition): a list after a short pause, quietly, keeping what it
  shows until the answer, so chips and the other lists never flash into skeletons; one record (a dialog's, picked by a
  tap's `set`) at once, loading until it's in. Reads of one query may overlap (a value, a write's quiet read, a live
  update): only the newest's answer shows (`load`'s turn), and a record stays loading until it's in. The watcher starts
  in the frame's scope, so it stops, its waiting read too, when the frame goes. A list query matches records by their own id with `==`, `!=` or `in`
  (`"=id in state.chosen.split(\",\")"`), as scripts' do (`where.js` `idsOnlyMatched`, checked at saving, mapped by
  `runtime.js`). A list's heading of an empty field is Other, as a table's (`AppList.vue`), and a leading checkbox's box
  lines up with the item's edge, the words 16 px after it. A tick whose update sets only the box's field gets an Undo
  setting it back (`listParts.js` `checkboxUndo`); one that sets anything else declares its own.
- Moving between screens (D-161): all of an app's screens share one route record (`[slug]/[[...path]].vue`, its parent
  the app's first screen, D-167), so the frame stays mounted between them. The screen on show stays until the next screen's first
  answers are all in (`AppFrame.vue` `openScreen`, a newer move winning), then the next one shows whole; a thin
  progress line shows once a move takes 300 ms. The page stays where it is meanwhile, then goes to the next screen's top,
  or, on the shell's Up, back to where the person was on it (the entry's `restoreScroll`, `appScroll.js`). A button whose `go` leaves the screen reads nothing again; any other
  reads its screen again quietly (`appRuntime.js` `run`), so no part flashes into a skeleton.
- Returning to a screen (D-292): the frame keeps the values (`state`) of each screen it leaves, the list beside a detail
  too, by screen and params (`screenReturns.js` `screenMemory`, `AppFrame.vue` `leaveShown`), and a move that returns
  (Back or Forward through history, or the shell's Up, whose entry carries `restoreScroll`: `returns`) starts the screen
  and its list pane with them (`returnedRuntime`, `createScreenRuntime`'s `values`, each of its declared type or else
  its start, `keptValue`). Its data is read again with them, never kept, so what changed meanwhile shows as it is now. A
  button's `go` and the navigation open a screen afresh; leaving the app or reloading forgets them.
- Leaving (D-106, D-123, D-158, D-167): the app's navigation and live to draft replace the open history entry; a
  button's `go` pushes one, so the shell's Up and the browser's Back return along the app's screens. The shell's
  button first in the frame's bar (Mercbot's, outside the app's area) is, on the app's top level, the app's close (the
  page close `useAppExit.js` claims, given the app's address): an X named for where it goes (Back to BotApp Center, Back to <room or bot>, Back to Home files, Back
  to Mercbot). One click, or Ctrl+[, goes back one level through JSKIT's `finish()` to the nearest trail step outside
  the app (`openerOf`), with its query: BotApp Center when it was opened there, else the room or chat, else the home's
  chat. On a phone the app's bottom bar (80 px, fixed) is cleared by the screen's own bottom padding
  (`app-frame__main--above-bar`, with the safe area), so a screen's end is never under it. The name as text in the bar, and
  skipping Apps' entry too, wait for JSKIT's `leave()` (D-106, Later).
- Kept open (D-185, D-202, `appEmbed.js`): the same page with `?in=panel` in a frame of the home's page, on its own
  screen above the bar (`on=layer`) or beside the chats on a computer, read once as it loads and kept on every move
  between its screens. Its close is "Back to chats" on its own screen (the page around it shows the chats and keeps it
  open) and "Close" beside the chats (the page around it closes it). It tells the page around it its screen after each
  move (`at`, the path inside the home without `in`/`on`) and its name, picture and colour once loaded (`title`), and a
  place outside the app (Ask the Builder's chat, a link to a chat) is sent there (`go`) instead of opening inside it. It
  shows no environment banner ("Test") of its own: the page around it has one (`withoutFramedBanner`, D-241). It says
  which live version it loaded (`version`), and told by the page of a newer one (`updated`, D-202 amended 2026-12-07,
  `appUpdates.js` `useNewVersions`) it reloads in place, shows "<App> was updated. Finish what you're typing, then
  reload to use the new version." with Reload while a form's text isn't saved or a dialog is open (`busyOn`), or,
  hidden, says `stale` so the page lets it go; a draft's preview keeps what it has.
  Messages go to the page's own origin only, and the page hears them only from its own frames. There's no window of
  its own, and no choice in its bar or menu to move it: an app opens one way (D-202, `useOpenApps.js` `useOpenApp`),
  and where it's kept is the bar's (application/shell-navigation.md).
- Ask the Builder opens the app's chat with the Builder with a first line naming the app, screen and part
  (`askInChat.js`, `POST /api/w/:slug/apps/:slug/chat`, `apps.appChat`): one per app, made the first time anyone asks
  (two asks at once make one), Public (D15), named after the app, with the Builder and the person who asked; anyone in
  the home opens it after that. A home always has a Builder: one nobody has opened yet gets its main bot made then (`appBuilder.js`, D-169); a view has none (409
  `apps_view_refused`), and an app of another home is 404. When an owner or admin chooses another Builder
  (`apps.setBuilder`, O26), the new one joins every app's chat, archived ones too (`records.chats.changeAppBuilder`),
  where the old one stays a member until someone removes it; the new one leads each of those chats, taking the other
  bots' routines there (D-197); each chat gets the line "<New> is the Builder now, and leads this chat: it uses its
  computer and runs its routines.", and their people hear of it. An app without a chat yet gets none.
- Named formulas (D-78): the definition's `formulas` (`{ name: { params, formula } }`, at most 30,
  8 parameters each) are added to the app's script functions (`withNamedFormulas`) wherever its
  formulas run: screens on the server and in the browser, a draft tried with `app_try`, public
  screens (sent with the page). A named formula sees only its parameters, the built-ins, the
  script functions and the other named formulas; the save check refuses unknown names and wrong
  numbers of values by name, a formula that calls itself through others (naming the chain), and
  any call in a filter. At run time, one use sets off at most 1,000 named formulas (`MAX_CALLS`). The formula
  environments a server keeps for every home under it (`formulas.js`) are keyed by the named formulas written out
  whole (`shared/namedFormulas.js`), never a short hash of them, so two apps' formulas never share one. The details panel's Logic tab lists them.
- A form shows a calculated field read-only, worked out from what is typed (`calculate`), and never
  sends it; on the server a form writes only the stored fields it shows, and `form.<field>` of a
  calculated field follows the form's values. On a create form, `form.<field>` of a file or picture field is the chosen
  file's name until the record is made and the file goes up (empty before one is chosen or once it's put aside), so a
  button can wait for one (`form.picture == ""`, Study's Add my picture; `AppForm.vue`). A button whose steps send the
  form (`form.`), pressed while the form is wrong, runs nothing: every field's problem shows and the first wrong field
  takes the focus; a list's ready-made Add is never disabled for it, and a Builder's button disabled by a rule reading
  `form.valid` gets "Fill in: Name, Amount" over the buttons while the form is wrong (2026-12-18). The save check refuses calculated fields in a
  query's `where`, `sort` and `groupBy`, and in `create.values`, `preset` and `update.set`; a
  visitor reads one only with the fields it is worked out from, and never writes it.
- Queries also take `limit` (a list's 1 to 100 rows) and `grandTotal` (a totals query's one figure across
  every group, shown as a Total line by totals and chart parts), and a grouped query `every: { date, amount? }` (D-164):
  how often each group runs out, as its `totals` `[{ key, count, last, perDay, usualDays, lastsDays, dueOn, label? }]`,
  with `capped: true` past 100 groups (data.md's `every`). A totals query answers `{ totals }` too, with `capped: true`
  past its 100 groups (data.md's `totalsListed`), and its totals, chart or list part then says "There are more. Only
  the 100 largest are shown." ("newest" by a period; how often's "soonest", `appRuntime.js` `cappedText`; D-164 amended
  2026-12-12). The save check refuses it without `groupBy`, with `by`,
  `sum` or `avg`, with a `date` that isn't a stored date field or an `amount` that isn't a stored number or money field
  (`rhythm.js` `everyProblem`). The `view` part shows one of the home's
  views (views.md).

- **Link pickers (D-140):** `POST …/apps/:slug/link-choices` (`runtime.linkChoices`) answers a form's link field's
  records through the gate, the first 100 or those whose title has the search (a table with no title field offers
  its first 100 by number whatever is typed; 404 `apps_link_field_not_found` for a
  field the form doesn't show or isn't a link); the field searches what is typed, never its chosen record's own title,
  which it shows whenever it isn't focused (`AppForm.vue` `findLinks`); a visitor's reach only what visitor access lists. A read of them that
  fails says "The records to pick from couldn't load. Type to search again." under the field, and a required link is
  marked as other required fields are. A public create preset
  may be exactly one of the screen's own params (`pageParamOf`).
- **Lists (D-140):** a list query takes the person's `page`, `sort` (a stored field, "-" for descending; an unknown one
  keeps the screen's; a choice field sorts in its choices' order, worked out in the database, a value not among them
  last, `runtime.js` `choiceOrder`) and `search` (stored text fields, ANDed with the query's where); a table part
  sorts by a column showing one stored field, pages past its rows ("101–200 of 250") and shows a search box when it sets `search`.
- **Line items (D-140, `shared/lines.js` `expandLines`):** a `lines` part stands for a list query of the shown record's
  child records, a table with Edit and Remove, an add form presetting the link and an edit dialog; the server and the
  browser run the screen expanded, so paths agree; `checkLines` validates it (never on a public screen).
- **Undo for a removal (D-232):** a button's answer names the live records its steps put away (`removed`, never a
  draft's practice records), and the app frame's snackbar offers Undo on its notice (`removalUndo` in `appRuntime.js`),
  which restores them and has the page read their tables again. So a piece's Remove (its form's and its record page's)
  and a line's Remove ("Line removed.") ask nothing first; any other bar button that puts a record away still asks
  (`UNDONE_REMOVES` in `screenShape.js`).
- **Ready-made pieces (D-177, `shared/library.js`):** a `records` piece shows a table's records in one of nine kinds
  (list, cards, gallery, table, board, calendar, timeline, feed; map refused) from a few settings: its query (or a source
  script's `rows`), what a tap opens (its form's dialog, or a screen), adding (a FAB and form, or quick add; a calendar, board or timeline adds by its FAB too, unless `add` is false), a tick (a
  yes/no field, or steps with Undo), a life ring (`AppLife.vue`, coloured by the days left, `appLife.js`), search by title
  (refused at saving unless the title is a stored field of words, never a link, calculated or roll-up field, so the box
  always finds something), or by the 1 to 6 stored fields of words its `searchIn` names, any of them holding what was
  typed without case (D-334, `shared/pieceSearch.js`), a sort menu (`sorts`, 2 to 6 `{ label, sort }`, each field once:
  a "Sort by" choice box starting at the piece's own `sort`, its pick a screen value the list query's sort formula reads,
  which only a piece's query may have, ordered in the database), filter chips (`filter`, one field or a list of up to four, D-196 and D-334,
  `shared/pieceFilters.js`: a row of chips a field, narrowing the list query together; a choice, text, link or tags
  field a chip for each value or tag in use with its count, a tags field's counted a tag a group in one statement,
  `anyapi.js` `tagGroups`; a person field one "Mine" chip, `== me.id`; a yes/no field one chip named by it, its Yes
  records), a period (`period`, a date field, never a date and time one nor a calendar's or timeline's, D-334: a
  choice box of This week, Monday to Sunday, This month, Last month and Some days, with From and To date boxes shown for
  Some days, each a screen value the list query narrows by against the home's `today()`; nothing picked keeps every
  record), and empty words. A `record` piece is a record's page:
  its head, one focal value, notices, chips, fields as icon rows, its own `actions` and Edit and Remove in the bar (each action may ask first, `confirm`, in words or a formula of the record, in `AppConfirm`, and offer Undo, `undo`, its steps run on the record from the bar's snackbar after it ran: the only bar buttons that take an `undo`, `BAR_UNDOES`, and one that puts the record away needs either, D-334). Both
  are checked by names (each kind's settings and fit rules, refusals at the piece's own settings, a filter that can't run
  in the database at its `where`) and run as the parts they stand for (`expandApp`, `apps.get(..., { running: true })`,
  the app frame), as line items do. The Builder's draft is refused a free part a piece would do, a row button that ticks,
  and a second main screen over the same records; templates and people's apps keep their free parts. New parts they stand
  for: `cards` (with up to ten buttons, `actions`, run on the card's record with their Undo, `showIf` and question asked first (`confirm`, words or a formula of the record, in `AppConfirm`; one that puts the record away asks first or offers Undo, D-334); stored by field ids: the first `onCard`, up to five, on the card, the rest in its ⋮ menu, D-328), `gallery`, `feed`, `header`, `focus`, `notice` (a notice's and a focus tile's tone, words or a formula, drawn in its
  Material 3 container: a notice's neutral, primary, success, warning or danger, danger announced as an alert, and a
  focus tile's success among its tones); a field row's icon comes from its field's type, a chip's from
  its tone, and an app wears its own colour until the home chooses a look (`appLook`). A records piece's `preset` is what
  every record added there is given (`{ "<link field>": "=params.id" }` on a record's page): a field its add form shows
  starts at the preset and keeps what the person typed there (D-231), and its `label` takes an
  `icon`, drawn as a title text's is, plainly beside the words (D-330). A list row (and a list piece) takes a trailing
  `chip` `{ value, tone }`, a tone being one of the five or a named colour (red to grey, `COLOUR_NAMES`) drawn as its
  Material 3 tonal pair in light and dark (`appColours.js`), and a list's `colour` puts each avatar in its record's named
  colour; a pictureless avatar shows its title's initials. A choice field's choices carry their own look (D-334,
  `shared/choiceLooks.js`): given as `{ value, tone?, colour?, icon? }` beside plain words, the field keeps its choices as
  words and each look in its `looks` option (field_add's choices, field_checks' `looks`, a template's choices), and a chip
  of one ("=row.status": a list row's, a chip part's, a table's chip column), a board's column head, a filter chip's icon
  and an avatar's `colour` take the value's look when the part gives no tone, a part's own tone still winning; tryouts
  give a row's chip its `chipTone` and a chip part its `tone`, and a field saved before looks draws as it did. A chip
  whose words are empty (a record whose status isn't set) isn't drawn: not a row's, a card's, a chip part's (a record
  page's chips) nor a table's chip column's (`AppNode.vue`, `appColours.js` `rowChip`). A row says
  its status at a glance (D-334): a list's `leading.icon` may be a formula of the row giving an icon's name, with
  `leading.tone` (one of a chip's tones, or a formula of the row), and a list piece's `icon` the same, toned by
  `iconTone` (it leads the item, so never beside a tick, a life ring or a picture; on other kinds it is refused, and a
  plain `icon` stays its label's); a name the platform has no icon for draws a neutral dot (`appColours.js`
  `rowIconLook`), and tryouts give each row its `icon` and `iconTone`. Cards, a gallery's tiles and a board's cards take
  a status `chip` `{ value, tone? }` (a cards, gallery or board piece's `chip`), drawn as a list row's
  (`AppStatusChip.vue`), a choice's in its value's look, and tryouts give each card its `chip` and `chipTone`. A record piece may show no rows of fields, its chips take
  `showIf`, and its rows that say nothing leave the page (`hideEmpty`, unless a field says `"always": true`); a list
  row's empty line is left out, as tryouts read it.
- **Boards, calendars and timelines (D-140, `shared/boards.js`):** over a list query of a table's records; moving a
  card (`runtime.move`, `POST …/apps/:slug/move`) changes its record through the gate as an edit, a board's to a
  column's choice, a calendar's or a timeline's by whole days (at most 3660); `move: false` keeps cards still; a view only
  shows them. A move the part can't make, because its table no longer has the field its columns are of or the date its
  cards are placed by, is refused in words saying to ask the Builder. A card that opens does so with Enter or Space.
  Each shows its query's first page (100 unless its limit says); one with more says "The first N of M." under it, as a
  list does, and a board's column counts then read "· N+", never standing for the column's whole (`useBoardCards.js`).
- **Buttons (D-140):** `if { when, then, else }`, `set` (a declared screen value from a formula, applied by the browser,
  visitors too), `confirm` (the browser asks first) and "=row" as a row action's record. A group of data steps that
  updates a record (the row, or a single-record query: a One used button's `=data.item.quantity - 1.0`) reads it again in its
  transaction under its row lock (`gate.get(…, { txOptions, lock })`, `anyapi.lockRecord`) before its formulas are
  worked out, so two presses at once each count (`appsStockTemplate.integration.test.js`). A create form's file and
  picture fields go onto the record once its button made it (`created`; a visitor's only for that record, 3 files of
  10 MB), and a picture field takes a photo on a phone. A plain reference to a picture field shows the picture, small,
  to members (`showsPictures`); a visitor sees its name.
- A create form's `onSubmit` sends (D-137) are sending.md's.
- **What Builders improvised before a part did it (D-334, `shared/bodges.js`, `shared/pieceMoves.js`):** the Builder's
  own changes are refused, each in words naming the part to use: a named formula mapping a choice field's values to
  tones, colours or icons (the choice values' looks), a formula working out a date's words or band against `today()`
  (`dateWords`; `dateBand`, a `groupBy` always; words it only compares, `==`, `!=` or `in`, are a value's, not
  words it writes), two or more buttons setting one choice field each shown by its value
  (the field's moves, which a records piece offers), a screen value set to `=row.id` beside the `openDialog` it is for
  (`openDialog` with its row), two buttons side by side adding and taking away one amount of a field (a saving box's
  `step`), two buttons or two chips of one part shown by opposite `showIf`s over one value (`=x` and `=!x`, `== true`
  and `!= true`, `== ""` and `!= ""`), each button setting only that value, which are one control (a row's leading
  checkbox or switch, a record form's yes/no, one chip or one screen button whose words are a formula), a style giving
  a text part's class padding, a background or a border (a `callout`), and a rule script
  copying a linked record's field into its own (a `lookup`). A screen, named formula or style the draft had as it is,
  a template's install and a stored app keep theirs; a free part already refused for its records piece isn't refused
  its dialog's screen value too.
- **A form of its own fields (D-334):** a `form` with `fields: [{ "key", "type", "label", … }]` and neither `record` nor
  `table` (`shared/freeForms.js`) asks for values no record keeps (a report's period, a question's answers): text, long
  text, email, phone, web address, choice and tags (their `choices`), number, money, date, date and time and yes/no,
  each with `required` (true or a formula), `showIf`, `hint`, `suffix`, `private`, and `min`, `max` or `pattern` as its
  type has them, a pattern held to a table field's rule (`shared/fieldChecks.js` `patternProblem`, data.md). Its buttons' steps and its `onSubmit` read what was typed as `form.<key>` and `form.values`; a button
  sending it (its steps read `form.`) is refused on the server when a shown field is required and empty, or a value
  breaks its type or limits (`server/freeForms.js`), and runs nothing then. It saves nothing itself and keeps what was
  typed after a press (`AppForm.vue`); the tryout describes it as "of its own fields (saves no record)" (`trial.js`).
- **Parts that fit each job (D-330):** a dialog without a form ends with Done, or Cancel when its body holds a
  button that closes it or leaves the screen (`AppDialog.vue`); a button's or a ⋮ menu item's `confirm` asks in
  Material 3's basic dialog, in `error` when it puts a record away (`AppConfirm.vue`), and the save check refuses a
  `markObsolete` with neither a confirm nor an Undo on its path, and one where nothing can ask (a table's row, a
  list's item, a board's, calendar's or timeline's card, a FAB, chips, an input's Enter or save, a row's switch;
  `screenShape.js` `checkPutsAway`). `emphasis` is `primary` (filled), `secondary` (tonal) or `subtle` (text); a button keeps 40 px
  whatever the look's density and never stretches across its column. A list row's `trailing.switch { checked, label?,
  do, undo }` (a records piece's `"switch": "<yes/no field>"`) is Material 3's switch, saved at once with Undo
  (`trailing/switch/do`, `.../undo` on the server). An input with `value` and `onSave` shows one stored value and runs
  `onSave` on Enter, or on leaving it after the person changed it, with `input.value` typed by its `inputType` (a
  number, or cents in a `money` box), its refusal under it, never over what is being typed (`AppSaveInput.vue`). With a
  `step` (a number or money box's only) it has − and + at its ends, each tap saving the value minus or plus the step
  at once, taps during a save saved as one once it ends. A
  `segmented` part (`label`, `bind`, 2 to 5 `options`) chooses one screen value (`AppSegmented.vue`). A bound input's
  `inputType` `date`, `datetime`, `yesno` or `choice` (with 2 to 20 `options` `{ value, label }`) keeps a screen value
  of its kind with the control a form draws that field with (D-334, `screenInputs.js`, `AppStateInput.vue`): a `date`
  one (`"type": "date"`, `"YYYY-MM-DD"` text or `""`, text to formulas, `screenState.js`), the moment as text, true or
  false, the chosen option's value or `""`; the save check refuses another kind of value, options elsewhere and such a
  box adding or saving, and app_try tells its `kind` and what it `holds`. In a form a
  yes/no field is a checkbox, a required choice of 2 to 4 a radio group, `{ "heading" }` entries title-small
  subheaders, and "* indicates required" starts a form with a required field (`AppForm.vue`). Text takes size `small`,
  a section title is an `h2`, chips are 32 px, cards outlined, progress bars 4 px, a table's number, money and date
  columns right-aligned, a records piece's filter chips show their counts, totals and charts take `empty`, and four
  tabs or fewer fill a phone's width.
- **Lists in their own order (D-334, `shared/pieceOrder.js`, `server/recordMoves.js`, `appRecordOrder.js`):** a list or
  cards records piece's `"order": "<number field>"` (a number people set, never a calculated one or a roll-up; no
  `sort`, `groupBy` or script's rows with it) sorts its query by that field and keeps it on its list or cards part
  (`order`, stored by field id; a free part's query must sort by it). Each row or card is dragged onto another to go
  after it (dragged down) or before it (dragged up), its drag indicator at its end, and its ⋮ menu has Move up and
  Move down for the keyboard and phones (`AppList.vue`, `AppCards.vue`); a list showing only some of its records
  (Show more) isn't moved. A move is `runtime.move` with `to` `{ before: id }` or `{ after: id }`: the server reads the
  list's first page as the screen's values show it and writes the records whose number changed through one
  `updateMany`, each held by the gate as an edit of the field, keeping the numbers the records hold when they tell
  every one apart and numbering them again 10 apart when some are empty or the same (`reorderChanges`); a list holding
  more than that page, or whose read doesn't say how many it holds, is refused (400 `apps_order_too_many`), a move naming a record it doesn't show too (400
  `apps_move_invalid`), and a move to where the record is writes nothing. app_try's outline gives the part's `order`
  and its phone view says how it moves (`tests/server/appsReorder.test.js`, `tests/client/appReorder.vitest.js`).
- **Select many (D-334, `shared/selectMany.js`, `server/pickedRows.js`):** a list of a table's own records (a records
  piece of the list kind, or a list part) takes `select: { actions: [1 to 3 { label, icon?, do, confirm?, undo? }] }`:
  Select over the list starts picking, each row then leads with its checkbox and a tap picks it, and a bar over the list
  (`AppSelectBar.vue`, `useSelectMany.js`) says how many are picked ("3 selected") with Close, Select all and the
  actions. An action runs its steps once on the rows picked (`…/select/actions/N/do` with `rows`, their ids, 1 to 200):
  formulas see `rows`, their records; an update of `"=rows"` works its set out on each as `row` and writes them all with
  the gate's `updateMany`, and a markObsolete of `"=rows"` puts each away (`markObsoleteMany`, the snackbar's Undo,
  D-232). The server reads the ids again as the person, in one read however many: an action's through the list's own
  query, refusing any it doesn't show (404 `apps_select_outside`, nothing changed), its `undo` through the table, and
  more than 200 is refused (400 `apps_select_too_many`). An action that changes records asks first (`confirm`, words or a
  formula of `rows`) or offers Undo; the save check refuses `row` in its steps and a select on another kind, a script's
  rows or a totals query's groups. app_try tells a list's `picks` and presses each on one row; its phone view says
  Select is there.
- **Words without CSS (D-334, `shared/richText.js`):** a text part's `format: "markdown"` is reading text drawn by
  the chat's markdown-it held to a safe subset (`renderAppText`: paragraphs, bold, italic, bullet and numbered lists,
  inline code, code blocks, links only to https, mailto and tel; HTML, pictures, headings, quotes and tables stay
  words), and the save check refuses HTML, a picture, any other link and a Markdown title or icon; `tone: "muted"` is
  on-surface-variant. A `callout` (`tone` neutral, primary, success, warning or danger, in words or a formula, as a
  `notice`'s is; `icon`; `value` or `content`, one of them) is a tinted 12 px box with its icon (`AppCallout.vue`), and a `code` part (`value`, `language`?) a
  monospace block coloured as a reply's code, with Copy (`AppCode.vue`). Tryouts and their phone view tell each, as the
  app's guide does.
- **Timer (D-334, `shared/timer.js`):** a `timer` part counts up from `from` (`"=row.started"`) or down to `to`
  (`"=row.ends"`), one of them, and holds still at `stop` (`"=row.stopped"`) once that has a moment; each is a formula
  giving a moment, as a datetime field reads, or one written out, and `label` names it. `AppTimer.vue` draws its label
  over its time ("1:05", "1:02:03" past an hour) in headline-large tabular figures, `role="timer"`, and ticks once a
  second while the screen shows it and its tab is seen, asking the server nothing; a hidden tab, a stop, a countdown at
  0:00 or a timer with no moment yet sets no ticks. Start and Stop are the app's own buttons setting the moments with
  `now()`. A tryout tells its time at the moment it's tried and whether it is running, stopped, not started or done,
  and its phone view says so.
- **Headings, swipe and Undo, quick add, Settings (D-165):** a table's `groupBy` (a formula of the row) shows its rows
  under a heading per value, in the rows' order, the headings in their first rows' order and rows with no value last
  under "Other" (`appLists.js` `groupRows`); a `groupBy` using `dateBand` has its headings in the bands' order instead
  (Overdue, Today, Tomorrow, This week, Later, No date, then Done: Tomorrow and Done for a heading that names them
  beside the bands), on the screen and in a tryout (`headingOrder`, D-334). Its `swipe: { label, icon?, do, undo? }` runs `do` on a row swiped left past
  80 px by a finger (`AppSwipeRow.vue`, pointer events, `swipeMove`; the row follows the finger and springs back short of
  it; under reduced motion it stays still and letting go still counts), and is also a button on each row, so a mouse or
  keyboard has it (an icon button named by its label, with it as its tooltip, at every width; words only without an
  icon); then a snackbar shows the label with Undo for 5 s, which runs `undo` on the same row. The server runs
  `…/swipe/undo` only under a table's `swipe` (`stepsAt`). An input with `onEnter` is a quick-add box
  (`AppQuickAdd.vue`): Enter sends `typed`, trimmed, at most 500 characters, refused when empty (400
  `apps_input_empty`), which its steps read as `input.value` (checked: only there, and `onEnter` must use it); it
  clears once they ran. Its `suggest: "=data.<list>"` searches that list on the server as the person types
  (`runtime.browse`, as a list's search box) and shows up to six of its records' titles (the table's title field,
  `titleField` in the screen's tables); picking one fills the box. Navigation items with `settings: true` leave the
  everyday navigation for the app's Settings page (`navigationParts`, D-168), and the save check refuses the mark on a screen itself (D-327). A live app with a draft waiting says so, with Open the draft (`AppFrame.vue`, D-327). `listParts.js` checks a swipe and a quick-add box; a view's list may have
  headings but no swipe or quick add, and on a public screen their steps are held to a public screen's.
- **A script's rows (D-166):** a table fed by a source script takes `onRowClick`, `rowActions` and `swipe` too. The
  browser sends the row itself (`row`: its fields, AppNode's `sentRow`) where a record's row sends its id; the server
  keeps plain values only (at most 50, texts cut at 2,000, `runtime.js` `scriptRowValues`) as `row` for the steps, and
  runs only steps that hand them to a script or only show (`runScript`, `go`, `notify`, `celebrate`, open and close a
  dialog, `set`, `if`): `update`, `markObsolete`, `create` and `askBot` are refused at saving (`listParts.js`
  `checkScriptRowSteps`, telling the Builder to hand the row's `id`, or a totals group's `key`, to a script) and by the
  server (400 `apps_script_row_step`, to a person "That row is worked out, not a record of its own, so this button can't
  change it: ask the Builder to fix the button."). A totals query's groups (D-198) are held to the same steps. The script
  then works through the data gate as the person, so a row the browser made up does only what the person could do.
  A step's formulas read a screen's data from a source script as the screen does (`=data.progress.done` of a script
  answering one object): the runtime runs the script queries the screen's steps name, by name, never as a pattern.
- **Live screens (D-144):** an app's running screen, as a view's (D-55), follows the home's change stream
  (`useLiveData`): the queries whose tables changed, roll-up parents included, are read again after a quiet second. An
  edit form read again keeps what the person typed and hasn't saved and shows the rest as it is now (`fieldValues.js`
  `refreshedDraft`). A draft's practice copy sends no change notice (D-71), so a step whose answer lists practice
  `changes` tells the page's other screens (a record open beside its list, D-170) the tables it changed, each once
  (`appRuntime.js` → `useLiveData.js` `heardOnThisPage`), and they read again as for a live change; a step that
  changed nothing tells nothing, and a live save leaves it to the server's notice.
- **A link field's choices (D-144):** a form field `{ field, choices: "=data.<list>" }` names one of the screen's list
  queries over the table the link picks from; `linkChoices` answers that query's records with the page's values and the
  search, through the same access (`check.js` holds it to such a list).
- **Progress and celebrations (D-143):** a `progress` part shows `value` out of `max` (100 unless it says) as a whole
  percentage from 0 to 100 (`shared/formulas.js` `progressPercent`), in views too, and `app_try` reads it as
  `{ progress, percent }`; a `celebrate` step (words or a formula, public screens too) comes back as an effect the frame
  draws over the app's area with confetti for 2.6 s (`AppCelebration.vue`; none under reduced motion).
- **Open, copy, share and tappable values (D-334, `shared/addresses.js`):** an `open` step (an https, http, tel,
  mailto, sms or geo address, or a formula giving one), a `copy` step (words or a formula) and a `share` step
  (`{ text, url? }`, its url only https or http) come back as effects, public screens and script rows too; the runner
  says why in a notify instead of opening or sharing an address of another kind a formula gave, and the frame checks
  it again (`appOpenCopyShare.js`): a web page opens in a new tab, any other address in the device's own app, words go
  on the clipboard ("Copied"), and a share opens the device's share sheet, copying its words and address where there
  is none. A phone, email or web address field's value is a link (`tel:`, `mailto:`, the address itself only when https
  or http), and an address field's a link to it on a map (OpenStreetMap's search, its lines joined), in a `field` part
  and in a list's overline, title and supporting line, its tap never the item's; a colour field's `field` part leads
  with its swatch. app_try's outline gives an address row the link it `opens` and a colour row its `colour`, and its
  phone view says them ("a link opening it on a map", "with its teal swatch").

- A form names a field its own way (`{ field, label }`: plain words, 1 to 60 characters, checked; shown by
  `AppForm.vue`), as an app does a shared table's general field; a `lines` part takes `preset`, given to every new
  line besides its link (D-141). A create form's `{ field, remember: true }` starts at the value the last record was
  added with on that device, and a link with nothing remembered at the only record it can link to, when there's one
  (D-241: a home's one to-do list).
- **The app's chat (D-147):** "Ask <bot>" in the frame's bar (`AppBotChat.vue`; the bot's face, an unread dot when it
  said something unread, such as a job's message) opens the shell's own chat view (`MercbotChatPanel`, `bare`) beside the
  app, 400 px on a wide screen, the whole screen on a phone; never on a public screen or in a draft's preview, which has
  the Builder's. `?chat=1` opens it with the app. A resize never opens or closes it (the drawer's `disable-resize-watcher`):
  it stays as the person left it, over the app once the window is a phone's. The screen's suggested questions are chips
  that fill the message box, shown only while it is empty and only until the person first writes in the chat, in one
  row that slides sideways so the box keeps its place above the conversation (D-204); a quiet line says what goes with the next message ("Sees: Lesson · Doubles · Your code (12 lines)", by label and size).
  Each message sent there carries what's on screen (`appSnapshot.js` `screenSnapshot`: the app and screen, tab, params,
  the record open, every form's fields with what's typed, saved or not, the screen's words (a record's head and focal
  tile included), its lists' first 20 rows and the last thing a button said, only while the person is on the screen the
  button left them on), which the server cleans again (`@local/bots/shared/onScreen` `cleanSnapshot`: 20,000
  characters a field, 60,000 in all, each cut with a note); a form field marked `"private": true` is left out. The chat
  is offered only on a live app with a bot, never a view (`appBotChat.js` `offersChat`). A question card answered there
  asks for the bot's reply to that card (`afterCard`, as the shell's chats do, D-204), and Try again after that reply
  failed asks for it the same way; otherwise the reply asked for is to the latest message. A card is answered once: a
  second press before the first is in sends nothing, and an answer that didn't go through says so under the card in the
  server's words with Retry, which sends the same answer. A draft card's Send or Discard settles it there as the
  shell's chats do (`settleDraft`): the card shows the server's answer, a Send the bot carries out asks for its reply
  after the card, and one that didn't go through is ready to press again, the chat saying why over it. The cards a bot
  shows to get the person's help work there as in the shell's chats, through the shell's own parts: a hand-over card's
  Take over opens the chat's computer in the person's control (`useLiveView.js`, `MercbotLiveView.vue`, over the app's
  page, minimised to a card at the chat's top), its I'm done and Can't do it settle it and hand the computer back, and
  the bot carries on after the card, as Open on the working screen and a file opened on the computer open it too; a
  secure form's answer goes to the server, never the bot (`useCardActions.js` `answerSecureForm`); a connect card's
  Connect opens its explainer and the Add account step (`useConnectApps.js`, `MercbotConnectExplainer.vue`, and Connect
  apps on an app that can't be signed in to from there), tells the card's chat, and a sign-in that takes the tab comes
  back to the app with its chat open (`?chat=1`, `chatAddress`); a request card's Cancel stops the request
  (`cancelRequest`). The server's routes are the chat's own, with the app chat's id, and each card is answered only by
  its person (R4). A step that didn't go through says why over the chat. Closing the chat with the computer still the
  person's hands it back, as closing the computer does. A message the server wouldn't take, or a reply it wouldn't give,
  says why in its words as the shell's chats do (`saidByServer`: over the chat, the message staying Not sent with Try
  again; in the chat's error line), else "Your message didn't send." and "Couldn't get a reply.". Older messages that
  didn't load say so at the chat's top with Retry, keeping what's shown. Closed, or moved to another
  app's chat, while it opens or a message goes, it stops following the chat's news and asking for the reply, and shows
  nothing more; the reply is in its chat when that opens again.

## Proved by

- `tests/client/appDialogDone.vitest.js`, `tests/client/appConfirmDialog.vitest.js`, `tests/client/appRowMenuConfirm.vitest.js`, `tests/client/appButtonStyles.vitest.js`, `tests/client/appRowSwitch.vitest.js`, `tests/client/appInputSaves.vitest.js`, `tests/client/appInputRefused.vitest.js`, `tests/client/appSegmented.vitest.js`, `tests/client/appFormRadios.vitest.js`, `tests/client/appFormYesNo.vitest.js`, `tests/client/appFormHeadings.vitest.js` (D-330's parts)
- `tests/server/appsCheckPutsAway.test.js`, `tests/server/appsCheckDialogButtons.test.js`, `tests/server/appsCheckInputSaves.test.js`, `tests/server/appsCheckSegmented.test.js`, `tests/server/appsCheckRowSwitch.test.js`, `tests/server/appsSaveInput.integration.test.js`, `tests/server/appsGuideParts.test.js` (D-330's checks and the guide)
- `tests/server/appsGuideNewParts.test.js` (D-334's parts and settings in the Builder's guide, `building-apps.md`: each taught where its job is and named in the job table, its worked screen taken by the save check as a Builder's new draft, its worked table or field taken by table_create's or field_add's input and the registry's checks, and each rule a refusal of them states taught in the same words)
- `tests/client/appBotChatDrafts.vitest.js` (a draft card's Discard and Send in an app's chat reach the server; one that didn't go through is ready again and says why)
- `tests/client/appBotChatCards.vitest.js` (in an app's chat a hand-over card's Take over opens the computer in the person's control and its I'm done hands it back and asks the bot to carry on; a secure form's answer reaches the server and the bot carries on; a connect card opens its explainer, tells the card's chat and signs in back to the app's chat; a request card's Cancel stops the request; each refusal says why)
- `tests/client/screenReturns.vitest.js` (a screen returned to starts with its values and reads its data again with them; what no longer fits starts afresh; Back, Forward and Up return)
- `tests/client/appTableSearchLeave.vitest.js` (a table search browses 300 ms after the last key, and nothing once its part has closed)
- `tests/client/appEmbed.vitest.js`
- `tests/client/practiceChanges.vitest.js`
- `tests/client/appLayouts.vitest.js`

- `tests/server/appsLibrary.test.js` (pieces, their checks and expansion, the Builder's refusals)
- `tests/server/appsBodgeRefusals.test.js` (each improvised shape refused for its part, the part's own shape and older stored shapes taken)
- `tests/client/appCards.vitest.js`, `tests/client/appScreenParts.vitest.js`, `tests/client/appRowChips.vitest.js`
- `tests/server/appsMaterialScreens.test.js`
- `tests/server/appsListRows.integration.test.js`
- `tests/client/appMaterial.vitest.js`
- `tests/server/appsRuntime.integration.test.js`
- `tests/server/appsDialogRow.test.js`, `tests/client/appDialogRow.vitest.js` (a dialog opened from a row with that row: its check, its runtime, its tryout, and the dialog showing the row; the string form as before)
- `tests/server/appsPublicFormSteps.test.js` (a public form's button runs only a public form's own steps for a visitor)
- `tests/server/appsFreeForm.integration.test.js`, `tests/client/appFreeForm.vitest.js` (a form of its own fields: its button's script gets the values typed, its onSubmit sends with them, nothing is written, a required field or a value out of its limits is refused, its save check and tryout; drawn from its own entries and kept after a press)
- `tests/client/apps.vitest.js`
- `tests/client/appExit.vitest.js`
- `tests/client/appNavigation.vitest.js` (a `go` back to the trail's last page leaves the open screen, D-211)
- `tests/client/shellSizes.vitest.js` (an app framed in the home's page: the rail from a 600 px home, the bar in a phone's)
- `tests/e2e/study-quiz.spec.ts` (Study: a lesson's quiz finished, Up goes to its unit; its choices wrap)
- `tests/e2e/apps.spec.ts`
- `tests/e2e/app-exit.spec.ts`
- `tests/server/appsLinkChoices.integration.test.js`
- `tests/server/appsLists.integration.test.js`
- `tests/server/appsLines.test.js`
- `tests/server/appsLines.integration.test.js`
- `tests/server/appsBoards.test.js`
- `tests/server/appsBoards.integration.test.js`
- `tests/server/appsForms.integration.test.js`
- `tests/client/appForm.vitest.js`
- `tests/client/appProgress.vitest.js`
- `tests/client/appLive.vitest.js`
- `tests/client/fieldValues.vitest.js`
- `tests/server/appsListParts.test.js`
- `tests/server/appsQuickActions.integration.test.js`
- `tests/client/appLists.vitest.js`
- `tests/client/appBoardCards.vitest.js`
- `tests/client/appSnapshot.vitest.js`
- `tests/client/appBotChat.vitest.js`
- `tests/client/appBotChatReply.vitest.js`
- `tests/client/appBotChatRefusals.vitest.js` (a refused message and a refused reply say why in the server's words)
- `tests/client/appReadRefusals.vitest.js` (a refused read, such as totals over too many records, is said by its part in the server's words)
- `tests/client/appTotalsCapped.vitest.js` (a totals or chart part past 100 groups says only the 100 largest, or a period's newest, are shown)
- `tests/client/appBotChatLife.vitest.js`
- `tests/client/appParts.vitest.js`
- `tests/server/appsPanes.test.js`
