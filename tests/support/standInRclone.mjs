import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { tempFolder } from "./tempFolder.mjs";

/**
 * A server's mounts of homes' own storage (remoteMounts.js) with a stand-in `rclone`, first on PATH, that answers
 * `obscure` and serves its remote control on the socket it's given (`serves`), or never answers there, noting each start
 * and stop. `events()` are what each rclone noted, `{ pid, event, pass }` (pass: the password it was given, as `obscure`
 * made it); `dir` is the server's data folder, where the homes' working copies are (`<dir>/mounts/<home>`). `options`
 * go to createRemoteMounts as they are (`kept`).
 * @param {{ after: (work: () => unknown) => void }} context
 * @param {{ serves?: boolean, options?: object }} [how]
 */
export async function standInRclone(context, { serves = true, options = {} } = {}) {
  const dir = await tempFolder(context, "mercbot-own-storage-");
  const log = path.join(dir, "events");
  await fs.writeFile(path.join(dir, "rclone"), `#!${process.execPath}
const fs = require("node:fs");
const http = require("node:http");
const note = (event) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, event, pass: process.env.RCLONE_CONFIG_PERSON_PASS }) + "\\n");
const [command, ...rest] = process.argv.slice(2);
if (command === "obscure") {
  let input = "";
  process.stdin.on("data", (chunk) => (input += chunk)).on("end", () => process.stdout.write("obscured:" + input + "\\n"));
} else if (command === "rcd") {
  note("start");
  process.on("SIGTERM", () => {
    note("stop");
    process.exit(0);
  });
  if (${serves}) {
    const socket = rest[rest.indexOf("--rc-addr") + 1].replace(/^unix:\\/\\//, "");
    http.createServer((request, response) => {
      request.resume();
      request.on("end", () => response.end(request.url === "/operations/list" ? '{"list":[]}' : "{}"));
    }).listen(socket);
  } else {
    setInterval(() => {}, 1 << 30);
  }
}
`, { mode: 0o755 });
  const env = { PATH: dir, MERCBOT_TOOLS_DIR: dir, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const mounts = createRemoteMounts({ env, dataDir: dir, driveKey: async () => ({ accessToken: "stand-in", expiresAt: null }), ...options });
  context.after(() => mounts.closeAll());
  const events = async () => (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { mounts, events, dir };
}

/** A home's WebDAV storage's settings, with `password`. */
export const webdavSettings = (password) => ({ kind: "webdav", url: "https://dav.example.com/dav", user: "pat", password, vendor: "other" });
