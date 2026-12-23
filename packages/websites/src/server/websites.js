import { randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { isPrivateAddress, publicLookup } from "@local/account/public-address";
import { sealedColumn } from "@local/account/vault-crypto";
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
// How long a home's website's lease lasts (claim), and how often a publish or unpublish under way renews it (whileHeld).
// An upload has no bound of its own short enough for a lease that is never renewed: each S3 request may take 140
// seconds (two tries of 10 to connect and 60 to answer, s3Site.js) and a page of 60 files is about 14 of them one after
// another. Renewed every 30 seconds, it holds for as long as its upload takes, and three renewals may fail in a row
// before it ends; a server that stopped mid-upload holds the website 2 minutes at most.
const LEASE_SECONDS = 120;
const LEASE_RENEW_MS = 30_000;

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

/** What a website's place is sealed for (the account's sealed values): its home's row, keyed by the home's id. */
const WEBSITE_AT = "home_websites:settings";

/**
 * home_websites' sealed settings, for the account's re-seal upkeep: read and written with the websites feature's own
 * handle, each bound to its home.
 * @param {{ homeWebsites: object }} resources
 * @param {(reason: string) => object} systemContext
 * @returns {import("@local/account/server/types").SealedColumn}
 */
export function websiteColumn(resources, systemContext) {
  return sealedColumn({
    name: "home_websites.settings",
    handle: resources.homeWebsites,
    field: "settings",
    place: WEBSITE_AT,
    rowOf: (record) => String(record.workspaceId),
    fields: ["workspaceId"],
    options: () => ({ context: systemContext("seal again homes' websites' keys as the key keeper in use seals now") })
  });
}

const notSetUp = () => new WebsiteError(409, "Set up your website first, in Settings → Website.", { code: "websites_not_set_up" });
// The home's website is held by another publish or change (its lease, claim).
const busy = () => new WebsiteError(409, "Another publish or change of the home's website is under way: try again in a moment.", { code: "websites_busy" });
// A page deleted in the home's files while it was being published (pageChanged took its publication away).
const pageGone = () => new WebsiteError(404, "This page isn't here.", { code: "websites_page_not_found" });
// A website's first publish, unconfirmed: it puts the page on the internet.
const confirmFirst = () => new WebsiteError(409, "Publishing puts this page on the internet, for anyone. Confirm to go on.", { code: "websites_confirm_first" });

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
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values, which seal a website's place for its home's row; without them no website is set up
 */
export function createWebsites({ resources, systemContext, env, pages, runsThisCopy, check = checkAnswer, publishCheck = null, sealed }) {
  const { homeWebsites, pagePublications } = resources;
  const mayPublish = publishGate(publishCheck);
  /** The options of following a page's moves, which run after the files' own route already allowed them. */
  const inHome = (homeId) => ({ context: systemContext("follow a published page as it moves or goes in its home's files").forWorkspace(String(homeId)) });

  /** The sealed values a website's place is sealed with, or the refusal while this server can't keep secrets. */
  function sealer() {
    if (!sealed?.ready) {
      throw new WebsiteError(503, "This server can't keep a website's keys safe: it has no vault key.", { code: "websites_vault_key_missing" });
    }
    return sealed;
  }

  async function websiteOf(options) {
    const [found] = await homeWebsites.queryAll({ fields: WEBSITE_FIELDS }, passedOn(options));
    return found ?? null;
  }
  /** A website's place, its settings opened on its home's row (the call's home). */
  const placeOf = async (found, options) => ({
    kind: found.kind,
    ...await sealer().open(found.settings, WEBSITE_AT, String(resolveWorkspaceScopeValue(options?.context)))
  });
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
    const place = await placeOf(found, options);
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
    sealer();
    const found = await websiteOf(options);
    const previous = found ? await placeOf(found, options) : null;
    const baseUrl = baseUrlOf(input.baseUrl);
    const place = { ...placeFrom(input || {}, previous), setUpByRunner };
    if (!setUpByRunner && (await onPrivateNetwork(baseUrl))) {
      const host = new URL(baseUrl).host;
      throw new WebsiteError(403, `${host} is on a private network. Only the people who run this copy of Mercbot can give the website an address there: enter the address it's served at on the internet, or ask them to set the website up.`, {
        code: "websites_address_private", params: { host }
      });
    }
    const moving = previous && !samePlace(previous, place) ? await pagesOn(options, "changing where the website uploads") : null;
    if (moving) throw moving; // before the new place is checked, which reaches it
    await siteOf(place).check();
    const { kind, ...settings } = place;
    // Sealed for the home's row before the claim, so the key keeper is never asked while its row is held.
    const sealedSettings = await sealer().seal(settings, WEBSITE_AT, String(resolveWorkspaceScopeValue(options?.context)));
    // Saved under the website's claim, so never while a publish holds it, and its pages read again in the claim's
    // transaction: a page published since the first look is on it now, so its place still doesn't change.
    await claim(options, async (held, txOptions) => {
      const current = held ? await placeOf(held, txOptions) : null;
      const published = current && !samePlace(current, place) ? await pagesOn(txOptions, "changing where the website uploads") : null;
      if (published) throw published;
      const stillConfirmed = current && samePlace(current, place) && held.baseUrl === baseUrl && held.confirmedAt;
      const confirmedAt = stillConfirmed ? new Date(held.confirmedAt).toISOString() : null;
      await homeWebsites.createMany([{ kind, baseUrl, settings: sealedSettings, confirmedAt }], {
        ...txOptions, onConflict: { keys: ["workspaceId"], action: "merge" }, returning: "none"
      });
    });
    return describe(options);
  }

  /**
   * Forgets the home's website: only once no page is published on it, so none is left that Mercbot can't take back.
   * Under the website's claim, so never while a publish holds it.
   */
  async function remove(homeId, options) {
    await claim(options, async (_held, txOptions) => {
      const published = await pagesOn(txOptions, "removing the website");
      if (published) throw published;
      await homeWebsites.deleteWhere({ workspaceId: String(homeId) }, { ...txOptions, returning: "none" });
    });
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
   * -3…), reserved before anything is uploaded, in the transaction of the publish's claim (`txOptions`): a home's
   * publishes run one at a time (claim), so a page's publication is never reserved twice.
   */
  async function reserve(page, txOptions) {
    const existing = await publicationOf(page, txOptions);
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
        ...txOptions, onConflict: { keys: ["workspaceId", "slug"], action: "ignore" }, returning: "records"
      });
      if (created) return { ...row, id: created.id };
    }
    throw new WebsiteError(409, `${SAME_NAMES} pages with this name are published already. Rename this one first.`, { code: "websites_slug_exhausted" });
  }

  /** The end of a lease taken or renewed now: LEASE_SECONDS on, on the database's clock. */
  const leaseEnd = () => homeWebsites.raw("now() + make_interval(secs => ?)", [LEASE_SECONDS]);

  /**
   * Claims the home's website (its lease, D-84): in one short transaction the lease is taken while it is free (none, or
   * ended, as one whose server stopped ends) on the database's clock, and `work` runs with the website as claimed (null
   * without one) and the transaction's options. A lease another publish or change holds refuses it (busy). A home's
   * publishes, unpublishes, saves and removal of its website run one at a time this way: the website holds the copy
   * each publication names, and never moves or goes from under a page being published. With `keep`, the lease is held
   * past the transaction, for an upload with none open (whileHeld) and a `release` after; without it, the transaction
   * lets it go. A failed `work` takes the claim back with its transaction. Answers `work`'s answer and the lease's token.
   */
  async function claim(options, work, { keep = false } = {}) {
    const token = randomUUID();
    const answer = await pagePublications.withTransaction(passedOn(options), async (txOptions) => {
      const taken = await homeWebsites.patchWhere({ publishingFree: true }, { publishingUntil: leaseEnd(), publishingBy: token }, {
        ...txOptions, returning: "count"
      });
      const [held] = await homeWebsites.queryAll({ fields: WEBSITE_FIELDS }, txOptions);
      if (held && !taken) throw busy();
      const done = await work(held ?? null, txOptions);
      if (!keep) await letGo(token, txOptions);
      return done;
    });
    return { token, answer };
  }

  const letGo = (token, txOptions) =>
    homeWebsites.patchWhere({ publishingBy: token }, { publishingUntil: null, publishingBy: null }, { ...txOptions, returning: "none" });

  /** Lets a kept lease go (claim), with `work`'s record of what it held the website for, in one short transaction. */
  function release(token, options, work = async () => {}) {
    return pagePublications.withTransaction(passedOn(options), async (txOptions) => {
      await work(txOptions);
      await letGo(token, txOptions);
    });
  }

  /**
   * Runs `upload` under a kept lease with no transaction open and no connection held but for a renewal, every
   * LEASE_RENEW_MS on the database's clock, so a slow one keeps the website. A failed renewal is logged; the next tries
   * again.
   */
  async function whileHeld(token, options, upload) {
    const renew = () => homeWebsites.patchWhere({ publishingBy: token }, { publishingUntil: leaseEnd() }, { ...passedOn(options), returning: "none" })
      .catch((error) => console.warn("Renewing the lease on a home's website failed; the next renewal tries again.", error?.message));
    const timer = setInterval(renew, LEASE_RENEW_MS);
    timer.unref();
    try {
      return await upload();
    } finally {
      clearInterval(timer);
    }
  }

  /** Lets a kept lease go after a failed upload, with `undo`; a failure of that is logged, as the lease ends by itself. */
  const releaseAfterFailure = (token, options, undo) => release(token, options, undo).catch((error) =>
    console.warn("Letting a home's website go after a failed upload failed; its lease ends by itself.", error?.message));

  /** Takes the publication's copy off the site, when it's still the one Mercbot put there. */
  async function takeDown(site, publication) {
    const there = await site.read(publication.slug);
    if (there.exists && there.marker === publication.marker) await site.remove(publication.slug);
  }

  /**
   * Publishes the page to the home's website, or publishes it again: its copy replaces whatever this page had there.
   * Anything else already at its address stays and the publish is refused. Then its address is read back. The website is
   * claimed in one short transaction, which reserves the page's publication; the copy goes up with no transaction open
   * (whileHeld); and a second short one records it and lets the website go. A first publish that fails takes what it put
   * up back off, and its reservation back as it lets go, and a page deleted meanwhile (pageChanged) has its copy taken back off.
   */
  async function publish({ confirmed, ...page }, options) {
    const userId = resolveAuditActorId(options?.context) ?? null;
    const allowed = await mayPublish({ kind: "publish", workspaceId: page.homeId, subjectId: page.botId, path: page.path, userId });
    if (!allowed.ok) throw new WebsiteError(403, allowed.message || "Pages from this home can't be published right now.", { code: "websites_publish_refused" });
    const found = await websiteOf(options);
    if (!found) throw notSetUp();
    if (!found.confirmedAt && !confirmed) throw confirmFirst();
    const stamp = randomBytes(18).toString("base64url");
    const copy = await pages.published(page, { stamp });
    // The website as the claim read it is the one published to, confirmed first if it changed since.
    const { token, answer: { held, place, site, publication } } = await claim(options, async (website, txOptions) => {
      if (!website) throw notSetUp();
      if (!website.confirmedAt && !confirmed) throw confirmFirst();
      const where = await placeOf(website, txOptions);
      return { held: website, place: where, site: siteOf(where), publication: await reserve(page, txOptions) };
    }, { keep: true });
    const id = String(publication.id);
    const url = urlOf(held.baseUrl, publication.slug);
    let publishedAt;
    try {
      publishedAt = await whileHeld(token, options, async () => {
        const there = await site.read(publication.slug);
        if (there.exists && there.marker !== publication.marker) {
          throw new WebsiteError(409, `Something Mercbot didn't put there is at ${url} already. Move it away, or rename the page.`, { code: "websites_place_taken", params: { url } });
        }
        const index = { path: "index.html", type: "text/html; charset=utf-8", content: Buffer.from(copy.html, "utf8") };
        await site.put(publication.slug, [markerFile(publication.marker), ...copy.files, index]);
        const now = new Date().toISOString();
        const recorded = await pagePublications.patchWhere({ id }, { publishedAt: now }, { ...passedOn(options), returning: "count" });
        if (recorded) return now;
        await takeDown(site, publication);
        throw pageGone();
      });
    } catch (error) {
      // A first publish's copy that went up partway (its marker, some files) comes back off before its reservation goes,
      // or its marker would name a publication there no longer is, and refuse the page's next publish as someone else's.
      if (!publication.publishedAt) {
        await takeDown(site, publication).catch((failure) =>
          console.warn("Taking a failed first publish's copy back off a home's website failed.", failure?.message));
      }
      await releaseAfterFailure(token, options, async (txOptions) => {
        if (!publication.publishedAt) await pagePublications.deleteWhere({ id }, { ...txOptions, returning: "none" });
      });
      throw error;
    }
    await release(token, options, async (txOptions) => {
      if (!held.confirmedAt) await homeWebsites.patchWhere({ workspaceId: String(page.homeId) }, { confirmedAt: publishedAt }, { ...txOptions, returning: "none" });
    });
    return {
      website: { baseUrl: held.baseUrl },
      publication: { url, publishedAt },
      confirmFirst: false,
      // A website set up by someone who doesn't run the copy is read back at public internet addresses only.
      check: await check(url, stamp, { guarded: place.setUpByRunner !== true })
    };
  }

  /**
   * Takes the page off the home's website, under the website's claim as a publish is: its copy is taken off with no
   * transaction open (whileHeld), and its publication goes as the website is let go. One that isn't there is already
   * off; one with no website left is only forgotten.
   */
  async function unpublish(page, options) {
    const { token, answer: taking } = await claim(options, async (held, txOptions) => {
      const publication = await publicationOf(page, txOptions);
      if (publication && held) return { publication, site: siteOf(await placeOf(held, txOptions)) };
      if (publication) await pagePublications.deleteWhere({ id: String(publication.id) }, { ...txOptions, returning: "none" });
      return null;
    }, { keep: true });
    if (!taking) {
      await release(token, options);
      return state(page, options);
    }
    try {
      await whileHeld(token, options, () => takeDown(taking.site, taking.publication));
    } catch (error) {
      await releaseAfterFailure(token, options);
      throw error;
    }
    await release(token, options, (txOptions) => pagePublications.deleteWhere({ id: String(taking.publication.id) }, { ...txOptions, returning: "none" }));
    return state(page, options);
  }

  /**
   * Follows pages as they move or go in their home's files (files.pages.follow), all of one move or delete at once:
   * each publication moves with its page and keeps its address, or its copy is taken off the website and the
   * publication goes. A copy that can't be taken off now stays on the website. Pages moved into another bot's folder
   * (`toBotId`) become that bot's. One read of the publications, one patch and one delete, however many pages moved,
   * and no transaction open while copies are taken off. It claims no lease, so it never waits for a publish or is
   * refused by one: each copy is taken off only while it holds its own publication's marker, and a publish of a page
   * that went meanwhile finds its publication gone and takes its own copy back off (publish). The pages have moved or
   * gone already, so a failure here (the database out of reach) is logged and never answers the move as failed: their
   * publications stay as they were.
   * @param {{ homeId: string, botId: string | null, toBotId?: string | null, moves: Array<{ from: string, to: string | null }> }} change
   */
  async function pageChanged({ homeId, botId, toBotId = null, moves }) {
    if (!Array.isArray(moves)) {
      throw new TypeError("websites.pageChanged takes { homeId, botId, toBotId, moves: [{ from, to }] } (files.pages.follow), not one page's { from, to }.");
    }
    if (!moves.length) return;
    await followed({ homeId, botId, toBotId, moves }).catch((error) => console.warn(
      "Following pages that moved or went on their home's website failed; they moved anyway, and their publications stay where they were.",
      error?.message
    ));
  }

  /** pageChanged's work, on a change already checked. */
  async function followed({ homeId, botId, toBotId, moves }) {
    const options = inHome(homeId);
    const toOf = new Map(moves.map(({ from, to }) => [from, to]));
    const filters = { pathIn: [...toOf.keys()], ...(botId ? { botId } : {}) };
    const publications = await pagePublications.queryAll({ filters, fields: PUBLICATION_FIELDS }, options);
    const moving = [];
    const going = [];
    for (const publication of publications) {
      const to = toOf.get(publication.path);
      // A page moved into another bot's folder is that bot's now (Move to…).
      if (to) moving.push({ id: publication.id, path: to, ...(toBotId ? { botId: String(toBotId) } : {}) });
      else going.push(publication);
    }
    const write = { ...options, returning: "none" };
    if (moving.length) await pagePublications.patchMany(moving, write);
    if (!going.length) return;
    const found = await websiteOf(options);
    if (found) {
      // One client for the website, and TAKE_DOWNS_AT_ONCE copies at a time: each is a marker read, a list and a delete.
      const site = siteOf(await placeOf(found, options));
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
