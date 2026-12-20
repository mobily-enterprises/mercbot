import assert from "node:assert/strict";
import test from "node:test";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";

// Every bot's instructions (botAgent.js WORK_RULES): an answer keeps to what was asked, and shows no one's email address,
// phone number or id the person didn't ask for. Asked "what's on for Saturday", a bot had gone on to unrelated mail in
// the inbox and written people's addresses.

const ANSWER_WHAT_WAS_ASKED =
  "Answer what was asked, and only that: asked what's on a day, give that day's events (with anything you read that " +
  "changes them, such as a cancellation), never other mail, tasks or news you came across. Name people in words (Sam, " +
  "not sam@example.com): show someone's email address, phone number or an id only when the person asks for it or needs " +
  "it to act.";

test("every bot is told to answer only what was asked, naming people in words rather than by their addresses", () => {
  assert.ok(instructionsFor().split("\n").includes(ANSWER_WHAT_WAS_ASKED));
});

test("a day's rundown, with its mail, is only for when the person asks for one or for anything urgent", () => {
  assert.ok(instructionsFor().includes(
    'A rundown of a day, only when they ask for one or for anything urgent ("what\'s on tomorrow, anything urgent"; ' +
      '"what\'s on Saturday" alone is the calendar\'s events): post a status line, check every connected calendar and recent mail'
  ));
});
