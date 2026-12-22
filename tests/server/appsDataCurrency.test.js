import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Every page that shows an app's money learns the home's currency from the read it shows it from: an opened app
// (GET /apps/:slug), a view's card (its part with its look), BotApp Center's Data tab (a table's records) and Activity
// (the home's changes), so none shows it in the currency of the last app opened or of another home. The runtime's parts
// are stand-ins: a home in euros, a table of one money field, an app and a view on it.
const PRICES = { id: "t_prices", key: "prices", label: "Prices", titleFieldId: null, fields: [{ id: "f_price", key: "price", label: "Price", type: "money", options: {} }] };
const runtime = {
  gate: {
    tableFor: async () => ({ table: PRICES, tables: [PRICES] }),
    read: async () => ({ records: [{ id: "1", f_price: 1250 }], total: 1 }),
    activity: async () => [],
    canReach: async () => true
  },
  homeZone: { zoneOf: async () => "UTC", currencyOf: async () => "EUR" },
  apps: {
    get: async (slug) => ({
      app: { id: "a1", slug, name: "Prices", kind: slug === "deals" ? "view" : "app", color: "#1E86FC", connectedAccess: [] },
      version: { id: "9", number: 1, draft: false },
      definition: { home: "main", screens: { main: { content: [] } } },
      tables: [PRICES]
    }),
    themeOf: async () => ({})
  },
  scripts: { functionCode: async () => null },
  views: { copyUpdates: async () => [], details: async () => ({}) },
  homePeople: async () => [],
  appBots: { botFor: async () => null, chatNews: async () => null },
  proposalOf: async () => ({ canPropose: false, proposal: null })
};
const routes = registeredRoutes((http) => registerRoutes(http, { appsRuntime: runtime, notices: {}, streams: new Set(), catalogue: QUIET_CATALOGUE }));
const asks = (more = {}) => ({ workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions: [], callOptions: async () => ({}), query: {}, ...more });

test("a table's records come with the home's currency, which the Data tab shows their money in", async () => {
  const answer = await callRoute(routes.get("GET /api/w/:workspaceSlug/app-data/tables/:key/records").handler, asks({ params: { key: "prices" } }));
  assert.deepEqual([answer.body.records.length, answer.body.currency], [1, "EUR"]);
});

test("the home's changes come with its currency, which Activity shows their money in", async () => {
  const answer = await callRoute(routes.get("GET /api/w/:workspaceSlug/app-activity").handler, asks());
  assert.deepEqual([answer.body.events, answer.body.currency], [[], "EUR"]);
});

test("an opened app comes with the home's currency, which its page shows money in", async () => {
  const answer = await callRoute(routes.get("GET /api/w/:workspaceSlug/apps/:slug").handler, asks({ params: { slug: "prices" } }));
  assert.deepEqual([answer.body.app.slug, answer.body.currency], ["prices", "EUR"]);
});

test("a view's part comes with the home's currency beside its look, which its cards show money in", async () => {
  const answer = await callRoute(routes.get("GET /api/w/:workspaceSlug/apps/:slug/part").handler, asks({ params: { slug: "deals" }, query: { look: "1" } }));
  assert.deepEqual([answer.body.app.slug, answer.body.currency], ["deals", "EUR"]);
});
