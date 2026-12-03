import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";

// Mercbot's main address (src/pages/index.vue, D-36): someone in no home yet is told how they get one, never left with a
// title alone, and the installed app's Files quick action (D-133) reaches the home's Files page. The homes route and the
// router are stand-ins.
const stand = vi.hoisted(() => ({ query: {}, homes: [], replaced: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: stand.query }), useRouter: () => ({ replace: (to) => stand.replaced.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { params } = {}) => (params?.workspaceSlug ? `/w/${params.workspaceSlug}${path === "/" ? "" : path}` : path) })
}));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ load: async () => stand.homes }) }));
const { default: StartPage } = await import("../../src/pages/index.vue");

describe("the start page for someone in no home", () => {
  // A person's own copy has no invitations (D-81, config/public.js): its first home is made as Mercbot opens, which the
  // key does (UX pass).
  it("says they're in no home yet and that opening Mercbot again makes their first one, in a copy without invitations", async () => {
    const app = createSSRApp({ render: () => h(StartPage) });
    app.mixin({ serverPrefetch() { if (this.$.type === StartPage) this.$.setupState.state = "none"; } });
    const html = (await renderToString(app)).replaceAll("&#39;", "'");
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim())
      .toBe("You're not in any home yet Mercbot makes your first home as it opens. Open it again with mercbot open on this computer.");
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
  // Files is the person's files (the Files page), not where the home keeps them (Settings → Files) (UX pass).
  it("goes to the last home's Files page, carrying the rest of the address on", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../src/public/manifest.webmanifest", import.meta.url), "utf8"));
    const files = manifest.shortcuts.find((shortcut) => shortcut.name === "Files");
    const url = new URL(files.url, "http://mercbot.test");
    Object.assign(stand, { query: { ...Object.fromEntries(url.searchParams), template: "pantry" }, homes: [{ slug: "rossi" }], replaced: [] });
    try {
      const app = createSSRApp({ render: () => h(StartPage) });
      app.mixin({ serverPrefetch() { return this.$.type === StartPage ? this.$.setupState.open() : undefined; } });
      await renderToString(app);
      expect([url.pathname, stand.replaced]).toEqual(["/", [{ path: "/w/rossi/files", query: { template: "pantry" } }]]);
    } finally {
      Object.assign(stand, { query: {}, homes: [], replaced: [] });
    }
  });

  it("goes on into the home for every other address, with all of it", async () => {
    Object.assign(stand, { query: { go: "new-chat" }, homes: [{ slug: "rossi" }], replaced: [] });
    try {
      const app = createSSRApp({ render: () => h(StartPage) });
      app.mixin({ serverPrefetch() { return this.$.type === StartPage ? this.$.setupState.open() : undefined; } });
      await renderToString(app);
      expect(stand.replaced).toEqual([{ path: "/w/rossi", query: { go: "new-chat" } }]);
    } finally {
      Object.assign(stand, { query: {}, homes: [], replaced: [] });
    }
  });
});

describe("the installed app's quick actions", () => {
  // Each is named as what it opens: New room opens New room (D15), not a "chat" (UX pass, H-1).
  it("are New room, Recurring tasks and Files", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../src/public/manifest.webmanifest", import.meta.url), "utf8"));
    expect(manifest.shortcuts.map((shortcut) => [shortcut.name, shortcut.url])).toEqual([
      ["New room", "/?go=new-chat"],
      ["Recurring tasks", "/?settings=recurring-tasks"],
      ["Files", "/?go=files"]
    ]);
  });
});
