import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Delete in Settings → Vault (D-17), once its question is agreed: the item's row goes at once, before the server
// answers; an item whose values are shown is hidden first; and a delete the server refuses is passed on and the list
// read again, so the item is back. The Vault's routes are stand-ins noting each read; the item's own dialogs render
// nothing, and its shown values render a marker.
const server = vi.hoisted(() => ({ reads: 0, deleted: [], deleting: () => new Promise(() => {}) }));
const VAULT = {
  items: [
    { id: "1", kind: "login", label: "example.com", madeBy: "2", data: { username: "ada" } },
    { id: "2", kind: "secret", label: "Wi-Fi", madeBy: "2", data: {} }
  ],
  next: null,
  counts: { all: 2, login: 1, secret: 1 }
};
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({
  ...(await original()),
  accountApi: {
    vault: async () => {
      server.reads += 1;
      return VAULT;
    },
    revealVaultItem: async () => ({ values: { password: "not-a-real-password" } }),
    deleteVaultItem: (id) => {
      server.deleted.push(id);
      return server.deleting();
    }
  }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotVaultImport.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotVaultItemDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotVaultShown.vue", async () => {
  const { h } = await import("vue");
  return { default: { render: () => h("div", { "data-values-shown": "" }) } };
});
const { default: MercbotSettingsVault } = await import("../../src/components/mercbot/MercbotSettingsVault.vue");

/** Each row's label, as the list draws it. */
const rowsOf = (html) => [...html.matchAll(/<span class="mb-set-row__label">([\s\S]*?)<\/span>/gu)].map(([, label]) => textOf(label));

/** The Vault, read, after `drive`, with the failures it handed the page. */
async function vault(drive) {
  server.reads = 0;
  server.deleted = [];
  const failures = [];
  const shown = await rendered(MercbotSettingsVault, { manages: true, onFailure: (error) => failures.push(error) }, async (setup) => {
    await setup.load();
    await drive(setup);
  });
  return { ...shown, failures };
}

describe("Delete in Settings → Vault", () => {
  it("takes the item's row and count away at once, before the server answers", async () => {
    server.deleting = () => new Promise(() => {});
    const { html, setup } = await vault((page) => { page.remove(VAULT.items[0]); });
    expect([server.deleted, rowsOf(html), setup.counts.all, setup.counts.login]).toEqual([["1"], ["Wi-Fi"], 1, 0]);
  });

  it("hides an item's shown values first", async () => {
    server.deleting = async () => {};
    const { html, setup } = await vault(async (page) => {
      await page.show(VAULT.items[1]);
      await page.remove(VAULT.items[1]);
    });
    expect([setup.shownId, setup.values, html.includes("data-values-shown")]).toEqual(["", null, false]);
  });

  it("refused, passes the refusal on and reads the list again, the item back in it", async () => {
    const refusal = Object.assign(new Error("Only the home's owners and admins can change the Vault."), { status: 403 });
    server.deleting = async () => { throw refusal; };
    const { html, failures } = await vault(async (page) => {
      await page.remove(VAULT.items[0]);
      await nextTurn();
    });
    expect([failures, server.reads, rowsOf(html)]).toEqual([[refusal], 2, ["example.com", "Wi-Fi"]]);
  });
});
