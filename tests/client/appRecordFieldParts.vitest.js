import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";

// The parts that read one field of a query's record ("=data.<query>.<field>"): a text, a field and a focus part show it
// as the field's type does (money as money, never its stored cents), and a text or a field part holds a skeleton in its
// place while the record is read. The screen's runtime is a stand-in holding one record under `data.one`.
const FIELDS = [{ key: "price", label: "Price", type: "money" }, { key: "name", label: "Name", type: "text" }];
const RECORD = { price: 1250, name: "Fern" };

function runtimeFor({ loading = [] } = {}) {
  return {
    data: { one: RECORD },
    loading: new Set(loading),
    showsPictures: true,
    queryTable: (name) => (name === "one" ? { key: "items", fields: FIELDS } : null),
    evaluate: (setting) => {
      const read = /^=data\.one\.(\w+)$/u.exec(String(setting))?.[1];
      return read ? RECORD[read] : setting;
    }
  };
}
async function draw(node, runtime = runtimeFor()) {
  return (await rendered(AppNode, { node, path: "content/0" }, undefined, { clientWidth: 390, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } })).html;
}
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

describe("a text part reading a record's field", () => {
  it("shows it as the field's type does: money as money", async () => {
    expect(words(await draw({ type: "text", value: "=data.one.price" }))).toBe("12.50");
  });

  it("holds a heading's skeleton while the record is read", async () => {
    const html = await draw({ type: "text", value: "=data.one.price" }, runtimeFor({ loading: ["one"] }));
    expect(html).toContain("v-skeleton-loader");
    expect(words(html)).not.toContain("12.50");
  });
});

describe("a field part reading a record's field", () => {
  it("shows it as the field's type does: money as money", async () => {
    expect(words(await draw({ type: "field", label: "Price", value: "=data.one.price" }))).toBe("Price 12.50");
  });

  it("holds a skeleton in the value's place while the record is read", async () => {
    const html = await draw({ type: "field", label: "Price", value: "=data.one.price" }, runtimeFor({ loading: ["one"] }));
    expect(html).toContain("app-field--loading");
    expect(html).not.toContain("app-field__value");
  });
});

describe("a focus part reading a record's field", () => {
  it("shows it as the field's type does: money as money", async () => {
    expect(words(await draw({ type: "focus", value: "=data.one.price", label: "Owed" }))).toBe("12.50 Owed");
  });

  it("shows anything else as it evaluates", async () => {
    expect(words(await draw({ type: "focus", value: "=data.one.name", label: "Plant" }))).toBe("Fern Plant");
    expect(words(await draw({ type: "focus", value: "1250", label: "Raw" }))).toBe("1250 Raw");
  });
});
