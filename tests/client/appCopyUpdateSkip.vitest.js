import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// A copy of a view whose original has moved on (AppCopyUpdate.vue, D-55): the live app asks once per new version
// whether to update the copy. Not now skips only that version of that screen, in this browser (its storage), so a reload
// asks nothing and a newer version asks again; a draft asks nothing. Update makes the change in the draft and opens it.
// The browser's storage, the router and the server are stand-ins.
const caught = vi.hoisted(() => ({ replaced: [], updates: [], answer: null }));
vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/w/home/apps/reports" }),
  useRouter: () => ({ replace: async (to) => caught.replaced.push(to) })
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    updateCopy: (slug, screen) => {
      caught.updates.push([slug, screen]);
      return caught.answer();
    }
  }
}));
const { default: AppCopyUpdate } = await import("../../src/components/apps/AppCopyUpdate.vue");

const QUESTION = "\"Everyone\" has changed since this app copied it. Update it? You'll preview the change before anyone else sees it. Not now Update";
const loadedWith = (to) => ({ copyUpdates: [{ screen: "everyone", title: "Everyone", to }] });
let stored = {};

beforeEach(() => {
  stored = {};
  caught.replaced = [];
  caught.updates = [];
  caught.answer = async () => ({});
  vi.stubGlobal("window", { localStorage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => (stored[key] = value) } });
});

const draw = ({ to = 3, version = "live", onFailed = () => {} } = {}) => renderedWithPresses(AppCopyUpdate, { slug: "reports", loaded: loadedWith(to), version, onFailed });

describe("a copied view whose original has a new version", () => {
  it("asks whether to update the copy", async () => {
    expect((await draw()).text).toBe(QUESTION);
  });

  it("asks nothing in the app's draft", async () => {
    expect((await draw({ version: "draft" })).text).toBe("");
  });

  it("Not now hides the question", async () => {
    const { drawn, setup } = await draw();
    pressOf(drawn, "VBtn", "Not now")();
    expect(setup.update).toBe(undefined);
  });

  it("Not now keeps the version skipped in this browser", async () => {
    pressOf((await draw()).drawn, "VBtn", "Not now")();
    expect(stored).toEqual({ "mercbot.view-copies-skipped": "{\"reports/everyone\":3}" });
  });

  it("after Not now the app opened again asks nothing for the same version", async () => {
    pressOf((await draw()).drawn, "VBtn", "Not now")();
    expect((await draw()).text).toBe("");
  });

  it("after Not now a newer version asks again", async () => {
    pressOf((await draw()).drawn, "VBtn", "Not now")();
    expect((await draw({ to: 4 })).text).toBe(QUESTION);
  });
});

describe("updating a copied view", () => {
  it("Update makes the change in the draft and opens the draft", async () => {
    await pressOf((await draw()).drawn, "MercbotPill", "Update")();
    await promiseSteps();
    expect([caught.updates, caught.replaced]).toEqual([[["reports", "everyone"]], [{ path: "/w/home/apps/reports", query: { version: "draft" } }]]);
  });

  it("a refused update is said as the page says a failure, and opens nothing", async () => {
    caught.answer = async () => Promise.reject(new Error("Only an owner or admin can change this app."));
    const failed = [];
    await pressOf((await draw({ onFailed: (error) => failed.push(error.message) })).drawn, "MercbotPill", "Update")();
    await promiseSteps();
    expect([failed, caught.replaced]).toEqual([["Only an owner or admin can change this app."], []]);
  });
});
