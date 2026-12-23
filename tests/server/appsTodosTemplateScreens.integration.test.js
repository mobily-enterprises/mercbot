import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";

// To-dos' buttons, notices and headings, replayed as an app's own tests are (D-175): each test below runs on its own
// practice copy of a fresh install, as the template's stored tests do, on Monday 8 June 2026. They're given to the run
// rather than kept in the template, whose six tests the app guide's own test lists by name (appGuide.test.js).
const DAY = "2026-06-08";
const todo = (title, values = {}) => ({ table: "todos", values: { title, ...values } });
const garden = { table: "todo_lists", values: { name: "Garden", colour: "Green" } };
const fence = todo("Fix the fence", { status: "Done", done_on: "2026-06-07T10:00:00.000Z", todo_list: "Garden" });
const openTodo = (title) => ({ press: "content/1/onOpen", row: { title } });
const openGarden = { screen: "lists", press: "content/1/onOpen", row: { name: "Garden" }, expect: { screen: "todo_list" } };
const openDone = (title, expect) => ({ press: "content/8/onOpen", row: { title }, expect: { screen: "task", ...expect } });
const updated = (values) => [{ table: "todos", action: "update", values }];

const TESTS = [
  {
    name: "Moving a to-do to Doing from its page marks it Doing",
    given: [todo("Call Ana", { status: "To do" })],
    steps: [
      { ...openTodo("Call Ana"), expect: { screen: "task", shows: ["Move to Doing"] } },
      { press: "Move to Doing", expect: { saved: updated({ status: "Doing" }), shows: ["Doing"], hides: ["Move to Doing"] } }
    ]
  },
  {
    name: "Moving a done to-do back to To do reopens it",
    given: [garden, fence],
    steps: [
      openGarden,
      openDone("Fix the fence", { shows: ["Finished", "Move to To do"] }),
      { press: "Move to To do", expect: { saved: updated({ status: "To do", done_on: null }), shows: ["Due"], hides: ["Finished", "Move to To do"] } }
    ]
  },
  {
    name: "An archived list's page says it's left off the Lists screen",
    given: [{ table: "todo_lists", values: { name: "Old projects", archived: true } }],
    steps: [{
      screen: "lists",
      press: "content/2/content/1/onOpen",
      row: { name: "Old projects" },
      expect: { screen: "todo_list", shows: ["This list is archived, so it's left off the Lists screen. Edit it to bring it back."] }
    }]
  },
  {
    name: "A to-do nobody is doing says so on its page",
    given: [todo("Call Ana", { status: "To do" })],
    steps: [{ ...openTodo("Call Ana"), expect: { screen: "task", shows: ["Nobody is doing this yet."] } }]
  },
  {
    name: "A done to-do nobody did doesn't ask who's doing it",
    given: [garden, fence],
    steps: [openGarden, openDone("Fix the fence", { shows: ["Fix the fence"], hides: ["Nobody is doing this yet."] })]
  },
  {
    name: "A to-do due more than a week away goes under Later",
    given: [todo("Renew the passport", { status: "To do", due: "2026-06-18T09:00:00.000Z" })],
    steps: [{ expect: { shows: ["Later", "Renew the passport", "In 10 days"] } }]
  },
  {
    name: "A to-do with no due date goes under No due date",
    given: [todo("Sort the loft", { status: "To do" })],
    steps: [{ expect: { shows: ["No due date", "Sort the loft", "No date"] } }]
  },
  {
    name: "A to-do's card says how many of its subtasks are still open",
    given: [
      garden,
      todo("Plan the party", { status: "To do", todo_list: "Garden" }),
      todo("Book the hall", { status: "To do", parent: "Plan the party" }),
      todo("Send the invites", { status: "Doing", parent: "Plan the party" }),
      todo("Buy balloons", { status: "Done", parent: "Plan the party" })
    ],
    steps: [{ expect: { shows: ["2 subtasks", "Plan the party"] } }]
  }
].map((entry) => ({ today: DAY, ...entry }));

test("To-dos' buttons, notices and headings, each replayed on a fresh install", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "todos-screens" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "todos");
  assert.deepEqual(errors, []);
  for (const entry of TESTS) {
    await context.test(entry.name, async () => {
      const outcome = await home.apps.appTests.run(ctx, { slug: app.slug, tests: [entry] });
      assert.deepEqual(outcome.results.map((result) => (result.ok ? "passes" : result.why)), ["passes"]);
    });
  }
});

// A test's `saved` names what a save changed, so it can't tell a done_on left as it was from one cleared: the record is
// read back. Reopened anywhere (its page's Move to To do, the list's Undo, the Data tab, a bot), a to-do isn't done.
test("A to-do moved out of Done no longer says when it was done", async (context) => {
  const { home, gate, ctx } = await freshTemplateApp(context, "todos", "todos-reopened");
  const tables = await home.apps.registry.loadTables(home.options);
  const doneOn = tables.find((table) => table.key === "todos").fields.find((field) => field.key === "done_on").id;
  const made = await gate.create(ctx, "todos", { title: "Fix the fence", status: "Done", done_on: "2026-06-07T10:00:00.000Z" });
  const reopened = await gate.update(ctx, "todos", made.id, { status: "To do" });
  assert.equal(reopened[doneOn], null);
});
