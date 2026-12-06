import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { registerRoutes } from "../../packages/account/src/server/registerRoutes.js";
import { createReports } from "../../packages/account/src/server/reports.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { registeredRoutes } from "../support/routeStandIn.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A home's spending report and its CSV (D-76), through the account's routes (registerRoutes.js): GET
// /api/w/:home/spending answers the report for the days asked, and GET /api/w/:home/spending/export downloads the same
// days as a CSV file named for them. Owners and admins read the whole home, a member their own use (D-73). The totals
// are the test's own home's, on its own clock (the 20th of December 2026).

const MANAGES = ["workspace.settings.update"];
const NOW = new Date("2026-12-20T12:00:00Z");
const RANGE = { from: "2026-12-01", to: "2026-12-02" };

/** A home of its own, with its owner and Hana, a member, and two days of totals; the account's spending routes on them. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const person = async (name) => {
    const [row] = await knex("users")
      .insert({ auth_provider: "test", auth_provider_user_sid: `sr-${name}-${stamp}`, email: `sr-${name}-${stamp}@example.com`, username: `sr${name}${stamp}`, display_name: name })
      .returning("id");
    cleanup.after(() => knex("users").where({ id: row.id }).del());
    return String(row.id);
  };
  const ownerId = await person("Olive");
  const hanaId = await person("Hana");
  const [home] = await knex("workspaces").insert({ slug: `sr-${stamp}`, name: `Spending ${stamp}`, owner_user_id: ownerId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  cleanup.after(() => knex("usage_daily").where({ workspace_id: homeId }).del());
  await knex.raw("select mercbot_usage_daily_partition(?::date)", ["2026-12-01"]);
  // Hana's AI on the 1st (the premium and the economy AI, one "AI" line), and Pip's computer on its own on the 2nd.
  await knex("usage_daily").insert([
    { workspace_id: homeId, day: "2026-12-01", bot_id: 1, user_id: hanaId, kind: "premium", bot_name: "Pip", calls: 2, cost_nano: 1_500_000_000 },
    { workspace_id: homeId, day: "2026-12-01", bot_id: 1, user_id: hanaId, kind: "economy", bot_name: "Pip", calls: 1, cost_nano: 250_000_000 },
    { workspace_id: homeId, day: "2026-12-02", bot_id: 1, user_id: 0, kind: "computer", bot_name: "Pip", seconds: 600, cost_nano: 100_000_000 }
  ]);
  const { features, profiles } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const spending = createReports({ resources, systemContext, profiles, now: () => NOW });
  const routes = registeredRoutes((http) => registerRoutes(http, { account: null, spending, uploads: null, track: null, media: null }));
  // A request in the home, as JSKIT fills it before the handler runs.
  const asking = (userId, permissions, query) => ({ workspace: { id: homeId }, user: { id: userId }, permissions, query });
  return { routes, hanaId, owner: (query) => asking(ownerId, MANAGES, query), hana: (query) => asking(hanaId, [], query) };
}

/** A route's answer: its status, headers and body, a stream read to its end as text. */
async function called(route, request) {
  const answer = { status: 200, headers: {} };
  const reply = {
    code(status) {
      answer.status = status;
      return reply;
    },
    header(name, value) {
      answer.headers[name] = value;
      return reply;
    },
    send(body) {
      answer.body = body;
      return reply;
    }
  };
  await route.handler(request, reply);
  if (typeof answer.body?.pipe === "function") {
    let text = "";
    for await (const chunk of answer.body) text += chunk;
    answer.body = text;
  }
  return answer;
}

test("the spending routes are the home's: signed in, in the home", async (context) => {
  const { routes } = await setup(context);
  for (const path of ["/api/w/:workspaceSlug/spending", "/api/w/:workspaceSlug/spending/export"]) {
    const { meta } = routes.get(`GET ${path}`);
    assert.deepEqual([meta.auth, meta.contextPolicy], ["required", "required"], path);
  }
});

test("GET spending answers the report for the days asked: the whole home for its owner, a member's own use for them", async (context) => {
  const { routes, hanaId, owner, hana } = await setup(context);
  const route = routes.get("GET /api/w/:workspaceSlug/spending");
  const whole = await called(route, owner(RANGE));
  assert.equal(whole.status, 200);
  const { byKind, ...rest } = whole.body;
  assert.deepEqual(rest, {
    scope: "home",
    from: "2026-12-01",
    to: "2026-12-02",
    daysKept: true,
    totalNano: 1_850_000_000,
    // No call's cost is unknown here (D-272).
    unknownCalls: 0,
    byDay: [{ day: "2026-12-01", spentNano: 1_750_000_000, unknownCalls: 0 }, { day: "2026-12-02", spentNano: 100_000_000, unknownCalls: 0 }],
    byBot: [{ botId: "1", name: "Pip", spentNano: 1_850_000_000, calls: 3, unknownCalls: 0 }],
    byPerson: [
      { userId: hanaId, name: "Hana", spentNano: 1_750_000_000, calls: 3, unknownCalls: 0 },
      { userId: null, name: "", spentNano: 100_000_000, calls: 0, unknownCalls: 0 }
    ]
  });
  assert.deepEqual(byKind.map((line) => [line.name, line.spentNano, line.calls, line.seconds]).sort(), [
    ["AI", 1_750_000_000, 3, 0],
    ["Computer time", 100_000_000, 0, 600]
  ]);
  const own = await called(route, hana(RANGE));
  assert.deepEqual([own.body.scope, own.body.totalNano, own.body.byPerson], ["own", 1_750_000_000, []]);
});

test("GET spending/export downloads the days asked as a CSV file named for them, a line per day, bot, person and kind", async (context) => {
  const { routes, owner } = await setup(context);
  const answer = await called(routes.get("GET /api/w/:workspaceSlug/spending/export"), owner(RANGE));
  assert.deepEqual({ status: answer.status, headers: answer.headers }, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="mercbot-spending-2026-12-01-to-2026-12-02.csv"'
    }
  });
  assert.equal(answer.body, [
    "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost",
    "2026-12-01,Pip,Hana,AI,3,0,0,1.75,0",
    "2026-12-02,Pip,Bots' own work,Computer time,0,0,600,0.1,0",
    ""
  ].join("\r\n"));
});

test("an export for days that aren't dates is refused 400 in words, with no file", async (context) => {
  const { routes, owner } = await setup(context);
  const answer = await called(routes.get("GET /api/w/:workspaceSlug/spending/export"), owner({ from: "2026-13-01", to: "2026-12-02" }));
  assert.deepEqual(answer, {
    status: 400,
    headers: {},
    body: { error: "Choose the days as YYYY-MM-DD.", code: "report_range_invalid", params: {} }
  });
});
