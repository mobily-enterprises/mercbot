import { createSSRApp, h, nextTick, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY, createCardPlaces } from "../../src/components/mercbot/chatCardHost.js";
import { createLayerStack, NO_LAYER_HISTORY } from "../../src/components/mercbot/layerStack.js";
import { bareMount } from "./bareMount.js";

// An app never reloads the first time it goes on Amazing!'s stage: the stage's place for the open apps' frames
// (MercbotStageHost's `#mb-stage-app`) is drawn from the start, out of sight until the stage comes out, and the frames
// are made there from the start (`appsStaged`, told "on=stage"), so an app opened, then put on the stage, is the same
// frame at the same address, never moved or made again. Classic keeps its frames where they always were.
vi.mock("../../src/components/mercbot/mercbotFlight.js", () => ({ flyMercbot: () => null, rememberMercbot: () => {} }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", () => ({ default: { render: () => null } }));

const { default: MercbotStageHost } = await import("../../src/components/mercbot/MercbotStageHost.vue");
const { useAppFrames } = await import("../../src/components/apps/useAppFrames.js");
const { useAmazingStage } = await import("../../src/components/mercbot/useAmazingStage.js");

const strip = (html) => html.replace(/ data-v-[0-9a-f]+(="")?/gu, "");

/** The stage host drawn on the server, put away, as the shell draws it in Amazing! before anything is on it. */
async function drawnAway() {
  const layers = createLayerStack({ history: NO_LAYER_HISTORY, on: () => true, defer: (work) => work() });
  const app = createSSRApp({ render: () => h(MercbotStageHost, { open: false, screen: null }) });
  app.provide(CHAT_CARD_HOST_KEY, { ...createCardPlaces(shallowRef("#chat"), () => true), layers });
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return strip(await renderToString(app, {}));
}

describe("the stage's place for the open apps", () => {
  it("is drawn before the stage ever comes out, out of sight and out of the keyboard's reach", async () => {
    const html = await drawnAway();
    expect([html.includes('id="mb-stage-app"'), /class="mb-stage mb-stage--away"[^>]*aria-hidden="true"[^>]* inert/u.test(html)]).toEqual([true, true]);
  });
});

describe("an app's frame in Amazing!", () => {
  let host;
  afterEach(() => {
    host?.unmount();
    vi.unstubAllGlobals();
  });

  /** The shell's stage and one open app's frames (Study), on the stage while the stage says `appsStaged`. */
  function shell(mode) {
    vi.stubGlobal("window", { location: { origin: "https://mercbot.test" }, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
    const amazing = ref(mode === "amazing");
    const shown = ref(null);
    let stage = null;
    let frames = null;
    host = bareMount({
      setup() {
        stage = useAmazingStage({
          amazing, chats: ref([]), currentChatId: () => "1", page: ref(null), closePage: () => {}, live: ref(null), minimiseLive: () => {},
          draft: ref(""), focusComposer: () => {}, appShown: () => shown.value?.slug || "",
          app: { shown: () => shown.value, hide: () => { shown.value = null; } }
        });
        frames = useAppFrames({ apps: [{ slug: "study", name: "Study", path: "/apps/study" }], live: ["study"], homeBase: "/w/home" }, {
          on: "layer", onStage: () => stage.appsStaged.value, emit: () => {}
        });
        return () => null;
      }
    });
    return { stage, frames, shown, amazing };
  }

  it("is made on the stage from the start, and stays the same frame as the app first goes on it and is put away", async () => {
    const { stage, frames, shown } = shell("amazing");
    const before = [stage.appsStaged.value, frames.sources.study];
    shown.value = { slug: "study", name: "Study" };
    await nextTick();
    await nextTick();
    const onStage = [stage.stage.value.open, stage.appsStaged.value, frames.sources.study];
    stage.putAway();
    await nextTick();
    expect([before, onStage, [stage.appsStaged.value, frames.sources.study]]).toEqual([
      [true, "/w/home/apps/study?in=panel&on=stage"],
      [true, true, "/w/home/apps/study?in=panel&on=stage"],
      [true, "/w/home/apps/study?in=panel&on=stage"]
    ]);
  });

  it("stays where it always was in Classic", async () => {
    const { stage, frames } = shell("classic");
    expect([stage.appsStaged.value, frames.sources.study]).toEqual([false, "/w/home/apps/study?in=panel&on=layer"]);
  });
});
