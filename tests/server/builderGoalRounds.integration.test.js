import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// The Builder making apps in its own one-to-one chat has its role's tools alone (botTurns.js buildsApps), and so does a
// round of a goal the person opened there, which carries the same building on (botReplies.js personsTurn), so a long
// build's rounds stay within the model's 128 tools (D-42). Against the disposable test database, with a scripted reply
// standing in for the model.
test("a round of a goal in a Builder's own chat has the Builder's building tools, as the person's own turn there does", async (context) => {
  const home = { builder: null };
  const offered = [];
  const kit = await startChatTurns(context, {
    apps: { apps: { builder: async () => ({ id: home.builder, name: "Max" }) } },
    reply: async (_bot, _history, tools, _state, prompt) => {
      offered.push({ round: Boolean(prompt), mail: "searchEmail" in tools, computer: "openWebPage" in tools });
      if (!prompt) {
        await tools.createGoal.execute({ objective: "Make the recipes app." });
        return { text: "I'll make it.", transcript: [] };
      }
      await tools.updateGoal.execute({ action: "complete" });
      return { text: "Made.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  // Ada is the home's main bot; Max, a bot of its own, its Builder.
  const [ada, max] = await botsOf(kit, homeId, pat, ["Ada", "Max"]);
  await kit.knex("bots").where({ id: ada }).update({ is_main: true });
  home.builder = max;
  const as = memberOptions({ userId: pat, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const { chat } = await kit.chats.direct(max, as);
  // Its welcome over: the welcome's turns are the Builder's other turns, which lead the chat with its computer.
  await kit.knex("conversations").where({ id: chat.id }).update({ onboarding_step: null });
  const sent = await kit.turns.chat.sendMessage(chat.id, { text: "Make me a recipes app.", clientId: `b-${Date.now()}` }, as);
  await kit.turns.chat.reply(chat.id, { afterMessageId: sent.messages[0].id }, undefined, as);
  await kit.drain(10000);

  assert.deepEqual(offered, [
    { round: false, mail: false, computer: false },
    { round: true, mail: false, computer: false }
  ], "the person's own turn, then the goal's one round, each with the building tools alone: no mail, no computer");
});
