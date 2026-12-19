import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Vault → Import from a CSV file, when the import doesn't go through: a refusal says the server's own sentence
// after what was added, and a failure on the way says the import didn't work, never the browser's words. The file's
// reading and the import route are stand-ins: `refusal` is what the route throws.
const route = vi.hoisted(() => ({ refusal: null }));
// The window is a computer's (usePhone.js reads it from Vuetify, which a bare mount has none of).
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/mercbot/vaultImport.js", async (importOriginal) => ({
  ...(await importOriginal()),
  readCsvFile: async () => [["url", "username", "password"], ["https://shop.example", "anna", "pw"]]
}));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, importVaultItems: async () => { throw route.refusal; } } };
});
const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");

async function imported(refusal) {
  route.refusal = refusal;
  const dialog = bareMount(MercbotVaultImport, { modelValue: true });
  await dialog.setup.choose(new File(["…"], "logins.csv"));
  await dialog.setup.run();
  const said = dialog.setup.problem;
  dialog.unmount();
  return said;
}

describe("an import that doesn't go through", () => {
  it("says the server's refusal", async () => {
    expect(await imported(Object.assign(new Error("Only the home's owners and admins can add to its vault."), { status: 403, code: "account_vault_forbidden" })))
      .toBe("Nothing was imported. Only the home's owners and admins can add to its vault.");
  });

  it("says the import didn't work when it failed on the way", async () => {
    expect(await imported(Object.assign(new Error("Failed to fetch"), { status: 0 }))).toBe("Nothing was imported. The import didn't work. Couldn't reach Mercbot. Check your connection and try again.");
  });
});
