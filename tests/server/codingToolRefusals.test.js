import assert from "node:assert/strict";
import test from "node:test";
import { buildCodingTools } from "../../packages/bots/src/server/codingTools.js";

// The coding tools' refusals (coding hand-off): each says in words what went wrong, and nothing is posted to the chat for
// a run that didn't start. The chat's computer is the edge, a stand-in answering as computer.code does: the tools on it
// and its run, or an error.

/**
 * The coding tools on a computer whose `code` answers `answer(request)` and whose `status` says how it is (awake unless
 * given); `before` is what the reply posts first.
 */
function codingTools(answer, { status = async () => ({ state: "awake", url: "" }) } = {}) {
  const before = [];
  const tools = buildCodingTools({
    computer: { code: async (_computerId, request) => answer(request), status },
    computerId: "21",
    before,
    inTime: (work) => work,
    untrusted: (text) => text,
    signedIn: async () => {},
    userId: "7"
  });
  return { tools, before };
}

test("connecting a coding account on a Mercbot without the coding tools says they aren't set up", async () => {
  const { tools, before } = codingTools(() => ({ tools: [{ id: "codex", label: "Codex", installed: false, signedIn: false }], run: null }));
  assert.deepEqual(await tools.connectCodingAccount.execute({ tool: "codex" }), {
    error: "The coding tools aren't set up on this Mercbot yet. Say so plainly; there's nothing the person can do about it."
  });
  assert.deepEqual(before, []);
});

test("a coding sign-in that can't be opened says why", async () => {
  const { tools } = codingTools((request) => {
    if (request.action === "signIn") throw new Error("The computer is asleep.");
    return { tools: [{ id: "codex", label: "Codex", installed: true, signedIn: false }], run: null };
  });
  assert.deepEqual(await tools.connectCodingAccount.execute({ tool: "codex" }), { error: "The sign-in couldn't be opened: The computer is asleep." });
});

test("a coding run that can't start for a reason other than its sign-in says why, and posts nothing", async () => {
  const { tools, before } = codingTools(() => {
    throw new Error("There's no folder /files/chat/app.");
  });
  assert.deepEqual(await tools.startCoding.execute({ tool: "codex", folder: "/files/chat/app", brief: "Make the tests pass, please." }), {
    error: "It couldn't start: There's no folder /files/chat/app."
  });
  assert.deepEqual(before, []);
});

test("check_coding on a computer that can't answer says why", async () => {
  const { tools } = codingTools(() => {
    throw new Error("The computer didn't answer.");
  });
  assert.deepEqual(await tools.checkCoding.execute({}), { error: "The computer couldn't say: The computer didn't answer." });
});

// A coding run wakes the computer: a start that failed is said as the computer tells its people, never its own error.
test("a coding run on a computer that didn't start says so as the computer's people see it, never its own error", async () => {
  const { tools, before } = codingTools(() => {
    throw new Error("tar failed: /srv/mercbot/.data/computers/chat-21/Default: Permission denied");
  }, { status: async () => ({ state: "asleep", url: "", error: "The computer couldn't start." }) });
  assert.deepEqual(await tools.startCoding.execute({ tool: "codex", folder: "/files/chat/app", brief: "Make the tests pass, please." }), {
    error: "It couldn't start: The computer couldn't start."
  });
  assert.deepEqual(before, []);
});
