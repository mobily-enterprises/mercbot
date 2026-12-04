import assert from "node:assert/strict";
import test from "node:test";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// An app's action is switched off or on for the whole home, by its owners and admins (`workspace.settings.update`). The
// refusal comes before anything is read, so the service has empty stand-ins and an empty catalogue: an owner gets past
// it to the catalogue, which has no such app.
const integrations = createIntegrationsService({
  resources: {},
  accounts: createAccounts({ pluginAccounts: {}, systemContext: () => ({}) }),
  catalogue: [],
  connections: {},
  profiles: {},
  systemContext: () => ({})
});

test("a member who doesn't manage the home can't switch an app's action off; an owner or admin gets past that check", async () => {
  await assert.rejects(integrations.switchAction("no-such-app", "read", false, { context: { permissions: ["workspace.chats.read"] } }), {
    status: 403,
    code: "integrations_actions_forbidden",
    message: "Only the home's owners and admins can switch an app's actions on or off."
  });
  await assert.rejects(integrations.switchAction("no-such-app", "read", false, { context: { permissions: ["workspace.settings.update"] } }), {
    status: 404,
    code: "integrations_app_not_found"
  });
});
