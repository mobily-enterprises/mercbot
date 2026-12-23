# Apps and versions

A home's mini-apps as stored definitions: drafts checked before saving, versions a person
publishes and can restore, and fields removed from every app in one save (D-35).

## Sources

- Main: `packages/apps/src/server/apps.js`
- `packages/apps/src/shared/check.js`
- `packages/apps/src/shared/definitions.js`
- `packages/apps/src/shared/removal.js`
- `packages/apps/src/server/AppsFeature.js`
- `packages/apps/src/server/appsRuntime.js`
- `packages/apps/src/server/registerRoutes.js`
- `packages/apps/src/server/types.js`
- `packages/apps/src/server/appsRepository.js`
- `packages/apps/src/server/appIcon.js`
- `packages/apps/src/shared/appIcons.js`
- `migrations/20261206120000_apps_picture.cjs`
- `src/components/apps/AppTile.vue`
- `src/components/apps/AppIconPicker.vue`
- `src/components/apps/appIconChoices.js`
- `migrations/20261114090000_apps_made_by_user.cjs`
- `src/components/apps/AppsHome.vue`
- `src/components/apps/appsIntro.js`
- `src/components/apps/AppDetailsPanel.vue`
- `src/components/apps/appDataPlace.js`
- `src/components/apps/FieldRemoval.vue`
- `src/components/apps/MercbotAppsEntry.vue`
- `src/components/mercbot/MercbotSettingsMainBot.vue`
- `packages/apps/src/server/appRemoval.js`
- `src/components/apps/appRemoval.js`
- `packages/apps/src/server/appBots.js`
- `packages/apps/src/shared/appGuide.js`
- `packages/apps/src/shared/botBrief.js`
- `packages/apps/src/server/appBuilder.js`
- `packages/apps/src/server/tableResources.js`
- `packages/apps/src/server/appsNews.js`
- `migrations/20270122130000_home_app_pins.cjs`
- `src/components/apps/AppRenameDialog.vue`
- `src/components/apps/MercbotAppDraftCard.vue`
- `packages/apps/src/server/validate.js`

## Public contract

- An app has a slug, name, icon, colour, a live version and at most one draft. Definitions are
  stored by ids and handed out by names, so a renamed field shows its new name in every version.
- `saveDraft` runs the save check (catalog parts and settings, screens and navigation, typed CEL
  formulas, filters that can become SQL, limits) and returns errors with their place and a
  suggestion, or stores the draft; a null or wrongly shaped navigation item, screen, step, form field or chip is such an
  error at its place, never a crash. Each mistake is said once, where the Builder wrote it: a filter on a calculated
  text field in one message saying why (not also the compiler's), a record piece's own action at that action
  (`placeOf`, `screenShape.js` `checkScreenPlaces`), and an object a definition made in code uses in two places checked
  in each as it is (`definitions.js` `ownCopy`). `publish` and `restore` are people's actions: the draft (or an
  old version) becomes the next numbered live version, and publishing clears the draft's practice
  copy in the same transaction (practice.md). Both hold the version made live to the save's own checks first (D-283,
  2026-12-08: `findingsOf`, the one copy of the rules a save, a publish and a restore run, waiving D-211's parents as a
  save that moves no screen does, and passing an app of scripts alone, with no screens): a failing one is refused, 409 `apps_check_failed` with the findings in the save's
  words (`params.errors`), and the live version stays. A publish, a practice copy, an `app_try` or an app's tests with
  no draft (published or replaced meanwhile) is refused 409 `apps_draft_missing` ("There is no draft to publish.", "…to
  practise with.", "This app has no draft to try: save one with app_save_draft first.", and "to test" for its tests),
  by which code, never the
  words, the draft card knows its draft is gone (`MercbotAppDraftCard.vue`, 2026-12-11). Creation and publishing are
  audited.
- An app's own tests (D-175; `packages/apps/src/shared/appTests.js` and `server/appTests.js`) are `tests` in its definition,
  stored, forked and published with it: `[{ name, steps, expect?, given? }]`, at most 20 tests of at most 10 steps, each step
  `app_try`'s own inputs with a row named by what it shows, `expect` holding `saved`, `shows`, `hides`, `notify` and `screen`.
  The save check refuses what's malformed, duplicate names and a screen or button that doesn't exist, in words, and the
  definition's names go by ids as the rest do (`expect.saved`, `given`). They run on every `app_save_draft` (its answer
  carries `tests`), and `publishDraft`, the one path of the draft card's and the preview's Publish, is refused while one
  fails (409 `apps_tests_failing`, naming it). A template update runs the new version's tests in its own transaction, and
  a failure hands the app to the Builder as an update that doesn't fit does (templates.md, practice.md).
- BotApp Center (`AppsHome.vue`, the sidebar's BotApp Center row, D-158, D-207) has its name as the page's visible
  title (its one `h1`, above the tabs, D-323) and no New app button: apps are made by talking to
  the Builder. The search palette finds it, and its Create an app, by "apps" (`paletteEntries.js`). Its first tile, "Create an app" (`appsIntro.js` `showsCreateTile`), opens a dialog saying so, with
  examples, and Talk to <Builder> opens the person's chat with the Builder for making apps: their Making apps chat with
  it when it's the home's main bot too (D-313: `builder.main`, which App Center's list and `GET …/apps/builder` answer
  through `apps.builderShown`; `chatsApi.makingApps`, `POST …/bots/:botId/making-apps`, made on first use), else their
  direct chat with it. Once the dialog is read on the device (`shellPreferences.appsIntroSeen`) the tile goes, unless
  the home has no apps, where it is the way in; then a compact Create an app button above the tiles (`showsCreateEntry`,
  D-235), and the palette's Create an app, open the same chat straight away (`appsIntro.js` `startApp`). Each opens it with "I'd like an app for " in its box (`askInChat`
  with `keep`: a message already begun there stays, `startDraft`; `makingApps` for the Making apps chat). When the apps or the tables can't be read, App Center says so ("The
  apps couldn't load.", "The tables couldn't load.") with Try again, never an empty home; an action there that fails
  reads the server's refusal or App Center's own sentence (`errorText`, screens.md).
- One Builder bot per home (`app_settings.builder_bot_id`), else its main bot, the home's first (`apps.builder`, D-122).
- The home's pins (D-35, amended 2026-12-07): one ordered list a home, the same for everyone in it (`home_app_pins`,
  `homeAppPinResource`; `app_pins`, each person's before, kept and no longer read), up to 8 live apps (the live ones of
  the first 8 ids asked, cut before they're read, `MOST_PINS`), pins of removed apps kept after them (D-149); a pin
  past the 8th, from an app's details or a BotApp Center tile, says "<name> isn't pinned: the sidebar holds 8 pinned
  apps, so unpin one first." (`pinLimit.js`). `PUT …/apps/pins` is
  for those who may install apps (`canManage`); a member's is refused (403 `apps_pins_forbidden`). `GET …/apps` answers the pins and `canManage` to everyone.
- The home's news that its apps changed (`appsNews.js` `tellAppsChanged`, in each change's transaction): a notice on
  `home-apps` keyed by the home, `{ type: "apps", slug, liveVersionId }` (nulls for the pins), sent by createApp,
  publish, every new live version (addVersion, addVersions: restore, a template's update, a field taken out), rename, a
  new picture, remove and bring back, a view retired or brought back, and setPins. The bots' `bot-events` stream
  passes it to every page in the home as an `apps` event (D-15). A home nobody has opened has no main bot until its Builder is first read (D-169), which
  makes it: the Team list reads the Builder before the bots, so a home's first Team list has it, as the Builder.
  The home's owners and admins choose it in Settings → Main bot and Builder (`MercbotSettingsMainBot.vue`, D-119),
  which loads in its shape and says a failed read of the home's bots with Try again, never "None";
  a bot's card shows a Builder chip, and its watches are among its Recurring tasks, one Mercbot paused saying why under
  its name until it's resumed (automation.md).
- Every bot knows what apps and their tables are and that only the Builder makes them (D-122): its instructions say,
  after its template and additions, that a request for a database, a table, an app or a tracker that should stay up to
  date goes to the Builder and is never made a spreadsheet or document instead, unless the person directly asks for
  one. Its state note names the Builder (or says none is set, pointing to Settings → Main bot and Builder). A bot that
  isn't the Builder offers a `start_room` card for a private room with the person, itself and the Builder, with a brief
  from the conversation (bot-tools.md); other bots still read and write existing tables' records.
- `mercbot.apps`' `activity.record(entry, options)` adds another feature's entry (`{ actor, via, action,
  changes }`) to the call's home's Activity trail: an unlinked copy (integrations, D-31) and an account removed with
  the person who connected it (integrations, `changes.departedAccount`, D-111) are `via.kind` `settings`, shown as
  "Settings" (`AppsActivity.vue`).
- `mercbot.apps`' `acrossHomes` reads every home the options reach (a system context's; a request's reads its own):
  `madeBy(userId, limit, options)`, the apps a person made (a view, or an app the Builder made for them), newest first, retired ones left out, each with its home
  and `publicAt`; `publicCounts(workspaceIds, options)`, how many public apps each home has, in one statement.
- `fieldImpact` lists every app version that uses a field, removed apps' and retired views' too (they come back as
  they were, D-149, so never with a field removed meanwhile), and which list filters would widen, with each screen's name
  (`screenNames`), which FieldRemoval.vue says in plain words (`fieldUseLine`, `widenedLines` in `appRemoval.js`);
  `removeField` marks the field obsolete (data kept), gives each affected app a new version
  without it (drafts rewritten), audits it once, then retires the field in AnyAPI. Without it means everywhere
  (2026-12-11): steps lose it wherever they sit (a list's tick, button, menu and open, a card's click, a record page's
  actions; a create's values and preset and an update's set lose only that field, the step kept), a record page's Edit and a form's fields drop it, a form's send using it goes (`send`), a list whose tick
  reads it loses only the tick (`tick`, D-35 amended 2026-12-12), and any part whose other settings still read it goes,
  each named.
- Routes under `/api/w/:workspaceSlug/apps` (list with pins and Builder, `pins`, `builder`,
  `:slug`, `:slug/publish`, `:slug/versions`, `:slug/restore`, `:slug/name`) and
  `app-data/fields/:id/impact|remove`. Versions come 50 at a time, newest first, without their
  definitions: `{ versions, more }`, and `before=<version id>` asks for the next page ("Older versions"; one that isn't an id is refused 400
  `apps_page_before_invalid`). A version restored is the app's own: another app's id is no version of it (404
  `apps_version_not_found`). The details
  panel shows the versions' shape until the first page is in, and says a read that failed (details, older versions) in
  the server's words or its own, with Try again.
- Renaming (D-180, `appIcon.js` `rename`, with the tile's picture and colour): owners and admins (403 `apps_rename_forbidden` first) give an app a name, trimmed,
  1 to 80 characters (400 `apps_app_name_missing`, `apps_app_name_long`; a view is refused, 409), from its tile's menu
  or its details (`AppRenameDialog.vue`); its slug, the address its details show, stays; each rename is in the activity
  trail (`renamedApp`). A name the server refuses keeps the dialog open with the name as typed and the reason under the
  field until the name changes.
- Publishing and taking a template's update run the app's saved tests first, up to a minute of the server's work
  (D-175), so one client does each at most 10 times a minute (`rateLimit`; the next is JSKIT's 429
  `kernel.http.rateLimited`, `tests/server/appsPublishLimits.integration.test.js`).
- `kind` is `app`, or `view` for the read-only ones any bot saves at once (views.md); `saveDraft`, `publish`
  and `setPublic` refuse a view. `saveDraft` turns a view part's `copy` into the app's own screen.

- An app's or a view's picture (D-141): `apps.icon`, one of `APP_ICON_NAMES` (229 Material Symbols pictures, the 15
  older names among them, each one a screen's part may show too, D-307; `createApp` draws an unknown one as `apps`), and `apps.color`, set by anyone in the home
  (`appIcon.js` `set`, `PUT …/apps/:slug/icon`: 400 `apps_icon_unknown`, `apps_color_invalid`, `apps_icon_nothing`;
  audited as `changes.icon`); or `apps.picture`, a bot's picture kept with the home's Database files
  (`putPicture`: a PNG, JPEG, GIF or WebP by its bytes, else 400 `apps_icon_not_picture`, and a colour given with it
  in the same change; the one it replaces removed, and the new file removed when the tile can't be saved), set by the Builder's `app_set_icon` and taken away when a set
  picture is chosen. `AppTile.vue` draws every tile; a public app's visitors see its set picture, since a bot's
  picture is the home's file. `AppIconPicker.vue` (16 `APP_COLOURS`, pictures by group with search, Ask the Builder
  to draw one) opens from the app's details and each tile's menu; on a tile with a bot's picture no set picture is
  chosen, so changing only the colour keeps it (`appIconChoices.js` `startingLook`, `lookToSave`).
- Where an app keeps its data (D-141): its details' Data tab lists the tables it uses (`GET app-data/tables?app=`, each
  with `usedBy`, every app that uses it, and its count of live records, every table's counted in one statement) with
  their stored names, and says in words (`appDataPlace.js` `dataPlace`)
  whether the app has its own data, a fresh copy's ("its tables end in “copy 2”"), or shares it, and with which apps
  (`otherApps`, by address when two share a name).

- **Every app has a bot to talk to (D-147):** its own (`apps.bot_id`, D-144) while it's in the home and not archived,
  else the home's main bot (`appBots.js` `appBotOf`). Each version keeps its **app guide** (`app_versions.guide`,
  `shared/appGuide.js`: plain labelled text from the app itself, no AI, no clock, sorted keys, at most 48,000
  characters), written as a draft is saved and again as it's published; a version without one gets it the first time its
  bot needs it. The definition's `brief` (at most 1,000 characters) and `suggestions` (`{ "<screen>": [...] }`, at most
  4 a screen of 80 characters) are checked on save (`shared/botBrief.js`); an app without a brief gets one from its name
  and template's description. `appBots.forTurn` answers the bot's turn the app's name, live guide and brief, which go in
  the chat's first message, after the bot's instructions and tools, cached with them (bots/turns, D-147, D-270); `POST …/apps/:slug/bot-chat` makes the person's chat with it (bots/chats.md)
  and the app's own bot introduces itself as it joins (D-148); `GET …/apps/:slug` answers `bot` and `botChat`
  (`{ chatId, unread }`).
- **Removing an app (D-149, `appRemoval.js`):** owners and admins only (403 `apps_remove_forbidden`), `POST
  …/apps/:slug/remove`; `apps.retired_at` set, its queued AI work failed ("Its app was removed before this ran."), its
  chats archived at that moment (`records.chats.putAwayAppChats`), audited (`removedApp`). Every read of the apps leaves
  it out (`retired: false`), and so do the scripts' claims and rules (`appLive`, scripts.md) and `findPublic`. The
  Removed list (`GET …/apps/retired`: `{ views, apps, canManage }`) and `POST …/apps/retired/:slug/bring-back` bring it
  back: its name, or the next free one (`views.js` `freeName`), its jobs from then on (`scripts.js` `jobsRestarter`),
  the chats its removal archived (`bringBackAppChats`), audited (`broughtBackApp`). The home's pins of a removed app are
  kept (`setPins`) and listed again once it's back. `GET …/apps/:slug` answers `canManage`, which shows Remove app at the
  end of its details; a tile's menu has it too, both after a confirmation (`appRemoval.js` `removeQuestion`).

## Proved by

- `tests/server/appsRename.integration.test.js`
- `tests/server/appsCheckOnce.test.js`
- `tests/client/appRenameDialog.vitest.js`
- `tests/server/appsPublishLimits.integration.test.js`
- `tests/server/appsRules.test.js`
- `tests/server/appsCheck.test.js`
- `tests/server/appsVersions.integration.test.js`
- `tests/server/appsForeignIds.integration.test.js`
- `tests/server/appsRemoval.test.js`
- `tests/server/appsRemoval.integration.test.js`
- `tests/server/appsIcons.integration.test.js`
- `tests/client/appIconChoices.vitest.js`
- `tests/server/appsRemovedApps.integration.test.js`
- `tests/server/homeAppPins.integration.test.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/eventStreams.test.js`
- `tests/server/appsMemberRoutes.test.js`
- `tests/client/appRemoval.vitest.js`
- `tests/server/appGuide.test.js`
- `tests/server/appsBotGuide.integration.test.js`
