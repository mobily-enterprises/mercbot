import { h, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The file viewer given another file while it's open (its parent passes a new `file` without opening it again) shows
// that file: it reads its preview, Edit on computer and Markdown's Source follow it, and the first file's preview,
// answering late, never shows. The preview route is a stand-in answering when the test says.
const reads = [];
// The viewer's focus (useViewerFocus.js, its own test) needs the page's elements, which the tests don't render.
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: () => {} }));
beforeEach(() => {
  reads.length = 0;
  setCurrentHome("rossi");
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("fetch", (url) => new Promise((resolve) => reads.push({
    url: decodeURIComponent(url),
    answer: (body) => resolve({ ok: true, json: async () => body })
  })));
});
afterEach(() => vi.unstubAllGlobals());

const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("the file viewer given another file", () => {
  it("reads and shows the new file's preview, and the old one's late answer never shows", async () => {
    const props = reactive({ chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } });
    let viewer = null;
    const mounted = bareMount({ render: () => h(MercbotFileViewer, { ...props, ref: (found) => { if (found) viewer = found.$.setupState; } }) });
    props.file = { path: "/files/bot/notes.md", name: "notes.md" };
    await settle();
    expect(reads.map((read) => read.url.replace(/^.*\/preview\?/u, ""))).toEqual(["path=/files/chat/report.pdf&chat=5", "path=/files/bot/notes.md&chat=5"]);
    expect([viewer.loading, viewer.editable, viewer.markdown]).toEqual([true, false, true]);
    reads[1].answer({ kind: "text", text: "# Notes", more: false });
    await settle();
    reads[0].answer({ kind: "pages", pages: ["/p1.png"], more: false });
    await settle();
    expect([viewer.loading, viewer.preview]).toEqual([false, { kind: "text", text: "# Notes", more: false }]);
    mounted.unmount();
  });
});
