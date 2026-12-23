import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// A draft screen's picture (D-334) is asked for by the screen's key, its params as text or numbers, and a width a phone
// or a tablet has, 320 to 1024 whole pixels: anything else is refused before a browser is started.

const REFUSED = {
  status: 400,
  body: { error: "Ask for a screen of the draft by its key, its params as text, and a width from 320 to 1024.", code: "apps_picture_ask", params: {} }
};

/** Ben's ask for a picture of the draft of "notes" in home 3, `body` as sent; the drawing never starts. */
async function ask(body) {
  const drawn = [];
  const screenPictures = { draw: async (...args) => drawn.push(args), tickets: {} };
  const routes = registeredRoutes((http) => registerRoutes(http, { appsRuntime: {}, notices: {}, streams: new Set(), catalogue: QUIET_CATALOGUE, screenPictures }));
  const request = {
    workspace: { id: "3", slug: "home-3" },
    user: { id: "2", displayName: "Ben" },
    permissions: [],
    callOptions: async () => ({}),
    params: { workspaceSlug: "home-3", slug: "notes" },
    headers: {},
    body,
    server: { server: {} }
  };
  const answer = await callRoute(routes.get("POST /api/w/:workspaceSlug/apps/:slug/screen-picture").handler, request);
  return { answer, drawn };
}

for (const [what, body] of [
  ["a width under 320", { screen: "main", width: 319 }],
  ["a width over 1024", { screen: "main", width: 1025 }],
  ["a width that isn't whole", { screen: "main", width: 390.5 }],
  ["params given as a list", { screen: "main", params: ["a"] }],
  ["a param that is neither text nor a number", { screen: "main", params: { id: { nested: true } } }],
  ["a screen key over 200 characters", { screen: "s".repeat(201) }]
]) {
  test(`a picture asked for with ${what} is refused, and nothing is drawn`, async () => {
    const { answer, drawn } = await ask(body);
    assert.deepEqual(answer, REFUSED);
    assert.deepEqual(drawn, []);
  });
}
