import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// An old Markdown page (D-74) while it loads and when it can't be shown: lines in the shape of a document until its
// text comes; the server's own sentence when it refused with one; otherwise a plain sentence, never the browser's or a
// parser's words ("Failed to fetch", "Unexpected token '<'") when nothing or a gateway's page answered.
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({ previewUrl: () => "/preview", checkPageItem: async () => ({}) }));
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");

afterEach(() => vi.unstubAllGlobals());
const PROPS = { botId: "1", path: "/files/bot/Pages/list.md" };

/** What the page says once the stand-in `fetch` answered. */
async function said(fetchStandIn) {
  vi.stubGlobal("fetch", fetchStandIn);
  const page = bareMount(MercbotMarkdownPage, PROPS);
  await vi.waitFor(() => expect(page.setup.problem).not.toBe(""));
  const { problem } = page.setup;
  page.unmount();
  return problem;
}

describe("an old Markdown page that can't be shown", () => {
  it("says the server's own sentence when it refused with one", async () => {
    expect(await said(async () => ({ ok: false, status: 404, json: async () => ({ error: "That page isn't there any more." }) })))
      .toBe("That page isn't there any more.");
  });

  it("says a plain sentence when a gateway's page answered instead", async () => {
    expect(await said(async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"); } })))
      .toBe("This page can't be shown right now. Try again in a moment.");
  });

  it("says a plain sentence when nothing answered", async () => {
    expect(await said(async () => { throw new TypeError("Failed to fetch"); })).toBe("This page can't be shown right now. Try again in a moment.");
  });
});

describe("an old Markdown page while its text is on its way", () => {
  it("shows lines in the shape of a document, said to be loading", async () => {
    const app = createSSRApp({ render: () => h(MercbotMarkdownPage, PROPS) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toMatch(/<div class="mb-md-page__loading"[^>]* aria-busy="true" aria-label="Loading the page"[^>]*>/u);
    expect(html).toContain("v-skeleton-loader__heading");
  });
});
