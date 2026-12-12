import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { buildSednaTools } from "../../packages/bots/src/server/sednaTools.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// A Sedna attachment is saved under /files/chat/Sedna/<the message's subject>/<the attachment's name> (sednaTools.js
// `save`). Both names are written by whoever sent the email, outside the home, so a name that is only dots and spaces
// (" ..") must never become a "." or ".." folder or file: the store resolves those away, and the attachment would land
// in /files/chat itself, over a file of the chat's with the same name (security pass, 2026-12-06).
const API = "https://acme.sednanetwork.com/platform/2019-01-01";
const PAT = { id: "201", name: "Pat Doe", email: "pat@acme.example", teams: [{ id: "11", name: "Chartering" }] };

/**
 * Sedna's API as a table of "METHOD /path" to [status, body], matched on the whole path below API: one stand-in for the
 * test, whose table `serve(routes)` swaps.
 */
function fakeSedna(context) {
  const routes = {};
  const asked = ({ method, url }) => `${method} ${new URL(url).pathname.slice(new URL(API).pathname.length)}`;
  routeFetch(context, routes, { match: (pattern, request) => pattern === asked(request), otherwise: [404, { errors: [{ status: "404" }] }] });
  return {
    serve: (table) => {
      for (const pattern of Object.keys(routes)) delete routes[pattern];
      Object.assign(routes, table);
    }
  };
}

/** The Sedna tools for Pat, the paths each saved attachment was kept at listed in `kept`. */
function tools() {
  const paced = appKey("9", { app: "Sedna" });
  const integrations = {
    reachableAccounts: async () => [{ id: "9", pluginId: "sedna", name: "", label: "Acme Shipping", status: "connected", home: true }],
    connections: {
      accessToken: async () => ({ accessToken: "key-1", api: API, fetch: paced.fetch }),
      appPerson: async () => ({ person: PAT, via: "email" })
    }
  };
  const kept = [];
  const built = buildSednaTools({
    appFor: () => ({ integrations, call: {} }),
    attempt: async () => ({ error: "No changes in these tests." }),
    attempted: [],
    files: { store: {} },
    place: {},
    keep: async (path) => {
      kept.push(path);
      return path;
    },
    after: [],
    removed: [],
    failed: (error) => ({ error: error.message }),
    statusLine: z.string().optional(),
    inTime: (work) => work,
    untrustedMail: (text) => text
  });
  return { ...built, kept };
}

const message = (subject) => ({
  id: "1001",
  type: "message",
  attributes: { subject, fromName: "Kim Broker", fromEmail: "kim@brokers.example", receivedAt: "2026-11-19T08:00:00Z" },
  relationships: { team: { data: [{ id: "11", type: "team" }] } }
});

test("a Sedna attachment whose subject or name is only dots and spaces is saved inside the Sedna folder, never over the chat's files", async (context) => {
  const sedna = fakeSedna(context);
  for (const [subject, name, path] of [
    [" ..", "recap.pdf", "/files/chat/Sedna/message 1001/recap.pdf"],
    [". ..", "recap.pdf", "/files/chat/Sedna/message 1001/recap.pdf"],
    [".. .", "recap.pdf", "/files/chat/Sedna/message 1001/recap.pdf"],
    ["Fixture recap", " ..", "/files/chat/Sedna/Fixture recap/attachment 701"],
    ["Fixture recap", ". .", "/files/chat/Sedna/Fixture recap/attachment 701"]
  ]) {
    sedna.serve({
      "GET /message/1001": [200, { data: message(subject) }],
      "GET /message/1001/document": [200, { data: [{ id: "701", attributes: { name, type: "application/pdf", size: 20 } }] }],
      "GET /download/document/701": [200, { pdf: "recap" }]
    });
    const { sednaAttachments, kept } = tools();
    const saved = await sednaAttachments.execute({ action: "save_all", id: "1001" });
    const named = `${JSON.stringify(subject)} / ${JSON.stringify(name)}`;
    assert.deepEqual(saved.result?.saved, [path], named);
    assert.deepEqual(kept, [path], `${named}: kept where it says it was saved`);
  }
});
