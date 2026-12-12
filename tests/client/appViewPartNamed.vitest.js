import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { elements, rendered } from "./ssrRendered.js";

// A view shown inside an app's screen (AppViewPart.vue, D-55) is a group named for it among the screen's parts, so a
// screen reader tells it from the screen's own: a shared view by its title, an app's copy as a copy. The view's route is
// a stand-in, and the view's body a stand-in that draws what it's given on its own box, as the real one's area does.
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: { viewPart: async () => ({ app: { id: "7", slug: "everyones", name: "Everyone's stages" }, screen: { content: [] }, tables: [], style: "" }) }
}));
vi.mock("../../src/components/apps/AppViewBody.vue", async () => {
  const { h } = await import("vue");
  return { default: { props: ["slug", "version", "screenKey", "screen", "tables", "params", "area", "css", "path"], setup: () => () => h("div", { class: "view-body" }) } };
});
const { default: AppViewPart } = await import("../../src/components/apps/AppViewPart.vue");

/** The part for `node`, its shared view read: each group drawn, as [its name]. */
async function groups(node) {
  const host = { evaluate: (value) => value, screens: { everyones_copy: { content: [] } }, slug: "reports", version: "live", tables: [] };
  const { html } = await rendered(AppViewPart, { node, path: "content/1" }, (setup) => (node.screen ? null : setup.load()), { provide: { [APP_SCREEN_KEY]: host } });
  return elements(html, /role="group"/u).map((group) => group["aria-label"]);
}

describe("a view inside an app's screen", () => {
  it("shared, is a group named by the view's title", async () => {
    expect(await groups({ type: "view", view: "everyones" })).toEqual(["Everyone's stages"]);
  });

  it("an app's copy, is a group named as the app's copy of a view", async () => {
    expect(await groups({ type: "view", view: "everyones", screen: "everyones_copy" })).toEqual(["This app's copy of a view"]);
  });
});
