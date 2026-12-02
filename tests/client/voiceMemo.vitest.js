import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A bot's voice memo: Play that can't play (its file gone, a format the browser can't read) says so, instead of a
// button that does nothing. The browser's audio is a stand-in whose play refuses.
const { default: MercbotVoiceMemo } = await import("../../src/components/mercbot/MercbotVoiceMemo.vue");
afterEach(() => vi.unstubAllGlobals());

const MEMO = { path: "/files/chat/Voice/memo-1.webm", seconds: 12, waveform: [0.2, 0.5], words: "Dinner's at eight." };

describe("a voice memo", () => {
  it("says it couldn't play when the browser refuses to play it", async () => {
    setCurrentHome("rossi");
    vi.stubGlobal("Audio", class {
      paused = true;
      addEventListener() {}
      pause() {}
      play() { return Promise.reject(Object.assign(new Error("no supported source"), { name: "NotSupportedError" })); }
    });
    const app = createSSRApp({ render: () => h(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotVoiceMemo) return;
        this.$.setupState.toggle();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
    const html = await renderToString(app);
    expect(/<p class="mb-memo__problem" role="alert"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1]).toBe("This memo couldn&#39;t play. Try again.");
  });
});
