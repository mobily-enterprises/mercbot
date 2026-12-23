import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { scriptWrites } from "../../packages/apps/src/shared/listParts.js";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables, botsOf, botsProblems, templateSummaries, useTemplate } from "../../packages/apps/src/server/templates.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { CATALOG, catalogTablesUsed } from "../../packages/apps/src/server/tableCatalog.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { readFileSync, readdirSync } from "node:fs";
import { APP_ICON_NAMES } from "../../packages/apps/src/shared/appIcons.js";

const { TEMPLATES } = __testables;
const templateNamed = (key) => TEMPLATES.find((template) => template.key === key);
/** Each template's summary, as the Templates tab gets it, by its key. */
const summaryOf = (key) => templateSummaries().find((entry) => entry.key === key);
/** Every object in a definition's tree (or a part of it), each before those inside it. */
const objectsIn = (node) => (Array.isArray(node) ? node.flatMap(objectsIn)
  : node && typeof node === "object" ? [node, ...Object.values(node).flatMap(objectsIn)] : []);

// Every ready-made app passes the same save check as the Builder's apps, against its own tables and the shared tables
// it uses (D-130) with those they link to, and its sample records only use those tables' fields, each link to another of
// the sample's records naming one.
// A ready-made app's screens pass the save check as the Builder's own would (before: none of them written yet): the
// first change a Builder makes to a screen of an app made from one is never refused for a part it didn't write. Here,
// a toggle written as a pair of actions shown by opposite showIfs (bodges.js): a record's form keeps a yes/no, or one
// action does it with its Undo.
test("no template's screen holds a toggle pair the Builder's save check refuses", () => {
  const refused = [];
  for (const template of TEMPLATES) {
    const scripts = (template.scripts || []).map((script) => ({ key: script.key, kind: script.kind, params: script.settings?.params || [], writes: scriptWrites(script.code) }));
    const problems = checkApp(template.definition, templateTables(template), { scripts, before: { screens: {} } });
    refused.push(...problems.filter((problem) => problem.message.includes("opposite showIfs")).map((problem) => `${template.key} ${problem.path}`));
  }
  assert.deepEqual(refused, []);
});

test("each template is a valid app on its own tables", () => {
  const files = readdirSync(new URL("../../packages/apps/templates/", import.meta.url)).filter((name) => name.endsWith(".json"));
  assert.deepEqual(TEMPLATES.map((template) => template.key).sort(), files.map((name) => name.replace(/\.json$/u, "")).sort(), "one template per file");
  const AUDIENCES = ["corporate", "business", "family", "personal"];
  for (const template of TEMPLATES) {
    // Each wears a picture that fits it and says which kinds of use it serves, in the filter's order.
    assert.ok(APP_ICON_NAMES.includes(template.glyph), `${template.key}: glyph ${template.glyph}`);
    assert.ok(template.audiences?.length && template.audiences.every((key) => AUDIENCES.includes(key)), `${template.key}: audiences`);
    assert.deepEqual(template.audiences, AUDIENCES.filter((key) => template.audiences.includes(key)), `${template.key}: audiences in order`);
    assert.deepEqual((template.uses || []).filter((key) => !CATALOG.has(key)), [], `${template.key}: uses only catalog tables`);
    const shared = catalogTablesUsed(template);
    // A table of the template's own with a shared table's key adds its fields to that table, as installing does.
    const sharedTables = [...shared].map((key) => CATALOG.get(key)).map((entry) => {
      const extra = template.tables.find((table) => table.key === entry.key);
      return extra ? { ...entry, fields: [...entry.fields, ...extra.fields.filter((field) => !entry.fields.some((known) => known.key === field.key))] } : entry;
    });
    // A personal table (D-145) has its Whose field, the person each record is.
    const whose = { key: "whose", type: "person", options: { owner: true } };
    const own = [...sharedTables, ...template.tables.filter((table) => !shared.has(table.key)).map((table) => (table.personal ? { ...table, fields: [...table.fields, whose] } : table))];
    // As the catalogue checks it (appCatalogue.js templateTables): looks, moves, defaults, sequences and lookups kept.
    const tables = templateTables(template);
    // With the scripts it brings (D-141): its buttons and data name them, and its formulas call its functions (D-143).
    const scripts = (template.scripts || []).map((script) => ({ key: script.key, kind: script.kind, params: script.settings?.params || [], writes: scriptWrites(script.code) }));
    const problems = checkApp(template.definition, tables, { scripts });
    assert.deepEqual(problems, [], `${template.key}: ${JSON.stringify(problems.slice(0, 3))}`);
    for (const [key, rows] of Object.entries(template.sample || {})) {
      const table = own.find((entry) => entry.key === key);
      assert.ok(table, `${template.key}: sample for unknown table ${key}`);
      for (const row of rows) {
        for (const [field, value] of Object.entries(row)) {
          const spec = table.fields.find((entry) => entry.key === field);
          assert.ok(spec, `${template.key}: ${key}.${field} isn't a field`);
          // A tags field's list is a value; only `{ sample, ... }` is a link, as installing reads it (sampleLinks).
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          // A link to the sample's own record: the table the field links to, made earlier in the sample, and one row of it.
          const { sample: target, ...match } = value;
          const order = Object.keys(template.sample);
          assert.ok(spec.type === "link" && spec.target === target && order.indexOf(target) >= 0 && order.indexOf(target) < order.indexOf(key), `${template.key}: ${key}.${field} links to ${target}, made before it`);
          const named = template.sample[target].filter((other) => Object.entries(match).every(([name, wanted]) => other[name] === wanted));
          assert.equal(named.length, 1, `${template.key}: ${key}.${field} names one ${target} row`);
        }
      }
    }
    // The bot it comes with (D-144, D-148) is one of the bot library's templates, whose own app (the one adding the bot
    // offers) is one of the apps that come with it, so either side offers the other.
    // Each of its bots, when it has several (D-297), and they're named soundly.
    assert.deepEqual(botsProblems(template), [], `${template.key}: its bots`);
    for (const slug of botsOf(template)) {
      const bot = JSON.parse(readFileSync(new URL(`../../bot-templates/${slug}.json`, import.meta.url), "utf8"));
      const comingWith = TEMPLATES.filter((other) => botsOf(other).includes(slug)).map((other) => other.key);
      assert.ok(comingWith.includes(bot.appTemplate), `${template.key}: its bot ${slug} names ${bot.appTemplate}, not one of ${comingWith.join(", ")}`);
      // Never one another took over (D-212), which makes no new bots: the one that took it over comes instead.
      assert.equal(bot.replacedBy, undefined, `${template.key}: its bot ${slug} was taken over by ${bot.replacedBy}`);
    }
    assert.ok(template.name && template.description && template.icon && /^#[0-9A-F]{6}$/iu.test(template.color), `${template.key}: name, description, icon and colour`);
  }
});

// Templates come with their natural bot from the library (D-148, the owner, 28 Nov): each one whose work a library bot
// does, and only those; several may share one bot, which a home then has once.
test("each template that has a natural bot in the library comes with it", () => {
  // A template with several bots (D-297) lists them in order, "first, second".
  const paired = Object.fromEntries(TEMPLATES.filter((template) => botsOf(template).length).map((template) => [template.key, botsOf(template).join(", ")]));
  assert.deepEqual(paired, {
    appointments: "appointment-bookings",
    budget: "money-check-in",
    chores: "family-chores-rota",
    contact_form: "website-enquiries",
    calendar: "planner",
    content_calendar: "social-post-calendar, social-poster",
    contracts: "supplier-contract-tracker",
    crm: "customer-follow-up",
    family_calendar: "planner",
    habits: "habit-tracker",
    hiring: "recruiting-coordinator",
    home_maintenance: "home-maintenance-log",
    invoices: "receipts-and-invoices",
    job_applications: "job-search-helper",
    learn_to_program: "coach",
    leave: "time-off-tracker",
    meal_planner: "weekly-meal-planner",
    meetings: "meeting-recap-writer",
    onboarding: "new-starter-onboarding",
    plants: "plant-care",
    recipes: "weekly-meal-planner",
    school: "school-admin-helper",
    shopping_list: "weekly-meal-planner",
    stock: "shop-stock-keeper",
    study: "learner",
    subscriptions: "household-bills-tracker"
  });
});

// An app updated from its template takes the bot the template comes with (D-148): the bot is part of the version, as
// scripts are, so a template that gains one has a new version; one without a bot keeps the version it had.
test("a template's version changes when it comes with a bot, and stays the same without one", () => {
  const { templateVersionOf } = __testables;
  const budget = templateNamed("budget");
  const { bot: _bot, ...before } = budget;
  assert.notEqual(templateVersionOf(budget), templateVersionOf(before));
  assert.equal(templateVersionOf({ ...budget, bot: "money-check-in" }), templateVersionOf(budget));
  const journal = templateNamed("journal");
  assert.equal(templateVersionOf(journal), templateVersionOf({ ...journal, bot: undefined }));
});

// The Templates tab, and a copy's first-run screens, learn the bot each template comes with (D-148).
test("each template's summary names the bot it comes with, or none", () => {
  assert.deepEqual(["meal_planner", "recipes", "journal"].map((key) => summaryOf(key).bot), ["weekly-meal-planner", "weekly-meal-planner", null]);
  assert.deepEqual(["meal_planner", "journal"].map((key) => summaryOf(key).bots), [["weekly-meal-planner"], []]);
});

// A ready-made app may come with several bots (D-297): a template's `bots`, in order, or its one `bot`, which means the
// same as a list of one; none, an empty list.
test("a template's bots are its bots list, or its one bot as a list of one, or none", () => {
  assert.deepEqual(botsOf({ bots: ["social-post-calendar", "planner"] }), ["social-post-calendar", "planner"]);
  assert.deepEqual(botsOf({ bot: "planner" }), ["planner"]);
  assert.deepEqual(botsOf({}), []);
});

// A template names its bots one way (D-297): a slug as `bot`, or distinct slugs as `bots`; a bad one stops the server
// at start, and a repository's app is refused (appCatalogue.js catalogueProblems).
test("a template naming its bots twice, an empty or non-slug list, or one bot twice, is refused, naming why", () => {
  assert.deepEqual(botsProblems({ bot: "planner", bots: ["planner"] }), ["it names its bots twice, as bot and bots: one of them"]);
  assert.deepEqual(botsProblems({ bots: [] }), ["its bots are a list of library bots' slugs"]);
  assert.deepEqual(botsProblems({ bots: ["planner", 3] }), ["its bots are a list of library bots' slugs"]);
  assert.deepEqual(botsProblems({ bots: ["planner", "planner"] }), ["its bots name a bot twice"]);
  assert.deepEqual(botsProblems({ bot: "" }), ["its bot is a library bot's slug"]);
  assert.deepEqual([botsProblems({ bots: ["planner", "coach"] }), botsProblems({ bot: "planner" }), botsProblems({})], [[], [], []]);
});

// One bot written as a list keeps the version it had as `bot` (D-297), so no app following a single-bot template is
// told of an update; a second bot, or the same two in another order, is a new version, which the apps take with it.
test("a template's version stays the same with its one bot written as bots, and changes with a second bot or a new order", () => {
  const { templateVersionOf } = __testables;
  const { bot, ...budget } = templateNamed("budget");
  assert.equal(templateVersionOf({ ...budget, bots: [bot] }), templateVersionOf(templateNamed("budget")));
  const two = templateVersionOf({ ...budget, bots: [bot, "planner"] });
  assert.notEqual(two, templateVersionOf(templateNamed("budget")));
  assert.notEqual(templateVersionOf({ ...budget, bots: ["planner", bot] }), two);
});

// The Templates tab, the Builder and a copy's first-run picker read a template's bots from its summary (D-297):
// `bot` stays the first, the app's own, so a reader that knows one bot still finds it; `bots` names them all, in order.
test("a two-bot template's summary has its first bot as bot and both, in order, as bots", () => {
  const calendar = templateNamed("content_calendar");
  const { bot: _bot, ...rest } = calendar;
  try {
    useTemplate({ ...rest, bots: ["social-post-calendar", "planner"] });
    const { bot, bots } = summaryOf("content_calendar");
    assert.deepEqual({ bot, bots }, { bot: "social-post-calendar", bots: ["social-post-calendar", "planner"] });
  } finally {
    useTemplate(calendar);
  }
});

// Get BotApps' cards name a template's tables as the home will see them, never their keys (UX pass).
test("each template's summary names its tables by the names the home will see", () => {
  assert.deepEqual(summaryOf("budget").tableNames, ["Budget categories", "Transactions"]);
  assert.deepEqual(summaryOf("todos").tableNames, ["Departments", "To-do lists", "To-dos"]);
});

// The Templates tab learns each template's picture, kinds of use and what its screens do (D-141).
test("each template's summary carries its picture, kinds of use and what its screens do", () => {
  const invoices = summaryOf("invoices");
  assert.deepEqual([invoices.icon, invoices.audiences], ["receipt", ["business"]]);
  assert.deepEqual(invoices.abilities, ["lines"], "invoices add up their lines");
  assert.deepEqual(summaryOf("event_signups").abilities, ["public", "sends"], "a public page that sends");
  assert.deepEqual(summaryOf("staff").abilities, ["private"], "staff records keep salaries in a table meant to be private");
  assert.ok(templateSummaries().every((entry) => entry.icon !== "star" || templateNamed(entry.key).glyph === "star"), "no template falls back to the star");
});

// A calendar, board or timeline drawn by a ready-made records piece (D-177, `"kind": "calendar"`) is one the card names,
// as a free part's is: the remade templates draw theirs as pieces.
test("a template's card names the calendar, board and timeline its records pieces draw", () => {
  assert.deepEqual(summaryOf("family_calendar").abilities, ["calendar"]);
  assert.deepEqual(summaryOf("shifts").abilities, ["calendar", "timeline"]);
  assert.deepEqual(summaryOf("content_calendar").abilities, ["board", "calendar"]);
  assert.deepEqual(summaryOf("work_orders").abilities, ["lines", "timeline"]);
});

// A card that says its app has a board has one, so Get BotApps never promises a screen the app doesn't have.
test("a template's card mentions a board only when the app has one", () => {
  assert.deepEqual(templateSummaries().filter((entry) => /\bboard\b/iu.test(entry.description) && !entry.abilities.includes("board")).map((entry) => entry.key), []);
});

// A course's unit, lesson and quiz are opened by their own ids, which aren't their course's or unit's, so they sit under
// the app's first screen (D-211), where the rail and the Builder find them; the shell's Up still follows the trail.
test("Study's and Learn to program's units, lessons and quizzes sit under the first screen", () => {
  const parents = (key, screens) => {
    const { definition } = templateNamed(key);
    return Object.fromEntries(screens.map((screen) => [screen, definition.screens[screen].parent]));
  };
  assert.deepEqual(parents("study", ["course", "unit", "lesson", "quiz"]), { course: "learn", unit: "learn", lesson: "learn", quiz: "learn" });
  assert.deepEqual(parents("learn_to_program", ["course", "lesson", "quiz"]), { course: "learn", lesson: "learn", quiz: "learn" });
});

// Every app has a bot to talk to (D-147): the courses tell theirs how to help, and the most-used templates offer
// questions on their main screens; the save check above holds each to plain words, at most 4 a screen of 80 characters.
test("the courses brief their bot, and the most-used templates suggest questions on their main screens", () => {
  const named = (key) => templateNamed(key).definition;
  for (const key of ["study", "learn_to_program"]) {
    assert.ok(named(key).brief?.includes("hint before an answer"), `${key}: its bot gives hints before answers`);
  }
  assert.deepEqual(named("learn_to_program").suggestions.lesson, ["What's wrong with my code?", "Give me a hint", "Why did my test fail?", "Run my code"]);
  assert.deepEqual(named("study").suggestions.lesson, ["Explain this lesson more simply", "Give me an example", "Quiz me on this"]);
  const lessons = Object.keys(named("learn_to_program").screens).filter((screen) => /^l\d\d$/u.test(screen));
  assert.equal(lessons.length, 14, "Make your own LLM's fourteen lessons, in Learn to program");
  assert.deepEqual(lessons.filter((screen) => !named("learn_to_program").suggestions[screen]), [], "every lesson of Make your own LLM has its questions");
  const firstScreens = Object.fromEntries(["shopping_list", "budget", "subscriptions", "crm", "helpdesk", "recipes", "chores", "workouts"].map((key) => [key, named(key).suggestions?.[named(key).home]]));
  assert.deepEqual(firstScreens, {
    shopping_list: ["What needs eating?", "What's running low?", "Plan my shop run", "Add milk and eggs"],
    budget: ["How much is left for groceries?", "Where did most of our money go this month?"],
    subscriptions: ["What's due this month?", "What do we spend a month in all?"],
    crm: ["Who should I follow up with this week?", "What's the pipeline worth?"],
    helpdesk: ["What's urgent?", "What's assigned to me?"],
    recipes: ["What can I make in 30 minutes?", "What's a good dessert?"],
    chores: ["What's left to do today?", "Who has the most points this week?"],
    workouts: ["How much did I train this week?", "What's my fastest run?"]
  }, "questions on their first screens");
});

// Study's bookshelf says where each book is: a book whose file is in but not read yet says so, never that it waits for one.
test("Study tells a book waiting for its file from one whose file is being opened", () => {
  const study = templateNamed("study");
  const functions = withNamedFormulas(study.definition.formulas, null);
  const state = (status, file) => evaluateFormula({}, `=book_state("${status}", 0.0, 0.0, "${file}")`, {}, functions);
  assert.equal(state("Waiting", ""), "Waiting for its file");
  assert.equal(state("Waiting", "vet-nursing.pdf"), "Opening its file…");
  assert.equal(state("", "vet-nursing.pdf"), "Opening its file…");
  assert.equal(state("Problem", "vet-nursing.pdf"), "Problem");
});

// Shopping is a whole shopping system (D-166) on Material 3's parts (D-167): a one-line add at the top of its list, the
// list under headings with a checkbox to tick off (its undo puts it back) and a swipe to take off (with Undo), a tap on a
// thing only opening its How many, what's running low from its to_buy tool, each ticked onto the list, a shop run picked with
// chips and each shop's way round from its tools, and its Settings screens on the platform's Settings page (D-168), each
// list opening its thing's page or dialog and adding from a FAB. Its bot's tools are the functions its screens run, so
// the app and Pantry say the same. Its screens are the platform's layouts (D-170): Running low and Got today in the
// list's supporting pane, an item's and a shop's Edit and Remove in the bar's actions.
const shoppingTemplate = () => templateNamed("shopping_list");
/** Shopping as it runs: its records and record pieces as the parts they stand for (D-177). */
const shoppingRunning = () => ({ ...shoppingTemplate(), definition: expandApp(shoppingTemplate().definition, [...CATALOG.values()]) });
/** Every part of a list of parts, those inside others (a row, the supporting pane, the bar's actions) included. */
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.type === "dialog" ? [] : node.content)]);
const partOf = (screen, found) => partsIn(screen.content).find(found);
const steps = (list) => JSON.stringify(list || []);

// The List as a home's use improved it (D-308): Use first above it, the shop you're in picked with chips, each thing's
// shops in its row, a tick with no shop picked asking which, and a running-low thing ticked onto the list.
test("Shopping's list is one line to add, a checklist with a box to tick, and what's running low", () => {
  const shopping = shoppingTemplate();
  const { definition } = shopping;
  assert.deepEqual(shopping.uses, ["shopping_shops", "shopping_units", "shopping_items", "shopping_item_shops", "shopping_wants", "shopping_purchases", "list_items"]);
  const list = definition.screens[definition.home];
  const [due, add, shop, bringIn, wants] = list.content;
  assert.deepEqual([due.type, due.tone, due.showIf, list.data.due], ["notice", "warning", "=size(data.due) > 0", { script: "due_first" }]);
  assert.deepEqual([add.type, add.onEnter[0].runScript, add.suggest], ["input", { script: "add", input: { text: "=input.value" } }, "=data.known"]);
  assert.deepEqual([shop.type, shop.showIf, partOf(shop, (part) => part.type === "chips").selected], ["row", "=size(data.shops) > 0", "=state.shop == row.id"]);
  assert.deepEqual([bringIn.label, bringIn.showIf, bringIn.do[0].runScript.script], ["Bring in your old list", "=size(data.old) > 0", "import_old_list"]);
  assert.deepEqual([wants.type, list.data.wants, wants.groupBy, wants.title, wants.supporting], ["list", { script: "list_rows" }, "=row.section", "=row.name", '=[how_many(row.amount, row.unit), row.shops].filter(s, s != "").join(" · ")']);
  assert.deepEqual([wants.swipe.do[0].runScript, wants.swipe.undo[0].runScript], [{ script: "take_off", input: { id: "=row.id" } }, { script: "keep_on_list", input: { id: "=row.id" } }]);
  assert.deepEqual(wants.leading.checkbox.do[1].if, { when: '=state.shop == ""', then: [{ openDialog: "where" }], else: [{ runScript: { script: "bought", input: { id: "=row.id", shop: "=state.shop" } } }] }, "a tick with no shop picked asks which");
  assert.equal(wants.empty, "Nothing to buy. Type what you need above.");
  const low = partOf(list, (part) => part.rows === "=data.low");
  // Running low and whether there's more come from one run of to_buy, which the screen picks them from by name.
  assert.deepEqual([list.data.buy, list.data.low, list.data.more], [{ script: "to_buy", input: { only: "screen" } }, { of: "buy", pick: "low" }, { of: "buy", pick: "more" }]);
  assert.deepEqual([low.type, low.leading.checkbox.do, low.leading.checkbox.undo], ["list", [{ runScript: { script: "add", input: { text: "=row.item", amount: "=row.amount" } } }], [{ runScript: { script: "take_off", input: { item: "=row.item" } } }]]);
});

// What a tick, its Undo and a tap do is appsShopping.integration's, driven on the screens; here, what a person sees of them.
test("Shopping's checkbox shows a thing ticked once it's bought, in the list and in Got today", () => {
  const list = shoppingTemplate().definition.screens.list;
  for (const rows of ["=data.wants", "=data.got"]) assert.equal(partOf(list, (part) => part.rows === rows).leading.checkbox.checked, "=row.done", rows);
});

test("nowhere in Shopping does a tap on a thing buy it: buying is the checkbox's alone", () => {
  for (const [key, screen] of Object.entries(shoppingTemplate().definition.screens)) {
    for (const part of partsIn(screen.content).filter((node) => node.type === "list")) assert.ok(!steps(part.onOpen).includes('"bought"'), `${key}: ${part.rows}'s open`);
    for (const part of partsIn(screen.content).filter((node) => node.type === "table")) assert.fail(`${key}: ${part.rows} is a table; a list of things to open, tick or pick is a list`);
  }
});

test("Shopping's shop run picks shops with chips, and a shop's way round is ticked off as you go", () => {
  const { definition, scripts } = shoppingTemplate();
  const tools = Object.fromEntries(scripts.filter((script) => script.settings.tool).map((script) => [script.key, [script.kind, script.settings.tool.input, Boolean(script.settings.tool.writes)]]));
  assert.deepEqual(tools, { to_buy: ["source", {}, false], shop_run: ["source", { shops: "list" }, false], shop_route: ["source", { shop: "string" }, false], add: ["action", { text: "string" }, true], kitchen: ["source", {}, false], due_first: ["source", {}, false], unset: ["source", {}, false] });
  // The run's and the way round's rows, a way round's open and its ticks are appsShopping.integration's, driven on the screens.
  const { run, shop } = definition.screens;
  assert.equal(partOf(run, (part) => part.type === "chips").rows, "=data.shops");
  assert.equal(partOf(run, (part) => part.rows === "=data.run").groupBy, "=row.heading");
  const route = partOf(shop, (part) => part.rows === "=data.route");
  assert.deepEqual([route.groupBy, shop.title, shop.parent], ["=row.area", "=data.shop.name", "run"]);
  assert.equal(route.leading.checkbox.checked, '=row.why == "Got today"', "what's got here stays on the way round, ticked");
  const settings = definition.navigation.items.filter((item) => item.settings).map((item) => item.screen);
  assert.deepEqual(settings, ["items", "shops", "units", "setup"]);
  for (const key of ["to_buy", "shop_run", "shop_route", "due_first"]) assert.match(definition.brief, new RegExp(`\\b${key}\\b`, "u"), `the brief names ${key}`);
});

test("Shopping's Settings: a shop adds from a FAB's dialog, and each item and shop page shows its record, its edit in a dialog", () => {
  // Each is a records piece (D-177), checked as the parts it stands for. Each list's open, the items' and units' FABs and
  // dialogs, and a place's open are appsShopping.integration's, driven on the screens.
  const { screens } = expandApp(shoppingTemplate().definition, [...CATALOG.values()]);
  assert.deepEqual(partOf(screens.shops, (part) => part.type === "fab").do, [{ openDialog: "add_shopping_shops" }]);
  assert.equal(partOf(screens.shops, (part) => part.key === "add_shopping_shops").content[0].table, "shopping_shops", "the FAB's dialog adds a shop");
  // Each page is a record piece (D-177): its record's query, and its name in the bar.
  const running = shoppingRunning().definition.screens;
  for (const [key, record] of [["item", "shopping_items_record"], ["shop_page", "shopping_shops_record"]]) {
    assert.deepEqual([running[key].title, running[key].parent], [`=data.${record}.name`, key === "item" ? "items" : "shops"], `${key}: its name in the bar, and the platform's Up`);
    assert.equal(running[key].content.filter((part) => part.type === "form").length, 0, `${key}: shows its record; its edit is in a dialog`);
  }
  assert.equal(partOf(screens.item, (part) => part.rows === "=data.shopping_item_shops_shown").title, "=row.shop");
  // A shop comes off an item's Where to buy it from its edit dialog, saying Removed. with Undo (D-232, D-308).
  const editPlace = partOf(screens.item, (part) => part.key === "edit_shopping_item_shops").content[0];
  assert.deepEqual(editPlace.buttons.map((button) => [button.label, button.confirm ?? null]), [["Save", null], ["Remove", null]]);
});

test("Shopping's every swipe can be undone, and a Remove asks first unless Undo follows it", () => {
  const { definition } = shoppingRunning();
  const parts = Object.values(definition.screens).flatMap((screen) => partsIn(screen.content));
  for (const part of parts.filter((node) => node.swipe)) assert.ok(part.swipe.undo?.length, `${part.rows}'s swipe has an Undo`);
  const forms = parts.filter((node) => node.type === "dialog").flatMap((dialog) => dialog.content).filter((node) => node.type === "form");
  const removing = [...forms.flatMap((form) => form.buttons), ...parts.filter((node) => node.type === "button")].filter((button) => steps(button.do).includes("markObsolete"));
  assert.deepEqual(removing.map((button) => [button.label, button.confirm, steps(button.do).includes("Removed.")]), [
    ["Remove", undefined, true],
    ["Remove", undefined, true],
    ["Remove", undefined, true],
    ["Remove", undefined, true],
    ["Remove", undefined, true]
  ], "an item's shop, a shop's item, a unit, an item and a shop each say Removed. with Undo (D-232, D-308)");
});

test("Shopping's shops are picked by a chip that adds or takes a shop off the run", () => {
  const { definition } = shoppingTemplate();
  const chips = partOf(definition.screens.run, (part) => part.type === "chips");
  const tap = (chosen, id) => evaluateFormula({ state: { chosen: "string" }, row: { id: "string" } }, chips.do[0].set.value, { state: { chosen }, row: { id } });
  assert.deepEqual([tap("", "4"), tap("4", "7"), tap("4,7", "4"), tap("7", "7")], ["4", "4,7", "7", ""]);
  const picked = (chosen, id) => evaluateFormula({ state: { chosen: "string" }, row: { id: "string" } }, chips.selected, { state: { chosen }, row: { id } });
  assert.deepEqual([picked("4,7", "7"), picked("4,7", "47")], [true, false]);
});

test("Shopping says how many with its unit, plural after more than one", () => {
  const { definition } = shoppingTemplate();
  const functions = withNamedFormulas(definition.formulas, null);
  const howMany = (amount, unit) => evaluateFormula({}, `=how_many(${amount}, "${unit}")`, {}, functions);
  assert.deepEqual(
    [howMany(2.0, "carton"), howMany(1.0, "carton"), howMany(2.0, "bunch"), howMany(1.5, "kg"), howMany(3.0, "dozen"), howMany(2.0, "packs"), howMany(2.0, ""), howMany(0.0, "")],
    ["2 cartons", "1 carton", "2 bunches", "1.5 kg", "3 dozen", "2 packs", "2", ""]
  );
  const running = partOf(definition.screens.list, (part) => part.rows === "=data.low").supporting;
  const shown = (row) => evaluateFormula({ row: "map" }, running, { row }, functions);
  assert.deepEqual([shown({ amount: null, unit: "", when: "Runs out today" }), shown({ amount: 1, unit: "bag", when: "Runs out tomorrow" })], ["Runs out today", "Runs out tomorrow · get 1 bag"], "a script's empty amount stays empty");
  const place = partOf(definition.screens.item, (part) => part.type === "records" && part.from === "shopping_item_shops").supporting;
  const where = (row) => evaluateFormula({ row: { note: "string", area: "string", distance: "double" } }, place, { row });
  assert.deepEqual([where({ note: "Only non-organic", area: "Fridges at the back", distance: 70 }), where({ note: "", area: "At the tills", distance: 0 })], ["Only non-organic · Fridges at the back · 70 m to the tills", "At the tills"]);
});

// Shopping on the platform's layouts (D-170): the list's secondary content in its supporting pane, beside the list on a
// wide window and under it on a phone; a record's Edit and Remove in the bar, Remove in the overflow in red, asking first.
test("Shopping's Running low and Got today are the list's supporting pane", () => {
  const list = shoppingTemplate().definition.screens.list;
  const panes = list.content.filter((part) => part.type === "supporting");
  assert.equal(panes.length, 1);
  const inPane = partsIn(panes[0].content);
  for (const rows of ["=data.low", "=data.got", "=data.more"]) assert.ok(inPane.some((part) => part.rows === rows || part.showIf?.includes(rows.slice(1))), `${rows} in the pane`);
  assert.ok(inPane.some((part) => part.label === "Add them all"), "Add them all in the pane");
  assert.deepEqual(list.content.filter((part) => part.type !== "supporting").map((part) => part.rows ?? part.key ?? part.label ?? part.type), ["notice", "Add to the list", "row", "Bring in your old list", "=data.wants", "how_many", "where"], "the screen's own content is the list");
});

// Material 3's text field (D-170 amended): a label names the field; the example goes in its hint and the unit in its
// suffix, as the save check holds every app to.
test("Shopping's fields name themselves, their examples in hints and their units in suffixes", () => {
  const { definition } = shoppingRunning();
  const add = partOf(definition.screens.list, (part) => part.type === "input");
  assert.deepEqual([add.label, add.hint], ["Add to the list", 'Like "2 milk" or "milk x2"']);
  const entries = objectsIn(definition.screens).filter((node) => node.type === "form").flatMap((form) => (form.fields || []).filter((entry) => typeof entry === "object"));
  const of = (field) => [...new Set(entries.filter((entry) => entry.field === field).map((entry) => JSON.stringify([entry.label, entry.hint, entry.suffix])))];
  assert.deepEqual(of("distance"), [JSON.stringify(["Distance to the tills", undefined, "m"])]);
  assert.deepEqual(of("preference"), [JSON.stringify(["Preference", "1 is your first choice", undefined])]);
  assert.deepEqual(of("note"), [JSON.stringify(["Note", 'Like "Only non-organic"', undefined])]);
  assert.deepEqual(of("position"), [JSON.stringify(["Order", "1 comes first", undefined])]);
});

test("Shopping's item and shop pages put Edit and Remove in the bar's actions, Remove offering Undo rather than asking", () => {
  const { screens } = shoppingRunning().definition;
  for (const [key, record, dialog, back] of [["item", "shopping_items_record", "edit_shopping_items_record", "items"], ["shop_page", "shopping_shops_record", "edit_shopping_shops_record", "shops"]]) {
    const actions = screens[key].content.filter((part) => part.type === "actions");
    assert.equal(actions.length, 1, key);
    const [edit, remove] = actions[0].content;
    assert.deepEqual([edit.label, edit.icon, edit.do, edit.emphasis], ["Edit", "edit", [{ openDialog: dialog }], undefined], `${key}: Edit opens its dialog`);
    assert.deepEqual([remove.label, remove.icon, remove.do[0], remove.do.at(-1)], ["Remove", "close", { markObsolete: { record: `=data.${record}` } }, { go: { screen: back } }], `${key}: Remove puts it away`);
    assert.deepEqual([remove.confirm, remove.do[1]], [undefined, { notify: "Removed." }], `${key}: Remove asks nothing and says so, with Undo (D-232)`);
    assert.deepEqual(screens[key].content.filter((part) => part.type === "row" && part.content.some((inner) => ["Edit", "Remove this item", "Remove this shop"].includes(inner.label))), [], `${key}: no Edit or Remove row`);
    assert.deepEqual(partsIn(screens[key].content).filter((part) => part.type === "field").map((part) => part.label), key === "item" ? ["Unit", "Usually buy", "Notes", "Keeps once open", "Keeps unopened", "Open once bought", "Any shop"] : ["Order", "Notes"], `${key}: its record's fields are field parts`);
  }
});

test("Shopping's Settings screens each have their own icon", () => {
  const settings = shoppingTemplate().definition.navigation.items.filter((item) => item.settings);
  assert.deepEqual(settings.map((item) => [item.screen, item.icon]), [["items", "box"], ["shops", "shop"], ["units", "tag"], ["setup", "alert"]]);
});

test("Shopping's Shop run says what to do before a shop is picked, its hint above the chips", () => {
  const { content } = shoppingTemplate().definition.screens.run;
  const chips = content.findIndex((part) => part.type === "chips");
  const hint = content.findIndex((part) => part.class === "hint");
  assert.ok(hint >= 0 && hint < chips, "the hint is above the chips");
  assert.equal(content[hint].showIf, undefined, "the hint always shows");
  const ways = content.find((part) => part.type === "records" && part.from === "shopping_shops");
  assert.deepEqual([ways.showIf, ways.empty], [undefined, "Pick the shops you're going to, and what to get at each shows here."]);
});

test("Shopping's style leaves width and margins to the platform", () => {
  const { style } = shoppingTemplate().definition;
  for (const gone of [".app-frame__main", "max-width", "padding-inline", "border-radius"]) assert.equal(style.includes(gone), false, gone);
});

// Scripts know the home's day (D-166, amended): Shopping's and Meal planner's read today(), and their tests give theirs.
test("Shopping's and Meal planner's scripts read the home's day from today(), never from their input", () => {
  for (const key of ["shopping_list", "meal_planner"]) {
    const template = templateNamed(key);
    for (const script of template.scripts) {
      assert.ok(!/input\.today|todayOf|new Date\(\)/u.test(script.code), `${key}.${script.key} reads today()`);
      for (const check of script.tests) assert.ok(!Object.hasOwn(check.input || {}, "today"), `${key}.${script.key}: ${check.name}`);
    }
    assert.ok(!JSON.stringify(template.definition).includes('"today":"=today()"'), `${key}: no screen passes today`);
  }
});

// What its lists do is proven where they run: adding for a meal, ticking and unticking (appsShopping), a swipe and its
// Undo (appsMealPlannerTemplate), a tap's How many (the template's own tests). Here, what they're built on.
test("Meal planner's shopping is Shopping's own list, unticked back onto it from either of its lists", () => {
  const meals = templateNamed("meal_planner");
  assert.deepEqual(meals.uses, ["shopping_wants", "shopping_purchases"]);
  assert.deepEqual(meals.tables.find((table) => table.key === "shopping_wants").fields, [{ key: "meal", type: "link", label: "For meal", target: "meals" }]);
  const toGet = meals.definition.screens.shopping.content.find((part) => part.rows === "=data.toGet");
  const got = meals.definition.screens.shopping.content.find((part) => part.rows === "=data.got");
  for (const part of [toGet, got]) {
    assert.deepEqual(part.leading.checkbox.undo, [{ runScript: { script: "put_back", input: { id: "=row.id" } } }], `${part.rows}: unticking puts it back`);
  }
  assert.equal(JSON.stringify(meals).includes("list_items"), false, "nothing of the old shared list");
});

// A first use's empty home screen offers its next step (the quality pass): Habit tracker's Today adds a habit, active and
// started today, and Budget's month a category, as their Settings screens do; Contact form's inbox, empty, says what
// fills it rather than that every enquiry is answered.
const homeOf = (key) => {
  const template = templateNamed(key);
  const tables = template.tables.map((table) => ({ id: table.key, key: table.key, label: table.key, obsolete: false, fields: table.fields.map((field) => ({ id: field.key, key: field.key, label: field.label || field.key, type: field.type, options: field, obsolete: false })) }));
  return expandApp(template.definition, tables).screens[template.definition.home];
};

test("Habit tracker's and Budget's home screens add their records, so a first use's empty list has its next step", () => {
  for (const [key, label, adds] of [["habits", "Add a habit", /"create":\{"table":"habits","values":"=form.values","preset":\{"active":true,"started":"=today\(\)"\}\}/u], ["budget", "Add a category", /"create":\{"table":"budget_categories","values":"=form.values"\}/u]]) {
    const home = homeOf(key);
    const fab = partOf(home, (part) => part.type === "fab");
    assert.equal(fab?.label, label, key);
    assert.match(steps(partOf(home, (part) => part.type === "dialog" && part.key === fab.do[0].openDialog)?.content), adds, key);
  }
});

// Mercbot itself has no control that makes an app public (D-81: nothing on one computer is; a copy built on Mercbot
// that serves visitors adds it), so the gallery says where the form is public instead of sending people to look for one.
test("Contact form's summary says where its form is public, never sends people to a control Mercbot lacks", () => {
  const { description } = templateSummaries().find((app) => app.key === "contact_form");
  assert.equal(description, "A get-in-touch form and a list of what came in. Visitors can send it where a copy of Mercbot serves public apps.");
});

test("Contact form's inbox, before anyone has written, says what fills it", () => {
  assert.equal(partOf(homeOf("contact_form"), (part) => part.type === "list").empty, "No new enquiries: what people send from the Public form shows here.");
});

// A calendar's card moves by whole days (boards.js movedValues), its end with its start only when the calendar names
// the end: a booking dragged to another day without it would end on the day it was first booked.
test("a calendar of things with a start and an end names both, so moving one moves the whole of it", () => {
  const ENDS = { starts: "ends", start: "end", from: "to", start_date: "end_date" };
  for (const template of TEMPLATES) {
    for (const calendar of objectsIn(template.definition).filter((node) => node.kind === "calendar")) {
      const table = template.tables.find((entry) => entry.key === calendar.from) || CATALOG.get(calendar.from);
      const end = ENDS[calendar.date];
      if (end && table?.fields.some((field) => field.key === end)) assert.equal(calendar.end, end, `${template.key}: its ${calendar.from} calendar ends at ${end}`);
    }
  }
});

// How far off a date is, said inside a sentence (the templates review, 2 Dec): in lower case where the sentence goes on,
// never "Tax due In 12 days."; Car log's are dateWords' own (D-334), and an expected delivery's late is ago, never "It
// was expected 3 days late."
test("Car log and Supplier orders say how far off a date is as part of their sentences", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const said = (key, screen, row) => {
    const { definition } = templateNamed(key);
    const functions = withNamedFormulas(definition.formulas, null);
    const notices = partOf(definition.screens[screen], (part) => part.notices).notices;
    return notices
      .filter((notice) => !notice.showIf || evaluateFormula({ row: "map" }, notice.showIf, { row }, functions))
      .map((notice) => evaluateFormula({ row: "map" }, notice.text, { row }, functions));
  };
  assert.deepEqual(said("car_log", "vehicle", { service_due: "2026-06-05", insurance_renews: "2026-06-09", tax_due: "2026-06-20" }), [
    "Service 3 days late.",
    "Insurance renewal tomorrow.",
    "Tax in 12 days."
  ]);
  assert.deepEqual(said("car_log", "vehicle", { service_due: "2026-06-07", insurance_renews: "2026-06-08", tax_due: "" }), [
    "Service yesterday.",
    "Insurance renewal today."
  ]);
  const car = templateNamed("car_log").definition;
  const next = (service, insurance, tax) => evaluateFormula({}, `=next_thing("${service}", "${insurance}", "${tax}")`, {}, withNamedFormulas(car.formulas, null));
  assert.deepEqual([next("2027-01-20", "", "2026-06-20"), next("2026-06-05", "2026-06-09", "")], ["Tax in 12 days", "Service 3 days late"]);
  const late = { status: "Ordered" };
  assert.deepEqual(
    [said("supplier_orders", "order", { ...late, expected: "2026-06-05" }), said("supplier_orders", "order", { ...late, expected: "2026-06-07" })],
    [["It was expected 3 days ago."], ["It was expected yesterday."]]
  );
});

// A ready-made app promises only what it does: Appointments sends no email when a booking is confirmed (the client sees
// it confirmed under My appointments), and Visitor sign-in tells the home's owners and admins, not the host.
test("Appointments and Visitor sign-in promise only the notices they send", () => {
  const appointments = templateNamed("appointments");
  assert.equal(appointments.description, "Clients sign in with their email, book a service on a public page and see their own appointments; you see what's coming up and confirm, and they see it confirmed there.");
  const request = appointments.definition.screens.book.content.find((node) => node.type === "form").buttons.find((button) => button.label === "Request appointment");
  assert.deepEqual(request.do.filter((step) => step.notify).map((step) => step.notify), ["Thanks: your request is in. It shows as confirmed here once we've confirmed the time."]);
  const visitors = templateNamed("visitor_log");
  assert.equal(visitors.description, "A sign-in page for the reception tablet: visitors say who they're seeing, and the home's owners and admins are told.");
  assert.deepEqual(visitors.definition.screens.welcome.content.filter((node) => node.type === "text").map((node) => node.value), [
    "Thanks, you're signed in.",
    "We've let the office know you're here. Please take a seat."
  ]);
});

// A course can stay at Writing for good when the AI fails after its lessons were queued (the review's Q24), so Plan again
// is pressable while it writes, a lesson still being written perhaps written twice.
// The quality pass (6 Dec, the person's standing rule): a course whose planning AI work failed after it was queued stayed
// "Planning" for good with Plan again off. It's on whatever the course's state, and sets the course to Problem, then
// Planning, so plan_course (which watches the status change to Planning) plans one still planning again.
test("Study's Plan again can be pressed while the course plans or writes, and plans it again from Problem", () => {
  const study = templateNamed("study");
  const functions = withNamedFormulas(study.definition.formulas, null);
  // Wherever it sits (on the course's Change the course tab), the one button so named.
  const found = objectsIn(study.definition.screens).filter((node) => node.type === "button" && node.label === "Plan again");
  assert.equal(found.length, 1);
  const [button] = found;
  const off = (status) => evaluateFormula({ form: "map", data: "map" }, button.disabled, { form: { valid: true }, data: { course: { status } } }, functions);
  assert.deepEqual(["Planning", "Writing", "Problem", "Ready"].map(off), [false, false, false, false]);
  assert.deepEqual(button.do.filter((step) => step.update).map((step) => step.update.set.status), ["Problem", "Planning"]);
  assert.equal(evaluateFormula({ form: "map", data: "map" }, button.disabled, { form: { valid: false }, data: { course: { status: "Writing" } } }, functions), true);
});

/** Every value of `key` in a definition, wherever it is. */
const valuesOf = (node, key, found = []) => {
  if (Array.isArray(node)) node.forEach((entry) => valuesOf(entry, key, found));
  else if (node && typeof node === "object") for (const [name, value] of Object.entries(node)) {
    if (name === key && typeof value === "string") found.push(value);
    else valuesOf(value, key, found);
  }
  return found;
};

// The UX pass: the desk's buttons say what they do, copying has one name, Settings names what it opens as Chorus and the
// table do, the status hint says what leaving it empty does, and no suggestion asks its bot to approve, which only a
// person may.
test("Publishing desk's buttons say what they do, copying has one name, and no suggestion asks the bot to approve", () => {
  const desk = templateNamed("content_calendar");
  const labels = valuesOf(desk.definition, "label");
  for (const label of ["Draft this week's newsletter", "Copy to another channel", "Kinds of channel", "Character limit"]) assert.ok(labels.includes(label), label);
  for (const label of ["Gather the week", "Copy to a channel", "Kinds", "Characters"]) assert.ok(!labels.includes(label), label);
  assert.deepEqual(valuesOf(desk.definition.screens, "title").filter((title) => /^Copy/u.test(title)), ["Copy to another channel"]);
  assert.deepEqual([...new Set(valuesOf(desk.definition, "hint").filter((hint) => /Queued|queue it/u.test(hint)))], ["Leave it empty to queue it now, or pick Draft to approve it later"]);
  assert.deepEqual(desk.definition.suggestions.queue, ["What goes out today?", "Why didn't this one go out?", "Which drafts are ready to approve?"]);
  assert.match(desk.scripts.find((script) => script.key === "newsletter_roundup").code, /notify: `Newsletter drafted from \$\{/u);
});

// Study's make_quiz_rest takes the lessons make_quiz had no room for, with make_quiz's own code: past their opening
// comments the two are the same, so a fix to one is a fix to both.
test("Study's make_quiz_rest runs make_quiz's code, past its opening comment", () => {
  const study = templateNamed("study");
  const body = (key) => study.scripts.find((script) => script.key === key).code.replace(/^(\/\/.*\n)+/u, "");
  assert.equal(body("make_quiz_rest"), body("make_quiz"));
});

// The Test pass (Review readers' point): when several queued posts no longer fit their channel, the note says they keep
// "their" old details, not "its".
test("Publishing desk's note on posts that no longer fit says each keeps its own old details", () => {
  const scripts = templateNamed("content_calendar").scripts.filter((script) => script.code.includes("no longer fit their channel"));
  assert.deepEqual(scripts.map((script) => script.key), ["posts_follow_channel", "posts_follow_kind"], "both scripts that copy a channel's details onto its posts are read");
  for (const script of scripts) {
    assert.ok(script.code.includes("no longer fit their channel and keep their old details"), script.key);
    assert.ok(script.code.includes("no longer fits its channel and keeps its old details"), script.key);
  }
});

// A template whose work needs AI has it switched on when an owner or admin installs it (installTemplate's `allowAi`):
// its card says so, and that installed any other way the app asks one to, never that an owner or admin must still
// switch it on in the Logic tab.
test("a template that needs AI says on its card that an owner's or admin's install switches it on", () => {
  const needs = Object.fromEntries(["study", "learn_to_program", "canary"].map((key) => [key, templateNamed(key).needs]));
  assert.deepEqual(needs, {
    study: {
      ai: true,
      words: "Comes with Learner, a tutor bot, added to the home (or the one it has) to do its AI work. Its AI (AI: bots and pictures) is switched on with it when an owner or admin installs it; installed any other way, the app asks one to switch it on. It reads books and writes courses once it's published."
    },
    learn_to_program: {
      ai: true,
      words: "Comes with Coach, a coding coach bot, added to the home (or the one it has) to do its AI work. Its AI (AI: bots and pictures) is switched on with it when an owner or admin installs it; installed any other way, the app asks one to switch it on. It writes courses and explains failed answers once it's published. Checking answers needs a server with the bots' command line."
    },
    canary: {
      connected: ["gmail"],
      ai: true,
      words: "Needs Gmail connected, and Gmail switched on for the app by an owner or admin in its Logic tab. Its AI is switched on with it when an owner or admin installs it; installed any other way, the app asks one to switch it on."
    }
  });
});

// The UX pass: Learn to program names each thing once (the next lesson is Carry on wherever it's offered, the trained
// model is your model), a quiz's way out says what it stops, and the gallery says what the server needs in the help's
// words, not the sandbox's. The Change the course dialog's Plan it again stays apart from the notice's Plan again, which
// the same screen shows: two buttons of one name there are one too many for its tests.
test("Learn to program names each action once, and its needs in plain words", () => {
  const course = templateNamed("learn_to_program");
  const labels = valuesOf(course.definition, "label");
  for (const label of ["Continue", "Stop"]) assert.ok(!labels.includes(label), label);
  assert.deepEqual(labels.filter((label) => ["Carry on", "Stop the quiz"].includes(label)).sort(), ["Carry on", "Carry on", "Carry on", "Stop the quiz"]);
  assert.equal(course.definition.screens.model.title, "Your model");
  assert.doesNotMatch(course.needs.words, /gVisor|toolbox/u);
  assert.match(course.needs.words, /Checking answers needs a server with the bots' command line\.$/u);
  assert.doesNotMatch(course.scripts.find((script) => script.key === "llm_train").code, /I couldn't read the book/u);
});

// The UX pass: Quotes and invoices' buttons say what they do as its others do ("Mark as …"), a new invoice and quote
// start due and valid for 30 days (as Make the invoice and Tender do), Drafts and All say what they hold, and making an
// invoice from a quote says what it made and what's next.
test("Quotes and invoices start with their 30 days, say what each button does, and say what Make the invoice made", () => {
  const invoices = templateNamed("invoices");
  const { screens } = invoices.definition;
  // Each record's status steps through its moves, which its page offers ("Move to Accepted", D-334), never a button of
  // the bare state.
  const labels = valuesOf(invoices.definition, "label");
  assert.ok(!labels.includes("Accepted") && !labels.includes("Sent"));
  assert.deepEqual([partOf(screens.invoice, (part) => part.type === "record").moves, partOf(screens.quote, (part) => part.type === "record").moves], ["status", "status"]);
  // All invoices is a tab of Invoices (UF-C: a second view of the same records is a tab of their one destination).
  const [toBePaid, all] = screens.invoices.content[0].tabs;
  assert.equal(all.title, "All invoices");
  assert.equal(toBePaid.content[0].preset.due, "=addDays(today(), 30)");
  assert.equal(partOf(screens.quotes, (part) => part.type === "records" && part.from === "quotes").preset.valid_until, "=addDays(today(), 30)");
  assert.equal(screens.invoices.content[1].content[0].empty, "No drafts: a new invoice waits here until you move it to Sent.");
  assert.match(invoices.scripts.find((script) => script.key === "invoice_from_quote").code, /notify: "Made " \+ invoice\.number \+ " from this quote, as a draft: check it, then move it to Sent\."/u);
});

// The UX pass: an event added on Today or Agenda starts now, so it shows there; Remove names the event it removes. Its
// calendars are linked by picking them on the Calendars screen's ready-made part (D-246), never typed in.
test("Calendar's events start now, its calendars are picked, and Remove names the event", () => {
  const calendar = templateNamed("calendar");
  const { screens } = calendar.definition;
  for (const screen of ["day", "upcoming"]) assert.equal(partOf(screens[screen], (part) => part.type === "records").preset.starts, "=now()", screen);
  assert.deepEqual(screens.calendars.content, [{ type: "calendars", title: "Your calendars" }]);
  assert.equal(screens.event.content.find((part) => part.type === "dialog" && part.key === "remove").title, "=\"Remove “\" + data.events_record.title + \"”?\"");
});

// The UX pass: Canary's buttons say what they do (it judges only the mail still waiting, and draws a canary), and its
// empty lists promise nothing Canary doesn't do.
test("Canary's buttons say what they do and its empty lists promise only what it does", () => {
  const canary = templateNamed("canary");
  const labels = valuesOf(canary.definition, "label");
  for (const label of ["Judge waiting mail", "Draw a canary"]) assert.ok(labels.includes(label), label);
  assert.deepEqual(valuesOf(canary.definition, "empty"), ["Nothing urgent right now: urgent mail shows here within the hour.", "No mail yet: Canary reads the new mail in your Gmail inbox every hour and lists it here."]);
});

/** A screen part's actions (a record's bar), each with the values its steps set. */
const actionsIn = (definition) => objectsIn(definition).flatMap((node) => (Array.isArray(node.actions) ? node.actions : [])).map((action) => {
  const sets = [];
  JSON.stringify(action.do || [], (key, value) => (key === "set" && value && typeof value === "object" ? (sets.push(...Object.values(value)), value) : value));
  return { label: action.label, sets: sets.filter((value) => typeof value === "string" && !value.startsWith("=")) };
});

// The UX pass: a record's buttons sit in its bar as icons named by their labels and in its ⋮ menu, where a bare state
// ("Paid", "Shipped", "Answered") reads as what the record is, not what the button does. Each says what it does, a
// status one "Mark as …", as Quotes and invoices' did. It holds for every ready-made app, so a new one is checked too.

// Labels that read as the state a button leaves, not what it does.
const BARE_STATE = new RegExp("^Mark (?!as )|^Cancel it$|^Request it$|^Signed out$|^Not answered$|^Planning it$|^Contacted today$|^Being repaired$|^Gave up$" +
  "|^(?:Paid|Renewed|Reviewed|Watered|Favourite|Cancelled it|Started again)$", "u");

test("a ready-made app's record buttons say what they do, never the bare state they set, marking as Mark as", () => {
  for (const { key, definition } of TEMPLATES) {
    for (const { label, sets } of actionsIn(definition)) {
      assert.ok(!sets.some((value) => value.toLowerCase() === label.toLowerCase()), `${key}: "${label}" is the state it sets`);
      assert.doesNotMatch(label, BARE_STATE, `${key}: "${label}"`);
    }
  }
});

const recordsNames = (key) => valuesOf(templateNamed(key).definition.screens, "name");

// The UX pass: one name for each thing, so the add button and Remove's question say the name the rest of the app does
// (Contacts' people, Goals' goals, Takings' cash-ups), and empty lists point to the button by its name, not "the bar".
test("Contacts, Goals and Takings add and remove by the name the rest of the app uses", () => {
  assert.ok(recordsNames("contacts").includes("person") && !recordsNames("contacts").includes("contact"));
  assert.ok(recordsNames("okrs").includes("goal") && !recordsNames("okrs").includes("objective"));
  assert.ok(recordsNames("takings").includes("cash-up") && !recordsNames("takings").includes("day"));
  const contacts = valuesOf(templateNamed("contacts").definition, "empty");
  assert.ok(contacts.every((empty) => !/from the bar/u.test(empty)), contacts.join(" / "));
  assert.ok(!valuesOf(templateNamed("contacts").definition, "notify").includes("Added."));
  const takings = partOf(templateNamed("takings").definition.screens[templateNamed("takings").definition.home], (part) => part.type === "records");
  assert.equal(takings.preset.counted_by, "=me.id");
});

// The UX pass: forms show the format and the unit before typing, the staff's forms name the visitor or client, not "you",
// and a hint promises nothing the app doesn't do (Family health sends no reminders).
test("ready-made forms show formats and units first, name whom they're about, and promise no reminder they don't send", () => {
  assert.ok(!JSON.stringify(templateNamed("family_health").definition).includes("For a reminder"));
  const numbers = [];
  JSON.stringify(templateNamed("memberships").definition.screens, (key, value) => (value?.field === "member_number" ? (numbers.push(value.hint), value) : value));
  assert.deepEqual(numbers, ["Like M-0042", "Like M-0042"]);
  assert.ok(JSON.stringify(templateNamed("car_log").definition).includes('{"field":"odometer","label":"Odometer","suffix":"miles"}'));
  assert.ok(JSON.stringify(templateNamed("visitor_log").definition).includes('{"field":"name","label":"Name"}'));
  assert.equal(JSON.stringify(templateNamed("appointments").definition).split('{"field":"name","label":"Client\'s name"}').length - 1, 3);
  assert.ok(!JSON.stringify(templateNamed("stock")).includes("SKU"));
});

// The UX pass: smaller word and default fixes from walking the ready-made apps.
test("ready-made apps' words say what's there, and their defaults are what the software knows", () => {
  const appointments = JSON.stringify(templateNamed("appointments").definition);
  assert.ok(appointments.includes("Request appointment") && !appointments.includes("Request it") && !appointments.includes("Not offered"));
  assert.deepEqual(templateNamed("shifts").definition.suggestions.today, ["Who's on today?", "Who's working Saturday?"]);
  assert.ok(!JSON.stringify(templateNamed("hiring").definition).includes("applicant"));
  assert.ok(!JSON.stringify(templateNamed("habits").definition).includes("Ticks each week"));
  assert.ok(valuesOf(templateNamed("supplier_orders").definition, "label").includes("Items") && !valuesOf(templateNamed("supplier_orders").definition, "label").includes("Lines"));
  const jobs = templateNamed("work_orders");
  assert.doesNotMatch(jobs.description, /board/u);
  assert.equal(jobs.definition.screens.jobs.content[0].tabs.find((tab) => tab.title.startsWith("All")).title, "All jobs");
  const presets = JSON.stringify(jobs.definition.screens).match(/"preset":\{[^}]*\}/gu);
  assert.equal(presets.length, 2);
  for (const preset of presets) assert.match(preset, /"starts":"=today\(\)","finishes":"=today\(\)"/u);
  // A retired asset can be brought back: Retired moves to In use, as Back in use did.
  const assetStatus = templateNamed("assets").tables.find((table) => table.key === "assets").fields.find((field) => field.key === "status");
  assert.deepEqual(assetStatus.moves.Retired, ["In use"]);
});

// due_now hands a publishing bot every approved post (Queued or Typed in) due today or before; a sample's post is
// someone else's words, so the sample's unposted posts wait as Drafts for the person's tick and never come due.
test("Content calendar's sample has no approved post, so due_now never hands a publishing bot a sample", () => {
  const calendar = templateNamed("content_calendar");
  const counts = {};
  for (const post of calendar.sample.publishing_posts) counts[post.status] = (counts[post.status] || 0) + 1;
  assert.deepEqual(counts, { Posted: 25, Failed: 1, Draft: 13 });
});

// Get BotApps' list on the help page (help/apps-templates.md) says what each ready-made app's card says, word for word, so
// a card changed in the pass never leaves the help describing a button or a screen the app no longer has.
test("help's list of ready-made apps says what each app's card says", () => {
  const help = readFileSync(new URL("../../help/apps-templates.md", import.meta.url), "utf8");
  const rows = [...help.matchAll(/^\| \*\*(.+?)\*\* \| (.+?) \| (?:.+?) \|$/gmu)].map(([, name, text]) => [name, text]);
  assert.deepEqual(rows.map(([name]) => name).sort(), TEMPLATES.map((template) => template.name).sort(), "every app once");
  assert.deepEqual(rows.filter(([name, text]) => TEMPLATES.find((template) => template.name === name).description !== text).map(([name]) => name), []);
});

// Home maintenance's card names its button as the app has it: Done today, not Done.
test("Home maintenance's card names the button that plans the next job as the app has it", () => {
  const maintenance = templateNamed("home_maintenance");
  assert.ok(actionsIn(maintenance.definition).some((action) => action.label === "Done today"));
  assert.equal(maintenance.description, "Boiler service, gutters, smoke alarms: what's due when, who does it, what it cost. Press Done today and the next one is planned.");
});

// An app's tile is its picture drawn white on its colour (AppTile.vue), so a ready-made app wears one of the tile colours
// (src/theme/palettes.js APP_COLOURS, each 4.9:1 or more under white; docs/ui-style.md section 1, content colours).
test("each ready-made app wears one of the app tile colours", async () => {
  const { APP_COLOURS } = await import("../../src/theme/palettes.js");
  const colours = new Set(APP_COLOURS.map((colour) => colour.value));
  assert.deepEqual(TEMPLATES.filter((template) => !colours.has(template.color)).map((template) => `${template.key} ${template.color}`), []);
});

// A ready-made app's own style keeps to docs/ui-style.md (section 6, an app's screens are "inside this guide's roles, type
// scale and radii"): sizes on the scale in px (section 2), weights 400 and 600, radii of 8, 12 or 16px (section 4), the
// phone breakpoint at 599px (section 7), and no font of its own (section 2's one font; code in Mercbot's code font).
test("a ready-made app's own style keeps to the guide's type scale, weights, radii, font and breakpoint", () => {
  const SIZES = new Set(["11px", "12px", "13px", "14px", "15px", "18px", "22px"]);
  const problems = [];
  for (const template of TEMPLATES.filter((entry) => entry.definition.style)) {
    const css = template.definition.style;
    const say = (what) => problems.push(`${template.key}: ${what}`);
    for (const [, size] of css.matchAll(/font-size:\s*([^;}]+)/gu)) if (!SIZES.has(size.trim())) say(`font-size ${size.trim()}`);
    for (const [, font] of css.matchAll(/\bfont:\s*([^;}]+)/gu)) if (!/^(?:11|12|13|14|15|18|22)px\/\d+px ui-monospace/u.test(font.trim())) say(`font ${font.trim()}`);
    for (const [, weight] of css.matchAll(/font-weight:\s*([^;}]+)/gu)) if (!["400", "600"].includes(weight.trim())) say(`font-weight ${weight.trim()}`);
    for (const [, radius] of css.matchAll(/border-radius:\s*([^;}]+)/gu)) if (!["8px", "12px", "16px", "50%"].includes(radius.trim())) say(`border-radius ${radius.trim()}`);
    for (const [, width] of css.matchAll(/@media[^{]*max-width:\s*(\d+)px/gu)) if (width !== "599") say(`breakpoint ${width}px`);
    for (const [, family] of css.matchAll(/font-family:\s*([^;}]+)/gu)) if (!family.trim().startsWith("ui-monospace")) say(`font-family ${family.trim()}`);
  }
  assert.deepEqual(problems, []);
});

// A section's title on a ready-made app's own screen has its icon on a tonal tile (D-177, amended), as a records piece's
// label does: Material's coloured section header, never a grey line of words. A public page's heading is the page's own.
test("each section title of a ready-made app's own screens carries its icon", () => {
  const bare = [];
  for (const template of TEMPLATES) {
    for (const [key, screen] of Object.entries(template.definition.screens)) {
      if (screen.public) continue;
      for (const node of objectsIn(screen.content)) {
        if (node.type === "text" && node.size === "title" && !node.icon) bare.push(`${template.key}.${key}: "${node.value}"`);
        if (node.type === "records" && node.label && !node.icon) bare.push(`${template.key}.${key}: records "${node.label}"`);
      }
    }
  }
  assert.deepEqual(bare, []);
});

// A supporting pane on a compact or medium window (D-170 amended, screenShape.js SUPPORTING_NARROW): one holding what its
// screen doesn't (closed, past or put-away records) goes below the screen, so a phone reaches it; one repeating some of the
// screen's own list stays beside it on a wide window and hidden on a narrow one, where it would only add length.
test("a ready-made app's pane of what its screen doesn't hold goes below it on a phone, and one repeating its list doesn't", () => {
  const narrowOf = (key, screen) => templateNamed(key).definition.screens[screen].content.find((part) => part.type === "supporting").narrow ?? "hidden";
  const below = [["contact_form", "inbox"], ["event_signups", "events"], ["feedback", "inbox"], ["gift_ideas", "gifts"], ["gift_ideas", "wishes"],
    ["helpdesk", "tickets"], ["hiring", "candidates"], ["incidents", "incidents"], ["projects", "projects"], ["purchase_requests", "requests"],
    ["reading_list", "shelf"], ["staff", "directory"], ["subscriptions", "bills"], ["subscriptions", "subscriptions"], ["todos", "lists"]];
  const beside = [["appointments", "upcoming"], ["contacts", "people"], ["expenses", "claims"],
    ["memberships", "members"], ["orders", "orders"], ["recipes", "recipes"], ["stock", "items"],
    ["supplier_orders", "orders"], ["training", "records"]];
  assert.deepEqual(below.map(([key, screen]) => `${key}.${screen} ${narrowOf(key, screen)}`), below.map(([key, screen]) => `${key}.${screen} below`));
  assert.deepEqual(beside.map(([key, screen]) => `${key}.${screen} ${narrowOf(key, screen)}`), beside.map(([key, screen]) => `${key}.${screen} hidden`));
});

// The UI pass's follow-ups on the ready-made apps' screens (UF-C, the templates reviewers' questions, each recommended
// answer taken). Every part of a screen, those in tabs and panes included.
const everyPart = (nodes) => (Array.isArray(nodes) ? nodes : []).flatMap((node) => (node && typeof node === "object"
  ? [node, ...everyPart(node.type === "dialog" ? [] : node.content), ...(node.tabs || []).flatMap((tab) => everyPart(tab.content))]
  : []));
const TONES = new Set(["success", "warning", "danger", "neutral", "primary"]);
/**
 * The words a tone can come out as: a plain tone as it is, a formula's quoted words after its ? and : (not its tests,
 * nor what it hands a *_tone formula, whose own words are checked as a formula).
 */
const toneResults = (tone) => (tone.startsWith("=")
  ? [...tone.replace(/\b\w+_tone\((?:[^()]|\([^()]*\))*\)/gu, "_").matchAll(/[?:]\s*\(?\s*"([^"]*)"/gu)].map(([, word]) => word)
  : [tone]);
/** The fields of its row a formula reads. */
const rowFields = (formula) => [...new Set([...String(formula ?? "").matchAll(/\brow\.([a-z_]\w*)/gu)].map(([, key]) => key))];

// A status is a chip with its tone (building-apps: "success, warning, danger"), so the same kind of state looks the same
// in every app: a named colour (purple, teal, orange) is for what a record or its category names, never a state. A
// formula named *_tone gives tones only; one giving a category's colour is named *_colour.
test("a ready-made app's status chips, tiles and notices speak in tones, never a named colour", () => {
  const off = [];
  for (const template of TEMPLATES) {
    const { formulas = {}, screens } = template.definition;
    for (const [name, { formula }] of Object.entries(formulas)) {
      if (name.endsWith("_tone")) off.push(...toneResults(formula).filter((word) => !TONES.has(word)).map((word) => `${template.key} ${name}: ${word}`));
    }
    for (const tone of valuesOf(screens, "tone")) {
      if (/_colour\(|\.colour\b/u.test(tone)) continue;
      off.push(...toneResults(tone).filter((word) => !TONES.has(word)).map((word) => `${template.key}: ${word} in ${tone}`));
    }
  }
  assert.deepEqual(off, []);
});

// A colour that stands for a category (a kind, an area, a crew) means something only where the row names that category:
// an avatar or chip coloured by one the row doesn't say is a code nobody was given, so it takes the neutral colour.
test("a ready-made app colours an avatar or a chip by a category only where its row names the category", () => {
  const unnamed = [];
  for (const template of TEMPLATES) {
    for (const [key, screen] of Object.entries(template.definition.screens)) {
      for (const part of everyPart(screen.content)) {
        if (typeof part.colour === "string" && part.colour.startsWith("=") && !/\brow\.colour\b/u.test(part.colour)) {
          const named = [part.title, part.overline, part.supporting, part.chip?.value, part.groupBy].flatMap(rowFields);
          if (rowFields(part.colour).some((field) => !named.includes(field))) unnamed.push(`${template.key}.${key}: ${part.colour}`);
        }
        for (const chip of [...(part.chips || []), ...(part.chip ? [part.chip] : [])]) {
          if (/_colour\(/u.test(chip.tone ?? "") && rowFields(chip.tone).some((field) => !rowFields(chip.value).includes(field))) unnamed.push(`${template.key}.${key}: chip ${chip.value} in ${chip.tone}`);
        }
      }
    }
  }
  assert.deepEqual(unnamed, []);
});

// A second view of the same records (what's due, what's done, everything, mine) is part of the one destination, never a
// destination of its own (building-apps: "never a second main screen in the navigation"; D-168's destinations are an
// app's places): two views of one list are tabs of its screen, and what a screen's list leaves out is its pane below.
test("a ready-made app's second view of the same records is a tab or a pane of their one destination", () => {
  const destinations = (key) => templateNamed(key).definition.navigation.items.filter((item) => !item.settings).map((item) => item.screen);
  const tabsOf = (key, screen) => everyPart(templateNamed(key).definition.screens[screen].content).find((part) => part.type === "tabs")?.tabs.map((tab) => tab.title);
  const tabs = {
    canary: ["urgent", ["urgent"], ["Urgent", "All mail"]],
    invoices: ["invoices", ["invoices", "quotes", "summary"], ["To be paid", "All invoices"]],
    job_applications: ["applications", ["applications"], ["By stage", "Next steps"]],
    policies: ["policies", ["policies"], ["By area", "Reviews due", "Retired"]],
    purchase_requests: ["requests", ["requests"], ["Requests", "Over 1,000"]],
    timesheets: ["entries", ["entries", "week", "clients"], ["Everyone", "Mine"]],
    visitor_log: ["here", ["here", "sign_in"], ["Here now", "All visits"]],
    watchlist: ["board", ["board"], ["To watch", "All"]],
    work_orders: ["jobs", ["jobs", "schedule"], ["Open", "All jobs"]]
  };
  for (const [key, [screen, places, titles]] of Object.entries(tabs)) {
    assert.deepEqual([destinations(key), tabsOf(key, screen)], [places, titles], key);
  }
  const school = templateNamed("school").definition;
  assert.deepEqual(destinations("school"), ["todo", "calendar"]);
  const done = school.screens.todo.content.find((part) => part.type === "supporting");
  assert.deepEqual([done.label, done.narrow, done.content[0].where], ["Done", "below", "=done == true"]);
  for (const [key, screen] of [["canary", "all"], ["invoices", "all"], ["job_applications", "next"], ["policies", "due"], ["purchase_requests", "big"],
    ["school", "done"], ["timesheets", "mine"], ["visitor_log", "visits"], ["watchlist", "titles"], ["work_orders", "all"]]) {
    assert.equal(templateNamed(key).definition.screens[screen], undefined, `${key}.${screen}`);
  }
});

// Say each fact once (building-apps: "in the focal value, a notice or a chip, never all three"): a list row never says one
// of its fields in three of its overline, line, chip, avatar colour and group heading, and a grouped list's chip and
// avatar don't repeat its heading.
test("a ready-made app's list row says each of its facts at most twice, and a group's heading isn't repeated by its rows' chips", () => {
  const thrice = [];
  for (const template of TEMPLATES) {
    for (const [key, screen] of Object.entries(template.definition.screens)) {
      for (const part of everyPart(screen.content).filter((node) => (node.type === "records" || node.type === "list") && node.title)) {
        const slots = [part.overline, part.supporting, part.chip?.value, part.colour, part.groupBy].map(rowFields);
        for (const field of new Set(slots.flat())) if (slots.filter((fields) => fields.includes(field)).length >= 3) thrice.push(`${template.key}.${key}: ${field}`);
      }
    }
  }
  assert.deepEqual(thrice, []);
  const list = (key, screen) => everyPart(templateNamed(key).definition.screens[screen].content).find((part) => part.type === "records");
  for (const [key, screen] of [["okrs", "objectives"], ["hiring", "candidates"]]) {
    const { groupBy, chip, colour } = list(key, screen);
    assert.deepEqual([Boolean(groupBy), chip, colour], [true, undefined, undefined], `${key}.${screen}`);
  }
  // Overdue is To be paid's heading and its chip says how late: the avatar isn't red as well.
  const toBePaid = list("invoices", "invoices");
  assert.deepEqual([toBePaid.groupBy, toBePaid.chip.value, toBePaid.colour], ['=row.overdue ? "Overdue" : "Waiting to be paid"', "=dateWords(row.due)", undefined]);
});

// A record's page says its state once: overdue in its notice (not a late chip and a red total as well), a red project
// in its notice, a post that didn't go out in its notice, a cancelled plan in its notice, a book's state on its focal
// tile, a lesson being written in its notice; and a chip never repeats the focal value.
test("a ready-made app's record page says each state once, in its notice or its focal tile", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const page = (key, screen, row, data = {}) => {
    const { definition } = templateNamed(key);
    const functions = withNamedFormulas(definition.formulas, null);
    const record = definition.screens[screen].content.find((part) => part.type === "record");
    const scope = { row, data, params: {} };
    const types = { row: "map", data: "map", params: "map" };
    const shows = (node) => !node.showIf || evaluateFormula(types, node.showIf, scope, functions) === true;
    const said = (value) => (typeof value === "string" && value.startsWith("=") ? evaluateFormula(types, value, scope, functions) : value);
    return {
      focus: record.focus ? said(record.focus.tone) : null,
      chips: (record.chips || []).filter(shows).map((chip) => said(chip.value)),
      notices: (record.notices || []).filter(shows).length
    };
  };
  assert.deepEqual(page("invoices", "invoice", { number: "INV-1", status: "Sent", due: "2026-06-01", overdue: true, total: 1000 }), { focus: "primary", chips: ["Sent"], notices: 1 });
  assert.deepEqual(page("invoices", "invoice", { number: "INV-1", status: "Sent", due: "2026-06-20", overdue: false, total: 1000 }), { focus: "primary", chips: ["Sent", "In 12 days"], notices: 0 });
  assert.deepEqual(page("projects", "project", { name: "Site", status: "Active", health: "Red", starts: "", ends: "" }), { focus: "primary", chips: [], notices: 1 });
  assert.deepEqual(page("projects", "project", { name: "Site", status: "Active", health: "Amber", starts: "", ends: "" }), { focus: "primary", chips: ["Amber"], notices: 0 });
  const failed = page("content_calendar", "post", { title: "Hi", status: "Failed", ideal_at: "2026-06-01T09:00:00Z", problem: "", over: false, limit: 0, characters: 2, kind: "" });
  assert.deepEqual(failed, { focus: "primary", chips: [], notices: 1 });
  assert.deepEqual(page("family_calendar", "event", { title: "Picnic", status: "Cancelled", starts: "2026-06-10" }).chips, []);
  assert.deepEqual(page("study", "lesson", { status: "Writing", questions: 0, id: "1" }, { mine: [] }).chips.filter((chip) => chip === "Being written"), []);
  const repeats = [];
  for (const template of TEMPLATES) {
    for (const [key, screen] of Object.entries(template.definition.screens)) {
      for (const record of everyPart(screen.content).filter((part) => part.type === "record" && part.focus)) {
        if ((record.chips || []).some((chip) => chip.value === record.focus.value)) repeats.push(`${template.key}.${key}`);
      }
    }
  }
  assert.deepEqual(repeats, []);
});

// An empty list a person can add to says how (building-apps: "a sentence saying what would be there and how to add it"),
// and one that fills by itself says what fills it.
test("a ready-made app's empty list that adds says how to add, or what fills it", () => {
  const SAYS_HOW = /\badd\b|\bwith the button\b|\babove\b|\bshare\b|\bwrite\b|\blog\b|\bbook\b|\bask\b|\bsave\b|\bnote\b|\breport\b|\bcash up\b|\bshows? here\b|\bsign in on\b/iu;
  const silent = [];
  for (const template of TEMPLATES) {
    for (const [key, screen] of Object.entries(template.definition.screens)) {
      for (const part of everyPart(screen.content)) {
        if (part.type === "records" && part.add !== false && !["board", "calendar", "timeline"].includes(part.kind) && !SAYS_HOW.test(part.empty)) silent.push(`${template.key}.${key}: ${part.empty}`);
      }
    }
  }
  assert.deepEqual(silent, []);
  const empty = (key, screen, found) => everyPart(templateNamed(key).definition.screens[screen].content).find(found).empty;
  assert.equal(empty("shopping_list", "shop", (part) => part.rows === "=data.route"), "Nothing to get here: add it to your List.");
  assert.equal(empty("shopping_list", "run", (part) => part.rows === "=data.run"), "Nothing on the list to get there: add it to your List.");
  assert.equal(empty("staff", "person", (part) => part.type === "table"), "No private details yet: add them with Add private details.");
  assert.equal(empty("visitor_log", "here", (part) => part.type === "records" && part.from === "office_visits"), "Nobody's signed in right now: visitors sign in on the Sign-in page.");
});

// A public page that thanks a visitor says what happens next, as Event sign-ups' and Visitor sign-in's do.
test("Contact form's thanks says what happens next and offers another message", () => {
  const thanks = templateNamed("contact_form").definition.screens.thanks;
  assert.deepEqual(thanks.content.map((part) => [part.type, part.value ?? part.label]), [
    ["text", "Thanks, your message is in."],
    ["text", "We'll reply to the email address you gave."],
    ["button", "Send another message"]
  ]);
});

// A tile says the bot a template comes with by its name (D-296): every template's bot is a library bot with a name, the
// one the bots' `botName` gives the Templates tab, so no tile ever says "Comes with" a slug or nothing.
test("every template's bot is a library bot with a name, as its tile says it", () => {
  const unnamed = templateSummaries().filter((template) => template.bots.some((slug) => !LIBRARY.get(slug)?.name)).map((template) => template.key);
  assert.deepEqual(unnamed, []);
  assert.equal(LIBRARY.get(templateSummaries().find((template) => template.key === "content_calendar").bot).name, "Chorus");
});

// A totals query's where sees only its own table's fields (shared/where.js), so a line never sees its order's status, nor
// an expense item its claim's: a chart over lines counts every order's, and its words say what it counts.
test("Customer orders' units chart counts every order's lines, cancelled ones too, and says units ordered, never sold", () => {
  const { summary } = templateNamed("orders").definition.screens;
  assert.equal(summary.data.byProduct.where, undefined, "every line");
  const chart = objectsIn(summary.content).find((part) => part.rows === "=data.byProduct");
  assert.equal(chart.label, "Units ordered by product");
});

test("Expense claims' Spending adds up every claim's items, drafts and rejected ones too, and its charts and totals say every claim", () => {
  const { spending } = templateNamed("expenses").definition.screens;
  assert.deepEqual([spending.data.byMonth.where, spending.data.byCategory.where], [undefined, undefined], "every item");
  const labels = objectsIn(spending.content).filter((part) => ["chart", "totals"].includes(part.type)).map((part) => [part.type, part.label]);
  assert.deepEqual(labels, [["chart", "Spending by month, every claim"], ["chart", "By category, every claim"], ["totals", "By category, every claim"]]);
});

// Reading list's Your year: its chart of books finished each month and its pages read count the same twelve months, this
// one and the eleven before, so a book finished early in the month a year ago is in neither.
test("Reading list's Your year charts the same twelve months its pages read add up", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const { year } = templateNamed("reading_list").definition.screens;
  const kept = (where) => ["2025-06-20", "2025-07-01", "2026-06-08"].map((finished) => evaluateFormula({ status: "string", finished: "string" }, where, { status: "Finished", finished }));
  assert.deepEqual(kept(year.data.pages.where), [false, true, true]);
  assert.deepEqual(kept(year.data.byMonth.where), [false, true, true]);
});
