import { describe, expect, it, vi } from "vitest";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// An app's Logic tab (AppLogic.vue): an open script's views, Code, Tests and Latest runs, are a group named Show of
// toggle buttons to a screen reader, the view on show pressed, as its look says to the eye. The app routes are stand-ins.
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    scripts: async () => ({ scripts: [{ key: "promote", summary: "Marks a lead as won", kind: "action", settings: {}, version: 1, enabled: true, runs: [{ ok: true, at: "2026-12-01T10:00:00.000Z", ms: 4, calls: 1 }], tests: [], code: "return 1;" }], canManage: true, connected: null, aiWork: [] }),
    sending: async () => Promise.reject(new Error("not asked"))
  }
}));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");

/** The Logic tab with its one script open on `view`: what's named Show, by role, and each toggle as [words, pressed]. */
async function openOn(view) {
  const { html } = await rendered(AppLogic, { slug: "leads" }, async (setup) => {
    await setup.load();
    setup.open = "promote";
    setup.view = view;
  });
  const words = wordsIn(html, /aria-pressed="/u);
  return {
    group: elements(html, /aria-label="Show"/u).map((each) => each.role),
    views: elements(html, /aria-pressed="/u).map((button, index) => [words[index], button["aria-pressed"]])
  };
}

describe("an open script's views in the Logic tab", () => {
  it("are a group named Show of toggle buttons, Code pressed at first", async () => {
    expect(await openOn("code")).toEqual({ group: ["group"], views: [["Code", "true"], ["Tests (0)", "false"], ["Latest runs (1)", "false"]] });
  });

  it("press the view on show, and only it", async () => {
    expect((await openOn("runs")).views).toEqual([["Code", "false"], ["Tests (0)", "false"], ["Latest runs (1)", "true"]]);
  });
});
