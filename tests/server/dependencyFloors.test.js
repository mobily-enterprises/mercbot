import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// A security assessment's dependency check (OWASP Dependency-Check) fails any library installed at a version with a
// CVE scored 7.0 or more. Each floor is the first release that fixes the advisories named beside it; every copy npm
// installs from the lockfile must be at or above it.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FLOORS = [
  {
    name: "undici",
    floor: "7.30.4",
    advisories:
      "CVE-2026-141997, CVE-2026-137980, CVE-2026-137987, CVE-2026-139829, CVE-2026-133890, CVE-2026-139849, " +
      "CVE-2026-141996 (CVSS 7.4-7.5)",
    fix:
      "pin the fixed release exactly in package.json, packages/account and packages/computer: " +
      "npm install undici@7.30.5 --save-exact -w packages/account -w packages/computer --include-workspace-root"
  },
  {
    name: "vite",
    floor: "8.3.8",
    advisories: "CVE-2026-140097 / GHSA-p4f5-76q4-ffq7 (dev server file read and code execution, CVSS 9.8)",
    fix: "npm update vite"
  },
  {
    name: "semver",
    floor: "7.8.6",
    advisories: "CVE-2026-137201 / GHSA-rfgr-cjwv-66j6 (range parsing ReDoS)",
    fix: "npm update semver"
  }
];

function release(version) {
  return String(version).split("-")[0].split(".").map(Number);
}

function below(version, floor) {
  const [have, need] = [release(version), release(floor)];
  for (let index = 0; index < need.length; index += 1) {
    if (have[index] !== need[index]) return have[index] < need[index];
  }
  return false;
}

function installedCopies(name) {
  const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  return Object.keys(lock.packages)
    .filter((location) => location === `node_modules/${name}` || location.endsWith(`/node_modules/${name}`))
    .map((location) => ({
      location,
      version: JSON.parse(readFileSync(path.join(ROOT, location, "package.json"), "utf8")).version
    }));
}

for (const { name, floor, advisories, fix } of FLOORS) {
  test(`every installed ${name} is at least ${floor}`, () => {
    const copies = installedCopies(name);
    assert.notDeepEqual(copies, [], `${name} is in the lockfile`);
    for (const { location, version } of copies) {
      assert.equal(
        below(version, floor),
        false,
        `${location} is ${name} ${version}, below ${floor}, which fixes ${advisories}. Fix: ${fix}`
      );
    }
  });
}
