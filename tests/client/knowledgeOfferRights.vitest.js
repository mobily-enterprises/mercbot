import { computed } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { amazingActs } from "../../src/components/mercbot/amazingActs.js";
import { followOpenChat } from "../../src/components/mercbot/chatPlace.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { KNOWLEDGE_FOLDER, useBotKnowledge } from "../../src/components/mercbot/useBotKnowledge.js";

// A file dropped on a bot standing in a room is offered as its knowledge only to someone who may change the bot (its
// maker and the home's owners and admins: the Team list's canArchive), and a file uploaded for a bot's knowledge that the
// server then refuses to add is deleted again, so nothing is left in the bot's folder. The routes are a stand-in.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    ensureCsrfToken: async () => "token",
    async request(url, options = {}) {
      calls.push([options.method || "GET", url]);
      if (options.method === "POST" && url.endsWith("/knowledge")) {
        throw Object.assign(new Error("Only the person who made Chef and the home's owners and admins can change what it knows."), { status: 403 });
      }
      return {};
    }
  })
}));
afterEach(() => {
  followOpenChat(() => null);
  vi.unstubAllGlobals();
});

const figure = (id, name) => ({ bot: { id, name }, name, leader: false, working: false });

describe("a file dropped on a bot", () => {
  const offerOn = (member, bots) => {
    const cards = { knowledge: null };
    const run = amazingActs({ currentChatId: () => "9", cards, bots: () => bots });
    run({ thing: "figure", action: "knowledge", place: null, member, files: [{ name: "prices.pdf" }] });
    return cards.knowledge;
  };
  const team = [{ id: "7", name: "Chef", canArchive: true }, { id: "8", name: "Dot", canArchive: false }];

  it("is offered as its knowledge to someone who may change the bot", () => {
    expect(offerOn(figure("7", "Chef"), team)).toEqual({ bot: { id: "7", name: "Chef" }, files: [{ name: "prices.pdf" }] });
  });

  it("is never offered to someone who may not, nor for a bot the home's list doesn't have", () => {
    expect([offerOn(figure("8", "Dot"), team), offerOn(figure("9", "Eve"), team)]).toEqual([null, null]);
  });
});

describe("a file uploaded for a bot's knowledge that the server refuses", () => {
  it("is deleted from the bot's folder again, and the refusal is said", async () => {
    setCurrentHome("casa");
    calls.length = 0;
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ csrfToken: "t" }) }));
    vi.stubGlobal("XMLHttpRequest", class {
      upload = {};
      open(method, url) {
        Object.assign(this, { method, url });
      }
      setRequestHeader() {}
      send() {
        calls.push([this.method, this.url]);
        Object.assign(this, { status: 200, responseText: JSON.stringify({ path: `${KNOWLEDGE_FOLDER}/prices.pdf` }) });
        this.onload();
      }
    });
    const failures = [];
    const knowledge = useBotKnowledge({ bot: () => ({ id: "7", name: "Chef" }), tab: computed(() => ""), onFailure: (error) => failures.push(error.message) });
    expect(await knowledge.addFiles([new File(["%PDF"], "prices.pdf")])).toBe(0);
    expect(calls).toEqual([
      ["POST", "/api/w/casa/files/upload?folder=%2Ffiles%2Fbot%2FKnowledge&bot=7"],
      ["POST", "/api/w/casa/bots/7/knowledge"],
      ["DELETE", "/api/w/casa/files?path=%2Ffiles%2Fbot%2FKnowledge%2Fprices.pdf&bot=7"]
    ]);
    expect(failures).toEqual(["Only the person who made Chef and the home's owners and admins can change what it knows."]);
  });
});
