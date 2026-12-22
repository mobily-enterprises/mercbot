import { describe, expect, it } from "vitest";
import RecordFileField from "../../src/components/apps/RecordFileField.vue";
import { elements, rendered, textOf as text } from "./ssrRendered.js";

// A record's file field (D-130) shows a chosen file as a card (the person, 28 Nov: one clear, calm step): its name and
// size; while it goes up, how much has gone, as a bar and in words, readable and still, with Cancel; when it didn't, why,
// with Try again and Remove.
const field = { key: "file", label: "Book file", type: "file", options: {} };
const book = { name: "vet-nursing.pdf", size: 2048 };
const render = async (props) => (await rendered(RecordFileField, { field, ...props })).html;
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
    // A progress bar with no value is one that moves without saying how much (WAI-ARIA's indeterminate progressbar).
    expect(elements(html, /role="progressbar"/u).map((bar) => [bar["aria-label"], bar["aria-valuenow"]])).toEqual([["Uploading vet-nursing.pdf", undefined]]);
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
    const photo = { field: { key: "photo", label: "Photo", type: "image", options: {} }, current: { path: "/files/db/items/1/fern.jpg", name: "fern.jpg", size: 2048 } };
    const { html } = await rendered(RecordFileField, photo, (setup) => setup.pictureFailed());
    expect(html).toMatch(/<div class="app-picture-failed bg-surface-container-low rounded-lg" role="img" aria-label="Picture that couldn't load: fern\.jpg" style="width:72px;height:72px;"><i[^>]*aria-hidden="true"/u);
    expect(html).not.toContain('aria-label="fern.jpg"');
    expect(text(html)).toBe("Photo fern.jpg 2 KB Replace Remove");
  });
});

// Inside a phone app the phone's own sources (JSKIT's uploads.nativeSource, configured by its provider there) choose the
// file: a file field offers the document scanner when the app has one, and a picture field takes a photo with the
// phone's camera on any screen. On the web there are none, and neither shows.
describe("a file or picture field inside a phone app", () => {
  const picture = { key: "photo", label: "Photo", type: "image", options: {} };
  async function inPhoneApp(sources, run) {
    const { configureNativeSource } = await import("@jskit-ai/uploads-runtime/client");
    configureNativeSource({ available: true, sources, pick: async () => [] });
    try {
      return await run();
    } finally {
      configureNativeSource(null);
    }
  }

  it("offers the scanner beside Choose a file when the app has one, and never on the web", async () => {
    expect(buttons(await inPhoneApp(["camera", "photos", "scan", "files"], () => render({})))).toEqual(["Choose a file", "Scan a document"]);
    expect(buttons(await render({}))).toEqual(["Choose a file"]);
  });

  it("offers the phone's camera for a picture, which a computer's browser doesn't", async () => {
    expect(buttons(await inPhoneApp(["camera", "photos"], () => rendered(RecordFileField, { field: picture }).then((result) => result.html)))).toEqual(["Choose a picture", "Take a photo"]);
    expect(buttons((await rendered(RecordFileField, { field: picture })).html)).toEqual(["Choose a picture"]);
  });
});

// The quality pass (2026-12-06): a form with several file fields has a Replace and a Remove for each; each names the
// file it acts on, so a screen reader's list of buttons tells them apart.
describe("a field holding a file", () => {
  it("names the file its Replace and Remove act on", async () => {
    const html = await render({ current: { path: "/files/db/books/1/vet-nursing.pdf", name: "vet-nursing.pdf", size: 2048 } });
    const named = [...html.matchAll(/<button[^>]*aria-label="([^"]*)"[^>]*>/gu)].map(([, name]) => name);
    expect([named, buttons(html)]).toEqual([["Replace vet-nursing.pdf", "Remove vet-nursing.pdf"], ["Replace", "Remove"]]);
  });
});

// A file or picture field holding several (D-334) lists each file it holds with its own Remove, and the files chosen to
// add as cards, the first going up; it adds more until it holds 20, then says why it takes no more.
describe("a field holding several files", () => {
  const receipts = { key: "receipts", label: "Receipts", type: "file", options: { multiple: true } };
  const held = (count) => Array.from({ length: count }, (_, index) => ({ path: `/files/db/tables/jobs/1/receipts/r${index + 1}.pdf`, name: `r${index + 1}.pdf`, size: 2048 }));
  const several = async (props) => (await rendered(RecordFileField, { field: receipts, ...props })).html;

  it("lists each file with a Remove naming it, and offers to add another", async () => {
    const html = await several({ current: held(2) });
    const named = [...html.matchAll(/<button[^>]*aria-label="([^"]*)"[^>]*>/gu)].map(([, name]) => name);
    expect([text(html), named]).toEqual([
      "Receipts r1.pdf 2 KB Remove r2.pdf 2 KB Remove Add a file",
      ["Remove r1.pdf", "Remove r2.pdf"]
    ]);
  });

  it("shows the files chosen to add as cards, the first going up", async () => {
    const html = await several({ current: held(1), chosen: [book, { name: "second.pdf", size: 1024 }], busy: true, progress: 42 });
    expect(text(html)).toBe("Receipts r1.pdf 2 KB Remove vet-nursing.pdf Uploading… 42% Cancel second.pdf 1 KB Remove Add a file");
  });

  it("chooses several at once", async () => {
    expect(await several({})).toMatch(/<input[^>]*type="file"[^>]*multiple/u);
    expect(await render({})).not.toMatch(/<input[^>]*type="file"[^>]*multiple/u);
  });

  it("takes no more once it holds 20, and says so", async () => {
    const html = await several({ current: held(20) });
    expect(buttons(html)).not.toContain("Add a file");
    expect(text(html).endsWith("r20.pdf 2 KB Remove At most 20 files: remove one to add another.")).toBe(true);
  });
});
