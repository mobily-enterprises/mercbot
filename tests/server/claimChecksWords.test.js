import assert from "node:assert/strict";
import test from "node:test";
import { CLAIM_CHECKS, turnAbout } from "../../packages/bots/src/server/replyChecks.js";

// What a reply may claim (D-48): a reply saying something happened that its tools didn't do is sent back once with the
// check's note, signed by Mercbot. Each check here is read the way botReplies.js reads them: every check of
// CLAIM_CHECKS, over a run that turned on only the tools the check is about and attempted only the tools named.

/** A run as botReplies.js hands the checks one: `tools` turned on, `attempted` tool ids, the cards `after` the reply. */
const runOf = ({ tools = {}, attempted = [], after = [], picturesOn = false, madePicture = false } = {}) => ({
  tools,
  attempted,
  after,
  picturesOn,
  madePicture: () => madePicture,
  savedFiles: () => [],
  showsCard: () => false,
  tabsSeen: () => null,
  webFinished: () => false
});
/** The notes a reply would be sent back with. */
const checks = (run, text, about = "") => CLAIM_CHECKS.map((check) => check(run, text, about)).filter(Boolean);

const REFUSAL_CHECK =
  "(Check from Mercbot: you said you don't make that picture, but you didn't call make_picture with an alternative. Keep your one line saying no, and call make_picture now with an original alternative, without asking: for a person, only objects and symbols that suggest them, with no person or figure at all, not even a silhouette.)";
const DRIVE_CHECK =
  "(Check from Mercbot: your reply talks about the person's Google Drive or OneDrive files, but you didn't call any drive tool (list_drive_files, drive_find, drive_read, drive_comments, drive_change, save_to_drive, create_drive_document or bin_drive_file) in this reply, so nothing was read, made or moved there. Do it now with the right tool, or answer again without claiming it.)";
const MAIL_CHECK =
  "(Check from Mercbot: your reply says mail was forwarded, sorted, labelled or a saved draft changed, but you didn't call forward_email, organise_email, mail_labels or mail_drafts in this reply, so nothing changed. Do it now with the right tool, or answer again without saying it's done.)";
const GITHUB_CHECK =
  "(Check from Mercbot: your reply says something changed on GitHub, but you didn't call github_change, github_discussions or github_comment in this reply, so nothing changed. Do it now with the right tool, or answer again without saying it's done.)";
const APPS_CHECK =
  "(Check from Mercbot: your reply says an app, table, field or record changed, but you didn't call any Apps tool in this reply, so nothing changed. Do it now with the right tool, or answer again without claiming it.)";

const REFUSES = "I can't draw real, named people, but I could make something else.";

test("a reply refusing a real person's picture with no alternative drawn is sent back to draw one", () => {
  assert.deepEqual(checks(runOf({ picturesOn: true }), REFUSES, "Draw Taylor Swift"), [REFUSAL_CHECK]);
});

test("a reply refusing a real person's picture is not sent back when it drew an alternative", () => {
  assert.deepEqual(checks(runOf({ picturesOn: true, madePicture: true }), REFUSES, "Draw Taylor Swift"), []);
});

test("a refusal is not sent back in a copy that can't make pictures", () => {
  assert.deepEqual(checks(runOf({ picturesOn: false }), REFUSES, "Draw Taylor Swift"), []);
});

const DRIVE_CLAIM = "Here are the files in your Google Drive: Budget.xlsx and Notes.docx.";

test("a reply naming Drive files with no Drive tool called is sent back", () => {
  assert.deepEqual(checks(runOf({ tools: { listDriveFiles: {} } }), DRIVE_CLAIM), [DRIVE_CHECK]);
});

test("a reply naming Drive files is not sent back once list_drive_files read them", () => {
  assert.deepEqual(checks(runOf({ tools: { listDriveFiles: {} }, attempted: ["list_drive_files"] }), DRIVE_CLAIM), []);
});

const MAIL_CLAIM = "I've archived those emails.";

test("a reply saying mail was sorted with no mail tool called is sent back", () => {
  assert.deepEqual(checks(runOf({ tools: { forwardEmail: {} } }), MAIL_CLAIM), [MAIL_CHECK]);
});

test("a reply saying mail was sorted is not sent back once a mail tool ran", () => {
  assert.deepEqual(checks(runOf({ tools: { forwardEmail: {} }, attempted: ["organise_email.archive"] }), MAIL_CLAIM), []);
});

test("a GitHub change answers for a reply's mail words, as both have labels", () => {
  assert.deepEqual(checks(runOf({ tools: { forwardEmail: {} }, attempted: ["github_change.issue_labels"] }), MAIL_CLAIM), []);
});

const GITHUB_CLAIM = "I've opened an issue for it.";

test("a reply saying something changed on GitHub with no GitHub tool called is sent back", () => {
  assert.deepEqual(checks(runOf({ tools: { githubChange: {} } }), GITHUB_CLAIM), [GITHUB_CHECK]);
});

test("a reply saying something changed on GitHub is not sent back once github_comment ran", () => {
  assert.deepEqual(checks(runOf({ tools: { githubChange: {} }, attempted: ["github_comment"] }), GITHUB_CLAIM), []);
});

const APPS_CLAIM = "I've added the table Plants.";

test("a reply saying an app's table changed with no Apps tool called is sent back", () => {
  assert.deepEqual(checks(runOf({ tools: { dataCreate: {} } }), APPS_CLAIM), [APPS_CHECK]);
});

test("a reply saying an app's table changed is not sent back when it ends asking the person, with a choice card", () => {
  assert.deepEqual(checks(runOf({ tools: { dataCreate: {} }, after: [{ kind: "choice" }] }), APPS_CLAIM), []);
});

test("a reply saying an app's table changed is not sent back once an Apps tool ran", () => {
  assert.deepEqual(checks(runOf({ tools: { dataCreate: {} }, attempted: ["table_ensure"] }), APPS_CLAIM), []);
});

const BOT = "41";
const said = (id, role, text, extra = {}) => ({ id, kind: "text", role, body: { text }, authorBotId: role === "bot" ? BOT : null, ...extra });

test("a turn is about the person's words and the bot's own last message when it offered a picture", () => {
  const recent = [said(1, "user", "My niece turns six"), said(2, "bot", "Shall I make a picture of her cake?"), said(3, "user", "Yes please")];
  assert.equal(turnAbout(recent, BOT), "Yes please\nShall I make a picture of her cake?\n");
});

test("a turn is about the bot's own last message when it offered to draw", () => {
  const recent = [said(1, "user", "A dragon"), said(2, "bot", "Shall I draw that?"), said(3, "user", "Yes please")];
  assert.equal(turnAbout(recent, BOT), "Yes please\nShall I draw that?\n");
});

test("a turn is not about the bot's own last message when it offered something else", () => {
  const recent = [said(1, "user", "Book the meeting"), said(2, "bot", "Want me to make it an hour?"), said(3, "user", "Yes please")];
  assert.equal(turnAbout(recent, BOT), "Yes please\n\n");
});

test("a turn is about a picture when the chat's last messages have pictures", () => {
  const recent = [said(1, "user", "A cat"), { id: 2, kind: "pictures", role: "bot", body: {}, authorBotId: BOT }, said(3, "user", "Bigger")];
  assert.equal(turnAbout(recent, BOT), "Bigger\n\npicture");
});
