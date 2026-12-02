# Patches to installed packages

Fixes for bugs in installed packages, applied by `patch-package` from the
`postinstall` script, so they're reapplied after every `npm ci` (workspace
setup and deployment).

- `vite+8.3.5.patch`: development's bundled mode shows a "Bundling in progress" page while it
  rebuilds, which reloads only through Vite's live-update connection; through a proxy that
  connection may never arrive and the page waits forever. The patch makes that page also refresh
  itself every 3 seconds. Development only; production builds don't use it.
- `@jskit-ai+agent-runtime+0.1.60.patch`: a goal that stops at a limit says "…without finishing:
  <objective>. Ask to carry on", adding a full stop after the objective even when it already ends in
  one ("A big job.."). The patch adds it only when the objective doesn't end in `.`, `!` or `?`.

- `@marcbachmann+cel-js+8.0.0.patch`: CEL's `string.matches()` always compiles its pattern with
  JavaScript's RegExp, which backtracks (`\d*\d*\d*\d*x` took 34 s on 800 characters). The patch adds
  `useRegExpEngine(compile)`, so Mercbot's server runs it on RE2's linear-time engine (re2js, `packages/apps/src/server/patterns.js`);
  browsers keep RegExp. It also adds `useOrderGuard(guard)`, asked before `<`, `<=`, `>` and `>=` compare, so
  Mercbot's formulas leave an empty field out of an order comparison, as SQL does (`packages/apps/src/shared/formulas.js`).

`patch-package` builds new patches with git, which this workspace's managed git
doesn't allow, so write the diff by hand against the published package
(`npm pack <pkg>@<version>`), then check it with `npx patch-package --reverse`
and `npx patch-package`.
