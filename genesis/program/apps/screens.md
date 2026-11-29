# Running app screens

Draws an app's screens from its stored definition and runs only the queries and buttons that
definition contains, so an app can't do anything it wasn't saved to do (D-35).

## Sources

- Main: `packages/apps/src/server/runtime.js`
- `src/components/apps/AppFrame.vue`
- `src/components/apps/appExit.js`
- `src/components/apps/useAppExit.js`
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
- `src/components/apps/AppSettingsMenu.vue`
- `packages/apps/src/shared/listParts.js`
- `packages/apps/src/shared/screenShape.js`
- `src/components/apps/AppList.vue`
- `src/components/apps/appListItems.js`
- `src/components/apps/AppChips.vue`
- `src/components/apps/AppDialog.vue`
- `src/components/apps/appDialogs.js`
- `src/components/apps/AppEmpty.vue`
- `src/components/apps/AppBarHeading.vue`
- `src/components/apps/appNavigation.js`

## Public contract

- `POST …/apps/:slug/query {screen, query, state, params, version}` runs one declared query of
  that screen: a list (filter, sort, pages of 100), one record, or totals. Page values are limited
  to the declared ones and their types. A query touching a removed field fails closed
  (`needsAttention`, no records).
- `POST …/apps/:slug/action {screen, path, row, values, typed, …}` runs the steps stored at `path`
  (`do`, `onRowClick`, a table's `swipe/do` and `swipe/undo`, or an input's `onEnter` with `typed`, D-165; a list's
  `onOpen`, `leading/checkbox/do` and `/undo`, `trailing/button/do` and `trailing/menu/<n>/do`, and chips' `do`, D-167,
  each on the row: a table's row only by its id, read again, a script's row as D-166 says): neighbouring create/update/markObsolete steps in one transaction through
  the data gate, a form writing only the fields it shows; go/notify/dialog steps come back as
  effects. `version: "draft"` works on the draft's practice copy (D-71, practice.md): writes land there, the
  result's `practice` lists them (`changes`) with what was only reported (`wouldSend`, `simulated`), and nothing is
  audited or sent. An app without a draft still only reports what a button would do (`dryRun`).
- Screens that make sense (D-167, `screenShape.js`, `listParts.js`): Material 3's `list` (one to three lines, a
  leading icon, avatar or checkbox, trailing text, button or menu, `onOpen` with a chevron when it goes to a screen,
  headings, swipe, `empty`), filter `chips` and one `fab` a screen. Below the top level (the first screen and the
  navigation's) the frame's one bar leads with the shell's Up (the app doesn't claim the page's close there,
  `useAppExit` `closes`) and shows the screen's `title` (`AppBarHeading.vue`); Up follows JSKIT's trail of the app's
  screens (a `go` pushes, `appNavigation.js` `MOVES`), else the route's parent, the app's first screen
  (`[slug]/[[...path]].vue`: `parent: "/apps/:slug"`). `parent` in a definition is the Builder's model and the save
  check's; the runtime doesn't read it. Tabs hide below the top level. A dialog holding a form
  fills a phone's screen (`AppDialog.vue`) with Close, its title and the form's main button. The save check refuses a
  hand-made back button, two forms outside dialogs, and a form beside a list whose rows are changed in place; a
  `lines` part's add form sits in its own dialog behind Add line.
- Parts include `chart` (bar, line or pie of a totals query, Chart.js loaded only with a chart)
  and create forms (`form.table`). Steps include `askBot` (see automation.md). Totals grouped by a
  link are named by the linked record's title, the groups' records read in one query.
- The frame at `/w/<home>/apps/<app>/<screen>/<id>` shows the app's own navigation (rail, tabs,
  bottom bar on phones), the catalog's parts with skeleton loading, values by field type, a draft
  banner ("Practice data: …") with Reset and Publish, Ask Builder, Point and ask, and the details panel. Parts that point at a
  removed field are skipped and the panel says so. A screen's reads still on their way stop, with those of the views
  on it (`appRuntime.js` `stop()` and `signal`, an aborted fetch), when another screen opens and before Reset or
  Publish, which clear the practice copy they read. Each new screen runtime starts the screen's parts again (after
  Reset, a view copy reads the new practice copy), and Publish that fails reads the draft again.
- **A screen value's change (D-167, amended):** `appRuntime.js` `followState` reads again only the queries that read
  the value that changed (`state.<name>` in their definition): a list after a short pause, quietly, keeping what it
  shows until the answer, so chips and the other lists never flash into skeletons; one record (a dialog's, picked by a
  tap's `set`) at once, loading until it's in. A list query matches records by their own id with `==`, `!=` or `in`
  (`"=id in state.chosen.split(\",\")"`), as scripts' do (`where.js` `idsOnlyMatched`, checked at saving, mapped by
  `runtime.js`). A list's heading of an empty field is Other, as a table's (`AppList.vue`), and a leading checkbox's box
  lines up with the item's edge, the words 16 px after it.
- Moving between screens (D-161): all of an app's screens share one route record (`[slug]/[[...path]].vue`, its parent
  the app's first screen, D-167), so the frame stays mounted between them. The screen on show stays until the next screen's first
  answers are all in (`AppFrame.vue` `openScreen`, a newer move winning), then the next one shows whole; a thin
  progress line shows once a move takes 300 ms. A button whose `go` leaves the screen reads nothing again; any other
  reads its screen again quietly (`appRuntime.js` `run`), so no part flashes into a skeleton.
- Leaving (D-106, D-123, D-158, D-167): the app's navigation and live to draft replace the open history entry; a
  button's `go` pushes one, so the shell's Up and the browser's Back return along the app's screens. The shell's
  button first in the frame's bar (Mercbot's, outside the app's area) is, on the app's top level, the app's close (the
  page close `useAppExit.js` claims, given the app's address): an X named for where it goes (Back to App Center, Back to <room or bot>, Back to Home files, Back
  to Mercbot). One click, or Ctrl+[, goes back one level through JSKIT's `finish()` to the nearest trail step outside
  the app (`openerOf`), with its query: App Center when it was opened there, else the room or chat, else the home's
  chat. On a phone the app's bottom bar (56 px, fixed) is cleared by the screen's own bottom padding
  (`app-frame__main--above-bar`, with the safe area), so a screen's end is never under it. The name as text in the bar, and
  skipping Apps' entry too, wait for JSKIT's `leave()` (D-106, Later).
- Ask Builder opens the app's chat with the Builder with a first line naming the app, screen and part
  (`askInChat.js`, `POST /api/w/:slug/apps/:slug/chat`, `apps.appChat`): one per app, made the first time anyone asks
  (two asks at once make one), Public (D15), named after the app, with the Builder and the person who asked; anyone in
  the home opens it after that. A home without a Builder is refused (409 `apps_builder_missing`), a view has none (409
  `apps_view_refused`), and an app of another home is 404. When an owner or admin chooses another Builder
  (`apps.setBuilder`, O26), the new one joins every app's chat, archived ones too (`records.chats.changeAppBuilder`),
  where the old one stays a member until someone removes it; each chat gets the line "<New> is the Builder now.", and
  their people hear of it. An app without a chat yet gets none.
- Named formulas (D-78): the definition's `formulas` (`{ name: { params, formula } }`, at most 30,
  8 parameters each) are added to the app's script functions (`withNamedFormulas`) wherever its
  formulas run: screens on the server and in the browser, a draft tried with `app_try`, public
  screens (sent with the page). A named formula sees only its parameters, the built-ins, the
  script functions and the other named formulas; the save check refuses unknown names and wrong
  numbers of values by name, a formula that calls itself through others (naming the chain), and
  any call in a filter. At run time, one use sets off at most 1,000 named formulas (`MAX_CALLS`). The details panel's Logic tab lists them.
- A form shows a calculated field read-only, worked out from what is typed (`calculate`), and never
  sends it; on the server a form writes only the stored fields it shows, and `form.<field>` of a
  calculated field follows the form's values. The save check refuses calculated fields in a
  query's `where`, `sort` and `groupBy`, and in `create.values`, `preset` and `update.set`; a
  visitor reads one only with the fields it is worked out from, and never writes it.
- Queries also take `limit` (a list's 1 to 100 rows) and `grandTotal` (a totals query's one figure across
  every group, shown as a Total line by totals and chart parts), and a grouped query `every: { date, amount? }` (D-164):
  how often each group runs out, as its `totals` `[{ key, count, last, perDay, usualDays, lastsDays, dueOn, label? }]`,
  with `capped: true` past 100 groups (data.md's `every`). The save check refuses it without `groupBy`, with `by`,
  `sum` or `avg`, with a `date` that isn't a stored date field or an `amount` that isn't a stored number or money field
  (`rhythm.js` `everyProblem`). The `view` part shows one of the home's
  views (views.md).

- **Link pickers (D-140):** `POST …/apps/:slug/link-choices` (`runtime.linkChoices`) answers a form's link field's
  records through the gate, the first 100 or those whose title has the search (404 `apps_link_field_not_found` for a
  field the form doesn't show or isn't a link); a visitor's reach only what visitor access lists. A public create preset
  may be exactly one of the screen's own params (`pageParamOf`).
- **Lists (D-140):** a list query takes the person's `page`, `sort` (a stored field, "-" for descending; an unknown one
  keeps the screen's) and `search` (stored text fields, ANDed with the query's where); a table part sorts by a column
  showing one stored field, pages past its rows ("101–200 of 250") and shows a search box when it sets `search`.
- **Line items (D-140, `shared/lines.js` `expandLines`):** a `lines` part stands for a list query of the shown record's
  child records, a table with Edit and Remove, an add form presetting the link and an edit dialog; the server and the
  browser run the screen expanded, so paths agree; `checkLines` validates it (never on a public screen).
- **Boards, calendars and timelines (D-140, `shared/boards.js`):** over a list query of a table's records; moving a
  card (`runtime.move`, `POST …/apps/:slug/move`) changes its record through the gate as an edit, a board's to a
  column's choice, a calendar's or a timeline's by whole days; `move: false` keeps cards still; a view only shows them.
- **Buttons (D-140):** `if { when, then, else }`, `set` (a declared screen value from a formula, applied by the browser,
  visitors too), `confirm` (the browser asks first) and "=row" as a row action's record. A create form's file and
  picture fields go onto the record once its button made it (`created`; a visitor's only for that record, 3 files of
  10 MB), and a picture field takes a photo on a phone. A plain reference to a picture field shows the picture, small,
  to members (`showsPictures`); a visitor sees its name.
- A create form's `onSubmit` sends (D-137) are sending.md's.
- **Headings, swipe and Undo, quick add, Settings (D-165):** a table's `groupBy` (a formula of the row) shows its rows
  under a heading per value, in the rows' order, the headings in their first rows' order and rows with no value last
  under "Other" (`appLists.js` `groupRows`). Its `swipe: { label, icon?, do, undo? }` runs `do` on a row swiped left past
  80 px by a finger (`AppSwipeRow.vue`, pointer events, `swipeMove`; the row follows the finger and springs back short of
  it; under reduced motion it stays still and letting go still counts), and is also a button on each row, so a mouse or
  keyboard has it (on a phone just its icon, named by its label); then a snackbar shows the label with Undo for 5 s, which runs `undo` on the same row. The server runs
  `…/swipe/undo` only under a table's `swipe` (`stepsAt`). An input with `onEnter` is a quick-add box
  (`AppQuickAdd.vue`): Enter sends `typed`, trimmed, at most 500 characters, refused when empty (400
  `apps_input_empty`), which its steps read as `input.value` (checked: only there, and `onEnter` must use it); it
  clears once they ran. Its `suggest: "=data.<list>"` searches that list on the server as the person types
  (`runtime.browse`, as a list's search box) and shows up to six of its records' titles (the table's title field,
  `titleField` in the screen's tables); picking one fills the box. Navigation items with `settings: true` leave the
  rail, tabs and bottom bar for a gear (aria-label "Settings") in the frame's bar with a menu of them
  (`navigationParts`, `AppSettingsMenu.vue`). `listParts.js` checks a swipe and a quick-add box; a view's list may have
  headings but no swipe or quick add, and on a public screen their steps are held to a public screen's.
- **A script's rows (D-166):** a table fed by a source script takes `onRowClick`, `rowActions` and `swipe` too. The
  browser sends the row itself (`row`: its fields, AppNode's `sentRow`) where a record's row sends its id; the server
  keeps plain values only (at most 50, texts cut at 2,000, `runtime.js` `scriptRowValues`) as `row` for the steps, and
  runs only steps that hand them to a script or only show (`runScript`, `go`, `notify`, `celebrate`, open and close a
  dialog, `set`, `if`): `update`, `markObsolete`, `create` and `askBot` are refused at saving (`listParts.js`
  `checkScriptRowSteps`) and by the server (400 `apps_script_row_step`). The script then works through the data gate
  as the person, so a row the browser made up does only what the person could do.
- **Live screens (D-144):** an app's running screen, as a view's (D-55), follows the home's change stream
  (`useLiveData`): the queries whose tables changed, roll-up parents included, are read again after a quiet second. An
  edit form read again keeps what the person typed and hasn't saved and shows the rest as it is now (`fieldValues.js`
  `refreshedDraft`).
- **A link field's choices (D-144):** a form field `{ field, choices: "=data.<list>" }` names one of the screen's list
  queries over the table the link picks from; `linkChoices` answers that query's records with the page's values and the
  search, through the same access (`check.js` holds it to such a list).
- **Progress and celebrations (D-143):** a `progress` part shows `value` out of `max` (100 unless it says) as a whole
  percentage from 0 to 100 (`shared/formulas.js` `progressPercent`), in views too, and `app_try` reads it as
  `{ progress, percent }`; a `celebrate` step (words or a formula, public screens too) comes back as an effect the frame
  draws over the app's area with confetti for 2.6 s (`AppCelebration.vue`; none under reduced motion).

- A form names a field its own way (`{ field, label }`: plain words, 1 to 60 characters, checked; shown by
  `AppForm.vue`), as an app does a shared table's general field; a `lines` part takes `preset`, given to every new
  line besides its link (D-141).
- **The app's chat (D-147):** "Ask <bot>" in the frame's bar (`AppBotChat.vue`; the bot's face, an unread dot when it
  said something unread, such as a job's message) opens the shell's own chat view (`MercbotChatPanel`, `bare`) beside the
  app, 400 px on a wide screen, the whole screen on a phone; never on a public screen or in a draft's preview, which has
  the Builder's. `?chat=1` opens it with the app. The screen's suggestions are chips filling the empty message box, and a
  quiet line says what goes with the next message ("Sees: Lesson · Doubles · Your code (12 lines)", by label and size).
  Each message sent there carries what's on screen (`appSnapshot.js` `screenSnapshot`: the app and screen, tab, params,
  the record open, every form's fields with what's typed, saved or not, the screen's words, its lists' first 20 rows and
  the last thing a button said), which the server cleans again (`@local/bots/shared/onScreen` `cleanSnapshot`: 20,000
  characters a field, 60,000 in all, each cut with a note); a form field marked `"private": true` is left out.

## Proved by

- `tests/server/appsMaterialScreens.test.js`
- `tests/server/appsListRows.integration.test.js`
- `tests/client/appMaterial.vitest.js`
- `tests/server/appsRuntime.integration.test.js`
- `tests/client/apps.vitest.js`
- `tests/client/appExit.vitest.js`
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
- `tests/client/appSnapshot.vitest.js`
- `tests/client/appBotChat.vitest.js`
