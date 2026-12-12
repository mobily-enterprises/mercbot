import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A form adding a record whose file didn't go up takes the record away again (AppForm.vue, the person's choice, 28 Nov);
// when it can't be taken away, the record stays saved without the file, and the form says so under the file, after why
// the file didn't go up. The screen's runtime and the apps routes are stand-ins; the file field is drawn as what the
// form gives it.
const api = vi.hoisted(() => ({ calls: [], obsolete: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    obsoleteRecord: async (...args) => {
      api.calls.push(["obsoleteRecord", ...args]);
      if (api.obsolete) throw api.obsolete;
    }
  }
}));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "RecordFileField", props: { field: { type: Object, default: null }, problem: { type: String, default: "" } }, render: () => null }) };
});
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const GRAPHICS = { id: "t1", key: "graphics", label: "Graphics", fields: [{ key: "title", label: "Title", type: "text", options: {} }, { key: "picture", label: "Picture", type: "image", options: {} }] };
const runtime = {
  data: {},
  attention: {},
  loading: new Set(),
  people: [],
  forms: new Map(),
  filesOnNew: true,
  referenced: () => null,
  queryTable: () => GRAPHICS,
  tableNamed: () => GRAPHICS,
  evaluate: () => undefined,
  run: async () => ({ created: [{ table: "graphics", id: "9", files: ["picture"] }] }),
  attachNew: async () => Promise.reject(new Error("That file is too big to add.")),
  reloadChanged: async () => {}
};

/** What the form says under its picture once Add was pressed with a picture chosen that didn't go up. */
async function added(obsolete) {
  api.calls = [];
  api.obsolete = obsolete;
  const { drawn } = await renderedWithPresses(AppForm, { node: { type: "form", table: "graphics", fields: ["title", "picture"] }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, drive: async (setup) => {
    setup.pending.picture = { name: "poster.png" };
    await setup.submit("content/0/buttons/0/do");
  } });
  return [api.calls, drawn.find((each) => each.name === "RecordFileField").props.problem];
}

describe("a new record whose file didn't go up", () => {
  it("taken away again, the form says only why the file didn't go up", async () => {
    expect(await added(null)).toEqual([[["obsoleteRecord", "graphics", "9"]], "That file is too big to add."]);
  });

  it("that couldn't be taken away stays saved, and the form says so after why", async () => {
    expect(await added(new Error("Request failed with status 503."))).toEqual([
      [["obsoleteRecord", "graphics", "9"]],
      "That file is too big to add. The record was saved without it: add the file from the record."
    ]);
  });
});
