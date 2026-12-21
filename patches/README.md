# Patches to installed packages

Fixes for bugs in installed packages, applied by `patch-package` from the
`postinstall` script, so they're reapplied after every `npm ci` (workspace
setup and deployment). Each is a stopgap until the package's own release has the fix, and is removed then. A JSKIT
bug is reported to JSKIT at once; Mercbot's JSKIT patches were all removed when JSKIT 0.2.155 had their fixes (D-261).

- `vite+8.3.8.patch`: development's bundled mode shows a "Bundling in progress" page while it
  rebuilds, which reloads only through Vite's live-update connection; through a proxy that
  connection may never arrive and the page waits forever. The patch makes that page also refresh
  itself every 3 seconds. Development only; production builds don't use it.
- `@marcbachmann+cel-js+8.0.0.patch`: CEL's `string.matches()` always compiles its pattern with
  JavaScript's RegExp, which backtracks (`\d*\d*\d*\d*x` took 34 s on 800 characters). The patch adds
  `useRegExpEngine(compile)`, so Mercbot's server runs it on RE2's linear-time engine (re2js, `packages/apps/src/server/patterns.js`);
  browsers keep RegExp. It also adds `useOrderGuard(guard)`, asked before `<`, `<=`, `>` and `>=` compare, so
  Mercbot's formulas leave an empty field out of an order comparison, as SQL does (`packages/apps/src/shared/formulas.js`).
- `@jskit-ai+agent+0.1.13.patch`: the agent loop took a step the output limit stopped while still thinking, with
  no words yet, for a finished answer with nothing in it: the reply ended asking the person to say "carry on"
  instead of carrying on by itself as out of steps or time does. The patch counts it as unfinished
  (`tests/server/cutReplies.test.js`). Reported to JSKIT.
