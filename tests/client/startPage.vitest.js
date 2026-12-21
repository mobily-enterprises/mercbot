import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { rendered } from "./ssrRendered.js";

// Mercbot's main address (src/pages/index.vue, D-36): someone in no home yet makes their first one there (D-295), and
// the installed app's Files quick action (D-133) reaches the home's Files page. The homes route and the router are
// stand-ins.
const stand = vi.hoisted(() => ({ query: {}, homes: [], replaced: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: stand.query }), useRouter: () => ({ replace: (to) => stand.replaced.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { params } = {}) => (params?.workspaceSlug ? `/w/${params.workspaceSlug}${path === "/" ? "" : path}` : path) })
}));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({ ...(await original()), useHomes: () => ({ load: async () => stand.homes }) }));
const { default: StartPage } = await import("../../src/pages/index.vue");

describe("the start page for someone in no home", () => {
  // Nobody gets a home made for them (D-295, config/public.js): someone with none makes their first one here.
  it("asks them to make their first home, its address first", async () => {
    stand.homes = [];
    // The homes route answers none: the page's own read of them decides.
    const { text } = await rendered(StartPage, {}, (setup) => setup.open());
    expect(text).toBe(
      "Make your home Your home is where you and your bots work. First, choose its web address. Web address Web address " +
        "Use lowercase letters, numbers and hyphens. This web address can't be changed later. Home name Home name You can " +
        "rename it any time in Settings. Your name Your name What your bots call you. You can change it any time in Your account. " +
        "Create home"
    );
  });

  it("goes into the home they made, carrying the address on", async () => {
    Object.assign(stand, { query: { template: "pantry" }, replaced: [] });
    try {
      const app = createSSRApp({ render: () => h(StartPage) });
      app.mixin({ serverPrefetch() { if (this.$.type === StartPage) this.$.setupState.enter({ slug: "smiths" }); } });
      await renderToString(app);
      expect(stand.replaced).toEqual([{ path: "/w/smiths", query: { template: "pantry" } }]);
    } finally {
      Object.assign(stand, { query: {}, homes: [], replaced: [] });
    }
  });
});

describe("the start page while the homes load", () => {
  it("shows the shell's loading look, the background and the sidebar's column, and tells a screen reader it's loading", async () => {
    const app = createSSRApp({ render: () => h(StartPage) });
    const html = (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
    expect(html).toBe('<div class="mb-shell-loading" role="status" aria-busy="true"><div class="mb-shell-loading__sidebar"></div><span class="d-sr-only">Loading your homes…</span></div>');
  });
});

describe("the installed app's Files quick action", () => {
  /** The start page once it has opened the home its read of the homes gave, from the address `stand.query` holds. */
  async function opened() {
    const app = createSSRApp({ render: () => h(StartPage) });
    app.mixin({ serverPrefetch() { return this.$.type === StartPage ? this.$.setupState.open() : undefined; } });
    await renderToString(app);
  }

  // Home files is the home's files (the Home files page), not where the home keeps them (Settings → File storage) (UX pass).
  it("goes to the last home's Files page, carrying the rest of the address on", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../src/public/manifest.webmanifest", import.meta.url), "utf8"));
    const files = manifest.shortcuts.find((shortcut) => shortcut.name === "Home files");
    const url = new URL(files.url, "http://mercbot.test");
    Object.assign(stand, { query: { ...Object.fromEntries(url.searchParams), template: "pantry" }, homes: [{ slug: "rossi" }], replaced: [] });
    try {
      await opened();
      expect([url.pathname, stand.replaced]).toEqual(["/", [{ path: "/w/rossi/files", query: { template: "pantry" } }]]);
    } finally {
      Object.assign(stand, { query: {}, homes: [], replaced: [] });
    }
  });

  it("goes on into the home for every other address, with all of it", async () => {
    Object.assign(stand, { query: { go: "new-chat" }, homes: [{ slug: "rossi" }], replaced: [] });
    try {
      await opened();
      expect(stand.replaced).toEqual([{ path: "/w/rossi", query: { go: "new-chat" } }]);
    } finally {
      Object.assign(stand, { query: {}, homes: [], replaced: [] });
    }
  });
});

describe("the installed app's quick actions", () => {
  // Each is named as what it opens: New room opens New room (D15), not a "chat" (UX pass, H-1).
  it("are New room, Recurring tasks and Home files", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../src/public/manifest.webmanifest", import.meta.url), "utf8"));
    expect(manifest.shortcuts.map((shortcut) => [shortcut.name, shortcut.url])).toEqual([
      ["New room", "/?go=new-chat"],
      ["Recurring tasks", "/?settings=recurring-tasks"],
      ["Home files", "/?go=files"]
    ]);
  });
});
