import assert from "node:assert/strict";
import test from "node:test";
import { layerAsk, layerRecords } from "../../packages/apps/src/server/layerAccess.js";

// How the platform's layer work reaches a home (D-253, D-254): its records only by the calls a layer makes, and a
// provider only as a person of the home. The data gate and the bots' connected apps are stand-ins, every call kept.

test("the layer's records refuse a call a layer never makes, rather than reading for it", async () => {
  const called = [];
  const gate = new Proxy({}, { get: (_gate, name) => async (...args) => called.push([name, ...args]) });
  const rec = layerRecords(gate, { options: {} }, [{ id: "t1", key: "contacts", obsolete: false, fields: [] }]);
  await assert.rejects(rec("delete", "contacts", "7"), { message: "the layer's records have no delete" });
  assert.deepEqual(called, []);
});

test("a provider is asked as the person kept for the calendar or book, and with no one kept it's the calendar's problem in words, asking nobody", async () => {
  const runs = [];
  const connected = () => ({ run: async (call, request, mode) => (runs.push([call.context.actorId, request, mode]), { status: "done" }) });
  const systemContext = () => ({ forWorkspace: (workspaceId, { actorId }) => ({ workspaceId, actorId }) });
  const ask = layerAsk({ connected, systemContext }, {
    workspaceId: "5",
    actorOf: (owner) => owner.linked_by,
    providers: { Google: "google-calendar" },
    personAsked: true,
    missing: "no one is kept as the person who linked this calendar: link it again"
  });
  assert.deepEqual(await ask({ provider: "Google", account: "", linked_by: "" }, "calendar_info.changes", {}), {
    error: "no one is kept as the person who linked this calendar: link it again"
  });
  assert.deepEqual(runs, [], "nobody asked");
  assert.deepEqual(await ask({ provider: "Google", account: "pat@example.com", linked_by: "9" }, "change_calendar_event", { eventId: "e1" }), { status: "done" });
  assert.deepEqual(runs, [["9", { app: "google-calendar", action: "change_calendar_event", input: { eventId: "e1", personAsked: true }, account: "pat@example.com" }, "button"]]);
});

test("a provider's refusal keeps its code, so a picker tells a refusal of one kind from another", async () => {
  const connected = () => ({
    run: async () => {
      throw Object.assign(new Error("No Outlook account is connected yet: one is added in Connect accounts."), { code: "apps_connected_not_connected" });
    }
  });
  const systemContext = () => ({ forWorkspace: (workspaceId, { actorId }) => ({ workspaceId, actorId }) });
  const ask = layerAsk({ connected, systemContext }, { workspaceId: "5", actorOf: () => "9", providers: { Outlook: "outlook" }, missing: "no one" });
  assert.deepEqual(await ask({ provider: "Outlook", account: "" }, "calendar_info.calendars", {}), {
    error: "No Outlook account is connected yet: one is added in Connect accounts.",
    code: "apps_connected_not_connected"
  });
});
