import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { frameworkErrors } from "../../server.js";
import { failureServer } from "../support/failureServer.mjs";

// Every unexpected failure (a 5xx answer, a 501 aside) is answered with a reference, `details.ref` and the X-Mercbot-Ref
// header, and logged once under it with its real cause (failures.js, D-312). The answers here are sent as JSKIT's error
// handler sends them; productionStart.integration.test.js checks the whole server's.

const REF = /^[A-HJKMNP-Z2-9]{4}$/u;

test("a route's unexpected failure answers with a reference, and the log names the same one with the real cause", async (context) => {
  const { app, failuresLogged } = failureServer(context);
  app.get("/api/notes/:id", async () => {
    throw new Error("connect ECONNREFUSED 10.0.0.7:5432");
  });
  const answer = await app.inject({ method: "GET", url: "/api/notes/7?secret=x" });
  const { ref } = answer.json().details;
  assert.match(ref, REF);
  assert.deepEqual([answer.statusCode, answer.json().error, answer.headers["x-mercbot-ref"]], [500, "Internal server error.", ref]);
  const [line, ...more] = failuresLogged();
  assert.deepEqual(
    [line.ref, line.err.message, line.method, line.route, line.status, more.length],
    [ref, "connect ECONNREFUSED 10.0.0.7:5432", "GET", "/api/notes/:id", 500, 0]
  );
  assert.doesNotMatch(JSON.stringify(line), /secret=x/u);
});

test("a deliberate 5xx (a computer that didn't start) gets a reference too", async (context) => {
  const { app, failuresLogged } = failureServer(context);
  app.post("/api/computer/open", async () => {
    throw Object.assign(new Error("The computer didn't start."), { status: 503, code: "computer_open_failed" });
  });
  const answer = await app.inject({ method: "POST", url: "/api/computer/open" });
  // Its words are hidden as every 5xx's but an AppError's; its code is kept.
  assert.deepEqual([answer.statusCode, answer.json().error, answer.json().code], [503, "Internal server error.", "computer_open_failed"]);
  assert.match(answer.json().details.ref, REF);
  assert.deepEqual(failuresLogged().map((line) => [line.ref, line.err.code]), [[answer.json().details.ref, "computer_open_failed"]]);
});

test("a refusal (4xx) and an operation not offered (501) get no reference and log no failure", async (context) => {
  const { app, failuresLogged } = failureServer(context);
  app.get("/api/refused", async () => {
    throw Object.assign(new Error("That note isn't here."), { status: 404, code: "note_not_found" });
  });
  app.get("/api/not-offered", async () => {
    throw new AppError(501, "Not offered here.", { code: "not_offered" });
  });
  for (const url of ["/api/refused", "/api/not-offered"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.deepEqual([answer.json().details, answer.headers["x-mercbot-ref"]], [undefined, undefined], url);
  }
  assert.deepEqual(failuresLogged(), []);
});

test("a 501 another service answered (a files bucket's NotImplemented) is a failure, with a reference", async (context) => {
  const { app, failuresLogged } = failureServer(context);
  app.put("/api/files/notes.txt", async () => {
    throw Object.assign(new Error("The files bucket answered PUT notes.txt with 501 NotImplemented"), { status: 501, code: "NotImplemented" });
  });
  const answer = await app.inject({ method: "PUT", url: "/api/files/notes.txt" });
  assert.match(answer.json().details.ref, REF);
  assert.deepEqual(failuresLogged().map((line) => [line.ref, line.err.code]), [[answer.json().details.ref, "NotImplemented"]]);
});

test("the router's own 500 (a constraint that failed) gets a reference, logged with its cause", async (context) => {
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
  const { app, failuresLogged } = failureServer(context, { frameworkErrors, constraints: { failing } });
  const recorded = [];
  app.failures.useRecorder({ record: async (failure) => recorded.push(failure) });
  app.get("/api/notes", { constraints: { failing: "yes" } }, async () => ({ ok: true }));
  const answer = await app.inject({ method: "GET", url: "/api/notes" });
  assert.deepEqual([answer.statusCode, answer.json().message, answer.headers["x-mercbot-ref"]], [500, "Something went wrong.", answer.json().details?.ref]);
  assert.match(answer.json().details.ref, REF);
  assert.deepEqual(failuresLogged().map((line) => [line.ref, line.err.code]), [[answer.json().details.ref, "FST_ERR_ASYNC_CONSTRAINT"]]);
  // Recorded once, by frameworkErrors itself: no hook runs for the router's answer.
  await new Promise(setImmediate);
  assert.deepEqual(recorded.map((failure) => [failure.ref, failure.status, failure.method]), [[answer.json().details.ref, 500, "GET"]]);
});

test("a JSON:API failure carries its reference where JSKIT's client keeps it, each error's meta.params", async (context) => {
  const { app, failuresLogged } = failureServer(context);
  app.get("/api/w/:workspaceSlug/members", async (_request, reply) => {
    reply.code(500).type("application/vnd.api+json");
    return { errors: [{ status: "500", code: "internal_server_error", title: "Internal server error.", meta: { params: {} } }] };
  });
  const answer = await app.inject({ method: "GET", url: "/api/w/home/members" });
  const { ref } = answer.json().details;
  assert.match(ref, REF);
  assert.deepEqual([answer.json().errors[0].meta.params, failuresLogged().map((line) => line.ref)], [{ ref }, [ref]]);
});
