import { beforeEach, describe, expect, it, vi } from "vitest";
import { fileUrl } from "../../src/components/mercbot/filesApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { elements, rendered, textOf, wordsIn } from "./ssrRendered.js";

// What the file viewer (MercbotFileViewer.vue, D-20) shows of each kind of file once its preview came: a spreadsheet as a
// table per sheet, its sheets as tabs, its columns lettered as a spreadsheet's (Z, then AA), an empty sheet said, and
// what the preview left out pointed to the download; Markdown formatted, its task items as read-only boxes, with Source
// to read it as written; plain text as written; documents as pictures of their pages; a sound as a player. The preview route is a stand-in
// `fetch` answering what each test gives it.
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: () => {} }));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

beforeEach(() => setCurrentHome("rossi"));

/** The viewer of `name` in chat 5's folder once its preview answered `preview`, after `drive`. */
async function viewer(name, preview, drive = () => {}) {
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => preview }));
  return (await rendered(MercbotFileViewer, { chatId: "5", file: { path: `/files/chat/${name}`, name } }, async (setup) => {
    await setup.load();
    await drive(setup);
  })).html;
}
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
/** What a `pre` shows: its text, without Vue's fragment marks. */
const preText = (html) => /<pre[^>]*>([\s\S]*?)<\/pre>/u.exec(html)?.[1].replaceAll(/<!--[\s\S]*?-->/gu, "");
/** A table's rows as shown: each row's header and cells. */
const tableRows = (html) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gu)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gu)].map(([, cell]) => textOf(cell)));

describe("a spreadsheet in the file viewer", () => {
  const COSTS = { name: "Costs", rows: [["Item", "Price"], ["Tiles", "120"]] };
  const NOTES = { name: "Notes", rows: [["Call Ben"]] };

  it("shows its first sheet as a table, its columns lettered and its rows numbered", async () => {
    expect(tableRows(await viewer("plan.xlsx", { kind: "sheet", sheets: [COSTS, NOTES] }))).toEqual([["", "A", "B"], ["1", "Item", "Price"], ["2", "Tiles", "120"]]);
  });

  it("letters its 27th column AA, after Z", async () => {
    const wide = { name: "Wide", rows: [Array.from({ length: 27 }, (_, at) => `c${at + 1}`)] };
    expect(wordsIn(await viewer("wide.csv", { kind: "sheet", sheets: [wide] }), /class="mb-viewer__letter"/u)).toEqual([...LETTERS, "AA"]);
  });

  it("offers its sheets as tabs, the one shown selected", async () => {
    const html = await viewer("plan.xlsx", { kind: "sheet", sheets: [COSTS, NOTES] }, (setup) => { setup.sheetIndex = 1; });
    const tabs = elements(html, /role="tab"/u).map((tab) => tab["aria-selected"]);
    expect([wordsIn(html, /role="tablist" aria-label="Sheets"/u), tabs, tableRows(html)]).toEqual([["Costs Notes"], ["false", "true"], [["", "A"], ["1", "Call Ben"]]]);
  });

  it("has no tabs with one sheet", async () => {
    expect((await viewer("plan.csv", { kind: "sheet", sheets: [COSTS] })).includes("role=\"tablist\"")).toBe(false);
  });

  it("says an empty sheet is empty", async () => {
    expect(wordsIn(await viewer("plan.xlsx", { kind: "sheet", sheets: [{ name: "Blank", rows: [] }] }), /class="mb-viewer__empty"/u)).toEqual(["This sheet is empty."]);
  });

  it("points to the download for the rows of a sheet the preview left out", async () => {
    expect(wordsIn(await viewer("plan.xlsx", { kind: "sheet", sheets: [{ ...COSTS, more: true }] }), /class="mb-viewer__more"/u)).toEqual(["Download the file to see the rest."]);
  });

  it("points to the download for the sheets the preview left out", async () => {
    expect(wordsIn(await viewer("plan.xlsx", { kind: "sheet", sheets: [COSTS], more: true }), /class="mb-viewer__more"/u)).toEqual(["Download the file to see the rest."]);
  });

  it("points nowhere when the preview has it all", async () => {
    expect(wordsIn(await viewer("plan.xlsx", { kind: "sheet", sheets: [COSTS] }), /class="mb-viewer__more"/u)).toEqual([]);
  });
});

describe("a Markdown file in the file viewer", () => {
  const PLAN = { kind: "text", text: "# Plan\n\n- [x] Tiles\n- [ ] Grout\n" };

  it("shows formatted, Formatted pressed", async () => {
    const html = await viewer("plan.md", PLAN);
    const show = elements(html, /<button type="button" aria-pressed=/u).map((button) => button["aria-pressed"]);
    expect([wordsIn(html, /role="group" aria-label="Show"/u), show, wordsIn(html, /class="mb-rich"/u)]).toEqual([["Formatted Source"], ["true", "false"], ["Plan Tiles Grout"]]);
  });

  it("shows its task items as read-only boxes named Done and Not done", async () => {
    const boxes = elements(await viewer("plan.md", PLAN), /type="checkbox"/u).map((box) => [box["aria-label"], "disabled" in box, "checked" in box]);
    expect(boxes).toEqual([["Done", true, true], ["Not done", true, false]]);
  });

  it("shows as written with Source, Source pressed", async () => {
    const html = await viewer("plan.md", PLAN, (setup) => { setup.source = true; });
    const show = elements(html, /<button type="button" aria-pressed=/u).map((button) => button["aria-pressed"]);
    expect([show, html.includes("class=\"mb-rich\""), preText(html)]).toEqual([["false", "true"], false, PLAN.text]);
  });
});

describe("other files in the file viewer", () => {
  it("shows plain text as written, with no Formatted or Source", async () => {
    const html = await viewer("notes.txt", { kind: "text", text: "Call Ben\n  at six" });
    expect([preText(html), html.includes("aria-label=\"Show\"")]).toEqual(["Call Ben\n  at six", false]);
  });

  it("shows a document as pictures of its pages, each named by its number", async () => {
    const html = await viewer("report.pdf", { kind: "pages", pages: ["/p/1.png", "/p/2.png"], more: true });
    expect([elements(html, /class="mb-viewer__page"/u).map((page) => [page.src, page.alt]), wordsIn(html, /class="mb-viewer__more"/u)]).toEqual([
      [["/p/1.png", "Page 1"], ["/p/2.png", "Page 2"]], ["Download the file to see the rest."]
    ]);
  });
});

describe("a sound in the file viewer", () => {
  it("plays in a player named for the file, never shown as a picture", async () => {
    const html = await viewer("memo.wav", { kind: "sound" });
    const players = elements(html, /<audio/u);
    expect([players.map((player) => [player.src?.replaceAll("&amp;", "&"), player["aria-label"], "controls" in player]), html.includes("<img")])
      .toEqual([[[fileUrl(undefined, "/files/chat/memo.wav", { download: false, chat: "5" }), "memo.wav", true]], false]);
  });
});
