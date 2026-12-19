import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The audit trail (D-35) as its filters change: what it shows is the last filter's answer, whichever answers last, and a
// read that fails says so rather than "No changes yet.". The activity route answers only when the test says.
const calls = vi.hoisted(() => ({ reads: [] }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [] }),
    activity: (filters) => new Promise((resolve, reject) => calls.reads.push({
      filters,
      answer: (id) => resolve({ events: [{ id, action: "create", tableId: "t", recordId: "1", at: "2026-12-01T10:00:00Z" }], actors: [] }),
      // A failure on the server's side answers as the server's does: its hidden failure's words, never a reason.
      fail: (error = Object.assign(new Error("Internal server error."), { status: 500 })) => reject(error)
    }))
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

describe("the activity list as its filters change", () => {
  it("shows the last filter's changes, even when an earlier filter answers last", async () => {
    calls.reads.length = 0;
    const list = bareMount(AppsActivity);
    await promiseSteps();
    calls.reads[0].answer("first");
    await promiseSteps();
    list.setup.filterTable = "contacts";
    await promiseSteps();
    list.setup.filterTable = "todos";
    await promiseSteps();
    expect(calls.reads.map((read) => read.filters.table)).toEqual([null, "contacts", "todos"]);
    calls.reads[2].answer("todos-event");
    await promiseSteps();
    calls.reads[1].answer("contacts-event");
    await promiseSteps();
    expect(list.setup.events.map((event) => event.id)).toEqual(["todos-event"]);
    list.unmount();
  });

  it("says the changes couldn't load when the read fails, never that there are none", async () => {
    calls.reads.length = 0;
    const list = bareMount(AppsActivity);
    await promiseSteps();
    calls.reads[0].fail();
    await promiseSteps();
    expect(list.setup.problem).toBe("The changes couldn't load. Something went wrong on Mercbot's side. Try again.");
    expect(list.setup.loading).toBe(false);
    list.unmount();
  });

  it("names a change made in the home's My data tab by that tab's name", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    expect(list.setup.where({ via: { kind: "data" } })).toBe("My data");
    list.unmount();
  });

  // An app's update made a table everyone shared each person's own (D-145; the review's Q20, Journal and Workouts).
  it("says a table was made each person's own", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    expect(list.setup.summary({ action: "schema", tableId: "t", changes: { madePersonal: { id: "f", key: "whose", table: "Journal entries" } } })).toBe("made Journal entries each person's own");
    list.unmount();
  });
});

// A refusal is said in the server's words (D-220), as every Apps screen says one.
describe("the activity list the server refuses", () => {
  it("says why in the server's words", async () => {
    calls.reads.length = 0;
    const list = bareMount(AppsActivity);
    await promiseSteps();
    calls.reads[0].fail(Object.assign(new Error("Only the home's owners and admins can see who changed what."), { status: 403 }));
    await promiseSteps();
    expect(list.setup.problem).toBe("Only the home's owners and admins can see who changed what.");
    list.unmount();
  });
});
