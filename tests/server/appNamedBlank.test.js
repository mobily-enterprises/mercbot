import assert from "node:assert/strict";
import test from "node:test";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// The app a bot names (appNamed: by its id or name, else the first whose name holds the words) is no app at all when
// the name is blank: a bot's tool takes any non-empty text, so "  " would otherwise find the catalogue's first app and
// offer a card for it. Read from the catalogue alone; no table is touched.
const CATALOGUE = [{ id: "google-calendar", name: "Google Calendar" }, { id: "gmail", name: "Gmail" }];

test("a blank app name finds no app, and a real one is still found by its name or id", () => {
  const integrations = createIntegrationsService({ resources: {}, accounts: {}, catalogue: CATALOGUE, connections: {}, profiles: {}, systemContext: () => ({}) });
  assert.deepEqual(["", "   ", null].map((wanted) => integrations.appNamed(wanted)), [null, null, null]);
  assert.deepEqual(["gmail", " Gmail ", "calendar"].map((wanted) => integrations.appNamed(wanted)?.id), ["gmail", "gmail", "google-calendar"]);
});
