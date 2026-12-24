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
- `packages/apps/src/server/registry.js`
- `packages/apps/src/server/appsRuntime.js`

## Public contract

- **Apps from a repository (D-216, D-221):** with `appsCatalogue: { repository, ref }` in the configuration (a GitHub
  address only), `appCatalogue.js` reads an app's `templates/<key>.json` (raw, 512 KB at most) when an app made from it
  is opened or the apps list is read, and the repository's list when the gallery is (its first 200 apps, a longer list
  logged with how many were listed and read). An app whose version differs and
  passes every check the bundled apps pass, its bots in this server's library among them (`knowsBot`, as a proposal's),
  takes that one app's place (`useTemplate`, in place); a failing or
  unreachable file changes nothing and is logged. Has updates (`templateUpdate`) is offered only once this server's read
  of the app has finished (`known`), so a server just started never offers an app an update back to the shipped one. Reads are kept 5 minutes per server; a test copy never reads. Unset,
  `BUNDLED_TEMPLATES` are the apps. (`app_catalogues` and `app_catalogue_claims` are unused, to be dropped.)
- **Update all (D-221):** `POST /api/w/:home/apps/template-update-all`, owners and admins: each app with an update that
  isn't a fork takes it (`takeTemplateUpdate`); the answer lists each app, updated or with its problem. It and the
  single update read the repository's version of each app first and wait for it, so a server just started never moves an
  app back to the version it shipped with. One request starts updates for about 20 seconds and answers `{ results,
  remaining }`; the client asks again with the slugs it has `tried` (body `{ tried }`), which are left out.
  An app whose update fails there is named, not handed to the Builder (`takeTemplateUpdate`'s `{ handOff: false }`).
  My BotApps shows the button to owners and admins only while an app that isn't a fork has an update (`AppsHome.vue`
  `canUpdateAll`): a fork's update alone shows no Update all, only that app's own Has updates.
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

- 60 templates, one file each in `packages/apps/templates/` (D-141, D-143, D-146; D-162's amendments of 30 Nov merged
  Household bills into Bills and subscriptions, Quotes into Quotes and invoices, Bookings into Appointments, Wish list
  into Gift ideas and Packing list into Trip planner, each old file gone and its apps kept working with no update
  offered), each passing the app check against its own tables and the shared tables it `uses` (D-130),
  which installing makes with `ensureTable`; a table of its own with a shared table's key adds its fields to that
  table (Meal planner's `meal` on `shopping_wants`). Each has `glyph` (its picture, `APP_ICON_NAMES`) and `audiences`
  (`corporate`, `business`, `family`, `personal`), optionally `needs` (what it needs switched on: its words, on its
  card, in the install notice and in the Builder's answer, say which an owner's or admin's install switches on with it
  and which they switch on in its Logic tab, `tests/server/appsTemplates.test.js`) and `scripts`. Contacts, To-dos and CRM are built on the
  shared tables; Gift ideas' wishes on `list_items` (data.md), filtering on its `kind`; Shopping and Meal
  planner on Shopping's `shopping_*` tables (D-166). Contacts and To-dos are every home's starter apps (data.md).
  Canary (urgent email, D-136) checks the home's Gmail every hour (`check_mail`): what arrived in each Gmail inbox
  since the position it keeps for it (`canary_mailboxes`, `mail.arrived`, D-256), page after page, the inbox checked
  longest ago first, at most 5 pages a run and no more pages once it has 50 to judge, the rest read next run from where
  it stopped (an inbox seen for the first time starts now; a failed run keeps nothing, its positions too); each unread
  message is kept once, matched by its id among those it already keeps however many that is, and judged by the main
  bot in one batch (`ai.work`, 2026-12-12: Gmail's search it used before answered only the newest 10 a mailbox);
  `judge_again` sends up to 50 without a verdict, and `draw_it` draws a canary for one.
- `templateSummaries` answers each template's `icon` (its glyph), `audiences`, `abilities` (lines, board, calendar,
  timeline, public, sends, from its definition: a part of that type or a records piece of that kind, 2026-12-11), `needs`, `bots` (the library bots it comes with, in order, D-297) and `bot` (the first, or null, D-148, which a copy's first-run picker reads), and the runtime's `templateSummaries` adds `botNames`, their names from the bots' `mercbot.app-connected` `botName` (D-296), which each card shows as "Comes with Chorus", "Comes with Chorus and Herald" or "A, B and C"; the Templates tab filters by kind of use and searches
  (`templateFilter.js`), both kept in the address, and a list that couldn't load says so in the tab with Try again,
  never that no template matches; the Builder's `template_list` filters by `audience` and `search`
  and answers `{ key, name, description, audiences, needs, comesWith }` (`comesWith`: its bots' library names, joined the same way).
- A template's `scripts` are saved into the new app's draft before its definition, as the person installing it, their
  tests run (D-139), errors under `scripts.<key>`; on update too, where a script the app's draft has already, exactly as
  the template has it, is kept as it is, neither tested nor saved again (`scripts.saveAll`'s `unchanged`); the scripts it
  saves go to the draft together, their rows read, made, changed and audited a statement each however many
  (`scriptDrafts.saveAll`). The fields a table lacks are added together, one change per table however many
  (`registry.addFields`). Roll-up fields are added once every table exists, a table's together too: those adding up
  other fields first, then those adding up roll-ups (D-143).
  Quotes and invoices (its invoice lines and its quote lines), customer orders, supplier orders and work orders bring a
  rule keeping each line's amount or line cost (quantity × price) and a `total` roll-up summing it (Customer orders'
  `order_lines_amount` also fills a line's empty price from its product's, one read of the product, and refuses a line
  with no price on either, "Sample has no price: type this line's price, or give the product one."; a line changed to
  another product at the price it had takes the new product's, when that has one, as an edit's record holds its earlier
  values and its price is never empty, so a price typed in equal to the earlier one is taken for it; its Unit price is
  optional, in apps installed before through the upgrade `unit-price-optional`, D-234's and D-169's amendments). Pocket
  money's children carry two roll-ups of their money moves, `money_in` (all but Spent) and `money_spent` (Spent), so its
  Children list is the children's own records, a page at a time, each balance `money_in - money_spent`, with no script
  paging through them (D-334); a child's page offers Pay this week's allowance only while no Allowance move of theirs is
  dated this week (from Monday), so it never pays twice. Members and renewals, New starter onboarding, Customer orders, Purchase requests,
  Pet care, Policies and reviews, Projects, School and activities, Family recipes and Staff rota give their statuses' and categories' tones and colours
  as their choices' looks, their due dates in words and bands with `dateWords` and `dateBand`, with no formula of their
  own for either; Staff rota's and Room bookings' day headings say Today and Tomorrow with `dateWords` (D-334); Customer orders, Purchase requests, New starter onboarding, Projects and Asset register
  start a status at New, Requested, Preparing, Planned and In use (`default`), and their upgrades `orders-new`,
  `requests-requested`, `starters-preparing`, `status-planned` and `status-in-use` mark the records saved without a
  status so; Appointments, Expense claims, Suppliers and orders and Jobs and work orders start theirs at Requested,
  Draft, Draft and Booked, so a record without one is offered its default's moves. An accepted quote's
  Make the invoice (`invoice_from_quote`) makes a draft invoice with the next number, due in 30 days, with the quote's
  lines (D-162's amendment), links the quote to it (`invoice`, a one-to-one link) and says what it made ("Made INV-1042
  from this quote, as a draft: check it, then move it to Sent."): the button shows while that's empty, and a quote
  already invoiced is refused, naming its invoice ("This quote is already invoiced, as INV-1042.").
  Apps made before take the link empty. A button's run makes at most 50 record calls, so a quote with more than 45
  lines is refused before anything is made ("This quote has more than 45 lines, too many to make its invoice at once.
  Make the invoice by hand."), never half invoiced. The next number follows the highest among the newest 100 invoices by
  issue date: one numbered higher but issued earlier may hold it already, and then nothing is made and the script says so
  ("INV-2100 is another invoice's number already, so this quote's invoice wasn't made. Make it by hand, with a number no
  invoice has."). Expenses, trips, car log, pet care and habits bring roll-ups over stored fields. A roll-up adding up
  another roll-up is added after it (D-143). A totals query's `where` sees only its own table's fields, so a line never
  sees its order's status nor an expense item its claim's: Customer orders' Summary charts "Units ordered by product"
  (every order's lines, cancelled ones too, where Orders each month leaves cancelled orders out), and Expense claims'
  Spending says "every claim" on its charts and totals, adding up drafts' and rejected claims' items too, what was spent
  (`appsTemplates.test.js`).
- **What other templates keep to (reviewed 2 Dec):**
  - A tick that changes a date keeps the dates it replaced, so its Undo (unticking) puts them back: Pet care's
    reminder tick clears its next due date and keeps it in `due_before`; Bills and subscriptions' tick, on the list or
    a bill's Paid, keeps `paid_before` and `due_before`; Home maintenance's tick or a job's Done today keeps
    `done_before` and `due_before`, and its Undo puts the due date back only while the job's date is the one a tick
    today set, so unticking a job whose done day was typed in with Edit keeps its next date (2026-12-16). A one-off bill (`Once`) ticked paid before its due day is due that day instead
    (`next_after`), so it leaves Bills at once and never comes back as late; its due day stays in `due_before` for
    Undo (2026-12-11).
  - A chart over a calculated field reads a bounded window, as the gate works such a sum out from at most 5,000 records
    (data.md): Daily takings' "Takings each month" covers the last two years; Purchase requests' "Spend by status" what's
    still open and what was asked for in the last twelve months (`requested_on`, Asked on, set as a request is made; one
    with none counts only while it's open) (2026-12-11).
  - More rules keep a record's own dates and counts right however it's written (2026-12-11, each template's own
    integration test): the Staff rota's `shift_times` refuses a shift that ends before it starts ("A shift ends after
    it starts: for a night shift, set its end on the next day.", which the End field's hint says too) and Projects'
    `project_dates` one that ends before the day it starts; Daily takings' `one_cash_up_a_day` refuses a second cash-up
    of a till on a day it's cashed up ("This till is already cashed up for that day: open that cash-up to change it.")
    and fills `till_day` (Till and day, unique), so of two at once the gate keeps one, its upgrade `till-day-keys`
    filling it for cash-ups made before (empty where a till was cashed up twice a day; such a cash-up changed on its own
    day stays without it while the till's other cash-up that day is there, and takes it once it's the only one); Jobs
    and work orders counts a part with no quantity as one, and its `dates_in_order` refuses a job that finishes before
    it starts ("A job finishes on the day it starts or after it: check its start and finish dates."); Stock's Running low lists what's run out (0 or no quantity) whatever its reorder
    level; Training records' `expiry_from_course` fills an empty expiry from the course's Valid for (the month's last
    day where it's shorter), and moves the expiry it worked out when the record's day or course is corrected (one typed
    in stays), clearing it when the course is corrected to one valid for no set time, and the watching job `mark_renewed` marks a person's earlier records of a course Renewed
    (`renewed`) when a later one is added, which leaves them off Expiring or expired; it takes each changed record's
    person and course as its watch passed them, so a later record changed and put away before it runs gives the course
    back to the earlier one. A watch passes no earlier values and isn't set off by a put-away alone, so a later record
    only put away, or moved to another person or course, leaves the earlier one Renewed until one of that person's
    records of the course is next saved. Family health's watching job `mark_followed_up` does the same for a person's
    earlier health events of a kind (`followed_up`), which leaves them off Coming up and Due. A watching job told of more
    changes than the 100 a run gets (`input.more`) says its run is unfinished, naming what that leaves undone. Records
    made before keep what they had: an old cash-up or part, a certificate renewed or a visit followed up before,
    changes when it's next saved.
  - A rule keeps what there's one of, in one read a save, however the record is written: Habit tracker's
    `one_tick_a_day` refuses a second tick of a habit on a day it's ticked ("This habit is already ticked for
    that day: each habit is ticked once a day."), and Room bookings' `no_double_booking` a booking of a room at a time it's
    booked (back to back is fine: "This room is already booked at that time, for <title>: pick another time or another
    room.") and one that ends before it starts (`appsTemplateRules.integration.test.js`). Two saves at the same moment
    can each pass the read before the other is written: Habit tracker's rule also fills the tick's `habit_day`
    (Habit and day, "<habit id>:<day>", unique among the person's ticks), so the database's unique key (data.md)
    refuses the second; its upgrade `habit-day-keys` fills it for ticks made before, a key fill (data.md), leaving it
    empty where a habit was ticked twice a day (such a tick changed on its own day stays without it while the other is
    there, as Daily takings' cash-ups do). Its `check_in`, finding the tick a second tap at the same moment made, says
    it's done rather than failing, and a habit put away (read live) says "That habit is no longer there." and takes no
    tick; `today_habits` lists every active habit, a page (100) at a time (`appsHabitsTicks.test.js`, 2026-12-16).
    Room bookings' overlap is held by its table's `noOverlap` (D-334, below), so two saves at once never both get in.
  - A person field that says whose a record is stays the acting person's (`actor.for`) unless an owner or admin names
    someone else (D-140 amended 2026-12-23): Study's and Learn to program's `learner_is_its_maker` (a course's Learner,
    Made for) and Room bookings' `booked_by_its_maker` (`appsTemplateAccess.test.js`).
  - A table a template keeps to the home's owners and admins says `access: "managers"` and is made so (D-138 amended
    2026-12-23): Staff records' `staff_private`, Hiring pipeline's `job_openings` and `candidates`; the template check refuses
    another access. Leave requests and New starter onboarding are the home's, as members ask for time off and tick their
    own steps, and their descriptions say an owner or admin narrows who sees them. An older home's open table takes the
    template's access with an owner's or admin's update, once (D-138 amended again 2026-12-23).
  - Rules keep a record's own dates right however it's written (reviewed 11 Dec, `appsTemplateRules.integration.test.js`):
    Leave requests' `dates_in_order` refuses a request that ends before it starts ("A request ends on its first day or
    after it: check its from and to dates."); Plant care's `next_water_follows` sets a plant's next watering from its
    last one (at its learned pace, else Water every) as it's added with its last watering, and when that or Water every
    is changed by hand, keeping the next watering a save sets itself (`watered`, `not_watered`); a plant never watered,
    or whose last watering is cleared by hand, needs water now. Mark as watered's Undo (`not_watered`) takes back only the
    watering that made the plant's last watering: one set by hand leaves the older watering alone and says so ("Fern's
    last watering was set by hand: change it with Edit."). Members and renewals' Renew moves a renewal on a plan's period
    from its date, or from today when that is still past, offered only while one is due (a Lapsed member, or an Active
    one renewing within the month or, but for Life, with no date), so a second press never moves it on twice, and
    Renewing soon lists every active member but Life ones due within a month, those late however late, as nothing makes
    a member Lapsed by itself; New starter onboarding's starter page says "7 days ago" and "Started …" once they've started,
    never "late"; Job applications' Next steps leaves out closed (Rejected, Withdrawn) applications; Pet care lists
    every overdue reminder (Due soon, Care, a pet's Coming up) until it's ticked; Goals and key results shows a key
    result with no current value yet at 0% (its screens' chips too, as an update keeps an app's own `progress` formula).
    Each is in the template's own tests.
  - Learn to program keeps one progress in a lesson and one answer to a question per person (`prog_progress.lesson`,
    `prog_answers.question` unique, per person, D-218; for apps installed from now on, as an update adds no check to a
    field it has), and in Make your own LLM one learner record a person and one piece of work in a lesson for each
    language (`llm_learners.slot`, `llm_work.slot`, unique per person, 2026-12-12); a second tap at the same moment
    finds the record the first made rather than failing with the key's refusal (`open`, `carry_on`, `answer`,
    `llm_start`, `llm_open`, as Study's `answer` and `finish`); `llm_open` opens only the course's own lessons (a key of
    its own, so "constructor" is no lesson); `llm_train` reads at most 3 books a run (`docs.text`'s limit), so a fourth
    learner pressing Train my model at the same moment is Problem, asked to press it again, never told their book couldn't
    be read; `build_course` makes at most the 10 lessons Coach is asked for; and `put_away_progress` puts away
    everyone's progress in the lessons a new plan put away, as Study's `put_away_lessons` does, within its 200 calls,
    saying how many it left. Courses' lessons done (`my_courses`) counts the person's done progress only in lessons the
    course still has (the person's lessons done by lesson, a call for each 100, then which of those aren't put away, a
    read for each 100), and a course's page counts done only the lessons it shows (its `done_of`), so progress a run had
    no room to put away never shows "12 of 10".
    As Study's do, `plan_course` plans at most 30 courses a run (a run's changes are at most 100, and each course planned
    takes 3 record calls, 4 when Coach can't take the work) and `build_course` reads the batch's courses, units and
    lessons once each, a hundred a read, counts each course's writes before making them and builds the courses that fit
    its 200 record calls; a course past either is put to Problem saying to press Plan again ("I planned the other courses
    asked for with it first: …", "I built the other courses planned with it first: …"), so a batch past a run's room
    never fails whole and leaves every course Planning (`appsLearnToProgramData.test.js`).
  - The Publishing desk's posts copy their channel's brand, kind, family and limit as they're saved, and an approved
    post (Queued, Typed in, Failed or Posted) whose words, picture, link or channel a bot changes goes back to Draft for a
    person to approve again (its time or notes, or a person's change, leave its status; D-66 amended 2026-12-12,
    `appsPublishingDesk.test.js`), and a post out, typed in or queued again after it failed no longer keeps what went
    wrong; its sample names no date, weekday,
    month or holiday, as its dates move by whole days to the install day (D-220 amended 2026-12-12);
    a bot's change to a channel's handle, address, how, who posts, brand or kind sends its Queued and Typed in posts back
    to Draft (`posts_reapproved_on_channel_change`, watching those fields, by `byKind`; D-66 amended 2026-12-23), and
    meanwhile `due_now` hands out none of them, as the channel's rule `channel_reapproval` ticks its Posts to approve
    again (`reapproving`) until the job clears it;
    `posts_follow_channel` and `posts_follow_kind` (watching a channel's brand or kind, a kind's name, family or limit)
    save its posts not yet out again a page at a time within a run's 200 calls, a queued one that no longer fits
    keeping its old details, counted in the run's note. Approve all (`approve_story`) keeps a draft the post rule
    refuses (its channel's kind changed since the post's copy) as a draft, with the rule's words, and queues the others
    (2026-12-16, `appsPublishingDeskLive.integration.test.js`). Insights' This week lists the screen's own `data.week`, so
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
    lessons still Writing whose text is in, those waiting longest first (by id), so rewriting lessons in a course many
    people took never fails whole. A run that writes none puts away as much of the first such lesson's progress as its
    room allows (it starts fresh anyway), saying how much in its note, so a lesson whose writes never fit one run, as
    one about 180 people took, is written within a few runs rather than staying Writing.
  - Hiring pipeline keeps its roles in `job_openings` (Shortlist's table, under Roles: each role's page lists who
    applied for it) and links each candidate to theirs (`opening`, Role), with `applied` and `next_step` dates for
    Shortlist's weekly status; its upgrade `roles-as-openings` linked the text roles of apps made before to the opening
    of that title, and a role with none stays in `role`, shown on the candidate's page as Role as written and, where
    no opening is linked, above their name on the pipeline's lists (2026-12-11).
  - Budget's month (`month_categories`) reads its spending categories (income left out in the query) a page (100) at a
    time and adds up each page's spending on its own, every group (`all: true`), as a where's list of ids holds at most
    100 (D-166), so a home with more has every one with what it spent; money out is anything not marked In, as its list shows it ("−"), in This
    month, a category's page and By month (2026-12-11).
  - Study's jobs work within a run's limits: `read_book` reads at most 3 files a run, its parts in one batch of at most
    100 for the bot, in 200 record calls, a book's earlier parts put away in one call and its new parts made in another;
    `plan_course` sends one batch, draws at most 5 covers and makes 200 record calls, reading the batch's courses, books,
    parts, units and lessons once each, a hundred a read, however many courses it plans (as `build_course` does);
    `build_course` counts each course's writes before making them and builds the courses that fit beside the others. A
    book or course that doesn't fit is put to Problem with a note saying why and what to press ("I read the
    other books added with it first: press Read it again to read this one.", "I planned the other courses asked for
    with it first: press Plan again to plan this one.", "I built the other courses planned with it first: press Plan
    again to build this one."), so none stays waiting. Plan again is on whatever the course's state (the quality pass,
    6 Dec): it sets the course to Problem, then Planning, so `plan_course` plans one stuck planning again, and a writing
    whose AI work failed after its lessons were queued (the course left at Writing) is planned again, the lessons still
    waiting sent to be written again (one still being written may be written twice), as its notice and confirmation say
    (`appsTemplates.test.js`).
  - Event sign-ups' public page and sign-ups take only the events it opened for sign-ups (`events.signups_open`, its own
    field on the shared table; visitor rows `status == "Confirmed" && signups_open == true`): Confirm opens them
    (offered on a planned event, or one with no status: the shared events' moves take a cancelled or done one no
    further than Planned or Cancelled), Cancel event, Close sign-ups and Open sign-ups set it, and the page says when visitors don't see the event. A
    linked calendar's sync brings every event in Confirmed, so Confirmed alone published the home's real calendar; the
    upgrade `signups-open` opens the confirmed events no linked calendar keeps (a fill's `unlinkedBy`:
    `calendar_events.event`, `dataUpgrades.js`), leaving synced ones closed (2026-12-11,
    `appsPublicTemplatesFence` and `appsEventSignupsTemplate` integration tests).
  - Family calendar's Coming up and Event sign-ups' Events keep a plan or event with no start yet, after the dated ones
    (Coming up's No date), as an order comparison leaves an empty date out (D-205; 2026-12-11). Customer feedback's
    notice to the owners names a topic only when one was picked ("New feedback: …"), and IT helpdesk's line a priority
    only when it has one, never a stray dot.
  - Contracts and renewals keeps each contract's notice date, its end less its notice in whole days, as it's saved
    (`notice_on`, the rule `notice_date`; its `notice-dates` upgrade fills it in on the contracts made before, a fill's
    `daysBefore`), and with it the day to act by (`act_on`, Act by: the notice date for an active one that renews by
    itself, its end for the rest, one marked Ending too, whose notice is given; its `act-dates` upgrade fills it in
    alike, and one marked Ending before takes its end when it's next saved). Ending soon lists only what's still to act on: an
    active contract not yet ended whose Act by is today or in the next 120 days (its end, or for one that renews by
    itself its notice date), and one marked Ending whose end is, sorted by Act by, the date its chip shows (an Ending
    one's chip its end; 2026-12-12, D-169), so one with long notice is
    there before notice is due, and one that ends isn't put ahead by a notice date that asks nothing of anyone. One that
    renews by itself and whose notice date has passed moves to Renewing by itself when it renews in the next 120 days,
    sorted by its end date, its chip the day it renews ("Renews 31 Jul") rather than a "Notice by" already gone; one that
    renews later is in neither. Chores and points' Approve makes a chore that repeats come back: the next
    one, To do, a day (Every day) or a week (Every week) after it was due, made by the
    action script `make_next`, which reads the chore live and makes it only while the chore is approved, repeats and has
    no live chore after it yet, so pressing Approve again on a page still showing it done makes none, and two grown-ups
    approving it at the same moment make it once: a chore's After and Due are unique together (the update adds them
    where no two chores share them yet), so the second's make is refused and it finds the first's; taking the
    approval back (the tick's Undo, Mark as not done) takes it away through `drop_next`, unless it was done already. A
    chore's Edit form has no status field, so approving always goes through Approve (or Waiting for an OK's tick), which
    makes the next one (2026-12-12, D-66).
  - Contracts and renewals says "Notice by …" and warns "Give notice by … if you don't want it to renew." in the 60
    days before only for an active contract that renews by itself; one that ends or rolls on shows when it ends.
  - Staff records' private details page sits under Private (its Up and its navigation item).
  - Asset register's Warranty ending leaves retired assets out (they're under Retired); Contacts' tick of a to-do on a
    person's page sets `done_on` and its Undo clears it, as To-dos' own does (2026-12-11, the apps*Template.integration
    tests).
  - No record leaves every screen: what a list leaves out waits in a closed list, as Assets' Retired (D-234's
    amendment, 2026-12-12): Policies and reviews' Retired tab; Purchase requests' Declined beside To approve (their
    pane below the list on a phone), whatever its total, the latest asked for first; Reading list's "Put down or read
    earlier" under Finished lately (put down, finished over a year ago, or finished with no day); its Your year charts
    and adds up the same twelve months, this one and the eleven before. Each list reads the
    same with many more such records. Likewise (2026-12-12, the apps*Template.integration tests): IT helpdesk's
    Resolved and Customer feedback's Followed up, each in its screen's pane, now below the list on a phone, the latest
    first; Bills and subscriptions' Paid one-offs beside Renewing soon (a one-off bill paid, early or late), whose page
    says Paid and the day, never "N days late". IT helpdesk's Resolved each week counts only resolved tickets (the open
    ones made a "(none)" point of their own), over the last twelve weeks. A chart by week opens on a Monday (Workouts,
    Habit tracker, Timesheets, Content calendar and IT helpdesk twelve weeks back, Daily takings 26), and Budget's and
    Car log's charts by month start on the first of the month eleven months back, so the oldest point is never part of
    a week or month (`appsTemplatesWorkedOut.test.js` refuses a week chart counted back from today). Trip planner's `dates_in_order` refuses a trip that ends before it
    starts ("A trip ends on the day it starts or after it: check its start and end dates."), as Projects' rule does.
  - Appointments tells a client their request is in and "shows as confirmed here once we've confirmed the time" (the
    request's email says it will be confirmed soon; confirming marks it Confirmed on their appointments and sends no
    email), and Visitor sign-in tells the visitor "We've let the office know you're here." while the home's owners and
    admins are notified. Contact form tells them of each new enquiry ("New enquiry from Rosa", its form's `onSubmit`,
    once notices are switched on: D-137, D-234's amendment). Appointments' Booking page lists only the bookable
    services, to members as to visitors, whose read of services has `bookable` for it (D-66; `appsPublicTemplatesFence`).
  - Car log's notices name what's due and when in dateWords' words (D-334: "Service in 12 days.", "Insurance renewal
    tomorrow.", "Tax 3 days late.", "… with no date."); Suppliers and orders says a late order "was expected yesterday" or "N days
    ago", and with no suppliers says to add each one it orders from (Suppliers adds an organisation tagged "supplier").
  - The ready-made apps on the parts D-334 gave them (2026-12-22): Appointments', Asset register's, Budget's, Car log's,
    Chores and points', Contact form's, Contracts and renewals', Expense claims', Event sign-ups' and Publishing desk's
    own choice fields carry their values' looks (a status's tone, a kind's colour), which their chips and avatars take,
    with no tone or colour formula; their lists group by `dateBand` (Overdue, Today, This week, Later; Calendar's
    Upcoming heads tomorrow's events Tomorrow, before This week) and say a date with `dateWords`, a past event's or
    appointment's page its date; a status saved empty is filled in by the update (Appointments' Requested, Contact
    form's New, Chores' To do, Expense claims' Draft, Event sign-ups' events Planned, but those a linked calendar keeps:
    `fill` upgrades), so its chip shows it, and a new event with none is Planned (the shared events' default). A chip
    whose words are empty isn't drawn. Contacts' People chooses Everyone or Only mine with a segmented part.
  - Totals count what the lists show (2026-12-16, each template's own tests): Gift ideas' Spending leaves out ideas,
    one with no status too, as its lists show one with none as an Idea (a filter's `!=` finds empty fields, D-205);
    Event sign-ups marks a sign-up saved with no status Going (the rule `signup_going`, its upgrade `signups-going`
    marking those made before), so an event's Going counts every sign-up its lists show as going; Quotes and invoices'
    Invoiced each month counts sent and paid invoices, never drafts.
  - Family health and Pet care say an age under a year in whole calendar months (`months_old`, counted with
    `addMonths`), never days over 30: a baby of 363 days is 11 months old (2026-12-16).
- **What templates say (the Quality pass, D-220):** an empty list says where to add a first record, a list a filter or
  search emptied says nothing matches, and a missing value shows as "—", never a stray dot, zero or blank. Home
  maintenance's tick of a one-off job clears its date, so it's never overdue, and lists it as Done under No date;
  Content calendar's samples are Drafts, never due at install; Orders and Suppliers and orders are titled and searched
  by order number. Learn to program says a plan or explanation Coach couldn't make, with Plan again, and shows a lesson
  Coach couldn't write or fix, or that fails its own tests, as Problem with why and Write problem lessons again, never waiting for ever.
  A batch Coach never answers (it failed after it was queued) leaves a course planning or writing: Plan again shows on
  every course not Ready, each notice saying to press it when it seems stuck, and `build_course` sends the lessons it
  keeps that are still waiting for Coach to be written again (one still being written may be written twice); a model's
  training the computer refuses (busy, the server shutting down) is Problem with why, so Train my model works again,
  and its earlier model, still on the record, can still be talked to; a lesson the computer refuses to check is Problem
  saying so, for Write problem lessons again; a course whose lessons are all checked but none ready is Problem, not
  Ready, and its learner's chat says which lessons couldn't be written or checked and which failed their own tests
  (2026-12-12). A lesson put away by a new plan says so when opened, and Courses
  (`my_courses`, the home's courses: D-159 amended 2026-12-12) reads every course a page at a time (2026-12-11,
  `learnToProgramStates.test.js`), each with its lessons and those ready from its own roll-ups and the person's lessons
  done counted for each page's courses, every group (`all: true`), as a where's list of ids holds at most 100 (D-166;
  2026-12-12).
- **The ready-made apps' open questions, answered (the user experience pass, D-234):** Customer orders marks a shipped
  order as delivered from its page; Assets lists the retired ones under Retired, where Move to In use brings one back; Leave
  requests lists declined requests still to come under Declined, where Move to Approved takes one back, and counts working days (Monday to
  Friday); Job applications shows Closed under its list on a phone; Contacts calls someone due a catch-up at 60 days
  everywhere; Suppliers and orders adds a supplier on Suppliers; Contact form's message is long text (for new
  installs); Family health keeps family members under Family; the Publishing desk's Queue says when there are no
  channels yet; Hiring moves a candidate to Rejected from any open stage; Meetings' actions open with their status, so one can
  be Dropped; New starter onboarding moves a starter into the first month; Trip planner's money is what the plan costs
  ("planned"); Quotes and invoices titles invoices by number. Each is in `tests/server/appsTemplatesAnswers.test.js`.
- On the platform's own parts (D-334): Staff records, Bills and subscriptions, Suppliers and orders, Daily takings,
  Training records, Trip planner, Visitor sign-in, Films and shows, Jobs and work orders and Workouts colour a status,
  kind, crew, till, category, purpose or effort by its choice's look, never a formula naming each value, and their
  chips and avatars read the field itself; an upgrade of each (`status-active`, `status-draft`, `status-dreaming`,
  `status-want`, `status-booked`) fills an empty status with the one its old formula showed for it. Bills and
  subscriptions, Suppliers and orders and To-dos say a date with `dateWords` and head a list by `dateBand` (Jobs and
  work orders' open jobs under Overdue, Today, This week and Later; Trip planner's countdown says a trip's start in
  its words); Staff records' directory searches name, job and email and narrows by department; Stock's item counts
  with a box's − and +; Study's lesson text is Markdown and its question a callout, with no CSS of its own
  (`tests/server/appsTemplatesOwnParts.test.js`).
- **Moves and table rules (D-334, D-169's amendment of 2026-12-22):** the ready-made apps step a status or a stage
  through its choice field's moves, which a record's page offers ("Move to Paid"), never buttons each setting it:
  Appointments, Asset register, Contact form, Contracts and renewals, CRM (leads and deals, the shared tables' own
  moves), Event sign-ups' sign-ups, Expense claims, Family calendar (the shared events' own, which refuse no move the
  calendars' layer makes), Customer feedback, Gift ideas, IT helpdesk, Hiring pipeline, Health and safety incidents, Job applications, Leave requests, Members
  and renewals, Goals and key results, New starter onboarding, Customer orders, Projects, Purchase requests, Quotes and
  invoices, Reading list, Staff rota, Suppliers and orders, To-dos (the shared table's, any status to any), Trip planner,
  Films and shows and Jobs and work orders. A move stamps the day it was made where a button dated it (an invoice's
  Paid on, an application's Applied on, a book's Started and Finished, an order's Ordered on, a claim's Submitted, a
  ticket's Resolved on, a to-do's Done on, the moment for a date and time); a rule does what a move can't: whoever
  approves a claim or a purchase request is its approver, a ticket moved to In progress with nobody on it is the
  mover's, IT helpdesk's rule clears the resolved day of a ticket reopened, Quotes and invoices' (`invoices_paid_on`) an invoice's
  paid day once it moves back from Paid, and To-dos' (`reopened_not_done`) a to-do's done day once it leaves Done; only an
  owner or admin names or clears a claim's approver, or changes an approved or paid claim's claimant
  (`claims_decided_by_approver`), and Expense claims' moves to Approved, Rejected and Paid are kept to owners and admins
  (`by`), so a member's claim page offers none of them. A rejected claim's Submitted is theirs too, by the rule, but a
  move is kept to roles by the value it goes to alone and a draft's Submitted is the member's, so a member is still
  offered it there and the rule says why it's refused. Customer orders cancel from New, Paid or Packed, Job applications withdraw from any
  open stage, and a sent quote moves to Expired (and back to Sent). Chores and points' status has moves too
  (approved only by a grown-up), while its buttons stay, as Approve makes a repeating chore's next one. Content calendar's posts keep Approve and Mark as posted: Typed in and Failed are the publishing bot's results
  and its rule sends a changed approved post back to Draft, steps a record's bar would offer people as moves; Study's
  lessons keep Rewrite it and Put this lesson away, as a lesson's status is its writer jobs'. Room bookings
  holds a room to one booking at a time (`noOverlap` within the room) and a booking to ending after it starts; Staff
  rota, Projects, Trip planner, Jobs and work orders and Leave requests hold their dates in order (`checks`); Daily
  takings holds a till to one cash-up a day and Habit tracker a habit to one tick a day (`unique` together). Each rule
  script they had stays, for a home whose records broke its rule before the rule came, where an update leaves the
  table's own rule out (`rulesLeftOut`). The shared tables' choices carry their looks and moves in the catalog
  (`catalog/*.json`), brought to a home's shared table made before them (`tableCatalog.js` `ensureFields`, D-130).
  `tests/server/appsTemplatesNoBodges.test.js` finds none of the bodges D-334 named in any of them, but those it names
  as allowed, each with its reason (`tests/server/appsTemplateFieldLooks.integration.test.js`); `appsTemplates.test.js`
  runs every template's screens through the save check as a Builder's own (so none holds a pair of record actions shown
  by opposite conditions: a yes/no is set on its Edit form, its forward action keeping Undo), and `appsTemplatesMovesReach.test.js` holds
  every choice of a field with moves to one a move reaches or a start value.
- Study (D-143) shares `books` with Reading list (its own `contents_status`, `contents_note`, `file`), adds
  `book_parts` and its own `study_courses`, `study_units`, `study_lessons` and `study_questions` (with the personal
  `study_progress` and `study_answers`), brings 24 scripts (jobs reading a book in parts, planning a course, building
  the plan with lessons kept by title, planning and building a unit added by hand, writing lessons, making their quizzes and putting lessons and books away; the rule
  keeping a part's heading; the formula function `time_left`; the sources `my_courses`, `up_next` and `quiz_choices`;
  and the buttons `answer`, `draw_picture`, `finish`, `next`, `retake`, `move`, `remove_unit` and `carry_on`) and its
  own `style`, and needs AI. Its course page counts lessons as they're written with a rough time left (`time_left`).
  A course's lessons go by their unit's place, then their own (`next`, `up_next`, `carry_on` and the course page's next
  lesson, each reading the whole course a page at a time), so `move` swaps two units' places without renumbering their lessons, and a lesson added comes after its
  unit's last (`last_lesson`, a roll-up), and a unit added after the course's last (`last_unit`, a roll-up, so one put
  away never leaves two units in one place); a unit added has its lessons planned by the app's bot: Add a unit makes it
  Planning (`study_units.status`, with its `note` and `plan`), `plan_unit` asks the bot for that unit's lessons alone
  (one batch, at most 25 units a run, the rest put to Problem saying to plan them again), from the course's goal, level
  and title, its other units and their lessons (not to be taught twice) and the book's parts, as `plan_course` asks for
  a course's, and `build_unit` makes the bot's `LESSON:` lines (at most 6, as many as the course's 100 have room for;
  at most 16 units a run, the rest of its batch of 100 put to Problem, so its 200 record calls always fit) into lessons
  after the unit's last, Writing, so `write_lessons` writes them, then marks the unit Ready; a unit no
  longer Planning is never built again, so a late answer makes no lessons twice. The unit's page says while its lessons
  are planned (its lesson list and empty line hidden until one shows) and, when planning failed (the bot couldn't, the
  plan came back in a shape it can't use, the course is full, or the run had no room), why, with Plan its lessons
  again (Problem, then Planning, as the course's Plan again, so one stuck planning is planned again too); a unit with
  no lessons and none coming (a plan's unit whose lessons were put away) says to add one with Add a lesson. The course
  and unit pages read a page (100) of the course's lessons, so a
  unit's Add a lesson refuses a course's 101st, its dialog staying open ("This course has 100 lessons, as many as a
  course holds: put one away to add another."), counted by the course's `lessons` roll-up, which leaves out a lesson put
  away once `put_away_lessons` has put its record away (a plan's lessons, at most its 30: `build_course` makes the first
  30 a plan names, as Learn to program's its 10; bots' writes aren't held to it); `remove_unit` puts away 40 lessons a press and says to press again for the rest, the unit put away with the
  last. A unit's page reads the person's progress in its own course (its `course` param). A person has one progress in a
  lesson and one answer to a question (`study_progress.lesson` and `study_answers.question` unique, per person, D-218,
  for apps installed from 11 Dec, as an update adds no check to a field it has), so two taps at once never count an
  answer twice, the second finding the first's record rather than failing (2026-12-12); `answer` reads its question and
  lesson live, so a question of an earlier quiz, put away as its lesson was written again, says "That question is no
  longer there." and takes no answer, and `answer` on a question whose lesson was put away (its record or its status),
  and `finish` on a lesson being put away, say "That lesson is no longer there.".
  Learn (its home) opens with Carry on, naming the lesson `up_next` finds (the first not done in the course the person
  last finished a lesson in, else in the newest; a course put away or archived passed over, each read live) and opening
  it (`carry_on`), shown only when there is one; then
  Courses, cards from `my_courses` (the home's courses not archived, newest first, with the person's lessons done and
  stars won, D-159 amended 2026-12-12; every course a page at a time, the lessons done and stars counted for each page's
  courses, every group (`all: true`), as a where's list of ids holds at most 100 (D-166), 2026-12-12,
  `appsTemplateScriptCalls.test.js`;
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
  section, added, done, bought on, removed) and `shopping_purchases` (item, shop, amount, bought on, and `want`, the list row a tick bought), and `list_items`
  for the old list. Its tools are scripts its screens run too: `to_buy` (the list, then what `every` over purchases says
  runs out within two days, all of it, what's on the list left out in the query itself, as `shop_run`, `shop_route` and
  `add_running_low` read it; things taken as stopped, long overdue and so among the soonest due, are left out of the next read,
  at most 5 reads, each list of them at most 100, so they never hide what runs out behind them (2026-12-11); past the
  last read's 100 soonest due, with the 100th still due, a last row says more is running low, and the list a line),
  `shop_run({ shops })` (each thing at its first choice of the shops, then what
  they miss, each with the shops that sell it in its order of preference, `elsewhere`, shown as "Sold at …"; the bot,
  told someone is at one shop, asks it for that shop beside `shop_route`, so it says where to get the rest), `shop_route({ shop })` (`route.order`, areas from the farthest from the tills, then areas without a
  distance, unplaced after; then what was got at that shop today, "Got here today") and `add({ text })` (writes; "2
  milk", "2x milk", "milk x2", a new name a new item; a number joined to a name, "7up", is the name; a weight or volume
  before a name, "500g mince", is how much in its unit and a recipe's pinch or spoonful puts only the thing on, as in
  Meal planner's `add_to_list`; a running-low Add's text is the whole name; a line keeps its first 100 characters, whole ones, so an emoji is never cut in two, and
  names are looked for as a read's params, never written into its where, as in `import_old_list` and Meal planner's
  `add_to_list`). Its scripts read the home's day from `today()` (scripts.md). Its screens
  are Material 3's parts (D-167), one purpose each: the list is a quick-add box, the wants as a `list` under section
  headings (`list_rows`, each row with its item's shops ranked "①Coles · ②Corner shop", or "Any shop"), a leading
  checkbox ticking (`bought`, at the shop picked with the List's chips, else asking Which shop?, D-308; a want in a
  unit its item isn't kept in, 500 g of Mince kept in packs, is kept as one purchase) and its undo
  putting back (`put_back`: the purchase that tick made, by its `want`, else for a tick from before that day's purchase
  of the thing with no row), a tap opening How many (a dialog over `state.picked`, never a purchase) and a swipe
  (`take_off` by the row's id, its Undo `keep_on_list`); Running low from `to_buy`, each ticked onto the list (`add`,
  unticked `take_off`), leaving out what's overdue by more than twice its usual gap between purchases (how long what was last bought
  lasts, not one unit of it; taken as stopped); Got today ticked, unticking to `put_back`. Shop run picks shops with `chips` into a screen value,
  lists Walk round for each shop picked (`id in state.chosen.split(",")`) above the run grouped by "At <shop>"; a
  shop's way round (`shop`, title the shop's name, parent `run`) is `shop_route`'s rows as a checklist, each ticked into
  `bought` with that shop (D-166's script rows); what was got there today stays at its end ticked, and unticking runs
  `put_back` (a thing off the list by its id; one running low by its item and the shop, its purchase there today); one
  ticked there again, by a second tap or a page not yet showing the first, makes no second purchase. Items, Shops and Units are Settings (`settings: true`), lists opening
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
  `open_days` "No time set"), worded "N days left", "1 day left", "Use today", "Open too long" or "Past its date" (D-171
  amended), open things first, then the fewest days left (no time last), then the most used, then the longest there,
  then by name; it reads at most the 100 longest in the kitchen
  and, past them, the 100 opened and the 100 bought most lately too (so what goes off soonest is never missed), and says
  when there are more, under the list and in Use first; Pantry's answer is the 100 that go off soonest of them. An
  item's page reads its own things the same way (its 100 longest there and, past them, its 100 opened and bought most
  lately), so what it bought today shows there however much older stock of it is in the kitchen, with no line saying
  there's more (a person rarely keeps over 300 of one thing). The
  Kitchen screen (a main one) groups them Open then Unopened, each with its life ring
  (screens.md) in Use first and on an item's page, its words on the Kitchen's own rows (D-308), Opened (`opened`, on
  unopened things), Used up (`used_up`, the row's tick) and Binned (`binned`, a swipe), each with Undo (`not_opened`,
  `put_in_kitchen`), and a Use first pane (the three with 3 days left or fewer, the soonest first), then Binned lately
  and Used up lately (the last 5 by `used_on`, each with Put back, `put_in_kitchen`, and its Undo); Pantry reads the
  same script as its `kitchen()` tool. Its sample keeps each thing's last purchase in the kitchen and its earlier ones
  used up, as a home's are after the upgrade, and its Milk (5 days open, 10 unopened), Yoghurt (3, 14), Bananas (7,
  open once bought) and Bread (4 open) have their lives, so the Kitchen shows its rings and Use first at install (D-171
  amended 2026-12-12).
  **As a home's use improved it (D-308, 2026-12-18):** the template is the Shopping app one home used and improved
  through its Builder, as `appAsTemplate` writes it, with Mercbot's own fixes since that home installed it kept. It adds
  `shopping_items.any_shop` (Any shop: a run puts the thing at its first shop; `list_rows` says "Any shop") and
  `shopping_purchases.ended` (How it went: Used up or Binned) and `used_on` (Out of the kitchen on: the day it was used
  up or binned), each added empty by the update (no upgrade: empty reads as not sold anywhere and, for what left the
  kitchen before, nothing to say); `bought` keeps a purchase at the shop given (an id or a name), else the item's usual
  shop (its place with the lowest preference, among equals the earliest in the home's order), else none, and
  `where_went` says which in the Which shop? dialog (reading only the shops the thing's places name); `due_first` (a source and Pantry's tool) says in one line what is
  past its day, on its last day or one day from it, read as the Kitchen reads it (the 100 longest there and, past them,
  the 100 opened and bought most lately), shown at the top of the List as a warning `notice`; the jobs
  `due_first_daily` (every day at 07:30) and `running_low_weekly` (Mondays at 07:30, reading only the list's wants still
  to get, the whole list, and what runs out as `to_buy` reckons it, the list's things left out of its read, past things stopped and things whose item is gone,
  saying "and maybe more: see the List" when more may be running low than its read works out) notify the home's owners and admins, at the home's time (`timeZone: "home"`, scripts.md), its notices switched
  on as an owner or admin installs it (D-309; else by one in its Logic tab, as its `needs` says); `unset` lists, on the To set up screen (Settings), items with no shop, with no keeping days,
  places with no aisle and items with no section; an item's and a shop's places come off with Remove and Undo (D-232).
  Meal planner adds to `shopping_wants` (its `meal` link) with `add_to_list` (a weight or volume before a name, "500g
  mince", "1.5 kilos of potatoes", is how much in its unit, Mince with 500 g in the want's `unit`, never an item named
  "500g mince"; a recipe's pinch or spoonful, "a pinch of salt", "2 tbsp olive oil", puts only the thing on;
  2026-12-19) and ticks off with its own `bought` (a want in a unit its item isn't kept in, 500 g of Mince kept in
  packs or in nothing, is kept as one purchase, as how fast a thing runs out counts the item's own unit): its
  meal's page lists what's on the list for it, and its Shopping list tab is the same checklist with How many and Got
  today, unticking to its own `put_back`, which puts away the purchase its tick made (its `want`).
- **The bot it comes with (D-144, D-148):** a template may name one of the bot library's templates (`"bot": "learner"`);
  every template whose work a library bot naturally does names it (D-148 lists the pairs and those left without; with
  D-162's merges, 26 templates name a bot, among them Bills and subscriptions, Billfold's app, and Quotes and invoices,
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
  `apps_template_update_forbidden`) runs `takeUpdate(slug, actor)` for an app not forked: `updateFromTemplate` then
  `publish` as the person, with no AI, in one transaction whose first step claims the update under the app's row lock
  (`first`: a second update waits, then finds it current; a fork meanwhile takes none), answering `{ updated, forked }`;
  an update that fails, or whose server stops part way (D-19, 2026-12-11), leaves the version as it was and never
  forks the app, so Has updates still offers Update (D-169's amendment; migration `20261211120000_apps_unforked.cjs` unforked the apps an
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
  it's empty, to a constant or another field of the record, or with `daysBefore` (a number field) to a date that many
  whole days before the record's `from` date, `where` a formula over the record's fields, `unlinkedBy`
  `{ table, link }` leaving out the records that table's live records link to; with `by`, a
  link set to the linked table's live record whose `by` field holds the words of the record's `from` field, case and
  spaces around them aside, the earliest made where several do, and left empty where none does) or a `copy`
  (one record in `to` for each live `from` record `where` keeps, at most 10,000 a step, its values a `from` field's
  name, "id" or `{ value }`, links to records an earlier copy of the upgrade copied going to their copies, `markSource`
  constants on the records copied), or an `own` (a table of the template's that everyone shared made each person's own,
  each record its maker's, `data.md`), or an `optional` (a field of the template's own table that its new version no
  longer requires made optional, `registry.makeOptional`, audited; no record changes and its other checks stay; refused
  on a field the template still requires, a worked-out one or a shared table's: an update may relax a check, never add
  one, D-169's amendment of 2026-12-12; Customer orders' `unit-price-optional`), or a `clear` (up to 10 optional fields
  of a template's own table emptied on every record, put-away ones too, audited without the values they held, and those
  values blanked in the table's history, each entry that held one keeping the change as `[null, null]`, D-169's
  amendment of 2026-12-23; the Calendar's `old-calendars-secrets` empties the old `cal_calendars`' channel token and
  sync positions). `upgradesProblems` checks them as the server starts (a problem stops it, naming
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
  strict, so it saves the draft and answers `tests` for the Builder to fix, and Publish waits for them). The tests run
  only when the update changes what they run on (D-175, amended 2026-12-18): the screens (the definition, its tests
  with it), a script saved or taken away, the home's tables (one made or completed, as the registry's kept tables show,
  or an upgrade's `own` or `optional` step), or the app's bot; one that changes none of these answers `tests: null`. The bot it comes with is made before that transaction (its making locks the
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
  Builder's `template_install`) reuses tables with the same key, adding only missing fields and giving the fields it has the template's choice looks,
  default, reminder and a choice field's moves where they have none of their own (D-334, `decorations`,
  `appsTemplateFieldLooks.integration.test.js`), and each table rule of the template's (checks across fields, unique
  together, no overlap, repeat) only when the home's live records keep it, each worked out in one statement (a check
  the database can't run read in pages, at most 5,000 records), a rule they don't keep left out and named in the
  answer's `rulesLeftOut` ("Bookings: the rule that its records don't overlap wasn't added, as 2 of its records already
  overlap."), as an update does (D-169's amendment of 2026-12-22, `templateRules.js`,
  `appsTemplateUpdateRules.integration.test.js`); a table it makes new gets every rule, its checks too; or
  creates them; creates the app with the template as a draft (the install route then publishes it at once, running its
  tests, and answers `published`, or `publishError` and keeps the draft when refused, D-293; the Builder's
  `template_install` leaves the draft); the install route alone (owners and admins) passes `allowAi` and
  `allowNotices`: a template that `needs.ai` has its AI switched on (D-136, `aiOn`), and one whose own jobs notify the
  home's members (`notify.member`) with no form sending a notice (`noticesOnInstall`) has its notices switched on through
  `sending.choose`, as the Logic tab's switch does and audited so, email off and the daily limit 50 (D-309, `noticesOn`;
  the install's note says so in place of its `needs`); the Builder's install, any member's, and an update leave both as
  they were; optionally adds sample records
  through the gate (audited `via template`), skipping and counting ones that don't fit; past the layers'
  write-through (`sampleGate`, appsRuntime's `layerGate`), so a made-up sample event or contact stays the home's own,
  never sent to the calendar or address book chosen for new ones (D-253; 2026-12-11,
  `appsTemplateSampleStaysHome.integration.test.js`). A sample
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
- `appCatalogue.js` `templateProblems` runs, for one file, every check a BotApps repository commit runs, an app's `uses`
  a list of catalog table keys among them (and, when given, that each bot is a library bot); `catalogueProblems` uses
  it, with the library when a server reads the repository.
- `appProposals.js` `proposeApp`: owners and admins only (403 first), a description of 20–4000 characters, never a view
  (409 `apps_view_refused`, the preview too), the copy's
  provider (501 only when the copy turns proposing off), the file's problems (422 `apps_propose_problems`), then the
  provider's `{ url, number }` (502 in its words when it fails); one Activity entry `proposed` with the link. The app's
  payload carries `canPropose` and its latest `proposal` (index `ix_audit_events_proposed`). Routes in
  `proposalRoutes.js`: `POST …/apps/:slug/propose` and `GET …/apps/:slug/propose/preview`.
- Every copy has a provider: a copy's own `mercbot.app-proposals` wins, else `proposalSender.js` posts to
  `config.appProposals.address` (the BotApps proposals service at mercbot.ai by default; `null` turns proposing off) in production only, and logs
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
- `tests/server/appsTemplatesOwnParts.test.js` (ready-made apps on the platform's own parts, D-334)
- `tests/server/appsTemplateNotices.test.js` and `tests/server/appsTemplateNotices.integration.test.js` (a template's
  jobs' notices switched on as an owner or admin installs it, D-309)
- `tests/server/appsTemplateInstallRoute.test.js` and `tests/client/appsTemplatesInstall.vitest.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/appsTemplateScripts.test.js`
- `tests/server/appsCanaryTemplate.integration.test.js`
- `tests/server/appsTemplatesInstallAll.integration.test.js`
- `tests/server/appsSampleDays.test.js` and `tests/server/appsSampleDays.integration.test.js` (a sample's days)
- `tests/server/appsTemplateSampleStaysHome.integration.test.js` (a sample never goes to a linked calendar)
- `tests/server/appsTemplateTests.integration.test.js` (and 2 to 4: each template's fresh copy)
- `tests/server/appsStudyTemplate.integration.test.js`
- `tests/server/appsInvoicesTemplate.integration.test.js`
- `tests/server/appsPetCareTemplate.integration.test.js`
- `tests/server/appsSubscriptionsTemplate.integration.test.js`
- `tests/server/appsKitchen.test.js`
- `tests/server/appsKitchen.integration.test.js`
- `tests/server/appsStarter.integration.test.js`
- `tests/server/appsTemplateUpdateStopped.integration.test.js` (a server stopping part way leaves the update offered)
- `tests/client/templateFilter.vitest.js`
- `tests/server/appsBotTools.integration.test.js`
- `tests/server/appsStudy.integration.test.js`
- `tests/server/appsStudyJobs.integration.test.js`
- `tests/server/appsStudyPictures.test.js`
- `tests/server/appsStudyPlanAgain.integration.test.js`
- `tests/server/appsStudyLessonCap.integration.test.js` (Add a lesson's 100th lesson, and the 101st refused)
- `tests/server/appsStudyPlanning.integration.test.js` (a unit added by hand: its lessons asked for, made after its last and
  sent to be written; a plan it can't use and a bot that may not plan put it to Problem)
- `tests/server/appsStudyScreenWords.test.js` (a unit's page while its lessons are planned, on a problem, and with none
  coming)
- `tests/server/appsStudyCalendarScriptCalls.test.js` (Study's jobs within a run's calls, at few and many)
- `tests/server/appsTemplateScriptCalls.test.js`
- `tests/server/appsCalendarTemplate.integration.test.js`
- `tests/server/appsCalendarToday.integration.test.js`
- `tests/server/appsShopping.integration.test.js`
- `tests/server/appsShoppingImproved.test.js` (Shopping as a home's use improved it, D-308)
- `tests/server/toolbox/appsLearnToProgram.toolbox.js`
- `tests/server/toolbox/appsLlmCourse.toolbox.js`
- `tests/server/learnToProgramStates.test.js` (Learn to program's background work when it fails: never waiting for ever)
- `tests/server/appsLearnToProgramData.test.js` and `tests/server/appsSpeedLearnToProgram.test.js` (its scripts at
  realistic sizes)
- `tests/server/appsLearnToProgramTemplate.integration.test.js` (an old app's update; one progress and answer a person)
- `tests/server/teams.integration.test.js`
- `tests/server/appsTemplateBots.integration.test.js`
- `tests/server/appsUpgrades.test.js`
- `tests/server/appsUpgrades.integration.test.js`
- `tests/server/appsTemplateRules.integration.test.js`
- `tests/server/appsHiringTemplate.integration.test.js`
- `tests/server/builderTakeover.test.js`
- `tests/client/appUpdateDialog.vitest.js`
