import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { vaultEntry } from "../../packages/account/src/server/vaultEntry.js";

// What the Vault's list shows for an item (vaultEntry.js, D-17): a card's brand from its first digits and its last four,
// or the nickname given it; a contact's label, else its name, else "Contact".
const KEY = randomBytes(32);
const card = (number, more = {}) => vaultEntry({ kind: "card", data: { number, expiry: "07/28", ...more } }, KEY);

test("a card is labelled by its brand from its first digits and its last four: Visa, Mastercard, Amex, else Card", () => {
  const cards = {
    "4242 4242 4242 4242": "Visa •••• 4242",
    "5555 5555 5555 4444": "Mastercard •••• 4444",
    "2223 0031 2200 3222": "Mastercard •••• 3222",
    "3782 822463 10005": "Amex •••• 0005",
    "3714 496353 98431": "Amex •••• 8431",
    "6011 1111 1111 1117": "Card •••• 1117"
  };
  assert.deepEqual(
    Object.fromEntries(Object.keys(cards).map((number) => [number, card(number).label])),
    cards
  );
  assert.deepEqual(
    Object.keys(cards).map((number) => card(number).data.brand),
    ["Visa", "Mastercard", "Mastercard", "Amex", "Amex", "Card"]
  );
});

test("a card's nickname is its label, in place of its brand and last four", () => {
  const named = card("5555 5555 5555 4444", { nickname: " Groceries card " });
  assert.equal(named.label, "Groceries card");
  assert.deepEqual([named.data.nickname, named.data.brand, named.data.last4], ["Groceries card", "Mastercard", "4444"]);
});

test("a contact is labelled by its label, else its name, else \"Contact\"", () => {
  const contact = (data) => vaultEntry({ kind: "contact", data }, null).label;
  assert.equal(contact({ label: " Plumber ", fullName: "Sam Pipes", phone: "+44 20 7946 0000" }), "Plumber");
  assert.equal(contact({ fullName: " Sam Pipes ", phone: "+44 20 7946 0000" }), "Sam Pipes");
  assert.equal(contact({ phone: "+44 20 7946 0000" }), "Contact");
  assert.equal(contact({ email: "front@example.com" }), "Contact");
});
