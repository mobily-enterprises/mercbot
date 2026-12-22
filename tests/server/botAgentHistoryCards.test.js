import assert from "node:assert/strict";
import test from "node:test";
import { toModelHistory } from "../../packages/bots/src/server/botAgent.js";

// Each card a bot posted, as that bot reads it back in its chat (botAgent.js toModelHistory, R5): the words the model is
// given for the card and how it was answered, never its values. The vault card, a draft waiting for Send (also when its
// Send may have gone: vaultTools.test.js) and a replaced hand-over (resilience.integration.test.js) are pinned elsewhere.

const BOT = "7";
/** The reading bot's own card of `kind`. */
const card = (kind, body) => ({ id: "40", kind, role: "bot", authorBotId: BOT, body });
const read = (kind, body) => toModelHistory([card(kind, body)], { botId: BOT });

test("an approval answered Don't do it reads as the question and the person's no", () => {
  assert.deepEqual(read("choice", { purpose: "approval", question: "Send the email to Kim?", options: ["Do it", "Don't do it"], chosen: "Don't do it" }), [
    { role: "assistant", content: "Send the email to Kim?" },
    { role: "user", content: "No, don't do that." }
  ]);
});

test("a GitHub card answered No reads as the question and a no to that repository", () => {
  const body = { purpose: "github-repo", question: "May I use ana/garden?", chosen: "No", repository: { fullName: "ana/garden" } };
  assert.deepEqual(read("choice", body), [
    { role: "assistant", content: "May I use ana/garden?" },
    { role: "user", content: "No, don't use ana/garden." }
  ]);
});

test("a GitHub card answered yes reads as the pick and leave to carry on with the repository it names", () => {
  const body = { purpose: "github-repo", question: "May I use ana/garden?", chosen: "Just this task", repository: { fullName: "ana/plants" } };
  assert.deepEqual(read("choice", body), [
    { role: "assistant", content: "May I use ana/garden?" },
    { role: "user", content: "Just this task: you may use ana/plants. Carry on with the task." }
  ]);
});

test("a secure form filled in tells the bot to press the page's sign-in itself, naming the vault item it was saved as", () => {
  assert.deepEqual(read("secure_form", { status: "submitted", site: "shop.example", vaultItem: "Shop login" }), [{
    role: "user",
    content: "(I filled in the secure form for shop.example; Mercbot typed it into your page and you never see it. It's saved in my " +
      "vault as \"Shop login\". Now press the page's sign-in or continue button yourself, without asking, then confirm whether it worked.)"
  }]);
  assert.deepEqual(read("secure_form", { status: "submitted", site: "shop.example" }), [{
    role: "user",
    content: "(I filled in the secure form for shop.example; Mercbot typed it into your page and you never see it. Now press the " +
      "page's sign-in or continue button yourself, without asking, then confirm whether it worked.)"
  }]);
});

test("a secure form closed reads as a no to signing in", () => {
  assert.deepEqual(read("secure_form", { status: "closed", site: "shop.example" }), [
    { role: "user", content: "(I closed the secure form for shop.example: that's a no, so don't sign in.)" }
  ]);
});

test("a secure form still open reads as nothing", () => {
  assert.deepEqual(read("secure_form", { status: "pending", site: "shop.example" }), []);
});

test("a hand-over done reads as the person saying they did it on the screen", () => {
  assert.deepEqual(read("handover", { status: "done", task: "Sign in" }), [{ role: "user", content: "I've done that on your screen." }]);
});

test("a hand-over skipped reads as the person saying they didn't do it", () => {
  assert.deepEqual(read("handover", { status: "skipped", task: "Sign in" }), [{ role: "user", content: "I'm skipping that for now; I didn't do it." }]);
});

test("a draft at Send tells the bot to send exactly its words, the subject first when it has one", () => {
  assert.deepEqual(read("draft", { status: "send", to: "kim@example.com", via: "Gmail", subject: "Saturday", text: "See you at 10." }), [{
    role: "user",
    content: "(I pressed Send on your draft to kim@example.com via Gmail. Send exactly this now, then confirm it went:\nSubject: Saturday\nSee you at 10.)"
  }]);
  assert.deepEqual(read("draft", { status: "send", to: "kim@example.com", via: "Sedna", text: "See you at 10." }), [{
    role: "user",
    content: "(I pressed Send on your draft to kim@example.com via Sedna. Send exactly this now, then confirm it went:\nSee you at 10.)"
  }]);
});

test("a draft sent reads as gone, to whom and from which mailbox", () => {
  assert.deepEqual(read("draft", { status: "sent", to: "kim@example.com", from: "ana@example.com" }), [
    { role: "assistant", content: "(The person pressed Send and the email went to kim@example.com from ana@example.com.)" }
  ]);
});

test("a draft discarded reads as the person saying not to send it", () => {
  assert.deepEqual(read("draft", { status: "discarded", to: "kim@example.com" }), [
    { role: "user", content: "(I discarded your draft to kim@example.com: don't send it.)" }
  ]);
});

test("a connect card reads as shown with the task to finish once connected", () => {
  assert.deepEqual(read("connect", { app: "Gmail", task: "find the invoice", status: "pending" }), [
    { role: "assistant", content: "(Card to connect Gmail shown; once it's connected: find the invoice)" }
  ]);
});

test("a connect card the person connected from reads as connected, for its task", () => {
  assert.deepEqual(read("connect", { app: "Gmail", task: "find the invoice", status: "connected" }), [
    { role: "assistant", content: "(Card to connect Gmail shown; the person connected it from the card, for: find the invoice)" }
  ]);
});

test("a connect card the person turned down reads as not now, not to be offered again unless asked", () => {
  assert.deepEqual(read("connect", { app: "Gmail", task: "find the invoice", status: "declined" }), [
    { role: "assistant", content: "(Card to connect Gmail shown; the person said not now, so don't offer it again unless they ask.)" }
  ]);
});

test("a connect card with no task reads as nothing", () => {
  assert.deepEqual(read("connect", { app: "Gmail", status: "pending" }), []);
});

test("a field removal card reads as asked, the person deciding on the card", () => {
  assert.deepEqual(read("field_removal", { field: "Nickname", table: "Cats" }), [
    { role: "assistant", content: "(Asked to remove the field Nickname from Cats; the person decides on the card.)" }
  ]);
});

test("an app draft card reads as saved, leaving whether it's live now to the Current state note", () => {
  assert.deepEqual(read("app_draft", { name: "Vet visits", summary: "a table of visits and a list" }), [
    {
      role: "assistant",
      content: "(Draft of the app \"Vet visits\" saved: a table of visits and a list. Whether it's live now is in the Current state note.)"
    }
  ]);
});

test("a voice memo reads as sent, with its words", () => {
  assert.deepEqual(read("voice", { words: "Remember the milk." }), [{ role: "assistant", content: "(Voice memo sent: Remember the milk.)" }]);
});

test("a pictures card reads as nothing, its make_picture call being in the reply's steps", () => {
  assert.deepEqual(read("pictures", { images: [{ title: "A cat", path: "/files/chat/cat.png" }] }), []);
});

test("a chart reads as shown, with its title and caption", () => {
  assert.deepEqual(read("chart", { title: "Spend", caption: "Spend by month" }), [{ role: "assistant", content: "(Chart \"Spend\" shown: Spend by month)" }]);
});

test("a page reads as saved, with its title and path", () => {
  assert.deepEqual(read("page", { title: "Trip plan", path: "/files/chat/trip-plan.md" }), [
    { role: "assistant", content: "(Page \"Trip plan\" saved at /files/chat/trip-plan.md)" }
  ]);
});

test("a view reads as shown and always live, with its key", () => {
  assert.deepEqual(read("view", { title: "Open bills", path: "open-bills" }), [
    { role: "assistant", content: "(View \"Open bills\" shown, always live; its key is open-bills)" }
  ]);
});

test("a drive files card reads as the account and each file with its id", () => {
  const body = { account: "ana@example.com", files: [{ name: "Budget", id: "d1" }, { name: "Plan", id: "d2" }] };
  assert.deepEqual(read("drive_files", body), [
    { role: "assistant", content: "(Files shown from ana@example.com: Budget [id d1]; Plan [id d2])" }
  ]);
});

test("a files card reads as the paths the bot saved", () => {
  assert.deepEqual(read("files", { files: [{ name: "a.pdf", path: "/files/chat/a.pdf" }, { name: "b.csv", path: "/files/chat/b.csv" }] }), [
    { role: "assistant", content: "(Files I saved: /files/chat/a.pdf, /files/chat/b.csv)" }
  ]);
});

test("a request the bot made of another reads as whom it asked, for whom, the brief and how it stands", () => {
  const asked = (status) => read("bot_request", { side: "asker", other: { name: "Chef" }, person: "Pat", brief: "a menu for Friday", status });
  const record = (state) => [{ role: "assistant", content: `(Mercbot's record: you asked Chef for Pat: "a menu for Friday". Now ${state}.)` }];
  assert.deepEqual(asked("done"), record("answered"));
  assert.deepEqual(asked("question"), record("waiting on a question"));
  assert.deepEqual(asked("waiting_approval"), record("waiting for the person's OK"));
  assert.deepEqual(asked("working"), record("working"));
});

test("a request another bot made of this one reads as who asked it, for whom, the brief and how it stands", () => {
  assert.deepEqual(read("bot_request", { side: "answerer", other: { name: "Otto" }, person: "Pat", brief: "a menu for Friday", status: "done" }), [
    { role: "assistant", content: "(Mercbot's record: Otto asked you, for Pat: \"a menu for Friday\". Now answered.)" }
  ]);
});

// A Stop of a routine's or a task's run (D-172) doesn't drop the person's own job, so the bot whose run it was reads the
// line as people do; only a Stop of the person's own request, which drops it (`dropped`), tells the bot so.
test("a Stop line reads as dropping the request only when the stop dropped the bot's job", () => {
  const line = (more) => ({ id: "41", kind: "event", role: "system", body: { text: "Stopped", detail: "Pat stopped Mercbot's work here before it finished.", stopped: true, by: "Pat", botId: BOT, ...more } });
  assert.deepEqual(toModelHistory([line({})], { botId: BOT }), [{ role: "user", content: "(Mercbot: Pat stopped Mercbot's work here before it finished.)" }]);
  assert.deepEqual(toModelHistory([line({ dropped: true })], { botId: BOT }), [
    { role: "user", content: "(Mercbot: Pat stopped your work on the request above. It's dropped: don't do it unless they ask you to carry on.)" }
  ]);
});
