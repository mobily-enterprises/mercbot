import { nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useComposerFiles } from "../../src/components/mercbot/useComposerFiles.js";

// A file attached in a chat shows the moment it's chosen, with how much has gone up (the person, 1 Dec: a 74 MB file
// showed nothing until it was up, so they chose it again and it went up twice). The same file chosen again goes up
// once, and taking its card away stops its upload. XMLHttpRequest is a stand-in the test moves along by hand.
const sending = [];
function stubBrowser() {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ csrfToken: "t" }), { status: 200 }));
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {};
    open(method, url) {
      this.url = url;
    }
    setRequestHeader() {}
    send() {
      sending.push(this);
    }
    abort() {
      this.aborted = true;
      this.onabort();
    }
    progress(loaded) {
      this.upload.onprogress({ lengthComputable: true, loaded, total: 100 });
    }
    finish(path) {
      Object.assign(this, { status: 200, responseText: JSON.stringify({ path }) });
      this.onload();
    }
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  sending.length = 0;
});

function composer() {
  setCurrentHome("home");
  stubBrowser();
  const attachments = ref([]);
  const failures = [];
  const files = useComposerFiles({ attachments, chat: () => ({ id: "9", bots: [{ botId: "4" }] }), focusComposer: () => {}, onFailure: (error) => failures.push(error) });
  const cards = () => attachments.value.map(({ name, uploading, progress, path }) => ({ name, uploading, progress, path }));
  return { ...files, attachments, failures, cards };
}
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("a file attached in a chat", () => {
  it("shows at once, says how much has gone up, and has its path once it's up", async () => {
    const { addFileList, cards } = composer();
    const done = addFileList([new File(["x".repeat(100)], "pack.tgz")]);
    expect(cards()).toEqual([{ name: "pack.tgz", uploading: true, progress: 0, path: undefined }]);
    await settle();
    sending[0].progress(37);
    expect(cards()[0].progress).toBe(37);
    sending[0].finish("/files/chat/Uploads/pack.tgz");
    await done;
    expect(cards()).toEqual([{ name: "pack.tgz", uploading: false, progress: 100, path: "/files/chat/Uploads/pack.tgz" }]);
  });

  it("goes up once when it's chosen again while attached", async () => {
    const { addFileList, cards } = composer();
    const file = new File(["x".repeat(100)], "pack.tgz");
    const first = addFileList([file]);
    const again = addFileList([file]);
    await settle();
    expect(sending).toHaveLength(1);
    sending[0].finish("/files/chat/Uploads/pack.tgz");
    await Promise.all([first, again]);
    expect(cards().map((card) => card.name)).toEqual(["pack.tgz"]);
  });

  it("stops going up when its card is taken away, and says nothing went wrong", async () => {
    const { addFileList, remove, attachments, failures } = composer();
    const done = addFileList([new File(["x"], "pack.tgz")]);
    await settle();
    remove(attachments.value[0].id);
    await done;
    expect([sending[0].aborted, attachments.value, failures]).toEqual([true, [], []]);
  });
});
