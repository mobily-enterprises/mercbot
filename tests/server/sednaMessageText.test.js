import assert from "node:assert/strict";
import test from "node:test";
import { messageText } from "../../packages/bots/src/server/sednaApi.js";

// A Sedna message's text (sednaApi.js messageText): its plain text, else its HTML's words. The HTML is whoever emailed
// the team's, so its markup comes out in one pass over it, never a search of the rest of the text for each tag.

test("an HTML message's words keep its paragraphs and lose its markup, style and script", () => {
  const html = "<p>Hello <b>there</b></p><style>p{}</style><script>x</script><p>Pat &amp; Co</p>";
  assert.equal(messageText({ bodyHtml: html }), "Hello there\nPat & Co");
});

test("an HTML message's markup comes out in one pass: a crafted one never stalls the server", async () => {
  // Four thousand unclosed style tags. Counted rather than timed: the characters looked at are its length once, for the
  // one search for a closing tag, and nine a tag, never the rest of the text again for each of them.
  const crafted = `${"<style>a".repeat(4000)}<p>end</p>`;
  const looked = await charactersLookedAt(() => messageText({ bodyHtml: crafted }));
  const read = crafted.length - "</p>".length + "\n".length;
  assert.deepEqual([read, looked], [32007, read + 9 * 4000 + 8]);
});

/**
 * How many characters `work` looks at with String's indexOf: from where each search starts to where it finds its text,
 * or to the end (as tests/server/imapApps.test.js counts an IMAP mail's).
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
