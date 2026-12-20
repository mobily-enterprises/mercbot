import { computed, createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { elements, textOf } from "./ssrRendered.js";

// The sidebar's Apps entry (D-35) in the compact rail, and as a list: a link to BotApp Center, then a button for each of
// the person's pinned apps, named for it, which opens it (usePinnedApps: a press held on one is the pointer's, let go
// when the pointer is cancelled). The pinned apps are a stand-in noting what was asked of them; each button drawn is
// noted with what pressing it does, as there's no DOM here.
const pins = vi.hoisted(() => ({ asked: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ path: "/w/you" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/you${path}` }) }));
vi.mock("../../src/components/apps/AppTile.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref: pinnedRef } = await import("vue");
  const SHOP = { id: "1", slug: "shop", name: "Shop", icon: "cart", color: "#1E5BD8", picture: null, selected: false };
  const DIARY = { id: "2", slug: "diary", name: "Diary", icon: "book", color: "#0B8043", picture: null, selected: true };
  return {
    usePinnedApps: () => ({
      pinned: pinnedRef([SHOP, DIARY]),
      open: (app) => pins.asked.push(["open", app.slug]),
      press: (app, event) => pins.asked.push(["press", app.slug, event.pointerId]),
      letGo: (app) => pins.asked.push(["letGo", app.slug])
    })
  };
});
const buttons = vi.hoisted(() => []);
vi.mock("vuetify/components/VBtn", async (importOriginal) => {
  const vuetify = await importOriginal();
  const { defineComponent, h: draw } = await import("vue");
  const VBtn = defineComponent({
    name: "VBtn",
    inheritAttrs: false,
    setup: (_props, { slots, attrs }) => {
      buttons.push(attrs);
      return () => draw(vuetify.VBtn, attrs, slots);
    }
  });
  return { ...vuetify, VBtn };
});
const { default: MercbotAppsEntry } = await import("../../src/components/apps/MercbotAppsEntry.vue");
const { default: MercbotFilesEntry } = await import("../../src/components/files/MercbotFilesEntry.vue");

/** The entry drawn with `props`: each link or button's name, words and address, in order. */
async function entry(props, component = MercbotAppsEntry) {
  buttons.length = 0;
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  // vue-router's link, as Vuetify's buttons use it: its address.
  app.component("RouterLink", { useLink: ({ to }) => ({ route: computed(() => ({ href: to.value })), isActive: ref(false), isExactActive: ref(false), navigate: () => {} }), render: () => null });
  const html = await renderToString(app);
  const drawn = [...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/gu)].map(([, , opening, inside]) => {
    const [found] = elements(`<x${opening}>`, /^<x/u);
    return { name: found["aria-label"], words: textOf(inside), href: found.href, icon: /class="[^"]*\bv-icon\b/u.test(inside) };
  });
  return drawn;
}

describe("the Apps entry in the rail", () => {
  it("links to BotApp Center by an icon named for it, then each pinned app by its picture, named for it", async () => {
    expect((await entry({ rail: true })).map(({ icon: _icon, ...button }) => button)).toEqual([
      { name: "BotApp Center", words: "", href: "/w/you/apps" },
      { name: "Shop", words: "", href: undefined },
      { name: "Diary", words: "", href: undefined }
    ]);
  });

  // The owner's report (20 Dec 2026): in the rail BotApp Center and Home files were empty circles, their icons lost to
  // the buttons' own empty words.
  it("draws BotApp Center's icon, and Home files' too", async () => {
    expect((await entry({ rail: true }))[0]).toMatchObject({ name: "BotApp Center", icon: true });
    expect((await entry({ rail: true }, MercbotFilesEntry))[0]).toMatchObject({ name: "Home files", icon: true });
  });
});

describe("the Apps entry as a list", () => {
  it("links to BotApp Center in words, then each pinned app by its name", async () => {
    expect((await entry({})).map(({ icon: _icon, ...button }) => button)).toEqual([
      { name: "BotApp Center", words: "BotApp Center", href: "/w/you/apps" },
      { name: "Shop", words: "Shop", href: undefined },
      { name: "Diary", words: "Diary", href: undefined }
    ]);
  });
});

describe("a pinned app's button in the Apps entry", () => {
  /** The pinned apps' buttons as the rail draws them, Shop's first. */
  async function shopButton() {
    await entry({ rail: true });
    pins.asked.length = 0;
    return buttons.find((button) => button["aria-label"] === "Shop");
  }

  it("is pressed as the pointer goes down on it", async () => {
    (await shopButton()).onPointerdown({ pointerId: 7 });
    expect(pins.asked).toEqual([["press", "shop", 7]]);
  });

  it("is let go when the pointer is cancelled", async () => {
    (await shopButton()).onPointercancel({ pointerId: 7 });
    expect(pins.asked).toEqual([["letGo", "shop"]]);
  });

  it("opens its app when clicked", async () => {
    (await shopButton()).onClick({});
    expect(pins.asked).toEqual([["open", "shop"]]);
  });
});
