import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The invitation to install Mercbot (D-157): on a phone, a big section at the top of the home page for everyone,
// signed in or not, every visit, until Mercbot runs as the installed app; its one button installs as this browser can.
vi.mock("@jskit-ai/shell-web/client/components/ShellErrorHost", () => ({ default: { render: () => null } }));
const { startAppInstall, useAppInstall } = await import("../../src/components/mercbot/appInstall.js");
const { default: App } = await import("../../src/App.vue");

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/**
 * The page starting in a browser: `phone` answers the phone test (a touch screen no wider than a phone's), `standalone`
 * whether its window is the installed app's, `iosStandalone` an iPhone's own word for it. Answers the app's install
 * state, the browser's listeners by event (and the phone test's by its query) and its offer to install, if any.
 */
function startIn({ phone = true, standalone = false, iosStandalone = undefined, agent = ANDROID } = {}) {
  const listeners = {};
  const media = (query) => ({
    matches: query === "(display-mode: standalone)" ? standalone : /pointer: coarse/u.test(query) ? phone : false,
    addEventListener: (_name, listener) => {
      listeners[query] = listener;
    }
  });
  vi.stubGlobal("window", { isSecureContext: false, matchMedia: media, addEventListener: (name, listener) => {
    listeners[name] = listener;
  } });
  vi.stubGlobal("navigator", { userAgent: agent, platform: agent === IPHONE ? "iPhone" : "Linux armv8l", maxTouchPoints: 5, standalone: iosStandalone });
  startAppInstall();
  const app = useAppInstall();
  app.closeGuide();
  return { app, listeners };
}

/** The browser's offer to install (beforeinstallprompt), answered `outcome` once its sheet is shown. */
function offer(listeners, outcome = "accepted") {
  const event = { preventDefault: vi.fn(), prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome }) };
  listeners.beforeinstallprompt(event);
  return event;
}

/** The whole app at `path`, with a stand-in page there (a copy's front page at /, the home's shell inside a home). */
async function renderApp(path) {
  const app = createSSRApp(App);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { render: () => h("main", { class: "stand-in" }, "Front page") } },
      { path: "/w/:slug", component: { render: () => h("main", { class: "stand-in" }, "Shell") } }
    ]
  });
  app.use(router);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  await router.push(path);
  await router.isReady();
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[^>]*-->/gu, "");
}

/** The main content of the rendered app: what comes inside Vuetify's layout wrapper, in order. */
const content = (html) => html.slice(html.indexOf('<div class="v-application__wrap">') + '<div class="v-application__wrap">'.length);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the invitation to install, on a phone", () => {
  it("opens the home page, signed out, at its top, above the page there, with its button", async () => {
    startIn();
    vi.unstubAllGlobals();
    const html = content(await renderApp("/"));
    expect(html.startsWith('<section class="mb-install mb-install--page"')).toBe(true);
    expect(html.indexOf("Put Mercbot on your phone")).toBeLessThan(html.indexOf("Front page"));
    expect(html).toMatch(/<button type="button" class="mb-set-pill mb-set-pill--dark mb-install__button">.*Install Mercbot\s*<\/button>/u);
  });

  it("is the home page's alone: another page has none of its own from the app (the home's shell draws its own)", async () => {
    startIn();
    vi.unstubAllGlobals();
    expect(await renderApp("/w/you")).not.toContain("mb-install");
  });

  it("stays every visit until Mercbot is installed: a phone that put the old one-time banner away is invited too", () => {
    vi.stubGlobal("localStorage", { getItem: (key) => (key === "mercbot.installBanner" ? "answered" : null), setItem: vi.fn() });
    expect(startIn().app.invitesInstall.value).toBe(true);
  });

  it("is gone while Mercbot runs as the installed app, or once the browser says it was installed", async () => {
    expect(startIn({ standalone: true }).app.invitesInstall.value).toBe(false);
    expect(startIn({ agent: IPHONE, iosStandalone: true }).app.invitesInstall.value).toBe(false);
    startIn({ standalone: true });
    vi.unstubAllGlobals();
    expect(await renderApp("/")).not.toContain("mb-install");
    const { app, listeners } = startIn();
    listeners.appinstalled();
    expect(app.invitesInstall.value).toBe(false);
  });

  it("is a phone's: not on a computer, and it follows the screen as it turns or resizes", () => {
    const { app, listeners } = startIn({ phone: false });
    expect(app.invitesInstall.value).toBe(false);
    listeners["(pointer: coarse) and (max-width: 700px)"]({ matches: true });
    expect(app.invitesInstall.value).toBe(true);
  });
});

// Over an open chat the invitation is one short bar, so the conversation keeps the screen (User experience pass: the big
// section took about 310 of a phone's 844 px above the chat); it's still there every visit, with the same button (D-157).
describe("the invitation to install, over an open chat", () => {
  it("is one line with its button, not the big section", async () => {
    startIn();
    const { default: MercbotInstallSection } = await import("../../src/components/mercbot/MercbotInstallSection.vue");
    const app = createSSRApp({ render: () => h(MercbotInstallSection, { compact: true }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[^>]*-->/gu, "");
    expect(html.startsWith('<section class="mb-install mb-install--compact"')).toBe(true);
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()).toBe("Put Mercbot on your phone Install");
    expect(html).toMatch(/<button[^>]*class="mb-set-pill mb-set-pill--dark mb-install__button"[^>]*aria-label="Install Mercbot"|<button[^>]*aria-label="Install Mercbot"[^>]*class="mb-set-pill mb-set-pill--dark mb-install__button"/u);
  });
});

describe("Install Mercbot", () => {
  it("opens the browser's own sheet where it offers one, and says whether it was installed", async () => {
    const { app, listeners } = startIn();
    const given = offer(listeners);
    expect(given.preventDefault).toHaveBeenCalled();
    expect(await app.install()).toBe(true);
    expect([given.prompt.mock.calls.length, app.state.guide]).toEqual([1, ""]);
  });

  it("on an iPhone or iPad, shows Share → Add to Home Screen", async () => {
    const { app } = startIn({ agent: IPHONE });
    expect(await app.install()).toBe(false);
    expect(app.state.guide).toBe("apple");
  });

  it("where the browser offers nothing (Firefox, a private tab), shows how from the browser's menu", async () => {
    const { app } = startIn();
    expect(await app.install()).toBe(false);
    expect(app.state.guide).toBe("browser");
  });

  it("after the browser's sheet was closed without installing, shows how from the browser's menu: an offer is good once", async () => {
    const { app, listeners } = startIn();
    const given = offer(listeners, "dismissed");
    expect(await app.install()).toBe(false);
    expect(await app.install()).toBe(false);
    expect([given.prompt.mock.calls.length, app.state.guide]).toEqual([1, "browser"]);
  });

  it("where the browser won't show its sheet, shows how from the browser's menu", async () => {
    const { app, listeners } = startIn();
    offer(listeners).prompt.mockRejectedValueOnce(new Error("NotAllowedError"));
    expect(await app.install()).toBe(false);
    expect(app.state.guide).toBe("browser");
  });
});
