import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startMcp } from "../../packages/files/src/server/mcpClient.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// How an office app's MCP server's calls end besides an answer (mcpClient.js): a call past its two minutes stops the app,
// an error reply is the caller's refusal, and an app that ends refuses every call still waiting. The stand-in app answers
// initialize and tools/list; of tools/call, "slow" is never answered, "fail" is refused with its own words, "vague" is
// refused with none, and "quit" ends the app.
const STAND_IN_APP = `
let buffer = "";
const answer = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\\n")) >= 0) {
    const { id, method, params } = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (method === "initialize") answer({ id, result: {} });
    if (method === "tools/list") answer({ id, result: { tools: [{ name: "open", description: "Opens a document." }] } });
    if (method !== "tools/call") continue;
    if (params.name === "fail") answer({ id, error: { code: -32000, message: "No document is open." } });
    if (params.name === "vague") answer({ id, error: { code: -32000 } });
    if (params.name === "quit") process.exit(0);
  }
});
process.stdin.on("end", () => process.exit(0));
`;

/** The stand-in app, started as an office app's MCP server is, closed when the test ends. */
async function standInApp(context) {
  const dir = await tempFolder(context, "mb-mcp-client-");
  const script = path.join(dir, "app.mjs");
  await writeFile(script, STAND_IN_APP);
  const app = startMcp(process.execPath, [script]);
  context.after(() => app.close());
  return app;
}

test("a call past two minutes is refused as too long", async (context) => {
  const clock = moduleClock(context, "files/src/server/mcpClient.js");
  const app = await standInApp(context);
  assert.deepEqual(await app.tools(), [{ name: "open", description: "Opens a document." }]);
  let ended = false;
  const refused = assert.rejects(app.call("slow", {}).finally(() => (ended = true)), { message: "The app took too long, so it was stopped." });

  assert.equal((await clock.passTimeout(119_999)).length, 1);
  assert.equal(ended, false);
  await clock.advance(1);

  await refused;
});

test("a call past two minutes stops the app", async (context) => {
  const clock = moduleClock(context, "files/src/server/mcpClient.js");
  const app = await standInApp(context);
  await app.tools();
  const refused = assert.rejects(app.call("slow", {}));
  await clock.passTimeout(120_000);
  await refused;
  // The app would answer tools/list at once; killed, it ends first and the list is refused as the app stopped.
  const listing = app.tools();

  await assert.rejects(listing, { message: "The app stopped." });
  assert.equal(app.stopped, true);
});

test("an app's error reply refuses the call with its own words", async (context) => {
  const app = await standInApp(context);

  await assert.rejects(app.call("fail", {}), { message: "No document is open." });
});

test("an app's error reply without words refuses the call as refused", async (context) => {
  const app = await standInApp(context);

  await assert.rejects(app.call("vague", {}), { message: "The app refused that." });
});

test("an app that ends refuses every call still waiting as stopped", async (context) => {
  const app = await standInApp(context);
  await app.tools();
  const waiting = [app.call("slow", {}), app.call("slow", {}), app.call("quit", {})];

  const ended = await Promise.allSettled(waiting);

  assert.deepEqual(ended.map((result) => [result.status, result.reason?.message]), [
    ["rejected", "The app stopped."],
    ["rejected", "The app stopped."],
    ["rejected", "The app stopped."]
  ]);
  await assert.rejects(app.call("open", {}), { message: "The app stopped." });
});

test("an app that can't start refuses its calls as not started", async () => {
  const app = startMcp(path.join(import.meta.dirname, "no-such-app"), []);

  await assert.rejects(app.tools(), { message: "The app couldn't start." });
});
