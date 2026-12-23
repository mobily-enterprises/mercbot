import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startMcp } from "../../packages/files/src/server/mcpClient.js";
import { tempFolder } from "../support/tempFolder.mjs";

// MCP's tools/list is paged (nextCursor), and an office app's tools are the whole list mcpClient.js answers: every page
// of it, in order. The stand-in app answers initialize, then lists its tools a page at a time, `PAGES` pages of one tool
// each, each page but the last naming the next; with "forever" every page names another. It writes down each page it
// is asked for, before answering, in `asked`.
const standInApp = (pages, asked) => `
import { appendFileSync } from "node:fs";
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
    if (method !== "tools/list") continue;
    const page = Number(params.cursor || 1);
    appendFileSync(${JSON.stringify(asked)}, page + "\\n");
    const next = ${JSON.stringify(pages)} === "forever" || page < ${JSON.stringify(pages)} ? { nextCursor: String(page + 1) } : {};
    answer({ id, result: { tools: [{ name: "tool_" + page }], ...next } });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

async function appListing(context, pages) {
  const dir = await tempFolder(context, "mb-mcp-pages-");
  const script = path.join(dir, "app.mjs");
  const asked = path.join(dir, "asked.txt");
  await writeFile(asked, "");
  await writeFile(script, standInApp(pages, asked));
  const app = startMcp(process.execPath, [script]);
  context.after(() => app.close());
  return { app, asked: async () => (await readFile(asked, "utf8")).split("\n").filter(Boolean).map(Number) };
}

test("an app's tools are every page it lists, in order", async (context) => {
  const { app } = await appListing(context, 3);
  assert.deepEqual(await app.tools(), [{ name: "tool_1" }, { name: "tool_2" }, { name: "tool_3" }]);
});

test("an app that lists page after page for ever is refused after 50 pages", async (context) => {
  const { app, asked } = await appListing(context, "forever");
  await assert.rejects(app.tools(), { message: "The app lists too many tools." });
  assert.deepEqual(await asked(), Array.from({ length: 50 }, (_, index) => index + 1));
});
