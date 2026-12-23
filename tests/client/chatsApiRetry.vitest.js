import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// Sending a message and asking for the bots' reply are repeated when a server went away mid-request (D-19): when nothing
// answered (status 0) or a gateway did (502, 503, 504), after pauses of 1, 2, 4 and 8 seconds on the test's clock, then
// once more; a refusal (4xx) or any other server failure (500, 501, 505 and above) is never repeated. The HTTP client is a stand-in that
// fails each request as the test says, then answers.
const server = vi.hoisted(() => ({ posts: [], failures: [] }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, { method = "GET", body } = {}) => {
      server.posts.push([method, url, body]);
      const failure = server.failures.shift();
      if (failure !== undefined) throw Object.assign(new Error(`Status ${failure}`), { status: failure });
      return { ok: true, at: server.posts.length };
    }
  }
}));
const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");

beforeEach(() => {
  setCurrentHome("rossi");
  server.posts = [];
  server.failures = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** How many requests were made after each of `steps` ms on the clock, and how the call ended. */
async function followed(call, steps) {
  const ended = call.then((answer) => ({ answer }), (error) => ({ refused: error.status }));
  const counts = [server.posts.length];
  for (const ms of steps) {
    await vi.advanceTimersByTimeAsync(ms);
    counts.push(server.posts.length);
  }
  return { counts, ended: await ended };
}

describe("sending a message when a gateway answered", () => {
  it("sends it again after 1 s, then 2 s more, until it's answered", async () => {
    server.failures = [503, 503];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [999, 1, 1999, 1]);
    expect(counts).toEqual([1, 1, 2, 2, 3]);
    expect(ended).toEqual({ answer: { ok: true, at: 3 } });
    expect(server.posts.map(([method, url, body]) => [method, url, body])).toEqual(Array(3).fill(["POST", "/api/w/rossi/chats/4/messages", { text: "Hi", clientId: "c1" }]));
  });

  it("sends it again when nothing answered, and for a 502 and a 504", async () => {
    server.failures = [0, 502, 504];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [1000, 2000, 4000]);
    expect([counts, ended]).toEqual([[1, 2, 3, 4], { answer: { ok: true, at: 4 } }]);
  });

  it("gives up after its pauses of 1, 2, 4 and 8 s and a fifth try, with the last failure", async () => {
    server.failures = [503, 503, 503, 503, 503];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [1000, 2000, 4000, 7999, 1]);
    expect([counts, ended]).toEqual([[1, 2, 3, 4, 4, 5], { refused: 503 }]);
  });
});

describe("sending a message the server refused or failed", () => {
  it("sends a refused message (400) once", async () => {
    server.failures = [400];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 400 }]);
  });

  it("sends it once when the server itself failed (500)", async () => {
    server.failures = [500];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 500 }]);
  });

  it("sends it once when the server can't do it (501)", async () => {
    server.failures = [501];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 501 }]);
  });

  it("sends it once for a server failure above the gateway's (505)", async () => {
    server.failures = [505];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 505 }]);
  });

  it("sends it once when the server has no room (507)", async () => {
    server.failures = [507];
    const { counts, ended } = await followed(chatsApi.send("4", { text: "Hi", clientId: "c1" }), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 507 }]);
  });
});

describe("asking for the bots' reply when a gateway answered", () => {
  it("asks again after 1 s, then 2 s more, until it's answered", async () => {
    server.failures = [502, 503];
    const { counts, ended } = await followed(chatsApi.reply("4", "17"), [999, 1, 1999, 1]);
    expect([counts, ended]).toEqual([[1, 1, 2, 2, 3], { answer: { ok: true, at: 3 } }]);
    expect(server.posts.map(([, url, body]) => [url, body.afterMessageId, body.afterCard])).toEqual(Array(3).fill(["/api/w/rossi/chats/4/reply", "17", false]));
  });

  it("asks once when the reply was refused (429)", async () => {
    server.failures = [429];
    const { counts, ended } = await followed(chatsApi.reply("4", "17"), [15000]);
    expect([counts, ended]).toEqual([[1, 1], { refused: 429 }]);
  });
});
