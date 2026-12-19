import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// The Data tab's record dialog (D-35, D-78, D-130, D-140) as a person fills it in: its own checks under each field, with
// Save unavailable while one fails; what its calculated fields and roll-ups show; and what Save sends and says when it
// failed. The records routes are stand-ins: what they answer is set per test, and what was sent is noted. The dialog
// renders its content in place, as it does once open in a browser; a file field is a stand-in noting what it's told.
const server = vi.hoisted(() => ({ sent: [], saved: null, attached: null }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    relatedRecords: async () => ({ groups: [] }),
    createRecord: async (table, values) => {
      server.sent.push(["create", table, values]);
      return server.saved(values);
    },
    updateRecord: async (table, id, values) => {
      server.sent.push(["update", table, id, values]);
      return server.saved(values);
    },
    attachFile: async () => server.attached(),
    obsoleteRecord: async () => ({})
  }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const fileFields = vi.hoisted(() => ({}));
vi.mock("../../src/components/apps/RecordFileField.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "RecordFileField",
      inheritAttrs: false,
      props: { field: { type: Object, required: true } },
      setup(props, { attrs }) {
        return () => {
          fileFields[props.field.key] = { ...attrs };
          return null;
        };
      }
    })
  };
});
const { default: RecordDialog } = await import("../../src/components/apps/RecordDialog.vue");

const ORDERS = {
  id: "t1",
  key: "orders",
  label: "Orders",
  titleFieldId: "f1",
  fields: [
    { id: "f1", key: "name", label: "Name", type: "text", options: { required: true } },
    { id: "f2", key: "email", label: "Email", type: "email", options: {} },
    { id: "f3", key: "qty", label: "Quantity", type: "number", options: { min: 1, max: 10 } },
    { id: "f4", key: "price", label: "Price", type: "money", options: {} },
    { id: "f5", key: "photo", label: "Photo", type: "image", options: { required: true } }
  ]
};
const WORKED_OUT = {
  ...ORDERS,
  fields: [
    ...ORDERS.fields.slice(0, 4),
    { id: "f6", key: "total", label: "Total", type: "money", options: { formula: "=price * qty" } },
    { id: "f7", key: "lines", label: "Lines", type: "number", options: { rollup: { measure: "count", from: "order lines" } } }
  ]
};
const PHOTO = { path: "/files/db/orders/1/cake.jpg", name: "cake.jpg", size: 9 };
const VALID = { f1: "Cake", f2: "ana@example.test", f3: "2", f4: "3", f5: PHOTO };

/** The dialog for `table` (and `record`) once `typed` (by field id) is typed: the messages under its fields, the file field's, and Save. */
async function filledIn(typed, { table = ORDERS, record = null } = {}) {
  const { html } = await rendered(RecordDialog, { open: true, table, tables: [table], record }, (setup) => Object.assign(setup.draft, typed));
  return { messages: wordsIn(html, /class="v-messages__message/u), photo: fileFields.photo?.["error-messages"], save: buttonNamed(html, "Save"), html };
}

describe("the record dialog's own checks", () => {
  it("say a required field left empty is required, and Save is unavailable", async () => {
    const { messages, save } = await filledIn({ ...VALID, f1: "" });
    expect([messages, save]).toEqual([["Name is required"], expect.objectContaining({ disabled: "" })]);
  });

  it("say a required file field with no file is required, and Save is unavailable", async () => {
    const { messages, photo, save } = await filledIn({ ...VALID, f5: null });
    expect([messages, photo, save]).toEqual([[], "Photo is required", expect.objectContaining({ disabled: "" })]);
  });

  it("say an email that isn't one should be a valid one, and Save is unavailable", async () => {
    const { messages, save } = await filledIn({ ...VALID, f2: "ana@example" });
    expect([messages, save]).toEqual([["Enter a valid email"], expect.objectContaining({ disabled: "" })]);
  });

  it("say a number field holding something else should be a number, and Save is unavailable", async () => {
    const { messages, save } = await filledIn({ ...VALID, f4: "three" });
    expect([messages, save]).toEqual([["Enter a number"], expect.objectContaining({ disabled: "" })]);
  });

  it("say a number above its field's most is too big, and Save is unavailable", async () => {
    const { messages, save } = await filledIn({ ...VALID, f3: "11" });
    expect([messages, save]).toEqual([["Quantity must be at most 10."], expect.objectContaining({ disabled: "" })]);
  });

  it("say a number below its field's least is too small, and Save is unavailable", async () => {
    const { messages, save } = await filledIn({ ...VALID, f3: "0" });
    expect([messages, save]).toEqual([["Quantity must be at least 1."], expect.objectContaining({ disabled: "" })]);
  });

  it("say nothing once every field is right, and Save is available", async () => {
    const { messages, photo, save } = await filledIn(VALID);
    expect([messages, photo, save === null, save?.disabled]).toEqual([[], "", false, undefined]);
  });
});

describe("the record dialog's worked-out fields", () => {
  it("show a calculated field worked out from what's typed, with its formula", async () => {
    const { html } = await filledIn({ f1: "Cake", f3: "3", f4: "2" }, { table: WORKED_OUT });
    expect([html.match(/<input[^>]*value="6\.00"[^>]*readonly/gu)?.length, wordsIn(html, /class="v-messages__message/u)]).toEqual([
      1, ["Calculated: =price * qty", "The count of the order lines records linked to this one"]
    ]);
  });

  it("show a roll-up's value as the record has it, with what it works out", async () => {
    const record = { id: "1", f1: "Cake", f7: 4 };
    const { html, messages } = await filledIn({}, { table: WORKED_OUT, record });
    expect([html.match(/<input[^>]*value="4"[^>]*readonly/gu)?.length, messages.at(-1)]).toEqual([1, "The count of the order lines records linked to this one"]);
  });
});

/** The dialog mounted for `record` (new when null), what it told its page noted. */
function dialog(record = null, table = ORDERS) {
  const told = [];
  const mounted = bareMount(RecordDialog, {
    open: true, table, tables: [table], record,
    "onUpdate:open": (open) => told.push(["update:open", open]),
    onSaved: () => told.push(["saved"]),
    onChanged: () => told.push(["changed"])
  });
  return { setup: mounted.setup, told, unmount: mounted.unmount };
}

describe("the record dialog's Save", () => {
  it("says saving didn't work when the server failed, and the page isn't told of a change", async () => {
    Object.assign(server, { sent: [], saved: () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); } });
    const form = dialog();
    Object.assign(form.setup.draft, { f1: "Cake" });
    await form.setup.save();
    expect([form.setup.problem, form.told, form.setup.saving]).toEqual(["Saving didn't work. Something went wrong on Mercbot's side. Try again.", [], false]);
    form.unmount();
  });

  it("says the server's own words when it refused the record, and the page isn't told of a change", async () => {
    Object.assign(server, { sent: [], saved: () => { throw Object.assign(new Error("Name: another order has it."), { status: 409, code: "apps_unique" }); } });
    const form = dialog();
    Object.assign(form.setup.draft, { f1: "Cake" });
    await form.setup.save();
    expect([form.setup.problem, form.told]).toEqual(["Name: another order has it.", []]);
    form.unmount();
  });

  it("has the page read the table again when it failed after the record was written", async () => {
    Object.assign(server, { sent: [], saved: (values) => ({ id: "9", ...values }), attached: () => null });
    const form = dialog();
    Object.assign(form.setup.draft, { f1: "Cake" });
    form.setup.chosen.f5 = new File(["x"], "cake.jpg", { type: "image/jpeg" });
    await form.setup.save();
    expect([form.setup.problem, form.told]).toEqual(["Saving didn't work.", [["changed"]]]);
    form.unmount();
  });

  it("sends a file taken away from a record as none, and leaves out a file field it didn't change", async () => {
    const twoFiles = { ...ORDERS, fields: [...ORDERS.fields.slice(0, 4), { ...ORDERS.fields[4], options: {} }, { id: "f8", key: "receipt", label: "Receipt", type: "file", options: {} }] };
    const record = { id: "1", f1: "Cake", f2: null, f3: 2, f4: 300, f5: PHOTO, f8: { path: "/files/db/orders/1/receipt.pdf", name: "receipt.pdf", size: 9 } };
    Object.assign(server, { sent: [], saved: (values) => ({ ...record, ...values }) });
    // The dialog drawn, as its file fields are only there: the photo's Remove, on its field, then Save.
    let form = null;
    await rendered(RecordDialog, { open: true, table: twoFiles, tables: [twoFiles], record }, (setup) => (form = setup));
    fileFields.photo["onUpdate:current"](null);
    await form.save();
    expect(server.sent).toEqual([["update", "orders", "1", { f1: "Cake", f2: null, f3: 2, f4: 300, f5: null }]]);
  });
});
