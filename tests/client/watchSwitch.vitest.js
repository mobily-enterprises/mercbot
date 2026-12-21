import { afterEach, describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// A bot's watches on its card (Recurring tasks), each as the shared row (MercbotRecurringTaskRow.vue) given the watch
// as the card reads it (recurringTaskActions.js watchTask): anyone who can open a watch's chat pauses it, and only
// whoever set it up resumes it, as it runs as them (canResume; the server answers 403 apps_watch_resume_forbidden to
// anyone else). Why Mercbot paused one by itself shows on its row (D-134). The apps routes are stand-ins.
const watch = (id, name, extra) => ({ id, name, on: "create", table: "Orders", condition: null, enabled: true, chatId: "55", canResume: false, ...extra });
const answers = vi.hoisted(() => ({ setWatch: null, removeWatch: null }));
const refusal = vi.hoisted(() => Object.assign(new Error("Only whoever set this watch up can resume it."), { status: 403 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    setWatch: async (id, enabled) => {
      if (answers.setWatch) return answers.setWatch(id, enabled);
      throw refusal;
    },
    removeWatch: async (id) => {
      if (answers.removeWatch) return answers.removeWatch(id);
      throw refusal;
    }
  }
}));
const { watchTask } = await import("../../src/components/mercbot/recurringTaskActions.js");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");
const CHEF = { id: "7", name: "Chef" };

/** A watch's row, noting what it tells the card. */
async function row(entry) {
  const told = { changed: [], deleted: [], failures: [] };
  const page = await renderedWithPresses(MercbotRecurringTaskRow, {
    task: watchTask(entry, CHEF, "Kitchen"),
    onChanged: (task) => told.changed.push(task),
    onDeleted: (id) => told.deleted.push(id),
    onFailure: (error) => told.failures.push(error)
  });
  return { ...page, told };
}

// What a test set goes once it ends, however it ended.
afterEach(() => {
  Object.assign(answers, { setWatch: null, removeWatch: null });
});

describe("a bot's watches", () => {
  it("can be paused by anyone, and resumed only by whoever set it up", async () => {
    const switches = [];
    for (const entry of [watch("1", "New orders"), watch("2", "Big orders", { enabled: false }), watch("3", "Late orders", { enabled: false, canResume: true })]) {
      // The shared switch (docs/ui-style.md, section 6): a button with role="switch", held with aria-disabled.
      const [input] = /<button[^>]*role="switch"[^>]*>/u.exec((await row(entry)).html);
      switches.push(`${/aria-label="([^"]*)"/u.exec(input)?.[1]}${/aria-disabled="true"/u.test(input) ? ", held" : ""}`);
    }
    expect(switches).toEqual(["Pause “New orders”", "Resume “Big orders”, held", "Resume “Late orders”"]);
  });

  it("says why Mercbot paused one by itself, under its name", async () => {
    const why = async (entry) => wordsIn((await row(entry)).html, /class="mb-tasks__why"/u);
    expect([
      await why(watch("1", "New orders")),
      await why(watch("4", "Old orders", { enabled: false, canResume: true, pauseReason: "bot_archived", pausedWhy: "Mercbot paused it: its bot was archived." }))
    ]).toEqual([[], ["Mercbot paused it: its bot was archived."]]);
  });

  it("says it was paused for firing more than 30 times in an hour", async () => {
    const { html } = await row(watch("5", "Busy orders", { enabled: false, canResume: true, pausedByLimit: true }));
    expect(wordsIn(html, /class="mb-tasks__why"/u)).toEqual(["Paused after firing more than 30 times in an hour"]);
  });

  it("no longer says why Mercbot paused one once it's switched, by its maker", async () => {
    answers.setWatch = async (id, enabled) => ({ id, enabled });
    const { setup, told } = await row(watch("4", "Old orders", { enabled: false, canResume: true, pauseReason: "bot_archived", pausedWhy: "Mercbot paused it: its bot was archived." }));
    await setup.toggle();
    await setup.toggle(told.changed[0]);
    expect(told.changed.map((task) => [task.state, task.why])).toEqual([["running", null], ["paused", null]]);
  });

  it("passes a refused pause or delete on to the card, keeping the watch as it was", async () => {
    const { setup, told } = await row(watch("1", "New orders"));
    await setup.toggle();
    await setup.remove();
    expect(told).toEqual({ changed: [], deleted: [], failures: [refusal, refusal] });
  });

  it("asks the one Delete question before deleting a watch, and deletes it only once confirmed", async () => {
    const removed = [];
    answers.removeWatch = async (id) => removed.push(id);
    const { setup, drawn, told } = await row(watch("1", "New orders"));
    setup.items().find((item) => item.title === "Delete").run();
    const question = drawn.find((each) => each.name === "MercbotConfirmDialog").props;
    const asked = [setup.deleting, question.title, question.text, question.confirmLabel, [...removed]];
    await setup.remove();
    expect([...asked, removed, told.deleted]).toEqual([true, "Delete “New orders”?", "It stops for good. This can't be undone.", "Delete", [], ["1"], ["1"]]);
  });
});
