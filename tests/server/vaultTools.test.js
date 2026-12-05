import assert from "node:assert/strict";
import test from "node:test";
import { buildVaultTools } from "../../packages/bots/src/server/vaultTools.js";

// The home's Vault as a bot has it (D-263): vault_list names what's saved, never a hidden value, searched by the server;
// vault_card posts one card per item, or asks for one the Vault hasn't got.
const ITEMS = [
  { id: "1", kind: "login", label: "bank.example", data: { website: "bank.example", username: "pat" } },
  { id: "2", kind: "card", label: "Visa •••• 4242", data: { brand: "Visa", last4: "4242", expiry: "07/28", name: "Pat" } },
  { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } },
  { id: "4", kind: "contact", label: "Front desk", data: { fullName: "Front desk", phone: "555" } }
];

function tools() {
  const asked = [];
  const after = [];
  const account = {
    vault: async (params) => {
      asked.push(params);
      return { items: ITEMS, next: null, counts: { all: 4, login: 1, card: 1, secret: 1, contact: 1 } };
    },
    vaultItem: async (id) => ITEMS.find((item) => item.id === id) ?? null
  };
  return { asked, after, built: buildVaultTools({ account, call: {}, after }) };
}

test("vault_list names each item by what identifies it, and passes its kind, words and page to the server", async () => {
  const { asked, built } = tools();
  const listed = await built.vaultList.execute({ kind: "login", q: "bank", after: "9" });
  assert.deepEqual(asked, [{ kind: "login", q: "bank", after: "9" }]);
  assert.deepEqual(listed.items, [
    { id: "1", kind: "login", label: "bank.example", website: "bank.example", username: "pat" },
    { id: "2", kind: "card", label: "Visa •••• 4242", brand: "Visa", last4: "4242", expiry: "07/28" },
    { id: "3", kind: "secret", label: "Office Wi-Fi", name: "Office Wi-Fi" },
    { id: "4", kind: "contact", label: "Front desk" }
  ]);
});

test("vault_card shows an item once a reply, and says when there's no such item", async () => {
  const { after, built } = tools();
  await built.vaultCard.execute({ item: "3" });
  await built.vaultCard.execute({ item: "3" });
  assert.deepEqual(after, [{ kind: "vault_item", role: "bot", body: { itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" } }]);
  assert.equal((await built.vaultCard.execute({ item: "99" })).status, "not found");
  assert.equal(after.length, 1);
});

test("vault_card with add asks the person to save a login or secret", async () => {
  const { after, built } = tools();
  await built.vaultCard.execute({ add: { kind: "login", label: "Shop", site: " shop.example " } });
  assert.deepEqual(after, [{ kind: "vault_item", role: "bot", body: { kind: "login", label: "Shop", site: "shop.example", status: "asking" } }]);
});
