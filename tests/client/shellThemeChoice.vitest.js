import { computed } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The theme the person chooses (useShellTheme.js setTheme): applied at once, light or dark, "system" following the
// device's own; kept on this device and on the account, a failed save to the account said in Mercbot's words. Vuetify's
// theme and the account's route are stand-ins that note what they're told; the window's storage and colour scheme are
// stand-ins the test sets.
const world = vi.hoisted(() => ({ changed: [], saved: [], saveFailure: null }));
vi.mock("vuetify", () => ({
  useTheme: () => ({
    themes: { value: { light: { colors: {} }, dark: { colors: {} } } },
    change: (name) => world.changed.push(name)
  })
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    setThemePreference: async (preference) => {
      world.saved.push(preference);
      if (world.saveFailure) throw world.saveFailure;
      return { themePreference: preference };
    }
  }
}));
const { useShellTheme } = await import("../../src/components/mercbot/useShellTheme.js");

/** A window whose storage keeps what it's given (or refuses, `blocked`) and whose colour scheme is dark when `dark`. */
function windowWith({ stored = {}, blocked = false, dark = false } = {}) {
  const storage = {
    getItem: (key) => { if (blocked) throw new Error("The operation is insecure."); return stored[key] ?? null; },
    setItem: (key, value) => { if (blocked) throw new Error("The operation is insecure."); stored[key] = value; }
  };
  vi.stubGlobal("window", { localStorage: storage, matchMedia: (query) => ({ matches: dark && query === "(prefers-color-scheme: dark)" }) });
  return stored;
}

// Each test's shell goes once it's done, so none of its watchers hears the next test's window.
const mounted = [];
afterEach(() => {
  for (const shell of mounted.splice(0)) shell.unmount();
});

/** The shell's theme mounted, the failures it reports noted. */
function shellTheme() {
  const reported = [];
  let state = null;
  mounted.push(bareMount({
    setup() {
      state = useShellTheme({ accentColor: computed(() => ""), reportFailure: (message, error) => reported.push([message, error.message]) });
      return () => null;
    }
  }));
  return { ...state, reported };
}

beforeEach(() => Object.assign(world, { changed: [], saved: [], saveFailure: null }));

describe("the theme the person chooses", () => {
  it("starts from the choice kept on this device", () => {
    windowWith({ stored: { "jskit.themePreference": "dark" } });
    expect(shellTheme().themePreference.value).toBe("dark");
  });

  it("starts by following the device when this device keeps no choice", () => {
    windowWith();
    expect(shellTheme().themePreference.value).toBe("system");
  });

  it("starts by following the device when this device's storage is blocked", () => {
    windowWith({ blocked: true });
    expect(shellTheme().themePreference.value).toBe("system");
  });

  it("applies Dark at once, and keeps it on this device and the account", async () => {
    const stored = windowWith();
    const theme = shellTheme();
    theme.setTheme("dark");
    await promiseSteps();
    expect([world.changed, stored, world.saved, theme.themePreference.value]).toEqual([["dark"], { "jskit.themePreference": "dark" }, ["dark"], "dark"]);
  });

  it("applies Light at once", () => {
    windowWith({ dark: true });
    shellTheme().setTheme("light");
    expect(world.changed).toEqual(["light"]);
  });

  it("follows a dark device when the choice is System", () => {
    windowWith({ dark: true });
    shellTheme().setTheme("system");
    expect(world.changed).toEqual(["dark"]);
  });

  it("follows a light device when the choice is System", () => {
    windowWith({ dark: false });
    shellTheme().setTheme("system");
    expect(world.changed).toEqual(["light"]);
  });

  it("still applies and saves the choice to the account when this device's storage is blocked", async () => {
    windowWith({ blocked: true });
    const theme = shellTheme();
    theme.setTheme("dark");
    await promiseSteps();
    expect([world.changed, world.saved, theme.reported]).toEqual([["dark"], ["dark"], []]);
  });

  it("says the theme didn't save to the account when the account refused it", async () => {
    windowWith();
    world.saveFailure = Object.assign(new Error("Network request failed."), { status: 0 });
    const theme = shellTheme();
    theme.setTheme("dark");
    await promiseSteps();
    expect([world.changed, theme.reported]).toEqual([["dark"], [["The theme didn't save to your account.", "Network request failed."]]]);
  });
});
