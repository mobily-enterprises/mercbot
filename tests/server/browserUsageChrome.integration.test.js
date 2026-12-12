import assert from "node:assert/strict";
import test from "node:test";
import { chatModel } from "@jskit-ai/agent/server";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { createUsageRecorder } from "../../packages/account/src/server/usage.js";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { meteredAs } from "../../packages/bots/src/server/botPicks.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Where this machine lacks Xvfb, x11vnc or Playwright's Chromium, each test skips naming what's missing, and the run
// that covers it is npm test on a machine set up as README's "Toolbox tests" says, which has all three.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, Toolbox tests)` : false;

// What a bot's browser costs, as each turn's rows record it (D-73, amended 7 Dec 2026). A step that has Stagehand act on
// the page (use_web_page: a click, typing, attaching a file) is a call to Stagehand's model, recorded as a `browser` row
// of its own, for the bot, person, chat, kind of chat and turn of the person's message, under the browser steps' key.
// Opening a page or switching tabs (open_web_page, browser_tabs) reads the page's text with no model call: no row of its
// own, and the text is in the reply's next call, so what it costs is in the turn's chat rows. A real Chromium on a
// computer of its own (tests/support/chromeComputers.mjs), Stagehand's model the stand-in, the bot's reply Mercbot's own
// loop on a provider that answers the steps each test scripts; every call recorded into the test database by Mercbot's
// recorder.

/** A provider's answer: a tool call by its name in the request (the loop's), or the reply's words. */
function answer(step, index) {
  const message = step.tool
    ? { role: "assistant", content: "", tool_calls: [{ id: `call_${index}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args) } }] }
    : { role: "assistant", content: step.text };
  return Response.json({
    id: `r${index}`, object: "chat.completion", created: 1, model: "deepseek-ai/DeepSeek-V4.1-Flash",
    choices: [{ index: 0, message, finish_reason: step.tool ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
  });
}

/**
 * A home of its own with a person and a bot in its private chat, which leads it and has its computer (BOT's), woken on a
 * server of its own; the pages the computer read, by tool; and a turn of the person's message, `steps` the model's.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  // The file's own copy of the database: its people and home stay until the copy goes.
  const stamp = newStamp();
  const [person] = await newPeople({ knex }, ["Wren"], { stamp });
  const { homeId } = await newHome({ knex }, person, { ownerMember: false, name: `Web ${stamp}`, slug: "web", stamp });
  const [bot] = await knex("bots").insert({ made_by: person, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("*");
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const directory = {
    botMaker: async (botId) => (String(botId) === String(bot.id) ? { madeBy: person, workspaceId: homeId, name: bot.name } : null)
  };
  const meter = createMeter({ recorder: createUsageRecorder({ resources, systemContext, directory }) });
  const model = await startStandInModel();
  context.after(() => model.stop());
  const site = await standInSite(context);
  const { server } = await servers(context, { env: { APP_ENV: "test", AI_PREMIUM_PROVIDER: "together", MERCBOT_TEST_AI_URL: model.url } });
  const manager = server("first");
  // What the computer answered each tool that read a page.
  const read = [];
  const computer = {
    ...manager,
    browse: async (...args) => {
      const page = await manager.browse(...args);
      read.push(page);
      return page;
    },
    tabs: async (...args) => {
      const page = await manager.tabs(...args);
      read.push(page);
      return page;
    }
  };
  // The bot's seat in the person's private chat, whose computer is BOT's.
  const seat = Object.freeze({
    id: String(bot.id), workspace_id: homeId, user_id: person, name: bot.name, chat_id: BOT, chat_bot_id: "9",
    chat: Object.freeze({ id: BOT, kind: "private", direct_bot_id: String(bot.id) })
  });
  const asked = "9001";

  /** The person's message's turn: the model answers `steps`, one a call; answers each request body it was sent. */
  async function turn(steps) {
    const sent = [];
    const send = async (_input, init) => {
      sent.push(JSON.parse(init.body));
      return answer(steps[sent.length - 1], sent.length);
    };
    const languageModel = chatModel({
      apiKey: "stand-in", model: "deepseek-ai/DeepSeek-V4.1-Flash", baseURL: "https://provider.invalid/v1",
      fetch: createMeteredFetch({}, "together", { kind: "premium", purpose: "chat" }, send)
    });
    const { tools } = buildTools(turnDoubles({ computer, seat }));
    const timeline = [{ id: asked, kind: "text", role: "user", authorUserId: seat.user_id, body: { text: "Have a look at the site.", authorName: "Wren" } }];
    await meter.track(meteredAs(seat, { asked }), () => generateReply({ ...seat, isBuilder: false, app: null }, timeline, tools, "", "", { languageModel, reasoning: {} }));
    assert.equal(sent.length, steps.length, "the model was asked once for each step");
    return sent;
  }

  const rows = () => knex("usage_events").where({ workspace_id: homeId }).orderBy("id")
    .select("purpose", "kind", "bot_id", "user_id", "chat_id", "chat_kind", "turn_id", "start_key");
  /** A row's path and key, as strings, for exact comparison. */
  const placed = (row) => [row.purpose, row.kind, String(row.bot_id), String(row.user_id), String(row.chat_id), row.chat_kind, String(row.turn_id)];
  const path = (purpose) => [purpose, "premium", seat.id, seat.user_id, BOT, "direct", asked];
  return { site, turn, rows, placed, path, read };
}

/** The text of a request's tool results, each as the loop handed it to the model. */
const toolResults = (body) => body.messages.filter((message) => message.role === "tool")
  .map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join("")));

test("a turn whose bot acts on a page with Stagehand records each step as a browser row of the turn, under the browser steps' key", { skip }, async (context) => {
  const { site, turn, rows, placed, path } = await setup(context);

  await turn([
    { tool: "openWebPage", args: { url: `${site}/login` } },
    { tool: "useWebPage", args: { instruction: "Scroll down to the Sign in button", final: false } },
    { text: "I scrolled down to Sign in." }
  ]);

  const recorded = await rows();
  assert.deepEqual(recorded.map(placed), [path("reply"), path("reply"), path("browser"), path("reply")]);
  const browser = recorded.find((row) => row.purpose === "browser");
  assert.match(browser.start_key, /^mercbot-browser-step-[0-9a-f]{24}$/u);
});

test("a turn whose bot only opens pages and switches tabs writes no browser row: the text it read is in the reply's next call", { skip }, async (context) => {
  const { site, turn, rows, placed, path, read } = await setup(context);

  const sent = await turn([
    { tool: "openWebPage", args: { url: `${site}/long` } },
    { tool: "browserTabs", args: { action: "switch", tab: 1, from: 500 } },
    { text: "It's a long page of numbered lines." }
  ]);

  assert.deepEqual((await rows()).map(placed), [path("reply"), path("reply"), path("reply")], "the reply's own calls, and nothing else");
  assert.equal(read.length, 2, "the page read twice, once by each tool");
  for (const [index, page] of read.entries()) {
    // The long page is far longer than a part: the opening reads its first 8,000 characters, the switch 8,000 from 500.
    assert.deepEqual([page.from, page.text.length], [[0, 8000], [500, 8000]][index], "a part of the page was read");
    const results = toolResults(sent[index + 1]);
    assert.ok(results.at(-1).includes(JSON.stringify(page.text).slice(1, -1)), `the next call has the text the ${["opening", "switch"][index]} read`);
  }
});
