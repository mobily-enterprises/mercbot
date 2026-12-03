import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The Data tab's record dialog (D-130): the records linked to the one open (Related), read as it opens, with what it says
// when that read fails; and a file chosen for a new record, which goes up once the record is saved, with what it says when
// that upload is refused. The routes are stand-ins; the dialog renders its content in place, as it does once it's open in
// a browser (on the server Vuetify's overlays render nothing).
const api = vi.hoisted(() => ({ calls: [], related: null, attach: null, obsolete: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    relatedRecords: (...args) => api.related(...args),
    createRecord: async (table, values) => {
      api.calls.push(["createRecord", table, values]);
      return { id: "9", ...values };
    },
    updateRecord: async (table, id, values) => {
      api.calls.push(["updateRecord", table, id, values]);
      return { id, ...values };
    },
    attachFile: (...args) => {
      api.calls.push(["attachFile", ...args.slice(0, 3), typeof args[4]]);
      return api.attach(...args);
    },
    obsoleteRecord: async (table, id) => {
      api.calls.push(["obsoleteRecord", table, id]);
      return api.obsolete?.();
    },
    records: async () => ({ records: [] })
  },
  errorText: (error, fallback) => error?.data?.error || error?.message || fallback
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
// The file field as the dialog gives it: what it's told.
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

const contacts = {
  id: "t1",
  key: "contacts",
  label: "Contacts",
  titleFieldId: "f1",
  fields: [
    { id: "f1", key: "name", label: "Name", type: "text", options: {} },
    { id: "f2", key: "photo", label: "Photo", type: "image", options: {} }
  ]
};
const todos = { id: "t2", key: "todos", label: "To-dos", titleFieldId: "g1" };
const relatedOf = (id) => [{ table: todos, field: { id: "g2", key: "contact", label: "Contact" }, total: 1, records: [{ id: `${id}0`, g1: `Call ${id}` }] }];

/**
 * The dialog's HTML once `act(setup)` has run on it: `setup` is the dialog's own state and functions, as its controls
 * reach them (Save is `save`, a file chosen is `chosen`).
 */
async function rendered(props, act = async () => {}) {
  const emitted = [];
  const app = createSSRApp({
    render: () => h(RecordDialog, { open: true, table: contacts, tables: [contacts], ...props, "onUpdate:open": (open) => emitted.push(["update:open", open]), onSaved: () => emitted.push(["saved"]), onChanged: () => emitted.push(["changed"]) })
  });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ async serverPrefetch() { if (this.$.type === RecordDialog) await act(this.$.setupState); } });
  const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
  return { html, emitted, text: words(html) };
}
const words = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
/** What the dialog's Related says, in words. */
const relatedIn = (html) => words(/<section[^>]*data-testid="record-related"[^>]*>([\s\S]*?)<\/section>/u.exec(html)?.[1] ?? "");
/** Until the dialog's linked records have come, or failed to: it reads them as it opens. */
const settle = (dialog) => vi.waitFor(() => expect(dialog.relatedLoading).toBe(false));

beforeEach(() => {
  api.calls = [];
  api.related = async (_table, id) => ({ groups: relatedOf(id) });
  api.attach = async (_table, id, field) => ({ id, f1: "Ann", [field]: { path: "/files/db/x.png", name: "x.png", size: 9 } });
  api.obsolete = null;
});

describe("a record's Related", () => {
  it("lists the records linking to it, by table", async () => {
    const { html } = await rendered({ record: { id: "5", f1: "Ann" } }, settle);
    expect(relatedIn(html)).toBe("Related To-dos · 1 Call 5");
  });

  it("says when they couldn't be read, with Try again, rather than leaving them out", async () => {
    api.related = async () => {
      throw new Error("offline");
    };
    const { html } = await rendered({ record: { id: "5", f1: "Ann" } }, settle);
    expect(relatedIn(html)).toBe("Related The records linked to this one didn't load. Try again");
  });

  it("shows the records of the record open now, never an earlier read that answered late", async () => {
    let answerFirst;
    api.related = (_table, id) => (id === "5" ? new Promise((resolve) => { answerFirst = () => resolve({ groups: relatedOf("5") }); }) : Promise.resolve({ groups: relatedOf(id) }));
    const { html } = await rendered({ record: { id: "5", f1: "Ann" } }, async (dialog) => {
      const later = dialog.loadRelated({ id: "6", f1: "Bea" });
      await later;
      answerFirst();
      // jskit-test: fixed-wait - the window in which the earlier record's late answer must not take the place of the records shown
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(relatedIn(html)).toBe("Related To-dos · 1 Call 6");
  });
});

describe("a file chosen for a new record", () => {
  it("goes up once the record is saved, and the dialog closes", async () => {
    const { emitted } = await rendered({ record: null }, async (dialog) => {
      dialog.draft.f1 = "Ann";
      dialog.chosen.f2 = { name: "ann.png" };
      await dialog.save();
    });
    expect(api.calls).toEqual([["createRecord", "contacts", { f1: "Ann" }], ["attachFile", "contacts", "9", "f2", "function"]], "its field hears how much has gone up");
    expect(emitted).toEqual([["saved"], ["update:open", false]]);
  });

  // Nothing saved half-done (the person's choice, 28 Nov): the new record goes again, and the dialog keeps its values and
  // the file, its card saying why, so Save adds it whole.
  it("refused, takes the new record away again, says why on its card and keeps what was typed and the file", async () => {
    api.attach = async () => {
      throw Object.assign(new Error("Request failed"), { status: 413, data: { error: "That file is too big to add; the limit is 25 MB." } });
    };
    let kept = null;
    const { emitted, text } = await rendered({ record: null }, async (dialog) => {
      dialog.draft.f1 = "Ann";
      dialog.chosen.f2 = { name: "huge.png" };
      await dialog.save();
      kept = [dialog.draft.f1, dialog.chosen.f2?.name, dialog.made];
    });
    expect(api.calls).toEqual([["createRecord", "contacts", { f1: "Ann" }], ["attachFile", "contacts", "9", "f2", "function"], ["obsoleteRecord", "contacts", "9"]]);
    expect(fileFields.photo.problem).toBe("That file is too big to add; the limit is 25 MB.");
    expect(text).toContain("Nothing was saved: the file marked above didn't go up.");
    expect(kept).toEqual(["Ann", "huge.png", null]);
    expect(emitted).toEqual([["changed"]]);
  });

  it("cancelled, takes the new record away again and says so on its card", async () => {
    api.attach = async () => {
      throw Object.assign(new Error("Cancelled."), { cancelled: true });
    };
    await rendered({ record: null }, async (dialog) => {
      dialog.draft.f1 = "Ann";
      dialog.chosen.f2 = { name: "ann.png" };
      await dialog.save();
    });
    expect(api.calls.at(-1)).toEqual(["obsoleteRecord", "contacts", "9"]);
    expect(fileFields.photo.problem).toBe("Cancelled.");
  });

  it("refused, keeps a record it can't take away, which Save then saves onto", async () => {
    api.attach = async () => {
      throw new Error("That file didn't upload.");
    };
    api.obsolete = () => Promise.reject(new Error("No."));
    let made = null;
    const { text } = await rendered({ record: null }, async (dialog) => {
      dialog.draft.f1 = "Ann";
      dialog.chosen.f2 = { name: "ann.png" };
      await dialog.save();
      made = dialog.made?.id;
    });
    expect(text).toContain("The record is saved; the file marked above didn't go on.");
    expect(made).toBe("9");
  });
});

// A screen reader says which dialog opened: the record dialog is named by its title.
describe("the record dialog's name", () => {
  /** The words of the element the dialog's aria-labelledby names, or null when it names none. */
  function nameOf(html) {
    const id = /<div class="v-dialog"[^>]*\saria-labelledby="([^"]+)"/u.exec(html)?.[1];
    if (!id) return null;
    return new RegExp(`<(\\w+)[^>]*\\sid="${id}"[^>]*>([^<]*)</\\1>`, "u").exec(html)?.[2]?.trim() ?? null;
  }

  it("is its title, New in the table for a new record and Edit the table for one that's there", async () => {
    const adding = await rendered({});
    const editing = await rendered({ record: { id: "5", f1: "Ann" } }, settle);
    expect([nameOf(adding.html), nameOf(editing.html)]).toEqual(["New in Contacts", "Edit Contacts"]);
  });
});
