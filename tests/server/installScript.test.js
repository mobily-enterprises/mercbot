import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Mercbot's installer (install.sh; docs/standalone-plan.md, phase 2; D-289), run as a person would on a computer of
// stand-ins: the system's tools (uname, df, sudo, apt-get, apt-cache, curl, npm, loginctl, systemctl) write down how
// they were called or answer as a roomy computer would, AppArmor's user namespace setting is a file of the computer's,
// and the release is an archive made here. A real Ubuntu and WSL2 are still to prove it (docs/next.md).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const INSTALL = path.join(ROOT, "install.sh");
const USER = os.userInfo().username;
// The person's own group, the one the trusted programs are kept to.
const GROUP = execFileSync("id", ["-gn"], { encoding: "utf8" }).trim();
const GVISOR_RELEASE = "release-20260101.0";

const STAND_INS = {
  uname: '[ "$1" = -m ] && echo "${ARCH:-x86_64}" || /usr/bin/uname "$@"',
  // 100 GB free wherever the installer asks.
  df: `echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "/dev/sda1 209715200 104857600 \${FREE_KB:-104857600} 50% /"`,
  // sudo writes down the command; the trusted programs' AppArmor profile is kept to read.
  sudo: `echo "sudo $*" >>"$CALLS"
[ "\${1:-}" = -u ] && cat >"$STATE/psql-input"
for arg; do last="$arg"; done
[ "$last" != /etc/apparmor.d/mercbot ] || cp "\${@: -2:1}" "$STATE/apparmor"
exit 0`,
  "apt-cache": 'echo "  Candidate: ${POSTGRES:-16}+257build1"',
  // GitHub's answer for the newest release, a tag's archive, and gVisor's.
  curl: `echo "curl $*" >>"$CALLS"
for arg; do last="$arg"; done
case "$last" in
  *releases/latest) [ -n "\${LATEST:-}" ] || exit 22; printf '{"url":"x","tag_name":"%s","name":"Mercbot"}' "$LATEST" ;;
  *.tar.gz) [ -n "\${DOWNLOAD:-}" ] || exit 22; while [ "$1" != -o ]; do shift; done; cp "$DOWNLOAD" "$2" ;;
  *gvisor*) while [ "$1" != -o ]; do shift; done; cp "$GVISOR" "$2" ;;
  *) exit 22 ;;
esac`,
  npm: 'echo "npm $* in $PWD" >>"$CALLS"',
  loginctl: 'echo "loginctl $*" >>"$CALLS"',
  systemctl: 'echo "systemctl $*" >>"$CALLS"'
};

/** A release archive of Mercbot `version`: its package.json, its `mercbot` command and its tools' gVisor pin. */
function releaseArchive(root, version, gvisorSha = "0".repeat(64)) {
  const folder = path.join(root, `src-${version}`, `mercbot-${version}`);
  mkdirSync(path.join(folder, "scripts"), { recursive: true });
  writeFileSync(path.join(folder, "package.json"), `{\n  "name": "mercbot",\n  "version": "${version}",\n  "engines": {\n    "node": "26.x"\n  }\n}\n`);
  cpSync(path.join(ROOT, "scripts", "mercbot"), path.join(folder, "scripts", "mercbot"));
  writeFileSync(path.join(folder, "scripts", "install-tools.sh"), `GVISOR_RELEASE="${GVISOR_RELEASE}"\nGVISOR_SHA="${gvisorSha}"\n`);
  const archive = path.join(root, `mercbot-${version}.tar.gz`);
  execFileSync("tar", ["-czf", archive, "-C", path.dirname(folder), path.basename(folder)]);
  return archive;
}

/**
 * A person's computer: its own HOME, Ubuntu 24.04 unless `system` says otherwise, AppArmor letting every program make
 * user namespaces unless `restricted`, 16 GB of memory unless `memoryKb` says otherwise, the stand-ins first on its PATH
 * (df answers 100 GB free, or FREE_KB).
 */
function computer(context, { system = 'ID=ubuntu\nVERSION_ID="24.04"\n', restricted = false, memoryKb = 16777216 } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mercbot-install-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const state = path.join(root, "state");
  const shims = path.join(root, "bin");
  for (const dir of [home, state, shims]) mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(STAND_INS)) writeFileSync(path.join(shims, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  writeFileSync(path.join(root, "os-release"), system);
  writeFileSync(path.join(root, "apparmor_restrict_unprivileged_userns"), restricted ? "1\n" : "0\n");
  writeFileSync(path.join(root, "meminfo"), `MemTotal:       ${memoryKb} kB\n`);
  const mercbotHome = path.join(home, ".local", "share", "mercbot");
  const env = {
    PATH: `${shims}:/usr/bin:/bin`,
    HOME: home,
    USER,
    LANG: "C.UTF-8",
    CALLS: path.join(state, "calls"),
    STATE: state,
    MERCBOT_OS_RELEASE: path.join(root, "os-release"),
    MERCBOT_USERNS_RESTRICTION: path.join(root, "apparmor_restrict_unprivileged_userns"),
    MERCBOT_MEMINFO: path.join(root, "meminfo")
  };
  const install = (args, more = {}) => spawnSync("bash", [INSTALL, ...args], { env: { ...env, ...more }, encoding: "utf8" });
  const calls = () => (existsSync(env.CALLS) ? readFileSync(env.CALLS, "utf8").trim().split("\n") : []);
  /** Node 26 already in Mercbot's folder, so the installer downloads none. */
  const withNode = () => {
    mkdirSync(path.join(mercbotHome, "node", "bin"), { recursive: true });
    writeFileSync(path.join(mercbotHome, "node", "bin", "node"), '#!/bin/bash\necho v26.1.0\n', { mode: 0o755 });
  };
  return { root, home, state, env, mercbotHome, install, calls, withNode };
}

/** The lines of the settings file, as a map. */
const settingsOf = (file) => Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((line) => /^[A-Z_]+=/u.test(line))
  .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

/** The lines a dry run of 0.2.0 says, its work folder named <work>, with `trusted` after the root step's lingering. */
function dryRun(context, options) {
  const { install, home, mercbotHome } = computer(context, options);
  const run = install(["--dry-run", "--version", "0.2.0"]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(existsSync(path.join(home, ".local")), false, "nothing was written");
  const lines = run.stdout.trim().split("\n").map((line) => line.replace(/\/tmp\/tmp\.\w+/gu, "<work>"));
  const packages = "postgresql xvfb x11vnc openbox tar xz-utils bzip2 curl ca-certificates xdg-utils";
  const expected = (trusted) => [
    "A dry run: nothing on this computer changes.",
    "would download: https://github.com/mobily-enterprises/mercbot/archive/refs/tags/v0.2.0.tar.gz",
    `would write the settings to ${mercbotHome}/mercbot.env (only you can read it), with new secrets, answering at http://localhost:3001`,
    "would run as root: apt-get update -qq",
    `would run as root: env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ${packages}`,
    'would run as root: make the database "mercbot" and its user "mercbot", with the password in the settings',
    `would run as root: loginctl enable-linger ${USER}`,
    ...trusted,
    `would download: Node 26 from https://nodejs.org/dist/latest-v26.x, checked against SHASUMS256.txt, into ${mercbotHome}/node`,
    `would install Mercbot 0.2.0 in ${mercbotHome}/releases/0.2.0`,
    "would run: npm run deploy:prepare, npm run build and npm run db:migrate there",
    `would link ${mercbotHome}/current to it`,
    `would run: mkdir -p ${home}/.local/bin`,
    `would run: ln -sfn ${mercbotHome}/current/scripts/mercbot ${home}/.local/bin/mercbot`,
    "would start Mercbot, which answers at http://localhost:3001; open it with: mercbot open"
  ];
  return { lines, expected };
}

test("a dry run says each step it would take, in order, and changes nothing on the computer", (context) => {
  const { lines, expected } = dryRun(context);
  assert.deepEqual(lines, expected([]));
});

test("a dry run where AppArmor restricts user namespaces also says how the root step would make the trusted programs", (context) => {
  const { lines, expected } = dryRun(context, { restricted: true });
  // In the root step's work folder (a mktemp folder, named here as <work>); the next test runs these steps.
  assert.deepEqual(lines, expected([
    "would download: https://github.com/google/gvisor/releases/download/(the release's pinned gVisor)/gvisor-x86_64.tar.bz2, checked against its digest",
    `would run as root: install -d -o root -g ${GROUP} -m 750 /usr/local/lib/mercbot`,
    `would run as root: install -o root -g ${GROUP} -m 750 /usr/bin/unshare /usr/local/lib/mercbot/unshare`,
    `would run as root: install -o root -g ${GROUP} -m 750 <work>/runsc /usr/local/lib/mercbot/runsc`,
    "would run as root: install -o root -g root -m 644 <work>/apparmor-mercbot /etc/apparmor.d/mercbot",
    "would run as root: apparmor_parser -r /etc/apparmor.d/mercbot"
  ]));
});

// The trusted unshare is the system's own: an unshare first on the person's PATH, which any program running as the person
// (Mercbot's own server among them) could have put there, never becomes the program root lets make user namespaces.
test("the root step trusts the system's own unshare, never one put first on the person's PATH", (context) => {
  const { root, install } = computer(context, { restricted: true });
  const planted = path.join(root, "bin", "unshare");
  writeFileSync(planted, "#!/bin/bash\necho a program of the person's own\n", { mode: 0o755 });
  const run = install(["--dry-run", "--version", "0.2.0"]);
  assert.equal(run.status, 0, run.stderr);
  const trusting = run.stdout.split("\n").filter((line) => line.includes("/usr/local/lib/mercbot/unshare"));
  assert.deepEqual(trusting, [`would run as root: install -o root -g ${GROUP} -m 750 /usr/bin/unshare /usr/local/lib/mercbot/unshare`]);
  assert.equal(run.stdout.includes(planted), false);
});

test("on an Ubuntu that restricts user namespaces, the root step puts root's own unshare and the release's pinned runsc, run by the person's group alone, beside a profile for just those two", (context) => {
  const { root, env, state, calls } = computer(context);
  const work = path.join(root, "work");
  mkdirSync(path.join(work, "gvisor"), { recursive: true });
  writeFileSync(path.join(work, "gvisor", "runsc"), "gVisor's runsc\n", { mode: 0o755 });
  const gvisor = path.join(root, "gvisor-x86_64.tar.bz2");
  execFileSync("tar", ["-cjf", gvisor, "-C", path.join(work, "gvisor"), "runsc"]);
  const sha = createHash("sha256").update(readFileSync(gvisor)).digest("hex");
  const release = path.join(root, "release");
  mkdirSync(path.join(release, "scripts"), { recursive: true });
  const trusted = (digest) => {
    writeFileSync(path.join(release, "scripts", "install-tools.sh"), `GVISOR_RELEASE="${GVISOR_RELEASE}"\nGVISOR_SHA="${digest}"\n`);
    return spawnSync("bash", ["-c", `set -euo pipefail; . "${INSTALL}"; INSTALL_WORK="${work}"; INSTALL_RELEASE_DIR="${release}"; INSTALL_DRY_RUN=""; install_trusted_programs`],
      { env: { ...env, GVISOR: gvisor }, encoding: "utf8" });
  };
  const run = trusted(sha);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(calls(), [
    `curl -fsSL -o ${work}/gvisor-x86_64.tar.bz2 https://github.com/google/gvisor/releases/download/${GVISOR_RELEASE}/gvisor-x86_64.tar.bz2`,
    `sudo install -d -o root -g ${GROUP} -m 750 /usr/local/lib/mercbot`,
    `sudo install -o root -g ${GROUP} -m 750 /usr/bin/unshare /usr/local/lib/mercbot/unshare`,
    `sudo install -o root -g ${GROUP} -m 750 ${work}/runsc /usr/local/lib/mercbot/runsc`,
    `sudo install -o root -g root -m 644 ${work}/apparmor-mercbot /etc/apparmor.d/mercbot`,
    "sudo apparmor_parser -r /etc/apparmor.d/mercbot"
  ]);
  assert.equal(readFileSync(path.join(work, "runsc"), "utf8"), "gVisor's runsc\n");
  const profile = readFileSync(path.join(state, "apparmor"), "utf8");
  assert.match(profile, /^profile mercbot-unshare \/usr\/local\/lib\/mercbot\/unshare flags=\(unconfined\) \{\n {2}userns,\n\}$/mu);
  assert.match(profile, /^profile mercbot-runsc \/usr\/local\/lib\/mercbot\/runsc flags=\(unconfined\) \{\n {2}userns,\n\}$/mu);
  assert.equal((profile.match(/^profile /gmu) || []).length, 2, "no other program is allowed");

  // A download that isn't the pinned one goes nowhere near root.
  rmSync(env.CALLS);
  const wrong = trusted("f".repeat(64));
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stderr.trim().split("\n").at(-1), `gVisor ${GVISOR_RELEASE}'s download isn't the one Mercbot pins, so the installer stopped.`);
  assert.equal(calls().filter((call) => call.startsWith("sudo")).length, 0);
});

test("a computer short of memory and disk is told so, and the dry run goes on", (context) => {
  const { install } = computer(context, { memoryKb: 4 * 1024 * 1024 });
  const run = install(["--dry-run", "--version", "0.2.0"], { FREE_KB: String(5 * 1024 * 1024) });
  assert.equal(run.status, 0, run.stderr);
  // The installer says them first, before its steps.
  assert.deepEqual(run.stderr.split("\n").slice(0, 2), [
    "Note: this computer has about 4 GB of memory; Mercbot is comfortable with 8 GB or more.",
    "Note: about 5 GB of disk is free where Mercbot goes; its tools take about 15 GB."
  ]);
});

test("without --version the installer takes GitHub's newest release, and says so when there is none", (context) => {
  const { install } = computer(context);
  const newest = install(["--dry-run"], { LATEST: "v0.3.1" });
  assert.equal(newest.status, 0, newest.stderr);
  assert.equal(newest.stdout.split("\n")[1], "would download: https://github.com/mobily-enterprises/mercbot/archive/refs/tags/v0.3.1.tar.gz");
  const none = install(["--dry-run"]);
  assert.equal(none.status, 1);
  assert.equal(none.stderr.trim(), "The installer couldn't ask GitHub for Mercbot's newest release. Check this computer's internet, or name one with --version.");
});

test("a computer the installer can't install on is refused before anything changes, naming why", (context) => {
  const refusal = (options, args = ["--dry-run", "--version", "0.2.0"], more = {}) => {
    const { install, calls } = computer(context, options);
    const run = install(args, more);
    return [run.status, run.stderr.trim(), calls().length];
  };
  assert.deepEqual(refusal({}, ["--dry-run", "--version", "0.2.0"], { ARCH: "aarch64" }),
    [1, "Mercbot runs on x86_64 computers only for now, because its bots' toolbox is built for them. This one is aarch64.", 0]);
  assert.deepEqual(refusal({ system: 'ID=ubuntu\nVERSION_ID="22.04"\n' }),
    [1, "Mercbot needs Ubuntu 24.04 or later; this computer has Ubuntu 22.04.", 0]);
  assert.deepEqual(refusal({ system: 'ID=debian\nVERSION_ID="11"\n' }),
    [1, "Mercbot needs Debian 12 or later; this computer has Debian 11.", 0]);
  assert.deepEqual(refusal({ system: 'ID=fedora\nVERSION_ID="41"\n' }),
    [1, "Mercbot installs on Ubuntu 24.04 or later and Debian 12 or later (Windows: Ubuntu in WSL2); this computer runs fedora.", 0]);
  assert.deepEqual(refusal({}, ["--version", "../../etc"]), [1, '"../../etc" isn\'t a release\'s version: give one such as 0.2.0.', 0]);
  assert.deepEqual(refusal({}, ["--port", "80"]), [1, "--port must be a number from 1024 to 65535.", 0]);
  const unknown = refusal({}, ["--yes"]);
  assert.deepEqual(unknown.slice(0, 1), [2]);
  assert.equal(unknown[1].split("\n")[0], 'The installer has no option "--yes".');
});

test("an install writes the settings once, for the person alone, runs the root step, prepares the release and links mercbot", (context) => {
  const { root, home, mercbotHome, install, calls, withNode, state } = computer(context);
  withNode();
  const archive = releaseArchive(root, "0.2.0");
  const run = install(["--archive", archive, "--no-start"], { AI_PREMIUM_API_KEY: "premium-key-1" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "Mercbot is installed. Start it with: mercbot start, then open it with: mercbot open (http://localhost:3001)");

  const file = path.join(mercbotHome, "mercbot.env");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const settings = settingsOf(file);
  const { AUTH_LOCAL_SESSION_SECRET, MERCBOT_VAULT_KEY, MERCBOT_PUSH_SECRET, DB_PASSWORD, ...plain } = settings;
  assert.deepEqual(plain, {
    APP_ENV: "production",
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: "3001",
    APP_PUBLIC_URL: "http://localhost:3001",
    AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
    MERCBOT_MAX_COMPUTERS: "1",
    HOSTING_SCRIPT: "scripts/hosting/local.sh",
    DB_CLIENT: "pg",
    DB_HOST: "127.0.0.1",
    DB_PORT: "5432",
    DB_NAME: "mercbot",
    DB_USER: "mercbot",
    AI_PREMIUM_PROVIDER: "together",
    AI_PREMIUM_API_KEY: "premium-key-1"
  });
  for (const secret of [AUTH_LOCAL_SESSION_SECRET, MERCBOT_PUSH_SECRET, DB_PASSWORD]) assert.match(secret, /^[0-9a-f]{64}$/u);
  assert.equal(Buffer.from(MERCBOT_VAULT_KEY, "base64").length, 32);
  assert.equal(new Set([AUTH_LOCAL_SESSION_SECRET, MERCBOT_PUSH_SECRET, DB_PASSWORD]).size, 3);

  const release = path.join(mercbotHome, "releases", "0.2.0");
  assert.deepEqual(calls(), [
    "sudo apt-get update -qq",
    "sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql xvfb x11vnc openbox tar xz-utils bzip2 curl ca-certificates xdg-utils",
    "sudo -u postgres psql --quiet --no-psqlrc -v ON_ERROR_STOP=1 -d postgres",
    `sudo loginctl enable-linger ${USER}`,
    `npm run --silent deploy:prepare in ${release}`,
    `npm run --silent build in ${release}`,
    `npm run --silent db:migrate in ${release}`
  ]);
  // The database's password goes on psql's input, as the settings have it, never on a command line.
  assert.match(readFileSync(path.join(state, "psql-input"), "utf8"), new RegExp(`^ALTER ROLE mercbot WITH LOGIN PASSWORD '${DB_PASSWORD}';$`, "mu"));
  assert.equal(readlinkSync(path.join(mercbotHome, "current")), "releases/0.2.0");
  assert.equal(readlinkSync(path.join(home, ".local", "bin", "mercbot")), path.join(mercbotHome, "current", "scripts", "mercbot"));
  assert.equal(statSync(path.join(mercbotHome, "data")).mode & 0o777, 0o700);
});

test("run again, the installer keeps the secrets and the installed release, and sets only the port and the keys it's given", (context) => {
  const { root, mercbotHome, install, calls, withNode, env } = computer(context);
  withNode();
  const archive = releaseArchive(root, "0.2.0");
  assert.equal(install(["--archive", archive, "--no-start", "--no-root-step"], { AI_PREMIUM_API_KEY: "premium-key-1" }).status, 0);
  const file = path.join(mercbotHome, "mercbot.env");
  const before = settingsOf(file);
  rmSync(env.CALLS);
  const again = install(["--archive", archive, "--no-start", "--no-root-step", "--port", "3005"], { AI_ECONOMY_API_KEY: "economy-key-2" });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /^Mercbot 0\.2\.0 is already installed\.$/mu);
  assert.deepEqual(settingsOf(file), {
    ...before,
    PORT: "3005",
    APP_PUBLIC_URL: "http://localhost:3005",
    AI_ECONOMY_PROVIDER: "deepinfra",
    AI_ECONOMY_API_KEY: "economy-key-2"
  });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(calls(), [], "nothing prepared or run again");
});

test("run again without --port, the installer keeps the port and the address the settings have", (context) => {
  const { root, mercbotHome, install, withNode } = computer(context);
  withNode();
  const archive = releaseArchive(root, "0.2.0");
  assert.equal(install(["--archive", archive, "--no-start", "--no-root-step", "--port", "3005"]).status, 0);
  const file = path.join(mercbotHome, "mercbot.env");
  const before = settingsOf(file);
  assert.equal(before.PORT, "3005");
  const again = install(["--archive", archive, "--no-start", "--no-root-step"]);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(settingsOf(file), before);
  assert.equal(again.stdout.trim(), "Mercbot is installed. Start it with: mercbot start, then open it with: mercbot open (http://localhost:3005)");
});

test("a newer release goes in through mercbot upgrade, which backs up first, and an older one is refused", (context) => {
  const { root, mercbotHome, install, withNode } = computer(context);
  withNode();
  assert.equal(install(["--archive", releaseArchive(root, "0.2.0"), "--no-start", "--no-root-step"]).status, 0);
  const newer = releaseArchive(root, "0.3.0");
  const upgrade = install(["--dry-run", "--archive", newer, "--no-root-step"]);
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.ok(upgrade.stdout.split("\n").includes(`would run: ${mercbotHome}/current/scripts/mercbot upgrade ${newer}`), upgrade.stdout);
  const older = install(["--dry-run", "--archive", releaseArchive(root, "0.1.5"), "--no-root-step"]);
  assert.equal(older.status, 1);
  assert.equal(older.stderr.trim().split("\n").at(-1), "This computer has Mercbot 0.2.0, newer than 0.1.5. To go back, restore a backup: mercbot restore FILE");
});

test("a pre-release comes before its release: 0.2.0-rc.1 is older than an installed 0.2.0, and 0.2.0 newer than an installed 0.2.0-rc.1", (context) => {
  const { root, install, withNode } = computer(context);
  withNode();
  assert.equal(install(["--archive", releaseArchive(root, "0.2.0"), "--no-start", "--no-root-step"]).status, 0);
  const candidate = install(["--dry-run", "--archive", releaseArchive(root, "0.2.0-rc.1"), "--no-root-step"]);
  assert.equal(candidate.status, 1);
  assert.equal(candidate.stderr.trim().split("\n").at(-1), "This computer has Mercbot 0.2.0, newer than 0.2.0-rc.1. To go back, restore a backup: mercbot restore FILE");

  const { root: other, mercbotHome: otherHome, install: installOther, withNode: withOtherNode } = computer(context);
  withOtherNode();
  assert.equal(installOther(["--archive", releaseArchive(other, "0.2.0-rc.1"), "--no-start", "--no-root-step"]).status, 0);
  const release = releaseArchive(other, "0.2.0");
  const upgrade = installOther(["--dry-run", "--archive", release, "--no-root-step"]);
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.ok(upgrade.stdout.split("\n").includes(`would run: ${otherHome}/current/scripts/mercbot upgrade ${release}`), upgrade.stdout);
});

test("a downloaded release whose own version isn't the one asked for is refused before the settings are written", (context) => {
  const { root, mercbotHome, install } = computer(context);
  const run = install(["--version", "0.4.0", "--no-root-step"], { DOWNLOAD: releaseArchive(root, "0.2.0") });
  assert.equal(run.status, 1);
  assert.equal(run.stderr.trim().split("\n").at(-1), "Mercbot's release 0.4.0 says it is 0.2.0 inside, so the installer stopped.");
  assert.equal(existsSync(mercbotHome), false);
});
