import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A record page's top bar in a tryout (D-71) and so in a saved test (D-175): a button its showIf hides isn't in the bar,
// and takes no icon's place there, as the frame draws it (D-138 amended, AppBarActions.vue).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A chore's page: Done shows on an unfinished chore only; Share and Edit always. */
const CHORES = Object.freeze({
  home: "list",
  screens: {
    list: { data: { all: { from: "chores", sort: "name" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "chore", params: { id: "=row.id" } } }], empty: "No chores." }] },
    chore: {
      params: { id: { type: "string" } },
      title: "=data.chore.name",
      parent: "list",
      data: { chore: { record: "chores", id: "=params.id" } },
      content: [
        { type: "field", label: "Name", value: "=data.chore.name" },
        {
          type: "actions",
          content: [
            { type: "button", label: "Done", icon: "check", showIf: "=data.chore.done != true", do: [{ update: { record: "=data.chore", set: { done: true } } }] },
            { type: "button", label: "Share", icon: "mail", do: [{ notify: "Shared" }] },
            { type: "button", label: "Edit", icon: "edit", do: [{ notify: "Editing" }] }
          ]
        }
      ]
    }
  }
});

/** A home with the chores app's draft and one finished chore, Dishes, made before the draft's practice copy is. */
async function choresHome(context, slug) {
  const home = await appsHome(context, { slug });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { registry, apps, gate } = home.apps;
  await registry.createTable(person, { key: "chores", fields: [{ key: "name", type: "text", required: true }, { key: "done", type: "yesno" }] }, home.options);
  const dishes = await gate.create(ctx, "chores", { name: "Dishes", done: true });
  await apps.createApp(person, { name: "Chores" }, home.options);
  assert.deepEqual((await apps.saveDraft(person, "chores", CHORES, "v1", home.options)).errors, []);
  return { home, person, ctx, dishes };
}

test("a tryout marks a bar button its showIf hides as hidden", async (context) => {
  const { home, ctx, dishes } = await choresHome(context, "try-bar-hidden");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: "chores", screen: "chore", params: { id: String(dishes.id) } });
  const bar = tried.shown.parts.find((part) => part.actions);
  assert.deepEqual(bar.parts.filter((part) => part.hidden).map((part) => part.button), ["Done"]);
});

test("a bar button its showIf hides takes no icon's place in a tryout", async (context) => {
  const { home, ctx, dishes } = await choresHome(context, "try-bar-places");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: "chores", screen: "chore", params: { id: String(dishes.id) } });
  const bar = tried.shown.parts.find((part) => part.actions);
  assert.deepEqual(bar.parts.filter((part) => !part.hidden), [
    { button: "Share", press: "content/1/content/1/do", in: "the bar, as an icon" },
    { button: "Edit", press: "content/1/content/2/do", in: "the bar, as an icon" }
  ]);
});

test("a saved test sees no bar button its showIf hides", async (context) => {
  const { home, person } = await choresHome(context, "try-bar-test");
  const tests = [{
    name: "A finished chore can't be done again",
    given: [{ table: "chores", values: { name: "Dishes", done: true } }],
    steps: [{ press: "(open an item)", row: { name: "Dishes" }, expect: { screen: "chore", shows: ["Share"], hides: ["Done"] } }]
  }];
  const outcome = await home.apps.appTests.run({ options: home.options, userId: home.userId, actor: person, via: { kind: "data" } }, { slug: "chores", tests });
  assert.deepEqual(outcome.results, [{ name: "A finished chore can't be done again", ok: true }]);
});
