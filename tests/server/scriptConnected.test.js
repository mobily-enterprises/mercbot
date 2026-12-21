import assert from "node:assert/strict";
import test from "node:test";
import { createScriptConnected } from "../../packages/apps/src/server/scriptConnected.js";
import { providerProblem } from "../../packages/apps/src/server/calendarSync.js";

// Bug 71's guard on the screens' own path: a ready-made part (Calendars, Address books) asks its providers through a
// run's connected calls, and a refusal on Mercbot's side keeps its code there, so the part offers no Connect beside it.
test("a run's connected call keeps the refusal's code, so a part tells a Mercbot-side refusal from a missing account", async () => {
  const refusals = {
    "google-contacts": Object.assign(new Error("Google Contacts has no action \"contacts_info\" that apps can use."), { code: "apps_connected_no_action" }),
    carddav: Object.assign(new Error("No CardDAV account is connected yet: one is added in Connect accounts."), { code: "apps_connected_not_connected" })
  };
  const scriptConnected = createScriptConnected({
    resources: { apps: { get: async () => ({ connectedAccess: ["google-contacts", "carddav"] }) } },
    systemContext: () => null,
    connected: () => ({ run: async (_call, request) => { throw refusals[request.app]; } })
  });
  const call = scriptConnected.forRun({ options: {}, via: { appId: "1", script: "books" } }, { connected: 5 }, { kind: "data", workspaceId: "1" });
  const asked = (app) => call("run", [app, "contacts_info.books", {}]).then(() => null, (error) => providerProblem(app, { error: error.message, code: error.code }));

  assert.deepEqual(await asked("google-contacts"), {
    provider: "google-contacts", problem: "Google Contacts has no action \"contacts_info\" that apps can use", notAllowed: false, mercbotSide: true
  });
  assert.deepEqual(await asked("carddav"), {
    provider: "carddav", problem: "No CardDAV account is connected yet: one is added in Connect accounts", notAllowed: false
  });
});

// The other refusals connecting can't mend: an app that isn't in Connect apps on this copy, and an input the part's
// own call got wrong.
test("an unknown connected account and an invalid input are Mercbot's side too", () => {
  for (const code of ["apps_connected_unknown", "apps_connected_input_invalid"]) {
    assert.equal(providerProblem("Google", { error: "No.", code }).mercbotSide, true, code);
  }
});
