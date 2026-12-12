import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// The Logic tab of an app's details (D-35): a script switched on or off that the server refuses says why through the
// frame's snackbar ("failed") and keeps the scripts on show, never an alert in their place; scripts that couldn't load
// say so with Try again, which reads them again. The app routes are stand-ins.
const server = vi.hoisted(() => ({ scriptFails: 0, reads: 0, refuse: null, sendingRefused: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    scripts: async () => {
      server.reads += 1;
      if (server.scriptFails > 0) {
        server.scriptFails -= 1;
        throw new Error("Request failed with status 503.");
      }
      return { scripts: [{ key: "rank", summary: "Ranks the players", kind: "function", enabled: true, runs: [], tests: [], settings: {} }], canManage: true, connected: null, aiWork: [] };
    },
    sending: async () => {
      if (server.sendingRefused) throw server.sendingRefused;
      return { sending: { notify: false, email: false, account: null, limit: 20 }, today: { notices: 0, emails: 0 }, mailboxes: [], canManage: true };
    },
    setScriptEnabled: async () => {
      throw server.refuse;
    }
  },
  errorText: (error, fallback) => error?.message || fallback
}));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSwitch.vue", () => ({ default: { render: () => null } }));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");

describe("an app's scripts", () => {
  it("say why a switch was refused through the snackbar and stay on show", async () => {
    server.refuse = Object.assign(new Error("Only the home's owners and admins can turn a script off."), { status: 403 });
    const failed = [];
    const logic = bareMount(AppLogic, { slug: "trips", onFailed: (message) => failed.push(message) });
    await nextTurn();
    await logic.setup.toggle(logic.setup.scripts[0]);
    expect(failed).toEqual(["Only the home's owners and admins can turn a script off."]);
    expect([logic.setup.problem, logic.setup.scripts.map((script) => [script.key, script.enabled])]).toEqual(["", [["rank", true]]]);
    logic.unmount();
  });

  it("that couldn't load say so, and show after Try again", async () => {
    server.scriptFails = 1;
    server.reads = 0;
    const logic = bareMount(AppLogic, { slug: "trips" });
    await nextTurn();
    expect([logic.setup.scripts, logic.setup.problem]).toEqual([null, "Request failed with status 503."]);
    await logic.setup.load();
    expect([server.reads, logic.setup.problem, logic.setup.scripts.length]).toEqual([2, "", 1]);
    logic.unmount();
  });

  it("that couldn't load show Try again beside the reason", async () => {
    server.scriptFails = 1;
    const { html } = await rendered(AppLogic, { slug: "trips" }, (logic) => logic.load());
    expect(html).toMatch(/Request failed with status 503\.[\s\S]*Try again/u);
  });
});

// A script's runs are its latest page (scripts.js lists 20 of the 200 kept): the tab names them the latest, never a
// count that reads as every run it ever had.
describe("a script's runs", () => {
  it("are named its latest, with how many are shown", async () => {
    const { html } = await rendered(AppLogic, { slug: "trips" }, async (logic) => {
      await logic.load();
      logic.open = "rank";
      logic.scripts[0].runs = Array.from({ length: 20 }, (_, index) => ({ ok: true, at: "2026-12-01T09:00:00Z", ms: 4, calls: 1, id: index }));
    });
    expect(html).toContain("Latest runs (20)");
    expect(html).not.toMatch(/>\s*Runs \(20\)/u);
  });
});

// What it sends by itself (D-137) that the server refuses to show says why in its words, in the section's place.
describe("what an app sends by itself, refused", () => {
  it("says why in the server's words", async () => {
    server.sendingRefused = Object.assign(new Error("This app's sending settings are its owners' and admins' to see."), { status: 403 });
    try {
      const logic = bareMount(AppLogic, { slug: "trips" });
      await nextTurn();
      expect([logic.setup.sending, logic.setup.sendingProblem]).toEqual([null, "This app's sending settings are its owners' and admins' to see."]);
      logic.unmount();
    } finally {
      server.sendingRefused = null;
    }
  });
});
