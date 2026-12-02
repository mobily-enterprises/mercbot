import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The sidebar's BotApp Center and Home files rows (D-158): full-width rows like a chat's, named, each selected while its
// page is open, and each opening its page.
const place = vi.hoisted(() => ({ path: "/w/you", pushed: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ path: place.path }), useRouter: () => ({ push: (to) => place.pushed.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/you${path === "/" ? "" : path}` }) }));
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref } = await import("vue");
  return { usePinnedApps: () => ({ pinned: ref([]), open: () => {} }) };
});

const { default: MercbotAppsEntry } = await import("../../src/components/apps/MercbotAppsEntry.vue");
const { default: MercbotFilesEntry } = await import("../../src/components/files/MercbotFilesEntry.vue");

async function rowAt(component, path) {
  place.path = path;
  const app = createSSRApp({ render: () => h(component, { row: true }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const html = (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
  const button = /<button([^>]*)>([\s\S]*?)<\/button>/u.exec(html);
  return {
    name: /aria-label="([^"]*)"/u.exec(button[1])?.[1],
    words: button[2].replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim(),
    selected: /mb-row--selected/u.test(button[1])
  };
}

describe("the sidebar's places", () => {
  it("names BotApp Center and Home files as rows, not icons", async () => {
    expect(await rowAt(MercbotAppsEntry, "/w/you")).toEqual({ name: "BotApp Center", words: "BotApp Center", selected: false });
    expect(await rowAt(MercbotFilesEntry, "/w/you")).toEqual({ name: "Home files", words: "Home files", selected: false });
  });

  it("shows the row of the page that's open as selected", async () => {
    expect((await rowAt(MercbotAppsEntry, "/w/you/apps")).selected).toBe(true);
    expect((await rowAt(MercbotFilesEntry, "/w/you/files/bot/3")).selected).toBe(true);
    expect((await rowAt(MercbotAppsEntry, "/w/you/files")).selected).toBe(false);
  });
});
