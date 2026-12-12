import assert from "node:assert/strict";
import test from "node:test";
import { messageBody } from "../../packages/bots/src/server/botRows.js";

// A person's attached files as their message keeps them (botRows.js messageBody): where a file was kept is kept only
// inside the chat's folder or the home's (R6), so a message can't point its bot at another folder; at most ten files,
// each text cut to its limit.

const pathsOf = (attachments) => messageBody({ text: "See these", attachments }).attachments.map((file) => file.path ?? null);

test("an attachment keeps where it was kept only inside the chat's folder or the home's", () => {
  assert.deepEqual(pathsOf([
    { name: "a.pdf", size: 1, path: "/files/chat/a.pdf" },
    { name: "b.pdf", size: 1, path: "/files/shared/Reports/b.pdf" },
    { name: "c.pdf", size: 1, path: "/files/bot/c.pdf" },
    { name: "d.pdf", size: 1, path: "/files/chatter/d.pdf" },
    { name: "e.pdf", size: 1, path: "/work/e.pdf" },
    { name: "f.pdf", size: 1, path: "files/chat/f.pdf" },
    { name: "g.pdf", size: 1 }
  ]), ["/files/chat/a.pdf", "/files/shared/Reports/b.pdf", null, null, null, null, null]);
});

test("an attachment's path that climbs out of the chat's or the home's folder is dropped", () => {
  assert.deepEqual(pathsOf([
    { name: "x", size: 1, path: "/files/chat/../bot/x" },
    { name: "y", size: 1, path: "/files/shared/a/../../bot/y" },
    { name: "z", size: 1, path: "/files/chat/./z" },
    { name: "w", size: 1, path: "/files/chat/notes..txt" }
  ]), [null, null, null, "/files/chat/notes..txt"]);
});

test("a message keeps at most ten attachments, the first ten", () => {
  const files = Array.from({ length: 11 }, (_, index) => ({ name: `f${index + 1}.txt`, size: 1 }));
  assert.deepEqual(messageBody({ text: "", attachments: files }).attachments.map((file) => file.name),
    ["f1.txt", "f2.txt", "f3.txt", "f4.txt", "f5.txt", "f6.txt", "f7.txt", "f8.txt", "f9.txt", "f10.txt"]);
});

test("an attachment's text is cut to 200,000 characters", () => {
  const [file] = messageBody({ text: "", attachments: [{ name: "long.txt", size: 300000, type: "text/plain", text: "a".repeat(250000) }] }).attachments;
  assert.equal(file.text, "a".repeat(200000));
});

test("an attachment's name, size and type are cleaned: a missing name is file, a bad size 0, each cut to its limit", () => {
  assert.deepEqual(messageBody({ text: "", attachments: [{ size: -5 }, { name: "n".repeat(250), size: "12", type: "t".repeat(150) }] }).attachments, [
    { name: "file", size: 0, type: "" },
    { name: "n".repeat(200), size: 12, type: "t".repeat(100) }
  ]);
});
