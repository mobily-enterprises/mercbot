import { describe, expect, it } from "vitest";
import AccountSettingsUsageSection from "../../src/components/account/settings/AccountSettingsUsageSection.vue";
import { rendered } from "./ssrRendered.js";

// Settings → Spending's This month card (D-73, D-272): the month's figure from the summary Settings → Spending read, for
// the whole home to those who manage it (its owners and admins, spending.js `reader.manages`) and a member's own use
// otherwise, each saying whose it is.

/** The card's words for a summary. */
const card = async (summary) => (await rendered(AccountSettingsUsageSection, { summary })).text;

describe("the This month card", () => {
  it("shows the whole home's month to those who manage it", async () => {
    expect(await card({ scope: "home", month: "2026-12", monthNano: 2500000000, unknownCalls: 0 })).toBe(
      "This home in December $2.50 Every bot's replies, pictures, computer time and commands."
    );
  });

  it("shows a member their own use, and says the home's owners and admins see the whole home", async () => {
    expect(await card({ scope: "own", month: "2026-12", monthNano: 1230000000, unknownCalls: 0 })).toBe(
      "Your use in December $1.23 Your bots' work for you; the home's owners and admins see the whole home."
    );
  });

  it("counts a use whose cost no provider reported as unknown, never as nothing", async () => {
    expect(await card({ scope: "home", month: "2026-12", monthNano: 0, unknownCalls: 2 })).toBe(
      "This home in December Unknown Every bot's replies, pictures, computer time and commands."
    );
  });
});
