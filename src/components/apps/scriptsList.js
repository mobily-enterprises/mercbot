import { whenWords } from "../mercbot/recurringTasksView.js";

// BotApp Center's Scripts tab (D-35, D-202): the home's scripts as a list grouped by app, and each one's last run in a
// person's words.

/**
 * The scripts grouped by their app, in the order the server lists them (its apps' name order, scripts.js overview).
 * @param {Array<{ app: { slug: string, name: string } }>} scripts
 * @returns {Array<{ app: { slug: string, name: string }, scripts: object[] }>}
 */
export function scriptGroups(scripts) {
  const groups = new Map();
  for (const script of scripts) {
    if (!groups.has(script.app.slug)) groups.set(script.app.slug, { app: script.app, scripts: [] });
    groups.get(script.app.slug).scripts.push(script);
  }
  return [...groups.values()];
}

/**
 * When a script last ran, from now: "OK · 2 h ago", "Failed · 5 min ago" (`failed`), "Not run yet", or for a formula
 * function, which runs inside formulas, "Runs in formulas".
 * @param {{ kind: string, lastRun: { ok: boolean, at: string } | null }} script
 * @param {Date} [now]
 */
export function lastRunLine(script, now = new Date()) {
  if (script.kind === "function") return { text: "Runs in formulas", failed: false };
  if (!script.lastRun) return { text: "Not run yet", failed: false };
  return { text: `${script.lastRun.ok ? "OK" : "Failed"} · ${whenWords(script.lastRun.at, now)}`, failed: !script.lastRun.ok };
}
