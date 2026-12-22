import { describe, expect, it } from "vitest";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppChips from "../../src/components/apps/AppChips.vue";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { rendered } from "./ssrRendered.js";

// A records piece's filter chips (D-196) each say how many records hold their value ("Done · 3"), as the guide
// promises: the count is the chips' own grouped query's, one read for every chip, never a read per chip. The server is
// a stand-in answering the grouped query with its groups.
const TASKS = { id: "t1", key: "tasks", label: "Tasks", fields: [{ key: "name", label: "Name", type: "text", options: {} }, { key: "status", label: "Status", type: "choice", options: { choices: ["Open", "Done"] } }] };
const GROUPS = [{ key: "Open", count: 1 }, { key: "Done", count: 3 }];

async function chipWords(groups = GROUPS) {
  const definition = expandApp({ home: "tasks", screens: { tasks: { content: [{ type: "records", kind: "list", from: "tasks", title: "=row.name", filter: "status", empty: "No tasks yet." }] } } }, [TASKS]);
  const screen = definition.screens.tasks;
  const node = screen.content.find((part) => part.type === "chips");
  const asked = [];
  const runtime = createScreenRuntime({
    slug: "tasks", version: "live", tables: [TASKS], screen, screenKey: "tasks", params: {}, onEffects: () => {}, onError: () => {},
    api: { query: async (_slug, { query }) => (asked.push(query), screen.data[query].groupBy ? { records: groups } : { records: [] }) }
  });
  await runtime.loadAll();
  const { html } = await rendered(AppChips, { node, path: "content/0" }, undefined, { clientWidth: 1000, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } });
  return { words: [...html.matchAll(/<div class="v-chip__content"[^>]*>([\s\S]*?)<\/div>/gu)].map(([, inside]) => inside.replace(/<[^>]+>/gu, "").trim()), asked: asked.filter((name) => screen.data[name].groupBy) };
}

describe("a records piece's filter chips", () => {
  it("say each value with how many records hold it", async () => {
    expect((await chipWords()).words).toEqual(["Open · 1", "Done · 3"]);
  });

  it("say None for the records with no value", async () => {
    expect((await chipWords([{ key: "Open", count: 1 }, { key: "", count: 2 }, { key: null, count: 4 }])).words).toEqual(["Open · 1", "None · 2", "None · 4"]);
  });

  it("take their counts from one grouped read", async () => {
    expect((await chipWords()).asked).toEqual(["tasks_status_values"]);
  });
});
