import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The audit trail's lines (D-35) name a table's fields as people see them, by their labels, never by the keys the
// Builder stores them under; a field the page doesn't know (removed since) keeps its key. The routes are stand-ins.
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    tables: async () => ({ tables: [{ id: "t", label: "Orders", fields: [{ id: "f1", key: "due_on", label: "Due date", type: "date" }, { id: "f2", key: "total", label: "Total", type: "money" }] }] }),
    list: async () => ({ apps: [] }),
    activity: async () => ({ events: [], actors: [] })
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

describe("the activity list's words", () => {
  it("names an added field and a changed formula by the field's label", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    const line = (changes) => list.setup.summary({ id: "1", action: "schema", tableId: "t", changes });
    expect([
      line({ addedField: { id: "f1", key: "due_on", type: "date" } }),
      line({ changedFormula: { id: "f2", key: "total", from: "=a", to: "=b" } }),
      line({ addedField: { id: "f9", key: "old_note", type: "text" } })
    ]).toEqual(["added the field Due date to Orders", "changed how Total is calculated", "added the field old_note to Orders"]);
    list.unmount();
  });

  const proposed = (proposal) => ({ id: "2", action: "app", via: { kind: "app", appId: "7" }, changes: { proposed: proposal } });

  it("says an app was proposed to BotApps, linking to the proposal", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    const url = "https://github.com/mobily-enterprises/mercbot-botapps/pull/12";
    expect(list.setup.summary(proposed({ url, number: 12, kind: "new" }))).toBe("proposed it to BotApps:");
    expect(list.setup.proposalOf(proposed({ url, number: 12, kind: "new" }))).toEqual({ url, label: "#12 on GitHub" });
    list.unmount();
  });

  it("never links a proposal whose address isn't a secure web address", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    const linked = (url) => list.setup.proposalOf(proposed({ url, number: 12, kind: "new" }));
    // A script, plain http, a page made of the address itself, an address on whatever scheme the page has, and the
    // same in capitals: none is a secure web address.
    expect([
      "javascript:alert(1)",
      "http://github.com/mobily-enterprises/mercbot-botapps/pull/12",
      "data:text/html,<script>alert(1)</script>",
      "//github.com/mobily-enterprises/mercbot-botapps/pull/12",
      "JavaScript:alert(1)",
      "HTTP://github.com/mobily-enterprises/mercbot-botapps/pull/12"
    ].map(linked)).toEqual([null, null, null, null, null, null]);
    list.unmount();
  });
});
