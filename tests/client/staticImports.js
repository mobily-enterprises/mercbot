import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// What a module brings with it as it loads: every module of Mercbot's own reached from `starts` by static imports and
// re-exports (an import() loads later, with what shows it). firstLoadImports.vitest.js and workspaceFirstLoad.vitest.js
// read the graph through it.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gmu;

function moduleSource(file) {
  const text = readFileSync(file, "utf8");
  if (!file.endsWith(".vue")) return text;
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gu)].map(([, script]) => script).join("\n");
}

function localTarget(from, specifier) {
  let target = null;
  if (specifier.startsWith("@/")) target = resolve(ROOT, "src", specifier.slice(2));
  else if (specifier.startsWith("/src/")) target = resolve(ROOT, specifier.slice(1));
  else if (specifier.startsWith(".")) target = resolve(dirname(from), specifier);
  if (!target || /\.(css|svg|json|png)$/u.test(target)) return null;
  const found = [target, `${target}.js`, `${target}.vue`, `${target}/index.js`].find((path) => existsSync(path) && !path.endsWith("/"));
  return found || null;
}

/**
 * Mercbot's own modules `starts` (paths from the repository's root) load with them, sorted.
 * @param {string[]} starts
 * @returns {string[]}
 */
export function staticImports(starts) {
  const reached = [];
  const queue = starts.map((file) => resolve(ROOT, file));
  while (queue.length) {
    const file = queue.shift();
    if (reached.includes(file)) continue;
    reached.push(file);
    for (const [, specifier] of moduleSource(file).matchAll(STATIC_IMPORT)) {
      const target = localTarget(file, specifier);
      if (target) queue.push(target);
    }
  }
  return reached.map((file) => relative(ROOT, file)).sort();
}
