import assert from "node:assert/strict";
import test from "node:test";
import { createStarterApps } from "../../packages/apps/src/server/starterApps.js";
import { sendOnSubmit } from "../../packages/apps/src/server/submitSends.js";
import { GateError } from "../../packages/apps/src/server/validate.js";
import { createViews } from "../../packages/apps/src/server/views.js";

// The apps' failures nobody would otherwise hear of, or would hear of in the wrong words: a view that couldn't be read
// isn't "No view", a starter apps' retry that couldn't be set is logged, and a form's send that failed for the server's
// own reason doesn't show its cause to the member.

/** The views on stand-ins, whose read of an app fails with `failure`. */
const viewsFailing = (failure) => createViews({
  resources: { apps: {}, appVersions: {}, appPins: {}, auditEvents: {} },
  records: {},
  systemContext: () => ({}),
  registry: {},
  apps: { find: async () => { throw failure; } },
  runtime: {}
});

test("a view that couldn't be read for the server's own reason stays that failure, never \"No view\"", async () => {
  const lost = new Error("connection to the database lost at 10.0.0.4");
  await assert.rejects(viewsFailing(lost).get("deals", {}), lost);
  const missing = viewsFailing(new GateError(404, "No app \"deals\".", { code: "apps_app_not_found" }));
  await assert.rejects(missing.get("deals", {}), { statusCode: 404, code: "apps_view_not_found", message: "No view \"deals\"." });
});

test("starter apps and Calendar whose next try couldn't be set say so in the log", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const settings = { id: "1", starterAppsAt: null, sampleCalendarAt: null };
  const stuck = new Error("connection to the database lost at 10.0.0.4");
  const appSettings = {
    query: async () => ({ records: [settings] }),
    withTransaction: async (_options, work) => work({}),
    createMany: async () => {},
    lock: async () => settings,
    patch: async (_id, values) => {
      if (Object.values(values).includes(null)) throw stuck;
    }
  };
  const starters = createStarterApps({
    appSettings,
    appRows: { query: async () => ({ records: [] }), queryAll: async () => [] },
    installTemplate: async () => { throw new Error("the template couldn't be read"); },
    apps: { list: async () => ({ apps: [] }), publish: async () => {} },
    ensureTable: async () => {}
  });
  await starters.ensure({});
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["Adding a home's starter apps failed; they're tried again at its next open: the template couldn't be read"],
    ["A home's starter apps couldn't be set to be tried again; they won't be added until it's cleared.", stuck],
    ["Adding a home's Calendar failed; it's tried again at its next open: the template couldn't be read"],
    ["A home's Calendar couldn't be set to be tried again; it won't be added until it's cleared.", stuck]
  ]);
});

test("a form's send that fails for the server's own reason tells the member it wasn't sent, without its cause", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const signups = { id: "t_s", key: "signups", label: "Sign-ups", fields: [{ id: "f_e", key: "email", label: "Email", type: "email", options: {}, obsolete: false }] };
  const loaded = { app: { id: "a_1", name: "Events" }, tableNamed: () => signups };
  const form = { onSubmit: [{ email: { to: "=record.email", subject: "You're in", text: "See you." } }, { notify: { to: "owners", text: "New sign-up" } }] };
  const made = { table: "signups", id: "9", values: { email: "ana@example.com" } };
  const page = { variables: {}, scope: {}, functions: null };
  const lost = new Error("getaddrinfo ENOTFOUND gmail.googleapis.com");
  const sending = {
    email: async () => { throw lost; },
    notify: async () => { throw new GateError(429, "This app has sent its 50 notices for today.", { code: "apps_send_limit" }); }
  };
  const member = { actor: { type: "person", id: "1", name: "Pat" } };
  assert.deepEqual(await sendOnSubmit({ sending }, member, loaded, form, made, page), [
    { notify: "Saved, but the email wasn't sent: it couldn't go out just now." },
    { notify: "Saved, but not sent: This app has sent its 50 notices for today." }
  ]);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["A form's send failed; the record was saved.", lost]]);
});
