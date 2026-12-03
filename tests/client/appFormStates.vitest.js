import { createSSRApp, defineComponent, h, provide } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// An app's form (D-35) in the states a person meets: a record the screen couldn't read says it couldn't load (or isn't
// theirs to see), with Try again, never that it doesn't exist; a required link field is marked and says so when empty,
// as every other field does; and a link field whose records couldn't be read says so under it rather than offering
// nothing. The screen's runtime is a stand-in; the link field is drawn as what the form gives it.
const seen = vi.hoisted(() => ({ links: {}, loads: [] }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", async () => {
  const { defineComponent: define } = await import("vue");
  return { default: define({ name: "SelectField", inheritAttrs: false, setup(_props, { attrs }) { seen.links = attrs; return () => null; } }) };
});
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
const tasks = { id: "t1", key: "tasks", label: "Tasks", fields: [{ key: "title", label: "Title", type: "text", options: {} }, { key: "owner", label: "Owner", type: "link", options: { target: "t2", required: true } }] };
const runtime = (data, attention = {}) => ({
  data,
  attention,
  loading: new Set(),
  people: [],
  forms: new Map(),
  referenced: () => "task",
  queryTable: () => tasks,
  tableNamed: () => tasks,
  evaluate: () => undefined,
  load: (name) => seen.loads.push(name),
  linkChoices: async () => {
    throw Object.assign(new Error("Request failed with status 503."), { status: 503 });
  }
});

async function render(screen, node = { type: "form", record: "=data.task", fields: ["title", "owner"] }) {
  const app = createSSRApp({ render: () => h(AppForm, { node, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, screen);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return renderToString(app);
}

afterEach(() => vi.useRealTimers());

describe("an app's form whose record couldn't be read", () => {
  it("says it couldn't load, with Try again, never that it doesn't exist", async () => {
    const html = await render(runtime({ task: null }, { task: "failed" }));
    expect(html).toContain("This record couldn&#39;t load.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("doesn&#39;t exist");
  });

  it("says a record of a private table isn't the person's to see", async () => {
    const html = await render(runtime({ task: null }, { task: "private" }));
    expect(html).toContain("This record isn&#39;t available to you: its table is private.");
    expect(html).not.toContain("doesn&#39;t exist");
  });

  it("still says a record that isn't there doesn't exist", async () => {
    const html = await render(runtime({ task: null }));
    expect(html).toContain("This record doesn&#39;t exist.");
  });
});

describe("an app's form with a required link field", () => {
  it("marks it required and says so while it's empty", async () => {
    await render(runtime({ task: { id: "4", title: "Bins", owner: null } }));
    expect([seen.links.label, seen.links.errorMessages ?? seen.links["error-messages"]]).toEqual(["Owner *", "Owner is required"]);
  });
});

describe("an app's form whose link choices couldn't be read", () => {
  it("says so under the field rather than offering nothing", async () => {
    vi.useFakeTimers();
    const screen = runtime({ task: { id: "4", title: "Bins", owner: { id: "9", label: "Ann" } } });
    let form = null;
    const mounted = bareMount(defineComponent({
      setup() {
        provide(APP_SCREEN_KEY, screen);
        return () => {
          form = h(AppForm, { node: { type: "form", record: "=data.task", fields: ["owner"] }, path: "content/0" });
          return form;
        };
      }
    }));
    form.component.setupState.findLinks("owner", "an");
    await vi.advanceTimersByTimeAsync(300);
    expect(form.component.setupState.linkProblem("owner")).toBe("The records to pick from couldn't load. Type to search again.");
    mounted.unmount();
  });
});
