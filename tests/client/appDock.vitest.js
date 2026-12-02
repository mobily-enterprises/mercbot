import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotAppDock from "../../src/components/mercbot/MercbotAppDock.vue";
import MercbotAppSwitcher from "../../src/components/mercbot/MercbotAppSwitcher.vue";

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

  it("shows the app on show on its own screen above it, whose own close comes back to the chats", async () => {
    const html = await bar({ active: "pets" });
    expect(frames(html)).toEqual([{ slug: "pets", src: "/w/home/apps/pets/visits?day=2&in=panel&on=layer", hidden: false }]);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Pet care\. Press and hold for more"/u);
  });

  it("on a computer, says an app can be dragged beside the chats, and closes from the mouse's × or the keyboard's Delete", async () => {
    const html = await bar({ active: "", computer: true });
    expect(html).toContain('aria-label="Budget. Drag it to the right to keep it beside the chats; right click for more"');
    const items = [...html.matchAll(/<button[^>]*data-testid="switcher-(pets|budget|trips)"[^>]*>([\s\S]*?)<\/button>/gu)];
    expect(items).toHaveLength(3);
    // The × is inside the app's button, so it isn't a button of its own (nested buttons are invalid).
    expect(items.filter(([, , inside]) => inside.includes("<button"))).toEqual([]);
    expect(items.map(([, , inside]) => /mb-switcher__close/u.test(inside))).toEqual([true, true, true]);
    expect(items.map(([tag]) => tag.match(/aria-keyshortcuts="([^"]*)"/u)?.[1])).toEqual(["Delete", "Delete", "Delete"]);
  });

  it("marks the app beside the chats, by its words and a mark, and keeps no frame of it above the bar", async () => {
    const html = await bar({ active: "", beside: "pets", computer: true });
    expect(html).toContain('aria-label="Pet care, beside the chats. Drag it to the right to keep it beside the chats; right click for more"');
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
