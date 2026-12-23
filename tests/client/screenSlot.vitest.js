import { createSSRApp, h, nextTick, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount, bareMountChild } from "./bareMount.js";

// The computer's screen slot (plan item 23; design 3.2, 4.2): every room scene, and the small monitor beside Mercbot in
// his own chat, shows the chat's computer small, at the same fixed spot: the live view's own low-rate picture while it's
// awake, a dark screen while it sleeps, nothing asked for while the tab is hidden or the room is in its band, and "Can't
// show the screen" with Try again when it can't. Tapping it grows the live view on the stage from the slot, and putting
// that away shrinks it back into the slot, where the picture carries on.

// The computer's state stream, as the test says it, and what it was asked to follow; the picture a stand-in that notes
// what it was given.
const computer = vi.hoisted(() => ({ streams: [], reconnects: 0, retries: 0 }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref: live, watch } = await import("vue");
  return {
    computerKey: (chatId) => (chatId == null ? "" : String(chatId)),
    useComputerStream(chatIdRef, activeRef) {
      const stream = { state: live("asleep"), link: live({ status: "connecting", attempt: 1 }), active: [] };
      watch([chatIdRef, activeRef], ([chatId, active]) => stream.active.push(active ? String(chatId) : ""), { immediate: true });
      computer.streams.push(stream);
      return { state: stream.state, link: stream.link, error: live(""), start: live(null), heard: live(true), learned() {}, reconnect: () => { computer.reconnects += 1; } };
    }
  };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "MercbotVncScreen",
      props: { chatId: { type: String, default: "" }, awake: Boolean, small: Boolean, control: Boolean },
      emits: ["connected", "disconnected"],
      render: () => null
    })
  };
});
// The chat's one live picture (sharedScreen.js): its state stream the stand-in above, followed while the slot is, and
// the kind of view holding its picture (`shownIn`) as the test says.
vi.mock("../../src/components/mercbot/sharedScreen.js", async () => {
  const { computed, ref: live, toValue } = await import("vue");
  const { useComputerStream } = await import("../../src/components/mercbot/computerApi.js");
  const shownIn = live("");
  return {
    shownIn,
    pageDocument: () => globalThis.document ?? null,
    useSharedScreen: (chatId, { active }) => ({
      ...useComputerStream(computed(() => toValue(chatId)), computed(() => toValue(active))),
      shownIn,
      retry: () => { computer.retries += 1; }
    })
  };
});
const { shownIn } = await import("../../src/components/mercbot/sharedScreen.js");
const { default: MercbotScreenSlot } = await import("../../src/components/mercbot/MercbotScreenSlot.vue");
const { SCREEN_SLOT } = await import("../../src/components/mercbot/tappables.js");
const { screenSlotOn, useAmazingStage } = await import("../../src/components/mercbot/useAmazingStage.js");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");

/** `component` drawn with `props` as the page draws it, its HTML. */
async function drawn(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
/** The screen slots in `html`: each its chat and its box's style. */
const slotsIn = (html) => [...html.matchAll(/<div class="mb-screen-slot[^"]*" style="([^"]*)" data-chat="([^"]*)"/gu)]
  .map(([, style, chat]) => ({ chat, at: style.split(";").filter((part) => /^\s*(left|top|width|height)/u.test(part)).map((part) => part.trim()).join("; ") }));

// The page: whether its tab is hidden, its listeners, and the screen slots on it (each `{ chat, screen, box }`).
let page = null;
const slotElement = ({ chat, screen, box }) => ({ getAttribute: (name) => ({ "data-chat": chat, "data-screen": screen })[name], getBoundingClientRect: () => box });
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  computer.streams = [];
  computer.reconnects = 0;
  computer.retries = 0;
  shownIn.value = "";
  page = { hidden: false, listeners: {}, slots: [] };
  vi.stubGlobal("document", {
    get hidden() { return page.hidden; },
    get visibilityState() { return page.hidden ? "hidden" : "visible"; },
    addEventListener: (type, listener) => { page.listeners[type] = [...(page.listeners[type] || []), listener]; },
    removeEventListener: (type, listener) => { page.listeners[type] = (page.listeners[type] || []).filter((entry) => entry !== listener); },
    querySelectorAll: (selector) => page.slots.filter((slot) => selector.startsWith(".mb-screen-slot") && !(selector.includes("paused") && slot.screen === "paused")).map(slotElement)
  });
});
// Each slot a test mounted is unmounted after it, while its page and clock are still the test's: its watchers, timeouts
// and its listener on the page all go with it.
const mounted = [];
afterEach(() => {
  while (mounted.length) mounted.pop()();
  const listening = page.listeners.visibilitychange ?? [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(listening, "the unmounted slots stopped listening to the page").toEqual([]);
});

/** The slot mounted with `props` (a reactive object the test may change), its state and its computer's stream. */
function slot(props) {
  const shown = reactive({ chatId: "9", ...props });
  const { state, unmount } = bareMountChild(MercbotScreenSlot, () => ({ ...shown }));
  mounted.push(unmount);
  return { props: shown, state, stream: () => computer.streams.at(-1) };
}

/** The tab hidden, or shown again, as the browser says. */
function tab(hidden) {
  page.hidden = hidden;
  for (const listener of page.listeners.visibilitychange || []) listener();
}

describe("the screen slot", () => {
  it("is a dark screen while the computer sleeps, asking for no picture", async () => {
    const { state, stream } = slot();
    await nextTick();
    expect([state().view, state().live, stream().active.at(-1)]).toEqual(["dark", false, "9"]);
  });

  it("shows the live view's own low-rate picture, view only, once the computer is awake", async () => {
    const { state, stream } = slot();
    await nextTick();
    stream().state.value = "awake";
    await nextTick();
    const waking = state().view;
    state().connected = true;
    await nextTick();
    expect([waking, state().view, state().live, state().picture]).toEqual(["waking", "live", true, { chatId: "9", small: true }]);
  });

  it("asks for nothing while the tab is hidden, and follows the computer again once it shows", async () => {
    const { state, stream } = slot();
    stream().state.value = "awake";
    await nextTick();
    tab(true);
    await nextTick();
    const hidden = [state().live, stream().active.at(-1)];
    tab(false);
    await nextTick();
    expect([hidden, [state().live, stream().active.at(-1)]]).toEqual([[false, ""], [true, "9"]]);
  });

  it("holds no picture while the room is in its band", async () => {
    const { props, state, stream } = slot({ paused: true });
    stream().state.value = "awake";
    await nextTick();
    const paused = [state().live, state().view];
    props.paused = false;
    await nextTick();
    expect([paused, state().live]).toEqual([[false, "paused"], true]);
  });

  it("says it can't show the screen, with Try again, when the picture doesn't come", async () => {
    const { state, stream } = slot();
    stream().state.value = "awake";
    await nextTick();
    vi.advanceTimersByTime(19000);
    const before = state().view;
    vi.advanceTimersByTime(1000);
    await nextTick();
    const failed = [state().view, state().live];
    const tries = state().tries;
    state().tryAgain();
    await nextTick();
    expect([before, failed, state().view, state().live, state().tries]).toEqual(["waking", ["failed", false], "waking", true, tries + 1]);
  });

  // The picture is the chat's one (sharedScreen.js), which stops trying after its own few tries: Try again starts it afresh.
  it("asks the chat's one picture to connect afresh on Try again", async () => {
    const { state, stream } = slot();
    stream().state.value = "awake";
    await nextTick();
    vi.advanceTimersByTime(20000);
    await nextTick();
    state().tryAgain();
    expect(computer.retries).toBe(1);
  });

  it("says it can't show the screen when the computer's stream is refused, and Try again opens it again", async () => {
    const { state, stream } = slot();
    stream().link.value = { status: "refused", attempt: 6 };
    await nextTick();
    const failed = state().view;
    state().tryAgain();
    expect([failed, computer.reconnects]).toEqual(["failed", 1]);
  });

  // One live picture per chat (plan item 11): the big view takes the slot's picture, and gives it back still connected.
  it("says it's on the big screen while the big view shows its picture, and shows it again, still connected, once it's back", async () => {
    const { state, stream } = slot();
    stream().state.value = "awake";
    await nextTick();
    state().connected = true;
    shownIn.value = "full";
    await nextTick();
    const big = [state().view, state().live];
    shownIn.value = "small";
    await nextTick();
    vi.advanceTimersByTime(60000);
    expect([big, state().view, state().connected]).toEqual([["big", true], "live", true]);
  });

  it("never fails while the picture shows", async () => {
    const { state, stream } = slot();
    stream().state.value = "awake";
    await nextTick();
    state().connected = true;
    await nextTick();
    vi.advanceTimersByTime(60000);
    expect(state().view).toBe("live");
  });

  it("is the 140 by 84 slot at the top centre of the 1200 by 240 world", () => {
    expect(SCREEN_SLOT).toEqual({ x: 530, y: 20, w: 140, h: 84 });
  });
});

describe("the live view growing from the slot (the stage)", () => {
  const box = { left: 530, top: 20, width: 140, height: 84 };
  function shell() {
    const live = ref(null);
    const calls = [];
    const { setup } = bareMount({
      setup() {
        return useAmazingStage({
          amazing: ref(true), chats: ref([]), currentChatId: () => "9", page: ref(null), closePage: () => calls.push("closePage"),
          live, minimiseLive: () => calls.push("minimise"), closeLive: () => calls.push("close"), draft: ref(""), focusComposer: () => {},
          appShown: () => ""
        });
      }
    });
    return { live, calls, setup };
  }

  it("grows from the slot showing that computer, and puts it away by closing it, so the slot carries the picture", () => {
    page.slots = [{ chat: "4", screen: "live", box: { left: 1, top: 1, width: 2, height: 2 } }, { chat: "9", screen: "dark", box }];
    const { live, calls, setup } = shell();
    live.value = { chatId: "9", inControl: false };
    const from = setup.stage.from;
    setup.putAway();
    expect([from, calls]).toEqual([box, ["close"]]);
  });

  it("is only shrunk to the small view, never closed, while the person has the computer", () => {
    page.slots = [{ chat: "9", screen: "live", box }];
    const { live, calls, setup } = shell();
    live.value = { chatId: "9", inControl: true };
    setup.putAway();
    expect(calls).toEqual(["minimise"]);
  });

  it("with no slot of that computer showing (another room's, or a room in its band), grows from what was tapped and shrinks to the small view", () => {
    page.slots = [{ chat: "4", screen: "live", box }, { chat: "9", screen: "paused", box }];
    const { live, calls, setup } = shell();
    live.value = { chatId: "9", inControl: false };
    setup.putAway();
    expect([setup.stage.from, calls]).toEqual([null, ["minimise"]]);
  });

  it("finds a slot by its chat, never a paused one", () => {
    page.slots = [{ chat: "9", screen: "paused", box }, { chat: "12", screen: "waking", box }];
    expect([screenSlotOn(document, "9"), screenSlotOn(document, "12")?.getAttribute("data-chat"), screenSlotOn(null, "12")]).toEqual([null, "12", null]);
  });
});

describe("where the slot is", () => {
  const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
  const ROOM = { id: "4", title: "Garden plans", kind: "public", people: [{ userId: 7, name: "Sam Bianchi" }], bots: [{ botId: 1, name: "Mercbot" }] };
  const QUIET = { id: "30", directPerson: { userId: "8", name: "Anna Rossi" }, people: [{ userId: 8, name: "Anna Rossi" }, { userId: 7, name: "Sam Bianchi" }], bots: [] };

  it("shows the room's computer at the same fixed spot in every room scene", async () => {
    const scenes = ["neon", "kitchen", "garden", "home", "studio"];
    const slots = await Promise.all(scenes.map(async (scene) => slotsIn(await drawn(MercbotRoomScene, { chat: ROOM, me: "7", title: "Garden plans", scene, guide: GUIDE }))));
    expect(slots).toEqual(scenes.map(() => [{ chat: "4", at: "left:530px; top:20px; width:140px; height:84px" }]));
  });

  it("has none in a quiet corner, which has no computer drawn", async () => {
    expect(slotsIn(await drawn(MercbotRoomScene, { chat: QUIET, me: "7", title: "Anna Rossi", guide: GUIDE }))).toEqual([]);
  });

  // A den's desk computer is denComputer.vitest.js's.
  it("is a small monitor beside Mercbot in his own chat, showing its computer", async () => {
    const own = await drawn(MercbotAmazingHeader, { bot: GUIDE, ownChat: "2" });
    expect([slotsIn(own).map((slot) => slot.chat), own.includes("mb-amazing__monitor")]).toEqual([["2"], true]);
  });
});
