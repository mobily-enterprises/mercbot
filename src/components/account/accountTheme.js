import { computed } from "vue";
import { useTheme } from "vuetify";
import { resolveWorkspaceThemePalette } from "@jskit-ai/workspaces-core/shared/settings";
import { config } from "../../../config/public.js";

/**
 * Your account's colours in one scheme, the home's look (docs/ui-style.md, section 1): JSKIT themes a home from its
 * colours (config/public.js `workspaceSettings`: a near-black or near-white primary, white surfaces, a grey
 * surface-variant and secondary) only inside a home, so outside one the page would wear the seed's scheme, blue and
 * lavender. On the primary, the label the home shows on it with no bot open: the scheme's inverse-on-surface.
 * @param {{ base: Record<string, string>, dark: boolean }} options `base` is the scheme's colours
 */
export function accountThemeColors({ base, dark }) {
  const home = resolveWorkspaceThemePalette(config.workspaceSettings.defaults, { mode: dark ? "dark" : "light" });
  return {
    ...base,
    primary: home.color,
    "on-primary": base["inverse-on-surface"],
    secondary: home.secondaryColor,
    surface: home.surfaceColor,
    "surface-variant": home.surfaceVariantColor,
    // A person's initials in the header, with no picture, sit on primary-container: neutral, as the home draws them.
    "primary-container": base["surface-container-highest"],
    "on-primary-container": base["on-surface-variant"]
  };
}

/**
 * Registers Your account's light and dark themes with Vuetify and names the one to wear, the person's light or dark.
 * The page wraps itself in it, so it looks the same on a fresh load as when reached from a home, whose shell changes
 * the global theme's accent as it goes. The shell changes only the primary and its label, which the page sets itself,
 * so the themes never change: they are registered once, as a page is mounted at each visit and Vuetify works out every
 * theme again whenever one is set.
 */
export function useAccountTheme() {
  const vuetify = useTheme();
  for (const mode of ["light", "dark"]) {
    if (vuetify.themes.value[`mercbot-account-${mode}`]) continue;
    const base = vuetify.themes.value[mode];
    vuetify.themes.value[`mercbot-account-${mode}`] = {
      dark: mode === "dark",
      colors: accountThemeColors({ base: base.colors, dark: mode === "dark" }),
      variables: base.variables
    };
  }
  return { themeName: computed(() => `mercbot-account-${vuetify.global.current.value.dark ? "dark" : "light"}`) };
}
