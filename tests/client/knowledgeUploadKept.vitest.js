import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { KNOWLEDGE_FOLDER, useBotKnowledge } from "../../src/components/mercbot/useBotKnowledge.js";

// A file uploaded for a bot's knowledge is deleted again only when the server refused to add it (plan item 21): when
// adding it got no answer (the connection dropped), the server may have added it, so the file stays, and the failure is
// said. The routes are a stand-in.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    ensureCsrfToken: async () => "token",
    async request(url, options = {}) {
      calls.push([options.method || "GET", url]);
      if (options.method === "POST" && url.endsWith("/knowledge")) throw new TypeError("Failed to fetch");
      return {};
    }
  })
}));

describe("a file uploaded for a bot's knowledge whose adding got no answer", () => {
  it("stays in the bot's folder, and the failure is said", async () => {
    setCurrentHome("casa");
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
    await knowledge.addFiles([new File(["%PDF"], "prices.pdf")]);
    vi.unstubAllGlobals();
    expect(calls).toEqual([
      ["POST", "/api/w/casa/files/upload?folder=%2Ffiles%2Fbot%2FKnowledge&bot=7"],
      ["POST", "/api/w/casa/bots/7/knowledge"]
    ]);
    expect(failures).toEqual(["Failed to fetch"]);
  });
});
