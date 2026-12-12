import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { plansDuring, queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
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
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const vaultKeys = createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext });
  const account = createAccountService({ resources, env, copyRunners: null, vaultKeys });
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

test("a page of a home's 3,000-item Vault reads the same rows, and answers the same, whether other homes' 27,000 items are older or newer", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const mine = await home("rows-mine");
  const other = await home("rows-other");
  // The first page, the contact tab's and the next page: the rows each page's statement reads (planOf, read through an
  // index wherever one fits), apart from each tab's count, which reads every item of the home by its nature.
  const pages = async () => {
    await knex.raw("analyze vault_items");
    const answers = [];
    const plans = await plansDuring(knex, async () => {
      const first = await account.vault({}, inHome(mine));
      answers.push(first, await account.vault({ kind: "contact" }, inHome(mine)), await account.vault({ after: first.next }, inHome(mine)));
    });
    const pageReads = plans.filter((plan) => /from "vault_items"/u.test(plan.sql) && !/count\(/iu.test(plan.sql));
    return { answers, read: pageReads.map((plan) => plan.rowsRead) };
  };
  // Other homes' items, as on a copy serving many homes, where this one's are a tenth of the table or less: 27,000 older
  // than all of this home's, then 27,000 newer.
  const others = () => knex.raw(
    "insert into vault_items (workspace_id, kind, label, data, made_by) select ?, (array['login', 'card', 'contact'])[g % 3 + 1], 'Other ' || g, "
      + "jsonb_build_object('fullName', 'Other ' || g), ? from generate_series(1, 27000) g",
    [other, ownerId]
  );
  await others();
  await seed(knex, mine, ownerId, 3000);
  const older = await pages();
  await others();
  const newer = await pages();
  assert.deepEqual(newer.answers, older.answers, "other homes' newer items change nothing");
  // Each page reads its own home's rows in id order and stops at its end, by whichever of the home's indexes the
  // planner picks: never more for other homes' newer items (without the home's ordered indexes, 27,051 for the first page).
  const read = `rows read with older items elsewhere ${JSON.stringify(older.read)}, with newer ones too ${JSON.stringify(newer.read)}`;
  assert.equal(newer.read.length, 3, read);
  assert.ok(newer.read.every((rows, page) => rows <= older.read[page]), read);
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

test("a chat's Vault cards read their items together: one statement for 3 ids as for 40, newest first", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const homeId = await home("ids");
  await seed(knex, homeId, ownerId, 60);
  const ids = (await knex("vault_items").where({ workspace_id: homeId }).orderBy("id").pluck("id")).map(String);
  const { answer: few, queries: atFew } = await queriesAndAnswer(knex, () => account.vaultItemsById(ids.slice(0, 3).join(","), inHome(homeId)));
  const { answer: many, queries: atMany } = await queriesAndAnswer(knex, () => account.vaultItemsById(ids.slice(0, 40).join(","), inHome(homeId)));
  assert.deepEqual(few.items.map((item) => item.label), ["Contact 3", "Visa •••• 0002", "site-1.example"]);
  assert.deepEqual(many.items.map((item) => item.id), ids.slice(0, 40).reverse());
  const { createdAt: _made, ...shown } = few.items[0];
  assert.deepEqual(shown, { id: ids[2], kind: "contact", label: "Contact 3", data: { fullName: "Person 3", city: "Perth", email: "p3@example.com" }, madeBy: ownerId });
  assert.equal(atMany, atFew, `${atFew} statements for 3 ids, ${atMany} for 40`);
});

test("reading Vault items by id answers only the home's own: another home's item is left out, as one gone is", async (context) => {
  const { knex, ownerId, home, account, inHome } = await setup(context);
  const mine = await home("ids-mine");
  const theirs = await home("ids-theirs");
  await seed(knex, mine, ownerId, 2);
  await seed(knex, theirs, ownerId, 1);
  const [one, two] = (await knex("vault_items").where({ workspace_id: mine }).orderBy("id").pluck("id")).map(String);
  const [other] = (await knex("vault_items").where({ workspace_id: theirs }).pluck("id")).map(String);
  const answer = await account.vaultItemsById(`${one},${other},${two},99999999`, inHome(mine));
  assert.deepEqual(answer.items.map((item) => item.label), ["Visa •••• 0002", "site-1.example"]);
});

test("reading Vault items by id refuses a list that isn't one, and more than 50 at once", async (context) => {
  const { account, home, inHome } = await setup(context);
  const homeId = await home("ids-refusals");
  for (const ids of ["", "1,x", "1,,2", "-1", "1 or 1=1"]) {
    await assert.rejects(account.vaultItemsById(ids, inHome(homeId)), {
      statusCode: 400,
      code: "account_vault_ids_invalid",
      message: "Name the Vault items by their numbers, separated by commas."
    }, ids);
  }
  const fiftyOne = Array.from({ length: 51 }, (_, index) => String(index + 1)).join(",");
  await assert.rejects(account.vaultItemsById(fiftyOne, inHome(homeId)), {
    statusCode: 400,
    code: "account_vault_ids_too_many",
    message: "Ask for at most 50 Vault items at a time."
  });
  assert.deepEqual(await account.vaultItemsById(Array.from({ length: 50 }, (_, index) => String(index + 1)).join(","), inHome(homeId)), { items: [] });
});
