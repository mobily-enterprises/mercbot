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

  // Its Choose is a filled button: Mercbot's pill in My data's record dialog, around the apps, and Material 3's tonal
  // button in an app's own form (docs/ui-style.md, section 6, "App area (UI pass)").
  it("offers Choose as the shared pill outside an app and as Material 3's tonal button inside one", async () => {
    const choose = (html) => /<(button|a)[^>]*class="([^"]*)"[^>]*>(?:(?!<\/\1>)[\s\S])*Choose a file/u.exec(html)?.[2] || "";
    expect([choose(await render({})).includes("mb-set-pill"), choose(await render({ inApp: true })).includes("v-btn--variant-tonal")]).toEqual([true, true]);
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

// A picture field's stored picture that couldn't load (its file gone, or the network down) says so in its 72px box,
// named for a screen reader, never an empty box; its name, Replace and Remove stay (the person's standing rule, 3 Dec).
describe("a picture field whose picture couldn't load", () => {
  it("shows the picture icon in the thumbnail's box, named for the picture; its name, Replace and Remove stay", async () => {
    const app = createSSRApp({ render: () => h(RecordFileField, { field: { key: "photo", label: "Photo", type: "image", options: {} }, current: { path: "/files/db/items/1/fern.jpg", name: "fern.jpg", size: 2048 } }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({ serverPrefetch() { if (this.$.type === RecordFileField) this.$.setupState.pictureFailed(); } });
    const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
    expect(html).toMatch(/<div class="app-picture-failed bg-surface-container-low rounded-lg" role="img" aria-label="Picture that couldn't load: fern\.jpg" style="width:72px;height:72px;"><i[^>]*aria-hidden="true"/u);
    expect(html).not.toContain('aria-label="fern.jpg"');
    expect(text(html)).toBe("Photo fern.jpg 2 KB Replace Remove");
  });
});
