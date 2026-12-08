import assert from "node:assert/strict";
import test from "node:test";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// An account's own name is its label everywhere a person reads it: the Add account step asks for a "Label for the new account (optional)",
// the rename field is "Account label", and an empty rename is refused in the same words as an add that needs one. Who
// may change the account is decided first (accountRefusals.integration.test.js), so the stand-in account is the
// person's own; nothing is changed.
test("renaming an account to nothing is refused, asking for a label as adding one does", async () => {
  const patched = [];
  const accounts = { manageableAccount: async (id) => ({ id }), patchAccount: async (...args) => patched.push(args) };
  const integrations = createIntegrationsService({ resources: {}, accounts, catalogue: [], connections: {}, profiles: {}, systemContext: () => ({}) });
  await assert.rejects(integrations.renameAccount("4", "   ", {}), {
    status: 400,
    code: "integrations_account_name_missing",
    message: "Give the account a label, such as work or family."
  });
  assert.deepEqual(patched, []);
});
