import { describe, expect, it, vi } from "vitest";
import { whenText } from "../../src/components/apps/appRuntime.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// What an app's Logic tab (AppLogic.vue) says of each script: its kind, key, when it runs in words and its version; a
// chip for a script removed or changed in the draft, switched off, or failing; how the work it queued for bots and
// pictures is going; and Ask the Builder to fix, which asks about the script on a line naming it and its last failure. The
// app routes are stand-ins.
const api = vi.hoisted(() => ({ scripts: [], aiWork: [] }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    scripts: async () => ({ scripts: structuredClone(api.scripts), canManage: true, connected: null, aiWork: structuredClone(api.aiWork) }),
    sending: async () => Promise.reject(new Error("not asked"))
  }
}));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");

const script = (fields) => ({ key: "k", summary: "Does it", kind: "action", settings: {}, version: 1, enabled: true, runs: [], tests: [], code: "", ...fields });

async function open(scripts, { aiWork = [], drive } = {}) {
  api.scripts = scripts;
  api.aiWork = aiWork;
  const emitted = [];
  const page = await renderedWithPresses(AppLogic, { slug: "shop", onAsk: (about) => emitted.push(about) }, { drive: async (setup) => {
    await setup.load();
    await drive?.(setup);
  } });
  return { emitted, ...page };
}
/** Each script's line under its summary. */
const lines = async (scripts) => [...(await open(scripts)).html.matchAll(/<span class="text-on-surface-variant">([^<]*)<\/span>/gu)].map(([, words]) => words.replace(/\s+/gu, " ").trim());
const chips = async (each) => (await open([script(each)])).drawn.filter((drawn) => drawn.name === "VChip").map((chip) => chip.words);

describe("when an app's script runs, in words", () => {
  it("a rule on saving runs before its table's records are added or changed", async () => {
    expect(await lines([script({ kind: "rule", key: "check", settings: { table: "tasks", tableLabel: "Tasks" } })])).toEqual(["Rule on saving · check · Before Tasks records are added or changed · version 1"]);
  });

  it("a rule on adding only runs before they are added", async () => {
    expect(await lines([script({ kind: "rule", key: "check", settings: { table: "tasks", tableLabel: "Tasks", on: ["create"] } })])).toEqual(["Rule on saving · check · Before Tasks records are added · version 1"]);
  });

  it("a rule that may hold a record being put away says so (D-301)", async () => {
    expect(await lines([script({ kind: "rule", key: "lock", settings: { table: "items", tableLabel: "Items", on: ["create", "update", "markObsolete"] } })])).toEqual(["Rule on saving · lock · Before Items records are added or changed or put away · version 1"]);
  });

  it("a formula function runs in formulas, with its parameters", async () => {
    expect(await lines([script({ kind: "function", key: "score", settings: { params: ["a", "b"] }, version: 3 })])).toEqual(["Formula function · score · In formulas: score(a, b) · version 3"]);
  });

  it("a job watching a table runs when its records are added, if its condition holds", async () => {
    expect(await lines([script({ kind: "job", key: "welcome", settings: { watch: { table: "deals", tableLabel: "Deals", on: "create", condition: "=row.paid" } } })])).toEqual(["Job · welcome · When Deals records are added, if row.paid · version 1"]);
  });

  it("a scheduled job runs on its schedule", async () => {
    expect(await lines([script({ kind: "job", key: "nightly", settings: { every: "day", at: "06:30", timeZone: "Europe/Rome" } })])).toEqual(["Job · nightly · Every day at 06:30 (Europe/Rome) · version 1"]);
  });

  it("a button's script runs when a button runs it", async () => {
    expect(await lines([script({ kind: "action", key: "pay" })])).toEqual(["Button · pay · When a button runs it · version 1"]);
  });

  it("a screen's data script runs when a screen shows its data", async () => {
    expect(await lines([script({ kind: "source", key: "ranks" })])).toEqual(["Screen data · ranks · When a screen shows its data · version 1"]);
  });
});

describe("an app's script's chips", () => {
  it("one removed in the draft says so", async () => {
    expect(await chips({ draft: "removed" })).toEqual(["Removed in draft"]);
  });

  it("one changed in the draft says Draft", async () => {
    expect(await chips({ draft: "changed", live: true })).toEqual(["Draft"]);
  });

  it("one switched off says Off", async () => {
    expect(await chips({ enabled: false, runs: [{ ok: false, error: "boom" }] })).toEqual(["Off"]);
  });

  it("one whose last run failed says Failing", async () => {
    expect(await chips({ runs: [{ ok: false, error: "boom" }, { ok: true }] })).toEqual(["Failing"]);
  });

  it("one that failed before but ran since says nothing", async () => {
    expect(await chips({ runs: [{ ok: true }, { ok: false, error: "boom" }] })).toEqual([]);
  });
});

describe("the work an app's scripts queued for bots and pictures", () => {
  const AT = "2026-12-10T09:00:00.000Z";
  const progress = async (job) => [...(await open([], { aiWork: [{ id: "1", title: "Summaries", createdAt: AT, ...job }] })).html.matchAll(/<span class="mb-set-row__description">([^<]*)<\/span>/gu)].map(([, words]) => words.trim());

  it("says how far along a bot's work is", async () => {
    expect(await progress({ kind: "ai_items", status: "running", done: 3, total: 10 })).toEqual([`Working · 3 of 10 · ${whenText(AT)}`]);
  });

  it("says where a bot's work failed, and why", async () => {
    expect(await progress({ kind: "ai_items", status: "failed", done: 3, total: 10, error: "The home is paused." })).toEqual([`Failed at 3 of 10: The home is paused. · ${whenText(AT)}`]);
  });

  it("says why a picture failed", async () => {
    expect(await progress({ kind: "ai_picture", status: "failed", error: "No pictures model." })).toEqual([`Failed: No pictures model. · ${whenText(AT)}`]);
  });
});

describe("asking the Builder to fix an app's script", () => {
  it("names the script and its last failure", async () => {
    const failing = script({ key: "check", summary: "Checks totals", runs: [{ ok: true }, { ok: false, error: "x is undefined" }] });
    const { drawn, emitted } = await open([failing], { drive: (setup) => {
      setup.open = "check";
    } });
    pressOf(drawn, "MercbotPill", "Ask the Builder to fix")();
    expect(emitted).toEqual(["script \"check\" (Checks totals), which failed with \"x is undefined\": "]);
  });

  it("names a script that never failed with no failure", async () => {
    const { drawn, emitted } = await open([script({ key: "check", summary: "Checks totals", runs: [{ ok: true }] })], { drive: (setup) => {
      setup.open = "check";
    } });
    pressOf(drawn, "MercbotPill", "Ask the Builder to fix")();
    expect(emitted).toEqual(["script \"check\" (Checks totals): "]);
  });
});
