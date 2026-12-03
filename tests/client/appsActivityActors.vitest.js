import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The Activity's Who filter lists everyone who changed something in the home, which the server finds one statement per
// person (auditReads.js actors): the list asks for them (`actors: "1"`) once, with its first read, never again as its
// filters change, and an app's details (compact, no filters) never asks. The activity route answers only when the test
// says.
const calls = vi.hoisted(() => ({ reads: [] }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [] }),
    activity: (filters) => new Promise((resolve) => calls.reads.push({
      filters,
      answer: (actors) => resolve({ events: [{ id: String(calls.reads.length), action: "create", tableId: "t", recordId: "1", at: "2026-12-01T10:00:00Z" }], ...(actors ? { actors } : {}) })
    }))
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("the Activity's Who filter", () => {
  it("asks for everyone who changed something with the first read only, and keeps them as the filters change", async () => {
    calls.reads.length = 0;
    const list = bareMount(AppsActivity);
    await settle();
    calls.reads[0].answer([{ id: "7", type: "user", name: "Ana" }]);
    await settle();
    list.setup.filterTable = "contacts";
    await settle();
    calls.reads[1].answer(null);
    await settle();
    list.setup.filterFrom = "2026-11-01";
    await settle();
    calls.reads[2].answer(null);
    await settle();
    expect(calls.reads.map((read) => read.filters.actors)).toEqual(["1", undefined, undefined]);
    expect(list.setup.actors.map((actor) => actor.title)).toEqual(["Ana"]);
    list.unmount();
  });

  it("is never asked for in an app's details, which shows no filters", async () => {
    calls.reads.length = 0;
    const list = bareMount(AppsActivity, { app: "12", compact: true });
    await settle();
    calls.reads[0].answer(null);
    await settle();
    expect(calls.reads.map((read) => [read.filters.app, read.filters.actors])).toEqual([["12", undefined]]);
    list.unmount();
  });
});
