import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// A live app's form with a file or picture field (D-130): a file chosen goes onto the record at once, and Remove takes it
// away, each by the field's name, since an app's tables (the server's screenTables) come without field ids.
const calls = vi.hoisted(() => ({ api: [], fileFields: {}, uploading: null, form: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    attachFile: async (...args) => {
      calls.api.push(["attachFile", ...args]);
      await calls.uploading;
    },
    updateRecord: async (...args) => calls.api.push(["updateRecord", ...args]),
    obsoleteRecord: async (...args) => calls.api.push(["obsoleteRecord", ...args])
  },
  errorText: (error, fallback) => error?.message || fallback
}));
// The file field as the form gives it: what it's told, and what it hears back.
vi.mock("../../src/components/apps/RecordFileField.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "RecordFileField",
      inheritAttrs: false,
      props: { field: { type: Object, required: true } },
      setup(props, { attrs }) {
        calls.fileFields[props.field.key] = attrs;
        return () => null;
      }
    })
  };
});
// A form's button: what the form gives the buttons in it.
vi.mock("../../src/components/apps/AppNode.vue", async () => {
  const { defineComponent, inject } = await import("vue");
  const { APP_FORM_KEY } = await import("../../src/components/apps/screenKeys.js");
  return {
    default: defineComponent({
      name: "AppNode",
      setup() {
        calls.form = inject(APP_FORM_KEY, null);
        return () => null;
      }
    })
  };
});

const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

// An app's table as its screens get it: fields by name, no ids.
const graphics = {
  id: "t1",
  key: "graphics",
  label: "Graphics",
  fields: [
    { key: "title", label: "Title", type: "text", options: {} },
    { key: "picture", label: "Picture", type: "image", options: {} }
  ]
};
const runtime = {
  data: { poster: { id: "5", title: "Poster", picture: { path: "/files/db/tables/graphics/5/picture/p.png", name: "p.png", size: 9 } } },
  loading: new Set(),
  attachesFiles: true,
  people: [],
  referenced: () => "poster",
  queryTable: () => graphics,
  tableNamed: () => graphics,
  evaluate: () => undefined,
  reloadChanged: async () => {}
};

async function render(fields = ["title", "picture"]) {
  const app = createSSRApp({ render: () => h(AppForm, { node: { type: "form", record: "=data.poster", fields }, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return renderToString(app);
}

describe("a live app's form with a picture field", () => {
  it("uploads a chosen file, and takes one away, by the field's name", async () => {
    await render();
    const picture = calls.fileFields.picture;
    expect(picture).toBeTruthy();
    const file = { name: "new.png" };
    await picture["onUpdate:chosen"](file);
    await picture["onUpdate:current"](null);
    expect(calls.api).toEqual([
      ["attachFile", "graphics", "5", "picture", file, expect.any(Function), expect.any(AbortSignal)],
      ["updateRecord", "graphics", "5", { picture: null }]
    ]);
  });

  it("sends one upload at a time: a file chosen while one goes up isn't sent too", async () => {
    calls.api = [];
    let finish;
    calls.uploading = new Promise((resolve) => { finish = resolve; });
    await render();
    const picture = calls.fileFields.picture;
    const first = picture["onUpdate:chosen"]({ name: "one.png" });
    const second = picture["onUpdate:chosen"]({ name: "two.png" });
    finish();
    await Promise.all([first, second]);
    calls.uploading = null;
    expect(calls.api).toEqual([["attachFile", "graphics", "5", "picture", { name: "one.png" }, expect.any(Function), expect.any(AbortSignal)]]);
  });
});

// A form may name a field its own way (D-141), as an app does a shared table's general field ("Aisle" for its group).
describe("a form's own name for a field", () => {
  it("labels the field with the form's name, and the field's own name elsewhere", async () => {
    const named = await render([{ field: "title", label: "Poster name" }]);
    expect(named).toContain("Poster name");
    expect(named).not.toContain(">Title<");
    expect(await render(["title"])).toContain("Title");
  });
});

// A form adding a record makes it first and puts its file on after (D-130): meanwhile its buttons wait and its field
// still shows the file going up, so pressing again can't add a second record without its file.
describe("a form adding a record with a file", () => {
  it("keeps its buttons waiting, and the file in its field, until the file is up", async () => {
    let finish;
    const upload = new Promise((resolve) => { finish = resolve; });
    const runs = [];
    const adding = {
      ...runtime,
      filesOnNew: true,
      run: async (steps, options) => {
        runs.push([steps, options.formValues]);
        return { created: [{ table: "graphics", id: "9", files: ["picture"] }] };
      },
      attachNew: (made, field, file) => {
        calls.api.push(["attachNew", made.id, field, file.name]);
        return upload;
      }
    };
    calls.api = [];
    const app = createSSRApp({ render: () => h(AppForm, { node: { type: "form", table: "graphics", fields: ["title", "picture"], buttons: [{ type: "button", label: "Add" }] }, path: "content/0" }) });
    app.provide(APP_SCREEN_KEY, adding);
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    await renderToString(app);
    const form = calls.form;
    const picture = calls.fileFields.picture;
    picture["onUpdate:chosen"]({ name: "vet-nursing.pdf" });
    expect(form.busy.value).toBe(false);

    const adds = form.submit("content/0/buttons/0/do");
    await vi.waitFor(() => expect(calls.api).toEqual([["attachNew", "9", "picture", "vet-nursing.pdf"]]));
    expect(form.busy.value).toBe(true);
    // Pressed again while the file goes up: nothing more is added.
    await form.submit("content/0/buttons/0/do");
    expect(runs).toHaveLength(1);

    finish();
    await adds;
    expect(form.busy.value).toBe(false);
  });
});

// Nothing saved half-done (the person's choice, 28 Nov): a new record whose file fails or is cancelled is taken away
// again, the form keeping what was typed and the file, and Try again presses the same button; meanwhile the button
// pressed says it waits for the file.
describe("a form adding a record whose file doesn't go up", () => {
  async function adding(upload) {
    const runs = [];
    let reloads = 0;
    const form = {
      ...runtime,
      filesOnNew: true,
      run: async (steps, options) => {
        runs.push([steps, options.formValues]);
        return { created: [{ table: "graphics", id: String(8 + runs.length), files: ["picture"] }] };
      },
      attachNew: (made, field, file, onProgress, signal) => {
        calls.api.push(["attachNew", made.id, field, file.name]);
        return upload(signal);
      },
      reloadChanged: async () => {
        reloads += 1;
      }
    };
    calls.api = [];
    const app = createSSRApp({ render: () => h(AppForm, { node: { type: "form", table: "graphics", fields: ["title", "picture"], buttons: [{ type: "button", label: "Add" }] }, path: "content/0" }) });
    app.provide(APP_SCREEN_KEY, form);
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    await renderToString(app);
    calls.fileFields.picture["onUpdate:chosen"]({ name: "poster.png" });
    return { runs, reloads: () => reloads };
  }

  it("takes the record away again and keeps the values and the file, which Try again sends again", async () => {
    let fail = true;
    const { runs, reloads } = await adding(async () => {
      if (fail) throw new Error("That file is too big to add.");
    });
    await calls.form.submit("content/0/buttons/0/do");
    expect(calls.api).toEqual([["attachNew", "9", "picture", "poster.png"], ["obsoleteRecord", "graphics", "9"]]);
    expect(reloads(), "the list read once, without the record taken away").toBe(1);
    fail = false;
    calls.fileFields.picture.onRetry();
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1], "the same button, with what was typed").toEqual(runs[0]);
    await vi.waitFor(() => expect(calls.api.at(-1)).toEqual(["attachNew", "10", "picture", "poster.png"]));
  });

  it("while the file goes up, the button pressed waits for it, and Cancel takes the record away again", async () => {
    let started;
    const going = new Promise((resolve) => { started = resolve; });
    await adding((signal) => new Promise((_resolve, reject) => {
      started();
      signal.addEventListener("abort", () => reject(Object.assign(new Error("Cancelled."), { cancelled: true })));
    }));
    const adds = calls.form.submit("content/0/buttons/0/do");
    await going;
    expect(calls.form.waitingFor.value).toBe("content/0/buttons/0/do");
    calls.fileFields.picture.onCancel();
    await adds;
    expect(calls.form.waitingFor.value).toBe("");
    expect(calls.api.at(-1)).toEqual(["obsoleteRecord", "graphics", "9"]);
  });
});

// Material 3's text field (D-170 amended): helper text under the field, always shown until a problem takes its place, and
// a suffix after the value: the example and the unit, so the label only names the field.
describe("a form's field with a hint and a suffix", () => {
  it("shows its hint under it and its suffix after its value", async () => {
    const html = await render([{ field: "title", label: "Distance to the tills", hint: "From the door", suffix: "m" }]);
    expect(/<span class="v-text-field__suffix__text"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("m");
    expect(/<div class="v-messages__message"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("From the door");
  });

  // A hint fills the field's message line; the next outlined field's label rides on its top edge, so the fields stand 8px
  // apart, or the two touch (seen at 390 in Shopping's Where to buy it).
  it("keeps the next field's label clear of its hint", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../../src/components/apps/AppForm.vue", import.meta.url), "utf8");
    expect(/\.app-form :deep\(\.v-input \+ \.v-input\) \{([^}]*)\}/u.exec(source)?.[1].trim()).toBe("margin-top: 8px;");
  });

  it("has neither without them", async () => {
    const html = await render(["title"]);
    expect(html).not.toContain("v-text-field__suffix");
    expect(html).not.toContain("v-messages__message");
  });
});
