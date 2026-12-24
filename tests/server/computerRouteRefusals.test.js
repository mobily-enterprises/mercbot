import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// What a chat's computer's routes answer when they refuse: each refusal with its own code and the words that say what
// the person can do, a refusal the computer answered with its own status and code, never flattened into another.

const FOUND = Object.freeze({ computerId: "5", chatId: "5", chatKind: "private", workspaceId: "3", archived: false });

/** The computer's routes on stand-ins (`computer` overrides the computer's own), each answered as `{ status, body }`. */
function routes(computer) {
  const registered = registeredRoutes((http) => registerRoutes(http, {
    computer: { status: async () => ({ state: "awake", url: "", error: "" }), ...computer },
    files: { store: { placeFor: (place) => place, existingFile: async () => ({ real: "/x", stat: {} }) } },
    records: { directory: { computerOf: async () => FOUND }, chats: { isPerson: async () => true } },
    streams: new Set(),
    meter: { pausedMessage: async () => "" }
  }));
  return (route, { body = {}, params = {}, headers = {} } = {}) => callRoute(registered.get(route).handler, {
    workspace: { id: "3" }, user: { id: "7" }, permissions: [], headers, body, query: {},
    params: { chatId: "5", ...params }, callOptions: async () => ({})
  }, { status: 200 });
}

test("a screen's ticket for a computer that's asleep is refused with its code and what to do", async () => {
  const call = routes({ status: async () => ({ state: "asleep", url: "", error: "" }) });
  assert.deepEqual(await call("POST /api/w/:workspaceSlug/chats/:chatId/computer/ticket"), {
    status: 409,
    body: { error: "The computer is asleep. Wake it to see its screen.", code: "computer_asleep" }
  });
});

test("opening a file on a computer that refused keeps the refusal's own status and code", async () => {
  const call = routes({
    open: async () => {
      throw new AppError(503, "This server is stopping; the computer starts again on the next one.", { code: "computer_server_stopping" });
    }
  });
  assert.deepEqual(await call("POST /api/w/:workspaceSlug/chats/:chatId/computer/open", { body: { path: "/files/chat/plan.docx" } }), {
    status: 503,
    body: { error: "This server is stopping; the computer starts again on the next one.", code: "computer_server_stopping", params: {} }
  });
});

// The person, 18 Dec: Edit on computer said only "The computer couldn't open it.", whichever step failed. Each step's
// failure is said by its step, with one code; what really went wrong is in the server's log.
const OPEN = "POST /api/w/:workspaceSlug/chats/:chatId/computer/open";

test("opening a file on a computer that didn't start says the computer didn't start", async (context) => {
  context.mock.method(console, "warn", () => {});
  const call = routes({
    status: async () => ({ state: "asleep", url: "", error: "The bot's browser didn't start." }),
    open: async () => { throw new Error("The bot's browser didn't start."); }
  });
  assert.deepEqual(await call(OPEN, { body: { path: "/files/chat/plan.docx" } }), {
    status: 503,
    body: { error: "The computer didn't start.", code: "computer_open_failed" }
  });
});

test("opening a file whose app didn't start on the computer says the app didn't start", async (context) => {
  context.mock.method(console, "warn", () => {});
  const call = routes({ open: async () => { throw new Error("The app didn't start on the computer's desktop."); } });
  assert.deepEqual(await call(OPEN, { body: { path: "/files/chat/plan.docx" } }), {
    status: 503,
    body: { error: "The app didn't start.", code: "computer_open_failed" }
  });
});

test("a failed open is logged with what really went wrong", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const failure = new Error("runsc: exec failed");
  const call = routes({ open: async () => { throw failure; } });
  await call(OPEN, { body: { path: "/files/chat/plan.docx" } });
  assert.deepEqual(warned.mock.calls.map((called) => called.arguments), [
    ["Opening /files/chat/plan.docx on computer 5 failed: The app didn't start.", failure]
  ]);
});

test("a file no app on the computer opens is refused with its code", async () => {
  const call = routes({ open: async () => assert.fail("nothing opens") });
  assert.deepEqual(await call("POST /api/w/:workspaceSlug/chats/:chatId/computer/open", { body: { path: "/files/chat/notes.zip" } }), {
    status: 415,
    body: { error: "There's no app on the computer for this kind of file.", code: "computer_open_unsupported" }
  });
});

test("a screenshot that isn't there is a 404 with its code", async () => {
  const call = routes({ screenshotData: async () => null });
  assert.deepEqual(await call("GET /api/w/:workspaceSlug/chats/:chatId/computer/screenshots/:name", { params: { name: "1-0123456789abcdef.jpg" } }), {
    status: 404,
    body: { error: "That screenshot isn't there any more.", code: "computer_screenshot_not_found" }
  });
});

test("another server's call the computer refused is answered with that refusal's status, code and params", async () => {
  const call = routes({
    answer: async () => {
      throw new AppError(409, "Pat has control of this chat's computer. Wait until they hand it back.", {
        code: "computer_person_in_control", params: { name: "Pat" }
      });
    }
  });
  assert.deepEqual(await call("POST /api/internal/computer", { body: { operation: "browse", computerId: "5" } }), {
    status: 409,
    body: { error: "Pat has control of this chat's computer. Wait until they hand it back.", code: "computer_person_in_control", params: { name: "Pat" } }
  });
});
