import { reactive } from "vue";
import { VLayout } from "vuetify/components/VLayout";
import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A table of My data's two menus (docs/ui-style.md, "Menus"), Export above the table and a record's ⋮, as a screen
// reader and the keyboard meet them: each opener says it opens a menu, each menu is named by its opener and holds menu
// items, and the keys are a menu's. Vuetify's menus are drawn in place, open; the tables routes are stand-ins.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const server = vi.hoisted(() => ({ records: [] }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ params: { table: "orders" } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
const ORDERS = { id: "t2", key: "orders", label: "Orders", titleFieldId: "o1", fields: [{ id: "o1", key: "o1", label: "Name", type: "text" }] };
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: [ORDERS], people: [], canManage: true }),
    records: async () => ({ table: ORDERS, records: server.records, total: server.records.length })
  }
}));
const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");

/** Orders drawn with `records`, read: its HTML and what it drew. */
async function orders(records) {
  server.records = records;
  return renderedWithPresses(AppsTable, {}, {
    drive: async (setup) => {
      await setup.loadTables();
      await setup.load();
    },
    within: VLayout,
    clientWidth: 1280
  });
}

describe("a table's Export", () => {
  it("opens a menu named Export of its two formats, each a menu item", async () => {
    const { html } = await orders([]);
    expect(menusIn(html)).toEqual([
      { name: "Export", opener: ["menu", "false"], items: [["menuitem", "CSV (.csv)"], ["menuitem", "Excel (.xlsx)"]] }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    const { drawn } = await orders([]);
    expect(keysIn(drawn, 2)).toEqual(menuKeys(2));
  });
});

describe("a record's ⋮", () => {
  it("opens a menu named by its record, of Edit, History and Mark obsolete, each a menu item", async () => {
    const { html } = await orders([{ id: "r1", o1: "First" }]);
    expect(menusIn(html)[1]).toEqual({
      name: "More actions for First",
      opener: ["menu", "false"],
      items: [["menuitem", "Edit"], ["menuitem", "History"], ["menuitem", "Mark obsolete"]]
    });
  });

  // A record whose title is blank is named by its number, as its dialog names it (RecordDialog.vue), never by nothing.
  it("is named by its record's number when its title is blank", async () => {
    const { html } = await orders([{ id: "r1", o1: "" }]);
    expect(menusIn(html)[1].name).toBe("More actions for #r1");
  });

  it("offers History and Restore, each a menu item, for an obsolete record", async () => {
    const { html } = await orders([{ id: "r1", o1: "First", obsolete: true }]);
    expect(menusIn(html)[1].items).toEqual([["menuitem", "History"], ["menuitem", "Restore"]]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    const { drawn } = await orders([{ id: "r1", o1: "First" }]);
    expect(keysIn(drawn, 3, 1)).toEqual(menuKeys(3));
  });
});
