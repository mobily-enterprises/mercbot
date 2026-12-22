import { RE2JS } from "re2js";
import { useRegExpEngine } from "@mobily-enterprises/cel-js";
import { usePatternEngine } from "../shared/fieldChecks.js";

// People's regular expressions run on the server on RE2's linear-time engine (re2js, a JavaScript port with no native
// build): a field's pattern (D-140), on every write, a public form's included, and `.matches()` in formulas (filters,
// rules, watches). JavaScript's own engine backtracks: "\d*\d*\d*\d*x" took 34 s on 800 characters, holding up the
// server for every home. RE2 has no back-references or look-around, so a field's pattern is refused unless it compiles
// here too (patternProblem). Browsers keep their own RegExp, which only checks what their own person types.
const KEPT = 500;
// readable-check: allow no-process-state - per-process: a cache of compiled RE2 patterns, at most KEPT
const kept = new Map();

/** A pattern compiled once, the last KEPT kept, answering `test(text)` as a RegExp does (a match anywhere in it). */
export function compile(source) {
  if (kept.has(source)) return kept.get(source);
  const re = RE2JS.compile(source);
  const pattern = { test: (text) => re.matcher(String(text)).find() };
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value);
  kept.set(source, pattern);
  return pattern;
}

usePatternEngine(compile);
useRegExpEngine(compile);
