import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// Settings → Files where a copy built on Mercbot turned WebDAV storage off (D-208): the storage route says so
// (`webdav: false`), and the page doesn't offer the home's own storage; a home already on it sees it as where its files
// are, no longer offered, with nothing to change there. The page as an owner sees it, once it has read the storage. And
// what In Google Drive says Mercbot does there: the folder it makes, named after the home, and what Files then shows.
const home = vi.hoisted(() => ({ name: "Rossi family" }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({
  useHomes: () => ({ current: ref({ name: home.name }), manages: ref(true), load: async () => {} })
}));

const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");

/** The page's HTML once it shows `storage`, as the storage route answered it. */
async function page(storage) {
  return (await rendered(MercbotSettingsFiles, {}, (setup) => {
    setup.show(storage);
  })).html;
}

describe("WebDAV storage in Settings → Files", () => {
  it("offers the home's own storage only where this copy offers WebDAV storage", async () => {
    const off = await page({ kind: "mercbot", driveAccounts: [], move: null, webdav: false });
    expect(off).not.toContain('value="webdav"');
    expect(off).not.toContain("In the home's own storage");
    const on = await page({ kind: "mercbot", driveAccounts: [], move: null, webdav: true });
    expect(on).toContain('value="webdav"');
    expect(on).toContain("In the home's own storage");
  });

  it("shows a home already on WebDAV, with it off, where its files are and that it's no longer offered, with nothing to change", async () => {
    const html = await page({ kind: "webdav", url: "https://nas.example.com/dav/", user: "pat", vendor: "other", driveAccounts: [], move: null, webdav: false });
    expect(/\schecked(?=[\s>=]|$)/u.test(/<input[^>]*type="radio"[^>]*value="webdav"[^>]*>|<input[^>]*value="webdav"[^>]*type="radio"[^>]*>/u.exec(html)?.[0] ?? "")).toBe(true);
    expect(html).toContain("This copy of Mercbot no longer offers it. The files stay there until you choose another place.");
    expect(html).not.toContain("Address");
    // Its words end the button, whether or not Vue marks a slot's edges (<!--[-->, <!--]-->) around them.
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:<!--[[\]]-->)*\s*Save\s*(?:<!--[[\]]-->)*<\/button>/u);
  });
});

describe("Settings → Files' Save", () => {
  /** The page's Save button's words once it shows `storage` and the person chose `kind`. */
  async function saveWords(storage, kind) {
    const { html } = await rendered(MercbotSettingsFiles, {}, (setup) => {
      setup.show(storage);
      setup.kind = kind;
    });
    return /<div class="mb-files-set__actions"[^>]*>[\s\S]*?<button[^>]*>(?:<!--[[\]]-->)*\s*([^<]*?)\s*(?:<!--[[\]]-->)*<\/button>/u.exec(html)?.[1];
  }
  const ON_MERCBOT = { kind: "mercbot", driveAccounts: [{ id: "4", label: "pat@example.com" }], move: null, webdav: true };

  it("says it moves the files when another place is chosen", async () => {
    expect(await saveWords(ON_MERCBOT, "drive")).toBe("Save and move the files");
    expect(await saveWords(ON_MERCBOT, "webdav")).toBe("Save and move the files");
  });

  it("is a plain Save where the files already are", async () => {
    expect(await saveWords(ON_MERCBOT, "mercbot")).toBe("Save");
  });
});

describe("In Google Drive in Settings → File storage", () => {
  const ON_MERCBOT = { kind: "mercbot", driveAccounts: [], move: null, webdav: true };
  /** What the In Google Drive choice says, as the page shows it in `homeName`. */
  async function driveWords(homeName) {
    home.name = homeName;
    const [, drive] = wordsIn(await page(ON_MERCBOT), /^<span class="mb-set-row__description"/u);
    home.name = "Rossi family";
    return drive;
  }

  it("names the folder Mercbot makes at the top of the Drive after the home, and that Files shows only it", async () => {
    expect(await driveWords("Rossi family")).toBe(
      "Mercbot makes a folder named “Mercbot – Rossi family” at the top of that Drive and moves this home's files into it. Files shows only that folder; the rest of your Drive stays as it is."
    );
  });

  it("names it Mercbot for a home without a name", async () => {
    expect(await driveWords("  ")).toBe(
      "Mercbot makes a folder named “Mercbot” at the top of that Drive and moves this home's files into it. Files shows only that folder; the rest of your Drive stays as it is."
    );
  });
});
