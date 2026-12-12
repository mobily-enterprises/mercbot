import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → Main bot and Builder, choosing (D-119, D-35): a new main bot is sent as PATCH { main: true }, moves the
// list's mark, has the home's bots read again and is said; a new Builder is sent, becomes every avatar's Builder and is
// said; a refusal is passed on, nothing moved. The routes are stand-ins noting each call, refusing while the test says.
const server = vi.hoisted(() => ({ calls: [], refuse: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    list: async () => ({ bots: [{ id: "1", name: "Chef", isMain: true, archivedAt: null }, { id: "2", name: "Otto", isMain: false, archivedAt: null }] }),
    update: async (botId, change) => {
      server.calls.push(["update", botId, change]);
      if (server.refuse) throw server.refuse;
      return {};
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    builder: async () => ({ builder: { id: "1", name: "Chef" }, canManage: true }),
    setBuilder: async (botId) => {
      server.calls.push(["setBuilder", botId]);
      if (server.refuse) throw server.refuse;
      return { builder: { id: botId, name: "Otto" } };
    }
  }
}));
const { default: MercbotSettingsMainBot } = await import("../../src/components/mercbot/MercbotSettingsMainBot.vue");
const { builderBotId } = await import("../../src/components/mercbot/builderBot.js");

const REFUSAL = Object.assign(new Error("Only the home's owners and admins can change this."), { status: 403 });

/** The section, read, noting what it tells the page. */
async function section() {
  const told = [];
  const page = bareMount(MercbotSettingsMainBot, {
    manages: true,
    onChanged: () => told.push(["changed"]),
    onNotify: (message) => told.push(["notify", message]),
    onFailure: (error) => told.push(["failure", error])
  });
  await nextTurn();
  server.calls.length = 0;
  return { page, told };
}

describe("choosing the home's main bot in Settings", () => {
  it("sends it as the main bot, marks it so, has the home's bots read again and says so", async () => {
    const { page, told } = await section();
    await page.setup.chooseMain("2");
    expect(server.calls).toEqual([["update", "2", { main: true }]]);
    expect(page.setup.bots.map((bot) => [bot.id, bot.isMain])).toEqual([["1", false], ["2", true]]);
    expect(told).toEqual([["changed"], ["notify", "Otto is now the main bot"]]);
    page.unmount();
  });

  it("refused, passes the refusal on and keeps the main bot as it was", async () => {
    const { page, told } = await section();
    server.refuse = REFUSAL;
    try {
      await page.setup.chooseMain("2");
    } finally {
      server.refuse = null;
    }
    expect(page.setup.mainId).toBe("1");
    expect(told).toEqual([["failure", REFUSAL]]);
    page.unmount();
  });
});

describe("choosing the home's Builder in Settings", () => {
  it("sends it, makes it the Builder every avatar shows, and says so", async () => {
    builderBotId.value = "1";
    const { page, told } = await section();
    await page.setup.chooseBuilder("2");
    expect(server.calls).toEqual([["setBuilder", "2"]]);
    expect([page.setup.builderId, builderBotId.value]).toEqual(["2", "2"]);
    expect(told).toEqual([["notify", "Otto now builds the apps"]]);
    page.unmount();
  });

  it("refused, passes the refusal on and keeps the Builder as it was", async () => {
    builderBotId.value = "1";
    const { page, told } = await section();
    server.refuse = REFUSAL;
    try {
      await page.setup.chooseBuilder("2");
    } finally {
      server.refuse = null;
    }
    expect([page.setup.builderId, builderBotId.value]).toEqual(["1", "1"]);
    expect(told).toEqual([["failure", REFUSAL]]);
    page.unmount();
  });
});
