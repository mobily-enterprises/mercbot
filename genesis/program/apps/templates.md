# Templates

Ready-made apps a home installs and adapts (D-35, stage 3).

## Sources

- Main: `packages/apps/src/server/templates.js`
- `packages/apps/src/server/appCatalogue.js`
- `packages/apps/src/server/appAsTemplate.js`
- `packages/apps/src/server/appProposals.js`
- `packages/apps/src/server/proposalRoutes.js`
- `packages/apps/src/server/proposalSender.js`
- `src/components/apps/AppProposeDialog.vue`
- `packages/apps/src/server/sampleDays.js`
- `packages/apps/src/server/templateFollow.js`
- `packages/apps/src/server/templateCopies.js`
- `packages/apps/src/server/dataUpgrades.js`
- `packages/bots/src/server/builderTemplateTools.js`
- `packages/bots/src/server/builderTakeover.js`
- `src/components/apps/AppUpdateDialog.vue`
- `migrations/20261207120000_apps_forked.cjs`
- `migrations/20261210120000_apps_template_upgrades.cjs`
- `migrations/20261211120000_apps_unforked.cjs`
- `migrations/20270125120000_audit_events_proposed_index.cjs`
- `packages/apps/templates/appointments.json`
- `packages/apps/templates/assets.json`
- `packages/apps/templates/budget.json`
- `packages/apps/templates/canary.json`
- `packages/apps/templates/calendar.json`
- `packages/apps/templates/car_log.json`
- `packages/apps/templates/chores.json`
- `packages/apps/templates/contact_form.json`
- `packages/apps/templates/contacts.json`
- `packages/apps/templates/content_calendar.json`
- `packages/apps/templates/contracts.json`
- `packages/apps/templates/crm.json`
- `packages/apps/templates/event_signups.json`
- `packages/apps/templates/expenses.json`
- `packages/apps/templates/family_calendar.json`
- `packages/apps/templates/family_health.json`
- `packages/apps/templates/feedback.json`
- `packages/apps/templates/gift_ideas.json`
- `packages/apps/templates/habits.json`
- `packages/apps/templates/helpdesk.json`
- `packages/apps/templates/hiring.json`
- `packages/apps/templates/home_maintenance.json`
- `packages/apps/templates/incidents.json`
- `packages/apps/templates/invoices.json`
- `packages/apps/templates/job_applications.json`
- `packages/apps/templates/journal.json`
- `packages/apps/templates/learn_to_program.json`
- `packages/apps/templates/leave.json`
- `packages/apps/templates/meal_planner.json`
- `packages/apps/templates/meetings.json`
- `packages/apps/templates/memberships.json`
- `packages/apps/templates/okrs.json`
- `packages/apps/templates/onboarding.json`
- `packages/apps/templates/orders.json`
- `packages/apps/templates/pet_care.json`
- `packages/apps/templates/plants.json`
- `packages/apps/templates/pocket_money.json`
- `packages/apps/templates/policies.json`
- `packages/apps/templates/projects.json`
- `packages/apps/templates/purchase_requests.json`
- `packages/apps/templates/reading_list.json`
- `packages/apps/templates/recipes.json`
- `packages/apps/templates/room_bookings.json`
- `packages/apps/templates/school.json`
- `packages/apps/templates/shifts.json`
- `packages/apps/templates/shopping_list.json`
- `packages/apps/templates/staff.json`
- `packages/apps/templates/stock.json`
- `packages/apps/templates/study.json`
- `packages/apps/templates/subscriptions.json`
- `packages/apps/templates/supplier_orders.json`
- `packages/apps/templates/takings.json`
- `packages/apps/templates/timesheets.json`
- `packages/apps/templates/todos.json`
- `packages/apps/templates/training.json`
- `packages/apps/templates/trips.json`
- `packages/apps/templates/visitor_log.json`
- `packages/apps/templates/watchlist.json`
- `packages/apps/templates/work_orders.json`
- `packages/apps/templates/workouts.json`
- `packages/apps/catalog/list_items.json`
- `src/components/apps/templateFilter.js`
- `src/components/apps/AppsTemplates.vue`

## Public contract

- **Apps from a repository (D-216, D-221):** with `appsCatalogue: { repository, ref }` in the configuration (a GitHub
  address only), `appCatalogue.js` reads an app's `templates/<key>.json` (raw, 512 KB at most) when an app made from it
  is opened or the apps list is read, and the repository's list when the gallery is. An app whose version differs and
  passes every check the bundled apps pass takes that one app's place (`useTemplate`, in place); a failing or
  unreachable file changes nothing and is logged. Has updates (`templateUpdate`) is offered only once this server's read
  of the app has finished (`known`), so a server just started never offers an app an update back to the shipped one. Reads are kept 5 minutes per server; a test copy never reads. Unset,
  `BUNDLED_TEMPLATES` are the apps. (`app_catalogues` and `app_catalogue_claims` are unused, to be dropped.)
- **Update all (D-221):** `POST /api/w/:home/apps/template-update-all`, owners and admins: each app with an update that
  isn't a fork takes it (`takeTemplateUpdate`); the answer lists each app, updated or with its problem. It and the
  single update read the repository's version of each app first and wait for it, so a server just started never moves an
  app back to the version it shipped with. One request starts updates for about 20 seconds and answers `{ results,
  remaining }`; the client asks again with the slugs it has `tried` (body `{ tried }`), which are left out.
  An app whose update fails there is named, not handed to the Builder (`takeTemplateUpdate`'s `{ handOff: false }`).
- **Check for updates (D-248):** `POST /api/w/:home/apps/template-check`, any member, one request each 30 seconds from an
  address: each of the home's apps made from a template is read from the repository again now (`catalogue.check`,
  past the 5-minute keep; the gallery's list too once it is a minute old), waited for up to 20 seconds; the answer is
  `{ checked, finished, updates }`, plus `unreached` naming the apps the repository didn't answer for, which the page
  shows as an error instead of "Everything is up to date". With no repository it is `{ checked: false }`, and the apps list's `checksUpdates`
  is false, so BotApp Center hides the button.
- **Calendar (D-214, D-250):** events on the shared `events`, its calendars on the home's calendar layer (`calendars`,
  `calendar_events`, `calendar_notices`, D-246), with `cal_event_details` of its own. `change_event` and `remove_event`
  change a linked event in its Google, Outlook or CalDAV calendar first (`calendars.change`, `calendars.remove`); a
  calendar feed's event is read-only; the data gate's layer locks (D-252) refuse any other change to it. It has no job
  of its own: the platform's schedule keeps its linked calendars current (D-254). Its Calendars screen is the
  ready-made Calendars part. It comes with Planner.

- 59 templates, one file each in `packages/apps/templates/` (D-141, D-143, D-146; D-162's amendments of 30 Nov merged
  Household bills into Bills and subscriptions, Quotes into Quotes and invoices, Bookings into Appointments, Wish list
  into Gift ideas and Packing list into Trip planner, each old file gone and its apps kept working with no update
  offered), each passing the app check against its own tables and the shared tables it `uses` (D-130),
  which installing makes with `ensureTable`; a table of its own with a shared table's key adds its fields to that
  table (Meal planner's `meal` on `shopping_wants`). Each has `glyph` (its picture, `APP_ICON_NAMES`) and `audiences`
  (`corporate`, `business`, `family`, `personal`), optionally `needs` (what an owner or admin must switch on: its
  words in the install notice and the Builder's answer) and `scripts`. Contacts, To-dos and CRM are built on the
  shared tables; Gift ideas' wishes on `list_items` (data.md), filtering on its `kind`; Shopping and Meal
  planner on Shopping's `shopping_*` tables (D-166). Contacts and To-dos are every home's starter apps (data.md).
  Canary (urgent email, D-136) checks the home's Gmail every hour (`check_mail`): each unread message of the last day
  (the first 40 found) is kept once, matched by its id among those it already keeps however many that is, and judged by
  the main bot (`ai.work`); `judge_again` sends up to 50 without a verdict, and `draw_it` draws a canary for one.
- `templateSummaries` answers each template's `icon` (its glyph), `audiences`, `abilities` (lines, board, calendar,
  timeline, public, sends, from its definition), `needs`, `bots` (the library bots it comes with, in order, D-297) and `bot` (the first, or null, D-148, which Mercbot Online's first-run picker reads), and the runtime's `templateSummaries` adds `botNames`, their names from the bots' `mercbot.app-connected` `botName` (D-296), which each card shows as "Comes with Chorus", "Comes with Chorus and Herald" or "A, B and C"; the Templates tab filters by kind of use and searches
  (`templateFilter.js`), both kept in the address, and a list that couldn't load says so in the tab with Try again,
  never that no template matches; the Builder's `template_list` filters by `audience` and `search`
  and answers `{ key, name, description, audiences, needs, comesWith }` (`comesWith`: its bots' library names, joined the same way).
- A template's `scripts` are saved into the new app's draft before its definition, as the person installing it, their
  tests run (D-139), errors under `scripts.<key>`; on update too. Roll-up fields are added once every table exists.
  Quotes and invoices (its invoice lines and its quote lines), customer orders, supplier orders and work orders bring a
  rule keeping each line's amount or line cost (quantity × price) and a `total` roll-up summing it; an accepted quote's
  Make the invoice (`invoice_from_quote`) makes a draft invoice with the next number, due in 30 days, with the quote's
  lines (D-162's amendment), links the quote to it (`invoice`, a one-to-one link) and says what it made ("Made INV-1042
  from this quote, as a draft: check it, then mark it as sent."): the button shows while that's empty, and a quote
  already invoiced is refused, naming its invoice ("This quote is already invoiced, as INV-1042.").
  Apps made before take the link empty. A button's run makes at most 50 record calls, so a quote with more than 45
  lines is refused before anything is made ("This quote has more than 45 lines, too many to make its invoice at once.
  Make the invoice by hand."), never half invoiced. Expenses, trips, car log, pet care and habits bring roll-ups over stored
  fields. A roll-up adding up another roll-up is added after it (D-143).
- **What other templates keep to (reviewed 2 Dec):**
  - A tick that changes a date keeps the dates it replaced, so its Undo (unticking) puts them back: Pet care's
    reminder tick clears its next due date and keeps it in `due_before`; Bills and subscriptions' tick, on the list or
    a bill's Paid, keeps `paid_before` and `due_before`; Home maintenance's tick or a job's Done today keeps
    `done_before` and `due_before`.
  - A rule keeps what there's one of, in one read a save, however the record is written: Habit tracker's
    `one_tick_a_day` refuses a second tick of a habit on a day it's ticked ("This habit is already ticked for
    that day: each habit is ticked once a day."), and Room bookings' `no_double_booking` a booking of a room at a time it's
    booked (back to back is fine: "This room is already booked at that time, for <title>: pick another time or another
    room.") and one that ends before it starts (`appsTemplateRules.integration.test.js`). Two saves at the same moment
    can each pass the read before the other is written: Habit tracker's rule also fills the tick's `habit_day`
    (Habit and day, "<habit id>:<day>", unique among the person's ticks), so the gate's unique check, under its lock,
    refuses the second; its upgrade `habit-day-keys` fills it for ticks made before, a key fill (data.md), leaving it
    empty where a habit was ticked twice a day. Room bookings' overlap has no such key yet.
  - Learn to program keeps one progress in a lesson and one answer to a question per person (`prog_progress.lesson`,
    `prog_answers.question` unique, per person, D-218; for apps installed from now on, as an update adds no check to a
    field it has); `build_course` makes at most the 10 lessons Coach is asked for; and `put_away_progress` puts away
    everyone's progress in the lessons a new plan put away, as Study's `put_away_lessons` does, within its 200 calls.
  - The Publishing desk's posts copy their channel's brand, kind, family and limit as they're saved;
    `posts_follow_channel` and `posts_follow_kind` (watching a channel's brand or kind, a kind's name, family or limit)
    save its posts not yet out again a page at a time within a run's 200 calls, a queued one that no longer fits
    keeping its old details, counted in the run's note. Insights' This week lists the screen's own `data.week`, so
    `channel_week` runs once for it.
  - Study's `put_away_lessons` puts away as many of a run's lessons as its 200 record calls allow, each with all its
    progress (counted first, in one read), a hundred records a call (`markObsoleteMany`, each record still counting as a
    call of the run's), and returns how many are left with a note, kept with the run. `build_course`
    builds a course planned again in one run, however many people took it: the lessons the plan leaves out are put away
    by their status (`updateMany`, 100 a call), which sets off `put_away_lessons`, and its left-out units with
    `markObsoleteMany`; the job `put_away_rest` (every 15 minutes, the next 20 put-away lessons, their progress 100
    a read put away at once within 200 calls, then the lessons once none is left; then, likewise, the books put away
    whose parts `put_away_book` had no room for, their parts and then the books) finishes what those runs had no room for.
    Until it has, Learn's lessons-done count (`my_courses`) may still count progress in those put-away lessons: the
    200-call limit's accepted trade-off. `put_away_book` takes the books of a batch whose parts fit its 200 record calls
    (read 100 a call, how many parts each has in one more read, the parts a page at a time, each 100 put away in one
    call), and leaves the rest put away for `put_away_rest`, saying so in its note.
  - Study's `make_quiz` takes at most 8 written lessons a run and, of them, the ones whose writes (the earlier quiz put
    away, the new one made, everyone's progress in the lesson put away, the lesson itself, each record a call) fit its 200
    record calls, room kept for each course's check; it reads the lessons, their earlier quizzes and everyone's progress
    once each, a hundred a read. A lesson with no room keeps its text in `material`, its earlier quiz and everyone's
    progress, still Writing (not offered by `next`, `up_next` or `carry_on`, its course Writing), and the run's note says
    so; the job `make_quiz_rest` (every 15 minutes, make_quiz's own code on a timetable, a deliberate copy) takes the
    lessons still Writing whose text is in, so rewriting lessons in a course many people took never fails whole.
  - Hiring pipeline keeps its roles in `job_openings` (Shortlist's table, under Roles: each role's page lists who
    applied for it) and links each candidate to theirs (`opening`, Role), with `applied` and `next_step` dates for
    Shortlist's weekly status; its upgrade `roles-as-openings` linked the text roles of apps made before to the opening
    of that title, and a role with none stays in `role`, shown on the candidate's page as Role as written.
  - Budget's month (`month_categories`) reads its categories a page (100) at a time, so a home with more has every
    one.
  - Study's jobs work within a run's limits: `read_book` reads at most 3 files a run, its parts in one batch of at most
    100 for the bot, in 200 record calls, a book's earlier parts put away in one call and its new parts made in another;
    `plan_course` sends one batch, draws at most 5 covers and makes 200 record calls, reading the batch's courses, books,
    parts, units and lessons once each, a hundred a read, however many courses it plans (as `build_course` does);
    `build_course` counts each course's writes before making them and builds the courses that fit beside the others. A
    book or course that doesn't fit is put to Problem with a note saying why and what to press ("I read the
    other books added with it first: press Read it again to read this one.", "I planned the other courses asked for
    with it first: press Plan again to plan this one.", "I built the other courses planned with it first: press Plan
    again to build this one."), so none stays waiting. Plan again is off only while a course
    plans, never while it writes: a writing whose AI work failed after its lessons were queued leaves the course at
    Writing, and planning again sends the lessons still waiting to be written again (one still being written may be
    written twice), as its notice and confirmation say (`appsTemplates.test.js`).
  - Contracts and renewals says "Notice by …" and warns "Give notice by … if you don't want it to renew." in the 60
    days before only for an active contract that renews by itself; one that ends or rolls on shows when it ends.
  - Staff records' private details page sits under Private (its Up and its navigation item).
  - Appointments tells a client their request is in and "shows as confirmed here once we've confirmed the time" (the
    request's email says it will be confirmed soon; confirming marks it Confirmed on their appointments and sends no
    email), and Visitor sign-in tells the visitor "We've let the office know you're here." while the home's owners and
    admins are notified.
  - Car log's notices name what's due and when ("Service due in 12 days.", "Insurance renewal due tomorrow.", "Tax 3
    days overdue.", "… with no date."); Suppliers and orders says a late order "was expected yesterday" or "N days
    ago", and with no suppliers says to add each one it orders from (Suppliers adds an organisation tagged "supplier").
- **What templates say (the Quality pass, D-220):** an empty list says where to add a first record, a list a filter or
  search emptied says nothing matches, and a missing value shows as "—", never a stray dot, zero or blank. Home
  maintenance's tick of a one-off job clears its date, so it's never overdue, and lists it as Done under No date;
  Content calendar's samples are Drafts, never due at install; Orders and Suppliers and orders are titled and searched
  by order number. Learn to program says a plan or explanation Coach couldn't make, with Plan again, and shows a lesson
  Coach couldn't write, or that fails its own tests, as Problem with why and Write problem lessons again, never waiting for ever.
- **The ready-made apps' open questions, answered (the user experience pass, D-234):** Customer orders marks a shipped
  order as delivered from its page; Assets lists the retired ones under Retired, with Back in use; Leave requests lists
  declined requests still to come under Declined, where Approve takes one back, and counts working days (Monday to
  Friday); Job applications shows Closed under its list on a phone; Contacts calls someone due a catch-up at 60 days
  everywhere; Suppliers and orders adds a supplier on Suppliers; Contact form's message is long text (for new
  installs); Family health keeps family members under Family; the Publishing desk's Queue says when there are no
  channels yet; Hiring's Mark as rejected names the stage it sets; Meetings' actions open with their status, so one can
  be Dropped; New starter onboarding moves a starter into the first month; Trip planner's money is what the plan costs
  ("planned"); Quotes and invoices titles invoices by number. Each is in `tests/server/appsTemplatesAnswers.test.js`.
- Study (D-143) shares `books` with Reading list (its own `contents_status`, `contents_note`, `file`), adds
  `book_parts` and its own `study_courses`, `study_units`, `study_lessons` and `study_questions` (with the personal
  `study_progress` and `study_answers`), brings 22 scripts (jobs reading a book in parts, planning a course, building
  the plan with lessons kept by title, writing lessons, making their quizzes and putting lessons and books away; the rule
  keeping a part's heading; the formula function `time_left`; the sources `my_courses`, `up_next` and `quiz_choices`;
  and the buttons `answer`, `draw_picture`, `finish`, `next`, `retake`, `move`, `remove_unit` and `carry_on`) and its
  own `style`, and needs AI. Its course page counts lessons as they're written with a rough time left (`time_left`).
  A course's lessons go by their unit's place, then their own (`next`, `up_next`, `carry_on` and the course page's next
  lesson), so `move` swaps two units' places without renumbering their lessons, and a lesson added comes after its
  unit's last (`last_lesson`, a roll-up); `remove_unit` puts away 40 lessons a press and says to press again for the
  rest, the unit put away with the last. A unit's page reads the person's progress in its own course (its `course`
  param).
  Learn (its home) opens with Carry on, naming the lesson `up_next` finds (the first not done in the course the person
  last finished a lesson in, else in the newest) and opening it (`carry_on`), shown only when there is one; then Your
  courses, cards from `my_courses` (the person's courses not archived, newest first, with lessons done and stars won;
  "No courses yet: press Make a course and say what you want to learn."); Archived courses, shown only while one is; and a
  Make a course button opening a dialog (I want to learn…, From my book (optional), offering only books whose contents
  are written, a link's `choices`, D-144, and How much I know already) whose Make my course creates the course in
  Planning. A course is archived (`study_courses.archived`, a yes/no) from its page, off Learn, into the `archived`
  screen with Unarchive (and Undo); a lesson's pictures (`study_pictures`: its lesson, order, caption and picture, at most
  six) show as cards after its text, each put in by the person (Add my picture, off until a picture is chosen:
  `form.picture == ""`, screens.md) or drawn on request by `draw_picture` (`ai.picture`),
  Study's bot tool too (D-245, D-247), never for every lesson (D-159); a lesson's older single `picture` still shows
  under its title.
- **Shopping (D-166)** keeps the template key `shopping_list` (apps from the old list take it through Has updates,
  D-162) on six shared tables: `shopping_shops`, `shopping_units`, `shopping_items`, `shopping_item_shops` (an item at
  a shop: preference, note, aisle or area, metres to the tills), `shopping_wants` (the list: name, item, amount, unit,
  section, added, done, bought on, removed) and `shopping_purchases` (item, shop, amount, bought on), and `list_items`
  for the old list. Its tools are scripts its screens run too: `to_buy` (the list, then what `every` over purchases says
  runs out within two days, all of it; past the query's 100 soonest due, with the 100th still due, a last row says more
  is running low, and the list a line), `shop_run({ shops })` (each thing at its first choice of the shops, then what
  they miss), `shop_route({ shop })` (`route.order`, areas from the farthest from the tills, then areas without a
  distance, unplaced after; then what was got at that shop today, "Got here today") and `add({ text })` (writes; "2
  milk", "2x milk", "milk x2", a new name a new item; a number joined to a name, "7up", is the name; a running-low
  Add's text is the whole name). Its scripts read the home's day from `today()` (scripts.md). Its screens
  are Material 3's parts (D-167), one purpose each: the list is a quick-add box, the wants as a `list` under section
  headings, a leading checkbox ticking (`bought`) and its undo putting back (`put_back`), a tap opening How many (a
  dialog over `state.picked`, never a purchase) and a swipe (`removed`, Undo); Running low from `to_buy` with a
  trailing Add (`add`), leaving out what's overdue by more than twice its usual gap between purchases (how long what was last bought
  lasts, not one unit of it; taken as stopped); Got today ticked, unticking to `put_back`. Shop run picks shops with `chips` into a screen value,
  lists Walk round for each shop picked (`id in state.chosen.split(",")`) above the run grouped by "At <shop>"; a
  shop's way round (`shop`, title the shop's name, parent `run`) is `shop_route`'s rows as a checklist, each ticked into
  `bought` with that shop (D-166's script rows); what was got there today stays at its end ticked, and unticking runs
  `put_back` (a thing off the list by its id; one running low by its item and the shop, its purchase there today). Items, Shops and Units are Settings (`settings: true`), lists opening
  `item` and `shop_page` (title the record's name, the shell's Up) or a unit's rename dialog, each adding from a `fab`'s
  dialog; an item's and a shop's page show the record's fields with Edit in a dialog, and its places (Where to buy it,
  Sold here) as a list opening an edit dialog with Remove, Add in a dialog. `import_old_list` brings `list_items` of
  kind shopping in once, 12 a press, ticking them off (names match their items in any case, all of Unicode: the
  query both ways, then the items compared in the script where the database folds only A to Z); a shop asked by name is
  one shop, the one named exactly so, else the first in the home's order; Add them all adds 40 a press (a run's 50 record calls), saying
  to press again for the rest.
  **The Kitchen (D-171):** a purchase not used up is in the kitchen, so a tick on the list puts the thing there
  (`shopping_purchases.opened_on`, `used_up`; an item's `open_days`, `closed_days` and `opens_at_once`, set in its
  Edit under In the kitchen); the upgrade `kitchen-old-purchases` marked every earlier purchase used up, once. The
  `kitchen` source works out each thing's life (opened or opening at once: days since opened or bought over
  `open_days`; unopened: days since bought over `closed_days`; capped at 1; no `closed_days` "Keeps unopened", no
  `open_days` "No time set"), worded "N days left", "1 day left", "Use today", "Past its open life" or "Past its shelf
  life", open things first, then the most used, then the longest there; it reads at most the 100 longest in the kitchen
  and, past them, the 100 opened and the 100 bought most lately too (so what goes off soonest is never missed), and says
  when there are more, under the list and in Use first; Pantry's answer is the 100 that go off soonest of them. The
  Kitchen screen (a main one) groups them Open then Unopened, each with its life ring
  (screens.md), Opened (`opened`, on unopened things) and Used up (`used_up`, a swipe or its button), each with Undo
  (`not_opened`, `put_in_kitchen`), and a Use first pane (the reddest three past half their life); Pantry reads the same
  script as its `kitchen()` tool.
  Meal planner adds to `shopping_wants` (its `meal` link) with `add_to_list` and ticks off with its own `bought`: its
  meal's page lists what's on the list for it, and its Shopping list tab is the same checklist with How many and Got
  today, unticking to its own `put_back`.
- **The bot it comes with (D-144, D-148):** a template may name one of the bot library's templates (`"bot": "learner"`);
  every template whose work a library bot naturally does names it (D-148 lists the pairs and those left without; with
  D-162's merges, 25 templates name a bot, among them Bills and subscriptions, Billfold's app, and Quotes and invoices,
  Docket's, which Tender also names as its app), and several may share one (Meal planner, Shopping and Family recipes: Pantry). A library bot that comes with apps names one of
  them as its `appTemplate`, the app Add bots offers with it (`appsTemplates.test.js` holds it to that); a bot that
  comes with none may still name one (Keel CRM, Par Level Stock, Tender Quotes and invoices). Installing
  asks the bots for the home's bot on it, a working one first, made only when the home has none (`mercbot.app-connected`
  `appBot`), so a home has one Pantry however many of its apps it has; the app remembers it (`apps.bot_id`,
  `migrations/20261207140000_apps_bot.cjs`). A template may come with several (D-297): `"bots": ["a", "b"]`, whose first
  is the app's own bot, answering in it, and the others join the home with it; `"bot": "a"` means `["a"]`. `botsOf`
  (templates.js) is the one reader of either, and `botsProblems` refuses a template naming both, an empty list or one
  bot twice, at start and in the repository's apps (`catalogueProblems`). Installing asks for each, in order, and answers
  `bot` (the app's) and `bots`; the install's note names them all ("with its bots, Chorus and Herald"). Study comes with Learner. Each person's answers and progress are theirs (`study_progress`, `study_answers`, personal tables, D-145); its
  button scripts never say whose, and its jobs put away everyone's progress in a lesson written again or put away.
- **Calendar (D-214, D-250)** keeps events on the shared `events` table and its calendars on the home's shared calendar
  layer (D-246): `calendars`, `calendar_events` (an event's calendar, id and version there, one to one with the event)
  and `calendar_notices` (Google's and Outlook's notices, D-213), with `cal_event_details` of its own. Its Calendars
  screen is the ready-made Calendars part (link by picking, each calendar's colour and sync shown); Month asks to
  "Bring in your calendars" until one is linked. Change and Remove run `change_event` and `remove_event`, which call
  `calendars.change` and `calendars.remove`: a linked event changes in its Google, Outlook or CalDAV calendar first, and
  here only once it took it, a refusal or a change waiting for the person's yes leaving it as it was, with words saying
  why. Change also sets the event's place (a link to the home's places; empty clears it), the home's own, never sent to
  a calendar: `change_event` sets it once the calendar's change went through. A calendar feed's event is read-only: its
  page names it "<calendar> · Calendar feed" and says it changes where the feed is published, and a CalDAV calendar's
  "<calendar> · CalDAV calendar", saying Change and Remove change it there too (the Remove dialog, tools and brief say
  the same). The data gate's layer locks (D-252) refuse any other change to a linked event's title, times, notes or
  status, naming its provider; the layer's own changes go through. The event page lists its Event details
  (`cal_event_details`: who it's for, tags, what to get ready), with add, edit and remove. The app has no job of its
  own (no `take_notices` or `catch_up`): the platform's schedule takes the providers' notices and keeps every linked
  calendar current, those the upgrade moves over included (D-254, layers.md). `events_shown` gives Today each event's
  calendar name and nearest named colour, by the home's day, in the same statements at 3 events as at 40, and
  `event_calendar` an event's page its calendar (none for an event of no calendar). An app on the old Calendar moves its
  calendars and links into the shared tables with the upgrade `calendar-layer`, and its update takes away the old
  app's own sync scripts (below); the old `cal_calendars` and `cal_event_links` stay, as "Old calendars" and "Old
  linked events". It comes with Planner (D-212).
- **Courses checked on the computer (D-146):** a template's definition may bring files for its scripts' programs
  (`computer.files`, read-only in `/work`, scripts.md). Learn to program (`prog_*`, with its bot Coach) has Coach plan
  and write a course to the person's wishes in Python or JavaScript, and runs each lesson's solution against its tests
  (and its starting code, which must fail one) on the computer before it opens, sending a failing one back to Coach at
  most twice; a person's answer is checked there and a failure explained by Coach. Make your own LLM (`llm_*`, its
  scripts `llm_…`, its screens `llm`, `l01`–`l14` and `model`) is folded into Learn to program as a ready-made course
  (its own template retired, 30 Nov: apps made from it keep working, with no update offered), written in the template: 14 lessons with their checks and solutions (`course/`), each person's passed code their
  library, and a model trained on their book on the computer, kept on their record, that answers in their chat. Their
  attempts, progress, answers, work, learners and messages are each person's own.
- An installed app remembers its template and version (`apps.template_key`, `template_version`:
  `templateVersionOf`, a hash of its screens and tables, of its scripts when it has some, and of its bot when it comes
  with one, D-148; one bot is hashed as `bot` however it's written, several as their list, D-297). `templateStatus` lists the home's apps made from templates
  as up to date, "an update is ready" or "can't tell" (made before apps remembered: matched by name);
  `updateFromTemplate` makes or completes its tables and saves the template's screens as the app's draft, answering
  the screens it had (D-130), and gives an app without a bot its template's first (`appBot`), saying so once in the app's
  Activity (`apps.markTemplate`'s `cameWith`, `changes.appBot`: "Budget now comes with Nest Egg", D-148); the
  template's other bots are asked for at each update, and one made then (`appBot`'s `made`) is told the same way (D-297). The Builder's
  `template_check` and `template_update` call them. An app's own bot introduces itself as it joins a person's chat with
  the app (`appBots.botIntroduction`, D-148).
- A template makes one app in a home, more only as copies asked for (D-141): installing one the home has an app from
  (`apps.template_key`, not retired; `apps.templateApps`) is refused, 409 `apps_template_installed` naming that app's
  slug, unless `again` (the route's body, the Builder's `template_install`), which names the copy "<template> copy N"
  and, with `fresh`, gives it the template's own tables under its own names (`templateCopies.js` `ownCopy`, its number
  kept in `apps.template_copy` for following; `canStartFresh` and `canShare` say which a template allows, refused 409
  `apps_template_fresh_unavailable` and `apps_template_share_unavailable`; summaries carry `fresh`, `share` and
  `things`, its own tables in words);
  the Templates route gives each template `inHome`, its first app's slug, which the tab shows as **In this home** with
  Open and Install another copy (after a warning that the copy shares its tables).
- An app made from a template before apps remembered which (`template_key`, 26 Nov) is linked to it by migration
  `20261214120000_apps_template_linked.cjs`: by the template its earliest "From the … template" version names (its name
  then or now), at version `linked`, so it shows Has updates; one changed since is linked as a fork; an app the Builder
  made stays unlinked.
- An app takes its template's update only when asked (D-141, D-162, `templateFollow.js`): nothing updates as the
  apps are read. Has updates (`POST /api/w/:slug/apps/:slug/template-update`, owners and admins, else 403
  `apps_template_update_forbidden`) runs `takeUpdate(slug, actor)` for an app not forked: it claims the update under
  the row's lock (moving the recorded version on) and runs `updateFromTemplate` then `publish` as the person, with no
  AI, answering `{ updated, forked }`; an update that fails puts the version back and never forks the app, so Has
  updates still offers Update (D-169's amendment; migration `20261211120000_apps_unforked.cjs` unforked the apps an
  earlier failure had marked, `unforkUnchanged`). A fork is
  refused there (409 `apps_template_forked`): the Builder's `template_compare` (`compareWithTemplate`, changing
  nothing: screens and scripts added, removed or changed, each with the app's and the template's version, compared by
  content whatever the key order, and the tables and fields it would add) comes first, then `template_update` when the
  person says yes, which is AI work, counted in Spending (the Builder's guide, `building-apps.md`). `apps.fork` marks an app forked in the transaction of a
  change not from its template: `saveDraft`, `scripts.save` and `scripts.remove` (unless `{ fromTemplate: true }`, which
  installs and updates pass), `restore`. `updateFromTemplate`, for an app not forked, also takes away in its draft each
  script its template no longer has (`removeDroppedScripts`, through `scripts.remove(…, { fromTemplate: true })`, so the
  app stays unforked), so an old version's job never runs beside the new one's; a fork keeps them, as they may be the
  person's own. `withTemplateState` adds `templateUpdate` (any app from a
  template whose version moved on) to the apps list and an app's read; App Center's tile and the app's details show
  **Has updates!** to owners and admins (`AppUpdateDialog.vue`: Update for an app not forked; for a fork, Explore the
  differences, opening the app's Builder chat with the request ready to send; a refusal is said in the server's words,
  any other failure in the dialog's own), and a note to other members. An update refused (a 4xx) explains itself; one
  that fails for the server's own reason stays a server error, never a refusal's text.
- A template's records move with its new versions (D-169, `dataUpgrades.js`): its optional `upgrades`, in order, each
  `{ id, note, steps }` (at most 20, of at most 5 steps; an id never used again), each step a `fill` (a field set where
  it's empty, to a constant or another field of the record, `where` a formula over the record's fields; with `by`, a
  link set to the linked table's live record whose `by` field holds the words of the record's `from` field, case and
  spaces around them aside, the earliest made where several do, and left empty where none does) or a `copy`
  (one record in `to` for each live `from` record `where` keeps, at most 10,000 a step, its values a `from` field's
  name, "id" or `{ value }`, links to records an earlier copy of the upgrade copied going to their copies, `markSource`
  constants on the records copied), or an `own` (a table of the template's that everyone shared made each person's own,
  each record its maker's, `data.md`). `upgradesProblems` checks them as the server starts (a problem stops it, naming
  the template, upgrade and step) against the tables the template makes and the catalog's: tables and fields that
  exist, values that fit, written tables the template's own, never a personal one copied, an own step's table with
  its Whose person field. Journal and Workouts are each person's own (`journal_entries`, `workouts` personal, the
  review's Q20) and their apps installed before take it with their update's `each-persons-own` upgrade: the update's
  tables first add the plain `whose` field (`prepareTables`, for a template table now personal that the home has
  shared), the upgrade gives each record its writer and makes the field the owner. An install onto a shared table the
  template makes personal (an app removed and installed again) runs the same own step as it installs, and so, like an
  update with upgrades, is an owner's or admin's (the Builder's `template_install` by a member: 403
  `apps_upgrade_forbidden`, before anything changes); an install that moves nobody's records is any member's. Habit tracker
  (`habits` and `habit_checks`) and Job applications (`job_applications`) are each person's own too (2026-12-02), with
  the same upgrade; a run's own steps take a table an earlier step made personal as no longer shared, so Habit checks
  follows Habits though Habits' Ticks adds it up. A bot template's own table that its app keeps personal is so too
  (`"personal": true`, made so by `tableCatalog.ensureOwnTable`), for a bot added before its app. An app keeps the ids it has run
  (`apps.template_upgrades`); an install records all of its template's; the version hash takes them only when there
  are some. `updateFromTemplate` makes its tables first (each in its own transaction, as AnyAPI gives slots in one of
  its own and the registry's reads are outside the caller's: only ever added, found by the next try), then, in one
  transaction (`gate.withTransaction`), runs the upgrades the app hasn't, records their ids, saves the scripts and the
  draft, marks the version and runs `then` (Has updates' publish): a failure rolls all of it back, 409
  `apps_template_upgrade_failed` naming the upgrade, step and why (with `strict`, Has updates', a draft or script that
  doesn't pass, or a test of the new version that fails (D-175), throws `UpdateDoesntFit`: the tests run on the saved draft,
  inside that transaction, on a practice copy of their own written in it; the Builder's own `template_update` isn't
  strict, so it saves the draft and answers `tests` for the Builder to fix, and Publish waits for them). The bot it comes with is made before that transaction (its making locks the
  home). Has updates that fails answers `{ updated: false, failed: true, warning, failure?, builder? }` (`failure` for
  an upgrade; a draft that doesn't fit, `UpdateDoesntFit` or a table's refusal, has the check's words in `warning`): the
  app is as it was, at the version it had and still following its template, and `connected().builderTakesOver` posts the failure as the person's message in the
  app's Builder chat (`apps.appChat`), which the Builder answers by itself; `AppUpdateDialog.vue` shows the warning and
  opens that chat. `compareWithTemplate`'s `data`: `emptyFields` (fields the update adds to tables with records, with
  how many and the upgrade that fills one), `unusedTables` (tables the app's screens use now and the new version
  doesn't, with records) and `upgrades` (those that will run, notes and steps in words). The Builder's
  `template_update` answers what each upgrade did, or, when one fails, `failed` and what to do next; its
  `app_data_upgrade` runs the same steps on an app's own tables (`upgradeAppData`: its draft's, live and template's
  tables written, any table the person reads copied from), all or nothing, `dry_run` undoing them with the same counts,
  for owners and admins only (403 `apps_upgrade_forbidden`).
- Installing (`POST /api/w/:slug/apps-templates/:key/install`, owners and admins, else 403
  `apps_template_install_forbidden`, "…; or ask the Builder.", or the
  Builder's `template_install`) reuses tables with the same key, adding only missing fields, or
  creates them; creates the app with the template as a draft (the install route then publishes it at once, running its
  tests, and answers `published`, or `publishError` and keeps the draft when refused, D-293; the Builder's
  `template_install` leaves the draft); optionally adds sample records
  through the gate (audited `via template`), skipping and counting ones that don't fit. A sample
  link names another of the sample's records, made earlier, by its table and values
  (`{ "sample": "contacts", "name": "Ana Ruiz" }`, so the CRM's sample contacts are in its Pipeline
  and own its deals), and a row whose linked record was skipped is skipped too. A sample is written
  for a day, its template's `sampleDay` ("YYYY-MM-DD"): before its links are made, every value in a
  date or date-and-time field (links' values too) moves on by the whole days from that day to the
  home's today in the home's time zone (`sampleDays.js`, `movedSample`; a date and time keeps its
  time), so a sample installed weeks later is as current as on the day it was written and nothing
  in it comes due at once. The catalogue's checks (`catalogueProblems`, `sampleDayProblems`) refuse
  a template whose sample has a date and no `sampleDay`, or a `sampleDay` that isn't a day, naming
  it. Nothing is removed or renamed.

## Proposing an app (D-300)

- `appAsTemplate` writes a home's published app as a ready-made app's file: its live definition by names, its tables
  split into the catalogue's (`uses`, only fields the design or its template names as an extension) and its own, every id
  back to a key, a copy's `<key>_copy_N` tables named back (`templateCopies.js` `copyNamedBack`), live scripts with their
  tests (`scripts.js` `liveScripts`), library bots only; never `sample` or `sampleDay`. An improvement keeps its
  template's key; a new app takes a free one from its name.
- `appCatalogue.js` `templateProblems` runs, for one file, every check a BotApps repository commit runs (and, when given,
  that each bot is a library bot); `catalogueProblems` uses it.
- `appProposals.js` `proposeApp`: owners and admins only (403 first), a description of 20–4000 characters, never a view
  (409 `apps_view_refused`, the preview too), the copy's
  provider (501 only when the copy turns proposing off), the file's problems (422 `apps_propose_problems`), then the
  provider's `{ url, number }` (502 in its words when it fails); one Activity entry `proposed` with the link. The app's
  payload carries `canPropose` and its latest `proposal` (index `ix_audit_events_proposed`). Routes in
  `proposalRoutes.js`: `POST …/apps/:slug/propose` and `GET …/apps/:slug/propose/preview`.
- Every copy has a provider: a copy's own `mercbot.app-proposals` wins, else `proposalSender.js` posts to
  `config.appProposals.address` (Mercbot Online's by default; `null` turns proposing off) in production only, and logs
  elsewhere, answering `{ logged: true }` (no Activity entry).
- `mercbot.apps` `checkTemplate(template)` checks any ready-made app's file as proposing does, each problem in words
  (`appProposals.js` `check`), for a copy's own proposals address taking one from another copy.
- App details (`AppDetailsPanel.vue`) offers Propose to BotApps (`AppProposeDialog.vue`) to owners and admins where the
  copy has a provider: the kind, the description, the file that's sent, and the link once sent.

## Proved by

- `tests/server/appAsTemplate.integration.test.js`, `tests/server/appProposalChecks.test.js`,
  `tests/server/appProposeRoute.test.js`, `tests/server/appProposalSender.test.js`, `tests/client/appPropose.vitest.js`

- `tests/server/appsTemplateTotals.test.js`
- `tests/server/appsTemplateTotals.integration.test.js`
- `tests/server/appsTemplates.test.js`
- `tests/server/appsTemplates.integration.test.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/appsTemplateScripts.test.js`
- `tests/server/appsCanaryTemplate.integration.test.js`
- `tests/server/appsTemplatesInstallAll.integration.test.js`
- `tests/server/appsSampleDays.test.js` and `tests/server/appsSampleDays.integration.test.js` (a sample's days)
- `tests/server/appsTemplateTests.integration.test.js` (and 2 to 4: each template's fresh copy)
- `tests/server/appsStudyTemplate.integration.test.js`
- `tests/server/appsInvoicesTemplate.integration.test.js`
- `tests/server/appsPetCareTemplate.integration.test.js`
- `tests/server/appsSubscriptionsTemplate.integration.test.js`
- `tests/server/appsKitchen.test.js`
- `tests/server/appsKitchen.integration.test.js`
- `tests/server/appsStarter.integration.test.js`
- `tests/client/templateFilter.vitest.js`
- `tests/server/appsBotTools.integration.test.js`
- `tests/server/appsStudy.integration.test.js`
- `tests/server/appsStudyJobs.integration.test.js`
- `tests/server/appsStudyPictures.test.js`
- `tests/server/appsStudyPlanAgain.integration.test.js`
- `tests/server/appsStudyCalendarScriptCalls.test.js` (Study's jobs within a run's calls, at few and many)
- `tests/server/appsTemplateScriptCalls.test.js`
- `tests/server/appsCalendarTemplate.integration.test.js`
- `tests/server/appsCalendarToday.integration.test.js`
- `tests/server/appsShopping.integration.test.js`
- `tests/server/toolbox/appsLearnToProgram.toolbox.js`
- `tests/server/toolbox/appsLlmCourse.toolbox.js`
- `tests/server/teams.integration.test.js`
- `tests/server/appsTemplateBots.integration.test.js`
- `tests/server/appsUpgrades.test.js`
- `tests/server/appsUpgrades.integration.test.js`
- `tests/server/appsTemplateRules.integration.test.js`
- `tests/server/appsHiringTemplate.integration.test.js`
- `tests/server/builderTakeover.test.js`
- `tests/client/appUpdateDialog.vitest.js`
