import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";

// What a chat's computer's routes answer when they refuse: each refusal with its own code and the words that say what
// the person can do, a refusal the computer answered with its own status and code, never flattened into another.

const FOUND = Object.freeze({ computerId: "5", chatId: "5", chatKind: "private", workspaceId: "3", archived: false });

/** The computer's routes on stand-ins (`computer` overrides the computer's own), each answered as `{ status, body }`. */
function routes(computer) {
  const handlers = new Map();
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, {
    computer: { status: async () => ({ state: "awake", url: "", error: "" }), ...computer },
    files: { store: { placeFor: (place) => place, existingFile: async () => ({ real: "/x", stat: {} }) } },
    records: { directory: { computerOf: async () => FOUND }, chats: {} },
    streams: new Set(),
    meter: { pausedMessage: async () => "" }
  });
  return async (route, { body = {}, params = {}, headers = {} } = {}) => {
    const answered = { status: 200 };
    const reply = {
      code(status) {
        answered.status = status;
        return reply;
      },
      header: () => reply,
      send(sent) {
        answered.body = sent;
        return reply;
      }
    };
    const request = {
      workspace: { id: "3" }, user: { id: "7" }, permissions: [], headers, body, query: {},
      params: { chatId: "5", ...params }, callOptions: async () => ({})
    };
    await handlers.get(route)(request, reply);
    return answered;
  };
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
