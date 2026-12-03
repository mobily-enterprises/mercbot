import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { discoverInstalledPackages } from "@jskit-ai/kernel/server/support";

// Every start discovers the installed JSKIT packages by walking the dependency graph from the app's package.json
// (the kernel's walkInstalledPackages, patched: patches/@jskit-ai+kernel+0.2.39.patch). Mercbot's graph is 578
// manifests; read one after another they took ~570 ms of every start. The walk reads every queued package's manifest
// at once and still takes them in the queue's order, so it finds the same packages, from the same places.

let appRoot;
const jskit = { kind: "runtime" };

async function manifest(folder, contents) {
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "package.json"), JSON.stringify(contents));
}

before(async () => {
  appRoot = await mkdtemp(path.join(os.tmpdir(), "mercbot-installed-walk-"));
  const modules = path.join(appRoot, "node_modules");
  await manifest(appRoot, {
    name: "app",
    dependencies: { "@x/a": "1.0.0", b: "1.0.0", c: "1.0.0", "local-pkg": "file:./local", z: "1.0.0" }
  });
  await manifest(path.join(modules, "@x/a"), { name: "@x/a", version: "1.0.0", jskit, dependencies: { shared: "2.0.0" } });
  // shared 2 is @x/a's own copy; z's need is met by the hoisted shared 1, but @x/a is walked first and claims it.
  await manifest(path.join(modules, "@x/a/node_modules/shared"), { name: "shared", version: "2.0.0", jskit });
  await manifest(path.join(modules, "shared"), { name: "shared", version: "1.0.0", jskit });
  await manifest(path.join(modules, "b"), { name: "b", version: "1.0.0", jskit, dependencies: { plain: "1.0.0" } });
  // A package that isn't JSKIT's is walked through, not listed.
  await manifest(path.join(modules, "plain"), { name: "plain", version: "1.0.0", dependencies: { deep: "1.0.0" } });
  await manifest(path.join(modules, "deep"), { name: "deep", version: "3.1.0", jskit });
  await manifest(path.join(modules, "c"), { name: "c", version: "1.0.0", dependencies: {} });
  await manifest(path.join(appRoot, "local"), { name: "local-pkg", version: "0.1.0", jskit, peerDependencies: { b: "1.0.0" } });
  await mkdir(path.join(modules, "local-pkg"), { recursive: true });
  await manifest(path.join(modules, "z"), { name: "z", version: "1.0.0", jskit, optionalDependencies: { shared: "1.0.0", missing: "1.0.0" } });
});

after(async () => {
  if (appRoot) await rm(appRoot, { recursive: true, force: true });
});

test("the walk finds the same packages, in the same order and from the same places, as one read at a time did", async () => {
  const found = await discoverInstalledPackages({ appRoot });
  assert.deepEqual(
    found.map((entry) => [entry.packageId, entry.version, path.relative(appRoot, entry.packageRoot), entry.sourceType, entry.direct, entry.dependencyIds.join(",")]),
    [
      ["@x/a", "1.0.0", "node_modules/@x/a", "npm-package", true, "shared"],
      ["b", "1.0.0", "node_modules/b", "npm-package", true, "plain"],
      ["deep", "3.1.0", "node_modules/deep", "npm-package", false, ""],
      ["local-pkg", "0.1.0", "local", "local-package", true, "b"],
      ["shared", "2.0.0", "node_modules/@x/a/node_modules/shared", "npm-package", false, ""],
      ["z", "1.0.0", "node_modules/z", "npm-package", true, "missing,shared"]
    ]
  );
});

test("the walk reads the manifests of the packages it has queued at once, not one after another", async () => {
  // Each manifest read of the first batch is held until all five direct dependencies' reads have begun; a walk that
  // reads one at a time never begins a second, so after a second the held read goes on and the batch is one.
  const readFile = fs.promises.readFile;
  const rootManifest = path.join(appRoot, "package.json");
  const held = [];
  let holding = true;
  let release;
  const released = new Promise((resolve) => {
    release = () => {
      holding = false;
      resolve();
    };
  });
  const fallback = setTimeout(release, 1000);
  fs.promises.readFile = async function heldRead(file, ...rest) {
    if (String(file).startsWith(appRoot) && String(file) !== rootManifest && holding) {
      held.push(file);
      if (held.length === 5) release();
      await released;
    }
    return readFile.call(this, file, ...rest);
  };
  syncBuiltinESMExports();
  try {
    await discoverInstalledPackages({ appRoot });
  } finally {
    clearTimeout(fallback);
    fs.promises.readFile = readFile;
    syncBuiltinESMExports();
  }
  assert.deepEqual(held.map((file) => path.relative(appRoot, file)).sort(), [
    "local/package.json",
    "node_modules/@x/a/package.json",
    "node_modules/b/package.json",
    "node_modules/c/package.json",
    "node_modules/z/package.json"
  ]);
});
