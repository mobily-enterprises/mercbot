import { readFileSync } from "node:fs";

/**
 * A ready-made app's template as its file in packages/apps/templates holds it (`<key>.json`), read from disk: the
 * template as shipped, whatever a test's server has taken in its place.
 * @param {string} key
 */
export function templateFile(key) {
  return JSON.parse(readFileSync(new URL(`../../packages/apps/templates/${key}.json`, import.meta.url), "utf8"));
}
