import { describe, expect, it } from "vitest";
import { createDefaultErrorPolicy } from "@jskit-ai/shell-web/client/error";
import { createDefaultMaterialErrorPresenters } from "../../node_modules/@jskit-ai/shell-web/src/client/error/presenters.js";
import { createErrorRuntime } from "../../node_modules/@jskit-ai/shell-web/src/client/error/runtime.js";
import { createErrorPresentationStore } from "../../node_modules/@jskit-ai/shell-web/src/client/error/store.js";
import { createNotices } from "../../src/components/mercbot/shellChat.js";

// The shell's notices (shellChat.js createNotices, MercbotShell's notify) through JSKIT's own error runtime, as the app
// makes it (shell-web's client provider): the snackbar shows its first waiting entry, so a newer notice replaces the
// shell's one before, and Tone changed twice quickly ends on the right words.
function shell() {
  const store = createErrorPresentationStore();
  const runtime = createErrorRuntime({
    presenters: createDefaultMaterialErrorPresenters({ store }),
    policy: createDefaultErrorPolicy(),
    moduleDefaultPresenterId: "material.snackbar",
    logger: { error() {}, warn() {}, info() {}, debug() {} }
  });
  const snackbar = () => store.getState().channels.snackbar.map((entry) => [entry.message, entry.action?.label || ""]);
  return { runtime, notify: createNotices(runtime), snackbar };
}

describe("the shell's notices", () => {
  it("leave only the newest in the snackbar when two come in a row", () => {
    const { notify, snackbar } = shell();
    notify("Tone set to Friendly.");
    notify("Tone set to Formal.");
    expect(snackbar()).toEqual([["Tone set to Formal.", ""]]);
  });

  it("replace one with Undo the same way", () => {
    const { notify, snackbar } = shell();
    notify("Chat archived.", { label: "Undo", handler: () => {} });
    notify("Chat moved to Work.");
    expect(snackbar()).toEqual([["Chat moved to Work.", ""]]);
  });

  it("leave a failure showing as it is", () => {
    const { runtime, notify, snackbar } = shell();
    runtime.report({ source: "mercbot.chat", message: "That didn't work. Try again.", intent: "action-feedback", severity: "error" });
    notify("Tone set to Formal.");
    expect(snackbar()).toEqual([["That didn't work. Try again.", ""], ["Tone set to Formal.", ""]]);
  });
});
