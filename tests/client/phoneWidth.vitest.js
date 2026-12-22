import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A phone is a window narrower than 600px, Material 3's compact width (docs/ui-style.md, section 7): there Mercbot's
// dialogs fill the screen and Settings shows one section at a time. Each screen that changes on a phone follows the
// window's width as it changes, and 600px wide is no longer a phone. The window's width is a stand-in the test sets;
// each screen is mounted closed, so it asks the server for nothing.
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => display }));
display.width = ref(1280);

const SCREENS = [
  ["MercbotDialogFrame", { open: false, title: "Rename" }],
  ["MercbotSettingsDialog", {}],
  ["MercbotAppsModal", {}],
  ["MercbotChangeTemplateDialog", { bot: { id: "7", name: "Chef" } }],
  ["MercbotNewBotDialog", {}],
  ["MercbotSettingsTemplates", {}]
];

// Each screen loaded once with the file (Settings takes most of a second the first time), so each test times only its own
// work.
const LOADED = Object.fromEntries(await Promise.all(SCREENS.map(async ([name]) => [name, (await import(`../../src/components/mercbot/${name}.vue`)).default])));

describe("a phone", () => {
  it.each(SCREENS)("is under 600px wide for %s, as the window's width changes", (name, props) => {
    const screen = LOADED[name];
    display.width.value = 599;
    const mounted = bareMount(screen, props);
    const seen = [mounted.setup.phone];
    display.width.value = 600;
    seen.push(mounted.setup.phone);
    display.width.value = 360;
    seen.push(mounted.setup.phone);
    mounted.unmount();
    expect(seen).toEqual([true, false, true]);
  });
});
