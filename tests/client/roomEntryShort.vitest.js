import { createSSRApp, h, nextTick, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMountChild } from "./bareMount.js";

// Room entry gets shorter once a person knows the way (plan item 1, morph.js): from the fourth room entry on this device
// Mercbot's flight into the room takes the short timing, and the room's cast appears together instead of one by one.
const flights = [];
vi.mock("../../src/components/mercbot/mercbotFlight.js", () => ({
  rememberMercbot() {},
  flyMercbot(element, options) {
    flights.push(options?.kind ?? "place");
    return null;
  }
}));
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const room = (id) => ({ id, title: `Room ${id}`, people: [{ userId: 7, name: "Sam Bianchi" }], bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Chef", color: "#2B74D8", shape: "cloud" }] });

let frames = [];
const mounted = [];
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  frames = [];
  flights.length = 0;
  shellPreferences.roomEntries = 0;
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", { hidden: false, querySelector: () => null });
});
afterEach(() => {
  for (const one of mounted.splice(0)) one.unmount();
  vi.useRealTimers();
});

/** The header's frames drawn until the room it was given is shown, and the flight after it played. */
async function settle() {
  for (let frame = 0; frame < 3; frame += 1) {
    await Promise.resolve();
    const due = frames;
    frames = [];
    for (const callback of due) callback(0);
    await nextTick();
  }
  await nextTick();
}

describe("entering a room once the person knows the way", () => {
  it("flies Mercbot in with the short timing from the fourth room entry, the moves back to his chat keeping the whole one", async () => {
    const props = reactive({ bot: BOT, room: null, ownChat: "3" });
    const header = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
    mounted.push(header);
    await settle();
    flights.length = 0;
    const kinds = [];
    for (const id of ["11", "12", "13", "14"]) {
      Object.assign(props, { room: room(id), ownChat: "" });
      await settle();
      kinds.push(flights.splice(0).join());
      Object.assign(props, { room: null, ownChat: "3" });
      await settle();
      kinds.push(flights.splice(0).join());
    }
    expect(kinds).toEqual(["place", "place", "place", "place", "place", "place", "placeShort", "place"]);
  });
});

describe("a room's cast stepping in", () => {
  const steps = async () => {
    const app = createSSRApp({ render: () => h(MercbotRoomScene, { chat: room("4"), me: "7", title: "Garden plans", guide: BOT, manages: true }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    // Each figure's delay, in seconds to the hundredth: Sam, Mercbot and Chef, then the "+" to invite (one place on,
    // after the "+N more" a fuller room shows).
    return [...html.matchAll(/--mb-step:\s*([\d.]+)s/gu)].map((match) => Number(match[1]).toFixed(2));
  };

  it("steps in one after another for the first few room entries", async () => {
    shellPreferences.roomEntries = 3;
    expect(await steps()).toEqual(["0.45", "0.57", "0.69", "0.93"]);
  });

  it("appears together once room entry is short, every figure on one delay", async () => {
    shellPreferences.roomEntries = 4;
    expect(await steps()).toEqual(["0.45", "0.45", "0.45", "0.45"]);
  });
});
