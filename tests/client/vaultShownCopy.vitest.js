import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A Vault item's shown values (D-263, MercbotVaultShown.vue): each row's Copy says Copied for a moment, and a copy the
// browser wouldn't make says so in place, pointing at the value to select, never lost.
const { default: MercbotVaultShown } = await import("../../src/components/mercbot/MercbotVaultShown.vue");

const item = { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } };
const values = { value: "hunter2", notes: "" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a Vault item's Copy", () => {
  it("says in place when the browser wouldn't copy the value, and Copied once it does", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } } });
    const shown = bareMount(MercbotVaultShown, { item, values });
    const [row] = shown.setup.rows;
    await shown.setup.copy(row);
    expect([shown.setup.copied, shown.setup.copyProblem]).toEqual(["", "Couldn't copy. Select the value to copy it."]);
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    await shown.setup.copy(row);
    expect([shown.setup.copied, shown.setup.copyProblem]).toEqual(["Value", ""]);
    shown.unmount();
  });
});
