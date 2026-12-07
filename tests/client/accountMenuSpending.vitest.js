import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The account menu's Spending row (D-16, D-73): this month's spending, read each time the menu opens, and whose it is.
// The usage route is a stand-in that answers, or fails, when the test says; the money is written as the menu writes it.
const usage = vi.hoisted(() => ({ asks: [] }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { usage: () => new Promise((resolve, reject) => usage.asks.push({ resolve, reject })) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// A computer's window (the phone's menu is accountMenuSpendingPhone.vitest.js).
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ width: ref(1280) }) };
});

const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const props = { displayName: "Ben Rossi", initials: "BR" };

describe("the account menu's spending", () => {
  it("says whose spending it is once this month's comes", async () => {
    usage.asks.length = 0;
    const menu = bareMount(MercbotAccountMenu, props);
    menu.setup.setMenuOpen(true);
    usage.asks[0].resolve({ month: "2026-12", monthNano: 2500000000, scope: "home" });
    await promiseSteps();
    expect([menu.setup.useText(), menu.setup.noteText()]).toEqual(["$2.50", "Everyone in this home"]);
    menu.unmount();
  });

  it("says it couldn't be read when the spending's read fails, not that it's still checking", async () => {
    usage.asks.length = 0;
    const menu = bareMount(MercbotAccountMenu, props);
    menu.setup.setMenuOpen(true);
    usage.asks[0].reject(new Error("Service unavailable"));
    await promiseSteps();
    expect([menu.setup.useText(), menu.setup.noteText()]).toEqual(["", "Spending couldn't be read just now. Open this menu again to retry."]);
    menu.unmount();
  });
});
