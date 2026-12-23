import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// The page a BotApp's frame loads (`?in=panel`, D-185, D-202) is a whole Mercbot page, which shows index.html's first
// look until its script runs. There it is an app's shape from the first paint (its top bar with the close and the title,
// then rows), never Mercbot's splash (the cloud, the name and its bar), in the theme's colours, with the splash's status
// for a screen reader and its failure and Reload. Mercbot's own page keeps the splash. The page's inline script runs as
// a browser runs it, in a stand-in of its world; what each look shows is read from the page's own style.

const page = await readFile(new URL("../../index.html", import.meta.url), "utf8");
const [, script] = page.match(/<script>([\s\S]*?)<\/script>/u);
const style = page.match(/<style>([\s\S]*?)<\/style>/u)[1].replace(/\/\*[\s\S]*?\*\//gu, "");

/** The splash's own element's marks once the inline script has run at `search`, in a frame or a window of its own. */
function marksAt(search, { framed = true } = {}) {
  const shell = { dataset: {}, isConnected: true };
  const view = { addEventListener: () => {} };
  view.self = view;
  view.top = framed ? {} : view;
  const context = vm.createContext({
    document: { currentScript: { parentElement: shell }, getElementById: () => null },
    localStorage: { getItem: () => null },
    location: { search },
    window: view,
    URLSearchParams,
    HTMLScriptElement: class {}
  });
  vm.runInContext(script, context);
  return { ...shell.dataset };
}

/** The declarations of the style's rule for exactly `selector` (whitespace aside), or "" with none. */
function rule(selector) {
  const wanted = selector.replace(/\s+/gu, " ").trim();
  for (const [, selectors, body] of style.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (selectors.split(/,(?![^(]*\))/u).map((each) => each.replace(/\s+/gu, " ").trim()).includes(wanted)) return body.replace(/\s+/gu, " ").trim();
  }
  return "";
}

test("an app's frame and an app's page with its marks open in the app's look; Mercbot's own page keeps its splash", () => {
  assert.deepEqual(marksAt("?in=panel&on=layer"), { look: "app" }, "the app on its own screen above the bar");
  assert.deepEqual(marksAt("?in=panel"), { look: "app" }, "the app beside the chats");
  assert.deepEqual(marksAt("?in=panel", { framed: false }), { look: "app" }, "its address with the marks, in a window of its own");
  assert.deepEqual(marksAt(""), {}, "Mercbot's own page");
  assert.deepEqual(marksAt("?chat=3&on=layer"), {}, "a page with other words in its address");
});

test("the app's look is an app's shape: its top bar with the close and the title, then a heading and rows of cells", () => {
  const [look] = page.match(/<div class="startup-app" aria-hidden="true">[\s\S]*?<!-- end of the app's look -->/u) || [""];
  assert.match(look, /<div class="startup-app__bar"><span class="startup-bone startup-bone--close"><\/span><span class="startup-bone startup-bone--title"><\/span><\/div>/u);
  assert.match(look, /<span class="startup-bone startup-bone--heading"><\/span>/u);
  const rows = [...look.matchAll(/<div class="startup-app__row">((?:<span class="startup-bone"><\/span>)+)<\/div>/gu)];
  assert.deepEqual(rows.map(([, cells]) => cells.match(/<span/gu).length), [4, 4, 4, 4, 4, 4]);
});

test("in the app's look, Mercbot's cloud, name and bar never show, and its shape does, in the theme's colours", () => {
  assert.equal(rule('#startup-shell .startup-app'), "display: none;", "Mercbot's own page never shows it");
  assert.equal(rule('#startup-shell[data-look="app"] .startup-app'), "position: absolute; inset: 0; display: block; overflow: hidden; text-align: start;");
  assert.equal(rule('#startup-shell[data-look="app"] :is(.startup-logo, .startup-name, .startup-progress)'), "display: none;");
  // The bones are the theme's on-surface over its background (Vuetify's skeletons' colour), light or dark as chosen.
  assert.equal(rule("#startup-shell .startup-bone"), "display: block; flex: none; border-radius: 6px; background: color-mix(in srgb, var(--startup-on-surface) 12%, transparent);");
});

test("in the app's look, a screen reader hears the splash's status, the failure shows its words and Reload, and a slow open offers Reload over the shape", () => {
  assert.match(page, /<p id="startup-status" role="status" aria-live="polite" data-failure="Mercbot could not open\. Reload the page to try again\.">Loading Mercbot…<\/p>/u);
  // Said, not shown, while it opens.
  assert.equal(rule('#startup-shell[data-look="app"]:not([data-startup="failed"]) #startup-status'),
    "position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap;");
  // Failed: the shape goes, so the words and the reload stand alone, as on the splash.
  assert.equal(rule('#startup-shell[data-look="app"][data-startup="failed"] .startup-app'), "display: none;");
  // Ten seconds in: the reload over the shape, on the background so it reads.
  assert.equal(rule('#startup-shell[data-look="app"] .startup-stalled'), "position: relative; padding: 0 4px 0 16px; border-radius: 24px; background: var(--startup-background);");
});

test("the splash's words are at 400 and 600, the type scale's two weights, its name a page title at 22px/600", () => {
  const weights = [...style.matchAll(/font-weight:\s*(\d+)/gu)].map(([, weight]) => weight);
  assert.deepEqual(weights.filter((weight) => !["400", "600"].includes(weight)), [], "no 500 (docs/ui-style.md, section 2)");
  assert.equal(rule("#startup-shell .startup-name"), "margin-top: 12px; color: var(--startup-on-surface); font-size: 22px; font-weight: 600; line-height: 28px; letter-spacing: 0;");
});

// An installed Mercbot opens on the phone's launch screen (the manifest's icon on its background colour), then this
// page: the cloud and the name are there from its first paint, where the launch screen leaves off, so nothing blank
// shows between them. Only the bar and the status fade in.
test("the cloud and the name show from the first paint; only the bar and the status fade in", () => {
  const fades = [...style.matchAll(/([^{}]+)\{[^{}]*animation:[^;{}]*startup-fade-in[^{}]*\}/gu)].map(([, selectors]) => selectors.trim());
  assert.deepEqual(fades, ["#startup-shell :is(.startup-progress, #startup-status)", "#startup-shell .startup-stalled"]);
});
