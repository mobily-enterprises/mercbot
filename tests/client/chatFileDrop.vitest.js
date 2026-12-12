import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { keepPageOnFileDrops, useFileDrop } from "../../src/components/mercbot/fileDrop.js";
import { useComposerFiles } from "../../src/components/mercbot/useComposerFiles.js";

// Files dragged over a chat (D-114, 2026-12-07): the chat shows its drop zone while files, never text or a link, are
// dragged over it, across its children without flickering, until the drag leaves, ends, is dropped elsewhere or Esc is
// pressed; a drop hands every file to the composer's one attach function (useComposerFiles addFileList), the "+"
// button's; a chat that can't take files refuses them; and a file dropped outside every drop zone never opens in the
// page. Elements are stand-ins that know what they contain, the page's window an EventTarget, and the upload routes
// stand-ins.

/** An element of the chat: what it contains is itself and its children. */
function element(name, children = []) {
  const node = { name, children, contains: (other) => other === node || children.some((child) => child.contains(other)) };
  return node;
}
const grandchild = element("bubble");
const child = element("timeline", [grandchild]);
const zone = element("chat", [child]);
const outside = element("sidebar");

/** A drag event as the browser makes it: its data's types and files, and the element it moves to on a leave. */
function dragEvent(type, { types = ["Files"], files = [], relatedTarget = null } = {}) {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types, files, dropEffect: "copy" } });
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  return event;
}
const TEXT = ["text/plain", "text/uri-list", "text/html"];

/** The chat's drop zone, `takes` answering whether it takes files (null: no chat open), in a page whose window is `page`. */
function dropZone(takes = () => true) {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  const dropped = [];
  const drop = useFileDrop({ zone: () => zone, takes, drop: (files) => dropped.push(files.map((file) => file.name)) });
  return { ...drop, page, dropped };
}

describe("files dragged over a chat", () => {
  it("show the chat's drop zone", () => {
    const drop = dropZone();
    const enter = dragEvent("dragenter");
    drop.enter(enter);
    expect([drop.over.value, drop.refused.value, enter.defaultPrevented]).toEqual([true, false, true]);
  });

  it("don't show it for dragged text or a link, which the browser handles", () => {
    const drop = dropZone();
    const enter = dragEvent("dragenter", { types: TEXT });
    const over = dragEvent("dragover", { types: TEXT });
    drop.enter(enter);
    drop.dragOver(over);
    expect([drop.over.value, enter.defaultPrevented, over.defaultPrevented]).toEqual([false, false, false]);
  });

  it("keep it shown as the drag crosses the chat's children", () => {
    const drop = dropZone();
    drop.enter(dragEvent("dragenter"));
    drop.enter(dragEvent("dragenter"));
    drop.leave(dragEvent("dragleave", { relatedTarget: child }));
    drop.enter(dragEvent("dragenter"));
    drop.leave(dragEvent("dragleave", { relatedTarget: grandchild }));
    drop.dragOver(dragEvent("dragover"));
    expect(drop.over.value).toBe(true);
  });

  it("hide it when the drag leaves the chat", () => {
    const drop = dropZone();
    drop.enter(dragEvent("dragenter"));
    drop.enter(dragEvent("dragenter"));
    drop.leave(dragEvent("dragleave", { relatedTarget: child }));
    drop.leave(dragEvent("dragleave", { relatedTarget: outside }));
    expect(drop.over.value).toBe(false);
  });

  it("hide it when the drag leaves the window from a child, whose leave names no element", () => {
    const drop = dropZone();
    drop.enter(dragEvent("dragenter"));
    drop.enter(dragEvent("dragenter"));
    drop.leave(dragEvent("dragleave"));
    expect(drop.over.value).toBe(false);
  });

  it("hide it when the drag ends, is dropped elsewhere in the page, or Esc is pressed", () => {
    const drop = dropZone();
    const seen = [];
    for (const end of [new Event("dragend"), dragEvent("drop"), Object.assign(new Event("keydown"), { key: "Escape" })]) {
      drop.enter(dragEvent("dragenter"));
      drop.page.dispatchEvent(end);
      seen.push(drop.over.value);
    }
    expect(seen).toEqual([false, false, false]);
  });

  it("hand every dropped file to the attach function at once, and the zone goes", () => {
    const drop = dropZone();
    const files = [new File(["a"], "plan.pdf"), new File(["b"], "list.txt"), new File(["c"], "cat.png")];
    drop.enter(dragEvent("dragenter"));
    const dropping = dragEvent("drop", { files });
    drop.drop(dropping);
    expect([drop.dropped, dropping.defaultPrevented, drop.over.value]).toEqual([[["plan.pdf", "list.txt", "cat.png"]], true, false]);
  });
});

describe("a chat that can't take files", () => {
  it("shows the zone as refusing them, says the drop does nothing, and hands nothing on", () => {
    const drop = dropZone(() => false);
    drop.enter(dragEvent("dragenter"));
    const over = dragEvent("dragover");
    drop.dragOver(over);
    const dropping = dragEvent("drop", { files: [new File(["a"], "plan.pdf")] });
    const shown = [drop.over.value, drop.refused.value, over.dataTransfer.dropEffect];
    drop.drop(dropping);
    expect([shown, drop.dropped, dropping.defaultPrevented]).toEqual([[true, true, "none"], [], true]);
  });

  it("isn't a drop zone at all with no chat open", () => {
    const drop = dropZone(() => null);
    const enter = dragEvent("dragenter");
    drop.enter(enter);
    expect([drop.over.value, enter.defaultPrevented]).toEqual([false, false]);
  });
});

// The upload routes: each file's upload answered by its name, the refused one with the server's own sentence, through
// XMLHttpRequest as a chat's attachments go up.
const TOO_BIG = "That file is too big to upload; the limit is 150 MB.";
function answeringByName() {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ csrfToken: "t" }), { status: 200 }));
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {};
    open() {}
    setRequestHeader() {}
    send(form) {
      const name = form.get("file").name;
      const refused = name === "huge.mov";
      Object.assign(this, { status: refused ? 413 : 200, responseText: JSON.stringify(refused ? { error: TOO_BIG, code: "file_too_big" } : { path: `/files/chat/Uploads/${name}` }) });
      this.onload();
    }
  });
}

describe("files dropped on a chat", () => {
  it("are attached as the + button attaches them, a refused one left out in the server's words and the others kept", async () => {
    setCurrentHome("home");
    answeringByName();
    const attachments = ref([]);
    const failures = [];
    const { addFileList } = useComposerFiles({ attachments, chat: () => ({ id: "9", bots: [] }), focusComposer: () => {}, onFailure: (error) => failures.push(error.message) });
    let going = null;
    vi.stubGlobal("window", new EventTarget());
    const drop = useFileDrop({ zone: () => zone, takes: () => true, drop: (files) => { going = addFileList(files); } });
    drop.enter(dragEvent("dragenter"));
    drop.drop(dragEvent("drop", { files: [new File(["a"], "plan.pdf"), new File(["b"], "huge.mov"), new File(["c"], "cat.png")] }));
    await going;
    expect([attachments.value.map((file) => file.path), failures]).toEqual([["/files/chat/Uploads/plan.pdf", "/files/chat/Uploads/cat.png"], [TOO_BIG]]);
  });
});

describe("a file dropped outside every drop zone", () => {
  it("doesn't open in the page, and the browser shows it can't be dropped there", () => {
    const page = new EventTarget();
    keepPageOnFileDrops(page);
    const over = dragEvent("dragover");
    const dropping = dragEvent("drop");
    page.dispatchEvent(over);
    page.dispatchEvent(dropping);
    expect([over.defaultPrevented, over.dataTransfer.dropEffect, dropping.defaultPrevented]).toEqual([true, "none", true]);
  });

  it("leaves a drop zone that handled the drag as it chose", () => {
    const page = new EventTarget();
    // The zone's own handler, nearer the element, runs first and takes the drag.
    page.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    });
    keepPageOnFileDrops(page);
    const over = dragEvent("dragover");
    page.dispatchEvent(over);
    expect(over.dataTransfer.dropEffect).toBe("move");
  });

  it("leaves dragged text and links to the browser", () => {
    const page = new EventTarget();
    keepPageOnFileDrops(page);
    const over = dragEvent("dragover", { types: TEXT });
    const dropping = dragEvent("drop", { types: TEXT });
    page.dispatchEvent(over);
    page.dispatchEvent(dropping);
    expect([over.defaultPrevented, dropping.defaultPrevented]).toEqual([false, false]);
  });
});
