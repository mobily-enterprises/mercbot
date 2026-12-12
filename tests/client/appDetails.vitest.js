import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Behind an app (Details): its versions come a page at a time, with Older versions. A page that didn't load says so
// above the tabs, and a later page that does load takes that alert away. The apps routes are stand-ins.
const api = vi.hoisted(() => ({ older: [], first: [], pins: ["9"], setPins: [], restoreRefused: null }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { name: "AppLogic", render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { name: "AppsActivity", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    versions: async (_slug, after) => (after ? api.older.shift()() : (api.first.shift() || (async () => ({ versions: [{ id: "3", number: 3 }], more: true })))()),
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [], pins: api.pins }),
    setPins: async (ids) => {
      api.setPins.push(ids);
      return { pins: ids };
    },
    restore: async () => {
      throw api.restoreRefused;
    }
  }
}));
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");

const loaded = { app: { id: "1", slug: "orders", name: "Orders" }, definition: { screens: {} }, version: { number: 3 } };

/** The panel's HTML for `loaded` in home casa, once `prefetch` (when given) has done with the panel's own state what it would. */
async function panel(props = {}, prefetch) {
  return (await rendered(AppDetailsPanel, { loaded, home: "casa", ...props }, prefetch)).html;
}

describe("an app's older versions", () => {
  it("takes away the alert of a page that didn't load once a later one does", async () => {
    api.older = [
      async () => { throw new Error("The versions couldn't be read."); },
      async () => ({ versions: [{ id: "2", number: 2 }], more: false })
    ];
    const seen = [];
    const html = await panel({}, async (setup) => {
      // The first page of versions, which the panel reads as it opens.
      await vi.waitFor(() => expect(setup.versions.map((version) => version.id)).toEqual(["3"]));
      await setup.olderVersions();
      seen.push(setup.problem);
      await setup.olderVersions();
      seen.push(setup.problem);
    });
    expect(seen).toEqual(["The versions couldn't be read.", ""]);
    expect(html).not.toContain("couldn't be read");
  });
});

describe("an app's look", () => {
  const panelFor = (canManage) => panel({ loaded: { ...loaded, canManage } });

  it("is changed by the home's owners and admins, and a member is told who can, as the server says", async () => {
    const owner = await panelFor(true);
    expect(owner).toContain("Save look");
    expect(owner).not.toContain("An owner or admin of the home can change its look.");
    const member = await panelFor(false);
    expect(member).not.toContain("Save look");
    expect(member).toContain("An owner or admin of the home can change its look.");
  });
});

describe("an app's details that couldn't load", () => {
  it("says so with Try again, which reads them again", async () => {
    api.first = [async () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); }];
    const seen = [];
    await panel({}, async (setup) => {
      await vi.waitFor(() => expect(setup.problem).not.toBe(""));
      seen.push([setup.problem, Boolean(setup.retry)]);
      await setup.tryAgain();
      seen.push([setup.problem, setup.versions.map((version) => version.id)]);
    });
    expect(seen).toEqual([["Request failed with status 502.", true], ["", ["3"]]]);
  });

  it("shows Try again beside what didn't load", async () => {
    api.first = [async () => { throw Object.assign(new Error("Details couldn't load."), { status: 502 }); }];
    const html = await panel({}, (setup) => vi.waitFor(() => expect(setup.problem).not.toBe("")));
    expect(html).toMatch(/data-testid="app-details-problem"[\s\S]*Details couldn't load\.[\s\S]*Try again/u);
  });

  it("shows its versions' shape while they load, never an empty tab", async () => {
    api.first = [() => new Promise(() => {})];
    const html = await panel({}, (setup) => {
      setup.tab = "versions";
    });
    expect(html).toContain("v-skeleton-loader");
  });
});

// Pinning from the app itself (UX pass): its details offer Pin to sidebar, as BotApp Center's tile menu does, and say so.
// The pins are the home's, which its owners and admins change (D-35, 2026-12-07): a member sees whether it's pinned.
describe("pinning an app from its details", () => {
  it("pins it to the sidebar after the home's other pins, for an owner or admin, and says so", async () => {
    vi.stubGlobal("window", { dispatchEvent: () => true });
    const said = [];
    let setupState = null;
    const html = await panel({ loaded: { ...loaded, canManage: true }, onSaid: (message) => said.push(message) }, async (setup) => {
      setupState = setup;
      await vi.waitFor(() => expect(setup.pins).toEqual(["9"]));
    });
    expect(html).toContain("Pin to sidebar");
    await setupState.togglePin();
    expect([api.setPins, said]).toEqual([[["9", "1"]], ["Orders is pinned to the sidebar."]]);
  });

  it("tells a member whether it's pinned, with no Pin or Unpin", async () => {
    const html = await panel({ loaded: { ...loaded, app: { ...loaded.app, id: "9" }, canManage: false } }, (setup) => vi.waitFor(() => expect(setup.pins).toEqual(["9"])));
    expect(html).toContain("Pinned");
    expect(html).not.toContain("data-testid=\"app-pin\"");
  });
});

// Restore asks first in its own dialog (D-35): a restore the server refuses closes that dialog, so its words show in the
// panel's place for what didn't work, never behind a dialog still open as if nothing had happened.
describe("restoring an older version", () => {
  it("that the server refuses says why in the panel, with the dialog closed", async () => {
    api.restoreRefused = Object.assign(new Error("Version 2 used a table that has since been removed, so it can't come back."), { status: 409 });
    const seen = [];
    await panel({ loaded: { ...loaded, canManage: true } }, async (setup) => {
      setup.confirm = { id: "2", number: 2 };
      await setup.restore();
      seen.push(setup.confirm, setup.problem, setup.restoring);
    });
    expect(seen).toEqual([null, "Version 2 used a table that has since been removed, so it can't come back.", false]);
  });
});
