import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every screen says a failed request by the shared rule (accountApi.js saidByServer, D-312): the server's refusal as it
// said it, else what didn't happen and why (Mercbot's side, with the answer's reference, or no answer). A screen that
// shows an error's own message instead shows a transport's or a crashed service's words ("Internal server error.",
// "Request failed with status 502.") and drops the reference. Read from the sources themselves, once: every component
// and composable under src, saidByServer's own file aside.
const SRC = new URL("../../src/", import.meta.url);
const RULE = "components/mercbot/accountApi.js";
const FILES = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((file) => /\.(?:vue|js)$/u.test(file) && file !== RULE)
  .sort();
const LINES = FILES.flatMap((file) => readFileSync(new URL(file, SRC), "utf8").split("\n").map((text, at) => ({ file, line: at + 1, text })));

/** An error's own words, read as they are: `error.message`, `error?.message`, and the same for err, e, caught, failure, cause, reason. */
const OWN_WORDS = /\b(?:error|err|e|caught|failure|cause|reason)\??\.message\b/u;

// Where an error's own words are the right ones: no server answered them. Each is the file and the words of its line.
const ALLOWED = [
  { file: "components/apps/RecordFileField.vue", words: "nativeProblem.value = error?.message", why: "the phone's own file picker's words (JSKIT's nativeSource), no request" },
  { file: "components/mercbot/MercbotChatPanel.vue", words: "emit(\"failure\", error, error?.message", why: "the phone's own file picker's words (JSKIT's nativeSource), no request" },
  { file: "components/apps/AppsTable.vue", words: "importing.problem = error?.message", why: "the chosen spreadsheet read in the browser (sheets.js readSheetFile), no request" },
  { file: "components/apps/AppsTable.vue", words: "Row {{ error.row }}: {{ error.message }}", why: "an import's problems per row, listed in the server's answer, not a failed request" },
  { file: "components/mercbot/MercbotVaultImport.vue", words: "problem.value = error?.message", why: "the chosen CSV file read and checked in the browser, no request" },
  { file: "components/mercbot/voice.js", words: "String(error?.message", why: "the browser's own microphone and speech recognition errors" },
  { file: "components/mercbot/browserFailures.js", words: "String(error?.message", why: "a page's own error, sent to the server, never shown" }
];
const allowed = ({ file, text }) => ALLOWED.some((entry) => entry.file === file && text.includes(entry.words));

describe("a failure on a screen", () => {
  it("is never an error's own words: each goes through saidByServer(error, fallback)", () => {
    const shown = LINES.filter((entry) => OWN_WORDS.test(entry.text) && !allowed(entry))
      .map(({ file, line, text }) => `src/${file}:${line} shows an error's own words (${text.trim()}): show it through saidByServer(error, fallback), whose fallback says what didn't happen`);
    expect(shown).toEqual([]);
  });

  it("keeps its allow list to lines still there, each with its reason", () => {
    const stale = ALLOWED.filter((entry) => !entry.why || !LINES.some((line) => line.file === entry.file && line.text.includes(entry.words) && OWN_WORDS.test(line.text)))
      .map((entry) => `${entry.file}: "${entry.words}" is on the allow list but no longer in the file, or has no reason: take it off`);
    expect(stale).toEqual([]);
  });

  it("reads every component, composable and page under src, saidByServer's own file aside", () => {
    expect(["components/mercbot/MercbotShell.vue", "components/mercbot/useNewChat.js", "pages/index.vue", RULE].map((file) => FILES.includes(file)))
      .toEqual([true, true, true, false]);
  });

  it("knows an error's own words in each way a screen writes them, and not a message that isn't an error's", () => {
    const lines = ["{{ error.message }}", "problem.value = error?.message;", "said(err.message)", "toast(e.message)", "caught?.message", "failure.message", "props.message.body", "answer.check.message"];
    expect(lines.map((text) => OWN_WORDS.test(text))).toEqual([true, true, true, true, true, true, false, false]);
  });
});
