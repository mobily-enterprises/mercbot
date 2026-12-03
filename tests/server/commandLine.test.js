import assert from "node:assert/strict";
import test from "node:test";
import { commandsLine } from "../../packages/bots/src/server/commandTools.js";

// A reply's commands leave one line in the chat (D-47), opening to each command and its output. The line names what
// they were for: each command's own reason, never the last one's for them all.

const ran = (...whys) => whys.map((why) => ({ why, running: false }));

test("a reply's command line names each of its commands' reasons, never only the last one's", () => {
  assert.equal(commandsLine(ran("Making the GIF")), "Ran a command: Making the GIF");
  assert.equal(commandsLine(ran("Making the GIF", "Making the GIF", "Making the GIF")), "Ran 3 commands: Making the GIF");
  assert.equal(commandsLine(ran("Downloading the video", "Making the GIF", "Making the GIF")), "Ran 3 commands: Downloading the video and Making the GIF");
  assert.equal(commandsLine(ran("Downloading the video", "Making the GIF", "Resizing it")), "Ran 3 commands: Downloading the video, Making the GIF and Resizing it");
  assert.equal(commandsLine(ran("Downloading the video", "Making the GIF", "Resizing it", "Checking its size")),
    "Ran 4 commands: Downloading the video, Making the GIF and 2 more");
  assert.equal(commandsLine([...ran("Downloading the video"), { why: "Training the model", running: true }]), "Working on it in the background: Training the model");
});
