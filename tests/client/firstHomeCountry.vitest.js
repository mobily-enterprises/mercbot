import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { rendered, textOf } from "./ssrRendered.js";

// The start page's "Where are you?" (MercbotFirstHome.vue, its country step, MercbotCountryStep.vue): right after the
// person's name, in Classic and Amazing! alike, the country pre-chosen from the browser (guessCountry) and the currency
// beside it pre-chosen from the country, changeable; Create home saves the name, then the country, then the currency,
// then makes the home. Someone who has a country already (they left or deleted every home of theirs) starts from it,
// and from their own currency where it isn't JSKIT's default (USD), as the question before a home does. The account
// routes and the homes are stand-ins that record what they were asked; the browser's guess is `stand.guess`, the
// person's country `stand.country` and their account's currency `stand.currencyCode`.
const stand = vi.hoisted(() => ({ calls: [], guess: "IT", refuse: null, country: null, currencyCode: "USD" }));
vi.mock("@local/account/shared/countries", async (original) => ({ ...(await original()), guessCountry: () => stand.guess }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({
    addressTaken: async () => false,
    create: async (name, slug) => {
      stand.calls.push("home");
      return { id: "7", slug, name, role: "owner" };
    }
  })
}));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: {
      ...real.accountApi,
      saveName: async (name) => { stand.calls.push(`name:${name}`); },
      country: async () => ({ country: stand.country }),
      settings: async () => ({ data: { attributes: { preferences: { currencyCode: stand.currencyCode } } } }),
      setCountry: async (country) => {
        if (stand.refuse) throw stand.refuse;
        stand.calls.push(`country:${country}`);
        return { country };
      },
      setCurrency: async (code) => { stand.calls.push(`currency:${code}`); }
    }
  };
});
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { shallowRef } = await import("vue");
  return { useWebPlacementContext: () => ({ context: shallowRef({ user: { displayName: "Sam Smith", email: "sam@example.test" } }), mergeContext: () => {} }) };
});
const { default: MercbotFirstHome } = await import("../../src/components/mercbot/MercbotFirstHome.vue");
const { default: MercbotCountryStep } = await import("../../src/components/mercbot/MercbotCountryStep.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
shellPreferences.language = "en";

/** The start page after `drive`, with the browser guessing `guess`: its words, HTML and state, and the homes it made. */
async function screen(drive = () => {}, { guess = "IT", refuse = null } = {}) {
  Object.assign(stand, { calls: [], guess, refuse });
  const made = [];
  const shown = await rendered(MercbotFirstHome, { homes: [], onMade: (home) => made.push(home) }, drive);
  return { ...shown, made };
}
const labelsIn = (html) => [...html.matchAll(/<label class="v-label v-field-label[^"]*"[^>]*for="([^"]+)">(?:<!--[^>]*-->)*([^<]+)/gu)].map(([, id, words]) => [id, words]);

describe("the start page's country step", () => {
  it("comes right after the name, before the mode question and the home, in Amazing! and Classic alike", async () => {
    shellPreferences.mode = "";
    const asking = await screen();
    shellPreferences.mode = "classic";
    const classic = await screen();
    expect([asking.setup.steps, classic.setup.steps]).toEqual([["person", "country", "mode", "name", "address"], ["person", "country", "name", "address"]]);
  });

  it("asks where the person is, with the country from the browser and its currency beside it", async () => {
    const { html, setup } = await screen((state) => {
      state.next();
    });
    expect(setup.step).toBe("country");
    expect(textOf(html.match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0])).toBe("Where are you? I'll keep things local for you.");
    expect(labelsIn(html)).toEqual([["mb-first-home-country", "Country"], ["mb-first-home-country-currency", "Your currency"]]);
    expect([setup.country, setup.currency]).toEqual(["IT", "EUR"]);
    expect(html).toContain("Italy");
    expect(html).toContain("Euro (EUR)");
  });

  it("starts empty where the browser says nothing, and refuses to go on without a country, in place", async () => {
    const { setup, text } = await screen((state) => {
      state.next();
      state.next();
    }, { guess: null });
    expect([setup.step, setup.country, setup.currency]).toEqual(["country", "", ""]);
    expect(text).toContain("Say which country you're in.");
  });

  it("saves the name, the country and the currency, in that order, before the home is made", async () => {
    const { made } = await screen(async (state) => {
      Object.assign(state, { person: "Sam", country: "AU", currency: "AUD", name: "The Smiths", address: "smiths", step: "address" });
      await state.make();
    });
    expect(stand.calls).toEqual(["name:Sam", "country:AU", "currency:AUD", "home"]);
    expect(made).toHaveLength(1);
  });

  it("goes back to the country step with the server's words when the country is refused, and makes no home", async () => {
    const refuse = Object.assign(new Error("Choose one of the world's countries."), { status: 400 });
    const { setup, made } = await screen(async (state) => {
      Object.assign(state, { name: "The Smiths", address: "smiths", step: "address" });
      await state.make();
    }, { refuse });
    expect([setup.step, setup.countryProblem, stand.calls, made]).toEqual(["country", "Choose one of the world's countries.", [], []]);
  });
});

describe("the start page's country step for someone who has a country already", () => {
  afterEach(() => {
    Object.assign(stand, { country: null, currencyCode: "USD" });
    vi.resetModules();
  });

  /** The country step as the page opens, on a fresh page (nothing read before): its country, currency and `follows`. */
  async function opened() {
    vi.resetModules();
    const { default: FirstHome } = await import("../../src/components/mercbot/MercbotFirstHome.vue");
    const { setup } = await rendered(FirstHome, { homes: [] }, async (state) => {
      await state.start();
      state.next();
    });
    return [setup.step, setup.country, setup.currency, setup.follows];
  }

  it("starts from their own country and their own currency, which stays whatever the country", async () => {
    Object.assign(stand, { country: "AU", currencyCode: "GBP" });
    expect(await opened()).toEqual(["country", "AU", "GBP", false]);
  });

  it("starts from their own country and its currency while the account's is still the default", async () => {
    Object.assign(stand, { country: "NZ", currencyCode: "USD" });
    expect(await opened()).toEqual(["country", "NZ", "NZD", true]);
  });

  it("starts from the browser's guess for someone with no country", async () => {
    expect(await opened()).toEqual(["country", "IT", "EUR", true]);
  });
});

describe("the country field and the currency beside it", () => {
  it("moves the currency with the country until the person chooses a currency themselves", async () => {
    const seen = [];
    await rendered(MercbotCountryStep, { id: "where", country: "IT", currency: "EUR" }, (state) => {
      state.chooseCountry("AU");
      seen.push(state.currency);
      state.chooseCurrency("USD");
      state.chooseCountry("GB");
      seen.push(state.currency, state.country);
    });
    expect(seen).toEqual(["AUD", "USD", "GB"]);
  });

  it("keeps the person's own currency where it isn't to follow the country", async () => {
    const { setup } = await rendered(MercbotCountryStep, { id: "where", country: "", currency: "GBP", follows: false }, (state) => {
      state.chooseCountry("IT");
    });
    expect([setup.country, setup.currency]).toEqual(["IT", "GBP"]);
  });

  it("offers every currency, the country's own first", async () => {
    const { setup } = await rendered(MercbotCountryStep, { id: "where", country: "JP", currency: "JPY" });
    expect(setup.currencies[0]).toEqual({ value: "JPY", title: "Japanese Yen (JPY)" });
    expect(setup.currencies).toHaveLength(Intl.supportedValuesOf("currency").length);
  });
});

describe("the country step from the keyboard", () => {
  it("takes the first match of what's typed with Enter, in the country and in the currency", async () => {
    // What each of the step's fields (Vuetify's v-autocomplete) was given, as the page draws them.
    const given = [];
    const app = createSSRApp({ render: () => h(MercbotCountryStep, { id: "where", country: "IT", currency: "EUR" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      created() {
        if (this.$.type.name === "VAutocomplete") given.push([this.$props.label, this.$props.autoSelectFirst]);
      }
    });
    await renderToString(app);
    expect(given).toEqual([["Country", true], ["Your currency", true]]);
  });
});
