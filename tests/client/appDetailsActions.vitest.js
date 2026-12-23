import { describe, expect, it, vi } from "vitest";
import { wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// What an owner or admin does from behind an app (AppDetailsPanel.vue): Remove app, once confirmed, removes it and
// tells the frame its name, which leaves for Apps (D-149); Unpin takes it off the home's sidebar; a restore that goes
// through reads the versions again and tells the frame its new version. The apps routes are stand-ins keeping each call;
// the other apps on the page hear the change (appsChanged).
const api = vi.hoisted(() => ({ calls: [], answers: {}, changed: 0 }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { name: "AppLogic", render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { name: "AppsActivity", render: () => null } }));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({ appsChanged: () => (api.changed += 1) }));
vi.mock("../../src/components/apps/appsApi.js", () => {
  const call = (name, fallback) => async (...args) => {
    api.calls.push([name, ...args]);
    const answer = api.answers[name];
    if (answer instanceof Error) throw answer;
    return answer ?? fallback;
  };
  return {
    errorText: (error, fallback) => error?.message || fallback,
    appsApi: {
      versions: call("versions", { versions: [{ id: "4", number: 4, live: true }, { id: "3", number: 3 }], more: false }),
      tables: call("tables", { tables: [] }),
      list: call("list", { apps: [], pins: [] }),
      setPins: call("setPins", null),
      removeApp: call("removeApp", {}),
      restore: call("restore", { number: 5 })
    }
  };
});
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");

const ORDERS = { app: { id: "12", slug: "orders", name: "Orders" }, definition: { screens: {} }, version: { number: 4 }, canManage: true };

/** The panel for an owner, with what it emitted, once `drive` has done with its own state what the person would. */
async function open({ answers = {}, drive } = {}) {
  api.calls = [];
  api.changed = 0;
  api.answers = answers;
  const emitted = [];
  const listeners = Object.fromEntries(["removed", "failed", "said", "restored"].map((name) => [`on${name[0].toUpperCase()}${name.slice(1)}`, (value) => emitted.push([name, value])]));
  const page = await renderedWithPresses(AppDetailsPanel, { loaded: ORDERS, home: "casa", ...listeners }, { drive: async (setup) => {
    await promiseSteps();
    await drive?.(setup);
  } });
  return { emitted, ...page };
}
const called = (name) => api.calls.filter(([each]) => each === name);

describe("removing an app from behind it", () => {
  it("once confirmed, removes it and tells the frame its name", async () => {
    const { drawn, emitted } = await open();
    await pressOf(drawn.filter((each) => each.props?.title === "Remove Orders?"), "MercbotConfirmDialog", undefined, "onConfirm")();
    expect([called("removeApp"), api.changed, emitted]).toEqual([[["removeApp", "orders"]], 1, [["removed", "Orders"]]]);
  });

  it("a refusal says the server's words and leaves the app", async () => {
    const { setup, emitted } = await open({ answers: { removeApp: new Error("Only an owner or admin can remove apps.") } });
    await setup.removeApp();
    expect([api.changed, emitted]).toEqual([0, [["failed", "Only an owner or admin can remove apps."]]]);
  });

  it("a failure with no words of the server's says it couldn't be removed", async () => {
    const { setup, emitted } = await open({ answers: { removeApp: new Error("") } });
    await setup.removeApp();
    expect(emitted).toEqual([["failed", "It couldn't be removed."]]);
  });
});

describe("unpinning an app from behind it", () => {
  it("sends the home's pins without it and says it's no longer pinned", async () => {
    const { emitted } = await open({ answers: { list: { apps: [], pins: [9, 12] }, setPins: { pins: [9] } }, drive: (setup) => setup.togglePin() });
    expect([called("setPins"), emitted]).toEqual([[["setPins", ["9"]]], [["said", "Orders is no longer pinned to the sidebar."]]]);
  });

  it("then offers to pin it again", async () => {
    const { html } = await open({ answers: { list: { apps: [], pins: [9, 12] }, setPins: { pins: [9] } }, drive: (setup) => setup.togglePin() });
    expect(wordsIn(html, /data-testid="app-pin"/u)).toEqual(["Pin to sidebar"]);
  });

  // The server keeps at most 8 pins and drops the rest: one it dropped isn't said to be pinned.
  it("a pin the full sidebar dropped says it isn't pinned, and why", async () => {
    const eight = ["1", "2", "3", "4", "5", "6", "7", "8"];
    const { emitted } = await open({ answers: { list: { apps: [], pins: eight }, setPins: { pins: eight } }, drive: (setup) => setup.togglePin() });
    expect([called("setPins"), emitted]).toEqual([[["setPins", [...eight, "12"]]], [["failed", "Orders isn't pinned: the sidebar holds 8 pinned apps, so unpin one first."]]]);
  });

  it("a pin that didn't work says so", async () => {
    const { emitted } = await open({ answers: { list: { apps: [], pins: ["9"] }, setPins: new Error("") }, drive: (setup) => setup.togglePin() });
    expect(emitted).toEqual([["failed", "Pinning didn't work."]]);
  });
});

describe("restoring an older version", () => {
  it("that goes through closes its question, reads the versions again and tells the frame the new version", async () => {
    const { setup, emitted } = await open({ drive: async (state) => {
      state.confirm = state.versions[1];
      await state.restore();
    } });
    expect([called("restore"), called("versions").length, setup.confirm, emitted]).toEqual([[["restore", "orders", "3"]], 2, null, [["restored", { number: 5 }]]]);
  });
});
