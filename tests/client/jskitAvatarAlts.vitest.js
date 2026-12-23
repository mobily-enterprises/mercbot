import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The avatars JSKIT draws beside a name or inside a named button (the shell's account button, Settings' account line,
// the homes list; Settings' is in its AccountSettingsHeader) are decorative: an empty alt keeps a screen reader from
// reading an image with no name. Mercbot once
// patched that in; JSKIT's own release has it since 0.2.155 and the patch is gone (D-261), so this
// reads the installed components: a JSKIT update that drops it fails here, by name.
const components = [
  "node_modules/@jskit-ai/auth-web/src/client/views/AuthProfileWidget.vue",
  "node_modules/@jskit-ai/users-web/src/client/components/AccountSettingsHeader.vue",
  "node_modules/@jskit-ai/workspaces-web/src/client/components/WorkspacesClientElement.vue"
];

describe("JSKIT's avatars beside a name", () => {
  for (const file of components) {
    it(`have an empty text alternative in ${file.split("/").pop()}`, () => {
      const images = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").match(/<v-img\b[^>]*>/gu) || [];
      expect(images.length).toBeGreaterThan(0);
      expect(images.filter((tag) => !/\salt=""/u.test(tag))).toEqual([]);
    });
  }
});
