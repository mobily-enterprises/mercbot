import assert from "node:assert/strict";
import test from "node:test";
import { REASONING, chatModel, createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";

// One shared start for every home and person (D-274): a provider's prompt cache is shared across its fleet and matches
// a prompt's rendered tokens from their start, so whatever of the home, the person, the bot or the chat comes first
// makes the whole request new to it. Each request is the body Mercbot sends its provider (the OpenAI-style client every
// bot's reply goes through, with a reply's own reasoning), rendered as DeepSeek V4.1's chat template orders it: the
// first system text, the tools, then the messages. Two homes' bots from the same template, with different names,
// people, additions, knowledge, time zones and connected apps, share Mercbot's instructions, every tool both
// offer word for word, and the template's text; what's theirs comes after. No model is called.

const LONGHAND = LIBRARY.get("blog-article-desk");
const PERSON = { goalOperations: {}, inbox: async () => [] };

/** A tool only this bot has, as a bot with searched knowledge has search_knowledge (botKnowledge.js toolsFor, D-107). */
const searchKnowledge = createTool(Object.freeze({
  id: "search_knowledge",
  description: "Search what you know that's too long to keep in mind.",
  inputSchema: z.object({ words: z.string() }),
  execute: async () => ({ found: "" })
}));

// Two homes, each with its own person and its own bot from the Longhand template; the third is the second as a new home
// is, with nothing of its own among its tools.
const HOMES = Object.freeze({
  first: {
    home: { id: "11", name: "Rossi family" },
    person: { id: "12", name: "Ottavia" },
    bot: { id: "13", name: "Inkwell", additions: "", knowledge: null },
    chat: { id: "14", kind: "private", timeZone: "Europe/Rome" },
    switches: { skip: {}, removed: [], connected: [] },
    knowledgeTools: {}
  },
  second: {
    home: { id: "21", name: "Lee's Bakery" },
    person: { id: "22", name: "Leeroy" },
    bot: {
      id: "23",
      name: "Quill",
      additions: "Write in Australian English.",
      knowledge: { inMind: [{ id: "1", title: "Opening hours", text: "We open at 7." }], searched: [{ id: "2", title: "Recipes", chars: 400000 }] }
    },
    chat: { id: "24", kind: "private", timeZone: "Australia/Perth" },
    // The home connected Sedna, whose tools only it has, and its bot searches what it knows.
    switches: { skip: {}, removed: [], connected: ["sedna"] },
    knowledgeTools: { searchKnowledge }
  }
});
const NEW_HOME = Object.freeze({
  ...HOMES.second,
  bot: { ...HOMES.second.bot, knowledge: { inMind: HOMES.second.bot.knowledge.inMind, searched: [] } },
  switches: HOMES.first.switches,
  knowledgeTools: {}
});
const THEIRS = ["Inkwell", "Quill", "Australian English", "Opening hours", "Rossi family", "Lee's Bakery", "Ottavia", "Leeroy", "Europe/Rome", "Australia/Perth"];

/** The request body a bot's reply in its own chat sends its provider, for one home. */
async function requestOf({ home, person, bot, chat, switches, knowledgeTools }) {
  const seat = {
    id: bot.id, workspace_id: home.id, name: bot.name, made_by: person.id, additions: bot.additions, library_template: LONGHAND.slug,
    user_id: person.id, chat_id: chat.id, chat_bot_id: `${chat.id}0`, chat: { id: chat.id, kind: chat.kind }
  };
  const { tools } = buildTools(turnDoubles({
    ...PERSON,
    seat,
    isBuilder: false,
    leadsChat: true,
    toolSwitches: switches,
    knowledgeTools,
    files: { shell: { available: () => true } },
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat, turn: { remembers: true, tells: true, timeZone: chat.timeZone }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: true, home: home.name }, withoutSecrets: async (text) => text })
  }));
  const bodies = [];
  const languageModel = chatModel({
    apiKey: "stand-in",
    model: "deepseek-ai/DeepSeek-V4.1-Flash",
    baseURL: "https://provider.invalid/v1",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({
        id: "1", object: "chat.completion", created: 0, model: "deepseek-ai/DeepSeek-V4.1-Flash",
        choices: [{ index: 0, message: { role: "assistant", content: "Done." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      });
    }
  });
  const template = { source: "library", slug: LONGHAND.slug, tag: LONGHAND.tag, name: LONGHAND.name, instructions: LONGHAND.instructions, skills: LONGHAND.skills };
  const asked = [{ id: "1", kind: "text", role: "user", authorUserId: person.id, body: { text: "Draft an article on running shoes.", authorName: person.name } }];
  const state = `Current state, from the system:\n- Their time zone: ${chat.timeZone}.\n- The home: ${home.name}.`;
  await generateReply({ ...seat, isBuilder: false, template, knowledge: bot.knowledge, app: null }, asked, tools, state, "", { languageModel, reasoning: REASONING.on });
  return bodies[0];
}

/** The tools of a request, each as its provider is given it. */
const toolJson = (body) => body.tools.map((tool) => JSON.stringify(tool.function));

test("two homes' bots of the same template start their requests with the same instructions and tools, each home's own after them", async () => {
  const [first, second] = [await requestOf(HOMES.first), await requestOf(HOMES.second)];
  const difference = firstDifference(first, second);
  // The second home's own tools (Sedna's) and its bot's (searching its knowledge), which the first doesn't offer.
  const own = toolJson(second).filter((tool) => !toolJson(first).includes(tool)).map((tool) => JSON.parse(tool).name);
  assert.deepEqual(
    own,
    ["sednaMessages", "sednaLists", "sednaAttachments", "sednaDraft", "sednaMail", "sednaSort", "sednaAssign", "sednaContacts", "searchKnowledge"],
    "the second home (Sedna's tools) and its bot (searching its knowledge) have tools of their own"
  );
  const before = toolJson(second).findIndex((tool) => own.includes(JSON.parse(tool).name));
  const firstOwn = JSON.parse(toolJson(second)[before]).name;
  const parts = renderedParts(second);
  const through = parts.findIndex((part) => part.label === `tool ${firstOwn}`);
  assert.equal(
    `${difference.shared >= parts.slice(0, through).map((part) => part.text).join("").length} ${difference.right}`,
    `true tool ${firstOwn}`,
    `the requests share Mercbot's instructions and the ${before} tools every home has, up to the second home's own, but the ` +
      `first home's ${difference.left} and the second's ${difference.right} differ at character ${difference.shared}`
  );
  const everyHomes = toolJson(first).filter((tool) => toolJson(second).includes(tool)).length;
  assert.equal(before, everyHomes, "every tool both homes have comes before the second home's own");
  assert.deepEqual(toolJson(second).slice(0, before), toolJson(first).slice(0, before), "the same tools first, in one order");
  for (const name of own) assert.ok(toolJson(second).findIndex((tool) => JSON.parse(tool).name === name) >= before, `${name} comes after them`);
  for (const mine of THEIRS) assert.ok(!difference.sharedText.includes(mine), `nothing of either home, person or bot in the shared start: ${mine}`);
});

test("two homes' bots of the same template with the same tools share the template's text too, before anything of either", async () => {
  const [first, second] = [await requestOf(HOMES.first), await requestOf(NEW_HOME)];
  assert.deepEqual(toolJson(second), toolJson(first), "the same tools");
  const difference = firstDifference(first, second);
  assert.ok(
    difference.sharedText.includes(LONGHAND.instructions),
    `the template's text is in the shared start, but the first home's ${difference.left} and the second's ${difference.right} differ first`
  );
  for (const own of THEIRS) assert.ok(!difference.sharedText.includes(own), `nothing of either home, person or bot in the shared start: ${own}`);
});
test("everything a bot is told is still in its request: its name, additions, knowledge and template, after the shared start", async () => {
  const body = await requestOf(HOMES.second);
  const words = renderedParts(body).map((part) => part.text).join("");
  for (const told of ["Quill", "Write in Australian English.", "We open at 7.", "«Recipes»", LONGHAND.instructions, "Draft an article on running shoes."]) {
    assert.ok(words.includes(told), `the request says it: ${told}`);
  }
  assert.ok(!body.messages[0].content.includes("Quill"), "the bot's name isn't in the system text, which comes before the tools");
});
