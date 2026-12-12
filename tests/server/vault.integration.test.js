import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { after, before, mock } from "node:test";
import knex from "knex";
import { createKnexMigrationConfigFromApp } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { VAULT_IMPORT_LIMIT } from "../../packages/account/src/shared/vault.js";
import { createServer } from "../../server.js";
import { PICTURE, browser } from "../support/browser.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The Vault's routes on the real server (D-17), each the home's (D8), at its address: an import from a CSV file is
// checked, sealed and saved whole or not at all, Show reveals one item's hidden values, an owner deletes an item, and a
// photo goes to Gemini (a stand-in here, answering as the test says) only when it's a picture. One server for the file,
// booted in `before`; each test works in a home of its own or reads only what it made. The server reads its database as
// it starts, so this file runs on its own copy of TEST_DB_NAME (npm test, `jskit test --databases`).
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "vault-test-only-secret",
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all",
  MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"),
  AI_IMAGES_PROVIDER: "gemini",
  AI_IMAGES_API_KEY: "test-key"
};

/**
 * The home a signed-in person makes, as Mercbot's first visit has them make it (D-295: none is made for them): its id
 * and address, where its Vault is.
 */
async function homeMadeBy(request) {
  const made = await request("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name: "Vault home" } } },
    headers: { "content-type": "application/vnd.api+json" }
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  return { id: String(made.body.data.id), slug: made.body.data.attributes.slug };
}

async function signedIn(app, email) {
  const request = browser(app);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const signedUp = await request("POST", "/api/register", { json: { email, password: "Vault-test-password-2026!" } });
  assert.equal(signedUp.status, 201, JSON.stringify(signedUp.body));
  return request;
}

/** The stand-in Gemini: what each call to it sent, and how it answers the next (`answer`: "read" or "fail"). */
const gemini = { sent: [], answer: "read" };
let database;
let app;
/** The file's owner of a home of their own, signed in, and their home's Vault. */
let owner;
let vault;
let home;

before(async () => {
  mock.method(globalThis, "fetch", async (url, options) => {
    // Nothing else goes out: the server's routes are reached by app.inject(), and no other service is the test's.
    if (!String(url).startsWith("https://generativelanguage.googleapis.com/")) throw new Error(`The Vault test reaches no service but its Gemini stand-in, not ${url}.`);
    gemini.sent.push(JSON.parse(options.body));
    if (gemini.answer === "fail") return new Response(JSON.stringify({ error: { message: "Internal error" } }), { status: 500 });
    const text = JSON.stringify({ fullName: "Ada Lovelace", email: "ada@example.com" });
    const usageMetadata = { promptTokenCount: 300, candidatesTokenCount: 20 };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata }), { status: 200 });
  });
  database = knex(await createKnexMigrationConfigFromApp({ client: "pg", environment: runtimeEnv }));
  app = await createServer({ runtimeEnv });
  const email = `vault-${randomUUID()}@example.test`;
  owner = await signedIn(app, email);
  home = await homeMadeBy(owner);
  vault = `/api/w/${home.slug}/vault`;
});

after(async () => {
  mock.restoreAll();
  await app?.close();
  await database?.destroy();
});

/** The owner's home's items, as the Vault page reads them. */
async function items() {
  const answer = await owner("GET", vault);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.items;
}

/** Imports `rows` of `kind` into the owner's home: the answer's items. */
async function imported(kind, rows) {
  const answer = await owner("POST", `${vault}/import`, { json: { kind, items: rows.map((data, index) => ({ row: index + 2, data })) } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.items;
}

/** What the home's photo reads have cost so far: images, nano-dollars and calls, as numbers. */
async function recorded() {
  const row = await database("usage_daily").where({ workspace_id: home.id, kind: "images" }).first().sum({ images: "images", cost: "cost_nano", calls: "calls", unknown: "unknown_cost_calls" });
  return { images: Number(row.images ?? 0), cost: Number(row.cost ?? 0), calls: Number(row.calls ?? 0), unknown: Number(row.unknown ?? 0) };
}

/** console.warn's lines while the test runs, kept off the run's output; `heard(line)` resolves once that line is written. */
function warnings(t) {
  const lines = [];
  const waiting = [];
  const warn = console.warn;
  console.warn = (...args) => {
    lines.push(args.join(" "));
    for (const wait of waiting.splice(0)) wait();
  };
  t.after(() => {
    console.warn = warn;
  });
  /** Resolves once `line` was written; the cap only catches a hang. */
  async function heard(line) {
    const cap = Date.now() + 5000;
    while (!lines.includes(line)) {
      assert.ok(Date.now() < cap, `"${line}" wasn't written within 5 s: ${JSON.stringify(lines)}`);
      await new Promise((resolve) => {
        waiting.push(resolve);
        setTimeout(resolve, 100).unref();
      });
    }
  }
  return { lines, heard };
}

test("there's no Vault outside a home", async () => {
  assert.equal((await owner("GET", "/api/vault")).status, 404);
});

test("an import is saved whole or not at all: a refused row refuses the batch, naming its row of the file", async () => {
  const before = await items();
  const refused = await owner("POST", `${vault}/import`, {
    json: {
      kind: "login",
      items: [
        { row: 2, data: { website: "whole-first.example", username: "me", password: "First-secret-1" } },
        { row: 3, data: { website: "whole-second.example", username: "me" } }
      ]
    }
  });
  assert.deepEqual([refused.status, refused.body], [400, { error: "Row 3: A login needs a website and a password.", code: "account_vault_login_incomplete", params: { row: 3 } }]);
  const tooMany = await owner("POST", `${vault}/import`, {
    json: { kind: "contact", items: Array.from({ length: VAULT_IMPORT_LIMIT + 1 }, (_, index) => ({ row: index + 2, data: { fullName: `Person ${index}` } })) }
  });
  assert.deepEqual([tooMany.status, tooMany.body.code, tooMany.body.error], [400, "account_vault_import_size", `Send from 1 to ${VAULT_IMPORT_LIMIT} items at a time.`]);
  assert.deepEqual(await items(), before, "nothing was saved");
});

test("imported passwords, notes and card numbers are sealed in the database and never in an answer", async () => {
  const logins = await imported("login", [
    { website: "first.example", username: "me", password: " First-secret-1 " },
    { website: "second.example", username: "you", password: "Second-secret-2", notes: "Private note" }
  ]);
  assert.deepEqual(logins.map((item) => [item.kind, item.label, item.data]), [
    ["login", "first.example", { website: "first.example", username: "me" }],
    ["login", "second.example", { website: "second.example", username: "you" }]
  ]);
  const cards = await imported("card", [{ number: "4242 4242 4242 4242", expiry: "07/28", code: "123", name: "A Person" }]);
  assert.deepEqual(cards.map((item) => item.label), ["Visa •••• 4242"]);
  const ids = [...logins, ...cards].map((item) => item.id);
  const listed = (await items()).filter((item) => ids.includes(item.id));
  assert.deepEqual(listed.map((item) => item.label), ["Visa •••• 4242", "second.example", "first.example"]);
  const answers = JSON.stringify([logins, cards, listed]);
  const stored = JSON.stringify(await database("vault_items").whereIn("id", ids).select("label", "data"));
  for (const secret of ["First-secret-1", "Second-secret-2", "Private note", "4242424242424242", "4242 4242 4242 4242", "123"]) {
    assert.equal(answers.includes(secret), false, `${secret} isn't in an answer`);
    assert.equal(stored.includes(secret), false, `${secret} is sealed in the database`);
  }
});

test("a photo goes to Gemini only when it's a picture, fills the form, saves nothing, and is recorded with what it cost", async () => {
  gemini.answer = "read";
  const [sentBefore, itemsBefore, costBefore] = [gemini.sent.length, await items(), await recorded()];
  const notPicture = await owner("POST", `${vault}/read-photo`, { upload: ["photo", "photo.jpg", "image/jpeg", Buffer.from("plain text, not a picture")] });
  assert.deepEqual([notPicture.status, notPicture.body.code, notPicture.body.error], [400, "account_vault_photo_type", "Send the photo as a JPEG, PNG or WebP picture."]);
  assert.equal(gemini.sent.length, sentBefore, "nothing sent");
  const read = await owner("POST", `${vault}/read-photo`, { upload: ["photo", "photo.png", "image/png", PICTURE] });
  assert.deepEqual([read.status, read.body], [200, { fields: { fullName: "Ada Lovelace", email: "ada@example.com" } }]);
  assert.deepEqual(gemini.sent.slice(sentBefore).map((sent) => sent.contents[0].parts[0].inlineData), [{ mimeType: "image/png", data: PICTURE.toString("base64") }]);
  assert.deepEqual(await items(), itemsBefore, "reading a photo saves nothing");
  // It's recorded for the home like any AI call (D-73), with Gemini's figures; Gemini reports no cost and Mercbot keeps
  // no price list (D-272), so its cost is unknown: counted apart, adding nothing to the cost.
  const cost = await recorded();
  assert.deepEqual(
    [cost.images - costBefore.images, cost.cost - costBefore.cost, cost.calls - costBefore.calls, cost.unknown - costBefore.unknown],
    [0, 0, 1, 1]
  );
});

test("a photo Gemini fails to read is said in the person's words, logged, and recorded at no cost", async (t) => {
  // A failure of the images AI is the person's AI work. With no feature keeping the providers' failures
  // (mercbot.provider-failures), it's a line in the server log, which the reader writes in the background.
  const { lines, heard } = warnings(t);
  const costBefore = await recorded();
  gemini.answer = "fail";
  t.after(() => {
    gemini.answer = "read";
  });
  const failed = await owner("POST", `${vault}/read-photo`, { upload: ["photo", "photo.png", "image/png", PICTURE] });
  assert.deepEqual([failed.status, failed.body.code, failed.body.error], [502, "account_vault_photo_failed", "That photo couldn't be read right now. Try again, or type the details in."]);
  await heard("The images AI's provider gemini failed with 500: Internal error");
  assert.deepEqual(lines.sort(), ["The Vault's photo reader failed: Gemini answered 500: Internal error", "The images AI's provider gemini failed with 500: Internal error"].sort());
  const cost = await recorded();
  assert.deepEqual([cost.images - costBefore.images, cost.cost - costBefore.cost, cost.calls - costBefore.calls], [0, 0, 1]);
});

test("Show answers one item's hidden values, which no cache on the way keeps, and an item reads alone", async () => {
  const [login] = await imported("login", [{ website: "shown.example", username: "you", password: "Shown-secret-3", notes: "Shown note" }]);
  const shown = await owner("POST", `${vault}/${login.id}/reveal`, { json: {} });
  assert.deepEqual([shown.status, shown.body, shown.headers["cache-control"]], [200, { id: login.id, kind: "login", values: { password: "Shown-secret-3", notes: "Shown note" } }, "no-store"]);
  const one = await owner("GET", `${vault}/${login.id}`);
  assert.deepEqual([one.status, one.body.item.label, one.body.item.data], [200, "shown.example", { website: "shown.example", username: "you" }]);
});

test("a chat's Vault cards read their items in one request, ?ids=, and someone of another home gets none of them", async () => {
  const made = await imported("contact", [{ fullName: "Card One" }, { fullName: "Card Two" }]);
  const ids = made.map((item) => item.id).join(",");
  const read = await owner("GET", `${vault}?ids=${ids}`);
  assert.deepEqual([read.status, read.body.items.map((item) => item.label)], [200, ["Card Two", "Card One"]]);
  const refused = await owner("GET", `${vault}?ids=1,x`);
  assert.deepEqual([refused.status, refused.body.code], [400, "account_vault_ids_invalid"]);
  const otherEmail = `vault-${randomUUID()}@example.test`;
  const other = await signedIn(app, otherEmail);
  const theirs = await other("GET", `/api/w/${(await homeMadeBy(other)).slug}/vault?ids=${ids}`);
  assert.deepEqual([theirs.status, theirs.body], [200, { items: [] }]);
});

test("the home's owner deletes an item, and it's gone", async () => {
  const [kept, gone] = await imported("contact", [{ fullName: "Kept Person" }, { fullName: "Gone Person" }]);
  assert.deepEqual((await owner("DELETE", `${vault}/${gone.id}`)).body, { deleted: gone.id });
  const ids = (await items()).map((item) => item.id);
  assert.deepEqual([ids.includes(kept.id), ids.includes(gone.id)], [true, false]);
  const read = await owner("GET", `${vault}/${gone.id}`);
  assert.deepEqual([read.status, read.body], [404, { error: "That item isn't in the Vault any more.", code: "account_vault_item_missing", params: {} }]);
});

test("someone of another home reaches none of this home's Vault, and someone signed out none of its routes", async () => {
  const [item] = await imported("contact", [{ fullName: "Front desk" }]);
  const before = await items();
  const otherEmail = `vault-${randomUUID()}@example.test`;
  const other = await signedIn(app, otherEmail);
  assert.deepEqual((await other("GET", `/api/w/${(await homeMadeBy(other)).slug}/vault`)).body.items, []);
  for (const [method, path] of [["GET", vault], ["GET", `${vault}/${item.id}`], ["POST", `${vault}/import`], ["POST", `${vault}/${item.id}/reveal`], ["DELETE", `${vault}/${item.id}`]]) {
    const answer = await other(method, path, method === "POST" ? { json: { kind: "contact", items: [{ data: { fullName: "X" } }] } } : {});
    assert.equal(answer.status, 404, `${method} ${path} by someone of another home: ${JSON.stringify(answer.body)}`);
  }
  const sentBefore = gemini.sent.length;
  const stranger = browser(app);
  await stranger("GET", "/api/session");
  assert.equal((await stranger("POST", `${vault}/import`, { json: { kind: "contact", items: [{ data: { fullName: "X" } }] } })).status, 401);
  assert.equal((await stranger("POST", `${vault}/read-photo`, { upload: ["photo", "photo.png", "image/png", PICTURE] })).status, 401);
  assert.equal(gemini.sent.length, sentBefore, "no photo of theirs was sent");
  assert.deepEqual(await items(), before, "nothing of this home's changed");
});

test("in a shared home a member's Vault routes refuse every change, a photo included, and still show an item (D-263)", async (t) => {
  // The test's home goes when it ends.
  let homeId = null;
  t.after(async () => {
    if (homeId) await database("workspaces").where({ id: homeId }).del();
  });
  const ownerEmail = `vault-${randomUUID()}@example.test`;
  const memberEmail = `vault-${randomUUID()}@example.test`;
  const owner = await signedIn(app, ownerEmail);
  const member = await signedIn(app, memberEmail);
  const made = await owner("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name: "Shared vault home" } } },
    headers: { "content-type": "application/vnd.api+json" }
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  homeId = String(made.body.data.id);
  const memberId = (await database("users").where({ email: memberEmail }).first("id")).id;
  await database("workspace_memberships").insert({ workspace_id: homeId, user_id: memberId, role_sid: "member", status: "active" });
  const vault = `/api/w/${encodeURIComponent(made.body.data.attributes.slug)}/vault`;
  const added = await owner("POST", vault, { json: { kind: "secret", data: { name: "Office Wi-Fi", value: "Purple-Llama-9" } } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const itemId = added.body.item.id;

  // A member's photo never reaches the images AI: any call to it is recorded by the stand-in, never sent.
  const sentBefore = gemini.sent.length;
  const refused = { error: "Only the home's owners and admins can change the Vault.", code: "account_vault_manage_forbidden", params: {} };
  for (const [method, path, options] of [
    ["POST", vault, { json: { kind: "secret", data: { name: "Mine", value: "x" } } }],
    ["POST", `${vault}/import`, { json: { kind: "contact", items: [{ data: { fullName: "X" } }] } }],
    ["PATCH", `${vault}/${itemId}`, { json: { data: { value: "Changed-1" } } }],
    ["DELETE", `${vault}/${itemId}`, {}],
    ["POST", `${vault}/read-photo`, { upload: ["photo", "photo.png", "image/png", PICTURE] }]
  ]) {
    const answer = await member(method, path, options);
    assert.deepEqual([answer.status, answer.body], [403, refused], `${method} ${path}`);
  }
  assert.equal(gemini.sent.length, sentBefore, "the member's photo went nowhere");
  assert.equal((await member("GET", `${vault}/${itemId}`)).body.item.label, "Office Wi-Fi");
  assert.deepEqual((await member("POST", `${vault}/${itemId}/reveal`, { json: {} })).body.values, { value: "Purple-Llama-9", notes: "" });
  // Show is a POST another site's page could aim at the member's session: without the session's CSRF token it's refused.
  const forged = await member("POST", `${vault}/${itemId}/reveal`, { json: {}, csrf: false });
  assert.deepEqual([forged.status, forged.body], [403, {
    error: "Invalid csrf token", code: "FST_CSRF_INVALID_TOKEN", params: {}, details: { code: "FST_CSRF_INVALID_TOKEN" }
  }], "refused for its missing token, and nothing of the item in the answer");
});
