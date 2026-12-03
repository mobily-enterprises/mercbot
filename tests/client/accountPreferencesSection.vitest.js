import { ref } from "vue";
import { describe, expect, it } from "vitest";
import { rendered } from "./ssrRendered.js";

// Account details → Preferences keeps the preferences Settings doesn't have (language, time zone, formats, currency,
// avatar size); the theme and the accent colour are Settings → General → Appearance's, so they aren't here twice (UX
// pass, SR-Q1). The account settings runtime is a stand-in holding the fixed lists.
const { default: AccountSettingsPreferencesSection } = await import("../../src/components/account/settings/AccountSettingsPreferencesSection.vue");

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
