import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import { ephemeralStart, freePort } from "../support/freePort.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

const run = promisify(execFile);
const FREE_PORT = new URL("../support/freePort.mjs", import.meta.url).href;
const EACH = 300;

/** `count` ports asked for one after another, as many test files' servers ask, in a process of its own. */
async function portsOfAProcess(claims, count) {
  const script = `import { freePort } from ${JSON.stringify(FREE_PORT)};
const ports = [];
for (let i = 0; i < ${count}; i += 1) ports.push(await freePort({ claims: ${JSON.stringify(claims)} }));
process.stdout.write(JSON.stringify(ports));`;
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", script]);
  return JSON.parse(stdout);
}

test("two processes asking for ports at the same moment never get the same one", async (context) => {
  const claims = await tempFolder(context, "free-port-claims-");
  const [one, other] = await Promise.all([portsOfAProcess(claims, EACH), portsOfAProcess(claims, EACH)]);
  assert.equal(new Set([...one, ...other]).size, 2 * EACH);
});

test("a port lies below the system's ephemeral range, which a server on port 0 and outgoing connections take theirs from", async (context) => {
  const claims = await tempFolder(context, "free-port-claims-");
  const port = await freePort({ claims });
  assert.ok(port >= 1024 && port < ephemeralStart(), `${port} is below ${ephemeralStart()}`);
});
