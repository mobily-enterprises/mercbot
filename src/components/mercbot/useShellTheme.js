import { ref, watch } from "vue";
import { useTheme } from "vuetify";
import { resolveAccent } from "./accent.js";
import { botsApi } from "./botsApi.js";
import { changeLanded } from "./morph.js";
import { shellPreferences } from "./shellPreferences.js";

const THEME_KEY = "jskit.themePreference";
/** The theme JSKIT makes for a home from each of Vuetify's light and dark ones, the home's own colours on it. */
const HOME_THEMES = Object.freeze({ light: "workspace-light", dark: "workspace-dark" });

function readThemePreference() {
  try {
    return window.localStorage.getItem(THEME_KEY) || "system";
  } catch {
    return "system";
  }
}

/**
 * The shell's colours: the accent follows the open bot (or the Accent setting), and the light or
 * dark theme follows the person's choice. `accentColor` is the open bot's colour and
 * `reportFailure` explains a theme that didn't save to the account.
 * @param {{ accentColor: import("vue").ComputedRef<string>, reportFailure: import("../../types.js").ReportFailure }} options
 */
export function useShellTheme({ accentColor, reportFailure }) {
  const theme = useTheme();
  const themePreference = ref(readThemePreference());

  // JSKIT's themes for a home (HOME_THEMES) copy the light and dark themes' colours, their primary aside, at each move
  // from page to page (@jskit-ai/workspaces-web), and rebuild the stylesheet when a copied colour has changed: the label
  // on the primary changes with the accent, so the next move (entering a room, which changes the address) rebuilt the
  // whole theme again as Mercbot flew in (plan item 14). The accent's label goes into them as it goes into light and
  // dark: one rebuild, and the move finds them as it would make them.
  function applyAccent() {
    const themes = theme.themes.value;
    for (const name of ["light", "dark"]) {
      const colors = themes[name].colors;
      const accent = resolveAccent({ botColor: accentColor.value, accentSetting: shellPreferences.accent, colors, dark: name === "dark" });
      colors.primary = accent.primary;
      colors["on-primary"] = accent.onPrimary;
      const home = themes[HOME_THEMES[name]];
      if (home?.colors) home.colors["on-primary"] = accent.onPrimary;
    }
  }

  // A new accent rebuilds the whole theme's stylesheet and restyles every element on the page. As the shell opens, at
  // once; after that, once the moves the change starts have landed (morph.js changeLanded): opening a room changes the
  // accent as Mercbot flies in, and the rebuild's garbage, collected mid-flight, took a long frame on a slow phone (plan
  // item 14). With no move, in the same task, before the page is drawn.
  let asked = 0;
  watch(
    [() => accentColor.value, () => shellPreferences.accent],
    () => {
      const mine = ++asked;
      if (mine === 1) applyAccent();
      else changeLanded().then(() => { if (mine === asked) applyAccent(); });
    },
    { immediate: true }
  );

  // The same setting as Settings → Preferences: applied at once, kept on the device and the account.
  function setTheme(preference) {
    themePreference.value = preference;
    try {
      window.localStorage.setItem(THEME_KEY, preference);
    } catch {
      // Storage unavailable: the account still keeps it.
    }
    const dark = preference === "dark" || (preference === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    theme.change(dark ? "dark" : "light");
    botsApi.setThemePreference(preference).catch((error) => reportFailure("The theme didn't save to your account.", error));
  }

  return { themePreference, setTheme };
}
