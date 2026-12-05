import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Vault → Import from a CSV file: the rows shown and imported are always those of the file chosen last. A
// file is read in the browser, so a large one chosen first may finish reading after a small one chosen next; its rows
// are dropped. The reading is a stand-in that finishes when the test says.
// The window is a computer's (usePhone.js reads it from Vuetify, which a bare mount has none of).
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
const reading = vi.hoisted(() => new Map());
vi.mock("../../src/components/mercbot/vaultImport.js", async (importOriginal) => ({
  ...(await importOriginal()),
  readCsvFile: (file) => new Promise((resolve) => reading.set(file.name, resolve))
}));

const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");

describe("choosing a CSV file to import", () => {
  it("keeps the rows of the file chosen last when an earlier one finishes reading after it", async () => {
    const dialog = bareMount(MercbotVaultImport, { modelValue: true });
    const big = new File(["…"], "big.csv");
    const small = new File(["…"], "small.csv");
    const choosingBig = dialog.setup.choose(big);
    const choosingSmall = dialog.setup.choose(small);
    reading.get("small.csv")([["url", "username", "password"], ["https://small.example", "me", "pw"]]);
    await choosingSmall;
    reading.get("big.csv")([["url", "username", "password"], ["https://big.example", "you", "pw1"], ["https://big.example/2", "you", "pw2"]]);
    await choosingBig;
    expect(dialog.setup.file).toBe(small);
    expect(dialog.setup.result.items.map((item) => item.data.website)).toEqual(["small.example"]);
    dialog.unmount();
  });
});
