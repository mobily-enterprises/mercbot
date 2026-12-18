import assert from "node:assert/strict";
import test from "node:test";
import { activity, readIssue } from "../../packages/bots/src/server/githubApps.js";
import { copyFile, mailLabels } from "../../packages/bots/src/server/microsoftApps.js";
import { createBotLibrary } from "../../packages/bots/src/server/botLibrary.js";
import { createRoomsMemory } from "../../packages/bots/src/server/roomsMemory.js";
import { createPolicyRepository } from "../../packages/bots/src/server/records/policyRepository.js";
import { createRoomsMemoryRepository } from "../../packages/bots/src/server/records/roomsMemoryRepository.js";
import { createDiscussions } from "../../packages/bots/src/server/discussions.js";
import { planningNotes } from "@jskit-ai/agent-runtime/server";
import { appKey } from "../support/appKey.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// Waits that don't depend on each other are waited together (speed pass): a bot's reads of GitHub and OneDrive, and the
// search palette's reads, a write's approval policy, a window of a chat's lines, a discussion's speakers and a turn's planning
// note, go out in as few rounds as their answers allow. A round is every request sent while another
// is still out: the stand-ins answer only once everything sent at the same moment has gone (setImmediate), so reads asked
// one after another take a round each. And a turn's "since then" lines are timed with one format per time zone.

/** Counts the rounds of `answer`'s calls: one starts a round when nothing else is out. */
function rounds() {
  let out = 0;
  const seen = { rounds: 0, calls: 0 };
  const answered = (answer) => async (...args) => {
    if (out === 0) seen.rounds += 1;
    out += 1;
    seen.calls += 1;
    await new Promise((resolve) => setImmediate(resolve));
    out -= 1;
    return answer(...args);
  };
  return { seen, answered };
}

/** An app's API answering `routes` (the first part of the address each holds, and its JSON), its rounds counted. */
function fakeApi(context, routes) {
  const { seen, answered } = rounds();
  installFetch(context, answered(async (url) => {
    const found = Object.entries(routes).find(([part]) => decodeURIComponent(String(url)).includes(part));
    return new Response(JSON.stringify(found ? found[1] : { message: "Not Found" }), { status: found ? 200 : 404 });
  }));
  return seen;
}

const PULL = {
  "/repos/pat/app/issues/7/comments": [{ user: { login: "kim" }, created_at: "2026-12-01T10:00:00Z", body: "Looks good" }],
  "/repos/pat/app/issues/7": { title: "Faster search", state: "open", user: { login: "pat" }, body: "Runs the reads together.", html_url: "https://github.com/pat/app/pull/7", pull_request: {} },
  "/repos/pat/app/pulls/7/reviews": [{ user: { login: "kim" }, state: "APPROVED", body: "" }],
  "/repos/pat/app/pulls/7": { head: { ref: "fast", sha: "abc123" }, base: { ref: "main" }, merged: false, mergeable: true, changed_files: 2, additions: 9, deletions: 4 },
  "/repos/pat/app/commits/abc123/check-runs": { check_runs: [{ name: "test", status: "completed", conclusion: "success" }] }
};

test("a pull request is read in 3 rounds of GitHub's requests: the issue with its comments, the pull with its reviews, its checks", async (context) => {
  const seen = fakeApi(context, PULL);
  const read = await readIssue(appKey("gh"), "pat/app", 7);
  assert.deepEqual(seen, { rounds: 3, calls: 5 });
  assert.deepEqual(read, {
    kind: "pull request",
    title: "Faster search",
    state: "open",
    author: "pat",
    text: "Runs the reads together.",
    comments: [{ author: "kim", date: "2026-12-01T10:00:00Z", text: "Looks good" }],
    link: "https://github.com/pat/app/pull/7",
    branch: "fast → main",
    merged: false,
    mergeable: true,
    changes: { files: 2, additions: 9, deletions: 4 },
    reviews: [{ author: "kim", state: "APPROVED", text: "" }],
    checks: [{ name: "test", status: "completed", result: "success" }]
  });
});

test("an issue is read in 1 round of GitHub's requests: the issue with its comments", async (context) => {
  const seen = fakeApi(context, {
    "/repos/pat/app/issues/8/comments": [],
    "/repos/pat/app/issues/8": { title: "Slow search", state: "open", user: { login: "kim" }, body: "It waits.", html_url: "https://github.com/pat/app/issues/8" }
  });
  const read = await readIssue(appKey("gh"), "pat/app", 8);
  assert.deepEqual(seen, { rounds: 1, calls: 2 });
  assert.deepEqual(read, { kind: "issue", title: "Slow search", state: "open", author: "kim", text: "It waits.", comments: [], link: "https://github.com/pat/app/issues/8" });
});

test("an issue with more comments than a page shows its 15 newest, read in a second round from its last two pages", async (context) => {
  // GitHub answers an issue's comments oldest first, 30 a page: 40 comments are pages 1 (1-30) and 2 (31-40).
  const comment = (n) => ({ user: { login: "kim" }, created_at: `2026-12-01T10:${String(n).padStart(2, "0")}:00Z`, body: `Comment ${n}` });
  const numbered = (from, to) => Array.from({ length: to - from + 1 }, (_, at) => comment(from + at));
  const seen = fakeApi(context, {
    "/repos/pat/app/issues/9/comments?per_page=30&page=2": numbered(31, 40),
    "/repos/pat/app/issues/9/comments?per_page=30": numbered(1, 30),
    "/repos/pat/app/issues/9": { title: "Long talk", state: "open", user: { login: "pat" }, body: "Much said.", comments: 40, html_url: "https://github.com/pat/app/issues/9" }
  });
  const read = await readIssue(appKey("gh"), "pat/app", 9);
  assert.deepEqual(read.comments.map((entry) => entry.text), numbered(26, 40).map((entry) => entry.body), "the newest 15, oldest of them first");
  assert.deepEqual(seen, { rounds: 2, calls: 3 }, "the issue and its first page together, then its last page");
});

test("a week on GitHub with one page of events is read in 2 rounds: who the person is, then the three searches and the events together", async (context) => {
  const item = (number, why) => ({ repository_url: "https://api.github.com/repos/pat/app", number, title: why, state: "open", user: { login: "kim" }, updated_at: "2026-12-01T00:00:00Z", comments: 0, html_url: `https://github.com/pat/app/issues/${number}` });
  const seen = fakeApi(context, {
    // The person's events before who they are: "/user" is the start of "/users/…".
    "/users/pat/events": [{ type: "PushEvent", repo: { name: "pat/app" }, created_at: "2026-12-02T00:00:00Z", payload: { size: 3, commits: [{ message: "Search together" }] } }],
    "/user": { login: "pat", html_url: "https://github.com/pat" },
    "review-requested:pat": { total_count: 1, items: [item(1, "review")] },
    "assignee:pat": { total_count: 2, items: [item(2, "assigned"), item(1, "review")] },
    "mentions:pat": { total_count: 0, items: [] }
  });
  const week = await activity(appKey("gh"), { since: "2026-11-25T00:00:00Z" });
  assert.deepEqual(seen, { rounds: 2, calls: 5 });
  assert.deepEqual(week.attention.map((entry) => [entry.number, entry.why]), [[1, "review requested"], [2, "assignee"]]);
  assert.equal(week.commits, 3);
});

test("a OneDrive file is copied into a folder in 2 rounds: the folder and the file read together, then the copy", async (context) => {
  const seen = fakeApi(context, {
    "/drive/root:/Projects:": { id: "FOLDER1234567890ABCDEFGH", parentReference: { driveId: "d1" } },
    "/copy": {},
    "/drive/items/FILE1234567890ABCDEFGHIJ": { id: "FILE1234567890ABCDEFGHIJ", name: "Plan.docx" }
  });
  const copied = await copyFile(appKey("ms"), "FILE1234567890ABCDEFGHIJ", { folder: "Projects" });
  assert.deepEqual(seen, { rounds: 2, calls: 3 });
  assert.equal(copied.name, "Copy of Plan.docx");
});

test("an Outlook mailbox's folders are read level by level in 4 rounds: the top's two pages, then each level's listings together", async (context) => {
  const folder = (id, displayName, childFolderCount = 0) => ({ id, displayName, childFolderCount, unreadItemCount: 0, totalItemCount: 1 });
  const seen = fakeApi(context, {
    "/mailFolders?$top": { value: [folder("IN", "Inbox", 1), folder("P", "Projects", 2)], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/mailFolders?$skip=2" },
    "/mailFolders?$skip=2": { value: [folder("C", "Clients", 1), folder("A", "Archive")] },
    "/mailFolders/IN/childFolders": { value: [folder("IN1", "Receipts")] },
    "/mailFolders/P/childFolders": { value: [folder("P26", "2026", 1), folder("P25", "2025")] },
    "/mailFolders/C/childFolders": { value: [folder("C1", "Acme")] },
    "/mailFolders/P26/childFolders": { value: [folder("Q1", "Q1")] }
  });
  const { labels: folders } = await mailLabels(appKey("ms"));
  assert.deepEqual(seen, { rounds: 4, calls: 6 });
  assert.deepEqual(folders.map((each) => each.name), [
    "Inbox", "Projects", "Clients", "Archive", "Inbox/Receipts", "Projects/2026", "Projects/2025", "Clients/Acme", "Projects/2026/Q1"
  ]);
});

test("the search palette reads in 3 rounds: its four searches together, their chats, then their bots' and people's names", async () => {
  const { seen, answered } = rounds();
  const records = {
    messages: {
      searchRoutines: answered(async () => [{ id: "31", name: "Plan", schedule: "Daily", enabled: true, bot_id: "5", conversation_id: "9" }]),
      searchText: answered(async () => [{ id: "41", conversation_id: "9", author_bot_id: null, author_user_id: "12", role: "user", body: { text: "the plan" }, created_at: "2026-12-01T00:00:00Z" }]),
      searchMade: answered(async () => [])
    },
    chats: {
      byIds: answered(async () => [{ id: "9", kind: "public", title: "Planning" }]),
      names: answered(async () => new Map([["12", "Kim"]]))
    },
    bots: { byIds: answered(async () => [{ id: "5", name: "Ada" }]) }
  };
  const apps = { apps: { searchViews: answered(async () => [{ name: "Plans", slug: "plans" }]) } };
  const library = createBotLibrary({ records, apps, files: null });
  const found = await library.search("plan", { context: { actor: { id: "7" } } });
  assert.deepEqual(seen, { rounds: 3, calls: 7 });
  assert.deepEqual(found.routines.map((routine) => [routine.name, routine.botName, routine.chatName]), [["Plan", "Ada", "Planning"]]);
  assert.deepEqual(found.files, [{ kind: "view", name: "Plans", path: "plans" }]);
  assert.deepEqual(found.messages.map((message) => [message.authorName, message.text]), [["Kim", "the plan"]]);
});

test("a turn's \"since then\" times 96 lines in one time zone with one format", async (context) => {
  const at = "2026-12-01T08:05:00Z";
  const chats = Array.from({ length: 12 }, (_, index) => ({
    id: String(100 + index),
    title: `Room ${index + 1}`,
    total: 8,
    lines: Array.from({ length: 8 }, (_, line) => ({ speaker: "Kim", at, text: `line ${line + 1}` }))
  }));
  const records = {
    roomsMemory: {
      digestOf: async () => ({ text: "Earlier", madeAt: at, covers: {} }),
      sinceThen: async () => ({ chats, rest: { chats: 0, lines: 0 } })
    },
    chats: { names: async () => new Map(), peopleOf: async () => new Map() },
    directory: { botNames: async () => new Map() }
  };
  const memory = createRoomsMemory({ records, systemContext: () => ({}), workspaces: {}, model: null, meter: {}, background: { add() {} } });
  const Real = Intl.DateTimeFormat;
  let made = 0;
  Intl.DateTimeFormat = function DateTimeFormat(...args) {
    made += 1;
    return new Real(...args);
  };
  context.after(() => { Intl.DateTimeFormat = Real; });
  const lines = await memory.stateLines({ id: "5", chat_id: "9" }, { timeZone: "Pacific/Chatham", remembers: true }, {});
  assert.equal(made, 1, "one format for the digest's line and the 96 lines");
  assert.equal(lines.filter((line) => line.startsWith("[Room ")).length, 96);
  assert.equal(lines.find((line) => line.startsWith("[Room 1 ")), "[Room 1 · Kim · 1 Dec, 21:50]: line 1");
});

test("a write's approval policy is read in 1 round: the person's auto-review setting and their rules together", async () => {
  const { seen, answered } = rounds();
  const policies = createPolicyRepository({
    botPolicies: { queryAll: answered(async () => [{ autoReview: false }]) },
    approvalRules: { queryAll: answered(async () => [{ id: 3, action: "send_email", behaviour: "ask" }]) }
  });
  const policy = await policies.policy({});
  assert.deepEqual(seen, { rounds: 1, calls: 2 });
  assert.deepEqual(policy, { autoReview: false, rules: [{ id: "3", action: "send_email", behaviour: "ask" }] });
});

test("a window around a line of a chat is read in 1 round: the lines up to it and the lines past it together", async () => {
  const { seen, answered } = rounds();
  const line = (id) => ({ id, conversationId: 9, role: "user", body: { text: `line ${id}`, authorName: "Kim" }, createdAt: "2026-12-01T00:00:00Z" });
  const unused = { column: () => "unused" };
  const memory = createRoomsMemoryRepository({
    roomsMemories: unused,
    roomsMemoryQueue: unused,
    conversations: unused,
    chatBots: unused,
    messages: { ...unused, query: answered(async ({ filters }) => ({ records: filters.afterId ? [line(41), line(42)] : [line(40), line(39)] })) }
  });
  const lines = await memory.window("9", { around: "40", before: 2, after: 2 }, {});
  assert.deepEqual(seen, { rounds: 1, calls: 2 });
  assert.deepEqual(lines.map((each) => each.text), ["line 39", "line 40", "line 41", "line 42"]);
});

test("a discussion's press reads the chat's people and bots in 1 round, before it finds too few bots to talk", async () => {
  const { seen, answered } = rounds();
  const card = { id: "50", body: { status: "proposed", for: { id: "7", name: "Pat" }, bots: [{ id: "5" }, { id: "6" }], rounds: 1, choices: [{ rounds: 1 }] } };
  const discussions = createDiscussions({
    records: {
      chats: {
        get: async () => ({ id: "9", workspace_id: "11" }),
        isPerson: async () => true,
        people: answered(async () => [{ user_id: "7", name: "Pat" }]),
        bots: answered(async () => [{ chat_bot_id: "15", bot_id: "5", name: "Ada", archived_at: null }])
      },
      messages: { messageIn: async () => card }
    },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    chatHistory: { runs: { limits: { heartbeatMs: 15000, staleSeconds: 60 } } },
    notices: { subscribe: () => () => {} }
  });
  await assert.rejects(discussions.start("9", "50", {}, { context: { actor: { id: "7" } } }), { code: "bots_discussion_needs_bots" });
  assert.deepEqual(seen, { rounds: 1, calls: 2 });
});

// planningNotes is JSKIT's (agent-runtime), and its own tests don't check that it reads the two together: Mercbot's
// planning store depends on it (turnRepository.js `planning`, one read of the seat shared by both), so this holds it to it.
test("a turn's planning note reads its to-do list and its job notes in 1 round", async () => {
  const { seen, answered } = rounds();
  const planning = {
    currentTodos: answered(async () => ({ id: "60", body: { items: [{ text: "Book the room", status: "doing" }] } })),
    mergeTodos: async () => {},
    jobNotes: answered(async () => ["Room 4 is free"]),
    setJobNotes: async () => {}
  };
  const notes = await planningNotes(planning, "15");
  assert.deepEqual(seen, { rounds: 1, calls: 2 });
  assert.deepEqual(notes, [
    "Your to-do list for this job (keep it up to date with update_todos):\n[doing] Book the room",
    "Your notes for the job in hand (keep them up to date with keep_notes):\n- Room 4 is free"
  ]);
});
