import assert from "node:assert/strict";
import test from "node:test";
import { savedLogin } from "../../packages/bots/src/server/vaultLogins.js";
import { buildVaultTools } from "../../packages/bots/src/server/vaultTools.js";

// vault_card asking the person to save an item (D-263): one card per item in a reply, what the bot wrote shown on one
// line each; and a saved login is looked for only for a site.
const asking = () => {
  const after = [];
  return { after, built: buildVaultTools({ account: {}, call: {}, after }) };
};

test("a second card asking for the same item in one reply takes the first one's place; one for another item is added", async () => {
  const { after, built } = asking();
  await built.vaultCard.execute({ add: { kind: "login", label: "Shop", site: "shop.example" } });
  await built.vaultCard.execute({ add: { kind: "secret", label: "Office Wi-Fi" } });
  await built.vaultCard.execute({ add: { kind: "login", label: "Shop", site: "www.shop.example" } });
  assert.deepEqual(after.map((card) => card.body), [
    { kind: "secret", label: "Office Wi-Fi", status: "asking" },
    { kind: "login", label: "Shop", site: "www.shop.example", status: "asking" }
  ]);
});

test("an item's name and site written over several lines are shown on one line each", async () => {
  const { after, built } = asking();
  await built.vaultCard.execute({ add: { kind: "login", label: "Bank\n  of Pat", site: "bank.example\n/sign-in" } });
  assert.deepEqual(after.map((card) => card.body), [{ kind: "login", label: "Bank of Pat", site: "bank.example /sign-in", status: "asking" }]);
});

test("no site, or only spaces, finds no saved login and opens none", async () => {
  const opened = [];
  const account = { openLogins: async (site) => (opened.push(site), []) };
  assert.deepEqual([await savedLogin(account, "", {}), await savedLogin(account, "  ", {}), await savedLogin(account, "https://", {})], [null, null, null]);
  assert.deepEqual(opened, []);
});
