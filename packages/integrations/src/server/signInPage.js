import { readFileSync } from "node:fs";
import path from "node:path";
import { serverPage } from "@local/account/server-page";

/**
 * The page's one script, served at /api/connections/sign-in-page.js (registerRoutes.js) rather than written into the
 * page, so it runs under a Content Security Policy without inline scripts (D-110).
 * - A sign-in that took Mercbot's own tab (on a phone, which left the way back in this tab's session storage,
 *   signInReturn.js) goes straight back once connected.
 * - One in a window of its own tells this browser's Mercbot tabs how it went, and once connected and one of them
 *   answers, closes itself.
 * - Close closes the window; where the browser won't let a page close its window, it says to close the tab instead.
 *   Try again (a sign-in that didn't connect) starts the same account's sign-in again, from where it began (/connect,
 *   which left its own address in session storage), and the small Back to Mercbot goes to Mercbot, or the way back.
 * - The Copy button copies the approval link.
 * - A page with a next step (connected to GitHub, with Mercbot's GitHub App to install there, D-128) stays open for it.
 */
export const SIGN_IN_PAGE_SCRIPT = `const connected = document.querySelector("main")?.dataset.result === "connected";
const stays = document.querySelector("main")?.dataset.next === "1";
const take = (key) => {
  try {
    const value = sessionStorage.getItem(key) || "";
    sessionStorage.removeItem(key);
    return /^\\/(?![\\/\\\\])/u.test(value) ? value : "";
  } catch {
    return "";
  }
};
const back = take("mercbot-sign-in-back");
const again = take("mercbot-sign-in-again");
const closeButton = document.querySelector("[data-close]");
const againLink = document.querySelector("[data-again]");
if (back) document.querySelector("[data-back]").href = back;
if (!connected && again) {
  againLink.href = again;
  againLink.hidden = false;
  closeButton.hidden = true;
}
const closeWindow = () => {
  window.close();
  // Still here: the browser keeps windows a page didn't open itself.
  setTimeout(() => {
    closeButton.hidden = true;
    document.querySelector("[data-close-yourself]").hidden = false;
  }, 300);
};
closeButton.addEventListener("click", closeWindow);
if (back && connected && !stays) {
  location.replace(back);
} else if (!back && typeof BroadcastChannel === "function") {
  const channel = new BroadcastChannel("mercbot-sign-in");
  channel.onmessage = (event) => {
    if (event.data?.kind === "here" && connected && !stays) window.close();
  };
  channel.postMessage({ kind: "finished", ok: connected });
}
document.querySelector("[data-copy]")?.addEventListener("click", (event) => {
  navigator.clipboard.writeText(document.getElementById("approval").value);
  event.currentTarget.textContent = "Copied";
});
`;

/**
 * Text made safe to put in HTML.
 * @param {unknown} text
 */
function escape(text) {
  return String(text).replace(/[&<>"']/gu, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Mercbot's cloud (favicon.svg, D-44), written into the page: the page comes from a provider's redirect, and its own
 * address may be the only one the server answers before Mercbot opens. Read once, from the app's folder as the catalogue
 * is; without it the page has no picture.
 */
function readLogo() {
  try {
    const svg = readFileSync(path.resolve(process.cwd(), "favicon.svg"), "utf8").replace(/<!--[\s\S]*?-->/gu, "").replace(/>\s+</gu, "><").trim();
    return svg.replace(/^<svg /u, '<svg class="logo" width="56" height="56" aria-hidden="true" focusable="false" ');
  } catch {
    return "";
  }
}
const LOGO = readLogo();

// The sign-in page's own parts, beside the server page's look (serverPage.js): Mercbot's cloud over the title (22px at
// 600, a page's title on the type scale), the approval link in an outlined field (8px corners), its main button the
// `dark` pill and Copy the `neutral` one (30px, 15px corners, 13px), Close beside a next step a text button in
// `primary`, and the small Back to Mercbot a link (docs/ui-style.md, sections 1, 2, 4 and 6). The field grows to its
// whole link where the browser can size a field by its content, so a phone shows all of it.
const SIGN_IN_STYLE = "<style>main{width:100%;max-width:440px}.logo{display:block;margin:0 auto 12px}" +
  "h1{margin:0 0 8px;color:var(--on-surface);font-size:22px;line-height:28px;font-weight:600}" +
  ".approval{margin-top:16px;text-align:left}" +
  ".approval label{display:block;margin-bottom:4px;font-size:12px;line-height:16px}" +
  ".approval textarea{display:block;width:100%;box-sizing:border-box;padding:8px 12px;" +
  "border:1px solid var(--outline-variant);border-radius:8px;background:transparent;color:var(--on-surface);" +
  "font:12px/16px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;resize:none;field-sizing:content}" +
  ".approval button,.main,.plain{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;" +
  "height:30px;padding:0 14px;border:0;border-radius:15px;font:inherit;font-size:13px;line-height:18px;" +
  "text-decoration:none;cursor:pointer}" +
  ".approval button{margin-top:8px;background:var(--surface-container-high);color:var(--on-surface)}" +
  ".approval button:hover{background:var(--surface-container-highest)}" +
  ".main{background:var(--inverse-surface);color:var(--inverse-on-surface)}" +
  ".plain{padding:0 12px;background:transparent;color:var(--primary)}" +
  ".plain:hover{background:color-mix(in srgb,var(--primary) 8%,transparent)}" +
  ".actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;max-width:none;margin-top:24px}" +
  ".closing{color:var(--on-surface)}.back{max-width:none;margin-top:16px;font-size:13px;line-height:18px}" +
  "[hidden]{display:none}</style>";

/**
 * The small page a provider's sign-in ends on, in Mercbot's look, light or dark (D-110, serverPage.js): Mercbot's cloud,
 * a title and a sentence, the approval link for an IT department when there is one, then one main button, Close (or Try
 * again, when it didn't connect and there is a sign-in to start again), and under it a small Back to Mercbot. Its script
 * does what they do (SIGN_IN_PAGE_SCRIPT). `next` is a step still to take elsewhere, its link the main button, before
 * Close.
 * @param {string} title
 * @param {string} text
 * @param {{ approval?: string, connected?: boolean, next?: { href: string, label: string } | null }} [details]
 */
export function signInPage(title, text, { approval = "", connected = false, next = null } = {}) {
  const approvalBlock = approval
    ? `<p class="approval"><label for="approval">Approval link for your IT department</label>` +
      `<textarea id="approval" readonly rows="3">${escape(approval)}</textarea>` +
      `<button type="button" data-copy>Copy the link</button></p>`
    : "";
  const nextLink = next ? `<a class="main" href="${escape(next.href)}">${escape(next.label)}</a> ` : "";
  const actions = `<p class="actions">${nextLink}<button type="button" class="${next ? "plain" : "main"}" data-close>Close</button>` +
    `<a class="main" data-again href="/" hidden>Try again</a>` +
    `<span class="closing" data-close-yourself hidden>You can close this tab now.</span></p>` +
    `<p class="back"><a data-back href="/">Back to Mercbot</a></p>` +
    `<script src="/api/connections/sign-in-page.js" defer></script>`;
  return serverPage({
    title: escape(title),
    head: SIGN_IN_STYLE,
    body: `<main data-result="${connected ? "connected" : "failed"}"${next ? ` data-next="1"` : ""}>` +
      `${LOGO}<h1>${escape(title)}</h1><p>${escape(text)}</p>` +
      `${approvalBlock}${actions}</main>`
  });
}
