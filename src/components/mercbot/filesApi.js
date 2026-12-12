import { appFetch } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@jskit-ai/http-web/client";
import { csrfToken, httpClient as client, tokenRefused } from "./httpClient.js";
import { serverAddress } from "./serverAddress.js";
import { homePath } from "./homeApi.js";
import { placeQuery } from "./chatPlace.js";
import { uploadFile as sendForm } from "@/components/apps/uploadFile.js";

// The files a person sees (D-20, D-21, D-47, D-112 R6): the file itself, and what the viewer shows for it. Every route is
// /files…, naming where: a chat and a bot in it (the chat's folder, the bot's and the home's shared one: listed as
// chat, bot and shared), a chat alone, a bot alone (its own folder and the shared one), or neither (the home's folder).
// A chat not given is the one open here (chatPlace.js); null names none.
const query = (path) => `path=${encodeURIComponent(path)}`;
const filesBase = () => homePath("/files");
const placeParts = (botId, chat) => [placeQuery({ chat }), botId ? `bot=${encodeURIComponent(botId)}` : ""].filter(Boolean).join("&");
/** A query's part after its separator ("?" first, "&" after another), or "" when there's none. */
const joined = (separator, part) => (part ? `${separator}${part}` : "");
const and = (botId, chat) => joined("&", placeParts(botId, chat));
const first = (botId, chat) => joined("?", placeParts(botId, chat));
/** The chat a page's address names, as its whole query. */
const inChat = (chat) => joined("?", placeQuery({ chat }));
// A file's address for a picture, a sound or a download link (serverAddress: the path on the web, a signed link inside
// a phone app).
export const fileUrl = (botId, path, { download = true, chat } = {}) =>
  serverAddress(`${filesBase()}/content?${query(path)}${download ? "&download=1" : ""}${and(botId, chat)}`);
export const previewUrl = (botId, path, chat = undefined) => `${filesBase()}/preview?${query(path)}${and(botId, chat)}`;

// The file browser (D-47): one place's folders (a chat's, through a bot in it or alone; a bot's own; or, naming neither,
// the home's), changing them, and the places themselves.
export const filesApi = {
  // One folder's listing; with `q` (Find), only the entries whose name has those letters, found in the whole folder.
  list: (botId, folder, chat, q = "") =>
    client.request(`${filesBase()}?folder=${encodeURIComponent(folder)}${q ? `&q=${encodeURIComponent(q)}` : ""}${and(botId, chat)}`),
  folders: (botId, chat) => client.request(`${filesBase()}/folders${first(botId, chat)}`),
  move: (botId, from, to, chat) => client.request(`${filesBase()}/move${first(botId, chat)}`, { method: "POST", body: { from, to } }),
  makeFolder: (botId, path, chat) => client.request(`${filesBase()}/folder${first(botId, chat)}`, { method: "POST", body: { path } }),
  remove: (botId, path, chat) => client.request(`${filesBase()}?${query(path)}${and(botId, chat)}`, { method: "DELETE" }),
  // The places the person can open (the home's folder, each bot's, their newest chats), for the file browser's places
  // and the place picker: { places: [{ kind: "home" } | { kind: "bot", botId, … } | { kind: "chat", chatId, … }], more },
  // `more` when they have older chats; with `q`, only the chats named so, found on the server; with `chat`, that chat too
  // when the person can open it (the one the Files page's address names).
  places: (q = "", chat = "") => {
    const asked = new URLSearchParams({ ...(q ? { q } : {}), ...(chat ? { chat } : {}) }).toString();
    return client.request(homePath(`/files/places${joined("?", asked)}`));
  },
  // A file or folder copied or moved from one place to another (`place` is { kind, botId | chatId }): its new path.
  // 409 `files_wider_needs_confirm` until `confirmed` when it leaves a private chat for a wider place.
  transfer: ({ mode, from, to, confirmed = false }) =>
    client.request(homePath("/files/transfer"), { method: "POST", body: { mode, from, to, ...(confirmed ? { confirmed: true } : {}) } })
};

// A bot's HTML pages (D-74): the address its frame loads, ticks, versions with Restore, and a standalone copy. A page in
// a chat's folder (/files/chat/…) names the chat (`chat`, else the open one); one in the bot's own folder needs none.
// Old Markdown pages (.md) tick by line.
const pagesBase = (botId) => homePath(`/bots/${botId}/pages`);
const pageQuery = (path, chat) => `${query(path)}${joined("&", placeQuery({ chat }))}`;
export const isHtmlPage = (path) => /\.html$/u.test(String(path));
/**
 * A page the home can share beyond its viewer (D-74, pageDocument.js isPagePath): an .html file in a Pages folder of a
 * bot's folder for everyone or of the home's. A page in a chat's folder is that chat's only.
 */
export const isHomePage = (path) => /^\/files\/(bot|shared)\/(.+\/)?Pages\/[^/]+\.html$/u.test(String(path));
export const pageCopyUrl = (botId, path, chat = undefined) => serverAddress(`${pagesBase(botId)}/copy?${pageQuery(path, chat)}`);
export const pagesApi = {
  frame: (botId, path, chat = undefined) => client.request(`${pagesBase(botId)}/frame?${pageQuery(path, chat)}`),
  tick: (botId, path, items, chat = undefined) =>
    client.request(`${pagesBase(botId)}/ticks${inChat(chat)}`, { method: "POST", body: { path, items } }),
  // A page of the page's versions, newest first ({ versions, more }); `before` is the last one shown.
  versions: (botId, path, chat = undefined, before = undefined) =>
    client.request(`${pagesBase(botId)}/versions?${pageQuery(path, chat)}${joined("&", before ? `before=${encodeURIComponent(before)}` : "")}`),
  restore: (botId, path, versionId, chat = undefined) =>
    client.request(`${pagesBase(botId)}/restore${inChat(chat)}`, { method: "POST", body: { path, versionId } })
};

// Ticks or unticks an old Markdown page's checklist item.
export const checkPageItem = (botId, path, line, checked, chat = undefined) => client.request(`${filesBase()}/check${first(botId, chat)}`, { method: "POST", body: { path, line, checked } });

// Opens the file in its app on the desktop of the computer of the chat it's in (D-23, D-197).
export const openOnComputer = (chatId, path) =>
  client.request(homePath(`/chats/${encodeURIComponent(chatId)}/computer/open`), { method: "POST", body: { path } });

// Kinds the desktop's apps open.
export const EDITABLE = new Set(["docx", "doc", "odt", "rtf", "xlsx", "xls", "xlsm", "ods", "pptx", "pdf"]);

const KINDS = [
  { exts: ["docx", "doc", "odt", "rtf", "md", "txt"], label: "Document", icon: "$description" },
  { exts: ["xlsx", "xls", "xlsm", "ods", "csv"], label: "Spreadsheet", icon: "$tableView" },
  { exts: ["pptx"], label: "Presentation", icon: "$slideshow" },
  { exts: ["pdf"], label: "PDF", icon: "$pictureAsPdf" },
  { exts: ["png", "jpg", "jpeg", "gif", "webp"], label: "Image", icon: "$image" }
];

export function fileKind(name) {
  const ext = String(name).split(".").pop().toLowerCase();
  return KINDS.find((kind) => kind.exts.includes(ext)) || { label: ext ? ext.toUpperCase() : "File", icon: "$draft" };
}

/** A size in bytes as people read it; "" for a size not known. */
export function formatSize(bytes) {
  if (bytes === null || bytes === undefined || bytes === "" || !Number.isFinite(Number(bytes))) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

// Where the home keeps its files (D-26, D-36). `fresh` (Settings → Files) has Mercbot look at a Google Drive's folder
// and space now (D-80); without it, what was last seen. Choosing other storage starts moving the files there, which
// owners and admins can cancel until it switches; `withoutFiles` switches without them when they can't be read.
export const storageApi = {
  get: ({ fresh = false } = {}) => client.request(homePath(`/files/storage${fresh ? "?fresh=1" : ""}`)),
  choose: (choice) => client.request(homePath("/files/storage"), { method: "PUT", body: choice }),
  cancelMove: () => client.request(homePath("/files/storage/move"), { method: "DELETE" })
};

// What the home's bot commands used of the internet today (UTC) and their limits (D-127): { received, sent,
// connections, homeDay, commandIn, commandOut, perMinute, startsAgainAt }, bytes but perMinute.
export const internetApi = {
  today: () => client.request(homePath("/files/internet"))
};

/**
 * A file sent to a folder from the file browser, as uploadFile, telling how much has gone (`onProgress`) and stopped by
 * `signal` (a Cancel), through uploadFile.js; a refusal keeps the server's code, as uploadFile's does.
 */
export async function sendToFolder(botId, file, folder = "", chat = undefined, { onProgress, signal } = {}) {
  try {
    return await sendForm(`${filesBase()}/upload?folder=${encodeURIComponent(folder)}${and(botId, chat)}`, file, { onProgress, signal });
  } catch (error) {
    throw Object.assign(error, { code: error.data?.code || null });
  }
}

// A file attached in the chat goes into the chat's folder (its Uploads, unless `folder` says), with the page's CSRF token
// (httpClient.js), read again and sent once more only if the server refused it.
export async function uploadFile(botId, file, folder = "", chat = undefined) {
  const address = `${filesBase()}/upload?folder=${encodeURIComponent(folder)}${and(botId, chat)}`;
  const send = async (fresh) => {
    const form = new FormData();
    form.append("file", file, file.name);
    const response = await appFetch(serverUrl(address), { method: "POST", credentials: "include", headers: { "csrf-token": await csrfToken(fresh) }, body: form });
    return { response, body: await response.json().catch(() => ({})) };
  };
  let { response, body } = await send(false);
  if (tokenRefused(response.status, body)) ({ response, body } = await send(true));
  // With the refusal's code, as the HTTP client's errors carry it (a Drive to sign in again, D-80).
  if (!response.ok) throw Object.assign(new Error(body.error || "That file didn't upload."), { status: response.status, code: body.code || null });
  return body;
}
