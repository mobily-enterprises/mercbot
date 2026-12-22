import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, elements, rendered } from "./ssrRendered.js";

// BotApp Center's Look tab (D-35, D-140): owners and admins choose the home's time zone, saved as it's chosen, and save
// the apps' look, which Save sends only once it changed and checkTheme finds nothing wrong; anyone else sees it, every
// control unavailable, with who can change it. The look routes are stand-ins: what they answer is set per test, and
// what was sent is noted. The tab reads the look as it's shown (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsLook" && globalThis.__ssrLook ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const server = vi.hoisted(() => ({ canManage: true, sent: [], refusal: null }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_SWATCHES: ["#1E5BD8", "#0B8043"] }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    theme: async () => ({ theme: { color: "#1E5BD8", mode: "light", font: "system", corners: "soft", density: "comfortable", logo: null }, timeZone: "Europe/Rome", canManage: server.canManage }),
    setTimeZone: async (timeZone) => {
      server.sent.push(["setTimeZone", timeZone]);
      if (server.refusal) throw server.refusal;
      return { timeZone };
    },
    setTheme: async (theme) => {
      server.sent.push(["setTheme", theme]);
      if (server.refusal) throw server.refusal;
      return { theme };
    }
  }
}));
const { default: AppsLook } = await import("../../src/components/apps/AppsLook.vue");

/** The Look tab, its look read: what it said, and what was sent. */
async function lookTab(refusal = null) {
  Object.assign(server, { canManage: true, sent: [], refusal });
  const said = [];
  const tab = bareMount(AppsLook, { onNotify: (text, colour) => said.push([text, colour]) });
  await promiseSteps();
  return { tab, said };
}

describe("the Look tab's time zone", () => {
  it("saves the zone chosen, and says \"today\" in the home's apps is now that zone's", async () => {
    const { tab, said } = await lookTab();
    await tab.setup.chooseZone("America/New_York");
    expect([server.sent, said, tab.setup.timeZone]).toEqual([
      [["setTimeZone", "America/New_York"]],
      [["Saved. \"Today\" in this home's apps is now America/New York's.", undefined]],
      "America/New_York"
    ]);
    tab.unmount();
  });

  it("sends nothing when the zone chosen is the one it already has", async () => {
    const { tab, said } = await lookTab();
    await tab.setup.chooseZone("Europe/Rome");
    await tab.setup.chooseZone("");
    expect([server.sent, said]).toEqual([[], []]);
    tab.unmount();
  });

  it("says the server's own words, in the error colour, when it refused the zone, and keeps the one it had", async () => {
    const { tab, said } = await lookTab(Object.assign(new Error("Only the home's owners and admins can change it."), { status: 403 }));
    await tab.setup.chooseZone("America/New_York");
    expect([said, tab.setup.timeZone]).toEqual([[["Only the home's owners and admins can change it.", "error"]], "Europe/Rome"]);
    tab.unmount();
  });

  it("says that couldn't be saved, in the error colour, when the server failed", async () => {
    const { tab, said } = await lookTab(Object.assign(new Error("Request failed with status 502."), { status: 502 }));
    await tab.setup.chooseZone("America/New_York");
    expect(said).toEqual([["That couldn't be saved. Something went wrong on Mercbot's side. Try again.", "error"]]);
    tab.unmount();
  });
});

// A home's zone is UTC until an owner or admin chooses one (homeZone.js), which the browser's list of zones leaves out:
// the field shows it as a zone of its list. Typing in the field searches afresh, the zone it has shown as its
// placeholder, rather than after the zone's name ("UTCPerth", which matches nothing).
describe("the Look tab's time zone field", () => {
  it("lists UTC first, as a home's zone is until one is chosen, then every zone the browser knows", async () => {
    const { tab } = await lookTab();
    expect([tab.setup.ZONES[0], tab.setup.ZONES.length, tab.setup.ZONES.find((zone) => zone.value === "Australia/Perth")]).toEqual([
      { value: "UTC", title: "UTC" },
      Intl.supportedValuesOf("timeZone").length + 1,
      { value: "Australia/Perth", title: "Australia/Perth" }
    ]);
    tab.unmount();
  });

  it("starts its search empty when it's focused, with the zone it has as its placeholder", async () => {
    const { tab } = await lookTab();
    tab.setup.zoneSearch = "Europe/Rome";
    tab.setup.zoneFocused(true);
    expect([tab.setup.zoneSearch, tab.setup.zoneTitle]).toEqual(["", "Europe/Rome"]);
    tab.unmount();
  });
});

describe("the Look tab's Save", () => {
  it("sends the look as changed, and says every app uses it", async () => {
    const { tab, said } = await lookTab();
    tab.setup.draft.color = "#0B8043";
    await tab.setup.save();
    expect([server.sent, said, tab.setup.changed]).toEqual([
      [["setTheme", { color: "#0B8043", mode: "light", font: "system", corners: "soft", density: "comfortable", logo: null }]],
      [["Saved. Every app in this home uses the new look.", undefined]],
      false
    ]);
    tab.unmount();
  });

  it("says that couldn't be saved, in the error colour, when the server failed, and the change stays to save again", async () => {
    const { tab, said } = await lookTab(Object.assign(new Error("Request failed with status 502."), { status: 502 }));
    tab.setup.draft.color = "#0B8043";
    await tab.setup.save();
    expect([said, tab.setup.changed, tab.setup.saving]).toEqual([[["That couldn't be saved. Something went wrong on Mercbot's side. Try again.", "error"]], true, false]);
    tab.unmount();
  });
});

/** The Look tab as drawn once it has read the look, as `canManage` says, after `change` (its setup): its HTML and words. */
async function drawn(canManage, change = () => {}) {
  Object.assign(server, { canManage, sent: [], refusal: null });
  globalThis.__ssrLook = true;
  try {
    return await rendered(AppsLook, {}, async (setup) => {
      await promiseSteps();
      change(setup);
    });
  } finally {
    delete globalThis.__ssrLook;
  }
}

describe("the Look tab's Save button", () => {
  it("is unavailable while nothing changed", async () => {
    const { html } = await drawn(true);
    expect(buttonNamed(html, "Save")).toHaveProperty("disabled");
  });

  it("is available once the look changed", async () => {
    const { html } = await drawn(true, (setup) => (setup.draft.color = "#0B8043"));
    expect(buttonNamed(html, "Save")).not.toHaveProperty("disabled");
  });

  it("is unavailable while the look has a problem, which is listed", async () => {
    const { html } = await drawn(true, (setup) => (setup.draft.color = "blue"));
    const listed = [...html.matchAll(/<div class="text-error mb-1">([^<]*)<\/div>/gu)].map(([, words]) => words);
    expect([buttonNamed(html, "Save"), listed]).toEqual([expect.objectContaining({ disabled: "" }), ["The colour must look like #1E86FC."]]);
  });
});

describe("the Look tab for a member who isn't an owner or admin", () => {
  it("says only the home's owners and admins can change it", async () => {
    const { text } = await drawn(false);
    expect(text).toContain("How this home's apps look, inside Mercbot and on public pages. Only the home's owners and admins can change it.");
  });

  it("has every control unavailable", async () => {
    const { html } = await drawn(false);
    const swatches = elements(html, /aria-label="Use #/u);
    // Each field's own box: the colour code, the four choices, the time zone, the currency and the logo (a choice's value goes in a
    // hidden input beside it, which no one types in).
    const inputs = elements(html, /^<input/u).filter((input) => input.type !== "hidden");
    expect([swatches.length, swatches.filter((swatch) => !("disabled" in swatch)), inputs.length, inputs.filter((input) => !("disabled" in input))]).toEqual([2, [], 8, []]);
  });

  it("has no Save", async () => {
    const { html } = await drawn(false);
    expect(buttonNamed(html, "Save")).toBe(null);
  });
});
