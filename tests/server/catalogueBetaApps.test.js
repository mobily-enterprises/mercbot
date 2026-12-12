import assert from "node:assert/strict";
import test from "node:test";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { BADGES, availability, signsIn } from "../../src/components/mercbot/appsCatalogue.js";

// The general connector's first apps (D-34) in the catalogue Mercbot ships (plugins/): Calendly, Notion and Todoist each
// sign in through their own connection point, so each is built, no longer coming soon, and in beta (D-33's badge b,
// "Beta: built, not yet tested by hand"), and Connect apps says it's not added yet until a home adds it.
const catalogue = await loadCatalogue();
const APPS = ["calendly", "notion", "todoist"];
const listed = (id) => catalogue.find((app) => app.id === id);

test("Calendly, Notion and Todoist are listed once each, by name", () => {
  assert.deepEqual(APPS.map((id) => catalogue.filter((app) => app.id === id).map((app) => app.name)), [["Calendly"], ["Notion"], ["Todoist"]]);
});

test("Calendly, Notion and Todoist sign in, so none is coming soon", () => {
  assert.deepEqual(APPS.map((id) => [signsIn(listed(id)), listed(id).soon ?? false]), [[true, false], [true, false], [true, false]]);
});

test("Calendly, Notion and Todoist are in beta: built, not yet tested by hand", () => {
  assert.deepEqual(APPS.map((id) => [listed(id).badge, BADGES[listed(id).badge]]), Array(3).fill(["b", "Beta: built, not yet tested by hand"]));
});

test("Calendly, Notion and Todoist are not added yet in a home that hasn't added them", () => {
  assert.deepEqual(APPS.map((id) => availability({ ...listed(id), installed: false, accounts: [] })), Array(3).fill("Not added yet"));
});
