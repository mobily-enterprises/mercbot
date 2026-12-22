// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startGateway } from "../../../packages/files/src/server/gateway.js";
import { createPrograms } from "../../../packages/files/src/server/programs.js";
import { __testables } from "../../../packages/files/src/server/shell.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";

// An app's program (D-146) has no internet unless its app asks for it (`"computer": { "internet": true }`); asked, it
// reaches public addresses through a gateway of its own, as a bot's command does (D-126). In real gVisor; the "public"
// address is a stand-in on this machine the gateway is told to use for that name, so nothing reaches the internet.
const skip = toolboxSkip(["gvisor"]);

// Under a TMPDIR as long as production's, so the gateway's socket path is as long as it is there (commandInternet.toolbox.js).
const PRODUCTION_TMPDIR = "/var/lib/mercbot-server-work/tmp";
const longTmp = await fs.mkdtemp(path.join(os.tmpdir(), "p".repeat(Math.max(1, PRODUCTION_TMPDIR.length - os.tmpdir().length - 7))));
process.env.TMPDIR = longTmp;
const HELLO = "Hello from the stand-in internet";
const FETCH = "python3 -c 'import urllib.request; print(urllib.request.urlopen(\"http://files.example.test/hello.txt\", timeout=10).read().decode().strip())'";

let world = null;
before(async () => {
  if (skip) return;
  const web = http.createServer((_request, response) => response.end(`${HELLO}\n`));
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  const standIns = new Map([["files.example.test:80", { address: "127.0.0.1", port: web.address().port }]]);
  const meter = { startComputation: async () => ({ blockSeconds: 600, renew: async () => true, settle: async () => true }) };
  // The bots' minutes and homes' days are the database's (internetLimits.integration.test.js): here only the run's own limits.
  const internet = { limits: __testables.LIMITS.internet, forGateway: () => null, removeOld: async () => 0 };
  const programs = createPrograms({ env: testServerEnv(), meter, internet, gateway: (options) => startGateway({ ...options, standIns }) });
  world = { web, programs };
});
after(async () => {
  if (world) {
    await world.programs.close?.();
    await new Promise((resolve) => world.web.close(resolve));
  }
  await fs.rm(longTmp, { recursive: true, force: true });
});

const ran = (internet) => world.programs.run({ workspaceId: "1", botId: "1", command: `${FETCH}; echo "exit=$?"`, seconds: 30, internet });

test("an app's program asked for the internet reaches a public address through its gateway", { skip }, async () => {
  const result = await ran(true);
  assert.equal(result.output, `${HELLO}\nexit=0\n`);
});

test("an app's program not asked for it has no internet", { skip }, async () => {
  const result = await ran(false);
  assert.match(result.output, /\nurllib\.error\.URLError: <urlopen error \[Errno -3\] Temporary failure in name resolution>\nexit=1\n$/u);
});
