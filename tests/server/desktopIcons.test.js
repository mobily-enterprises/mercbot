import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BROWSER_ICON, TERMINAL_ICON } from "../../packages/computer/src/server/desktop.js";

// A bot's desktop shows its browser and terminal by these icons' paths (computerManager.js, computers.js): a renamed or
// missing file would show only on a real desktop, as a blank launcher.
for (const [name, icon] of [["browser", BROWSER_ICON], ["terminal", TERMINAL_ICON]]) {
  test(`the desktop's ${name} icon is an SVG picture at its path`, () => {
    assert.match(readFileSync(icon, "utf8"), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="256" height="256" viewBox="0 0 256 256">\n[\s\S]*<\/svg>\n?$/u);
  });
}
