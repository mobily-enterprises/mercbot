import assert from "node:assert/strict";
import test from "node:test";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// An account's own name is its label everywhere a person reads it: the Add account step asks for a "Label for the new account (optional)",
// the rename field is "Account label", and an empty rename is refused in the same words as an add that needs one. The
// refusal comes before anything is read, so the service has empty stand-ins.
test("renaming an account to nothing is refused, asking for a label as adding one does", async () => {
  const integrations = createIntegrationsService({ resources: {}, accounts: {}, catalogue: {}, connections: {}, profiles: {}, systemContext: () => ({}) });
  await assert.rejects(integrations.renameAccount("4", "   ", {}), {
    status: 400,
    code: "integrations_account_name_missing",
    message: "Give the account a label, such as work or family."
  });
});
