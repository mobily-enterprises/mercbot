import assert from "node:assert/strict";
import test from "node:test";
import { checkApp, checkView } from "../../packages/apps/src/shared/check.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";

// An app's words without CSS (D-334): a text part in Markdown (a safe subset) or muted, a callout around words or parts,
// and a block of code. The save check takes them and says what's wrong, a tryout tells them as a person reads them, and
// its phone view as the platform draws them. A text part saved before either setting is checked as it was.
const view = (...content) => ({ content });
const messages = (problems) => problems.map((problem) => `${problem.path}: ${problem.message}`);

test("a Markdown text is accepted", () => {
  assert.deepEqual(checkView(view({ type: "text", format: "markdown", value: "**Water** the [ferns](https://example.com/ferns).\n\n- Monday\n- Thursday" }), []), []);
});

test("a format other than markdown is refused, naming markdown", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", format: "html", value: "Hi" }), [])), ["content[0].format: must be one of: markdown."]);
});

test("a muted text is accepted", () => {
  assert.deepEqual(checkView(view({ type: "text", value: "Updated an hour ago", tone: "muted" }), []), []);
});

test("a text's tone other than muted is refused, naming muted", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", value: "Late", tone: "danger" }), [])), ["content[0].tone: must be one of: muted."]);
});

test("a text saved before format and tone, a title with its icon, is still accepted", () => {
  assert.deepEqual(checkView(view({ type: "text", value: "Coming up", size: "title", icon: "calendar" }, { type: "text", value: "Notes" }), []), []);
});

test("raw HTML in Markdown is refused, as the platform shows it as words", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", format: "markdown", value: "Hi <b>there</b>" }), [])), [
    "content[0].value: Markdown here has no HTML: the platform shows <b> as words. Use **bold**, _italic_, [links](https://…), lists and `code`."
  ]);
});

test("a picture in Markdown is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", format: "markdown", value: "![logo](https://example.com/logo.png)" }), [])), [
    "content[0].value: Markdown here shows no pictures: link to it instead, [logo](https://…)."
  ]);
});

test("a Markdown link to anything but https, mailto or tel is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", format: "markdown", value: "[run](javascript:alert(1)) and [site](http://example.com)" }), [])), [
    "content[0].value: a link goes to an https://, mailto: or tel: address; javascript:alert(1) is shown as words.",
    "content[0].value: a link goes to an https://, mailto: or tel: address; http://example.com is shown as words."
  ]);
});

test("a Markdown text with an icon or a heading's size is refused, as it is reading text", () => {
  assert.deepEqual(messages(checkView(view({ type: "text", format: "markdown", value: "Hi", size: "title", icon: "calendar" }), [])), [
    "content[0].format: Markdown is reading text, body or small: a section's title is a plain text part, its icon beside it."
  ]);
});

test("a callout with words is accepted, in its tone and with its icon", () => {
  assert.deepEqual(checkView(view({ type: "callout", tone: "warning", icon: "alert", value: "The shop shuts at 5 on Sundays." }), []), []);
});

test("a callout holding parts is accepted, and its parts are checked as a screen's", () => {
  const app = {
    home: "main",
    screens: { main: { content: [{ type: "callout", content: [{ type: "text", value: "Ready?" }, { type: "button", label: "Start", do: [{ notify: "Started" }] }, { type: "chip", value: "New", tone: "teal-ish" }] }] } }
  };
  assert.deepEqual(messages(checkApp(app, [])), ["screens.main.content[0].content[2].tone: must be one of: success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray."]);
});

test("a callout with neither words nor parts is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "callout", tone: "primary" }), [])), [
    'content[0]: a callout holds its words in value, or its parts in content: { "type": "callout", "value": "…" }.'
  ]);
});

test("a callout with both words and parts is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "callout", value: "Hi", content: [{ type: "text", value: "There" }] }), [])), [
    "content[0]: a callout holds its words in value, or its parts in content, not both: put the words in a text part first."
  ]);
});

test("a callout's tone the platform doesn't draw is refused, naming its tones", () => {
  assert.deepEqual(messages(checkView(view({ type: "callout", tone: "muted", value: "Hi" }), [])), ["content[0].tone: must be one of: neutral, primary, success, warning, danger."]);
});

test("a code part is accepted with its language", () => {
  assert.deepEqual(checkView(view({ type: "code", value: "npm install\nnpm start", language: "shell" }), []), []);
});

test("a code part with no value is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "code", language: "js" }), [])), ['content[0].value: a code part needs its code: words, or a formula giving them.']);
});

test("a code part's language that isn't a short name is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "code", value: "x", language: "Java Script!" }), [])), [
    'content[0].language: is the code\'s language as a short name, such as "js", "python" or "shell".'
  ]);
});

/** What a tryout (app_try) says of a screen of `content`. */
async function outline(content) {
  const runtime = { query: async () => ({ records: [], total: 0 }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: { content } } }, tables: [], functions: undefined };
  return (await trial.tryScreen({ options: {} }, { slug: "shop" }, { prepared })).shown.parts;
}

test("a tryout tells a Markdown text's words with its format, and a muted text's tone", async () => {
  assert.deepEqual(await outline([{ type: "text", format: "markdown", value: "**Hi**" }, { type: "text", value: "Later", tone: "muted" }, { type: "text", value: "Plain" }]), [
    { text: "**Hi**", format: "markdown" },
    { text: "Later", tone: "muted" },
    { text: "Plain" }
  ]);
});

test("a tryout tells a callout's tone, words and parts", async () => {
  assert.deepEqual(await outline([{ type: "callout", tone: "warning", value: "Shut on Sundays" }, { type: "callout", content: [{ type: "text", value: "Ready?" }] }]), [
    { callout: "Shut on Sundays", tone: "warning", parts: [] },
    { callout: "", tone: "primary", parts: [{ text: "Ready?" }] }
  ]);
});

test("a tryout tells a code part's code and language", async () => {
  assert.deepEqual(await outline([{ type: "code", value: "npm start", language: "shell" }, { type: "code", value: "x = 1" }]), [
    { code: "npm start", language: "shell" },
    { code: "x = 1" }
  ]);
});

test("the phone view tells Markdown, muted text, a callout and a code block as the platform draws them", () => {
  const parts = [
    { text: "**Hi**", format: "markdown" },
    { text: "Later", tone: "muted" },
    { callout: "Shut on Sundays", tone: "warning", parts: [] },
    { callout: "", tone: "primary", parts: [{ text: "Ready?" }, { button: "Start", press: "content/0/content/1/do" }] },
    { code: "npm start", language: "shell" }
  ];
  assert.deepEqual(phoneView(parts, "").parts, [
    'text in Markdown "**Hi**", drawn with its bold, links and lists',
    'muted text "Later", in the quieter on-surface-variant',
    'warning callout "Shut on Sundays", a tinted box with its icon',
    'primary callout, a tinted box with its icon, holding: text "Ready?"; button "Start"',
    'code block in shell "npm start", monospace with a Copy button'
  ]);
});

test("the app's guide tells a Markdown and a muted text, a callout and its parts, and a code block", () => {
  const content = [
    { type: "text", format: "markdown", value: "**Hi**" },
    { type: "text", value: "Later", tone: "muted" },
    { type: "callout", tone: "warning", value: "Shut on Sundays" },
    { type: "callout", content: [{ type: "text", value: "Ready?" }] },
    { type: "code", value: "npm start", language: "shell" }
  ];
  const guide = appGuide({ name: "Shop", definition: { home: "main", screens: { main: { content } } } });
  assert.equal(guide.slice(guide.indexOf("Shows:\n"), guide.indexOf("\n\n", guide.indexOf("Shows:"))), [
    "Shows:",
    '- text in Markdown: **Hi**',
    '- muted text: Later',
    '- warning callout: Shut on Sundays',
    "- primary callout:",
    '  - text: Ready?',
    '- code in shell, with Copy: npm start'
  ].join("\n"));
});
