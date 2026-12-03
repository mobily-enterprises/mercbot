import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The composer's Add from files…: the place picker opens on the places the person can open, read again each time it
// opens, and while they're read it shows its loading state, never the places of the last time. The timeline and the
// picker are stand-ins (the picker shows how many places it was given, or "loading" for none); the places route answers
// the first read and keeps the second waiting.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ setup: () => () => render("div") }) };
});
vi.mock("../../src/components/files/MercbotPlacePicker.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ props: { places: { type: Array, default: null } }, setup: (props) => () => render("div", { "data-picker": props.places ? String(props.places.length) : "loading" }) }) };
});
const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    filesApi: {
      ...real.filesApi,
      places: () => {
        reads.count += 1;
        return reads.count === 1 ? Promise.resolve({ places: [{ kind: "home" }, { kind: "chat", chatId: "8", title: "Garden" }], more: false }) : new Promise(() => {});
      }
    }
  };
});
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };

describe("Add from files, opened again", () => {
  it("shows the picker loading until the new read of the places comes, not the places of the last time", async () => {
    const props = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
    const app = createSSRApp({ render: () => h(MercbotChatPanel, props) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const seen = [];
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotChatPanel) return;
        await this.$.setupState.startAddFromFiles();
        seen.push(this.$.setupState.pickerPlaces?.length ?? "loading");
        this.$.setupState.startAddFromFiles();
      }
    });
    const html = await renderToString(app);
    expect(seen, "the first opening shows its places, as filePlaces.js orders them").toEqual([4]);
    expect(/data-picker="([^"]*)"/u.exec(html)?.[1]).toBe("loading");
  });
});
