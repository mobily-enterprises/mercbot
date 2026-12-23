import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { separateHome } from "../support/homes.mjs";

// Who may change a connected account (D-111) is decided before what the call sent is checked: a member who may not
// change someone else's account is refused, never told what a name would have needed, and nobody learns from a field
// error that an account of another home is there.

const MANAGE_FORBIDDEN = Object.freeze({
  statusCode: 403,
  code: "integrations_account_manage_forbidden",
  message: "Only the person who added this account and the home's owners and admins can change it."
});

/** A person's call options in a home, as their request's would be; owners manage it. */
function inHome(userId, homeId, { manages = false } = {}) {
  return requestContextOptions({
    user: { id: userId },
    workspace: { id: homeId },
    membership: { roleSid: manages ? "owner" : "member" },
    permissions: manages ? ["workspace.settings.update"] : []
  });
}

test("a member renaming someone else's account is refused before the name is checked, and nothing changes", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").orderBy("id").first()).id);
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const [kim] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim"
  }).returning("id");
  const homeId = await separateHome(knex, pat, [kim.id]);
  const otherHome = await separateHome(knex, String(kim.id));
  context.after(async () => {
    await knex("workspaces").whereIn("id", [homeId, otherHome]).del();
    await knex("users").where({ id: kim.id }).del();
    await knex.destroy();
  });
  const { integrations } = await startIntegrations(knex, context, { catalogue: [{ id: "gmail", name: "Gmail" }] });
  const owner = inHome(pat, homeId, { manages: true });
  const { accountId } = await integrations.addAccount("gmail", "family", owner);

  const member = inHome(String(kim.id), homeId);
  for (const name of ["", "   ", null]) await assert.rejects(integrations.renameAccount(accountId, name, member), MANAGE_FORBIDDEN);
  // From a home of their own, the account isn't there, whatever the name.
  const notFound = { statusCode: 404, code: "integrations_account_not_found", message: "That account isn't in this home: it may have been removed, perhaps in another tab." };
  await assert.rejects(integrations.renameAccount(accountId, "", inHome(String(kim.id), otherHome, { manages: true })), notFound);
  assert.deepEqual(await knex("plugin_accounts").where({ id: accountId }).select("name"), [{ name: "family" }]);

  // Someone who may change it is still asked for a label.
  await assert.rejects(integrations.renameAccount(accountId, " ", owner), {
    statusCode: 400,
    code: "integrations_account_name_missing",
    message: "Give the account a label, such as work or family."
  });
});
