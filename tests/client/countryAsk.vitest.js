import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// "Where are you?" for anyone signed in without a country (someone who joined a home by invitation never saw the start
// page): a home's gate (src/pages/w/[workspaceSlug].vue) shows one full page before the home, in Classic and Amazing!
// alike (MercbotCountryAsk.vue, with the start page's MercbotCountryStep.vue), with no way past but saving it; the
// person's country is read once for the page (countryStep.js readCountry), never again as they change home. The
// account routes, the homes, the router and the shell's navigation are stand-ins; the browser's guess is Italy.
const stand = vi.hoisted(() => ({
  reads: 0, country: null, failures: 0, currencyCode: "USD", settingsRead: null, calls: [], refuse: null, homes: [], current: []
}));
vi.mock("@local/account/shared/countries", async (original) => ({ ...(await original()), guessCountry: () => "IT" }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: {
      ...real.accountApi,
      country: async () => {
        stand.reads += 1;
        if (stand.failures > 0) {
          stand.failures -= 1;
          throw Object.assign(new Error("Network request failed."), { status: 0 });
        }
        return { country: stand.country };
      },
      settings: async () => {
        await stand.settingsRead;
        return { data: { attributes: { preferences: { currencyCode: stand.currencyCode } } } };
      },
      setCountry: async (country) => {
        if (stand.refuse) throw stand.refuse;
        stand.calls.push(`country:${country}`);
        return { country };
      },
      setCurrency: async (code) => { stand.calls.push(`currency:${code}`); }
    }
  };
});
const route = vi.hoisted(() => ({ params: { workspaceSlug: "you" }, query: {} }));
// The route as the router keeps it: reactive, so a change of home is seen.
vi.mock("vue-router", async () => {
  const { reactive: watched } = await import("vue");
  return { useRoute: () => watched(route), RouterView: { render: () => null } };
});
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ canGoUp: { value: false }, up: () => {} }),
  useShellNavigationRuntime: () => ({ pageClose: { value: null } })
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: (slug) => stand.current.push(slug), rememberHome: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ homes: { value: stand.homes }, load: async () => stand.homes }) }));
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
shellPreferences.language = "en";

const YOU = { id: "1", slug: "you", name: "You" };
const ROSSI = { id: "2", slug: "rossi", name: "Rossi" };

afterEach(() => {
  Object.assign(stand, { reads: 0, country: null, failures: 0, currencyCode: "USD", settingsRead: null, calls: [], refuse: null, homes: [], current: [] });
  Object.assign(route, { params: { workspaceSlug: "you" }, query: {} });
  vi.resetModules();
});

/** This page's own countryStep.js, MercbotCountryAsk.vue and home gate: fresh modules, so nothing was read before. */
async function page() {
  return {
    ...(await import("../../src/components/mercbot/countryStep.js")),
    MercbotCountryAsk: (await import("../../src/components/mercbot/MercbotCountryAsk.vue")).default,
    HomeGate: (await import("../../src/pages/w/[workspaceSlug].vue")).default
  };
}

describe("the person's country, read for the page", () => {
  it("is read once, however often it's asked", async () => {
    const { readCountry } = await page();
    stand.country = "AU";
    expect([await readCountry(), await readCountry(), stand.reads]).toEqual(["AU", "AU", 1]);
  });

  it("is read again after a read that failed", async () => {
    const { readCountry } = await page();
    stand.failures = 1;
    await expect(readCountry()).rejects.toThrow("Network request failed.");
    expect([await readCountry(), stand.reads]).toEqual([null, 2]);
  });

  it("is the one saved once it's saved, with nothing read", async () => {
    const { readCountry, saveCountry } = await page();
    await saveCountry("NZ", "NZD");
    expect([await readCountry(), stand.reads, stand.calls]).toEqual(["NZ", 0, ["country:NZ", "currency:NZD"]]);
  });
});

describe("Where are you?, before a home", () => {
  it("asks where the person is, with the country and currency fields and Save, and no way past", async () => {
    const { MercbotCountryAsk } = await page();
    const { html, text } = await rendered(MercbotCountryAsk, {}, (setup) => setup.start());
    expect(textOf(html.match(/<h2[^>]*>[\s\S]*?<\/h2>/u)[0])).toBe("Where are you? I'll keep things local for you.");
    expect(text).toContain("Country");
    expect(text).toContain("Your currency");
    expect([...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, words]) => textOf(words)).filter(Boolean)).toEqual(["Save"]);
    expect(buttonNamed(html, "Save")).toMatchObject({ type: "submit" });
  });

  it("pre-chooses the country from the browser and the currency from it, while the account's is still the default", async () => {
    const { MercbotCountryAsk } = await page();
    const { setup } = await rendered(MercbotCountryAsk, {}, (state) => state.start());
    expect([setup.country, setup.currency, setup.follows]).toEqual(["IT", "EUR", true]);
  });

  it("keeps the person's own currency where they chose one", async () => {
    const { MercbotCountryAsk } = await page();
    stand.currencyCode = "GBP";
    const { setup } = await rendered(MercbotCountryAsk, {}, (state) => state.start());
    expect([setup.country, setup.currency, setup.follows]).toEqual(["IT", "GBP", false]);
  });

  it("keeps the person's own currency when Save is pressed before it was read", async () => {
    const { MercbotCountryAsk } = await page();
    let read;
    Object.assign(stand, { currencyCode: "GBP", settingsRead: new Promise((resolve) => { read = resolve; }) });
    await rendered(MercbotCountryAsk, {}, async (state) => {
      const starting = state.start();
      const saving = state.save();
      read();
      await Promise.all([starting, saving]);
    });
    expect(stand.calls).toEqual(["country:IT", "currency:GBP"]);
  });

  it("saves the country and the currency, then lets the person in", async () => {
    const { MercbotCountryAsk } = await page();
    const saved = [];
    await rendered(MercbotCountryAsk, { onSaved: () => saved.push(true) }, async (state) => {
      Object.assign(state, { country: "AU", currency: "AUD" });
      await state.save();
    });
    expect([stand.calls, saved]).toEqual([["country:AU", "currency:AUD"], [true]]);
  });

  it("refuses no country in place, saving nothing", async () => {
    const { MercbotCountryAsk } = await page();
    const saved = [];
    const { setup, text } = await rendered(MercbotCountryAsk, { onSaved: () => saved.push(true) }, async (state) => {
      state.country = "";
      await state.save();
    });
    expect([setup.countryProblem, stand.calls, saved]).toEqual(["Say which country you're in.", [], []]);
    expect(text).toContain("Say which country you're in.");
  });

  it("says a save that failed, keeping what was chosen", async () => {
    const { MercbotCountryAsk } = await page();
    stand.refuse = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    const { setup } = await rendered(MercbotCountryAsk, {}, async (state) => {
      Object.assign(state, { country: "AU", currency: "AUD" });
      await state.save();
    });
    expect([setup.problem, setup.country]).toEqual(["Your country wasn't saved. Couldn't reach Mercbot. Check your connection and try again.", "AU"]);
  });
});

describe("a home's gate for someone without a country", () => {
  // The gate listens for Ctrl+[ on the window, a stand-in here.
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows Where are you? instead of the home, and the home once it's saved", async () => {
    const { HomeGate } = await page();
    stand.homes = [YOU];
    const gate = bareMount(HomeGate);
    await nextTurn();
    const asked = gate.setup.state;
    gate.setup.countrySaved();
    expect([asked, gate.setup.state, stand.current]).toEqual(["country", "ready", ["you"]]);
    gate.unmount();
  });

  it("opens the home for someone with a country, and reads it once as they change home", async () => {
    const { HomeGate } = await page();
    Object.assign(stand, { homes: [YOU, ROSSI], country: "AU" });
    const gate = bareMount(HomeGate);
    await nextTurn();
    const first = gate.setup.state;
    reactive(route).params = { workspaceSlug: "rossi" };
    await nextTurn();
    expect([first, gate.setup.state, stand.current, stand.reads]).toEqual(["ready", "ready", ["you", "rossi"], 1]);
    gate.unmount();
  });

  it("says a country that didn't load, with Try again, and asks once it reads", async () => {
    const { HomeGate } = await page();
    Object.assign(stand, { homes: [YOU], failures: 1 });
    const gate = bareMount(HomeGate);
    await nextTurn();
    const failed = [gate.setup.state, gate.setup.problem];
    await gate.setup.settle("you", true);
    expect([failed, gate.setup.state, stand.reads]).toEqual([
      ["error", "Your homes didn't load. Couldn't reach Mercbot. Check your connection and try again."], "country", 2
    ]);
    gate.unmount();
  });

  it("asks on an app's page visited as a page of its own, which no home's page holds", async () => {
    const { HomeGate } = await page();
    stand.homes = [YOU];
    route.query = { in: "panel" };
    const gate = bareMount(HomeGate);
    await nextTurn();
    expect([gate.setup.state, stand.reads]).toEqual(["country", 1]);
    gate.unmount();
  });

  it("never asks inside an app's page, which a home's page holds once it's past the question", async () => {
    const { HomeGate } = await page();
    stand.homes = [YOU];
    route.query = { in: "panel" };
    // In a frame of the home's page.
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, location: { search: "?in=panel" }, self: {}, top: {} });
    const gate = bareMount(HomeGate);
    await nextTurn();
    expect([gate.setup.state, stand.reads]).toEqual(["ready", 0]);
    gate.unmount();
  });
});
