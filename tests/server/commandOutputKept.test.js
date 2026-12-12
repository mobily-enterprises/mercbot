import assert from "node:assert/strict";
import test from "node:test";
import { commandParts } from "../../packages/files/src/server/shell.js";

// A command's output (shell.js outputBuffer, D-48): the bot is shown its first and last part when it's long, and the
// whole of it is kept, up to `outputFull`, for /runs/<run>.log; past that the kept output says the rest was too long to
// keep. Here with limits of a few characters, so each rule shows in a few.
const LIMITS = { outputHead: 4, outputTail: 4, outputFull: 10 };
const MARK = "\n… (the rest was too long to keep)";

/** What a command's output buffer holds once `chunks` came, as they come from its process. */
function received(...chunks) {
  const output = commandParts.outputBuffer(LIMITS);
  for (const chunk of chunks) output.add(chunk);
  return { text: output.text, truncated: output.truncated, full: output.full };
}

test("an output that fits is shown whole, and nothing more is kept", () => {
  assert.deepEqual(received("0123", "4567"), { text: "01234567", truncated: false, full: null });
});

test("an output shown cut is kept whole while it fits outputFull", () => {
  assert.deepEqual(received("0123456", "789"), { text: "0123\n… (output cut) …\n6789", truncated: true, full: "0123456789" });
});

test("an output past outputFull is kept to outputFull, saying the rest was too long to keep", () => {
  assert.deepEqual(received("0123456", "789", "AB"), { text: "0123\n… (output cut) …\n89AB", truncated: true, full: `0123456789${MARK}` });
});

test("an output whose last piece crosses outputFull is kept to outputFull, saying the rest was too long to keep", () => {
  assert.deepEqual(received("0123456789ABCDEF"), { text: "0123\n… (output cut) …\nCDEF", truncated: true, full: `0123456789${MARK}` });
});
