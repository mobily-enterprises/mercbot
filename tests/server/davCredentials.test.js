import assert from "node:assert/strict";
import test from "node:test";
import { CREDENTIALS_REFUSED } from "../../packages/integrations/src/server/credentials.js";
import { cappedFetch, createDavCredentials, davServer } from "../../packages/integrations/src/server/davCredentials.js";

// CalDAV and CardDAV sign-in (plan item 12): a server address, a username and an app password, checked with the server
// before anything is kept: the server found from its well-known address, the person's principal and their home, which is
// kept with the credentials and is the address the key is for. A stand-in answers as a DAV server does, each request kept.

const multistatus = (href, prop) => `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;

/** A DAV server: "METHOD url" to [status, body, headers]; anything else is 404. */
function server(routes) {
  const asked = [];
  const fetch = async (url, init = {}) => {
    asked.push({ method: init.method || "GET", url: String(url), auth: new Headers(init.headers).get("authorization") });
    const [status, body = "", headers = {}] = routes[`${init.method || "GET"} ${url}`] || [404];
    return new Response(status === 301 ? null : body, { status, headers: { "content-type": "application/xml", ...headers } });
  };
  return { asked, fetch };
}

const FASTMAIL = {
  "PROPFIND https://dav.example/.well-known/caldav": [301, "", { location: "/dav/" }],
  "PROPFIND https://dav.example/dav/": [207, multistatus("/dav/", "<d:current-user-principal><d:href>/dav/principals/pat/</d:href></d:current-user-principal>")],
  "PROPFIND https://dav.example/dav/principals/pat/": [207, multistatus("/dav/principals/pat/", "<c:calendar-home-set><d:href>/dav/calendars/pat/</d:href></c:calendar-home-set>")]
};

test("a server is an https address, from a bare domain or a whole address; plain http and addresses with a password are refused", () => {
  assert.equal(davServer("fastmail.com"), "https://fastmail.com/");
  assert.equal(davServer(" https://caldav.icloud.com "), "https://caldav.icloud.com/");
  assert.equal(davServer("https://cloud.example/remote.php/dav"), "https://cloud.example/remote.php/dav/");
  for (const typed of ["http://dav.example", "https://pat:secret@dav.example", "", "ftp://dav.example"]) {
    assert.throws(() => davServer(typed), {
      statusCode: 400,
      code: "integrations_dav_server_invalid",
      message: "Give the server's address: a domain such as fastmail.com, or an address starting with https://."
    }, typed);
  }
});

test("the check finds the person's calendar home and keeps it; the key is the credentials, made with no request", async () => {
  const { asked, fetch } = server(FASTMAIL);
  const kind = createDavCredentials({ service: "caldav", fetch });
  const values = kind.normalize({ server: "dav.example", username: " pat@dav.example ", password: "app-password" });
  const minted = await kind.mint(values);
  assert.equal(minted.access, `Basic ${Buffer.from("pat@dav.example:app-password").toString("base64")}`);
  assert.equal(asked.length, 0, "making the key asks nothing");

  const checked = await kind.check({ values, access: { token: minted.access, fetch } });
  assert.equal(checked.label, "pat@dav.example at dav.example");
  assert.equal(checked.values.home, "https://dav.example/dav/calendars/pat/");
  assert.equal(kind.api(checked.values), "https://dav.example/dav/calendars/pat/");
  // Found from the well-known address, then the principal, then its home: each request with the credentials.
  assert.deepEqual(asked, [
    { method: "PROPFIND", url: "https://dav.example/.well-known/caldav", auth: minted.access },
    { method: "PROPFIND", url: "https://dav.example/dav/", auth: minted.access },
    { method: "PROPFIND", url: "https://dav.example/dav/principals/pat/", auth: minted.access }
  ]);
});

test("credentials the server turns down are refused in words; a server that isn't one, or isn't on the internet, says so", async () => {
  const refused = server({ ...FASTMAIL, "PROPFIND https://dav.example/dav/": [401, ""] });
  const kind = createDavCredentials({ service: "caldav", fetch: refused.fetch });
  const values = kind.normalize({ server: "dav.example", username: "pat", password: "wrong" });
  await assert.rejects(kind.check({ values, access: { token: (await kind.mint(values)).access, fetch: refused.fetch } }), {
    code: CREDENTIALS_REFUSED,
    message: "dav.example didn't take that username and password. Use an app password if the service makes them (iCloud and Fastmail do)."
  });

  const nothing = server({});
  await assert.rejects(createDavCredentials({ service: "carddav", fetch: nothing.fetch }).check({ values, access: { token: "Basic x", fetch: nothing.fetch } }), {
    code: "integrations_dav_not_found",
    message: "dav.example didn't answer as a CardDAV server for address books. Check the server's address (your provider's help names it)."
  });

  // The real way out: a private address is never connected to.
  const inside = createDavCredentials({ service: "caldav" });
  const local = inside.normalize({ server: "https://10.0.0.1/", username: "pat", password: "x" });
  await assert.rejects(inside.check({ values: local, access: { token: "Basic x" } }), {
    code: "integrations_dav_not_public",
    message: "10.0.0.1 isn't an address on the internet, so Mercbot doesn't connect to it."
  });
});

test("an answer past 8 MB fails when read, saying so, rather than being held whole", async () => {
  const MB = 1024 * 1024;
  const big = cappedFetch(async () => new Response("x".repeat(8 * MB + 1)));
  await assert.rejects((await big("https://dav.example/")).text(), { message: "dav.example sent more than 8 MB in one answer" });
  const whole = cappedFetch(async () => new Response("x".repeat(8 * MB)));
  assert.equal((await (await whole("https://dav.example/")).text()).length, 8 * MB, "8 MB itself is read whole");
});

test("a person's server is reached over https only, each request within a time limit: a redirect to http never gets the password", async () => {
  const sent = [];
  const via = cappedFetch(async (url, init) => {
    sent.push({ url: String(url), signal: init?.signal });
    return new Response("ok");
  });
  await assert.rejects(via("http://dav.example/.well-known/caldav", { headers: { authorization: "Basic x" } }), {
    code: "integrations_dav_not_https",
    message: "dav.example named a plain http address, so Mercbot sends it nothing: the server must use https."
  });
  assert.deepEqual(sent, [], "nothing was sent");
  await via("https://dav.example/");
  assert.ok(sent[0].signal instanceof AbortSignal, "a request no one gave a limit gets one, so a server that never answers ends it");
  const own = new AbortController();
  await via("https://dav.example/", { signal: own.signal });
  assert.equal(sent[1].signal, own.signal, "a caller's own limit is kept");
});
