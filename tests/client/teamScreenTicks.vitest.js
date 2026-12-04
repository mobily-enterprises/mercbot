import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Add bots' A ready-made set (D-105, D-109): a set's bots come all ticked, each with the app it works with for someone
// who may set apps up. Unticking a bot leaves it out of Add, and ticking it again puts it back; the same for a bot's
// app. The set, the home's app templates and the gallery are stand-ins.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: { templates: async () => ({ canManage: true, templates: [{ key: "stock", name: "Stock" }, { key: "orders", name: "Orders" }] }) }
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    team: async () => ({
      id: "shop",
      bots: [
        { slug: "keeper", name: "Keeper", appTemplate: "stock" },
        { slug: "seller", name: "Seller", appTemplate: "orders" },
        { slug: "helper", name: "Helper" }
      ]
    })
  }
}));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

describe("a ready-made set's ticks", () => {
  it("leave a bot or its app out of Add while unticked, and put it back when ticked again", async () => {
    const asked = [];
    const screen = bareMount(MercbotTeamScreen, { team: "shop", onAdd: (adding) => asked.push(adding) });
    await nextTurn();
    const added = () => {
      screen.setup.add();
      const { templates, apps } = asked.pop();
      return [templates, apps.map((app) => app.key)];
    };
    expect(added()).toEqual([["keeper", "seller", "helper"], ["stock", "orders"]]);
    screen.setup.tick("helper");
    screen.setup.tickApp("seller");
    expect(added()).toEqual([["keeper", "seller"], ["stock"]]);
    screen.setup.tick("helper");
    screen.setup.tickApp("seller");
    screen.setup.tick("keeper");
    expect(added()).toEqual([["seller", "helper"], ["orders"]]);
    screen.unmount();
  });
});
