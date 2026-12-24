# Bot templates

Ready-made bots for one job each, in Mercbot's templates, a public page curated by the Mercbot team (the gallery in
the code, `GALLERY`; D-323 names it for people), and the
templates a link opens, when a copy built on Mercbot keeps them (D-43).

## Sources

- `bot-templates/planner.json`
- `bot-templates/accessibility-checker.json`
- `bot-templates/appointment-bookings.json`
- `bot-templates/blog-article-desk.json`
- `bot-templates/brand-mention-digest.json`
- `bot-templates/brand-voice-editor.json`
- `bot-templates/bug-triage-helper.json`
- `bot-templates/coach.json`
- `bot-templates/competitor-watch.json`
- `bot-templates/customer-follow-up.json`
- `bot-templates/deal-follow-ups.json`
- `bot-templates/design-critique.json`
- `bot-templates/expense-receipt-tidy.json`
- `bot-templates/failed-build-investigator.json`
- `bot-templates/family-chores-rota.json`
- `bot-templates/habit-tracker.json`
- `bot-templates/home-maintenance-log.json`
- `bot-templates/household-bills-tracker.json`
- `bot-templates/job-description-writer.json`
- `bot-templates/job-search-helper.json`
- `bot-templates/kids-activities-planner.json`
- `bot-templates/language-practice-partner.json`
- `bot-templates/learner.json`
- `bot-templates/meeting-recap-writer.json`
- `bot-templates/money-check-in.json`
- `bot-templates/new-starter-onboarding.json`
- `bot-templates/newsletter-writer.json`
- `bot-templates/on-call-handover.json`
- `bot-templates/plant-care.json`
- `bot-templates/presentation-polisher.json`
- `bot-templates/proposal-writer.json`
- `bot-templates/prospect-research.json`
- `bot-templates/pull-request-digest.json`
- `bot-templates/quote-writer.json`
- `bot-templates/receipts-and-invoices.json`
- `bot-templates/recruiting-coordinator.json`
- `bot-templates/release-notes-writer.json`
- `bot-templates/renewal-watch.json`
- `bot-templates/review-replies.json`
- `bot-templates/sales-call-prep.json`
- `bot-templates/school-admin-helper.json`
- `bot-templates/shop-stock-keeper.json`
- `bot-templates/social-post-calendar.json`
- `bot-templates/stock-reorder-planner.json`
- `bot-templates/supplier-contract-tracker.json`
- `bot-templates/team-check-in.json`
- `bot-templates/time-off-tracker.json`
- `bot-templates/ux-copy-writer.json`
- `bot-templates/website-enquiries.json`
- `bot-templates/weekly-kpi-report.json`
- `bot-templates/weekly-meal-planner.json`

- Main: `packages/bots/src/server/templates.js`
- `packages/bots/src/server/botsService.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/botTemplates.js`
- `packages/bots/src/server/sharedTemplates.js`
- `packages/bots/src/server/botTemplate.js`
- `packages/bots/src/server/records/homeTemplateRepository.js`
- `packages/bots/src/server/templateDrafts.js`
- `packages/bots/src/shared/templateBody.js`
- `migrations/20261120120000_bot_templates_and_additions.cjs`
- `packages/bots/src/server/templateResults.js`
- `bot-templates/checks/results.json`
- `scripts/check-templates.mjs`
- `packages/bots/src/server/botAgent.js`
- `packages/bots/src/server/botTools.js`
- `packages/bots/src/server/skillTools.js`
- `packages/bots/src/server/routineTools.js`
- `migrations/20261113120000_baseline.cjs`
- `src/components/templates/TemplateGallery.vue`
- `src/components/templates/TemplateBrowser.vue`
- `src/components/templates/galleryView.js`
- `src/components/mercbot/MercbotTemplateTag.vue`
- `src/components/mercbot/MercbotChangeTemplateDialog.vue`
- `src/components/templates/TemplatePage.vue`
- `src/components/templates/TemplateShare.vue`
- `src/components/templates/TemplateContents.vue`
- `src/components/templates/TemplateAvatar.vue`
- `src/components/templates/TemplateTested.vue`
- `src/components/templates/templatesApi.js`
- `src/components/mercbot/MercbotTemplateDraft.vue`
- `src/components/mercbot/templateDraft.js`
- `src/components/mercbot/MercbotNewBotDialog.vue`
- `src/components/mercbot/MercbotSettingsTemplates.vue`
- `src/pages/templates/index.vue`
- `src/pages/templates/[slug]/index.vue`
- `src/pages/t/[slug].vue`
- `tools/standInModel.mjs`
- `bot-templates/teams.json`
- `packages/bots/src/server/teams.js`
- `packages/bots/src/server/botTeams.js`
- `packages/bots/src/server/botList.js`
- `packages/bots/src/server/records/newBotRepository.js`
- `src/components/mercbot/MercbotTeamScreen.vue`
- `src/components/mercbot/teamChoice.js`
- `src/components/mercbot/useNewBot.js`
- `src/components/mercbot/MercbotHomeSwitcher.vue`
- `src/components/mercbot/MercbotNewHomeDialog.vue`
- `packages/bots/src/server/botPlans.js`
- `src/components/mercbot/MercbotDescribeBox.vue`
- `src/components/mercbot/MercbotPlanReview.vue`
- `src/components/mercbot/useBotPlan.js`
- `bot-templates/social-poster.json`

## Public contract

- **Planner and templates another took over (D-212):** Planner is the gallery's one bot that changes calendars. A
  template with `replacedBy` (a gallery template's slug) is left out of `GALLERY` and teams and kept in `LIBRARY`, so
  its bots keep working; Kitbag's is Planner. Every other template that reads calendars hands event changes to Planner
  with message_bot, Kitbag too, as its bots still run where homes have them (2026-12-16). Planner changes a Calendar
  app event as a record (data_create, data_update, data_mark_obsolete; a linked one in its calendar first, D-253),
  with tools it has in a hand-off and its own chat, never only through the
  app's own tools, which app_call reaches only in its chat inside the app (D-164; `plannerTemplate.test.js`, 11 Dec).


- **Gallery (public):** `GET /api/templates` lists Mercbot's own templates (summaries: name, look,
  area, description, creator, `team`, featured, `tested`: the day it last passed its end-to-end
  check, or null) with the nine job areas. `team` marks the Mercbot team's own: the pages say
  "Made by the Mercbot team", show its mark and the badge only for those, never from a creator's
  name, which whoever made a template a link opens chooses.
  `GET /api/templates/:slug` gives one in full: instructions, every skill with its steps, routines,
  apps and a paired app template. The slug or the bot's name works; any other code is asked of the
  templates links open (`mercbot.template-links`, optional: `types.js` `TemplateLinks`), with the
  request's own options, and is 404 without them. What they find is `linked`: never the team's,
  never tested, never listed, and a bot added from it came from a `link`. Pages: `/templates`,
  `/templates/<slug>`, and the share page `/t/<code>`, all without signing in.
- **Curated (D-43):** only files in `bot-templates/` are listed, credited to the Mercbot team. Each is
  checked when Mercbot starts (`checkTemplate`): one job, a greeting with `{firstName}`, a Getting
  started skill (D-203: what the bot needs to know, learned as it works, never an interview; `setupSkillOf`),
  routines described, allowed apps, and no `tested` of its own. Its `tables` (D-130) list shared
  tables by key and tables of its own (never a shared table's name or alias, known types, links to shared tables or
  its own declared before them), and no text of it tells the bot to make a spreadsheet unless the person asks for one.
  Every way a bot is made on one (adding from a template, New bot, Change template, teams and suggestions) makes its
  tables once the bot is made, as the person adding it (`templateTables`; a failure is logged and the bot kept).
  A bot that comes with an app (D-148) keeps its records in that app's tables (the review's Q19): it declares the
  app's tables it works in, their stored fields exactly as the app has them, a choice's moves included, and labelled by
  their names in the home ("Chores", "Habit checks"), and, for a table it writes, every table its required links
  need (Pantry's Shopping items, which it adds a new thing to before its list row), so either side makes them and the other reuses them, and a table of its own only for what
  its app has no place for (Docket's Receipts, Shortlist's Job openings), or for what is each person's own where the app's
  is the household's (Nest Egg's My budget categories, My transactions and Savings goals, D-148 amended 2026-12-23); a
  table its app keeps to the home's owners and admins (`access: "managers"`, D-138 amended 2026-12-23) says so too, so
  either side makes it so (Shortlist's, `appsTemplateAccess.test.js`); its words name each
  (`templateChecks.test.js`, `KEPT_IN`). A bot that moves on the dates its app's tick moves on (Joist's Done, Billfold's
  Paid) keeps the dates it replaces where the tick's Undo reads them (Done before, Paid before, Due before), so the
  app's Undo after the bot's change puts the right ones back (`templateChecks.test.js`, 11 Dec). A read whose rows the
  work needs every one of (a duplicate check, a weekly status, a summary) says to go on past data_query's page of 50
  with data_export, and Tender carries quote numbers on from the highest among the newest quotes, its digits compared
  as a number, never as text (`botTemplatesReads.test.js`, 2026-12-16).
- **Tested badge (D-43, D-79):** `npm run check:templates [-- <slug> ...]` adds each template's bot
  as a new person through the routes and plays first contact (D-203): an AI-played person asks for the first thing the
  greeting suggests, answers briefly and says "not now" to a regular job, and an AI judge fails a greeting that asks
  something, a bot that doesn't get to work, more than two questions before anything is given, a question the request
  didn't need (judged against Getting started), a routine nobody said yes to, or a send without a yes. Each template has
  up to three runs, each as a new person, and passes on two; it records `{date, commit, behaviour, template, models,
  passed, reasons, turns, questionsFirst, runs}` per slug in
  `bot-templates/checks/results.json` (committed). It needs both text kinds of AI (D-72)
  and refuses with exit 2 and writes nothing without them, or where `APP_ENV` is staging or
  production (D-87); it runs on its own copy of the test database and a temporary folder for
  files, uploads and computers (`checkCopyEnv`), as a test copy with `APP_ENV=test`, so sends are
  logged, not sent (D-69), and any send line fails the template. After the conversation, each table the template
  declares must be in the home, and a spreadsheet the bot saved in the chat fails it (D-130). Templates
  whose Getting started needs GitHub connected (`setupNeeds`: its numbered "Check that <App> is connected." lines) are
  skipped. The results are read once at start
  (`templateResults.js`): a template is tested only while its newest result passed, for its
  current `templateFingerprint` (sha256 of the key-sorted file) and the current
  `behaviourFingerprint()`: sha256 of every file `BEHAVIOUR_SOURCES` names (Mercbot's rules and
  skills, `@jskit-ai/agent` and `agent-runtime`'s `src` as installed, the setup tools, approvals,
  drafts and sending, the chat kind's provider and model), each by its path in the list and its
  content, worked out once at start, the same on every server of a release (D-79). A result without
  `behaviour` (one recorded under the old generation number) counts for none. Outside staging and
  production, `MERCBOT_TEST_TEMPLATE_RESULTS` names another results file, as Test Previews do; one that isn't there
  stops the copy starting, naming it (`readResultsFor`). `npm test` ends
  with a warning (never a failure) counting the team's templates with no passing check for the current
  fingerprint (`untestedCount`, `tests/support/nodeRun.mjs`), and fails while a path the list names
  is missing (`missingBehaviourSources`, `tests/server/templateChecks.test.js`).
- **The checks' results (D-79):** `templateChecks()` answers `{ behaviour, total, untested, templates: [{ slug, name,
  tested, needs, check }] }`; `check` (`lastCheck`) is null or the newest result's date, commit, models, passed,
  reasons, and whether it ran on the template and the behaviour as they are now. No route answers it here: whoever
  shows the checks decides who sees them. A team template's page shows, under its badge, the parts a copy built on
  Mercbot adds there (`extensions.js` `templateParts`, each `{ component, visible }`), to someone signed in whose
  `visible` answered yes; Mercbot adds none.
  The public gallery and template routes never carry a check. Its page, titled "Mercbot's templates", leads with "Ready-made bots for one job
  each. Each one says what it does, starts on what you ask, and asks before it sends anything." (D-203,
  `TemplateGallery.vue`), never that a bot starts by asking about you. The gallery,
  a template's page and the preview show `TemplateTested.vue`: "Tested <date>", or nothing (D-79). A gallery row's
  link to the template and its Add link sit side by side, never one inside the other (`TemplateBrowser.vue`). What a
  template gives a bot reads as Instructions, Skills, Routines and Connected apps (`TemplateContents.vue`; Apps are the
  home's own). The share page offers Add to Mercbot and nothing else: a person's own copy has no accounts to create
  (D-81). A
  template's page or share page that couldn't load says so with Try again; one that isn't there says so instead ("There's
  no bot template here.", "There's no bot at this link. It may have been removed."), with a link to the gallery. While
  they load they show their shape (the head and contents, the share card), and a gallery search that finds nothing says
  so ("No bot, tag or creator has "…".") with Clear search.
  `tests/server/templateChecks.test.js` checks every file statically (schema, skills and tools,
  no personal details, asks before sending, Getting started first with no interview, a greeting that asks nothing and
  gives an example, one question at a time, the routine offered once after a first good result, the notes document
  named, a `changes` line from the 2 December rewrite, no routine's runs or offer in a template with no routines, every
  "the <Name> app" a ready-made or connected app people find by that name, and a table of its own that a ready-made
  app also makes agreeing with the app's: its types, links and choices, requiring nothing the app's forms don't fill); the stand-in model
  (`tools/standInModel.mjs`) proves the end-to-end check in `npm test` and is every Preview's and
  Test Preview's AI (D-83), so a template's first contact can be walked through there by hand: it asks a template's
  must-know facts, then does a first piece of work and offers its routine. It
  also says any bot's additions when asked, and changes them through `change_additions` when told
  to (D-98), for the browser suite.
- **Adding:** a template page's Add to Mercbot, a gallery row's Add and the share page's button open Mercbot at
  `/?template=<code>`, which carries on into the
  home and opens New bot with it chosen: everything opened out, then the name and look (the
  template's own to start) and **Create bot** (`POST …/bots` with `{ library }`); a bot a person shared is
  added with **Add bot** there, as they made it. Nothing is added before. Owners and admins may also
  install the paired app as a draft, offered only while the home has no app from its template (`teamChoice.js`
  `appOf`: a template makes one app in a home); when the home's apps couldn't be read, there and on Suggested bots, the
  offer's place says why (the server's words, else "The app it works with couldn't be checked.") with Try again.
  A template a link opens is held to a home template's rules first (`sharedTemplates.js` `sharedTemplateProblems`:
  `templateProblems` with its tag and description made fit, and `notesFileProblems`, D-98 as amended 2026-12-16): one
  that fails is refused, 422 `bots_template_link_invalid`, "<Name> can't be added." with each reason in plain words
  ("Its instructions are 9,529 characters; a shared bot can have at most 8,000.", "It has no skills yet.") and "Ask the
  person who shared it to update it." (`params.problems`), which Add bots shows in place, and nothing is added.
  `POST …/bots/from-template {slug}` makes the
  bot with the template's name and look, pointing at it (`library_template`; for a template a link
  opens, a new home template made from it, `home_template_id`, its tag from its own or its name made
  free with `freeTag`, its greeting the default one, "Hi {firstName}, I'm <name>. <description>" (`defaultGreeting`),
  when it has none), with no additions, and greets the person in their direct chat with it with the
  template's greeting and the person's real first name (none rather than an account handle).
  Routines aren't copied: the bot offers them once, after a first piece of work the person is happy with, and makes
  them only on a yes, running (D-203).
- **Where:** the gallery, details, the checks' results and adding are `templateGallery`,
  `templateDetails`, `templateChecks` and `addFromTemplate` in `botTemplates.js`; the bot's own job and
  skills reach the model through Mercbot's notes at the start of each chat (`botNotes`, `botAgent.js`, D-274), and `read_skill`,
  `create_routine` (running on the person's yes; `paused` only when they ask for it not to run yet) and
  `update_routine` (`running`) in `skillTools.js` and `routineTools.js`.
- **Template plus additions (D-98):** every bot points at one template, one of Mercbot's templates
  (`library_template`: a file's slug, or `general`, the all-round helper defined in `templates.js`,
  which isn't in the gallery and is every bot made without one) or one of its home's
  (`home_template_id`, a `home_templates` row; the key includes the home, so never another home's,
  and a template in use can't be deleted), never both; plus `additions`, its own text. Every
  template has a tag (2–10 lowercase letters or digits, unique across the library; a home's are
  unique in the home and never a library tag), which `templateChipOf` (`botTemplate.js`) gives every
  listed bot as `template: { tag, source, description }` with `hasAdditions` and `additionsLine`
  (`MercbotTemplateTag.vue` leaves the library's plain "general" out in lists and headers, showing it on the bot's
  card, where it opens the Instructions, and once the bot has additions; the sidebar's rows the same, by
  `chatDirectory.js` `templateOfRow`, their hover line kept);
  the list reads all its bots' home templates in one read (`withSummaries`). `templateOf` reads a
  bot's template in full, read with the call's options, and `botNotes` gives the template's text and
  skills, then the bot's name, additions and knowledge, as the chat's first messages after Mercbot's own
  rules and tools (D-274; the rules win, and the template wins over the additions); `read_skill` opens the template's skills by name. A library template's
  `changes` (dated lines, newest first) and a home template's `home_template_changes` give Details
  the newest change since the bot's `template_since`. Neither the tag nor `changes` is in the
  template's fingerprint, so neither resets Tested.
- **Change template:** `PUT …/bots/:botId/template {library: slug} | {home: id}` points a bot at
  another template (`changeTemplate`): the bot's maker and the home's owners and admins only (403),
  a library slug or one of the home's templates (404 `bots_template_not_found` otherwise, saying which: "That template
  isn't offered for new bots any more. Choose another." or "There's no such template in this home: someone may have
  deleted it. Reload to see the home's templates."; a choice is required: 400), the same template changes nothing; it keeps its additions, posts an event "Now on the
  <tag> template" in the changer's direct chat with the bot and the template's greeting under the bot's own name, which says who it is and gives examples, asking nothing (D-203).
  `GET …/home-templates` lists the home's templates with how many bots use each (one aggregate read)
  and `canManage`, and `GET …/home-templates/:id` gives one in full with its `updatedAt`, for everyone
  in the home. `{ draft, foldAdditions }` keeps a draft as a new home template and points the bot at
  it in one transaction, emptying its additions only when `foldAdditions` is true. Change template's picker says when
  the home's templates couldn't load, with Try again, above the library it still shows, and a chosen template shows its
  shape while it loads (`MercbotChangeTemplateDialog.vue`); a save or change the server refused shows its words.
- **Drafted templates (D-98, amended 20 November):** `POST …/bots/templates/draft` with
  `{ purpose: "new" | "from-bot" | "change", botId?, describe?, draft?, request?, foldAdditions?, templateId? }`
  answers `{ draft, problems }` and keeps nothing (`createTemplateDrafts`, `templateDrafts.js`): one
  `generateText` (`writeWith`, at most 16,000 tokens, with how it ended) on the chat kind, metered as chat work to the home, the person and the bot, refused
  while the home is paused; an answer that isn't a whole valid template is asked for once more with
  its problems (a second call), then refused 422 `bots_template_draft_failed` with its problems in `params`, or
  `bots_template_draft_cut` ("Its template was too long to finish.", logged) when that answer was cut off. From a bot it needs
  `mayChangeBot` (403) and reads only the bot's template, its additions when folded, and, from the requesting
  person's direct chat with the bot (never a chat with others, whose words would go into a template the whole home
  sees), that chat's newest summary and the bot's routines there; another home's
  bot or template is 404. Every body is checked whole by `templateProblems`
  (`packages/bots/src/shared/templateBody.js`, the draft screen's rules too; 422
  `bots_template_draft_invalid` with `problems`), and only its five parts are kept. `PUT
  …/home-templates/:id { draft, updatedAt }` (owners and admins: `workspace.settings.update`, 403)
  saves an edit, 409 `bots_template_stale` when `updatedAt` isn't the template's, and records a
  `home_template_changes` line naming the parts changed and who changed them; `DELETE
  …/home-templates/:id` removes one no bot uses (409 `bots_template_in_use`). The draft screen
  (`MercbotTemplateDraft.vue`, `templateDraft.js`) serves a suggested new bot's Edit in Add bots (D-109), Change
  template (Make a new template, Start from this bot) and Settings → Templates (`MercbotSettingsTemplates.vue`, whose
  list shows its shape while it loads and a failed read in place with Try again, and whose Save asks first, naming how
  many bots the change reaches, only when a bot uses the template); a draft being written shows the
  template's shape, and one that couldn't be is said in place with Try again, in the server's words when it refused; the
  stand-in model answers drafting calls with fixed drafts for the browser suite. Purpose `plan-bot` writes a suggested
  bot's template on the name, tag and job the plan gave it, told the others' jobs (at most 7; 400
  `bots_template_draft_bot`, `_team`, `_tag_taken`, which names the tag and says to remove that bot or ask for the
  suggestions again): the draft keeps that tag and must say "Ask before anything leaves
  this chat." or "Nothing leaves this chat without the person's yes" (`ASKS_FIRST`), else it is asked once more. Every
  draft's system prompt lists how Mercbot's own templates are written.
- **A ready-made app's bot (D-144):** `botTeams.js` `appBot(slug)` answers the home's bot on that library template, a
  working one first (`newBotRepository.js` `onTemplate`, one read), or makes one through `make` as Add bots does (a
  race that made it first is used); apps reach it on `mercbot.app-connected`. `bot-templates/learner.json` is Study's,
  and `bot-templates/coach.json` is Learn to program's (D-146). A template's instructions send people only to places Mercbot
  has: Connect accounts for an account, BotApp Center's Get BotApps for a ready-made app.
- **A template another took over (D-212):** `"replacedBy": "<slug>"` (Kitbag's names Planner) leaves it out of the
  gallery (`GALLERY`) and so of teams (`checkTeams` reads the gallery), the catalogue and the planning call, but not of
  `LIBRARY`, so bots made on it keep working; no new bot is made or pointed at it (`forNewBots`: Add bots, New bot,
  Change template; a plan naming it is told which took it over). `checkLibrary` refuses one naming a template that
  isn't there or was itself taken over. Every other bot reading a calendar hands event changes to Planner with
  message_bot (`plannerTemplate.test.js`).
- **Teams (D-105):** `bot-templates/teams.json` (not a template: `templateFiles()` leaves it out) lists twelve teams,
  each `{ id, for, name, description, templates }`, checked at start (`teams.js` `checkTeams`: `for` home or work
  (D-109), every slug a library template, once per team; ids and names distinct; a template, teams or results file that
  isn't well-formed JSON stops startup naming the file and what's wrong, `templateResults.js` `parseJsonFile`). `GET /api/templates` lists them as `teams`. `GET
  /api/w/:workspaceSlug/teams/:teamId` (`botTeams.js` `teamFor`) answers the team and each bot's slug, name, look, tag,
  line, `appTemplate` and `inHome`: whether a bot of the home follows that template (one read, `followedOf`). `POST
  …/teams/:teamId {templates}` (`addTeam`, through `make`, which `addBots` shares) makes the chosen bots in the
  team's order, in one transaction, under the home's lock, through `botList.makeBots`, the function New bot's
  `createBot` makes its bot with (`records/newBotRepository.js`), in the same statements whatever their number; each
  takes its template's name and look, joins the team and opens no chat of its own: none starts any AI work, and each
  greets with its template's greeting when someone first opens a chat with it. The main bot introduces them in the
  person's welcome chat with a Message for each (`genesis/program/bots/onboarding.md`). Templates already followed
  are `skipped` (an archived bot on one says so, `archivedInHome`); only those is 409
  `bots_team_all_in_home`; an unknown team is 404 `bots_team_unknown` ("There's no ready-made set by that name."), an
empty choice or another team's template 400; anyone in the home may
  (JSKIT answers someone outside the home 404, as for a home that isn't there: `tests/server/teamsOutsider.integration.test.js`). It answers the home's bot list, with
  `added` (in the team's order), `skipped` and the welcome chat that introduces them (`chatId`). The page shows teams with one component, `MercbotTeamScreen.vue`:
  the cards under For home and life and For work (`teamChoice.js` `teamGroups`: name, line, faces, how many bots),
  with "Want one made to fit?" to Describe (while they load, rows in their shape; a read that fails says the server's
  refusal, such as 404 "There's no ready-made set by that name.", else "The sets couldn't be loaded." or "That set
  couldn't be loaded.", with Try again), then a team's bots, all ticked, each with its paired app's box for
  someone who may set it up, and an action that counts the ticks ("All sets" back to the list), pending while it adds
them and taking no second press. Add bots' A ready-made set and the welcome
  chat's card (**Show me ready-made teams**, `addBots: "teams"`) open it (`useNewBot.js` `openTeams`,
  `addTeam`), which sets up a ticked bot's paired app afterwards as One bot does, each app once. New home asks only
  the name (D-109).
- **Suggested bots (D-109):** `POST /api/w/:workspaceSlug/bots/plan {describe, plan?, change?}` (`botPlans.js`
  `propose`; 600 characters each, 400 `bots_plan_describe_*`, `bots_plan_change_*`; 402 in a paused home before the
  model) is one `generateOnce` on the chat kind, metered as chat work. Its system prompt (`planSystem`: every library
  bot a line, the teams, the rules; the same for every home) and user message (`planPrompt`: the home's name, whether
  more than one person is in it (`everyoneIn`), its newest 100 bots, past 60 by name and tag, its first 40 templates by tag, the request, and for a change
  `planBefore`, the plan before as the server knows it) are read back by `readPlan`: 1 to 8 bots, at most 4 new, as
  `{library}`, `{home, name}` or `{new: {name, tag, description}}` with why, or one question, and `covered`; a new
  bot named as a library bot becomes it, a bad or taken tag a free one from its name, a bot named twice once; the rest
  is asked for once more, then 422 `bots_plan_failed`. The answer adds each bot's key and look (library bots their own,
  the rest picked fresh) and `inHome`; nothing is kept; the reads are the same for any number of bots
  (`newBots.homeBots`, `homeTemplates.list`, `followedOf`). `POST …/bots/batch {bots}` (`botTeams.js`
  `addBots`; each `{library}`, `{home, name, shape, color}` or `{draft, name, shape, color}`, at most 8 and 4 drafts,
  400 `bots_add_*`) makes them through `make` as a team's are, each draft checked whole (422).
  The page: `MercbotDescribeBox.vue` on Add bots' start, `useBotPlan.js` (the plan, each new bot's `plan-bot` draft
  written at once and once more by itself after a 422 or 5xx, ticks, a change keeping the drafts of bots with the same
  name and job, the batch of the ticked bots that are ready, `addable`) and `MercbotPlanReview.vue` (the groups, a library bot's Read it all, which a Hide it while it loads keeps hidden, Learns as it works: the Getting started skill's first
  three facts, each up to its first colon or full stop, Read it all, Edit on the draft screen, Try again and Remove, Not quite right?, Add N bots); a
  plan or draft the server refused says its words, a draft Mercbot couldn't finish (422 or 5xx, twice) "Mercbot couldn't
  finish this bot's template.", any other failure Mercbot's ("Mercbot couldn't suggest bots just
  now. Try again."), and Describe's and Add's buttons stay pending while they run. Add bots shows a chosen template's
  shape while it loads and a failed load in place (Try again, but for a link whose bot is gone), and the home's own
  templates' failure on One bot. The stand-in
  model plans library bots named by tag or name and one new bot for a request's last word, and a question for under
  three words.
- **The upgrade (D-98)** ran once: it pointed an unchanged gallery bot at its library template, a bot with no
  instructions at `general`, and a bot with its own at a home template made from them. The chats migration (D-112,
  `migrations/20261122120000_chats_core.cjs`) then dropped its copy `bots_before_templates` and the old columns
  (`label`, `instructions`, `skills`, `origin`).

## Owned data

- `bots.library_template`, `bots.home_template_id`, `bots.additions`, `bots.template_since`;
  `home_templates` and `home_template_changes`.

## Proved by

- `tests/server/botTemplates.integration.test.js`
- `tests/server/templateChecks.test.js`
- `tests/server/templateCheck.integration.test.js`
- `tests/server/spreadsheetCheck.test.js`
- `tests/server/templateDraftPrompts.test.js`
- `tests/server/teams.test.js`
- `tests/server/teams.integration.test.js`
- `tests/server/botPlans.test.js`
- `tests/server/botPlans.integration.test.js`
- `tests/client/templateBadge.vitest.js`
- `tests/client/templateGalleryRows.vitest.js`
- `tests/client/templateDraft.vitest.js`
- `tests/client/teams.vitest.js`
- `tests/client/botPlan.vitest.js`
- `tests/e2e/templates.spec.ts`
- `tests/e2e/template-drafts.spec.ts`
- `tests/e2e/new-home.spec.ts`
- `tests/e2e/team-add.spec.ts`
- `tests/e2e/add-bots-describe.spec.ts`
- `tests/server/templateDrafts.integration.test.js`
- `tests/server/addBotsReads.integration.test.js` (One bot's home templates and a ready-made set's screen: the same
  statements at 4 as at 60)
