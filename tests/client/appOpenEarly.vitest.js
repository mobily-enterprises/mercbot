import { createSSRApp, effectScope, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotAppSwitcher from "../../src/components/mercbot/MercbotAppSwitcher.vue";
import { frameKey, useAppFrames } from "../../src/components/apps/useAppFrames.js";
import { PRESS_MS, useOpenApps } from "../../src/components/apps/useOpenApps.js";
import { usePinnedApps } from "../../src/components/apps/usePinnedApps.js";
import { useAppDock } from "../../src/components/mercbot/useAppDock.js";

// Opening a BotApp loads a whole Mercbot page in its frame (D-185, D-202). Its page starts loading as its row in the
// sidebar (or its button in the bar) is pressed, before the click, and the click shows that same frame; a press that
// isn't a click lets it go, so no frame stays for an app the person didn't open (Speed pass). The bar is rendered as
// the shell renders it, with the open apps, the apps kept loaded and the app pressed, at each moment of a press. The
// home's apps are a stand-in; the clock is the test's.
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "casa" }, path: "/w/casa" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { list: () => new Promise(() => {}) } }));

const MAIN = { button: 0, pointerType: "mouse" };
const crm = { id: "1", slug: "crm", name: "CRM", icon: "contacts", color: "teal", picture: "" };

/** The bar as the shell renders it now: whether it shows, and each frame it has, with its address and whether it's hidden. */
async function bar() {
  const dock = useAppDock({ home: "casa", router: { push: () => {} } });
  if (!dock.state.apps.length && !dock.pressed.value) return { frames: [] };
  const app = createSSRApp({
    render: () => h(MercbotAppSwitcher, {
      apps: dock.state.apps,
      active: dock.state.active,
      live: dock.live.value,
      homeBase: dock.homeBase.value,
      opening: dock.pressed.value
    })
  });
  app.use(createVuetify(createMaterialVuetifyOptions({ theme })));
  const html = await renderToString(app);
  return {
    frames: [...html.matchAll(/<iframe[^>]*>/gu)].map(([tag]) => ({
      src: tag.match(/src="([^"]*)"/u)[1].replaceAll("&amp;", "&"),
      hidden: /display: ?none/u.test(tag)
    })),
    nav: html.includes('aria-label="App switcher"')
  };
}

/** The layer's frames (useAppFrames, as the bar keeps them): each one's key and address, by slug. */
function layerFrames() {
  const dock = useAppDock({ home: "casa", router: { push: () => {} } });
  const props = {
    get apps() {
      return dock.state.apps;
    },
    get live() {
      return dock.live.value;
    },
    get homeBase() {
      return dock.homeBase.value;
    },
    get pressed() {
      return dock.pressed.value;
    }
  };
  const { framed, sources } = effectScope().run(() => useAppFrames(props, { on: "layer", emit: () => {} }));
  return () => framed.value.map((app) => ({ key: frameKey(app), src: sources[app.slug] }));
}

const sidebar = () => effectScope().run(() => usePinnedApps({ appChats: () => [] }));

describe("opening an app from the sidebar", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(1000);
    const open = useOpenApps("casa");
    for (const slug of open.state.apps.map((each) => each.slug)) open.close(slug);
    open.letGo("crm");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts the app's frame as its row is pressed, before the click, hidden, with no bar shown yet", async () => {
    expect((await bar()).frames).toEqual([]);
    sidebar().press(crm, MAIN);
    const pressed = await bar();
    // Frames whose load started before the click: 1 (0 before the Speed pass, which made it on the click).
    expect(pressed.frames).toEqual([{ src: "/w/casa/apps/crm?in=panel&on=layer", hidden: true }]);
    expect(pressed.nav).toBe(false);
  });

  it("shows on the click the frame the press started: the same key and address, so its page isn't loaded again", async () => {
    const frames = layerFrames();
    const rows = sidebar();
    rows.press(crm, MAIN);
    await nextTick();
    const before = frames();
    vi.setSystemTime(1120);
    rows.open(crm);
    await nextTick();
    expect(before).toEqual([{ key: "crm:0", src: "/w/casa/apps/crm?in=panel&on=layer" }]);
    expect(frames()).toEqual(before);
    expect((await bar()).frames).toEqual([{ src: "/w/casa/apps/crm?in=panel&on=layer", hidden: false }]);
  });

  it("keeps the same frame for an app opened with its chat, whose screen is named at the press's moment", async () => {
    const frames = layerFrames();
    const rows = sidebar();
    const unread = { ...crm, opensChat: true };
    rows.press(unread, MAIN);
    await nextTick();
    const before = frames();
    vi.setSystemTime(1150);
    rows.open(unread);
    await nextTick();
    expect(before).toEqual([{ key: "crm:1000", src: "/w/casa/apps/crm?chat=1&in=panel&on=layer" }]);
    expect(frames()).toEqual(before);
  });

  it("lets the frame go at once when the browser takes the press for a scroll", async () => {
    const rows = sidebar();
    rows.press(crm, MAIN);
    rows.letGo(crm);
    expect((await bar()).frames).toEqual([]);
  });

  it("lets the frame go when the press isn't a click within a second", async () => {
    sidebar().press(crm, MAIN);
    vi.advanceTimersByTime(PRESS_MS - 1);
    expect((await bar()).frames).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect((await bar()).frames).toEqual([]);
  });

  it("starts nothing for a right or middle press, nor for an app whose page is already loaded", async () => {
    const rows = sidebar();
    rows.press(crm, { button: 2, pointerType: "mouse" });
    rows.press(crm, { button: 1, pointerType: "mouse" });
    expect((await bar()).frames).toEqual([]);
    rows.open(crm);
    useOpenApps("casa").hide();
    const loaded = layerFrames();
    const before = loaded();
    rows.press(crm, MAIN);
    await nextTick();
    expect(useOpenApps("casa").pressing.value).toBe(null);
    expect(loaded()).toEqual(before);
  });
});

describe("showing an open app from the bar", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const open = useOpenApps("casa");
    for (const slug of open.state.apps.map((each) => each.slug)) open.close(slug);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts the frame of one whose page isn't kept loaded as its button is pressed, and the tap shows that frame", async () => {
    const open = useOpenApps("casa");
    for (const [at, slug] of ["a", "b", "c", "d", "e"].entries()) {
      vi.setSystemTime(1000 + at);
      open.open({ slug, name: slug });
    }
    open.hide();
    const frames = layerFrames();
    expect(frames().map(({ key }) => key)).toEqual(["b:0", "c:0", "d:0", "e:0"]);
    useAppDock({ home: "casa", router: { push: () => {} } }).press("a");
    await nextTick();
    const pressed = frames();
    expect(pressed.map(({ key }) => key)).toEqual(["a:0", "b:0", "c:0", "d:0", "e:0"]);
    vi.setSystemTime(2000);
    open.show("a");
    await nextTick();
    expect(frames().find(({ key }) => key === "a:0")).toEqual(pressed[0]);
  });
});
