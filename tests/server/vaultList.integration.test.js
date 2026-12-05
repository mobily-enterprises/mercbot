import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Settings → Vault reads one page of the home's Vault at a time (D-17): 50 items, newest first, of the tab chosen and
// matching what the person searched for in an item's label and plain fields (never its sealed secret), with each tab's
// count. Its statements are the same for a home with 20 items as for one with 3,000, which the CSV import makes in a
// few minutes (100 at a time).

/** Homes of their own with their owner, and the account service on the test database; the owner and homes gone when the test ends. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vl-${stamp}`, email: `vl-${stamp}@example.com`, username: `vl${stamp}`, display_name: "Vera" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const home = async (name) => {
    const [made] = await knex("workspaces").insert({ slug: `vl-${name}-${stamp}`, name: `${name} ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
    cleanup.after(() => knex("workspaces").where({ id: made.id }).del());
    await knex("workspace_memberships").insert({ workspace_id: made.id, user_id: owner.id, role_sid: "owner", status: "active" });
    return String(made.id);
  };
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const account = createAccountService({ resources, env: { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") }, copyRunners: null });
  const inHome = (homeId) => ({ context: systemContext("the Vault's list, for its test").forWorkspace(homeId, { actorId: String(owner.id) }) });
  return { knex, ownerId: String(owner.id), home, account, inHome };
}

/**
 * `count` items in a home, as the database keeps them: every third a login, a card, then contact info, in that order.
 * A login's sealed secret holds the word "hidden".
 */
async function seed(knex, homeId, ownerId, count) {
  const rows = Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const kind = ["login", "card", "contact"][index % 3];
    if (kind === "login") return { kind, label: `site-${number}.example`, data: { website: `site-${number}.example`, username: `user${number}`, secret: "hidden" } };
    if (kind === "card") return { kind, label: `Visa •••• ${String(number).padStart(4, "0")}`, data: { brand: "Visa", last4: String(number).padStart(4, "0"), expiry: "07/28", name: "", nickname: "", secret: "hidden" } };
    return { kind, label: `Contact ${number}`, data: { fullName: `Person ${number}`, city: number % 2 ? "Perth" : "Rome", email: `p${number}@example.com` } };
  });
  for (let start = 0; start < rows.length; start += 1000) {
    await knex("vault_items").insert(rows.slice(start, start + 1000).map((row) => ({ ...row, workspace_id: homeId, made_by: ownerId })));
  }
}

test("a page of the Vault takes the same statements for 20 items as for 3,000", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const few = await home("few");
  const many = await home("many");
  await seed(knex, few, ownerId, 20);
  await seed(knex, many, ownerId, 3000);
  const statements = async (homeId) => {
    const { answer: first, queries: opening } = await queriesAndAnswer(knex, () => account.vault({}, inHome(homeId)));
    const searching = await queriesDuring(knex, () => account.vault({ kind: "contact", q: "perth" }, inHome(homeId)));
    const more = first.next ? await queriesDuring(knex, () => account.vault({ after: first.next }, inHome(homeId))) : null;
    return { opening, searching, more };
  };
  const atFew = await statements(few);
  const atMany = await statements(many);
  context.diagnostic(`statements at 20 items ${JSON.stringify(atFew)}, at 3,000 ${JSON.stringify(atMany)}`);
  assert.equal(atMany.opening, atFew.opening, "the first page and its counts");
  assert.equal(atMany.searching, atFew.searching, "a tab's search");
  assert.equal(atFew.more, null, "20 items are one page");
  assert.equal(atMany.more, 1, "a next page is one statement, its counts not read again");
});

test("the Vault answers its newest 50 items with each tab's count, and the next page after the last", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const homeId = await home("pages");
  await seed(knex, homeId, ownerId, 120);
  const first = await account.vault({}, inHome(homeId));
  assert.equal(first.items.length, 50);
  assert.deepEqual(first.items.slice(0, 3).map((item) => item.label), ["Contact 120", "Visa •••• 0119", "site-118.example"]);
  assert.deepEqual(first.counts, { all: 120, login: 40, card: 40, secret: 0, contact: 40 });
  const second = await account.vault({ after: first.next }, inHome(homeId));
  assert.equal(second.items[0].label, "site-70.example");
  assert.equal(second.items.length, 50);
  const third = await account.vault({ after: second.next }, inHome(homeId));
  assert.deepEqual(third.items.map((item) => item.label).slice(-2), ["Visa •••• 0002", "site-1.example"]);
  assert.equal(third.items.length, 20);
  assert.equal(third.next, null, "nothing after the last page");
  // A tab: only its kind.
  const cards = await account.vault({ kind: "card" }, inHome(homeId));
  assert.deepEqual(cards.items.map((item) => item.kind), Array(40).fill("card"));
  assert.equal(cards.next, null);
});

test("the Vault's search matches an item's label and plain fields, in any case, and never its sealed secret", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const homeId = await home("search");
  await seed(knex, homeId, ownerId, 30);
  const labels = async (params) => (await account.vault(params, inHome(homeId))).items.map((item) => item.label);
  assert.deepEqual(await labels({ q: "SITE-1" }), ["site-19.example", "site-16.example", "site-13.example", "site-10.example", "site-1.example"], "a label");
  assert.deepEqual(await labels({ q: "user28" }), ["site-28.example"], "a login's username");
  assert.deepEqual(await labels({ q: "perth", kind: "contact" }), ["Contact 27", "Contact 21", "Contact 15", "Contact 9", "Contact 3"], "contact info's city, in its tab");
  assert.deepEqual(await labels({ q: "hidden" }), [], "a sealed secret");
  assert.deepEqual(await labels({ q: "secret" }), [], "a field's name");
  assert.deepEqual(await labels({ q: "100%" }), [], "its own wildcards match themselves");
  // The counts are the tabs', whatever is searched.
  assert.deepEqual((await account.vault({ q: "perth" }, inHome(homeId))).counts, { all: 30, login: 10, card: 10, secret: 0, contact: 10 });
});

test("a Vault page refuses a kind it doesn't know and a page mark that isn't one", async (context) => {
  const { account, home, inHome } = await setup(context);
  const homeId = await home("refusals");
  await assert.rejects(account.vault({ kind: "note" }, inHome(homeId)), {
    statusCode: 400,
    code: "account_vault_kind_unknown",
    message: "Choose a login, a card, a secret or contact info."
  });
  await assert.rejects(account.vault({ after: "x" }, inHome(homeId)), {
    statusCode: 400,
    code: "account_vault_page_invalid",
    message: "That page of the vault isn't there. Open the Vault again."
  });
});
