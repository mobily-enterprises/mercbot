import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotAppDock from "../../src/components/mercbot/MercbotAppDock.vue";
import MercbotAppSwitcher from "../../src/components/mercbot/MercbotAppSwitcher.vue";

// The open apps beside the chats on a computer, and over them on a phone (D-185): a tab or a bar button per open app, a
// frame for each one kept live at its last screen, and only the one on show visible.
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

describe("the computer's panel", () => {
  it("has a tab per open app, and a frame for each live one at its last screen, the one on show visible", async () => {
    const html = await render(MercbotAppDock, { apps: APPS, active: "budget", live: ["pets", "budget"], homeBase: "/w/home", width: 440 });
    expect([...html.matchAll(/data-testid="dock-tab-([a-z]+)"/gu)].map(([, slug]) => slug)).toEqual(["pets", "budget", "trips"]);
    expect(frames(html)).toEqual([
      { slug: "pets", src: "/w/home/apps/pets/visits?day=2&in=panel", hidden: true },
      { slug: "budget", src: "/w/home/apps/budget?in=panel", hidden: false }
    ]);
  });
});

describe("the computer's panel's tabs", () => {
  // A tab is a button; a close inside it can't be another one (nested buttons are invalid, and a screen reader hears one
  // control). The × is for the mouse; the keyboard closes the focused tab with Delete, and the panel's ⋮ says so.
  it("hold no button inside a tab, and say Delete closes them", async () => {
    const html = await render(MercbotAppDock, { apps: APPS, active: "pets", live: ["pets"], homeBase: "/w/home", width: 440 });
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/gu)];
    expect(tabs).toHaveLength(3);
    expect(tabs.filter(([, inside]) => inside.includes("<button"))).toEqual([]);
    expect(tabs.map(([tab]) => tab.match(/aria-keyshortcuts="([^"]*)"/u)?.[1])).toEqual(["Delete", "Delete", "Delete"]);
  });
});

describe("the phone's switcher", () => {
  it("has the chats first and then each open app; on the chats, the apps' layer is hidden", async () => {
    const html = await render(MercbotAppSwitcher, { apps: APPS, active: "", live: ["pets"], homeBase: "/w/home" });
    expect([...html.matchAll(/data-testid="switcher-([a-z]+)"/gu)].map(([, slug]) => slug)).toEqual(["chats", "pets", "budget", "trips"]);
    expect(html).toMatch(/data-testid="switcher-chats"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="switcher-chats"/u);
    expect(html).toMatch(/class="mb-switcher__layer" style="display: ?none;?"/u);
    // Its name is its own: the sidebar's navigation is "Chats", and a name that contains it is found in its place.
    const [, name] = html.match(/<nav class="mb-switcher"[^>]*aria-label="([^"]*)"/u);
    expect(name).toBe("App switcher");
  });

  it("shows the app on show over the chats, as a phone's app with its own way back", async () => {
    const html = await render(MercbotAppSwitcher, { apps: APPS, active: "pets", live: ["pets"], homeBase: "/w/home" });
    expect(frames(html)).toEqual([{ slug: "pets", src: "/w/home/apps/pets/visits?day=2&in=panel&on=phone", hidden: false }]);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Pet care\. Press and hold for more"/u);
  });
});
