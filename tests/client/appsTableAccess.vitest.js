import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { VLayout } from "vuetify/components/VLayout";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, textOf, wordsIn } from "./ssrRendered.js";

// A table's "Who can see it" (D-138): owners and admins choose who sees its records and who changes them, and the
// people when it's "people I choose"; the dialog opens on what the table has, Save sends the choice, and a refusal is
// said inside the dialog. The tables routes are stand-ins: what they answer is set per test, and what was sent is noted.
const server = vi.hoisted(() => ({ canManage: true, access: null, sent: [], refusal: null, asked: [] }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ params: { table: "salaries" } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
// JSKIT's select as a box naming its label: the people picker is there or not.
vi.mock("@jskit-ai/http-web/client/components/SelectField", async () => {
  const { h: draw } = await import("vue");
  return { default: { props: ["label"], render() { return draw("div", { "data-select-field": this.label }); } } };
});
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
const SALARIES = { key: "salaries", label: "Salaries", fields: [{ id: "f1", key: "name", label: "Name", type: "text" }] };
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: [{ id: "t1", ...SALARIES, access: server.access }], people: [{ id: 5, name: "Ana" }, { id: 6, name: "Ben" }], canManage: server.canManage }),
    records: async (key, query) => {
      server.asked.push(query);
      return { table: SALARIES, records: [], total: 0 };
    },
    setTableAccess: async (key, access) => {
      server.sent.push([key, access]);
      if (server.refusal) throw server.refusal;
      return { table: { key, access } };
    }
  }
}));
const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");

/** The tables routes as `given` sets them. */
const serve = (given = {}) => Object.assign(server, { canManage: true, access: null, sent: [], refusal: null }, given);

/** The table's page, its tables and records read: its own state. */
async function tablePage() {
  const page = bareMount(AppsTable);
  await page.setup.load();
  await promiseSteps();
  return page;
}

/**
 * The table's page drawn after `steps` (its setup, its tables and records read): its HTML. `made` sees each component
 * as it is made, with the props the page gave it.
 */
async function drawn(steps = () => {}, made = () => {}) {
  const app = createSSRApp({ render: () => h(VLayout, () => h(AppsTable)) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  app.mixin({ async serverPrefetch() {
    if (this.$.type !== AppsTable) return;
    await this.$.setupState.loadTables();
    await this.$.setupState.load();
    await steps(this.$.setupState);
  }, created() {
    made(this.$props || {});
  } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
}

describe("a table's Who can see it", () => {
  it("is offered to the home's owners and admins", async () => {
    serve({ canManage: true });
    expect(buttonNamed(await drawn(), "Who can see it")).toEqual(expect.objectContaining({ "data-testid": "apps-table-access" }));
  });

  it("isn't offered to anyone else", async () => {
    serve({ canManage: false });
    expect(buttonNamed(await drawn(), "Who can see it")).toBe(null);
  });

  it("opens on who the table lets see and change its records now", async () => {
    serve({ access: { read: "people", change: "managers", people: [5] } });
    const page = await tablePage();
    page.setup.openAccess();
    const { open, read, change, people, problem } = page.setup.access;
    expect({ open, read, change, people, problem }).toEqual({ open: true, read: "people", change: "managers", people: ["5"], problem: "" });
    page.unmount();
  });

  it("opens on everyone for a table open to everyone", async () => {
    serve({ access: null });
    const page = await tablePage();
    page.setup.openAccess();
    expect([page.setup.access.read, page.setup.access.change, page.setup.access.people]).toEqual(["everyone", "everyone", []]);
    page.unmount();
  });

  it("sends who sees its records, who changes them and the people chosen", async () => {
    serve();
    const page = await tablePage();
    page.setup.openAccess();
    Object.assign(page.setup.access, { read: "people", change: "managers", people: ["6"] });
    await page.setup.saveAccess();
    expect(server.sent).toEqual([["salaries", { read: "people", change: "managers", people: ["6"] }]]);
    page.unmount();
  });

  it("says Saved., closes, and the table has its new access", async () => {
    serve();
    const page = await tablePage();
    page.setup.openAccess();
    Object.assign(page.setup.access, { read: "managers", change: "managers", people: [] });
    await page.setup.saveAccess();
    expect([page.setup.snackbar.text, page.setup.access.open, page.setup.tableEntry.access, page.setup.access.busy]).toEqual([
      "Saved.", false, { read: "managers", change: "managers", people: [] }, false
    ]);
    page.unmount();
  });

  it("says a refusal inside the dialog, in the server's words, and stays open", async () => {
    serve({ refusal: Object.assign(new Error("Choose at least one person."), { status: 400, code: "apps_access_people" }) });
    const html = await drawn(async (setup) => {
      setup.openAccess();
      setup.access.read = "people";
      await setup.saveAccess();
    });
    expect([wordsIn(html, /role="alert"/u).filter(Boolean), html.includes("Who can see Salaries")]).toEqual([["Choose at least one person."], true]);
  });

  it("says it didn't save, inside the dialog, when the server failed", async () => {
    serve({ refusal: Object.assign(new Error("Request failed with status 502."), { status: 502 }) });
    const page = await tablePage();
    page.setup.openAccess();
    await page.setup.saveAccess();
    expect([page.setup.access.problem, page.setup.access.open, page.setup.snackbar.open]).toEqual(["That didn't save. Something went wrong on Mercbot's side. Try again.", true, false]);
    page.unmount();
  });

  // The server refuses a change wider than who can see (D-138: whoever changes them must see them), so the form never
  // offers that pair: the select's choices are its items less those its item props turn off, as Vuetify reads them.
  it("offers who can change them no more people than who can see them", async () => {
    serve({ access: { read: "people", change: "people", people: [5] } });
    const offered = [];
    const choices = ({ items, itemProps }) => items.filter((item) => !itemProps?.(item)?.disabled).map((item) => item.value);
    await drawn((setup) => setup.openAccess(), (props) => props.label === "Who can change them" && props.items && offered.push(choices(props)));
    expect(offered).toEqual([["managers", "people"]]);
  });

  it("narrows who can change them when who can see them narrows past it", async () => {
    serve({ access: null });
    const page = await tablePage();
    page.setup.openAccess();
    page.setup.chooseRead("managers");
    expect([page.setup.access.read, page.setup.access.change]).toEqual(["managers", "managers"]);
    page.unmount();
  });

  it("keeps who can change them when who can see them widens", async () => {
    serve({ access: { read: "managers", change: "managers", people: [] } });
    const page = await tablePage();
    page.setup.openAccess();
    page.setup.chooseRead("everyone");
    expect([page.setup.access.read, page.setup.access.change]).toEqual(["everyone", "managers"]);
    page.unmount();
  });

  it("shows the People picker when its records are for people chosen", async () => {
    serve({ access: { read: "people", change: "everyone", people: [5] } });
    const html = await drawn((setup) => setup.openAccess());
    expect(html.match(/data-select-field="[^"]*"/gu)).toEqual(['data-select-field="People"']);
  });

  it("shows the People picker when changing them is for people chosen", async () => {
    serve({ access: { read: "everyone", change: "people", people: [5] } });
    const html = await drawn((setup) => setup.openAccess());
    expect(html.match(/data-select-field="[^"]*"/gu)).toEqual(['data-select-field="People"']);
  });

  it("has no People picker while no one is chosen by name", async () => {
    serve({ access: { read: "managers", change: "everyone", people: [] } });
    const html = await drawn((setup) => setup.openAccess());
    expect([html.match(/data-select-field="[^"]*"/gu), textOf(html).includes("Anyone not chosen here can't open its records anywhere")]).toEqual([null, true]);
  });
});

// Show obsolete changes which records the table has, so it starts again at their first page, as a search does: a later
// page of the records shown before may be past the end of the others.
describe("showing obsolete records", () => {
  it("reads the first page of the records it now shows", async () => {
    serve();
    const page = await tablePage();
    page.setup.options.page = 3;
    server.asked = [];
    page.setup.showObsolete = true;
    await promiseSteps();
    expect(server.asked.map((query) => [query.page, query.obsolete])).toEqual([[1, "true"]]);
    page.unmount();
  });
});
