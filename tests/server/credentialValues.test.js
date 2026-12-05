import assert from "node:assert/strict";
import test from "node:test";
import { credentialKind, credentialValues } from "../../packages/integrations/src/server/credentials.js";

// An app's API credentials form (D-93): the values read are only the fields its plugin.json declares, each trimmed; a
// missing one is refused naming it unless it's optional, and one past its length (500 unless the field says) is refused
// too. An app connected another way has no kind of credentials to check them with.

const APP = Object.freeze({
  name: "Acme",
  credentials: Object.freeze({
    kind: "acme",
    fields: Object.freeze([
      { id: "clientId", label: "Client ID" },
      { id: "secret", label: "Client secret", maxLength: 40 },
      { id: "team", label: "Team", optional: true }
    ])
  })
});

test("the form's values are the declared fields, trimmed, an optional one left out when empty", () => {
  assert.deepEqual(credentialValues(APP, { clientId: " id-1 ", secret: "s3cret", team: "  ", extra: "never read" }), { clientId: "id-1", secret: "s3cret" });
  assert.deepEqual(credentialValues(APP, { clientId: "id-1", secret: "s3cret", team: " Ops " }), { clientId: "id-1", secret: "s3cret", team: "Ops" });
});

test("a missing field is refused naming it, and so is one past its length", () => {
  for (const body of [{ secret: "s3cret" }, { clientId: "  ", secret: "s3cret" }, null]) {
    assert.throws(() => credentialValues(APP, body), {
      statusCode: 400,
      code: "integrations_credentials_field_missing",
      message: "Fill in Client ID."
    }, JSON.stringify(body));
  }
  assert.deepEqual(credentialValues(APP, { clientId: "i".repeat(500), secret: "s".repeat(40) }), { clientId: "i".repeat(500), secret: "s".repeat(40) });
  assert.throws(() => credentialValues(APP, { clientId: "i".repeat(501), secret: "s" }), {
    statusCode: 400,
    code: "integrations_credentials_field_long",
    message: "Client ID is too long."
  });
  assert.throws(() => credentialValues(APP, { clientId: "i", secret: "s".repeat(41) }), {
    statusCode: 400,
    code: "integrations_credentials_field_long",
    message: "Client secret is too long."
  });
});

test("an app connected another way has no credentials to check, and says so", () => {
  const kinds = { acme: { name: "Acme" } };
  assert.equal(credentialKind(APP, kinds), kinds.acme);
  for (const [plugin, app] of [[{ name: "Gmail", oauth: {} }, "Gmail"], [{ ...APP, credentials: { ...APP.credentials, kind: "other" } }, "Acme"], [null, "this app"]]) {
    assert.throws(() => credentialKind(plugin, kinds), {
      statusCode: 409,
      code: "integrations_credentials_unsupported",
      message: `${app} isn't connected with API credentials.`
    }, app);
  }
});
