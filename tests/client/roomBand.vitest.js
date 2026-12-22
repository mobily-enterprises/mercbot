import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount, bareMountChild } from "./bareMount.js";
import { CAST_SPOTS, PAN_SETTLES_MS, SCENE_PLACES, castPlaces, clampPan, roomBanded, sceneCast } from "../../src/components/mercbot/roomScenes.js";
import { sceneThings } from "../../src/components/mercbot/tappables.js";
import MercbotRoomScene from "../../src/components/mercbot/MercbotRoomScene.vue";
import MercbotAmazingHeader from "../../src/components/mercbot/MercbotAmazingHeader.vue";

// Rooms fit a phone (item 10, plan-review gap 3): the room's picture shrinks to a 72 px band while the person types,
// reads back, or the screen is short or on its side; a Mercbot cloud at the top-left always goes back to Mercbot; a
// phone stands at most four figures with the "+" in view; the picture can be dragged sideways and settles back.
const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = {
  id: "4",
  title: "Garden plans",
  kind: "public",
  leaderBotId: 2,
  people: [{ userId: 7, name: "Sam Bianchi" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Chef", color: "#2B74D8", shape: "cloud" }]
};
const labels = (html) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/gu)].map((match) => match[1].replace(/&#39;/gu, "'"));
async function render(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, props) });
  app.use(vuetify());
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a room's band", () => {
  it("shows while the person types or reads back, and always on a short screen or a phone on its side", () => {
    const tall = { width: 390, height: 844 };
    expect([
      roomBanded({ ...tall }),
      roomBanded({ ...tall, composing: true }),
      roomBanded({ ...tall, readingBack: true }),
      roomBanded({ width: 360, height: 540 }),
      roomBanded({ width: 844, height: 390 }),
      roomBanded({ width: 1280, height: 800 }),
      roomBanded({ width: 0, height: 0 })
    ]).toEqual([false, true, true, true, true, false, false]);
  });

  it("draws the name sign, a small Mercbot, the leader and the computer's screen, with the full picture's things hidden", async () => {
    const html = await render({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio", band: true });
    const band = html.slice(html.indexOf("mb-scene__band\""));
    expect([html.includes("mb-scene--band"), labels(band)])
      .toEqual([true, ["Garden plans: the room's card", "Mercbot: you, your homes and what you can do here", "Chef, the leader", "Computer: watch it work, or take over"]]);
  });

  it("isn't drawn while the room has its whole picture", async () => {
    const html = await render({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio" });
    expect([html.includes("mb-scene--band"), html.includes("mb-scene__band\"")]).toEqual([false, false]);
  });
});

describe("a room's cast on a phone", () => {
  it("stands six on a wide screen and at most four under 600 px", () => {
    expect([castPlaces(1200), castPlaces(600), ...[320, 328, 358, 380, 599].map((width) => castPlaces(width) <= 4)]).toEqual([SCENE_PLACES, SCENE_PLACES, true, true, true, true, true]);
  });

  it("keeps the \"+n\" and the \"+\" inside the picture at every phone width", () => {
    const { guide, figure, small, gap, pad } = CAST_SPOTS;
    const fits = (width) => {
      const places = castPlaces(width);
      return guide + (places - 1) * figure + 2 * small + (places + 1) * gap + 2 * pad <= width;
    };
    expect([300, 328, 358, 380, 420, 599].filter((width) => !fits(width))).toEqual([]);
  });

  it("counts the rest as \"+n\" when fewer places are given", () => {
    const chat = { people: Array.from({ length: 8 }, (_, index) => ({ userId: index, name: `P${index}` })), bots: [] };
    const cast = sceneCast({ chat, me: "0", guide: GUIDE, places: 4 });
    expect([cast.shown.length, cast.more]).toEqual([4, 5]);
  });
});

describe("dragging a room's picture", () => {
  it("goes no further than the world's edges", () => {
    expect([clampPan(500, 360), clampPan(-500, 360), clampPan(40, 360), clampPan(40, 1200)]).toEqual([420, -420, 40, 0]);
  });

  it("moves the world sideways and settles back eight seconds after", () => {
    vi.useFakeTimers();
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, width: 360 }), {}, [vuetify()]);
    const scene = mounted.state();
    scene.panStart({ clientX: 200, pointerId: 1, button: 0 });
    scene.panMove({ clientX: 260, pointerId: 1 });
    scene.panEnd({ pointerId: 1 });
    const moved = scene.pan;
    vi.advanceTimersByTime(PAN_SETTLES_MS - 1);
    const before = scene.pan;
    vi.advanceTimersByTime(1);
    expect([moved, before, mounted.state().pan]).toEqual([60, 60, 0]);
    mounted.unmount();
  });

  // The browser check (22 Dec, 390 by 844): the door stood off the phone's picture, left, and focused from the keyboard
  // it stayed there, focus on a thing nobody could see. A thing focused from the keyboard brings the picture round to it.
  it("brings a thing focused from the keyboard into view, and settles back eight seconds after the focus leaves it", () => {
    vi.useFakeTimers();
    const width = 358;
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, width }), {}, [vuetify()]);
    const scene = mounted.state();
    const door = sceneThings("garden").find((thing) => thing.kind === "door");
    const keyboard = { target: { matches: (selector) => selector === ":focus-visible" } };
    const inView = () => door.x + scene.pan >= 600 - width / 2 && door.x + door.w + scene.pan <= 600 + width / 2;
    const before = inView();
    scene.focused(door, keyboard);
    const focused = inView();
    scene.blurred();
    vi.advanceTimersByTime(PAN_SETTLES_MS);
    expect([before, focused, mounted.state().pan]).toEqual([false, true, 0]);
    mounted.unmount();
  });

  it("leaves the picture where it is for a thing tapped, which is in view already", () => {
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, width: 358 }), {}, [vuetify()]);
    const door = sceneThings("garden").find((thing) => thing.kind === "door");
    mounted.state().focused(door, { target: { matches: () => false } });
    expect(mounted.state().pan).toBe(0);
    mounted.unmount();
  });

  it("leaves a short touch a tap, not a drag", () => {
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, width: 360 }), {}, [vuetify()]);
    const scene = mounted.state();
    scene.panStart({ clientX: 200, pointerId: 1, button: 0 });
    scene.panMove({ clientX: 204, pointerId: 1 });
    scene.panEnd({ pointerId: 1 });
    expect(mounted.state().pan).toBe(0);
    mounted.unmount();
  });
});

describe("the header in a room", () => {
  // Each header is unmounted as the test ends, before its page goes: its timers (his moods, his sleep), seconds long,
  // would otherwise fire once the page is gone, a ReferenceError for `document` in whichever file runs next.
  const headers = [];
  const header = (props) => {
    const one = bareMount(MercbotAmazingHeader, props);
    headers.push(one);
    return one;
  };
  afterEach(() => {
    for (const one of headers.splice(0)) one.unmount();
  });
  const page = (size = {}) => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }), ...size });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    vi.stubGlobal("Element", class {});
  };
  const field = (selector) => Object.assign(new globalThis.Element(), { closest: (wanted) => (wanted.split(",").some((part) => selector.includes(part.trim())) ? {} : null) });
  // The chat's scroller, `away` px from its end: a scroll event's target is the scroller itself.
  const scroller = (away) => Object.assign(new globalThis.Element(), {
    closest(wanted) { return wanted === ".mb-chat__scroller" ? this : null; }, scrollHeight: 2000, clientHeight: 500, scrollTop: 1500 - away
  });

  it("shrinks to the band while the composer has focus, and back when it hasn't", () => {
    page({ innerWidth: 390, innerHeight: 844 });
    const { setup } = header({ bot: GUIDE, room: CHAT, roomTitle: "Garden plans" });
    const sizes = [setup.banded];
    setup.typed({ type: "focusin", target: field("textarea.mb-composer__input") });
    sizes.push(setup.banded);
    setup.typed({ type: "focusout", target: field("textarea.mb-composer__input") });
    sizes.push(setup.banded);
    expect(sizes).toEqual([false, true, false]);
  });

  it("shrinks to the band while the person scrolls back, once the chat stands still, and back at the end of the chat", () => {
    vi.useFakeTimers();
    page({ innerWidth: 390, innerHeight: 844 });
    const { setup } = header({ bot: GUIDE, room: CHAT, roomTitle: "Garden plans" });
    setup.scrolling({ target: scroller(300) });
    setup.scrolled({ target: scroller(300) });
    // Never mid-scroll (plan item 14): the band once the chat has stood still for 150 ms.
    const moving = setup.banded;
    vi.advanceTimersByTime(150);
    const back = setup.banded;
    setup.scrolled({ target: scroller(0) });
    expect([moving, back, setup.banded]).toEqual([false, true, false]);
  });

  it("is always the band on a short screen", () => {
    page({ innerWidth: 640, innerHeight: 360 });
    const { setup } = header({ bot: GUIDE, room: CHAT, roomTitle: "Garden plans" });
    expect(setup.banded).toBe(true);
  });

  it("has a Mercbot cloud that goes back to Mercbot in one tap", () => {
    page({ innerWidth: 390, innerHeight: 844 });
    const acted = [];
    const { setup } = header({ bot: GUIDE, room: CHAT, roomTitle: "Garden plans", onAct: (id) => acted.push(id) });
    setup.goHome();
    expect(acted).toEqual(["own"]);
  });
});
