import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { fakeMailbox } from "../support/fakeImap.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { publicHost } from "../../packages/account/src/server/publicAddress.js";
import { accountKey } from "../../packages/bots/src/server/connectedApps.js";
import { mailLabels } from "../../packages/bots/src/server/imapApps.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { createEmailCredentials } from "../../packages/integrations/src/server/emailCredentials.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// An Email account's mail server reached by the bots' mail tools (imapApps.js) the way its check reached it when it was
// saved (emailCredentials.js): on a test copy that lets stand-ins on this machine through (MERCBOT_TEST_LOCAL_SERVERS,
// IntegrationsFeature), a mail server at 127.0.0.1 that the check signed in to is one the tools reach too, never one they
// refuse. Against the disposable test database, with imapflow and nodemailer stood in for (tests/support/fakeImap.mjs).
const VAULT = randomBytes(32).toString("base64");
const ENV = Object.freeze({ APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT });

test("a mail server on this machine that a test copy's Email check signed in to is reached by the bots' mail tools too", async (context) => {
  const knex = await connectTestDatabase();
  const kit = { knex, cleanup: context };
  const [userId] = await newPeople(kit, ["Pat"]);
  const { homeId } = await newHome(kit, userId, { name: "Mail", slug: "mail" });
  const [account] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: homeId, plugin_id: "email", name: "", pace: "fast" }).returning("id");
  context.after(() => knex.destroy());
  const { features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  // The mail server on this machine, and the Email kind as a test copy's integrations make it: a server name's address
  // looked up letting this machine through, with the mail libraries stood in for.
  const mailbox = fakeMailbox({ folders: [{ path: "Sent", specialUse: "\\Sent" }] });
  const lookedUp = [];
  const resolve = async (host) => {
    lookedUp.push(host);
    return publicHost(host, true);
  };
  const email = createEmailCredentials({ connecting: { resolve, Client: mailbox.Client, createTransport: mailbox.createTransport } });
  const connections = createConnections({
    resources,
    accounts,
    systemContext,
    catalogue: (await loadCatalogue()).filter((entry) => entry.id === "email"),
    env: ENV,
    isMember: async () => true,
    recordActivity: async () => {},
    bridgedSignIns: null,
    credentialKinds: { email }
  });
  const as = requestContextOptions({ user: { id: userId }, workspace: { id: homeId }, permissions: ["workspace.settings.update"] });
  const accountId = String(account.id);

  const saved = await connections.saveCredentials(accountId, { address: "pat@shop.example", password: "app-password", imapHost: "127.0.0.1", smtpHost: "127.0.0.1" }, as);
  assert.equal(saved.label, "pat@shop.example");
  assert.deepEqual(lookedUp, ["127.0.0.1", "127.0.0.1"], "the check signed in to both servers on this machine");

  const { key } = await accountKey({ integrations: { connections }, call: as }, { id: accountId, pluginId: "email", app: "Email", account: "pat@shop.example" });
  assert.deepEqual(await mailLabels(key), [{ id: "INBOX", name: "INBOX", system: true }, { id: "Sent", name: "Sent", system: true }]);
  assert.deepEqual(lookedUp, ["127.0.0.1", "127.0.0.1", "127.0.0.1"], "the tools reached the same server, the same way");
  assert.deepEqual(mailbox.connected.map((options) => [options.host, options.servername, options.port]), [["127.0.0.1", "127.0.0.1", 993], ["127.0.0.1", "127.0.0.1", 993]]);
});
