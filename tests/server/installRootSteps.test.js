import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Mercbot's installer (install.sh, D-289): the root step's parts a person's computer may need (systemd on WSL2,
// PostgreSQL from PostgreSQL's own archive), Node's download checked against nodejs.org's digests, and the refusals
// of what it can't install, each with the words the person reads. The system's tools are stand-ins that write down how
// they were called (installScript.test.js has the whole install); a step is run as the installer runs it, its
// functions sourced.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const INSTALL = path.join(ROOT, "install.sh");

const STAND_INS = {
  uname: '[ "$1" = -m ] && echo x86_64 || /usr/bin/uname "$@"',
  // sudo writes down the command, and keeps a copy of what it installs as /etc/wsl.conf.
  sudo: `echo "sudo $*" >>"$CALLS"
for arg; do last="$arg"; done
[ "$last" != /etc/wsl.conf ] || cp "\${@: -2:1}" "$STATE/wsl.conf"
exit 0`,
  // The system's PostgreSQL, as apt-cache policy names its candidate.
  "apt-cache": 'echo "  Candidate: ${POSTGRES}+257build1"',
  // WSL2's settings as this computer has them (WSL_CONF), every other file as it is.
  cat: '[ "$1" = /etc/wsl.conf ] && { [ -n "${WSL_CONF:-}" ] && printf "%s" "$WSL_CONF" || exit 1; } || exec /bin/cat "$@"',
  // nodejs.org's list of Node's downloads and their digests, and the download itself.
  curl: `echo "curl $*" >>"$CALLS"
for arg; do last="$arg"; done
case "$last" in
  */SHASUMS256.txt) cat "$STATE/SHASUMS256.txt" ;;
  *.tar.xz) while [ "$1" != -o ]; do shift; done; printf 'what was downloaded\\n' >"$2" ;;
  *ACCC4CF8.asc) while [ "$1" != -o ]; do shift; done; printf 'a key\\n' >"$2" ;;
  *) exit 22 ;;
esac`,
  // GnuPG reading the downloaded key, as it lists the keys a file holds (GPG_KEYS: its --with-colons lines).
  gpg: 'printf "%s" "${GPG_KEYS:-}"'
};

// PostgreSQL's archive key as GnuPG lists it: its own key, fingerprint B97B…4CF8, and its subkey.
const PGDG_KEY = "pub:-:4096:1:7FCC7D46ACCC4CF8:1305747053:::-:::scSC::::::23::0:\nfpr:::::::::B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8:\n"
  + "uid:-::::1305747053::0000::PostgreSQL Debian Repository::::::::::0:\nsub:-:4096:1:AAAAAAAAAAAAAAAA:1305747053::::::e::::::23:\n"
  + "fpr:::::::::0123456789ABCDEF0123456789ABCDEF01234567:\n";
const ANOTHER_KEY = "pub:-:4096:1:1111111111111111:1305747053:::-:::scSC::::::23::0:\nfpr:::::::::1111111111111111111111111111111111111111:\n";

/** A computer of stand-ins: its own HOME and work folder, Ubuntu 24.04, the stand-ins first on its PATH. */
function computer(context) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mercbot-install-steps-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const dirs = Object.fromEntries(["home", "state", "bin", "work"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(STAND_INS)) writeFileSync(path.join(dirs.bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  writeFileSync(path.join(root, "os-release"), 'ID=ubuntu\nVERSION_ID="24.04"\n');
  const env = {
    PATH: `${dirs.bin}:/usr/bin:/bin`,
    HOME: dirs.home,
    USER: os.userInfo().username,
    LANG: "C.UTF-8",
    CALLS: path.join(dirs.state, "calls"),
    STATE: dirs.state,
    MERCBOT_OS_RELEASE: path.join(root, "os-release")
  };
  const calls = () => (existsSync(env.CALLS) ? readFileSync(env.CALLS, "utf8").trim().split("\n") : []);
  /** One of the installer's steps, run as install_main runs it: strict, with `setup` (shell) first. */
  const step = (setup, more = {}) => spawnSync("bash", ["-c", `set -euo pipefail; . "${INSTALL}"; INSTALL_WORK="${dirs.work}"; ${setup}`],
    { env: { ...env, ...more }, encoding: "utf8" });
  /** The installer itself, given `args`. */
  const install = (args) => spawnSync("bash", [INSTALL, ...args], { env, encoding: "utf8" });
  return { root, dirs, env, calls, step, install };
}

const lastLine = (text) => text.trim().split("\n").at(-1);

test("on WSL2 without systemd, the root step stops once systemd is set to start, saying to restart WSL and run it again", (context) => {
  const { calls, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=""; install_wsl_systemd; echo "went on"');
  assert.equal(run.status, 1);
  assert.equal(run.stderr, "Ubuntu in WSL2 now starts with systemd, which Mercbot runs under, from its next start. In Windows PowerShell run: wsl --shutdown\nThen open Ubuntu again and run the installer again.\n");
  assert.equal(run.stdout, "", "nothing after it ran");
  assert.deepEqual(calls().map((call) => call.replace(/\/tmp\/tmp\.\w+/u, "<settings>")), ["sudo install -m 644 <settings> /etc/wsl.conf"]);
});

test("turning systemd on in WSL's settings keeps every other setting there", (context) => {
  const { dirs, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=""; install_wsl_systemd', { WSL_CONF: "[boot]\nsystemd=false\ncommand=echo hi\n[network]\nhostname=desk\n" });
  assert.equal(run.status, 1);
  assert.equal(readFileSync(path.join(dirs.state, "wsl.conf"), "utf8"), "[boot]\nsystemd=true\ncommand=echo hi\n[network]\nhostname=desk\n");
});

test("on WSL2 with no settings of its own, the root step writes a boot section that turns systemd on", (context) => {
  const { dirs, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=""; install_wsl_systemd');
  assert.equal(run.status, 1);
  assert.equal(readFileSync(path.join(dirs.state, "wsl.conf"), "utf8"), "[boot]\nsystemd=true\n");
});

test("a dry run on WSL2 says it would turn systemd on, and goes on", (context) => {
  const { calls, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=1; install_wsl_systemd; echo "went on"');
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.stdout.replace(/\/tmp\/tmp\.\w+/u, "<settings>").trim().split("\n"),
    ["would run as root: install -m 644 <settings> /etc/wsl.conf", "went on"]);
  assert.deepEqual(calls(), []);
});

test("a system PostgreSQL older than 16: PostgreSQL's own archive is added before any package, so its PostgreSQL is the only one", (context) => {
  const { dirs, calls, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=""; INSTALL_ROOT_STEP=1; install_userns_restricted() { return 1; }; install_on_wsl() { return 1; }; install_setting() { :; }; install_database() { :; }; install_root_step', { POSTGRES: "15", GPG_KEYS: PGDG_KEY });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /This system's PostgreSQL is 15; Mercbot needs 16, so it comes from PostgreSQL's own archive\.\n/u);
  // Installed after the archive, the package postgresql is the archive's (16 or later): Debian 12's 15 never comes, so the
  // database is made on the one cluster there is.
  assert.deepEqual(calls().filter((line) => !line.startsWith("sudo loginctl")), [
    "sudo apt-get update -qq",
    "sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates gnupg",
    `curl -fsSL -o ${dirs.work}/ACCC4CF8.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc`,
    "sudo install -d /usr/share/postgresql-common/pgdg",
    `sudo install -m 644 ${dirs.work}/ACCC4CF8.asc /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc`,
    'sudo sh -c . /etc/os-release && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" >/etc/apt/sources.list.d/pgdg.list',
    "sudo apt-get update -qq",
    "sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql xvfb x11vnc openbox tar xz-utils bzip2 curl ca-certificates xdg-utils"
  ]);
});

// apt trusts every package PostgreSQL's archive key signs: a key that isn't the one PostgreSQL publishes, by its
// fingerprint, or a file holding another key beside it, is never given to apt, nor the archive added.
test("PostgreSQL's archive key is refused unless it is the one PostgreSQL publishes, alone, and the archive isn't added", (context) => {
  const { dirs, calls, step } = computer(context);
  const refused = {
    "another key": ANOTHER_KEY,
    "PostgreSQL's key with another beside it": `${PGDG_KEY}${ANOTHER_KEY}`,
    "no key at all": ""
  };
  for (const [what, keys] of Object.entries(refused)) {
    const run = step('INSTALL_DRY_RUN=""; install_postgres_version; echo "went on"', { POSTGRES: "15", GPG_KEYS: keys });
    assert.equal(run.status, 1, what);
    assert.equal(lastLine(run.stderr), "PostgreSQL's archive key isn't the one PostgreSQL publishes (B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8), so the installer stopped.", what);
    assert.equal(run.stdout, "", what);
    assert.deepEqual(calls().filter((line) => line.includes("pgdg")), [], `${what}: apt is given no key and no archive`);
  }
  assert.equal(existsSync(path.join(dirs.work, "ACCC4CF8.asc")), true, "the key was downloaded to the installer's own folder");
});

test("a system PostgreSQL of 16 is the one Mercbot uses", (context) => {
  const { calls, step } = computer(context);
  const run = step('INSTALL_DRY_RUN=""; install_postgres_version', { POSTGRES: "16" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual([run.stderr, calls()], ["", []]);
});

test("a Node download whose digest isn't the one nodejs.org lists is refused, and no Node is put in place", (context) => {
  const { dirs, calls, step } = computer(context);
  const file = "node-v26.1.0-linux-x64.tar.xz";
  writeFileSync(path.join(dirs.state, "SHASUMS256.txt"), `${createHash("sha256").update("what nodejs.org built\n").digest("hex")}  ${file}\n`);
  const home = path.join(dirs.home, "mercbot");
  const run = step(`INSTALL_DRY_RUN=""; INSTALL_HOME="${home}"; INSTALL_RELEASE_DIR="${dirs.work}/release"; install_node`);
  assert.equal(run.status, 1);
  assert.equal(lastLine(run.stderr), `${file} isn't the one nodejs.org lists, so the installer stopped.`);
  assert.deepEqual(calls(), [
    "curl -fsSL https://nodejs.org/dist/latest-v26.x/SHASUMS256.txt",
    `curl -fsSL -o ${dirs.work}/${file} https://nodejs.org/dist/latest-v26.x/${file}`
  ]);
  assert.equal(existsSync(home), false, "no Node was put in place");
});

test("--version and --archive together are refused before anything is checked", (context) => {
  const { root, calls, install } = computer(context);
  const run = install(["--version", "0.2.0", "--archive", path.join(root, "mercbot-0.2.0.tar.gz"), "--dry-run"]);
  assert.deepEqual([run.status, run.stderr, run.stdout, calls()], [1, "Give --version or --archive, not both.\n", "", []]);
});

/** An archive of `files` (name to content) in one folder, as a release's archive is made. */
function archiveOf(root, name, files) {
  const folder = path.join(root, "made", name);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), content);
  }
  const archive = path.join(root, `${name}.tar.gz`);
  execFileSync("tar", ["-czf", archive, "-C", path.dirname(folder), name]);
  return archive;
}

test("an archive that isn't a release of Mercbot is refused, naming it, before the settings are written", (context) => {
  const { root, dirs, install } = computer(context);
  const archive = archiveOf(root, "photos", { "holiday.txt": "Not Mercbot.\n" });
  const run = install(["--archive", archive, "--no-root-step"]);
  assert.equal(run.status, 1);
  assert.equal(lastLine(run.stderr), `${archive} isn't a release of Mercbot.`);
  assert.equal(existsSync(path.join(dirs.home, ".local", "share", "mercbot")), false, "nothing was written");
});

test("an archive of Mercbot without a release's version is refused, naming it", (context) => {
  const { root, dirs, install } = computer(context);
  const archive = archiveOf(root, "mercbot-main", { "package.json": '{\n  "name": "mercbot",\n  "version": "main",\n  "private": true\n}\n', "scripts/mercbot": "" });
  const run = install(["--archive", archive, "--no-root-step"]);
  assert.equal(run.status, 1);
  assert.equal(lastLine(run.stderr), `${archive} isn't a numbered release of Mercbot.`);
  assert.equal(existsSync(path.join(dirs.home, ".local", "share", "mercbot")), false, "nothing was written");
});
