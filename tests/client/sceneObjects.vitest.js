import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMountChild } from "./bareMount.js";
import { stylesOf } from "./componentStyles.js";
import { PHONE_BAND, SCREEN_SLOT, TAPPABLE_HOST, peekHost, sceneThings } from "../../src/components/mercbot/tappables.js";
import MercbotRoomScene from "../../src/components/mercbot/MercbotRoomScene.vue";
import MercbotTappable from "../../src/components/mercbot/MercbotTappable.vue";

// Each room scene draws its things (design 4.2), each a real button over its drawing: the door, the computer's screen
// around the fixed screen slot (and its remote where there's a table for it), the filing cabinet, the clock, the notice
// board, the lamp, the name sign and the "+" at the end of the cast.
const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
async function render(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, props) });
  app.use(vuetify());
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
const ROOMS = ["neon", "kitchen", "garden", "home", "studio"];
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = { id: "4", title: "Garden plans", kind: "public", people: [{ userId: 7, name: "Sam Bianchi" }], bots: [{ botId: 1, name: "Mercbot" }] };
const QUIET = { id: "30", directPerson: { userId: "8", name: "Anna Rossi" }, people: [{ userId: 8, name: "Anna Rossi" }, { userId: 7, name: "Sam Bianchi" }], bots: [] };
const labels = (html) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/gu)].map((match) => match[1].replace(/&#39;/gu, "'"));

describe("a room's things", () => {
  it("are the same six in every room scene, and four in a quiet corner", () => {
    expect([...ROOMS, "quiet"].map((scene) => sceneThings(scene).map((thing) => thing.kind).filter((kind) => kind !== "remote").sort().join(" "))).toEqual([
      ...ROOMS.map(() => "board cabinet clock door lamp screen"),
      "board cabinet door lamp"
    ]);
  });

  it("have the computer's screen around the fixed screen slot in every room scene", () => {
    const around = (thing) => thing.x <= SCREEN_SLOT.x && thing.y <= SCREEN_SLOT.y
      && thing.x + thing.w >= SCREEN_SLOT.x + SCREEN_SLOT.w && thing.y + thing.h >= SCREEN_SLOT.y + SCREEN_SLOT.h;
    expect(ROOMS.map((scene) => around(sceneThings(scene).find((thing) => thing.kind === "screen")))).toEqual(ROOMS.map(() => true));
  });

  it("keep the computer, the cabinet and the clock where a phone sees them", () => {
    const inBand = (thing) => thing.x + thing.w / 2 >= PHONE_BAND.from && thing.x + thing.w / 2 <= PHONE_BAND.to;
    expect(ROOMS.map((scene) => sceneThings(scene).filter((thing) => ["screen", "cabinet", "clock"].includes(thing.kind)).every(inBand)))
      .toEqual(ROOMS.map(() => true));
  });

  it("keep the clock whole on a 360 px phone, clear of the header's ☰ over the picture's top-right corner", () => {
    // A 360 px phone draws the picture 328 px wide (16 px each side), so it sees the world from 436 to 764; the header's
    // ☰ (48 px, 12 px in from the screen's edge, 4 px below the picture's top) covers the world right of 728 down to 52.
    const view = { from: 436, to: 764 };
    const menu = { from: 728, below: 52 };
    const wrong = ROOMS.flatMap((scene) => sceneThings(scene).filter((thing) => thing.kind === "clock")
      .filter((clock) => clock.x < view.from || clock.x + clock.w > view.to || (clock.x + clock.w > menu.from && clock.y < menu.below))
      .map((clock) => `${scene} ${clock.x},${clock.y}`));
    expect(wrong).toEqual([]);
  });

  it("lie over none of each other on a 360 px phone, the name sign and the header's ☰ included", () => {
    // On a 360 by 640 phone the picture is 328 px wide, so it shows the world from 436 to 764; its name sign stands 4 px
    // in and 50 px down, 76 px wide (half the picture less 88) and 44 high (MercbotRoomScene.vue's phone styles), and
    // the header's ☰ covers the world right of 728 down to 52.
    const sign = { kind: "sign", x: 440, y: 50, w: 76, h: 44 };
    const menu = { kind: "☰", x: 728, y: 0, w: 72, h: 52 };
    const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const wrong = [...ROOMS, "quiet"].flatMap((scene) => {
      const boxes = [...sceneThings(scene), sign, menu];
      return boxes.flatMap((a, at) => boxes.slice(at + 1).filter((b) => over(a, b)).map((b) => `${scene}: ${a.kind} and ${b.kind}`));
    });
    expect(wrong).toEqual([]);
  });

  it("are each at least 44 pixels each way, inside the world, and drawn", () => {
    const wrong = [...ROOMS, "quiet"].flatMap((scene) => sceneThings(scene)
      .filter((thing) => thing.w < 44 || thing.h < 44 || thing.x < 0 || thing.y < 0 || thing.x + thing.w > 1200 || thing.y + thing.h > 240
        || (thing.kind !== "door" || scene !== "quiet") && !thing.shapes.length)
      .map((thing) => `${scene} ${thing.kind}`));
    expect(wrong).toEqual([]);
  });

  it("are drawn in the scene's own colours, none missing", () => {
    const missing = [...ROOMS, "quiet"].flatMap((scene) => sceneThings(scene).flatMap((thing) => thing.shapes
      .filter(([, attributes]) => ["fill", "stroke"].some((key) => attributes[key] === undefined && key in attributes))
      .map(() => `${scene} ${thing.kind}`)));
    expect(missing).toEqual([]);
  });
});

describe("a room scene", () => {
  it("draws each of its things as a button named for what it does, with the name sign, who's there and the \"+\"", async () => {
    expect(labels(await render({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio" }))).toEqual([
      "Door: back to Mercbot", "Computer: watch it work, or take over", "Filing cabinet: this room's files", "Clock: this room's recurring tasks",
      "Notice board: what's pinned here", "Lamp: mute this room", "Garden plans: the room's card", "Mercbot: you, your homes and what you can do here", "You",
      "Invite someone"
    ]);
  });

  it("draws its things over whoever stands there, so a thing always takes a tap on its own spot", async () => {
    // Each drawn thing is in the things' layer, and that layer and the name sign stand above every figure (z-index).
    const html = await render({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio" });
    const layer = html.slice(html.indexOf("mb-scene__pan--things"), html.indexOf("mb-scene__sign"));
    const drawn = sceneThings("studio").map((thing) => thing.kind);
    const css = stylesOf("MercbotRoomScene.vue");
    const zOf = (wanted) => Math.max(0, ...[...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter(([, selectors]) => wanted(selectors)).map(([, , body]) => Number(/z-index:\s*(\d+)/u.exec(body)?.[1] || 0)));
    const figures = zOf((selectors) => /mb-scene__(cast|member|figure|plus|star)/u.test(selectors));
    const above = (selector) => zOf((selectors) => selectors.split(",").map((entry) => entry.trim()).includes(selector)) > figures;
    expect([drawn.filter((kind) => !layer.includes(`data-thing="${kind}"`)), above(".mb-scene__pan--things"), above(".mb-scene > .mb-scene__sign")])
      .toEqual([[], true, true]);
  });

  it("draws the computer's remote on the kitchen's counter", async () => {
    expect(labels(await render({ chat: CHAT, me: "7", title: "Kitchen", guide: GUIDE, scene: "kitchen" }))).toContain("The computer's remote");
  });

  it("has no \"+\" and no computer in a quiet corner, where no one else comes in", async () => {
    expect(labels(await render({ chat: QUIET, me: "7", title: "Anna Rossi", guide: GUIDE }))).toEqual([
      "Door: back to Mercbot", "Filing cabinet: this room's files", "Notice board: what's pinned here", "Lamp: mute this room", "Anna Rossi: the room's card",
      "You", "Anna"
    ]);
  });

  it("has no \"+\" for someone who may not invite", async () => {
    const html = await render({ chat: { ...CHAT, kind: "private", visiting: true }, me: "7", title: "Garden plans", guide: GUIDE, scene: "garden" });
    expect(labels(html).includes("Invite someone")).toBe(false);
  });

  it("passes what its things do up as the room's act, with the thing, its action and where it is", () => {
    const acted = [];
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, onAct: (event) => acted.push(event) }), {}, [vuetify()]);
    mounted.state().act({ thing: "lamp", action: "mute", place: mounted.state().place });
    expect(acted.map((event) => [event.thing, event.action, event.place.chat.id, event.place.title])).toEqual([["lamp", "mute", "4", "Garden plans"]]);
    mounted.unmount();
  });

  it("peeks at one of its things at a time", () => {
    const host = reactive(peekHost());
    const [door, screen] = ["door", "screen"].map((kind) => bareMountChild(MercbotTappable, () => ({ kind, place: { chat: CHAT } }), { [TAPPABLE_HOST]: host }));
    door.state().tap();
    screen.state().tap();
    expect([door.state().open, screen.state().open]).toEqual([false, true]);
    door.unmount();
    screen.unmount();
  });
});
