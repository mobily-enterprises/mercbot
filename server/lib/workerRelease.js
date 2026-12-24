import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// The service worker (src/public/sw.js, D-133) keeps a release's built files, whose names change with their content,
// in a cache named by its release. The build writes the release into the worker, so each release's worker differs from
// the last one's, which is what makes the browser install it; activating, it drops every other release's cache, so
// the kept files never grow past one release's.
const UNBUILT = 'const RELEASE = "development";';

/** A release's name: the same built files always give the same name, other files another. */
export function releaseOf(fileNames) {
  return createHash("sha256").update([...fileNames].sort().join("\n")).digest("hex").slice(0, 16);
}

/** The worker's source with the release of these built files written in. */
export function stampWorker(source, fileNames) {
  if (!source.includes(UNBUILT)) throw new Error(`src/public/sw.js must declare its release as ${UNBUILT}`);
  return source.replace(UNBUILT, `const RELEASE = "${releaseOf(fileNames)}";`);
}

/** Vite's build writes the release into the worker it copied from the public folder. */
export function workerRelease() {
  return {
    name: "mercbot-worker-release",
    apply: "build",
    async writeBundle(options, bundle) {
      const file = path.join(options.dir, "sw.js");
      await writeFile(file, stampWorker(await readFile(file, "utf8"), Object.keys(bundle)));
    }
  };
}

/**
 * The Vite plugin that leaves the web's service worker out of a phone app's build (`jskit build --mobile`, Vite's
 * `mobile` mode): the web's (src/public/sw.js, D-133) would serve stale screens there, and the app's notifications are
 * the device's own. The extensions it imports (sw-extensions.js) go with it. Any other build keeps them, with the
 * worker's Brotli and gzip copies.
 */
export function noServiceWorkerInApp() {
  let appOutDir = "";
  return {
    name: "mercbot-no-service-worker-in-app",
    apply: "build",
    configResolved(config) {
      appOutDir = config.mode === "mobile" ? path.resolve(config.root, config.build.outDir) : "";
    },
    async closeBundle() {
      if (!appOutDir) return;
      for (const file of ["sw.js", "sw.js.br", "sw.js.gz", "sw-extensions.js"]) await rm(path.join(appOutDir, file), { force: true });
    }
  };
}
