import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";

// A member's screens know their role in the home (`me.role`: owner, admin or member), so a part or a navigation item
// shows only to the roles it's for. The save check takes `me.role` in a screen's formulas and in a navigation item's
// `showIf`, which sees `me` alone; the runtime fills it from the person's own membership in the home, never from
// anything the browser sends. The gate is a stand-in holding one task and keeping what it was asked to change.
const tasks = {
  id: "t_tasks",
  key: "tasks",
  label: "Tasks",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    { id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f_seen", key: "seen", label: "Seen by", type: "text", options: {}, obsolete: false }
  ]
};
const LIST = {
  data: { tasks: { from: "tasks" } },
  content: [{ type: "list", rows: "=data.tasks", title: "=row.name", empty: "No tasks yet: add the jobs around the house." }]
};
const app = ({ list = LIST, items = [] } = {}) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "Tasks", icon: "list" }, { screen: "team", label: "Team", icon: "person", ...items[0] }] },
  screens: { list, team: { content: [{ type: "text", value: "Who does what." }] } }
});

test("the save check takes me.role in a part's showIf on a member's screen", () => {
  const list = { ...LIST, content: [...LIST.content, { type: "text", value: "Only the home's owner sees this.", showIf: '=me.role == "owner"' }] };
  assert.deepEqual(checkApp(app({ list }), [tasks]), []);
});

test("the save check still takes a screen reading only me.id and me.name, as apps saved before me.role do", () => {
  const list = { ...LIST, content: [...LIST.content, { type: "text", value: "=me.name", showIf: '=me.id != ""' }] };
  assert.deepEqual(checkApp(app({ list }), [tasks]), []);
});

test("the save check takes a navigation item's showIf reading me.role", () => {
  assert.deepEqual(checkApp(app({ items: [{ showIf: '=me.role != "member"' }] }), [tasks]), []);
});

test("the save check refuses a navigation item's showIf reading anything but me", () => {
  assert.deepEqual(checkApp(app({ items: [{ showIf: "=size(data.tasks) > 0" }] }), [tasks]), [{
    path: "navigation.items[1].showIf",
    message: 'sees only who is using the app, `me` (me.id, me.name, me.role: "owner", "admin" or "member"), such as =me.role != "member": Unknown variable: data'
  }]);
});

test("the save check refuses a navigation item's showIf that isn't true or false", () => {
  assert.deepEqual(checkApp(app({ items: [{ showIf: "=me.role" }] }), [tasks]), [{
    path: "navigation.items[1].showIf",
    message: "must be true or false, but this formula gives string."
  }]);
});

function runtimeOn() {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async () => ({ id: "1", f_name: "Sweep", f_seen: "" }),
    update: async (_ctx, _table, id, values) => changed.push([id, values])
  };
  const screen = {
    data: { tasks: { from: "tasks" } },
    content: [{ type: "list", rows: "=data.tasks", title: "=row.name", trailing: { button: { label: "Seen", icon: "check", do: [{ update: { record: "=row", set: { seen: "=me.role" } } }] } } }]
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "chores", name: "Chores", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: screen } }, tables: [tasks] }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  // The request's own call options: JSKIT's context with the signed-in person and their membership of the home.
  const ctxOf = (roleSid) => ({
    options: { context: { actor: { id: "7" }, ...(roleSid ? { membership: { roleSid } } : {}) } },
    actor: { type: "person", id: "7", name: "Pat" }
  });
  return { changed, press: (ctx, more = {}) => runtime.action(ctx, { slug: "chores", version: "live", screen: "main", path: "content/0/trailing/button/do", row: "1", ...more }), ctxOf };
}

test("a button's formula reads me.role from the person's own membership in the home", async () => {
  const { changed, press, ctxOf } = runtimeOn();
  await press(ctxOf("admin"));
  assert.deepEqual(changed, [["1", { seen: "admin" }]]);
});

test("a role the browser sends with a press is ignored: me.role is still the membership's", async () => {
  const { changed, press, ctxOf } = runtimeOn();
  const forged = { role: "owner" };
  await press(ctxOf("member"), { me: forged, values: { me: forged, role: "owner" }, state: { me: forged }, params: { me: forged } });
  assert.deepEqual(changed, [["1", { seen: "member" }]]);
});

test("a person whose call carries no membership of the home reads me.role as member", async () => {
  const { changed, press, ctxOf } = runtimeOn();
  await press(ctxOf(null));
  assert.deepEqual(changed, [["1", { seen: "member" }]]);
});

test("a tryout shows a part whose showIf is for the home's owners as hidden from an admin trying it, with no formula failing", async () => {
  const screen = { content: [{ type: "text", value: "Only the home's owner sees this.", showIf: '=me.role == "owner"' }] };
  const trial = createTrial({ apps: {}, runtime: { query: async () => ({ records: [], total: 0 }) }, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: screen } }, tables: [tasks], functions: undefined };
  const ctx = { options: { context: { actor: { id: "7" }, membership: { roleSid: "admin" } } }, actor: { type: "person", id: "7", name: "Pat" } };
  const { shown } = await trial.tryScreen(ctx, { slug: "chores" }, { prepared });
  assert.deepEqual(shown, { screen: "main", parts: [{ text: "Only the home's owner sees this.", hidden: true }] });
});
