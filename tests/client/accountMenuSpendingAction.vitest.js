import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The account menu's Spending box (D-73): the action a copy built on Mercbot names in the month's summary (its plan,
// say) opens the Settings section the copy names for it (extensions.js spendingActionSection), Spending unless it names one;
// See spending always opens Spending. The usage route is a stand-in answering with the copy's action.
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { usage: async () => ({ month: "2026-12", monthNano: 0, scope: "home", note: "Shared by the home", action: "Manage" }) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));

const { default: extensions } = await import("../../src/components/mercbot/extensions.js");
const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");

/** The menu opened with the month's summary come, `item` chosen in its Spending box: the events it sent, with what each carried. */
async function choose(item) {
  const sent = [];
  const menu = bareMount(MercbotAccountMenu, {
    displayName: "Ben Rossi",
    initials: "BR",
    onSettings: (...args) => sent.push(["settings", ...args]),
    onUsage: (...args) => sent.push(["usage", ...args])
  });
  menu.setup.setMenuOpen(true);
  await promiseSteps();
  menu.setup.seeSpending(item);
  const open = menu.setup.menuOpen;
  menu.unmount();
  return { sent, open };
}

const ownActionSection = extensions.spendingActionSection;
afterEach(() => {
  extensions.spendingActionSection = ownActionSection;
  delete extensions.creditSection;
});

describe("the account menu's Spending box", () => {
  it("opens the section the copy names for its action, closing the menu", async () => {
    extensions.spendingActionSection = "plan";
    expect(await choose("Manage")).toEqual({ sent: [["settings", "plan"]], open: false });
  });

  it("opens Spending for the copy's action when the copy names no section", async () => {
    expect(await choose("Manage")).toEqual({ sent: [["settings", "usage"]], open: false });
  });

  it("opens Spending for See spending, whatever section the copy names for its action", async () => {
    extensions.spendingActionSection = "plan";
    expect(await choose("See spending")).toEqual({ sent: [["usage"]], open: false });
  });

  it("stops, naming spendingActionSection, for a copy that still names the seam's old name, creditSection", () => {
    extensions.creditSection = "plan";
    expect(() => bareMount(MercbotAccountMenu, { displayName: "Ben Rossi", initials: "BR" })).toThrow(
      "extensions.js names creditSection, which is now spendingActionSection: rename it there"
    );
  });
});
