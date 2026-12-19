import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { rendered, textOf } from "./ssrRendered.js";

// When the home's tone, or a bot's, can't be read or kept for a reason the server didn't put in words (the connection
// dropped, or a 5xx with no Mercbot code), the person reads Mercbot's own sentence and why it failed (Mercbot couldn't
// be reached, or it went wrong on Mercbot's side), never the transport's. The home's
// tone and the bot's update are stand-in routes that fail as JSKIT's HTTP client throws.
const server = vi.hoisted(() => ({ readFailure: null, changeFailure: null }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, { method = "GET" } = {}) => {
      if (/^\/api\/w\/[a-z]+\/home-tone$/u.test(url) && method === "GET") {
        if (server.readFailure) throw server.readFailure;
        return { tone: "playful", canChange: true };
      }
      if (/^\/api\/w\/[a-z]+\/(home-tone|bots\/7)$/u.test(url) && method === "PATCH") throw server.changeFailure;
      throw new Error(`Not a stand-in route: ${method} ${url}`);
    }
  }
}));
const { default: MercbotHomeTone } = await import("../../src/components/mercbot/MercbotHomeTone.vue");
const { default: MercbotBotTone } = await import("../../src/components/mercbot/MercbotBotTone.vue");

// JSKIT's client (http-runtime): a dropped connection (buildNetworkError) and a 5xx whose body named nothing.
const dropped = () => Object.assign(new Error("Network request failed."), { status: 0, messageCode: "http.request.networkFailed" });
const unnamed500 = () => Object.assign(new Error("Request failed with status 500."), { status: 500 });
const FAILURES = [
  ["a dropped connection", dropped, "Couldn't reach Mercbot. Check your connection and try again."],
  ["a 5xx with no words of Mercbot's", unnamed500, "Something went wrong on Mercbot's side. Try again."]
];

// Each test reads its tone in a home of its own: the tone a page has read is shared, and kept (homeTone.js).
let homes = 0;
beforeEach(() => {
  homes += 1;
  setCurrentHome(`home${"abcdefghij"[homes]}`);
  Object.assign(server, { readFailure: null, changeFailure: null });
});

describe("the tone's own words when the server gave none", () => {
  for (const [what, failure, why] of FAILURES) {
    it(`says the home's tone couldn't be read after ${what}`, async () => {
      server.readFailure = failure();
      const { text } = await rendered(MercbotHomeTone, {}, (setup) => setup.load());
      expect(text).toBe(`Tone The home's tone couldn't be read. ${why} Try again`);
    });

    it(`says the home's tone couldn't be changed after ${what}`, async () => {
      server.changeFailure = failure();
      const { html } = await rendered(MercbotHomeTone, {}, async (setup) => {
        await setup.load();
        await setup.pick("serious");
      });
      expect(textOf(/class="mb-home-tone__refusal"[^>]*>([^<]*)</u.exec(html)?.[1])).toBe(`The tone couldn't be changed. ${why}`);
    });

    it(`says a bot's tone couldn't be changed after ${what}`, async () => {
      server.changeFailure = failure();
      const bot = { id: "7", name: "Chef", tone: null, toneEffective: "playful", archivedAt: null };
      const { html } = await rendered(MercbotBotTone, { bot }, async (setup) => {
        await setup.homeTone.load();
        await setup.choose("serious");
      });
      expect(textOf(/role="alert"[^>]*>([^<]*)</u.exec(html)?.[1])).toBe(`The tone couldn't be changed. ${why}`);
    });
  }
});
