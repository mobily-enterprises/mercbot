import { describe, expect, it, vi } from "vitest";

// A draft's preview (D-71) saves to its practice copy, which sends no change notice (dataGate.js: a practice change is
// only reported in the call's answer). On a wide window a record opens beside its list (D-170), each a screen of its own:
// the screen that saved reads itself again, and the list beside it hears the tables the practice change touched on this
// page, as a live change reaches it from the server.
const heard = vi.hoisted(() => []);
vi.mock("../../src/components/apps/useLiveData.js", () => ({ heardOnThisPage: (tables) => heard.push(tables) }));
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");

const contacts = { id: "11", key: "contacts", label: "Contacts", fields: [] };
const runtimeAnswering = (answer) => createScreenRuntime({
  slug: "crm",
  version: "draft",
  tables: [contacts],
  screen: { data: {}, content: [] },
  screenKey: "edit",
  params: {},
  onEffects: () => {},
  onError: (error) => { throw error; },
  api: { action: async () => answer, query: async () => ({ records: [] }) }
});

describe("a save on a draft's practice data", () => {
  it("tells the other screens on the page which tables it changed, each once", async () => {
    heard.length = 0;
    await runtimeAnswering({ effects: [], practice: { changes: [{ table: "11", id: "4" }, { table: "11", id: "5" }, { table: "12", id: "1" }], wouldSend: [], simulated: [] } })
      .run("content/0/do");
    expect(heard).toEqual([["11", "12"]]);
  });

  it("tells nothing when it changed nothing, and a live save leaves it to the server's notice", async () => {
    heard.length = 0;
    await runtimeAnswering({ effects: [], practice: { changes: [], wouldSend: [], simulated: [] } }).run("content/0/do");
    await runtimeAnswering({ effects: [] }).run("content/0/do");
    expect(heard).toEqual([]);
  });
});
