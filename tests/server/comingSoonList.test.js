import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalogue, logoSvg } from "../../packages/integrations/src/server/catalogue.js";
import { MAIN_CATEGORIES, MORE_CATEGORIES } from "../../src/components/mercbot/appsCatalogue.js";

// The apps on the owner's list whose connection isn't built yet (plugins/coming-soon.json, D-33): Connect apps lists
// each as one to ask for, and an app built in its own folder (plugins/<id>/plugin.json) takes its line's place. The
// list is hand-kept, so each line is checked for what Connect apps needs to show it: the fields it reads, one entry, a
// group it shows in, and a mark the logo route can draw.

const LIST = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../plugins/coming-soon.json"), "utf8"));

// One plugins folder for the merge's tests: alpha built in its own folder and on the list, gamma in a folder with no
// sign-in yet, beta only on the list, with its maker's icon in logos/.
const built = { id: "alpha", name: "Alpha", category: "Productivity", description: "Built.", oauth: { provider: "google" }, rank: 20 };
const gamma = { id: "gamma", name: "Gamma", category: "Code", description: "No sign-in yet.", rank: 30 };
const beta = { id: "beta", name: "Beta Books", categories: ["Finance", "Data"], description: "Keep the books.", color: "#4A5B68", icon: "finance", logo: null, tier: 2, rank: 10 };
let catalogue;
let root;

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mercbot-coming-soon-"));
  await mkdir(path.join(root, "alpha"));
  await writeFile(path.join(root, "alpha", "plugin.json"), JSON.stringify(built));
  await mkdir(path.join(root, "gamma"));
  await writeFile(path.join(root, "gamma", "plugin.json"), JSON.stringify(gamma));
  await mkdir(path.join(root, "logos"));
  await writeFile(path.join(root, "logos", "beta.png"), "");
  await writeFile(path.join(root, "coming-soon.json"), JSON.stringify([
    { id: "alpha", name: "Alpha on the list", categories: ["Code"], description: "Listed.", color: "#000000", icon: "code", logo: null, tier: 1, rank: 5 },
    beta
  ]));
  catalogue = await loadCatalogue(root);
});

after(() => rm(root, { recursive: true, force: true }));

const listed = (id) => catalogue.find((app) => app.id === id);

// An app that's coming has no badge: its words (Beta, Tested, Works well, D-33) are for apps that are built.
test("a coming-soon line is listed as an app to ask for, with no badge", () => {
  assert.deepEqual(listed("beta"), {
    ...beta,
    kind: "add",
    soon: true,
    recommended: false,
    connectors: [],
    skills: [],
    info: { capabilities: "Not connected yet: the connection is being prepared", developer: "Beta Books", website: null, availability: "Coming soon" },
    logoImage: "/api/plugins/beta/logo.png",
    category: "Finance"
  });
});

test("an app built in its own folder takes its coming-soon line's place", () => {
  assert.deepEqual(catalogue.filter((app) => app.id === "alpha"), [{ badge: "b", ...built, categories: ["Productivity"] }]);
});

test("an app built in a folder with no sign-in yet is coming too", () => {
  assert.deepEqual(listed("gamma"), { ...gamma, soon: true, info: { availability: "Coming soon" }, rank: 30, categories: ["Code"] });
});

test("the catalogue lists its apps in the owner's rank order", () => {
  assert.deepEqual(catalogue.map((app) => app.id), ["beta", "alpha", "gamma"]);
});

test("a plugins folder with no coming-soon list lists the apps built in it", async (context) => {
  const only = await mkdtemp(path.join(os.tmpdir(), "mercbot-no-coming-soon-"));
  context.after(() => rm(only, { recursive: true, force: true }));
  await mkdir(path.join(only, "alpha"));
  await writeFile(path.join(only, "alpha", "plugin.json"), JSON.stringify(built));
  assert.deepEqual(await loadCatalogue(only), [{ badge: "b", ...built, categories: ["Productivity"] }]);
});

// connect-apps.md's public contract: what Connect apps reads of a line (search reads name and description, the sort the
// rank, the tile its #RRGGBB colour).
test("each line of the coming-soon list has the fields Connect accounts shows", () => {
  const fields = ["id", "name", "categories", "description", "color", "icon", "logo", "tier", "rank"];
  const text = (value) => typeof value === "string" && value.trim() !== "";
  const malformed = LIST.filter((app) => !(
    Object.keys(app).join() === fields.join() && text(app.id) && text(app.name) && text(app.description) &&
    /^#[0-9A-F]{6}$/u.test(app.color) && (app.logo === null || text(app.logo)) && Number.isInteger(app.rank)
  ));
  assert.deepEqual(malformed.map((app) => app.id), []);
});

test("each app on the coming-soon list is on it once", () => {
  const ids = LIST.map((app) => app.id);
  assert.deepEqual(ids.filter((id, at) => ids.indexOf(id) !== at), []);
});

test("each app on the coming-soon list is in one or two of the groups Connect accounts shows", () => {
  const groups = new Set([...MAIN_CATEGORIES, ...MORE_CATEGORIES]);
  const astray = LIST.filter((app) => !(app.categories.length >= 1 && app.categories.length <= 2 && app.categories.every((name) => groups.has(name))));
  assert.deepEqual(astray.map((app) => `${app.id}: ${app.categories.join(", ")}`), []);
});

test("each mark the coming-soon list names is one the logo route draws", async () => {
  const marks = [...new Set(LIST.map((app) => app.logo).filter(Boolean))];
  const undrawn = [];
  for (const slug of marks) if (!(await logoSvg(slug))) undrawn.push(slug);
  assert.deepEqual(undrawn, []);
});
