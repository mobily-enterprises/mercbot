import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";

// An app's text on Mercbot's type scale (docs/ui-style.md, section 2), never Material 3's type-role classes: a headline is a
// page's title (22px), a title a section's (16px/24px/600, the values of Material 3's title-medium, which an app's
// section titles take: its own rule in AppNode.vue, tests/client/appParts.vitest.js) and body text reading text (14px),
// each with its size's name for the app's own CSS.
const runtime = { data: {}, loading: new Set(), evaluate: (value) => String(value).replace(/^=/u, ""), queryTable: () => null };

const render = async (node) => (await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).html;

describe("an app's text sizes", () => {
  it("are the scale's page title, section title and reading text, each named for the app's CSS", async () => {
    expect(await render({ type: "text", value: "Ana Ruiz", size: "headline" })).toContain('class="app-text--headline mb-text-22"');
    const title = await render({ type: "text", value: "To-dos", size: "title" });
    expect(title).toContain('class="app-text--title"');
    expect(title).not.toMatch(/\btext-(title|headline|body|label|display)-/u);
    expect(await render({ type: "text", value: "Notes" })).toContain('class="app-text--body mb-text-14"');
  });
});

// A list screen value (what a multiple select keeps ticked, D-283 amended 2026-12-16) reads as its words.
describe("a text part showing a list", () => {
  it("reads its items joined by commas and spaces", async () => {
    const listed = { ...runtime, evaluate: (value) => (value === "=state.topics" ? ["Cats", "Smith, Jo"] : value) };
    const { text } = await rendered(AppNode, { node: { type: "text", value: "=state.topics" }, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: listed } });
    expect(text).toBe("Cats, Smith, Jo");
  });
});
