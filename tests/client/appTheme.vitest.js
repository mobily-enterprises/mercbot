import { describe, expect, it } from "vitest";
import { materialThemes } from "@jskit-ai/material-web/client";
import { Hct, MaterialDynamicColors, SchemeMonochrome, argbFromHex, hexFromArgb } from "@material/material-color-utilities";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import { theme as mercbotTheme } from "../../src/theme/index.js";
import { rendered } from "./ssrRendered.js";

// An app's look (AppTheme.vue): Material 3's scheme from the app's one colour. A colour with next to no hue, such as
// Shopping's #1C1C1C, takes Material's monochrome scheme, drawn in black, white and greys, where the tonal spot scheme
// would make a teal scheme of a grey; a colour with a hue keeps the tonal spot scheme. The look registers its theme in
// the page's Vuetify, read here as the light one.

/** The colours of the theme the look registered for `color`, in the light. */
async function registered(color) {
  let colors = null;
  await rendered(AppTheme, { theme: { color, mode: "light" } }, (setup) => {
    colors = setup.vuetify.themes.value[setup.name].colors;
  });
  return colors;
}
/** Material's monochrome scheme's `role` for `color`, in the light. */
const monochrome = (color, role) => hexFromArgb(MaterialDynamicColors[role].getArgb(new SchemeMonochrome(Hct.fromInt(argbFromHex(color)), false, 0)));
const tonalSpot = (color) => materialThemes(color, { ...mercbotTheme.colors, link: { value: mercbotTheme.colors.link, blend: false } }).light.colors;
const lower = (hex) => String(hex).toLowerCase();

describe("an app's look", () => {
  it("draws a grey colour in Material's monochrome scheme", async () => {
    const colors = await registered("#1C1C1C");
    expect([lower(colors.primary), lower(colors.surface)]).toEqual([monochrome("#1C1C1C", "primary"), monochrome("#1C1C1C", "surface")]);
  });

  it("never draws a grey colour in the tonal spot scheme's hue", async () => {
    expect(lower((await registered("#1C1C1C")).primary)).not.toBe(lower(tonalSpot("#1C1C1C").primary));
  });

  it("keeps the tonal spot scheme for a colour with a hue", async () => {
    expect(lower((await registered("#1E5BD8")).primary)).toBe(lower(tonalSpot("#1E5BD8").primary));
  });
});
