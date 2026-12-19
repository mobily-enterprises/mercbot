import assert from "node:assert/strict";
import test from "node:test";
import { registerFailureRoutes } from "../../packages/account/src/server/failureRoutes.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// A page's own failures reach the server (D-312): POST /api/browser-failures logs each under a new reference and hands
// it to the recorder, for the signed-in person only, a few a minute, and keeps only the page's path.

const REF = /^[A-HJKMNP-Z2-9]{4}$/u;

/** The route, the failures it recorded and the lines it logged. */
function reporting() {
  const recorded = [];
  const logged = [];
  const routes = registeredRoutes((http) => registerFailureRoutes(http, { record: (failure) => recorded.push(failure) }));
  const route = routes.get("POST /api/browser-failures");
  const send = (body) => callRoute(route.handler, {
    body,
    user: { id: "17" },
    log: { warn: (fields, message) => logged.push({ fields, message }) }
  });
  return { route, recorded, logged, send };
}

test("a page's failure is logged and recorded under a new reference, which the page is answered", async () => {
  const { recorded, logged, send } = reporting();
  const answer = await send({ message: "Cannot read properties of undefined (reading 'name')", stack: "TypeError: …\n at chat.js:4", page: "/w/home/chat" });
  assert.match(answer.body.ref, REF);
  assert.deepEqual(
    { ...recorded[0], at: typeof recorded[0].at },
    {
      ref: answer.body.ref, at: "string", source: "browser", status: null, code: "", message: "Cannot read properties of undefined (reading 'name')",
      stack: "TypeError: …\n at chat.js:4", method: "", route: "", page: "/w/home/chat", userId: "17", homeId: null
    }
  );
  const fields = { ref: answer.body.ref, page: "/w/home/chat", message: "Cannot read properties of undefined (reading 'name')", userId: "17" };
  assert.deepEqual(logged, [{ fields, message: "Browser failure" }]);
});

test("only the page's path is kept, never its query or fragment", async () => {
  const { recorded, send } = reporting();
  await send({ message: "Failed", page: "/w/home/search?q=my+bank+code#top" });
  assert.equal(recorded[0].page, "/w/home/search");
});

test("a full address sent as the page keeps only its path", async () => {
  const { recorded, send } = reporting();
  await send({ message: "Failed", page: "https://elsewhere.example/w/home/search?q=my+bank+code" });
  await send({ message: "Failed", page: "http://[" });
  assert.deepEqual(recorded.map((failure) => failure.page), ["/w/home/search", ""]);
});

test("a report without a message is refused, and nothing is recorded", async () => {
  const { recorded, send } = reporting();
  await assert.rejects(send({ message: "  ", page: "/w/home" }), { status: 400, code: "browser_failure_without_message" });
  assert.deepEqual(recorded, []);
});

test("only a signed-in person's pages may report, 20 a minute at most, 8 KB each", () => {
  const { route } = reporting();
  assert.deepEqual(
    [route.meta.auth, route.meta.rateLimit, route.meta.bodyLimit],
    ["required", { max: 20, timeWindow: "1 minute" }, 8192]
  );
});
