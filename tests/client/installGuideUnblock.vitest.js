import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// How to allow notifications again once the browser was told no (D-157): a page can't ask again, so the guide gives this
// browser's own steps: the installed app's menu, an iPhone or iPad's Settings for Mercbot on its Home Screen, Safari's
// Settings, Firefox's and Chrome's (and Edge's) site controls beside the address; and says a website can't ask again.
// What the page knows of where it runs (appInstall.js's state) is a stand-in each test sets.
const install = vi.hoisted(() => ({ state: null }));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({ useAppInstall: () => ({ state: install.state, closeGuide: () => {} }) }));
// The dialog frame draws its content in place while open, as it does once open in a browser.
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", async () => {
  const { h } = await vi.importActual("vue");
  return { default: { props: ["open", "title"], setup: (props, { slots }) => () => (props.open ? h("div", [slots.default?.(), slots.actions?.()]) : null) } };
});
const { default: MercbotInstallGuide } = await import("../../src/components/mercbot/MercbotInstallGuide.vue");

/** The unblock guide where the page runs `where`: its steps and its note. */
async function guide(where) {
  install.state = reactive({ guide: "blocked", native: false, installed: false, apple: false, browser: "", ...where });
  const { html } = await rendered(MercbotInstallGuide);
  // Read as a person reads them: no space before a full stop or comma where a bold word ends.
  const read = (words) => words.replace(/ ([.,])/gu, "$1");
  return [read(wordsIn(html, /data-testid="unblock-steps"/u)[0]), read(wordsIn(html, /class="mb-app-guide__note"/u)[0])];
}
const WEBSITE = "Once notifications are blocked, a website can't ask again: only the browser can allow them.";

describe("allowing blocked notifications", () => {
  it("goes through the installed app's own menu", async () => {
    expect(await guide({ installed: true, browser: "Chrome" })).toEqual([
      "Open Mercbot's menu at the top of its window. Choose App info or Site settings. Set Notifications to Allow.", WEBSITE
    ]);
  });

  it("goes through an iPhone or iPad's Settings for Mercbot on its Home Screen", async () => {
    expect(await guide({ installed: true, apple: true, browser: "Safari" })).toEqual([
      "Open the Settings app, then Notifications. Find Mercbot and turn on Allow Notifications. Open Mercbot again.", WEBSITE
    ]);
  });

  it("goes through Safari's Settings", async () => {
    expect(await guide({ browser: "Safari" })).toEqual([
      "In Safari's menu, choose Settings, then Websites. Choose Notifications, find Mercbot and set it to Allow. Reload Mercbot", WEBSITE
    ]);
  });

  it("goes through Firefox's control beside the address, clearing Blocked", async () => {
    expect(await guide({ browser: "Firefox" })).toEqual([
      "Click the icon at the left of the address bar. Next to Notifications: Blocked, click the × to clear it. Reload Mercbot and choose Turn on.", WEBSITE
    ]);
  });

  it.each(["Chrome", "Edge"])("goes through %s's site settings beside the address", async (browser) => {
    expect(await guide({ browser })).toEqual([
      "Click the icon at the left of the address bar. Turn on Notifications, or choose Site settings and set them to Allow. Reload Mercbot", WEBSITE
    ]);
  });
});
