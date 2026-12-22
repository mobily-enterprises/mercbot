import assert from "node:assert/strict";
import test from "node:test";
import { buildCardTools, buildSuggestReplies, takeSuggestions } from "../../packages/bots/src/server/cardTools.js";

// A reply can offer up to three suggested replies (cardTools.js suggest_replies): short things the person might say next,
// shown as chips under the reply and sent as their message when tapped. The tool keeps them with the reply's cards until
// the reply is posted, when they become its text message's `body.suggestions` (takeSuggestions).

const toolsWith = (after = []) => buildSuggestReplies({ after });

test("suggest_replies takes one to three short replies, never more, longer or empty", () => {
  const { suggestReplies } = toolsWith();
  const accepts = (suggestions) => suggestReplies.inputSchema.safeParse({ suggestions }).success;
  assert.equal(accepts(["Make an app"]), true);
  assert.equal(accepts(["Make an app", "Connect my email", "Start a room"]), true);
  assert.equal(accepts([]), false, "none");
  assert.equal(accepts(["One", "Two", "Three", "Four"]), false, "four");
  assert.equal(accepts(["x".repeat(61)]), false, "longer than 60 characters");
  assert.equal(accepts([""]), false, "an empty reply");
});

test("suggest_replies keeps the replies, trimmed and each once, with the reply's cards, and tells the bot they're shown", async () => {
  const after = [];
  const { suggestReplies } = toolsWith(after);
  const answer = await suggestReplies.execute({ suggestions: [" Make an app ", "Connect my email", "make an app", "   "] });
  assert.deepEqual(answer, { status: "shown", note: "They show as buttons under your message; don't list them in it too." });
  assert.deepEqual(after, [{ kind: "suggestions", role: "bot", body: { suggestions: ["Make an app", "Connect my email"] } }]);
});

test("a second suggest_replies in the same reply replaces the first's replies", async () => {
  const after = [{ kind: "choice", role: "bot", body: { purpose: "question" } }];
  const { suggestReplies } = toolsWith(after);
  await suggestReplies.execute({ suggestions: ["Yes"] });
  await suggestReplies.execute({ suggestions: ["Start a room", "Not now"] });
  assert.deepEqual(after, [
    { kind: "choice", role: "bot", body: { purpose: "question" } },
    { kind: "suggestions", role: "bot", body: { suggestions: ["Start a room", "Not now"] } }
  ]);
});

test("replies that are all blank are refused in words, and nothing is kept", async () => {
  const after = [];
  const { suggestReplies } = toolsWith(after);
  assert.deepEqual(await suggestReplies.execute({ suggestions: ["  ", "\n"] }), { error: "Give one to three short replies the person might send next." });
  assert.deepEqual(after, []);
});

test("suggest_replies is its own tool, not one of the cards every kind of turn offers", () => {
  const ids = Object.values(buildCardTools({ integrations: {}, after: [], call: {} })).map((tool) => tool.id);
  assert.deepEqual(ids.includes("suggest_replies"), false);
});

test("as the reply is posted, its suggestions leave its cards and become its text message's body.suggestions", () => {
  const card = { kind: "files", role: "bot", body: { files: [] } };
  const after = [card, { kind: "suggestions", role: "bot", body: { suggestions: ["Make an app", "Start a room"] } }];
  assert.deepEqual(takeSuggestions(after), { suggestions: ["Make an app", "Start a room"] });
  assert.deepEqual(after, [card], "no message of its own is posted");
  assert.deepEqual(takeSuggestions([card]), {}, "a reply without any adds nothing to its body");
});
