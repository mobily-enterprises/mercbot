import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A file shown large, with Edit on computer, which opens it on its chat's computer (D-197): when the computer can't open
// it, the file stays shown and the computer's answer is said beside the button. Opening it on the computer is a
// stand-in that refuses.
// `refusal` is what opening it throws: by default the computer's refusal, as the HTTP client gives it.
const opening = vi.hoisted(() => ({ refusal: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  openOnComputer: async () => { throw opening.refusal || Object.assign(new Error("The computer is asleep."), { status: 409 }); }
}));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

describe("Edit on computer in the file viewer", () => {
  it("keeps the file shown and says why the computer couldn't open it, beside the button", async () => {
    const opened = [];
    const app = createSSRApp({
      render: () => h(MercbotFileViewer, { botId: "7", chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" }, onOpened: (where) => opened.push(where) })
    });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotFileViewer) return;
        // The preview as it loaded (the page's own fetch runs in a browser only).
        Object.assign(this.$.setupState, { preview: { kind: "pages", pages: ["/p1.png"], more: false }, loading: false });
        await this.$.setupState.edit();
      }
    });
    const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
    expect(opened).toEqual([]);
    expect(html, "the file is still shown").toContain("alt=\"Page 1\"");
    expect(html).not.toContain("mb-viewer__problem");
    const bar = html.slice(html.indexOf("mb-viewer__bar"), html.indexOf("mb-viewer__body"));
    expect(bar).toContain("The computer is asleep.");
  });

  it("says the computer couldn't open it, in Mercbot's words, when the request failed on the way", async () => {
    opening.refusal = Object.assign(new Error("Failed to fetch"), { status: 0 });
    const app = createSSRApp({ render: () => h(MercbotFileViewer, { botId: "7", chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotFileViewer) return;
        Object.assign(this.$.setupState, { preview: { kind: "pages", pages: ["/p1.png"], more: false }, loading: false });
        await this.$.setupState.edit();
      }
    });
    const html = (await renderToString(app)).replaceAll("&#39;", "'");
    opening.refusal = null;
    const bar = html.slice(html.indexOf("mb-viewer__bar"), html.indexOf("mb-viewer__body"));
    expect(bar).toContain("The computer couldn't open it.");
    expect(bar).not.toContain("Failed to fetch");
  });

  const offered = async (props) => {
    const app = createSSRApp({ render: () => h(MercbotFileViewer, props) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    return (await renderToString(app)).includes("Edit on computer");
  };
  const file = (path) => ({ path, name: path.split("/").pop() });

  it("is offered in a chat for a file in its folder or the home's, whichever bot it came through", async () => {
    expect(await offered({ chatId: "5", file: file("/files/chat/report.pdf") }), "a chat's folder, no bot").toBe(true);
    expect(await offered({ botId: "7", chatId: "5", file: file("/files/shared/plan.docx") }), "the home's folder").toBe(true);
  });

  it("isn't offered for a file in a bot's own folder, which the chat's computer doesn't reach, or outside a chat", async () => {
    expect(await offered({ botId: "7", chatId: "5", file: file("/files/bot/notes.docx") }), "the bot's own folder").toBe(false);
    expect(await offered({ botId: "7", file: file("/files/chat/report.pdf") }), "outside a chat").toBe(false);
  });
});
