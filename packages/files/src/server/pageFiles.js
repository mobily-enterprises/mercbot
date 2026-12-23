import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import path from "node:path";
import { isPrivateAddress, publicLookup } from "@local/account/public-address";
import { FilesError } from "./fileStore.js";
import { cssAddresses, pageAddresses, pageNames, rewriteCss, visitLoads } from "./pageDocument.js";

// Nothing from outside (D-74): on save, everything a page would load from anywhere but its own folder
// is copied into "<name>.files/" and the page names the copy: pictures, fonts, video and sound, style
// sheets (and the pictures and fonts they name) and script libraries from other sites, and the
// chat's own pictures by their /files/… path. What can't be copied goes, and the bot is told why. Only
// public internet addresses are fetched (checked on the address connected to), with limits on the
// count, size, kind and time; a GET only reads, so a test copy fetches too (D-69).

// A page's own files, by extension: what each is served as, and what it may stand for.
export const PAGE_FILE_TYPES = Object.freeze({
  png: ["image/png", "image"],
  jpg: ["image/jpeg", "image"],
  jpeg: ["image/jpeg", "image"],
  gif: ["image/gif", "image"],
  webp: ["image/webp", "image"],
  avif: ["image/avif", "image"],
  svg: ["image/svg+xml", "image"],
  ico: ["image/x-icon", "image"],
  woff: ["font/woff", "font"],
  woff2: ["font/woff2", "font"],
  ttf: ["font/ttf", "font"],
  otf: ["font/otf", "font"],
  mp4: ["video/mp4", "media"],
  webm: ["video/webm", "media"],
  ogv: ["video/ogg", "media"],
  mp3: ["audio/mpeg", "media"],
  ogg: ["audio/ogg", "media"],
  wav: ["audio/wav", "media"],
  m4a: ["audio/mp4", "media"],
  vtt: ["text/vtt; charset=utf-8", "track"],
  css: ["text/css; charset=utf-8", "style"],
  js: ["text/javascript; charset=utf-8", "script"]
});
// What a site's answer is, by its content type.
const EXTENSION_OF = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "font/woff": "woff",
  "font/woff2": "woff2",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "font/sfnt": "ttf",
  "application/font-woff": "woff",
  "application/font-woff2": "woff2",
  "application/x-font-ttf": "ttf",
  "application/x-font-otf": "otf",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/ogg": "ogv",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "text/vtt": "vtt",
  "text/css": "css",
  "text/javascript": "js",
  "application/javascript": "js",
  "application/x-javascript": "js"
});
// What each place in a page may hold (pageDocument's kinds): a style sheet's url() a picture or a font.
const ACCEPTS = Object.freeze({
  image: ["image"],
  media: ["media"],
  track: ["track"],
  script: ["script"],
  style: ["style"],
  css: ["image", "font"]
});
// How much a page holds: the files a save copies in, and what a published copy carries (D-84).
export const LIMITS = Object.freeze({
  files: 60,
  fileBytes: 10 * 1024 * 1024,
  totalBytes: 40 * 1024 * 1024,
  seconds: 10,
  allSeconds: 60,
  redirects: 3
});
const AT_ONCE = 4;

class PageFileError extends Error {}

/** A page file's extension, from a name or an address's path, when it is one pages hold. */
function extensionIn(name) {
  const ext = path.posix.extname(String(name || "").split(/[?#]/u)[0]).slice(1).toLowerCase();
  return PAGE_FILE_TYPES[ext] ? ext : null;
}

/** An address's path, its query and fragment left out, decoded: it throws for one that doesn't decode. */
const pathOf = (address) => decodeURIComponent(address.split(/[?#]/u)[0]);

/** A copy's name: its content's hash, then a short readable stem. */
function copyName(data, from, ext) {
  const stem = path.posix.basename(String(from).split(/[?#]/u)[0]).replace(/\.[^.]*$/u, "").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 40);
  return `${createHash("sha256").update(data).digest("hex").slice(0, 12)}${stem ? `-${stem}` : ""}.${ext}`;
}

/**
 * One file from the web, by GET: only http and https, only public addresses, a few redirects, the
 * size limit, and all of it, redirects included, done by `until` (a time), however slowly the site
 * sends. Answers { data, ext }.
 */
async function fetchOutside(address, { insecure, redirects = LIMITS.redirects, maxBytes, until }) {
  const url = new URL(address);
  if (!["http:", "https:"].includes(url.protocol)) throw new PageFileError("it isn't a web address");
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  if (!insecure && isIP(host) && isPrivateAddress(host)) throw new PageFileError("it's a private network address");
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.get(url, {
      headers: { "user-agent": "Mercbot-pages", accept: "*/*" },
      lookup: publicLookup(insecure)
    }, (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (!redirects) return reject(new PageFileError("it redirects too many times"));
        return resolve(fetchOutside(new URL(response.headers.location, url).href, { insecure, redirects: redirects - 1, maxBytes, until }));
      }
      if (status !== 200) {
        response.resume();
        return reject(new PageFileError(`the site answered ${status}`));
      }
      const type = String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const ext = EXTENSION_OF[type] || (["", "application/octet-stream", "binary/octet-stream"].includes(type) ? extensionIn(url.pathname) : null);
      if (!ext) {
        response.resume();
        return reject(new PageFileError(`a page can't hold ${type || "that kind of file"}`));
      }
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > maxBytes) request.destroy(new PageFileError(`it's larger than ${Math.round(maxBytes / 1048576)} MB`));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve({ data: Buffer.concat(chunks), ext }));
      response.on("error", reject);
    });
    const late = setTimeout(() => request.destroy(new PageFileError(`it didn't arrive within ${LIMITS.seconds} seconds`)), Math.max(0, until - Date.now()));
    request.on("close", () => clearTimeout(late));
    request.on("error", (error) => reject(error instanceof PageFileError ? error : new PageFileError(error.message)));
  });
}

/** What one standalone copy has so far (asDataAddress): nothing made, looked up or carried yet. */
const newCopy = () => ({ made: new Map(), known: new Map(), total: 0 });

/**
 * @param {object} dependencies
 * @param {import("./types.js").FileStore} dependencies.store
 * @param {boolean} [dependencies.insecure] Tests only: fetches from local addresses too.
 */
export function createPageFiles({ store, insecure = false }) {
  /**
   * Copies everything the page loads from outside its folder into it, and names the copies; what
   * can't be copied goes. `place` is where the page's /files/… addresses are read (the reply's).
   * @returns {Promise<{ copied: number, removed: { address: string, why: string }[] }>}
   */
  async function bringIn(document, { place, pagePath }) {
    const { folder } = pageNames(pagePath);
    const pageDir = path.posix.dirname(pagePath);
    const folderPath = `${pageDir}/${folder}`;
    const realFolder = await store.resolve(place, folderPath);
    if (!realFolder) throw new PageFileError("pages live in /files/bot or /files/shared");
    const deadline = Date.now() + LIMITS.allSeconds * 1000;
    const copies = new Map();
    const removed = [];
    let total = 0;
    let count = 0;
    // The reply's files the page names, looked up together before any is read (store.existingFiles): where the home
    // keeps its files is asked once a save, not once an address. One named only inside a style sheet is looked up alone.
    const known = new Map();
    const fileAt = (virtualPath) =>
      (known.has(virtualPath) ? known.get(virtualPath) : store.existingFile(place, virtualPath).catch(() => null));
    // An address in the page's own folder ("party.files/…" or "./party.files/…"), and the file it names.
    const inOwnFolder = (address) => address.startsWith(`${folder}/`) || address.startsWith(`./${folder}/`);
    const ownFile = (address) => path.posix.join(pageDir, pathOf(address));

    // The page's folder, made and opened once the first copy is kept, and checked (store.openFolder): copies are written
    // in it as opened, never where a link swapped in after the check leads.
    let opening = null;

    /** Keeps a copy in the page's folder; answers its name there. */
    async function keep(data, from, ext) {
      total += data.length;
      if (total > LIMITS.totalBytes) throw new PageFileError(`the page's files would pass ${LIMITS.totalBytes / 1048576} MB`);
      const name = copyName(data, from, ext);
      opening ??= store.openFolder(place, folderPath);
      await (await opening).write(name, data);
      return name;
    }

    /** One address's bytes and kind: from the web, or from the reply's folders. */
    async function read(address, base) {
      if (++count > LIMITS.files) throw new PageFileError(`a page holds at most ${LIMITS.files} files`);
      if (Date.now() > deadline) throw new PageFileError("copying the page's files took too long");
      if (/^https?:/iu.test(address)) return fetchOutside(address, { insecure, maxBytes: LIMITS.fileBytes, until: Math.min(Date.now() + LIMITS.seconds * 1000, deadline) });
      const virtualPath = address.startsWith("/") ? address : path.posix.join(base, address);
      if (!virtualPath.startsWith("/files/")) throw new PageFileError("it isn't one of your files or a web address");
      const file = await fileAt(pathOf(virtualPath));
      if (!file) throw new PageFileError("that file isn't there");
      const ext = extensionIn(virtualPath);
      if (!ext) throw new PageFileError("a page can't hold that kind of file");
      const { bytes } = await store.readFound(place, file, { most: LIMITS.fileBytes });
      if (!bytes) throw new PageFileError(`it's larger than ${LIMITS.fileBytes / 1048576} MB`);
      return { data: bytes, ext };
    }

    /** A style sheet's own addresses, copied beside it (an @import inside one goes). */
    async function styleSheet(text, from) {
      const found = new Map();
      for (const { url, kind } of cssAddresses(text)) {
        if (kind === "style" || found.has(url) || /^(data|blob):/iu.test(url)) continue;
        try {
          const nested = await read(/^https?:/iu.test(from) ? new URL(url, from).href : url.startsWith("//") ? `https:${url}` : url, path.posix.dirname(from));
          if (!ACCEPTS.css.includes(PAGE_FILE_TYPES[nested.ext][1])) throw new PageFileError("it isn't a picture or a font");
          found.set(url, await keep(nested.data, url, nested.ext));
        } catch (error) {
          found.set(url, null);
          removed.push({ address: url, why: error.message });
        }
      }
      return rewriteCss(text, (url, kind) => (kind === "style" ? null : found.has(url) ? found.get(url) : undefined));
    }

    /** What to do with one address the page loads: leave it, copy it in, or take it away. */
    async function settle(address, kind) {
      const trimmed = address.trim();
      const value = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
      if (!value || /^(data|blob):|^#/iu.test(value)) return undefined;
      if (inOwnFolder(value)) {
        const own = await fileAt(ownFile(value));
        if (own) return undefined;
        throw new PageFileError("it isn't in the page's folder");
      }
      if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^https?:/iu.test(value)) throw new PageFileError("a page can only load web addresses and your files");
      const file = await read(value, pageDir);
      const group = PAGE_FILE_TYPES[file.ext][1];
      if (!ACCEPTS[kind].includes(group)) throw new PageFileError(`it's a ${group} file where a ${kind} belongs`);
      const data = group === "style" ? Buffer.from(await styleSheet(file.data.toString("utf8"), value), "utf8") : file.data;
      return `${folder}/${await keep(data, value, file.ext)}`;
    }

    const unique = new Map();
    for (const { url, kind } of pageAddresses(document)) if (!unique.has(url)) unique.set(url, kind);
    const entries = [...unique.entries()];
    const named = new Set();
    for (const [url] of entries) {
      const value = url.trim();
      try {
        if (inOwnFolder(value)) {
          named.add(ownFile(value));
        } else if (!/^[a-z][a-z0-9+.-]*:|^\/\//iu.test(value)) {
          const virtualPath = value.startsWith("/") ? value : path.posix.join(pageDir, value);
          if (virtualPath.startsWith("/files/")) named.add(pathOf(virtualPath));
        }
      } catch {
        // An address that doesn't decode goes as it did, when it's settled.
      }
    }
    if (named.size) {
      for (const { path: virtualPath, file } of await store.existingFiles(place, [...named])) known.set(virtualPath, file ?? null);
    }
    try {
      for (let start = 0; start < entries.length; start += AT_ONCE) {
        await Promise.all(entries.slice(start, start + AT_ONCE).map(async ([url, kind]) => {
          try {
            copies.set(url, await settle(url, kind));
          } catch (error) {
            copies.set(url, null);
            removed.push({ address: url.slice(0, 300), why: error instanceof PageFileError ? error.message : "it couldn't be read" });
          }
        }));
      }
    } finally {
      await opening?.then((folder) => folder.close(), () => {});
    }
    visitLoads(document, (url) => copies.get(url));
    return { copied: [...copies.values()].filter((value) => typeof value === "string").length, removed };
  }

  /**
   * A page's own file as data: for a standalone copy, which carries everything inside it. A style
   * sheet's own addresses are inlined as well. `copy` is what one copy has so far: `made`, what it has made, by file:
   * each file is read once, and a style sheet named inside itself, or inside one it names, is none there (null while
   * it's being made), so sheets that name each other end; `known`, the files already looked up (asDataAddresses), by
   * path, any other being looked up alone; and `total`, the bytes it carries. Only the page's folder is read, each file
   * up to LIMITS.fileBytes (a larger one is none there), and past LIMITS.totalBytes in all the copy is refused, saying
   * why, as publishing is, since the folder's files may come from a command or an upload at any size.
   * @param {{ made: Map<string, string | null>, known: Map<string, object | null>, total: number }} [copy]
   * @returns {Promise<string | null | undefined>}
   */
  async function asDataAddress(place, pagePath, address, copy = newCopy()) {
    const { made, known } = copy;
    const { folder } = pageNames(pagePath);
    const pageDir = path.posix.dirname(pagePath);
    const value = String(address || "").trim();
    if (!value.startsWith(`${folder}/`)) return undefined;
    let virtualPath;
    try {
      virtualPath = path.posix.join(pageDir, pathOf(value));
    } catch {
      return null;
    }
    if (!virtualPath.startsWith(`${path.posix.join(pageDir, folder)}/`)) return null;
    if (made.has(virtualPath)) return made.get(virtualPath);
    made.set(virtualPath, null);
    const ext = extensionIn(virtualPath);
    const lookUp = () => (known.has(virtualPath) ? known.get(virtualPath) : store.existingFile(place, virtualPath).catch(() => null));
    const file = ext ? await lookUp() : null;
    if (!file) return null;
    let data = (await store.readFound(place, file, { most: LIMITS.fileBytes })).bytes;
    if (!data) return null;
    copy.total += data.length;
    if (copy.total > LIMITS.totalBytes) {
      throw new FilesError(413, `This page's folder holds more than a copy can carry: at most ${LIMITS.totalBytes / 1048576} MB in all. ` +
        "Ask its bot for fewer or smaller files, then download it again.", { code: "files_page_too_big" });
    }
    if (ext === "css") {
      const inner = new Map();
      for (const { url } of cssAddresses(data.toString("utf8"))) {
        if (!inner.has(url)) inner.set(url, await asDataAddress(place, pagePath, `${folder}/${url}`, copy));
      }
      data = Buffer.from(rewriteCss(data.toString("utf8"), (url, kind) => (kind === "style" ? null : inner.get(url))), "utf8");
    }
    const answer = `data:${PAGE_FILE_TYPES[ext][0].replace(/;.*$/u, "")};base64,${data.toString("base64")}`;
    made.set(virtualPath, answer);
    return answer;
  }

  /**
   * asDataAddress for every address a page loads, for a standalone copy: the files of its folder the page names are looked
   * up together (store.existingFiles), so where the home keeps its files is asked once a copy, not once a file; one named
   * only inside a style sheet is looked up alone. Answers each address's data address (asDataAddress), by address.
   * @param {object} place
   * @param {string} pagePath
   * @param {string[]} addresses
   * @returns {Promise<Map<string, string | null | undefined>>}
   */
  async function asDataAddresses(place, pagePath, addresses) {
    const { folder } = pageNames(pagePath);
    const pageDir = path.posix.dirname(pagePath);
    const named = new Set();
    for (const address of addresses) {
      const value = String(address || "").trim();
      if (!value.startsWith(`${folder}/`)) continue;
      try {
        const virtualPath = path.posix.join(pageDir, pathOf(value));
        if (extensionIn(virtualPath)) named.add(virtualPath);
      } catch {
        // An address that doesn't decode is none of the folder's files (asDataAddress).
      }
    }
    // Each of the folder's files is read once for the whole copy, however many addresses name it.
    const copy = newCopy();
    // Where the files can't be looked up together now, each is looked up alone, as asDataAddress does.
    const found = named.size ? await store.existingFiles(place, [...named]).catch(() => []) : [];
    for (const { path: virtualPath, file } of found) copy.known.set(virtualPath, file ?? null);
    const answers = new Map();
    for (const address of addresses) {
      if (!answers.has(address)) answers.set(address, await asDataAddress(place, pagePath, address, copy));
    }
    return answers;
  }

  return Object.freeze({
    bringIn,
    asDataAddress,
    asDataAddresses
  });
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ copyName, extensionIn, fetchOutside, LIMITS });
