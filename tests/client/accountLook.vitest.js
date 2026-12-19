import { describe, expect, it } from "vitest";
import { withAccountLook } from "../../src/theme/index.js";

// Your account in Mercbot's own look (docs/ui-style.md, sections 2, 4 and 6): JSKIT's account settings take their parts'
// props from these named Vuetify defaults, so its rows are compact with plain icons and the home's 8px corners, and each
// section's form sits flat under a plain icon and title.
describe("Your account's look", () => {
  it("gives JSKIT's account settings compact rows with plain icons and flat forms, keeping the other defaults", () => {
    const { defaults } = withAccountLook({ defaults: { VTextField: { rounded: "lg" } } });
    expect(defaults).toEqual({
      VTextField: { rounded: "lg" },
      AccountSettingsHeader: { avatarSize: 40, nameClass: "text-title-medium", emailClass: "text-body-medium" },
      AccountSettingsList: { density: "compact" },
      AccountSettingsListItem: { radius: 8, minHeight: 48, iconTile: false },
      AccountSettingsForm: { headingClass: "text-title-medium", iconTile: false, flat: true }
    });
  });
});
