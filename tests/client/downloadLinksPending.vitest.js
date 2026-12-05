import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Inside a phone app a file's download address is "" until its signed link comes (serverAddress.js, a stand-in here that
// answers "" while `links.waiting`): the file viewer's Download (in its bar, and beside a file it can't show) and an old
// Markdown page's Share Download aren't offered meanwhile, never as a link to "", which would download the page itself;
// once the link has come they link to the file.
const links = vi.hoisted(() => ({ waiting: false }));
vi.mock("../../src/components/mercbot/serverAddress.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, serverAddress: (path) => (links.waiting ? "" : real.serverAddress(path)) };
});
// The Share's dialog renders in place, as it does once open in a browser (on the server Vuetify's overlays render nothing).
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");
const { default: MercbotPageShare } = await import("../../src/components/mercbot/MercbotPageShare.vue");

afterEach(() => { links.waiting = false; });

/** Each control offering Download, in order: its words or label, and the address it links to (null for none). */
const downloads = (html) => [...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/gu)]
  .map(([, , attributes, inside]) => [
    /aria-label="([^"]*)"/u.exec(attributes)?.[1] ?? inside.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim(),
    /\shref="([^"]*)"/u.exec(attributes)?.[1]?.replaceAll("&amp;", "&") ?? null
  ])
  .filter(([words]) => words.startsWith("Download"));

/** The viewer of report.pdf, unable to show it (the server's answer), while its link is asked for or once it has come. */
async function viewer(waiting) {
  links.waiting = waiting;
  const { html } = await rendered(MercbotFileViewer, { botId: "7", chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } }, (setup) => {
    Object.assign(setup, { loading: false, problem: "This file can't be shown." });
  });
  return downloads(html);
}

/** An old Markdown page's Share, while its link is asked for or once it has come. */
async function share(waiting) {
  links.waiting = waiting;
  const { html } = await rendered(MercbotPageShare, { modelValue: true, botId: "7", chatId: "5", path: "/files/chat/Pages/plan.md", title: "Plan" });
  return { downloads: downloads(html), copy: html.includes("Copy text") };
}

describe("Download while a phone app's link to the file is asked for", () => {
  it("isn't offered in the file viewer, then links to the file", async () => {
    expect(await viewer(true)).toEqual([]);
    const shown = await viewer(false);
    expect(shown.map(([words]) => words)).toEqual(["Download", "Download report.pdf"]);
    expect(shown.every(([, href]) => /\/files\/content\?path=%2Ffiles%2Fchat%2Freport\.pdf&download=1&chat=5&bot=7$/u.test(href))).toBe(true);
  });

  it("isn't offered in an old page's Share, whose Copy text stays, then links to the page's file", async () => {
    expect(await share(true)).toEqual({ downloads: [], copy: true });
    const shown = await share(false);
    expect(shown.downloads.map(([words]) => words)).toEqual(["Download"]);
    expect(shown.downloads[0][1]).toMatch(/\/files\/content\?path=%2Ffiles%2Fchat%2FPages%2Fplan\.md&download=1&chat=5&bot=7$/u);
  });
});
