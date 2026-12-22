import { readFile } from "node:fs/promises";
import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A dialog without a form (AppDialog.vue) is Material 3's basic dialog ending in its actions, one text button at its foot
// on the right, which closes it: Cancel when it asks something, a button of its own committing an answer (it closes the
// dialog or goes to a screen), else Done, as its controls act at once. A form's dialog, the form in a row, a grid or tabs
// too, keeps Cancel and the form's main action there instead, unless the form has no buttons: what it holds goes on the
// record as it's chosen (a file, a picture), so it ends with Done. And a button, in a dialog or on a screen, keeps its own width: the column it sits
// in (a dialog's body, a screen's parts) never stretches it across. On the server Vuetify's overlays render nothing: the
// dialog here renders its content in place, as it does once open; the parts inside it are left out.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { name: "AppNode", render: () => null } }));
const { default: AppDialog } = await import("../../src/components/apps/AppDialog.vue");

const items = { key: "items", fields: [{ key: "name", type: "text", label: "Name" }] };
const screenRuntime = () => reactive({ dialogs: { "dialog:adjust": true }, evaluate: (setting) => setting, referenced: () => null, queryTable: () => null, tableNamed: () => items });
const LIST = { type: "list", rows: "=data.all", title: "=row.name" };
const FORM = { type: "form", table: "items", fields: ["name"], buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ notify: "Added" }] }] };

async function draw(content, runtime = screenRuntime()) {
  const node = { type: "dialog", key: "adjust", title: "Adjust", content };
  return { runtime, ...(await renderedWithPresses(AppDialog, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, clientWidth: 1280 })) };
}
/** The words of each button at the dialog's foot, in order. */
const footOf = (html) => [...html.slice(html.indexOf('class="app-dialog__actions"')).matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)]
  .map(([, inside]) => inside.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim());

describe("a dialog without a form", () => {
  it("ends with one Done text button at its foot", async () => {
    const { html, drawn } = await draw([LIST]);
    expect(footOf(html)).toEqual(["Done"]);
    expect(drawn.find((each) => each.name === "VBtn" && each.words === "Done").props.variant).toBe("text");
  });

  it("closes when Done is pressed", async () => {
    const { drawn, runtime } = await draw([LIST]);
    pressOf(drawn, "VBtn", "Done")();
    expect(runtime.dialogs["dialog:adjust"]).toBe(false);
  });
});

describe("a dialog asking a question", () => {
  it("ends with Cancel when a button of its own closes it", async () => {
    const { html } = await draw([{ type: "text", value: "Remove it?" }, { type: "button", label: "Remove", do: [{ notify: "Removed" }, { closeDialog: "adjust" }] }]);
    expect(footOf(html)).toEqual(["Cancel"]);
  });

  it("ends with Cancel when a button in a row goes to a screen in one of its if's branches", async () => {
    const goes = { type: "button", label: "Put it away", do: [{ if: { when: "=true", then: [{ go: { screen: "books" } }] } }] };
    const { html } = await draw([{ type: "row", content: [goes] }]);
    expect(footOf(html)).toEqual(["Cancel"]);
  });
});

describe("a dialog holding a form", () => {
  it("ends with Cancel and the form's main action, never Done", async () => {
    const { html } = await draw([FORM]);
    expect(footOf(html)).toEqual(["Cancel", "Add"]);
  });

  it("ends with Done when its form has no buttons, its files going on the record as they're chosen", async () => {
    const { html } = await draw([{ ...FORM, buttons: [] }]);
    expect(footOf(html)).toEqual(["Done"]);
  });

  it("ends with Cancel and the form's main action when the form is in a row", async () => {
    const { html } = await draw([{ type: "row", content: [FORM] }]);
    expect(footOf(html)).toEqual(["Cancel", "Add"]);
  });
});

describe("a button in a column", () => {
  it("keeps its own width, at the column's start, except in a row, where it sits as the row aligns it", async () => {
    const source = await readFile(new URL("../../src/components/apps/AppNode.vue", import.meta.url), "utf8");
    const rule = (selector) => new RegExp(`${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "u").exec(source)?.[1].trim() ?? null;
    expect([rule(".app-node--button > .v-btn"), rule(".app-row > .app-node--button > .v-btn")]).toEqual(["align-self: flex-start;", "align-self: auto;"]);
  });
});
