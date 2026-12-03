import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// The ready-made public apps' visitor rules (D-66), as installed from their templates: Event sign-ups' and Customer
// feedback's visitors reach only what the template means them to. A visitor sees confirmed events and their public
// fields, signs up only to one of those, and adds feedback; nobody's sign-up or feedback is theirs to list, open,
// change or remove. The fence is the data gate's, held to the installed app's own `public` (as the server compiles it
// for a visitor's call), so each test calls the gate as a visitor would.
const forbidden = (message) => ({ statusCode: 403, code: "apps_visitor_forbidden", message });
const notFound = { statusCode: 404, code: "apps_record_not_found", message: "That record doesn't exist." };

/** A home with `key`'s app installed, the member's ctx, and a visitor's ctx held to the app's visitor rules. */
async function installed(context, key) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: `fence-${key}`.slice(0, 30) });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  const { definition } = await home.apps.apps.get(app.slug, { version: "draft" }, home.options);
  const tables = await home.apps.registry.loadTables(home.options);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = {
    workspaceId: home.workspaceId,
    actor: { type: "visitor", id: null, name: `${app.name} (public form)` },
    via: { kind: "public" },
    visitor,
    access: compile(definition, tables, visitor),
    options: home.job
  };
  const fieldId = (table, name) => tables.find((entry) => entry.key === table).fields.find((field) => field.key === name).id;
  return { gate: home.apps.gate, ctx, visitorCtx, fieldId };
}

test("Event sign-ups' visitors list only confirmed events, with only their public fields", async (context) => {
  const { gate, ctx, visitorCtx, fieldId } = await installed(context, "event_signups");
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  await gate.create(ctx, "events", { title: "Fair", starts: soon, status: "Confirmed", notes: "Bring a friend" });
  const planned = await gate.create(ctx, "events", { title: "Secret launch", starts: soon, status: "Planned" });
  const { records } = await gate.read(visitorCtx, "events");
  const named = (name) => fieldId("events", name);
  assert.deepEqual(records.map((record) => record[named("title")]), ["Fair"]);
  assert.deepEqual(
    Object.keys(records[0]).sort(),
    ["id", "obsolete", ...["title", "starts", "ends", "notes", "status"].map(named)].sort(),
    "the place, organiser and poster stay the home's"
  );
  await assert.rejects(gate.get(visitorCtx, "events", planned.id), notFound);
  await assert.rejects(gate.update(visitorCtx, "events", planned.id, { status: "Confirmed" }), forbidden("Visitors can't change Events."));
});

test("Event sign-ups' visitors sign up only to a confirmed event", async (context) => {
  const { gate, ctx, visitorCtx } = await installed(context, "event_signups");
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: soon, status: "Confirmed" });
  const planned = await gate.create(ctx, "events", { title: "Secret launch", starts: soon, status: "Planned" });
  await assert.rejects(
    gate.create(visitorCtx, "signups", { event: planned.id, name: "Eve", email: "eve@example.com" }),
    { statusCode: 400, code: "apps_link_value_missing", message: "Event: that Events doesn't exist." }
  );
  const made = await gate.create(visitorCtx, "signups", { event: fair.id, name: "Ola", email: "ola@example.com" });
  assert.deepEqual(Object.keys(made), ["id", "obsolete"], "a visitor gets back none of what they sent");
});

test("Event sign-ups' visitors can't list, open, change or remove anyone's sign-up", async (context) => {
  const { gate, ctx, visitorCtx, fieldId } = await installed(context, "event_signups");
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: new Date(Date.now() + 86400000).toISOString(), status: "Confirmed" });
  const ola = await gate.create(ctx, "signups", { event: fair.id, name: "Ola", email: "ola@example.com", status: "Going" });
  for (const [name, call, message] of [
    ["read", () => gate.read(visitorCtx, "signups"), "Visitors can't list Signups."],
    ["get", () => gate.get(visitorCtx, "signups", ola.id), "Visitors can't open records of Signups."],
    ["totals", () => gate.totals(visitorCtx, "signups", { groupBy: fieldId("signups", "status") }), "Visitors can't list Signups."],
    ["update", () => gate.update(visitorCtx, "signups", ola.id, { name: "Eve" }), "Visitors can't change Signups."],
    ["markObsolete", () => gate.markObsolete(visitorCtx, "signups", ola.id), "Visitors can't remove records from Signups."]
  ]) await assert.rejects(call(), forbidden(message), name);
  // A link's label is all getMany gives a visitor, and only of rows they reach: no sign-up is one.
  assert.deepEqual([...(await gate.getMany(visitorCtx, "signups", [ola.id])).keys()], [], "nobody's sign-up, even by its id");
});

test("Customer feedback's visitors send feedback and read none of anyone's", async (context) => {
  const { gate, ctx, visitorCtx, fieldId } = await installed(context, "feedback");
  const kim = await gate.create(ctx, "feedback", { rating: 2, comments: "Late again", email: "kim@example.com", status: "New" });
  const made = await gate.create(visitorCtx, "feedback", { rating: 5, comments: "Lovely" });
  assert.deepEqual(Object.keys(made), ["id", "obsolete"], "a visitor gets back none of what they sent");
  for (const [name, call, message] of [
    ["read", () => gate.read(visitorCtx, "feedback"), "Visitors can't list Feedback."],
    ["get", () => gate.get(visitorCtx, "feedback", kim.id), "Visitors can't open records of Feedback."],
    ["totals", () => gate.totals(visitorCtx, "feedback", { groupBy: fieldId("feedback", "rating") }), "Visitors can't list Feedback."],
    ["update", () => gate.update(visitorCtx, "feedback", kim.id, { comments: "Great" }), "Visitors can't change Feedback."],
    ["markObsolete", () => gate.markObsolete(visitorCtx, "feedback", kim.id), "Visitors can't remove records from Feedback."]
  ]) await assert.rejects(call(), forbidden(message), name);
});
