import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { VLayout } from "vuetify/components/VLayout";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { buttonNamed, wordsIn } from "./ssrRendered.js";

// A table's Import (D-35): a .csv or .xlsx file whose first row names the fields, read in the browser (sheets.js, as it
// is), says which columns fill which fields and which it leaves out, and goes in whole or not at all; the rows the server
// refused are listed, and a file too big is refused before it's sent. The records routes are stand-ins: what the import
// answers is set per test, and the records reads are counted, each test's from nothing.
const server = vi.hoisted(() => ({ imported: null, sent: [], reads: 0 }));
beforeEach(() => {
  server.imported = null;
  server.sent = [];
  server.reads = 0;
});
vi.mock("vue-router", () => ({ useRoute: () => reactive({ params: { table: "contacts" } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
const CONTACTS = {
  id: "t1",
  key: "contacts",
  label: "Contacts",
  fields: [
    { id: "c1", key: "name", label: "Name", type: "text", options: { required: true } },
    { id: "c2", key: "email", label: "Email", type: "email", options: {} },
    { id: "c3", key: "stage", label: "Stage", type: "choice", options: { choices: ["New", "Active", "Won"] } },
    { id: "c4", key: "score", label: "Score", type: "number", options: { formula: "=len(name)" } }
  ]
};
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: [CONTACTS], people: [], canManage: true }),
    records: async () => {
      server.reads += 1;
      return { table: CONTACTS, records: [], total: 0 };
    },
    importRecords: async (key, body) => {
      server.sent.push([key, body]);
      return server.imported();
    }
  }
}));
const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");

const csv = (name, text) => new File([text], name, { type: "text/csv" });

/** The Import dialog drawn once `file` is chosen and `steps` (its setup) have run: its words and its Import button. */
async function dialog(file, steps = () => {}) {
  const app = createSSRApp({ render: () => h(VLayout, () => h(AppsTable)) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  app.mixin({ async serverPrefetch() {
    if (this.$.type !== AppsTable) return;
    const setup = this.$.setupState;
    await setup.loadTables();
    await setup.load();
    setup.openImport();
    await setup.readFile([file]);
    await steps(setup);
  } });
  const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
  const [shown = ""] = wordsIn(html, /data-testid="apps-table-import"/u);
  return { html, text: shown, alerts: wordsIn(html, /class="v-alert /u) };
}

/** The table's page with a file read for Import: its own state. */
async function importing(file) {
  const page = bareMount(AppsTable);
  await page.setup.load();
  page.setup.openImport();
  await page.setup.readFile([file]);
  return page;
}

describe("a file read for Import", () => {
  it("says how many rows it has and which fields its columns fill", async () => {
    const { text, html } = await dialog(csv("people.csv", "Name,Stage\nDana,New\nEli,Won\n"));
    const button = buttonNamed(html, "Import 2 records");
    expect([text.includes("2 rows. Filling: Name, Stage."), button === null ? "missing" : "disabled" in button ? "disabled" : "enabled"]).toEqual([true, "enabled"]);
  });

  it("names the columns no field has, which aren't used", async () => {
    const { text } = await dialog(csv("people.csv", "Name,Stage,Shoe size\nDana,New,42\n"));
    expect(text).toContain("1 row. Filling: Name, Stage. Not used (no field with that name): Shoe size.");
  });

  it("names a calculated field's column, which isn't used, as it's worked out again", async () => {
    const { text } = await dialog(csv("people.csv", "Name,Score\nDana,4\n"));
    expect(text).toContain("Filling: Name. Not used (calculated, worked out again): Score.");
  });

  it("warns of a required field with no column", async () => {
    const { alerts } = await dialog(csv("people.csv", "Email,Stage\ndana@example.test,New\n"));
    expect(alerts).toEqual(["Required, but no column: Name."]);
  });

  it("says no column's heading matches a field, and Import is unavailable", async () => {
    const { alerts, html } = await dialog(csv("people.csv", "Shoe size,Hat\n42,M\n"));
    expect([alerts, buttonNamed(html, "Import 1 record")]).toEqual([
      ["No column's heading matches a field of this table. The first row should name the fields."],
      expect.objectContaining({ disabled: "" })
    ]);
  });

  it("says why a file that isn't a sheet couldn't be read, and Import is unavailable", async () => {
    const { alerts, html } = await dialog(new File(["Name\nDana\n"], "people.txt", { type: "text/plain" }));
    expect([alerts, buttonNamed(html, "Import records")]).toEqual([["Choose a .csv or .xlsx file."], expect.objectContaining({ disabled: "" })]);
  });
});

describe("Import", () => {
  it("sends the file's rows by field, from the file's second row", async () => {
    server.imported = () => ({ imported: 2, errors: [] });
    const page = await importing(csv("people.csv", "Name,Stage,Shoe size\nDana,New,42\nEli,Won,43\n"));
    await page.setup.runImport();
    expect(server.sent).toEqual([["contacts", { rows: [{ c1: "Dana", c3: "New" }, { c1: "Eli", c3: "Won" }], firstRow: 2, file: "people.csv" }]]);
    page.unmount();
  });

  it("says how many records it imported, closes, and reads the table again", async () => {
    server.imported = () => ({ imported: 2, errors: [] });
    const page = await importing(csv("people.csv", "Name\nDana\nEli\n"));
    const reads = server.reads;
    await page.setup.runImport();
    expect([page.setup.snackbar.text, page.setup.importing.open, server.reads - reads]).toEqual(["Imported 2 records.", false, 1]);
    page.unmount();
  });

  it("says it imported the one record", async () => {
    server.imported = () => ({ imported: 1, errors: [] });
    const page = await importing(csv("people.csv", "Name\nDana\n"));
    await page.setup.runImport();
    expect(page.setup.snackbar.text).toBe("Imported 1 record.");
    page.unmount();
  });

  it("lists the rows the server refused, imports nothing, and stays open", async () => {
    server.imported = () => ({ imported: 0, errors: [{ row: 3, message: "Stage: must be one of: New, Active, Won." }] });
    const { alerts, text } = await dialog(csv("people.csv", "Name,Stage\nDana,New\nEli,Maybe\n"), (setup) => setup.runImport());
    expect([alerts, text.startsWith("Import into Contacts")]).toEqual([["Nothing was imported. Fix these rows and try again: Row 3: Stage: must be one of: New, Active, Won."], true]);
  });

  it("says a file of too many rows is refused, before anything is sent", async () => {
    const rows = Array.from({ length: 10001 }, (_row, index) => `Person ${index}`).join("\n");
    const { alerts } = await dialog(csv("people.csv", `Name\n${rows}\n`), (setup) => setup.runImport());
    expect([alerts, server.sent.length]).toEqual([["This file has 10,001 rows, and an import takes at most 10,000: split it into smaller files."], 0]);
  });

  it("says the import didn't work when the server failed, and stays open", async () => {
    server.imported = () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); };
    const page = await importing(csv("people.csv", "Name\nDana\n"));
    await page.setup.runImport();
    expect([page.setup.importing.problem, page.setup.importing.open, page.setup.importing.busy]).toEqual(["The import didn't work. Something went wrong on Mercbot's side. Try again.", true, false]);
    page.unmount();
  });
});
