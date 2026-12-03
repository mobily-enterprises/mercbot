import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { usePaletteRunner } from "../../src/components/mercbot/usePaletteRunner.js";

// A search palette row run (usePaletteRunner.js): a found message opens its chat and brings the pages down to it, then
// shows it. The chat's store and panel are stand-ins recording each call.
function runner(refusal = null) {
  const calls = [];
  const options = {
    selectChat: (chatId) => calls.push(["selectChat", chatId]),
    store: {
      loadThrough: async (chatId, messageId) => {
        calls.push(["loadThrough", chatId, messageId]);
        if (refusal) throw refusal;
      }
    },
    chatPanel: ref({ showMessage: (id) => calls.push(["showMessage", id]) }),
    reportFailure: vi.fn()
  };
  return { ...usePaletteRunner(options), calls, reportFailure: options.reportFailure };
}

const found = { kind: "message", message: { chatId: 9, id: "41" } };

describe("a message found in the search palette", () => {
  it("opens its chat with the pages down to it, and shows it", async () => {
    const palette = runner();
    await palette.runPaletteEntry(found);
    expect(palette.calls).toEqual([["selectChat", "9"], ["loadThrough", "9", "41"], ["showMessage", "41"]]);
    expect(palette.reportFailure).not.toHaveBeenCalled();
  });

  it("says the older messages didn't load when the pages down to it don't come, showing nothing", async () => {
    const refusal = new Error("Gateway timeout");
    const palette = runner(refusal);
    await palette.runPaletteEntry(found);
    expect(palette.calls).toEqual([["selectChat", "9"], ["loadThrough", "9", "41"]]);
    expect(palette.reportFailure.mock.calls).toEqual([["Older messages didn't load.", refusal]]);
  });
});

// The palette's way on when nothing matched: the help centre, searched for what was typed.
describe("the help centre from the search palette", () => {
  it("opens searched for what was typed when nothing matched, and at its start otherwise", async () => {
    const opened = [];
    const palette = usePaletteRunner({ openHelp: (search) => opened.push(search) });
    await palette.runPaletteEntry({ kind: "command", id: "help", search: "how do I add a bot" });
    await palette.runPaletteEntry({ kind: "command", id: "help" });
    expect(opened).toEqual(["how do I add a bot", undefined]);
  });
});
