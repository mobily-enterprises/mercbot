import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// `npm run tools:test-install` (scripts/install-tools.sh --test-tools, a Workspace setup step of its own) installs only
// the programs Mercbot's tests use: OpenBao's `bao`, from its release, checked against the sum pinned in the script.
// It runs whole here in a copy of Mercbot's scripts/ of the test's own, with the real tools-store.sh on a store of the
// test's (MERCBOT_TOOLS_STORE); namespace.sh's check and the hosting script are stand-ins that pass, and curl writes
// down each address it is asked for and answers the release's tarball the test made.
const SCRIPTS = new URL("../../scripts/", import.meta.url).pathname;
const VERSION = /^OPENBAO_VERSION="([^"]+)"$/mu.exec(readFileSync(path.join(SCRIPTS, "install-tools.sh"), "utf8"))[1];
const TARBALL = `openbao_${VERSION}_linux_amd64.tar.gz`;
const RELEASE = `https://github.com/openbao/openbao/releases/download/v${VERSION}/${TARBALL}`;
const BAO = "#!/bin/sh\necho bao\n";

/** Runs `command` with `env`, answering its status, standard output and standard error. */
const ran = (command, args, env) => new Promise((resolve) => {
  execFile(command, args, { env }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
});

/**
 * A copy of Mercbot's install of its own, whose curl answers a tarball holding `bao`; with `sumMatches`, the download
 * is taken as matching its pinned sum (a stand-in sha256sum's check), since the test's tarball can't be the release's.
 */
async function installCopy(context, { sumMatches, computersHost = true }) {
  const root = await tempFolder(context, "mercbot-test-tools-");
  for (const dir of ["scripts/hosting/lib", "bin", "store", "release"]) mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of ["install-tools.sh", "tools-store.sh"]) copyFileSync(path.join(SCRIPTS, file), path.join(root, "scripts", file));
  // The computers' host check (unshare, Xvfb, x11vnc, openbox), which a machine without them refuses.
  writeFileSync(path.join(root, "scripts", "namespace.sh"), computersHost ? "exit 0\n" : "echo 'This machine has no Xvfb.' >&2; exit 1\n");
  writeFileSync(path.join(root, "scripts", "hosting", "vibe64.sh"), "host_store_toolbox() { return 1; }\n");
  writeFileSync(path.join(root, "scripts", "hosting", "lib", "ubuntu.sh"), "");
  writeFileSync(path.join(root, "release", "bao"), BAO, { mode: 0o755 });
  const release = path.join(root, TARBALL);
  assert.equal((await ran("tar", ["-czf", release, "-C", path.join(root, "release"), "bao"], { PATH: process.env.PATH })).status, 0);
  const calls = path.join(root, "calls");
  writeFileSync(calls, "");
  writeFileSync(path.join(root, "bin", "curl"), `#!/bin/bash
for arg; do last="$arg"; done
echo "$last" >>"$CALLS"
while [ "$#" -gt 0 ]; do [ "$1" = -o ] && cp "$RELEASE" "$2"; shift; done
`, { mode: 0o755 });
  if (sumMatches) {
    const real = (await ran("bash", ["-c", "command -v sha256sum"], { PATH: process.env.PATH })).stdout.trim();
    writeFileSync(path.join(root, "bin", "sha256sum"), `#!/bin/bash
if [ "\${1:-}" = -c ]; then cat >/dev/null; exit 0; fi
exec ${real} "$@"
`, { mode: 0o755 });
  }
  const store = path.join(root, "store");
  const env = { PATH: `${path.join(root, "bin")}:${process.env.PATH}`, HOME: root, CALLS: calls, RELEASE: release, MERCBOT_TOOLS_STORE: store };
  const install = async () => ({
    ...(await ran("bash", [path.join(root, "scripts", "install-tools.sh"), "--test-tools"], env)),
    calls: readFileSync(calls, "utf8").split("\n").filter(Boolean)
  });
  return { root, store, install };
}

test("the tests' tools install is OpenBao's release alone, its bao in .tools/bin, and the store keeps no download", async (context) => {
  const { root, store, install } = await installCopy(context, { sumMatches: true });
  const done = await install();
  assert.deepEqual(done, {
    status: 0,
    stdout: `OpenBao ${VERSION} installed\nTest tools ready in ${path.join(root, ".tools")}\n`,
    stderr: `Downloading ${TARBALL}.\n`,
    calls: [RELEASE]
  });
  assert.equal(readFileSync(path.join(root, ".tools", "bin", "bao"), "utf8"), BAO);
  assert.deepEqual([existsSync(path.join(store, "openbao", `${VERSION}-r1`, ".done")), existsSync(path.join(store, "downloads"))], [true, false]);
});

test("an OpenBao download that doesn't match the sum pinned in install-tools.sh is deleted, saying so, and no bao is installed", async (context) => {
  const { root, store, install } = await installCopy(context, { sumMatches: false });
  const refused = await install();
  assert.deepEqual(refused, {
    // sha256sum's own words about the mismatch, then the script's.
    status: 1,
    stdout: `${TARBALL}: FAILED\n`,
    stderr: `Downloading ${TARBALL}.\nsha256sum: WARNING: 1 computed checksum did NOT match\n${TARBALL} doesn't match the SHA-256 sum pinned in scripts/install-tools.sh, so it was deleted. ` +
      `Run scripts/install-tools.sh again to download it again; if it still doesn't match, ${RELEASE} isn't the file that was pinned.\n`,
    calls: [RELEASE]
  });
  assert.deepEqual([existsSync(path.join(root, ".tools", "bin", "bao")), existsSync(path.join(store, "downloads", TARBALL))], [false, false]);
});

test("the tests' tools install on a machine the bots' computers can't run on, which OpenBao doesn't need", async (context) => {
  const { root, install } = await installCopy(context, { sumMatches: true, computersHost: false });
  const done = await install();
  assert.deepEqual([done.status, done.stdout], [0, `OpenBao ${VERSION} installed\nTest tools ready in ${path.join(root, ".tools")}\n`]);
  assert.equal(readFileSync(path.join(root, ".tools", "bin", "bao"), "utf8"), BAO);
});
