// A stand-in for a CalDAV and CardDAV server, as the account's fetch reaches it: a calendar home with calendars, each holding
// iCalendar objects with versions (etags), answering the requests tsdav makes (PROPFIND, REPORT sync-collection,
// calendar-multiget and calendar-query) and the object reads and writes (GET, PUT and DELETE: 404 for an object it
// doesn't hold, and 412 for an If-Match that isn't the object's version, or names one it no longer holds, as a server
// answers), every request kept. `changes` is what a sync-collection from a token
// answers: the objects changed or gone since it. An object is written only in a calendar or an address book, as a
// server refuses one anywhere else (403). `state.fail` makes the server fail: every request, or one method's
// (`method`), or one REPORT's (`report`, a word of its body), answered `status`, or never answered (`error`, thrown as the account's fetch throws for a server down or silent).

const ORIGIN = "https://dav.example";
const MULTISTATUS = Object.freeze({ status: 207, headers: { "content-type": "application/xml; charset=utf-8" } });
export const DAV_HOME = `${ORIGIN}/cal/pat/`;

const xml = (responses, extra = "") => `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:a="http://apple.com/ns/ical/">${responses.join("")}${extra}</d:multistatus>`;
const response = (href, props, status = "HTTP/1.1 200 OK") =>
  `<d:response><d:href>${href}</d:href>${props === null ? `<d:status>${status}</d:status>` : `<d:propstat><d:prop>${props}</d:prop><d:status>${status}</d:status></d:propstat>`}</d:response>`;
const escapeXml = (text) => String(text).replace(/&/gu, "&amp;").replace(/</gu, "&lt;");

/**
 * @param {{ calendars?: Array<{ path: string, name: string, colour?: string, components?: string[] }>, books?: Array<{ path: string, name: string }> }} [options]
 */
export function fakeDav({ calendars = [{ path: "family/", name: "Family", colour: "#0B8043FF" }], books = [] } = {}) {
  const asked = [];
  const objects = new Map();
  // The collections an object may be written in, as a server has them: a calendar or an address book, never the home.
  const collections = new Set([...calendars, ...books].map((entry) => `/cal/pat/${entry.path}`));
  let version = 1;
  const state = { token: "tok-1", changes: [], refuseToken: "", failToken: "", fail: null };

  const put = (path, data) => {
    const etag = `"v${version++}"`;
    objects.set(`${ORIGIN}${path}`, { data, etag });
    return etag;
  };

  async function fetch(url, init = {}) {
    const method = init.method || "GET";
    const body = String(init.body || "");
    const href = String(url);
    asked.push({ method, url: href, auth: new Headers(init.headers).get("authorization"), ifMatch: new Headers(init.headers).get("if-match"), body });
    if (!href.startsWith(ORIGIN)) return new Response("", { status: 599 });
    const { fail } = state;
    if (fail && (!fail.method || fail.method === method) && (!fail.report || body.includes(fail.report))) {
      if (fail.error) throw fail.error;
      return new Response("", { status: fail.status });
    }
    const path = href.slice(ORIGIN.length);
    if (method === "PROPFIND" && href === DAV_HOME) {
      const listed = calendars.map((calendar) => response(`/cal/pat/${calendar.path}`,
        `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${calendar.name}</d:displayname>` +
          (calendar.colour ? `<a:calendar-color>${calendar.colour}</a:calendar-color>` : "") +
          `<c:supported-calendar-component-set>${(calendar.components || ["VEVENT"]).map((name) => `<c:comp name="${name}"/>`).join("")}</c:supported-calendar-component-set>`));
      const addressBooks = books.map((book) => response(`/cal/pat/${book.path}`,
        `<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>${book.name}</d:displayname>`));
      return new Response(xml([response("/cal/pat/", "<d:resourcetype><d:collection/></d:resourcetype>"), ...listed, ...addressBooks]), MULTISTATUS);
    }
    if (method === "PROPFIND") return new Response(xml([response(path, "<d:supported-report-set/>")]), MULTISTATUS);
    if (method === "REPORT" && body.includes("sync-collection")) {
      const since = /<d?:?sync-token>([^<]*)</u.exec(body)?.[1] || "";
      if (since && since === state.refuseToken) return new Response(xml([response(path, null, "HTTP/1.1 403 Forbidden")]), MULTISTATUS);
      if (since && since === state.failToken) return new Response(xml([response(path, null, "HTTP/1.1 500 Internal Server Error")]), MULTISTATUS);
      const collection = href;
      const members = since
        ? state.changes
        : [...objects.keys()].filter((key) => key.startsWith(collection) && key !== collection).map((key) => ({ href: key }));
      const rows = members.map((member) => (member.gone
        ? response(member.href.slice(ORIGIN.length), null, "HTTP/1.1 404 Not Found")
        : response(member.href.slice(ORIGIN.length), `<d:getetag>${objects.get(member.href)?.etag || ""}</d:getetag>`)));
      return new Response(xml(rows, `<d:sync-token>${state.token}</d:sync-token>`), MULTISTATUS);
    }
    if (method === "REPORT" && body.includes("addressbook-multiget")) {
      const wanted = [...body.matchAll(/<d?:?href>([^<]+)</gu)].map((match) => new URL(match[1], ORIGIN).href);
      const rows = wanted.filter((key) => objects.has(key)).map((key) =>
        response(key.slice(ORIGIN.length), `<d:getetag>${objects.get(key).etag}</d:getetag><card:address-data>${escapeXml(objects.get(key).data)}</card:address-data>`));
      return new Response(xml(rows), MULTISTATUS);
    }
    if (method === "REPORT" && body.includes("addressbook-query")) {
      const words = (/<card:text-match[^>]*>([^<]*)</u.exec(body)?.[1] || "").toLowerCase();
      const rows = [...objects.keys()].filter((key) => key.startsWith(href) && (/\nFN:([^\r\n]*)/u.exec(objects.get(key).data)?.[1] || "").toLowerCase().includes(words))
        .map((key) => response(key.slice(ORIGIN.length), `<d:getetag>${objects.get(key).etag}</d:getetag><card:address-data>${escapeXml(objects.get(key).data)}</card:address-data>`));
      return new Response(xml(rows), MULTISTATUS);
    }
    if (method === "REPORT" && body.includes("calendar-multiget")) {
      const wanted = [...body.matchAll(/<d?:?href>([^<]+)</gu)].map((match) => new URL(match[1], ORIGIN).href);
      const rows = wanted.filter((key) => objects.has(key)).map((key) =>
        response(key.slice(ORIGIN.length), `<d:getetag>${objects.get(key).etag}</d:getetag><c:calendar-data>${escapeXml(objects.get(key).data)}</c:calendar-data>`));
      return new Response(xml(rows), MULTISTATUS);
    }
    if (method === "REPORT" && body.includes("calendar-query")) {
      const rows = [...objects.keys()].filter((key) => key.startsWith(href)).map((key) => response(key.slice(ORIGIN.length), `<d:getetag>${objects.get(key).etag}</d:getetag>`));
      return new Response(xml(rows), MULTISTATUS);
    }
    if (method === "GET") {
      const object = objects.get(href);
      return object ? new Response(object.data, { status: 200, headers: { etag: object.etag } }) : new Response("", { status: 404 });
    }
    if (method === "PUT") {
      if (!collections.has(path.slice(0, path.lastIndexOf("/") + 1))) return new Response("", { status: 403 });
      const current = objects.get(href);
      const ifMatch = new Headers(init.headers).get("if-match");
      if (ifMatch && current?.etag !== ifMatch) return new Response("", { status: 412 });
      if (new Headers(init.headers).get("if-none-match") === "*" && current) return new Response("", { status: 412 });
      const etag = put(path, body);
      return new Response(null, { status: current ? 204 : 201, headers: { etag } });
    }
    if (method === "DELETE") {
      const ifMatch = new Headers(init.headers).get("if-match");
      if (ifMatch && objects.get(href)?.etag !== ifMatch) return new Response("", { status: 412 });
      if (!objects.delete(href)) return new Response("", { status: 404 });
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 405 });
  }

  return { fetch, asked, objects, put, state, origin: ORIGIN };
}
