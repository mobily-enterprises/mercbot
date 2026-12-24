import { beforeEach, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// Every id chatsApi puts in a request's address is one part of it: a message's or a bot's id holding `/`, `..`, `?` or
// `#` stays inside its own part, so the person's request can't reach another route with a body the caller chose. The
// HTTP client is a stand-in that keeps each request's address.
const sent = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, options = {}) => {
      sent.push(`${options.method ?? "GET"} ${url}`);
      return {};
    }
  }
}));
const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");

beforeEach(() => {
  setCurrentHome("rossi");
  sent.length = 0;
});

it("keeps a message's or a bot's id inside its own part of every address", async () => {
  const message = "../../archive?x=#";
  const bot = "../leave";
  await chatsApi.react("1", message, "x");
  await chatsApi.answer("1", message, []);
  await chatsApi.settleHandover("1", message, "done");
  await chatsApi.settleSecureForm("1", message, {});
  await chatsApi.settleVaultCard("1", message, {});
  await chatsApi.connectFromCard("1", message);
  await chatsApi.declineConnectCard("1", message);
  await chatsApi.settleDraft("1", message, {});
  await chatsApi.discussion("1", message, "../stop");
  await chatsApi.voiceCall("1", bot, 1);
  await chatsApi.teachStart("1", bot);
  await chatsApi.teachStop("1", bot);
  const id = "..%2F..%2Farchive%3Fx%3D%23";
  expect(sent).toEqual([
    `PUT /api/w/rossi/chats/1/messages/${id}/reaction`,
    `POST /api/w/rossi/chats/1/choices/${id}`,
    `POST /api/w/rossi/chats/1/handover/${id}`,
    `POST /api/w/rossi/chats/1/secure-forms/${id}`,
    `POST /api/w/rossi/chats/1/vault-cards/${id}`,
    `POST /api/w/rossi/chats/1/connect-cards/${id}`,
    `POST /api/w/rossi/chats/1/connect-cards/${id}/decline`,
    `POST /api/w/rossi/chats/1/drafts/${id}`,
    `POST /api/w/rossi/chats/1/discussions/${id}/..%2Fstop`,
    "POST /api/w/rossi/chats/1/bots/..%2Fleave/voice-call",
    "POST /api/w/rossi/chats/1/bots/..%2Fleave/teach/start",
    "POST /api/w/rossi/chats/1/bots/..%2Fleave/teach/stop"
  ]);
});
