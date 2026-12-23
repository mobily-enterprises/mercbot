import assert from "node:assert/strict";
import test from "node:test";
import { startFakeDrive } from "../support/fakeDrive.mjs";

// The stand-in Drive (tests/support/fakeDrive.mjs) answers the searches rclone and Mercbot write, and fails a clause it
// doesn't know (500, naming it), so a test never passes on a listing the stand-in left empty because it couldn't read
// the search.

const drive = await startFakeDrive({ proxy: false });
test.after(() => drive.close());
const { access } = drive.issue();
const folder = drive.add({ name: "Mercbot", mimeType: "application/vnd.google-apps.folder", parents: ["root"] });
drive.add({ name: "notes.txt", mimeType: "text/plain", parents: [folder.id], data: "Hello" });
drive.add({ name: "plan.txt", mimeType: "text/plain", parents: [folder.id], data: "Plan" });

/** The search `q` as Drive answers it: its status, and the names found or the error's words. */
async function search(q) {
  const answer = await fetch(`${drive.url}/drive/v3/files?q=${encodeURIComponent(q)}`, { headers: { authorization: `Bearer ${access}` } });
  const body = await answer.json();
  return [answer.status, answer.ok ? body.files.map((file) => file.name) : body.error.message];
}

test("the clauses rclone and Mercbot write are answered", async () => {
  assert.deepEqual(await search(`'${folder.id}' in parents and trashed = false and name != 'plan.txt'`), [200, ["notes.txt"]]);
});

test("a comparison the stand-in doesn't answer fails, naming the search", async () => {
  const q = `'${folder.id}' in parents and modifiedTime > '2026-01-01T00:00:00'`;
  assert.deepEqual(await search(q), [500, `The stand-in Drive doesn't answer the field modifiedTime in a search: ${q}`]);
});

test("an operator the stand-in doesn't answer fails, naming the search", async () => {
  assert.deepEqual(await search("name > 'a'"), [500, "The stand-in Drive doesn't answer name > in a search: name > 'a'"]);
});

test("an 'in' of anything but parents fails, naming the search", async () => {
  assert.deepEqual(await search("'me' in owners"), [500, "The stand-in Drive doesn't answer '…' in owners in a search: 'me' in owners"]);
});
