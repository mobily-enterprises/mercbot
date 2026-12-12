import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { SEND_DAILY, VISITOR_DAILY, sendingOf } from "../../packages/apps/src/server/appSending.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { readPageMessage } from "../../src/components/mercbot/pageMessages.js";
import { field } from "../support/appFields.mjs";
import { APP } from "../support/skillFiles.mjs";

// Mercbot's skills tell bots, and through them people, the product's exact limits. Each number a skill states is read
// from the skill and held to what the code does or the constant it enforces, so a limit changed in one place and not
// the other fails here.
const skill = (name) => readFileSync(path.join(APP, "packages/bots/skills", name), "utf8");
const stated = (text, pattern) => {
  const found = pattern.exec(text);
  assert.ok(found, `the skill says ${pattern}`);
  return found.slice(1).map(Number);
};

test("the Builder's skill says the save check refuses a page's first line of more words than the check lets through", () => {
  const [words] = stated(skill("building-apps.md"), /a short guiding line is fine \(the save check refuses one of more than (\d+) words\)/u);
  const tables = [{ id: "t_posts", key: "posts", label: "Posts", obsolete: false, fields: [field("f_name", "name", "text")] }];
  const opening = (count) => ({
    home: "queue",
    navigation: { items: [{ screen: "queue", label: "Queue", icon: "box" }] },
    screens: {
      queue: {
        content: [
          { type: "text", value: Array.from({ length: count }, (_, index) => `word${index}`).join(" ") },
          { type: "records", kind: "list", from: "posts", name: "post", title: "=row.name", empty: "No posts yet." }
        ]
      }
    }
  });
  assert.deepEqual(checkApp(opening(words), tables), []);
  assert.deepEqual(checkApp(opening(words + 1), tables), [{
    path: "screens.queue.content[0]",
    message: "a page doesn't open with an explanation: say what the app is for in its brief, and let the page start with its content."
  }]);
});

test("the Builder's skill states an app's daily send limit, its highest choice and a public form's emails to one address as the code's", () => {
  const text = skill("building-apps.md");
  const [standard, max] = stated(text, /a daily limit, (\d+) unless they choose up to (\d+);/u);
  const [visitor] = stated(text, /a public form emails one address at most (\d+) times a day/u);
  assert.deepEqual({ standard, max, visitor }, { standard: SEND_DAILY.standard, max: SEND_DAILY.max, visitor: VISITOR_DAILY });
  assert.equal(sendingOf({}).daily, standard, "an app that never chose has the standard limit");
});

test("the pages skill says a button opening an app takes as many parameters as the page's messages are read with", () => {
  const [most] = stated(skill("pages.md"), /Its other data- values are the screen's parameters, up to (\d+) short ones/u);
  const opening = (count) => readPageMessage({
    mercbotPage: 1,
    kind: "open-app",
    app: "quizzes",
    screen: "lesson",
    params: Object.fromEntries(Array.from({ length: count }, (_, index) => [`p${index}`, "1"]))
  });
  assert.equal(Object.keys(opening(most).params).length, most);
  assert.equal(opening(most + 1), null);
});
