import { describe, expect, it, vi } from "vitest";
import { buttonNamed, keepsFocus, rendered } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// A button whose request is on its way keeps its place and its words (docs/ui-style.md, section 6, presses; JSKIT's
// v-pending): it is pending, marked unavailable (`aria-disabled`) and ignoring a second press, so one press sends one
// request, never disabled, which fades it and drops the keyboard's focus to the page, and its label doesn't change
// under the person's eyes. Each button is pressed as the person would (its component's own action), the request it sends
// never answering, and the component drawn while it waits. v-pending marks its button in the browser once mounted; on the
// server it gives its button the same `aria-disabled` while pending. The routes and the frame's collaborators are
// stand-ins; a dialog renders its content in place, as it does once open in a browser.
const sent = vi.hoisted(() => []);
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({
  vPending: { getSSRProps: ({ value }) => (value ? { "aria-disabled": "true" } : {}) }
}));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
// The frame's chat and details and the Data tab's history are drawers of the page's Vuetify layout; closed, they draw
// nothing.
vi.mock("vuetify/components/VNavigationDrawer", async () => {
  const { defineComponent } = await import("vue");
  return { VNavigationDrawer: defineComponent({ name: "VNavigationDrawer", setup: () => () => null }) };
});
stubGlobalForFile("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const route = vi.hoisted(() => ({ current: null }));
vi.mock("vue-router", () => ({
  useRoute: () => route.current,
  useRouter: () => ({ replace: async () => {}, push: async () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {},
  RouterLink: { render: () => null }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: "Back to Apps", leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { render: () => null } }));
// Each request a press sends: noted, and never answered, so the press is still on its way when the page is drawn.
vi.mock("../../src/components/apps/sheets.js", async (importOriginal) => ({
  ...(await importOriginal()),
  exportTable: (...args) => (sent.push(["exportTable", ...args]), new Promise(() => {})),
  importRows: (...args) => (sent.push(["importRows", args[0]]), new Promise(() => {}))
}));
vi.mock("../../src/components/apps/appsApi.js", async (original) => {
  const waits = (name) => (...args) => (sent.push([name, ...args]), new Promise(() => {}));
  return {
    errorText: (await original()).errorText,
    appsApi: {
      get: async () => ({
        app: { id: "1", slug: "shop", name: "Shop", kind: "app" },
        definition: { home: "list", screens: { list: { content: [] } } },
        tables: [],
        version: { draft: true, summary: "" }
      }),
      query: async () => ({ records: [] }),
      builder: async () => ({ builder: null }),
      versions: async () => ({ versions: [{ id: "3", number: 3 }], more: false }),
      tables: async () => ({ tables: [] }),
      list: async () => ({ apps: [], pins: [] }),
      publish: waits("publish"),
      resetPractice: waits("resetPractice"),
      restore: waits("restore"),
      setAppTheme: waits("setAppTheme"),
      setAppIcon: waits("setAppIcon"),
      createRecord: waits("createRecord"),
      removeField: waits("removeField")
    }
  };
});

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");
const { default: RecordDialog } = await import("../../src/components/apps/RecordDialog.vue");
const { default: FieldRemoval } = await import("../../src/components/apps/FieldRemoval.vue");

/**
 * The button named `words` in `component` drawn after `drive` (its setup's state), pressed with `press` or not: whether
 * it keeps its focus ("enabled" or "disabled", and its aria-disabled), and what was sent.
 */
async function button(component, props, words, { drive = () => {}, press = null } = {}) {
  sent.length = 0;
  const { html } = await rendered(component, props, async (setup) => {
    await drive(setup);
    if (press) press(setup);
    await promiseSteps();
  });
  return { state: keepsFocus(buttonNamed(html, words)), sent: sent.map(([name]) => name), html };
}
/** The button named `words` idle, and while the request `press` sends is on its way, with what it sent. */
async function idleAndPressed(component, props, words, drive, press) {
  const idle = await button(component, props, words, { drive });
  const pressed = await button(component, props, words, { drive, press });
  return { idle: idle.state, pressed: pressed.state, sent: pressed.sent, html: pressed.html };
}
const PENDING = ["enabled", "true"];
const IDLE = ["enabled", undefined];

describe("a button while its request runs", () => {
  const draft = () => {
    route.current = { params: { workspaceSlug: "home", slug: "shop", path: [] }, query: { version: "draft" }, fullPath: "/apps/shop?version=draft", path: "/apps/shop" };
  };
  // The app's read answers at once; the frame is drawn once it has.
  const loaded = () => promiseSteps();

  it("is Reset practice data on a draft, pending while it runs, its label unchanged, and Publish can't run meanwhile", async () => {
    draft();
    const reset = await idleAndPressed(AppFrame, {}, "Reset practice data", loaded, (frame) => frame.resetPractice());
    expect([reset.idle, reset.pressed, reset.sent]).toEqual([IDLE, PENDING, ["resetPractice"]]);
    expect(keepsFocus(buttonNamed(reset.html, "Publish"))).toEqual(["disabled", undefined]);
  });

  it("is Publish on a draft, pending while it runs, its label unchanged, and Reset can't run meanwhile", async () => {
    draft();
    const publish = await idleAndPressed(AppFrame, {}, "Publish", loaded, (frame) => frame.publish());
    expect([publish.idle, publish.pressed, publish.sent]).toEqual([IDLE, PENDING, ["publish"]]);
    expect(keepsFocus(buttonNamed(publish.html, "Reset practice data"))).toEqual(["disabled", undefined]);
  });

  const TASKS = { id: "t1", key: "tasks", label: "Tasks", fields: [{ id: "f1", key: "name", label: "Name", type: "text", options: {} }] };
  const dataTab = () => {
    route.current = { params: { workspaceSlug: "home", table: "tasks" }, query: {}, fullPath: "/apps/data/tasks", path: "/apps/data/tasks" };
  };
  const tableOpen = (setup) => {
    Object.assign(setup, { table: TASKS, loading: false });
  };

  it("is the Data tab's Import, pending while it imports, its label unchanged", async () => {
    dataTab();
    const choose = (setup) => {
      tableOpen(setup);
      Object.assign(setup.importing, { open: true, file: { name: "tasks.csv" }, rows: [{ Name: "Paint" }], match: { columns: [TASKS.fields[0]], ignored: [], calculated: [], missing: [] } });
    };
    const run = await idleAndPressed(AppsTable, {}, "Import 1 record", choose, (setup) => setup.runImport());
    expect([run.idle, run.pressed, run.sent]).toEqual([IDLE, PENDING, ["importRows"]]);
  });

  it("is the Data tab's Export, pending while it exports, its label unchanged", async () => {
    dataTab();
    const exporter = await idleAndPressed(AppsTable, {}, "Export", tableOpen, (setup) => setup.download("csv"));
    expect([exporter.idle, exporter.pressed, exporter.sent]).toEqual([IDLE, PENDING, ["exportTable"]]);
  });

  const DETAILS = { loaded: { app: { id: "1", slug: "orders", name: "Orders", icon: "cart", color: "#1E86FC" }, definition: { screens: {} }, version: { number: 3 }, canManage: true }, home: "casa" };

  it("is Restore in the restore dialog, pending while it restores, its label unchanged", async () => {
    const asking = (setup) => { setup.confirm = { id: "2", number: 2 }; };
    const restore = await idleAndPressed(AppDetailsPanel, DETAILS, "Restore", asking, (setup) => setup.restore());
    expect([restore.idle, restore.pressed, restore.sent]).toEqual([IDLE, PENDING, ["restore"]]);
  });

  it("is an app's Save look, pending while it saves, its label unchanged", async () => {
    const look = await idleAndPressed(AppDetailsPanel, DETAILS, "Save look", () => {}, (setup) => setup.saveLook());
    expect([look.idle, look.pressed, look.sent]).toEqual([IDLE, PENDING, ["setAppTheme"]]);
  });

  it("is the icon picker's Save, pending while the app's details save the picture, its label unchanged", async () => {
    const picking = (setup) => { setup.picking = true; };
    const save = await idleAndPressed(AppDetailsPanel, DETAILS, "Save", picking, (setup) => setup.saveIcon({ icon: "home", color: "#0B7A5B" }));
    expect([save.idle, save.pressed, save.sent]).toEqual([IDLE, PENDING, ["setAppIcon"]]);
  });

  it("is the record dialog's Save, pending while it saves, its label unchanged", async () => {
    const save = await idleAndPressed(RecordDialog, { open: true, table: TASKS, tables: [TASKS] }, "Save", () => {}, (setup) => setup.save());
    expect([save.idle, save.pressed, save.sent]).toEqual([IDLE, PENDING, ["createRecord"]]);
  });

  it("is a field's Remove everywhere, pending while it removes, its label unchanged", async () => {
    const checked = (setup) => { setup.impact = { field: { label: "Status", obsolete: false }, table: { label: "Tasks" }, uses: [], calculated: [] }; };
    const remove = await idleAndPressed(FieldRemoval, { fieldId: "f1" }, "Remove everywhere", checked, (setup) => setup.remove());
    expect([remove.idle, remove.pressed, remove.sent]).toEqual([IDLE, PENDING, ["removeField"]]);
  });
});
