import assert from "node:assert/strict";
import test from "node:test";
import * as email from "../../packages/bots/src/server/imapApps.js";
import { fakeMailbox } from "../support/fakeImap.mjs";

// An Email account's mailbox (plan item 14) answering what the mail tools ask of Gmail and Outlook, over IMAP and SMTP,
// against a stand-in mailbox in memory (fakeImap.mjs): searches in Gmail's words, a message's text, a conversation,
// sending with a copy in Sent (none on Gmail, which keeps its own), drafts in Drafts, sorting as moves with the new ids
// answered, folders as labels (an emptied one only deleted), and new mail since a position. Nothing reaches a network.

const FOLDERS = [
  { path: "Drafts", specialUse: "\\Drafts" },
  { path: "Sent", specialUse: "\\Sent" },
  { path: "Trash", specialUse: "\\Trash" },
  { path: "Junk", specialUse: "\\Junk" },
  { path: "Archive", specialUse: "\\Archive" },
  { path: "Quotes" }
];

function account({ host = "mail.shop.example", folders = FOLDERS, uidPlus = true, name = "" } = {}) {
  const mailbox = fakeMailbox({ folders, uidPlus });
  const settings = {
    ...(name ? { name } : {}),
    address: "pat@shop.example",
    username: "pat@shop.example",
    password: "app-password",
    imap: { host, port: 993 },
    smtp: { host: host.replace(/^(mail|imap)\./u, "smtp."), port: 465, username: "pat@shop.example" }
  };
  const key = { token: JSON.stringify(settings), connecting: { Client: mailbox.Client, createTransport: mailbox.createTransport, resolve: mailbox.resolve } };
  return { key, mailbox };
}

test("a search in Gmail's words becomes IMAP's criteria, in the folder named, newest first", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Quote for 12 boxes", from: "Kim <kim@brokers.example>", text: "Forty each.", date: "2026-12-03T09:00:00Z" });
  mailbox.put("INBOX", { subject: "Invoice", from: "Accounts <ar@supplier.example>", text: "Attached.", date: "2026-12-04T09:00:00Z", flags: ["\\Seen"] });
  mailbox.put("Quotes", { subject: "Old quote", from: "Kim <kim@brokers.example>", date: "2026-11-01T09:00:00Z" });

  const found = await email.searchEmail(key, "from:kim is:unread newer_than:7d boxes");
  assert.deepEqual(found.map((message) => [message.id, message.subject, message.unread]), [["1@INBOX", "Quote for 12 boxes", true]]);
  const { criteria } = mailbox.searched.at(-1);
  assert.deepEqual(criteria, { from: "kim", seen: false, text: "boxes", since: new Date("2026-11-28T09:00:00.000Z") }, "a week back from now");

  const inQuotes = await email.searchEmail(key, "in:quotes");
  assert.deepEqual(inQuotes.map((message) => message.id), ["1@Quotes"]);
  assert.deepEqual((await email.searchEmail(key, "")).map((message) => message.id), ["2@INBOX", "1@INBOX"], "newest first");

  // Gmail's own server takes its words whole.
  const gmail = account({ host: "imap.gmail.com", folders: [...FOLDERS, { path: "[Gmail]/All Mail", specialUse: "\\All" }] });
  await email.searchEmail(gmail.key, "from:kim has:attachment");
  assert.deepEqual(gmail.mailbox.searched.at(-1).criteria, { gmraw: "from:kim has:attachment" });
});

test("a message is read whole: its plain text, else its HTML's words; an id that isn't one is refused in words", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Plain", from: "Kim <kim@brokers.example>", to: "pat@shop.example", text: "Forty each.", html: "<p>Forty each.</p>", messageId: "<q1@brokers.example>" });
  mailbox.put("INBOX", { subject: "Styled", from: "News <news@shop.example>", html: "<style>p{}</style><p>Sale&nbsp;today</p>" });
  const plain = await email.readEmail(key, "1@INBOX");
  assert.deepEqual([plain.id, plain.from, plain.to, plain.subject, plain.text, plain.messageId], ["1@INBOX", "Kim <kim@brokers.example>", "pat@shop.example", "Plain", "Forty each.", "<q1@brokers.example>"]);
  assert.equal((await email.readEmail(key, "2@INBOX")).text, "Sale today");
  await assert.rejects(email.readEmail(key, "Plain"), { message: "\"Plain\" isn't an email's id here: an email account's ids look like 4211@INBOX, from a search or a list." });
  await assert.rejects(email.readEmail(key, "9@INBOX"), { message: "There's no email 9@INBOX in this mailbox any more." });
});

test("an email is sent through the person's own server and kept in Sent; Gmail keeps its own copy", async () => {
  const { key, mailbox } = account();
  await email.sendEmail(key, { to: ["kim@brokers.example"], cc: ["ops@shop.example"], subject: "Re: Quote", text: "Thanks", inReplyTo: { messageId: "<q1@brokers.example>" } });
  const [sent] = mailbox.sent;
  assert.deepEqual(sent.envelope, { from: "pat@shop.example", to: ["kim@brokers.example", "ops@shop.example"] });
  assert.match(String(sent.raw), /In-Reply-To: <q1@brokers\.example>/u);
  assert.deepEqual(mailbox.folder("Sent").messages.map((message) => [message.envelope.subject, message.flags.has("\\Seen")]), [["Re: Quote", true]]);
  assert.deepEqual(mailbox.connected.map((options) => [options.host, options.servername]), [["203.0.113.9", "mail.shop.example"]]);

  const gmail = account({ host: "imap.gmail.com" });
  await email.sendEmail(gmail.key, { to: ["kim@brokers.example"], subject: "Hello", text: "Hi" });
  assert.deepEqual([gmail.mailbox.sent.length, gmail.mailbox.folder("Sent").messages.length], [1, 0]);
  await assert.rejects(email.sendEmail(key, { to: [], subject: "Nobody", text: "" }), { message: "An email needs someone to go to." });
});

test("a draft is made in Drafts, marked a draft, and listed", async () => {
  const { key, mailbox } = account();
  const { id } = await email.createDraft(key, { to: ["kim@brokers.example"], subject: "Order", text: "Twelve boxes" });
  assert.equal(id, "1@Drafts");
  assert.ok(mailbox.folder("Drafts").messages[0].flags.has("\\Draft"));
  assert.deepEqual((await email.listDrafts(key)).map((draft) => [draft.id, draft.subject]), [["1@Drafts", "Order"]]);
});

test("a draft is changed whole: a new one in its place, the old one taken out", async () => {
  const { key, mailbox } = account();
  const { id } = await email.createDraft(key, { to: ["kim@brokers.example"], subject: "Order", text: "Twelve boxes" });
  const changed = await email.updateDraft(key, id, { text: "Fourteen boxes" });
  assert.deepEqual(changed, { id: "2@Drafts", subject: "Order" });
  assert.deepEqual(mailbox.folder("Drafts").messages.map((message) => message.uid), [2], "the old draft taken out");
});

test("a draft is sent as it is, then kept in Sent and gone from Drafts", async () => {
  const { key, mailbox } = account();
  const { id } = await email.createDraft(key, { to: ["kim@brokers.example"], subject: "Order", text: "Twelve boxes" });
  const changed = await email.updateDraft(key, id, { text: "Fourteen boxes" });
  assert.deepEqual(await email.sendDraft(key, changed.id), { id: "2@Drafts" });
  assert.deepEqual([mailbox.sent[0].envelope.to, mailbox.folder("Drafts").messages.length, mailbox.folder("Sent").messages.length], [["kim@brokers.example"], 0, 1]);
});

test("a draft's calls refuse an id that isn't a draft's, and the message stays, unsent", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "From a stranger", from: "x@elsewhere.example", to: "pat@example.com" });
  for (const call of [() => email.deleteDraft(key, "1@INBOX"), () => email.sendDraft(key, "1@INBOX"), () => email.updateDraft(key, "1@INBOX", { text: "Hi" })]) {
    await assert.rejects(call(), { message: "\"1@INBOX\" isn't a draft: drafts are in Drafts, and their ids end in @Drafts." });
  }
  assert.deepEqual([mailbox.folder("INBOX").messages.length, mailbox.sent.length], [1, 0], "nothing deleted, nothing sent");
});

test("a list of drafts asked for some takes the newest that many, newest first", async () => {
  const { key, mailbox } = account();
  for (const subject of ["First", "Second", "Third"]) mailbox.put("Drafts", { subject, flags: ["\\Draft"] });
  assert.deepEqual((await email.listDrafts(key, 2)).map((draft) => [draft.id, draft.subject]), [["3@Drafts", "Third"], ["2@Drafts", "Second"]]);
  assert.deepEqual((await email.listDrafts(key)).map((draft) => draft.id), ["3@Drafts", "2@Drafts", "1@Drafts"]);
});

test("sorting by search words lists the newest matches' ids, as many as asked, newest first, and says when more match", async () => {
  const { key } = threeInTheInbox();
  assert.deepEqual(await email.emailIds(key, "", 2), { ids: ["3@INBOX", "2@INBOX"], more: true });
  assert.deepEqual(await email.emailIds(key, "", 100), { ids: ["3@INBOX", "2@INBOX", "1@INBOX"], more: false });
});

/** An account whose inbox holds One, Two and Three (1@INBOX to 3@INBOX). */
function threeInTheInbox() {
  const { key, mailbox } = account();
  for (const subject of ["One", "Two", "Three"]) mailbox.put("INBOX", { subject, messageId: `<${subject.toLowerCase()}@mail.example>` });
  return { key, mailbox };
}

test("sorting moves emails to the mailbox's own folders, answering their new ids", async () => {
  const { key } = threeInTheInbox();
  assert.deepEqual(await email.organiseEmails(key, ["1@INBOX", "2@INBOX"], { action: "archive" }), { ids: ["1@Archive", "2@Archive"] });
  assert.deepEqual(await email.organiseEmail(key, "3@INBOX", { action: "bin" }), { id: "1@Trash" });
});

test("a sort undone moves the email back, answering its new id", async () => {
  const { key } = threeInTheInbox();
  await email.organiseEmails(key, ["1@INBOX", "2@INBOX"], { action: "archive" });
  assert.deepEqual(await email.organiseEmail(key, "1@Archive", { action: "archive", undo: true }), { id: "4@INBOX" });
});

test("marking read changes the email's flag in place, and undo clears it", async () => {
  const { key, mailbox } = threeInTheInbox();
  assert.deepEqual(await email.organiseEmail(key, "1@INBOX", { action: "mark_read" }), { id: "1@INBOX" });
  assert.equal(mailbox.folder("INBOX").messages[0].flags.has("\\Seen"), true);
  await email.organiseEmail(key, "1@INBOX", { action: "mark_read", undo: true });
  assert.equal(mailbox.folder("INBOX").messages[0].flags.has("\\Seen"), false);
});

// A label is a copy in a folder, and undoing it (by the id the label answered) takes that copy out, never the folder's
// message of the same uid.
test("a label is a copy in its folder, and undoing it takes that copy out alone", async () => {
  const { key, mailbox } = threeInTheInbox();
  for (const subject of ["Kept 1", "Kept 2", "Kept 3", "Kept 4"]) mailbox.put("Quotes", { subject, messageId: `<${subject}@mail.example>` });
  assert.deepEqual(await email.organiseEmail(key, "3@INBOX", { action: "label", label: "quotes" }), { id: "3@INBOX" });
  assert.equal(mailbox.folder("Quotes").messages.length, 5);
  await email.organiseEmail(key, "3@INBOX", { action: "label", label: "Quotes", undo: true });
  assert.deepEqual(mailbox.folder("Quotes").messages.map((message) => message.envelope.subject), ["Kept 1", "Kept 2", "Kept 3", "Kept 4"]);
});

// A server's header search finds every Message-ID holding the one asked for; the undo still takes out only the copy whose
// Message-ID is exactly the labelled message's.
test("undoing a label leaves a copy whose Message-ID holds the labelled one's", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Quote", messageId: "<q1@mail.example>" });
  mailbox.put("Quotes", { subject: "Reply holding it", messageId: "<re-<q1@mail.example>>" });
  mailbox.put("Quotes", { subject: "Same in capitals", messageId: "<Q1@MAIL.EXAMPLE>" });
  await email.organiseEmail(key, "1@INBOX", { action: "label", label: "Quotes" });
  await email.organiseEmail(key, "1@INBOX", { action: "label", label: "Quotes", undo: true });
  assert.deepEqual(mailbox.folder("Quotes").messages.map((message) => message.envelope.subject), ["Reply holding it", "Same in capitals"]);
});

test("a move to a folder that isn't there is refused, saying so", async () => {
  const { key } = threeInTheInbox();
  await assert.rejects(email.organiseEmail(key, "1@INBOX", { action: "move", label: "Receipts" }), { message: "There's no folder called Receipts in this mailbox; its labels list shows them." });
});

test("folders are its labels; one still holding email isn't deleted with it; it has no filters to read", async () => {
  const { key, mailbox } = account();
  const labels = await email.mailLabels(key);
  assert.deepEqual(labels.find((label) => label.id === "Sent"), { id: "Sent", name: "Sent", system: true });
  assert.deepEqual(labels.find((label) => label.id === "Quotes"), { id: "Quotes", name: "Quotes" });
  assert.deepEqual(await email.createLabel(key, "Receipts"), { id: "Receipts", name: "Receipts" });
  mailbox.put("Quotes", { subject: "Keep me" });
  await assert.rejects(email.deleteLabel(key, "Quotes"), { message: "Quotes still has 1 email, which deleting it would delete too: move them out first." });
  await email.deleteLabel(key, "Receipts");
  assert.equal((await email.mailLabels(key)).some((label) => label.id === "Receipts"), false);
  await assert.rejects(email.mailFilters(key), { message: "An email account's filters live in its provider's own settings: IMAP doesn't show them to other programs." });
  assert.deepEqual(await email.mailAccount(key), { address: "pat@shop.example", sendAs: [{ address: "pat@shop.example", default: true }] });
});

test("new mail since a position: none starts now, then what came after it, oldest first; a reset folder starts again", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Before" });
  const start = await email.mailArrived(key, {});
  assert.deepEqual(start, { messages: [], position: "7|1", more: false });
  for (const subject of ["A", "B", "C"]) mailbox.put("INBOX", { subject, from: "Kim <kim@brokers.example>" });
  const page = await email.mailArrived(key, { position: start.position, pageSize: 2 });
  assert.deepEqual([page.messages.map((message) => message.subject), page.position, page.more], [["A", "B"], "7|3", true]);
  assert.deepEqual(Object.keys(page.messages[0]), ["id", "threadId", "from", "to", "subject", "received", "snippet", "unread"]);
  const rest = await email.mailArrived(key, { position: page.position });
  assert.deepEqual([rest.messages.map((message) => message.subject), rest.position, rest.more], [["C"], "7|4", false]);
  // Nothing new: nothing, though IMAP's 5:* takes in the newest message.
  assert.deepEqual(await email.mailArrived(key, { position: rest.position }), { messages: [], position: "7|4", more: false });
  assert.deepEqual(await email.mailArrived(key, { position: "6|4" }), { messages: [], position: "7|4", more: false, expired: true });
  await assert.rejects(email.mailArrived(key, { position: "nonsense" }), { message: "That isn't a position a mail read answered: start again with none." });
});

test("a conversation is its subject's messages in the folder and in Sent, oldest first", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Quote", from: "Kim <kim@brokers.example>", text: "Forty each.", date: "2026-12-03T09:00:00Z" });
  mailbox.put("Sent", { subject: "Re: Quote", from: "Pat <pat@shop.example>", text: "Deal.", date: "2026-12-03T10:00:00Z" });
  mailbox.put("INBOX", { subject: "Re: Quote", from: "Kim <kim@brokers.example>", text: "Sending.", date: "2026-12-03T11:00:00Z" });
  const thread = await email.readThread(key, "2@INBOX");
  assert.deepEqual(thread.messages.map((message) => [message.id, message.text]), [["1@INBOX", "Forty each."], ["1@Sent", "Deal."], ["2@INBOX", "Sending."]]);
});

test("a conversation of more than the 20 messages a read gives says older ones were left out; a shorter one doesn't", async () => {
  const { key, mailbox } = account();
  for (let index = 0; index < 25; index += 1) {
    mailbox.put("INBOX", { subject: index ? "Re: Quote" : "Quote", from: "Kim <kim@brokers.example>", text: `Message ${index + 1}`, date: new Date(Date.UTC(2026, 11, 1, 9, index)).toISOString() });
  }
  const long = await email.readThread(key, "25@INBOX");
  assert.deepEqual([long.messages.length, long.messages[0].text, long.messages.at(-1).text, long.incomplete], [20, "Message 6", "Message 25", true]);
  const short = account();
  short.mailbox.put("INBOX", { subject: "Quote", from: "Kim <kim@brokers.example>", text: "Forty each.", date: "2026-12-03T09:00:00Z" });
  short.mailbox.put("INBOX", { subject: "Re: Quote", from: "Kim <kim@brokers.example>", text: "Sending.", date: "2026-12-03T11:00:00Z" });
  assert.equal((await email.readThread(short.key, "2@INBOX")).incomplete, undefined);
});

test("an HTML email's words are read in one pass: a crafted one never stalls the server", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "News", html: "<p>Hello <b>there</b></p><style>p { color: red }</style><script>alert(1)</script><p>&nbsp;Pat</p>" });
  mailbox.put("INBOX", { subject: "Crafted", html: `${"<style".repeat(40000)}<p>end</p>` });
  assert.equal((await email.readEmail(key, "1@INBOX")).text, "Hello there Pat");
  // One pass, counted rather than timed: the characters looked at while reading its 320,010 are 680,024, about twice its
  // length, never a search of the rest of the text for each of its forty thousand tags (billions).
  const crafted = `${"<style>a".repeat(40000)}<p>end</p>`;
  mailbox.put("INBOX", { subject: "Unclosed", html: crafted });
  const looked = await charactersLookedAt(() => email.readEmail(key, "3@INBOX"));
  assert.deepEqual([crafted.length, looked], [320010, 680024]);
});

/**
 * How many characters `work` looks at with String's indexOf (a reader's every search): from where each search starts to
 * where it finds its text, or to the end. A reader that searched the rest of a text again for each tag looks at the text's
 * length once a tag.
 */
async function charactersLookedAt(work) {
  const indexOf = String.prototype.indexOf;
  let looked = 0;
  String.prototype.indexOf = function counted(search, from = 0) {
    const found = indexOf.call(this, search, from);
    looked += Math.max(0, (found < 0 ? this.length : found + String(search).length) - Math.max(0, from));
    return found;
  };
  try {
    await work();
  } finally {
    String.prototype.indexOf = indexOf;
  }
  return looked;
}

test("an account with a name sends and drafts as the name beside its address; the server is told the address alone", async () => {
  const { key, mailbox } = account({ name: "Pat Smith" });
  await email.sendEmail(key, { to: ["kim@brokers.example"], subject: "Hello", text: "Hi" });
  assert.match(String(mailbox.sent[0].raw), /^From: Pat Smith <pat@shop\.example>$/mu);
  assert.deepEqual(mailbox.sent[0].envelope.from, "pat@shop.example");
  await email.createDraft(key, { to: ["kim@brokers.example"], subject: "Later", text: "Soon" });
  assert.deepEqual(mailbox.folder("Drafts").messages[0].envelope.from, [{ name: "Pat Smith", address: "pat@shop.example" }]);
  assert.deepEqual(await email.mailAccount(key), { address: "pat@shop.example", sendAs: [{ address: "pat@shop.example", name: "Pat Smith", default: true }] });
});

test("a draft sent keeps its Bcc people unseen: they get it, and the others never read their names", async () => {
  const { key, mailbox } = account();
  const source = "From: pat@example.com\r\nTo: kim@brokers.example\r\nBcc: boss@example.com\r\nSubject: Order\r\n\r\nTwelve boxes";
  mailbox.put("Drafts", { source, flags: ["\\Draft"] });
  const [draft] = await email.listDrafts(key);
  await email.sendDraft(key, draft.id);
  const sent = mailbox.sent.at(-1);
  assert.deepEqual(sent.envelope.to, ["kim@brokers.example", "boss@example.com"]);
  assert.doesNotMatch(String(sent.raw), /^bcc:/imu, "no Bcc line in what the others receive");
});

test("a draft changed keeps whom it goes to, names with commas whole, and is never changed if its files would be lost", async () => {
  const { key, mailbox } = account();
  mailbox.put("Drafts", { subject: "Order", to: "\"Doe, John\" <j@x.example>", text: "Hi", flags: ["\\Draft"] });
  const changed = await email.updateDraft(key, "1@Drafts", { text: "Hi again" });
  const now = mailbox.folder("Drafts").messages.find((message) => `${message.uid}@Drafts` === changed.id);
  assert.deepEqual(now.envelope.to.map((entry) => entry.address), ["j@x.example"]);
  mailbox.put("Drafts", { subject: "With a file", to: "kim@brokers.example", text: "See attached", attachment: true, flags: ["\\Draft"] });
  const withFile = mailbox.folder("Drafts").messages.at(-1);
  await assert.rejects(email.updateDraft(key, `${withFile.uid}@Drafts`, { text: "Changed" }), {
    message: "This draft has files, which a change here would lose: change it in the mail app, or give its files again."
  });
  assert.ok(mailbox.folder("Drafts").messages.includes(withFile), "the draft and its file stay as they were");
});

test("a message with no subject of its own is its own conversation, never every message of the folder", async () => {
  const { key, mailbox } = account();
  for (const subject of ["Re:", "Lunch", "Invoice"]) mailbox.put("INBOX", { subject, from: "kim@brokers.example", text: subject });
  const thread = await email.readThread(key, "1@INBOX");
  assert.deepEqual(thread.messages.map((message) => message.id), ["1@INBOX"]);
});

// IMAP's SINCE finds by day (imapflow sends the date alone), so the mail that came since a moment is what came after it
// that day: what came earlier that day, which the server still finds, is left out by Mercbot.
test("mail that came since a moment leaves out what came earlier that day, though the server's SINCE finds it", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Yesterday's", from: "Kim <kim@brokers.example>", date: "2026-12-04T23:00:00Z" });
  mailbox.put("INBOX", { subject: "This morning's", from: "Kim <kim@brokers.example>", date: "2026-12-05T08:00:00Z" });
  mailbox.put("INBOX", { subject: "Your sign-in code", from: "Shop <no-reply@shop.example>", date: "2026-12-05T09:30:00Z" });
  const since = new Date("2026-12-05T09:00:00Z");
  const found = await email.recentEmails(key, since);
  assert.deepEqual(found.map((message) => [message.id, message.subject]), [["3@INBOX", "Your sign-in code"]]);
  assert.deepEqual(mailbox.searched.at(-1), { folder: "INBOX", criteria: { since } }, "the server was asked for that day's mail");
});

test("new mail from a server that gives no next uid starts after the newest message there", async () => {
  const { key, mailbox } = account();
  for (const subject of ["One", "Two"]) mailbox.put("INBOX", { subject });
  mailbox.folder("INBOX").uidNext = undefined;
  const start = await email.mailArrived(key, {});
  assert.equal(start.position, "7|2");
});

test("a move on a server that doesn't say where messages went answers each one's id there, found by its Message-ID", async () => {
  const { key, mailbox } = account({ uidPlus: false });
  for (const n of [1, 2, 3]) mailbox.put("Archive", { subject: `Already archived ${n}`, messageId: `<old${n}@mail.example>` });
  mailbox.put("INBOX", { subject: "Kept", messageId: "<kept@mail.example>" });
  mailbox.put("INBOX", { subject: "Archive me", messageId: "<me@mail.example>" });
  const { id } = await email.organiseEmail(key, "2@INBOX", { action: "archive" });
  assert.equal(id, "4@Archive", "its own new id, never the old number in the new folder (another message)");
  assert.equal(mailbox.folder("Archive").messages.find((message) => `${message.uid}@Archive` === id).envelope.subject, "Archive me");
});

// A page of new mail and a search ask the server the same few times whatever they hold: the messages' details come in
// one fetch, never one request per message.
test("a page of new mail and a search ask the server as often for 40 messages as for 2", async () => {
  const asked = async (count) => {
    const { key, mailbox } = account();
    for (let index = 0; index < count; index += 1) mailbox.put("INBOX", { subject: `Order ${index}`, from: "Kim <kim@brokers.example>", text: "Boxes" });
    const before = mailbox.commands.length;
    const page = await email.mailArrived(key, { position: "7|0", pageSize: 50 });
    const between = mailbox.commands.length;
    const found = await email.searchEmail(key, "from:kim boxes");
    return [page.messages.length, found.length, mailbox.commands.slice(before, between), mailbox.commands.slice(between)];
  };
  const arrived = ["connect", "mailboxOpen", "search", "fetch", "logout"];
  const searched = ["connect", "mailboxOpen", "search", "fetch", "logout"];
  assert.deepEqual(await asked(2), [2, 2, arrived, searched]);
  assert.deepEqual(await asked(40), [40, 10, arrived, searched]);
});

// A conversation's messages come in one fetch of their details and one of their text, never a read per message: the
// server is asked the same commands for a conversation of 40 as of 2 (its newest 20 shown).
test("a conversation asks the server as often for 40 messages as for 2", async () => {
  const asked = async (count) => {
    const { key, mailbox } = account();
    for (let index = 0; index < count; index += 1) {
      mailbox.put("INBOX", { subject: index ? "Re: Quote" : "Quote", from: "Kim <kim@brokers.example>", text: `Message ${index + 1}`, date: new Date(Date.UTC(2026, 11, 1, 9, index)).toISOString() });
    }
    mailbox.put("Sent", { subject: "Re: Quote", from: "Pat <pat@shop.example>", text: "Deal.", date: "2026-12-02T09:00:00Z" });
    const before = mailbox.commands.length;
    const thread = await email.readThread(key, `${count}@INBOX`);
    return [thread.messages.length, thread.messages.at(-2).text, thread.messages.at(-1).text, mailbox.commands.slice(before)];
  };
  // The first message's text is a fetch of its text part, as a conversation's are (2026-12-06), never a download.
  const commands = ["connect", "mailboxOpen", "fetchOne", "fetchOne", "list", "mailboxOpen", "search", "fetch", "fetch", "mailboxOpen", "search", "fetch", "fetch", "logout"];
  assert.deepEqual(await asked(2), [3, "Message 2", "Deal.", commands]);
  assert.deepEqual(await asked(40), [20, "Message 40", "Deal.", commands]);
});

// A conversation's text parts come as the server keeps them (base64, quoted-printable, another charset) and are read as
// their words, as a single message's download reads them.
test("a conversation's messages kept in base64 or quoted-printable, in Latin-1, read as their words", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Café", from: "kim@brokers.example", text: "Crème brûlée à 40 = deal", encoding: "base64", charset: "latin1", date: "2026-12-01T09:00:00Z" });
  mailbox.put("INBOX", { subject: "Re: Café", from: "kim@brokers.example", text: "Très bien, ça marche.", encoding: "quoted-printable", charset: "latin1", date: "2026-12-01T10:00:00Z" });
  mailbox.put("INBOX", { subject: "Re: Café", from: "kim@brokers.example", html: "<p>Merci&nbsp;!</p>", encoding: "base64", date: "2026-12-01T11:00:00Z" });
  const thread = await email.readThread(key, "1@INBOX");
  assert.deepEqual(thread.messages.map((message) => message.text), ["Crème brûlée à 40 = deal", "Très bien, ça marche.", "Merci !"]);
});

// On a server that doesn't say where moved messages went, they are found in their new folder by one search naming every
// Message-ID, never a search per message: the same commands for 40 as for 2, each answered with its own new id.
test("a move on a server without UIDPLUS asks the server as often for 40 messages as for 2", async () => {
  const asked = async (count) => {
    const { key, mailbox } = account({ uidPlus: false });
    for (const n of [1, 2, 3]) mailbox.put("Archive", { subject: `Already archived ${n}`, messageId: `<old${n}@mail.example>` });
    const ids = [];
    for (let index = 0; index < count; index += 1) ids.push(`${mailbox.put("INBOX", { subject: `Order ${index}`, messageId: `<order${index}@mail.example>` }).uid}@INBOX`);
    const before = mailbox.commands.length;
    const moved = await email.organiseEmails(key, ids, { action: "archive" });
    const subjects = moved.ids.map((id) => mailbox.folder("Archive").messages.find((message) => `${message.uid}@Archive` === id).envelope.subject);
    return [moved.ids.at(-1), subjects.at(-1), subjects.length, mailbox.commands.slice(before)];
  };
  const commands = ["connect", "mailboxOpen", "list", "fetch", "messageMove", "mailboxOpen", "search", "fetch", "logout"];
  assert.deepEqual(await asked(2), ["5@Archive", "Order 1", 2, commands]);
  assert.deepEqual(await asked(40), ["43@Archive", "Order 39", 40, commands]);
});

// A label's undo takes every copy out with one search and one delete, never one search per message.
test("a label's undo asks the server as often for 40 messages as for 2", async () => {
  const asked = async (count) => {
    const { key, mailbox } = account();
    mailbox.put("Quotes", { subject: "Kept", messageId: "<kept@mail.example>" });
    const ids = [];
    for (let index = 0; index < count; index += 1) ids.push(`${mailbox.put("INBOX", { subject: `Order ${index}`, messageId: `<order${index}@mail.example>` }).uid}@INBOX`);
    await email.organiseEmails(key, ids, { action: "label", label: "Quotes" });
    const before = mailbox.commands.length;
    await email.organiseEmails(key, ids, { action: "label", label: "Quotes", undo: true });
    return [mailbox.folder("Quotes").messages.map((message) => message.envelope.subject), mailbox.commands.slice(before)];
  };
  const commands = ["connect", "mailboxOpen", "fetch", "list", "mailboxOpen", "search", "fetch", "messageDelete", "logout"];
  assert.deepEqual(await asked(2), [["Kept"], commands]);
  assert.deepEqual(await asked(40), [["Kept"], commands]);
});

// What a mail server's failures say (quality pass, 2026-12-06): in words a bot passes on and a person acts on, never
// imapflow's or nodemailer's own ("Command failed", "Connection not available", "Socket timeout").
const PASSWORD = (host) => `${host} turned down this email account's password, so nothing was done: it may have been changed, or its app ` +
  "password withdrawn. Its details are entered again in Connect accounts, with an app password made for Mercbot.";
const UNREACHED = (host) => `${host} couldn't be reached just now, so nothing was done. Try again in a few minutes; if it keeps ` +
  "happening, check the account's server in Connect accounts.";
const imapError = (message, fields) => Object.assign(new Error(message), fields);

test("a mail server that turns the password down or can't be reached says so, never the library's words", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, mailbox } = account();
  mailbox.failing = { command: "connect", error: imapError("Command failed", { authenticationFailed: true, responseText: "Invalid credentials (Failure)", serverResponseCode: "AUTHENTICATIONFAILED" }) };
  // The account is signed out, so Connect accounts asks for its details again (connectedApps.js `refused`, 2026-12-06).
  const refused = [];
  key.refused = async () => refused.push("refused");
  await assert.rejects(email.searchEmail(key, ""), { message: PASSWORD("mail.shop.example") });
  assert.deepEqual(refused, ["refused"]);
  delete key.refused;
  mailbox.failing = { command: "connect", error: imapError("Failed to establish connection in required time", { code: "CONNECT_TIMEOUT" }) };
  await assert.rejects(email.readEmail(key, "1@INBOX"), { message: UNREACHED("mail.shop.example") });
  mailbox.failing = { command: "connect", error: imapError("connect ECONNREFUSED 203.0.113.9:993", { code: "ECONNREFUSED" }) };
  await assert.rejects(email.createDraft(key, { to: ["kim@brokers.example"], subject: "Hi", text: "Hi" }), { message: UNREACHED("mail.shop.example") });
});

test("a mail server that stops answering partway says nothing was read, or that a change must be looked at before it's tried again", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "One", messageId: "<one@mail.example>" });
  mailbox.failing = { command: "search", error: imapError("Connection not available", { code: "NoConnection" }) };
  await assert.rejects(email.searchEmail(key, "from:kim"), { message: "mail.shop.example stopped answering partway, so nothing was read. Try again in a few minutes." });
  mailbox.failing = { command: "messageMove", error: imapError("Socket timeout", { code: "ETIMEOUT" }) };
  await assert.rejects(email.organiseEmail(key, "1@INBOX", { action: "bin" }), {
    message: "mail.shop.example stopped answering partway, so it isn't known whether this was done. Look in the mailbox before trying it " +
      "again: trying again could do it twice.",
    unsure: true
  });
  // A server's own refusal keeps its words.
  mailbox.failing = { command: "messageFlagsAdd", error: imapError("Command failed", { responseStatus: "NO", responseText: "Mailbox is read-only" }) };
  await assert.rejects(email.organiseEmail(key, "1@INBOX", { action: "star" }), { message: "mail.shop.example refused: Mailbox is read-only" });
});

test("a folder or an email no longer in the mailbox is said, never the server's raw refusal", async () => {
  const { key } = account();
  const { position } = await email.mailArrived(key, {});
  await assert.rejects(email.mailArrived(key, { mailbox: "Old quotes", position }), { message: "There's no folder called Old quotes in this mailbox; its labels list shows them." });
  await assert.rejects(email.readEmail(key, "3@Old quotes"), { message: "There's no email 3@Old quotes in this mailbox any more." });
});

test("an email that went out never answers as failed: a copy Sent couldn't keep, or a draft left in Drafts, is logged", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { key, mailbox } = account();
  mailbox.failing = { command: "append", error: imapError("Connection not available", { code: "NoConnection" }) };
  assert.deepEqual(await email.sendEmail(key, { to: ["kim@brokers.example"], subject: "Quote", text: "Forty each." }), { id: "" });
  assert.equal(mailbox.sent.length, 1);
  mailbox.failing = null;
  const { id } = await email.createDraft(key, { to: ["kim@brokers.example"], subject: "Order", text: "Twelve boxes" });
  mailbox.failing = { command: "messageDelete", error: imapError("Connection not available", { code: "NoConnection" }) };
  assert.deepEqual(await email.sendDraft(key, id), { id });
  assert.equal(mailbox.sent.length, 2);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments.join(" ")), [
    "An email went out from mail.shop.example's account, but its copy couldn't be kept in Sent: Connection not available",
    "An email went out from mail.shop.example's account, but its draft couldn't be taken out of Drafts: Connection not available"
  ]);
});

test("a send the mail server didn't take says why; one it may have taken says not to send it again before finding out", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, mailbox } = account();
  const message = { to: ["kim@brokers.example"], subject: "Quote", text: "Forty each." };
  mailbox.smtpError = imapError("Invalid login: 535 5.7.8 Authentication failed", { code: "EAUTH", response: "535 5.7.8 Authentication failed" });
  await assert.rejects(email.sendEmail(key, message), { message: PASSWORD("smtp.shop.example") });
  mailbox.smtpError = imapError("Connection timeout", { code: "ETIMEDOUT", timeoutType: "CONNECT_TIMEOUT", command: "CONN" });
  await assert.rejects(email.sendEmail(key, message), { message: UNREACHED("smtp.shop.example") });
  // A connection turned away, or a name that didn't resolve, sent nothing: never "may have gone".
  const neverSent = (error) => {
    assert.equal(error.message, UNREACHED("smtp.shop.example"));
    assert.equal(error.unsure, undefined);
    return true;
  };
  mailbox.smtpError = imapError("connect ECONNREFUSED 203.0.113.9:465", { code: "ECONNECTION", originalCode: "ECONNREFUSED", command: "CONN" });
  await assert.rejects(email.sendEmail(key, message), neverSent);
  mailbox.smtpError = imapError("getaddrinfo ENOTFOUND smtp.shop.example", { code: "EDNS", command: "CONN" });
  await assert.rejects(email.sendEmail(key, message), neverSent);
  mailbox.smtpError = imapError("Timeout", { code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT", command: "CONN" });
  await assert.rejects(email.sendEmail(key, message), {
    message: "smtp.shop.example stopped answering partway, so it isn't known whether the email went: don't send it again before " +
      "finding out (ask whoever it was for), as it could go twice.",
    unsure: true
  });
  mailbox.smtpError = imapError("Connection closed unexpectedly", { code: "ECONNECTION", command: "CONN" });
  await assert.rejects(email.sendEmail(key, message), { unsure: true });
  mailbox.smtpError = imapError("Can't send mail - all recipients were rejected: 550 5.1.1 <kim@brokers.example>: Recipient address rejected", {
    code: "EENVELOPE", response: "550 5.1.1 <kim@brokers.example>: Recipient address rejected"
  });
  await assert.rejects(email.sendEmail(key, message), { message: "smtp.shop.example refused: 550 5.1.1 <kim@brokers.example>: Recipient address rejected" });
  assert.equal(mailbox.folder("Sent").messages.length, 0, "nothing kept as sent");
});

/**
 * The stand-in's client, but each text part's structure says it's format=flowed (RFC 3676), as a mail app sending
 * flowed text marks it; with delsp=yes for the uids in `delSp`.
 */
const flowedClient = (mailbox, delSp = []) => {
  const marked = (message) => (message?.bodyStructure
    ? { ...message, bodyStructure: { ...message.bodyStructure, parameters: { ...message.bodyStructure.parameters, format: "flowed", ...(delSp.includes(message.uid) ? { delsp: "yes" } : {}) } } }
    : message);
  return class Flowed extends mailbox.Client {
    async *fetch(range, query, options) {
      for await (const message of super.fetch(range, query, options)) yield marked(message);
    }

    async fetchOne(uid, query, options) {
      return marked(await super.fetchOne(uid, query, options));
    }
  };
};

test("a conversation's flowed text is joined where its lines were broken softly, its signature line and stuffed spaces undone", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Plans", from: "kim@brokers.example", text: "Shall we meet \r\non Friday, at \r\nnoon?\r\n-- \r\nKim", date: "2026-12-01T09:00:00Z" });
  mailbox.put("INBOX", { subject: "Re: Plans", from: "kim@brokers.example", text: "Yes.\r\n From the office, see you \r\nthen.", date: "2026-12-01T10:00:00Z" });
  const flowed = { ...key, connecting: { ...key.connecting, Client: flowedClient(mailbox) } };
  const thread = await email.readThread(flowed, "1@INBOX");
  assert.deepEqual(thread.messages.map((message) => message.text), ["Shall we meet on Friday, at noon?\n-- \nKim", "Yes.\nFrom the office, see you then."]);
});

test("a conversation's flowed text with delsp=yes is joined without the space each soft break ends in", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Plans", from: "kim@brokers.example", text: "Wonder \r\nful, see \r\nyou.", date: "2026-12-01T09:00:00Z" });
  const flowed = { ...key, connecting: { ...key.connecting, Client: flowedClient(mailbox, [1]) } };
  const thread = await email.readThread(flowed, "1@INBOX");
  assert.deepEqual(thread.messages.map((message) => message.text), ["Wonderful, seeyou."]);
});

// An email read on its own is joined as its conversation's are (2026-12-06, the person's standing rule): its text is
// read from its text part's bytes, as a conversation's, never as the server's download leaves it.
test("an email read on its own has its flowed text joined, as in its conversation", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "Plans", from: "kim@brokers.example", text: "Shall we meet \r\non Friday?\r\n-- \r\nKim", date: "2026-12-01T09:00:00Z" });
  const flowed = { ...key, connecting: { ...key.connecting, Client: flowedClient(mailbox) } };
  assert.equal((await email.readEmail(flowed, "1@INBOX")).text, "Shall we meet on Friday?\n-- \nKim");
});

test("an email account whose settings can't be read says to enter them again", async () => {
  const broken = { token: "not json" };
  const refused = { message: "This email account's settings can't be read: enter its details again in Connect accounts." };
  await assert.rejects(email.readEmail(broken, "1@INBOX"), refused);
  await assert.rejects(email.mailAccount(broken), refused);
});

test("a mailbox with no drafts folder says so, and keeps no draft", async () => {
  const { key, mailbox } = account({ folders: [{ path: "Sent", specialUse: "\\Sent" }] });
  const refused = { message: "This mailbox has no drafts folder Mercbot can find." };
  await assert.rejects(email.createDraft(key, { to: ["kim@brokers.example"], subject: "Quote", text: "Forty each?" }), refused);
  await assert.rejects(email.listDrafts(key), refused);
  assert.deepEqual([mailbox.folder("INBOX").messages.length, mailbox.folder("Sent").messages.length], [0, 0]);
});

test("a label's undo for an email with no Message-ID is refused, and no copy is taken out", async () => {
  const { key, mailbox } = account();
  mailbox.put("INBOX", { subject: "No id", from: "kim@brokers.example", text: "Hi." });
  mailbox.put("Quotes", { subject: "No id", from: "kim@brokers.example", text: "Hi." });
  await assert.rejects(email.organiseEmails(key, ["1@INBOX"], { action: "label", undo: true, label: "Quotes" }), {
    message: "Email 1@INBOX has no Message-ID, so its copy can't be told apart: take it out of the folder in the mail app."
  });
  assert.equal(mailbox.folder("Quotes").messages.length, 1);
});

test("a draft the server kept without saying where says to look in its Drafts folder", async () => {
  const { key, mailbox } = account();
  const silent = class Silent extends mailbox.Client {
    async append(path, source, flags) {
      await super.append(path, source, flags);
      return { destination: path };
    }
  };
  const quiet = { ...key, connecting: { ...key.connecting, Client: silent } };
  await assert.rejects(email.createDraft(quiet, { to: ["kim@brokers.example"], subject: "Quote", text: "Forty each?" }), {
    message: "The draft was saved, but the server didn't say where: look in its Drafts folder."
  });
  assert.equal(mailbox.folder("Drafts").messages.length, 1);
});
