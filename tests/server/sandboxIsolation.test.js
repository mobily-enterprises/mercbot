import assert from "node:assert/strict";
import test from "node:test";
import { runCommand, sandboxSpec } from "../../packages/files/src/server/gvisor.js";

// What every gVisor sandbox is given and denied (D-47, D-49), as its OCI spec and runsc's command line say it: no
// capabilities and no new privileges, namespaces of its own, no core files, each process's memory capped when a limit
// is set, /sys read-only, and gVisor's platform only where the server names one.

const LIMITS = { processes: 256, openFiles: 1024, fileSize: 512 * 1024 ** 2, processMemory: 0, scratch: "256m" };
const RUNTIME = { MERCBOT_TOOLS_DIR: "/srv/mercbot-tools" };
const GB = 1024 ** 3;

/** The spec of a sandbox running /bin/true in /tmp, with these limits. */
const specWith = (limits) => sandboxSpec({ runtimeEnv: RUNTIME, args: ["/bin/true"], cwd: "/tmp", env: ["PATH=/usr/bin"], limits });

/** The spec every sandbox of these limits gets, `memory` naming its RLIMIT_AS when there is one. */
const expected = (memory) => ({
  ociVersion: "1.0.0",
  process: {
    user: { uid: 0, gid: 0 },
    args: ["/bin/true"],
    env: ["PATH=/usr/bin"],
    cwd: "/tmp",
    noNewPrivileges: true,
    capabilities: { bounding: [], effective: [], inheritable: [], permitted: [], ambient: [] },
    rlimits: [
      { type: "RLIMIT_NPROC", hard: 256, soft: 256 },
      { type: "RLIMIT_NOFILE", hard: 1024, soft: 1024 },
      { type: "RLIMIT_FSIZE", hard: 512 * 1024 ** 2, soft: 512 * 1024 ** 2 },
      ...(memory ? [{ type: "RLIMIT_AS", hard: memory, soft: memory }] : []),
      { type: "RLIMIT_CORE", hard: 0, soft: 0 }
    ]
  },
  root: { path: "/srv/mercbot-tools/toolbox/rootfs", readonly: false },
  hostname: "bot",
  mounts: [
    { destination: "/proc", type: "proc", source: "proc" },
    { destination: "/dev", type: "tmpfs", source: "tmpfs" },
    { destination: "/sys", type: "sysfs", source: "sysfs", options: ["nosuid", "noexec", "nodev", "ro"] },
    { destination: "/tmp", type: "tmpfs", source: "tmpfs", options: ["size=256m", "mode=1777"] }
  ],
  linux: { namespaces: [{ type: "pid" }, { type: "network" }, { type: "ipc" }, { type: "uts" }, { type: "mount" }] }
});

test("a sandbox with no memory limit gets no capabilities, its own namespaces, no core files and a read-only /sys", () => {
  assert.deepEqual(specWith(LIMITS), expected(0));
});

test("a sandbox with a memory limit caps each of its processes' address space at it", () => {
  assert.deepEqual(specWith({ ...LIMITS, processMemory: 2 * GB }), expected(2 * GB));
});

const PLACE = { id: "mb-test-1", dir: "/tmp/mercbot-shell/1-mb-test-1", state: "/tmp/mercbot-shell/1-mb-test-1/state" };

test("runsc runs on gVisor's KVM platform when the server names it, before the sandbox's state folder", () => {
  assert.deepEqual(runCommand({ ...RUNTIME, MERCBOT_GVISOR_PLATFORM: "kvm" }, PLACE, { flags: ["--host-uds=open"] }), [
    "/srv/mercbot-tools/bin/runsc",
    ["--rootless", "--network=none", "--ignore-cgroups", "--overlay2=root:memory", "--host-uds=open", "--platform=kvm",
      "--root", PLACE.state, "run", "--bundle", PLACE.dir, PLACE.id]
  ]);
});

test("runsc runs on gVisor's default platform when the server names none", () => {
  for (const platform of [undefined, "", "  "]) {
    assert.deepEqual(runCommand({ ...RUNTIME, MERCBOT_GVISOR_PLATFORM: platform }, PLACE), [
      "/srv/mercbot-tools/bin/runsc",
      ["--rootless", "--network=none", "--ignore-cgroups", "--overlay2=root:memory", "--root", PLACE.state, "run", "--bundle", PLACE.dir, PLACE.id]
    ], JSON.stringify(platform));
  }
});
