import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// calendar_events over more than one connected calendar account (calendarTools.js): the bot is told to name each account
// it checked and answer in a section for each, the zone named once; and when one of them had more events than a read
// takes, that the list ends early. Google's API is a stand-in answering each account (by its token) as Google does.

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });

const ONE_ZONE =
  "Times are in the person's own zone, named in sayTimesAs; never ask which time zone they mean, even when their browser or an account says UTC.";
// Accounts are named in words, never by their address (the owner, 20 Dec 2026: fewer addresses on screen).
const NAME_ACCOUNTS =
  "Name each account in words, by whose it is and its app (your Google calendar, which the home shares; Ana's Outlook calendar; the home's Gmail Sam connected), never by its address: show an address only when the person asks for it, or when two accounts would otherwise read the same, and then only as much of it as tells them apart. Addresses are for the tools' account field, not for your answer.";
const SEVERAL_CALENDARS =
  `Start with one line naming each calendar account you checked. ${NAME_ACCOUNTS} Then answer in one section per account, headed with its name, with times as given, naming the zone once in the words of sayTimesAs (e.g. all times Perth time). Say you changed nothing in any of them. Two accounts showing the same shared events is normal; don't question their labels because of it.`;
const INCOMPLETE =
  "Some calendar had more events in that stretch than could be read, so the list ends early: say so plainly, never call a time free or say an event isn't there because of it, and offer to look at a shorter stretch.";

/** The turn's tools with Pat's and the family's Google Calendars connected, account 1's token "pat", account 2's "fam". */
function calendarTools() {
  const integrations = {
    reachableAccounts: async () => [
      { id: "1", pluginId: "google-calendar", name: "", label: "pat@example.com", status: "connected" },
      { id: "2", pluginId: "google-calendar", name: "", label: "fam@example.com", status: "connected" }
    ],
    connections: { accessToken: async (accountId) => accessOf(accountId === "1" ? "pat" : "fam") }
  };
  return buildTools(turnDoubles({ approvals: {}, computer: null, integrations, seat: SEAT })).tools;
}

/** Google's calendar API for both accounts: one primary calendar each, with one event; `more` names the accounts whose events have a further page. */
function googleFor(context, { more = [] } = {}) {
  const tokenOf = (request) => String(request.headers.authorization || "").replace("Bearer ", "");
  routeFetch(context, {
    "/calendarList": (_url, request) => Response.json({ items: [{ id: "primary", summary: tokenOf(request), primary: true, timeZone: "Australia/Perth" }] }),
    "/calendars/primary/events": (_url, request) => {
      const token = tokenOf(request);
      return Response.json({
        items: [{ id: `${token}-1`, summary: `${token} standup`, start: { dateTime: "2026-11-04T09:00:00+08:00" }, end: { dateTime: "2026-11-04T09:15:00+08:00" } }],
        ...(more.includes(token) ? { nextPageToken: "more" } : {})
      });
    }
  }, {
    otherwise: (_url, { url }) => {
      throw new Error(`The test's Google stand-in has no ${url}`);
    }
  });
}

test("calendar_events over two accounts says to name each and answer a section per account, the zone named once", async (context) => {
  googleFor(context);
  const read = await calendarTools().calendarEvents.execute({ acknowledgement: "", from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Australia/Perth" });
  assert.equal(read.calendars.length, 2);
  assert.equal(read.howToAnswer, `${SEVERAL_CALENDARS} ${ONE_ZONE}`);
});

test("calendar_events over two accounts, one with more events than a read takes, says the list ends early", async (context) => {
  googleFor(context, { more: ["fam"] });
  const read = await calendarTools().calendarEvents.execute({ acknowledgement: "", from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Australia/Perth" });
  assert.equal(read.howToAnswer, `${SEVERAL_CALENDARS} ${ONE_ZONE} ${INCOMPLETE}`);
});

test("calendar_events over one account says only that times are in the person's zone", async (context) => {
  googleFor(context);
  const read = await calendarTools().calendarEvents.execute({
    acknowledgement: "", from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Australia/Perth", account: "pat@example.com"
  });
  assert.equal(read.calendars.length, 1);
  assert.equal(read.howToAnswer, ONE_ZONE);
});
