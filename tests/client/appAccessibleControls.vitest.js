import { readFileSync } from "node:fs";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { parse } from "@vue/compiler-sfc";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// What a keyboard and a screen reader meet in an app (docs/ui-style.md, section 10): an app's dialog is named by its
// title; a board's card opens with Space as with Enter, as a button does; and Point and ask, a button that stays on,
// says whether it is on. On the server Vuetify's overlays render nothing: a dialog here renders its content in place,
// with what it was given, as it does once open in a browser.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
// A card, a button and a menu as plain elements, so a card can be made without a page (below).
const cards = vi.hoisted(() => []);
vi.mock("vuetify/components/VCard", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VCard: defineComponent({
      name: "VCard",
      setup: (_props, { slots, attrs }) => {
        if (attrs["data-testid"] === "app-card") cards.push(attrs);
        return () => render("div", { class: "v-card" }, slots.default?.());
      }
    })
  };
});
vi.mock("vuetify/components/VBtn", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VBtn: defineComponent({ name: "VBtn", setup: (_props, { slots }) => () => render("button", { type: "button" }, slots.default?.()) }) };
});
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => render("div", { class: "v-menu" }, slots.activator?.({ props: {} })) }) };
});
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
const { default: AppDialog } = await import("../../src/components/apps/AppDialog.vue");
const { default: AppBoardCard } = await import("../../src/components/apps/AppBoardCard.vue");

const tasks = { key: "tasks", fields: ["what", "when", "who"].map((key) => ({ key, type: "text", options: {} })) };
const runtime = { dialogs: { "dialog:add": true }, evaluate: (setting) => setting, referenced: () => null, queryTable: () => null, tableNamed: () => tasks };

async function dialogAt(width, content) {
  const app = createSSRApp({ render: () => h(AppDialog, { node: { type: "dialog", key: "add", title: "Add a task", content }, path: "dialogs/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  return renderToString(app);
}
/** The words of the element the dialog's aria-labelledby names, or null when it names none. */
function nameOf(html) {
  const id = /<div class="v-dialog[^"]*"[^>]*\saria-labelledby="([^"]+)"/u.exec(html)?.[1];
  if (!id) return null;
  return new RegExp(`<(\\w+)[^>]*\\sid="${id}"[^>]*>([^<]*)</\\1>`, "u").exec(html)?.[2]?.trim() ?? null;
}

describe("an app's dialog", () => {
  it("is named by its title", async () => {
    expect(nameOf(await dialogAt(1280, []))).toBe("Add a task");
  });

  it("is named by its title in its top bar when it fills a phone's screen", async () => {
    const html = await dialogAt(390, [{ type: "form", table: "tasks", fields: ["what", "when", "who"] }]);
    expect(html).toContain("app-dialog__bar");
    expect(nameOf(html)).toBe("Add a task");
  });
});

// The card as the board makes it, with the handlers its template gives it: there's no DOM here, so the card's v-card
// keeps what it was given, and a key pressed is its keydown handlers called with that key, on the card itself or on
// something inside it.
async function cardWith(props) {
  const opened = [];
  cards.length = 0;
  await renderToString(createSSRApp({ render: () => h(AppBoardCard, { title: "Paint", ...props, onOpen: () => opened.push("open") }) }));
  const card = cards[0];
  /** A key pressed on the card itself (or, `on`, on something inside it); whether the page's own default was stopped. */
  const press = (key, on = card) => {
    const event = { key, target: on, currentTarget: card, preventDefault: vi.fn(), stopPropagation: () => {} };
    for (const handler of [card.onKeydown].flat().filter(Boolean)) handler(event);
    return event.preventDefault.mock.calls.length > 0;
  };
  return { opened, press };
}

describe("a board's card that opens", () => {
  it("opens with Enter", async () => {
    const card = await cardWith({ clickable: true });
    card.press("Enter");
    expect(card.opened).toEqual(["open"]);
  });

  it("opens with Space, as a button does, and the page doesn't scroll", async () => {
    const card = await cardWith({ clickable: true });
    expect(card.press(" ")).toBe(true);
    expect(card.opened).toEqual(["open"]);
  });

  it("leaves Space and Enter on its Move button to the button", async () => {
    const card = await cardWith({ clickable: true, movable: true });
    const inside = { tag: "button" };
    expect([card.press(" ", inside), card.press("Enter", inside), card.opened]).toEqual([false, false, []]);
  });

  it("takes no key when it doesn't open", async () => {
    const card = await cardWith({ clickable: false });
    expect([card.press(" "), card.press("Enter"), card.opened]).toEqual([false, false, []]);
  });
});

describe("Point and ask in the app's bar", () => {
  it("says whether it is on", () => {
    const source = readFileSync(new URL("../../src/components/apps/AppFrame.vue", import.meta.url), "utf8");
    const found = [];
    const walk = (node) => {
      if (node.type === 1 && node.props.some((prop) => prop.type === 6 && prop.name === "aria-label" && prop.value?.content === "Point and ask")) found.push(node);
      for (const child of node.children || []) walk(child);
    };
    walk(parse(source).descriptor.template.ast);
    expect(found).toHaveLength(1);
    const pressed = found[0].props.find((prop) => prop.type === 7 && prop.name === "bind" && prop.arg?.content === "aria-pressed");
    expect(pressed?.exp?.content).toBe("pointing");
  });
});
