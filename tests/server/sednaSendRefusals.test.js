import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { sendSednaMessage } from "../../packages/bots/src/server/sednaActions.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { fileReads } from "../support/fileReads.mjs";

// What a Sedna message's Send refuses when it runs, after the card (sednaActions.js, sednaChanges.js, D-94): the team it
// comes from when the person is in several and none was named, or in none; no recipients; and the bot's files when they
// can't be reached or one named is gone since the card was made. Each is refused before anything reaches Sedna, whose
// account key here keeps every request it is asked to send and answers none.

const LIVE = { ...testServerEnv(), APP_ENV: "production" };
const PAT = { id: "201", name: "Pat Doe", email: "pat@acme.example", teams: [{ id: "11", name: "Chartering" }] };
const SAM = { id: "203", name: "Sam Poe", email: "sam.work@acme.example", teams: [{ id: "11", name: "Chartering" }, { id: "12", name: "Operations" }] };
const LONE = { id: "206", name: "Lou Bay", email: "lou@acme.example", teams: [] };

/**
 * The home's Sedna for `person`, its key keeping each request (`requests`), and the bot's files in a folder of the
 * test's own, as fileStore.js resolves /files/chat/… for the bot in its chat.
 */
async function sednaFor(context, person) {
  const requests = [];
  const folder = await mkdtemp(path.join(tmpdir(), "sedna-send-refusals-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const integrations = {
    reachableAccounts: async () => [{ id: "9", pluginId: "sedna", name: "", label: "Acme Shipping", status: "connected", home: true }],
    app: (id) => (id === "sedna" ? { id: "sedna", name: "Sedna", credentials: { home: true } } : null),
    connections: {
      accessToken: async () => ({
        accessToken: "stand-in-key",
        api: "https://acme.sednanetwork.com/platform/2019-01-01",
        fetch: async (url, init = {}) => {
          requests.push(`${init.method || "GET"} ${url}`);
          throw new Error("The stand-in Sedna answers nothing.");
        }
      }),
      appPerson: async () => ({ person, via: "email" })
    }
  };
  const real = (virtual) => path.join(folder, virtual.replace(/^\/files\//u, ""));
  const files = {
    store: {
      placeFor: () => ({ homeId: "1", botId: "3", userId: "7" }),
      ...fileReads(async (_place, virtual) => ({ real: real(virtual), stat: await stat(real(virtual)) }))
    }
  };
  /** A Send's context, as a card's gives it; `reached: false` without the bot's files. */
  const contextOf = ({ reached = true } = {}) => ({ integrations, call: {}, env: LIVE, ...(reached ? { files, place: files.store.placeFor() } : {}) });
  /** The person's turn's tools, and the messages under the reply (a card among them). */
  const turn = () => buildTools(turnDoubles({
    integrations,
    files,
    env: LIVE,
    approvals: { decide: async () => "allow" },
    seat: { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } },
    place: files.store.placeFor(),
    toolSwitches: { skip: {}, removed: [], connected: ["sedna"] }
  }));
  return { requests, contextOf, turn, real };
}

/** What `work` refused with: its bot's words and the person's. */
const refusal = (work) => work.then(() => assert.fail("it went through"), (error) => ({ message: error.message, person: error.person }));

test("a message from a person in several Sedna teams, naming none, asks which: no card, nothing sent", async (context) => {
  const sedna = await sednaFor(context, SAM);
  const { tools, after } = sedna.turn();
  const which = "Which of the person's Sedna teams should it come from: Chartering, Operations? Ask with ask_with_options, then give team.";
  assert.deepEqual(await tools.sednaDraft.execute({ to: "kim@brokers.example", subject: "Laycan", text: "Hi Kim" }), { error: which });
  assert.deepEqual(after.filter((message) => message.kind === "draft"), [], "no card");
  assert.deepEqual(await refusal(sendSednaMessage(sedna.contextOf(), { to: "kim@brokers.example", subject: "Laycan", text: "Hi Kim" })), {
    message: which,
    person: undefined
  });
  assert.deepEqual(sedna.requests, []);
});

test("a message from a person in no Sedna team is refused in their words: no card, nothing sent", async (context) => {
  const sedna = await sednaFor(context, LONE);
  const { tools, after } = sedna.turn();
  const bot = "The person's Sedna user is in no team, so nothing can be sent from Sedna for them. Say so plainly.";
  assert.deepEqual(await tools.sednaDraft.execute({ to: "kim@brokers.example", subject: "Laycan", text: "Hi Kim" }), { error: bot });
  assert.deepEqual(after.filter((message) => message.kind === "draft"), [], "no card");
  assert.deepEqual(await refusal(sendSednaMessage(sedna.contextOf(), { to: "kim@brokers.example", subject: "Laycan", text: "Hi Kim" })), {
    message: bot,
    person: "your Sedna user is in no team, so nothing can be sent from Sedna for you. An admin of your Sedna organisation adds you to one."
  });
  assert.deepEqual(sedna.requests, []);
});

test("a Send with no recipients' addresses is refused, and nothing is sent", async (context) => {
  const sedna = await sednaFor(context, PAT);
  assert.deepEqual(await refusal(sendSednaMessage(sedna.contextOf(), { to: "Kim at the brokers", subject: "Laycan", text: "Hi Kim" })), {
    message: "Give the recipients' email addresses in to. Nothing was sent.",
    person: undefined
  });
  assert.deepEqual(sedna.requests, []);
});

test("a Send whose file was deleted since its card was made is refused, and nothing is sent", async (context) => {
  const sedna = await sednaFor(context, PAT);
  await mkdir(sedna.real("/files/chat"), { recursive: true });
  await writeFile(sedna.real("/files/chat/a.pdf"), "Recap");
  const args = { to: "kim@brokers.example", subject: "Recap", text: "Attached.", files: ["/files/chat/a.pdf"] };
  await rm(sedna.real("/files/chat/a.pdf"));
  assert.deepEqual(await refusal(sendSednaMessage(sedna.contextOf(), args)), {
    message: "There's no file /files/chat/a.pdf among the bot's files. Nothing was sent.",
    person: undefined
  });
  assert.deepEqual(sedna.requests, []);
});

test("a Send with files where the bot's files can't be reached is refused, and nothing is sent", async (context) => {
  const sedna = await sednaFor(context, PAT);
  const args = { to: "kim@brokers.example", subject: "Recap", text: "Attached.", files: ["/files/chat/a.pdf"] };
  assert.deepEqual(await refusal(sendSednaMessage(sedna.contextOf({ reached: false }), args)), {
    message: "The bot's files can't be reached from here. Nothing was sent.",
    person: undefined
  });
  assert.deepEqual(sedna.requests, []);
});
