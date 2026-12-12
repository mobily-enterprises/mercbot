import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { tempFolder } from "../support/tempFolder.mjs";

// When Drive turns down the key a home's rclone has, Mercbot renews it at once (remoteMounts.js keyRefused, D-80); a
// renewal that fails for a reason other than Google's refusal (Google not answering) isn't tried again for 15 s, then
// twice as long after each failure, up to 5 minutes. Here on a server listening on a Unix socket (D-268), whose Drive
// move hands rclone its key: a stand-in `rclone`, first on PATH, logs that Drive turned its key down, then its stats,
// and waits for the test before it logs it again, while the test moves the clock (Date) to the moment it's about.
const NOW = Date.UTC(2027, 0, 4, 9, 0, 0);
const HOUR = 3600 * 1000;
const TURNED_DOWN = "googleapi: Error 401: Request had invalid authentication credentials., authError";

// The moments (ms after the first) rclone logs that Drive turned its key down, and how many renewals were asked by then:
// at once; not before 15 s; then after 30 s, 60 s, 120 s, 240 s, and 300 s at most, not 480.
const STEPS = [
  [0, 1], [14_999, 1], [15_000, 2], [44_999, 2], [45_000, 3], [105_000, 4], [225_000, 5], [465_000, 6], [764_999, 6], [765_000, 7]
];

test("a key renewal that fails for another reason than Google's refusal is tried again after 15 s, then twice as long each time, up to 5 minutes", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const dir = await tempFolder(context, "mercbot-renewal-backoff-");
  const lines = STEPS.map((_step, at) => [
    `printf '%s\\n' '${TURNED_DOWN}' >&2`,
    `printf '{"stats":{"step":${at}}}\\n' >&2`,
    `until [ -e '${path.join(dir, `go-${at}`)}' ]; do sleep 0.01; done`
  ].join("\n"));
  await fs.writeFile(path.join(dir, "rclone"), ["#!/bin/sh", ...lines, "exit 0", ""].join("\n"), { mode: 0o755 });

  const renewals = [];
  const driveKey = async (homeId, settings, why = {}) => {
    if (!why.refused) return { accessToken: "drive-key-1", expiresAt: NOW + HOUR };
    renewals.push(Date.now() - NOW);
    throw Object.assign(new Error("Google didn't answer."), { code: "files_storage_drive_unreachable" });
  };
  const env = { PATH: dir, MERCBOT_TOOLS_DIR: dir, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"), MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" };
  const mounts = createRemoteMounts({ env, dataDir: dir, driveKey });
  mounts.listening("/run/mercbot/mercbot.sock");
  context.after(() => mounts.closeAll());

  // Each stats line rclone logs comes after the line before it was read: then what that line asked has been asked.
  const stats = [];
  let heard = () => {};
  const onStats = (entry) => {
    stats.push(entry.step);
    heard();
  };
  const statsOf = async (step) => {
    while (!stats.includes(step)) await new Promise((resolve) => (heard = resolve));
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const ran = mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: { kind: "drive", accountId: "41", folderId: "folder-1" } }, { onStats });

  const seen = [];
  for (const [at, [moment]] of STEPS.entries()) {
    context.mock.timers.setTime(NOW + moment);
    if (at > 0) await fs.writeFile(path.join(dir, `go-${at - 1}`), "");
    await statsOf(at);
    seen.push([moment, renewals.length]);
  }
  await fs.writeFile(path.join(dir, `go-${STEPS.length - 1}`), "");
  assert.deepEqual(await ran, { code: 0, stdout: "", errors: [], started: true });
  assert.deepEqual(seen, STEPS);
  assert.deepEqual(renewals, [0, 15_000, 45_000, 105_000, 225_000, 465_000, 765_000]);
});
