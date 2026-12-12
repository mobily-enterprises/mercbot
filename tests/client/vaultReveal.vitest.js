import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Show on a Vault item (D-263, vaultReveal.js), as Settings → Vault and a chat's Vault card use it: an item's hidden
// values are asked for only when Show is pressed, one item at a time, and forgotten on Hide, on another Show, when the
// screen is left, and after a minute; an answer for an item the person has moved on from is never shown, and a refusal
// is said under that item in the server's words. The reveal route is a stand-in each test answers; the clock is the
// test's.
const asked = vi.hoisted(() => []);
/** The reveal route: each call waits for the test's answer. */
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return { ...real, accountApi: { ...real.accountApi, revealVaultItem: (itemId) => new Promise((resolve, reject) => asked.push({ itemId, resolve, reject })) } };
});
const { SHOWN_FOR, useVaultReveal } = await import("../../src/components/mercbot/vaultReveal.js");

const answer = (index, values) => asked[index].resolve({ values });

/** A screen that shows Vault items, mounted with its whole life. */
const screen = () => bareMount({ setup: () => useVaultReveal(), render: () => null });

const BANK = { id: "1", kind: "login" };
const WIFI = { id: "2", kind: "secret" };

// A page, the keyboard's focus outside the values shown, unless a test says otherwise.
beforeEach(() => {
  pageWithFocus({ inShown: false });
});

afterEach(() => {
  asked.length = 0;
  vi.useRealTimers();
});

/**
 * A page whose keyboard focus is inside the shown values (on a Copy) or elsewhere, and whose item's Show button
 * notes each time it takes the focus.
 */
function pageWithFocus({ inShown }) {
  const focused = [];
  vi.stubGlobal("document", {
    activeElement: { closest: (selector) => (inShown && selector === "[data-vault-shown]" ? {} : null) },
    querySelector: (selector) => (selector === '[data-vault-show="1"]' ? { focus: () => focused.push("Show Bank") } : null)
  });
  return focused;
}

describe("Show on a Vault item", () => {
  it("asks for an item's values only when Show is pressed, and forgets them after a minute", async () => {
    vi.useFakeTimers();
    const page = screen();
    expect(asked).toEqual([]);
    const showing = page.setup.show(BANK);
    expect([asked.map((call) => call.itemId), page.setup.pending]).toEqual([["1"], "1"]);
    answer(0, { password: "Bank-secret-1", notes: "" });
    await showing;
    expect([page.setup.shownId, page.setup.values, page.setup.pending]).toEqual(["1", { password: "Bank-secret-1", notes: "" }, ""]);
    await vi.advanceTimersByTimeAsync(SHOWN_FOR - 1);
    expect(page.setup.values).toEqual({ password: "Bank-secret-1", notes: "" });
    await vi.advanceTimersByTimeAsync(1);
    expect([page.setup.shownId, page.setup.values]).toEqual(["", null]);
    page.unmount();
  });

  it("puts the keyboard's focus on the item's Show when its values go after a minute with the focus among them", async () => {
    vi.useFakeTimers();
    const focused = pageWithFocus({ inShown: true });
    const page = screen();
    const showing = page.setup.show(BANK);
    answer(0, { password: "Bank-secret-1", notes: "" });
    await showing;
    await vi.advanceTimersByTimeAsync(SHOWN_FOR);
    expect([page.setup.values, focused]).toEqual([null, ["Show Bank"]]);
    page.unmount();
  });

  it("leaves the keyboard's focus where it is when the values go after a minute with the focus elsewhere", async () => {
    vi.useFakeTimers();
    const focused = pageWithFocus({ inShown: false });
    const page = screen();
    const showing = page.setup.show(BANK);
    answer(0, { password: "Bank-secret-1", notes: "" });
    await showing;
    await vi.advanceTimersByTimeAsync(SHOWN_FOR);
    expect([page.setup.values, focused]).toEqual([null, []]);
    page.unmount();
  });

  it("forgets the item shown when another is shown, and on Hide", async () => {
    const page = screen();
    const first = page.setup.show(BANK);
    answer(0, { password: "Bank-secret-1", notes: "" });
    await first;
    const second = page.setup.show(WIFI);
    expect([page.setup.shownId, page.setup.values]).toEqual(["", null]);
    answer(1, { value: "Purple-Llama-9", notes: "" });
    await second;
    expect([page.setup.shownId, page.setup.values]).toEqual(["2", { value: "Purple-Llama-9", notes: "" }]);
    page.setup.hide();
    expect([page.setup.shownId, page.setup.values]).toEqual(["", null]);
    page.unmount();
  });

  it("never shows the answer for an item the person moved on from, or that came after they left", async () => {
    const page = screen();
    const first = page.setup.show(BANK);
    const second = page.setup.show(WIFI);
    answer(1, { value: "Purple-Llama-9", notes: "" });
    await second;
    answer(0, { password: "Bank-secret-1", notes: "" });
    await first;
    expect([page.setup.shownId, page.setup.values]).toEqual(["2", { value: "Purple-Llama-9", notes: "" }]);

    const late = page.setup.show(BANK);
    page.unmount();
    answer(2, { password: "Bank-secret-1", notes: "" });
    await late;
    expect([page.setup.shownId, page.setup.values, page.setup.pending]).toEqual(["", null, ""]);
  });

  it("says a refusal under the item it was for, in the server's words", async () => {
    const page = screen();
    const showing = page.setup.show(BANK);
    asked[0].reject(Object.assign(new Error("That item isn't in the Vault any more."), { status: 404, code: "account_vault_item_missing" }));
    await showing;
    expect([page.setup.problem, page.setup.values, page.setup.pending]).toEqual([{ id: "1", text: "That item isn't in the Vault any more." }, null, ""]);
    page.unmount();
  });
});
