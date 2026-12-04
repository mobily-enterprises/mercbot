// The skills a bot reads, as files of the app: Mercbot's own and the connected apps'.
import { readdirSync } from "node:fs";
import path from "node:path";

/** The app's folder: the paths skillFiles answers are in it. */
export const APP = path.resolve(import.meta.dirname, "../..");

/** Every skill a bot reads, by its path in the app: Mercbot's own (packages/bots/skills) and each connected app's skill.md. */
export function skillFiles() {
  return [
    ...readdirSync(path.join(APP, "packages/bots/skills")).filter((name) => name.endsWith(".md")).map((name) => `packages/bots/skills/${name}`),
    ...readdirSync(path.join(APP, "plugins"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && readdirSync(path.join(APP, "plugins", entry.name)).includes("skill.md"))
      .map((entry) => `plugins/${entry.name}/skill.md`)
  ];
}
