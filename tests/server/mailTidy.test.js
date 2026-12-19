import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { accessOf } from "../support/appKey.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { withGmailBatches } from "../support/gmailBatch.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// A mailbox tidy's cost in the account's Request pace (D-96): what it asks of Gmail follows the tidy's steps, never the
// number of emails it sorts. Gmail counts each call a batch carries, so a turn is one call, as appRequests.js keeps it.

/**
 * Pat's inbox as a stand-in for Gmail: `school` emails from the school, `updates` notifications. A search lists the
 * newest of those its words match (in:inbox, from:school.example, category:updates); each message's metadata, labels
 * and batchModify answer as Gmail does. Every batchModify's body is kept.
 */
function inbox(context, { school, updates }) {
  const messages = [
    ...Array.from({ length: school }, (_, index) => ({ id: `s${index}`, from: "School <office@school.example>", category: "" })),
    ...Array.from({ length: updates }, (_, index) => ({ id: `u${index}`, from: "Shop <news@shop.example>", category: "updates" }))
  ];
  const modified = [];
  const searched = [];
  installFetch(context, withGmailBatches(async (url, options = {}) => {
    const address = new URL(String(url));
    const path = address.pathname.replace("/gmail/v1/users/me", "");
    const json = (body) => new Response(JSON.stringify(body), { status: 200 });
    if (path === "/messages" && (options.method || "GET") === "GET") {
      const words = address.searchParams.get("q") || "";
      searched.push(words);
      const most = Number(address.searchParams.get("maxResults"));
      const matched = messages.filter((message) =>
        (!words.includes("from:school.example") || message.from.includes("school.example")) &&
        (!words.includes("category:updates") || message.category === "updates"));
      return json({ messages: matched.slice(0, most).map(({ id }) => ({ id, threadId: id })), resultSizeEstimate: matched.length, ...(matched.length > most ? { nextPageToken: "next" } : {}) });
    }
    if (path.startsWith("/messages/") && path !== "/messages/batchModify") {
      const message = messages.find(({ id }) => path === `/messages/${id}`);
      return json({ id: message.id, labelIds: ["INBOX"], snippet: "", payload: { headers: [{ name: "From", value: message.from }, { name: "Subject", value: "News" }] } });
    }
    if (path === "/labels") return json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_3", name: "School", type: "user" }] });
    if (path === "/messages/batchModify") {
      modified.push(JSON.parse(options.body));
      return new Response(null, { status: 204 });
    }
    throw new Error(`The stand-in doesn't answer ${options.method || "GET"} ${url}`);
  }));
  return { modified, searched };
}

/** Pat's turn with Pat's Gmail at the Gentle pace, and the turns of the pace its requests took (`taken.turns`). */
function patsTurn() {
  const taken = { turns: 0, requests: 0 };
  const accounts = [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" }];
  const integrations = {
    reachableAccounts: async () => accounts,
    connections: {
      accessToken: async (id) => {
        const access = accessOf(`key-${id}`, { app: "Gmail", pace: "gentle" });
        const paced = access.fetch;
        return {
          ...access,
          fetch: (url, init) => {
            taken.requests += 1;
            taken.turns += Math.max(1, Math.floor(Number(init?.turns) || 1));
            return paced(url, init);
          }
        };
      }
    }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  const { tools } = buildTools(turnDoubles({ computer: {}, seat, integrations, approvals: { decide: async () => "allow" }, call: { context: { actor: { id: "7" } } } }));
  return { tools, taken };
}

test("sorting the emails a search matches takes the same turns of the Request pace for 46 emails as for 460: their ids listed, then one change", async (context) => {
  for (const updates of [46, 460]) {
    const { modified, searched } = inbox(context, { school: 0, updates });
    const { tools, taken } = patsTurn();
    const answer = await tools.organiseEmail.execute({ action: "archive", query: "category:updates" });
    assert.equal(answer.status, "done", JSON.stringify(answer));
    const sorted = Math.min(updates, 100);
    assert.deepEqual(modified, [{ ids: Array.from({ length: sorted }, (_, index) => `u${index}`), addLabelIds: [], removeLabelIds: ["INBOX"] }]);
    assert.deepEqual(taken, { turns: 2, requests: 2 }, `${updates} emails`);
    // An archive takes only what's still in the inbox, so its undo never brings archived mail back in.
    assert.deepEqual(searched, ["category:updates in:inbox"]);
    assert.equal(answer.more, updates > 100 ? "More emails match than the newest 100 sorted now: sort again to reach the rest (an archive's or a move's words find only what's still in the inbox; for others narrow the words with before: or older_than:)." : undefined);
  }
});

test("a realistic tidy (look twice, label 20 from the school, archive 46 notifications) takes 27 turns of the pace, not one for each of its 66 emails", async (context) => {
  const { modified } = inbox(context, { school: 20, updates: 46 });
  const { tools, taken } = patsTurn();
  // Looking: each search lists its matches and reads the newest 10's summaries in one batch, a turn each (Gmail counts
  // each read).
  await tools.searchEmail.execute({ query: "in:inbox" });
  await tools.searchEmail.execute({ query: "in:inbox from:school.example" });
  assert.deepEqual(taken, { turns: 22, requests: 4 });
  // Sorting by the search's words: ids listed, the label looked up once, one change each.
  const labelled = await tools.organiseEmail.execute({ action: "label", label: "School", query: "from:school.example" });
  const archived = await tools.organiseEmail.execute({ action: "archive", query: "category:updates" });
  assert.deepEqual([labelled.status, archived.status], ["done", "done"]);
  assert.deepEqual(modified.map((change) => [change.ids.length, change.addLabelIds, change.removeLabelIds]), [[20, ["Label_3"], []], [46, [], ["INBOX"]]]);
  assert.deepEqual(taken, { turns: 27, requests: 9 });
});
