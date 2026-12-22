import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A dialog opened from a row with that row (D-334, `{ "openDialog": { "key": "edit", "row": "=row" } }`): the server
// answers the row with the dialog it opens (runtime.js), the screen opens the dialog with it (AppFrame.vue, the runtime's
// openDialog), and the dialog's parts read `row` as the row's own parts do; a button in it is pressed with the row's id,
// so its steps run on that row. A dialog opened by its key alone, as before, draws as it did. On the server Vuetify's
// overlays render nothing: the dialog here renders its content in place, as it does once open.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");
const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
const { default: AppDialog } = await import("../../src/components/apps/AppDialog.vue");

const items = { id: "t_items", key: "items", label: "Items", fields: [{ key: "name", label: "Name", type: "text", options: {} }, { key: "qty", label: "Qty", type: "number", options: {} }] };
const EDIT = {
  type: "dialog",
  key: "edit",
  title: "=row.name",
  content: [
    { type: "text", value: "=\"Left: \" + string(row.qty)" },
    { type: "button", label: "Use one", do: [{ update: { record: "=row", set: { qty: "=row.qty - 1.0" } } }] }
  ]
};
const MORE = { type: "dialog", key: "more", title: "More", content: [{ type: "text", value: "=\"Items: \" + string(size(data.all))" }] };
const screen = {
  data: { all: { from: "items" } },
  content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ openDialog: { key: "edit", row: "=row" } }], trailing: { button: { icon: "info", label: "More", do: [{ openDialog: "more" }] } } }, EDIT, MORE]
};

function screenOf() {
  const pressed = [];
  const api = {
    query: async () => ({ records: [] }),
    action: async (_slug, ask) => {
      pressed.push(ask);
      return { effects: [] };
    }
  };
  const runtime = createScreenRuntime({ slug: "pantry", version: "live", tables: [items], screen, screenKey: "a", params: {}, onEffects: () => {}, onError: () => {}, api });
  return { runtime, pressed };
}
const draw = (runtime, node, path) => renderedWithPresses(AppDialog, { node, path }, { provide: { [APP_SCREEN_KEY]: runtime }, clientWidth: 1280 });

describe("a dialog opened from a row with that row", () => {
  it("shows the row it was opened from", async () => {
    const { runtime } = screenOf();
    runtime.openDialog("edit", { id: "7", name: "Rice", qty: 3 });
    const { text } = await draw(runtime, EDIT, "content/1");
    expect(runtime.dialogs["dialog:edit"]).toBe(true);
    expect(text).toContain("Rice");
    expect(text).toContain("Left: 3");
  });

  it("presses its buttons with the row's id", async () => {
    const { runtime, pressed } = screenOf();
    runtime.openDialog("edit", { id: "7", name: "Rice", qty: 3 });
    const { drawn } = await draw(runtime, EDIT, "content/1");
    await pressOf(drawn, "VBtn", "Use one")();
    expect(pressed.map((ask) => [ask.path, ask.row])).toEqual([["content/1/content/1/do", "7"]]);
  });

  it("shows another row once opened again from it", async () => {
    const { runtime } = screenOf();
    runtime.openDialog("edit", { id: "7", name: "Rice", qty: 3 });
    runtime.openDialog("edit", { id: "8", name: "Oats", qty: 1 });
    const { text } = await draw(runtime, EDIT, "content/1");
    expect(text).toContain("Oats");
    expect(text).toContain("Left: 1");
    expect(text).not.toContain("Rice");
  });
});

describe("a dialog opened by its key alone, as before", () => {
  it("shows its parts over the screen, with no row", async () => {
    const { runtime, pressed } = screenOf();
    runtime.openDialog("more");
    const { text } = await draw(runtime, MORE, "content/2");
    expect(runtime.dialogs["dialog:more"]).toBe(true);
    expect(text).toContain("More");
    expect(text).toContain("Items: 0");
    expect(pressed).toEqual([]);
  });
});
