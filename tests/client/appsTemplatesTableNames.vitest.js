import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// A ready-made app's card in Get BotApps names its tables as the home will see them, and when it has no names for them,
// only how many there are: never their keys, which are internal ids (normal-mode cleanup). The templates route is a
// stand-in answering the cards to show.
const answer = vi.hoisted(() => ({ templates: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: { templates: async () => ({ templates: answer.templates, sharedTables: [], canManage: true }) }
}));
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");

const card = (key, extra) => ({ key, name: key, description: "For the home", icon: "apps", color: "#1E5BD8", audiences: ["family"], abilities: [], screens: 2, ...extra });
/** What Get BotApps says of each card's screens and tables, with `templates` the route's answer. */
async function tablesSaid(templates) {
  answer.templates = templates;
  const text = textOf((await rendered(AppsTemplates, {}, (setup) => setup.load())).html);
  return text.match(/\d screens · [^·]+?(?= Install)/gu);
}

describe("a ready-made app's tables on its card", () => {
  it("says only how many tables there are when it has no names for them, never their ids", async () => {
    expect(await tablesSaid([card("stock", { tables: ["stock_items", "stock_moves"] }), card("notes", { tables: ["notes_pages"] })]))
      .toEqual(["2 screens · 2 tables", "2 screens · 1 table"]);
  });

  it("names its tables as the home sees them when it has their names", async () => {
    expect(await tablesSaid([card("stock", { tables: ["stock_items"], tableNames: ["Stock items"] })])).toEqual(["2 screens · tables: Stock items"]);
  });
});
