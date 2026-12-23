// The names Mercbot retired (help/WRITING.md lists the words in use) and the scanner that finds them in what a person,
// or a bot, reads: a .vue file's template and the string literals of its script, every .js file's string literals, a
// JSON file's strings and a Markdown file's paragraphs. Comments and code are left out, so code names (directChat,
// gallery parts) stay. retiredScreenNames.test.js runs it over the tree, and feeds it fixtures to prove what it reads.

// Each retired name, the name that replaced it and, for a name retired in one place alone, the files it's retired in.
export const RETIRED_NAMES = [
  [/\bConnect apps\b/u, "Connect accounts"],
  [/\bdirect (?:chat|message)s?\b/iu, "private chat"],
  // A room was once a Public or Private chat: the capital P marks the kind, mid-sentence or as a label of its own
  // ("a Private chat", "Public chat"). "Private chat" opening a sentence is the one-to-one private chat and stays.
  [/(?<=[\p{Ll},;:] )Public chats?\b|^Public chats?$/u, "Public room"],
  [/(?<=[\p{Ll},;:] )Private chats?\b|^Private chats?$/u, "Private room"],
  [/\bgallery\b/iu, "Mercbot's templates or your home's templates"],
  [/\bMercbot's library\b/u, "Mercbot's templates"],
  [/\bApp templates\b/u, "Mercbot's templates"],
  // Apps' templates are ready-made apps; a bot's template keeps its name, so New bot's picker still searches templates.
  [/\bSearch templates\b/u, "Search ready-made apps", (file) => /^(?:src\/components\/apps|packages\/apps)\//u.test(file)],
  [/\bAsk Builder\b/u, "Ask the Builder"]
];

// Where one piece a person reads ends and the next begins. Between two marks the text is one piece, however it's
// wrapped: a sentence never joins the next string, and a wrapped one is read whole.
const BREAK = "\u0000";

const blank = (text) => text.replace(/[^\n]/gu, " ");

/** What an escape in a string literal reads as: a newline or tab as a space, a line continuation as nothing. */
const escaped = (char) => (/[ntrvfb]/u.test(char) ? " " : char === "\n" ? "\n" : char);

/**
 * A script's string literals in place, everything else blanked (newlines kept, so lines still match the file): code,
 * comments, regular expressions and a template literal's ${…} parts. Literals joined by `+` alone are one piece; any
 * other code between two literals ends a piece.
 */
function scriptText(source) {
  let out = "";
  let at = 0;
  let last = ""; // the last character of code before this point, to tell a regular expression from a division
  let joins = false; // only whitespace, comments and `+` since the last literal ended
  const depth = []; // open ${…} parts of template literals, each its count of open braces
  while (at < source.length) {
    const char = source[at];
    const next = source[at + 1];
    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", at);
      const stop = end === -1 ? source.length : end;
      out += blank(source.slice(at, stop));
      at = stop;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", at + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += blank(source.slice(at, stop));
      at = stop;
    } else if (char === "'" || char === '"' || char === "`" || (char === "}" && depth.at(-1) === 0)) {
      const resumes = char === "}";
      if (resumes) depth.pop();
      const quote = resumes ? "`" : char;
      let stop = at + 1;
      let text = joins && !resumes ? "" : BREAK;
      while (stop < source.length && source[stop] !== quote && !(quote === "`" && source[stop] === "$" && source[stop + 1] === "{")) {
        if (source[stop] === "\\") {
          stop += 1;
          text += escaped(source[stop]);
        } else {
          text += source[stop];
        }
        stop += 1;
      }
      out += text;
      if (quote === "`" && source[stop] === "$") {
        depth.push(0);
        out += BREAK;
        at = stop + 2;
        joins = false;
      } else {
        at = stop + 1;
        joins = true;
      }
      last = "a";
    } else if (char === "/" && (last === "" || /[(,=:[!&|?{};+\-*%<>~^]/u.test(last) || /\b(?:return|typeof|case|of|in)$/u.test(out.trimEnd()))) {
      let stop = at + 1;
      let inClass = false;
      while (stop < source.length && (inClass || source[stop] !== "/") && source[stop] !== "\n") {
        if (source[stop] === "\\") stop += 1;
        else if (source[stop] === "[") inClass = true;
        else if (source[stop] === "]") inClass = false;
        stop += 1;
      }
      out += BREAK + blank(source.slice(at, stop + 1));
      at = stop + 1;
      last = "a";
      joins = false;
    } else {
      if (char === "{" && depth.length) depth[depth.length - 1] += 1;
      if (char === "}" && depth.length) depth[depth.length - 1] -= 1;
      if (!/\s/u.test(char)) {
        last = char;
        if (char !== "+") {
          if (joins) out += BREAK;
          joins = false;
        }
      }
      out += char === "\n" ? "\n" : " ";
      at += 1;
    }
  }
  return `${out}${BREAK}`;
}

/**
 * A template's readable text in place: its text nodes, a {{ … }}'s string literals, and its attributes' values, a
 * plain one as it is and a bound one's (:, @, #, v-) string literals, each its own piece. Tags, names and HTML comments
 * end a piece.
 */
function templateText(template) {
  return template
    .replace(/<!--[\s\S]*?-->/gu, (comment) => BREAK + blank(comment) + BREAK)
    .replace(/<\/?[\w-]+(?:\s+[^\s"'>=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>|\{\{([\s\S]*?)\}\}/gu, (tag, mustache) => {
      if (mustache !== undefined) return `${BREAK}  ${scriptText(mustache)}  `;
      const inside = tag.replace(/([^\s"'>=/<]+)(\s*=\s*)("[^"]*"|'[^']*')|[^\n]/gu, (whole, name, equals, quoted) => {
        if (!name) return whole === "\n" ? "\n" : " ";
        const value = quoted.slice(1, -1);
        const read = /^(?:[:@#]|v-)/u.test(name) ? scriptText(value) : value;
        return `${blank(name + equals)}${BREAK} ${read} ${BREAK}`;
      });
      return BREAK + inside + BREAK;
    });
}

/** A .vue file's readable text in place: its template's text, and its scripts' string literals. */
function vueText(source) {
  return source.replace(/(<template[^>]*>)([\s\S]*)(<\/template>)|(<script[^>]*>)([\s\S]*?)(<\/script>)|<style[\s\S]*?<\/style>/gu, (whole, open, template, close, scriptOpen, script) => {
    if (open) return BREAK + blank(open) + BREAK + templateText(template) + BREAK + blank(close) + BREAK;
    if (scriptOpen) return BREAK + blank(scriptOpen) + scriptText(script) + blank("</script>") + BREAK;
    return BREAK + blank(whole) + BREAK;
  });
}

/** A Markdown file's paragraphs: a blank line, a list item or a heading starts a new piece. */
const markdownText = (source) => source.replace(/\n(?=[ \t]*(?:\n|[-*+] |\d+\. |#))/gu, `\n${BREAK}`);

/**
 * The pieces of a file a person or a bot reads, each with the line it starts on, its whitespace collapsed. A piece of
 * one lowercase word is a code value (a part's kind such as "gallery", a class name, a JSON key), never read as a word.
 * @param {string} file the file's path, its extension choosing how it's read
 * @param {string} source
 * @returns {Array<{ line: number, text: string }>}
 */
export function readablePieces(file, source) {
  const text = file.endsWith(".vue") ? vueText(source) : file.endsWith(".md") ? markdownText(source) : scriptText(source);
  const pieces = [];
  let line = 1;
  for (const raw of text.split(BREAK)) {
    const read = raw.replace(/\s+/gu, " ").trim();
    const lead = raw.slice(0, raw.length - raw.trimStart().length);
    if (read && !/^[a-z][\w.-]*$/u.test(read)) pieces.push({ line: line + (lead.match(/\n/gu)?.length ?? 0), text: read });
    line += raw.match(/\n/gu)?.length ?? 0;
  }
  return pieces;
}

/**
 * Every retired name in these files, as `file:line "name": use <new name>`, except where `allowed` keeps it: an entry
 * `[file, word, why, piece]` keeps `word` (every retired word when null) in that file, in the pieces `piece` matches
 * when it's given. `as` is the path a name retired in one place alone is checked against (the file's own by default).
 * @param {Array<{ file: string, source: string, as?: string }>} files
 * @param {Array<[string, string | null, string, RegExp?]>} [allowed]
 * @returns {string[]}
 */
export function findRetired(files, allowed = []) {
  const found = [];
  for (const { file, source, as = file } of files) {
    for (const { line, text } of readablePieces(file, source)) {
      for (const [pattern, now, retiredIn = () => true] of RETIRED_NAMES) {
        const match = retiredIn(as) && pattern.exec(text);
        if (!match) continue;
        const kept = allowed.some(([allowedFile, word, , piece]) =>
          allowedFile === file && (word === null || word === match[0]) && (!piece || piece.test(text)));
        if (!kept) found.push(`${file}:${line} "${match[0]}": use ${now}`);
      }
    }
  }
  return found;
}
