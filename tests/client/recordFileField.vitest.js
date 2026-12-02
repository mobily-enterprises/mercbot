import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import RecordFileField from "../../src/components/apps/RecordFileField.vue";

// A record's file field (D-130) shows a chosen file as a card (the person, 28 Nov: one clear, calm step): its name and
// size; while it goes up, how much has gone, as a bar and in words, readable and still, with Cancel; when it didn't, why,
// with Try again and Remove.
const field = { key: "file", label: "Book file", type: "file", options: {} };
const book = { name: "vet-nursing.pdf", size: 2048 };
function render(props) {
  const app = createSSRApp({ render: () => h(RecordFileField, { field, ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return renderToString(app);
}
const text = (html) => html.replaceAll("&#39;", "'").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
const buttons = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => text(inside));

describe("a file field", () => {
  it("with nothing chosen offers to choose a file", async () => {
    const html = await render({});
    expect(text(html)).toBe("Book file Choose a file");
  });

  it("shows a chosen file waiting for its record as a card with its name and size", async () => {
    const html = await render({ chosen: book });
    expect(text(html)).toBe("Book file vet-nursing.pdf 2 KB Remove");
  });

  it("while its file goes up, shows how much has gone, in words and on its bar, with Cancel", async () => {
    const html = await render({ chosen: book, busy: true, progress: 42 });
    expect(html).toMatch(/<div[^>]*class="upload-card__status[^"]*"[^>]*role="status"[^>]*>Uploading… 42%<\/div>/u);
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuenow="42"/u);
    expect(buttons(html)).toEqual(["Cancel"]);
  });

  it("once all of it has gone, says it's being saved rather than 100%", async () => {
    const html = await render({ chosen: book, busy: true, progress: 100 });
    expect(text(html)).toBe("Book file vet-nursing.pdf Uploaded; saving it… Cancel");
  });

  it("before the browser has said how much, shows a moving bar and that it's starting", async () => {
    const html = await render({ chosen: book, busy: true, progress: null });
    expect(text(html)).toBe("Book file vet-nursing.pdf Starting the upload… Cancel");
    expect(html).toContain("v-progress-linear__indeterminate");
  });

  it("when its file didn't go up, says why with Try again and Remove", async () => {
    const html = await render({ chosen: book, problem: "Cancelled." });
    expect(text(html)).toBe("Book file vet-nursing.pdf Didn't upload: Cancelled. Try again Remove");
    expect(buttons(html)).toEqual(["Try again", "Remove"]);
  });
});
