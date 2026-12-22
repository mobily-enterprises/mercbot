import { describe, expect, it } from "vitest";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";

// A row's steps (its switch, checkbox or trailing button) change records, and the screen reads every query again once they
// have run, a script's rows too: a list of a script's rows shows what the steps left with no screen value kept to force
// it. The server stands in: the script answers the device switched on once the switch's steps have run.
const SCREEN = {
  data: { devices: { script: "devices_usage" } },
  content: [{
    type: "list",
    rows: "=data.devices",
    title: "=row.name",
    trailing: { switch: { checked: "=row.in_use", label: "In use", do: [{ runScript: { script: "flip", input: { id: "=row.id" } } }], undo: [{ runScript: { script: "flip", input: { id: "=row.id" } } }] } }
  }]
};

function screenOverServer() {
  let inUse = false;
  const asked = [];
  const api = {
    query: async (_slug, { query }) => {
      asked.push(query);
      return { records: [{ id: "d1", name: "cli", in_use: inUse }], total: 1 };
    },
    action: async () => {
      inUse = !inUse;
      return { effects: [] };
    }
  };
  const runtime = createScreenRuntime({ slug: "devices", version: "live", tables: [], screen: SCREEN, screenKey: "main", params: {}, onEffects: () => {}, onError: (error) => { throw error; }, api });
  return { runtime, asked };
}

describe("a list of a script's rows after a row's steps", () => {
  it("reads the script again and shows the row as the steps left it", async () => {
    const { runtime, asked } = screenOverServer();
    await runtime.loadAll();
    await runtime.run("content/0/trailing/switch/do", { row: { id: "d1", name: "cli", in_use: false }, saysItself: true });
    expect([asked, runtime.data.devices]).toEqual([["devices", "devices"], [{ id: "d1", name: "cli", in_use: true }]]);
  });
});
