import assert from "node:assert/strict";
import test from "node:test";
import { createIcsCredentials } from "../../packages/integrations/src/server/icsCredentials.js";

// Connecting a calendar feed (D-260): its link is read once before it's kept, following up to 3 https redirects (a
// published feed often answers from another address), as reading it does (icsApps.js). A stand-in answers as the feed's
// servers do, each request kept; nothing reaches the network.
const CALENDAR = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Club\r\nEND:VCALENDAR\r\n";

/** The feed's servers: an address to [status, body, headers]; anything else is 404. Each address asked is kept. */
function feed(routes) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    const [status, body = "", headers = {}] = routes[String(url)] || [404];
    return new Response([301, 302, 303, 307, 308].includes(status) ? null : body, { status, headers });
  };
  return { asked, fetch };
}

const checked = (routes, link = "https://cal.example/club.ics") => {
  const servers = feed(routes);
  const kind = createIcsCredentials({ fetch: servers.fetch });
  return { servers, answer: kind.check({ values: kind.normalize({ link }), access: {} }) };
};

test("a feed whose link redirects connects, the next address asked through the same public-address fetch", async () => {
  const { servers, answer } = checked({
    "https://cal.example/club.ics": [302, "", { location: "/feeds/club.ics" }],
    "https://cal.example/feeds/club.ics": [301, "", { location: "https://cdn.example/club.ics" }],
    "https://cdn.example/club.ics": [200, CALENDAR]
  });
  assert.deepEqual(await answer, { label: "Club", matched: [], unmatched: [], more: false });
  assert.deepEqual(servers.asked, ["https://cal.example/club.ics", "https://cal.example/feeds/club.ics", "https://cdn.example/club.ics"]);
});

test("a feed whose link redirects to http, or to an address with a password, is refused in words, nothing asked there", async () => {
  for (const location of ["http://cal.example/club.ics", "https://pat:pw@cal.example/club.ics"]) {
    const { servers, answer } = checked({ "https://cal.example/club.ics": [307, "", { location }] });
    await assert.rejects(answer, {
      code: "integrations_feed_unreadable",
      message: "The calendar's link sends Mercbot to an address that isn't https, so it isn't followed: check the link where it's published."
    }, location);
    assert.deepEqual(servers.asked, ["https://cal.example/club.ics"], location);
  }
});

test("a feed whose link redirects a fourth time is refused in words", async () => {
  const hop = (n) => `https://cal.example/${n}.ics`;
  const { servers, answer } = checked({
    [hop(0)]: [302, "", { location: hop(1) }],
    [hop(1)]: [302, "", { location: hop(2) }],
    [hop(2)]: [302, "", { location: hop(3) }],
    [hop(3)]: [302, "", { location: hop(4) }],
    [hop(4)]: [200, CALENDAR]
  }, hop(0));
  await assert.rejects(answer, {
    code: "integrations_feed_unreadable",
    message: "The calendar's link sends Mercbot on more than 3 times: check the link where it's published."
  });
  assert.deepEqual(servers.asked, [hop(0), hop(1), hop(2), hop(3)]);
});
