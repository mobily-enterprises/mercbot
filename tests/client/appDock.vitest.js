import { createSSRApp, effectScope, h, nextTick, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotAppDock from "../../src/components/mercbot/MercbotAppDock.vue";
import MercbotAppSwitcher from "../../src/components/mercbot/MercbotAppSwitcher.vue";
import { useAppFrames } from "../../src/components/apps/useAppFrames.js";
import { backToBar, besideChats, noApps, opened, told } from "../../src/components/apps/useOpenApps.js";

// The open apps (D-185, D-202): a bar at the foot of the page on a phone and a computer alike, the chats first, with the
// app on show above it on its own screen; on a computer one app kept beside the chats in a panel of its own. A frame for
// each one kept live at its last screen, and only the one on show visible.
const APPS = [
  { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets/visits?day=2", usedAt: 3 },
  { slug: "budget", name: "Budget", icon: "savings", color: "amber", picture: "", path: "/apps/budget", usedAt: 2 },
  { slug: "trips", name: "Trips", icon: "flight", color: "blue", picture: "", path: "/apps/trips", usedAt: 1 }
];

async function render(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify(createMaterialVuetifyOptions({ theme })));
  return renderToString(app);
}

const frames = (html) => [...html.matchAll(/<iframe[^>]*data-testid="[a-z]+-frame-([a-z]+)"[^>]*>/gu)]
  .map(([tag, slug]) => ({ slug, src: tag.match(/src="([^"]*)"/u)[1].replaceAll("&amp;", "&"), hidden: /display: ?none/u.test(tag) }));
const bar = (props) => render(MercbotAppSwitcher, { apps: APPS, live: ["pets"], homeBase: "/w/home", ...props });

describe("the bar of open apps", () => {
  it("has the chats first and then each open app; on the chats, the apps' layer is hidden", async () => {
    const html = await bar({ active: "" });
    expect([...html.matchAll(/data-testid="switcher-([a-z]+)"/gu)].map(([, slug]) => slug)).toEqual(["chats", "pets", "budget", "trips"]);
    expect(html).toMatch(/data-testid="switcher-chats"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="switcher-chats"/u);
    expect(html).toMatch(/class="mb-switcher__layer" style="display: ?none;?"/u);
    // Its name is its own: the sidebar's navigation is "Chats", and a name that contains it is found in its place.
    const [, name] = html.match(/<nav class="mb-switcher"[^>]*aria-label="([^"]*)"/u);
    expect(name).toBe("App switcher");
  });

  it("names the chats' button as having news when another chat has some, not by its dot alone", async () => {
    const label = (html) => html.match(/<button[^>]*aria-label="([^"]*)"[^>]*data-testid="switcher-chats"/u)?.[1];
    expect(label(await bar({ active: "", otherNews: true }))).toBe("Chats, new messages");
    expect(label(await bar({ active: "" }))).toBe("Chats");
  });

  it("shows the app on show on its own screen above it, whose own close comes back to the chats", async () => {
    const html = await bar({ active: "pets" });
    expect(frames(html)).toEqual([{ slug: "pets", src: "/w/home/apps/pets/visits?day=2&in=panel&on=layer", hidden: false }]);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Pet care\. Press and hold for more"/u);
  });

  /** The bar on a computer with no app on show, drawn once for the checks that read it; each app's button and inside. */
  let onComputer = null;
  const computerBar = () => (onComputer ??= bar({ active: "", computer: true }));
  const computerApps = async () => [...(await computerBar()).matchAll(/<button[^>]*data-testid="switcher-(pets|budget|trips)"[^>]*>([\s\S]*?)<\/button>/gu)];

  it("on a computer, says an app can be dragged beside the chats", async () => {
    expect(await computerBar()).toContain('aria-label="Budget. Drag it to the right to keep it beside the chats; right click or Shift+F10 for more"');
  });

  it("on a computer, names the keys an app takes: Shift+F10 for its menu, as a right click, and Delete to close it", async () => {
    expect((await computerApps()).map(([tag]) => tag.match(/aria-keyshortcuts="([^"]*)"/u)?.[1])).toEqual(["Delete Shift+F10", "Delete Shift+F10", "Delete Shift+F10"]);
  });

  it("on a computer, closes an app from the mouse's ×, inside the app's button and not a button of its own", async () => {
    const items = await computerApps();
    expect(items.map(([, slug]) => slug)).toEqual(["pets", "budget", "trips"]);
    // The × is inside the app's button, so it isn't a button of its own (nested buttons are invalid).
    expect(items.filter(([, , inside]) => inside.includes("<button"))).toEqual([]);
    expect(items.map(([, , inside]) => /mb-switcher__close/u.test(inside))).toEqual([true, true, true]);
  });

  it("marks the app beside the chats, by its words and a mark, and keeps no frame of it above the bar", async () => {
    const html = await bar({ active: "", beside: "pets", computer: true });
    // Already beside the chats, it isn't told to go there.
    expect(html).toContain('aria-label="Pet care, beside the chats. Right click or Shift+F10 for more"');
    expect(html.match(/mb-switcher__beside/gu)).toHaveLength(1);
    expect(frames(html)).toEqual([]);
  });

  it("leaves the app beside the chats in view while another is on show", async () => {
    const html = await bar({ active: "budget", beside: "pets", computer: true, besideWidth: 420 });
    expect(html).toMatch(/class="mb-switcher__layer" style="right: ?420px;?"/u);
    expect(await bar({ active: "budget", computer: true })).toMatch(/class="mb-switcher__layer"(?! style="right)/u);
  });

  it("says it takes an app dragged back down from beside the chats", async () => {
    expect(await bar({ active: "", computer: true, receiving: true })).toContain("Drop here to put it back in the bar");
    expect(await bar({ active: "", computer: true })).not.toContain("Drop here to put it back in the bar");
  });
});

describe("the app beside the chats (a computer's)", () => {
  it("is one app, its frame at its last screen, named in its header with Back to the bar, and no tabs", async () => {
    const html = await render(MercbotAppDock, { app: APPS[0], homeBase: "/w/home", width: 440 });
    expect(frames(html)).toEqual([{ slug: "pets", src: "/w/home/apps/pets/visits?day=2&in=panel", hidden: false }]);
    expect(html).toContain('aria-label="Pet care, beside the chats"');
    expect(html).toMatch(/aria-label="Back to the bar"/u);
    expect(html).not.toContain('role="tab"');
  });
});

// The frames hear their apps' messages on the page's window, which the client tests don't have.
const page = () => ({ location: { origin: "https://mercbot.test" }, addEventListener() {}, removeEventListener() {} });

describe("the open apps' frames", () => {
  beforeEach(() => vi.stubGlobal("window", page()));

  // The layer's frames, as the bar gives them: every open app but the one beside the chats.
  const layer = (state) => useAppFrames({
    get apps() { return state.value.apps.filter((app) => app.slug !== state.value.beside); },
    live: ["crm"],
    homeBase: "/w/home"
  }, { on: "layer", emit: () => {} });

  it("reopen an app back in the bar from beside the chats at its last screen", async () => {
    const state = reactive({ value: opened(noApps(), { slug: "crm", name: "CRM" }, 1) });
    const scope = effectScope();
    const { sources } = scope.run(() => layer(state));
    expect(sources.crm).toBe("/w/home/apps/crm?in=panel&on=layer");
    state.value = besideChats(state.value, "crm");
    await nextTick();
    state.value = told(state.value, "crm", { path: "/apps/crm/deal/7" });
    await nextTick();
    state.value = backToBar(state.value);
    await nextTick();
    expect(sources.crm).toBe("/w/home/apps/crm/deal/7?in=panel&on=layer");
    scope.stop();
  });

  it("show the screen an open app is opened again at (a draft's Preview, a page's doorway)", async () => {
    const state = reactive({ value: opened(noApps(), { slug: "crm", name: "CRM" }, 1) });
    const scope = effectScope();
    const { sources } = scope.run(() => layer(state));
    state.value = told(state.value, "crm", { path: "/apps/crm/deal/7" });
    await nextTick();
    expect(sources.crm, "the app moves itself on: its frame isn't loaded again").toBe("/w/home/apps/crm?in=panel&on=layer");
    state.value = opened(state.value, { slug: "crm" }, 2, "/apps/crm?version=draft");
    await nextTick();
    expect(sources.crm).toBe("/w/home/apps/crm?version=draft&in=panel&on=layer");
    state.value = opened(state.value, { slug: "crm" }, 3);
    await nextTick();
    expect(sources.crm, "opened again with no screen named, it stays where it is").toBe("/w/home/apps/crm?version=draft&in=panel&on=layer");
    scope.stop();
  });
});
