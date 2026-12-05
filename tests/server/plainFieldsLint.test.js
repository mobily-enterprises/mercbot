import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

// A form field in Mercbot's screens is Vuetify's (docs/ui-style.md, section 6): lint refuses a plain <input>, <textarea>
// or <select> in a component, and only the chat's composer and file pickers stay plain, each excused with its reason.
// The project's own ESLint config, run on a component's text as if it were a file of the app's components.

const root = fileURLToPath(new URL("../..", import.meta.url));
const eslint = new ESLint({ cwd: root });
const MESSAGE = "A form field is Vuetify's: v-text-field, v-textarea or SelectField (outlined, comfortable), v-checkbox or v-radio-group (docs/ui-style.md, section 6). Only the chat composer and file pickers stay plain, excused with a reason.";

/** The field rule's messages for a component whose template is `template`. */
async function refused(template) {
  const [result] = await eslint.lintText(`<template>\n  <div>\n${template}\n  </div>\n</template>\n`, { filePath: "src/components/mercbot/LintProbe.vue" });
  return result.messages.filter((message) => message.ruleId === "vue/no-restricted-syntax").map((message) => message.message);
}

test("a plain field in a component is refused, saying which fields to use", async () => {
  assert.deepEqual(await refused('    <input v-model="name">'), [MESSAGE]);
  assert.deepEqual(await refused('    <textarea v-model="notes" />'), [MESSAGE]);
  assert.deepEqual(await refused('    <select v-model="kind"><option value="a">A</option></select>'), [MESSAGE]);
});

test("Vuetify's fields pass, and an excused file picker with its reason passes", async () => {
  assert.deepEqual(await refused('    <v-text-field v-model="name" label="Name" variant="outlined" density="comfortable" />'), []);
  assert.deepEqual(await refused('    <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser\'s own chooser, hidden behind a button -->\n    <input type="file" hidden>'), []);
});
