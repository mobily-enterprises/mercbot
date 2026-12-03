import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A form's fields (D-35) are drawn with the record as the form holds it, its calculated fields worked out (D-78) for the
// formulas that ask for it: a field whose `required` or `showIf` is a formula. Each field asked whether it's required
// worked the whole record out again first, formula or not, twice a field for each draw (its label and the form's
// validity): every keystroke worked out a 12-field form 25 times. The shared formulas are counted as the form calls them.
const counts = vi.hoisted(() => ({ worked: 0 }));
vi.mock("@local/apps/shared", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    calculate: (...args) => {
      counts.worked += 1;
      return actual.calculate(...args);
    }
  };
});
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");
const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const FIELDS = 12;
const people = { id: "t1", key: "people", label: "People", fields: Array.from({ length: FIELDS }, (_, index) => ({ key: `f${index}`, label: `Field ${index}`, type: "text", options: {} })) };
const runtime = createScreenRuntime({
  slug: "crm", version: "live", tables: [people], screen: { data: {}, content: [] }, screenKey: "add", params: {}, onEffects: () => {}, onError: () => {},
  api: { query: async () => ({ records: [] }) }
});

async function draw(form) {
  const app = createSSRApp({ render: () => h(AppForm, { node: form, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1000, clientHeight: 800 } }));
  return renderToString(app);
}

describe("a form's fields drawn", () => {
  it("work the record out at most once a draw, whatever the number of fields", async () => {
    counts.worked = 0;
    const html = await draw({ type: "form", table: "people", fields: people.fields.map((field) => field.key), buttons: [{ type: "button", label: "Add", do: [] }] });
    expect(html).toContain("Field 11");
    expect(counts.worked).toBe(1);
  });

  it("still ask a field's formula whether it's required, with the record as the form holds it, worked out once", async () => {
    counts.worked = 0;
    const html = await draw({ type: "form", table: "people", fields: [{ field: "f0" }, { field: "f1", required: "=form.f0 == ''" }], buttons: [] });
    expect(html).toContain("Field 1 *");
    expect(counts.worked).toBe(1);
  });
});
