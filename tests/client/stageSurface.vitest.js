import { readFileSync } from "node:fs";
import { createSSRApp, h, inject, nextTick, provide, reactive, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY, createCardPlaces } from "../../src/components/mercbot/chatCardHost.js";
import { createLayerStack, NO_LAYER_HISTORY } from "../../src/components/mercbot/layerStack.js";
import { bareMount } from "./bareMount.js";
import { rule, stylesOf } from "./componentStyles.js";
import { promiseSteps } from "./settle.js";

// The stage (amazing mode, P9): one surface over the chat for the big things (a page, the live computer, BotApp Center,
// My data, files). It grows from where it was tapped and shrinks back there as it's put away; it has a tray of its own,
// so a form opened in it is a card on top, not in the chat under it; it's a layer, so Back, Escape, a swipe down and its
// × put it away, a card in its tray first; it keeps what's on it while it's away; and Mercbot rides in its corner,
// whose tap asks about what's on it. Classic has no stage tray and no layers. The client tests have no DOM: the moves
// (morph.js, mercbotFlight.js) are stand-ins that record what played, and a form's place is checked on the server's
// render, as chatCardTrays.vitest.js does.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent: component, h: render } = await import("vue");
  return {
    VDialog: component({
      name: "VDialog",
      inheritAttrs: false,
      props: { modelValue: Boolean },
      setup: (props, { slots }) => () => (props.modelValue ? render("div", { class: "v-dialog", role: "dialog" }, slots.default?.()) : null)
    })
  };
});
const moves = vi.hoisted(() => ({ played: [], flights: [], noted: [] }));
vi.mock("../../src/components/mercbot/morph.js", async (original) => ({
  ...(await original()),
  morphFrom: (from, element, options) => {
    if (!from || !element) return null;
    const listeners = [];
    const animation = {
      from,
      options,
      reversed: false,
      reverse() { animation.reversed = true; },
      addEventListener: (name, listener) => { if (name === "finish") listeners.push(listener); },
      finish: () => listeners.forEach((listener) => listener())
    };
    moves.played.push(animation);
    return animation;
  }
}));
vi.mock("../../src/components/mercbot/mercbotFlight.js", () => ({
  flyMercbot: (element) => { moves.flights.push(element); return null; },
  rememberMercbot: (element) => moves.noted.push(element)
}));
// Mercbot's face and the × are stand-ins: they animate and hover on a page this test has none of.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", () => ({ default: { render: () => null } }));
// What goes on the stage, its own parts stood in: the page itself, the computer's screen, BotApp Center's address and
// lists, the shell's way out of the apps area (which records whether it claims the page's close).
const none = vi.hoisted(() => ({ default: { render: () => null } }));
for (const part of ["MercbotPageFrame", "MercbotPageShare", "MercbotPageVersions", "MercbotMarkdownPage", "MercbotMenu", "MercbotVncScreen", "MercbotPasteButton"]) {
  vi.doMock(`../../src/components/mercbot/${part}.vue`, () => none);
}
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => none);
}
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return { computerKey: (chatId) => String(chatId ?? ""), computerApi: { wake: () => new Promise(() => {}) }, useComputerStream: () => ({ state: ref("awake"), error: ref(""), learned() {}, reconnect() {} }), afterStateChange: () => "" };
});
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null, pageMatchesMedia: () => false }));
const address = vi.hoisted(() => ({ route: null, pushed: [], exits: [] }));
vi.mock("vue-router", async (original) => {
  const { reactive: live } = await import("vue");
  address.route = live({ params: { workspaceSlug: "home" }, query: { chat: "4" } });
  return {
    ...(await original()),
    useRoute: () => address.route,
    useRouter: () => ({ replace: ({ query }) => Object.assign(address.route, { query }), push: (to) => address.pushed.push(to) })
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { name: "ShellUpButton", render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({
  useAppExit: (_app, { closes = () => true } = {}) => { address.exits.push(closes()); return { label: { value: "Back" }, leave: () => {} }; }
}));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: async () => ({ apps: [], pins: [], builder: null, canManage: true }),
    tables: async () => ({ tables: [{ id: "t1", key: "orders", label: "Orders", fields: [], count: 3, usedBy: [] }] }),
    retiredViews: async () => ({ views: [], apps: [] })
  }
}));
const { default: MercbotStage } = await import("../../src/components/mercbot/MercbotStage.vue");
const { default: MercbotDialogFrame } = await import("../../src/components/mercbot/MercbotDialogFrame.vue");
const { default: MercbotConfirmDialog } = await import("../../src/components/mercbot/MercbotConfirmDialog.vue");
const { STAGE_ASK_KEY, STAGE_KEY, TAPPED_CONTROL, filesOnStage, stageAsk, stageRoute, tableOnStage, tappedBox } = await import("../../src/components/mercbot/stage.js");
const { default: MercbotStageHost } = await import("../../src/components/mercbot/MercbotStageHost.vue");
const { default: MercbotPageView } = await import("../../src/components/mercbot/MercbotPageView.vue");
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
const { useAppFrames } = await import("../../src/components/apps/useAppFrames.js");
const { useAmazingStage } = await import("../../src/components/mercbot/useAmazingStage.js");

afterEach(() => {
  moves.played.length = 0;
  moves.flights.length = 0;
  moves.noted.length = 0;
});

const strip = (html) => html.replace(/ data-v-[0-9a-f]+(="")?/gu, "").replaceAll("&#39;", "'");
const words = (html) => strip(html).replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const BUBBLE = { left: 20, top: 500, width: 48, height: 48 };

/** The shell's places for cards, with its layers (amazing mode, or Classic with `amazing` false). */
function shellPlaces({ amazing = true } = {}) {
  const layers = createLayerStack({ history: NO_LAYER_HISTORY, on: () => amazing, defer: (work) => work() });
  return { ...createCardPlaces(shallowRef("#chat"), () => amazing), layers };
}

/**
 * The stage mounted over the chat with the shell's `places`, as the shell would draw it with `state` (open, screen,
 * title, from): its own setup and what it said. The tests compile components for the server, so it draws nothing here:
 * its surface and Mercbot's place in its corner are stand-ins, set as the page would set them.
 */
function mountStage(places, state) {
  const said = [];
  let stage = null;
  const mounted = bareMount({
    setup() {
      provide(CHAT_CARD_HOST_KEY, places);
      return () => h(MercbotStage, {
        ...state,
        onClose: () => said.push("close"),
        onAsk: (asked) => said.push(asked),
        ref: (found) => { if (found) stage = found.$; }
      });
    }
  });
  stage.setupState.surface = { tag: "section" };
  stage.setupState.corner = { tag: "button" };
  return { stage: () => stage.setupState, said, unmount: mounted.unmount };
}

/** `child` on the stage, drawn on the server with the shell's `places` after `drive` had the stage's setup. */
async function drawn(places, child, { drive = () => {}, open = true } = {}) {
  const app = createSSRApp({ render: () => h(MercbotStage, { open, screen: "files" }, { default: child }) });
  app.provide(CHAT_CARD_HOST_KEY, places);
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ serverPrefetch() { if (this.$.type === MercbotStage) drive(this.$.setupState); } });
  const context = {};
  const html = strip(await renderToString(app, context));
  return { html, teleports: Object.fromEntries(Object.entries(context.teleports || {}).map(([to, shown]) => [to, words(shown)])) };
}

describe("the stage's tray", () => {
  it("is put on the shell's places while the stage is out, and taken off as it's put away", async () => {
    const places = shellPlaces();
    const state = reactive({ open: true, screen: "apps", from: null });
    const { stage } = mountStage(places, state);
    stage().placeTray("#stage-tray");
    const out = places.element.value;
    state.open = false;
    await nextTick();
    expect([out, places.element.value, stage().trayElement]).toEqual(["#stage-tray", "#chat", null]);
  });

  it("takes a form opened inside the stage, as a card", async () => {
    const places = shellPlaces();
    // The server sets no refs: the stage's tray is put on the places as the page would, by its ref function.
    const first = await drawn(places, () => null, { drive: (setup) => setup.placeTray("#stage-tray") });
    const framed = await drawn(places, () => h(MercbotDialogFrame, { open: true, title: "New folder" }, { default: () => "Its name" }));
    const confirmed = await drawn(places, () => h(MercbotConfirmDialog, { modelValue: true, title: "Let more people see it?", text: "Everyone in the room will see it." }));
    expect([first.html.includes("mb-stage__cards"), framed.teleports, confirmed.teleports, framed.html.includes('role="dialog"')]).toEqual([
      true,
      { "#stage-tray": "New folder Its name" },
      { "#stage-tray": expect.stringContaining("Let more people see it? Everyone in the room will see it.") },
      false
    ]);
  });
});

describe("what goes on the stage", () => {
  // BotApp Center, My data and the file browser are the existing screens, unchanged: their forms come up on the shared
  // frame (or the shared confirm, on it), so on the stage they are cards in its tray, never a dialog of their own.
  it.each([
    ["BotApp Center", "../../src/components/apps/AppsHome.vue"],
    ["My data's table", "../../src/components/apps/AppsTable.vue"],
    ["the file browser", "../../src/components/files/FileBrowser.vue"]
  ])("%s opens its forms only on the shared frame", (_name, file) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect([/<v-dialog|<VDialog/u.test(source), /<Mercbot(DialogFrame|ConfirmDialog)\b/u.test(source)]).toEqual([false, true]);
  });

  it("gives a screen read from the address what the stage opened it on", () => {
    const route = { path: "/w/home", params: { workspaceSlug: "home" }, query: { chat: "4" } };
    expect(stageRoute(route, { params: { table: "contacts" } })).toEqual({ path: "/w/home", params: { workspaceSlug: "home", table: "contacts" }, query: { chat: "4" } });
  });
});

describe("Mercbot in the stage's corner", () => {
  it("flies there as the stage comes out, and is noted there as it's put away, to fly back", async () => {
    const state = reactive({ open: true, screen: "apps", from: BUBBLE });
    mountStage(shellPlaces(), state);
    await nextTick();
    const flewIn = moves.flights.length;
    state.open = false;
    await nextTick();
    expect([flewIn, moves.noted.length]).toEqual([1, 1]);
  });

  it("asks about what's on the stage when tapped", () => {
    const { stage, said } = mountStage(shellPlaces(), { open: true, screen: "data", title: "Contacts" });
    stage().ask();
    expect(said).toEqual([{ screen: "data", title: "Contacts", line: stageAsk("data", "Contacts").line }]);
  });

  it("names what it asks about", () => {
    expect([stageAsk("apps", "").line, stageAsk("page", "Plan").line, stageAsk("files", "").label]).toEqual([
      "About BotApp Center: ",
      "About Plan: ",
      "Ask Mercbot about Files"
    ]);
  });
});

describe("putting the stage away", () => {
  it("is a stage layer, so the topmost close puts it away, a card in its tray first", () => {
    const places = shellPlaces();
    const { said } = mountStage(places, { open: true, screen: "files" });
    const cardClosed = [];
    places.layers.open({ kind: "card", close: () => cardClosed.push("card") });
    const kinds = places.layers.kinds();
    places.layers.closeTop();
    const afterCard = [...said];
    places.layers.closeTop();
    expect([kinds, cardClosed, afterCard, said]).toEqual([["card", "stage"], ["card"], [], ["close"]]);
  });

  it("is under a peek: Back closes the peek first, then the stage", () => {
    const places = shellPlaces();
    const closed = [];
    const { said } = mountStage(places, { open: true, screen: "apps" });
    places.layers.open({ kind: "peek", close: () => closed.push("peek") });
    places.layers.popped(1);
    const first = [...closed, ...said];
    places.layers.popped(0);
    expect([first, [...closed, ...said]]).toEqual([["peek"], ["peek", "close"]]);
  });

  it("is what its × asks for", () => {
    const { stage, said } = mountStage(shellPlaces(), { open: true, screen: "apps" });
    stage().putAway();
    expect(said).toEqual(["close"]);
  });

  it("shrinks it back to where it grew from, and hides it only once that has played", async () => {
    const state = reactive({ open: true, screen: "apps", from: BUBBLE });
    const { stage } = mountStage(shellPlaces(), state);
    await nextTick();
    const grew = moves.played.map((move) => [move.from, move.reversed]);
    state.open = false;
    await nextTick();
    const during = stage().shown;
    moves.played.at(-1).finish();
    expect([grew, moves.played.at(-1).reversed, during, stage().shown]).toEqual([[[BUBBLE, false]], true, true, false]);
  });

  it("keeps itself drawn while it's away, and comes out again as it was", async () => {
    const state = reactive({ open: true, screen: "apps", from: null });
    const places = shellPlaces();
    const { stage } = mountStage(places, state);
    state.open = false;
    await nextTick();
    const away = [stage().opened, stage().shown, places.layers.kinds()];
    state.open = true;
    await nextTick();
    expect([away, stage().opened, stage().shown, places.layers.kinds()]).toEqual([[true, false, []], true, true, ["stage"]]);
  });

  it("draws what's on it out of sight while it's away, rather than dropping it", async () => {
    const { html } = await drawn(shellPlaces(), () => h("p", "Contacts, page 3"), { drive: (setup) => { setup.shown = false; } });
    expect([/class="mb-stage mb-stage--away"[^>]*aria-hidden="true"/u.test(html), words(html).includes("Contacts, page 3")]).toEqual([true, true]);
  });

  it("draws nothing until it first comes out", async () => {
    const { html } = await drawn(shellPlaces(), () => h("p", "Contacts"), { open: false });
    expect(words(html)).toBe("");
  });
});

describe("the stage in Classic", () => {
  it("has no tray and is no layer: forms on it are dialogs, as everywhere in Classic", async () => {
    const places = shellPlaces({ amazing: false });
    const { stage } = mountStage(places, { open: true, screen: "apps" });
    const ssr = createSSRApp({ render: () => h(MercbotDialogFrame, { open: true, title: "New folder" }, { default: () => "Its name" }) });
    ssr.provide(CHAT_CARD_HOST_KEY, places);
    ssr.config.warnHandler = () => {};
    ssr.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(ssr, {});
    expect([stage().trayElement, places.element.value, places.layers.kinds(), html.includes('role="dialog"')]).toEqual([null, null, [], true]);
  });
});

/** `component` drawn on the server with `props` and the shell's `places` (amazing mode): its HTML. */
async function drawnAlone(component, props, places = shellPlaces()) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.provide(CHAT_CARD_HOST_KEY, places);
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return strip(await renderToString(app, {}));
}

describe("the shell's screens on the stage (plan item 22)", () => {
  it("names a table and a chat's files as the stage opens them", () => {
    const kitchen = { id: "9", title: "Kitchen" };
    expect([tableOnStage({ key: "orders", label: "Orders" }), filesOnStage(kitchen), filesOnStage(null)]).toEqual([
      { kind: "data", title: "Orders", params: { table: "orders" } },
      { kind: "files", key: "files:9", props: { chat: kitchen } },
      { kind: "files", key: "files:", props: { chat: null } }
    ]);
  });

  it("grows from the control that was tapped, and from nowhere when nothing was", () => {
    const tile = { getBoundingClientRect: () => ({ left: 4, top: 5, width: 88, height: 90, right: 92, bottom: 95 }) };
    expect([tappedBox(tile), tappedBox(null), TAPPED_CONTROL.includes("[role='menuitem']")]).toEqual([{ left: 4, top: 5, width: 88, height: 90 }, null, true]);
  });

  it("grows from a tap for 1.5 s after it, and from nowhere once the tap is older", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const listeners = {};
    vi.stubGlobal("Element", class {});
    vi.stubGlobal("document", { addEventListener: (type, listener) => { listeners[type] = listener; }, removeEventListener: () => {} });
    const box = { left: 4, top: 5, width: 88, height: 90 };
    const tile = Object.assign(new globalThis.Element(), { closest: () => tile, getBoundingClientRect: () => box });
    let shell = null;
    const host = bareMount({
      setup() {
        shell = useAmazingStage({
          amazing: shallowRef(true), chats: shallowRef([]), currentChatId: () => "1", page: shallowRef(null), closePage: () => {}, live: shallowRef(null),
          minimiseLive: () => {}, draft: shallowRef(""), focusComposer: () => {}, appShown: () => ""
        });
        return () => null;
      }
    });
    const screen = tableOnStage({ key: "orders", label: "Orders" });
    const grewFrom = [];
    listeners.click({ target: tile });
    vi.advanceTimersByTime(1499);
    shell.putOnStage(screen);
    grewFrom.push(shell.stage.value.from);
    listeners.click({ target: tile });
    vi.advanceTimersByTime(1500);
    shell.putOnStage(screen);
    grewFrom.push(shell.stage.value.from);
    host.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    expect(grewFrom).toEqual([box, null]);
  });

  it("lets a screen on it put another on it in its place", async () => {
    const put = [];
    let stage = null;
    const Screen = { setup() { stage = inject(STAGE_KEY, null); return () => null; } };
    const app = createSSRApp({ render: () => h(MercbotStageHost, { open: true, screen: { kind: "page", title: "Plan" }, onPut: (screen) => put.push(screen) }, { default: () => h(Screen) }) });
    app.provide(CHAT_CARD_HOST_KEY, shellPlaces());
    app.config.warnHandler = () => {};
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    await renderToString(app, {});
    stage.open(tableOnStage({ key: "orders", label: "Orders" }));
    expect(put).toEqual([{ kind: "data", title: "Orders", params: { table: "orders" } }]);
  });

  it("draws the place the live view comes onto, so it moves there rather than starting again", async () => {
    const html = await drawnAlone(MercbotStageHost, { open: true, screen: { kind: "live" } });
    expect(html.includes('id="mb-stage-screen"')).toBe(true);
  });
});

describe("an app on the stage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("brings its own header, so the stage draws no bar of its own over it: one ×, one title", async () => {
    const study = await drawnAlone(MercbotStageHost, { open: true, screen: { kind: "app", title: "Study", key: "app:study" } });
    const page = await drawnAlone(MercbotStageHost, { open: true, screen: { kind: "page", title: "Plan" } });
    expect([study.includes("mb-stage__bar"), study.includes("Put Study away"), study.includes('aria-label="Study"'), page.includes("mb-stage__bar")]).toEqual([false, false, true, true]);
  });

  it("has its header's close put the stage away, the app still open, never close it", () => {
    let hear = null;
    vi.stubGlobal("window", { location: { origin: "https://mercbot.test" }, addEventListener: (type, listener) => { if (type === "message") hear = listener; }, removeEventListener() {} });
    const said = [];
    const frame = {};
    const host = bareMount({
      setup() {
        const { keepFrame } = useAppFrames({ apps: [{ slug: "study", name: "Study", path: "/apps/study" }], live: ["study"], homeBase: "/w/home" }, { on: "layer", emit: (...told) => said.push(told) });
        keepFrame("study")({ contentWindow: frame });
        return () => null;
      }
    });
    hear({ origin: "https://mercbot.test", source: frame, data: { source: "mercbot-app", action: "close" } });
    expect(said).toEqual([["hide", "study"]]);
    host.unmount();
  });
});

describe("an app's frame on the stage", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The frames for Study `on` "layer" or beside the chats (""), on the stage while `onStage()`, hearing Study's own messages: what they told the page. */
  function frames(on, onStage = () => false) {
    let hear = null;
    vi.stubGlobal("window", { location: { origin: "https://mercbot.test" }, addEventListener: (type, listener) => { if (type === "message") hear = listener; }, removeEventListener() {} });
    const said = [];
    const frame = {};
    let made = null;
    const host = bareMount({
      setup() {
        made = useAppFrames({ apps: [{ slug: "study", name: "Study", path: "/apps/study" }], live: ["study"], homeBase: "/w/home" }, { on, onStage, emit: (...told) => said.push(told) });
        made.keepFrame("study")({ contentWindow: frame });
        return () => null;
      }
    });
    const tell = (data) => hear({ origin: "https://mercbot.test", source: frame, data: { source: "mercbot-app", ...data } });
    return { said, tell, sources: made.sources, unmount: host.unmount };
  }

  it("is told it's on the stage, and made again there as the layer's frames move onto it", async () => {
    const staged = shallowRef(false);
    const { sources, unmount } = frames("layer", () => staged.value);
    const before = sources.study;
    staged.value = true;
    await nextTick();
    expect([before, sources.study]).toEqual(["/w/home/apps/study?in=panel&on=layer", "/w/home/apps/study?in=panel&on=stage"]);
    unmount();
  });

  it("puts the stage away from its header's close, and asks Mercbot about it from his corner there", () => {
    const { said, tell, unmount } = frames("layer", () => true);
    tell({ action: "close" });
    tell({ action: "close", ask: true });
    expect(said).toEqual([["hide", "study"], ["ask", "study"]]);
    unmount();
  });

  it("above the bar or beside the chats, never asks: a close is a close there, as before", () => {
    const layer = frames("layer");
    layer.tell({ action: "close", ask: true });
    const beside = frames("");
    beside.tell({ action: "close", ask: true });
    expect([layer.said, beside.said]).toEqual([[["hide", "study"]], [["close", "study"]]]);
    layer.unmount();
    beside.unmount();
  });
});

describe("Mercbot asked from an app's header on the stage", () => {
  afterEach(() => {
    delete globalThis.document;
  });

  it("asks about the app on the stage as his corner on the stage's bar does: the stage put away, the composer started", () => {
    globalThis.document = { addEventListener: () => {}, removeEventListener: () => {} };
    const shown = shallowRef({ slug: "study", name: "Study" });
    const draft = shallowRef("");
    const calls = [];
    let asked = null;
    const Child = { setup() { asked = inject(STAGE_ASK_KEY, null); return () => null; } };
    const host = bareMount({
      setup() {
        useAmazingStage({
          amazing: shallowRef(true), chats: shallowRef([]), currentChatId: () => "1", page: shallowRef(null), closePage: () => {}, live: shallowRef(null), minimiseLive: () => {},
          draft, focusComposer: () => calls.push("focus"), appShown: () => shown.value?.slug || "",
          app: { shown: () => shown.value, hide: () => { calls.push("hide"); shown.value = null; } }
        });
        return () => h(Child);
      }
    });
    asked();
    expect([calls, draft.value]).toEqual([["hide", "focus"], "About Study: "]);
    host.unmount();
  });
});

describe("BotApp Center on the stage", () => {
  /** AppsHome mounted on the stage (or, `staged` false, on its own page): its setup, and what it put on the stage. */
  function mountApps({ staged = true } = {}) {
    const put = [];
    let home = null;
    const mounted = bareMount({
      setup() {
        if (staged) provide(STAGE_KEY, { on: true, open: (screen) => put.push(screen) });
        return () => h(AppsHome, { ref: (found) => { if (found) home = found.$; } });
      }
    });
    return { home: () => home.setupState, put, unmount: mounted.unmount };
  }
  afterEach(() => {
    address.route.query = { chat: "4" };
    address.pushed.length = 0;
    address.exits.length = 0;
  });

  it("keeps its tab to itself, leaving the chat's address as it is", async () => {
    const { home, unmount } = mountApps();
    await promiseSteps();
    home().tab = "data";
    await promiseSteps();
    const shown = [home().tab, home().state.tables.map((table) => table.key)];
    unmount();
    expect([shown, address.route.query]).toEqual([["data", ["orders"]], { chat: "4" }]);
  });

  it("opens a table of My data on the stage, never going to its page, and claims no way out of the apps area", async () => {
    const { home, put, unmount } = mountApps();
    await promiseSteps();
    home().openTable({ key: "orders", label: "Orders" });
    unmount();
    expect([put, address.pushed, address.exits]).toEqual([[{ kind: "data", title: "Orders", params: { table: "orders" } }], [], [false]]);
  });

  it("on its own page writes its tab in the address and goes to a table's page, as before", async () => {
    const { home, put, unmount } = mountApps({ staged: false });
    await promiseSteps();
    home().tab = "data";
    home().openTable({ key: "orders", label: "Orders" });
    unmount();
    expect([address.route.query, address.pushed, put, address.exits]).toEqual([{ chat: "4", tab: "data" }, ["/apps/data/orders"], [], [true]]);
  });
});

describe("a page and the live view on the stage", () => {
  const page = { botId: "7", path: "/files/chat/plan.html", title: "Plan" };

  it("the page shows no title or close of its own under the stage's, and no tray: the stage's is its", async () => {
    const [own, staged] = [await drawnAlone(MercbotPageView, page), await drawnAlone(MercbotPageView, { ...page, staged: true })];
    const parts = (html) => [/mb-page-view__chip/u.test(html), /mb-page-view__cards/u.test(html), /mb-page-view--staged/u.test(html)];
    expect([parts(own), parts(staged)]).toEqual([[true, true, false], [false, false, true]]);
  });

  // A page over the chat ends 20px above the composer's dock (the coordinator's 390px finding), its own foot set rather
  // than scrolled under it; on the stage, where no composer is under it, it ends at the stage's foot.
  it("the page ends above the composer over the chat, and at the stage's foot on it", async () => {
    const styleOf = (html) => /<[^>]*class="mb-page-view[ "][^>]*style="([^"]*)"/u.exec(html)?.[1];
    const [own, staged] = [await drawnAlone(MercbotPageView, { ...page, bottom: 96 }), await drawnAlone(MercbotPageView, { ...page, bottom: 96, staged: true })];
    expect([styleOf(own), styleOf(staged)]).toEqual(["bottom:116px;", "bottom:0;"]);
  });

  it("the live view sits in the stage rather than over the whole page, under the stage's title, and its tray is the stage's", async () => {
    const [own, staged] = [await drawnAlone(MercbotLiveView, { chatId: "9" }), await drawnAlone(MercbotLiveView, { chatId: "9", staged: true })];
    const parts = (html) => [/mb-live--staged/u.test(html), /mb-live__title/u.test(html), /Make small/u.test(html), /mb-live__cards/u.test(html)];
    expect([parts(own), parts(staged)]).toEqual([[false, true, true, true], [true, false, true, false]]);
  });
});

describe("calls over the stage", () => {
  // The call bar the panel under the stage marks to be over it (chatCallOverStage.vitest.js) is drawn above the stage.
  it("are drawn above it in amazing mode", () => {
    const zOf = (file, selector) => Number(rule(stylesOf(file), selector)["z-index"]);
    expect([zOf("MercbotChatPanel.css", ".mb-chat .mb-chat__call--over"), zOf("MercbotStage.vue", ".mb-stage")]).toEqual([20, 19]);
  });
});
