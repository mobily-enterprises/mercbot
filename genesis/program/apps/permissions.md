# Permissions in a home

Every member sees every app and view (D-66) and changes every table, unless an owner or admin made the table private
(D-138, data.md). Owners and admins otherwise only choose the home's settings. Public apps are the boundary to the
outside.

## Sources

- Main: `packages/apps/src/server/registerRoutes.js`
- `packages/apps/src/server/apps.js`
- `packages/apps/src/server/views.js`
- `packages/apps/src/server/dataGate.js`
- `src/components/apps/AppDetailsPanel.vue`
- `src/components/apps/ViewActions.vue`
- `migrations/20261113120000_baseline.cjs`
- `src/components/apps/appReadOnly.js`
- `packages/apps/src/server/jobReach.js`
- `packages/apps/src/server/scriptDrafts.js`

## Public contract

- Every member of a home lists, opens and uses every app and view; an app's routes answer 404
  only when the home has no such app. Every bot sees every view (`view_list`, `view_get`, search).
- Every member reads, creates, changes, marks obsolete, restores and imports into every table that isn't private
  (D-138: owners, admins and chosen people only; data.md); every change is audited with who made it. A table is made
  private from the start when its template says `access: "managers"` (`registry.createTable`'s `access`, the only one it
  takes, else 400 `apps_table_access_invalid`; D-138 amended 2026-12-23): Staff records' private details and the Hiring
  pipeline's tables, and Shortlist's (templates.md); Leave requests and New starter onboarding stay the home's. A table
  the home already has keeps its access on install; an owner's or admin's update narrows an open one to the template's,
  once (`templates.js` `templateAccess`, noted on the app as `access:<table>`), and a member's never does. A public
  app's visitor reaches only a table everyone may read (`tableAccess.js` `allows`), whatever its visitor access lists.
- A running app's tables (`GET /apps/:slug`) each say `canChange` for the person; its screens hide what would change a
  table they may only read (`appReadOnly.js`: buttons, the FAB, quick add, forms' buttons, a list's tick, trailing button,
  menu items and swipe, a table's row buttons, a button opening a dialog that changes it; boards don't move; a record's
  form is read-only), each part keeping its place. The server refuses such a change anyway.
- On a private table, a field's removal impact (`GET …/app-data/fields/:id/impact`) is shown only to whom may read the
  table, and the field is removed (`POST …/app-data/fields/:id/remove`) only by whom may change it; anyone else gets 403
  `apps_table_private`.
- Anyone in the home may retire a view or bring it back. Only the Builder changes a view an app
  shows, so apps don't break.
- Owners and admins (`workspace.settings.update`) choose the Builder, make an app public, set the
  home's and an app's look, switch scripts off and on, choose the web addresses scripts may call,
  and install templates; and (since 2026-11-27) the home's time zone for apps, what an app sends by itself (D-137,
  sending.md) and who can see and change each table (D-138). On a public app they alone narrow visitor access at once and publish or
  restore a version that lets visitors reach more (D-66, `public.md`); everyone sees the list.
- Only owners and admins publish, or restore, a new or changed job that works on everyone's records of a personal table
  (D-145, amended 2026-12-23; `jobReach.js` `checkJobReach`, from `apps.publish` and `apps.restore` before anything goes
  live): the personal tables its code names as quoted keys, or the one it watches (`personalReached`); a member's is 403
  `apps_job_personal`, "Only the home's owners and admins can publish a job that works on everyone's records of a table
  that is each person's own: <Tables>.", and nothing of it goes live. A job left as it runs (same code and settings),
  and an app not changed from its ready-made template (D-141), pass.
- Whoever publishes or restores is what a screen's, a button's or a rule's script may reach of a private table
  (`publishedBy`, `scriptDrafts.js` `publisherOf`, D-138 amended 2026-12-23), whoever uses it; and a member's such
  script, once it read a personal table in a run, changes no shared table and sends nothing out in that run (scripts.md).
  An owner or admin who checks a member's script publishes the app to let it reach more.
- No answer carries `access`, `writers` or `editors`. The access, share, writers and apps-people
  routes are gone, and there are no `app_members` or `app_table_editors` tables (D-78); the `apps.access` and
  `app_tables.writers` columns stay, named by no table resource and read by no server, until the
  next release drops them.

## Proved by

- `tests/server/appsReadOnlyTables.integration.test.js`
- `tests/client/appReadOnly.vitest.js`
- `tests/server/appsPermissions.integration.test.js`
- `tests/server/appsMemberRoutes.test.js`
- `tests/server/oldPermissionColumns.integration.test.js`
- `tests/server/appsPrivateTables.integration.test.js`
- `tests/server/appsPersonalTables.integration.test.js` (a member's publish of a job reaching a personal table)
