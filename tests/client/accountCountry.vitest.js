import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The person's country in Your account → Preferences, beside the currency (AccountSettingsPreferencesSection.vue): read
// once for the page (countryStep.js), changed with the other preferences' Save, the currency offering every one the
// browser knows with the country's own first; and a change of country Mercbot made when asked (manage's
// set_preferences, saved on the server), which the person's page notes and its Undo puts back on the server
// (preferencesFromLine.js). The account routes are stand-ins that record what they were asked.
const stand = vi.hoisted(() => ({ country: "AU", failures: 0, calls: [], refuse: null }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: {
      ...real.accountApi,
      country: async () => {
        if (stand.failures > 0) {
          stand.failures -= 1;
          throw Object.assign(new Error("Network request failed."), { status: 0 });
        }
        stand.calls.push("read");
        return { country: stand.country };
      },
      setCountry: async (country) => {
        if (stand.refuse) throw stand.refuse;
        stand.calls.push(`country:${country}`);
        return { country };
      }
    }
  };
});
afterEach(() => {
  Object.assign(stand, { country: "AU", failures: 0, calls: [], refuse: null });
  vi.resetModules();
});

/**
 * Account → Preferences, its form `form`, after `drive`: its words, HTML and state, and the runtime's submits. Its
 * modules are fresh each test (the country is read once per page), so the viewer's language is pinned to English on
 * the shell preferences this test's section reads.
 */
async function preferencesSection(drive = (setup) => setup.readOwnCountry(), form = {}) {
  const { default: AccountSettingsPreferencesSection } = await import("../../src/components/account/settings/AccountSettingsPreferencesSection.vue");
  const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
  shellPreferences.language = "en";
  const submits = [];
  const runtime = {
    preferences: {
      form: { theme: "system", locale: "en-GB", timeZone: "Europe/London", dateFormat: "system", numberFormat: "system", currencyCode: "GBP", avatarSize: 64, ...form },
      options: { theme: [], locale: [], timeZone: [], dateFormat: [], numberFormat: [], currency: ["USD", "EUR", "GBP", "AUD", "JPY"], avatarSize: [] },
      fieldErrors: {},
      isSaving: ref(false),
      isRefreshing: ref(false),
      submit: () => { submits.push(true); stand.calls.push("preferences"); }
    }
  };
  const shown = await rendered(AccountSettingsPreferencesSection, { runtime }, drive);
  return { ...shown, submits };
}
const labelsIn = (html) => [...html.matchAll(/<label class="v-label v-field-label[^"]*"[^>]*for="([^"]+)">(?:<!--[^>]*-->)*([^<]+)/gu)].map(([, , words]) => words);
const submitted = () => ({ preventDefault: () => {} });

describe("Your account → Preferences' country", () => {
  it("shows the person's country beside the currency", async () => {
    const { html, setup } = await preferencesSection();
    const labels = labelsIn(html);
    expect(labels.slice(labels.indexOf("Country"), labels.indexOf("Country") + 2)).toEqual(["Country", "Currency"]);
    expect(setup.country).toBe("AU");
    expect(html).toContain("Australia");
  });

  it("offers every currency, the country's own first, instead of JSKIT's five", async () => {
    const { setup } = await preferencesSection();
    expect(setup.currencies[0]).toEqual({ value: "AUD", title: "Australian Dollar (AUD)" });
    expect(setup.currencies).toHaveLength(Intl.supportedValuesOf("currency").length);
  });

  it("saves a changed country, then the other preferences", async () => {
    const { submits } = await preferencesSection(async (setup) => {
      await setup.readOwnCountry();
      setup.country = "IT";
      await setup.save(submitted());
    });
    expect([stand.calls, submits.length]).toEqual([["read", "country:IT", "preferences"], 1]);
  });

  it("saves the other preferences alone when the country didn't change", async () => {
    await preferencesSection(async (setup) => {
      await setup.readOwnCountry();
      await setup.save(submitted());
    });
    expect(stand.calls).toEqual(["read", "preferences"]);
  });

  it("says a country the server refused in place, and saves nothing else", async () => {
    stand.refuse = Object.assign(new Error("Choose one of the world's countries."), { status: 400 });
    const { setup, text, submits } = await preferencesSection(async (state) => {
      await state.readOwnCountry();
      state.country = "IT";
      await state.save(submitted());
    });
    expect([setup.countryProblem, submits.length]).toEqual(["Choose one of the world's countries.", 0]);
    expect(text).toContain("Choose one of the world's countries.");
  });

  it("says in place when the country didn't load, and saves the rest without it", async () => {
    stand.failures = 1;
    const { setup, submits } = await preferencesSection(async (state) => {
      await state.readOwnCountry();
      await state.save(submitted());
    });
    expect([setup.countryProblem, setup.country, submits.length]).toEqual(["Your country didn't load. Couldn't reach Mercbot. Check your connection and try again.", "", 1]);
    expect(stand.calls).toEqual(["preferences"]);
  });
});

describe("a change of country Mercbot made", () => {
  const asked = (id, at) => ({ id, kind: "text", role: "user", authorUserId: "7", createdAt: at, body: { text: "I moved to Italy" } });
  const changed = (id, preferences, at) => ({ id, kind: "event", role: "bot", authorBotId: "5", createdAt: at, body: { text: "Changed your country to Italy.", preferences, forUserId: "7" } });
  const OLDER = [asked("1", "2026-12-21T09:00:00.000Z")];
  const NOW = [...OLDER, asked("3", "2026-12-21T10:00:00.000Z"), changed("4", { country: "IT" }, "2026-12-21T10:00:01.000Z")];

  /** The page's preference lines, with the country it read, and the country target as the shell gives it. */
  async function pageLines() {
    const { readCountry } = await import("../../src/components/mercbot/countryStep.js");
    const { createPreferenceLines, countryTarget } = await import("../../src/components/mercbot/preferencesFromLine.js");
    await readCountry();
    return { lines: createPreferenceLines({ me: () => "7", targets: { country: countryTarget } }), readCountry };
  }

  it("is noted as the page's country, with nothing saved again", async () => {
    const { lines, readCountry } = await pageLines();
    lines.follow("1", OLDER);
    lines.follow("1", NOW);
    expect([await readCountry(), lines.applied("4"), stand.calls]).toEqual(["IT", true, ["read"]]);
  });

  it("is put back on the server by its Undo", async () => {
    const { lines, readCountry } = await pageLines();
    lines.follow("1", OLDER);
    lines.follow("1", NOW);
    await lines.undo("4");
    expect([await readCountry(), lines.undone("4"), stand.calls]).toEqual(["AU", true, ["read", "country:AU"]]);
  });

  it("stays when its Undo couldn't save, to try again", async () => {
    const { lines } = await pageLines();
    lines.follow("1", OLDER);
    lines.follow("1", NOW);
    stand.refuse = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    await expect(lines.undo("4")).rejects.toThrow("Failed to fetch");
    stand.refuse = null;
    await lines.undo("4");
    expect([lines.undone("4"), stand.calls]).toEqual([true, ["read", "country:AU"]]);
  });
});
