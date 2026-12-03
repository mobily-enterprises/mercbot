import { createSSRApp, h, watch } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// What the file browser (D-47) makes a person wait for: opening it asks for the places and its start folder together,
// one wait rather than the places' and then the folder's; and a drag resting on a place, which the browser repeats
// dragover for many times a second, redraws the browser once, not on every repeat. The file routes are stand-ins whose
// places answer when the test says.
const api = vi.hoisted(() => ({ calls: [], answerPlaces: null }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: () => {
      api.calls.push(["places"]);
      return new Promise((resolve) => {
        api.answerPlaces = () => resolve({ places: PLACES, more: false });
      });
    },
    list: async (botId, folder, chat) => {
      api.calls.push(["list", botId, folder, chat]);
      return { path: folder, entries: [{ path: `${folder}/budget.xlsx`, size: 2048, modified: "2026-11-20T10:00:00Z" }] };
    }
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const PLACES = [
  { kind: "home" },
  { kind: "bot", botId: "4", name: "Chef", color: "green", shape: "cloud", main: true },
  { kind: "chat", chatId: "9", title: "Kitchen reno", private: true, direct: null, archived: false },
  { kind: "chat", chatId: "20", title: "Garden", private: false, direct: null, archived: false }
];
const KITCHEN = { id: "9", title: "Kitchen reno", kind: "private", bots: [{ botId: "4" }], people: [] };

/**
 * Runs `work` with the browser's own state once it has started, as it renders with `props`, and answers what it
 * answers. The render keeps an error inside to itself, so `work` only notes what it saw; the test checks it after.
 */
async function inBrowser(props, work) {
  let seen = null;
  const app = createSSRApp({ render: () => h(FileBrowser, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1280 } }));
  app.mixin({ async serverPrefetch() { if (this.$.type === FileBrowser) seen = await work(this.$.setupState); } });
  await renderToString(app);
  return seen;
}

beforeEach(() => {
  api.calls = [];
  api.answerPlaces = null;
});

describe("opening the file browser", () => {
  for (const [where, props, folder] of [
    ["on the Files page, Home files'", {}, ["list", null, "/files/shared", null]],
    ["in a chat's details, the chat's", { chat: KITCHEN }, ["list", "4", "/files/chat", "9"]],
    ["on a bot's card, the bot's", { botId: "4", chat: KITCHEN }, ["list", "4", "/files/bot", null]]
  ]) {
    it(`asks for ${where} folder while the places are still coming, and for it once`, async () => {
      const seen = await inBrowser(props, async (setup) => {
        const before = [...api.calls];
        api.answerPlaces();
        await vi.waitFor(() => expect(setup.current?.path).toBe(folder[2]));
        return { before, shown: setup.current.path };
      });
      expect(seen).toEqual({ before: [folder, ["places"]], shown: folder[2] });
      expect(api.calls).toEqual([folder, ["places"]]);
    });
  }
});

describe("a drag resting on a place", () => {
  it("redraws the browser once in 20 of the browser's repeated dragovers, and again for a new place", async () => {
    let redraws = 0;
    const seen = await inBrowser({}, async (setup) => {
      api.answerPlaces();
      await vi.waitFor(() => expect(Boolean(setup.current)).toBe(true));
      const data = { setData() {} };
      setup.startDrag({ dataTransfer: data }, { path: "/files/shared/budget.xlsx" });
      // Each change of what the drag is over redraws the browser, whose places and rows read it.
      const stop = watch(() => setup.over, () => { redraws += 1; }, { flush: "sync" });
      const garden = setup.places.find((item) => item.key === "chat:20");
      const kitchen = setup.places.find((item) => item.key === "chat:9");
      const over = { preventDefault() {}, ctrlKey: false, altKey: false, dataTransfer: data };
      for (let repeat = 0; repeat < 20; repeat += 1) setup.dragOver(over, garden);
      const resting = redraws;
      setup.dragOver(over, kitchen);
      setup.dragOver({ ...over, ctrlKey: true }, kitchen);
      stop();
      return { resting, redraws, over: { ...setup.over } };
    });
    expect(seen).toEqual({ resting: 1, redraws: 3, over: { key: "chat:9", mode: "copy" } });
  });
});
