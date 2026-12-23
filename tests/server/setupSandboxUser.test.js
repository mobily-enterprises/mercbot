import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// scripts/setup-sandbox-user.sh (D-49) writes the boundary between Mercbot's server and its bots' sandboxes: one sudo
// rule that lets the server user run only Mercbot's runsc as mercbot-sandbox, the server's .env readable by its owner
// alone, and the sandboxes' temporary folder closed to everyone else. It runs here as root of a user and mount namespace
// of its own, whose /etc is an empty one with /etc/sudoers.d a folder of the test's (bound there), on folders of the
// test's own, with stand-ins first on its PATH for the programs that change this computer's users and groups (id,
// getent, groupadd, useradd, usermod, chgrp) and for visudo, each writing down how it was called; chmod, mkdir and find
// are the real ones.
// Each run, a refused one too, is in that namespace, so nothing it writes reaches this computer's /etc.
const SCRIPT = new URL("../../scripts/setup-sandbox-user.sh", import.meta.url).pathname;

// Where this host lets no process make a user and mount namespace of its own (unprivileged user namespaces turned off),
// each test skips naming that, rather than failing with unshare's error.
const skip = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "true"]).status === 0 ? false
  : "this host lets no process make a user and mount namespace (unshare --user --map-root-user --mount): covered by npm test " +
    "on a host that allows it";

const STAND_INS = {
  // This computer has the server user and the kvm group; mercbot-sandbox and mercbot-shared are made by the script. The
  // user running it is the namespace's root, or AS_UID's when a test sets it.
  id: 'if [ "$1" = -u ]; then [ -z "${AS_UID:-}" ] || { echo "$AS_UID"; exit 0; }; PATH="${PATH#*:}" exec id -u; fi\necho "id $*" >>"$CALLS"\n[ "$1" = mercbot ]',
  getent: 'echo "getent $*" >>"$CALLS"\n[ "$*" = "group kvm" ]',
  groupadd: 'echo "groupadd $*" >>"$CALLS"',
  useradd: 'echo "useradd $*" >>"$CALLS"',
  usermod: 'echo "usermod $*" >>"$CALLS"',
  visudo: 'echo "visudo $* ($(stat -c %a "${!#}"))" >>"$CALLS"',
  chgrp: 'echo "chgrp $*" >>"$CALLS"'
};

/** Mercbot's folder, its tools, files volume and data folder, and the stand-ins, in a folder of the test's own. */
async function server(context) {
  const root = await tempFolder(context, "mercbot-sandbox-user-");
  const dirs = Object.fromEntries(["app", "tools", "files", "data", "sudoers", "bin"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) mkdirSync(dir);
  mkdirSync(path.join(dirs.app, "node_modules", "@browserbasehq", "stagehand"), { recursive: true });
  writeFileSync(path.join(dirs.app, ".env"), "DB_PASSWORD=stand-in\n");
  chmodSync(path.join(dirs.app, ".env"), 0o644);
  mkdirSync(path.join(dirs.tools, "bin"));
  writeFileSync(path.join(dirs.tools, "bin", "runsc"), "", { mode: 0o755 });
  mkdirSync(path.join(dirs.files, "home-1"));
  chmodSync(path.join(dirs.files, "home-1"), 0o755);
  for (const [name, body] of Object.entries(STAND_INS)) writeFileSync(path.join(dirs.bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  const sandboxTmp = path.join(root, "sandbox", "tmp");
  const calls = path.join(root, "calls");

  /** Runs the script as `sudo bash scripts/setup-sandbox-user.sh mercbot <files> <data> <sandbox tmp>` would. */
  const setup = ({ env = {} } = {}) => {
    const run = "umask 022; mount -t tmpfs tmpfs /etc && mkdir /etc/sudoers.d && mount --bind \"$SUDOERS\" /etc/sudoers.d && " +
      `exec bash ${JSON.stringify(SCRIPT)} mercbot "$FILES" "$DATA" "$SANDBOX_TMP"`;
    const ran = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "bash", "-c", run], {
      cwd: dirs.app,
      env: {
        PATH: `${dirs.bin}:${process.env.PATH}`, HOME: root, CALLS: calls, SUDOERS: dirs.sudoers,
        FILES: dirs.files, DATA: dirs.data, SANDBOX_TMP: sandboxTmp, MERCBOT_TOOLS_DIR: dirs.tools, ...env
      },
      encoding: "utf8"
    });
    return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [] };
  };
  return { dirs, sandboxTmp, setup };
}

const mode = (file) => statSync(file).mode & 0o7777;

test("the sandbox user's sudo rule lets the server user run only Mercbot's runsc, as mercbot-sandbox, and nothing else", { skip }, async (context) => {
  const { dirs, sandboxTmp, setup } = await server(context);
  const done = setup();
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.stdout, `Done. Set MERCBOT_SANDBOX_USER=mercbot-sandbox and TMPDIR=${sandboxTmp} for Mercbot's server, then restart it.\n`);
  const rule = path.join(dirs.sudoers, "mercbot-sandbox");
  assert.equal(readFileSync(rule, "utf8"), [
    "Defaults>mercbot-sandbox umask=0002, umask_override, !requiretty",
    `mercbot ALL=(mercbot-sandbox) NOPASSWD: ${dirs.tools}/bin/runsc`,
    ""
  ].join("\n"));
  assert.equal(mode(rule), 0o440);
  assert.ok(done.calls.includes("visudo -cf /etc/sudoers.d/mercbot-sandbox (440)"), "the rule is checked once it is read-only");
});

test("the sudo rule names the host's own runsc when MERCBOT_RUNSC names one", { skip }, async (context) => {
  const { dirs, setup } = await server(context);
  const done = setup({ env: { MERCBOT_RUNSC: "/usr/local/bin/runsc" } });
  assert.equal(done.status, 0, done.stderr);
  assert.equal(readFileSync(path.join(dirs.sudoers, "mercbot-sandbox"), "utf8").split("\n")[1], "mercbot ALL=(mercbot-sandbox) NOPASSWD: /usr/local/bin/runsc");
});

test("the sandbox user is made powerless, in the group it shares with the server user, and gets KVM where there is", { skip }, async (context) => {
  const { setup } = await server(context);
  const done = setup();
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(done.calls.filter((call) => !call.startsWith("chgrp ") && !call.startsWith("visudo ")), [
    "id mercbot",
    "getent group mercbot-shared",
    "groupadd --system mercbot-shared",
    "id mercbot-sandbox",
    "useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --gid mercbot-shared mercbot-sandbox",
    "usermod -aG mercbot-shared mercbot",
    "getent group kvm",
    "usermod -aG kvm mercbot-sandbox"
  ]);
});

test("the server's .env is left readable by its owner alone", { skip }, async (context) => {
  const { dirs, setup } = await server(context);
  assert.equal(setup().status, 0);
  assert.equal(mode(path.join(dirs.app, ".env")), 0o600);
});

test("the sandboxes' temporary folder is the shared group's, kept for new folders, and closed to everyone else", { skip }, async (context) => {
  const { dirs, sandboxTmp, setup } = await server(context);
  const done = setup();
  assert.equal(done.status, 0, done.stderr);
  assert.equal(mode(sandboxTmp), 0o2770);
  assert.equal(mode(path.join(dirs.data, "computers")), 0o2775);
  assert.equal(mode(path.join(dirs.files, "home-1")), 0o2775);
  assert.deepEqual(done.calls.filter((call) => call.startsWith("chgrp ")), [
    `chgrp -R mercbot-shared ${dirs.files}`,
    `chgrp -R mercbot-shared ${dirs.data}/computers`,
    `chgrp -R mercbot-shared ${sandboxTmp}`,
    `chgrp -R mercbot-shared ${dirs.tools}`,
    `chgrp mercbot-shared ${dirs.app}`,
    `chgrp mercbot-shared ${dirs.app}/node_modules`,
    `chgrp mercbot-shared ${dirs.app}/node_modules/@browserbasehq`,
    `chgrp -R mercbot-shared ${dirs.app}/node_modules/@browserbasehq/stagehand`
  ]);
});

test("the setup refuses to run as anyone but root, and changes nothing", { skip }, async (context) => {
  const { dirs, setup } = await server(context);
  const refused = setup({ env: { AS_UID: "1000" } });
  assert.deepEqual([refused.status, refused.stdout, refused.stderr, refused.calls], [1, "", "Run this as root.\n", []]);
  assert.equal(mode(path.join(dirs.app, ".env")), 0o644);
  assert.deepEqual(readdirSync(dirs.sudoers), []);
});

test("the setup refuses before Mercbot's gVisor is installed, naming where it looked, and changes nothing", { skip }, async (context) => {
  const { dirs, setup } = await server(context);
  chmodSync(path.join(dirs.tools, "bin", "runsc"), 0o644);
  const refused = setup();
  assert.deepEqual([refused.status, refused.stdout, refused.calls], [1, "", []]);
  assert.equal(refused.stderr, `No gVisor at ${dirs.tools}/bin/runsc: run npm run tools:install first.\n`);
  assert.deepEqual(readdirSync(dirs.sudoers), []);
});
