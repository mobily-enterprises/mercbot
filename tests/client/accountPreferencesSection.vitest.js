import { ref } from "vue";
import { describe, expect, it } from "vitest";
import AccountSettingsPreferencesSection from "../../src/components/account/settings/AccountSettingsPreferencesSection.vue";
import { rendered } from "./ssrRendered.js";

// Account details → Preferences keeps the preferences Settings doesn't have (language, time zone, formats, currency,
// avatar size); the theme and the accent colour are Settings → General → Appearance's, so they aren't here twice (UX
// pass, SR-Q1). The account settings runtime is a stand-in holding the fixed lists.

const runtime = {
  preferences: {
    form: { theme: "system", locale: "en-GB", timeZone: "Europe/London", dateFormat: "system", numberFormat: "system", currencyCode: "GBP", avatarSize: 64 },
    options: { theme: [], locale: [], timeZone: [], dateFormat: [], numberFormat: [], currency: [], avatarSize: [] },
    fieldErrors: {},
    isSaving: ref(false),
    isRefreshing: ref(false),
    submit: () => {}
  }
};

describe("Account details → Preferences", () => {
  it("has no Theme or Accent colour, which Settings → General has", async () => {
    const { text } = await rendered(AccountSettingsPreferencesSection, { runtime });
    expect(text).toContain("Time zone");
    expect(text).not.toMatch(/\bTheme\b|Accent colour/u);
  });
});

// Your account draws each section's form flat on the page (theme/index.js withAccountLook), and Preferences puts two
// fields to a row from a small window up, so "Language / locale" and the rest are read whole.
describe("Account details → Preferences' form", () => {
  it("sits flat on the page, its fields two to a row", async () => {
    const { html } = await rendered(AccountSettingsPreferencesSection, { runtime });
    expect([html.includes("v-sheet"), html.includes("v-col--cols-md-4"), html.includes("v-col--cols-sm-6")]).toEqual([false, false, true]);
  });
});

