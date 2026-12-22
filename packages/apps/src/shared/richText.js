import { isFormula } from "./formulas.js";

// An app's words without CSS (D-334): a text part in Markdown or muted, a callout around words or parts, and a block of
// code. The platform draws each (AppNode.vue, AppCallout.vue, AppCode.vue) in the theme's roles, so no app styles its
// own words. Markdown is a safe subset, rendered by the chat's library (src/components/mercbot/richText.js): what it
// leaves as words the save check refuses here, so the Builder writes what will be drawn.

/** A text part's tones, past its size: muted is the quieter on-surface-variant, for a time or an aside. */
export const TEXT_TONES = Object.freeze(["muted"]);
/** A text part's formats: plain words unless it says markdown. */
export const TEXT_FORMATS = Object.freeze(["markdown"]);
/** A callout's tones, each a Material 3 container: neutral a surface container, the others the notice's. */
export const CALLOUT_TONES = Object.freeze(["neutral", "primary", "success", "warning", "danger"]);

const HTML_TAG = /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?\/?>/u;
const PICTURE = /!\[([^\]]*)\]\(/u;
// A link's address, which may hold one level of brackets ("javascript:alert(1)").
const LINK = /\]\(\s*((?:[^()\s]|\([^()\s]*\))+)/gu;
const LINK_ADDRESS = /^(?:https:\/\/|mailto:|tel:)/iu;
const LANGUAGE = /^[a-z][a-z0-9+#.-]{0,19}$/u;

/** A text part's Markdown, which reads as body or small text and holds only what the platform draws. */
export function checkTextPart(path, node, report) {
  if (node.format !== "markdown") return;
  if (node.icon !== undefined || ["headline", "title"].includes(node.size)) {
    report(`${path}.format`, "Markdown is reading text, body or small: a section's title is a plain text part, its icon beside it.");
  }
  if (typeof node.value !== "string" || isFormula(node.value)) return;
  const tag = HTML_TAG.exec(node.value);
  if (tag) report(`${path}.value`, `Markdown here has no HTML: the platform shows <${tag[1].toLowerCase()}> as words. Use **bold**, _italic_, [links](https://…), lists and \`code\`.`);
  const picture = PICTURE.exec(node.value);
  if (picture) report(`${path}.value`, `Markdown here shows no pictures: link to it instead, [${picture[1] || "picture"}](https://…).`);
  for (const [, address] of node.value.matchAll(LINK)) {
    if (!LINK_ADDRESS.test(address)) report(`${path}.value`, `a link goes to an https://, mailto: or tel: address; ${address} is shown as words.`);
  }
}

/** A callout holds its words or its parts, one or the other. */
export function checkCallout(path, node, report) {
  const words = node.value !== undefined && node.value !== "";
  if (!words && node.content === undefined) report(path, 'a callout holds its words in value, or its parts in content: { "type": "callout", "value": "…" }.');
  if (words && node.content !== undefined) report(path, "a callout holds its words in value, or its parts in content, not both: put the words in a text part first.");
}

/** A code part's code, and its language as a short name. */
export function checkCode(path, node, report) {
  if (node.value === undefined || node.value === "") report(`${path}.value`, "a code part needs its code: words, or a formula giving them.");
  if (node.language !== undefined && (typeof node.language !== "string" || !LANGUAGE.test(node.language))) {
    report(`${path}.language`, 'is the code\'s language as a short name, such as "js", "python" or "shell".');
  }
}
