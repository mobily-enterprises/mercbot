import { describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";

// Copying or moving a private chat's file where more people can open it asks first (useFileTransfer): the question
// names who will see it, and its button says what it does, Copy or Move, never Continue. The transfer route is a
// stand-in that refuses the first, unconfirmed transfer as the server does.
const sent = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  filesApi: {
    transfer: async (request) => {
      sent.push(request);
      if (!request.confirmed) throw Object.assign(new Error("wider"), { status: 409, code: "files_wider_needs_confirm" });
      return { path: "/files/home/menu.md" };
    }
  }
}));
const { useFileTransfer } = await import("../../src/components/files/useFileTransfer.js");

const FROM = { key: "chat:4", place: { kind: "chat", chatId: "4" } };
const HOME = { key: "home", title: "Home files", place: { kind: "home" } };

describe("the question before more people see a file", () => {
  for (const [mode, label] of [["copy", "Copy"], ["move", "Move"]]) {
    it(`names who will see it, and its button says ${label}`, async () => {
      const files = useFileTransfer({ report: () => {} });
      const done = files.transfer({ mode, from: FROM, path: "/files/chat/menu.md", to: HOME, folder: "/files/home" });
      await nextTurn();
      expect(files.asking.value).toBe(true);
      expect([files.question.value, files.confirmLabel.value]).toEqual(["Everyone who can open Home files will see this file.", label]);
      files.confirm();
      expect(await done).toBe("/files/home/menu.md");
    });
  }
});
