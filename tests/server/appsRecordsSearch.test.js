import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// The Data tab's search box (GET …/app-data/tables/:key/records?search=): the words, trimmed and in any case, are looked
// for in every stored text, email, phone, choice, long text and URL field; never in a calculated one, which the database
// doesn't hold, nor a number, nor a field put away. The route is called as Fastify calls it, its gate a stand-in that
// keeps what its read was asked; the gate's own SQL for a where is proved in its own tests.
const field = (id, type, options = {}, more = {}) => ({ id, key: id.slice(2), label: id, type, options, ...more });
const TABLE = {
  id: "t1",
  key: "contacts",
  label: "Contacts",
  titleFieldId: "f_name",
  fields: [
    field("f_name", "text"),
    field("f_email", "email"),
    field("f_phone", "phone"),
    field("f_kind", "choice", { choices: ["Friend", "Work"] }),
    field("f_notes", "longtext"),
    field("f_site", "url"),
    field("f_age", "number"),
    field("f_greeting", "text", { formula: '="Dear " + name' }),
    field("f_old", "text", {}, { obsolete: true })
  ]
};

/** The records route on TABLE, with the `where` each read was asked for. */
function searched() {
  const wheres = [];
  const gate = { tableFor: async () => ({ table: TABLE, tables: [TABLE] }), read: async (_ctx, _id, how) => (wheres.push(how.where), { records: [], page: {} }) };
  const routes = registeredRoutes((http) => registerRoutes(http, { appsRuntime: { gate, homeZone: { currencyOf: async () => null } }, notices: {}, streams: new Set(), catalogue: QUIET_CATALOGUE }));
  const handler = routes.get("GET /api/w/:workspaceSlug/app-data/tables/:key/records").handler;
  const request = (query) => ({
    workspace: { id: "3", slug: "home-3" },
    user: { id: "2", displayName: "Ben" },
    permissions: [],
    callOptions: async () => ({}),
    params: { key: "contacts" },
    query
  });
  return { wheres, read: (query) => callRoute(handler, request(query)) };
}

const like = (name) => ({ kind: "like", mode: "contains", field: { name, lower: true }, value: "state.q" });

test("a search looks, lowercased and trimmed, in every stored textual field and never in a calculated one", async () => {
  const { wheres, read } = searched();
  await read({ search: "  Ana " });
  assert.deepEqual(wheres, [{
    plan: { kind: "or", items: ["f_name", "f_email", "f_phone", "f_kind", "f_notes", "f_site"].map(like) },
    variables: { state: { q: "string" }, params: {} },
    values: { state: { q: "ana" }, params: {} }
  }]);
});

test("an empty or blank search reads every record", async () => {
  const { wheres, read } = searched();
  await read({ search: "" });
  await read({ search: "   " });
  await read({});
  assert.deepEqual(wheres, [null, null, null]);
});
