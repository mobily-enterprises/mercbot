import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables, templateSummaries } from "../../packages/apps/src/server/templates.js";
import { CATALOG, needsOf } from "../../packages/apps/src/server/tableCatalog.js";
import { readFileSync, readdirSync } from "node:fs";
import { APP_ICON_NAMES } from "../../packages/apps/src/shared/appIcons.js";

const { TEMPLATES } = __testables;

// Every ready-made app passes the same save check as the Builder's apps, against its own tables and the shared tables
// it uses (D-130) with those they link to, and its sample records only use those tables' fields, each link to another of
// the sample's records naming one.
test("each template is a valid app on its own tables", () => {
  const files = readdirSync(new URL("../../packages/apps/templates/", import.meta.url)).filter((name) => name.endsWith(".json"));
  assert.deepEqual(TEMPLATES.map((template) => template.key).sort(), files.map((name) => name.replace(/\.json$/u, "")).sort(), "one template per file");
  assert.ok(TEMPLATES.length >= 58, `${TEMPLATES.length} templates`);
  const AUDIENCES = ["corporate", "business", "family", "personal"];
  for (const template of TEMPLATES) {
    // Each wears a picture that fits it and says which kinds of use it serves, in the filter's order.
    assert.ok(APP_ICON_NAMES.includes(template.glyph), `${template.key}: glyph ${template.glyph}`);
    assert.ok(template.audiences?.length && template.audiences.every((key) => AUDIENCES.includes(key)), `${template.key}: audiences`);
    assert.deepEqual(template.audiences, AUDIENCES.filter((key) => template.audiences.includes(key)), `${template.key}: audiences in order`);
    const shared = new Set();
    const add = (key) => {
      if (shared.has(key)) return;
      shared.add(key);
      needsOf(CATALOG.get(key)).forEach(add);
    };
    (template.uses || []).forEach(add);
    // A table of the template's own with a shared table's key adds its fields to that table, as installing does.
    const sharedTables = [...shared].map((key) => CATALOG.get(key)).map((entry) => {
      const extra = template.tables.find((table) => table.key === entry.key);
      return extra ? { ...entry, fields: [...entry.fields, ...extra.fields.filter((field) => !entry.fields.some((known) => known.key === field.key))] } : entry;
    });
    // A personal table (D-145) has its Whose field, the person each record is.
    const whose = { key: "whose", type: "person", options: { owner: true } };
    const own = [...sharedTables, ...template.tables.filter((table) => !shared.has(table.key)).map((table) => (table.personal ? { ...table, fields: [...table.fields, whose] } : table))];
    const tables = own.map((table) => ({
      id: `t_${table.key}`,
      key: table.key,
      label: table.key,
      obsolete: false,
      fields: table.fields.map((field) => ({ id: `f_${table.key}_${field.key}`, key: field.key, label: field.key, type: field.type, options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}`, ...(field.options?.owner ? { owner: true } : {}) }, obsolete: false }))
    }));
    // With the scripts it brings (D-141): its buttons and data name them, and its formulas call its functions (D-143).
    const scripts = (template.scripts || []).map((script) => ({ key: script.key, kind: script.kind, params: script.settings?.params || [] }));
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
    if (template.bot) {
      const bot = JSON.parse(readFileSync(new URL(`../../bot-templates/${template.bot}.json`, import.meta.url), "utf8"));
      const comingWith = TEMPLATES.filter((other) => other.bot === template.bot).map((other) => other.key);
      assert.ok(comingWith.includes(bot.appTemplate), `${template.key}: its bot ${template.bot} names ${bot.appTemplate}, not one of ${comingWith.join(", ")}`);
    }
    assert.ok(template.name && template.description && template.icon && /^#[0-9A-F]{6}$/iu.test(template.color), `${template.key}: name, description, icon and colour`);
  }
});

// Templates come with their natural bot from the library (D-148, the owner, 28 Nov): each one whose work a library bot
// does, and only those; several may share one bot, which a home then has once.
test("each template that has a natural bot in the library comes with it", () => {
  const paired = Object.fromEntries(TEMPLATES.filter((template) => template.bot).map((template) => [template.key, template.bot]));
  assert.deepEqual(paired, {
    appointments: "appointment-bookings",
    bookings: "appointment-bookings",
    budget: "money-check-in",
    chores: "family-chores-rota",
    contact_form: "website-enquiries",
    content_calendar: "social-post-calendar",
    contracts: "supplier-contract-tracker",
    crm: "customer-follow-up",
    family_calendar: "kids-activities-planner",
    habits: "habit-tracker",
    hiring: "recruiting-coordinator",
    home_maintenance: "home-maintenance-log",
    household_bills: "household-bills-tracker",
    invoices: "receipts-and-invoices",
    job_applications: "job-search-helper",
    learn_to_program: "coach",
    leave: "time-off-tracker",
    meal_planner: "weekly-meal-planner",
    meetings: "meeting-recap-writer",
    onboarding: "new-starter-onboarding",
    plants: "plant-care",
    quotes: "quote-writer",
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
  const budget = TEMPLATES.find((template) => template.key === "budget");
  const { bot: _bot, ...before } = budget;
  assert.notEqual(templateVersionOf(budget), templateVersionOf(before));
  assert.equal(templateVersionOf({ ...budget, bot: "money-check-in" }), templateVersionOf(budget));
  const journal = TEMPLATES.find((template) => template.key === "journal");
  assert.equal(templateVersionOf(journal), templateVersionOf({ ...journal, bot: undefined }));
});

// The Templates tab, and a copy's first-run screens, learn the bot each template comes with (D-148).
test("each template's summary names the bot it comes with, or none", () => {
  const byKey = Object.fromEntries(templateSummaries().map((entry) => [entry.key, entry]));
  assert.deepEqual([byKey.meal_planner.bot, byKey.recipes.bot, byKey.journal.bot], ["weekly-meal-planner", "weekly-meal-planner", null]);
});

// The Templates tab learns each template's picture, kinds of use and what its screens do (D-141).
test("each template's summary carries its picture, kinds of use and what its screens do", () => {
  const byKey = Object.fromEntries(templateSummaries().map((entry) => [entry.key, entry]));
  assert.deepEqual([byKey.invoices.icon, byKey.invoices.audiences], ["receipt", ["business"]]);
  assert.ok(byKey.invoices.abilities.includes("lines"), "invoices add up their lines");
  assert.ok(byKey.event_signups.abilities.includes("public") && byKey.event_signups.abilities.includes("sends"), "a public page that sends");
  assert.ok(byKey.staff.abilities.includes("private"), "staff records keep salaries in a table meant to be private");
  assert.ok(templateSummaries().every((entry) => entry.icon !== "star" || TEMPLATES.find((template) => template.key === entry.key).glyph === "star"), "no template falls back to the star");
});

// Every app has a bot to talk to (D-147): the courses tell theirs how to help, and the most-used templates offer
// questions on their main screens; the save check above holds each to plain words, at most 4 a screen of 80 characters.
test("the courses brief their bot, and the most-used templates suggest questions on their main screens", () => {
  const named = (key) => TEMPLATES.find((template) => template.key === key).definition;
  for (const key of ["study", "learn_to_program", "llm_course"]) {
    assert.ok(named(key).brief?.includes("hint before an answer"), `${key}: its bot gives hints before answers`);
  }
  assert.deepEqual(named("learn_to_program").suggestions.lesson, ["What's wrong with my code?", "Give me a hint", "Why did my test fail?", "Run my code"]);
  assert.deepEqual(named("study").suggestions.lesson, ["Explain this lesson more simply", "Give me an example", "Quiz me on this"]);
  const lessons = Object.keys(named("llm_course").screens).filter((screen) => /^l\d\d$/u.test(screen));
  assert.deepEqual(lessons.filter((screen) => !named("llm_course").suggestions[screen]), [], "every lesson of Make your own LLM has its questions");
  for (const key of ["shopping_list", "budget", "household_bills", "crm", "helpdesk", "recipes", "chores", "workouts"]) {
    assert.ok(named(key).suggestions?.[named(key).home]?.length, `${key}: questions on its first screen`);
  }
});

// Study's bookshelf says where each book is: a book whose file is in but not read yet says so, never that it waits for one.
test("Study tells a book waiting for its file from one whose file is being opened", () => {
  const study = TEMPLATES.find((template) => template.key === "study");
  const functions = withNamedFormulas(study.definition.formulas, null);
  const state = (status, file) => evaluateFormula({}, `=book_state("${status}", 0.0, 0.0, "${file}")`, {}, functions);
  assert.equal(state("Waiting", ""), "⏳ Waiting for its file");
  assert.equal(state("Waiting", "vet-nursing.pdf"), "📖 Opening its file…");
  assert.equal(state("", "vet-nursing.pdf"), "📖 Opening its file…");
  assert.equal(state("Problem", "vet-nursing.pdf"), "😕 Problem");
});

// The Shopping list opens on the list itself (the person, 29 Nov: "It should just show the list when opened, with the
// + FAB, etc. and search at the very top, small", D-163): its search is the screen's first part, and adding is a
// floating Add that opens the item's form in a dialog. How many reads as one value, its unit after it.
test("the Shopping list is its list first, searchable, with Add floating over it", () => {
  const shopping = TEMPLATES.find((template) => template.key === "shopping_list");
  const screen = shopping.definition.screens[shopping.definition.home];
  assert.deepEqual(screen.content.map((part) => part.type), ["table", "text", "table", "dialog", "button"]);
  assert.deepEqual([screen.content[0].rows, screen.content[0].search], ["=data.open", "Search"]);
  const add = screen.content.at(-1);
  assert.deepEqual([add.class, add.do], ["fab", [{ openDialog: "add_item" }]]);
  const dialog = screen.content[3];
  assert.deepEqual([dialog.key, dialog.content[0].type, dialog.content[0].buttons[0].do.map((step) => Object.keys(step)[0])], ["add_item", "form", ["create", "closeDialog", "notify"]]);
  assert.match(shopping.definition.style, /\.x-fab > \.v-btn \{\n {2}position: sticky;/u);
  const howMany = (quantity, unit) => evaluateFormula({ row: { quantity: "double", unit: "string" } }, screen.content[0].columns[1].value, { row: { quantity, unit } });
  assert.deepEqual([howMany(2, "kg"), howMany(6, ""), howMany(0, "")], ["2 kg", "6", ""]);
});
