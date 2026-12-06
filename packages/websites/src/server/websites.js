import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { isPrivateAddress, publicLookup } from "@local/account/public-address";
import { seal, unseal, vaultKey } from "@local/account/vault-crypto";
import { listInWords } from "@local/account/list-in-words";
import { publishGate } from "@local/account/publish-check";
import { checkAnswer } from "./answerCheck.js";
import { createFolderSite } from "./folderSite.js";
import { markerFile } from "./marker.js";
import { createS3Site } from "./s3Site.js";
import { WebsiteError } from "./websiteError.js";

// A home's own website (D-84): where its pages are uploaded (a folder a web server already serves, or S3-compatible
// storage) and the address that place is served at. Publishing a page puts a copy of what its link shows at
// <base URL>/<slug>/; publishing again replaces it, and unpublishing takes it away. Where it uploads, keys included,
// is sealed with the vault key and never shown again or logged, with whether it was saved by someone who runs the copy
// (`setUpByRunner`): anyone else's is a bucket and an address on the internet, reached and read back only at public
// internet addresses. The first publish to a new place is confirmed first, since it puts a page on the internet. A copy
// built on Mercbot may refuse a home's publishing (`mercbot.publish-check`, D-267), as its host does for a home it took
// down: asked before anything is read or uploaded, and the person told why in the check's words.

const WEBSITE_FIELDS = Object.freeze(["kind", "baseUrl", "settings", "confirmedAt"]);
const PUBLICATION_FIELDS = Object.freeze(["id", "botId", "path", "slug", "marker", "publishedAt"]);
// How many pages of one home may share a name before the next one is refused, for its own slug.
const SAME_NAMES = 50;
// Deleted pages taken off a website at once (pageChanged): a few round trips to the storage open together, not one.
const TAKE_DOWNS_AT_ONCE = 4;

const invalid = (code, message) => new WebsiteError(400, message, { code });

/** An address as a URL, or null when it isn't one. */
function urlOrNull(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** The address a website serves its place at: http(s), without a query, ending in a slash. */
function baseUrlOf(value) {
  const url = urlOrNull(String(value || "").trim());
  if (!url || !/^https?:$/u.test(url.protocol) || url.username || url.password) {
    throw invalid("websites_base_url_invalid", "Enter the address your website serves its pages at, starting with https:// or http://.");
  }
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

/** Where a website uploads, from what the person entered; the keys come from `previous` when left empty. */
function placeFrom(input, previous) {
  if (input.kind === "folder") {
    const folder = String(input.folder || "").trim().replace(/(.)\/+$/u, "$1");
    if (!path.isAbsolute(folder) || path.normalize(folder) !== folder) {
      throw invalid("websites_folder_invalid", "Enter the folder's whole path, starting with /.");
    }
    return { kind: "folder", folder };
  }
  if (input.kind !== "s3") throw invalid("websites_kind_unknown", "Choose a folder on this computer or S3-compatible storage.");
  const endpointText = String(input.endpoint || "").trim();
  let endpoint = "";
  if (endpointText) {
    const url = urlOrNull(endpointText);
    if (!url || !/^https?:$/u.test(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw invalid("websites_endpoint_invalid", "Enter the storage's endpoint, starting with https://, or leave it empty for Amazon S3.");
    }
    endpoint = url.href.replace(/\/+$/u, "");
  }
  const bucket = String(input.bucket || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/u.test(bucket)) throw invalid("websites_bucket_invalid", "Enter the bucket's name.");
  const region = String(input.region || "").trim();
  if (!/^[A-Za-z0-9-]{0,40}$/u.test(region)) throw invalid("websites_region_invalid", "Enter the bucket's region, such as us-east-1.");
  const prefix = String(input.prefix || "").trim().replace(/^\/+|\/+$/gu, "");
  if (prefix && prefix.split("/").some((part) => !part || part === "." || part === "..")) {
    throw invalid("websites_prefix_invalid", "Enter the folder in the bucket as names separated by /, or leave it empty.");
  }
  // Leaving the keys empty keeps the saved ones for the same storage.
  const kept = previous?.kind === "s3" && previous.endpoint === endpoint ? previous : null;
  const accessKeyId = String(input.accessKeyId || "").trim() || kept?.accessKeyId || "";
  const secretAccessKey = String(input.secretAccessKey || "") || kept?.secretAccessKey || "";
  if (!accessKeyId || !secretAccessKey) throw invalid("websites_keys_missing", "Enter the access key and its secret.");
  return { kind: "s3", endpoint, region, bucket, prefix, accessKeyId, secretAccessKey };
}

/** Whether two places upload to the same folder or bucket folder. */
const samePlace = (a, b) =>
  a.kind === b.kind && (a.kind === "folder" ? a.folder === b.folder : a.endpoint === b.endpoint && a.bucket === b.bucket && a.prefix === b.prefix);

/** A page's slug on a website, from its file's name: lowercase letters, digits and dashes. */
function slugOf(pagePath) {
  const name = path.posix.basename(String(pagePath), ".html").normalize("NFKD").replace(/[̀-ͯ]/gu, "").toLowerCase();
  return name.replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 60) || "page";
}

const urlOf = (baseUrl, slug) => new URL(`${slug}/`, baseUrl).href;

/**
 * Whether an address is on a private network: written as such an address, or a name leading to one (publicLookup). A
 * name that doesn't resolve isn't, and its read-back says so later.
 */
async function onPrivateNetwork(address) {
  const host = new URL(address).hostname.replace(/^\[|\]$/gu, "");
  if (isIP(host)) return isPrivateAddress(host);
  return new Promise((resolve) => {
    publicLookup()(host, { all: true }, (error) => resolve(error?.code === "PRIVATE_ADDRESS"));
  });
}

/**
 * Whether this copy keeps websites in folders on its computer at all: MERCBOT_WEBSITE_FOLDERS=off turns them off, for a
 * copy run on more than one server, where a page written to a folder would be on one server only and vanish with it.
 * @param {{ MERCBOT_WEBSITE_FOLDERS?: string }} env
 */
export function websiteFoldersOn(env) {
  return !/^(?:off|false|no|0)$/iu.test(String(env.MERCBOT_WEBSITE_FOLDERS || "").trim());
}

// The most published pages a refusal names; past them it says "and others".
const NAMED_PAGES = 3;

/**
 * The refusal of removing a website, or changing where it uploads (`doing`), while pages are on it: it names them by
 * their files' names, NAMED_PAGES at most (`more`: there are others), and says where each is unpublished.
 * @param {string[]} paths the pages' paths
 * @param {boolean} more
 * @param {string} doing
 */
function stillPublished(paths, more, doing) {
  const names = paths.slice(0, NAMED_PAGES).map((pagePath) => `“${path.posix.basename(String(pagePath), ".html")}”`);
  const one = names.length === 1 && !more;
  const listed = more ? `${names.join(", ")} and others` : listInWords(names);
  return new WebsiteError(409, `${one ? "The page" : "The pages"} ${listed} ${one ? "is" : "are"} published on this website. ` +
    `Unpublish ${one ? "it" : "them"} before ${doing}: open ${one ? "the" : "each"} page, select Share, then Unpublish.`, {
    code: "websites_pages_published"
  });
}

const foldersOff = () => new WebsiteError(403, "This copy of Mercbot runs on more than one server, so a website can't be a folder on one of them. Choose S3-compatible storage.", {
  code: "websites_folders_off"
});

/**
 * @param {object} dependencies
 * @param {{ homeWebsites: object, pagePublications: object }} dependencies.resources this feature's handles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {{ published: Function }} dependencies.pages files.pages: a page's copy for a website
 * @param {(options: object) => Promise<boolean>} dependencies.runsThisCopy whether the call's person runs this copy (D-59; a
 *   person's own copy's one person, D-81)
 * @param {typeof checkAnswer} [dependencies.check] reading a page back at its address
 * @param {import("@local/account/publish-check").PublishCheck | null} [dependencies.publishCheck] a copy's check of what
 *   a home publishes beyond itself (D-267); none allows every publish
 */
export function createWebsites({ resources, systemContext, env, pages, runsThisCopy, check = checkAnswer, publishCheck = null }) {
  const { homeWebsites, pagePublications } = resources;
  const mayPublish = publishGate(publishCheck);
  /** The options of following a page's moves, which run after the files' own route already allowed them. */
  const inHome = (homeId) => ({ context: systemContext("follow a published page as it moves or goes in its home's files").forWorkspace(String(homeId)) });

  function keyOf() {
    const key = vaultKey(env);
    if (!key) {
      throw new WebsiteError(503, "This server can't keep a website's keys safe: it has no vault key.", { code: "websites_vault_key_missing" });
    }
    return key;
  }

  async function websiteOf(options) {
    const [found] = await homeWebsites.queryAll({ fields: WEBSITE_FIELDS }, passedOn(options));
    return found ?? null;
  }
  const placeOf = (found) => ({ kind: found.kind, ...unseal(found.settings, keyOf()) });
  // Storage set up by someone who doesn't run the copy is reached only at public internet addresses.
  const siteOf = (place) => {
    if (place.kind !== "folder") return createS3Site({ ...place, guarded: place.setUpByRunner !== true });
    if (!websiteFoldersOn(env)) throw foldersOff();
    return createFolderSite(place.folder);
  };

  async function publicationOf({ botId, path: pagePath }, options) {
    const filters = { botId: String(botId), path: pagePath };
    const [found] = await pagePublications.queryAll({ filters, fields: PUBLICATION_FIELDS }, passedOn(options));
    return found ?? null;
  }
  async function anyPublished(options) {
    return (await pagePublications.query({ fields: ["slug"], page: { size: 1 } }, passedOn(options))).records.length > 0;
  }
  /** The refusal of `doing` while pages are on the website (stillPublished), or null: one read of NAMED_PAGES + 1 at most. */
  async function pagesOn(options, doing) {
    const { records } = await pagePublications.query({ fields: ["path"], sort: ["id"], page: { size: NAMED_PAGES + 1 } }, passedOn(options));
    return records.length ? stillPublished(records.map((record) => record.path), records.length > NAMED_PAGES, doing) : null;
  }

  /** The home's website as Settings shows it: never its keys. */
  async function describe(options) {
    const found = await websiteOf(options);
    if (!found) return { website: null };
    const place = placeOf(found);
    const shown = place.kind === "folder"
      ? { folder: place.folder }
      : { endpoint: place.endpoint, region: place.region, bucket: place.bucket, prefix: place.prefix, hasKeys: true };
    const hasPages = await anyPublished(options);
    return { website: { kind: place.kind, baseUrl: found.baseUrl, ...shown, confirmed: Boolean(found.confirmedAt), hasPages } };
  }

  /**
   * Sets the home's website up, or changes it: the place is checked (the folder is there and writable, or the bucket
   * answers to the keys) before anything is saved. Its place doesn't change while pages are on it, and a new place or
   * address is confirmed again at its first publish.
   */
  async function save(input, options) {
    // Mercbot writes in a folder on this computer with the server's own rights, so only the people who run this copy
    // choose one; anyone else's website is in storage of their own, and on the internet.
    if (input?.kind === "folder" && !websiteFoldersOn(env)) throw foldersOff();
    const setUpByRunner = await runsThisCopy(options);
    if (input?.kind === "folder" && !setUpByRunner) {
      throw new WebsiteError(403, "Only the people who run this copy of Mercbot can publish to a folder on its computer. Choose S3-compatible storage.", {
        code: "websites_folder_forbidden"
      });
    }
    const key = keyOf();
    const found = await websiteOf(options);
    const previous = found ? placeOf(found) : null;
    const baseUrl = baseUrlOf(input.baseUrl);
    const place = { ...placeFrom(input || {}, previous), setUpByRunner };
    if (!setUpByRunner && (await onPrivateNetwork(baseUrl))) {
      const host = new URL(baseUrl).host;
      throw new WebsiteError(403, `${host} is on a private network. Only the people who run this copy of Mercbot can give the website an address there: enter the address it's served at on the internet, or ask them to set the website up.`, {
        code: "websites_address_private", params: { host }
      });
    }
    const moving = previous && !samePlace(previous, place) ? await pagesOn(options, "changing where the website uploads") : null;
    if (moving) throw moving;
    await siteOf(place).check();
    const { kind, ...settings } = place;
    const stillConfirmed = previous && samePlace(previous, place) && found.baseUrl === baseUrl && found.confirmedAt;
    const confirmedAt = stillConfirmed ? new Date(found.confirmedAt).toISOString() : null;
    await homeWebsites.createMany([{ kind, baseUrl, settings: seal(settings, key), confirmedAt }], {
      ...passedOn(options), onConflict: { keys: ["workspaceId"], action: "merge" }, returning: "none"
    });
    return describe(options);
  }

  /** Forgets the home's website: only once no page is published on it, so none is left that Mercbot can't take back. */
  async function remove(homeId, options) {
    const published = await pagesOn(options, "removing the website");
    if (published) throw published;
    await homeWebsites.deleteWhere({ workspaceId: String(homeId) }, { ...passedOn(options), returning: "none" });
    return { website: null };
  }

  /** A page's place on the website: where it's published, and whether its first publish there is confirmed first. */
  async function state(page, options) {
    const found = await websiteOf(options);
    const publication = found ? await publicationOf(page, options) : null;
    return {
      website: found ? { baseUrl: found.baseUrl } : null,
      publication: publication?.publishedAt
        ? { url: urlOf(found.baseUrl, publication.slug), publishedAt: new Date(publication.publishedAt).toISOString() }
        : null,
      confirmFirst: !found?.confirmedAt
    };
  }

  /**
   * The page's publication, or a new one with a slug no other page of the home has (its name, then its name with -2,
   * -3…), reserved before anything is uploaded. Two first publishes of one page at once share one.
   */
  function reserve(page, options) {
    return retryLostInsertRace(options, async () => {
      const existing = await publicationOf(page, options);
      if (existing) return existing;
      const slug = slugOf(page.path);
      for (let n = 1; n <= SAME_NAMES; n += 1) {
        const row = {
          botId: String(page.botId),
          path: page.path,
          slug: n === 1 ? slug : `${slug}-${n}`,
          marker: randomBytes(12).toString("base64url"),
          publishedAt: null
        };
        const [created] = await pagePublications.createMany([row], {
          ...passedOn(options), onConflict: { keys: ["workspaceId", "slug"], action: "ignore" }, returning: "records"
        });
        if (created) return { ...row, id: created.id };
      }
      throw new WebsiteError(409, `${SAME_NAMES} pages with this name are published already. Rename this one first.`, { code: "websites_slug_exhausted" });
    });
  }

  /** Takes the publication's copy off the site, when it's still the one Mercbot put there. */
  async function takeDown(site, publication) {
    const there = await site.read(publication.slug);
    if (there.exists && there.marker === publication.marker) await site.remove(publication.slug);
  }

  /**
   * Publishes the page to the home's website, or publishes it again: its copy replaces whatever this page had there.
   * Anything else already at its address stays and the publish is refused. Then its address is read back.
   */
  async function publish({ confirmed, ...page }, options) {
    const userId = resolveAuditActorId(options?.context) ?? null;
    const allowed = await mayPublish({ kind: "publish", workspaceId: page.homeId, subjectId: page.botId, path: page.path, userId });
    if (!allowed.ok) throw new WebsiteError(403, allowed.message || "Pages from this home can't be published right now.", { code: "websites_publish_refused" });
    const found = await websiteOf(options);
    if (!found) throw new WebsiteError(409, "Set up your website first, in Settings → Website.", { code: "websites_not_set_up" });
    if (!found.confirmedAt && !confirmed) {
      throw new WebsiteError(409, "Publishing puts this page on the internet, for anyone. Confirm to go on.", { code: "websites_confirm_first" });
    }
    const place = placeOf(found);
    const site = siteOf(place);
    const stamp = randomBytes(18).toString("base64url");
    const copy = await pages.published(page, { stamp });
    const publication = await reserve(page, options);
    const url = urlOf(found.baseUrl, publication.slug);
    try {
      const there = await site.read(publication.slug);
      if (there.exists && there.marker !== publication.marker) {
        throw new WebsiteError(409, `Something Mercbot didn't put there is at ${url} already. Move it away, or rename the page.`, { code: "websites_place_taken", params: { url } });
      }
      const index = { path: "index.html", type: "text/html; charset=utf-8", content: Buffer.from(copy.html, "utf8") };
      await site.put(publication.slug, [markerFile(publication.marker), ...copy.files, index]);
    } catch (error) {
      // A page never published forgets the slug it had reserved.
      if (!publication.publishedAt) await pagePublications.deleteWhere({ id: String(publication.id) }, { ...passedOn(options), returning: "none" });
      throw error;
    }
    const publishedAt = new Date().toISOString();
    await pagePublications.patchWhere({ id: String(publication.id) }, { publishedAt }, { ...passedOn(options), returning: "none" });
    if (!found.confirmedAt) {
      await homeWebsites.patchWhere({ workspaceId: String(page.homeId) }, { confirmedAt: publishedAt }, { ...passedOn(options), returning: "none" });
    }
    return {
      website: { baseUrl: found.baseUrl },
      publication: { url, publishedAt },
      confirmFirst: false,
      // A website set up by someone who doesn't run the copy is read back at public internet addresses only.
      check: await check(url, stamp, { guarded: place.setUpByRunner !== true })
    };
  }

  /** Takes the page off the home's website; one that isn't there is already off. */
  async function unpublish(page, options) {
    const publication = await publicationOf(page, options);
    const found = publication && (await websiteOf(options));
    if (found) await takeDown(siteOf(placeOf(found)), publication);
    if (publication) await pagePublications.deleteWhere({ botId: String(page.botId), path: page.path }, { ...passedOn(options), returning: "none" });
    return state(page, options);
  }

  /**
   * Follows pages as they move or go in their home's files (files.pages.follow), all of one move or delete at once:
   * each publication moves with its page and keeps its address, or its copy is taken off the website and the
   * publication goes. A copy that can't be taken off now stays on the website. Pages moved into another bot's folder
   * (`toBotId`) become that bot's. One read, one patch and one delete, however many pages moved.
   * @param {{ homeId: string, botId: string | null, toBotId?: string | null, moves: Array<{ from: string, to: string | null }> }} change
   */
  async function pageChanged({ homeId, botId, toBotId = null, moves }) {
    if (!Array.isArray(moves)) {
      throw new TypeError("websites.pageChanged takes { homeId, botId, toBotId, moves: [{ from, to }] } (files.pages.follow), not one page's { from, to }.");
    }
    if (!moves.length) return;
    const options = inHome(homeId);
    const toOf = new Map(moves.map(({ from, to }) => [from, to]));
    const filters = { pathIn: [...toOf.keys()], ...(botId ? { botId } : {}) };
    const publications = await pagePublications.queryAll({ filters, fields: PUBLICATION_FIELDS }, passedOn(options));
    const moving = [];
    const going = [];
    for (const publication of publications) {
      const to = toOf.get(publication.path);
      // A page moved into another bot's folder is that bot's now (Move to…).
      if (to) moving.push({ id: publication.id, path: to, ...(toBotId ? { botId: String(toBotId) } : {}) });
      else going.push(publication);
    }
    const write = { ...passedOn(options), returning: "none" };
    if (moving.length) await pagePublications.patchMany(moving, write);
    if (!going.length) return;
    const found = await websiteOf(options);
    if (found) {
      // One client for the website, and TAKE_DOWNS_AT_ONCE copies at a time: each is a marker read, a list and a delete.
      const site = siteOf(placeOf(found));
      for (let at = 0; at < going.length; at += TAKE_DOWNS_AT_ONCE) {
        await Promise.all(going.slice(at, at + TAKE_DOWNS_AT_ONCE).map((publication) => takeDown(site, publication).catch((error) =>
          console.warn("Taking a deleted page off its home's website failed; its copy stays there.", error?.message))));
      }
    }
    await pagePublications.deleteWhere({ id: going.map((publication) => String(publication.id)) }, write);
  }

  return Object.freeze({
    describe,
    save,
    remove,
    state,
    publish,
    unpublish,
    pageChanged
  });
}

/** Pure helpers the tests reach directly (rule 64). */
export const __testables = Object.freeze({ baseUrlOf, placeFrom, slugOf, stillPublished });
