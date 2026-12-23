import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_COLOURS } from "@/theme/palettes.js";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Entering a room (plan item 14): the open bot's accent (useShellTheme.js) rebuilds the whole theme's stylesheet, so a
// new one goes on once the move the change starts has landed (morph.js changeLanded), not as Mercbot flies in, where
// its garbage, collected mid-flight, took a long frame on a slow phone; as the shell opens, and with nothing moving, it
// goes on before the page is drawn. Vuetify's theme is a stand-in keeping the colours it's given; the move is the
// test's, landing when the test says.
const moves = vi.hoisted(() => ({ playing: false, land: null }));
const COLORS = { "inverse-surface": "#2E3036", "inverse-on-surface": "#F0F0F7", "surface-container-highest": "#E2E2E9" };
const themes = vi.hoisted(() => ({ value: {} }));
vi.mock("vuetify", () => ({ useTheme: () => ({ themes, change: () => {} }) }));
vi.mock("../../src/components/mercbot/morph.js", async (importOriginal) => ({
  ...(await importOriginal()),
  changeLanded: () => (moves.playing ? new Promise((land) => { moves.land = land; }) : Promise.resolve())
}));
const { useShellTheme } = await import("../../src/components/mercbot/useShellTheme.js");
const { resolveAccent } = await import("../../src/components/mercbot/accent.js");

const mounted = [];
afterEach(() => {
  for (const shell of mounted.splice(0)) shell.unmount();
  Object.assign(moves, { playing: false, land: null });
});

/**
 * The shell's theme mounted on the open bot's colour `botColor` (a ref the test changes), beside the themes JSKIT makes
 * for a home from light and dark (workspace-light and workspace-dark: light's and dark's colours, the home's primary on
 * them, which they keep); answers light's primary.
 */
function shellOn(botColor) {
  const home = (dark) => ({ colors: { ...COLORS, primary: "#1C1C1C", "on-primary": dark ? "#09305F" : "#FFFFFF" } });
  themes.value = { light: { colors: { ...COLORS } }, dark: { colors: { ...COLORS } }, "workspace-light": home(false), "workspace-dark": home(true) };
  mounted.push(bareMount({
    setup() {
      useShellTheme({ accentColor: botColor, reportFailure: () => {} });
      return () => null;
    }
  }));
  return () => themes.value.light.colors.primary;
}

const primaryOf = (botColor) => resolveAccent({ botColor, accentSetting: "bot", colors: COLORS, dark: false }).primary;

describe("the open bot's accent", () => {
  it("is on as the shell opens", () => {
    expect(shellOn(ref(BOT_COLOURS.Blue))()).toBe(primaryOf(BOT_COLOURS.Blue));
  });

  it("changes only once the move playing as it changes has landed", async () => {
    const bot = ref(BOT_COLOURS.Black);
    const primary = shellOn(bot);
    moves.playing = true;
    bot.value = BOT_COLOURS.Blue;
    await promiseSteps();
    const midFlight = primary();
    moves.land();
    await promiseSteps();
    expect([midFlight, primary()]).toEqual([primaryOf(BOT_COLOURS.Black), primaryOf(BOT_COLOURS.Blue)]);
  });

  // JSKIT makes a home's themes again from light and dark at each move between pages, rebuilding the whole stylesheet
  // when a colour they take from them has changed: entering a room changes the address as Mercbot flies in.
  it("labels the home's themes' primary as light's and dark's, so the next move between pages has nothing to change", async () => {
    const bot = ref(BOT_COLOURS.Black);
    shellOn(bot);
    bot.value = BOT_COLOURS.Blue;
    await promiseSteps();
    const label = (name) => [themes.value[name].colors.primary, themes.value[name].colors["on-primary"]];
    const onPrimaryOf = (dark) => resolveAccent({ botColor: BOT_COLOURS.Blue, accentSetting: "bot", colors: COLORS, dark }).onPrimary;
    expect([label("workspace-light"), label("workspace-dark")]).toEqual([["#1C1C1C", onPrimaryOf(false)], ["#1C1C1C", onPrimaryOf(true)]]);
  });

  it("changes before the page is drawn when nothing moves", async () => {
    const bot = ref(BOT_COLOURS.Black);
    const primary = shellOn(bot);
    bot.value = BOT_COLOURS.Blue;
    await promiseSteps();
    expect(primary()).toBe(primaryOf(BOT_COLOURS.Blue));
  });
});
