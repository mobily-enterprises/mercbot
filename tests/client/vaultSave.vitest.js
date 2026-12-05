import { describe, expect, it, vi } from "vitest";

// A Vault item saved from its dialog (vaultSave.js, D-263): a new one is added to the home's Vault with its kind, and a
// changed one is changed in place by its id, sending only its data, as the server's routes take them
// (accountService.js addVaultItem, updateVaultItem); either way the dialog gets the item the server saved. The HTTP
// client is a stand-in recording each request and answering as the routes do.
const sent = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({
  ...(await importOriginal()),
  createHttpClient: () => ({
    request: async (url, options = {}) => {
      sent.push([options.method || "GET", url, options.body]);
      // The item as the server keeps it: its id, kind, label and what it shows (accountService.js toItem).
      const id = url.endsWith("/vault") ? "31" : url.split("/").at(-1);
      return { item: { id, kind: "login", label: "shop.example", madeBy: "1", data: { site: "shop.example", username: options.body.data.username } } };
    }
  })
}));

const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { saveVaultItem } = await import("../../src/components/mercbot/vaultSave.js");

describe("saving a Vault item", () => {
  it("adds a new one to the home's Vault with its kind and data, answering the item saved", async () => {
    setCurrentHome("rossi-family");
    sent.length = 0;
    const saved = await saveVaultItem("login", { site: "shop.example", username: "ada" });
    expect(sent).toEqual([["POST", "/api/w/rossi-family/vault", { kind: "login", data: { site: "shop.example", username: "ada" } }]]);
    expect(saved).toEqual({ id: "31", kind: "login", label: "shop.example", madeBy: "1", data: { site: "shop.example", username: "ada" } });
  });

  it("changes an item in place by its id, sending only its data", async () => {
    setCurrentHome("rossi-family");
    sent.length = 0;
    const saved = await saveVaultItem("login", { site: "shop.example", username: "bea" }, { id: "12", kind: "login" });
    expect(sent).toEqual([["PATCH", "/api/w/rossi-family/vault/12", { data: { site: "shop.example", username: "bea" } }]]);
    expect(saved).toEqual({ id: "12", kind: "login", label: "shop.example", madeBy: "1", data: { site: "shop.example", username: "bea" } });
  });
});
