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

// An image attached shows a thumbnail of itself at once (the owner, 7 Dec: "WoDC7 Freo poster - for sharing.jpg" showed
// a file icon), made from the file on the person's own device before it's up: an object URL, let go when its card goes
// or the message box is emptied. URL's object addresses are stand-ins that note what's made and let go.
function objectUrls() {
  const made = [];
  const revoked = [];
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: (file) => {
      made.push(file.name);
      return `blob:mercbot/${made.length}`;
    },
    revokeObjectURL: (address) => revoked.push(address)
  }));
  return { made, revoked };
}

describe("an image attached in a chat", () => {
  it("shows a thumbnail made from the file itself the moment it's chosen, and a file that isn't an image has none", async () => {
    const urls = objectUrls();
    const { addFileList, attachments } = composer();
    const done = addFileList([new File(["x"], "WoDC7 Freo poster - for sharing.jpg", { type: "image/jpeg" }), new File(["y"], "notes.zip", { type: "application/zip" })]);
    expect(attachments.value.map(({ name, thumb }) => [name, thumb])).toEqual([["WoDC7 Freo poster - for sharing.jpg", "blob:mercbot/1"], ["notes.zip", undefined]]);
    await settle();
    sending.forEach((upload, index) => upload.finish(`/files/chat/Uploads/${index}`));
    await done;
    expect([urls.made, attachments.value[0].thumb]).toEqual([["WoDC7 Freo poster - for sharing.jpg"], "blob:mercbot/1"]);
  });

  it("lets its thumbnail go when its card is taken away, and when the message box is emptied", async () => {
    const urls = objectUrls();
    const { addFileList, attachments, remove } = composer();
    const done = addFileList([new File(["x"], "poster.jpg", { type: "image/jpeg" }), new File(["y"], "cat.png", { type: "image/png" })]);
    await settle();
    remove(attachments.value[0].id);
    await settle();
    const afterRemove = [...urls.revoked];
    sending[1].finish("/files/chat/Uploads/cat.png");
    await done;
    attachments.value = [];
    await settle();
    expect([afterRemove, urls.revoked]).toEqual([["blob:mercbot/1"], ["blob:mercbot/1", "blob:mercbot/2"]]);
  });
});
