import { readFileSync } from "node:fs";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";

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
    { key: "picture", label: "Picture", type: "image", options: {} },
    { key: "framed", label: "Framed", type: "yesno", options: {} }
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

/** The form `node`'s HTML, rendered with the app's Vuetify on the screen `screen` (its runtime). */
async function renderForm(node, screen = runtime) {
  return (await rendered(AppForm, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: screen } })).html;
}
/** The form editing the poster, with `fields`. */
const render = (fields = ["title", "picture"]) => renderForm({ type: "form", record: "=data.poster", fields });
/** AppForm.vue's source, whose styles the client tests can't draw. */
const FORM_SOURCE = readFileSync(new URL("../../src/components/apps/AppForm.vue", import.meta.url), "utf8");

describe("a live app's form with a picture field", () => {
  it("uploads a chosen file, and takes one away, by the field's name", async () => {
    calls.api = [];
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
    const labels = (html) => [...new Set([...html.matchAll(/<label class="v-label v-field-label[^"]*"[^>]*>([\s\S]*?)<\/label>/gu)].map(([, label]) => label.replace(/<!--.*?-->/gu, "")))];
    const named = await render([{ field: "title", label: "Poster name" }]);
    expect(labels(named)).toEqual(["Poster name"]);
    expect(labels(await render(["title"]))).toEqual(["Title"]);
  });
});

// A file chosen for a new record goes on once the record is made, but its buttons' formulas see it at once, by its name, so
// a button can wait for one (Study's Add my picture: `=!form.valid || form.picture == ""`); none chosen, it is empty.
describe("a form adding a record with a file to choose", () => {
  it("lets its buttons' formulas see the chosen file by its name, and empty before one is chosen or once it's put aside", async () => {
    const node = { type: "form", table: "graphics", fields: ["title", "picture"], buttons: [{ type: "button", label: "Add" }] };
    const { setup } = await rendered(AppForm, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: { ...runtime, filesOnNew: true } } });
    const picture = () => setup.buttonScope.values.form.picture;
    expect(picture()).toBe("");
    calls.fileFields.picture["onUpdate:chosen"]({ name: "sprout.png" });
    expect(picture()).toBe("sprout.png");
    calls.fileFields.picture["onUpdate:chosen"](null);
    expect(picture()).toBe("");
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
    await renderForm({ type: "form", table: "graphics", fields: ["title", "picture"], buttons: [{ type: "button", label: "Add" }] }, adding);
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
    await renderForm({ type: "form", table: "graphics", fields: ["title", "picture"], buttons: [{ type: "button", label: "Add" }] }, form);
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
  it("keeps the next field's label clear of its hint", () => {
    expect(/\.app-form :deep\(\.v-input \+ \.v-input\) \{([^}]*)\}/u.exec(FORM_SOURCE)?.[1].trim()).toBe("margin-top: 8px;");
  });

  it("shows a yes/no field's hint under its checkbox", async () => {
    const html = await render([{ field: "framed", label: "Open once bought", hint: "Like fruit" }]);
    expect(/<div class="v-messages__message"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("Like fruit");
  });

  // A hint fills its field's message line to the bottom, where the next outlined field's floating label rides: 8px more
  // under each hinted field keeps the two apart (it ended 1px above the next label).
  it("puts 8px under each hinted field", async () => {
    const html = await render([{ field: "title", label: "Title", hint: "Like \"Poster\"" }, { field: "framed", label: "Framed", hint: "Like fruit" }, "title"]);
    expect([...html.matchAll(/<div class="v-input [^"]*"/gu)].map((match) => match[0].includes("app-form__hinted"))).toEqual([true, true, false]);
    expect(/\.app-form :deep\(\.app-form__hinted\) \{([^}]*)\}/u.exec(FORM_SOURCE)?.[1].trim()).toBe("padding-bottom: 8px;");
  });

  // A checkbox's box starts on the form's keyline; Vuetify insets its message line 16px, as a text field's sits inside
  // its outline. A checkbox has no outline, so its hint starts under its box.
  it("starts a checkbox's hint under its box", () => {
    expect(/\.app-form :deep\(\.v-checkbox \.v-input__details\) \{([^}]*)\}/u.exec(FORM_SOURCE)?.[1].trim()).toBe("padding-inline: 0;");
  });

  // Vuetify sets a message at 12px/12px inside a box that hides what overflows it: a hint that wrapped to a second line
  // (a phone's dialog, seen in Plant Care's Last watered) lost its last line's foot. Helper text wraps at Material 3's
  // body-small 12/16 and its box grows with it.
  it("wraps a long hint on a second line, whole: 16px lines in a box that grows, never cuts it off", async () => {
    expect(/\.app-form :deep\(\.v-messages__message\) \{([^}]*)\}/u.exec(FORM_SOURCE)?.[1].replace(/\s+/gu, " ").trim()).toBe("line-height: 16px;");
    expect(/\.app-form :deep\(\.v-input__details\) \{([^}]*)\}/u.exec(FORM_SOURCE)?.[1].replace(/\s+/gu, " ").trim()).toBe("overflow: visible;");
    const html = await render([{ field: "title", label: "Last watered", hint: "Type a day if you watered it before this app; Undo watering takes back a watering tapped by mistake" }]);
    expect(/<div class="v-messages__message"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("Type a day if you watered it before this app; Undo watering takes back a watering tapped by mistake");
  });

  it("has neither without them", async () => {
    const html = await render(["title"]);
    expect(html).not.toContain("v-text-field__suffix");
    expect(html).not.toContain("v-messages__message");
  });
});

// Material 3's switch, off (WCAG 1.4.11): its track was #E2E2E2 on #F9F9F9, 1.23:1, and worse in dark. Off, its track
// has a 2dp outline-coloured border and its handle is the outline's colour; the outline holds 3:1 against the dialog's
// surfaces and the track, light and dark, for every colour an app can pick.
describe("an app's switch, off", () => {
  it("has an outline border on its track and an outline handle", () => {
    const source = readFileSync(new URL("../../src/components/apps/AppTheme.vue", import.meta.url), "utf8");
    const rule = (selector) => new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} \\{([^}]*)\\}`, "u").exec(source)?.[1].replace(/\s+/gu, " ").trim();
    const off = ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-selection-control:not(.v-selection-control--dirty)';
    expect(rule(`${off} .v-switch__track`)).toBe("background-color: rgb(var(--v-theme-surface-container-highest)); box-shadow: inset 0 0 0 2px rgb(var(--v-theme-outline));");
    expect(rule(`${off} .v-switch__thumb`)).toBe("background-color: rgb(var(--v-theme-outline));");
  });

  it("holds 3:1 against what it sits on, light and dark, for every app colour", async () => {
    const { APP_SWATCHES } = await import("../../src/theme/palettes.js");
    const { DEFAULT_THEME, __testables } = await import("../../packages/apps/src/shared/theme/index.js");
    const { default: AppTheme } = await import("../../src/components/apps/AppTheme.vue");
    for (const color of APP_SWATCHES) {
      for (const dark of [false, true]) {
        const options = createMaterialVuetifyOptions(theme);
        const vuetify = createVuetify({ ...options, theme: { ...options.theme, defaultTheme: dark ? "dark" : "light" }, ssr: true });
        const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color } }) });
        app.use(vuetify);
        await renderToString(app);
        const colors = vuetify.theme.themes.value[`app-${dark ? "dark" : "light"}-${color.slice(1).toLowerCase()}-soft`].colors;
        for (const under of ["surface", "surface-container-high", "surface-container-highest"]) {
          expect([color, dark, under, __testables.contrast(colors.outline, colors[under]) >= 3]).toEqual([color, dark, under, true]);
        }
      }
    }
  });
});

// A create form's remembered field (D-198): it starts at the value the last record was added with, kept on this device
// for the app's table, so a channel picked once stays picked across reloads; an edit form shows the record's own.
describe("a form's remembered field", () => {
  const posts = {
    id: "t2",
    key: "posts",
    label: "Posts",
    fields: [
      { key: "title", label: "Title", type: "text", options: {} },
      { key: "channel", label: "Channel", type: "link", options: { target: "t3" } }
    ]
  };
  async function renderPosts(node, storage, choices = []) {
    const runs = [];
    const adding = { ...runtime, slug: "publishing", queryTable: () => posts, tableNamed: () => posts, linkChoices: async () => choices, run: async (steps, options) => { runs.push(options.formValues); return { created: [{ table: "posts", id: "9" }] }; } };
    vi.stubGlobal("window", { localStorage: storage });
    return { html: await renderForm(node, adding), runs };
  }
  const kept = () => {
    const items = { "mercbot.app.publishing.posts.channel": JSON.stringify({ value: "7", title: "Lantern on X" }) };
    return { items, getItem: vi.fn((key) => items[key] ?? null), setItem: vi.fn((key, value) => { items[key] = value; }) };
  };

  it("starts a new record at the value the last one was added with, and keeps the value it's added with", async () => {
    const storage = kept();
    const { html, runs } = await renderPosts({ type: "form", table: "posts", fields: ["title", { field: "channel", remember: true }], buttons: [{ type: "button", label: "Add" }] }, storage);
    expect(html).toContain("Lantern on X");
    storage.items["mercbot.app.publishing.posts.channel"] = "";
    await calls.form.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ title: null, channel: "7" }]);
    expect(storage.setItem).toHaveBeenCalledWith("mercbot.app.publishing.posts.channel", JSON.stringify({ value: "7", title: "Lantern on X" }));
  });

  // The only choice is a default the software knows (D-241): a to-do's List in a home with one list, a post's channel
  // with one channel. With several to pick from, it waits for the person.
  it("starts a remembered link field at the only record it can link to, when nothing was remembered", async () => {
    const storage = { items: {}, getItem: vi.fn(() => null), setItem: vi.fn() };
    const { runs } = await renderPosts({ type: "form", table: "posts", fields: ["title", { field: "channel", remember: true }], buttons: [{ type: "button", label: "Add" }] }, storage, [{ value: "7", title: "Lantern on X" }]);
    await nextTurn();
    await calls.form.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ title: null, channel: "7" }]);
  });

  it("leaves a remembered link field empty when there are several records to pick from", async () => {
    const storage = { items: {}, getItem: vi.fn(() => null), setItem: vi.fn() };
    const { runs } = await renderPosts({ type: "form", table: "posts", fields: ["title", { field: "channel", remember: true }], buttons: [{ type: "button", label: "Add" }] }, storage, [{ value: "7", title: "Lantern on X" }, { value: "8", title: "Lantern on Instagram" }]);
    await nextTurn();
    await calls.form.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ title: null, channel: null }]);
  });

  it("leaves a field without remember, and an edit form, as they are", async () => {
    const storage = kept();
    await renderPosts({ type: "form", table: "posts", fields: ["title", "channel"], buttons: [{ type: "button", label: "Add" }] }, storage);
    await renderPosts({ type: "form", record: "=data.poster", fields: [{ field: "channel", remember: true }] }, storage);
    expect(storage.getItem).not.toHaveBeenCalled();
  });
});

// A form adding a record whose button gives a field a preset (a meal's day, "=today()"): the field starts at it, so the
// person sees the day the meal will have and can change it; a field without one starts empty.
describe("a form adding a record with a preset field", () => {
  it("starts the field at its preset and adds the record with it", async () => {
    const meals = {
      id: "t4",
      key: "meals",
      label: "Meals",
      fields: [
        { key: "dish", label: "Dish", type: "text", options: {} },
        { key: "day", label: "Day", type: "date", options: {} },
        { key: "meal", label: "Meal", type: "choice", options: { choices: ["Lunch", "Dinner"] } }
      ]
    };
    const runs = [];
    const adding = {
      ...runtime,
      queryTable: () => meals,
      tableNamed: () => meals,
      evaluate: (setting) => (setting === "=today()" ? "2026-12-03" : setting),
      run: async (steps, options) => {
        runs.push(options.formValues);
        return { created: [{ table: "meals", id: "9" }] };
      }
    };
    const preset = { day: "=today()", meal: "Dinner" };
    const node = { type: "form", table: "meals", fields: ["dish", "day", "meal"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "meals", values: "=form.values", preset } }] }] };
    const html = await renderForm(node, adding);
    expect(html).toContain('value="2026-12-03"');
    await calls.form.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ dish: null, day: "2026-12-03", meal: "Dinner" }]);
  });
});

// A form adding a record into a table whose fields have defaults (D-334): each field starts at its default (a value, or a
// formula worked out as the screen's are), a preset goes over it, and a field from before defaults (no `default` in its
// options) starts empty.
describe("a form adding a record with fields that have defaults", () => {
  it("starts each field at its default, a preset over it, and one without a default empty", async () => {
    const jobs = {
      id: "t5",
      key: "jobs",
      label: "Jobs",
      fields: [
        { key: "title", label: "Title", type: "text", options: {} },
        { key: "opened", label: "Opened", type: "date", options: { default: "=today()" } },
        { key: "status", label: "Status", type: "choice", options: { choices: ["New", "Done"], default: "New" } },
        { key: "hours", label: "Hours", type: "number", options: { default: 2 } }
      ]
    };
    const runs = [];
    const adding = {
      ...runtime,
      queryTable: () => jobs,
      tableNamed: () => jobs,
      evaluate: (setting) => (setting === "=today()" ? "2026-12-22" : setting),
      run: async (steps, options) => {
        runs.push(options.formValues);
        return { created: [{ table: "jobs", id: "9" }] };
      }
    };
    const node = { type: "form", table: "jobs", fields: ["title", "opened", "status", "hours"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "jobs", values: "=form.values", preset: { hours: 3 } } }] }] };
    await renderForm(node, adding);
    await calls.form.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ title: null, opened: "2026-12-22", status: "New", hours: 3 }]);
  });
});
