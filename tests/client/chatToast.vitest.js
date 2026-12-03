import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { icons as MERCBOT_ICON_PATHS } from "../../src/theme/icons.js";

// The chat panel's short pill at its foot: a step done shows with a tick, read out politely; something that didn't work
// (a page's app that couldn't open) shows as a problem, with the error mark, read out at once, never with a tick. The
// timeline is a stand-in.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ setup: () => () => render("div") }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageVersions.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotMarkdownPage.vue", () => none);
vi.mock("../../src/components/apps/appsApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  appsApi: { get: async () => { throw Object.assign(new Error("Failed to fetch"), { status: 0 }); } }
}));
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");
const { default: MercbotPageView } = await import("../../src/components/mercbot/MercbotPageView.vue");
const { bareMount } = await import("./bareMount.js");

const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };

async function toastFor(...said) {
  const props = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
  const app = createSSRApp({ render: () => h(MercbotChatPanel, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ serverPrefetch() { if (this.$.type === MercbotChatPanel) this.$.setupState.showToast(...said); } });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  return /<div class="mb-toast[^"]*"[^>]*>[\s\S]*?<\/button><\/div>/u.exec(html)?.[0] ?? "";
}

describe("the chat panel's toast", () => {
  it("shows a step done with a tick, read out politely", async () => {
    const toast = await toastFor("Version restored");
    expect(toast).toMatch(/^<div class="mb-toast" role="status"/u);
    expect(toast).toContain(MERCBOT_ICON_PATHS.checkCircleFilled);
    expect(toast).toContain("Version restored");
  });

  it("shows something that didn't work with the error mark, read out at once", async () => {
    const toast = await toastFor("That app couldn't open.", "error");
    expect(toast).toMatch(/^<div class="mb-toast--error mb-toast" role="alert"/u);
    expect(toast).not.toContain(MERCBOT_ICON_PATHS.checkCircleFilled);
    expect(toast).toContain(MERCBOT_ICON_PATHS.errorFilled);
    expect(toast).toContain("That app couldn't open.");
  });

  it("is how a page says its app couldn't open: as a problem", async () => {
    const said = [];
    const page = bareMount(MercbotPageView, { botId: "7", path: "/files/chat/plan.html", title: "Plan", onToast: (...toast) => said.push(toast) });
    await page.setup.openApp({ app: "budget", screen: "" });
    expect(said).toEqual([["That app couldn't open.", "error"]]);
    page.unmount();
  });
});
