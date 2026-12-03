import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The audit trail (D-35) opening: its changes are asked for with the tables and apps its filters and its lines name, not
// once those have answered, one read after the other. Its changes show once the names are in, so a line never says
// "#12" before "Contacts #12". The routes are stand-ins answering when the test says.
const calls = vi.hoisted(() => ({ asked: [], answers: {} }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
const held = (name, value) => {
  calls.asked.push(name);
  return new Promise((resolve) => {
    calls.answers[name] = () => resolve(value);
  });
};
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    tables: () => held("tables", { tables: [{ id: "t", label: "Contacts", fields: [] }] }),
    list: () => held("apps", { apps: [] }),
    activity: () => held("changes", { events: [{ id: "9", action: "create", tableId: "t", recordId: "12", at: "2026-12-01T10:00:00Z" }], actors: [] })
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("the activity list opening", () => {
  it("asks for its changes with its tables and apps, and shows them once the names are in", async () => {
    const list = bareMount(AppsActivity);
    await settle();
    expect([...calls.asked].sort()).toEqual(["apps", "changes", "tables"]);
    calls.answers.changes();
    await settle();
    expect(list.setup.events).toEqual([]);
    calls.answers.tables();
    calls.answers.apps();
    await settle();
    expect(list.setup.events.map((event) => list.setup.recordLabel(event))).toEqual(["Contacts #12"]);
    list.unmount();
  });
});
