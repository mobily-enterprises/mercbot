import { describe, expect, it } from "vitest";
import { usePaletteRunner } from "../../src/components/mercbot/usePaletteRunner.js";

// A search palette row run (usePaletteRunner.js): a page found opens in place of its own chat (D-74); a routine opens
// its chat's details, where it is; a theme or home row sets that theme or opens that home. The shell's actions are
// stand-ins recording each call.
function runner() {
  const calls = [];
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const palette = usePaletteRunner({
    selectChat: note("selectChat"),
    showPage: note("showPage"),
    showDetails: note("showDetails"),
    setTheme: note("setTheme"),
    openHome: note("openHome"),
    openSettings: note("openSettings"),
    actions: {}
  });
  return { palette, calls };
}

describe("a row run from the search palette", () => {
  it("opens a page found over its own chat", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "file", file: { kind: "page", path: "/files/chat/5/notes.md", botId: "7", chatId: 5 } });
    expect([calls, palette.foundFile.value]).toEqual([[["showPage", { path: "/files/chat/5/notes.md", botId: "7", chatId: 5 }]], null]);
  });

  it("opens a page found in no chat over the open one", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "file", file: { kind: "page", path: "/files/bot/Pages/plan.html", botId: "7" } });
    expect(calls).toEqual([["showPage", { path: "/files/bot/Pages/plan.html", botId: "7", chatId: null }]]);
  });

  it("opens a routine's chat, then its details", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "routine", routine: { id: "3", chatId: 5 } });
    expect(calls).toEqual([["selectChat", "5"], ["showDetails"]]);
  });

  it("opens the details of the chat shown for a routine in no chat", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "routine", routine: { id: "3", chatId: null } });
    expect(calls).toEqual([["showDetails"]]);
  });

  it("sets the theme a theme row names", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "command", id: "theme:dark" });
    expect(calls).toEqual([["setTheme", "dark"]]);
  });

  it("opens the home a home row names", async () => {
    const { palette, calls } = runner();
    await palette.runPaletteEntry({ kind: "home", id: "home:rossi-family" });
    expect(calls).toEqual([["openHome", "rossi-family"]]);
  });
});
