import { createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// Settings → Files where a copy built on Mercbot turned WebDAV storage off (D-208): the storage route says so
// (`webdav: false`), and the page doesn't offer the home's own storage; a home already on it sees it as where its files
// are, no longer offered, with nothing to change there. The page as an owner sees it, once it has read the storage.
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ manages: ref(true), load: async () => {} }) }));

const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");

/** The page's HTML once it shows `storage`, as the storage route answered it. */
async function page(storage) {
  const app = createSSRApp({ render: () => h(MercbotSettingsFiles) });
  app.mixin({
    serverPrefetch() {
      if (this.$.type === MercbotSettingsFiles) this.$.setupState.show(storage);
    }
  });
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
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
    expect(html).toContain('<input checked type="radio" value="webdav">');
    expect(html).toContain("This copy of Mercbot no longer offers it. The files stay there until you choose another place.");
    expect(html).not.toContain("Address");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Save\s*<\/button>/u);
  });
});
