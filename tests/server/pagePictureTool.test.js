import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// A page the computer couldn't picture because it hadn't drawn yet (D-154, 2026-12-07) shows nothing under the reply,
// and the bot is told in words, so it never says it has shown it. The computer is a stand-in: /drawn is pictured,
// /loading answers as a page that drew nothing in time does (pagePicture.js).

const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } });
const SITE = "https://late.example";
const STILL_LOADING = "The page is still loading, so no picture of it is shown under your reply: don't say you've shown it.";

function turn() {
  const computer = {
    browse: async (_computerId, url) => url.endsWith("/loading")
      ? { url, status: 200, title: "Loading", text: "", screenshot: null, stillLoading: true }
      : { url, status: 200, title: "Drawn", text: "Sign in", screenshot: "9-0000000000000001.jpg" },
    tabs: async () => ({ url: `${SITE}/loading`, title: "Loading", text: "", screenshot: null, stillLoading: true, tabs: [] }),
    act: async () => ({ success: true, message: "Clicked.", url: `${SITE}/loading`, title: "Loading", screenshot: null, stillLoading: true }),
    status: async () => null
  };
  const run = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer, seat: SEAT }));
  const shown = async () => {
    await run.finish();
    return run.after.find((message) => message.kind === "screenshots")?.body.images.map((image) => image.caption) || [];
  };
  return { tools: run.tools, shown };
}

test("a page still loading is told to the bot in words, and only the pages pictured are under the reply", async () => {
  const { tools, shown } = turn();
  const loading = await tools.openWebPage.execute({ url: `${SITE}/loading` });
  assert.equal(loading.picture, STILL_LOADING);
  const drawn = await tools.openWebPage.execute({ url: `${SITE}/drawn` });
  assert.equal(drawn.picture, undefined, "a page pictured says nothing of it");
  assert.deepEqual(await shown(), ["Drawn"]);
});

test("a tab switched to that is still loading is told to the bot in words", async () => {
  const { tools } = turn();
  const switched = await tools.browserTabs.execute({ action: "switch", tab: 1 });
  assert.equal(switched.picture, STILL_LOADING);
});

test("a step that leaves a page still loading is told to the bot in words", async () => {
  const { tools } = turn();
  const stepped = await tools.useWebPage.execute({ instruction: "click Sign in" });
  assert.equal(stepped.picture, STILL_LOADING);
});
