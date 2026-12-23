import { describe, expect, it, vi } from "vitest";
import { EVERYONE_SECTIONS } from "../../src/components/mercbot/settingsSections.js";
import { paletteCommands } from "../../src/components/mercbot/paletteEntries.js";
import { costWords, groupsOf, kept, summaryParts, whenWords } from "../../src/components/mercbot/recurringTasksView.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { buttonNamed, elements, rendered, shownChecks, textOf, wordsIn } from "./ssrRendered.js";

// Settings → Recurring tasks (D-132): every routine, watch and app job the person can see, grouped by bot (apps' jobs
// last), each with its schedule in words, its last and next run, its state and its cost; filters by kind and state, and
// sorted by cost; a top line of counts and the last 30 days' cost; and a line when there's none. The route is a
// stand-in, read before the section renders, as a browser shows it a moment after it opens.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotSettingsRecurringTasks" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
// `held`: the list's next reads don't answer (yet).
const listed = vi.hoisted(() => ({ value: null, error: null, held: false }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { recurringTasks: async () => {
    if (listed.held) return new Promise(() => {});
    if (listed.error) throw listed.error;
    return listed.value;
  } }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { removeRoutine: async (id) => ({ deleted: id }) } }));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");

/** The section's HTML, its route read before it renders. */
const section = async (props = {}) => (await rendered(MercbotSettingsRecurringTasks, props)).html;
/** Each task's row as drawn, its words by its key ("routine:1"), in order. */
const rowsOf = (html) => [...html.matchAll(/<li[^>]*data-task="([^"]*)"[^>]*>([\s\S]*?)<\/li>/gu)].map(([, key, inside]) => [key, textOf(inside)]);
/** The words of the element marked `data-testid="<id>"` (one without another of its tag inside), or null when none is. */
function partOf(html, id) {
  const part = new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "u").exec(html);
  return part ? textOf(part[2]) : null;
}

const scout = { id: "1", name: "Scout", color: "#1E86FC", shape: "cloud", archived: false };
const ada = { id: "2", name: "Ada", color: "#1E86FC", shape: "cloud", archived: false };
const task = (fields) => ({
  kind: "routine", id: "1", name: "Weather", bot: scout, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
  nextRunAt: null, lastRunAt: null, state: "running", why: null, madeByYou: true, cost: { nano: 80e6, runs: 30 },
  can: { pause: true, resume: false, edit: true, delete: true }, ...fields
});
const TASKS = [
  task({}),
  task({ id: "2", name: "Digest", bot: ada, cost: { nano: 200e6, runs: 4 } }),
  task({ kind: "watch", id: "3", name: "New deals", schedule: "When Deals records are added", state: "failing", why: "Paused after firing more than 30 times in an hour", cost: null, can: { pause: false, resume: false, edit: false, delete: true } }),
  task({ kind: "job", id: "s1", name: "Close stale deals", bot: null, where: { appSlug: "crm", appName: "CRM" }, schedule: "Every day at 02:00 (UTC)", cost: null, state: "paused", can: { pause: false, resume: true, edit: false, delete: false } })
];

describe("the recurring tasks' words", () => {
  it("say when in a person's words, from now", () => {
    const now = new Date("2026-11-24T10:00:00");
    expect(whenWords("2026-11-24T10:20:00", now)).toBe("in 20 min");
    expect(whenWords("2026-11-24T07:00:00", now)).toBe("3 h ago");
    expect(whenWords(new Date("2026-11-25T07:00:00").toISOString(), now)).toBe("tomorrow 07:00 AM");
    expect(whenWords(new Date("2026-11-23T07:00:00").toISOString(), now)).toBe("yesterday 07:00 AM");
    expect(whenWords(null, now)).toBe("");
  });

  it("say a task's cost and runs", () => {
    expect(costWords(TASKS[0])).toBe("$0.08 · 30 runs");
  });

  it("say nothing of a cost the person can't see", () => {
    expect(costWords(TASKS[2])).toBe("");
  });

  it("say No cost yet for a task that has cost nothing", () => {
    expect(costWords(task({ cost: { nano: 0, runs: 0 } }))).toBe("No cost yet");
  });

  it("say an app's job runs without AI", () => {
    expect(costWords(TASKS[3])).toBe("Runs without AI");
  });

  it("count the running, paused and failing tasks, and add up what the person sees", () => {
    const { parts, spent } = summaryParts({ tasks: TASKS, others: { count: 1, costNano: 20e6 }, notListedNano: 0 });
    expect(parts).toEqual(["2 running", "1 paused", "1 needs attention"]);
    expect(spent).toBe("$0.30");
  });

  it("say a task's calls of unknown cost apart, never as $0 (D-272)", () => {
    expect([
      costWords(task({ cost: { nano: 0, runs: 0, unknownCalls: 2 } })),
      costWords(task({ cost: { nano: 80e6, runs: 3, unknownCalls: 1 } }))
    ]).toEqual(["Unknown", "$0.08 + unknown · 3 runs"]);
  });

  it("add calls of unknown cost to the total apart, never as $0, whether listed or not (D-272)", () => {
    expect([
      summaryParts({ tasks: TASKS, others: null, notListedNano: 0, notListedUnknownCalls: 4 }).spent,
      summaryParts({ tasks: TASKS, others: { count: 1, costNano: 0, unknownCalls: 1 }, notListedNano: 0 }).spent,
      summaryParts({ tasks: [], others: null, notListedNano: 0, notListedUnknownCalls: 0 }).spent
    ]).toEqual(["$0.28 + unknown", "$0.28 + unknown", "$0.00"]);
  });

  /** Each group's title and its tasks' names. */
  const grouped = (options) => groupsOf(TASKS, options).map((group) => [group.title, group.tasks.map((entry) => entry.name)]);

  it("group by bot, apps' jobs last", () => {
    expect(grouped({ filter: "all", bot: "", sort: "bot" })).toEqual([
      ["Ada", ["Digest"]],
      ["Scout", ["New deals", "Weather"]],
      ["Apps' jobs", ["Close stale deals"]]
    ]);
  });

  it("show one bot's tasks alone when it's chosen", () => {
    expect(grouped({ filter: "all", bot: "1", sort: "bot" })).toEqual([["Scout", ["New deals", "Weather"]]]);
  });

  it("filter by state", () => {
    expect(TASKS.filter((entry) => kept(entry, "failing")).map((entry) => entry.name)).toEqual(["New deals"]);
  });

  it("filter by kind", () => {
    expect(TASKS.filter((entry) => kept(entry, "job")).map((entry) => entry.name)).toEqual(["Close stale deals"]);
  });

  it("sort by cost, in one group", () => {
    expect(grouped({ filter: "all", bot: "", sort: "cost" })).toEqual([["By cost, last 30 days", ["Digest", "Weather", "Close stale deals", "New deals"]]]);
  });
});

describe("Settings → Recurring tasks", () => {
  it("is a section everyone has, which the search palette finds by its name or by routines", () => {
    expect(EVERYONE_SECTIONS.map((section) => section.value)).toContain("recurring-tasks");
    const entry = paletteCommands({ settingsSections: EVERYONE_SECTIONS, theme: "system" }).find((command) => command.id === "settings:recurring-tasks");
    expect(entry.title).toBe("Settings: Recurring tasks");
    expect(entry.keywords).toContain("routines");
  });

  it("lists the tasks grouped by bot, with their schedule, cost, state and controls", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: { count: 2, costNano: 10e6 }, notListedNano: 0 };
    const html = await section();
    // Each group as drawn: its heading's words and its rows' tasks, in order.
    const groups = html.split('<div class="mb-tasks__group"').slice(1).map((group) => [
      textOf(/mb-tasks__group-head[^>]*>([\s\S]*?)<\/p>/u.exec(group)?.[1]),
      [...group.matchAll(/data-task="([^"]*)"/gu)].map(([, key]) => key)
    ]);
    expect(groups).toEqual([["Ada", ["routine:2"]], ["Scout", ["watch:3", "routine:1"]], ["Apps' jobs", ["job:s1"]]]);
    // Each row: its name and kind (and Paused), where it runs, its schedule, why it needs attention, its cost.
    expect(rowsOf(html)).toEqual([
      ["routine:2", "Digest Routine Team Every day at 7:00 $0.20 · 4 runs"],
      ["watch:3", "New deals Watch Team When Deals records are added Paused after firing more than 30 times in an hour —"],
      ["routine:1", "Weather Routine Team Every day at 7:00 $0.08 · 30 runs"],
      ["job:s1", "Close stale deals App job Paused CRM Every day at 02:00 (UTC) Runs without AI"]
    ]);
    expect(partOf(html, "recurring-summary")).toBe("2 running · 1 paused · 1 needs attention $0.29 in the last 30 days");
    expect(partOf(html, "recurring-others")).toBe(
      "2 more tasks in chats you can't open They run as the people who set them up, in chats only they and the people there can open. $0.01"
    );
    expect(html).toContain('aria-label="Pause “Weather”"');
    expect(html).toContain('aria-label="Resume “Close stale deals”"');
  });

  it("offers a filter chip only for what the list has", async () => {
    listed.value = { tasks: [TASKS[0], TASKS[1]], costScope: "home", others: null, notListedNano: 0 };
    const chips = [...(await section()).matchAll(/mb-tasks__chip[^>]*>(?:<[^>]*>)*\s*([^<]+?)\s*</gu)].map(([, label]) => label);
    expect(chips).toEqual(["All", "Routines"]);
  });

  it("tells a member they see their own tasks' costs", async () => {
    listed.value = { tasks: [TASKS[0]], costScope: "own", others: null, notListedNano: 0 };
    const html = await section();
    expect(partOf(html, "recurring-summary")).toBe("1 running $0.08 in the last 30 days, on tasks that run as you");
    expect(partOf(html, "recurring-others")).toBe(null);
  });

  it("is one card with an example to ask for when there's none", async () => {
    listed.value = { tasks: [], costScope: "home", others: null, notListedNano: 0 };
    const html = await section();
    expect(partOf(html, "recurring-empty")).toBe("No recurring tasks yet Ask a bot in any chat, for example: “Check the weather every morning at 7.”");
    expect(rowsOf(html)).toEqual([]);
    expect(html).not.toContain("By bot");
  });

  it("the openSettings command opens Recurring tasks filtered to the bot it names", async () => {
    const opened = [];
    const { runCommand } = useSidebarCommands({ open: { settings: (section, how) => opened.push([section, how.bot]) }, reportFailure: () => {} });
    await runCommand({ name: "openSettings", args: { section: "recurring-tasks", bot: "7" } });
    expect(opened).toEqual([["recurring-tasks", "7"]]);
  });

  // To a screen reader the filter chips are a group named Show of toggle buttons, the one chosen pressed (a name on the
  // chip group alone, with no role, is never read).
  it("are a group named Show of filter chips, each a toggle button, the one chosen pressed", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: null, notListedNano: 0 };
    const { html } = await rendered(MercbotSettingsRecurringTasks, {}, (setup) => (setup.filter = "watch"));
    const words = wordsIn(html, /aria-pressed="/u);
    expect([elements(html, /aria-label="Show"/u).map((group) => group.role), elements(html, /aria-pressed="/u).map((chip, index) => [words[index], chip.role, chip["aria-pressed"]])]).toEqual([["group"], [
      ["All", "button", "false"], ["Routines", "button", "false"], ["Watches", "button", "true"], ["App jobs", "button", "false"], ["Paused", "button", "false"], ["Needs attention", "button", "false"]
    ]]);
  });

  // Vuetify draws the chosen chip's filter check (the others' are hidden), and the theme draws none beside it.
  it("shows the chosen filter chip pressed, with one check", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: null, notListedNano: 0 };
    const { html } = await rendered(MercbotSettingsRecurringTasks, {}, (setup) => (setup.filter = "watch"));
    expect([elements(html, /aria-pressed="true"/u).length, shownChecks(html)]).toEqual([1, 1]);
  });

  it("offers every task again when a filter leaves none", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: null, notListedNano: 0 };
    const html = await section({ bot: "99" });
    expect(textOf(/<p class="mb-tasks__none">([\s\S]*?)<\/p>/u.exec(html)?.[1])).toBe("Nothing here with this filter. Show every task");
    expect(buttonNamed(html, "Show every task")).toEqual({ type: "button", class: "mb-tasks__where" });
    expect(rowsOf(html)).toEqual([]);
  });

  it("says a running task's overdue next run is due now, not that it was", async () => {
    // The section reads today's date itself: held an hour after the run was due.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-24T10:00:00.000Z") });
    try {
      listed.value = { tasks: [task({ nextRunAt: "2026-11-24T09:00:00.000Z" })], costScope: "home", others: null, notListedNano: 0 };
      expect(rowsOf(await section())).toEqual([["routine:1", "Weather Routine Team Every day at 7:00 · Next: due now $0.08 · 30 runs"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why a cost isn't shown, to everyone and to screen readers", async () => {
    listed.value = { tasks: [task({ cost: null })], costScope: "own", others: null, notListedNano: 0 };
    const html = await section();
    expect(elements(html, /mb-tasks__cost/u).map((cost) => [cost["aria-label"], cost.title])).toEqual([
      ["Cost not shown: it runs as someone else", "Only the home's owners and admins, and the person it runs as, see its cost"]
    ]);
    expect(rowsOf(html)).toEqual([["routine:1", "Weather Routine Team Every day at 7:00 —"]]);
  });

  it("keeps the server's words in place when the list can't load, with Try again", async () => {
    listed.error = Object.assign(new Error("Recurring tasks are resting for a minute."), { status: 503, code: "bots_routines_resting" });
    try {
      const { html, text } = await rendered(MercbotSettingsRecurringTasks);
      expect(text).toBe("The recurring tasks couldn't load. Recurring tasks are resting for a minute. Try again");
      expect(buttonNamed(html, "Try again")).not.toBe(null);
    } finally {
      listed.error = null;
    }
  });

  it("takes a deleted task off its list at once, before the list is read again", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: null, notListedNano: 0 };
    try {
      const { html } = await rendered(MercbotSettingsRecurringTasks, {}, async (shown) => {
        await nextTurn();
        listed.held = true;
        // Weather's row, telling the section it's deleted as its template has it.
        const weather = shown.list.tasks.find((entry) => entry.name === "Weather");
        const row = await renderedWithPresses(MercbotRecurringTaskRow, { task: weather, onDeleted: () => shown.deleted(weather) });
        await pressOf(row.drawn, "MercbotConfirmDialog", "Delete “Weather”?", "onConfirm")();
      });
      expect(rowsOf(html).map(([key]) => key)).toEqual(["routine:2", "watch:3", "job:s1"]);
    } finally {
      listed.held = false;
    }
  });

  it("opens filtered to one bot from its card", async () => {
    listed.value = { tasks: TASKS, costScope: "home", others: null, notListedNano: 0 };
    const html = await section({ bot: "1" });
    expect(textOf(/<div class="mb-tasks__only">([\s\S]*?)<\/div>/u.exec(html)?.[1])).toBe("Only Scout");
    expect(partOf(html, "recurring-summary")).toBe("1 running · 1 needs attention $0.08 in the last 30 days");
    expect(rowsOf(html).map(([key]) => key)).toEqual(["watch:3", "routine:1"]);
  });
});
