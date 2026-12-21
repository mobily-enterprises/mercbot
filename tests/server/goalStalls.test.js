import assert from "node:assert/strict";
import test from "node:test";
import { stallsGoal } from "../../packages/bots/src/server/goalStalls.js";

// A goal that thinks without acting stops (D-325): a goal round, unfinished, that ran no tool, right after the bot's
// previous reply ran none either, pauses its goal (botReplies.js goalAfterReply), as chat 180 should have on 21 Dec 2026.
const thought = [{ role: "assistant", content: [{ type: "reasoning", text: "Hmm, ring or chip?" }] }];
const acted = [{ role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "app_save_draft", input: {} }] }];
const reply = (transcript) => ({ role: "bot", kind: "text", authorBotId: "7", body: { text: "…", transcript } });
const asked = { role: "user", kind: "text", authorUserId: "1", body: { text: "Make it BIG" } };
const turn = (history, transcript = thought, more = {}) =>
  stallsGoal({ goalTurn: true, unfinished: "my thinking ran past the most I write in one go", transcript, history, botId: "7", ...more });

test("a goal round that only thought, after a reply that only thought, stalls its goal", () => {
  assert.equal(turn([asked, reply(thought)]), true);
});

test("a goal round goes on when it or the reply before it ran a tool, or when it isn't a goal round left unfinished", () => {
  assert.equal(turn([asked, reply(acted)]), false, "the reply before it acted");
  assert.equal(turn([asked, reply(thought)], acted), false, "this round acted");
  assert.equal(turn([asked, reply(thought)], thought, { goalTurn: false }), false, "the person's own turn");
  assert.equal(turn([asked, reply(thought)], thought, { unfinished: "" }), false, "a round that finished");
  assert.equal(turn([asked]), false, "no reply before it");
  assert.equal(turn([asked, { ...reply(thought), authorBotId: "8" }]), false, "another bot's reply");
});
