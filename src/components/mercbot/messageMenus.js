import { appFetch } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@jskit-ai/http-web/client";
import { namedText } from "./mentions.js";

// Acting on a message in the chat: the reactions a bot's message offers, and the
// right-click menus of a message and of a picture.

/** The reactions shown on hovering a bot's message, then the rest behind "More reactions". */
export const QUICK_REACTIONS = Object.freeze(["👍", "👎", "❤️", "😂", "🎉"]);
export const MORE_REACTIONS = Object.freeze(["🙌", "👀", "🔥", "🙏", "😮", "😢", "✅"]);
/** The row of six at the top of a bot message's right-click menu. */
export const MENU_REACTIONS = Object.freeze([...QUICK_REACTIONS, "🙏"]);

/** A message as plain text, for Copy: its text, its mentions as names, or a list's heading and bullets. */
export const plainText = ({ body }) => namedText(body.text, body.mentions, body.skills, body.mentionedPeople)
  || [body.heading, ...(body.bullets || [])].filter(Boolean).join("\n");

/**
 * The reference a reply that failed shows ("… mention Ref A7K2."), which its Copy reference copies for reporting the
 * problem: Mercbot's server logged the failure under it. The page's error line keeps it as `ref` (useChatWork.js); a
 * bot's sorry for a reply that failed on the server as its `body.ref` (botReplies.js). "" on a reply that failed
 * without one, and on every other message.
 */
export const referenceOf = (message) =>
  (message?.kind === "error" && message.ref) || (message?.kind === "text" && message.role === "bot" && message.body?.ref) || "";

/**
 * A message's right-click menu: Reply and Copy, each with its icon, Copy reference on a reply that failed with one
 * (`referenceOf`), then the items a copy built on Mercbot adds (`added`, addedActions.js, D-226). A bot's message
 * adds the reaction row above them (MercbotContextMenu's `reactions`).
 * @param {object} message
 * @param {{ reply: (message: object) => void, copy: (copied: { text: string, what: string }) => void, added?: Array<{ title: string, icon?: string, run: () => void }> }} actions
 */
export function messageMenuItems(message, { reply, copy, added = [] }) {
  return [
    { title: "Reply", icon: "$reply", run: () => reply(message) },
    { title: "Copy", icon: "$contentCopy", run: () => copy({ text: plainText(message), what: "Message" }) },
    ...(referenceOf(message) ? [{ title: "Copy reference", icon: "$dataObject", run: () => copy({ text: referenceOf(message), what: "Reference" }) }] : []),
    ...added
  ];
}

/**
 * A picture's right-click menu: copy it as a picture, or save it as a file.
 * @param {{ src: string, fileName: string }} picture
 * @param {{ copyPicture: (src: string) => void, savePicture: (picture: { src: string, fileName: string }) => void }} actions
 */
export function pictureMenuItems(picture, { copyPicture, savePicture }) {
  return [
    { title: "Copy image", icon: "$contentCopy", run: () => copyPicture(picture.src) },
    { title: "Save image", icon: "$download", run: () => savePicture(picture) }
  ];
}

/** A picture's file as PNG, which every browser's clipboard takes; other kinds are drawn again as PNG. */
async function pngOf(src) {
  // A server's picture from the server (inside an app too); one already whole (a data: or blob: address) as it is. Any
  // other address is refused (serverUrl) before anything is sent: inside an app the request carries the app's sign-in,
  // which goes to the app's server only (security pass).
  const whole = /^(?:data|blob):/iu.test(src);
  const response = await appFetch(whole ? src : serverUrl(src), { credentials: "include" });
  if (!response.ok) throw new Error(`The picture didn't load (${response.status}).`);
  const blob = await response.blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("The picture couldn't be copied."))), "image/png"));
}

/**
 * Copies a picture to the clipboard. The clipboard item takes the picture while it loads, so the
 * copy still counts as the person's own click.
 * @param {string} src
 */
export function copyPictureToClipboard(src) {
  return navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(src) })]);
}

/**
 * Saves a picture as a file, under its own name.
 * @param {{ src: string, fileName: string }} picture
 */
export function savePictureAsFile({ src, fileName }) {
  const link = document.createElement("a");
  link.href = src;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
}
