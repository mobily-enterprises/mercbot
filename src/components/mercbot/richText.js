import MarkdownIt from "markdown-it";
import { icons } from "../../theme/icons.js";

// Bot replies as rich text. Raw HTML is off, so model output can't inject markup.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: false });

const escapeHtml = (text) => markdown.utils.escapeHtml(text);
const KEYWORDS = /^(true|false|null|undefined|const|let|var|function|return|if|else|for|while|import|export|from|class|new|async|await|def|None|True|False)$/u;

// Light colouring: string values lilac, keywords and literals crimson, keys and punctuation plain.
export function highlightCode(code) {
  return code.replace(/("(?:[^"\\\n]|\\.)*"(?=\s*:))|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|([A-Za-z_][\w]*)|([^"'`A-Za-z_]+)/gu, (match, key, string, word, other) => {
    if (key) return escapeHtml(key);
    if (string) return `<span class="mb-code__string">${escapeHtml(string)}</span>`;
    if (word) return KEYWORDS.test(word) ? `<span class="mb-code__keyword">${word}</span>` : escapeHtml(word);
    return escapeHtml(other);
  });
}

markdown.renderer.rules.fence = (tokens, index) =>
  `<pre class="mb-code"><code>${highlightCode(tokens[index].content.replace(/\n$/u, ""))}</code></pre>`;
markdown.renderer.rules.code_block = markdown.renderer.rules.fence;

const SKILL_ICON = `<svg class="mb-skill-link__icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="${icons.deployedCode}"/></svg>`;

const APP_HOSTS = {
  "github.com": "github",
  "calendar.google.com": "google-calendar",
  "mail.google.com": "gmail",
  "drive.google.com": "google-drive",
  "docs.google.com": "google-drive"
};

// A page is kept in the chat's folder, the bot's or the home's (D-112 R6).
const PAGE_PATH = /^\/files\/(chat|bot|shared)\/(?:[^?#]+\/)?Pages\/[^/?#]+\.(html|md)$/u;
// A page named without its folder ("Pages/plan.html"), as replies saved before a link kept its whole path hold it
// (2026-12-18), and as a bot reading them may write it: no address of the app's, so it's found among the chat's pages.
const PAGE_NAME = /^(?![/\\])(?![a-z][a-z\d+.-]*:)(?!(?:.*\/)?\.\.?\/)(?:[^?#:]+\/)?Pages\/[^/?#]+\.(html|md)$/iu;
function decodeLink(href) {
  try {
    return decodeURI(String(href || ""));
  } catch {
    return "";
  }
}

markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index];
  // A skill the bot saved: opens the skill in the app instead of a web page.
  const skill = /^skill:(\d+)$/u.exec(token.attrGet("href") || "");
  if (skill) return `<a class="mb-skill-link" href="#" data-skill="${skill[1]}">${SKILL_ICON}`;
  // A page the bot saved, named by its path (D-74): opens the page in place of the chat.
  const page = PAGE_PATH.exec(decodeLink(token.attrGet("href")));
  if (page) return `<a class="mb-link mb-page-link" href="#" data-page="${escapeHtml(page[0])}">`;
  const named = PAGE_NAME.exec(decodeLink(token.attrGet("href")));
  if (named) return `<a class="mb-link mb-page-link" href="#" data-page-name="${escapeHtml(named[0])}">`;
  token.attrSet("target", "_blank");
  token.attrSet("rel", "noopener noreferrer");
  token.attrJoin("class", "mb-link");
  // A link into a connected app (a repository, a calendar event) is a chip with the app's logo, which Mercbot serves.
  // Any other link is its words alone: no site icon, since fetching one would tell each linked site that the chat was
  // opened, before anyone follows the link.
  const app = APP_HOSTS[linkHost(token.attrGet("href"))];
  if (app) {
    token.attrJoin("class", "mb-link--app");
    return `${self.renderToken(tokens, index, options)}<img class="mb-link__app" src="/api/plugins/${app}/logo.svg?tile=1" alt="" width="14" height="14">`;
  }
  return self.renderToken(tokens, index, options);
};

// A picture a reply names is a link to it, by its words or else its address, never fetched as the chat opens: a reply a
// stranger's email or web page steered would otherwise have the page call an address carrying what the bot read.
// markdown-it has checked the address already (no javascript:, vbscript:, file: or data: but a picture's).
markdown.renderer.rules.image = (tokens, index, options, env, self) => {
  const src = tokens[index].attrGet("src") || "";
  const words = self.renderInlineAsText(tokens[index].children || [], options, env) || src;
  return `<a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer" class="mb-link">${escapeHtml(words)}</a>`;
};

/** A link's host name; "" for a relative or malformed one. */
function linkHost(href) {
  try {
    return new URL(href).hostname;
  } catch {
    return "";
  }
}

/**
 * The page a reply names without its folder ("Pages/plan.html"): the newest page card in the chat whose path ends in it,
 * or a private chat's page waiting on its Share it card (its file in the chat's folder); else the bot's folder, where
 * a page is saved.
 * @param {string} name
 * @param {{ kind: string, body?: any }[]} messages the open chat's
 */
export function pageNamed(name, messages) {
  const tail = `/${name}`;
  for (const message of [...messages].reverse()) {
    const path = message.kind === "page" ? message.body?.path : message.body?.purpose === "share-file" ? message.body.share?.from : null;
    if (typeof path === "string" && path.endsWith(tail)) return path;
  }
  return `/files/bot/${name}`;
}

export function renderRichText(text) {
  return markdown.render(String(text || ""));
}

// An app's Markdown words (D-334), in the same library, held to a safe subset: paragraphs, bold, italic, links, bullet
// and numbered lists, inline code and code blocks, drawn as a reply's. No HTML, no pictures, no headings, quotes or
// tables (a section's title is its own text part), and a link only to an https, mailto or tel address: anything else
// stays words. An app's words may be a record's, which anyone with the link may have written.
const appMarkdown = new MarkdownIt("zero", { html: false, linkify: true, breaks: false })
  .enable(["list", "fence", "code", "emphasis", "link", "image", "backticks", "escape", "entity", "linkify", "newline"]);
const APP_LINK = /^(?:https:\/\/|mailto:|tel:)/iu;
appMarkdown.validateLink = (url) => APP_LINK.test(String(url).trim());
appMarkdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
appMarkdown.renderer.rules.fence = markdown.renderer.rules.fence;
appMarkdown.renderer.rules.code_block = markdown.renderer.rules.fence;
// A picture is found only to be shown as the words that named it, loading nothing.
appMarkdown.renderer.rules.image = (tokens, index, options, env, self) =>
  escapeHtml(`![${self.renderInlineAsText(tokens[index].children || [], options, env)}](${tokens[index].attrGet("src") || ""})`);
appMarkdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet("target", "_blank");
  tokens[index].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, index, options);
};

/** An app's Markdown words as HTML: the safe subset above, everything else as words. */
export function renderAppText(text) {
  return appMarkdown.render(String(text ?? ""));
}
