import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalogue, logoSvg } from "../../packages/integrations/src/server/catalogue.js";
import { signsIn, TILE_GLYPHS } from "../../src/components/mercbot/appsCatalogue.js";
import { APP_COLOURS, ON_IDENTITY } from "../../src/theme/palettes.js";

// Connect apps' catalogue tiles (plugins/*/plugin.json and plugins/coming-soon.json, drawn by MercbotPluginLogo.vue):
// a tile with its maker's mark keeps the maker's own colour (docs/ui-style.md, section 1: a catalogue tile's brand
// colour is the app's, not one of palettes.js's), and a tile with no mark of the maker's draws a white glyph on its
// colour, which reads at 4.9:1 or more, the bar APP_COLOURS keeps (UI pass).

const PLUGINS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../plugins");
const logos = new Set(readdirSync(path.join(PLUGINS, "logos")).map((file) => file.replace(/\.\w+$/u, "")));
const own = readdirSync(PLUGINS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(path.join(PLUGINS, entry.name, "plugin.json")))
  .map((entry) => ({ id: entry.name, ...JSON.parse(readFileSync(path.join(PLUGINS, entry.name, "plugin.json"), "utf8")) }));
const comingSoon = JSON.parse(readFileSync(path.join(PLUGINS, "coming-soon.json"), "utf8"));
const tiles = [...own, ...comingSoon];

/** WCAG's contrast ratio of two #RRGGBB colours. */
function contrast(one, two) {
  const luminance = (hex) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test("a catalogue tile with no mark of its maker's draws its white glyph at 4.9:1 or more", () => {
  const glyphTiles = tiles.filter((tile) => !tile.logo && !logos.has(tile.id));
  assert.equal(glyphTiles.length, 64, "the catalogue's 64 tiles with no mark of their maker's");
  const faint = glyphTiles.filter((tile) => contrast(tile.color, ON_IDENTITY) < 4.9).map((tile) => `${tile.id} ${tile.color}`);
  assert.deepEqual(faint, []);
});

test("APP_COLOURS, the colours a darker glyph tile takes, each read at 4.9:1 under white", () => {
  assert.deepEqual(APP_COLOURS.filter(({ value }) => contrast(value, ON_IDENTITY) < 4.9), []);
});

test("each glyph a catalogue tile names is one the tile draws", () => {
  assert.deepEqual(tiles.filter((tile) => !Object.hasOwn(TILE_GLYPHS, tile.icon)).map((tile) => `${tile.id} ${tile.icon}`), []);
});

// The mark is drawn white, or black when its maker's own colour is light (catalogue.js's iconSvg), on the tile's colour:
// a tile whose colour isn't the same kind of light as the mark's would draw a white mark on a light tile.
test("a catalogue tile with its maker's mark is light exactly when the mark is drawn black", async () => {
  const light = (hex) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.6;
  };
  const astray = [];
  for (const tile of tiles.filter((one) => one.logo)) {
    const black = (await logoSvg(tile.logo)).includes('<path fill="#000000"');
    if (light(tile.color) !== black) astray.push(`${tile.id} ${tile.color} ${black ? "black" : "white"} mark`);
  }
  assert.deepEqual(astray, []);
});

// The owner's order (D-33) also picks "Recommended for you"; an app with no rank goes last, by name.
test("each catalogue app the owner ranked has a rank of its own", () => {
  const ranked = tiles.filter((tile) => tile.rank !== undefined);
  assert.deepEqual(ranked.filter((tile) => ranked.some((other) => other !== tile && other.rank === tile.rank)).map((tile) => `${tile.id} ${tile.rank}`), []);
});

// An app's description is what Connect accounts shows on its card, in search and in an Installed row with no accounts yet:
// it promises only what the app reaches (OneDrive's scope reaches the person's own drive, not SharePoint sites).
test("OneDrive's and Outlook's descriptions promise what they reach", async () => {
  const catalogue = await loadCatalogue(PLUGINS);
  const described = (id) => catalogue.find((app) => app.id === id).description;
  assert.equal(described("onedrive"), "Find, read and organise the files in your OneDrive.");
  assert.equal(described("outlook"), "Work with Outlook mail, calendar and contacts.");
});

// "What your bots learn" lists an app's skills, and the Installed row counts them: each needs the guide (skill.md) that
// teaches it, or the page promises learned behaviour nothing gives.
test("every skill a connectable app lists comes with its guide", async () => {
  const catalogue = await loadCatalogue(PLUGINS);
  assert.deepEqual(catalogue.filter((app) => !app.soon && app.skills.length && !app.guide).map((app) => app.id), []);
});

// A coming-soon app's page shows "What your bots learn" too, and search matches its skills: an app that can't be
// connected teaches the bots nothing yet, so it lists no skill.
test("a coming-soon app lists no skills", async () => {
  const catalogue = await loadCatalogue(PLUGINS);
  assert.deepEqual(catalogue.filter((app) => app.soon && app.skills.length).map((app) => app.id), []);
});

// The catalogue reads none of these: "Recommended for you" comes from rank, and an app that signs in has its
// availability worked out from its accounts (appsCatalogue.js availability).
test("plugin.json holds only the fields the catalogue reads", () => {
  assert.deepEqual(own.filter((plugin) => Object.hasOwn(plugin, "recommended") || Object.hasOwn(plugin, "connectors")).map((plugin) => plugin.id), []);
  assert.deepEqual(own.filter((plugin) => signsIn(plugin) && Object.hasOwn(plugin.info || {}, "availability")).map((plugin) => plugin.id), []);
});
