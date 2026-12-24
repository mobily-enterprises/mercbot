import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The account menu's Spending (D-16, D-73), this month's and whose it is, on a phone and a computer: on a phone the row
// and its box are in the menu itself rather than beside it under a pointer a phone hasn't got, with the computer's
// words. Each case is checked at both widths. The window's width is the test's (Vuetify's display); the usage route is a
// stand-in that answers, or fails, when the test says.
const usage = vi.hoisted(() => ({ asks: [] }));
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  display.width = ref(1280);
  return { useDisplay: () => ({ width: display.width }) };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { usage: () => new Promise((resolve, reject) => usage.asks.push({ resolve, reject })) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));

const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const props = { displayName: "Ben Rossi", initials: "BR" };

/** The menu at `width`, opened, its month's spending answered by `answer` (or not yet): whether it's laid out for a phone, and the words its Spending shows. */
async function spendingAt(width, answer) {
  display.width.value = width;
  usage.asks.length = 0;
  const menu = bareMount(MercbotAccountMenu, props);
  menu.setup.setMenuOpen(true);
  if (answer) answer(usage.asks[0]);
  await promiseSteps();
  const shown = { phone: menu.setup.phone, spending: menu.setup.spending };
  menu.unmount();
  return shown;
}

describe("the account menu's spending on a phone", () => {
  it("is laid out for a phone under 600px wide, and for a computer from 600px", async () => {
    expect([(await spendingAt(390)).phone, (await spendingAt(599)).phone, (await spendingAt(600)).phone]).toEqual([true, true, false]);
  });

  it("shows the row's figure and the box's month, whose it is and See spending in the computer's words", async () => {
    const answer = (ask) => ask.resolve({ month: "2026-12", monthNano: 2500000000, scope: "home" });
    const words = { figure: "$2.50", month: "December", note: "Everyone in this home", attention: false, items: ["See spending"] };
    expect([(await spendingAt(390, answer)).spending, (await spendingAt(1280, answer)).spending]).toEqual([words, words]);
  });

  it("shows the copy's note, needing attention, and its action before See spending, in the computer's words", async () => {
    const answer = (ask) => ask.resolve({ month: "2026-12", monthNano: 0, scope: "home", note: "A note from this copy", attention: true, action: "Open the note" });
    const words = { figure: "$0.00", month: "December", note: "A note from this copy", attention: true, items: ["Open the note", "See spending"] };
    expect([(await spendingAt(390, answer)).spending, (await spendingAt(1280, answer)).spending]).toEqual([words, words]);
  });

  it("says it's checking while the month's spending is on its way, in the computer's words", async () => {
    const words = { figure: "", month: "This month", note: "Checking your spending…", attention: false, items: ["See spending"] };
    expect([(await spendingAt(390)).spending, (await spendingAt(1280)).spending]).toEqual([words, words]);
  });

  it("says it couldn't be read when the read fails, in the computer's words", async () => {
    const answer = (ask) => ask.reject(new Error("Service unavailable"));
    const words = { figure: "", month: "This month", note: "Spending couldn't be read just now. Open this menu again to retry.", attention: false, items: ["See spending"] };
    expect([(await spendingAt(390, answer)).spending, (await spendingAt(1280, answer)).spending]).toEqual([words, words]);
  });
});
