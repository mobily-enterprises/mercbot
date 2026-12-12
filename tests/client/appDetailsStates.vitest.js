import { describe, expect, it, vi } from "vitest";
import { wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// What behind an app (AppDetailsPanel.vue) says of its state: parts hidden for a removed field, in the singular and the
// plural; a version not published yet; its template's state (forked, or as made) and its update, offered to an owner or
// admin and only told to a member; and an app that uses no tables. The apps routes are stand-ins.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { name: "AppLogic", render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { name: "AppsActivity", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    versions: async () => ({ versions: [], more: false }),
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [], pins: [] })
  }
}));
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");

const ORDERS = { app: { id: "12", slug: "orders", name: "Orders" }, definition: { screens: {} }, version: { number: 4 } };
const REMOVED = ["f_0123456789abcdef", "f_fedcba9876543210"];

async function open(loaded, drive) {
  return renderedWithPresses(AppDetailsPanel, { loaded: { ...ORDERS, ...loaded }, home: "casa" }, { drive: async (setup) => {
    await promiseSteps();
    await drive?.(setup);
  } });
}
/** The words between two of the Overview's captions. */
const between = (text, from, to) => new RegExp(`${from} (.*?) ${to}`, "u").exec(text)?.[1] ?? null;
const screenWith = (ids) => ({ screens: { list: { content: ids.map((id) => ({ type: "text", value: `=row.${id}` })) } } });

describe("behind an app with parts that use a removed field", () => {
  it("says one part is hidden", async () => {
    expect(wordsIn((await open({ definition: screenWith(REMOVED.slice(0, 1)) })).html, /role="alert"/u)).toEqual(["1 part of this app uses a removed field and is hidden. Ask the Builder to tidy the app."]);
  });

  it("says two parts are hidden", async () => {
    expect(wordsIn((await open({ definition: screenWith(REMOVED) })).html, /role="alert"/u)).toEqual(["2 parts of this app use a removed field and are hidden. Ask the Builder to tidy the app."]);
  });

  it("with none says nothing of hidden parts", async () => {
    expect(wordsIn((await open({})).html, /role="alert"/u)).toEqual([]);
  });
});

describe("behind an app's live version", () => {
  it("names the live version and what changed in it", async () => {
    expect(between((await open({ version: { number: 4, summary: "Adds totals" } })).text, "Live version", "Screens")).toBe("Version 4 · Adds totals");
  });

  it("says an app with only a draft is not published yet", async () => {
    expect(between((await open({ version: { number: 1, draft: true } })).text, "Live version", "Screens")).toBe("Not published yet");
  });
});

describe("behind an app made from a template", () => {
  it("says a forked app keeps its changes", async () => {
    const { html } = await open({ app: { ...ORDERS.app, templateKey: "orders", forked: true } });
    expect(wordsIn(html, /data-testid="app-template-state"/u)).toEqual(["Forked: it keeps your changes; the Builder can merge its template's updates when you choose."]);
  });

  it("says an app as its template made it is updated when the person chooses", async () => {
    const { html } = await open({ app: { ...ORDERS.app, templateKey: "orders" } });
    expect(wordsIn(html, /data-testid="app-template-state"/u)).toEqual(["As its template made it: when the template improves, you choose when to update."]);
  });

  it("offers an owner or admin its template's update", async () => {
    const { html } = await open({ canManage: true, app: { ...ORDERS.app, templateKey: "orders", templateUpdate: { to: 2 } } });
    expect(wordsIn(html, /data-testid="app-has-updates"/u)).toEqual(["Has updates!"]);
  });

  it("tells a member an owner or admin can update it, with no button", async () => {
    const { html, text } = await open({ canManage: false, app: { ...ORDERS.app, templateKey: "orders", templateUpdate: { to: 2 } } });
    expect([wordsIn(html, /data-testid="app-has-updates"/u), between(text, "you choose when to update\\.", "Picture")]).toEqual([[], "Its template has updates: an owner or admin can update it."]);
  });
});

describe("behind an app's data", () => {
  it("says an app that uses no tables doesn't use any", async () => {
    const { html } = await open({}, (setup) => {
      setup.tab = "data";
    });
    expect(wordsIn(html, /class="text-on-surface-variant"/u)).toEqual(["This app doesn't use any tables."]);
  });
});
