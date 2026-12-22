import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { frameworkErrors } from "../../server.js";

// What Fastify's router answers before any route is chosen, as server.js gives it Mercbot's words (frameworkErrors):
// the same body for every request, echoing nothing of its address (D-284). The 400 for an address that isn't a valid
// one is tested with the page fallback (pageFallback.test.js).

test("a parameter longer than the router takes is refused as too long, without echoing it", async (context) => {
  const app = Fastify({ frameworkErrors });
  context.after(() => app.close());
  app.get("/api/notes/:id", async () => ({ ok: true }));
  // Fastify's router takes a parameter of up to 100 characters (maxParamLength).
  const answer = await app.inject({ method: "GET", url: `/api/notes/${"x".repeat(101)}<script>` });
  assert.deepEqual([answer.statusCode, answer.json()], [414, { message: "The address is too long.", error: "URI Too Long", statusCode: 414 }]);
});

test("a route's constraint that fails is answered as something gone wrong, without echoing the address", async (context) => {
  // A constraint worked out as the request comes in (asynchronously, as a surface's is), which fails.
  const failing = {
    name: "failing",
    storage() {
      const kept = new Map();
      return { get: (value) => kept.get(value) ?? null, set: (value, store) => kept.set(value, store) };
    },
    validate() {},
    deriveConstraint(_request, _context, done) {
      done(new Error("The constraint couldn't be worked out."));
    },
    mustMatchWhenDerived: true
  };
  const app = Fastify({ frameworkErrors, constraints: { failing } });
  context.after(() => app.close());
  app.get("/api/notes", { constraints: { failing: "yes" } }, async () => ({ ok: true }));
  const answer = await app.inject({ method: "GET", url: "/api/notes?about=<script>" });
  // With the reference every unexpected failure carries, the X-Mercbot-Ref header's (D-312, 74bc3fc0).
  const ref = answer.headers["x-mercbot-ref"];
  assert.match(ref, /^[A-HJKMNP-Z2-9]{4}$/u);
  assert.deepEqual([answer.statusCode, answer.json()], [500, { message: "Something went wrong.", error: "Internal Server Error", statusCode: 500, details: { ref } }]);
});
