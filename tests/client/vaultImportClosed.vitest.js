import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → Vault → Import from a CSV file, closed: the file read in the browser, its passwords among it, is let go
// once the dialog has finished closing, unless it opened again meanwhile. The reading is a stand-in that answers at
// once; the dialog renders its content in place and lets the test end its closing animation (`afterLeave`).
const dialog = vi.hoisted(() => ({ afterLeave: null }));
vi.mock("vuetify/components/VDialog", () => ({
  VDialog: {
    name: "VDialog",
    emits: ["afterLeave"],
    setup: (_props, { slots, emit }) => {
      dialog.afterLeave = () => emit("afterLeave");
      return () => h("div", slots.default?.());
    }
  }
}));
vi.mock("../../src/components/mercbot/vaultImport.js", async (importOriginal) => ({
  ...(await importOriginal()),
  readCsvFile: async () => [["url", "username", "password"], ["https://bank.example", "pat", "Bank-secret-1"]]
}));
const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");

/** The import with a file chosen, open or closing (`open`), its closing animation not yet ended. */
async function chosen(open) {
  dialog.afterLeave = null;
  const { setup } = await rendered(MercbotVaultImport, { modelValue: open }, async (state) => {
    await state.choose(new File(["…"], "passwords.csv"));
  });
  return setup;
}

describe("the CSV import, closed", () => {
  it("lets go of the file's rows once it has finished closing", async () => {
    const setup = await chosen(false);
    expect(setup.rows.length, "kept while it closes, so its look doesn't change").toBe(1);
    dialog.afterLeave();
    expect([setup.rows, setup.file, setup.header]).toEqual([[], null, []]);
  });

  it("keeps the file of an import opened again before the last one finished closing", async () => {
    const setup = await chosen(true);
    dialog.afterLeave();
    expect(setup.rows.length).toBe(1);
  });
});
