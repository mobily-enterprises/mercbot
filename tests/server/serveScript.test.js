import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// scripts/serve.sh starts Mercbot (bin/server.js) and hands it the stop: SIGTERM or SIGINT goes to Mercbot, which drains
// (bin/server.js), and serve.sh waits until it has exited, then exits with its status, so systemd and a host's process
// manager see Mercbot's own end (D-19). It runs here from a copy of Mercbot's folder of the test's own, already in its
// namespace (MERCBOT_NAMESPACE, as scripts/namespace.sh hands it on), with a stand-in for bin/server.js that says on
// standard output when it is ready and which signal it got, drains until the test lets it finish, and exits 7.
const SERVE = new URL("../../scripts/serve.sh", import.meta.url).pathname;

const STAND_IN_SERVER = `const { existsSync } = require("node:fs");
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    console.log("draining after " + signal);
    const drained = setInterval(() => {
      if (!existsSync(process.env.DRAINED)) return;
      clearInterval(drained);
      console.log("drained");
      process.exit(7);
    }, 10);
  });
}
setInterval(() => {}, 60000);
console.log("ready");
`;

/**
 * Runs serve.sh on the stand-in, sends it `signal` once the stand-in is ready, lets the stand-in finish once it says it
 * drains; answers serve.sh's exit status and everything said on its standard output.
 */
async function stopWith(context, signal) {
  const root = await tempFolder(context, "mercbot-serve-");
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "bin"));
  copyFileSync(SERVE, path.join(root, "scripts", "serve.sh"));
  writeFileSync(path.join(root, "bin", "server.js"), STAND_IN_SERVER);
  const drained = path.join(root, "drained");
  const serve = spawn("bash", [path.join(root, "scripts", "serve.sh")], {
    env: { PATH: process.env.PATH, HOME: root, MERCBOT_NAMESPACE: "own", DRAINED: drained },
    stdio: ["ignore", "pipe", "inherit"]
  });
  let said = "";
  serve.stdout.setEncoding("utf8");
  serve.stdout.on("data", (text) => {
    said += text;
    if (said === "ready\n") serve.kill(signal);
    if (said === `ready\ndraining after SIGTERM\n`) writeFileSync(drained, "");
  });
  // Its status once it has exited, and everything said once the stand-in, which shares its standard output, has gone too.
  const [status] = await Promise.all([
    new Promise((resolve) => serve.on("exit", (code, killed) => resolve(killed ?? code))),
    new Promise((resolve) => serve.stdout.on("close", resolve))
  ]);
  return { status, said };
}

test("serve.sh hands SIGTERM to Mercbot, and exits with Mercbot's status once it has drained", async (context) => {
  assert.deepEqual(await stopWith(context, "SIGTERM"), { status: 7, said: "ready\ndraining after SIGTERM\ndrained\n" });
});

test("serve.sh hands SIGINT to Mercbot as SIGTERM, and exits with Mercbot's status once it has drained", async (context) => {
  assert.deepEqual(await stopWith(context, "SIGINT"), { status: 7, said: "ready\ndraining after SIGTERM\ndrained\n" });
});
