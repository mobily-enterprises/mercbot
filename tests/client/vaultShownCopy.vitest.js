import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, textOf } from "./ssrRendered.js";

// A Vault item's shown values (D-263, MercbotVaultShown.vue): each row's Copy puts its value on the clipboard and says
// Copied for 2 seconds, and a copy the browser wouldn't make says so in place, pointing at the value to select, never
// lost. The clipboard is a stand-in that keeps what it was given, or refuses.
const { default: MercbotVaultShown } = await import("../../src/components/mercbot/MercbotVaultShown.vue");

const item = { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } };
const values = { value: "hunter2", notes: "" };

/** A clipboard that keeps what it's given, or refuses every copy. */
function clipboard({ refuses = false } = {}) {
  const copied = [];
  vi.stubGlobal("navigator", {
    clipboard: {
      writeText: async (text) => {
        if (refuses) throw new Error("NotAllowedError");
        copied.push(text);
      }
    }
  });
  return copied;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a Vault item's Copy", () => {
  it("says in place when the browser wouldn't copy the value, and Copied once it does", async () => {
    clipboard({ refuses: true });
    const shown = bareMount(MercbotVaultShown, { item, values });
    const [row] = shown.setup.rows;
    await shown.setup.copy(row);
    expect([shown.setup.copied, shown.setup.copyProblem]).toEqual(["", "Couldn't copy. Select the value to copy it."]);
    const copied = clipboard();
    await shown.setup.copy(row);
    expect([copied, shown.setup.copied, shown.setup.copyProblem]).toEqual([["hunter2"], "Value", ""]);
    shown.unmount();
  });

  it("copies a card's number as its digits, shown in groups of four, and lists only the values the item has", async () => {
    const copied = clipboard();
    const card = { id: "5", kind: "card", label: "Visa", data: { expiry: "04/29", name: "" } };
    const shown = bareMount(MercbotVaultShown, { item: card, values: { number: "4242424242424242", code: "123", billing: "" } });
    expect(shown.setup.rows.map((row) => [row.name, row.shown])).toEqual([["Card number", "4242 4242 4242 4242"], ["Expiry", "04/29"], ["Security code", "123"]]);
    await shown.setup.copy(shown.setup.rows[0]);
    expect(copied).toEqual(["4242424242424242"]);
    shown.unmount();
  });

  it("tells a screen reader which value it copied, in a status the page keeps for it", async () => {
    // Copied's 2 seconds run on a held clock, so nothing outlives the test.
    vi.useFakeTimers();
    clipboard();
    const statuses = (html) => [...html.matchAll(/<p[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/gu)].map(([, inside]) => textOf(inside));
    expect(statuses((await rendered(MercbotVaultShown, { item, values })).html)).toEqual([""]);
    const { html } = await rendered(MercbotVaultShown, { item, values }, async (setup) => {
      await setup.copy(setup.rows[0]);
    });
    expect(statuses(html)).toEqual(["Value copied"]);
  });

  it("marks the values shown, so the focus on one of their Copy buttons is found when they hide", async () => {
    const { html } = await rendered(MercbotVaultShown, { item, values });
    expect(html).toMatch(/^<div[^>]* data-vault-shown(="")?[\s>]/u);
  });

  it("says Copied for 2 seconds", async () => {
    vi.useFakeTimers();
    clipboard();
    const shown = bareMount(MercbotVaultShown, { item, values });
    await shown.setup.copy(shown.setup.rows[0]);
    vi.advanceTimersByTime(1999);
    expect(shown.setup.copied).toBe("Value");
    vi.advanceTimersByTime(1);
    expect(shown.setup.copied).toBe("");
    shown.unmount();
  });
});
