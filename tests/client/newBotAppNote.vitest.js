import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useNewBot } from "../../src/components/mercbot/useNewBot.js";

// One bot added with its template's app asked for (D-98, D-109): the bot joins and its chat opens, then the app is set
// up as a draft. When that's refused, the person is told where to add it themselves. The routes are a stand-in that
// makes the bot and refuses the app's set-up.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url]);
      if (url.endsWith("/install")) throw Object.assign(new Error("Request failed with status 500."), { status: 500 });
      return { bot: { id: "12", name: "Chef" } };
    }
  })
}));

describe("a bot added whose app couldn't be set up", () => {
  it("says the app couldn't be set up, and where to add it", async () => {
    setCurrentHome("casa");
    const notes = [];
    const opened = [];
    const made = useNewBot({ team: { updateBot: () => {}, loadBots: async () => {} }, openDirect: async (botId) => { opened.push(botId); }, notify: (text) => notes.push(text) });
    await made.createBot({ name: "Chef", template: { library: "meal-planner" }, app: { key: "meals", name: "Meals" } });
    expect([calls, opened, notes]).toEqual([
      [["POST", "/api/w/casa/bots"], ["POST", "/api/w/casa/apps-templates/meals/install"]],
      ["12"],
      ["The Meals app couldn't be set up; you can add it from BotApp Center → Get BotApps."]
    ]);
  });
});
