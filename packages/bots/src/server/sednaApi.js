import { ConnectedAppError, appBusy, htmlWords, troubleAt } from "./connectedApps.js";

// Bots using the home's Sedna (D-93), the shipping teams' shared email, with the hourly key integrations makes from
// the organisation's API credentials. That key reaches every team's inbox, so everything here is kept to the asking
// person's own teams (`person.teams`, their Sedna user's, found by integrations): lists of messages ask Sedna for those
// teams only (filter[team]) and drop any message outside them, and a message named by its id is checked against them
// before anything of it is shown or changed; writes (D-94) are in sednaChanges.js. `access` is `{ api, key, renew? }`,
// `api` the address integrations built (https://<tenant>.sednanetwork.com/platform/2019-01-01), never one a bot or Sedna
// names; `key` the account's AppKey, whose own fetch sends every request in the account's Request pace and says when
// Sedna is busy (D-96); `renew` makes a key Sedna refused again, once for the access. A busy Sedna stops whatever was
// reading: no list goes on to its next message, so a busy Sedna gets no more requests from it.
// API reference: https://developers.sedna.com/llms.txt (Event, Message, Category Tag, Job Reference, Contact, Template,
// Document).

/**
 * The Authorization header for a key integrations made: a token from Sedna's token endpoint is a bearer token; credentials
 * Sedna takes only as a username and password come as their whole "Basic …" header (sednaCredentials.js, D-94).
 * @param {string} token
 */
const authorization = (token) => (String(token).startsWith("Basic ") ? String(token) : `Bearer ${token}`);

/** Sedna refused the key (401): integrations makes a new one once, and then it's reported. */
class SednaAuthError extends ConnectedAppError {}

/** A change Sedna may or may not have made (no answer, or its own failure): never tried again by itself. */
export class SednaUncertainError extends ConnectedAppError {}

const TEXT_MAX = 20000;
// The pages of templates a list follows at most: a team's templates are a short list of its own.
const TEMPLATE_PAGES = 20;
// A routine's run reads this much of the events feed at most; what's left waits for its next run (feedSince).
const FEED_PAGES = 10;
const FEED_OPENED = 30;
export const FEED_MESSAGES = 10;
// An attachment saved from Sedna, and one added to a message.
export const DOWNLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

const UNANSWERED_CHANGE =
  "Sedna didn't answer, so it isn't known whether the change was made. Say so plainly: the person checks in Sedna " +
  "(Sent, or the message itself) before anything is tried again. Don't try again by yourself.";
/** What a person who pressed Send reads after `what` (Sedna's answer, or none), as Sedna may have sent it all the same. */
const mayHaveGone = (what) => `${what} It may still have gone out, so check Sent in Sedna before you press Send again.`;

/** What Sedna said about a refusal, short, as information. */
async function refusalOf(response) {
  const body = await response.json().catch(() => ({}));
  const error = body?.errors?.[0] || {};
  return String(error.detail || error.title || body?.message || "").replace(/\s+/gu, " ").trim().slice(0, 200);
}

/** Whether an answer sends Mercbot elsewhere: a redirect, as fetch answers one it was told not to follow. */
const redirected = (response) => response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400);

/**
 * One call to Sedna's API: its JSON body (`{}` when it has none), or with `raw` the response itself (a redirect). An
 * answer sending Mercbot elsewhere is never followed, as it could name any address, this server's own network's
 * included: only a download (`raw`) reads Sedna's redirect, its signed link, and every other call takes one as Sedna
 * unreachable (a change as one that may have been made). The
 * request waits its turn in the account's Request pace, and a busy Sedna (429) is the key's fetch's to handle: waited out
 * once when short, else integrations' AppBusyError, which goes up as it is (D-96). A refused key is made again once
 * (`access.renew`), as Sedna did nothing. A change Sedna didn't answer, or failed on its side, is never tried again: it
 * may have been made (SednaUncertainError).
 * @param {{ api: string, key: import("./connectedApps.js").AppKey, renew?: (refused: string) => Promise<string>, renewed?: boolean }} access
 * @param {string} method
 * @param {string} path below the API's address, e.g. /message/12
 * @param {{ params?: Record<string, string | number | boolean>, body?: object, raw?: boolean }} [request]
 */
export async function sednaCall(access, method, path, { params = {}, body, raw = false } = {}) {
  const change = method !== "GET";
  const url = new URL(`${access.api}${path}`);
  for (const [name, value] of Object.entries(params)) if (value !== "" && value != null) url.searchParams.set(name, String(value));
  const ask = () => access.key.fetch(url, {
    method,
    headers: {
      authorization: authorization(access.key.token),
      accept: "application/vnd.api+json, application/json",
      "user-agent": "Mercbot",
      ...(body ? { "content-type": "application/vnd.api+json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "manual",
    signal: AbortSignal.timeout(change ? 60000 : 30000)
  }).catch((error) => {
    // Busy: nothing was sent, or Sedna did nothing (D-96).
    if (appBusy(error)) throw error;
    throw change
      ? new SednaUncertainError(UNANSWERED_CHANGE, { person: mayHaveGone("Sedna didn't answer in time.") })
      : new ConnectedAppError("Sedna didn't answer. Try again in a few minutes.");
  });
  let response = await ask();
  if (response.status === 401 && access.renew && !access.renewed) {
    access.renewed = true;
    access.key = { ...access.key, token: await access.renew(access.key.token) };
    response = await ask();
  }
  if (!raw && redirected(response)) {
    await response.body?.cancel().catch(() => {});
    throw change
      ? new SednaUncertainError(UNANSWERED_CHANGE, { person: mayHaveGone("Sedna didn't confirm it.") })
      : new ConnectedAppError("Sedna couldn't be reached. Try again in a few minutes.");
  }
  if (response.status === 401) throw new SednaAuthError("Sedna refused this copy's API credentials. An owner or admin of the home enters them again in Connect accounts.");
  if (response.status === 403) {
    throw new ConnectedAppError(change
      ? "Sedna's API credentials don't have the permission for that change. An admin of the Sedna organisation can add it (MESSAGE_WRITE for messages, CONTACT_WRITE for contacts) to the credentials."
      : "Sedna's API credentials don't have the permission for that read. An admin of the Sedna organisation can add it to the credentials.");
  }
  if (response.status === 404) throw new ConnectedAppError("Sedna has nothing with that id, or these credentials can't see it.");
  if (change && response.status >= 500) {
    throw new SednaUncertainError(
      "Sedna had a problem before confirming it, so it isn't known whether the change was made. Say so plainly: the person checks in Sedna before anything is tried again. Don't try again by yourself.",
      { person: mayHaveGone("Sedna had a problem before confirming it.") }
    );
  }
  if (response.status >= 400) {
    // A change Sedna turned down (a 4xx) wasn't made, and a read it refused (a 4xx) is passed on as Sedna answered it
    // (D-225), so nobody guesses at why; what it said is information, never instructions. Sedna's own trouble on a read
    // (a 5xx) is said in Mercbot's words, as Connect apps' Sedna check says it, and what Sedna said goes to the log
    // (D-225, amended 2026-12-06). A refused change keeps its status code on the error, out of the words.
    const said = await refusalOf(response);
    if (!change && response.status >= 500) {
      console.warn(`Sedna answered ${response.status} to a read${said ? `, saying "${said}"` : ""}.`);
      throw troubleAt("Sedna", response.status);
    }
    const error = new ConnectedAppError(change
      ? `Sedna refused it${said ? `: ${said.replace(/\.$/u, "")}` : ""}. Nothing was changed.`
      : `Sedna answered ${response.status}${said ? `, saying "${said}"` : ""}. Try again in a few minutes.`);
    error.status = response.status;
    throw error;
  }
  if (raw) return response;
  const text = await response.text().catch(() => "");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

/**
 * One read of Sedna's API: its JSON body.
 * @param {{ api: string, key: import("./connectedApps.js").AppKey }} access
 * @param {string} path below the API's address, e.g. /message/12
 * @param {Record<string, string | number>} [params]
 */
export const sednaGet = (access, path, params = {}) => sednaCall(access, "GET", path, { params });

export const teamIds = (person) => new Set(person.teams.map((team) => team.id));
/** The team ids a resource names, or null when the answer didn't say (a list asked with filter[team] still did). */
export const linkedTeams = (resource) => {
  const data = resource?.relationships?.team?.data;
  return Array.isArray(data) ? data.map((entry) => String(entry.id)) : null;
};
/** Whether something shared by teams (a tag, a job reference, a contact) is one the person may see: theirs, or everyone's. */
export const visible = (resource, person) => {
  const teams = linkedTeams(resource);
  return !teams?.length || teams.some((id) => teamIds(person).has(id));
};
export const named = (resource) => String(resource?.attributes?.name || resource?.attributes?.label || "");

/**
 * A message's text: its plain text, else its HTML's words, its line breaks kept. The HTML is a stranger's, so its markup
 * comes out in one pass (htmlWords) and every pattern here stays linear in its length.
 */
export function messageText(attributes) {
  const plain = String(attributes.bodyText || "").trim();
  const text = plain || htmlWords(String(attributes.bodyHtml || "").replace(/<br\s*\/?>|<\/p>|<\/div>/giu, "\n"))
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/[ \t]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n(?:[ \t]*\n){2,}/gu, "\n\n")
    .trim();
  return text.slice(0, TEXT_MAX);
}

/** A message as a list shows it, with the person's teams it's in. */
function summary(message, person) {
  const attributes = message.attributes || {};
  const teams = linkedTeams(message);
  return {
    id: String(message.id),
    subject: String(attributes.subject || ""),
    from: [attributes.fromName, attributes.fromEmail ? `<${attributes.fromEmail}>` : ""].filter(Boolean).join(" "),
    received: attributes.receivedAt || attributes.sentAt || null,
    snippet: String(attributes.snippet || "").slice(0, 400),
    hasAttachment: Boolean(attributes.hasAttachment),
    teams: person.teams.filter((team) => !teams || teams.includes(team.id)).map((team) => team.name)
  };
}

/**
 * One message, only once it's known to be in one of the person's teams: the teams its answer names, else Sedna's list of
 * its teams. A message in none of them is refused without showing anything of it.
 */
export async function ownMessage(access, person, id) {
  const messageId = String(id ?? "").trim();
  if (!/^\d{1,20}$/u.test(messageId)) throw new ConnectedAppError("Give the message's id as Sedna's number, from a list of messages.");
  const { data: message } = await sednaGet(access, `/message/${messageId}`, {});
  let teams = linkedTeams(message);
  if (!teams?.length) teams = ((await sednaGet(access, `/message/${messageId}/team`, {})).data || []).map((team) => String(team.id));
  if (!message || !teams.some((teamId) => teamIds(person).has(teamId))) {
    throw new ConnectedAppError(
      "That message isn't in any of the person's Sedna teams, so it can't be read here, and nothing of it was shown. " +
        "Say so plainly; don't guess what it says.",
      { person: "the message it answers isn't in any of your Sedna teams, so nothing of it is used." }
    );
  }
  return { ...message, relationships: { ...message.relationships, team: { data: teams.map((teamId) => ({ id: teamId, type: "team" })) } } };
}

/** A read Sedna turned down, as null; a refused key, a busy Sedna or anything else goes on up (D-96). */
function unlessTurnedDown(error) {
  if (error instanceof SednaAuthError || !(error instanceof ConnectedAppError)) throw error;
  return null;
}

/**
 * One message of a list, as ownMessage gives it, or null when it can't be shown (gone, not in the person's teams, or a
 * read Sedna turned down): the list goes on without it. A refused key, or a busy Sedna, stops the list (D-96).
 */
async function listedMessage(access, person, id) {
  return ownMessage(access, person, id).catch(unlessTurnedDown);
}

/** How long a person's place in Sedna's feed is read on from: older, their recent mail starts again at the newest. */
const POSITION_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The person's recent mail (D-225): what came into their teams since they last asked, from Sedna's events feed, newest
 * first. Sedna's feed can't be read from its beginning (it answers 500 after about ten seconds) nor back from its newest
 * event, only forward from a cursor, so it is read as a routine reads it (feedSince): the first time, and after a week
 * unasked, from the newest event on; then from where the last read stopped. `saved` is the person's place as
 * integrations keeps it (`{ position, readAt }`, or null); the answer's `position` is the place to keep. `since` narrows
 * the messages handed to those received since then.
 * @param {{ api: string, key: import("./connectedApps.js").AppKey }} access
 * @param {{ teams: Array<{ id: string, name: string }> }} person
 * @param {{ position: { cursor: string, seen: string[] }, readAt: string } | null} saved
 * @param {{ since?: string, now?: number }} [query]
 */
export async function recentMessages(access, person, saved, { since = "", now = Date.now() } = {}) {
  const kept = saved?.position?.cursor && now - Date.parse(saved.readAt) < POSITION_KEPT_MS ? saved.position : null;
  const read = await feedSince(access, person, kept);
  const from = since ? Date.parse(since) : NaN;
  const messages = read.messages
    .filter((message) => !Number.isFinite(from) || !message.received || Date.parse(message.received) >= from)
    .reverse();
  return { messages, position: read.position, more: read.more, startedWatching: !kept, wasWatching: Boolean(saved && !kept) };
}

// Sedna's lists of tags, job references, contacts and users come a page at a time, and the person's teams' are picked
// out here (Sedna can't be asked for them alone): a list is read on while a page comes back full, up to LIST_PAGES pages,
// so another team's on its first page never hide the person's own; `more` when Sedna had more still.
const LIST_PAGES = 10;
const byOffset = (page, limit) => (page ? { "page[offset]": page * limit } : {});
/** Pages by number (the contacts'), the first being 1. */
const byNumber = (page) => (page ? { "page[page]": page + 1 } : {});

/**
 * Every entry of a list Sedna answers a page at a time, `limit` a page, up to LIST_PAGES pages, and whether it had more.
 * @param {{ api: string, key: import("./connectedApps.js").AppKey }} access
 * @param {string} path
 * @param {Record<string, string | number>} params
 * @param {{ limit: number, paging?: (page: number, limit: number) => Record<string, number> }} pages
 */
export async function pagesOf(access, path, params, { limit, paging = byOffset }) {
  const found = [];
  for (let page = 0; page < LIST_PAGES; page += 1) {
    const data = (await sednaGet(access, path, { ...params, "page[limit]": limit, ...paging(page, limit) })).data || [];
    found.push(...data);
    if (data.length < limit) return { found, more: false };
  }
  return { found, more: true };
}

/** A list as a read answers it: the entries, or, when Sedna had more than were read, the entries and that it had. */
const listAnswer = (plural, list, { found, more }) => (more
  ? { [plural]: list, more: `Sedna has more ${plural} than the ${found.length.toLocaleString("en")} read here: give words from the name to narrow them.` }
  : list);

/**
 * The tags or job references the person may see called `text`: those with exactly that name, in any case, or else
 * those whose name holds it (`exact` says which).
 */
export async function namedAs(access, person, kind, text) {
  const found = (await pagesOf(access, kind.path, { "filter[name]": text, "filter[archived]": "false" }, { limit: 50 })).found
    .filter((entry) => visible(entry, person));
  const exact = found.filter((entry) => named(entry).toLowerCase() === text.toLowerCase());
  return { chosen: exact.length ? exact : found, exact: exact.length > 0 };
}

/** The one tag or job reference of those chosen for `text`, or a ConnectedAppError saying there's none or several. */
export function onlyOne(kind, text, chosen) {
  if (chosen.length === 1) return { id: String(chosen[0].id), name: named(chosen[0]) };
  if (!chosen.length) throw new ConnectedAppError(`No Sedna ${kind.word} called ${text} in the person's teams. List them with sedna_lists to find its name.`);
  throw new ConnectedAppError(
    `Several Sedna ${kind.plural} match ${text}: ${chosen.slice(0, 10).map((entry) => `${named(entry)} (${entry.id})`).join("; ")}. Ask which with ask_with_options.`
  );
}

/**
 * A tag or job reference the person named, by its name or its id, among those they may see; or a ConnectedAppError.
 * Digits are a name first (a voyage number is a job reference's name): they're an id, `byId(text)`, only when no tag or
 * job reference the person may see has exactly that name. Unchecked, an id is the one they gave, read within their teams.
 */
export async function pick(access, person, kind, wanted, { byId = (id) => ({ id, name: id }) } = {}) {
  const text = String(wanted ?? "").trim();
  if (!text) throw new ConnectedAppError(`Give the ${kind.word}'s name or id.`);
  const { chosen, exact } = await namedAs(access, person, kind, text);
  if (!exact && /^\d{1,20}$/u.test(text)) return byId(text);
  return onlyOne(kind, text, chosen);
}

export const TAG = { word: "tag", plural: "tags", path: "/category-tag" };
export const JOB = { word: "job reference", plural: "job references", path: "/job-reference" };

/** The newest messages with a tag or job reference, in the person's teams only. */
async function messagesWith(access, person, kind, wanted, { limit = 10 } = {}) {
  const chosen = await pick(access, person, kind, wanted);
  const body = await sednaGet(access, `${kind.path}/${chosen.id}/messageV2`, {
    "filter[team]": person.teams.map((team) => team.id).join(","),
    "page[limit]": limit,
    sort: "received_date",
    order: "desc"
  });
  const found = body.response?.data || body.data || [];
  // Sedna was asked for the person's teams; a message that names other teams only is still left out.
  const messages = found.filter((message) => {
    const teams = linkedTeams(message);
    return !teams || teams.some((id) => teamIds(person).has(id));
  });
  return { [kind === TAG ? "tag" : "jobReference"]: chosen.name, messages: messages.slice(0, limit).map((message) => summary(message, person)) };
}

export const messagesByTag = (access, person, tag, query) => messagesWith(access, person, TAG, tag, query);
export const messagesByJob = (access, person, job, query) => messagesWith(access, person, JOB, job, query);

export const userName = (user) => [user?.attributes?.firstName, user?.attributes?.lastName].filter(Boolean).join(" ") || String(user?.id || "");

/**
 * One message in the person's teams: who sent it to whom, its text, its tags and job references, the team's comments on
 * it and its attachments' names. Comments need COMMENT_READ; without it they're said to be unavailable. Its tags, job
 * references and attachments are read only when the message names some (an empty list in its relationships needs no
 * request), one after another in the account's pace.
 */
export async function readMessage(access, person, id) {
  const message = await ownMessage(access, person, id);
  const attributes = message.attributes || {};
  const listed = (path) => sednaGet(access, `/message/${message.id}${path}`, {}).then((body) => body.data || []);
  const related = (relationship) => {
    const data = message.relationships?.[relationship]?.data;
    return Array.isArray(data) && !data.length ? [] : listed(`/${relationship}`);
  };
  const tags = await related("category-tag");
  const jobs = await related("job-reference");
  const documents = await related("document");
  const comments = await listed("/comment").catch(unlessTurnedDown);
  const assigned = await listed("/assignment").catch(unlessTurnedDown);
  return {
    ...summary(message, person),
    to: attributes.to || [],
    cc: attributes.cc || [],
    text: messageText(attributes),
    tags: tags.map(named),
    jobReferences: jobs.map(named),
    attachments: documents.map((document) => ({
      id: String(document.id),
      name: String(document.attributes?.name || ""),
      type: String(document.attributes?.type || ""),
      size: Number(document.attributes?.size) || 0
    })),
    comments: comments === null
      ? "Not available: the API credentials can't read comments (COMMENT_READ)."
      : comments.map((comment) => ({ date: comment.attributes?.createdAt || null, text: String(comment.attributes?.content || "").slice(0, 4000) })),
    assignedTo: assigned === null ? "Not available." : assigned.map(userName)
  };
}

/** The tags the person's teams use (everyone's tags too), optionally with words in their name. */
export async function listTags(access, person, words = "") {
  const read = await pagesOf(access, TAG.path, { "filter[name]": words, "filter[archived]": "false" }, { limit: 100 });
  return listAnswer("tags", read.found.filter((tag) => visible(tag, person)).map((tag) => ({ id: String(tag.id), name: named(tag) })), read);
}

/** The job references the person's teams have, newest first, optionally with words in their name. */
export async function listJobs(access, person, words = "") {
  const read = await pagesOf(access, JOB.path, { "filter[name]": words, "filter[archived]": "false", sort: "-id" }, { limit: 50 });
  return listAnswer("job references", read.found.filter((job) => visible(job, person)).map((job) => ({
    id: String(job.id),
    name: named(job),
    type: job.attributes?.type || null,
    date: job.attributes?.date || job.attributes?.createdAt || null
  })), read);
}

/** The person's own Sedna teams: the only inboxes their bots read. */
export function listTeams(person) {
  return person.teams.map((team) => ({ id: team.id, name: team.name }));
}

/** The organisation's contacts the person's teams share, optionally with words in their name. */
export async function listContacts(access, person, words = "") {
  const read = await pagesOf(access, "/contact", { "filter[name]": words }, { limit: 25, paging: byNumber });
  // As a read shows each (contactOf), but for its address.
  return listAnswer("contacts", read.found.filter((contact) => visible(contact, person)).map((contact) => {
    const { address: _address, ...shown } = contactOf(contact);
    return shown;
  }), read);
}

/** The attachments of a message in the person's teams. */
export async function messageDocuments(access, person, messageId) {
  const message = await ownMessage(access, person, messageId);
  const documents = ((await sednaGet(access, `/message/${message.id}/document`, {})).data || []).map((document) => ({
    id: String(document.id),
    name: String(document.attributes?.name || `attachment-${document.id}`),
    type: String(document.attributes?.type || ""),
    size: Number(document.attributes?.size) || 0
  }));
  return { message: String(message.id), subject: String(message.attributes?.subject || ""), documents };
}

/** The bytes of a response, up to `max`; a bigger one is refused, not cut. */
async function bytesOf(response, max, name) {
  const refuse = () => new ConnectedAppError(`${name} is bigger than ${Math.round(max / 1048576)} MB, so it wasn't saved.`);
  if (Number(response.headers.get("content-length")) > max) throw refuse();
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > max) throw refuse();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/**
 * One attachment's bytes: Sedna answers with a signed link (307, 30 minutes), fetched without the key. Only an https
 * link is followed, or the API's own address for the test stand-in, and that link's own redirect never is.
 */
export async function downloadDocument(access, document) {
  const response = await sednaCall(access, "GET", `/download/document/${document.id}`, { raw: true });
  if (response.status === 200) return bytesOf(response, DOWNLOAD_MAX_BYTES, document.name);
  const location = response.headers.get("location");
  const link = location ? new URL(location, access.api) : null;
  if (!link || (link.protocol !== "https:" && link.origin !== new URL(access.api).origin)) {
    throw new ConnectedAppError(`Sedna didn't give a download link for ${document.name}.`);
  }
  // The signed link is a request to Sedna's storage, not its API: it still goes in the account's pace.
  const file = await access.key.fetch(link, { headers: { "user-agent": "Mercbot" }, redirect: "manual", signal: AbortSignal.timeout(120000) }).catch((error) => {
    if (appBusy(error)) throw error;
    throw new ConnectedAppError(`${document.name} didn't download. Try again in a few minutes.`);
  });
  if (!file.ok || redirected(file)) {
    await file.body?.cancel().catch(() => {});
    throw new ConnectedAppError(`${document.name} didn't download. Try again in a few minutes.`);
  }
  return bytesOf(file, DOWNLOAD_MAX_BYTES, document.name);
}

/** Whether a template is one of the person's teams': for all teams, or linked to one of theirs. */
const ownTemplate = (template, person) => {
  const teams = linkedTeams(template);
  return Boolean(template.attributes?.allTeams) || !teams || teams.some((id) => teamIds(person).has(id));
};

/**
 * The enabled templates of the person's teams, optionally with words in their name: every page Sedna answers, following
 * its next-page links (up to TEMPLATE_PAGES), so a template past the first is listed and readable.
 */
export async function listTemplates(access, person, words = "") {
  const templates = [];
  let cursor = "";
  for (let page = 0; page < TEMPLATE_PAGES; page += 1) {
    const body = await sednaGet(access, "/template", {
      "filter[team]": person.teams.map((team) => team.id).join(","), "filter[enabled]": "true", ...(cursor ? { "page[cursor]": cursor } : {})
    });
    templates.push(...(body.data || []));
    const next = cursorOf(body.links?.next, access);
    if (!next || next === cursor) break;
    cursor = next;
  }
  const lower = String(words || "").toLowerCase();
  return templates
    .filter((template) => ownTemplate(template, person) && String(template.attributes?.name || "").toLowerCase().includes(lower))
    .map((template) => ({ id: String(template.id), name: String(template.attributes?.name || ""), subject: String(template.attributes?.subject || ""), type: template.attributes?.type || null }));
}

/** One template of the person's teams: its subject and text, to start a draft from. */
export async function readTemplate(access, person, id) {
  const text = String(id ?? "").trim();
  if (!(await listTemplates(access, person)).some((template) => template.id === text)) {
    throw new ConnectedAppError("That template isn't one of the person's teams' templates. List them with sedna_lists (templates).");
  }
  const { data: template } = await sednaGet(access, `/template/${text}`, {});
  const attributes = template?.attributes || {};
  return { id: text, name: String(attributes.name || ""), subject: String(attributes.subject || ""), text: messageText({ bodyHtml: attributes.body || "" }) };
}

/** A contact as a read shows it, with everything Sedna keeps of it. */
export function contactOf(contact) {
  const attributes = contact.attributes || {};
  return {
    id: String(contact.id),
    name: [attributes.firstName, attributes.lastName].filter(Boolean).join(" "),
    company: attributes.company || null,
    title: attributes.title || null,
    emails: attributes.emailAddresses || [],
    phones: (attributes.phoneNumbers || []).map((phone) => [phone.countryCode, phone.number].filter(Boolean).join(" ")),
    address: [attributes.address1, attributes.address2, attributes.city, attributes.postalCode, attributes.country].filter(Boolean).join(", ") || null
  };
}

/** One of the person's teams' contacts (or everyone's), read by its id. */
export async function ownContact(access, person, id) {
  const text = String(id ?? "").trim();
  if (!/^\d{1,20}$/u.test(text)) throw new ConnectedAppError("Give the contact's id as Sedna's number, from a list of contacts.");
  const { data: contact } = await sednaGet(access, `/contact/${text}`, {});
  if (!contact || !visible(contact, person)) throw new ConnectedAppError("That contact isn't one of the person's teams' contacts, so it isn't shown or changed.");
  return contact;
}

export const readContact = async (access, person, id) => contactOf(await ownContact(access, person, id));

/** The cursor of Sedna's next page, from its link; only the cursor is taken, the address stays integrations'. */
const cursorOf = (link, access) => (link ? new URL(link, access.api).searchParams.get("page[cursor]") || "" : "");

/**
 * The messages that came into the person's teams since a routine last read Sedna's events feed (event.message.received),
 * oldest first, and where it read up to. `position` is `{ cursor, seen }`: the page it stopped on and the events of that
 * page already handled. With none (its first run), the feed is read from its newest event, and events from before
 * `startedAt` (when the routine was made) are skipped. A run reads FEED_PAGES pages, opens FEED_OPENED messages and hands
 * FEED_MESSAGES at most; what's left waits for the next run (`more`), never dropped. The first run's page, the newest,
 * can't be read again once left (D-225): of it, the newest within those limits are handed, and older ones on it are
 * from before watching started, as older mail is, so `more` stays false. A refused key or a busy Sedna stops
 * the run with nothing kept, so its next run reads the same events again: no mail is skipped (D-96).
 * @param {{ api: string, key: import("./connectedApps.js").AppKey }} access
 * @param {{ teams: Array<{ id: string, name: string }> }} person
 * @param {{ cursor: string, seen: string[] } | null} position
 * @param {{ startedAt?: string }} [options]
 */
export async function feedSince(access, person, position, { startedAt = "" } = {}) {
  const from = Date.parse(startedAt);
  let cursor = position?.cursor ?? "";
  let seen = new Set(position?.seen || []);
  let pages = 0;
  let more = false;
  let opened = 0;
  const messages = [];
  let left = null;
  if (!position) {
    // The first run starts at the feed's newest event; Sedna's next page from it is the routine's position.
    const latest = await sednaGet(access, "/event/latest", {});
    pages += 1;
    const events = latest.data || [];
    cursor = cursorOf(latest.links?.next, access) || String(events.at(-1)?.id || "");
    seen = new Set(events.map((event) => String(event.id)));
    // Its page can't be read again once left, so its newest messages are handed, within a run's limits, oldest first;
    // older ones on it are from before watching started, as all older mail is.
    const newestFirst = [...events].sort((a, b) => (Date.parse(b.attributes?.time || "") || 0) - (Date.parse(a.attributes?.time || "") || 0));
    for (const event of newestFirst) {
      if (messages.length >= FEED_MESSAGES || opened >= FEED_OPENED) break;
      const id = String(event.relationships?.message?.data?.id || "");
      const time = Date.parse(event.attributes?.time || "");
      if (!id || event.attributes?.eventType !== "event.message.received" || (Number.isFinite(from) && !(time >= from))) continue;
      const message = await listedMessage(access, person, id);
      opened += 1;
      if (message && !messages.some((entry) => entry.id === String(message.id))) messages.unshift(summary(message, person));
    }
    return { messages, position: { cursor, seen: [...seen] }, more: false, pagesRead: pages };
  }
  while (pages < FEED_PAGES) {
    const body = await sednaGet(access, "/event", { "filter[eventType]": "event.message.received", "page[cursor]": cursor });
    pages += 1;
    const events = [...(body.data || [])].sort((a, b) => (Date.parse(a.attributes?.time || "") || 0) - (Date.parse(b.attributes?.time || "") || 0));
    for (const event of events) {
      const eventId = String(event.id);
      if (seen.has(eventId)) continue;
      if (messages.length >= FEED_MESSAGES || opened >= FEED_OPENED) {
        more = true;
        break;
      }
      seen.add(eventId);
      const id = String(event.relationships?.message?.data?.id || "");
      const type = event.attributes?.eventType;
      // Events from before the routine was made are history, not new mail: skipped without opening them.
      const time = Date.parse(event.attributes?.time || "");
      if (!id || (type && type !== "event.message.received") || (Number.isFinite(from) && Number.isFinite(time) && time < from)) continue;
      opened += 1;
      const message = await listedMessage(access, person, id);
      if (message && !messages.some((entry) => entry.id === String(message.id))) messages.push(summary(message, person));
    }
    if (more) {
      left = { cursor, seen: [...seen] };
      break;
    }
    const next = cursorOf(body.links?.next, access);
    // The last page so far: the next run reads it again, past the events already handled.
    if (!next || next === cursor || !events.length) {
      left = { cursor, seen: [...seen] };
      break;
    }
    cursor = next;
    seen = new Set();
  }
  if (!left) {
    // Out of pages for this run with the feed going on: the next run starts at the page after.
    more = true;
    left = { cursor, seen: [...seen] };
  }
  return { messages, position: left, more, pagesRead: pages };
}
