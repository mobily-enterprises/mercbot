import fs from "node:fs";
import path from "node:path";
import { managesHome } from "@local/account/manages-home";
import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { BOT, CHAT, FilesError, SHARED, rewriteIfUnchanged } from "./fileStore.js";
import { chatArchived, joinFirst, placeNotFound } from "./fileTransfer.js";
import { UPLOAD_LIMIT, tooBig, uploadIncomplete, uploadStopped, writeUpload } from "./uploadedFile.js";
import { READS_AS_SHEET, sheetPreview } from "./sheetPreview.js";

// Types a page may show inline. Anything else (HTML, SVG and PDF included) is only ever downloaded: a browser's PDF
// viewer would run on Mercbot's own address, and won't run sandboxed, so the viewer shows a PDF as pictures of its pages
// (/preview) instead (D-284).
const INLINE = Object.freeze({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  wav: "audio/wav",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  csv: "text/plain; charset=utf-8",
  json: "text/plain; charset=utf-8"
});

const TEXT_LIMIT = 200000;

/**
 * The start of a file as text, at most `chars` characters and whether it has more: only as many bytes as that many
 * characters take at most are read, however big the file is.
 */
async function textStart(real, chars) {
  const handle = await fs.promises.open(real, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc((chars + 1) * 4), 0, (chars + 1) * 4, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    return { text: text.slice(0, chars), more: text.length > chars };
  } finally {
    await handle.close();
  }
}

/**
 * The files of a chat, a bot and the home, for the chat's file cards, the viewer and the file browsers (D-20, D-21,
 * D-36, D-47, R6). Every route is under /api/w/:home/files and names its place in the query: `?chat=` the chat's folder
 * (/files/chat/…), `?bot=` the bot's (/files/bot/…), both a bot in that chat, with the home's (/files/shared/…) every
 * time; without either, the home's folder alone. A chat the caller can't open, a bot not in the home or not in that
 * chat is a 404. What a person does here is their own doing, so a private chat's wider folders take it (D13). The bots'
 * command line (shell.js) runs on the same folders.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {object} capabilities
 * @param {import("./types.js").Files} capabilities.files with `transfer` (fileTransfer.js)
 * @param {{ directory: object, chats: object }} capabilities.records mercbot.bots.records: the chats and bots the caller
 *   may read
 * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads
 */
export function registerRoutes(http, { files, records, uploads }) {
  const { store, apps, storage, pages } = files;
  const router = http.router;
  // Routes for things a home owns (D-36) live under /api/w/:workspaceSlug/…; JSKIT checks the
  // person belongs to that home and fills request.workspace before the handler runs.
  const home = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
  const base = "/api/w/:workspaceSlug/files";

  /**
   * The place the query names (see above), read as the caller: what they can't open is a 404, and its Database files
   * are theirs as far as the apps' gate lets them read the records (D-130 amended 2026-12-23). With `writing`, an
   * archived chat's is refused (409 bots_chat_archived): its files are still read, downloaded and copied out, as
   * fileTransfer.js lets them, but nothing goes in, moves or goes; and a chat's files change only by one of its people
   * (D-74 amended 2026-12-23): someone reading a public room without joining it is refused (403 bots_chat_join_first).
   */
  async function placeOf(request, { writing = false } = {}) {
    const options = await request.callOptions();
    const place = await namedPlace(request, options, { writing });
    return store.readsAs(place, readerOf(request, options));
  }

  /** The caller as the apps' data gate reads them (their own call), for the Database files they read. */
  const readerOf = (request, options) => async () => ({
    options,
    workspaceId: String(request.workspace.id),
    userId: String(request.user.id),
    actor: { type: "person", id: String(request.user.id), name: "Someone" }
  });

  /** Refuses changing a chat's files to someone who isn't one of its people (placeOf). */
  async function seated(request, chatId, options) {
    if (await records.chats.isPerson(chatId, String(request.user.id), options)) return;
    throw joinFirst();
  }

  async function namedPlace(request, options, { writing }) {
    const homeId = String(request.workspace.id);
    const given = (name) => (request.query?.[name] == null || request.query[name] === "" ? null : String(request.query[name]));
    const chatId = given("chat");
    const botId = given("bot");
    if ([chatId, botId].some((id) => id !== null && !/^\d+$/u.test(id))) throw placeNotFound();
    if (chatId && botId) {
      const seat = await records.directory.chatBotOf(botId, chatId, options);
      const found = seat && await records.directory.seatPlaceOf(seat.id, options);
      if (!found) throw placeNotFound();
      if (writing && (await records.chats.find(chatId, options))?.archived_at) throw chatArchived();
      if (writing) await seated(request, chatId, options);
      return store.widened(store.placeFor({ homeId, chatId, chatKind: found.chatKind, botId }));
    }
    if (chatId) {
      const chat = await records.chats.find(chatId, options);
      if (!chat) throw placeNotFound();
      if (writing && chat.archived_at) throw chatArchived();
      if (writing) await seated(request, chatId, options);
      return store.widened(store.placeFor({ homeId, chatId, chatKind: chat.kind }));
    }
    if (botId) {
      if (!(await records.directory.findBot(botId, options))) throw placeNotFound();
      return store.botPlace({ homeId, botId });
    }
    return store.homePlace(homeId);
  }

  /** The file the query names, opened (store.openFile: what's opened is what's checked); the caller closes `handle`. */
  async function find(request) {
    const place = await placeOf(request);
    const virtualPath = String(request.query?.path || "");
    const file = await store.openFile(place, virtualPath);
    return { place, virtualPath, ...file, ext: path.extname(virtualPath).slice(1).toLowerCase(), name: path.basename(virtualPath) };
  }

  function served(work) {
    return async (request, reply) => {
      try {
        await work(request, reply);
      } catch (error) {
        if (!(error instanceof FilesError)) throw error;
        reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
      }
    };
  }

  function headers(reply, { name, type, inline }) {
    const encoded = encodeURIComponent(name);
    reply
      .header("content-type", type)
      .header("content-disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`)
      .header("x-content-type-options", "nosniff")
      // Opened in a tab of its own, a file runs nothing and has no origin of its own (D-284).
      .header("content-security-policy", "sandbox")
      .header("cache-control", "private, no-cache");
  }

  // The file itself, its preview, uploads, the listing for the file browser, moving or renaming, new folders and
  // deleting, all in the place the query names. The file itself is downloaded unless it's a kind a page can safely show,
  // and sent as it's read: a file may be bigger than the server could hold.
  router.register("GET", `${base}/content`, home, served(async function fileContent(request, reply) {
    const file = await find(request);
    const inline = !request.query?.download && Boolean(INLINE[file.ext]);
    headers(reply, { name: file.name, type: inline ? INLINE[file.ext] : "application/octet-stream", inline });
    // The browser keeps the file and checks it each time it's opened: "not modified" until it changes (its inode, size
    // and modification time, a web server's usual file validator).
    const tag = `W/"${[file.stat.ino, file.stat.size, Math.round(file.stat.mtimeMs * 1000)].map((part) => part.toString(36)).join("-")}"`;
    reply.header("etag", tag);
    if (String(request.headers["if-none-match"] || "").split(",").some((asked) => asked.trim() === tag)) {
      await file.handle.close();
      reply.code(304).send();
      return;
    }
    // The stream closes the file once it's sent.
    reply.send(file.handle.createReadStream());
  }));

  // What the viewer shows: a picture as it is, an .xlsx or .csv as a table per sheet, text as text (the viewer renders
  // Markdown), and other files as pictures of their pages, which every browser can show (phones don't show PDFs inside
  // a page). A spreadsheet that can't be read as a table falls back on those.
  router.register("GET", `${base}/preview`, home, served(async function filePreview(request, reply) {
    const file = await find(request);
    try {
      await preview(file, reply);
    } finally {
      await file.handle.close();
    }
  }));

  async function preview(file, reply) {
    // A picture shows as itself and a sound plays, each from /content.
    if (INLINE[file.ext]?.startsWith("image/") || INLINE[file.ext]?.startsWith("audio/")) {
      reply.send({ kind: INLINE[file.ext].startsWith("audio/") ? "sound" : "image" });
      return;
    }
    if (READS_AS_SHEET.has(file.ext)) {
      // A spreadsheet too big to preview says so (sheetPreview.js); one that can't be read as a table is shown as pages.
      const sheet = await sheetPreview(file.real, file.ext).catch((error) => {
        if (error instanceof FilesError) throw error;
        return null;
      });
      if (sheet?.sheets.length) {
        reply.send({ kind: "sheet", ...sheet });
        return;
      }
    }
    if (INLINE[file.ext]?.startsWith("text/")) {
      reply.send({ kind: "text", ...(await textStart(file.real, TEXT_LIMIT)) });
      return;
    }
    const preview = await apps.pagesOf(file.place, file.virtualPath).catch(() => null);
    if (!preview?.pages.length) {
      throw new FilesError(415, "There's no preview for this kind of file.", { code: "files_preview_unsupported" });
    }
    reply.send({
      kind: "pages",
      pages: preview.pages.map((page) => `data:image/png;base64,${page.toString("base64")}`),
      more: preview.more
    });
  }

  // An upload: a file the person attaches in the chat goes in Uploads in the chat's folder (a bot's page, the bot's; the
  // home's Files page, the home's); the file browser names the folder (?folder=/files/bot/Invoices). A name already
  // taken gets a number. A copy that checks pictures and videos checks one before it's kept (D-90).
  router.register("POST", `${base}/upload`, home, served(async function uploadFile(request, reply) {
    const place = await placeOf(request, { writing: true });
    const dirs = await store.prepare(place);
    const uploadsFolder = `${dirs.chat ? CHAT : dirs.bot ? BOT : SHARED}/Uploads`;
    const virtualFolder = String(request.query?.folder || uploadsFolder).replace(/\/+$/u, "");
    const roots = new Map([[CHAT, dirs.chat], [BOT, dirs.bot], [SHARED, dirs.shared]]);
    if (!roots.get(virtualFolder) && !await store.resolve(place, virtualFolder)) {
      throw new FilesError(400, "Files can only go in the folders this page shows.", {
        code: "files_file_destination_invalid"
      });
    }
    const part = await uploads.readSingleMultipartFile(request, {
      fieldName: "file",
      label: "File",
      maxBytes: UPLOAD_LIMIT,
      required: true
    });
    const clean = [...path.basename(part.fileName || "file")]
      .filter((char) => char >= " " && char !== "/" && char !== "\\")
      .join("")
      .trim()
      .slice(-120) || "file";
    const { name: stem, ext } = path.parse(clean);
    let name = clean;
    // Written in the folder opened and checked (store.openFolder), never where a link swapped in after the check leads.
    const folder = await store.openFolder(place, virtualFolder);
    let size;
    try {
      // A name a link holds is taken too, where the link leads or not: a bot's command may have made it (`ln -s`).
      const taken = (candidate) => fs.promises.lstat(folder.entry(candidate)).then(() => true, () => false);
      for (let count = 2; await taken(name); count += 1) name = `${stem} (${count})${ext}`;
      const target = folder.entry(name);
      await writeUpload(part.stream, {
        target,
        media: files.media,
        item: {
          origin: "upload",
          workspaceId: place.homeId,
          userId: request.user.id,
          botId: place.botId ?? null,
          conversationId: place.chatId ?? null,
          // Where it's kept, so a copy's later review can remove it (files.media.remove).
          place,
          path: `${virtualFolder}/${name}`,
          ip: request.ip ?? null
        }
      });
      if (part.stream.truncated || uploadStopped(request)) {
        await fs.promises.rm(target, { force: true });
        throw part.stream.truncated ? tooBig() : uploadIncomplete();
      }
      ({ size } = await fs.promises.stat(target));
    } finally {
      await folder.close();
    }
    await store.settle(place.homeId);
    reply.send({ path: `${virtualFolder}/${name}`, name, size, type: part.mimeType });
  }));

  // The file browser's listing, one folder at a time (?folder=/files/bot/Invoices): its
  // sub-folders and its newest files, or with `q` (Find) those whose name has its letters, found in the whole folder,
  // which Copy to… and Move to… read too.
  router.register("GET", base, home, served(async function listFiles(request, reply) {
    const q = String(request.query?.q ?? "").slice(0, 200);
    reply.send(await store.listFolder(await placeOf(request), String(request.query?.folder || ""), { q }));
  }));
  router.register("POST", `${base}/move`, home, served(async function moveFile(request, reply) {
    const place = await placeOf(request, { writing: true });
    const from = String(request.body?.from || "");
    await store.move(place, from, String(request.body?.to || ""));
    await store.settle(place.homeId);
    // A page's versions and link follow it (D-74). One moved into the place's bot's folder is that bot's now, however
    // it came there: its versions go with it, never left under a bot whose own page at that path would list them.
    await pages.pathChanged({ homeId: place.homeId, botId: place.botId, toBotId: place.botId ?? null, from, to: String(request.body?.to) });
    reply.send({ path: String(request.body?.to) });
  }));
  // The places the person can open, their newest chats (`?q=` searches the older ones by name, `?chat=` adds the one the
  // Files page's address names), and Copy to… and Move to… between any two of them (fileTransfer.js): `from` names a
  // place and a path under its own folder, `to` a place and a folder there.
  router.register("GET", `${base}/places`, home, served(async function listPlaces(request, reply) {
    const caller = { userId: String(request.user.id), q: String(request.query?.q ?? "").slice(0, 200), chat: String(request.query?.chat ?? "") };
    reply.send(await files.transfer.places(caller, await request.callOptions()));
  }));
  router.register("POST", `${base}/transfer`, home, served(async function transferFile(request, reply) {
    const body = request.body ?? {};
    reply.send(await files.transfer.transfer({
      homeId: String(request.workspace.id),
      userId: String(request.user.id),
      mode: body.mode,
      from: body.from,
      to: body.to,
      confirmed: body.confirmed === true
    }, await request.callOptions()));
  }));
  router.register("POST", `${base}/folder`, home, served(async function makeFolder(request, reply) {
    const place = await placeOf(request, { writing: true });
    await store.makeFolder(place, String(request.body?.path || ""));
    await store.settle(place.homeId);
    reply.send({ path: String(request.body?.path) });
  }));
  router.register("DELETE", base, home, served(async function removeFile(request, reply) {
    const place = await placeOf(request, { writing: true });
    const removed = String(request.query?.path || "");
    await store.remove(place, removed);
    await store.settle(place.homeId);
    // A page that goes takes its link with it, so a later page there is never opened by it (D-74).
    await pages.pathChanged({ homeId: place.homeId, botId: place.botId, from: removed, to: null });
    reply.send({ removed });
  }));

  // Ticking a checklist item on a page: the page's Markdown line changes. The page is written only while it is still as
  // the tick read it (rewriteIfUnchanged), so a bot's save or another tick that lands meanwhile, on any server (D-15),
  // is kept and the tick is made again on it; a page that keeps changing is a 409 that says to try again.
  router.register("POST", `${base}/check`, home, served(async function checkItem(request, reply) {
    const place = await placeOf(request, { writing: true });
    const virtualPath = String(request.body?.path || "");
    if (!virtualPath.endsWith(".md")) throw new FilesError(400, "Only pages have checklists.", { code: "files_checklist_not_page" });
    const index = Number(request.body?.line);
    for (let tries = 0; tries < 3; tries += 1) {
      // Opened afresh each try (store.withFile: what's opened is what's checked), so a page a bot saved anew is seen.
      const ticked = await store.withFile(place, virtualPath, async (file) => {
        const text = await fs.promises.readFile(file.real, "utf8");
        const lines = text.split("\n");
        const match = /^(\s*[-*] )\[( |x|X)\]/u.exec(lines[index] ?? "");
        if (!match) throw new FilesError(409, "That checklist item has changed. Reload the page to see it as it is now.", { code: "files_checklist_item_changed" });
        lines[index] = `${match[1]}[${request.body?.checked ? "x" : " "}]${lines[index].slice(match[0].length)}`;
        return rewriteIfUnchanged(file.real, text, lines.join("\n"));
      }, { writing: true });
      if (ticked) {
        await store.settle(place.homeId);
        reply.send({ line: index, checked: Boolean(request.body?.checked) });
        return;
      }
    }
    throw new FilesError(409, "The page changed while it was being ticked. Try again.", { code: "files_page_changed" });
  }));

  // The home's bots for the home's Files page, each leading to its files.
  router.register("GET", `${base}/bots`, home, async function homeBots(request, reply) {
    const bots = await records.directory.homeBotFaces(await request.callOptions());
    reply.send({ bots: bots.map(({ id, name, color, shape }) => ({ id, name, color, shape })) });
  });

  // What the home's bot commands used of the internet today and the most they may (D-127), for Settings → Spending:
  // the whole home's, for everyone in it, as the day's budget is the home's.
  router.register("GET", `${base}/internet`, home, async function internetToday(request, reply) {
    reply.send(await files.internet.today(await request.callOptions(), request.workspace.id));
  });

  // Where the home's files are kept (D-26, D-36). Owners and admins choose it. Settings → Files asks with ?fresh=1, and
  // Mercbot then looks at a Google Drive's folder and space now (D-80); the Files page tells what was last seen.
  router.register("GET", `${base}/storage`, home, served(async function describeStorage(request, reply) {
    reply.send(await storage.describe(await request.callOptions(), { fresh: request.query?.fresh === "1" }));
  }));
  // Choosing other storage moves the home's files there first (D-80); `withoutFiles` switches without them, only when
  // they can't be read where they are. Its move can be cancelled until it switches.
  const managing = (request) => {
    if (!managesHome(request)) {
      throw new FilesError(403, "Only the home's owners and admins can choose where its files are kept.", {
        code: "files_storage_manage_forbidden"
      });
    }
  };
  router.register("PUT", `${base}/storage`, home, served(async function chooseStorage(request, reply) {
    managing(request);
    reply.send(await storage.choose(request.workspace.id, request.body || {}, await request.callOptions()));
  }));
  router.register("DELETE", `${base}/storage/move`, home, served(async function cancelMove(request, reply) {
    managing(request);
    reply.send(await storage.cancelMove(request.workspace.id, await request.callOptions()));
  }));
}
