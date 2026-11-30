/**
 * A failed update no longer forks an app (D-169, amended 2026-11-30): until then, Has updates whose draft didn't pass
 * its save check, or whose upgrade failed, left the app exactly as it was but set its `forked_at`, so it lost the
 * one-click Update and its update became an AI merge by the Builder (the owner: "Why am I not getting the ability to
 * just update?"). This clears `forked_at` on the template apps so marked that have no change of their own, the inverse
 * of `20261207120000_apps_forked.cjs`'s forkChanged: no version but their template's ("From the … template", "Updated
 * from the … template"), and no script the Builder saved or took away. A script's change makes no version of its own
 * when the app has a draft already (its template's, before it's published: scriptDrafts.js), so the Builder's script
 * rows (`created_by` a bot: templates save as the person or Mercbot, and only the Builder saves scripts otherwise) and
 * its script audit events (a removal leaves no row) keep an app a fork too.
 * Only changes data, adding nothing and taking nothing away a release reads: a release before this, still serving,
 * reads `forked_at` as it always did, and an app unforked here offers Update there too.
 * @param {import('knex').Knex} knex
 */
async function unforkUnchanged(knex) {
  await knex.raw(`
    update apps set forked_at = null
    where template_key is not null and forked_at is not null and not exists (
      select 1 from app_versions v
      where v.app_id = apps.id and v.summary not like 'From the % template' and v.summary not like 'Updated from the % template'
    ) and not exists (
      select 1 from app_scripts s where s.app_id = apps.id and s.created_by->>'type' = 'bot'
    ) and not exists (
      select 1 from audit_events e
      where e.workspace_id = apps.workspace_id and e.via->>'appId' = apps.id and e.action = 'script' and e.actor->>'type' = 'bot'
    )`);
}

exports.up = async function up(knex) {
  await unforkUnchanged(knex);
};

// Nothing to undo: which of these apps a failed update had marked can't be told apart once they're unforked, and marking
// them forked again would take Update away from apps that never changed. An app changed since is marked by that change.
exports.down = async function down() {};

exports.unforkUnchanged = unforkUnchanged;
