import { describe, expect, it } from "vitest";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";

// A card moved on a board, calendar or timeline (appRuntime's move): the screen's move route answers, and the screen
// reads every list again whichever way it answered, so a card the server refused goes back where its record is. The
// app routes are stand-ins that answer as the server does: the board's records are where the server keeps them.
const tasks = { id: "t_tasks", key: "tasks", fields: [{ key: "title", type: "text" }, { key: "stage", type: "choice", options: { choices: ["To do", "Done"] } }] };
const screen = {
  state: { owner: { type: "string", default: "Ana" } },
  data: { board: { from: "tasks" }, recent: { from: "tasks" } },
  content: []
};

/** A live screen of two lists whose move route answers `moved` (a function: its answer, or it throws). */
function board(moved) {
  const server = { stage: "To do", reads: [], moves: [], effects: [], errors: [] };
  const runtime = createScreenRuntime({
    slug: "tasks", version: "live", tables: [tasks], screen, screenKey: "main", params: { team: "red" },
    onEffects: (result) => server.effects.push(result),
    onError: (error) => server.errors.push(error.message),
    api: {
      query: async (_slug, { query }) => {
        server.reads.push(query);
        return { records: [{ id: "7", title: "Post the letters", stage: server.stage }] };
      },
      move: async (slug, body) => {
        server.moves.push([slug, body]);
        return moved(server);
      }
    }
  });
  return { runtime, server };
}

describe("a card moved on a board", () => {
  it("sends the screen, the part, the card's record, where it went, and the screen's values and params", async () => {
    const { runtime, server } = board((at) => {
      at.stage = "Done";
      return { effects: [] };
    });
    await runtime.loadAll();
    await runtime.move("content/0", { id: "7" }, "Done");
    expect(server.moves).toEqual([["tasks", { version: "live", screen: "main", path: "content/0", row: { id: "7" }, to: "Done", state: { owner: "Ana" }, params: { team: "red" } }]]);
  });

  it("answers true when the server moved it, and carries out what its move said", async () => {
    const { runtime, server } = board((at) => {
      at.stage = "Done";
      return { effects: [{ notify: "Moved to Done." }] };
    });
    await runtime.loadAll();
    expect(await runtime.move("content/0", { id: "7" }, "Done")).toBe(true);
    expect([server.effects, server.errors]).toEqual([[{ effects: [{ notify: "Moved to Done." }] }], []]);
  });

  it("answers false when the server refused it, and says the refusal", async () => {
    const { runtime, server } = board(() => {
      throw Object.assign(new Error("Only the task's owner can move it."), { status: 403 });
    });
    await runtime.loadAll();
    expect(await runtime.move("content/0", { id: "7" }, "Done")).toBe(false);
    expect([server.effects, server.errors]).toEqual([[], ["Only the task's owner can move it."]]);
  });

  it("reads every list again once the server moved it, showing the card where it went", async () => {
    const { runtime, server } = board((at) => {
      at.stage = "Done";
      return { effects: [] };
    });
    await runtime.loadAll();
    server.reads.length = 0;
    await runtime.move("content/0", { id: "7" }, "Done");
    expect([server.reads, runtime.data.board.map((card) => card.stage), runtime.busy.value]).toEqual([["board", "recent"], ["Done"], false]);
  });

  it("reads every list again when the server refused it, so the card goes back where its record is", async () => {
    const { runtime, server } = board(() => {
      throw Object.assign(new Error("Only the task's owner can move it."), { status: 403 });
    });
    await runtime.loadAll();
    server.reads.length = 0;
    runtime.data.board[0].stage = "Done";
    await runtime.move("content/0", { id: "7" }, "Done");
    expect([server.reads, runtime.data.board.map((card) => card.stage), runtime.busy.value]).toEqual([["board", "recent"], ["To do"], false]);
  });
});
