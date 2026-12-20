import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createAccountDeletingWithdrawal } from "../../packages/integrations/src/server/accountDeleting.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { PROVIDERS } from "../../packages/integrations/src/server/oauth.js";

// A deleted account's connected accounts are withdrawn at Google before the database deletes them with it (D-315):
// JSKIT's account.deleting reaches the integrations' listener, which withdraws every account the person added and every
// account of the homes they own as each account's bin does (connections.withdraw), with a stand-in in place of Google's
// revocation endpoint. A key Google refused or didn't answer is kept to be tried again, and the deletion goes on.

const VAULT = randomBytes(32).toString("base64");
const KEY = Buffer.from(VAULT, "base64");
const CATALOGUE = Object.freeze([
  { id: "gmail", name: "Gmail", oauth: { provider: "google", scopes: [] } },
  { id: "google-calendar", name: "Google Calendar", oauth: { provider: "google", scopes: [] } },
  { id: "github", name: "GitHub", oauth: { provider: "github", scopes: [] } },
  { id: "calendly", name: "Calendly", mcp: { url: "https://mcp.calendly.test/", scopes: [] } }
]);
const PAT = "7";

/**
 * Google's revocation endpoint as the oauth client reaches it: each key it's sent, by provider; `refusal` thrown when set.
 * Each answer comes on the event loop's next turn, once every request already made has been sent, so `most` is how many
 * it held at once and `waves` how many times it was asked again after answering everything.
 */
function standInGoogle() {
  const google = { sent: [], refusal: null, held: 0, most: 0, waves: 0 };
  google.client = {
    async revoke(provider, token) {
      google.sent.push([provider.name, token]);
      if (google.held === 0) google.waves += 1;
      google.held += 1;
      google.most = Math.max(google.most, google.held);
      await new Promise(setImmediate);
      google.held -= 1;
      if (google.refusal) throw google.refusal;
    }
  };
  return google;
}

/**
 * The listener as IntegrationsFeature registers it, on the real connections, with Pat's homes and the accounts that go
 * with Pat's account (accounts.goingWith's answer) stood in: home 10 is Pat's own, home 11 another's where Pat added an
 * account. `kept` holds the withdrawals kept to be tried again, as plugin_revocations' handle would; `forgotten` what each
 * home was asked to forget of its linked calendars and books.
 */
function deletion({ unreadable = false, calendly = false, many = 0 } = {}) {
  const google = standInGoogle();
  const kept = [];
  const forgotten = [];
  const asked = [];
  // plugin_revocations' handle: a kept key made, then its key sealed for its row and its next try set, in one transaction.
  const pluginRevocations = {
    withTransaction: (options, work) => work(options),
    create: async (row) => {
      kept.push({ ...row, id: String(kept.length + 1) });
      return String(kept.length);
    },
    patchWhere: async ({ ids }, changes) => {
      for (const id of ids) Object.assign(kept[Number(id) - 1], changes);
    },
    raw: (sql, bindings) => ({ sql, bindings })
  };
  const connections = connectionsWith({
    resources: { pluginRevocations },
    // The connector's accounts listen for removals (connectorAccounts.js); none comes here.
    accounts: { whenRemoved: () => () => {}, signedInAs: async () => [] },
    catalogue: CATALOGUE,
    env: { APP_PUBLIC_URL: "https://copy.test", MERCBOT_VAULT_KEY: VAULT },
    providers: PROVIDERS,
    oauthClient: google.client,
    systemContext: () => ({}),
    forgetSynced: async (account, homeId) => {
      forgotten.push([homeId, account.pluginId, account.label]);
    }
  });
  const going = many ? Array.from({ length: many }, (_, index) => ({
    id: String(index + 1), pluginId: "gmail", label: `pat${index + 1}@example.com`, userId: PAT, workspaceId: "10", tokens: seal({ access: "", refresh: `refresh-${index + 1}` }, KEY)
  })) : [
    { id: "1", pluginId: "gmail", label: "pat@example.com", userId: PAT, workspaceId: "11", tokens: seal({ access: "access-1", refresh: "refresh-1" }, KEY) },
    { id: "2", pluginId: "google-calendar", label: "sam@example.com", userId: "8", workspaceId: "10", tokens: seal({ access: "access-2", refresh: null }, KEY) },
    { id: "3", pluginId: "github", label: "pat", userId: PAT, workspaceId: "10", tokens: seal({ access: "access-3", refresh: "refresh-3" }, KEY) }
  ];
  // A key sealed under a vault key this copy no longer has.
  if (unreadable) going[0].tokens = seal({ access: "access-1", refresh: "refresh-1" }, randomBytes(32));
  // Pat's Calendly account, an app on the general connector (D-34), its key sealed under a vault key this copy no longer has.
  if (calendly) {
    going.push({ id: "4", pluginId: "calendly", label: "pat", userId: PAT, workspaceId: "11", address: null, tokens: seal({ access: "access-4", refresh: "refresh-4" }, randomBytes(32)) });
  }
  const listener = createAccountDeletingWithdrawal({
    accounts: {
      goingWith: async (userId, homeIds) => {
        asked.push([userId, homeIds]);
        return going;
      }
    },
    connections,
    workspaces: { listForUserId: async () => [{ id: "10", ownerUserId: PAT }, { id: "11", ownerUserId: "8" }] },
    options: { context: {} }
  });
  return { google, kept, forgotten, asked, listener };
}

test("the listener answers account.deleting alone", () => {
  const { listener } = deletion();
  assert.deepEqual(["account.deletion-check", "account.deleting", "entity.changed"].map((type) => listener.matches({ type })), [false, true, false]);
});

test("deleting an account withdraws at Google every Google account that goes with it: those its person added and those of the homes they own", async () => {
  const { google, asked, listener } = deletion();
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  assert.deepEqual(asked, [[PAT, ["10"]]], "the accounts asked for: Pat's, and every one of the home Pat owns");
  assert.deepEqual(google.sent.toSorted(), [["Google", "access-2"], ["Google", "refresh-1"]], "each Google account's long-lived key, else its access key; GitHub offers no withdrawing");
});

test("deleting an account has a home that stays forget what its calendars and address books kept of the accounts that go", async () => {
  const { forgotten, listener } = deletion();
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  // Home 10 goes whole with Pat's account, its apps' records with it (D-314): nothing there is forgotten piecemeal.
  assert.deepEqual(forgotten, [["11", "gmail", "pat@example.com"]]);
});

// The accounts are withdrawn several at once, so the keys reach Google, and are kept, in no set order.
test("a key Google didn't answer withdrawing is kept sealed to be tried again, and the deletion goes on", async () => {
  const { google, kept, listener } = deletion();
  google.refusal = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  const byToken = (one, other) => one[1].token.localeCompare(other[1].token);
  const opened = await Promise.all(kept.map((row) => sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open(row.token, "plugin_revocations:token", row.id)));
  assert.deepEqual(kept.map((row, n) => [row.provider, opened[n], row.attempts]).toSorted(byToken), [["google", { token: "access-2", address: "sam@example.com" }, 1], ["google", { token: "refresh-1", address: "pat@example.com" }, 1]]);
  assert.equal(JSON.stringify(kept).includes("refresh-1"), false, "no key is kept in plain");
});

test("a key the vault key can't open any more isn't withdrawn, the log says so, and the deletion goes on", async (context) => {
  const { google, kept, listener } = deletion({ unreadable: true });
  const warned = context.mock.method(console, "warn", () => {});
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  assert.deepEqual(google.sent, [["Google", "access-2"]]);
  assert.deepEqual(kept, []);
  assert.deepEqual(warned.mock.calls.map((call) => String(call.arguments[0])), [
    "A removed Google account's key couldn't be opened, so it wasn't withdrawn there. A sealed value didn't open: it was sealed for another place, or it changed."
  ]);
});

test("an app on the general connector whose key the vault key can't open any more isn't withdrawn, the log says so, and the deletion goes on", async (context) => {
  const { google, kept, listener } = deletion({ calendly: true });
  const warned = context.mock.method(console, "warn", () => {});
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  assert.deepEqual(google.sent.toSorted(), [["Google", "access-2"], ["Google", "refresh-1"]]);
  assert.deepEqual(kept, []);
  assert.deepEqual(warned.mock.calls.map((call) => String(call.arguments[0])), [
    "A removed Calendly account's key couldn't be opened, so it wasn't withdrawn there. A sealed value didn't open: it was sealed for another place, or it changed."
  ]);
});

test("deleting an account withdraws its accounts ten at a time, not one after another: twelve take two waves", async () => {
  const { google, listener } = deletion({ many: 12 });
  await listener.handle({ type: "account.deleting", userId: PAT, email: "pat@example.com" });
  assert.deepEqual([google.sent.length, google.most, google.waves], [12, 10, 2]);
});
