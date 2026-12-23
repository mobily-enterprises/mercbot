import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BUNDLED_TEMPLATES, botsOf } from "../../packages/apps/src/server/templates.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { TEAMS } from "../../packages/bots/src/server/teams.js";

// The help's lists of what ships with Mercbot are the catalogue's: Homes' "The sets and their bots" (help/homes.md) is
// Add bots' ready-made sets (bot-templates/teams.json, D-105) with each set's bots by name, in the set's order, and the
// ready-made apps page's "Their bot" table (help/apps-templates.md) names, for each app that comes with a bot, that bot
// (packages/apps/templates, each app's `bot` or `bots`, D-141). A set or app renamed, or a bot added to one, dropped or renamed,
// makes the help wrong here, not on a reader's screen.
const read = (page) => readFileSync(new URL(`../../help/${page}.md`, import.meta.url), "utf8");
/** A library template's bot's name, by the template's slug. */
const botName = (slug) => LIBRARY.get(slug).name;

test("Homes lists every ready-made set, in Add bots' order, with its bots by name in the set's order", () => {
  const page = read("homes");
  const list = page.slice(page.indexOf("The sets and their bots:"), page.indexOf("## Rename a home"));
  const said = [...list.matchAll(/^- \*\*(.+?)\*\*[^:]*: (.+)$/gmu)].map(([, name, bots]) => [name, bots.split(", ").map((bot) => bot.replace(/ \(.+\)$/u, ""))]);
  assert.deepEqual(said, TEAMS.map((team) => [team.name, team.templates.map(botName)]));
});

test("the ready-made apps page names the bot each app comes with, and every app that comes with one", () => {
  const page = read("apps-templates");
  const table = page.slice(page.indexOf("| Apps | Their bot |"), page.indexOf("A bot keeps its records"));
  const said = [...table.matchAll(/^\| (?!Apps \||---)(.+?) \| (.+?) \|$/gmu)].flatMap(([, apps, bots]) => {
    // "Chorus, which writes and plans, and Herald, which posts what you approved": the bots' names, without what they do.
    const names = bots.replace(/, which [^,]+/gu, "").split(/,? and |, /u);
    return apps.split(", ").map((app) => [app, names]);
  });
  const comes = BUNDLED_TEMPLATES.filter((template) => botsOf(template).length).map((template) => [template.name, botsOf(template).map(botName)]);
  const byName = ([one], [other]) => one.localeCompare(other);
  assert.deepEqual(said.toSorted(byName), comes.toSorted(byName));
});
