import { readFileSync } from "node:fs";

// Mercbot's components' styles, read from their files, as the client tests draw no styles: a component's or a
// stylesheet's CSS, and the declarations a selector gets there.

/**
 * The CSS of a file under src/, named by its path there or, under src/components/mercbot/, by its name alone: a
 * stylesheet's whole text, or a component's <style> blocks; comments removed.
 * @param {string} file
 */
export function stylesOf(file) {
  const source = readFileSync(new URL(`../../src/${file.includes("/") ? file : `components/mercbot/${file}`}`, import.meta.url), "utf8");
  const css = file.endsWith(".css") ? source : [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map(([, part]) => part).join("\n");
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
}

/** A selector list's selectors, split at its own commas, never at those inside `:is(…)` or another bracket. */
function selectorsOf(list) {
  const found = [""];
  let depth = 0;
  for (const character of list) {
    if ("([".includes(character)) depth += 1;
    if (")]".includes(character)) depth -= 1;
    if (character === "," && depth === 0) found.push("");
    else found[found.length - 1] += character;
  }
  return found.map((selector) => selector.replace(/\s+/gu, " ").trim());
}

/**
 * The declarations of every rule whose selector list includes `selector` (its spaces as one), later ones winning, as
 * { property: value }.
 */
export function rule(css, selector) {
  const wanted = selector.replace(/\s+/gu, " ").trim();
  const declared = {};
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (!selectorsOf(selectors).includes(wanted)) continue;
    const declarations = body.split(";").map((line) => line.split(":")).map(([name, ...value]) => [name.trim(), value.join(":").trim()]);
    Object.assign(declared, Object.fromEntries(declarations.filter(([name]) => name)));
  }
  return declared;
}

/** The rules inside the stylesheet's `@media <query>` blocks, as one stylesheet. */
export const media = (css, query) => [...css.matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/gu)]
  .filter(([, condition]) => condition.replace(/\s+/gu, " ").trim() === query)
  .map(([, , body]) => body)
  .join("\n");
