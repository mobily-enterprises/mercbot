import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { FailuresFeature } from "../../packages/account/src/server/FailuresFeature.js";
import { failureServer } from "../support/failureServer.mjs";

// Each unexpected failure goes, after its answer, to the recorder a copy built on Mercbot provides
// (`mercbot.failure-recorder`, FailuresFeature.js, D-312); a recorder that fails changes nothing of the answer.

/** A server with failure references and the recorder `recorder`, given as the failures feature gives it. */
async function serverRecording(context, recorder) {
  const { app, lines } = failureServer(context);
  await FailuresFeature.setup({ fastify: app, http: { router: { register: () => {} } }, failureRecorder: recorder });
  app.decorateRequest("user", null);
  app.addHook("onRequest", async (request) => {
    request.user = { id: "17" };
  });
  app.post("/api/notes", async () => {
    throw new Error("The notes table is locked.");
  });
  return { app, lines };
}

test("the recorder gets the failure after its answer: its reference, route, person and cause, never the request's body", async (context) => {
  const recorded = [];
  const { app } = await serverRecording(context, { record: async (failure) => recorded.push(failure) });
  const answer = await app.inject({ method: "POST", url: "/api/notes?token=abc", payload: { text: "my secret note" } });
  await new Promise(setImmediate);
  const [failure, ...more] = recorded;
  assert.deepEqual(
    { ...failure, at: typeof failure.at, stack: failure.stack.startsWith("Error: The notes table is locked.") },
    {
      ref: answer.json().details.ref, at: "string", source: "server", status: 500, code: "internal_server_error", message: "The notes table is locked.",
      stack: true, method: "POST", route: "/api/notes", page: "", userId: "17", homeId: null
    }
  );
  assert.equal(more.length, 0);
  assert.doesNotMatch(JSON.stringify(failure), /my secret note|token=abc/u);
});

test("a recorder that fails leaves the answer as it was and is logged as a warning", async (context) => {
  const { app, lines } = await serverRecording(context, { record: async () => { throw new Error("The table is gone."); } });
  const answer = await app.inject({ method: "POST", url: "/api/notes" });
  await new Promise(setImmediate);
  assert.equal(answer.statusCode, 500);
  const warning = lines.find((line) => line.msg === "Recording a failure failed");
  assert.deepEqual([warning.ref, warning.reason], [answer.json().details.ref, "The table is gone."]);
});

test("without a recorder, a failure is only logged", async (context) => {
  const { app, lines } = await serverRecording(context, null);
  const answer = await app.inject({ method: "POST", url: "/api/notes" });
  assert.deepEqual(lines.filter((line) => line.msg === "Unexpected failure").map((line) => line.ref), [answer.json().details.ref]);
});

test("the log line of a failure holds its words scrubbed, never what the error carried", async (context) => {
  const { app, lines } = await serverRecording(context, null);
  const token = randomBytes(24).toString("hex");
  app.post("/api/people", async () => {
    throw Object.assign(new Error(`duplicate key value violates unique constraint for ada@example.com (${token})`), {
      code: "23505",
      detail: "Key (email)=(ada@example.com) already exists."
    });
  });
  await app.inject({ method: "POST", url: "/api/people" });
  const [line] = lines.filter((entry) => entry.msg === "Unexpected failure");
  assert.deepEqual([line.err.message, line.err.code], ["duplicate key value violates unique constraint for [removed] ([removed])", "23505"]);
  assert.match(line.err.stack, /^Error: duplicate key value violates unique constraint for \[removed\] \(\[removed\]\)\n/u);
  assert.doesNotMatch(JSON.stringify(line), new RegExp(`ada@example\\.com|${token}`, "u"));
});
